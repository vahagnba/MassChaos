/**
 * Unit tests for server/src/sim/items/ItemSpawner.ts
 *
 * Covers:
 *   - Empty-config edge cases (itemsPerZone <= 0, empty itemMasses).
 *   - Item count = itemMasses.length × itemsPerZone.
 *   - Per-zone net torque ≈ 0 (roots-of-unity identity).
 *   - Each zone uses its zoneRadius midpoint between (homeRadius, arenaRadius).
 *   - Zones get distinct β values when AngleSource returns different angles.
 *   - id, mass, zoneIndex, radius, state, carrier, spawnPosition all set.
 *   - Items live strictly outside homeRadius and inside arenaRadius.
 */
import { describe, expect, it } from 'vitest';
import {
  spawnItems,
  type SpawnConfig,
} from '../../server/src/sim/items/ItemSpawner';

const baseConfig: SpawnConfig = {
  itemsPerZone: 4,
  itemMasses: [1, 2, 3, 4, 5],
  arenaRadius: 14.4,
  homeRadius: 3,
  itemRadius: 0.4,
};

function torqueOf(items: { position: { x: number; y: number }; mass: number }[]) {
  let tx = 0;
  let ty = 0;
  for (const it of items) {
    tx += it.position.x * it.mass;
    ty += it.position.y * it.mass;
  }
  return { tx, ty };
}

describe('spawnItems — edge cases', () => {
  it('returns empty when itemsPerZone <= 0', () => {
    expect(spawnItems({ ...baseConfig, itemsPerZone: 0 })).toEqual([]);
    expect(spawnItems({ ...baseConfig, itemsPerZone: -1 })).toEqual([]);
  });

  it('returns empty when itemMasses is empty', () => {
    expect(spawnItems({ ...baseConfig, itemMasses: [] })).toEqual([]);
  });
});

describe('spawnItems — count and structure', () => {
  it('produces itemMasses.length × itemsPerZone items', () => {
    const items = spawnItems(baseConfig, () => 0);
    expect(items).toHaveLength(5 * 4);
  });

  it('assigns id "item-{W}-{k}" and zoneIndex matches W', () => {
    const items = spawnItems(baseConfig, () => 0);
    for (let W = 0; W < baseConfig.itemMasses.length; W++) {
      for (let k = 0; k < baseConfig.itemsPerZone; k++) {
        const it = items[W * baseConfig.itemsPerZone + k];
        expect(it.id).toBe(`item-${W}-${k}`);
        expect(it.zoneIndex).toBe(W);
        expect(it.mass).toBe(baseConfig.itemMasses[W]);
        expect(it.radius).toBe(baseConfig.itemRadius);
        expect(it.state).toBe('idle');
        expect(it.carrierPlayerId).toBeNull();
        // spawnPosition should be a copy of the initial position.
        expect(it.spawnPosition.x).toBe(it.position.x);
        expect(it.spawnPosition.y).toBe(it.position.y);
      }
    }
  });
});

describe('spawnItems — placement geometry', () => {
  it('places each zone at the midpoint radius (homeRadius + playable·(W+0.5)/N)', () => {
    const items = spawnItems(baseConfig, () => 0);
    const N = baseConfig.itemMasses.length;
    const playable = baseConfig.arenaRadius - baseConfig.homeRadius;
    for (let W = 0; W < N; W++) {
      const expectedR = baseConfig.homeRadius + playable * ((W + 0.5) / N);
      const k0 = items[W * baseConfig.itemsPerZone];
      const r = Math.hypot(k0.position.x, k0.position.y);
      expect(r).toBeCloseTo(expectedR, 6);
    }
  });

  it('every item lies strictly outside homeRadius and inside arenaRadius', () => {
    const items = spawnItems(baseConfig, () => Math.random() * Math.PI * 2);
    for (const it of items) {
      const r = Math.hypot(it.position.x, it.position.y);
      expect(r).toBeGreaterThan(baseConfig.homeRadius);
      expect(r).toBeLessThan(baseConfig.arenaRadius);
    }
  });
});

describe('spawnItems — balance', () => {
  it('per-zone net torque ≈ 0 for any β (roots-of-unity)', () => {
    const items = spawnItems(baseConfig, () => 1.234); // arbitrary β, same per zone
    const N = baseConfig.itemMasses.length;
    for (let W = 0; W < N; W++) {
      const slice = items.slice(W * baseConfig.itemsPerZone, (W + 1) * baseConfig.itemsPerZone);
      const { tx, ty } = torqueOf(slice);
      expect(tx).toBeCloseTo(0, 9);
      expect(ty).toBeCloseTo(0, 9);
    }
  });

  it('total net torque ≈ 0 (sum of zero-zones)', () => {
    // Provide a deterministic angle source that returns a different β per call.
    const betas = [0.1, 0.7, 1.5, 2.2, 3.0];
    let i = 0;
    const items = spawnItems(baseConfig, () => betas[i++]);
    const { tx, ty } = torqueOf(items);
    expect(tx).toBeCloseTo(0, 9);
    expect(ty).toBeCloseTo(0, 9);
  });

  it('balance holds for 2 items per zone (minimum balanceable)', () => {
    const items = spawnItems({ ...baseConfig, itemsPerZone: 2 }, () => 0.5);
    for (let W = 0; W < baseConfig.itemMasses.length; W++) {
      const slice = items.slice(W * 2, (W + 1) * 2);
      const { tx, ty } = torqueOf(slice);
      expect(tx).toBeCloseTo(0, 9);
      expect(ty).toBeCloseTo(0, 9);
    }
  });
});

describe('spawnItems — angle source', () => {
  it('uses a fresh β for each zone (one call per zone)', () => {
    let calls = 0;
    spawnItems(baseConfig, () => {
      calls++;
      return 0;
    });
    expect(calls).toBe(baseConfig.itemMasses.length);
  });

  it('different β per zone produces different angular offsets', () => {
    const items = spawnItems(
      { ...baseConfig, itemsPerZone: 4 },
      ((): (() => number) => {
        const seq = [0, Math.PI / 6, Math.PI / 4, Math.PI / 3, Math.PI / 2];
        let i = 0;
        return () => seq[i++];
      })(),
    );
    // First item of each zone should be at angle β_W.
    for (let W = 0; W < baseConfig.itemMasses.length; W++) {
      const it = items[W * 4];
      const angle = Math.atan2(it.position.y, it.position.x);
      // atan2 returns same as input only modulo 2π. Compare via cos/sin.
      const expectedBeta = [0, Math.PI / 6, Math.PI / 4, Math.PI / 3, Math.PI / 2][W];
      expect(Math.cos(angle)).toBeCloseTo(Math.cos(expectedBeta), 6);
      expect(Math.sin(angle)).toBeCloseTo(Math.sin(expectedBeta), 6);
    }
  });
});
