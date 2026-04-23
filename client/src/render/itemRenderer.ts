/**
 * client/src/render/itemRenderer.ts — Manager that mirrors state.items into the scene.
 *
 * Purpose:
 *   Own the lifecycle of item meshes. Subscribes to the Colyseus `items`
 *   MapSchema via onAdd/onRemove, and each frame walks the map to sync
 *   positions from server state.
 *
 * Contract:
 *   - Meshes are parented under `arenaGroup` so they ride arena tilt
 *     (same architectural rule the pawn and trail follow).
 *   - Sim fields (x, z, mass) are read via `?? 0` for the Colyseus default-
 *     value non-sync edge case (see memory: "Colyseus default-value non-sync").
 *   - Renderer never mutates server state — read-only consumer.
 *
 * Lifecycle:
 *   `attachRoom(room)` wires up the onAdd/onRemove handlers. Safe to call
 *   before or after the room's items map has any entries — MapSchema.onAdd
 *   also fires retroactively for existing entries when the handler is set.
 *
 * Why not rebuild every frame:
 *   10 items × rebuild = 10 geometry allocations per frame. Manager keeps
 *   a Map<id, handles> and only creates/disposes on add/remove events.
 *   Per-frame work is just reading x/z and setting position — cheap.
 */
import * as THREE from 'three';
import type { Room } from 'colyseus.js';
import type { NetworkState } from 'shared/types';
import { gameConfig } from '../config/gameConfig';
import { createItemMesh, type ItemMeshHandles } from './itemMesh';
import { ItemVfx } from './itemVfx';

// Pulse rate for settling + red-blink phases (sine oscillator). 2Hz ≈
// two clear beats per second, same cadence across both phases so the
// visual identity of "pulsing = caution" stays consistent.
const PULSE_HZ = 2;
// Emissive floor while pulsing. At the trough the item dims to 30% of
// full intensity; at the crest it's at 100%. Enough contrast to read as
// blinking without the item going fully dark.
const PULSE_EMISSIVE_MIN = 0.3;

/** 4-phase drop lifecycle, plus 'none' for normal idle items.
 *  Derived per-frame from the replicated respawnTicks countdown. */
type DropPhase = 'none' | 'arc' | 'settling' | 'red-steady' | 'red-blink';

/**
 * Map a raw respawnTicks countdown to its visual phase.
 * Phase boundaries are computed from config ms durations so changing
 * `dropArcMs` / `dropSettlingBlinkMs` / `dropRedSteadyMs` / `dropBlinkMs`
 * in one place updates both server behavior (pickup gate in
 * GameRoom.processPickups) and client visuals.
 */
function derivePhase(respawnTicks: number): DropPhase {
  if (respawnTicks <= 0) return 'none';
  const msRemaining = (respawnTicks * 1000) / gameConfig.serverTickRate;
  // Boundaries are expressed as "ms remaining at which the phase starts,
  // counting DOWN." Arc runs in the first window right after drop — so
  // it corresponds to the HIGHEST msRemaining. Red-blink is the last
  // window before respawn — LOWEST msRemaining.
  const totalMs =
    gameConfig.dropArcMs +
    gameConfig.dropSettlingBlinkMs +
    gameConfig.dropRedSteadyMs +
    gameConfig.dropBlinkMs;
  const arcEndMs = totalMs - gameConfig.dropArcMs;
  const settlingEndMs = arcEndMs - gameConfig.dropSettlingBlinkMs;
  const redSteadyEndMs = gameConfig.dropBlinkMs;

  if (msRemaining > arcEndMs) return 'arc';
  if (msRemaining > settlingEndMs) return 'settling';
  if (msRemaining > redSteadyEndMs) return 'red-steady';
  return 'red-blink';
}

/** Active arc animation for one item: parabolic XZ+Y path from where the
 *  item was just before drop (carrier's position) to its scatter target. */
interface ArcAnim {
  startTimeSec: number;
  startX: number;
  startZ: number;
  targetX: number;
  targetZ: number;
}

/** Per-item previous-frame snapshot — used to detect the drop transition
 *  (respawnTicks 0 → >0) and to capture the pre-drop position as the arc's
 *  start point. */
