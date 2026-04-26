/**
 * shared/types/index.ts — Shared type definitions used by client and server.
 *
 * Purpose:
 *   Describe the shape of the simulation state so both sides agree on what a
 *   "player", "item", "arena", and "round" look like. These types model
 *   gameplay concepts — they are NOT the Colyseus schema classes (those live
 *   in server/src/rooms/GameRoom.ts and are generated from these shapes).
 *
 * Contains:
 *   - Vec2        — 2D vector in the arena plane (x, y where y is the Z axis).
 *   - ArenaState  — tilt direction/angle, torque accumulator, zone count.
 *   - PlayerState — position/velocity, mass (base + carried), slide/respawn flags.
 *   - ItemState   — position, mass class, zone index, lifecycle state.
 *   - GameMode    — '1v1' | '2v2' | '3v3' | 'ffa'.
 *   - RoundState  — round phase and countdown timer.
 *
 * Design notes:
 *   - We use flat structural interfaces, not classes, because Colyseus uses a
 *     parallel decorated schema and we don't want two classes fighting over
 *     the same concept.
 *   - `position`/`velocity` live in the arena plane (2D) — vertical motion is
 *     a visual rendering concern derived from tilt, not part of the sim state.
 */

/** 2D vector in the arena plane. `y` here corresponds to world-space Z. */
export interface Vec2 {
  x: number;
  y: number;
}

/**
 * Authoritative arena tilt state.
 * `tiltDirection` is a unit vector pointing "downhill" in arena-plane coords.
 * `tiltAngleRad` is the magnitude of that tilt.
 * `totalTorque` is the most recently computed net torque — kept on state so
 * debug tooling and clients can visualize it without recomputing.
 */
export interface ArenaState {
  radius: number;
  homeRadius: number;
  /** radius + fallGraceMargin — beyond this, players fall off. Held on the
   *  sim state (not derived) so the per-round value flows through fall
   *  detection without re-deriving from `radius` everywhere. */
  fallRadius: number;
  /** Net torque magnitude at which tilt saturates to maxTiltAngleRad. Per-
   *  round value, scales with arena radius — see arenaSizing.ts. Held
   *  here so the integrator reads the live value instead of static config. */
  tiltSaturationTorque: number;
  zoneCount: number;
  maxTiltAngleRad: number;
  /** Unit vector in arena-plane coords pointing downhill. */
  tiltDirection: Vec2;
  /** Magnitude of the tilt (|tiltDirection × tiltAngleRad| = full 2D tilt vector). */
  tiltAngleRad: number;
  /** 2D angular velocity of the tilt vector — used by the spring integrator
   *  in ArenaSim. Vec2, not scalar, because tilt itself is a 2D vector. */
  angularVelocity: Vec2;
  /** Net torque summed from all active (outside-home) mass this tick. */
  totalTorque: Vec2;
}

/**
 * Per-player runtime state.
 * `totalMass` is `baseMass + sum(carried item masses)` and is kept cached
 * because many sim calculations (torque, grip, carry penalty) need it.
 * `carriedItemIds` supports multi-carry — a player can hold more than one
 * item and each contributes independently to balance.
 */
export interface PlayerState {
  id: string;
  teamId: string | null;
  position: Vec2;
  velocity: Vec2;
  facing: Vec2;
  baseMass: number;
  carriedItemIds: string[];
  totalMass: number;
  radius: number;
  color: string;
  isSliding: boolean;
  isRespawning: boolean;
  score: number;
}

/**
 * An item on the arena. State machine:
 *   idle → carried → (delivered OR falling) → (respawn or removed)
 * `zoneIndex` records which spawn zone it belongs to; used by the
 * balanced-spawn algorithm to place its pair opposite.
 */
export interface ItemState {
  id: string;
  position: Vec2;
  mass: number;
  radius: number;
  zoneIndex: number;
  state: 'idle' | 'carried' | 'delivered' | 'falling';
  carrierPlayerId: string | null;
  spawnPosition: Vec2;
}

