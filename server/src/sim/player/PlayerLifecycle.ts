/**
 * server/src/sim/player/PlayerLifecycle.ts — fall detection + respawn.
 *
 * Purpose:
 *   Own the player "alive → falling → respawning → alive" transitions.
 *   Called from GameRoom.update each tick as two small pipeline steps.
 *
 * Contains:
 *   - LifecyclePlayer     — structural type the server PlayerSchema satisfies.
 *   - PlayerMap           — structural Map<P>-like interface (MapSchema fits).
 *   - respawnDelayTicks   — config → ticks helper.
 *   - getRespawnPosition  — home spawn point; TODO(team mode) per-team homes.
 *   - processPlayerRespawns — decrement countdowns, teleport at 0.
 *   - processFalls        — detect out-of-bounds, arm countdown, fire callback.
 *
 * Design notes:
 *   - We reuse the item respawn pattern: a single uint16 countdown where
 *     0 = alive and >0 = falling/respawning. Same mental model for items
 *     and players, zero discriminated-union overhead.
 *   - Fall detection is pure state math; the *response* (drop items, later
 *     stats/sfx) is injected by the caller via `onFall`. This keeps this
 *     module item-unaware and makes on-fall side effects trivial to extend.
 *   - Home point is a helper so team-specific home zones plug in later
 *     without touching the caller.
 */
import type { GameConfig } from 'shared/config';

/** Narrow config surface for processFalls. Decouples this module from
 *  static gameConfig so callers can pass per-round values (fallRadius
 *  changes on every startRound() — see shared/sim/arenaSizing.ts) while
 *  keeping the static fields (respawnDelayMs / serverTickRate). */
export interface FallDetectionConfig {
  fallRadius: number;
  respawnDelayMs: number;
  serverTickRate: number;
}

/** Minimum structural shape this module needs from a player schema. The
 *  server's PlayerSchema satisfies this; no Colyseus-schema import here. */
export interface LifecyclePlayer {
  id: string;
  x: number;
  z: number;
  respawnTicks: number;
  /** true while the player is sitting out a round (joined mid-game).
   *  Treated identically to "respawning" for sim purposes — see
   *  isActive(). Cleared by GameRoom.startRound's promotion sweep. */
  isSpectator: boolean;
}

/** Minimum structural shape of the player container. Colyseus MapSchema
 *  exposes `.forEach((value, key) => …)` — this is the only surface we use. */
export interface PlayerMap<P> {
  forEach(cb: (p: P, key: string) => void): void;
}

/** Home spawn coordinates. Single shared point for now. When team homes land,
 *  branch on `player.teamId` and return the team-specific origin. Callers
 *  should not assume (0, 0) — always ask through this helper. */
export function getRespawnPosition(_player: LifecyclePlayer): { x: number; z: number } {
  return { x: 0, z: 0 };
}

/** Single source of truth for "is this player in the game right now?" All
 *  gameplay-gating code (torque contribution, pickup, pos ingest) should
 *  call this instead of hand-rolling a `respawnTicks > 0` check — future
 *  reasons a player can be present-but-inactive (spectators, AFK, kicked,
 *  etc.) extend this predicate in ONE place, not everywhere it's used. */
export function isActive(player: LifecyclePlayer): boolean {
  return player.respawnTicks === 0 && !player.isSpectator;
}

/** Ticks from fall detection to automatic respawn. Takes the two numbers
 *  directly so it stays decoupled from any specific config shape — the
 *  full GameConfig and the narrow FallDetectionConfig both call this. */
export function respawnDelayTicks(cfg: {
  respawnDelayMs: number;
  serverTickRate: number;
}): number {
  return Math.ceil((cfg.respawnDelayMs * cfg.serverTickRate) / 1000);
}

/** Tick down each player's respawn countdown. When a countdown transitions
 *  to 0 this frame, teleport the player back to their respawn point. Runs
 *  before new fall detection so a just-respawned player can't be immediately
 *  re-falled by a stale position read. */
export function processPlayerRespawns<P extends LifecyclePlayer>(
  players: PlayerMap<P>,
): void {
  players.forEach((p) => {
    if (p.respawnTicks <= 0) return;
    p.respawnTicks -= 1;
    if (p.respawnTicks === 0) {
      const home = getRespawnPosition(p);
      p.x = home.x;
      p.z = home.z;
    }
  });
}

/** Detect fresh falls. An alive player (respawnTicks == 0) whose radial
 *  distance exceeds fallRadius has its countdown armed and `onFall` fires
 *  with the fall coordinates. The caller routes that into dropPlayerItems
 *  (and any future on-fall side effects). dropPlayerItems already clamps
 *  its scatter center inside the arena, so passing the raw overshoot is
 *  intentional — items scatter toward the edge the player left from. */
export function processFalls<P extends LifecyclePlayer>(
  players: PlayerMap<P>,
  cfg: FallDetectionConfig,
  onFall: (id: string, x: number, z: number) => void,
): void {
  const fall2 = cfg.fallRadius * cfg.fallRadius;
  const delay = respawnDelayTicks(cfg);
  players.forEach((p) => {
    if (p.respawnTicks > 0) return;
    if (p.x * p.x + p.z * p.z > fall2) {
      p.respawnTicks = delay;
      onFall(p.id, p.x, p.z);
    }
  });
}
