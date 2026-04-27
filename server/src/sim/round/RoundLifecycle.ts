/**
 * server/src/sim/round/RoundLifecycle.ts — round state machine.
 *
 * Purpose:
 *   Drive the `waiting → countdown → playing → ended → waiting` loop.
 *   Called once per tick with the current wall-clock and a small hooks
 *   interface for side effects (item spawn, winner pick, reset).
 *
 * Design notes:
 *   - Countdown is a reserved timed phase. Today it does nothing beyond
 *     blocking pickups/deliveries via `isRoundLive`; the planned "cyberpunk
 *     hologram 3-2-1" plugs in on the client side without needing a
 *     server-side change.
 *   - Items are spawned on `waiting → countdown` (not at playing entry)
 *     so players see the balanced arena during the countdown window.
 *   - Gameplay gating is centralized here: `isRoundLive(phase)` is the
 *     single source of truth for "can players pick up / score right now?"
 *     Callers should never hand-roll `phase === 'playing'` checks.
 *   - Hooks keep this module Colyseus-unaware. GameRoom wires them to
 *     schema mutations; tests could wire them to spies.
 */

export type RoundPhase = 'waiting' | 'countdown' | 'playing' | 'ended';

/** True during active gameplay. Use this for pickup/delivery gates and
 *  anywhere else that should only run while a round is live. Arena tilt,
 *  movement, and trails are intentionally NOT gated — the world keeps
 *  feeling alive during countdown/ended so the player-facing transitions
 *  stay smooth. */
export function isRoundLive(phase: string): boolean {
  return phase === 'playing';
}

export interface RoundState {
  phase: RoundPhase;
  /** Epoch ms at which the current phase ends. 0 when untimed (waiting
   *  with fewer than minPlayers). Clients subtract Date.now() to render
   *  timers — tiny clock drift is acceptable. */
  phaseEndsAt: number;
  /** sessionId of the round's winner (top score). '' outside `ended`. */
  winnerId: string;
}

export interface RoundHooks {
  /** Number of connected players. Used to gate waiting → countdown. */
  playerCount(): number;
  /** Called on waiting → countdown. Spawn balanced items so they're
   *  visible during the countdown window. */
  onCountdownStart(): void;
  /** Called on playing → ended. Return the winning sessionId or '' for
   *  a tie / empty room. The return value populates `round.winnerId`. */
  onRoundEnd(): string;
  /** Called on ended → waiting. Clear items, reset scores. winnerId is
   *  cleared by the state machine itself. */
  onReset(): void;
}

export interface RoundConfig {
  countdownMs: number;
  roundDurationMs: number;
  roundEndDisplayMs: number;
  minPlayersToStart: number;
  /** Game mode. Solo (1-player practice) and FFA (multiplayer free-for-all)
   *  both auto-start the countdown as soon as minPlayersToStart is met.
   *  Teams waits for the host to trigger startRound() manually — the state
   *  machine will not advance from `waiting` to `countdown` on its own in
   *  that mode. */
  mode: 'solo' | 'ffa' | 'teams';
}

/** Fresh round state at room construction. */
export function createRoundState(): RoundState {
  return { phase: 'waiting', phaseEndsAt: 0, winnerId: '' };
}

/** Tick the round state machine. Call once per simulation tick, before
 *  the player/item pipeline so gameplay gates see the new phase. */
export function updateRound(
  round: RoundState,
  now: number,
  cfg: RoundConfig,
  hooks: RoundHooks,
): void {
  switch (round.phase) {
    case 'waiting': {
      // Teams mode never auto-starts — GameRoom transitions to countdown
      // when the host sends a startRound message. Auto-start in teams
      // would defeat the whole point of the host-controlled lobby.
      if (cfg.mode === 'teams') break;
      // Solo + FFA: hold until minPlayersToStart is met. Solo rooms set
      // their own min=1 floor (single-player practice); FFA rooms use the
      // server config (≥1 in dev, ≥2 in prod).
      if (hooks.playerCount() >= cfg.minPlayersToStart) {
        hooks.onCountdownStart();
        round.phase = 'countdown';
        round.phaseEndsAt = now + cfg.countdownMs;
      }
      break;
    }
    case 'countdown': {
      if (now >= round.phaseEndsAt) {
        round.phase = 'playing';
        round.phaseEndsAt = now + cfg.roundDurationMs;
      }
      break;
    }
    case 'playing': {
      if (now >= round.phaseEndsAt) {
        round.winnerId = hooks.onRoundEnd();
        round.phase = 'ended';
        round.phaseEndsAt = now + cfg.roundEndDisplayMs;
      }
      break;
    }
    case 'ended': {
      if (now >= round.phaseEndsAt) {
        hooks.onReset();
        round.winnerId = '';
        round.phase = 'waiting';
        round.phaseEndsAt = 0;
        // If enough players are still connected, next tick immediately
        // transitions waiting → countdown — no dead frame of empty state.
      }
      break;
    }
  }
}
