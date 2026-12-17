/**
 * Background presets: solid, gradient, wallpaper, pattern, dynamic and the
 * blurred-screen fallback. Everything is drawn procedurally so no binary
 * assets are needed and the export matches the preview exactly.
 */

import type { BackgroundSource } from './project';
import { clamp01, parseHexColor, toCssColor } from './primitives';

/** Both the visible preview canvas and the exporter's OffscreenCanvas. */
export type Canvas2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface WallpaperPreset {
  id: string;
  label: string;
  /** Two-stop gradient used as the wallpaper base. */
  from: string;
  to: string;
  angle: number;
}

export const WALLPAPERS: WallpaperPreset[] = [
  { id: 'graphite', label: '石墨', from: '#23262d', to: '#0e1013', angle: 145 },
  { id: 'sandstone', label: '砂岩', from: '#3a322b', to: '#171310', angle: 135 },
  { id: 'ocean', label: '深海', from: '#12303f', to: '#08131a', angle: 160 },
  { id: 'forest', label: '林间', from: '#1d2f26', to: '#0b1310', angle: 120 },
  { id: 'plum', label: '梅子', from: '#2f1f2c', to: '#120b11', angle: 150 },
  { id: 'paper', label: '纸白', from: '#f4f2ee', to: '#dcd8d0', angle: 135 },
  { id: 'mist', label: '薄雾', from: '#e8ecf1', to: '#c9d2dc', angle: 160 },
  { id: 'sunset', label: '落日', from: '#4a2a24', to: '#1a0f0d', angle: 170 },
];

export interface PatternPreset {
  id: string;
  label: string;
  /** Base spacing in canvas units at scale 1. */
  spacing: number;
  /** Draws one tile of the pattern. */
  draw: (ctx: Canvas2DContext, size: number, spacing: number, color: string) => void;
}

const gridTile = (ctx: Canvas2DContext, size: number, spacing: number, color: string) => {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, size / 1400);
  ctx.beginPath();
  for (let x = 0; x <= size; x += spacing) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
  }
  for (let y = 0; y <= size; y += spacing) {
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
  }
  ctx.stroke();
};

const dotTile = (ctx: Canvas2DContext, size: number, spacing: number, color: string) => {
  ctx.fillStyle = color;
  const radius = Math.max(1, spacing * 0.055);
  for (let x = spacing / 2; x <= size; x += spacing) {
    for (let y = spacing / 2; y <= size; y += spacing) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
};

const isometricTile = (ctx: Canvas2DContext, size: number, spacing: number, color: string) => {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, size / 1600);
  ctx.beginPath();
  const step = spacing;
  for (let i = -size; i <= size * 2; i += step) {
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.moveTo(i, 0);
    ctx.lineTo(i - size, size);
  }
  ctx.stroke();
};

export const PATTERNS: PatternPreset[] = [
  { id: 'obsidianGrid', label: '深色网格', spacing: 64, draw: gridTile },
  { id: 'engineeringWhiteGrid', label: '浅色网格', spacing: 64, draw: gridTile },
  { id: 'midnightDots', label: '深色点阵', spacing: 40, draw: dotTile },
  { id: 'architecturalDots', label: '浅色点阵', spacing: 40, draw: dotTile },
  { id: 'isometricMesh', label: '等角网格', spacing: 72, draw: isometricTile },
];

export interface DynamicPreset {
  id: string;
  label: string;
  draw: (ctx: Canvas2DContext, size: number, time: number, scale: number, opacity: number) => void;
}

/** Slow drifting grid — the "赛博微流网格" preset. */
const cyberDrift: DynamicPreset = {
  id: 'cyberDriftGrid',
  label: '赛博微流网格',
  draw: (ctx, size, time, scale, opacity) => {
    const spacing = 64 * scale;
    const drift = (time * 12) % spacing;
    ctx.save();
    ctx.globalAlpha = opacity * 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = Math.max(1, size / 1400);
    ctx.beginPath();
    for (let x = -spacing + drift; x <= size + spacing; x += spacing) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
    }
    for (let y = -spacing + drift * 0.6; y <= size + spacing; y += spacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
    }
    ctx.stroke();
    ctx.restore();
  },
};

