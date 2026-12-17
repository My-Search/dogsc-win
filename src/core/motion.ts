/**
 * Zoom / screen-motion / camera-motion sampling.
 *
 * The macOS app models a zoom clip as enter → hold → exit, where touching
 * clips chain into one continuous camera move. This module reproduces that
 * contract exactly so a project authored on macOS previews and exports the
 * same way here.
 */

import {
  type MotionPaceMode,
  type MotionStyle,
  type NormalizedPoint,
  type ZoomClip,
  type ZoomEasingPreset,
  SLOW_PUSH_CURVE,
  zoomEffectEnd,
} from './project';
import { type SpringParameters, bezierValue, easedProgress } from './easing';
import { clamp, clamp01, lerp, lerpPoint } from './primitives';

/** Two clips closer than this are treated as one continuous move. */
export const ADJACENCY_TOLERANCE = 1 / 120;

export interface ZoomSample {
  scale: number;
  focus: NormalizedPoint;
  /** 0 = fully zoomed out, 1 = at the authored target. */
  framingProgress: number;
  /** Set when a manual clip hands off from the previous viewport. */
  manualTransition: ManualViewportTransition | null;
}

export interface ManualViewportTransition {
  fromScale: number;
  fromFocus: NormalizedPoint;
  toScale: number;
  toFocus: NormalizedPoint;
  progress: number;
}

export const IDENTITY_ZOOM: ZoomSample = {
  scale: 1,
  focus: { x: 0.5, y: 0.5 },
  framingProgress: 0,
  manualTransition: null,
};

/** Sorted, effect-end-prefixed index used for O(log n) clip lookup. */
export interface ZoomTrack {
  clips: ZoomClip[];
  prefixMaxEffectEnd: number[];
}

export function buildZoomTrack(clips: ZoomClip[]): ZoomTrack {
  const sorted = [...clips].sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id));
  const prefixMaxEffectEnd: number[] = [];
  let running = -Infinity;
  for (const clip of sorted) {
    running = Math.max(running, zoomEffectEnd(clip));
    prefixMaxEffectEnd.push(running);
  }
  return { clips: sorted, prefixMaxEffectEnd };
}

function activeClipIndex(track: ZoomTrack, time: number): number | null {
  const { clips, prefixMaxEffectEnd } = track;
  if (!Number.isFinite(time) || clips.length === 0) return null;

  let lower = 0;
  let upper = clips.length;
  while (lower < upper) {
    const middle = lower + ((upper - lower) >> 1);
    if (clips[middle].startTime <= time) lower = middle + 1;
    else upper = middle;
  }
  if (lower === 0) return null;

  let index = lower - 1;
  for (;;) {
    const clip = clips[index];
    if (time >= clip.startTime && time <= zoomEffectEnd(clip)) return index;
    if (index === 0 || prefixMaxEffectEnd[index - 1] < time) return null;
    index -= 1;
  }
}

function springFor(motion: MotionStyle): SpringParameters {
  return {
    mass: motion.screenSpringMass,
    stiffness: motion.screenSpringStiffness,
    damping: motion.screenSpringDamping,
  };
}

function eased(
  linear: number,
  preset: ZoomEasingPreset,
  curve: { x1: number; y1: number; x2: number; y2: number },
  motion: MotionStyle,
  duration: number,
): number {
  if (preset === 'custom') return bezierValue(curve, linear);
  return easedProgress(linear, preset, curve, springFor(motion), duration);
}

export interface ZoomSampleOptions {
  motion: MotionStyle;
  /** Focus derived from the pointer track for automatic clips. */
  automaticFocus?: NormalizedPoint | null;
  /** Focus used when inheriting from a preceding automatic clip. */
  inheritedAutomaticFocus?: NormalizedPoint | null;
  /** Ignore the persisted enter offset (used when a cut re-anchors entry). */
  reanchorAutomaticEntry?: boolean;
}

/**
 * The caller supplies the stable focus authored by the click-group planner.
 * Pointer reconstruction is deliberately independent: moving the cursor inside
 * an interaction region must not re-lock or shake the camera.
 */
export function automaticTargetFocus(
  clip: ZoomClip,
  automaticFocus: NormalizedPoint | null,
): NormalizedPoint {
  if (clip.origin !== 'automatic' || !automaticFocus) return clip.focus;
  return automaticFocus;
}

