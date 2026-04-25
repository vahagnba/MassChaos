/**
 * server/src/rooms/GameRoom.ts — Colyseus room class and network state schema.
 *
 * Purpose:
 *   Owns one match instance. Defines the Colyseus schema (the structures
 *   replicated to clients), handles join/leave, receives client input
 *   messages, and drives the server-side simulation tick.
 *
 * Contains:
 *   - PlayerSchema, ArenaSchema, GameState — Colyseus @Schema classes.
 *   - GameRoom — extends Room<GameState>, with lifecycle hooks
 *     (onCreate / onJoin / onLeave / onMessage) and the tick callback.
 *
 * Why `defineTypes(...)` and not `@type(...)` decorators:
 *   The @colyseus/schema decorator syntax relies on TypeScript emit metadata
 *   that tsx/esbuild do not produce. Using the programmatic `defineTypes()`
 *   API keeps us compatible with the tsx dev runner. (See memory:
 *   "Colyseus decorators broken".)
 *
 * Day 3 scope:
 *   Tilt simulation is now authoritative on the server. Clients send their
 *   current position via a 'pos' message (Day 3 stopgap; Day 4 replaces
 *   this with input + reconciliation). Each tick the server sums torque
 *   from every player outside home, runs the ArenaSim integrator, and
 *   writes the tilt fields back to the replicated arena schema.
 */
import { Room, Client } from 'colyseus';
import { Schema, defineTypes, MapSchema } from '@colyseus/schema';
import { gameConfig } from 'shared/config';
import { updateArenaTilt, createArenaState, type ArenaBody } from '../sim/arena/ArenaSim';
import { spawnItems } from '../sim/items/ItemSpawner';
import { computeArenaDimensions } from 'shared/sim/arenaSizing';
import {
  processPlayerRespawns,
  processFalls,
  isActive,
} from '../sim/player/PlayerLifecycle';
import {
  createRoundState,
  updateRound,
  isRoundLive,
  type RoundState as RoundStateT,
} from '../sim/round/RoundLifecycle';
import type { ArenaState } from 'shared/types';

// ───────────────────────── Schema definitions ─────────────────────────
//
// These classes are what gets serialized and sent to every client on each
// state change. Fields declared via defineTypes() are reactive — when you
// mutate them server-side, Colyseus diffs the change and patches clients.
// Anything NOT in defineTypes() is server-only (e.g. `playerCount` below).

/** Replicated per-player slice. Stripped down from PlayerState — just what
 *  clients need for rendering and HUD at this stage.
 *  `totalMass` = playerBaseMass + sum(carried item masses). On Day 3 there
 *  are no items yet, so it equals the base mass; still replicated now so
 *  the client can render per-player torque contributions in the debug
 *  overlay without recomputing. */
class PlayerSchema extends Schema {
  id: string = '';
  x: number = 0;
  z: number = 0;
  color: string = '#ffffff';
  score: number = 0;
  totalMass: number = 0;
  /** Fall/respawn countdown in server ticks. 0 = alive. >0 means the player
   *  just fell off the edge and is waiting to teleport back home. Mirrors
   *  ItemSchema.respawnTicks — same mental model, single uint16. */
  respawnTicks: number = 0;
}
defineTypes(PlayerSchema, {
  id: 'string',
  x: 'float32',
  z: 'float32',
  color: 'string',
  score: 'float32',
  totalMass: 'float32',
  respawnTicks: 'uint16',
});

/** Replicated per-item slice.
 *  `state` is a plain string for wire format: 'idle' | 'carried' | 'delivered' | 'falling'.
 *  `carrierId` is '' when the item is not held (MapSchema values can't be null).
 *  `zoneIndex` records which spawn zone this item belongs to — useful for
 *  debug overlays and later rebalancing logic on drop/deliver. */