/** Twinkling star field — the "星辉漫步点阵" preset. */
const starfield: DynamicPreset = {
  id: 'starfieldDots',
  label: '星辉漫步点阵',
  draw: (ctx, size, time, scale, opacity) => {
    const spacing = 46 * scale;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    let index = 0;
    for (let x = spacing / 2; x <= size; x += spacing) {
      for (let y = spacing / 2; y <= size; y += spacing) {
        index += 1;
        const phase = (time * 0.6 + index * 0.37) % 1;
        const alpha = opacity * (0.15 + 0.55 * Math.abs(Math.sin(phase * Math.PI)));
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1, spacing * 0.045), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  },
};

/** Soft aurora blobs — the "极光流体星云" preset. */
const aurora: DynamicPreset = {
  id: 'auroraFluid',
  label: '极光流体星云',
  draw: (ctx, size, time, scale, opacity) => {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const blobs = [
      { hue: 'rgba(90,180,255,0.35)', speed: 0.13, radius: 0.55, phase: 0 },
      { hue: 'rgba(150,110,255,0.3)', speed: 0.09, radius: 0.48, phase: 2.1 },
      { hue: 'rgba(80,230,200,0.22)', speed: 0.17, radius: 0.42, phase: 4.2 },
    ];
    for (const blob of blobs) {
      const cx = size * (0.5 + 0.32 * Math.sin(time * blob.speed + blob.phase));
      const cy = size * (0.5 + 0.28 * Math.cos(time * blob.speed * 1.3 + blob.phase));
      const radius = size * blob.radius * scale;
      const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      gradient.addColorStop(0, blob.hue);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = opacity;
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, size, size);
    }
    ctx.restore();
  },
};

export const DYNAMICS: DynamicPreset[] = [cyberDrift, starfield, aurora];

export function findWallpaper(id: string): WallpaperPreset {
  return WALLPAPERS.find((w) => w.id === id) ?? WALLPAPERS[0];
}

export function findPattern(id: string): PatternPreset {
  return PATTERNS.find((p) => p.id === id) ?? PATTERNS[0];
}

export function findDynamic(id: string): DynamicPreset {
  return DYNAMICS.find((d) => d.id === id) ?? DYNAMICS[0];
}

/**
 * Paints the canvas background. `blurredScreen` is handled by the caller,
 * which owns the decoded screen frame.
 */
export function paintBackground(
  ctx: Canvas2DContext,
  background: BackgroundSource,
  width: number,
  height: number,
  time: number,
): void {
  const size = Math.max(width, height);
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  switch (background.kind) {
    case 'solid': {
      ctx.fillStyle = toCssColor(background.color);
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'gradient': {
      const angle = ((background.angle % 360) * Math.PI) / 180;
      const dx = Math.cos(angle) * size;
      const dy = Math.sin(angle) * size;
      const gradient = ctx.createLinearGradient(
        width / 2 - dx / 2,
        height / 2 - dy / 2,
        width / 2 + dx / 2,
        height / 2 + dy / 2,
      );
      gradient.addColorStop(0, toCssColor(background.color));
      gradient.addColorStop(1, toCssColor(background.color2));
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'wallpaper': {
      const preset = findWallpaper(background.wallpaper);
      const angle = (preset.angle * Math.PI) / 180;
      const dx = Math.cos(angle) * size;
      const dy = Math.sin(angle) * size;
      const gradient = ctx.createLinearGradient(
        width / 2 - dx / 2,
        height / 2 - dy / 2,
        width / 2 + dx / 2,
        height / 2 + dy / 2,
      );
      gradient.addColorStop(0, preset.from);
      gradient.addColorStop(1, preset.to);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, width, height);
      break;
    }
    case 'pattern': {
      ctx.fillStyle = toCssColor(background.color);
      ctx.fillRect(0, 0, width, height);
      const preset = findPattern(background.pattern);
      const spacing = preset.spacing * clamp01(background.patternScale) * (size / 1080);
      ctx.globalAlpha = clamp01(background.patternOpacity) * 0.5;
      const light = parseHexColor(background.color).r > 128;
      preset.draw(ctx, size, Math.max(spacing, 8), light ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.14)');
      break;
    }
    case 'dynamic': {
      ctx.fillStyle = toCssColor(background.color);
      ctx.fillRect(0, 0, width, height);
      const preset = findDynamic(background.dynamic);
      preset.draw(ctx, size, time, clamp01(background.patternScale) || 1, clamp01(background.patternOpacity));
      break;
    }
    case 'blurredScreen': {
      // Caller paints the blurred screen; keep a neutral base underneath.
      ctx.fillStyle = toCssColor(background.color);
      ctx.fillRect(0, 0, width, height);
      break;
    }
  }
  ctx.restore();
}
