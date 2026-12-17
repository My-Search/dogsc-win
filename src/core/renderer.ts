/**
 * Canvas renderer. Consumes a `FrameScene` and paints it.
 *
 * The same function drives the live preview and the export pipeline: the
 * preview calls it on a visible canvas, the exporter on an OffscreenCanvas
 * whose frames are handed to WebCodecs. One implementation, one look.
 */

import type { FrameScene, Rect } from './scene';
import { paintBackground } from './backgrounds';
import { clamp01, toCssColor, withAlpha } from './primitives';

/** Both the visible preview canvas and the exporter's OffscreenCanvas. */
export type Canvas2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface RenderSources {
  /** Decoded screen frame for `scene.time`, already cropped by the caller. */
  screen: CanvasImageSource | null;
  /** Decoded camera frame. */
  camera: CanvasImageSource | null;
  /** Sticker images keyed by clip id. */
  stickers: Map<string, CanvasImageSource>;
  /** Video frames keyed by clip id. */
  videos: Map<string, CanvasImageSource>;
  /** Cursor bitmaps keyed by asset id. */
  cursors: Map<string, CanvasImageSource>;
}

export interface RenderOptions {
  /** Skip the background (used when compositing over a blurred screen). */
  skipBackground?: boolean;
  /** Draw the screen frame's shadow. */
  drawShadow?: boolean;
}

const roundedPath = (
  ctx: Canvas2DContext,
  rect: Rect,
  radius: number,
): void => {
  const r = Math.max(0, Math.min(radius, Math.min(rect.width, rect.height) / 2));
  ctx.beginPath();
  if (r <= 0.01) {
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    return;
  }
  ctx.moveTo(rect.x + r, rect.y);
  ctx.lineTo(rect.x + rect.width - r, rect.y);
  ctx.quadraticCurveTo(rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + r);
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height - r);
  ctx.quadraticCurveTo(
    rect.x + rect.width,
    rect.y + rect.height,
    rect.x + rect.width - r,
    rect.y + rect.height,
  );
  ctx.lineTo(rect.x + r, rect.y + rect.height);
  ctx.quadraticCurveTo(rect.x, rect.y + rect.height, rect.x, rect.y + rect.height - r);
  ctx.lineTo(rect.x, rect.y + r);
  ctx.quadraticCurveTo(rect.x, rect.y, rect.x + r, rect.y);
  ctx.closePath();
};

const ellipsePath = (ctx: Canvas2DContext, rect: Rect): void => {
  ctx.beginPath();
  ctx.ellipse(
    rect.x + rect.width / 2,
    rect.y + rect.height / 2,
    rect.width / 2,
    rect.height / 2,
    0,
    0,
    Math.PI * 2,
  );
};

/** Draws `source` into `rect` with aspect-fill, honouring a focus point. */
function drawAspectFill(
  ctx: Canvas2DContext,
  source: CanvasImageSource,
  rect: Rect,
  focus: { x: number; y: number },
  scale: number,
): void {
  const sourceWidth = 'videoWidth' in source
    ? (source as HTMLVideoElement).videoWidth
    : (source as HTMLImageElement).naturalWidth || (source as HTMLCanvasElement).width;
  const sourceHeight = 'videoHeight' in source
    ? (source as HTMLVideoElement).videoHeight
    : (source as HTMLImageElement).naturalHeight || (source as HTMLCanvasElement).height;
  if (!sourceWidth || !sourceHeight) return;

  const targetAspect = rect.width / rect.height;
  const sourceAspect = sourceWidth / sourceHeight;
  let drawWidth: number;
  let drawHeight: number;
  if (sourceAspect > targetAspect) {
    drawHeight = rect.height;
    drawWidth = drawHeight * sourceAspect;
  } else {
    drawWidth = rect.width;
    drawHeight = drawWidth / sourceAspect;
  }
  drawWidth *= scale;
  drawHeight *= scale;

  const x = rect.x + rect.width / 2 - drawWidth * focus.x;
  const y = rect.y + rect.height / 2 - drawHeight * focus.y;
  ctx.drawImage(source, x, y, drawWidth, drawHeight);
}

