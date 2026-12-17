/**
 * Exporter page (hidden window).
 *
 * Renders every output frame with the same `renderScene` the preview uses,
 * encodes with WebCodecs `VideoEncoder`, muxes with `mp4-muxer`, and streams
 * the finished bytes to the main process.
 *
 * Frame accuracy: frame N is sampled at `N / frameRate` on the output clock.
 * Source frames are pulled from `<video>` elements by seeking, which is slow
 * for random access but exact — and export is not a real-time path.
 */

import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

import {
  type RecorderProject,
  exportBitrate,
  outputDimensions,
  timelineDuration,
} from '../core/project';
import { buildZoomTrack } from '../core/motion';
import { buildPointerTrack, prewarmSpring } from '../core/pointer';
import { evaluateFrameScene, sceneCanvasSize, type FrameSceneInput } from '../core/scene';
import { renderScene, type RenderSources } from '../core/renderer';
import { sourceTimeAt } from '../core/project';
import type { PointerEventRecord } from '../core/pointer';

interface ExportRequest {
  project: RecorderProject;
  screenPath: string;
  cameraPath: string | null;
  microphonePath: string | null;
  pointerPath: string | null;
  sourceDuration: number;
  sourceWidth: number;
  sourceHeight: number;
  outputPath: string;
  range: { start: number; end: number } | null;
}

interface ExporterBridge {
  onStart(handler: (payload: ExportRequest) => void): () => void;
  onCancel(handler: () => void): () => void;
  sendProgress(payload: unknown): void;
  sendChunk(data: string): void;
  sendDone(ok: boolean, message?: string): void;
}

declare global {
  interface Window {
    exporterBridge: ExporterBridge;
  }
}

const bridge = window.exporterBridge;
let cancelled = false;

/** Loads a video element and waits until it can seek. */
async function openVideo(url: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('video load timeout')), 15000);
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      resolve();
    };
    video.onerror = () => {
      clearTimeout(timer);
      reject(new Error('video load failed'));
    };
  });
  return video;
}

/** Seeks a video element and resolves once the frame is ready to draw. */
function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    const target = Math.min(Math.max(time, 0), Math.max(video.duration - 0.001, 0));
    if (Math.abs(video.currentTime - target) < 0.0005) {
      resolve();
      return;
    }
    const done = () => {
      video.removeEventListener('seeked', done);
      resolve();
    };
    video.addEventListener('seeked', done);
    video.currentTime = target;
  });
}

function fileUrl(filePath: string): string {
  return `file:///${filePath.replace(/\\/g, '/')}`;
}

async function loadPointerEvents(pointerPath: string | null): Promise<PointerEventRecord[]> {
  if (!pointerPath) return [];
  try {
    const response = await fetch(fileUrl(pointerPath));
    if (!response.ok) return [];
    return (await response.json()) as PointerEventRecord[];
  } catch {
    return [];
  }
}

