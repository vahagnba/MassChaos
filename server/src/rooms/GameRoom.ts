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
  arena = new ArenaSchema();
  phase: string = 'waiting';
}
defineTypes(GameState, {
  players: { map: PlayerSchema },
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

    // Build the torque-contributor list from every player. Home-zone
    // bodies are filtered out inside ArenaSim, so we don't pre-filter.
    // Allocation-free: we iterate the MapSchema directly, yielding plain
    // objects the sim consumes. Small N (≤ 6 players), fine for GC.
    const bodies: ArenaBody[] = [];
    this.state.players.forEach((p) => {
      bodies.push({ x: p.x, z: p.z, mass: p.totalMass });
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
}
