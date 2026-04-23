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

// Pulse rate for dropped-item cooldown glow. 2Hz (two full pulses per
// second) matches the default 1s cooldown = two clear "not yet" beats.
const COOLDOWN_PULSE_HZ = 2;
// Emissive intensity range while pulsing. Dims to 30% at the trough, full
// strength at the crest — enough contrast to read as blinking.
const COOLDOWN_EMISSIVE_MIN = 0.3;

export class ItemRenderer {
  /** Parent group meshes are added to. Typically the arena's tilting group. */
  private parent: THREE.Group;
  /** Live id → mesh handles. */
  private meshes = new Map<string, ItemMeshHandles>();
  /** Currently attached room, or null before attachRoom(). */
  private room: Room<NetworkState> | null = null;

  constructor(parent: THREE.Group) {
    this.parent = parent;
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

  /** Per-frame position + visibility + cooldown-pulse sync.
   *  - Only 'idle' items render; carried/delivered/falling are hidden.
   *  - Items with cooldownTicks > 0 (just dropped, un-pickupable for the
   *    next ~1s) get a sine-pulsed emissive intensity so the player can
   *    read "not takeable yet" at a glance. */
  update(): void {
    if (!this.room?.state?.items) return;
    // performance.now() / 1000 is a stable client-local time in seconds;
    // sampled once per frame so every pulsing item animates in phase.
    const t = performance.now() / 1000;
    const pulse01 = 0.5 + 0.5 * Math.sin(t * 2 * Math.PI * COOLDOWN_PULSE_HZ);
    const pulsed =
      gameConfig.itemEmissiveIntensity *
      (COOLDOWN_EMISSIVE_MIN + (1 - COOLDOWN_EMISSIVE_MIN) * pulse01);

    this.room.state.items.forEach((item, key) => {
      const handles = this.meshes.get(key);
      if (!handles) return;
      const it = item as NetworkItemLike;
      handles.group.position.x = it.x ?? 0;
      handles.group.position.z = it.z ?? 0;
      handles.group.visible = (it.state ?? 'idle') === 'idle';

      const mat = handles.body.material as THREE.MeshStandardMaterial;
      // Part A placeholder: pulse during the entire drop lifecycle so we
      // can see scatter + respawn working. Part C replaces this with the
      // proper 4-phase color/blink state machine (green→red, settling vs
      // red-steady vs red-blink).
      if ((it.respawnTicks ?? 0) > 0) {
        mat.emissiveIntensity = pulsed;
      } else {
        mat.emissiveIntensity = gameConfig.itemEmissiveIntensity;
      }
    });
  }

  /** Dispose all meshes and clear handlers. Currently unused; kept for
   *  completeness when round-restart logic lands. */
  dispose(): void {
    this.meshes.forEach((h) => this.disposeHandles(h));
    this.meshes.clear();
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
}
