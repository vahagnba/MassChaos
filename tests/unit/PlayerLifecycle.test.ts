/**
 * Unit tests for server/src/sim/player/PlayerLifecycle.ts
 *
 * Covers:
 *   - isActive: true iff respawnTicks === 0.
 *   - getRespawnPosition: home spawn (0, 0).
 *   - respawnDelayTicks: ceil(respawnDelayMs * tickRate / 1000).
 *   - processPlayerRespawns: decrement countdowns; teleport at 0.
 *   - processPlayerRespawns: alive players (ticks=0) untouched.
 *   - processFalls: arms countdown when r > fallRadius; calls onFall.
 *   - processFalls: ignores already-falling players.
 *   - processFalls: ignores players inside fallRadius.
 *   - PlayerMap structural typing — plain Map adapter works.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  getRespawnPosition,
  isActive,
  processFalls,
  processPlayerRespawns,
  respawnDelayTicks,
  type LifecyclePlayer,
  type PlayerMap,
} from '../../server/src/sim/player/PlayerLifecycle';

/** Minimal cfg shape that PlayerLifecycle uses. We type-cast to GameConfig
 *  via `as any` since the module only reads fallRadius/respawnDelayMs/
 *  serverTickRate — bringing in shared/config would couple tests to every
 *  unrelated tunable. */
function fakeCfg(overrides: Partial<{ fallRadius: number; respawnDelayMs: number; serverTickRate: number }> = {}) {
  const cfg = {
    fallRadius: 14.7,
    respawnDelayMs: 2000,
    serverTickRate: 20,
    ...overrides,
  };
  return cfg as unknown as Parameters<typeof respawnDelayTicks>[0];
}

/** Plain Map → PlayerMap adapter. */
function makeMap<P>(entries: [string, P][]): PlayerMap<P> {
  const m = new Map(entries);
  return {
    forEach(cb) {
      m.forEach((v, k) => cb(v, k));
    },
  };
}

function makePlayer(overrides: Partial<LifecyclePlayer> = {}): LifecyclePlayer {
  return { id: 'p1', x: 0, z: 0, respawnTicks: 0, ...overrides };
}

describe('isActive', () => {
  it('true when respawnTicks === 0, false otherwise', () => {
    expect(isActive(makePlayer({ respawnTicks: 0 }))).toBe(true);
    expect(isActive(makePlayer({ respawnTicks: 1 }))).toBe(false);
    expect(isActive(makePlayer({ respawnTicks: 99 }))).toBe(false);
  });
});

describe('getRespawnPosition', () => {
  it('returns the home spawn (0, 0)', () => {
    expect(getRespawnPosition(makePlayer())).toEqual({ x: 0, z: 0 });
  });
});

describe('respawnDelayTicks', () => {
  it('ceil(respawnDelayMs × serverTickRate / 1000)', () => {
    expect(respawnDelayTicks(fakeCfg({ respawnDelayMs: 2000, serverTickRate: 20 }))).toBe(40);
    expect(respawnDelayTicks(fakeCfg({ respawnDelayMs: 1500, serverTickRate: 20 }))).toBe(30);
    // 1234 ms × 20 / 1000 = 24.68 → ceil = 25
    expect(respawnDelayTicks(fakeCfg({ respawnDelayMs: 1234, serverTickRate: 20 }))).toBe(25);
    // 0 ms → 0 ticks (don't break callers passing 0)
    expect(respawnDelayTicks(fakeCfg({ respawnDelayMs: 0, serverTickRate: 20 }))).toBe(0);
  });
});