interface PrevSnap {
  respawnTicks: number;
  x: number;
  z: number;
}

/** Active respawn "transit" — the item has despawned (red beam fired) and
 *  is invisible, waiting for `dropRespawnTransitMs` before the green beam
 *  fires at the spawn position. Clears itself once the green beam spawns. */
interface Transit {
  endTimeSec: number;
  spawnX: number;
  spawnZ: number;
  radius: number;
}

export class ItemRenderer {
  /** Parent group meshes are added to. Typically the arena's tilting group. */
  private parent: THREE.Group;
  /** Live id → mesh handles. */
  private meshes = new Map<string, ItemMeshHandles>();
  /** Last-frame snapshot per item. Drop detection compares against this. */
  private prev = new Map<string, PrevSnap>();
  /** Active arc animations per item. Removed on completion or cancel. */
  private arcs = new Map<string, ArcAnim>();
  /** Active respawn transits. While present, item mesh is hidden. */
  private transits = new Map<string, Transit>();
  /** Brightness-spike end time (sec) per item for the green→red flash.
   *  While now < endTime, emissive intensity is boosted above normal and
   *  decays linearly back. Replaces the old sky-light VFX — cheaper and
   *  less cluttered. */
  private flashes = new Map<string, number>();
  /** Currently attached room, or null before attachRoom(). */
  private room: Room<NetworkState> | null = null;
  /** Pre-parsed palette so per-frame color swaps don't allocate. Set via
   *  THREE.Color.set() on the live material, not by replacing the color. */
  private naturalColor = new THREE.Color(gameConfig.itemColor);
  private droppedColor = new THREE.Color(gameConfig.itemDroppedColor);
  /** Transient VFX manager (sky-light flash + respawn beams). */
  private vfx: ItemVfx;

  constructor(parent: THREE.Group) {
    this.parent = parent;
    this.vfx = new ItemVfx(parent);
  }

  /** Hook the onAdd/onRemove listeners on state.items.
   *  Idempotent: if called twice, the second call rewires the handlers
   *  (the MapSchema accepts only one of each). */
  attachRoom(room: Room<NetworkState>): void {
    this.room = room;
    const items = room.state.items as unknown as {
      onAdd: (cb: (item: NetworkItemLike, key: string) => void) => void;
      onRemove: (cb: (item: NetworkItemLike, key: string) => void) => void;
    };

    // onAdd fires for every item already present at the time of hookup
    // AND for future additions. We use it as the sole creation path.
    items.onAdd((item, key) => this.handleAdd(item, key));
    items.onRemove((_item, key) => this.handleRemove(key));
  }

