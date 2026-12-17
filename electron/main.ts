/**
 * Electron main process.
 *
 * Responsibilities:
 * - window lifecycle and the recording-mode window shrink
 * - capture source enumeration (displays / windows)
 * - the recording session (screen + camera + mic writers, pointer sampling)
 * - the export session (offscreen renderer + WebCodecs + mp4 muxing)
 * - project persistence on disk
 *
 * All heavy media work happens in a hidden renderer window so WebCodecs and
 * OffscreenCanvas are available; the main process only orchestrates.
 */

import { app, BrowserWindow, dialog, ipcMain, screen, session, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';

import { IPC } from '../src/shared/ipc';
import type {
  AppInfo,
  AppSettings,
  CaptureSources,
  ExportProgress,
  ExportRequest,
  ProbeResult,
  ProjectSummary,
  RecordingProgress,
  RecordingResult,
  RecordingStartRequest,
} from '../src/shared/ipc';
import { type RecorderProject, createProject } from '../src/core/project';
import { loadSettings, saveSettings } from './settings';
import { allocateProjectDir, deleteProject, listProjects, readProject, writeProject } from './projects';
import { extractPoster, probeMedia } from './probe';
import { PointerSampler } from './pointer-sampler';
import { RecordingSession } from './recording';
import { ExportSession } from './export';

const isDev = !app.isPackaged;

let mainWindow: BrowserWindow | null = null;
let recording: RecordingSession | null = null;
let exporting: ExportSession | null = null;
let recordingProjectDir: string | null = null;
let lastRecordingRequest: RecordingStartRequest | null = null;
const pointerSampler = new PointerSampler();

/** Fallback request used when a recording finishes without a stored request. */
function defaultRecordingRequest(): RecordingStartRequest {
  return {
    sourceId: 'screen:primary',
    area: null,
    displayId: null,
    frameRate: 60,
    systemAudio: true,
    microphoneDeviceId: null,
    cameraDeviceId: null,
    hidesSelf: true,
    countdown: 0,
  };
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 840,
    minHeight: 600,
    show: false,
    backgroundColor: '#1b1b1a',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: '#e6e6e4',
      height: 40,
    },
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    mainWindow = null;
  });

  const devUrl = process.env.DOGSC_DEV_URL;
  if (isDev && devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
  return win;
}

/** Display-media handler so `getDisplayMedia` works without a picker. */
function installDisplayMediaHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      try {
        const { desktopCapturer } = await import('electron');
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
        const requested = (request as { frame?: { name?: string } }).frame?.name ?? '';
        const match = sources.find((s) => s.id === requested) ?? sources[0];
        callback({ video: match, audio: 'loopback' });
      } catch {
        callback({});
      }
    },
    { useSystemPicker: false },
  );
}

/** Builds the persisted project for a finished recording. */
function buildRecordedProject(
  title: string,
  result: RecordingResult,
  request: RecordingStartRequest,
): RecorderProject {
  const project = createProject(title);
  project.capture.source = request.sourceId.startsWith('window:')
    ? 'window'
    : request.area
      ? 'area'
      : request.sourceId === 'camera'
        ? 'cameraOnly'
        : 'display';
  project.capture.displayId = request.displayId;
  project.capture.area = request.area;
  project.capture.captureFrameRate = request.frameRate;
  project.capture.recordsSystemAudio = request.systemAudio;
  project.capture.recordsMicrophone = request.microphoneDeviceId !== null;
  project.capture.recordsCamera = request.cameraDeviceId !== null;
  project.capture.hidesSelf = request.hidesSelf;
  project.exportSettings.frameRate = request.frameRate;

  project.media = {
    screen: {
      relativePath: 'media/screen.mp4',
      startOffset: 0,
      sourceStartTime: 0,
      sourceTimeScale: null,
      sourceEndTime: result.duration,
    },
    camera: result.cameraPath
      ? {
          relativePath: 'media/camera.mp4',
          startOffset: 0,
          sourceStartTime: 0,
          sourceTimeScale: null,
          sourceEndTime: result.duration,
        }
      : null,
    microphone: result.microphonePath
      ? {
          relativePath: 'media/microphone.wav',
          startOffset: 0,
          sourceStartTime: 0,
          sourceTimeScale: null,
          sourceEndTime: result.duration,
        }
      : null,
    pointerEvents: result.pointerPath
      ? {
          relativePath: 'media/pointer.json',
          startOffset: 0,
          sourceStartTime: 0,
          sourceTimeScale: null,
          sourceEndTime: result.duration,
        }
      : null,
  };
  return project;
}