/** Paints one frame. */
export function renderScene(
  ctx: Canvas2DContext,
  scene: FrameScene,
  sources: RenderSources,
  options: RenderOptions = {},
): void {
  const { width, height } = scene.size;
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (!options.skipBackground) {
    paintBackground(ctx, scene.canvas.background, width, height, scene.time);
  }

  // --- screen -------------------------------------------------------------
  if (scene.screen && sources.screen) {
    const { rect, cornerRadius, borderWidth, borderColor, shadowStrength } = scene.screen;
    ctx.save();
    if (options.drawShadow !== false && shadowStrength > 0.001) {
      ctx.save();
      ctx.shadowColor = `rgba(0, 0, 0, ${0.55 * shadowStrength})`;
      ctx.shadowBlur = Math.max(rect.width, rect.height) * 0.06 * shadowStrength;
      ctx.shadowOffsetY = Math.max(rect.width, rect.height) * 0.018 * shadowStrength;
      roundedPath(ctx, rect, cornerRadius);
      ctx.fillStyle = '#000';
      ctx.fill();
      ctx.restore();
    }

    roundedPath(ctx, rect, cornerRadius);
    ctx.clip();
    drawAspectFill(ctx, sources.screen, rect, { x: 0.5, y: 0.5 }, 1);
    ctx.restore();

    if (borderWidth > 0.01) {
      ctx.save();
      roundedPath(ctx, rect, cornerRadius);
      ctx.strokeStyle = toCssColor(borderColor);
      ctx.lineWidth = borderWidth;
      ctx.stroke();
      ctx.restore();
    }
  }

  // --- mosaics (redaction) ------------------------------------------------
  for (const mosaic of scene.mosaics) {
    ctx.save();
    roundedPath(ctx, mosaic.rect, mosaic.cornerRadius);
    ctx.clip();
    if (mosaic.style === 'blur') {
      // A real blur needs the composited pixels; approximate with a scaled
      // redraw of the same region, which is what the macOS renderer does for
      // its "softening" preset.
      const region = mosaic.rect;
      if (sources.screen) {
        ctx.filter = `blur(${Math.max(2, region.width * 0.02 * (0.4 + mosaic.intensity))}px)`;
        drawAspectFill(ctx, sources.screen, region, { x: 0.5, y: 0.5 }, 1);
        ctx.filter = 'none';
      }
      ctx.fillStyle = `rgba(0, 0, 0, ${0.12 * mosaic.intensity})`;
      ctx.fillRect(region.x, region.y, region.width, region.height);
    } else {
      ctx.fillStyle = `rgba(0, 0, 0, ${mosaic.spotlightDimming})`;
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'destination-out';
      roundedPath(ctx, mosaic.rect, mosaic.cornerRadius);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }

  // --- videos -------------------------------------------------------------
  for (const video of scene.videos) {
    const source = sources.videos.get(video.clip.id);
    if (!source) continue;
    ctx.save();
    ctx.globalAlpha = video.opacity;
    if (video.maskShape === 'circle') ellipsePath(ctx, video.rect);
    else roundedPath(ctx, video.rect, video.cornerRadius);
    ctx.clip();
    drawAspectFill(ctx, source, video.rect, video.contentPosition, video.contentScale);
    ctx.restore();
  }

  // --- camera -------------------------------------------------------------
  if (scene.camera && sources.camera) {
    const camera = scene.camera;
    ctx.save();
    ctx.globalAlpha = camera.opacity;
    if (camera.shape === 'circle') ellipsePath(ctx, camera.rect);
    else roundedPath(ctx, camera.rect, camera.roundness * Math.min(camera.rect.width, camera.rect.height) / 2);
    ctx.clip();
    if (camera.mirrored) {
      ctx.translate(camera.rect.x * 2 + camera.rect.width, 0);
      ctx.scale(-1, 1);
    }
    drawAspectFill(ctx, sources.camera, camera.rect, camera.contentPosition, camera.contentScale);
    ctx.restore();

    if (camera.borderWidth > 0.01) {
      ctx.save();
      if (camera.shape === 'circle') ellipsePath(ctx, camera.rect);
      else roundedPath(ctx, camera.rect, camera.roundness * Math.min(camera.rect.width, camera.rect.height) / 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = camera.borderWidth;
      ctx.stroke();
      ctx.restore();
    }
  }

  // --- stickers -----------------------------------------------------------
  for (const sticker of scene.stickers) {
    const source = sources.stickers.get(sticker.clip.id);
    if (!source) continue;
    ctx.save();
    ctx.globalAlpha = sticker.opacity;
    const centerX = sticker.rect.x + sticker.rect.width / 2;
    const centerY = sticker.rect.y + sticker.rect.height / 2;
    ctx.translate(centerX, centerY);
    ctx.rotate((sticker.rotationDegrees * Math.PI) / 180);
    ctx.translate(-centerX, -centerY);
    if (sticker.shadowOpacity > 0.001) {
      ctx.shadowColor = `rgba(0, 0, 0, ${sticker.shadowOpacity})`;
      ctx.shadowBlur = sticker.shadowRadius;
      ctx.shadowOffsetX = sticker.shadowOffsetX;
      ctx.shadowOffsetY = sticker.shadowOffsetY;
    }
    roundedPath(ctx, sticker.rect, sticker.cornerRadius);
    ctx.clip();
    ctx.drawImage(source, sticker.rect.x, sticker.rect.y, sticker.rect.width, sticker.rect.height);
    ctx.restore();
  }

  // --- cursor -------------------------------------------------------------
  if (scene.cursor) {
    const cursor = scene.cursor;
    const bitmap = sources.cursors.get(cursor.assetID);
    const x = cursor.position.x * width;
    const y = cursor.position.y * height;
    ctx.save();
    ctx.globalAlpha = cursor.opacity;

    if (cursor.clickEffect) {
      const effect = cursor.clickEffect;
      const progress = clamp01(effect.progress);
      const radius = cursor.size * (0.6 + progress * 2.4) * effect.scale;
      ctx.save();
      ctx.globalAlpha = effect.opacity * (1 - progress);
      ctx.strokeStyle = withAlpha(effect.color, 1);
      ctx.lineWidth = Math.max(1.5, cursor.size * 0.12);
      if (effect.style === 'pulse') {
        ctx.beginPath();
        ctx.arc(x, y, radius * 0.7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (effect.style === 'glow') {
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        gradient.addColorStop(0, withAlpha(effect.color, 0.55));
        gradient.addColorStop(1, withAlpha(effect.color, 0));
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      } else if (effect.style === 'burst') {
        ctx.fillStyle = withAlpha(effect.color, 0.9);
        ctx.beginPath();
        ctx.arc(x, y, radius * 0.35, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (bitmap) {
      const size = cursor.size * cursor.pressScale;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(cursor.rotationRadians);
      ctx.drawImage(bitmap, -size * 0.12, -size * 0.12, size, size);
      ctx.restore();
    }
    ctx.restore();
  }

  ctx.restore();
}
