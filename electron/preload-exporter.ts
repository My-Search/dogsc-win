/**
 * Preload for the hidden exporter window.
 */

import { contextBridge, ipcRenderer } from 'electron';

const EXPORT_CHANNEL = {
  start: 'exporter:start',
  cancel: 'exporter:cancel',
  progress: 'exporter:progress',
  chunk: 'exporter:chunk',
  done: 'exporter:done',
} as const;

contextBridge.exposeInMainWorld('exporterBridge', {
  onStart: (handler: (payload: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => handler(payload);
    ipcRenderer.on(EXPORT_CHANNEL.start, listener);
    return () => ipcRenderer.removeListener(EXPORT_CHANNEL.start, listener);
  },
  onCancel: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on(EXPORT_CHANNEL.cancel, listener);
    return () => ipcRenderer.removeListener(EXPORT_CHANNEL.cancel, listener);
  },
  sendProgress: (payload: unknown) => {
    ipcRenderer.send(EXPORT_CHANNEL.progress, payload);
  },
  sendChunk: (data: string) => {
    ipcRenderer.send(EXPORT_CHANNEL.chunk, { data });
  },
  sendDone: (ok: boolean, message?: string) => {
    ipcRenderer.send(EXPORT_CHANNEL.done, { ok, message });
  },
});
