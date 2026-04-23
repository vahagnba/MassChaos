/**
 * client/src/render/itemVfx.ts — Transient visual effects for the drop lifecycle.
 *
 * Purpose:
 *   Spawn and animate short-lived "flash" meshes for the respawn moment:
 *     - red beam up at the despawn position ("the item ascends")
 *     - green beam down at the spawn position ("the item arrives from above")
 *
 *   Each VFX is a translucent emissive cylinder that fades its opacity
 *   over a configured duration, then disposes itself. No lasting state —
 *   the manager owns a list of in-flight effects and prunes them as they
 *   expire.
 *
 *   The "just became unstable" signal at the green→red transition is
 *   handled inline in itemRenderer as a single-frame emissive brightness
 *   spike on the item mesh itself — cheaper than a separate VFX and the
 *   color change already reads clearly.
 *
 * Parenting:
 *   VFX meshes live under `arenaGroup` (the tilting parent) so the beams
 *   tilt with the arena. A horizontal arena means vertical beams; a
 *   tilted arena tilts the beams with it — intentional, keeps the visual
 *   effect "in the world" rather than in screen-space.
 *
 * Why MeshBasicMaterial (not Standard):
 *   We want pure, unlit color — a beam of light shouldn't look like a
 *   plastic cylinder reacting to scene lighting. Basic + transparent +
 *   depthWrite:false gives a clean glow that blends cleanly over the
 *   arena without occluding content behind it.
 *
 * Perf:
 *   At most a handful of VFX alive at any time (≤ items dropped in a
 *   single Q or fall event, each active for ≤ 1s). N < 20 in any
 *   realistic burst. Per-frame work is an O(N) loop over active effects.
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';

interface ActiveVfx {
  mesh: THREE.Mesh;
  startSec: number;
  durationSec: number;
  /** Opacity at spawn. Fade target is always 0; linear from this → 0. */
  spawnOpacity: number;
}

export class ItemVfx {
  private parent: THREE.Group;
  private active: ActiveVfx[] = [];

  constructor(parent: THREE.Group) {
    this.parent = parent;
  }

  /** Vertical beam of given color at (x, z), full height, fading over
   *  `dropBeamMs`. Used for both the red ascend beam (at despawn
   *  position) and the green arrival beam (at spawn position). Radius
   *  is passed in so the beam matches the item's footprint — visually
   *  consistent with spawnSkyLight, which uses the same convention. */
  spawnBeam(
    x: number,
    z: number,
    color: THREE.ColorRepresentation,
    radius: number,
  ): void {
    const height = gameConfig.dropBeamHeight;
    const geo = new THREE.CylinderGeometry(
      radius,
      radius,
      height,
      16,
      1,
      true, // open-ended for "light shaft" look, like the sky-light
    );
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.7, // translucent — beams are light, not solid props
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, height / 2, z);
    this.parent.add(mesh);
    this.active.push({
      mesh,
      startSec: performance.now() / 1000,
      durationSec: gameConfig.dropBeamMs / 1000,
      spawnOpacity: 0.7,
    });
  }

  /** Advance all active VFX: fade opacity, expire at t=1. Call each frame. */
  update(): void {
    const now = performance.now() / 1000;
    // Iterate backwards so splicing during iteration is safe.
    for (let i = this.active.length - 1; i >= 0; i--) {
      const v = this.active[i];
      const t = (now - v.startSec) / v.durationSec;
      if (t >= 1) {
        this.parent.remove(v.mesh);
        v.mesh.geometry.dispose();
        (v.mesh.material as THREE.Material).dispose();
        this.active.splice(i, 1);
      } else {
        const mat = v.mesh.material as THREE.MeshBasicMaterial;
        // Linear fade: opacity = spawnOpacity × (1 − t). Beams start at
        // 1.0 and fade to 0; sky-light starts at 0.5 and fades to 0 —
        // both end invisible by t=1.
        mat.opacity = v.spawnOpacity * (1 - t);
      }
    }
  }

  /** Dispose all active VFX. Call on room disconnect / renderer teardown. */
  dispose(): void {
    for (const v of this.active) {
      this.parent.remove(v.mesh);
      v.mesh.geometry.dispose();
      (v.mesh.material as THREE.Material).dispose();
    }
    this.active = [];
  }
}
