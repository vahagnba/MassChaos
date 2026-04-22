/**
 * client/src/debug/debugFlags.ts — Debug mode toggle + flag parsing.
 *
 * Purpose:
 *   Own the "is debug on?" boolean and the ways to toggle it. Per CLAUDE.md
 *   invariant ("Debug is not optional"), F1 and ?debug=1 must exist from
 *   the first scaffold.
 *
 * Contains:
 *   - `debugFlags.enabled` — read by any system that wants to gate debug
 *     behavior on (e.g. debugOverlay.ts reads this before rendering).
 *   - `debugFlags.cameraRelativeMovement` — runtime-mutable copy of the
 *     config flag; M key flips it. Game.ts reads this each frame to decide
 *     whether to feed the camera angle into the movement integrator.
 *   - `toggleDebug()` — flips the debug-enabled flag and shows/hides the
 *     overlay div.
 *   - Module-level side effects: parses `?debug=1` from location.search,
 *     registers F1 (debug toggle) and M (movement-mode toggle) listeners,
 *     and initially un-hides the overlay div if debug is on at load time.
 *
 * Why `cameraRelativeMovement` lives here and not in gameConfig at runtime:
 *   gameConfig is `as const` — literal, frozen. Having a mutable mirror here
 *   keeps the config pristine while still letting us A/B the modes in a live
 *   session. The initial value is seeded from the config default.
 *
 * Why module-level side effects:
 *   This module is imported *for its side effects* by main.ts. Importing it
 *   installs the global keydown handlers. If a future refactor makes this
 *   lazy-loaded, the import in main.ts must become an explicit call.
 */

import { gameConfig } from '../config/gameConfig';

// Parse URL query string once at module load. Subsequent URL changes are
// ignored — debug must be set on initial page load via ?debug=1, or toggled
// at runtime via F1.
const params = new URLSearchParams(window.location.search);

export const debugFlags = {
  enabled: params.get('debug') === '1',
  // Seeded from config; mutated by M key. Not part of the frozen config.
  cameraRelativeMovement: gameConfig.cameraRelativeMovement as boolean,
};

/** Flip debug on/off. Also syncs the overlay's visibility — the overlay div
 *  uses the `.hidden` class for display:none (see index.html <style>). */
export function toggleDebug(): void {
  debugFlags.enabled = !debugFlags.enabled;
  const el = document.getElementById('debug-overlay');
  if (el) {
    el.classList.toggle('hidden', !debugFlags.enabled);
  }
}

// Global F1 listener. `preventDefault` stops the browser from opening its
// own help panel in some setups.
// M key flips the movement mode (camera-relative ↔ world-relative) at runtime
// — always available, not gated on debug, so you can feel both modes during
// normal play without toggling the HUD.
window.addEventListener('keydown', (e) => {
  if (e.key === 'F1') {
    e.preventDefault();
    toggleDebug();
    return;
  }
  if (e.key === 'm' || e.key === 'M') {
    debugFlags.cameraRelativeMovement = !debugFlags.cameraRelativeMovement;
  }
});

// If the page loaded with ?debug=1, the overlay starts in the `.hidden`
// class (see index.html) — remove it so it's immediately visible.
if (debugFlags.enabled) {
  const el = document.getElementById('debug-overlay');
  if (el) el.classList.remove('hidden');
}
