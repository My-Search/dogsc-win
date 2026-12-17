/**
 * Persisted project contract.
 *
 * Field names mirror the macOS `RecorderCore` model so a project authored on
 * either platform stays readable, but this port owns its own schema version:
 * `schemaVersion` is the Windows contract, `version` is kept for interop.
 */

import {
  type CanvasDimensions,
  type NormalizedCrop,
  type NormalizedPoint,
  centerPoint,
  clamp,
  clamp01,
  clampCrop,
  evenEdge,
  fullCrop,
} from './primitives';

export type { CanvasDimensions, NormalizedCrop, NormalizedPoint };

export const SCHEMA_VERSION = 1;
/** macOS project contract this port understands when importing. */
export const MACOS_PROJECT_VERSION = 28;

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

export type CanvasAspectRatio =
  | 'adaptive'
  | '16:9'
  | '4:3'
  | '9:16'
  | '1:1'
  | '3:4'
  | '2.39:1'
  | '1:2.39'
  | 'custom';

export const CANVAS_ASPECT_RATIOS: CanvasAspectRatio[] = [
  'adaptive',
  '16:9',
  '4:3',
  '9:16',
  '1:1',
  '3:4',
  '2.39:1',
  '1:2.39',
  'custom',
];

export const ASPECT_RATIO_LABELS: Record<CanvasAspectRatio, string> = {
  adaptive: '适应',
  '16:9': '16:9',
  '4:3': '4:3',
  '9:16': '9:16',
  '1:1': '1:1',
  '3:4': '3:4',
  '2.39:1': '2.39:1',
  '1:2.39': '1:2.39',
  custom: '自定义',
};

export type CanvasResolution = 'source' | '1080p' | '1440p' | '4K';

export const CANVAS_RESOLUTIONS: CanvasResolution[] = ['source', '1080p', '1440p', '4K'];

export const RESOLUTION_LABELS: Record<CanvasResolution, string> = {
  source: '原始素材',
  '1080p': '1080p',
  '1440p': '1440p',
  '4K': '4K',
};

const RESOLUTION_EDGES: Record<Exclude<CanvasResolution, 'source'>, { short: number; long: number }> = {
  '1080p': { short: 1080, long: 1920 },
  '1440p': { short: 1440, long: 2560 },
  '4K': { short: 2160, long: 3840 },
};

export interface CanvasCustomAspectRatio {
  width: number;
  height: number;
}

export type BackgroundKind =
  | 'solid'
  | 'gradient'
  | 'wallpaper'
  | 'pattern'
  | 'dynamic'
  | 'blurredScreen';

export interface BackgroundSource {
  kind: BackgroundKind;
  /** Solid colour or gradient start. */
  color: string;
  /** Gradient end. */
  color2: string;
  /** Gradient angle in degrees. */
  angle: number;
  /** Wallpaper preset id (see `backgrounds.ts`). */
  wallpaper: string;
  /** Pattern preset id. */
  pattern: string;
  /** Dynamic preset id. */
  dynamic: string;
  /** Pattern / dynamic density multiplier. */
  patternScale: number;
  /** Pattern / dynamic opacity. */
  patternOpacity: number;
}

export const defaultBackground = (): BackgroundSource => ({
  kind: 'gradient',
  color: '#1b1d22',
  color2: '#0d0e11',
  angle: 135,
  wallpaper: 'graphite',
  pattern: 'obsidianGrid',
  dynamic: 'cyberDriftGrid',
  patternScale: 1,
  patternOpacity: 1,
});

export type ScreenFrameStyle =
  | 'none'
  | 'windowLight'
  | 'windowDark'
  | 'browserLight'
  | 'browserDark'
  | 'devicePhone'
  | 'deviceTablet';

export const SCREEN_FRAME_STYLES: ScreenFrameStyle[] = [
  'none',
  'windowLight',
  'windowDark',
  'browserLight',
  'browserDark',
  'devicePhone',
  'deviceTablet',
];

export const SCREEN_FRAME_LABELS: Record<ScreenFrameStyle, string> = {
  none: '无外框',
  windowLight: '浅色窗口',
  windowDark: '深色窗口',
  browserLight: '浅色浏览器',
  browserDark: '深色浏览器',
  devicePhone: '手机',
  deviceTablet: '平板',
};

