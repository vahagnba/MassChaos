/**
 * client/src/render/remotePlayers.ts — Remote-player mesh + trail manager.
 *
 * Purpose:
 *   Render every connected player OTHER than the local one. Mirrors the
 *   ItemRenderer pattern: subscribe to state.players via onAdd/onRemove,
 *   own a Map<sessionId, handle>, drive position/facing/roll/visibility
 *   from the replicated PlayerSchema each frame.
 *
 * Why not in Game.ts:
 *   Game.ts owns the LOCAL player (which has its own simulation, input,
 *   and camera coupling). Remotes are pure read-only consumers of network
 *   state — keeping them in a separate module preserves the sim/render
 *   layering invariant in CLAUDE.md and makes future tweaks (color, label,
 *   interpolation) a one-file change.
 *
 * What we reuse, not reinvent:
 *   - createPlayerMesh(color)  → same factory the local pawn uses, so style
 *     follows gameConfig.pawnStyle automatically (classic vs. dual).
 *   - Trail                    → already color/halfWidth-parametric and
 *     consumes position as input. Zero coupling to the local player.
 *   - gameConfig.teamColors    → fallback when player.color hasn't synced
 *     yet (Colyseus default-value non-sync edge case).
 *   - gameConfig.playerRadius  → roll math (same constant the local pawn
 *     uses in Game.update), keeps the rolling rate identical.
 *
 * What we do NOT do here (deliberate):
 *   - No position smoothing/interpolation. Snap-to-network is good enough
 *     for first ship; revisit if jitter shows up in real testing
 *     (feedback_tune_on_real_play.md).
 *   - No carry visualization above heads. project_carry_visual_future.md
 *     owns that, for both local and remote in one pass.
 *   - No facing replication on the schema. Heading is derived locally
 *     from frame-to-frame position deltas — accurate enough for visual
 *     orientation; if a future feature needs authoritative facing, add
 *     a schema field then.
 */
import * as THREE from 'three';
import type { Room } from 'colyseus.js';
import type { NetworkState, NetworkPlayer } from 'shared/types';
import { createPlayerMesh, type PlayerMeshHandles } from './playerMesh';
import { Trail } from './trail';
import { gameConfig } from '../config/gameConfig';

/** Below this delta-pos magnitude we don't update facing — avoids
 *  floor-noise rotation when a remote is standing still. Same scale as
 *  Trail's 0.01m movement threshold; expressed locally because facing
 *  and trail-push are conceptually independent. */
const FACING_DELTA_EPSILON = 1e-4;

interface RemotePlayerHandle {
  mesh: PlayerMeshHandles;
  trail: Trail;
  /** Last applied XZ position. Drives facing (delta direction) and
   *  rolling (delta magnitude). Seeded at handleAdd from the schema. */
  lastX: number;
  lastZ: number;
  /** Tracks the visibility flag we last applied. Used to fire trail.clear()
   *  exactly once on the respawn-end transition (hidden → visible) so the
   *  next visible frame doesn't draw a ribbon from the fall spot to home. */
  visible: boolean;
}

