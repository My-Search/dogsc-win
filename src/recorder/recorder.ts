/**
 * Recorder page (hidden window).
 *
 * Owns the actual capture:
 * - `getDisplayMedia` for the screen (with loopback system audio)
 * - `getUserMedia` for camera and microphone
 * - `MediaRecorder` per track, fragmented MP4 / H.264 when available
 *
 * Chunks are forwarded to the main process as base64 so nothing accumulates in
 * this window's memory. The page also reports progress (elapsed, dropped
 * frames, bytes) and the final metadata the main process needs to build the
 * project manifest.
 */

interface RecorderBridge {
  onStart(handler: (payload: StartPayload) => void): () => void;
  onStop(handler: () => void): () => void;
  onCancel(handler: () => void): () => void;
  sendChunk(track: string, data: string): void;
  sendProgress(payload: unknown): void;
  sendComplete(payload: unknown): void;
  ready(): void;
}

interface StartPayload {
  request: {
    sourceId: string;
    area: { x: number; y: number; width: number; height: number } | null;
    displayId: string | null;
    frameRate: 30 | 60;
    systemAudio: boolean;
    microphoneDeviceId: string | null;
    cameraDeviceId: string | null;
    hidesSelf: boolean;
    countdown: number;
  };
  mediaDir: string;
}

declare global {
  interface Window {
    recorderBridge: RecorderBridge;
  }
}

const bridge = window.recorderBridge;

type TrackName = 'screen' | 'camera' | 'microphone';

interface Writer {
  recorder: MediaRecorder;
  track: TrackName;
  bytes: number;
}

const writers: Writer[] = [];
let screenStream: MediaStream | null = null;
let cameraStream: MediaStream | null = null;
let micStream: MediaStream | null = null;
let startedAt = 0;
let progressTimer: number | null = null;
let stopping = false;
let cancelled = false;
let droppedFrames = 0;
let lastFrameTime = 0;
let frameCount = 0;
let measuredFrameRate = 0;

/** Picks the best supported MP4 mime type, falling back to WebM. */
function pickMimeType(): { mime: string; extension: 'mp4' | 'webm' } {
  const candidates = [
    'video/mp4;codecs=avc1.640028',
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=h264',
    'video/webm;codecs=vp9',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return { mime, extension: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
    }
  }
  return { mime: '', extension: 'webm' };
}

function base64FromBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

function startWriter(track: TrackName, stream: MediaStream, bitsPerSecond: number): void {
  const { mime } = pickMimeType();
  const options: MediaRecorderOptions = {
    videoBitsPerSecond: bitsPerSecond,
    audioBitsPerSecond: 192_000,
  };
  if (mime) options.mimeType = mime;
  const recorder = new MediaRecorder(stream, options);
  const writer: Writer = { recorder, track, bytes: 0 };
  writers.push(writer);

  recorder.ondataavailable = async (event) => {
    if (!event.data || event.data.size === 0) return;
    writer.bytes += event.data.size;
    try {
      const data = await base64FromBlob(event.data);
      bridge.sendChunk(track, data);
    } catch {
      /* a dropped chunk is recoverable; the writer keeps going */
    }
  };
  // 1 s timeslices keep memory flat and give the main process steady progress.
  recorder.start(1000);
}

function stopWriters(): Promise<void> {
  return Promise.all(
    writers.map(
      (writer) =>
        new Promise<void>((resolve) => {
          if (writer.recorder.state === 'inactive') {
            resolve();
            return;
          }
          writer.recorder.onstop = () => resolve();
          try {
            writer.recorder.stop();
          } catch {
            resolve();
          }
        }),
    ),
  ).then(() => undefined);
}

function reportProgress(phase: 'countdown' | 'recording' | 'finalizing', countdown = 0): void {
  const elapsed = startedAt > 0 ? (Date.now() - startedAt) / 1000 : 0;
  bridge.sendProgress({
    phase,
    elapsed,
    countdown,
    droppedFrames,
    bytes: writers.reduce((sum, writer) => sum + writer.bytes, 0),
  });
}

function trackFrameStats(stream: MediaStream): void {
  const track = stream.getVideoTracks()[0];
  if (!track) return;
  // `getStats` is not on MediaStreamTrack in Chromium; use the video element
  // callback path instead, which also gives us a real presented-frame count.
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = stream;
  void video.play().catch(() => undefined);
  const onFrame = (now: number) => {
    if (lastFrameTime > 0) {
      const delta = now - lastFrameTime;
      // A gap over 1.5 frame intervals means the compositor dropped frames.
      const expected = 1000 / 60;
      if (delta > expected * 1.5) droppedFrames += Math.round(delta / expected) - 1;
    }
    lastFrameTime = now;
    frameCount += 1;
    if (startedAt > 0) {
      const elapsed = (Date.now() - startedAt) / 1000;
      if (elapsed > 0.5) measuredFrameRate = frameCount / elapsed;
    }
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(onFrame);
  };
  if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(onFrame);
}