/**
 * Samples the zoom track at `time`.
 *
 * Enter/hold/exit semantics:
 * - inside `[start, start + enterDuration)` the camera eases from the inherited
 *   (or identity) viewport toward the clip target;
 * - inside `[start + enterDuration, end]` it holds the target;
 * - inside `(end, end + exitDuration]` it eases back to the base viewport.
 *
 * Touching clips (gap ≤ 1/120 s) chain: the next clip starts from the previous
 * clip's held viewport instead of from identity.
 */
export function sampleZoom(track: ZoomTrack, time: number, options: ZoomSampleOptions): ZoomSample {
  const { motion } = options;
  const index = activeClipIndex(track, time);
  if (index === null) return IDENTITY_ZOOM;

  const clip = track.clips[index];
  const targetFocus = automaticTargetFocus(clip, options.automaticFocus ?? null);

  const previous = index > 0 ? track.clips[index - 1] : null;
  const adjacentPrevious =
    previous && Math.abs(previous.endTime - clip.startTime) <= ADJACENCY_TOLERANCE ? previous : null;

  const inheritedStart: ZoomSample | null = adjacentPrevious
    ? {
        scale: adjacentPrevious.scale,
        focus: automaticTargetFocus(adjacentPrevious, options.inheritedAutomaticFocus ?? null),
        framingProgress: 1,
        manualTransition: null,
      }
    : null;

  const clipDuration = Math.max(clip.endTime - clip.startTime, 0);
  let zoomProgress: number;
  if (clip.paceMode === 'slowPush' && clipDuration > 0.001 && time < clip.endTime) {
    const local = clamp01((time - clip.startTime) / clipDuration);
    const offset = options.reanchorAutomaticEntry ? 0 : clip.enterProgressOffset;
    zoomProgress = bezierValue(SLOW_PUSH_CURVE, offset + (1 - offset) * local);
  } else {
    let requestedEnter = clip.enterDuration;
    if (inheritedStart && clip.enterDuration <= 0.001) {
      requestedEnter = motion.defaultZoomTransitionDuration;
    }
    const effectiveEnter = Math.min(requestedEnter, clipDuration);
    if (effectiveEnter > 0.001 && time < clip.startTime + effectiveEnter) {
      const local = (time - clip.startTime) / effectiveEnter;
      const offset = options.reanchorAutomaticEntry ? 0 : clip.enterProgressOffset;
      zoomProgress = eased(
        offset + (1 - offset) * local,
        clip.easing,
        clip.customCurve,
        motion,
        effectiveEnter,
      );
    } else if (time <= clip.endTime) {
      zoomProgress = 1;
    } else if (clip.exitDuration > 0.001) {
      const local = (time - clip.endTime) / clip.exitDuration;
      const linear = clip.exitProgressOffset + (1 - clip.exitProgressOffset) * local;
      zoomProgress = 1 - eased(linear, clip.easing, clip.customCurve, motion, clip.exitDuration);
    } else {
      zoomProgress = 0;
    }
  }

  if (inheritedStart && time <= clip.endTime) {
    const manualTransition: ManualViewportTransition | null =
      clip.origin === 'manual'
        ? {
            fromScale: inheritedStart.scale,
            fromFocus: inheritedStart.focus,
            toScale: clip.scale,
            toFocus: clip.focus,
            progress: zoomProgress,
          }
        : null;
    return {
      scale: lerp(inheritedStart.scale, clip.scale, zoomProgress),
      focus: lerpPoint(inheritedStart.focus, targetFocus, zoomProgress),
      framingProgress: 1,
      manualTransition,
    };
  }

  return {
    scale: lerp(1, clip.scale, zoomProgress),
    focus: targetFocus,
    framingProgress: clamp01(zoomProgress),
    manualTransition: null,
  };
}

// ---------------------------------------------------------------------------
// Viewport transform
// ---------------------------------------------------------------------------

export interface ViewportTransform {
  scale: number;
  /** Translation in canvas-normalised units (0…1 spans the canvas). */
  translation: NormalizedPoint;
}

/** At full zoom, edge targets are composed inside this destination area. */
export const FRAMING_TARGET_INSET = 0.3;

/**
 * Converts a zoom sample into the transform applied to the screen layer.
 *
 * The source point stays the zoom anchor; framing only shifts the result so an
 * edge focus does not hug the canvas border at full magnification.
 */