export class RemotePlayerRenderer {
  /** arenaGroup — pawns must ride the arena's tilt, same as the local pawn. */
  private parent: THREE.Object3D;
  private handles = new Map<string, RemotePlayerHandle>();
  private mySessionId: string | null = null;
  private room: Room<NetworkState> | null = null;

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
  }

  /** Wire onAdd/onRemove on state.players. Idempotent: a second call
   *  overwrites the previous handlers (MapSchema only keeps one of each). */
  attachRoom(room: Room<NetworkState>): void {
    this.room = room;
    this.mySessionId = room.sessionId;

    const players = room.state.players as unknown as {
      onAdd: (cb: (p: NetworkPlayer, sid: string) => void) => void;
      onRemove: (cb: (p: NetworkPlayer, sid: string) => void) => void;
    };

    // onAdd fires for entries already present at hookup AND for future
    // additions — same contract ItemRenderer relies on. No defensive
    // post-iteration needed; the established repo pattern proves it.
    players.onAdd((player, sid) => this.handleAdd(sid, player));
    players.onRemove((_player, sid) => this.handleRemove(sid));
  }

  /** Per-frame sync. Position, facing, roll, visibility, trail.
   *  @param elapsed     Clock.elapsedTime (absolute seconds) — passed to Trail.
   *  @param dt          Frame delta seconds — drives roll rate.
   *  @param arenaRadius Live per-round radius (for Trail's rim clamp).
   */
  update(elapsed: number, dt: number, arenaRadius: number): void {
    if (!this.room?.state?.players) return;

    this.handles.forEach((handle, sid) => {
      const player = this.room!.state.players.get(sid) as
        | NetworkPlayer
        | undefined;
      if (!player) return; // race: onRemove pending; next frame will drop us.

      const respawnTicks = player.respawnTicks ?? 0;
      const isRespawning = respawnTicks > 0;
      const isSpectator = player.isSpectator ?? false;
      // Spectators are parked at (0,0) server-side until the next
      // round-start promotion; rendering their pawn there would mislead
      // active players. Treated visually identical to "respawning."
      const shouldHide = isRespawning || isSpectator;

      if (shouldHide) {
        // Hide pawn + trail. Clear the trail buffer once on the visible→
        // hidden edge so when this remote respawns OR gets promoted, the
        // next visible frame starts fresh instead of stitching across
        // the arena from the (0,0) park position to home.
        if (handle.visible) {
          handle.mesh.group.visible = false;
          handle.trail.mesh.visible = false;
          handle.trail.clear();
          handle.visible = false;
        }
        return;
      }

      // Restore visibility on the hidden→visible edge. Also seed lastX/lastZ
      // to the current position so the very next frame's delta doesn't
      // produce a teleport-sized facing flip.
      const x = player.x ?? 0;
      const z = player.z ?? 0;
      if (!handle.visible) {
        handle.mesh.group.visible = true;
        handle.trail.mesh.visible = true;
        handle.lastX = x;
        handle.lastZ = z;
        handle.visible = true;
      }

      // Position. Snap-to-server; interpolation deferred per plan.
      const g = handle.mesh.group;
      g.position.x = x;
      g.position.z = z;

      // Facing: derive from delta direction. Use atan2(x, z) to match the
      // local pawn convention (Game.ts:390): rotation.y=0 looks toward -Z,
      // and we want the pawn to face along the motion vector.
      const dx = x - handle.lastX;
      const dz = z - handle.lastZ;
      const moveSq = dx * dx + dz * dz;
      if (moveSq > FACING_DELTA_EPSILON * FACING_DELTA_EPSILON) {
        g.rotation.y = Math.atan2(dx, dz);
      }

      // Roll. Same formula the local pawn uses (Game.ts:405): distance per
      // frame ÷ tire radius, negated because the tire's local Z spins the
      // tread "forward" when negative.
      const speed = Math.sqrt(moveSq) / Math.max(dt, 1e-6);
      handle.mesh.roll(-(speed * dt) / gameConfig.playerRadius);

      // Trail. Vec2 here uses .y for world-Z, same as the sim convention
      // (and the local trail call in Game.ts).
      handle.trail.update({ x, y: z }, elapsed, arenaRadius);

      handle.lastX = x;
      handle.lastZ = z;
    });
  }

  /** Tear down all handles. Currently unused but kept symmetric with
   *  ItemRenderer.dispose() for round-restart / scene-rebuild flows. */
  dispose(): void {
    this.handles.forEach((h) => this.disposeHandle(h));
    this.handles.clear();
  }

  // ───── internals ─────

  private handleAdd(sid: string, player: NetworkPlayer): void {
    // Skip the local player — Game.ts already owns that mesh + trail.
    if (sid === this.mySessionId) return;
    if (this.handles.has(sid)) return; // guard against double-fire.

    const color = player.color || gameConfig.teamColors[0];
    const mesh = createPlayerMesh(color);
    const trail = new Trail(color, mesh.tireTubeR);

    // Seed transform from current state so the pawn doesn't pop in at
    // origin before the first update() tick.
    const x = player.x ?? 0;
    const z = player.z ?? 0;
    mesh.group.position.x = x;
    mesh.group.position.z = z;

    this.parent.add(mesh.group);
    this.parent.add(trail.mesh);

    this.handles.set(sid, {
      mesh,
      trail,
      lastX: x,
      lastZ: z,
      visible: true,
    });
  }

  private handleRemove(sid: string): void {
    const h = this.handles.get(sid);
    if (!h) return;
    this.parent.remove(h.mesh.group);
    this.parent.remove(h.trail.mesh);
    this.disposeHandle(h);
    this.handles.delete(sid);
  }

  private disposeHandle(h: RemotePlayerHandle): void {
    // PlayerMeshHandles is a Group — recursively dispose every Mesh's
    // geometry + material. Materials/geometries are per-pawn (each call
    // to createPlayerMesh allocates fresh), so this is safe.
    h.mesh.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
    h.trail.mesh.geometry.dispose();
    (h.trail.mesh.material as THREE.Material).dispose();
  }
}
