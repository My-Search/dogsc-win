/**
 * Pointer (cursor) track: interpolation, spring smoothing, click envelopes and
 * idle hiding.
 *
 * Windows has no `CGEventTap` equivalent that survives UIPI, so the recorder
 * samples the OS cursor on a timer and stores the same `PointerEventRecord`
 * shape the macOS app persists. Everything downstream (camera auto-follow,
 * click ripples, idle hiding) is computed from that track, never from the live
 * cursor, so preview and export agree.
 */

import type { CursorAssetID, CursorStyle, MotionStyle, NormalizedPoint } from './project';
import { DEFAULT_CURSOR_SPRING } from './easing';
import { clamp, clamp01, lerp, lerpPoint } from './primitives';

export type PointerEventKind = 'move' | 'leftClick' | 'rightClick';

export interface PointerEventRecord {
  time: number;
  location: NormalizedPoint;
  kind: PointerEventKind;
  cursorAssetID?: CursorAssetID;
}

/** A gap longer than this means the pointer was idle; do not interpolate. */
const MAX_CONTINUOUS_GAP = 0.12;
/** Sparse events are allowed only for tiny movements. */
const MAX_SLOW_MOVE_GAP = 0.5;
const MAX_SLOW_MOVE_DISTANCE = 0.03;
/** Click correction envelope around each recorded click. */
const CLICK_ANCHOR_LEAD = 0.18;
const CLICK_ANCHOR_TRAIL = 0.18;

export interface PointerSample {
  location: NormalizedPoint;
  isClicking: boolean;
  clickProgress: number | null;
  rotationRadians: number;
  recordedCursorAssetID: CursorAssetID | null;
  pressScale: number;
  /** True when the cursor should be hidden because the pointer is idle. */
  isIdle: boolean;
}

export interface PointerTrackEvaluation {
  position: NormalizedPoint | null;
  cursor: PointerSample | null;
}

export interface PointerTrack {
  events: PointerEventRecord[];
  /** Pre-computed spring path, one sample per 1/240 s. */
  springPath: { time: number; location: NormalizedPoint }[] | null;
  springKey: string | null;
}

export function buildPointerTrack(events: PointerEventRecord[]): PointerTrack {
  const sorted = [...events].sort((a, b) => a.time - b.time);
  return { events: sorted, springPath: null, springKey: null };
}

function springKeyFor(motion: MotionStyle): string {
  return `${motion.cursorSpringMass}:${motion.cursorSpringStiffness}:${motion.cursorSpringDamping}`;
}

/**
 * Builds the smoothed cursor path. The spring is driven by the recorded
 * positions, so a fast flick overshoots slightly and settles — the same feel
 * the macOS app produces with its `PointerTrack` spring cache.
 */
export function prewarmSpring(track: PointerTrack, motion: MotionStyle): PointerTrack {
  if (motion.cursor !== 'smooth' || track.events.length === 0) return track;
  const key = springKeyFor(motion);
  if (track.springKey === key && track.springPath) return track;

  const params = {
    mass: motion.cursorSpringMass,
    stiffness: motion.cursorSpringStiffness,
    damping: motion.cursorSpringDamping,
  };
  const step = 1 / 240;
  const start = track.events[0].time;
  const end = track.events[track.events.length - 1].time;
  const path: { time: number; location: NormalizedPoint }[] = [];

  let targetIndex = 0;
  let current = track.events[0].location;
  let velocity = { x: 0, y: 0 };
  const omega0 = Math.sqrt(params.stiffness / params.mass);
  const zeta = params.damping / (2 * Math.sqrt(params.stiffness * params.mass));

  for (let t = start; t <= end + step; t += step) {
    while (targetIndex + 1 < track.events.length && track.events[targetIndex + 1].time <= t) {
      targetIndex += 1;
    }
    const target = track.events[targetIndex].location;
    // Semi-implicit Euler on a critically-ish damped spring.
    const dx = target.x - current.x;
    const dy = target.y - current.y;
    const ax = params.stiffness * dx - params.damping * velocity.x;
    const ay = params.stiffness * dy - params.damping * velocity.y;
    velocity = { x: velocity.x + (ax / params.mass) * step, y: velocity.y + (ay / params.mass) * step };
    current = { x: current.x + velocity.x * step, y: current.y + velocity.y * step };
    path.push({ time: t, location: current });
  }

  // Guard against numerical drift on very long tracks.
  if (!Number.isFinite(omega0) || !Number.isFinite(zeta)) {
    return { ...track, springPath: null, springKey: key };
  }
  return { ...track, springPath: path, springKey: key };
}

function sampleSpringPath(
  path: { time: number; location: NormalizedPoint }[],
  time: number,
): NormalizedPoint | null {
  if (path.length === 0) return null;
  if (time <= path[0].time) return path[0].location;
  const last = path[path.length - 1];
  if (time >= last.time) return last.location;
  const step = path.length > 1 ? path[1].time - path[0].time : 1 / 240;
  const index = Math.min(Math.floor((time - path[0].time) / step), path.length - 2);
  const a = path[index];
  const b = path[index + 1];
  const span = b.time - a.time;
  const progress = span > 1e-6 ? (time - a.time) / span : 0;
  return lerpPoint(a.location, b.location, progress);
}