export function viewportTransform(sample: ZoomSample): ViewportTransform {
  if (sample.manualTransition) {
    const from = viewportTransform({
      scale: sample.manualTransition.fromScale,
      focus: sample.manualTransition.fromFocus,
      framingProgress: 1,
      manualTransition: null,
    });
    const to = viewportTransform({
      scale: sample.manualTransition.toScale,
      focus: sample.manualTransition.toFocus,
      framingProgress: 1,
      manualTransition: null,
    });
    const p = clamp01(sample.manualTransition.progress);
    return {
      scale: lerp(from.scale, to.scale, p),
      translation: lerpPoint(from.translation, to.translation, p),
    };
  }

  const scale = Math.max(sample.scale, 1);
  if (scale <= 1.0001) return { scale: 1, translation: { x: 0, y: 0 } };

  // Anchor the focus point, then pull it inside the framing inset so the
  // magnified content stays readable.
  const inset = FRAMING_TARGET_INSET;
  const framedX = clamp(sample.focus.x, inset, 1 - inset);
  const framedY = clamp(sample.focus.y, inset, 1 - inset);
  const progress = clamp01(sample.framingProgress);
  const anchorX = lerp(sample.focus.x, framedX, progress);
  const anchorY = lerp(sample.focus.y, framedY, progress);

  return {
    scale,
    translation: {
      x: (0.5 - anchorX) * (scale - 1),
      y: (0.5 - anchorY) * (scale - 1),
    },
  };
}

// ---------------------------------------------------------------------------
// Screen 3D tilt
// ---------------------------------------------------------------------------

export interface ScreenMotionSample {
  /** Rotation around the vertical axis, radians. */
  rotateY: number;
  /** Rotation around the horizontal axis, radians. */
  rotateX: number;
  /** Perspective distance in canvas units. */
  perspective: number;
  /** Additional uniform scale. */
  scale: number;
  /** Vertical offset in canvas-normalised units. */
  offsetY: number;
}

export const IDENTITY_SCREEN_MOTION: ScreenMotionSample = {
  rotateY: 0,
  rotateX: 0,
  perspective: 1.6,
  scale: 1,
  offsetY: 0,
};

/**
 * Screen motion clips use the same enter/hold/exit envelope as zoom, but drive
 * a 3D tilt instead of a magnified viewport.
 */
export function sampleScreenMotion(
  clips: { startTime: number; endTime: number; enterDuration: number; exitDuration: number; rotateY: number; rotateX: number; scale: number; offsetY: number; easing: ZoomEasingPreset; customCurve: { x1: number; y1: number; x2: number; y2: number }; paceMode: MotionPaceMode }[],
  time: number,
  motion: MotionStyle,
): ScreenMotionSample {
  const sorted = [...clips].sort((a, b) => a.startTime - b.startTime);
  let active: (typeof sorted)[number] | null = null;
  for (const clip of sorted) {
    if (time >= clip.startTime && time <= clip.endTime + clip.exitDuration) active = clip;
  }
  if (!active) return IDENTITY_SCREEN_MOTION;

  let progress: number;
  if (active.paceMode === 'slowPush' && time < active.endTime) {
    progress = bezierValue(SLOW_PUSH_CURVE, clamp01((time - active.startTime) / Math.max(active.endTime - active.startTime, 0.001)));
  } else if (time < active.startTime + Math.min(active.enterDuration, active.endTime - active.startTime)) {
    const window = Math.min(active.enterDuration, active.endTime - active.startTime);
    progress = eased(clamp01((time - active.startTime) / Math.max(window, 0.001)), active.easing, active.customCurve, motion, window);
  } else if (time <= active.endTime) {
    progress = 1;
  } else {
    const window = Math.max(active.exitDuration, 0.001);
    progress = 1 - eased(clamp01((time - active.endTime) / window), active.easing, active.customCurve, motion, window);
  }

  return {
    rotateY: active.rotateY * progress,
    rotateX: active.rotateX * progress,
    perspective: 1.6,
    scale: lerp(1, active.scale, progress),
    offsetY: active.offsetY * progress,
  };
}

// ---------------------------------------------------------------------------
// Camera motion
// ---------------------------------------------------------------------------

export interface CameraMotionSample {
  /** Multiplier applied to the authored camera size. */
  scale: number;
  /** Offset in canvas-normalised units. */
  offset: NormalizedPoint;
  /** 0…1 opacity multiplier. */
  opacity: number;
}

export const IDENTITY_CAMERA_MOTION: CameraMotionSample = {
  scale: 1,
  offset: { x: 0, y: 0 },
  opacity: 1,
};

