/**
 * Unit tests for server/src/sim/round/RoundLifecycle.ts
 *
 * Covers:
 *   - createRoundState defaults.
 *   - isRoundLive only true for 'playing'.
 *   - waiting → countdown when playerCount >= minPlayersToStart.
 *   - waiting stays waiting when below minPlayersToStart.
 *   - countdown → playing when now >= phaseEndsAt.
 *   - playing → ended populates winnerId from onRoundEnd.
 *   - ended → waiting on roundEndDisplayMs elapse, clears winnerId, calls onReset.
 *   - Hooks fire in the correct phase transitions only.
 *   - phaseEndsAt is set to now + duration on each transition.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createRoundState,
  isRoundLive,
  updateRound,
  type RoundConfig,
  type RoundHooks,
  type RoundState,
} from '../../server/src/sim/round/RoundLifecycle';

const cfg: RoundConfig = {
  countdownMs: 3000,
  roundDurationMs: 120_000,
  roundEndDisplayMs: 5000,
  minPlayersToStart: 1,
  // FFA preserves the auto-start behavior these tests assert. Solo would
  // be equivalent here; teams would require swapping to host-triggered
  // transitions, which isn't what this suite is exercising.
  mode: 'ffa',
};

function makeHooks(opts: {
  playerCount?: number;
  winner?: string;
} = {}): RoundHooks & {
  onCountdownStart: ReturnType<typeof vi.fn>;
  onRoundEnd: ReturnType<typeof vi.fn>;
  onReset: ReturnType<typeof vi.fn>;
} {
  return {
    playerCount: () => opts.playerCount ?? 1,
    onCountdownStart: vi.fn(),
    onRoundEnd: vi.fn().mockReturnValue(opts.winner ?? ''),
    onReset: vi.fn(),
  };
}

describe('isRoundLive', () => {
  it('true for "playing", false otherwise', () => {
    expect(isRoundLive('playing')).toBe(true);
    expect(isRoundLive('waiting')).toBe(false);
    expect(isRoundLive('countdown')).toBe(false);
    expect(isRoundLive('ended')).toBe(false);
    expect(isRoundLive('garbage')).toBe(false);
  });
});

describe('createRoundState', () => {
  it('defaults to waiting / 0 / empty winner', () => {
    const s = createRoundState();
    expect(s.phase).toBe('waiting');
    expect(s.phaseEndsAt).toBe(0);
    expect(s.winnerId).toBe('');
  });
});

describe('updateRound — waiting → countdown', () => {
  it('transitions when playerCount >= minPlayersToStart and fires onCountdownStart', () => {
    const round = createRoundState();
    const hooks = makeHooks({ playerCount: 1 });
    updateRound(round, 1000, cfg, hooks);
    expect(round.phase).toBe('countdown');
    expect(round.phaseEndsAt).toBe(1000 + cfg.countdownMs);
    expect(hooks.onCountdownStart).toHaveBeenCalledTimes(1);
  });

  it('stays waiting when below minPlayersToStart', () => {
    const round = createRoundState();
    const hooks = makeHooks({ playerCount: 0 });
    updateRound(round, 1000, { ...cfg, minPlayersToStart: 2 }, hooks);
    expect(round.phase).toBe('waiting');
    expect(round.phaseEndsAt).toBe(0);
    expect(hooks.onCountdownStart).not.toHaveBeenCalled();
  });
});

describe('updateRound — countdown → playing', () => {
  it('transitions when now >= phaseEndsAt; sets new phaseEndsAt', () => {
    const round: RoundState = { phase: 'countdown', phaseEndsAt: 5000, winnerId: '' };
    const hooks = makeHooks();
    updateRound(round, 5000, cfg, hooks);
    expect(round.phase).toBe('playing');
    expect(round.phaseEndsAt).toBe(5000 + cfg.roundDurationMs);
  });

  it('stays in countdown while now < phaseEndsAt', () => {
    const round: RoundState = { phase: 'countdown', phaseEndsAt: 5000, winnerId: '' };
    const hooks = makeHooks();
    updateRound(round, 4999, cfg, hooks);
    expect(round.phase).toBe('countdown');
    expect(round.phaseEndsAt).toBe(5000);
  });
});

describe('updateRound — playing → ended', () => {
  it('populates winnerId from onRoundEnd and arms display window', () => {
    const round: RoundState = { phase: 'playing', phaseEndsAt: 1000, winnerId: '' };
    const hooks = makeHooks({ winner: 'sess-7' });
    updateRound(round, 1500, cfg, hooks);
    expect(round.phase).toBe('ended');
    expect(round.winnerId).toBe('sess-7');
    expect(round.phaseEndsAt).toBe(1500 + cfg.roundEndDisplayMs);
    expect(hooks.onRoundEnd).toHaveBeenCalledTimes(1);
  });

  it('handles tie/empty winner ("")', () => {
    const round: RoundState = { phase: 'playing', phaseEndsAt: 0, winnerId: '' };
    const hooks = makeHooks({ winner: '' });
    updateRound(round, 1, cfg, hooks);
    expect(round.phase).toBe('ended');
    expect(round.winnerId).toBe('');
  });
});

describe('updateRound — ended → waiting', () => {
  it('calls onReset, clears winnerId, returns to waiting/0', () => {
    const round: RoundState = { phase: 'ended', phaseEndsAt: 100, winnerId: 'sess-7' };
    const hooks = makeHooks();
    updateRound(round, 100, cfg, hooks);
    expect(round.phase).toBe('waiting');
    expect(round.phaseEndsAt).toBe(0);
    expect(round.winnerId).toBe('');
    expect(hooks.onReset).toHaveBeenCalledTimes(1);
  });

  it('stays in ended while now < phaseEndsAt', () => {
    const round: RoundState = { phase: 'ended', phaseEndsAt: 100, winnerId: 'x' };
    const hooks = makeHooks();
    updateRound(round, 99, cfg, hooks);
    expect(round.phase).toBe('ended');
    expect(hooks.onReset).not.toHaveBeenCalled();
  });
});

describe('updateRound — full cycle', () => {
  it('walks waiting → countdown → playing → ended → waiting', () => {
    const round = createRoundState();
    const hooks = makeHooks({ playerCount: 1, winner: 'p1' });

    let now = 0;
    updateRound(round, now, cfg, hooks); // waiting → countdown
    expect(round.phase).toBe('countdown');
    expect(hooks.onCountdownStart).toHaveBeenCalledTimes(1);

    now = round.phaseEndsAt;
    updateRound(round, now, cfg, hooks); // countdown → playing
    expect(round.phase).toBe('playing');

    now = round.phaseEndsAt;
    updateRound(round, now, cfg, hooks); // playing → ended
    expect(round.phase).toBe('ended');
    expect(round.winnerId).toBe('p1');
    expect(hooks.onRoundEnd).toHaveBeenCalledTimes(1);

    now = round.phaseEndsAt;
    updateRound(round, now, cfg, hooks); // ended → waiting
    expect(round.phase).toBe('waiting');
    expect(round.winnerId).toBe('');
    expect(hooks.onReset).toHaveBeenCalledTimes(1);
  });
});
