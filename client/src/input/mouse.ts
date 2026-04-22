/**
 * client/src/input/mouse.ts — Mouse drag + scroll wheel tracker.
 *
 * Purpose:
 *   Own the "am I right-click-dragging?" state and accumulate yaw/zoom
 *   deltas that the camera consumes each frame.
 *
 * Drag model:
 *   - Right mouse button held → horizontal movement accumulates into
 *     `yawDelta`. Release = stop orbiting.
 *   - Left mouse button is NOT captured — reserved for future gameplay
 *     (pickup / interact).
 *
 * Scroll:
 *   - Wheel delta accumulates into `zoomDelta` regardless of drag state,
 *     so you can zoom without orbiting.
 *
 * Context menu:
 *   - Right-click normally opens the browser context menu; we
 *     preventDefault so orbit feels clean.
 *
 * Consumer contract:
 *   - `consumeYawDelta()` / `consumeZoomDelta()` return the accumulator
 *     value AND reset it to zero. Call once per frame from the camera.
 */

let orbiting = false;
let yawDelta = 0;
let zoomDelta = 0;

window.addEventListener('mousedown', (e) => {
  if (e.button === 2) orbiting = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 2) orbiting = false;
});
window.addEventListener('mousemove', (e) => {
  // Only when right button is held. `movementX` is pixels since the last
  // mousemove event — already a delta, so we just accumulate.
  if (orbiting) {
    yawDelta += e.movementX;
  }
});
window.addEventListener(
  'wheel',
  (e) => {
    zoomDelta += e.deltaY;
  },
  { passive: true },
);
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
});
window.addEventListener('blur', () => {
  // Drop orbit state if the window loses focus mid-drag.
  orbiting = false;
});

/** Mouse movement in X while right-click was held, summed since the last
 *  call. Resets on read. Positive = rightward drag. */
export function consumeYawDelta(): number {
  const v = yawDelta;
  yawDelta = 0;
  return v;
}

/** Wheel delta summed since the last call. Positive typically = scroll
 *  down = zoom out. Resets on read. */
export function consumeZoomDelta(): number {
  const v = zoomDelta;
  zoomDelta = 0;
  return v;
}

export function isOrbiting(): boolean {
  return orbiting;
}
