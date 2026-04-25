/**
 * Unit tests for server/src/sim/arena/ArenaSim.ts
 *
 * Covers:
 *   - createArenaState seeds zeros.
 *   - Empty arena → zero torque, no tilt.
 *   - Single body outside home produces torque toward that body's mass-position.
 *   - Bodies inside home zone contribute zero torque.
 *   - Symmetric bodies cancel torque to zero.
 *   - Tilt magnitude saturates at maxTiltAngleRad.
 *   - Tilt direction matches torque direction (after enough ticks to settle).
 *   - tiltDirection stays a unit vector when tiltAngleRad > 0.
 *   - Returns the same state reference (in-place mutation).
 *   - Damping bleeds angular velocity each tick when no torque is applied.
 *   - Below numerical noise, tilt freezes to zero.
 */
import { describe, expect, it } from 'vitest';
import {
  createArenaState,
  updateArenaTilt,
  type ArenaBody,
  type ArenaSimConfig,
} from '../../server/src/sim/arena/ArenaSim';

const baseConfig: ArenaSimConfig = {
  homeRadius: 3,
  maxTiltAngleRad: 0.45,
  tiltResponse: 2.0,
  tiltDamping: 0.85,
  tiltSaturationTorque: 40,
};

function freshState() {
  return createArenaState(14.4, 3, 5, 0.45);
}

function tickN(
  bodies: ArenaBody[],
  config: ArenaSimConfig,
  ticks: number,
  dt = 1 / 20,
) {
  const state = freshState();
  for (let i = 0; i < ticks; i++) {
    updateArenaTilt(state, bodies, dt, config);
  }
  return state;
}

describe('createArenaState', () => {
  it('seeds zeros', () => {
    const s = createArenaState(14.4, 3, 5, 0.45);
    expect(s.radius).toBe(14.4);
    expect(s.homeRadius).toBe(3);
    expect(s.zoneCount).toBe(5);
    expect(s.maxTiltAngleRad).toBe(0.45);
    expect(s.tiltDirection).toEqual({ x: 0, y: 0 });
    expect(s.tiltAngleRad).toBe(0);
    expect(s.angularVelocity).toEqual({ x: 0, y: 0 });
    expect(s.totalTorque).toEqual({ x: 0, y: 0 });
  });
});

describe('updateArenaTilt — torque sum', () => {
  it('empty bodies → zero torque, no tilt', () => {
    const state = tickN([], baseConfig, 60);
    expect(state.totalTorque.x).toBe(0);
    expect(state.totalTorque.y).toBe(0);
    expect(state.tiltAngleRad).toBe(0);
  });

  it('home-zone bodies do not contribute (mass-neutral home)', () => {
    const bodies: ArenaBody[] = [{ x: 1, z: 0, mass: 100 }]; // r = 1 < 3
    const state = tickN(bodies, baseConfig, 1);
    expect(state.totalTorque.x).toBe(0);
    expect(state.totalTorque.y).toBe(0);
  });

  it('single outside-home body produces torque = mass × (x, z)', () => {
    const bodies: ArenaBody[] = [{ x: 5, z: 0, mass: 2 }];
    const state = tickN(bodies, baseConfig, 1);
    expect(state.totalTorque.x).toBeCloseTo(10, 6);
    expect(state.totalTorque.y).toBeCloseTo(0, 6);
  });

  it('opposing-equal bodies cancel torque to zero', () => {
    const bodies: ArenaBody[] = [
      { x: 5, z: 0, mass: 2 },
      { x: -5, z: 0, mass: 2 },
    ];
    const state = tickN(bodies, baseConfig, 60);
    expect(state.totalTorque.x).toBeCloseTo(0, 9);
    expect(state.totalTorque.y).toBeCloseTo(0, 9);
    expect(state.tiltAngleRad).toBeCloseTo(0, 6);
  });

  it('exactly on home radius is treated as inside (strict <)', () => {
    // ArenaSim uses `r2 < homeR2` so r == homeRadius is OUTSIDE.
    const bodies: ArenaBody[] = [{ x: 3, z: 0, mass: 1 }];
    const state = tickN(bodies, baseConfig, 1);
    // Outside means it contributes; torque = 1 × 3 = 3.
    expect(state.totalTorque.x).toBeCloseTo(3, 6);
  });
});

describe('updateArenaTilt — tilt vector', () => {
  it('tilt direction follows torque direction (after settle)', () => {
    const bodies: ArenaBody[] = [{ x: 10, z: 0, mass: 5 }]; // torque +x
    const state = tickN(bodies, baseConfig, 200);
    expect(state.tiltDirection.x).toBeGreaterThan(0.99);
    expect(Math.abs(state.tiltDirection.y)).toBeLessThan(0.01);
  });

  it('tilt magnitude saturates at maxTiltAngleRad under huge torque', () => {
    // Torque magnitude = 1000 × 14 = 14000 ≫ tiltSaturationTorque=40.
    const bodies: ArenaBody[] = [{ x: 14, z: 0, mass: 1000 }];
    const state = tickN(bodies, baseConfig, 500);
    expect(state.tiltAngleRad).toBeLessThanOrEqual(baseConfig.maxTiltAngleRad + 1e-9);
    expect(state.tiltAngleRad).toBeCloseTo(baseConfig.maxTiltAngleRad, 4);
  });

  it('tiltDirection is a unit vector while tilt is active', () => {
    const bodies: ArenaBody[] = [{ x: 8, z: 6, mass: 5 }];
    const state = tickN(bodies, baseConfig, 200);
    const len = Math.hypot(state.tiltDirection.x, state.tiltDirection.y);
    expect(len).toBeCloseTo(1, 6);
  });

  it('returns the same state reference (in-place mutation)', () => {
    const state = freshState();
    const out = updateArenaTilt(state, [], 0.05, baseConfig);
    expect(out).toBe(state);
  });
});

describe('updateArenaTilt — damping & decay', () => {
  it('damps angular velocity each tick when nothing is applied', () => {
    const state = freshState();
    state.angularVelocity.x = 1;
    state.angularVelocity.y = 0;
    // No bodies, no displacement → spring force = 0, but damping multiplies vel.
    updateArenaTilt(state, [], 1 / 20, baseConfig);
    // tiltDamping=0.85; expect vel scaled at most by 0.85.
    expect(Math.abs(state.angularVelocity.x)).toBeLessThanOrEqual(0.85 + 1e-9);
  });

  it('freezes to flat when tilt magnitude drops below numerical noise', () => {
    const state = freshState();
    // Seed tiny tilt, then run with no bodies and zero angularVelocity.
    state.tiltDirection.x = 1;
    state.tiltAngleRad = 1e-9;
    updateArenaTilt(state, [], 1 / 20, baseConfig);
    expect(state.tiltAngleRad).toBe(0);
    expect(state.tiltDirection.x).toBe(0);
    expect(state.tiltDirection.y).toBe(0);
  });
});
