/**
 * IPC contract shared by the main process, the preload bridge and the renderer.
 * Keeping it in one module means a channel rename can never drift.
 */

import type { PointerEventRecord } from '../core/pointer';
import type { RecorderProject } from '../core/project';

export interface DisplayInfo {
  id: string;
  name: string;
  /** Physical pixel size of the display. */
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
}

export interface WindowInfo {
  id: string;
  name: string;
  appName: string;
  width: number;
  height: number;
}

export interface CaptureSources {
  displays: DisplayInfo[];
  windows: WindowInfo[];
}

export interface AudioDeviceInfo {
  deviceId: string;
  label: string;
  kind: 'audioinput' | 'audiooutput';
}

export interface RecordingStartRequest {
  /** `screen:<id>` / `window:<id>` / `area` / `camera` */
  sourceId: string;
  /** Area capture rect in physical pixels of the chosen display. */
  area: { x: number; y: number; width: number; height: number } | null;
  displayId: string | null;
  frameRate: 30 | 60;
  /** Capture the system's playback audio (loopback). */
  systemAudio: boolean;
  microphoneDeviceId: string | null;
  cameraDeviceId: string | null;
  /** Hide the DogSC window while recording. */
  hidesSelf: boolean;
  /** Countdown seconds before the writer starts. */
  countdown: number;
}

export interface RecordingProgress {
  phase: 'countdown' | 'recording' | 'finalizing' | 'done' | 'error';
  /** Seconds elapsed since the writer started. */
  elapsed: number;
  /** Countdown seconds remaining (phase === 'countdown'). */
  countdown: number;
  /** Dropped-frame estimate from the capture track. */
  droppedFrames: number;
  /** Bytes written so far. */
  bytes: number;
  message?: string;
}

export interface RecordingResult {
  /** Absolute path of the recorded screen file. */
  screenPath: string;
  cameraPath: string | null;
  microphonePath: string | null;
  pointerPath: string | null;
  duration: number;
  width: number;
  height: number;
  frameRate: number;
  /** True when the screen file has an audio track. */
  hasSystemAudio: boolean;
  droppedFrames: number;
  /** Project folder created for this recording. */
  projectDir: string;
}

export interface ExportRequest {
  project: RecorderProject;
  /** Absolute path of the recorded screen media. */
  screenPath: string;
  cameraPath: string | null;
  microphonePath: string | null;
  pointerPath: string | null;
  /** Source duration in seconds (the full recording, before edits). */
  sourceDuration: number;
  sourceWidth: number;
  sourceHeight: number;
  outputPath: string;
  /** Export only this output range; null exports the whole timeline. */
  range: { start: number; end: number } | null;
}

export interface ExportProgress {
  phase: 'preparing' | 'rendering' | 'encoding' | 'muxing' | 'done' | 'error' | 'cancelled';
  /** 0…1 */
  progress: number;
  framesRendered: number;
  totalFrames: number;
  message?: string;
}

export interface ProjectSummary {
  /** Absolute path of the project folder. */
  dir: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  duration: number;
  /** Absolute path of the poster frame, if one has been generated. */
  posterPath: string | null;
  width: number;
  height: number;
}

export interface ProbeResult {
  duration: number;
  width: number;
  height: number;
  frameRate: number;
  hasAudio: boolean;
  codec: string;
}

export interface AppSettings {
  language: 'zh-Hans' | 'en';
  theme: 'system' | 'light' | 'dark';
  countdownEnabled: boolean;
  countdownSeconds: number;
  defaultSaveDir: string;
  defaultFrameRate: 30 | 60;
  defaultQuality: 'compact' | 'high' | 'maximum';
  defaultCodec: 'h264' | 'hevc';
  recordsSystemAudio: boolean;
  recordsMicrophone: boolean;
  recordsCamera: boolean;
  hidesSelf: boolean;
  cursorSize: number;
  cursorClickEffect: boolean;
  autoZoomEnabled: boolean;
  shortcuts: Record<string, string>;
}

/** Channels the renderer may invoke (request/response). */
export const IPC = {
  captureSources: 'capture:sources',
  audioDevices: 'capture:audioDevices',
  recordingStart: 'recording:start',
  recordingStop: 'recording:stop',
  recordingCancel: 'recording:cancel',
  recordingProgress: 'recording:progress',
  exportStart: 'export:start',
  exportCancel: 'export:cancel',
  exportProgress: 'export:progress',
  projectCreate: 'project:create',
  projectOpen: 'project:open',
  projectSave: 'project:save',
  projectList: 'project:list',
  projectDelete: 'project:delete',
  projectReveal: 'project:reveal',
  projectImportMedia: 'project:importMedia',
  projectPoster: 'project:poster',
  probe: 'media:probe',
  settingsGet: 'settings:get',
  settingsSave: 'settings:save',
  dialogSaveFile: 'dialog:saveFile',
  dialogOpenFile: 'dialog:openFile',
  dialogOpenDir: 'dialog:openDir',
  shellOpenPath: 'shell:openPath',
  shellShowItem: 'shell:showItem',
  appInfo: 'app:info',
  windowMinimize: 'window:minimize',
  windowMaximize: 'window:maximize',
  windowClose: 'window:close',
  windowSetRecordingMode: 'window:setRecordingMode',
  pointerSample: 'pointer:sample',
} as const;

export interface AppInfo {
  version: string;
  electron: string;
  chrome: string;
  platform: string;
  /** True when WebCodecs H.264 encoding is available. */
  hardwareEncode: boolean;
}

export interface PointerSampleBatch {
  events: PointerEventRecord[];
  /** Recording-relative time of the last sample. */
  time: number;
}

/** Shape exposed on `window.dogsc` by the preload script. */
export interface DogscBridge {
  captureSources(): Promise<CaptureSources>;
  audioDevices(): Promise<AudioDeviceInfo[]>;

  recordingStart(request: RecordingStartRequest): Promise<{ dir: string }>;
  recordingStop(): Promise<RecordingResult | null>;
  recordingCancel(): Promise<void>;
  onRecordingProgress(handler: (progress: RecordingProgress) => void): () => void;

  exportStart(request: ExportRequest): Promise<boolean>;
  exportCancel(): Promise<void>;
  onExportProgress(handler: (progress: ExportProgress) => void): () => void;

  projectCreate(dir: string, project: RecorderProject): Promise<void>;
  projectOpen(dir: string): Promise<RecorderProject | null>;
  projectSave(dir: string, project: RecorderProject): Promise<void>;
  projectList(): Promise<ProjectSummary[]>;
  projectDelete(dir: string): Promise<void>;
  projectReveal(dir: string): Promise<void>;
  projectPoster(dir: string): Promise<string | null>;

  probe(filePath: string): Promise<ProbeResult | null>;

  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;

  saveFileDialog(options: {
    title?: string;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
  }): Promise<string | null>;
  openFileDialog(options: {
    title?: string;
    filters?: { name: string; extensions: string[] }[];
    multiple?: boolean;
  }): Promise<string[]>;
  openDirDialog(options: { title?: string; defaultPath?: string }): Promise<string | null>;

  openPath(target: string): Promise<void>;
  showItem(target: string): Promise<void>;

  appInfo(): Promise<AppInfo>;
  minimize(): void;
  maximize(): void;
  close(): void;
  setRecordingMode(enabled: boolean): Promise<void>;

  startPointerSampling(): Promise<void>;
  stopPointerSampling(): Promise<PointerSampleBatch | null>;
}
