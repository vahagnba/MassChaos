/**
 * client/src/render/pawnShatterVfx.ts — pawn break-apart effect on fall.
 *
 * Purpose:
 *   When a player falls off the arena, the dual-tire pawn vanishes in
 *   one frame (Game.ts gates `playerMesh.group.visible` on
 *   `isRespawning`). This module sprays a small burst of fragment
 *   particles at the fall position so the disappearance reads as the
 *   pawn shattering into pieces instead of popping off.
 *
 * Particle set (per spawn call):
 *   - 3 rings sized to the player radius, colored in the player's
 *     assigned hue ("blue circles of its radius" per the design brief).
 *     Toruses flat at the pawn's center height, random initial
 *     orientation, tumbling outward.
 *   - 5 short red cylinders ("short red lines like the ones inside
 *     it" — matching the pawn's internal spoke color/thickness).
 *     Random orientation, tumbling outward.
 *
 * Dynamics:
 *   - Random XZ direction, random magnitude (2–8 world u/s).
 *   - Upward component 2–5 u/s so fragments arc over the arena rim.
 *   - Constant gravity pulls them back down.
 *   - Angular velocity (tumble) randomized per axis.
 *   - Linear fade from full → 0 alpha across `maxLife`; particle
 *     removed on expiry.
 *
 * Lifecycle:
 *   Parent scene (world-space, NOT arenaGroup). Fragments fly off in
 *   straight world-space lines — they're liberated from the arena at
 *   the moment of fall and shouldn't follow its tilt. Geometry and
 *   material are disposed on particle removal to keep GPU memory flat
 *   under repeated falls.
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';

interface Particle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  life: number;
  maxLife: number;
  baseOpacity: number;
}

export class PawnShatterVfx {
  private parent: THREE.Object3D;
  private active: Particle[] = [];

  constructor(parent: THREE.Object3D) {
    this.parent = parent;
  }

  /** Spawn a burst at the given arena-plane coordinates. `color` is the
   *  player's assigned hue — applied to the ring particles. Red lines
   *  use a fixed red that matches the pawn's internal spokes. */
  spawn(x: number, z: number, color: string): void {
    const col = new THREE.Color(color);
    const r = gameConfig.playerRadius;
    // Approximate mid-pawn height so fragments don't pop out of the floor.
    const y = r;

    // ── 3 ring particles (player-colored, at player radius) ──
    for (let i = 0; i < 3; i++) {
      const geo = new THREE.TorusGeometry(r, r * 0.06, 6, 32);
      const mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      // Random starting orientation so the three rings don't overlap at t=0.
      mesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI,
      );
      this.parent.add(mesh);

      this.active.push({
        mesh,
        velocity: randomBurstVelocity(2, 7, 2, 5),
        angularVelocity: randomAngularVelocity(6),
        life: 0,
        maxLife: 1.5,
        baseOpacity: 0.9,
      });
    }

    // ── 5 red line fragments (spoke-colored, short cylinders) ──
    const lineColor = new THREE.Color(0xff2020);
    for (let i = 0; i < 5; i++) {
      const length = r * (0.6 + Math.random() * 0.6);
      const geo = new THREE.CylinderGeometry(r * 0.025, r * 0.025, length, 6);
      const mat = new THREE.MeshBasicMaterial({
        color: lineColor,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      );
      this.parent.add(mesh);

      this.active.push({
        mesh,
        velocity: randomBurstVelocity(3, 8, 2, 5),
        angularVelocity: randomAngularVelocity(10),
        life: 0,
        maxLife: 1.3,
        baseOpacity: 0.95,
      });
    }
  }

  /** Advance all active particles. Call each frame with dt (seconds). */
  update(dt: number): void {
    const gravity = 9;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.life += dt;

      // Integrate motion (semi-implicit Euler: update velocity, then position).
      p.velocity.y -= gravity * dt;
      p.mesh.position.addScaledVector(p.velocity, dt);

      p.mesh.rotation.x += p.angularVelocity.x * dt;
      p.mesh.rotation.y += p.angularVelocity.y * dt;
      p.mesh.rotation.z += p.angularVelocity.z * dt;

      // Linear fade from full to 0 over the lifespan. Simple and reads
      // clearly as "breaking apart and vanishing."
      const remaining = 1 - p.life / p.maxLife;
      const alpha = remaining > 0 ? remaining : 0;
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = p.baseOpacity * alpha;

      if (p.life >= p.maxLife) {
        this.parent.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        p.mesh.geometry.dispose();
        this.active.splice(i, 1);
      }
    }
  }
}

/** Random outward velocity on the XZ plane (uniform angle, random magnitude)
 *  plus a random upward Y component. `xzMin..xzMax` and `yMin..yMax` are
 *  inclusive world-unit speed ranges. */
function randomBurstVelocity(
  xzMin: number,
  xzMax: number,
  yMin: number,
  yMax: number,
): THREE.Vector3 {
  const theta = Math.random() * Math.PI * 2;
  const xzSpeed = xzMin + Math.random() * (xzMax - xzMin);
  const ySpeed = yMin + Math.random() * (yMax - yMin);
  return new THREE.Vector3(
    Math.cos(theta) * xzSpeed,
    ySpeed,
    Math.sin(theta) * xzSpeed,
  );
}

/** Random tumble — each axis in [−maxMag, +maxMag] radians/sec. */
function randomAngularVelocity(maxMag: number): THREE.Vector3 {
  return new THREE.Vector3(
    (Math.random() - 0.5) * 2 * maxMag,
    (Math.random() - 0.5) * 2 * maxMag,
    (Math.random() - 0.5) * 2 * maxMag,
  );
}