export interface CanvasStyle {
  aspectRatio: CanvasAspectRatio;
  customAspectRatio: CanvasCustomAspectRatio;
  background: BackgroundSource;
  /** Padding as a fraction of the canvas short edge (0…0.4). */
  padding: number;
  /** Screen content scale inside the padded area (0.2…1.6). */
  contentScale: number;
  contentPosition: NormalizedPoint;
  crop: NormalizedCrop;
  cornerRadius: number;
  borderWidth: number;
  borderColor: string;
  shadowStrength: number;
  backgroundBlur: number;
  insetOpacity: number;
  screenFrame: ScreenFrameStyle;
  screenFrameScale: number;
  screenFrameToolbarScale: number;
  screenFrameOuterCornerRadius: number | null;
  screenFrameContentCornerRadius: number | null;
  screenFrameTitle: string;
  screenFrameBrowserAddress: string;
}

export const defaultCanvasStyle = (): CanvasStyle => ({
  aspectRatio: 'adaptive',
  customAspectRatio: { width: 16, height: 9 },
  background: defaultBackground(),
  padding: 0.055,
  contentScale: 1,
  contentPosition: { ...centerPoint },
  crop: { ...fullCrop },
  cornerRadius: 24,
  borderWidth: 0,
  borderColor: '#ffffff',
  shadowStrength: 0.28,
  backgroundBlur: 0,
  insetOpacity: 0.125,
  screenFrame: 'none',
  screenFrameScale: 1,
  screenFrameToolbarScale: 1,
  screenFrameOuterCornerRadius: null,
  screenFrameContentCornerRadius: null,
  screenFrameTitle: '',
  screenFrameBrowserAddress: '',
});

export function resolvedAspectRatio(style: CanvasStyle): number | null {
  switch (style.aspectRatio) {
    case 'adaptive':
      return null;
    case '16:9':
      return 16 / 9;
    case '4:3':
      return 4 / 3;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case '3:4':
      return 3 / 4;
    case '2.39:1':
      return 2.39;
    case '1:2.39':
      return 1 / 2.39;
    case 'custom': {
      const { width, height } = style.customAspectRatio;
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return 16 / 9;
      }
      return width / height;
    }
  }
}

/**
 * Output pixel size for the canvas. `sourcePixelSize` is the recorded frame
 * size after crop; fixed ratios fit inside it and never upscale.
 */
