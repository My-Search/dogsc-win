/**
 * Frame scene evaluation: turns a project + time into a flat, renderer-agnostic
 * draw list. Both the live preview (canvas 2D) and the exporter (OffscreenCanvas
 * + WebCodecs) consume this same scene, which is what keeps them identical.
 */

import {
  type CameraStyle,
  type CanvasStyle,
  type CursorStyle,
  type NormalizedPoint,
  type RecorderProject,
  type StickerClip,
  type VideoClip,
  canvasPixelDimensions,
  overlayContains,
} from './project';
import { type ZoomSample, type ZoomTrack, sampleScreenMotion, sampleZoom } from './motion';
import { type PointerTrack, type PointerSample, evaluatePointer, resolvedCursorAsset } from './pointer';
import { clamp, clamp01, clampCrop, lerp } from './primitives';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenLayer {
  /** Destination rect on the canvas, in canvas pixels. */
  rect: Rect;
  /** Source crop in normalized source coordinates. */
  crop: { x: number; y: number; width: number; height: number };
  cornerRadius: number;
  borderWidth: number;
  borderColor: string;
  shadowStrength: number;
  /** 3D tilt applied by the screen motion style, in radians. */
  tiltX: number;
  tiltY: number;
  opacity: number;
}

export interface CursorLayer {
  position: NormalizedPoint;
  assetID: string;
  size: number;
  rotationRadians: number;
  pressScale: number;
  clickEffect: {
    style: CursorStyle['clickEffectStyle'];
    progress: number;
    color: string;
    opacity: number;
    scale: number;
  } | null;
  opacity: number;
}

export interface CameraLayer {
  rect: Rect;
  shape: CameraStyle['shape'];
  roundness: number;
  borderWidth: number;
  shadowStrength: number;
  mirrored: boolean;
  contentPosition: NormalizedPoint;
  contentScale: number;
  opacity: number;
}