function firstIndexAfter(events: PointerEventRecord[], time: number): number {
  let lower = 0;
  let upper = events.length;
  while (lower < upper) {
    const middle = lower + ((upper - lower) >> 1);
    if (events[middle].time <= time) lower = middle + 1;
    else upper = middle;
  }
  return lower;
}

/** Linear interpolation between the two bracketing events, gap-aware. */
function interpolatePosition(events: PointerEventRecord[], time: number): NormalizedPoint | null {
  if (events.length === 0) return null;
  if (time < events[0].time) return null;
  const index = firstIndexAfter(events, time);
  if (index === 0) return events[0].location;
  if (index >= events.length) return events[events.length - 1].location;

  const previous = events[index - 1];
  const next = events[index];
  const gap = next.time - previous.time;
  const distance = Math.hypot(next.location.x - previous.location.x, next.location.y - previous.location.y);

  if (gap > MAX_CONTINUOUS_GAP) {
    // A real pause: hold the previous position until the next event arrives.
    if (gap > MAX_SLOW_MOVE_GAP || distance > MAX_SLOW_MOVE_DISTANCE) return previous.location;
  }
  const progress = gap > 1e-6 ? clamp01((time - previous.time) / gap) : 1;
  return lerpPoint(previous.location, next.location, progress);
}

function clickEnvelope(events: PointerEventRecord[], time: number): { progress: number; clicking: boolean } {
  let best: { progress: number; clicking: boolean } = { progress: 0, clicking: false };
  for (const event of events) {
    if (event.kind === 'move') continue;
    const delta = time - event.time;
    if (delta < -CLICK_ANCHOR_LEAD || delta > CLICK_ANCHOR_TRAIL) continue;
    // C2-continuous bump: 0 at the edges, 1 at the click instant.
    const normalized = delta < 0 ? 1 + delta / CLICK_ANCHOR_LEAD : 1 - delta / CLICK_ANCHOR_TRAIL;
    const progress = clamp01(normalized);
    const shaped = progress * progress * (3 - 2 * progress);
    if (shaped > best.progress) best = { progress: shaped, clicking: delta >= 0 };
  }
  return best;
}

function rotationFor(events: PointerEventRecord[], time: number, strength: number): number {
  if (strength <= 0) return 0;
  const index = firstIndexAfter(events, time);
  if (index < 2) return 0;
  const a = events[index - 2];
  const b = events[index - 1];
  const dt = b.time - a.time;
  if (dt <= 1e-4) return 0;
  const vx = (b.location.x - a.location.x) / dt;
  const vy = (b.location.y - a.location.y) / dt;
  const speed = Math.hypot(vx, vy);
  if (speed < 1e-3) return 0;
  // Lean into the direction of travel, capped so the bitmap never spins.
  const maxRadians = (strength / 4) * 0.22;
  const lean = clamp(Math.atan2(vy, vx) * 0.35, -maxRadians, maxRadians);
  return lean;
}

function idleState(events: PointerEventRecord[], time: number, style: CursorStyle): boolean {
  if (!style.hideWhenIdle) return false;
  const index = firstIndexAfter(events, time);
  if (index === 0) return false;
  const last = events[index - 1];
  return time - last.time >= style.idleDelay;
}

/**
 * Evaluates the pointer track at `time`.
 *
 * `position` is the physical pointer location (always available once the track
 * has started) and drives automatic camera focus even when the cursor itself is
 * hidden. `cursor` carries the render state.
 */
export function evaluatePointer(
  track: PointerTrack,
  time: number,
  motion: MotionStyle,
  style: CursorStyle,
): PointerTrackEvaluation {
  const { events } = track;
  if (events.length === 0) return { position: null, cursor: null };
  if (time < events[0].time) return { position: null, cursor: null };

  const raw = interpolatePosition(events, time);
  if (!raw) return { position: null, cursor: null };

  let position = raw;
  if (motion.cursor === 'smooth' && track.springPath) {
    const smoothed = sampleSpringPath(track.springPath, time);
    if (smoothed) position = smoothed;
  }

  const click = clickEnvelope(events, time);
  const index = firstIndexAfter(events, time);
  const recorded = index > 0 ? events[index - 1].cursorAssetID ?? null : null;
  const pressScale = click.clicking ? lerp(1, 0.92, click.progress) : 1;

  return {
    position,
    cursor: {
      location: position,
      isClicking: click.clicking,
      clickProgress: click.progress > 0 ? click.progress : null,
      rotationRadians: rotationFor(events, time, style.motionTiltStrength),
      recordedCursorAssetID: recorded,
      pressScale,
      isIdle: idleState(events, time, style),
    },
  };
}

/** Resolves which cursor bitmap to draw for a sample. */
export function resolvedCursorAsset(style: CursorStyle, sample: PointerSample | null): CursorAssetID {
  if (!sample) return style.assetID;
  if (style.assetID !== 'system.automatic') return style.assetID;
  return sample.recordedCursorAssetID ?? 'system.arrow';
}

/** Click effect radius in canvas-relative units, for the ripple renderer. */
export function clickEffectRadius(style: CursorStyle, progress: number): number {
  const base = 0.012 * style.size;
  const spread = style.clickEffectStyle === 'burst' ? 0.05 : 0.085;
  return base + spread * style.size * clamp01(progress);
}

export const cursorSpringDefaults = DEFAULT_CURSOR_SPRING;