  /** Per-frame sync. Handles position, visibility, pulse, and arc anim.
   *  - Only 'idle' items render; carried/delivered/falling are hidden.
   *  - Items with respawnTicks > 0 get a placeholder pulse (Part C will
   *    replace with the full 4-phase color state machine).
   *  - On detected drop (respawnTicks 0 → >0) we start a parabolic arc
   *    animation from the pre-drop position (the carrier's pos, since
   *    while carried the server glues item pos to carrier) to the new
   *    scatter target. During the arc, the mesh follows the parabola
   *    instead of the raw server position; afterward, server pos is
   *    applied directly. */
  update(): void {
    if (!this.room?.state?.items) return;

    const nowSec = performance.now() / 1000;
    const pulse01 = 0.5 + 0.5 * Math.sin(nowSec * 2 * Math.PI * PULSE_HZ);
    const pulsedIntensity =
      gameConfig.itemEmissiveIntensity *
      (PULSE_EMISSIVE_MIN + (1 - PULSE_EMISSIVE_MIN) * pulse01);
    const steadyIntensity = gameConfig.itemEmissiveIntensity;

    const arcDurationSec = gameConfig.dropArcMs / 1000;
    const arcPeak = gameConfig.dropArcHeight;

    this.room.state.items.forEach((item, key) => {
      const handles = this.meshes.get(key);
      if (!handles) return;
      const it = item as NetworkItemLike;
      const currentRT = it.respawnTicks ?? 0;
      const currX = it.x ?? 0;
      const currZ = it.z ?? 0;
      const state = it.state ?? 'idle';

      // ── Drop detection ──
      // respawnTicks transitioned 0 → >0 AND we've seen this item before.
      // The `prev` guard prevents spurious arcs for late-joiner snapshots
      // of already-mid-lifecycle items.
      const prev = this.prev.get(key);
      if (prev && prev.respawnTicks === 0 && currentRT > 0) {
        this.arcs.set(key, {
          startTimeSec: nowSec,
          startX: prev.x,
          startZ: prev.z,
          targetX: currX,
          targetZ: currZ,
        });
      }

      // If an item is picked up mid-arc (shouldn't happen today — settling
      // window is longer than arc — but guarding against future config
      // that shortens settling), cancel the arc.
      if (state !== 'idle') this.arcs.delete(key);

      // ── VFX triggers (state transitions only) ──
      // Item visual size (cube-as-disk footprint) — reused across the
      // sky-light and both respawn beams so all three share the same
      // radius and visually belong to the same "column of light" family.
      const visualSize =
        gameConfig.itemVisualBaseSize +
        (it.mass ?? 0) * gameConfig.itemVisualMassFactor;
      if (prev) {
        // Brightness spike at the settling → red-steady boundary: the
        // color flips from green to red on this frame; we boost the
        // item's emissive intensity for ~dropFlashMs so there's a tiny
        // "pop" to sell the transition. No separate VFX mesh — just a
        // scheduled override of emissiveIntensity in the block below.
        const prevPhase = derivePhase(prev.respawnTicks);
        const currPhase = derivePhase(currentRT);
        if (prevPhase === 'settling' && currPhase === 'red-steady') {
          this.flashes.set(key, nowSec + gameConfig.dropFlashMs / 1000);
        }
        // Respawn: prev had countdown, current is 0, and state is still
        // idle (not picked up). prev.x/z is the despawn spot (old pos);
        // item.spawnX/Z is where it's teleporting to.
        //
        // Sequence:
        //   1. Red beam fires now at the despawn position ("item leaves")
        //   2. Item mesh is hidden via the transits map
        //   3. After `dropRespawnTransitMs`, the transit expires: we fire
        //      the green beam at the spawn position ("item arrives") and
        //      the mesh becomes visible again at its new home.
        // This stagger reads as movement between locations, not a blink.
        if (prev.respawnTicks > 0 && currentRT === 0 && state === 'idle') {
          this.vfx.spawnBeam(prev.x, prev.z, this.droppedColor, visualSize);
          this.transits.set(key, {
            endTimeSec: nowSec + gameConfig.dropRespawnTransitMs / 1000,
            spawnX: it.spawnX ?? currX,
            spawnZ: it.spawnZ ?? currZ,
            radius: visualSize,
          });
        }
      }

      // Transit completion: fire the green arrival beam once the delay
      // elapses, then drop the transit entry so the mesh becomes visible.
      const transit = this.transits.get(key);
      if (transit && nowSec >= transit.endTimeSec) {
        this.vfx.spawnBeam(
          transit.spawnX,
          transit.spawnZ,
          this.naturalColor,
          transit.radius,
        );
        this.transits.delete(key);
      }

      // ── Position ──
      // Active arc overrides server position with a parabola. Once the
      // arc expires, revert to raw server XZ and Y=0 (floor).
      const arc = this.arcs.get(key);
      if (arc) {
        const t = (nowSec - arc.startTimeSec) / arcDurationSec;
        if (t >= 1) {
          this.arcs.delete(key);
          handles.group.position.x = currX;
          handles.group.position.z = currZ;
          handles.group.position.y = 0;
        } else {
          handles.group.position.x = arc.startX + (arc.targetX - arc.startX) * t;
          handles.group.position.z = arc.startZ + (arc.targetZ - arc.startZ) * t;
          // Parabola: y(0)=y(1)=0, y(0.5)=peak. y = 4·peak·t·(1-t).
          handles.group.position.y = 4 * arcPeak * t * (1 - t);
        }
      } else {
        handles.group.position.x = currX;
        handles.group.position.z = currZ;
        handles.group.position.y = 0;
      }

      // ── Visibility ──
      // Hidden while carried/delivered/falling, AND during respawn transit
      // (the short window between the red despawn beam and the green
      // arrival beam — item is "in flight," not at either location).
      handles.group.visible = state === 'idle' && !this.transits.has(key);

      // ── Phase-driven color + emissive ──
      // Phase boundaries are derived from respawnTicks; color and pulse
      // flip together at the settling→red-steady edge (t = 1000ms after
      // drop with defaults). Natural green is used for arc + settling
      // (pre-unstable), red for the two "unstable, will respawn" phases.
      const mat = handles.body.material as THREE.MeshStandardMaterial;
      const phase = derivePhase(currentRT);
      const isRed = phase === 'red-steady' || phase === 'red-blink';
      const palette = isRed ? this.droppedColor : this.naturalColor;
      mat.color.copy(palette);
      mat.emissive.copy(palette);
      // Pulse during settling (telegraphs the no-pickup window) and
      // during red-blink (urgency near respawn). Steady during arc
      // (in-flight, too short to read a blink) and red-steady (the
      // "dropped, grab me" window).
      const shouldPulse = phase === 'settling' || phase === 'red-blink';
      let intensity = shouldPulse ? pulsedIntensity : steadyIntensity;

      // Brightness spike at green→red transition. Scales the current
      // intensity by a configurable multiplier, decaying linearly to 1×
      // over dropFlashMs. A short visual "pop" without a new mesh.
      const flashEnd = this.flashes.get(key);
      if (flashEnd !== undefined) {
        if (nowSec >= flashEnd) {
          this.flashes.delete(key);
        } else {
          const remaining = (flashEnd - nowSec) / (gameConfig.dropFlashMs / 1000);
          const boost = 1 + (gameConfig.dropFlashIntensityMultiplier - 1) * remaining;
          intensity *= boost;
        }
      }
      mat.emissiveIntensity = intensity;

      // ── Update prev snapshot AFTER using it for detection. ──
      // IMPORTANT: store the CURRENT x/z every frame including while
      // carried, because while carried server updates item.x/z to match
      // carrier. So on drop, `prev` holds the carrier's last-frame pos —
      // exactly what we want as the arc start.
      this.prev.set(key, { respawnTicks: currentRT, x: currX, z: currZ });
    });

    // Advance transient VFX (fade opacity, dispose expired). Done after
    // the item loop so any VFX spawned this frame get their first tick
    // of animation on the same render pass.
    this.vfx.update();
  }

