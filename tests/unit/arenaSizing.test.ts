/**
 * Unit tests for shared/sim/arenaSizing.ts
 *
 * Covers:
 *   - N=1 floors to N=2 dimensions (solo dev play uses the 2-player arena).
 *   - homeRadius is a constant fraction of arenaRadius.
 *   - fallRadius = arenaRadius + fallGraceMargin (additive grace, not ratio).
 *   - Each radius mode (sqrt / linear / additive) produces expected values
 *     for N=2..6, matching the worked-out tables in dynamic_arena_resize.md §3.
 *   - tiltSaturationTorque scales linearly with R when dramatism = 0.
 *   - playerCountDramatism multiplies saturation by (1 + (N-2)·dramatism).
 *   - effectivePlayerCount reflects the N=2 floor.
 */
import { describe, expect, it } from 'vitest';
import {
  computeArenaDimensions,
  type ArenaSizingConfig,
} from '../../shared/sim/arenaSizing';

// Match shared/config defaults so test expectations align with prod values.
const R_BASE = 18.0;
const HOME_FRACTION = 3.0 / 14.4;     // ≈ 0.20833
const SAT_K = 40 / 14.4;              // ≈ 2.7778
const FALL_GRACE = 0.3;
const PER_PLAYER = 3.0;

const baseCfg = (overrides: Partial<ArenaSizingConfig> = {}): ArenaSizingConfig => ({
  arenaRadiusBase: R_BASE,
  arenaRadiusMode: 'sqrt',
  arenaRadiusLinearPerPlayer: PER_PLAYER,
  homeRadiusFraction: HOME_FRACTION,
  tiltSaturationK: SAT_K,
  playerCountDramatism: 0,
  fallGraceMargin: FALL_GRACE,
  ...overrides,
});

describe('computeArenaDimensions — floor at N=2', () => {
  it('N=1 returns the same dimensions as N=2', () => {
    const cfg = baseCfg();
    const d1 = computeArenaDimensions(1, cfg);
    const d2 = computeArenaDimensions(2, cfg);
    expect(d1.arenaRadius).toBeCloseTo(d2.arenaRadius, 6);
    expect(d1.homeRadius).toBeCloseTo(d2.homeRadius, 6);
    expect(d1.fallRadius).toBeCloseTo(d2.fallRadius, 6);
    expect(d1.tiltSaturationTorque).toBeCloseTo(d2.tiltSaturationTorque, 6);
    expect(d1.effectivePlayerCount).toBe(2);
  });

  it('N=0 also floors to N=2', () => {
    const cfg = baseCfg();
    const d0 = computeArenaDimensions(0, cfg);
    expect(d0.effectivePlayerCount).toBe(2);
    expect(d0.arenaRadius).toBeCloseTo(R_BASE, 6);
  });
});

describe('computeArenaDimensions — derived ratios', () => {
  it.each([2, 3, 4, 5, 6])('homeRadius / arenaRadius === homeRadiusFraction at N=%i', (N) => {
    for (const mode of ['sqrt', 'linear', 'additive'] as const) {
      const d = computeArenaDimensions(N, baseCfg({ arenaRadiusMode: mode }));
      expect(d.homeRadius / d.arenaRadius).toBeCloseTo(HOME_FRACTION, 6);
    }
  });

  it.each([2, 3, 4, 5, 6])('fallRadius − arenaRadius === fallGraceMargin at N=%i', (N) => {
    for (const mode of ['sqrt', 'linear', 'additive'] as const) {
      const d = computeArenaDimensions(N, baseCfg({ arenaRadiusMode: mode }));
      expect(d.fallRadius - d.arenaRadius).toBeCloseTo(FALL_GRACE, 6);
    }
  });
});

describe('computeArenaDimensions — sqrt mode', () => {
  // Expected values from dynamic_arena_resize.md §3 table.
  const expected: Record<number, number> = {
    2: 18.0,
    3: 18 * Math.sqrt(1.5),  // ≈ 22.04
    4: 18 * Math.sqrt(2),    // ≈ 25.46
    5: 18 * Math.sqrt(2.5),  // ≈ 28.46
    6: 18 * Math.sqrt(3),    // ≈ 31.18
  };
  it.each(Object.entries(expected))('N=%s → R≈%f', (nStr, R) => {
    const N = Number(nStr);
    const d = computeArenaDimensions(N, baseCfg({ arenaRadiusMode: 'sqrt' }));
    expect(d.arenaRadius).toBeCloseTo(R, 4);
  });
});

describe('computeArenaDimensions — linear mode', () => {
  const expected: Record<number, number> = {
    2: 18,
    3: 27,
    4: 36,
    5: 45,
    6: 54,
  };
  it.each(Object.entries(expected))('N=%s → R=%f', (nStr, R) => {
    const N = Number(nStr);
    const d = computeArenaDimensions(N, baseCfg({ arenaRadiusMode: 'linear' }));
    expect(d.arenaRadius).toBeCloseTo(R, 6);
  });
});

describe('computeArenaDimensions — additive mode', () => {
  const expected: Record<number, number> = {
    2: 18,
    3: 21,
    4: 24,
    5: 27,
    6: 30,
  };
  it.each(Object.entries(expected))('N=%s → R=%f', (nStr, R) => {
    const N = Number(nStr);
    const d = computeArenaDimensions(N, baseCfg({ arenaRadiusMode: 'additive' }));
    expect(d.arenaRadius).toBeCloseTo(R, 6);
  });
});

describe('computeArenaDimensions — tiltSaturationTorque scaling', () => {
  it('with dramatism=0, saturation is linear in R', () => {
    // Two arena sizes, same dramatism. saturation/R should be constant.
    const d2 = computeArenaDimensions(2, baseCfg({ arenaRadiusMode: 'linear' }));
    const d4 = computeArenaDimensions(4, baseCfg({ arenaRadiusMode: 'linear' }));
    expect(d4.arenaRadius / d2.arenaRadius).toBeCloseTo(2, 6);
    expect(d4.tiltSaturationTorque / d2.tiltSaturationTorque).toBeCloseTo(2, 6);
  });

  it('at N=2, dramatism has no effect (the bonus only kicks in for N>2)', () => {
    const a = computeArenaDimensions(2, baseCfg({ playerCountDramatism: 0 }));
    const b = computeArenaDimensions(2, baseCfg({ playerCountDramatism: 0.1 }));
    expect(a.tiltSaturationTorque).toBeCloseTo(b.tiltSaturationTorque, 6);
  });

  it('dramatism=0.1 at N=6 (linear mode) gives 1.4× saturation vs dramatism=0', () => {
    const a = computeArenaDimensions(6, baseCfg({
      arenaRadiusMode: 'linear',
      playerCountDramatism: 0,
    }));
    const b = computeArenaDimensions(6, baseCfg({
      arenaRadiusMode: 'linear',
      playerCountDramatism: 0.1,
    }));
    expect(b.tiltSaturationTorque / a.tiltSaturationTorque).toBeCloseTo(1.4, 6);
  });
});

describe('computeArenaDimensions — N=2 default values match config calibration', () => {
  it('R=18 → home≈3.75, fall=18.3, sat≈50', () => {
    const d = computeArenaDimensions(2, baseCfg());
    expect(d.arenaRadius).toBeCloseTo(18, 6);
    expect(d.homeRadius).toBeCloseTo(18 * HOME_FRACTION, 6); // ≈ 3.75
    expect(d.fallRadius).toBeCloseTo(18.3, 6);
    expect(d.tiltSaturationTorque).toBeCloseTo(SAT_K * 18, 4); // ≈ 50.0
  });
});
