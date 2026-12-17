/**
 * Persisted app settings (`%APPDATA%/DogSC/settings.json`).
 */

import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import type { AppSettings } from '../src/shared/ipc';

const DEFAULTS: AppSettings = {
  language: 'zh-Hans',
  theme: 'system',
  countdownEnabled: false,
  countdownSeconds: 3,
  defaultSaveDir: '',
  defaultFrameRate: 60,
  defaultQuality: 'high',
  defaultCodec: 'h264',
  recordsSystemAudio: true,
  recordsMicrophone: false,
  recordsCamera: false,
  hidesSelf: true,
  cursorSize: 1.25,
  cursorClickEffect: true,
  autoZoomEnabled: true,
  shortcuts: {},
};

let cached: AppSettings | null = null;

function settingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

export async function loadSettings(): Promise<AppSettings> {
  if (cached) return cached;
  try {
    const raw = await fs.readFile(settingsPath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    cached = { ...DEFAULTS, ...parsed };
  } catch {
    cached = { ...DEFAULTS };
  }
  if (!cached.defaultSaveDir) {
    cached.defaultSaveDir = path.join(app.getPath('videos'), 'DogSC');
  }
  return cached;
}

export async function saveSettings(next: AppSettings): Promise<void> {
  cached = { ...DEFAULTS, ...next };
  await fs.mkdir(path.dirname(settingsPath()), { recursive: true });
  await fs.writeFile(settingsPath(), JSON.stringify(cached, null, 2), 'utf8');
}

export function settingsDefaults(): AppSettings {
  return { ...DEFAULTS };
}
