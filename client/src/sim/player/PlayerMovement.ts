/**
 * client/src/sim/player/PlayerMovement.ts — Pure player movement integrator.
 *
 * Purpose:
 *   Advance a player's position / velocity / facing from input + slope + dt,
 *   including the grip/slide state machine that decides whether the player
 *   fights the slope (drag) or slips along it (slide drag + reduced control).
 *   Deliberately written with NO dependencies on THREE, the DOM, Colyseus,
 *   or any client-specific code. When simulation becomes server-authoritative,
 *   this exact file moves to the server untouched.
 *
 * Physics model (Day 4):
 *   Vector sum of forces → a = F/m → v integrated → drag bleed → position.
 *
 *   - F_input:    WASD push, magnitude `playerInputForce`. Scaled by
 *                 `slideInputInfluence` while sliding (partial control).
 *   - F_downhill: mass × slopeGravity × slopeVec. slopeVec already carries
 *                 sin(tilt) in its magnitude, so on a flat arena this is zero.
 *   - Drag:       continuous viscous damping, frame-rate independent via
 *                 `v *= exp(-k × dt)`. k = `baseDrag` while gripped,
 *                 `slideDrag` while sliding (slideDrag < baseDrag so sliders
 *                 travel further).
 *
 * Grip / slide state machine:
 *   - Transition grip → slide when |F_downhill| > gripThreshold.
 *   - Transition slide → grip when |F_downhill| < gripReleaseThreshold.
 *   - gripReleaseThreshold < gripThreshold is the hysteresis band — prevents
 *     rapid flicker when the tilt hovers right at the threshold.
 *
 *   Intentional physics break: gripThreshold is a FLAT force (mass-independent).
 *   Real friction scales with normal force (mass × g × cos(tilt)), which would
 *   mass-cancel against the downhill force — bowling ball and marble slip at
 *   the same angle. We choose mass-independent grip so heavier players (items
 *   carried) slip sooner at the same tilt, amplifying the carry-risk loop.
 *   See GAME_STRUCTURE §9.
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
 * Integrator (per-frame):
 *   1. Compute |F_downhill| = mass × slopeGravity × |slopeVec|.
 *   2. Update `isSliding` using hysteresis thresholds.
 *   3. Rotate input → unit direction; scale to `playerInputForce`, then by
 *      `slideInputInfluence` if sliding. If input present, update facing.
 *   4. Sum: F = F_input + F_downhill.
 *   5. v += (F / mass) × dt.
 *   6. Drag: v *= exp(-k × dt), k = slideDrag if sliding else baseDrag.
 *   7. Euler integrate position.
 *
 * Purity note:
 *   Function mutates the passed-in state object and returns the same
 *   reference. This is "pure" in the architectural sense (no outside
 *   side effects, no hidden dependencies) while avoiding per-frame
 *   allocations.
 */
import type { Vec2 } from 'shared/types';

export interface PlayerMovementState {
  position: Vec2;
  velocity: Vec2;
  facing: Vec2;
  /**
   * Total mass used for both `a = F/m` and the downhill force's mass term.
   * Day 4 Phase 2: initialized to `playerBaseMass`. Day 5+: caller mutates
   * this when items are picked up or dropped (base mass + carried item masses
   * outside the home zone; base mass only inside the home zone).
   */
  mass: number;
  /**
   * Grip/slide state. Persisted across ticks so hysteresis can work — the
   * integrator reads it to decide which branch to run and writes it back
   * when thresholds are crossed.
   */
  isSliding: boolean;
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
  /**
   * Downhill unit vector × sin(tiltAngleRad). Magnitude is dimensionless
   * (0 on a flat arena, `sin(maxTiltAngleRad)` at full tilt). The integrator
   * multiplies this by `mass × slopeGravity` to get the downhill force on
   * the player, so a flat arena produces zero downhill force regardless
   * of other values.
   */
  slopeVec: Vec2;
}

export interface PlayerMovementConfig {
  /** Magnitude of the WASD push force (mass-independent) while gripped. */
  playerInputForce: number;
  /**
   * Downhill force per unit mass per unit sin(tilt). Real-earth g is ~10;
   * tuned hotter for drama. Net downhill force = mass × slopeGravity × sin(tilt).
   */
  slopeGravity: number;
  /**
   * Continuous drag coefficient while gripped. Applied as `v *= exp(-baseDrag × dt)`.
   * Terminal speed on flat ground ≈ playerInputForce / (baseDrag × mass).
   */
  baseDrag: number;
  /** |F_downhill| at which grip → slide transition fires. */
  gripThreshold: number;
  /**
   * |F_downhill| at which slide → grip transition fires. Must be less than
   * `gripThreshold`; the gap is the hysteresis band.
   */
  gripReleaseThreshold: number;
  /**
   * Fraction of `playerInputForce` that still reaches the player while
   * sliding. 0 = no control, 1 = sliding is cosmetic.
   */
  slideInputInfluence: number;
  /**
   * Continuous drag coefficient while sliding. Applied as `v *= exp(-slideDrag × dt)`.
   * Typically `slideDrag < baseDrag` so sliding players keep their momentum.
   */
  slideDrag: number;
}