export interface StickerLayer {
  clip: StickerClip;
  rect: Rect;
  rotationDegrees: number;
  opacity: number;
  cornerRadius: number;
  borderWidth: number;
  borderColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

export interface VideoLayer {
  clip: VideoClip;
  rect: Rect;
  opacity: number;
  cornerRadius: number;
  maskShape: VideoClip['maskShape'];
  mirrored: boolean;
  contentPosition: NormalizedPoint;
  contentScale: number;
}

export interface MosaicLayer {
  rect: Rect;
  cornerRadius: number;
  style: 'blur' | 'spotlight';
  intensity: number;
  spotlightDimming: number;
  opacity: number;
}

export interface FrameScene {
  time: number;
  /** Canvas size in output pixels. */
  size: { width: number; height: number };
  canvas: CanvasStyle;
  screen: ScreenLayer | null;
  camera: CameraLayer | null;
  cursor: CursorLayer | null;
  stickers: StickerLayer[];
  videos: VideoLayer[];
  mosaics: MosaicLayer[];
  /** Opening-sequence progress per element, 0…1 (1 = settled). */
  opening: { screen: number; camera: number; stickers: number };
  /** Screen 3D / focus motion progress, 0…1. */
  screenMotion: { scale: number; focus: NormalizedPoint; tiltX: number; tiltY: number };
}

export interface FrameSceneInput {
  project: RecorderProject;
  /** Output time in seconds. */
  time: number;
  /** Recorded frame size (before crop), used for `source` resolution. */
  sourcePixelSize: { width: number; height: number } | null;
  sourceAspectRatio: number | null;
  zoomTrack: ZoomTrack;
  pointerTrack: PointerTrack;
  /** Cached pointer sample for this time (avoids re-evaluating per layer). */
  pointerSample?: PointerSample | null;
}

/** Canvas size for the current project settings. */
export function sceneCanvasSize(input: FrameSceneInput): { width: number; height: number } {
  const { project, sourcePixelSize, sourceAspectRatio } = input;
  return canvasPixelDimensions(
    project.canvas,
    project.exportSettings.resolution,
    sourceAspectRatio,
    sourcePixelSize,
  );
}

function screenRect(
  canvas: CanvasStyle,
  size: { width: number; height: number },
  sourceAspectRatio: number | null,
  zoom: ZoomSample,
): Rect {
  const crop = clampCrop(canvas.crop);
  const aspect = sourceAspectRatio ?? 16 / 9;
  const padding = clamp(canvas.padding, 0, 0.4) * Math.min(size.width, size.height);
  const availableWidth = Math.max(size.width - padding * 2, 2);
  const availableHeight = Math.max(size.height - padding * 2, 2);

  // Fit the cropped source inside the padded area.
  const croppedAspect = aspect * (crop.width / crop.height);
  let width = availableWidth;
  let height = width / croppedAspect;
  if (height > availableHeight) {
    height = availableHeight;
    width = height * croppedAspect;
  }
  width *= clamp(canvas.contentScale, 0.2, 1.6);
  height *= clamp(canvas.contentScale, 0.2, 1.6);

  // Zoom: scale up around the focus point, then clamp so no empty edge shows.
  const scale = Math.max(zoom.scale, 1);
  const zoomedWidth = width * scale;
  const zoomedHeight = height * scale;
  const focus = zoom.focus;
  const centerX = size.width * clamp(canvas.contentPosition.x, 0, 1);
  const centerY = size.height * clamp(canvas.contentPosition.y, 0, 1);
  let x = centerX - zoomedWidth * focus.x;
  let y = centerY - zoomedHeight * focus.y;
  // Keep the zoomed frame covering the padded viewport.
  const minX = padding - (zoomedWidth - width) * 0;
  const maxX = size.width - padding - zoomedWidth;
  const maxY = size.height - padding - zoomedHeight;
  if (zoomedWidth <= availableWidth) {
    x = centerX - zoomedWidth / 2;
  } else {
    x = clamp(x, maxX, minX);
  }
  if (zoomedHeight <= availableHeight) {
    y = centerY - zoomedHeight / 2;
  } else {
    y = clamp(y, maxY, padding);
  }

  return { x, y, width: zoomedWidth, height: zoomedHeight };
}

function cameraRect(
  camera: CameraStyle,
  size: { width: number; height: number },
  zoom: ZoomSample,
): Rect {
  const shortEdge = Math.min(size.width, size.height);
  const base = clamp(camera.size, 0.08, 1) * shortEdge;
  const scale = lerp(1, clamp(camera.scaleDuringZoom, 0.2, 1.5), zoom.framingProgress);
  const width = base * scale;
  const aspect = camera.shape === 'portrait' ? 3 / 4 : camera.shape === 'landscape' ? 16 / 9 : 1;
  const height = width / aspect;
  const centerX = size.width * clamp(camera.position.x, 0, 1);
  const centerY = size.height * clamp(camera.position.y, 0, 1);
  return {
    x: clamp(centerX - width / 2, 0, Math.max(size.width - width, 0)),
    y: clamp(centerY - height / 2, 0, Math.max(size.height - height, 0)),
    width,
    height,
  };
}

function stickerRect(
  clip: StickerClip,
  size: { width: number; height: number },
  imageAspect: number,
): Rect {
  const width = clamp(clip.width, 0.02, 2) * size.width;
  const height = width / (imageAspect || 1);
  const centerX = size.width * clamp(clip.position.x, 0, 1);
  const centerY = size.height * clamp(clip.position.y, 0, 1);
  return { x: centerX - width / 2, y: centerY - height / 2, width, height };
}

function videoRect(
  clip: VideoClip,
  size: { width: number; height: number },
): Rect {
  const width = clamp(clip.width, 0.02, 2) * size.width;
  const height = width * (clip.aspect || 9 / 16);
  const centerX = size.width * clamp(clip.position.x, 0, 1);
  const centerY = size.height * clamp(clip.position.y, 0, 1);
  return { x: centerX - width / 2, y: centerY - height / 2, width, height };
}

function mosaicRect(
  clip: { sourceRect: { x: number; y: number; width: number; height: number } },
  screen: ScreenLayer | null,
  size: { width: number; height: number },
): Rect {
  const base = screen?.rect ?? { x: 0, y: 0, width: size.width, height: size.height };
  return {
    x: base.x + base.width * clip.sourceRect.x,
    y: base.y + base.height * clip.sourceRect.y,
    width: base.width * clip.sourceRect.width,
    height: base.height * clip.sourceRect.height,
  };
}

/** Builds the draw list for one output frame. */
export function evaluateFrameScene(input: FrameSceneInput): FrameScene {
  const { project, time, zoomTrack, pointerTrack } = input;
  const size = sceneCanvasSize(input);
  const zoom = sampleZoom(zoomTrack, time, {
    motion: project.motion,
    automaticFocus: input.pointerSample?.location ?? null,
  });
  const screenMotion = sampleScreenMotion(project.timeline.screenMotionClips, time, project.motion);
  const pointerSample =
    input.pointerSample !== undefined
      ? input.pointerSample
      : evaluatePointer(pointerTrack, time, project.motion, project.cursorStyle).cursor;

  const screen = project.capture.source === 'cameraOnly'
    ? null
    : {
        rect: screenRect(project.canvas, size, input.sourceAspectRatio, zoom),
        crop: clampCrop(project.canvas.crop),
        cornerRadius: clamp(project.canvas.cornerRadius, 0, 160),
        borderWidth: clamp(project.canvas.borderWidth, 0, 24),
        borderColor: project.canvas.borderColor,
        shadowStrength: clamp01(project.canvas.shadowStrength),
        tiltX: screenMotion.rotateX,
        tiltY: screenMotion.rotateY,
        opacity: 1,
      };

  const camera = project.camera.isHidden || project.capture.source === 'display' && !project.capture.recordsCamera
    ? null
    : {
        rect: cameraRect(project.camera, size, zoom),
        shape: project.camera.shape,
        roundness: clamp01(project.camera.roundness),
        borderWidth: clamp(project.camera.borderWidth, 0, 24),
        shadowStrength: clamp01(project.camera.shadowStrength),
        mirrored: project.camera.isMirrored,
        contentPosition: project.camera.contentPosition,
        contentScale: clamp(project.camera.contentScale, 0.5, 3),
        opacity: 1,
      };

  const cursor = buildCursorLayer(project.cursorStyle, pointerSample, size);

  const stickers = project.timeline.stickerClips
    .filter((clip) => overlayContains(clip.timing, time))
    .map((clip) => ({
      clip,
      rect: stickerRect(clip, size, clip.aspect ?? 1),
      rotationDegrees: clip.rotationDegrees,
      opacity: clamp01(clip.opacity),
      cornerRadius: clamp(clip.cornerRadius, 0, 200),
      borderWidth: clamp(clip.borderWidth, 0, 24),
      borderColor: clip.borderColor,
      shadowOpacity: clamp01(clip.shadowOpacity),
      shadowRadius: clamp(clip.shadowRadius, 0, 120),
      shadowOffsetX: clip.shadowOffsetX,
      shadowOffsetY: clip.shadowOffsetY,
    }));

  const videos = project.timeline.videoClips
    .filter((clip) => clip.opacity > 0 && overlayContains(clip.timing, time))
    .sort((a, b) => a.layerIndex - b.layerIndex)
    .map((clip) => ({
      clip,
      rect: videoRect(clip, size),
      opacity: clamp01(clip.opacity),
      cornerRadius: clamp(clip.maskCornerRadius, 0, 0.5) * Math.min(videoRect(clip, size).width, videoRect(clip, size).height),
      maskShape: clip.maskShape,
      mirrored: false,
      contentPosition: clip.contentPosition,
      contentScale: clamp(clip.contentScale, 0.5, 3),
    }));

  const mosaics = project.timeline.mosaicClips
    .filter((clip) => overlayContains(clip.timing, time))
    .map((clip) => ({
      rect: mosaicRect(clip, screen, size),
      cornerRadius: clamp(clip.cornerRadius, 0, 0.5) * Math.min(size.width, size.height) * 0.1,
      style: clip.style,
      intensity: clamp01(clip.intensity),
      spotlightDimming: clamp01(clip.spotlightDimming),
      opacity: 1,
    }));

  return {
    time,
    size,
    canvas: project.canvas,
    screen,
    camera,
    cursor,
    stickers,
    videos,
    mosaics,
    opening: { screen: 1, camera: 1, stickers: 1 },
    screenMotion: {
      scale: zoom.scale * screenMotion.scale,
      focus: zoom.focus,
      tiltX: screenMotion.rotateX,
      tiltY: screenMotion.rotateY,
    },
  };
}

function buildCursorLayer(
  style: CursorStyle,
  sample: PointerSample | null,
  size: { width: number; height: number },
): CursorLayer | null {
  if (!sample) return null;
  const assetID = resolvedCursorAsset(style, sample);
  if (assetID === 'system.hidden') return null;
  if (sample.isIdle && style.hideWhenIdle) return null;

  const clickEffect =
    sample.clickProgress !== null && style.clickEffectStyle !== 'none'
      ? {
          style: style.clickEffectStyle,
          progress: sample.clickProgress,
          color: style.clickColor ?? '#ffffff',
          opacity: clamp01(style.clickOpacity),
          scale: clamp(style.clickScale, 0.4, 3),
        }
      : null;

  return {
    position: sample.location,
    assetID,
    size: clamp(style.size, 0.25, 6) * Math.min(size.width, size.height) * 0.02,
    rotationRadians: sample.rotationRadians,
    pressScale: sample.pressScale,
    clickEffect,
    opacity: 1,
  };
}
