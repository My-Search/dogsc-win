/**
 * Recording session.
 *
 * A hidden renderer window owns the capture: `getDisplayMedia` for the screen,
 * `getUserMedia` for camera and microphone, and `MediaRecorder` (fragmented
 * MP4 / H.264) for the writers. Chunks stream to the main process, which
 * appends them to files — so a 40-minute recording never sits in memory.
 *
 * The main process only orchestrates: it creates the window, forwards the
 * request, tracks progress and finalizes the files.
 */

import { BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createWriteStream, type WriteStream } from 'node:fs';

import type {
  RecordingProgress,
  RecordingResult,
  RecordingStartRequest,
} from '../src/shared/ipc';
import type { PointerEventRecord } from '../src/core/pointer';

export const RECORDER_CHANNEL = {
  start: 'recorder:start',
  stop: 'recorder:stop',
  cancel: 'recorder:cancel',
  chunk: 'recorder:chunk',
  progress: 'recorder:progress',
  complete: 'recorder:complete',
  ready: 'recorder:ready',
} as const;

export interface RecordingSessionOptions {
  request: RecordingStartRequest;
  /** Project folder that receives `media/`. */
  projectDir: string;
  onProgress: (progress: RecordingProgress) => void;
}

interface ChunkPayload {
  track: 'screen' | 'camera' | 'microphone';
  /** Base64 of the chunk bytes. */
  data: string;
}

interface CompletePayload {
  duration: number;
  width: number;
  height: number;
  frameRate: number;
  hasSystemAudio: boolean;
  droppedFrames: number;
  pointerEvents: PointerEventRecord[];
}

export class RecordingSession {
  private window: BrowserWindow | null = null;
  private streams = new Map<string, WriteStream>();
  private bytes = new Map<string, number>();
  private startedAt = 0;
  private finished = false;
  private cancelled = false;
  private readonly options: RecordingSessionOptions;
  private resolveStop: ((result: RecordingResult | null) => void) | null = null;
  private chunkHandler: ((event: Electron.IpcMainEvent, payload: ChunkPayload) => void) | null = null;
  private progressHandler:
    | ((event: Electron.IpcMainEvent, payload: RecordingProgress) => void)
    | null = null;
  private completeHandler:
    | ((event: Electron.IpcMainEvent, payload: CompletePayload) => void)
    | null = null;

  constructor(options: RecordingSessionOptions) {
    this.options = options;
  }

  async start(): Promise<void> {
    const { request, projectDir } = this.options;
    const mediaDir = path.join(projectDir, 'media');
    await fs.mkdir(mediaDir, { recursive: true });

    this.window = new BrowserWindow({
      show: false,
      width: 480,
      height: 360,
      webPreferences: {
        preload: path.join(__dirname, '../preload/recorder.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });

    this.chunkHandler = (_event, payload) => {
      void this.appendChunk(payload);
    };
    this.progressHandler = (_event, payload) => {
      this.options.onProgress(payload);
    };
    this.completeHandler = (_event, payload) => {
      void this.complete(payload);
    };
    ipcMain.on(RECORDER_CHANNEL.chunk, this.chunkHandler);
    ipcMain.on(RECORDER_CHANNEL.progress, this.progressHandler);
    ipcMain.on(RECORDER_CHANNEL.complete, this.completeHandler);

    await this.window.loadFile(path.join(__dirname, '../renderer/recorder.html'));
    this.startedAt = Date.now();

    this.window.webContents.send(RECORDER_CHANNEL.start, { request, mediaDir });
  }

  private async appendChunk(payload: ChunkPayload): Promise<void> {
    const key = payload.track;
    let stream = this.streams.get(key);
    if (!stream) {
      const file = path.join(this.options.projectDir, 'media', fileNameFor(key));
      stream = createWriteStream(file);
      this.streams.set(key, stream);
      this.bytes.set(key, 0);
    }
    const buffer = Buffer.from(payload.data, 'base64');
    this.bytes.set(key, (this.bytes.get(key) ?? 0) + buffer.length);
    if (!stream.write(buffer)) {
      await new Promise<void>((resolve) => stream!.once('drain', () => resolve()));
    }
  }

  /** Stops the writers and resolves with the finished recording. */
  async stop(): Promise<RecordingResult | null> {
    if (this.finished) return null;
    this.finished = true;
    const result = await new Promise<RecordingResult | null>((resolve) => {
      this.resolveStop = resolve;
      this.window?.webContents.send(RECORDER_CHANNEL.stop);
      // Safety net: never hang the UI if the renderer stops responding.
      setTimeout(() => resolve(null), 20000);
    });
    await this.cleanup();
    return result;
  }

  async cancel(): Promise<void> {
    if (this.finished) return;
    this.cancelled = true;
    this.finished = true;
    this.window?.webContents.send(RECORDER_CHANNEL.cancel);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await this.cleanup();
    await fs.rm(this.options.projectDir, { recursive: true, force: true }).catch(() => undefined);
  }

  /** Called by the renderer when the writers have flushed. */
  private async complete(payload: CompletePayload): Promise<void> {
    await this.closeStreams();
    const mediaDir = path.join(this.options.projectDir, 'media');
    const screenPath = path.join(mediaDir, 'screen.mp4');
    const cameraPath = this.bytes.has('camera') ? path.join(mediaDir, 'camera.mp4') : null;
    const microphonePath = this.bytes.has('microphone')
      ? path.join(mediaDir, 'microphone.wav')
      : null;

    let pointerPath: string | null = null;
    if (payload.pointerEvents.length > 0) {
      pointerPath = path.join(mediaDir, 'pointer.json');
      await fs.writeFile(pointerPath, JSON.stringify(payload.pointerEvents), 'utf8');
    }

    this.resolveStop?.({
      screenPath,
      cameraPath,
      microphonePath,
      pointerPath,
      duration: payload.duration,
      width: payload.width,
      height: payload.height,
      frameRate: payload.frameRate,
      hasSystemAudio: payload.hasSystemAudio,
      droppedFrames: payload.droppedFrames,
      projectDir: this.options.projectDir,
    });
    this.resolveStop = null;
  }

  private async closeStreams(): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const stream of this.streams.values()) {
      pending.push(
        new Promise<void>((resolve) => {
          stream.end(() => resolve());
        }),
      );
    }
    await Promise.all(pending);
    this.streams.clear();
  }

  private async cleanup(): Promise<void> {
    await this.closeStreams();
    if (this.chunkHandler) ipcMain.removeListener(RECORDER_CHANNEL.chunk, this.chunkHandler);
    if (this.progressHandler) ipcMain.removeListener(RECORDER_CHANNEL.progress, this.progressHandler);
    if (this.completeHandler) ipcMain.removeListener(RECORDER_CHANNEL.complete, this.completeHandler);
    this.chunkHandler = null;
    this.progressHandler = null;
    this.completeHandler = null;
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }

  get elapsed(): number {
    return (Date.now() - this.startedAt) / 1000;
  }

  get isCancelled(): boolean {
    return this.cancelled;
  }
}

function fileNameFor(track: 'screen' | 'camera' | 'microphone'): string {
  switch (track) {
    case 'screen':
      return 'screen.mp4';
    case 'camera':
      return 'camera.mp4';
    case 'microphone':
      return 'microphone.wav';
  }
}