export function sampleCameraMotion(
  clips: { startTime: number; endTime: number; enterDuration: number; exitDuration: number; scale: number; offset: NormalizedPoint; opacity: number; easing: ZoomEasingPreset; customCurve: { x1: number; y1: number; x2: number; y2: number } }[],
  time: number,
  motion: MotionStyle,
): CameraMotionSample {
  const sorted = [...clips].sort((a, b) => a.startTime - b.startTime);
  let active: (typeof sorted)[number] | null = null;
  for (const clip of sorted) {
    if (time >= clip.startTime && time <= clip.endTime + clip.exitDuration) active = clip;
  }
  if (!active) return IDENTITY_CAMERA_MOTION;

  let progress: number;
  if (time < active.startTime + Math.min(active.enterDuration, active.endTime - active.startTime)) {
    const window = Math.min(active.enterDuration, active.endTime - active.startTime);
    progress = eased(clamp01((time - active.startTime) / Math.max(window, 0.001)), active.easing, active.customCurve, motion, window);
  } else if (time <= active.endTime) {
    progress = 1;
  } else {
    const window = Math.max(active.exitDuration, 0.001);
    progress = 1 - eased(clamp01((time - active.endTime) / window), active.easing, active.customCurve, motion, window);
  }

  return {
    scale: lerp(1, active.scale, progress),
    offset: { x: active.offset.x * progress, y: active.offset.y * progress },
    opacity: lerp(1, active.opacity, progress),
  };
}

// ---------------------------------------------------------------------------
// Opening sequence
// ---------------------------------------------------------------------------

export interface OpeningElementState {
  /** 0 = fully off-screen / invisible, 1 = settled. */
  progress: number;
  /** Offset in canvas-normalised units. */
  offset: NormalizedPoint;
  scale: number;
  opacity: number;
}

export const SETTLED_OPENING: OpeningElementState = {
  progress: 1,
  offset: { x: 0, y: 0 },
  scale: 1,
  opacity: 1,
};

/**
 * Opening sequence: every participating element eases in over its own window,
 * staggered by `stagger`, all inside the declared `duration`.
 */
export function sampleOpening(
  sequence: {
    isEnabled: boolean;
    preset: 'converge' | 'sideSlide' | 'light3D';
    motionCurve: 'swift' | 'gentle' | 'spring';
    duration: number;
    stagger: number;
    elementOrder: ('screen' | 'camera' | 'stickers')[];
    includedElements: ('screen' | 'camera' | 'stickers')[];
  },
  element: 'screen' | 'camera' | 'stickers',
  time: number,
): OpeningElementState {
  if (!sequence.isEnabled) return SETTLED_OPENING;
  const order = sequence.elementOrder.filter((e) => sequence.includedElements.includes(e));
  const index = order.indexOf(element);
  if (index < 0) return SETTLED_OPENING;

  const gapCount = Math.max(order.length - 1, 1);
  const elementDuration = Math.max(sequence.duration - sequence.stagger * gapCount, 0.18);
  const start = sequence.stagger * index;
  const local = clamp01((time - start) / elementDuration);
  if (local >= 1) return SETTLED_OPENING;

  const progress = easedProgress(
    local,
    sequence.motionCurve === 'spring' ? 'spring' : sequence.motionCurve === 'gentle' ? 'quadratic' : 'cubic',
    { x1: 0.65, y1: 0, x2: 0.35, y2: 1 },
    { mass: 2.4, stiffness: 210, damping: 42 },
    elementDuration,
  );

  const remaining = 1 - progress;
  switch (sequence.preset) {
    case 'converge':
      return {
        progress,
        offset: { x: 0, y: 0 },
        scale: lerp(0.86, 1, progress),
        opacity: clamp01(progress * 1.4),
      };
    case 'sideSlide':
      return {
        progress,
        offset: { x: -0.22 * remaining, y: 0 },
        scale: 1,
        opacity: clamp01(progress * 1.6),
      };
    case 'light3D':
      return {
        progress,
        offset: { x: 0, y: 0.06 * remaining },
        scale: lerp(0.94, 1, progress),
        opacity: clamp01(progress * 1.5),
      };
  }
}

/** Total opening duration actually consumed by the participating elements. */
export function openingDuration(sequence: {
  isEnabled: boolean;
  duration: number;
  stagger: number;
  elementOrder: ('screen' | 'camera' | 'stickers')[];
  includedElements: ('screen' | 'camera' | 'stickers')[];
}): number {
  if (!sequence.isEnabled) return 0;
  const count = sequence.elementOrder.filter((e) => sequence.includedElements.includes(e)).length;
  if (count === 0) return 0;
  return sequence.duration;
}