  /** Dispose all meshes and clear handlers. Currently unused; kept for
   *  completeness when round-restart logic lands. */
  dispose(): void {
    this.meshes.forEach((h) => this.disposeHandles(h));
    this.meshes.clear();
    this.prev.clear();
    this.arcs.clear();
    this.transits.clear();
    this.flashes.clear();
    this.vfx.dispose();
  }

  // ───── internals ─────

  private handleAdd(item: NetworkItemLike, key: string): void {
    if (this.meshes.has(key)) return; // guard against double-fire
    const mass = item.mass ?? 0;
    const handles = createItemMesh(mass);
    // Position immediately so the item doesn't pop in at origin before the
    // first update() tick.
    handles.group.position.x = item.x ?? 0;
    handles.group.position.z = item.z ?? 0;
    this.parent.add(handles.group);
    this.meshes.set(key, handles);
  }

  private handleRemove(key: string): void {
    const h = this.meshes.get(key);
    if (!h) return;
    this.parent.remove(h.group);
    this.disposeHandles(h);
    this.meshes.delete(key);
    this.prev.delete(key);
    this.arcs.delete(key);
    this.transits.delete(key);
    this.flashes.delete(key);
  }

  private disposeHandles(h: ItemMeshHandles): void {
    h.body.geometry.dispose();
    (h.body.material as THREE.Material).dispose();
    const labelMat = h.label.material as THREE.SpriteMaterial;
    labelMat.map?.dispose();
    labelMat.dispose();
  }
}

/** Minimal shape we read off a NetworkItem via `?? <fallback>` — matches
 *  shared/types NetworkItem but scoped to what the renderer actually needs. */
interface NetworkItemLike {
  x: number;
  z: number;
  mass: number;
  state: string;
  respawnTicks: number;
  spawnX: number;
  spawnZ: number;
}