class ItemSchema extends Schema {
  id: string = '';
  x: number = 0;
  z: number = 0;
  mass: number = 0;
  radius: number = 0;
  zoneIndex: number = 0;
  state: string = 'idle';
  carrierId: string = '';
  /** Drop-lifecycle countdown, in server ticks. 0 = normal idle.
   *  Set to totalLifespanTicks on drop, decremented each tick, teleports
   *  item back to spawnPosition when it hits 0. Client derives the phase
   *  (arc / settling / red-steady / red-blink) from the remaining value,
   *  so no extra phase field is needed on the wire. uint16 caps at 65535
   *  ticks (~54m at 20Hz) — plenty of headroom vs the 6s default. */
  respawnTicks: number = 0;
  /** Original spawn position (item center, arena-plane coords). Replicated
   *  so the client beam VFX can aim the green "coming home" beam at the
   *  right spot, and so the respawn teleport is deterministic if the
   *  server restarts mid-round (future). */
  spawnX: number = 0;
  spawnZ: number = 0;
}
defineTypes(ItemSchema, {
  id: 'string',
  x: 'float32',
  z: 'float32',
  mass: 'float32',
  radius: 'float32',
  zoneIndex: 'uint8',
  state: 'string',
  carrierId: 'string',
  respawnTicks: 'uint16',
  spawnX: 'float32',
  spawnZ: 'float32',
});

/** Replicated arena tilt state.
 *  `tiltDirX`/`tiltDirY` is the downhill unit vector in arena-plane coords;
 *  `tiltAngleRad` is its magnitude.
 *  `angularVelX/Y` are the spring integrator's velocity — replicated so a
 *  late-joining client can see smooth motion, not just end-state.
 *  `totalTorqueX/Y` is the net torque vector computed this tick, kept on
 *  state so the debug arrow can render it without the client resumming. */
class ArenaSchema extends Schema {
  tiltDirX: number = 0;
  tiltDirY: number = 0;
  tiltAngleRad: number = 0;
  angularVelX: number = 0;
  angularVelY: number = 0;
  totalTorqueX: number = 0;
  totalTorqueY: number = 0;
  // Per-round dimensions computed by computeArenaDimensions(playerCount, …)
  // at each startRound(). Replicated so clients rebuild geometry, camera
  // limits, radar scale, and debug arrow lengths to match. Always written
  // explicitly each round (even if unchanged) to dodge the Colyseus
  // default-sync trap (see memory: "Colyseus default-value non-sync").
  radius: number = 0;
  homeRadius: number = 0;
  fallRadius: number = 0;
  tiltSaturationTorque: number = 0;
}
defineTypes(ArenaSchema, {
  tiltDirX: 'float32',
  tiltDirY: 'float32',
  tiltAngleRad: 'float32',
  angularVelX: 'float32',
  angularVelY: 'float32',
  totalTorqueX: 'float32',
  totalTorqueY: 'float32',
  radius: 'float32',
  homeRadius: 'float32',
  fallRadius: 'float32',
  tiltSaturationTorque: 'float32',
});

/** Top-level room state. `players` is keyed by sessionId. `phase` mirrors
 *  RoundState.phase from shared/types but as a plain string for wire format.
 *  `phaseEndsAt` is epoch ms — clients compute remaining time as
 *  phaseEndsAt - Date.now() (tiny clock drift is acceptable).
 *  `winnerId` is the sessionId of the round's winner during the `ended`
 *  phase; '' outside that phase. */
class GameState extends Schema {
  players = new MapSchema<PlayerSchema>();
  items = new MapSchema<ItemSchema>();
  arena = new ArenaSchema();
  phase: string = 'waiting';
  phaseEndsAt: number = 0;
  winnerId: string = '';
}
defineTypes(GameState, {
  players: { map: PlayerSchema },
  items: { map: ItemSchema },
  arena: ArenaSchema,
  phase: 'string',
  // float64: epoch-ms timestamps exceed float32 precision (~7 sig digits
  // vs ~13 needed). Unchanging during a phase → zero ongoing bandwidth.
  phaseEndsAt: 'float64',
  winnerId: 'string',
});

// ───────────────────────── Room class ─────────────────────────

export class GameRoom extends Room<GameState> {
  // Not in the schema — server-only. Tracks cumulative joiners to rotate
  // team colors. We intentionally don't decrement on leave for stable color
  // assignment across a session; if that matters we'd revisit.
  private playerCount = 0;