export function canvasPixelDimensions(
  style: CanvasStyle,
  resolution: CanvasResolution,
  sourceAspectRatio: number | null,
  sourcePixelSize: CanvasDimensions | null,
): CanvasDimensions {
  const crop = clampCrop(style.crop);
  const source = sourcePixelSize ?? { width: 1920, height: 1080 };
  const croppedWidth = Math.max(source.width * crop.width, 2);
  const croppedHeight = Math.max(source.height * crop.height, 2);
  const ratio = resolvedAspectRatio(style);

  if (resolution === 'source') {
    if (ratio === null) {
      return { width: evenEdge(croppedWidth), height: evenEdge(croppedHeight) };
    }
    if (croppedWidth / croppedHeight >= ratio) {
      return { width: evenEdge(croppedHeight * ratio), height: evenEdge(croppedHeight) };
    }
    return { width: evenEdge(croppedWidth), height: evenEdge(croppedWidth / ratio) };
  }

  const preset = RESOLUTION_EDGES[resolution];
  if (ratio === null) {
    const adaptive = clamp(sourceAspectRatio ?? croppedWidth / croppedHeight, 0.2, 5);
    if (adaptive >= 1) {
      return { width: evenEdge(preset.long), height: evenEdge(preset.long / adaptive) };
    }
    return { width: evenEdge(preset.long * adaptive), height: evenEdge(preset.long) };
  }
  if (ratio >= 1) {
    return { width: evenEdge(preset.long), height: evenEdge(preset.long / ratio) };
  }
  return { width: evenEdge(preset.long * ratio), height: evenEdge(preset.long) };
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------

export type CameraShape = 'square' | 'circle' | 'rounded' | 'portrait' | 'landscape';

export const CAMERA_SHAPES: CameraShape[] = ['square', 'circle', 'rounded', 'portrait', 'landscape'];

export const CAMERA_SHAPE_LABELS: Record<CameraShape, string> = {
  square: '方形',
  circle: '圆形',
  rounded: '圆角',
  portrait: '竖版',
  landscape: '横版',
};

export interface CameraBeautySettings {
  enabled: boolean;
  smooth: number;
  brighten: number;
  warm: number;
}

export const defaultCameraBeauty = (): CameraBeautySettings => ({
  enabled: false,
  smooth: 0.35,
  brighten: 0.1,
  warm: 0.05,
});

export interface CameraStyle {
  isFullscreen: boolean;
  shape: CameraShape;
  position: NormalizedPoint;
  /** Width relative to the canvas short edge. */
  size: number;
  borderWidth: number;
  shadowStrength: number;
  roundness: number;
  isMirrored: boolean;
  isHidden: boolean;
  scaleDuringZoom: number;
  contentPosition: NormalizedPoint;
  contentScale: number;
  beauty: CameraBeautySettings;
}

export const defaultCameraStyle = (): CameraStyle => ({
  isFullscreen: false,
  shape: 'square',
  position: { x: 0.96, y: 0.47 },
  size: 0.29,
  borderWidth: 3,
  shadowStrength: 0.25,
  roundness: 0.5,
  isMirrored: true,
  isHidden: false,
  scaleDuringZoom: 0.7,
  contentPosition: { ...centerPoint },
  contentScale: 1,
  beauty: defaultCameraBeauty(),
});

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

export interface AudioStyle {
  isSystemMuted: boolean;
  isMicrophoneMuted: boolean;
  systemVolume: number;
  microphoneVolume: number;
  /** Peak normalisation across the finished mix. */
  normalizesLoudness: boolean;
}

export const defaultAudioStyle = (): AudioStyle => ({
  isSystemMuted: false,
  isMicrophoneMuted: false,
  systemVolume: 1,
  microphoneVolume: 1,
  normalizesLoudness: true,
});

// ---------------------------------------------------------------------------
// Cursor
// ---------------------------------------------------------------------------

export type CursorAssetID =
  | 'system.arrow'
  | 'system.automatic'
  | 'system.pointing-hand'
  | 'system.crosshair'
  | 'system.ibeam'
  | 'system.open-hand'
  | 'system.closed-hand'
  | 'system.not-allowed'
  | 'system.touch-dot'
  | 'system.hidden';

export const CURSOR_ASSETS: CursorAssetID[] = [
  'system.automatic',
  'system.arrow',
  'system.pointing-hand',
  'system.crosshair',
  'system.ibeam',
  'system.open-hand',
  'system.closed-hand',
  'system.not-allowed',
  'system.touch-dot',
  'system.hidden',
];

export const CURSOR_ASSET_LABELS: Record<CursorAssetID, string> = {
  'system.automatic': '跟随录制',
  'system.arrow': '箭头',
  'system.pointing-hand': '手型',
  'system.crosshair': '十字',
  'system.ibeam': '文本',
  'system.open-hand': '张开手',
  'system.closed-hand': '握拳',
  'system.not-allowed': '禁止',
  'system.touch-dot': '触摸点',
  'system.hidden': '隐藏',
};

export type CursorClickEffectStyle = 'ripple' | 'glow' | 'pulse' | 'burst' | 'none';

export const CURSOR_CLICK_EFFECTS: CursorClickEffectStyle[] = ['ripple', 'glow', 'pulse', 'burst', 'none'];

export const CURSOR_CLICK_EFFECT_LABELS: Record<CursorClickEffectStyle, string> = {
  ripple: '涟漪扩散',
  glow: '柔和光晕',
  pulse: '弹性双环',
  burst: '聚焦微闪',
  none: '无效果',
};

export const CURSOR_CLICK_EFFECT_DURATION: Record<CursorClickEffectStyle, number> = {
  ripple: 0.36,
  glow: 0.32,
  pulse: 0.38,
  burst: 0.22,
  none: 0,
};

export interface CursorStyle {
  assetID: CursorAssetID;
  size: number;
  hideWhenIdle: boolean;
  idleDelay: number;
  clickEffectStyle: CursorClickEffectStyle;
  clickColor: string | null;
  clickOpacity: number;
  clickScale: number;
  motionTiltStrength: number;
  pressesOnClick: boolean;
}

export const defaultCursorStyle = (): CursorStyle => ({
  assetID: 'system.automatic',
  size: 1.25,
  hideWhenIdle: false,
  idleDelay: 1.2,
  clickEffectStyle: 'ripple',
  clickColor: null,
  clickOpacity: 0.8,
  clickScale: 1,
  motionTiltStrength: 2,
  pressesOnClick: true,
});

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

export type ScreenMotionStyle = 'none' | 'focused' | 'cinematic' | 'tilt3d';
export type CursorMotionStyle = 'none' | 'smooth' | 'snappy';

export const SCREEN_MOTION_LABELS: Record<ScreenMotionStyle, string> = {
  none: '静止',
  focused: '聚焦',
  cinematic: '电影感',
  tilt3d: '3D 倾斜',
};

export const CURSOR_MOTION_LABELS: Record<CursorMotionStyle, string> = {
  none: '直接',
  smooth: '平滑',
  snappy: '跟手',
};

export type ZoomEasingPreset = 'linear' | 'quadratic' | 'cubic' | 'quintic' | 'spring' | 'custom';

export const ZOOM_EASING_LABELS: Record<ZoomEasingPreset, string> = {
  linear: '线性',
  quadratic: '二次方缓动',
  cubic: '三次方缓动',
  quintic: '五次平滑',
  spring: '弹簧',
  custom: '自定义曲线',
};

export interface ZoomBezierCurve {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export const BEZIER_PRESETS: Record<Exclude<ZoomEasingPreset, 'spring'>, ZoomBezierCurve> = {
  linear: { x1: 0, y1: 0, x2: 1, y2: 1 },
  quadratic: { x1: 0.45, y1: 0, x2: 0.55, y2: 1 },
  cubic: { x1: 0.65, y1: 0, x2: 0.35, y2: 1 },
  quintic: { x1: 0.82, y1: 0, x2: 0.18, y2: 1 },
  custom: { x1: 0.65, y1: 0, x2: 0.35, y2: 1 },
};

export const SLOW_PUSH_CURVE: ZoomBezierCurve = { x1: 0.28, y1: 0.08, x2: 0.72, y2: 0.92 };

export interface MotionStyle {
  screen: ScreenMotionStyle;
  cursor: CursorMotionStyle;
  screenSpringMass: number;
  screenSpringStiffness: number;
  screenSpringDamping: number;
  cursorSpringMass: number;
  cursorSpringStiffness: number;
  cursorSpringDamping: number;
  defaultZoomEasing: ZoomEasingPreset;
  defaultZoomTransitionDuration: number;
  defaultZoomScale: number | null;
}

export const defaultMotionStyle = (): MotionStyle => ({
  screen: 'focused',
  cursor: 'smooth',
  screenSpringMass: 2.4,
  screenSpringStiffness: 210,
  screenSpringDamping: 42,
  cursorSpringMass: 2.8,
  cursorSpringStiffness: 450,
  cursorSpringDamping: 66,
  defaultZoomEasing: 'spring',
  defaultZoomTransitionDuration: 0.7,
  defaultZoomScale: null,
});

// ---------------------------------------------------------------------------
// Opening sequence
// ---------------------------------------------------------------------------

export type OpeningSequencePreset = 'converge' | 'sideSlide' | 'light3D';
export type OpeningSequenceElement = 'screen' | 'camera' | 'stickers';
export type ElementMotionCurve = 'swift' | 'gentle' | 'spring';

export const OPENING_PRESET_LABELS: Record<OpeningSequencePreset, string> = {
  converge: '聚拢',
  sideSlide: '侧滑',
  light3D: '轻 3D',
};

export const OPENING_ELEMENT_LABELS: Record<OpeningSequenceElement, string> = {
  screen: '屏幕',
  camera: '摄像头',
  stickers: '贴图',
};

export const ELEMENT_MOTION_LABELS: Record<ElementMotionCurve, string> = {
  swift: '利落',
  gentle: '柔和',
  spring: '弹性',
};

export interface OpeningSequence {
  isEnabled: boolean;
  preset: OpeningSequencePreset;
  motionCurve: ElementMotionCurve;
  duration: number;
  stagger: number;
  includedElements: OpeningSequenceElement[];
  elementOrder: OpeningSequenceElement[];
}

export const defaultOpeningSequence = (): OpeningSequence => ({
  isEnabled: false,
  preset: 'light3D',
  motionCurve: 'swift',
  duration: 2.2,
  stagger: 0.16,
  includedElements: ['screen', 'camera', 'stickers'],
  elementOrder: ['screen', 'camera', 'stickers'],
});

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export type ExportVideoCodec = 'h264' | 'hevc';
export type ExportQuality = 'compact' | 'high' | 'maximum';
export type OutputFrameRate = 30 | 60;

export const EXPORT_CODEC_LABELS: Record<ExportVideoCodec, string> = {
  h264: 'H.264',
  hevc: 'HEVC',
};

export const EXPORT_QUALITY_LABELS: Record<ExportQuality, string> = {
  compact: '体积优先',
  high: '高质量',
  maximum: '极致',
};

export const EXPORT_QUALITY_DETAIL: Record<ExportQuality, string> = {
  compact: '文件更小，适合快速分享',
  high: '兼顾画质和文件大小',
  maximum: '保留更多细节，文件更大',
};

/** Bits per pixel per frame, used to derive the encoder bitrate. */
export const QUALITY_BITS_PER_PIXEL: Record<ExportQuality, number> = {
  compact: 0.055,
  high: 0.11,
  maximum: 0.2,
};

export interface ExportSettings {
  frameRate: OutputFrameRate;
  resolution: CanvasResolution;
  videoCodec: ExportVideoCodec;
  quality: ExportQuality;
}

export const defaultExportSettings = (): ExportSettings => ({
  frameRate: 60,
  resolution: 'source',
  videoCodec: 'h264',
  quality: 'high',
});

/** H.264 level 5.1 caps the long edge at 4096; HEVC keeps native pixels. */
export function outputDimensions(settings: ExportSettings, requested: CanvasDimensions): CanvasDimensions {
  if (settings.videoCodec !== 'h264') return requested;
  const longest = Math.max(requested.width, requested.height);
  if (longest <= 4096) return requested;
  const scale = 4096 / longest;
  return {
    width: evenEdge(requested.width * scale),
    height: evenEdge(requested.height * scale),
  };
}

export function exportBitrate(
  settings: ExportSettings,
  dimensions: CanvasDimensions,
): number {
  const bpp = QUALITY_BITS_PER_PIXEL[settings.quality];
  const raw = dimensions.width * dimensions.height * settings.frameRate * bpp;
  return Math.round(clamp(raw, 1_500_000, 120_000_000));
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

export interface OverlayTiming {
  startTime: number;
  duration: number;
}

export const overlayEnd = (timing: OverlayTiming): number => timing.startTime + timing.duration;

export const overlayContains = (timing: OverlayTiming, time: number): boolean =>
  time >= timing.startTime && time < overlayEnd(timing);

export type MotionPaceMode = 'hold' | 'slowPush';

export const PACE_MODE_LABELS: Record<MotionPaceMode, string> = {
  hold: '定格聚焦',
  slowPush: '缓缓推进',
};

export type ZoomKeyframeOrigin = 'automatic' | 'manual';

export interface ZoomClip {
  id: string;
  startTime: number;
  endTime: number;
  scale: number;
  focus: NormalizedPoint;
  /** Automatic clips follow the pointer-derived focus; manual clips keep `focus`. */
  origin: ZoomKeyframeOrigin;
  paceMode: MotionPaceMode;
  easing: ZoomEasingPreset;
  customCurve: ZoomBezierCurve;
  enterDuration: number;
  exitDuration: number;
  enterProgressOffset: number;
  exitProgressOffset: number;
  preferredEnterDuration: number | null;
  preferredExitDuration: number | null;
}

export const zoomEffectEnd = (clip: ZoomClip): number => clip.endTime + clip.exitDuration;

export interface ScreenMotionClip {
  id: string;
  startTime: number;
  endTime: number;
  /** Rotation around the vertical axis, radians. */
  rotateY: number;
  /** Rotation around the horizontal axis, radians. */
  rotateX: number;
  /** Additional uniform scale, 1 = unchanged. */
  scale: number;
  /** Vertical offset in canvas-normalised units. */
  offsetY: number;
  paceMode: MotionPaceMode;
  easing: ZoomEasingPreset;
  customCurve: ZoomBezierCurve;
  enterDuration: number;
  exitDuration: number;
}

export interface CameraMotionClip {
  id: string;
  startTime: number;
  endTime: number;
  /** Multiplier applied to the authored camera size. */
  scale: number;
  /** Offset in canvas-normalised units. */
  offset: NormalizedPoint;
  /** 0…1 opacity multiplier. */
  opacity: number;
  paceMode: MotionPaceMode;
  easing: ZoomEasingPreset;
  customCurve: ZoomBezierCurve;
  enterDuration: number;
  exitDuration: number;
}

export type MosaicEffectStyle = 'blur' | 'spotlight';
export type MosaicTransitionStyle = 'none' | 'linear' | 'smooth';

export interface MosaicClip {
  id: string;
  timing: OverlayTiming;
  sourceRect: { x: number; y: number; width: number; height: number };
  cornerRadius: number;
  style: MosaicEffectStyle;
  intensity: number;
  spotlightDimming: number;
  transitionStyle: MosaicTransitionStyle;
  transitionInDuration: number;
  transitionOutDuration: number;
}

export type StickerAnimationPreset =
  | 'none'
  | 'fade'
  | 'pop'
  | 'slideLeft'
  | 'slideRight'
  | 'slideUp'
  | 'slideDown'
  | 'slideTopLeft'
  | 'slideTopRight'
  | 'slideBottomLeft'
  | 'slideBottomRight';

export const STICKER_ANIMATION_LABELS: Record<StickerAnimationPreset, string> = {
  none: '无',
  fade: '淡入',
  pop: '弹出',
  slideLeft: '从左滑入',
  slideRight: '从右滑入',
  slideUp: '从下滑入',
  slideDown: '从上滑入',
  slideTopLeft: '左上滑入',
  slideTopRight: '右上滑入',
  slideBottomLeft: '左下滑入',
  slideBottomRight: '右下滑入',
};

export interface StickerClip {
  id: string;
  timing: OverlayTiming;
  /** Project-relative path inside the package. */
  relativePath: string;
  position: NormalizedPoint;
  width: number;
  /** Image aspect ratio (height / width); resolved when the sticker is added. */
  aspect: number;
  rotationDegrees: number;
  opacity: number;
  cornerRadius: number;
  borderWidth: number;
  borderColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  animation: StickerAnimationPreset;
  animationDuration: number;
}

export type AnimationPropertyValue = string | number | boolean;

export interface AnimationClip {
  id: string;
  timing: OverlayTiming;
  /** Project-relative HTML motion page. */
  relativePath: string;
  position: NormalizedPoint;
  width: number;
  height: number;
  opacity: number;
  properties: Record<string, AnimationPropertyValue>;
  soundPath: string | null;
}

export type VideoMaskShape = 'rectangle' | 'rounded' | 'circle';
export type VideoCameraMode = 'videoInFront' | 'pictureInPicture';

export interface VideoClip {
  id: string;
  timing: OverlayTiming;
  /** Absolute path or project-relative for package media. */
  sourcePath: string;
  sourceStart: number;
  playbackRate: number;
  position: NormalizedPoint;
  width: number;
  aspect: number;
  opacity: number;
  volume: number;
  layerIndex: number;
  maskShape: VideoMaskShape;
  maskCornerRadius: number;
  contentPosition: NormalizedPoint;
  contentScale: number;
  cameraMode: VideoCameraMode;
  isFreezeFrame: boolean;
}

export interface AudioClip {
  id: string;
  timing: OverlayTiming;
  sourcePath: string;
  sourceStart: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
}

export type SubtitleAlignment = 'left' | 'center' | 'right';

export interface SubtitleCue {
  id: string;
  timing: OverlayTiming;
  text: string;
  secondaryText: string;
}

export interface SubtitleStyle {
  fontSize: number;
  color: string;
  backgroundOpacity: number;
  alignment: SubtitleAlignment;
  bottomInset: number;
  maxWidth: number;
}

export const defaultSubtitleStyle = (): SubtitleStyle => ({
  fontSize: 0.045,
  color: '#ffffff',
  backgroundOpacity: 0.55,
  alignment: 'center',
  bottomInset: 0.08,
  maxWidth: 0.8,
});

export type MediaAssetKind = 'video' | 'image' | 'audio' | 'animation';

export interface MediaAsset {
  id: string;
  path: string;
  kind: MediaAssetKind;
  name: string;
  importedAt: string;
}

export interface SegmentSceneStyle {
  canvas: CanvasStyle;
  camera: CameraStyle;
  cursor: CursorStyle;
  motion: MotionStyle;
  presetID: string | null;
  presetName: string | null;
}

export interface RecordingSegment {
  id: string;
  sourceStart: number;
  sourceDuration: number;
  playbackRate: number;
  /** Set when this segment plays an inserted file instead of the recording. */
  media: InsertedMedia | null;
  /** nil retains the legacy primary recording. Ignored for inserted media. */
  sourceID: string | null;
  sceneStyle: SegmentSceneStyle | null;
  crop: NormalizedCrop | null;
  isFreezeFrame?: boolean;
}

export interface InsertedMedia {
  path: string;
  fileDuration: number;
  name: string;
  usesFrameStyle: boolean;
  imagePath: string | null;
  sourceAspectRatio: number | null;
}

export type SourceSequence = { kind: 'fullRecording' } | { kind: 'edited'; segments: RecordingSegment[] };

export const segmentOutputDuration = (segment: RecordingSegment): number =>
  segment.playbackRate > 0 ? segment.sourceDuration / segment.playbackRate : segment.sourceDuration;

export interface ProjectTimeline {
  sourceSequence: SourceSequence;
  zoomClips: ZoomClip[];
  screenMotionClips: ScreenMotionClip[];
  cameraMotionClips: CameraMotionClip[];
  mosaicClips: MosaicClip[];
  stickerClips: StickerClip[];
  animationClips: AnimationClip[];
  audioClips: AudioClip[];
  videoClips: VideoClip[];
  subtitleCues: SubtitleCue[];
  subtitleStyle: SubtitleStyle;
  mediaAssets: MediaAsset[];
}

export const defaultTimeline = (): ProjectTimeline => ({
  sourceSequence: { kind: 'fullRecording' },
  zoomClips: [],
  screenMotionClips: [],
  cameraMotionClips: [],
  mosaicClips: [],
  stickerClips: [],
  animationClips: [],
  audioClips: [],
  videoClips: [],
  subtitleCues: [],
  subtitleStyle: defaultSubtitleStyle(),
  mediaAssets: [],
});

// ---------------------------------------------------------------------------
// Capture configuration
// ---------------------------------------------------------------------------

export type CaptureSource = 'display' | 'window' | 'area' | 'cameraOnly';

export const CAPTURE_SOURCE_LABELS: Record<CaptureSource, string> = {
  display: '整块屏幕',
  window: '单个窗口',
  area: '自选区域',
  cameraOnly: '仅摄像头',
};

export type CaptureCodec = 'h264' | 'hevc';
export type CaptureResolutionLimit = 'native' | '4K' | '1080p';

export const CAPTURE_RESOLUTION_LABELS: Record<CaptureResolutionLimit, string> = {
  native: '原始分辨率',
  '4K': '最高 4K',
  '1080p': '最高 1080p',
};

export interface CaptureConfiguration {
  source: CaptureSource;
  displayId: string | null;
  displayName: string | null;
  windowId: string | null;
  windowName: string | null;
  area: { x: number; y: number; width: number; height: number } | null;
  captureFrameRate: OutputFrameRate;
  captureResolutionLimit: CaptureResolutionLimit;
  captureCodec: CaptureCodec;
  recordsSystemAudio: boolean;
  recordsMicrophone: boolean;
  microphoneDeviceId: string | null;
  microphoneDeviceName: string | null;
  recordsCamera: boolean;
  cameraDeviceId: string | null;
  cameraDeviceName: string | null;
  cameraWidth: number | null;
  cameraHeight: number | null;
  /** Hide the DogSC window itself while recording. */
  hidesSelf: boolean;
}

export const defaultCaptureConfiguration = (): CaptureConfiguration => ({
  source: 'display',
  displayId: null,
  displayName: null,
  windowId: null,
  windowName: null,
  area: null,
  captureFrameRate: 60,
  captureResolutionLimit: 'native',
  captureCodec: 'h264',
  recordsSystemAudio: true,
  recordsMicrophone: false,
  microphoneDeviceId: null,
  microphoneDeviceName: null,
  recordsCamera: false,
  cameraDeviceId: null,
  cameraDeviceName: null,
  cameraWidth: null,
  cameraHeight: null,
  hidesSelf: true,
});

// ---------------------------------------------------------------------------
// Media manifest
// ---------------------------------------------------------------------------

export interface MediaReference {
  relativePath: string;
  startOffset: number;
  sourceStartTime: number;
  sourceTimeScale: number | null;
  sourceEndTime: number | null;
}

export interface ProjectMediaManifest {
  screen: MediaReference;
  camera: MediaReference | null;
  microphone: MediaReference | null;
  pointerEvents: MediaReference | null;
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

export interface RecordingMarker {
  id: string;
  time: number;
  note: string;
}

export interface RecorderProject {
  schemaVersion: number;
  /** macOS interop version; kept so imported projects round-trip. */
  version: number;
  title: string;
  createdAt: string;
  capture: CaptureConfiguration;
  canvas: CanvasStyle;
  camera: CameraStyle;
  audio: AudioStyle;
  motion: MotionStyle;
  openingSequence: OpeningSequence;
  cursorStyle: CursorStyle;
  exportSettings: ExportSettings;
  timeline: ProjectTimeline;
  media: ProjectMediaManifest | null;
  recordingMarkers: RecordingMarker[];
}

export function createProject(title = '未命名录制'): RecorderProject {
  return {
    schemaVersion: SCHEMA_VERSION,
    version: MACOS_PROJECT_VERSION,
    title,
    createdAt: new Date().toISOString(),
    capture: defaultCaptureConfiguration(),
    canvas: defaultCanvasStyle(),
    camera: defaultCameraStyle(),
    audio: defaultAudioStyle(),
    motion: defaultMotionStyle(),
    openingSequence: defaultOpeningSequence(),
    cursorStyle: defaultCursorStyle(),
    exportSettings: defaultExportSettings(),
    timeline: defaultTimeline(),
    media: null,
    recordingMarkers: [],
  };
}

/** Total output duration of the edited recording, in seconds. */
export function timelineDuration(project: RecorderProject, sourceDuration: number): number {
  const sequence = project.timeline.sourceSequence;
  if (sequence.kind === 'fullRecording') return Math.max(sourceDuration, 0);
  return sequence.segments.reduce((total, segment) => total + segmentOutputDuration(segment), 0);
}

/** Maps an output time to the source time it should display. */
export function sourceTimeAt(
  project: RecorderProject,
  outputTime: number,
  sourceDuration: number,
): { segment: RecordingSegment | null; sourceTime: number } {
  const sequence = project.timeline.sourceSequence;
  if (sequence.kind === 'fullRecording') {
    return { segment: null, sourceTime: clamp(outputTime, 0, Math.max(sourceDuration, 0)) };
  }
  let cursor = 0;
  for (const segment of sequence.segments) {
    const span = segmentOutputDuration(segment);
    if (outputTime < cursor + span || segment === sequence.segments[sequence.segments.length - 1]) {
      const local = clamp(outputTime - cursor, 0, span);
      return { segment, sourceTime: segment.sourceStart + local * segment.playbackRate };
    }
    cursor += span;
  }
  return { segment: null, sourceTime: 0 };
}

/** Output time at which a segment starts. */
export function segmentOutputStart(project: RecorderProject, segmentID: string): number {
  const sequence = project.timeline.sourceSequence;
  if (sequence.kind === 'fullRecording') return 0;
  let cursor = 0;
  for (const segment of sequence.segments) {
    if (segment.id === segmentID) return cursor;
    cursor += segmentOutputDuration(segment);
  }
  return 0;
}

export function clampProject(project: RecorderProject): RecorderProject {
  const canvas = project.canvas;
  canvas.padding = clamp(canvas.padding, 0, 0.4);
  canvas.contentScale = clamp(canvas.contentScale, 0.2, 1.6);
  canvas.cornerRadius = clamp(canvas.cornerRadius, 0, 160);
  canvas.borderWidth = clamp(canvas.borderWidth, 0, 40);
  canvas.shadowStrength = clamp01(canvas.shadowStrength);
  canvas.backgroundBlur = clamp(canvas.backgroundBlur, 0, 1);
  canvas.insetOpacity = clamp01(canvas.insetOpacity);
  canvas.screenFrameScale = clamp(canvas.screenFrameScale, 0.6, 1.6);
  canvas.screenFrameToolbarScale = clamp(canvas.screenFrameToolbarScale, 0.65, 1.6);
  canvas.crop = clampCrop(canvas.crop);
  canvas.background.patternScale = clamp(canvas.background.patternScale, 0.4, 6);
  canvas.background.patternOpacity = clamp01(canvas.background.patternOpacity);

  const camera = project.camera;
  camera.size = clamp(camera.size, 0.08, 1);
  camera.roundness = clamp01(camera.roundness);
  camera.borderWidth = clamp(camera.borderWidth, 0, 24);
  camera.shadowStrength = clamp01(camera.shadowStrength);
  camera.scaleDuringZoom = clamp(camera.scaleDuringZoom, 0.2, 1.5);
  camera.contentScale = clamp(camera.contentScale, 0.5, 3);

  const cursor = project.cursorStyle;
  cursor.size = clamp(cursor.size, 0.25, 6);
  cursor.idleDelay = clamp(cursor.idleDelay, 0.2, 8);
  cursor.clickOpacity = clamp(cursor.clickOpacity, 0.05, 1);
  cursor.clickScale = clamp(cursor.clickScale, 0.4, 3);
  cursor.motionTiltStrength = clamp(cursor.motionTiltStrength, 2, 4);

  const audio = project.audio;
  audio.systemVolume = clamp01(audio.systemVolume);
  audio.microphoneVolume = clamp01(audio.microphoneVolume);

  const motion = project.motion;
  motion.defaultZoomTransitionDuration = clamp(motion.defaultZoomTransitionDuration, 0, 5);

  const opening = project.openingSequence;
  opening.duration = clamp(opening.duration, 0.4, 8);
  opening.stagger = clamp(opening.stagger, 0, 1.2);

  return project;
}
