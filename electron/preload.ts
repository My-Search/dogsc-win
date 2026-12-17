/**
 * Preload bridge for the main window. Exposes a narrow, typed API on
 * `window.dogsc`; the renderer never touches `ipcRenderer` directly.
 */

import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../src/shared/ipc';
import type {
  AppInfo,
  AppSettings,
  CaptureSources,
  ExportProgress,
  ExportRequest,
  PointerSampleBatch,
  ProbeResult,
  ProjectSummary,
  RecordingProgress,
  RecordingResult,
  RecordingStartRequest,
} from '../src/shared/ipc';
import type { RecorderProject } from '../src/core/project';

const bridge = {
  captureSources: (): Promise<CaptureSources> => ipcRenderer.invoke(IPC.captureSources),
  audioDevices: (): Promise<unknown> => ipcRenderer.invoke(IPC.audioDevices),

  recordingStart: (request: RecordingStartRequest): Promise<{ dir: string }> =>
    ipcRenderer.invoke(IPC.recordingStart, request),
  recordingStop: (): Promise<RecordingResult | null> => ipcRenderer.invoke(IPC.recordingStop),
  recordingCancel: (): Promise<void> => ipcRenderer.invoke(IPC.recordingCancel),
  onRecordingProgress: (handler: (progress: RecordingProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: RecordingProgress) => handler(payload);
    ipcRenderer.on(IPC.recordingProgress, listener);
    return () => ipcRenderer.removeListener(IPC.recordingProgress, listener);
  },

  exportStart: (request: ExportRequest): Promise<boolean> => ipcRenderer.invoke(IPC.exportStart, request),
  exportCancel: (): Promise<void> => ipcRenderer.invoke(IPC.exportCancel),
  onExportProgress: (handler: (progress: ExportProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ExportProgress) => handler(payload);
    ipcRenderer.on(IPC.exportProgress, listener);
    return () => ipcRenderer.removeListener(IPC.exportProgress, listener);
  },

  projectCreate: (dir: string, project: RecorderProject): Promise<void> =>
    ipcRenderer.invoke(IPC.projectCreate, dir, project),
  projectOpen: (dir: string): Promise<RecorderProject | null> => ipcRenderer.invoke(IPC.projectOpen, dir),
  projectSave: (dir: string, project: RecorderProject): Promise<void> =>
    ipcRenderer.invoke(IPC.projectSave, dir, project),
  projectList: (): Promise<ProjectSummary[]> => ipcRenderer.invoke(IPC.projectList),
  projectDelete: (dir: string): Promise<void> => ipcRenderer.invoke(IPC.projectDelete, dir),
  projectReveal: (dir: string): Promise<void> => ipcRenderer.invoke(IPC.projectReveal, dir),
  projectPoster: (dir: string): Promise<string | null> => ipcRenderer.invoke(IPC.projectPoster, dir),

  probe: (filePath: string): Promise<ProbeResult | null> => ipcRenderer.invoke(IPC.probe, filePath),

  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.settingsGet),
  saveSettings: (settings: AppSettings): Promise<void> => ipcRenderer.invoke(IPC.settingsSave, settings),

  saveFileDialog: (options: {
    title?: string;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
  }): Promise<string | null> => ipcRenderer.invoke(IPC.dialogSaveFile, options),
  openFileDialog: (options: {
    title?: string;
    filters?: { name: string; extensions: string[] }[];
    multiple?: boolean;
  }): Promise<string[]> => ipcRenderer.invoke(IPC.dialogOpenFile, options),
  openDirDialog: (options: { title?: string; defaultPath?: string }): Promise<string | null> =>
    ipcRenderer.invoke(IPC.dialogOpenDir, options),

  openPath: (target: string): Promise<void> => ipcRenderer.invoke(IPC.shellOpenPath, target),
  showItem: (target: string): Promise<void> => ipcRenderer.invoke(IPC.shellShowItem, target),

  appInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC.appInfo),
  minimize: (): void => ipcRenderer.send(IPC.windowMinimize),
  maximize: (): void => ipcRenderer.send(IPC.windowMaximize),
  close: (): void => ipcRenderer.send(IPC.windowClose),
  setRecordingMode: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.windowSetRecordingMode, enabled),

  startPointerSampling: (): Promise<void> => ipcRenderer.invoke('pointer:start'),
  stopPointerSampling: (): Promise<PointerSampleBatch | null> => ipcRenderer.invoke('pointer:stop'),
};

contextBridge.exposeInMainWorld('dogsc', bridge);
