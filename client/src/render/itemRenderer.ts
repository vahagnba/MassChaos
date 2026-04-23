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
import { createItemMesh, type ItemMeshHandles } from './itemMesh';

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

  /** Per-frame position + visibility sync. Cheap: read state, set mesh.
   *  Visibility rule: only 'idle' items render. Carried items are hidden
   *  (the carrier absorbs them visually and mass-wise); 'delivered' and
   *  'falling' states will also be invisible until their own visuals land. */
  update(): void {
    if (!this.room?.state?.items) return;
    this.room.state.items.forEach((item, key) => {
      const handles = this.meshes.get(key);
      if (!handles) return;
      const it = item as NetworkItemLike;
      handles.group.position.x = it.x ?? 0;
      handles.group.position.z = it.z ?? 0;
      handles.group.visible = (it.state ?? 'idle') === 'idle';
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
}
