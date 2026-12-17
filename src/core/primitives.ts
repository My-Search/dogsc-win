/**
 * Shared primitives for the DogSC project model.
 *
 * Everything here is plain data: no DOM, no Electron, no Node. The same module
 * is bundled into the renderer (preview) and the main process (export), so the
 * preview and the exported file are produced by one implementation.
 */

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A crop rectangle measured from the source's top-left corner, 0…1. */
export interface NormalizedCrop extends NormalizedRect {}

export interface CanvasDimensions {
  width: number;
  height: number;
}

export const clamp = (value: number, min: number, max: number): number =>
  Number.isFinite(value) ? Math.min(Math.max(value, min), max) : min;

export const clamp01 = (value: number): number => clamp(value, 0, 1);

export const lerp = (from: number, to: number, progress: number): number =>
  from + (to - from) * progress;

export const lerpPoint = (
  from: NormalizedPoint,
  to: NormalizedPoint,
  progress: number,
): NormalizedPoint => ({
  x: lerp(from.x, to.x, progress),
  y: lerp(from.y, to.y, progress),
});

/** Rounds to the nearest even integer, never below 2 — H.264 needs even edges. */
export const evenEdge = (value: number): number =>
  Math.max(Math.round(value / 2) * 2, 2);

export const point = (x: number, y: number): NormalizedPoint => ({ x, y });

export const centerPoint: NormalizedPoint = { x: 0.5, y: 0.5 };

export const fullCrop: NormalizedCrop = { x: 0, y: 0, width: 1, height: 1 };

export function clampCrop(crop: NormalizedCrop): NormalizedCrop {
  const width = clamp(crop.width, 0.02, 1);
  const height = clamp(crop.height, 0.02, 1);
  return {
    x: clamp(crop.x, 0, 1 - width),
    y: clamp(crop.y, 0, 1 - height),
    width,
    height,
  };
}

export function clampRect(rect: NormalizedRect): NormalizedRect {
  const width = clamp(rect.width, 0.01, 1);
  const height = clamp(rect.height, 0.01, 1);
  return {
    x: clamp(rect.x, 0, 1 - width),
    y: clamp(rect.y, 0, 1 - height),
    width,
    height,
  };
}

/** `#rrggbb` / `#rrggbbaa` / `#rgb` → `{ r, g, b, a }` with 0…255 channels. */
export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

const HEX_PATTERN = /^#?([0-9a-f]{3,8})$/i;

export function parseHexColor(value: string, fallback: RGBA = { r: 255, g: 255, b: 255, a: 1 }): RGBA {
  const match = HEX_PATTERN.exec(value.trim());
  if (!match) return fallback;
  let hex = match[1];
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (hex.length === 4) hex = hex.split('').map((c) => c + c).join('');
  if (hex.length !== 6 && hex.length !== 8) return fallback;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return { r, g, b, a };
}

export function toCssColor(value: string, alphaOverride?: number): string {
  const { r, g, b, a } = parseHexColor(value);
  const alpha = alphaOverride === undefined ? a : alphaOverride;
  return alpha >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${alpha})`;
}

export function withAlpha(value: string, alpha: number): string {
  return toCssColor(value, clamp01(alpha));
}

export function mixHex(from: string, to: string, progress: number): string {
  const a = parseHexColor(from);
  const b = parseHexColor(to);
  const t = clamp01(progress);
  const channel = (x: number, y: number) => Math.round(lerp(x, y, t));
  return `#${[channel(a.r, b.r), channel(a.g, b.g), channel(a.b, b.b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

/** Stable id generator; UUID v4 shape so persisted projects stay readable. */
export function newID(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function formatTimecode(seconds: number, frameRate = 60): string {
  const safe = Number.isFinite(seconds) ? Math.max(seconds, 0) : 0;
  const totalFrames = Math.round(safe * frameRate);
  const frames = totalFrames % frameRate;
  const totalSeconds = Math.floor(totalFrames / frameRate);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (v: number) => v.toString().padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}.${pad(frames)}` : `${pad(m)}:${pad(s)}.${pad(frames)}`;
}

export function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(seconds, 0) : 0;
  const total = Math.round(safe);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (v: number) => v.toString().padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 100 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}