async function start(payload: StartPayload): Promise<void> {
  const { request } = payload;
  const { mime } = pickMimeType();

  // --- screen -------------------------------------------------------------
  const videoConstraints: MediaTrackConstraints = {
    frameRate: { ideal: request.frameRate, max: request.frameRate },
  };
  if (request.area) {
    videoConstraints.width = { ideal: request.area.width };
    videoConstraints.height = { ideal: request.area.height };
  }

  const displayMediaOptions: DisplayMediaStreamOptions = {
    video: videoConstraints,
    audio: request.systemAudio
      ? {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        }
      : false,
  };

  screenStream = await navigator.mediaDevices.getDisplayMedia(displayMediaOptions);

  // Crop to the requested area by drawing through a canvas when needed.
  if (request.area) {
    screenStream = cropStream(screenStream, request.area);
  }

  const videoTrack = screenStream.getVideoTracks()[0];
  const settings = videoTrack.getSettings();
  const width = settings.width ?? 1920;
  const height = settings.height ?? 1080;

  // --- camera -------------------------------------------------------------
  if (request.cameraDeviceId) {
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: { exact: request.cameraDeviceId },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
    } catch {
      cameraStream = null;
    }
  }

  // --- microphone ---------------------------------------------------------
  if (request.microphoneDeviceId) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: request.microphoneDeviceId },
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });
    } catch {
      micStream = null;
    }
  }

  // --- countdown ----------------------------------------------------------
  if (request.countdown > 0) {
    for (let remaining = request.countdown; remaining > 0; remaining -= 1) {
      reportProgress('countdown', remaining);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (cancelled) return;
    }
  }

  // --- writers ------------------------------------------------------------
  const bitrate = Math.round(width * height * request.frameRate * 0.11);
  startWriter('screen', screenStream, bitrate);
  if (cameraStream) startWriter('camera', cameraStream, 4_000_000);
  if (micStream) startWriter('microphone', micStream, 192_000);

  trackFrameStats(screenStream);
  startedAt = Date.now();
  progressTimer = window.setInterval(() => reportProgress('recording'), 500);
  reportProgress('recording');
  void mime;
}

/** Crops a display stream to a physical-pixel rect via a canvas capture. */
function cropStream(source: MediaStream, area: { x: number; y: number; width: number; height: number }): MediaStream {
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = source;
  void video.play().catch(() => undefined);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(Math.round(area.width / 2) * 2, 2);
  canvas.height = Math.max(Math.round(area.height / 2) * 2, 2);
  const ctx = canvas.getContext('2d', { alpha: false })!;

  const draw = () => {
    if (video.videoWidth > 0) {
      ctx.drawImage(
        video,
        area.x,
        area.y,
        area.width,
        area.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);

  const cropped = canvas.captureStream(60);
  // Preserve the system audio track from the original stream.
  for (const track of source.getAudioTracks()) cropped.addTrack(track);
  return cropped;
}

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  if (progressTimer !== null) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
  reportProgress('finalizing');
  await stopWriters();
  const duration = startedAt > 0 ? (Date.now() - startedAt) / 1000 : 0;

  const videoTrack = screenStream?.getVideoTracks()[0];
  const settings = videoTrack?.getSettings() ?? {};
  const hasSystemAudio = (screenStream?.getAudioTracks().length ?? 0) > 0;

  bridge.sendComplete({
    duration,
    width: settings.width ?? 1920,
    height: settings.height ?? 1080,
    frameRate: measuredFrameRate > 1 ? Math.round(measuredFrameRate) : 60,
    hasSystemAudio,
    droppedFrames,
    pointerEvents: [],
  });

  for (const stream of [screenStream, cameraStream, micStream]) {
    stream?.getTracks().forEach((track) => track.stop());
  }
  screenStream = null;
  cameraStream = null;
  micStream = null;
}

bridge.onStart((payload) => {
  void start(payload).catch((error) => {
    bridge.sendProgress({
      phase: 'error',
      elapsed: 0,
      countdown: 0,
      droppedFrames: 0,
      bytes: 0,
      message: String((error as Error)?.message ?? error),
    });
  });
});

bridge.onStop(() => {
  void stop();
});

bridge.onCancel(() => {
  cancelled = true;
  if (progressTimer !== null) clearInterval(progressTimer);
  for (const stream of [screenStream, cameraStream, micStream]) {
    stream?.getTracks().forEach((track) => track.stop());
  }
});

bridge.ready();

export {};