export function updatePlayerMovement(
  state: PlayerMovementState,
  input: PlayerMovementInput,
  dt: number,
  config: PlayerMovementConfig,
): PlayerMovementState {
  const { velocity, position, facing, mass } = state;
  const { move, cameraForwardAngleRad, slopeVec } = input;
  const {
    playerInputForce,
    slopeGravity,
    baseDrag,
    gripThreshold,
    gripReleaseThreshold,
    slideInputInfluence,
    slideDrag,
  } = config;

  // ── Downhill force magnitude & grip state machine ────────────────────────
  // Compute force magnitude first so the state transition is evaluated on
  // this frame's conditions (fresh mass + fresh slope). The slopeVec already
  // has sin(tilt) baked into its magnitude, so at flat arena this is zero
  // and `isSliding` latches to false on the next tick.
  const downhillForceMag = mass * slopeGravity * Math.hypot(slopeVec.x, slopeVec.y);

  if (state.isSliding) {
    if (downhillForceMag < gripReleaseThreshold) {
      state.isSliding = false;
    }
  } else {
    if (downhillForceMag > gripThreshold) {
      state.isSliding = true;
    }
  }
  const sliding = state.isSliding;

  // ── Input force ──────────────────────────────────────────────────────────
  // While sliding, the player still has partial control — scale the input
  // force by slideInputInfluence. They can steer/fight the slide, but not
  // accelerate as hard as on solid footing.
  const inputForceMag = sliding
    ? playerInputForce * slideInputInfluence
    : playerInputForce;

  let Fx = 0;
  let Fy = 0;

  const inputMag = Math.hypot(move.x, move.y);
  if (inputMag > 1e-4) {
    // Normalize defensively. Keyboard returns unit-or-less; gamepad/network
    // senders may not.
    const rx = move.x / inputMag;
    const ry = move.y / inputMag;

    // Standard 2D rotation by cameraForwardAngleRad:
    //   (x cosθ - y sinθ, x sinθ + y cosθ).
    // At θ=0 this is identity (world-relative).
    const c = Math.cos(cameraForwardAngleRad);
    const s = Math.sin(cameraForwardAngleRad);
    const ix = rx * c - ry * s;
    const iy = rx * s + ry * c;

    Fx += ix * inputForceMag;
    Fy += iy * inputForceMag;

    // Pawn faces the direction it's actually being pushed (even if sliding
    // blunts the force, the attempted direction reads best). When input
    // stops, keep the last facing so the pawn doesn't snap back mid-coast
    // or mid-slide.
    facing.x = ix;
    facing.y = iy;
  }

  // ── Downhill force ───────────────────────────────────────────────────────
  // slopeVec = downhill_unit × sin(tilt). Multiplying by mass × slopeGravity
  // gives the full F = m·g·sin(θ) vector along the downhill direction.
  // Applied regardless of grip state — slope doesn't care how hard the
  // player's feet are digging in.
  Fx += slopeVec.x * mass * slopeGravity;
  Fy += slopeVec.y * mass * slopeGravity;

  // ── Integrate velocity from acceleration ────────────────────────────────
  // a = F / m. Heavier players accelerate more slowly under the same input
  // force (the sluggish-engine feel that items will exploit on Day 5+).
  const invMass = 1 / mass;
  velocity.x += Fx * invMass * dt;
  velocity.y += Fy * invMass * dt;

  // ── Drag ─────────────────────────────────────────────────────────────────
  // Frame-rate independent viscous damping. Continuous solution to
  // `dv/dt = -k·v` is `v(t) = v₀·exp(-k·t)`. Sliders use a lower coefficient
  // (slideDrag), so they keep momentum — "once you slide, you travel".
  const dragK = sliding ? slideDrag : baseDrag;
  const dragFactor = Math.exp(-dragK * dt);
  velocity.x *= dragFactor;
  velocity.y *= dragFactor;

  // ── Integrate position ──────────────────────────────────────────────────
  // Euler is fine at this scale; dt is small (~16ms).
  position.x += velocity.x * dt;
  position.y += velocity.y * dt;

  return state;
}
