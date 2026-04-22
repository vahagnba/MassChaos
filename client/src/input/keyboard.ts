/**
 * client/src/input/keyboard.ts — Global keyboard input tracker.
 *
 * Purpose:
 *   Track which movement keys are currently held and expose a raw 2D
 *   input vector (W/S on the y-axis, A/D on the x-axis). WASD and arrow
 *   keys map to the same axes.
 *
 *   This module returns the RAW axis state — it knows nothing about the
 *   camera. The movement integrator (sim/player/PlayerMovement.ts) is
 *   responsible for rotating this into world space using the camera
 *   angle it's given. That keeps input, camera, and sim independent.
 *
 * Contains:
 *   - Module-level `held` set, populated by window keydown/keyup.
 *   - `getInputVector()` — returns the current desired-move vector.
 *
 * Notes:
 *   - Uses `e.code` (physical key) not `e.key` — so the key labeled W on
 *     a US layout still triggers W on AZERTY/Dvorak.
 *   - Window blur clears the set so alt-tabbing can't leave a "stuck" key.
 */
import type { Vec2 } from 'shared/types';

const held = new Set<string>();

window.addEventListener('keydown', (e) => {
  held.add(e.code);
});
window.addEventListener('keyup', (e) => {
  held.delete(e.code);
});
window.addEventListener('blur', () => {
  // Prevent stuck keys when the window loses focus.
  held.clear();
});

/**
 * Raw 2D input vector. The movement integrator rotates this by the camera
 * angle before applying (see sim/player/PlayerMovement.ts). Mapping:
 *   W / ArrowUp    →  y = -1
 *   S / ArrowDown  →  y = +1
 *   A / ArrowLeft  →  x = -1
 *   D / ArrowRight →  x = +1
 *
 * In world-relative mode the caller passes `cameraForwardAngleRad = 0`,
 * so `.y = -1` means world -Z (forward/north). In camera-relative mode
 * the caller passes `-cameraYaw`, so `.y = -1` means "toward camera
 * forward" after rotation.
 *
 * Diagonal input is clamped to unit length so NW isn't faster than N.
 */
export function getInputVector(): Vec2 {
  let x = 0;
  let y = 0;
  if (held.has('KeyW') || held.has('ArrowUp')) y -= 1;
  if (held.has('KeyS') || held.has('ArrowDown')) y += 1;
  if (held.has('KeyA') || held.has('ArrowLeft')) x -= 1;
  if (held.has('KeyD') || held.has('ArrowRight')) x += 1;
  const mag = Math.hypot(x, y);
  if (mag > 1) {
    x /= mag;
    y /= mag;
  }
  return { x, y };
}