  // Server-side simulation state for the arena tilt integrator. Not
  // replicated directly; the relevant fields are projected onto
  // `state.arena` (the Colyseus schema) each tick.
  //
  // Bootstrapped with N=2 (arenaRadiusBase) defaults so the room has valid
  // dimensions before the first startRound() fires. Real per-round values
  // — radius, homeRadius, fallRadius, tiltSaturationTorque — are computed
  // and written by startRound() based on the actual playerCount.
  private arenaSim: ArenaState = (() => {
    const dims = computeArenaDimensions(2, gameConfig);
    const s = createArenaState(
      dims.arenaRadius,
      dims.homeRadius,
      gameConfig.itemMasses.length,
      gameConfig.maxTiltAngleRad,
    );
    s.fallRadius = dims.fallRadius;
    s.tiltSaturationTorque = dims.tiltSaturationTorque;
    return s;
  })();

  // Round phase state machine. Not replicated directly — the phase/
  // phaseEndsAt/winnerId fields on GameState are kept in sync each tick.
  // Separated from the replicated copy so the state machine can be tested
  // without pulling in Colyseus schema, and so mutations go through the
  // single updateRound() entry point rather than scattered ad-hoc writes.
  private roundState: RoundStateT = createRoundState();

  /** Called once when Colyseus creates this room instance. */
  onCreate() {
    this.setState(new GameState());

    // Day 3 input: clients send their current world-plane position each
    // frame so the server can compute torque. Day 4 replaces this with a
    // proper input-and-reconcile loop — until then the authoritative
    // position is whatever the client last reported.
    // Track whether we've ever received a pos message for a client, so we
    // can log the first receipt (diagnostic: "is the client actually
    // talking to me?") without spamming every tick.
    const seenPos = new Set<string>();
    this.onMessage('pos', (client, message: { x: number; z: number }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      if (!seenPos.has(client.sessionId)) {
        seenPos.add(client.sessionId);
        console.log(`[GameRoom] First pos from ${client.sessionId}: (${message.x?.toFixed(2)}, ${message.z?.toFixed(2)})`);
      }
      // Inactive players (respawning today; future: spectators, AFK) must
      // not overwrite their server position from the client. The server
      // owns position during respawn (frozen at fall spot, teleported home
      // when the countdown ends); accepting client pos here would race
      // the teleport.
      if (!isActive(p)) return;
      // Defensive sanity cap against NaN / absurd / hostile values. Must be
      // wider than fallRadius so the fall detector can see an actual
      // overshoot — if we clamped to fallRadius here (as the Day 3 stopgap
      // did), fall detection would never trigger. 3× fallRadius is room
      // for physically plausible frame-overshoot, still bounds torque.
      // Reads the per-round value from arenaSim (set in startRound).
      const maxAbs = this.arenaSim.fallRadius * 3;
      const x = Number.isFinite(message.x) ? Math.max(-maxAbs, Math.min(maxAbs, message.x)) : 0;
      const z = Number.isFinite(message.z) ? Math.max(-maxAbs, Math.min(maxAbs, message.z)) : 0;
      p.x = x;
      p.z = z;
    });

    // Drop: client presses Q → sends 'drop'. We scatter every item the
    // sender is carrying into a disk around their current position, then
    // arm each item's respawn countdown. After the countdown expires the
    // item teleports to its original spawnPosition — so clustered drops
    // can only bias the tilt for a bounded window, not forever.
    //
    // No-op if sender holds nothing, or presses Q while in home (auto-
    // delivery has already fired on prior ticks; nothing carried remains).
    this.onMessage('drop', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      this.dropPlayerItems(client.sessionId, player.x, player.z);
    });

