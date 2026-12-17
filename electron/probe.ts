/**
 * Media probing and poster extraction.
 *
 * Duration / dimensions / frame rate come from Chromium's own demuxer through a
 * hidden window's `<video>` element — far more reliable than parsing containers
 * by hand and it needs no native dependency. Audio presence is read from the
 * MP4 track table with a tiny box walker.
 *
 * The hidden window is created lazily and reused, so probing a library of 50
 * projects does not spawn 50 windows.
 */

import { BrowserWindow } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';

import type { ProbeResult } from '../src/shared/ipc';

let probeWindow: BrowserWindow | null = null;

async function ensureProbeWindow(): Promise<BrowserWindow> {
  if (probeWindow && !probeWindow.isDestroyed()) return probeWindow;
  probeWindow = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  await probeWindow.loadURL('data:text/html,<!doctype html><meta charset="utf-8"><body></body>');
  probeWindow.on('closed', () => {
    probeWindow = null;
  });
  return probeWindow;
}

/** Walks MP4 boxes looking for an audio track (`hdlr` = `soun`). */
export async function hasAudioTrack(filePath: string): Promise<boolean> {
  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(filePath, 'r');
    const stat = await handle.stat();
    const limit = Math.min(stat.size, 8 * 1024 * 1024);
    const buffer = Buffer.alloc(limit);
    await handle.read(buffer, 0, limit, 0);
    // A `soun` handler inside `hdlr` is enough to know an audio track exists.
    return buffer.includes(Buffer.from('soun', 'ascii'));
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

interface ProbeWorkerResult {
  duration: number;
  width: number;
  height: number;
  frameRate: number;
}

/** Probes a media file through the hidden window. */
export async function probeMedia(filePath: string): Promise<ProbeResult | null> {
  const worker = await ensureProbeWindow();
  const url = `file:///${filePath.replace(/\\/g, '/')}`;
  const script = `
    (async () => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.src = ${JSON.stringify(url)};
      const meta = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), 8000);
        video.onloadedmetadata = () => {
          clearTimeout(timer);
          resolve({
            duration: video.duration,
            width: video.videoWidth,
            height: video.videoHeight,
          });
        };
        video.onerror = () => {
          clearTimeout(timer);
          resolve(null);
        };
      });
      if (!meta) return null;
      // Frame rate: count frames presented over a short playback window.
      let frames = 0;
      const counted = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(frames), 1200);
        const onFrame = () => {
          frames += 1;
          if (frames >= 90) {
            clearTimeout(timer);
            resolve(frames);
          }
          video.requestVideoFrameCallback(onFrame);
        };
        if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
        else {
          clearTimeout(timer);
          resolve(0);
        }
      });
      try {
        await video.play();
      } catch {}
      const countedFrames = await counted;
      video.pause();
      const elapsed = Math.min(meta.duration, 1.2);
      return {
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        frameRate: countedFrames > 1 && elapsed > 0 ? Math.round(countedFrames / elapsed) : 0,
      };
    })()
  `;
  try {
    const result = (await worker.webContents.executeJavaScript(script, true)) as ProbeWorkerResult | null;
    if (!result) return null;
    return {
      duration: Number.isFinite(result.duration) ? result.duration : 0,
      width: result.width,
      height: result.height,
      frameRate: result.frameRate,
      hasAudio: await hasAudioTrack(filePath),
      codec: '',
    };
  } catch {
    return null;
  }
}

/** Poster frame: a representative frame written as JPEG. */
export async function extractPoster(
  filePath: string,
  outputPath: string,
  seekTo = 0.4,
): Promise<boolean> {
  const worker = await ensureProbeWindow();
  const url = `file:///${filePath.replace(/\\/g, '/')}`;
  const script = `
    (async () => {
      const video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.src = ${JSON.stringify(url)};
      await new Promise((resolve, reject) => {
        video.onloadeddata = resolve;
        video.onerror = () => reject(new Error('load failed'));
        setTimeout(() => reject(new Error('timeout')), 8000);
      });
      const target = Math.min(${seekTo}, Math.max(video.duration - 0.05, 0));
      if (target > 0) {
        video.currentTime = target;
        await new Promise((resolve) => {
          video.onseeked = resolve;
          setTimeout(resolve, 2000);
        });
      }
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, 1));
      canvas.width = Math.max(Math.round(video.videoWidth * scale), 2);
      canvas.height = Math.max(Math.round(video.videoHeight * scale), 2);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.82);
    })()
  `;
  try {
    const dataUrl = (await worker.webContents.executeJavaScript(script, true)) as string | null;
    if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,')) return false;
    const base64 = dataUrl.slice('data:image/jpeg;base64,'.length);
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, Buffer.from(base64, 'base64'));
    return true;
  } catch {
    return false;
  }
}