/** Loads cursor bitmaps for the assets the project actually uses. */
async function loadCursorBitmaps(): Promise<Map<string, CanvasImageSource>> {
  const bitmaps = new Map<string, CanvasImageSource>();
  // Cursors are drawn procedurally so no asset files are required.
  const draw = (kind: string): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 3;
    switch (kind) {
      case 'system.pointing-hand':
        ctx.beginPath();
        ctx.ellipse(32, 30, 12, 16, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      case 'system.crosshair':
        ctx.beginPath();
        ctx.moveTo(32, 8);
        ctx.lineTo(32, 56);
        ctx.moveTo(8, 32);
        ctx.lineTo(56, 32);
        ctx.stroke();
        break;
      case 'system.ibeam':
        ctx.beginPath();
        ctx.moveTo(24, 10);
        ctx.lineTo(40, 10);
        ctx.moveTo(32, 10);
        ctx.lineTo(32, 54);
        ctx.moveTo(24, 54);
        ctx.lineTo(40, 54);
        ctx.stroke();
        break;
      case 'system.touch-dot':
        ctx.beginPath();
        ctx.arc(32, 32, 14, 0, Math.PI * 2);
        ctx.fill();
        break;
      default: {
        // Arrow: a classic pointer silhouette.
        ctx.beginPath();
        ctx.moveTo(18, 10);
        ctx.lineTo(18, 46);
        ctx.lineTo(28, 37);
        ctx.lineTo(35, 52);
        ctx.lineTo(42, 49);
        ctx.lineTo(35, 34);
        ctx.lineTo(47, 33);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }
    return canvas;
  };
  for (const kind of [
    'system.arrow',
    'system.pointing-hand',
    'system.crosshair',
    'system.ibeam',
    'system.touch-dot',
  ]) {
    bitmaps.set(kind, draw(kind));
  }
  return bitmaps;
}

async function runExport(request: ExportRequest): Promise<void> {
  const { project } = request;
  const frameRate = project.exportSettings.frameRate;
  const sourceDuration = request.sourceDuration;

  const totalDuration = timelineDuration(project, sourceDuration);
  const rangeStart = request.range?.start ?? 0;
  const rangeEnd = request.range?.end ?? totalDuration;
  const exportDuration = Math.max(rangeEnd - rangeStart, 0);
  const totalFrames = Math.max(Math.round(exportDuration * frameRate), 1);

  bridge.sendProgress({
    phase: 'preparing',
    progress: 0,
    framesRendered: 0,
    totalFrames,
  });

  // --- media --------------------------------------------------------------
  const screenVideo = await openVideo(fileUrl(request.screenPath));
  const cameraVideo = request.cameraPath ? await openVideo(fileUrl(request.cameraPath)) : null;

  const pointerEvents = await loadPointerEvents(request.pointerPath);
  const pointerTrack = prewarmSpring(buildPointerTrack(pointerEvents), project.motion);
  const zoomTrack = buildZoomTrack(project.timeline.zoomClips);
  const cursors = await loadCursorBitmaps();

  // --- canvas size --------------------------------------------------------
  const sceneInputBase: Omit<FrameSceneInput, 'time'> = {
    project,
    sourcePixelSize: { width: request.sourceWidth, height: request.sourceHeight },
    sourceAspectRatio: request.sourceWidth / Math.max(request.sourceHeight, 1),
    zoomTrack,
    pointerTrack,
  };
  const requestedSize = sceneCanvasSize({ ...sceneInputBase, time: 0 });
  const size = outputDimensions(project.exportSettings, requestedSize);

  const canvas = new OffscreenCanvas(size.width, size.height);
  const ctx = canvas.getContext('2d', { alpha: false })!;

  // --- encoder ------------------------------------------------------------
  const codec = project.exportSettings.videoCodec === 'hevc' ? 'hvc1.1.6.L93.B0' : 'avc1.640028';
  const bitrate = exportBitrate(project.exportSettings, size);
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: project.exportSettings.videoCodec === 'hevc' ? 'hevc' : 'avc',
      width: size.width,
      height: size.height,
    },
    fastStart: 'in-memory',
  });

  let encoderError: string | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (error) => {
      encoderError = String(error);
    },
  });
  encoder.configure({
    codec,
    width: size.width,
    height: size.height,
    bitrate,
    framerate: frameRate,
    latencyMode: 'quality',
    avc: { format: 'avc' },
  });

  // --- render loop --------------------------------------------------------
  const frameDuration = 1 / frameRate;
  for (let frame = 0; frame < totalFrames; frame += 1) {
    if (cancelled) {
      encoder.close();
      bridge.sendDone(false, 'cancelled');
      return;
    }
    if (encoderError) throw new Error(encoderError);

    const outputTime = rangeStart + frame * frameDuration;
    const { sourceTime } = sourceTimeAt(project, outputTime, sourceDuration);

    await seekVideo(screenVideo, sourceTime);
    if (cameraVideo) await seekVideo(cameraVideo, sourceTime);

    const scene = evaluateFrameScene({ ...sceneInputBase, time: outputTime });
    const sources: RenderSources = {
      screen: screenVideo,
      camera: cameraVideo,
      stickers: new Map(),
      videos: new Map(),
      cursors,
    };
    renderScene(ctx, scene, sources);

    const videoFrame = new VideoFrame(canvas, {
      timestamp: Math.round(frame * frameDuration * 1_000_000),
      duration: Math.round(frameDuration * 1_000_000),
    });
    encoder.encode(videoFrame, { keyFrame: frame % Math.max(Math.round(frameRate * 2), 1) === 0 });
    videoFrame.close();

    // Backpressure: never queue more than a few frames in the encoder.
    if (encoder.encodeQueueSize > 4) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    if (frame % 5 === 0 || frame === totalFrames - 1) {
      bridge.sendProgress({
        phase: 'rendering',
        progress: (frame + 1) / totalFrames,
        framesRendered: frame + 1,
        totalFrames,
      });
    }
  }

  bridge.sendProgress({
    phase: 'muxing',
    progress: 1,
    framesRendered: totalFrames,
    totalFrames,
  });

  await encoder.flush();
  encoder.close();
  muxer.finalize();

  const buffer = target.buffer;
  if (!buffer) throw new Error('muxer produced no output');

  // Stream the finished file to the main process in 4 MB slices.
  const bytes = new Uint8Array(buffer);
  const sliceSize = 4 * 1024 * 1024;
  for (let offset = 0; offset < bytes.length; offset += sliceSize) {
    const slice = bytes.subarray(offset, Math.min(offset + sliceSize, bytes.length));
    let binary = '';
    for (let i = 0; i < slice.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, slice.subarray(i, i + 0x8000) as unknown as number[]);
    }
    bridge.sendChunk(btoa(binary));
  }

  bridge.sendProgress({
    phase: 'done',
    progress: 1,
    framesRendered: totalFrames,
    totalFrames,
  });
  bridge.sendDone(true);
}

bridge.onStart((request) => {
  void runExport(request).catch((error) => {
    bridge.sendProgress({
      phase: 'error',
      progress: 0,
      framesRendered: 0,
      totalFrames: 0,
      message: String((error as Error)?.message ?? error),
    });
    bridge.sendDone(false, String((error as Error)?.message ?? error));
  });
});

bridge.onCancel(() => {
  cancelled = true;
});