    // Drive the simulation at gameConfig.serverTickRate (default 20Hz).
    // `dt` is milliseconds since last tick.
    this.setSimulationInterval((dt) => this.update(dt), 1000 / gameConfig.serverTickRate);
    console.log('[GameRoom] Room created');
  }

  /** Called for each client that joins. We assign a color and insert an
   *  empty PlayerSchema into the replicated map — clients see an "add"
   *  patch on their state.players. */
  onJoin(client: Client) {
    const colorIndex = this.playerCount % gameConfig.teamColors.length;
    const player = new PlayerSchema();
    player.id = client.sessionId;
    player.color = gameConfig.teamColors[colorIndex];
    // Day 3: no items yet, so totalMass is just the base player mass. Day 5
    // will update this when items are picked up / delivered.
    player.totalMass = gameConfig.playerBaseMass;
    this.state.players.set(client.sessionId, player);
    this.playerCount++;
    console.log(`[GameRoom] Player joined: ${client.sessionId} (${this.playerCount} total)`);
    // Round kickoff is handled by the state machine: when playerCount
    // reaches minPlayersToStart during `waiting`, updateRound transitions
    // to `countdown` and invokes onCountdownStart() → startRound().
  }

  /** Pick the winner of the round that just ended. Returns the sessionId
   *  of the top-scoring player, or '' if the room is empty / ambiguous.
   *  Ties resolve to the insertion-order winner (first joiner of the tied
   *  pair) — stable, deterministic, and trivial to replace when team
   *  scoring lands. Called by the state machine on playing → ended. */
  private pickWinner(): string {
    let bestId = '';
    let bestScore = -Infinity;
    this.state.players.forEach((p) => {
      if (p.score > bestScore) {
        bestId = p.id;
        bestScore = p.score;
      }
    });
    return bestId;
  }

  /** Reset the room for the next round: wipe items, zero every player's
   *  score. winnerId is cleared by the state machine itself. Carried
   *  items get wiped along with everything else, so totalMass drops to
   *  baseMass on the next recomputePlayerMasses tick — no manual unlink
   *  required. Called by the state machine on ended → waiting. */
  private resetRound() {
    this.state.items.clear();
    this.state.players.forEach((p) => {
      p.score = 0;
    });
    console.log('[GameRoom] round reset: scores zeroed, items cleared');
  }

  /** Clear the items map and repopulate via the balanced spawner.
   *  Called by the state machine on waiting → countdown so players see
   *  the balanced arena during the countdown window.
   *
   *  Also computes per-round arena dimensions from playerCount (see
   *  shared/sim/arenaSizing.ts) and writes them to state.arena. The round
   *  always begins with a flat arena at the new dimensions — invariant. */
  private startRound() {
    this.state.items.clear();

    // ── Per-round dimensions ──
    // 1. Compute new arena dimensions from current playerCount.
    const dims = computeArenaDimensions(this.playerCount, gameConfig);
    // 2. Mutate arenaSim in place — the integrator reads from it.
    this.arenaSim.radius = dims.arenaRadius;
    this.arenaSim.homeRadius = dims.homeRadius;
    this.arenaSim.fallRadius = dims.fallRadius;
    this.arenaSim.tiltSaturationTorque = dims.tiltSaturationTorque;
    // 3. Reset tilt state so the round always starts flat. Avoids carrying
    //    over residual sway from the previous round, and gives the fresh
    //    item spawn a moment of stillness before play resumes.
    this.arenaSim.tiltDirection.x = 0;
    this.arenaSim.tiltDirection.y = 0;
    this.arenaSim.tiltAngleRad = 0;
    this.arenaSim.angularVelocity.x = 0;
    this.arenaSim.angularVelocity.y = 0;
    this.arenaSim.totalTorque.x = 0;
    this.arenaSim.totalTorque.y = 0;
    // 4. Write all four dimensions explicitly to state.arena. Always write
    //    even if unchanged — Colyseus skips fields whose value matches the
    //    schema default in the initial snapshot, so explicit writes ensure
    //    late-joining clients see the live values (memory: "Colyseus
    //    default-value non-sync"). Tilt fields are mirrored each tick by
    //    update(), so no need to write them here.
    const a = this.state.arena;
    a.radius = dims.arenaRadius;
    a.homeRadius = dims.homeRadius;
    a.fallRadius = dims.fallRadius;
    a.tiltSaturationTorque = dims.tiltSaturationTorque;

    // Items-per-zone floor: the game ships with minPlayers=2, so in prod
    // `playerCount >= 2` always and this Math.max is a no-op. The floor
    // exists so a solo dev tester sees a balanced arena — 1 item per zone
    // has no partner to cancel torque against (see SCAFFOLD_SPEC §10,
    // roots-of-unity only zeros for N ≥ 2). When spawn moves to the
    // countdown→playing transition (Day 6+), remove this floor — by then
    // playerCount is the actual round roster and ≥ 2.
    const itemsPerZone = Math.max(this.playerCount, 2);
    const items = spawnItems({
      itemsPerZone,
      itemMasses: gameConfig.itemMasses,
      arenaRadius: dims.arenaRadius,
      homeRadius: dims.homeRadius,
      itemRadius: gameConfig.itemRadius,
    });
    for (const it of items) {
      const s = new ItemSchema();
      s.id = it.id;
      s.x = it.position.x;
      s.z = it.position.y;
      s.mass = it.mass;
      s.radius = it.radius;
      s.zoneIndex = it.zoneIndex;
      s.state = it.state;
      s.carrierId = it.carrierPlayerId ?? '';
      // Remember the balanced spawn point; auto-respawn after drop
      // teleports the item back here. Also replicated so the client's
      // green "coming home" beam knows where to aim.
      s.spawnX = it.spawnPosition.x;
      s.spawnZ = it.spawnPosition.y;
      this.state.items.set(it.id, s);
    }
    console.log(
      `[GameRoom] startRound: spawned ${items.length} items across ${gameConfig.itemMasses.length} zones (itemsPerZone=${itemsPerZone}, playerCount=${this.playerCount})`,
    );
  }

  /** Called when a client disconnects. Remove from replicated map so peers
   *  see a "delete" patch. */
  onLeave(client: Client) {
    this.state.players.delete(client.sessionId);
    this.playerCount--;
    console.log(`[GameRoom] Player left: ${client.sessionId} (${this.playerCount} total)`);
  }

  /** Fixed-rate simulation tick. `dt` is milliseconds per tick (≈50ms at
   *  20Hz). ArenaSim wants seconds, so we convert before calling. */
  private update(dtMs: number) {
    const dt = dtMs / 1000;

    // Round state machine runs FIRST so downstream guards (pickup/delivery
    // on isRoundLive) see the current phase. Also note: at the ended →
    // waiting boundary, onReset clears items/scores — better to do that
    // before the item pipeline runs on stale references.
    updateRound(this.roundState, Date.now(), gameConfig, {
      playerCount: () => this.playerCount,
      onCountdownStart: () => this.startRound(),
      onRoundEnd: () => this.pickWinner(),
      onReset: () => this.resetRound(),
    });
    // Mirror round state onto the replicated schema. Clients read phase/
    // phaseEndsAt/winnerId to render timers + end-of-round UI.
    this.state.phase = this.roundState.phase;
    this.state.phaseEndsAt = this.roundState.phaseEndsAt;
    this.state.winnerId = this.roundState.winnerId;

    // Carry pipeline runs BEFORE torque compute so this tick's torque sees
    // the updated mass distribution (items the player just touched are now
    // the player's mass, not floor mass).
    //   Order matters:
    //     1. item respawn countdowns — a freshly-respawned item is eligible
    //        for pickup this same tick, no dead frame
    //     2. player respawn countdowns — a just-teleported player is alive
    //        for the rest of the tick
    //     3. fall detection — new falls arm respawnTicks and scatter items;
    //        runs AFTER step 2 so a just-respawned player at (0,0) can't
    //        be immediately re-falled by a stale pos read
    //     4. pickups — skips respawning players (guard in processPickups)
    //     5. sync carried positions → deliveries → recompute masses
    //   If recompute ran before delivery, a just-delivered item would still
    //   count in its carrier's mass for this tick's torque.
    this.processRespawns();
    processPlayerRespawns(this.state.players);
    // Fall detection uses the per-round fallRadius (arenaSim.fallRadius).
    // Other config (respawnDelayMs, serverTickRate) is static — pass a
    // narrow FallDetectionConfig that combines them.
    processFalls(
      this.state.players,
      {
        fallRadius: this.arenaSim.fallRadius,
        respawnDelayMs: gameConfig.respawnDelayMs,
        serverTickRate: gameConfig.serverTickRate,
      },
      (id, x, z) => this.dropPlayerItems(id, x, z),
    );
    this.processPickups();
    this.syncCarriedItemPositions();
    this.processDeliveries();
    this.recomputePlayerMasses();

    // Build the torque-contributor list from every player and every idle
    // item on the floor. Home-zone bodies are filtered out inside
    // ArenaSim, so we don't pre-filter here.
    //   - Players: contribute their totalMass (base + carried) WHEN ALIVE.
    //     Respawning players are off the board visually, so we exclude
    //     them here — otherwise a ghosted player would still tilt the arena.
    //   - Items: only `idle` items contribute directly. `carried` items
    //     are already baked into the carrier's totalMass (via recompute
    //     above), and `delivered`/`falling` items are off the board.
    // Small N (≤ 6 players + ≤ 30 items), fine for per-tick GC.
    const bodies: ArenaBody[] = [];
    this.state.players.forEach((p) => {
      if (!isActive(p)) return;
      bodies.push({ x: p.x, z: p.z, mass: p.totalMass });
    });
    this.state.items.forEach((it) => {
      if (it.state === 'idle') {
        bodies.push({ x: it.x, z: it.z, mass: it.mass });
      }
    });

    // Arena physics: pass per-round homeRadius + tiltSaturationTorque from
    // arenaSim so the integrator's saturation scales with the round's
    // arena size (see shared/sim/arenaSizing.ts and the scale-invariance
    // proof in tests/unit/arenaScaleInvariance.test.ts).
    updateArenaTilt(this.arenaSim, bodies, dt, {
      homeRadius: this.arenaSim.homeRadius,
      tiltSaturationTorque: this.arenaSim.tiltSaturationTorque,
      maxTiltAngleRad: gameConfig.maxTiltAngleRad,
      tiltResponse: gameConfig.tiltResponse,
      tiltDamping: gameConfig.tiltDamping,
    });

    // Project simulation state onto replicated schema. Clients render from
    // these fields — the sim state itself is server-only.
    const a = this.state.arena;
    a.tiltDirX = this.arenaSim.tiltDirection.x;
    a.tiltDirY = this.arenaSim.tiltDirection.y;
    a.tiltAngleRad = this.arenaSim.tiltAngleRad;
    a.angularVelX = this.arenaSim.angularVelocity.x;
    a.angularVelY = this.arenaSim.angularVelocity.y;
    a.totalTorqueX = this.arenaSim.totalTorque.x;
    a.totalTorqueY = this.arenaSim.totalTorque.y;
  }

  /** Decrement respawnTicks on every item that has one. When an item's
   *  countdown transitions 1→0 this frame, teleport it back to its
   *  original spawn position — the core of the self-healing arena
   *  balance. Runs first in the tick so a freshly-respawned item is
   *  eligible for pickup this same frame (no "dead tick" of un-takeable
   *  green). */
  private processRespawns(): void {
    this.state.items.forEach((item) => {
      if (item.respawnTicks <= 0) return;
      item.respawnTicks -= 1;
      if (item.respawnTicks === 0) {
        item.x = item.spawnX;
        item.z = item.spawnZ;
      }
    });
  }

  /** Auto-pickup: any idle item within pickupRange of any player becomes
   *  carried by that player. Items still in the "no-pickup window" of
   *  their drop lifecycle (arc + settling) are skipped; see isInSettling.
   *  First-come-first-served if two players are in range simultaneously —
   *  players.forEach is insertion-ordered, so the earlier joiner wins the
   *  race on the same tick.
   *
   *  Gated on `isRoundLive` so players can't grab items during countdown
   *  or post-round — the phase-gated design means when the cyberpunk
   *  hologram countdown lands, pickup behavior is already correct. */
  private processPickups(): void {
    if (!isRoundLive(this.roundState.phase)) return;
    const range2 = gameConfig.pickupRange * gameConfig.pickupRange;
    const settlingTicks = this.getSettlingTicks();
    const totalTicks = this.getTotalLifespanTicks();
    this.state.players.forEach((player) => {
      // Inactive players (respawning today; future: spectators, AFK) can't
      // pick up. Routing through isActive() means new "inactive" reasons
      // extend ONE predicate instead of every guard in the codebase.
      if (!isActive(player)) return;
      this.state.items.forEach((item) => {
        if (item.state !== 'idle') return;
        // Un-pickupable during the first `settlingTicks` of the drop
        // lifespan. After that window, anyone (including the dropper)
        // can grab it until respawn.
        if (item.respawnTicks > totalTicks - settlingTicks) return;
        const dx = item.x - player.x;
        const dz = item.z - player.z;
        if (dx * dx + dz * dz <= range2) {
          item.state = 'carried';
          item.carrierId = player.id;
          // Canceling the respawn countdown — the item is back in play.
          item.respawnTicks = 0;
        }
      });
    });
  }

  /** Scatter the carrier's items into a disk around (dropX, dropZ) and
   *  arm each item's respawn countdown. Extracted from onMessage('drop')
   *  so fall-off-edge handling (Day 6) can reuse the same logic with the
   *  player's last on-arena position. */
  private dropPlayerItems(carrierId: string, dropX: number, dropZ: number): void {
    // Collect the items being dropped once — the scatter math needs the
    // full batch to compute the zone area and to do batch-local overlap
    // rejection.
    const carried: ItemSchema[] = [];
    this.state.items.forEach((item) => {
      if (item.state === 'carried' && item.carrierId === carrierId) {
        carried.push(item);
      }
    });
    if (carried.length === 0) return;

    // Clamp drop center to a safe interior radius before scatter. Player
    // can be past the arena edge momentarily (float noise, slide overshoot,
    // or net lag between client/server positions) — without this, the
    // scatter disk would sit mostly off-arena and rejection sampling
    // would have nothing to land on. Leave enough margin for the largest
    // visual item so even a single-item drop at the edge stays on.
    const arenaRadius = this.arenaSim.radius;
    const maxVs =
      gameConfig.itemVisualBaseSize +
      Math.max(...gameConfig.itemMasses) * gameConfig.itemVisualMassFactor;
    const safeCenterR = arenaRadius - maxVs;
    const centerDist = Math.hypot(dropX, dropZ);
    if (centerDist > safeCenterR && centerDist > 1e-6) {
      const s = safeCenterR / centerDist;
      dropX *= s;
      dropZ *= s;
    }

    // Total footprint as disks: A = π × visualSize². Visual size is
    // derived from the same config as the renderer so server and client
    // agree on "how big this item is."
    let totalArea = 0;
    for (const it of carried) {
      const vs = gameConfig.itemVisualBaseSize + it.mass * gameConfig.itemVisualMassFactor;
      totalArea += Math.PI * vs * vs;
    }
    const zoneRadius = Math.sqrt(
      (gameConfig.dropScatterAreaFactor * totalArea) / Math.PI,
    );

    // Rejection sampling: each item picks a uniform-in-disk position; we
    // reject if it lands outside the arena or too close to an item we've
    // already placed in THIS drop batch. 10 attempts is plenty for N ≤ 5.
    const placed: { x: number; z: number; r: number }[] = [];
    const totalTicks = this.getTotalLifespanTicks();
    const arenaMargin = arenaRadius; // items can land anywhere on the disk
    for (const it of carried) {
      const vs = gameConfig.itemVisualBaseSize + it.mass * gameConfig.itemVisualMassFactor;
      let accepted = false;
      let fallbackX = dropX;
      let fallbackZ = dropZ;
      for (let attempt = 0; attempt < 10; attempt++) {
        const theta = Math.random() * Math.PI * 2;
        // Uniform-in-disk: r = R · √u for u ∈ [0,1).
        const r = zoneRadius * Math.sqrt(Math.random());
        const x = dropX + Math.cos(theta) * r;
        const z = dropZ + Math.sin(theta) * r;
        fallbackX = x;
        fallbackZ = z;
        // Stay on the playable arena disk.
        if (Math.hypot(x, z) + vs > arenaMargin) continue;
        // Batch-local overlap check: pairwise distance vs sum of radii.
        let overlap = false;
        for (const p of placed) {
          if (Math.hypot(x - p.x, z - p.z) < vs + p.r) {
            overlap = true;
            break;
          }
        }
        if (overlap) continue;
        it.x = x;
        it.z = z;
        placed.push({ x, z, r: vs });
        accepted = true;
        break;
      }
      // All 10 attempts failed — usually because the scatter disk overlaps
      // the arena edge (big payload dropped near the rim: large zoneRadius
      // means a large fraction of candidate samples land off-arena). Pull
      // the last candidate onto the safe interior (r ≤ arenaRadius - vs)
      // so an item can't leak off the platform. Visual overlap with other
      // dropped items is acceptable — the respawn cycle sweeps it up in a
      // few seconds. An item OFF the arena is not: it would sit past the
      // edge forever until respawn, giving a free tilt bias to one side.
      if (!accepted) {
        const rFallback = Math.hypot(fallbackX, fallbackZ);
        const maxR = arenaRadius - vs;
        if (rFallback > maxR && rFallback > 1e-6) {
          const s = maxR / rFallback;
          fallbackX *= s;
          fallbackZ *= s;
        }
        it.x = fallbackX;
        it.z = fallbackZ;
        placed.push({ x: fallbackX, z: fallbackZ, r: vs });
      }
      // Flip state and arm countdown. `state` stays 'idle' (single-state
      // item lifecycle; the client reads respawnTicks to derive phase).
      it.state = 'idle';
      it.carrierId = '';
      it.respawnTicks = totalTicks;
    }
  }

  /** Ticks across arc + settling — the "no-pickup" window. */
  private getSettlingTicks(): number {
    return Math.ceil(
      ((gameConfig.dropArcMs + gameConfig.dropSettlingBlinkMs) *
        gameConfig.serverTickRate) /
        1000,
    );
  }

  /** Ticks from drop to auto-respawn (full lifecycle). */
  private getTotalLifespanTicks(): number {
    const totalMs =
      gameConfig.dropArcMs +
      gameConfig.dropSettlingBlinkMs +
      gameConfig.dropRedSteadyMs +
      gameConfig.dropBlinkMs;
    return Math.ceil((totalMs * gameConfig.serverTickRate) / 1000);
  }

  /** Keep carried items' positions glued to their carrier. When drop lands
   *  (next step), we'll just flip state='idle' and the item is already at
   *  the right world position — no separate "drop at player foot" logic. */
  private syncCarriedItemPositions(): void {
    this.state.items.forEach((item) => {
      if (item.state !== 'carried') return;
      const carrier = this.state.players.get(item.carrierId);
      if (!carrier) return; // carrier disconnected — drop handling later
      item.x = carrier.x;
      item.z = carrier.z;
    });
  }

  /** Auto-delivery: any carried item whose carrier is fully inside the
   *  home radius becomes 'delivered' and adds its mass to the carrier's
   *  score. Since carried items are position-sync'd to their carrier, we
   *  check the carrier's distance from center — not the item's — and save
   *  one hypot per item. Threshold is strict-less-than homeRadius so you
   *  must commit to crossing the ring; float noise on the boundary won't
   *  trigger spurious deliveries.
   *
   *  Gated on `isRoundLive`: outside of `playing`, carried items stay
   *  carried — no sneaky scoring during countdown or after round end. */
  private processDeliveries(): void {
    if (!isRoundLive(this.roundState.phase)) return;
    const homeR = this.arenaSim.homeRadius;
    const home2 = homeR * homeR;
    this.state.items.forEach((item) => {
      if (item.state !== 'carried') return;
      const carrier = this.state.players.get(item.carrierId);
      if (!carrier) return;
      const dist2 = carrier.x * carrier.x + carrier.z * carrier.z;
      if (dist2 < home2) {
        item.state = 'delivered';
        item.carrierId = '';
        carrier.score += item.mass;
      }
    });
  }

  /** Reset every player's totalMass to baseMass, then add the mass of each
   *  item they're carrying. Runs every tick — cheap (O(players + items))
   *  and avoids bookkeeping drift from incremental updates. */
  private recomputePlayerMasses(): void {
    this.state.players.forEach((player) => {
      player.totalMass = gameConfig.playerBaseMass;
    });
    this.state.items.forEach((item) => {
      if (item.state !== 'carried') return;
      const carrier = this.state.players.get(item.carrierId);
      if (!carrier) return;
      carrier.totalMass += item.mass;
    });
  }
}
