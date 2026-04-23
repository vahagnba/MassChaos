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
}
defineTypes(PlayerSchema, {
  id: 'string',
  x: 'float32',
  z: 'float32',
  color: 'string',
  score: 'float32',
  totalMass: 'float32',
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
  /** Post-drop pickup cooldown, counted in server ticks. Set on drop,
   *  decremented each tick until 0. While > 0, processPickups skips this
   *  item and the client renders it with a pulsing glow to show "not
   *  takeable yet". uint8 caps at 255 ticks (~12.7s at 20Hz) — plenty. */
  cooldownTicks: number = 0;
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
  cooldownTicks: 'uint8',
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
}
defineTypes(ArenaSchema, {
  tiltDirX: 'float32',
  tiltDirY: 'float32',
  tiltAngleRad: 'float32',
  angularVelX: 'float32',
  angularVelY: 'float32',
  totalTorqueX: 'float32',
  totalTorqueY: 'float32',
});

/** Top-level room state. `players` is keyed by sessionId. `phase` mirrors
 *  RoundState.phase from shared/types but as a plain string for wire format. */
class GameState extends Schema {
  players = new MapSchema<PlayerSchema>();
  items = new MapSchema<ItemSchema>();
  arena = new ArenaSchema();
  phase: string = 'waiting';
}
defineTypes(GameState, {
  players: { map: PlayerSchema },
  items: { map: ItemSchema },
  arena: ArenaSchema,
  phase: 'string',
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
  private arenaSim: ArenaState = createArenaState(
    gameConfig.arenaRadius,
    gameConfig.homeRadius,
    gameConfig.itemMasses.length,
    gameConfig.maxTiltAngleRad,
  );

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
      // Defensive: clients could send NaN or absurd values; clamp gently to
      // the fall radius to keep torque bounded.
      const x = Number.isFinite(message.x) ? message.x : 0;
      const z = Number.isFinite(message.z) ? message.z : 0;
      const r = Math.hypot(x, z);
      const cap = gameConfig.fallRadius;
      if (r > cap) {
        const s = cap / r;
        p.x = x * s;
        p.z = z * s;
      } else {
        p.x = x;
        p.z = z;
      }
    });

    // Day 5 drop: client presses Q → sends 'drop'. We flip every item the
    // sender is carrying back to 'idle'. Position is already sync'd to the
    // carrier each tick by syncCarriedItemPositions, so the items appear
    // exactly at the player's current feet with no extra math.
    // No-op if sender holds nothing, or presses Q while in home (auto-
    // delivery has already fired on prior ticks; nothing carried remains).
    this.onMessage('drop', (client) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      // Convert ms cooldown → ticks once per drop (not per item).
      const cooldown = Math.ceil(
        (gameConfig.dropCooldownMs * gameConfig.serverTickRate) / 1000,
      );
      this.state.items.forEach((item) => {
        if (item.state === 'carried' && item.carrierId === client.sessionId) {
          item.state = 'idle';
          item.carrierId = '';
          // Un-pickupable for `cooldown` ticks so the player can walk
          // away without instantly re-grabbing; the client pulses the
          // glow during this window to signal "not yet".
          item.cooldownTicks = cooldown;
        }
      });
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

    // Day 5 stopgap: spawn items the moment the first player arrives, using
    // whatever playerCount is at that moment. Later, this call moves to the
    // countdown→playing phase transition (lobby flow) so items scale with
    // the actual round roster. Keeping it behind startRound() means the
    // migration is one-line: delete the onJoin call, add it at the
    // transition.
    if (this.playerCount === 1) {
      this.startRound();
    }
  }

  /** Clear the items map and repopulate via the balanced spawner.
   *  Intended to be called once per round. Today triggered on first join;
   *  later by the phase state machine (waiting → countdown → playing). */
  private startRound() {
    this.state.items.clear();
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
      arenaRadius: gameConfig.arenaRadius,
      homeRadius: gameConfig.homeRadius,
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

    // Carry pipeline runs BEFORE torque compute so this tick's torque sees
    // the updated mass distribution (items the player just touched are now
    // the player's mass, not floor mass).
    //   Order matters: cooldowns tick down first (so an item that was
    //   dropped exactly N ticks ago becomes takeable this frame, not next),
    //   pickups then, then drag item positions to their carriers, then
    //   deliver any carried item whose carrier has entered home, finally
    //   recompute masses. If recompute ran before delivery, a just-
    //   delivered item would still count in its carrier's mass for this
    //   tick's torque.
    this.processCooldowns();
    this.processPickups();
    this.syncCarriedItemPositions();
    this.processDeliveries();
    this.recomputePlayerMasses();

    // Build the torque-contributor list from every player and every idle
    // item on the floor. Home-zone bodies are filtered out inside
    // ArenaSim, so we don't pre-filter here.
    //   - Players: always contribute their totalMass (base + carried).
    //   - Items: only `idle` items contribute directly. `carried` items
    //     are already baked into the carrier's totalMass (via recompute
    //     above), and `delivered`/`falling` items are off the board.
    // Small N (≤ 6 players + ≤ 30 items), fine for per-tick GC.
    const bodies: ArenaBody[] = [];
    this.state.players.forEach((p) => {
      bodies.push({ x: p.x, z: p.z, mass: p.totalMass });
    });
    this.state.items.forEach((it) => {
      if (it.state === 'idle') {
        bodies.push({ x: it.x, z: it.z, mass: it.mass });
      }
    });

    updateArenaTilt(this.arenaSim, bodies, dt, gameConfig);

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

  /** Decrement the post-drop cooldown on every item that has one. Runs
   *  first in the tick so an item whose cooldown reaches 0 this frame is
   *  immediately eligible for pickup — avoids a "dead tick" of visual
   *  steadiness before takeability. */
  private processCooldowns(): void {
    this.state.items.forEach((item) => {
      if (item.cooldownTicks > 0) item.cooldownTicks -= 1;
    });
  }

  /** Auto-pickup: any idle item within pickupRange of any player becomes
   *  carried by that player. Items with cooldownTicks > 0 (just dropped)
   *  are skipped — the owner gets a window to walk away before re-grab.
   *  First-come-first-served if two players are in range simultaneously —
   *  players.forEach is insertion-ordered, so the earlier joiner wins the
   *  race on the same tick. */
  private processPickups(): void {
    const range2 = gameConfig.pickupRange * gameConfig.pickupRange;
    this.state.players.forEach((player) => {
      this.state.items.forEach((item) => {
        if (item.state !== 'idle') return;
        if (item.cooldownTicks > 0) return;
        const dx = item.x - player.x;
        const dz = item.z - player.z;
        if (dx * dx + dz * dz <= range2) {
          item.state = 'carried';
          item.carrierId = player.id;
        }
      });
    });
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
   *  trigger spurious deliveries. */
  private processDeliveries(): void {
    const home2 = gameConfig.homeRadius * gameConfig.homeRadius;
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