describe('processPlayerRespawns', () => {
  it('decrements countdowns each tick', () => {
    const p = makePlayer({ respawnTicks: 3, x: 99, z: 99 });
    const map = makeMap([['p1', p]]);
    processPlayerRespawns(map);
    expect(p.respawnTicks).toBe(2);
    // Position not touched until countdown reaches 0.
    expect(p.x).toBe(99);
    expect(p.z).toBe(99);
  });

  it('teleports the player to home when countdown hits 0', () => {
    const p = makePlayer({ respawnTicks: 1, x: 99, z: 99 });
    const map = makeMap([['p1', p]]);
    processPlayerRespawns(map);
    expect(p.respawnTicks).toBe(0);
    expect(p.x).toBe(0);
    expect(p.z).toBe(0);
  });

  it('leaves alive players (respawnTicks === 0) untouched', () => {
    const p = makePlayer({ respawnTicks: 0, x: 5, z: -3 });
    const map = makeMap([['p1', p]]);
    processPlayerRespawns(map);
    expect(p.respawnTicks).toBe(0);
    expect(p.x).toBe(5);
    expect(p.z).toBe(-3);
  });

  it('handles multiple players independently', () => {
    const a = makePlayer({ id: 'a', respawnTicks: 1, x: 10, z: 0 });
    const b = makePlayer({ id: 'b', respawnTicks: 5, x: 10, z: 0 });
    const c = makePlayer({ id: 'c', respawnTicks: 0, x: 10, z: 0 });
    const map = makeMap([['a', a], ['b', b], ['c', c]]);
    processPlayerRespawns(map);
    expect(a.respawnTicks).toBe(0);
    expect(a.x).toBe(0); // teleported
    expect(b.respawnTicks).toBe(4);
    expect(b.x).toBe(10); // not yet
    expect(c.x).toBe(10); // alive, untouched
  });
});

describe('processFalls', () => {
  it('arms respawnTicks and fires onFall when r > fallRadius', () => {
    const cfg = fakeCfg({ fallRadius: 10, respawnDelayMs: 2000, serverTickRate: 20 });
    const p = makePlayer({ id: 'p1', x: 11, z: 0 });
    const map = makeMap([['p1', p]]);
    const onFall = vi.fn();
    processFalls(map, cfg as never, onFall);
    expect(p.respawnTicks).toBe(40); // 2000 ms × 20 / 1000
    expect(onFall).toHaveBeenCalledTimes(1);
    expect(onFall).toHaveBeenCalledWith('p1', 11, 0);
  });

  it('ignores players still inside fallRadius', () => {
    const cfg = fakeCfg({ fallRadius: 10 });
    const p = makePlayer({ x: 9, z: 0 });
    const map = makeMap([['p1', p]]);
    const onFall = vi.fn();
    processFalls(map, cfg as never, onFall);
    expect(p.respawnTicks).toBe(0);
    expect(onFall).not.toHaveBeenCalled();
  });

  it('ignores players already falling (respawnTicks > 0)', () => {
    const cfg = fakeCfg({ fallRadius: 10 });
    const p = makePlayer({ x: 99, z: 0, respawnTicks: 5 });
    const map = makeMap([['p1', p]]);
    const onFall = vi.fn();
    processFalls(map, cfg as never, onFall);
    expect(p.respawnTicks).toBe(5); // unchanged — countdown is decremented elsewhere
    expect(onFall).not.toHaveBeenCalled();
  });

  it('uses squared radial distance, so diagonal overshoot also triggers', () => {
    const cfg = fakeCfg({ fallRadius: 10 });
    // r = sqrt(8² + 8²) ≈ 11.31 > 10
    const p = makePlayer({ x: 8, z: 8 });
    const map = makeMap([['p1', p]]);
    const onFall = vi.fn();
    processFalls(map, cfg as never, onFall);
    expect(p.respawnTicks).toBeGreaterThan(0);
    expect(onFall).toHaveBeenCalledWith('p1', 8, 8);
  });

  it('exactly on fallRadius does not trigger (strict >)', () => {
    const cfg = fakeCfg({ fallRadius: 10 });
    const p = makePlayer({ x: 10, z: 0 }); // r² = 100 = fall² → not >
    const map = makeMap([['p1', p]]);
    const onFall = vi.fn();
    processFalls(map, cfg as never, onFall);
    expect(p.respawnTicks).toBe(0);
    expect(onFall).not.toHaveBeenCalled();
  });
});