export type GameMode = '1v1' | '2v2' | '3v3' | 'ffa';

/** Round phase + remaining time. Drives countdown overlay and round-end UI. */
export interface RoundState {
  phase: 'waiting' | 'countdown' | 'playing' | 'ended';
  timeRemainingMs: number;
  mode: GameMode;
}

// ───────────────────────── Network wire shape ─────────────────────────
//
// These mirror the Colyseus @Schema classes in server/src/rooms/GameRoom.ts.
// They describe what the client actually sees on the wire, which is a
// stripped-down projection of the full PlayerState/ArenaState above (we
// only replicate what's needed for rendering / HUD).
//
// Keep in sync with GameRoom.ts schemas. If you add a replicated field
// server-side, add it here too so client code gets type safety.

/** Replicated per-player fields. */
export interface NetworkPlayer {
  id: string;
  x: number;
  z: number;
  color: string;
  score: number;
  /** baseMass + carried item masses. Day 3: equals playerBaseMass. */
  totalMass: number;
  /** Fall/respawn countdown, in server ticks. 0 = alive; >0 = the player
   *  just fell off and is counting down to auto-teleport back to home.
   *  Same pattern as ItemState.respawnTicks. Client reads this to hide
   *  its own pawn, freeze movement, and skip outgoing pos messages while
   *  the countdown runs. */
  respawnTicks: number;
  /** Spectator flag. true = joined while a round was in progress and is
   *  waiting for the next round-start promotion. Filtered out of all
   *  server sim paths via isActive(). Client hides the local pawn,
   *  redirects camera to arena center, and suppresses pos/drop sends. */
  isSpectator: boolean;
}

/** Replicated arena tilt fields + per-round dimensions. See ArenaSchema in
 *  server GameRoom for what each field represents. The four dimension
 *  fields (radius / homeRadius / fallRadius / tiltSaturationTorque) are
 *  computed at each startRound() based on the round's player count and
 *  drive client geometry rebuilds (see shared/sim/arenaSizing.ts). */
export interface NetworkArena {
  tiltDirX: number;
  tiltDirY: number;
  tiltAngleRad: number;
  angularVelX: number;
  angularVelY: number;
  totalTorqueX: number;
  totalTorqueY: number;
  radius: number;
  homeRadius: number;
  fallRadius: number;
  tiltSaturationTorque: number;
}

/** Replicated per-item fields. Mirrors ItemSchema in GameRoom.
 *  `state` is a plain string: 'idle' | 'carried' | 'delivered' | 'falling'.
 *  `carrierId` is '' when not held (Colyseus can't carry null in a string).
 *  `respawnTicks` > 0 means the item is in its drop lifecycle — counting
 *  down to auto-teleport back to (spawnX, spawnZ). Client derives the
 *  4-phase visual state (arc / settling blink / red steady / red blink)
 *  from the remaining value. */
export interface NetworkItem {
  id: string;
  x: number;
  z: number;
  mass: number;
  radius: number;
  zoneIndex: number;
  state: string;
  carrierId: string;
  respawnTicks: number;
  spawnX: number;
  spawnZ: number;
}

/** Top-level replicated room state. `players` is a Map keyed by sessionId.
 *  `phase` is a plain string here (not the RoundState union) because
 *  Colyseus doesn't serialize discriminated unions — widening is intentional.
 *  `phaseEndsAt` is an epoch-ms timestamp (0 when the current phase is
 *  untimed); clients compute remaining time as phaseEndsAt - Date.now().
 *  `winnerId` is the top-score sessionId during `ended`, '' otherwise. */
export interface NetworkState {
  players: Map<string, NetworkPlayer>;
  items: Map<string, NetworkItem>;
  arena: NetworkArena;
  phase: string;
  phaseEndsAt: number;
  winnerId: string;
  /** sessionId of the room host. Used by clients to render the host-only
   *  START button in Teams mode while the round is in `waiting`. Empty
   *  string when the room is between hosts (briefly, during reassignment)
   *  or empty. Solo mode does not consult this. */
  hostSessionId: string;
}
