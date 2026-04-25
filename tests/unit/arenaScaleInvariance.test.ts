/**
 * Scale-invariance test for the dynamic-arena-sizing physics.
 *
 * Asserts the core invariant from dynamic_arena_resize.md §2:
 *   "A player at the rim of the arena, carrying the same items, with the
 *    same number of other players at home, produces the same tilt in
 *    radians at any arena size."
 *
 * Why it matters: bigger arenas should feel like "more space to maneuver,"
 * not "different physics." This is enforced by tiltSaturationTorque scaling
 * linearly with R. Net torque from a body at fraction f of R with mass m is
 *   |torque| = m × f × R
 * so the steady-state tilt
 *   |tilt|   = min(|torque| / saturation, 1) × maxTilt
 *            = min(m × f × R / (K × R × dramatismFactor), 1) × maxTilt
 *            = min(m × f / (K × dramatismFactor), 1) × maxTilt
 * R cancels — the ratio is scale-free. The test verifies this end-to-end
 * through the actual integrator, catching regressions where someone changes
 * the formula in one place but not another.
 *
 * Run for all three radius modes so a future contributor changing only
 * `sqrt` doesn't silently break `linear` or `additive`.
 */
import { describe, expect, it } from 'vitest';
import {
  computeArenaDimensions,
  type ArenaSizingConfig,
} from '../../shared/sim/arenaSizing';
import {
  createArenaState,
  updateArenaTilt,
  type ArenaBody,
  type ArenaSimConfig,
} from '../../server/src/sim/arena/ArenaSim';

const sizingCfg: ArenaSizingConfig = {
  arenaRadiusBase: 18.0,
  arenaRadiusMode: 'sqrt',
  arenaRadiusLinearPerPlayer: 3.0,
  homeRadiusFraction: 3.0 / 14.4,
  tiltSaturationK: 40 / 14.4,
  playerCountDramatism: 0,
  fallGraceMargin: 0.3,
};

const PHYSICS = {
  maxTiltAngleRad: 0.45,
  tiltResponse: 2.0,
  tiltDamping: 0.85,
};

// Run the integrator long enough that the spring + damping settle the tilt
// vector. 1000 ticks at dt=0.05 = 50 simulated seconds — well past the
// ~0.5s response time of the spring constants above.
function runToSteadyState(
  arenaRadius: number,
  homeRadius: number,
  tiltSaturationTorque: number,
  bodies: ArenaBody[],
): number {
  const state = createArenaState(arenaRadius, homeRadius, 5, PHYSICS.maxTiltAngleRad);
  const cfg: ArenaSimConfig = {
    homeRadius,
    tiltSaturationTorque,
    ...PHYSICS,
  };
  for (let i = 0; i < 1000; i++) {
    updateArenaTilt(state, bodies, 0.05, cfg);
  }
  return state.tiltAngleRad;
}

describe.each(['sqrt', 'linear', 'additive'] as const)(
  'scale invariance — %s mode',
  (mode) => {
    const cfg: ArenaSizingConfig = { ...sizingCfg, arenaRadiusMode: mode };

    it('player at rim with same payload produces same tilt at N=2 vs N=6', () => {
      const dim2 = computeArenaDimensions(2, cfg);
      const dim6 = computeArenaDimensions(6, cfg);

      // Same RELATIVE state: rim of the arena, same total mass.
      const mass = 9.0; // base 1.5 + heavy carry payload
      const tilt2 = runToSteadyState(dim2.arenaRadius, dim2.homeRadius, dim2.tiltSaturationTorque, [
        { x: dim2.arenaRadius, z: 0, mass },
      ]);
      const tilt6 = runToSteadyState(dim6.arenaRadius, dim6.homeRadius, dim6.tiltSaturationTorque, [
        { x: dim6.arenaRadius, z: 0, mass },
      ]);

      expect(tilt2).toBeCloseTo(tilt6, 4);
    });

    it('player at half-radius produces same tilt at N=2 vs N=4', () => {
      const dim2 = computeArenaDimensions(2, cfg);
      const dim4 = computeArenaDimensions(4, cfg);

      const mass = 3.0;
      // Body at fraction f=0.5 of R. Must be outside home (homeRadius is
      // ~0.21·R, so 0.5·R is comfortably past it for both arenas).
      const tilt2 = runToSteadyState(dim2.arenaRadius, dim2.homeRadius, dim2.tiltSaturationTorque, [
        { x: dim2.arenaRadius * 0.5, z: 0, mass },
      ]);
      const tilt4 = runToSteadyState(dim4.arenaRadius, dim4.homeRadius, dim4.tiltSaturationTorque, [
        { x: dim4.arenaRadius * 0.5, z: 0, mass },
      ]);

      expect(tilt2).toBeCloseTo(tilt4, 4);
    });
  },
);

describe('scale invariance — N=2 baseline matches old R=14.4 calibration intent', () => {
  // Today's setup (R=14.4, sat=40) and the new N=2 setup (R=18, sat≈50) should
  // produce the same steady-state tilt for the same RELATIVE state. This is
  // the calibration check from §2: "Solo dev play should feel identical to
  // today (uses 2-player dimensions)."
  it('player at rim with mass=9 tilts identically at R=14.4/sat=40 vs R=18/sat=50', () => {
    const tiltOld = runToSteadyState(14.4, 3.0, 40, [{ x: 14.4, z: 0, mass: 9 }]);
    const dim2 = computeArenaDimensions(2, sizingCfg);
    const tiltNew = runToSteadyState(
      dim2.arenaRadius,
      dim2.homeRadius,
      dim2.tiltSaturationTorque,
      [{ x: dim2.arenaRadius, z: 0, mass: 9 }],
    );
    expect(tiltOld).toBeCloseTo(tiltNew, 4);
  });
});
