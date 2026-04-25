/**
 * server/src/sim/arena/ArenaSim.ts — Pure arena-balance integrator.
 *
 * Purpose:
 *   Advance the arena's tilt one tick. Computes the net torque from every
 *   body outside the home zone, derives a target tilt vector, and springs
 *   toward it with damping. No Colyseus / THREE imports — this is the
 *   authoritative simulation kernel, identical to how PlayerMovement.ts
 *   is structured on the client.
 *
 * Inputs:
 *   - `state`          — ArenaState (shared). Mutated in place: tiltDirection,
 *                        tiltAngleRad, angularVelocity, totalTorque.
 *   - `bodies`         — iterable of { x, z, mass }. The caller decides what
 *                        counts as a "body" (players, later also dropped
 *                        items). Keeps this module free of PlayerState and
 *                        ItemState knowledge.
 *   - `dt`             — seconds since last tick.
 *   - `config`         — narrow subset of gameConfig.
 *
 * Physics model (design invariant from GAME_STRUCTURE §8):
 *   torque_i = mass_i × position_i   (position from arena center)
 *
 *   position already encodes direction × radial_distance, so multiplying by
 *   mass gives a 2D torque vector whose length is `mass × r`. Players and
 *   items inside `homeRadius` contribute ZERO (home is mass-neutral).
 *
 *   Target tilt vector = normalized(totalTorque) × clamp(
 *     |totalTorque| / tiltSaturationTorque * maxTiltAngleRad,
 *     0, maxTiltAngleRad).
 *   i.e. target direction = torque direction; target magnitude scales
 *   linearly with torque up to the saturation point, then caps.
 *
 *   Integration (spring + damping):
 *     force       = (target - tilt) × tiltResponse
 *     angularVel += force × dt
 *     angularVel *= tiltDamping        (per-tick discrete bleed)
 *     tilt       += angularVel × dt
 *   Then tilt is clamped to maxTiltAngleRad as a final safety.
 *
 *   tiltDamping is a discrete per-tick factor, so this integrator assumes
 *   a roughly fixed `dt` (setSimulationInterval locks the server to
 *   `serverTickRate`, so that holds in practice). If `dt` varies a lot,
 *   compensate: `dampingScaled = Math.pow(tiltDamping, dt * tickRate)`.
 *
 * Purity note:
 *   Mutates `state` in place and returns the same reference. No allocations
 *   per tick beyond two local scratch tuples. Matches PlayerMovement.ts.
 */
import type { ArenaState, Vec2 } from 'shared/types';

/** A point mass in the arena plane. Keeps this module blind to whether
 *  the mass belongs to a player, an item, or something else. */
export interface ArenaBody {
  x: number;
  z: number;
  mass: number;
}

export interface ArenaSimConfig {
  homeRadius: number;
  maxTiltAngleRad: number;
  tiltResponse: number;
  tiltDamping: number;
  tiltSaturationTorque: number;
}

export function updateArenaTilt(
  state: ArenaState,
  bodies: Iterable<ArenaBody>,
  dt: number,
  config: ArenaSimConfig,
): ArenaState {
  const { homeRadius, maxTiltAngleRad, tiltResponse, tiltDamping, tiltSaturationTorque } = config;

  // ── 1. Sum torque from all bodies outside home ──
  let torqueX = 0;
  let torqueZ = 0;
  const homeR2 = homeRadius * homeRadius;
  for (const b of bodies) {
    const r2 = b.x * b.x + b.z * b.z;
    if (r2 < homeR2) continue; // home-zone bodies contribute nothing
    torqueX += b.x * b.mass;
    torqueZ += b.z * b.mass;
  }
  state.totalTorque.x = torqueX;
  state.totalTorque.y = torqueZ;

  // ── 2. Derive target tilt vector from torque ──
  const torqueMag = Math.hypot(torqueX, torqueZ);
  let targetX = 0;
  let targetZ = 0;
  if (torqueMag > 0) {
    // Normalize then scale by desired magnitude, clamped to maxTiltAngleRad.
    const targetMag = Math.min(torqueMag / tiltSaturationTorque, 1) * maxTiltAngleRad;
    const invMag = 1 / torqueMag;
    targetX = torqueX * invMag * targetMag;
    targetZ = torqueZ * invMag * targetMag;
  }

  // ── 3. Reconstruct current tilt vector, step spring + damping ──
  const tiltVecX = state.tiltDirection.x * state.tiltAngleRad;
  const tiltVecZ = state.tiltDirection.y * state.tiltAngleRad;

  const dx = targetX - tiltVecX;
  const dz = targetZ - tiltVecZ;

  // Spring: force proportional to displacement. tiltResponse maps a unit
  // displacement to a unit-per-second acceleration.
  state.angularVelocity.x = (state.angularVelocity.x + dx * tiltResponse * dt) * tiltDamping;
  state.angularVelocity.y = (state.angularVelocity.y + dz * tiltResponse * dt) * tiltDamping;

  let newTiltX = tiltVecX + state.angularVelocity.x * dt;
  let newTiltZ = tiltVecZ + state.angularVelocity.y * dt;

  // ── 4. Clamp new tilt magnitude and decompose into dir/angle ──
  const newMag = Math.hypot(newTiltX, newTiltZ);
  if (newMag > maxTiltAngleRad) {
    const s = maxTiltAngleRad / newMag;
    newTiltX *= s;
    newTiltZ *= s;
    // Also bleed the component of velocity pushing further outside the cap
    // so we don't "pump" against the clamp.
    const invMag = 1 / newMag;
    const dirX = newTiltX * invMag;
    const dirZ = newTiltZ * invMag;
    const radialVel = state.angularVelocity.x * dirX + state.angularVelocity.y * dirZ;
    if (radialVel > 0) {
      state.angularVelocity.x -= radialVel * dirX;
      state.angularVelocity.y -= radialVel * dirZ;
    }
    state.tiltAngleRad = maxTiltAngleRad;
    state.tiltDirection.x = dirX;
    state.tiltDirection.y = dirZ;
  } else if (newMag > 1e-6) {
    const invMag = 1 / newMag;
    state.tiltDirection.x = newTiltX * invMag;
    state.tiltDirection.y = newTiltZ * invMag;
    state.tiltAngleRad = newMag;
  } else {
    // Below numerical noise — freeze to flat. Leaving tiltDirection as the
    // last valid unit vector would be fine too, but zeroing makes the
    // debug overlay less twitchy when idle.
    state.tiltDirection.x = 0;
    state.tiltDirection.y = 0;
    state.tiltAngleRad = 0;
  }

  return state;
}

/** Convenience: create a fresh ArenaState with zeros.
 *  Used by GameRoom to initialize its server-side sim state on room create.
 *  `fallRadius` and `tiltSaturationTorque` default to derived values from
 *  the inputs; the caller (typically GameRoom) overwrites them per-round
 *  based on playerCount via computeArenaDimensions(). */
export function createArenaState(
  radius: number,
  homeRadius: number,
  zoneCount: number,
  maxTiltAngleRad: number,
): ArenaState {
  return {
    radius,
    homeRadius,
    fallRadius: radius,
    tiltSaturationTorque: 0,
    zoneCount,
    maxTiltAngleRad,
    tiltDirection: { x: 0, y: 0 },
    tiltAngleRad: 0,
    angularVelocity: { x: 0, y: 0 },
    totalTorque: { x: 0, y: 0 },
  };
}

/** Vec2 helper — kept local rather than imported since ArenaSim has no
 *  other geometry dependency and we want to stay self-contained. */
export type { Vec2 };
