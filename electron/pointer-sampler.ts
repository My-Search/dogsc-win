/**
 * Cursor sampling.
 *
 * Windows exposes the cursor position through `screen.getCursorScreenPoint()`,
 * which is cheap and does not need a low-level hook. We poll at 120 Hz, convert
 * to normalized display coordinates and record clicks by watching the primary
 * mouse button state through a lightweight native hook when available.
 *
 * The hook (`uiohook-napi`) is optional: if it fails to load (missing VC++
 * runtime, blocked by AV) we still record movement, just without click events.
 */

import { screen } from 'electron';
import type { PointerEventRecord } from '../src/core/pointer';
import type { PointerSampleBatch } from '../src/shared/ipc';

const SAMPLE_INTERVAL_MS = 1000 / 120;
/** Movement smaller than this (normalized) is treated as noise. */
const MIN_MOVE = 0.0004;

interface HookModule {
  uIOhook: {
    on(event: string, handler: (payload: unknown) => void): void;
    start(): void;
    stop(): void;
  };
  EventType: Record<string, string>;
}

export class PointerSampler {
  private timer: NodeJS.Timeout | null = null;
  private events: PointerEventRecord[] = [];
  private startedAt = 0;
  private lastPoint: { x: number; y: number } | null = null;
  private bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  private hook: HookModule | null = null;
  private pendingClick: 'leftClick' | 'rightClick' | null = null;

  /** `bounds` is the captured display's physical rect in screen coordinates. */
  start(bounds: { x: number; y: number; width: number; height: number }): void {
    this.stop();
    this.bounds = bounds;
    this.events = [];
    this.startedAt = Date.now();
    this.lastPoint = null;
    this.pendingClick = null;

    this.timer = setInterval(() => this.sample(), SAMPLE_INTERVAL_MS);
    this.installHook();
  }

  private installHook(): void {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require('uiohook-napi') as HookModule;
      if (!mod?.uIOhook) return;
      const leftDown = mod.EventType?.MOUSE_PRESSED ?? 'mousedown';
      mod.uIOhook.on('mousedown', (payload) => {
        const button = (payload as { button?: number })?.button ?? 1;
        this.pendingClick = button === 2 ? 'rightClick' : 'leftClick';
      });
      mod.uIOhook.start();
      this.hook = mod;
      void leftDown;
    } catch {
      this.hook = null;
    }
  }

  private sample(): void {
    const point = screen.getCursorScreenPoint();
    const { x, y, width, height } = this.bounds;
    const nx = (point.x - x) / Math.max(width, 1);
    const ny = (point.y - y) / Math.max(height, 1);
    const time = (Date.now() - this.startedAt) / 1000;

    const moved =
      !this.lastPoint ||
      Math.abs(nx - this.lastPoint.x) > MIN_MOVE ||
      Math.abs(ny - this.lastPoint.y) > MIN_MOVE;

    if (this.pendingClick) {
      this.events.push({
        time,
        location: { x: clamp01(nx), y: clamp01(ny) },
        kind: this.pendingClick,
      });
      this.pendingClick = null;
      this.lastPoint = { x: nx, y: ny };
      return;
    }

    if (moved) {
      this.events.push({
        time,
        location: { x: clamp01(nx), y: clamp01(ny) },
        kind: 'move',
      });
      this.lastPoint = { x: nx, y: ny };
    }
  }

  /** Returns and clears the accumulated events. */
  drain(): PointerSampleBatch | null {
    if (this.events.length === 0) return null;
    const events = this.events;
    this.events = [];
    return { events, time: (Date.now() - this.startedAt) / 1000 };
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.hook) {
      try {
        this.hook.uIOhook.stop();
      } catch {
        /* ignore */
      }
      this.hook = null;
    }
  }

  /** Stops sampling and returns everything recorded. */
  finish(): PointerSampleBatch | null {
    const batch = this.drain();
    this.stop();
    return batch;
  }
}

const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);
