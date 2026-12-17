/**
 * Preload for the hidden recorder window. The recorder page needs to stream
 * chunks back to the main process; everything else stays sandboxed.
 */

import { contextBridge, ipcRenderer } from 'electron';

const RECORDER_CHANNEL = {
  start: 'recorder:start',
  stop: 'recorder:stop',
  cancel: 'recorder:cancel',
  chunk: 'recorder:chunk',
  progress: 'recorder:progress',
  ready: 'recorder:ready',
  complete: 'recorder:complete',
} as const;

contextBridge.exposeInMainWorld('recorderBridge', {
  onStart: (handler: (payload: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => handler(payload);
    ipcRenderer.on(RECORDER_CHANNEL.start, listener);
    return () => ipcRenderer.removeListener(RECORDER_CHANNEL.start, listener);
  },
  onStop: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(RECORDER_CHANNEL.stop, listener);
    return () => ipcRenderer.removeListener(RECORDER_CHANNEL.stop, listener);
  },
  onCancel: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(RECORDER_CHANNEL.cancel, listener);
    return () => ipcRenderer.removeListener(RECORDER_CHANNEL.cancel, listener);
  },
  sendChunk: (track: string, data: string) => {
    ipcRenderer.send(RECORDER_CHANNEL.chunk, { track, data });
  },
  sendProgress: (payload: unknown) => {
    ipcRenderer.send(RECORDER_CHANNEL.progress, payload);
  },
  sendComplete: (payload: unknown) => {
    ipcRenderer.send(RECORDER_CHANNEL.complete, payload);
  },
  ready: () => ipcRenderer.send(RECORDER_CHANNEL.ready),
});
