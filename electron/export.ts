/**
 * Export session.
 *
 * The exporter renders every output frame in a hidden renderer (OffscreenCanvas
 * + WebCodecs `VideoEncoder`), muxes with `mp4-muxer`, and streams the finished
 * file to disk. Rendering is frame-accurate: frame N is sampled at
 * `N / frameRate` on the output clock, so a retimed or trimmed timeline exports
 * exactly what the preview shows.
 */

import { BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createWriteStream, type WriteStream } from 'node:fs';

import type { ExportProgress, ExportRequest } from '../src/shared/ipc';

export const EXPORT_CHANNEL = {
  start: 'exporter:start',
  cancel: 'exporter:cancel',
  progress: 'exporter:progress',
  chunk: 'exporter:chunk',
  done: 'exporter:done',
} as const;

export interface ExportSessionOptions {
  request: ExportRequest;
  onProgress: (progress: ExportProgress) => void;
}

export class ExportSession {
  private window: BrowserWindow | null = null;
  private stream: WriteStream | null = null;
  private finished = false;
  private cancelled = false;
  private readonly options: ExportSessionOptions;
  private resolveDone: ((ok: boolean) => void) | null = null;
  private handlers: {
    progress?: (event: Electron.IpcMainEvent, payload: ExportProgress) => void;
    chunk?: (event: Electron.IpcMainEvent, payload: { data: string }) => void;
    done?: (event: Electron.IpcMainEvent, payload: { ok: boolean; message?: string }) => void;
  } = {};

  constructor(options: ExportSessionOptions) {
    this.options = options;
  }

  async start(): Promise<boolean> {
    const { request } = this.options;
    await fs.mkdir(path.dirname(request.outputPath), { recursive: true });
    this.stream = createWriteStream(request.outputPath);

    this.window = new BrowserWindow({
      show: false,
      width: 640,
      height: 480,
      webPreferences: {
        preload: path.join(__dirname, '../preload/exporter.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });

    this.handlers.progress = (_event, payload) => this.options.onProgress(payload);
    this.handlers.chunk = (_event, payload) => {
      const buffer = Buffer.from(payload.data, 'base64');
      this.stream?.write(buffer);
    };
    this.handlers.done = (_event, payload) => {
      this.resolveDone?.(payload.ok);
      this.resolveDone = null;
    };
    ipcMain.on(EXPORT_CHANNEL.progress, this.handlers.progress);
    ipcMain.on(EXPORT_CHANNEL.chunk, this.handlers.chunk);
    ipcMain.on(EXPORT_CHANNEL.done, this.handlers.done);

    await this.window.loadFile(path.join(__dirname, '../renderer/exporter.html'));

    const ok = await new Promise<boolean>((resolve) => {
      this.resolveDone = resolve;
      this.window?.webContents.send(EXPORT_CHANNEL.start, request);
      // A 4K 60 fps export of a long project can legitimately take minutes;
      // the renderer reports progress, so only guard against a dead window.
      const guard = setInterval(() => {
        if (!this.window || this.window.isDestroyed()) {
          clearInterval(guard);
          resolve(false);
        }
      }, 1000);
      setTimeout(() => clearInterval(guard), 6 * 60 * 60 * 1000);
    });

    await this.cleanup();
    if (!ok) {
      await fs.rm(request.outputPath, { force: true }).catch(() => undefined);
    }
    return ok;
  }

  async cancel(): Promise<void> {
    if (this.finished) return;
    this.cancelled = true;
    this.finished = true;
    this.window?.webContents.send(EXPORT_CHANNEL.cancel);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await this.cleanup();
    await fs.rm(this.options.request.outputPath, { force: true }).catch(() => undefined);
  }

  private async cleanup(): Promise<void> {
    this.finished = true;
    if (this.stream) {
      await new Promise<void>((resolve) => this.stream!.end(() => resolve()));
      this.stream = null;
    }
    if (this.handlers.progress) ipcMain.removeListener(EXPORT_CHANNEL.progress, this.handlers.progress);
    if (this.handlers.chunk) ipcMain.removeListener(EXPORT_CHANNEL.chunk, this.handlers.chunk);
    if (this.handlers.done) ipcMain.removeListener(EXPORT_CHANNEL.done, this.handlers.done);
    this.handlers = {};
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.window = null;
  }

  get isCancelled(): boolean {
    return this.cancelled;
  }
}
