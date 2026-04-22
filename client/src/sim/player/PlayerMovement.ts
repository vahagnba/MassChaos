/**
 * client/src/sim/player/PlayerMovement.ts — Pure player movement integrator.
 *
 * Purpose:
 *   Advance a player's position / velocity / facing from input + dt.
 *   Deliberately written with NO dependencies on THREE, the DOM, Colyseus,
 *   or any client-specific code. When simulation becomes server-authoritative
 *   (Day 3/4), this exact file moves to the server untouched.
 *
 * Contains:
 *   - `PlayerMovementState` — narrow interface (subset of shared PlayerState)
 *     with just the fields this integrator reads/writes.
 *   - `PlayerMovementInput` — `{ move, cameraForwardAngleRad }`. `move` is
 *     the raw 2D keyboard axis (W/S on y, A/D on x). The caller passes the
 *     camera's horizontal forward angle; the integrator rotates the input
 *     by that angle before applying it to velocity. Pass 0 for world-space.
 *   - `PlayerMovementConfig` — narrow subset of gameConfig with just the
 *     tunables referenced here.
 *   - `updatePlayerMovement(state, input, dt, config)` — mutates and
 *     returns `state`.
 *
 * Camera-relative convention:
 *   The module itself doesn't know about a "mode" — it always performs the
 *   rotation. World-relative is achieved by the caller passing
 *   `cameraForwardAngleRad = 0`. That keeps this file free of UI/debug flags.
 *
 *   How the caller derives the angle: rotating the raw input by θ should send
 *   raw W = (0, -1) to the sim-space direction the camera is looking. With
 *   OrbitCamera's placement, camera forward in sim-space is
 *   (-sin(yaw), -cos(yaw)), which is raw W rotated by `-yaw`. So pass
 *   `cameraForwardAngleRad = -camera.getYawRad()` for camera-relative mode.
 *
 * Model (Day 2 — flat ground, no tilt/slope/carry yet):
 *   1. If input non-zero: rotate it by `cameraForwardAngleRad`, then
 *      accelerate toward the result at `baseMoveAccel`. `facing` is set to
 *      the rotated direction (the actual world direction traveled).
 *   2. If input zero: decelerate toward zero at same rate.
 *   3. Clamp speed to `baseMoveSpeed`.
 *   4. Euler integrate position.
 *
 * Purity note:
 *   Function mutates the passed-in state object and returns the same
 *   reference. This is "pure" in the architectural sense (no outside
 *   side effects, no hidden dependencies) while avoiding per-frame
 *   allocations. The server's MapSchema will own the state object the
 *   same way.
 */
import type { Vec2 } from 'shared/types';

export interface PlayerMovementState {
  position: Vec2;
  velocity: Vec2;
  facing: Vec2;
}

export interface PlayerMovementInput {
  /** Raw 2D input axes. Magnitude 0..1. */
  move: Vec2;
  /**
   * Angle (radians) used to rotate `move` into world space before integration.
   * 0 = world-relative (no rotation). For camera-relative, pass `-cameraYaw`.
   * The movement module itself has no camera dependency — the caller computes
   * this from whichever camera is attached.
   */
  cameraForwardAngleRad: number;
}

export interface PlayerMovementConfig {
  baseMoveAccel: number;
  baseMoveSpeed: number;
}

export function updatePlayerMovement(
  state: PlayerMovementState,
  input: PlayerMovementInput,
  dt: number,
  config: PlayerMovementConfig,
): PlayerMovementState {
  const { velocity, position, facing } = state;
  const { move, cameraForwardAngleRad } = input;
  const { baseMoveAccel, baseMoveSpeed } = config;

  const inputMag = Math.hypot(move.x, move.y);
  const hasInput = inputMag > 1e-4;

  if (hasInput) {
    // Normalize raw input. Keyboard already returns unit-or-less, but we
    // re-normalize defensively — future senders (gamepad, network) may not.
    const rx = move.x / inputMag;
    const ry = move.y / inputMag;

    // Rotate by cameraForwardAngleRad. Standard 2D rotation:
    //   (x cosθ - y sinθ, x sinθ + y cosθ).
    // At θ=0 this is identity, so world-relative callers pay zero cost
    // beyond the trig calls (cos(0)=1, sin(0)=0).
    const c = Math.cos(cameraForwardAngleRad);
    const s = Math.sin(cameraForwardAngleRad);
    const ix = rx * c - ry * s;
    const iy = rx * s + ry * c;

    velocity.x += ix * baseMoveAccel * dt;
    velocity.y += iy * baseMoveAccel * dt;

    // Pawn faces the direction you're actually moving (after rotation), not
    // the raw key axis. When input stops, keep the last facing so the pawn
    // doesn't snap back mid-decel.
    facing.x = ix;
    facing.y = iy;
  } else {
    // No input — decelerate toward zero at accel rate. Don't overshoot
    // past zero (would re-accelerate backward).
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed > 0) {
      const decel = baseMoveAccel * dt;
      const newSpeed = Math.max(0, speed - decel);
      const scale = newSpeed / speed;
      velocity.x *= scale;
      velocity.y *= scale;
    }
  }

  // Hard cap speed. Diagonals + accel could overshoot otherwise.
  const speed = Math.hypot(velocity.x, velocity.y);
  if (speed > baseMoveSpeed) {
    const scale = baseMoveSpeed / speed;
    velocity.x *= scale;
    velocity.y *= scale;
  }

  // Integrate position. Euler is fine at this scale; dt is small (~16ms).
  position.x += velocity.x * dt;
  position.y += velocity.y * dt;

  return state;
}