function registerIpc(): void {
  ipcMain.handle(IPC.captureSources, async (): Promise<CaptureSources> => {
    const { desktopCapturer } = await import('electron');
    const primaryId = screen.getPrimaryDisplay().id;
    const displays = screen.getAllDisplays().map((display, index) => ({
      id: String(display.id),
      name: `显示器 ${index + 1}`,
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
      scaleFactor: display.scaleFactor,
      isPrimary: display.id === primaryId,
    }));
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
    const windows = sources
      .filter((source) => source.name && !source.name.startsWith('DogSC'))
      .map((source) => ({
        id: source.id,
        name: source.name,
        appName: source.name.split(' — ').pop() ?? source.name,
        width: 0,
        height: 0,
      }));
    return { displays, windows };
  });

  ipcMain.handle(IPC.audioDevices, async () => []);

  ipcMain.handle(IPC.recordingStart, async (event, request: RecordingStartRequest) => {
    if (recording) throw new Error('已有录制正在进行');
    const settings = await loadSettings();
    const title = `录制 ${new Date().toLocaleString('zh-CN', { hour12: false })}`;
    const projectDir = await allocateProjectDir(title, settings.defaultSaveDir);
    recordingProjectDir = projectDir;
    lastRecordingRequest = request;

    recording = new RecordingSession({
      request,
      projectDir,
      onProgress: (progress: RecordingProgress) => {
        event.sender.send(IPC.recordingProgress, progress);
      },
    });
    await recording.start();

    // Cursor sampling runs against the captured display's physical rect.
    const display = request.displayId
      ? screen.getAllDisplays().find((d) => String(d.id) === request.displayId)
      : screen.getPrimaryDisplay();
    const bounds = display
      ? {
          x: display.bounds.x,
          y: display.bounds.y,
          width: Math.round(display.bounds.width * display.scaleFactor),
          height: Math.round(display.bounds.height * display.scaleFactor),
        }
      : { x: 0, y: 0, width: 1920, height: 1080 };
    pointerSampler.start(bounds);

    if (request.hidesSelf && mainWindow) mainWindow.hide();
    return { dir: projectDir };
  });

  ipcMain.handle(IPC.recordingStop, async (): Promise<RecordingResult | null> => {
    if (!recording) return null;
    const batch = pointerSampler.finish();
    const result = await recording.stop();
    recording = null;
    if (mainWindow) mainWindow.show();
    if (!result) return null;

    // Attach the sampled pointer track to the recording result.
    if (batch && batch.events.length > 0) {
      const pointerPath = path.join(result.projectDir, 'media', 'pointer.json');
      await fs.writeFile(pointerPath, JSON.stringify(batch.events), 'utf8');
      result.pointerPath = pointerPath;
    }

    // Persist the project so the editor can reopen it later.
    const title = path.basename(result.projectDir);
    const project = buildRecordedProject(title, result, lastRecordingRequest ?? defaultRecordingRequest());
    await writeProject(result.projectDir, project);
    void extractPoster(result.screenPath, path.join(result.projectDir, 'poster.jpg')).catch(
      () => undefined,
    );
    recordingProjectDir = result.projectDir;
    lastRecordingRequest = null;
    return result;
  });

  ipcMain.handle(IPC.recordingCancel, async () => {
    pointerSampler.stop();
    if (!recording) return;
    await recording.cancel();
    recording = null;
    recordingProjectDir = null;
    if (mainWindow) mainWindow.show();
  });

  ipcMain.handle(IPC.exportStart, async (event, request: ExportRequest) => {
    if (exporting) throw new Error('已有导出正在进行');
    exporting = new ExportSession({
      request,
      onProgress: (progress: ExportProgress) => {
        event.sender.send(IPC.exportProgress, progress);
      },
    });
    const ok = await exporting.start();
    exporting = null;
    return ok;
  });

  ipcMain.handle(IPC.exportCancel, async () => {
    if (!exporting) return;
    await exporting.cancel();
    exporting = null;
  });

  ipcMain.handle(IPC.projectCreate, async (_event, dir: string, project: RecorderProject) => {
    await writeProject(dir, project);
    return dir;
  });

  ipcMain.handle(IPC.projectOpen, async (_event, dir: string) => readProject(dir));

  ipcMain.handle(IPC.projectSave, async (_event, dir: string, project: RecorderProject) => {
    await writeProject(dir, project);
    return true;
  });

  ipcMain.handle(IPC.projectList, async (): Promise<ProjectSummary[]> => listProjects());

  ipcMain.handle(IPC.projectDelete, async (_event, dir: string) => {
    await deleteProject(dir);
    return true;
  });

  ipcMain.handle(IPC.projectReveal, async (_event, dir: string) => {
    shell.showItemInFolder(dir);
  });

  ipcMain.handle(IPC.projectPoster, async (_event, dir: string) => {
    const poster = path.join(dir, 'poster.jpg');
    return existsSync(poster) ? poster : null;
  });

  ipcMain.handle(IPC.probe, async (_event, filePath: string): Promise<ProbeResult | null> => {
    try {
      return await probeMedia(filePath);
    } catch {
      return null;
    }
  });

  ipcMain.handle(IPC.settingsGet, async (): Promise<AppSettings> => loadSettings());

  ipcMain.handle(IPC.settingsSave, async (_event, settings: AppSettings) => {
    await saveSettings(settings);
    return true;
  });

  ipcMain.handle(IPC.dialogSaveFile, async (_event, options) => {
    const result = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      title: options.title,
      defaultPath: options.defaultPath,
      filters: options.filters,
    });
    return result.canceled ? null : result.filePath;
  });

  ipcMain.handle(IPC.dialogOpenFile, async (_event, options) => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: options.title,
      filters: options.filters,
      properties: options.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle(IPC.dialogOpenDir, async (_event, options) => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: options.title,
      defaultPath: options.defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  ipcMain.handle(IPC.shellOpenPath, async (_event, target: string) => {
    await shell.openPath(target);
  });

  ipcMain.handle(IPC.shellShowItem, async (_event, target: string) => {
    shell.showItemInFolder(target);
  });

  ipcMain.handle(IPC.appInfo, async (): Promise<AppInfo> => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    platform: process.platform,
    hardwareEncode: true,
  }));

  ipcMain.handle(IPC.windowMinimize, () => mainWindow?.minimize());
  ipcMain.handle(IPC.windowMaximize, () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle(IPC.windowClose, () => mainWindow?.close());

  ipcMain.handle(IPC.windowSetRecordingMode, async (_event, enabled: boolean) => {
    if (!mainWindow) return;
    mainWindow.setAlwaysOnTop(enabled, 'screen-saver');
    mainWindow.setResizable(!enabled);
    if (enabled) mainWindow.setSize(420, 96, false);
    else mainWindow.setSize(1440, 900, false);
  });

  ipcMain.handle(IPC.pointerSample, async () => pointerSampler.drain());
  ipcMain.handle('pointer:start', async () => {
    const display = screen.getPrimaryDisplay();
    pointerSampler.start({
      x: display.bounds.x,
      y: display.bounds.y,
      width: Math.round(display.bounds.width * display.scaleFactor),
      height: Math.round(display.bounds.height * display.scaleFactor),
    });
  });
  ipcMain.handle('pointer:stop', async () => pointerSampler.finish());
}

app.whenReady().then(async () => {
  installDisplayMediaHandler();
  registerIpc();
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  pointerSampler.stop();
  if (recording) await recording.cancel().catch(() => undefined);
  if (exporting) await exporting.cancel().catch(() => undefined);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

export { buildRecordedProject, extractPoster, recordingProjectDir };
