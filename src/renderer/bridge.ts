/**
 * Typed access to the preload bridge.
 *
 * The bridge is injected by `electron/preload.ts`; this module is the only
 * place that touches `window.dogsc`, so a missing method fails loudly at the
 * call site instead of silently returning undefined.
 */

import type { DogscBridge } from '../shared/ipc';

declare global {
  interface Window {
    dogsc: DogscBridge;
  }
}

export const bridge: DogscBridge = window.dogsc;

/** True when running inside Electron (as opposed to a plain browser tab). */
export const isElectron = typeof window !== 'undefined' && typeof window.dogsc !== 'undefined';
