/**
 * client/src/debug/debugOverlay.ts — Top-left debug HUD text renderer.
 *
 * Purpose:
 *   Provide a cheap per-frame dump of named key/value debug data on screen,
 *   plus a rolling FPS counter. Callers pass an object each frame; it gets
 *   formatted and written into the #debug-overlay div.
 *
 * Contains:
 *   - `updateDebugOverlay(data)` — call once per frame with the values you
 *     want displayed (numbers are toFixed(3), strings are passed through).
 *   - FPS accumulator state (module-scoped: lastTime, frames, fps).
 *
 * Notes:
 *   - The DOM element is looked up ONCE at module load. If it's missing,
 *     every call short-circuits silently — no throws.
 *   - We keep the FPS counter running even when debug is off so toggling
 *     on doesn't show a stale or zero FPS. Only the write to the DOM is
 *     gated on `debugFlags.enabled`.
 *   - The fields to include are up to the caller; Game.ts currently passes
 *     arena radius / home radius / tilt / player count as placeholders.
 */
import { debugFlags } from './debugFlags';

// Cached once. Fine because the overlay div is in static index.html markup.
const el = document.getElementById('debug-overlay');

// FPS is recomputed every 1s: count frames, then divide by elapsed time.
// Cheaper and more stable than smoothing per-frame deltas.
let lastTime = performance.now();
let frames = 0;
let fps = 0;

export function updateDebugOverlay(data: Record<string, string | number>): void {
  // Always count frames so FPS is accurate even while debug is off.
  frames++;
  const now = performance.now();
  if (now - lastTime >= 1000) {
    fps = frames;
    frames = 0;
    lastTime = now;
  }

  // Early out when hidden — skips the text formatting and DOM write.
  if (!debugFlags.enabled || !el) return;

  // Format: "FPS: 60\narena radius: 12.000\n..."
  const lines = [`FPS: ${fps}`];
  for (const [key, value] of Object.entries(data)) {
    lines.push(`${key}: ${typeof value === 'number' ? value.toFixed(3) : value}`);
  }
  el.textContent = lines.join('\n');
}
