/**
 * Easing curves shared by zoom, screen motion, camera motion and the opening
 * sequence. All functions map 0…1 → 0…1 and are pure.
 */

import type { ZoomBezierCurve, ZoomEasingPreset } from './project';
import { clamp01 } from './primitives';

/** Cubic-bezier evaluation with the same Newton/bisection strategy as the
 *  macOS implementation, so authored curves resolve identically. */
export function bezierValue(curve: ZoomBezierCurve, normalizedTime: number): number {
  const targetX = clamp01(normalizedTime);
  if (targetX <= 0 || targetX >= 1) return targetX;

  const pointAt = (t: number) => {
    const inv = 1 - t;
    return {
      x: 3 * inv * inv * t * curve.x1 + 3 * inv * t * t * curve.x2 + t * t * t,
      y: 3 * inv * inv * t * curve.y1 + 3 * inv * t * t * curve.y2 + t * t * t,
    };
  };
  const derivativeAt = (t: number) => {
    const inv = 1 - t;
    return 3 * inv * inv * curve.x1 + 6 * inv * t * (curve.x2 - curve.x1) + 3 * t * t * (1 - curve.x2);
  };

  let parameter = targetX;
  for (let i = 0; i < 7; i += 1) {
    const p = pointAt(parameter);
    const error = p.x - targetX;
    if (Math.abs(error) < 1e-5) return p.y;
    const derivative = derivativeAt(parameter);
    if (Math.abs(derivative) < 1e-5) break;
    const next = parameter - error / derivative;
    if (next < 0 || next > 1) break;
    parameter = next;
  }

  let lower = 0;
  let upper = 1;
  parameter = targetX;
  for (let i = 0; i < 18; i += 1) {
    const p = pointAt(parameter);
    if (Math.abs(p.x - targetX) < 1e-5) return p.y;
    if (p.x < targetX) lower = parameter;
    else upper = parameter;
    parameter = (lower + upper) / 2;
  }
  return pointAt(parameter).y;
}

/**
 * Damped spring step response. `mass`/`stiffness`/`damping` are the same
 * physical parameters the inspector exposes; the result is normalised so
 * `progress(0) === 0` and the curve settles at 1.
 */
export function springValue(
  time: number,
  mass: number,
  stiffness: number,
  damping: number,
): number {
  const m = Math.max(mass, 0.05);
  const k = Math.max(stiffness, 1);
  const c = Math.max(damping, 0);
  const omega0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));
  const t = Math.max(time, 0);

  if (zeta < 1) {
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const envelope = Math.exp(-zeta * omega0 * t);
    return 1 - envelope * (Math.cos(omegaD * t) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * t));
  }
  if (Math.abs(zeta - 1) < 1e-4) {
    return 1 - Math.exp(-omega0 * t) * (1 + omega0 * t);
  }
  const root = Math.sqrt(zeta * zeta - 1);
  const r1 = -omega0 * (zeta - root);
  const r2 = -omega0 * (zeta + root);
  const c2 = -r1 / (r2 - r1);
  const c1 = 1 - c2;
  return 1 - (c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t));
}

/** Spring progress over a fixed duration window, clamped to 0…1. */
export function springProgress(
  linearProgress: number,
  duration: number,
  mass: number,
  stiffness: number,
  damping: number,
): number {
  if (duration <= 1e-4) return linearProgress >= 1 ? 1 : 0;
  const t = clamp01(linearProgress) * duration;
  return clamp01(springValue(t, mass, stiffness, damping));
}

export interface SpringParameters {
  mass: number;
  stiffness: number;
  damping: number;
}

export const DEFAULT_SCREEN_SPRING: SpringParameters = { mass: 2.4, stiffness: 210, damping: 42 };
export const DEFAULT_CURSOR_SPRING: SpringParameters = { mass: 2.8, stiffness: 450, damping: 66 };

/** Applies an easing preset to a linear 0…1 progress. */
export function easedProgress(
  linear: number,
  preset: ZoomEasingPreset,
  customCurve: ZoomBezierCurve,
  spring: SpringParameters,
  duration = 0.7,
): number {
  const t = clamp01(linear);
  switch (preset) {
    case 'linear':
      return t;
    case 'quadratic':
      return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    case 'cubic':
      return t < 0.5 ? 4 * t * t * t : 1 - 4 * (1 - t) ** 3;
    case 'quintic':
      return t < 0.5 ? 16 * t ** 5 : 1 - 16 * (1 - t) ** 5;
    case 'spring':
      return springProgress(t, duration, spring.mass, spring.stiffness, spring.damping);
    case 'custom':
      return bezierValue(customCurve, t);
  }
}

/** Element motion curves used by the opening sequence and sticker presets. */
export function elementMotionValue(curve: 'swift' | 'gentle' | 'spring', linear: number): number {
  const t = clamp01(linear);
  switch (curve) {
    case 'swift':
      return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
    case 'gentle':
      return t * t * (3 - 2 * t);
    case 'spring':
      return springProgress(t, 0.6, 1.6, 320, 26);
  }
}

/** Smooth 0…1 ramp used for fade in/out windows. */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value >= edge1 ? 1 : 0;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
