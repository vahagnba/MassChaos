/**
 * client/src/render/playerMeshDual.ts — dual-tire cyber-wheel pawn.
 *
 * Ported from `prototypes/pawn.html`. Two black torus tires on a shared
 * axle, a translucent glowing sphere hub between them, red bicycle-spoke
 * bracing from sphere to tire inner rims, red diagonal tread grooves
 * with a circumferential center groove, blue sidewall rings on the outer
 * faces, and a blue glow band filling the gap between the tires.
 *
 * Scale:
 *   All dimensions scale from `gameConfig.playerRadius` so the pawn
 *   matches the existing hitbox. Detail sizes (groove thickness, spoke
 *   radius, ring tube) are ratios of that, tuned for legibility at
 *   game scale — tiny enough to read as "cuts" and "drawn lines," not
 *   bars.
 *
 * Rolling model:
 *   - Root `group` carries world position + facing (rotation.y).
 *   - `axleYaw` is a static child (rotation.y = π/2) that reorients
 *     the local frame so the spin group's local Z axis aligns with the
 *     wheel's axle direction (horizontal, perpendicular to facing).
 *   - `spinGroup` holds EVERYTHING that visually belongs to the wheel
 *     (both tires, spokes, sphere, sidewall rings, gap glow, grooves).
 *     Advance its `rotation.z` to roll — same pattern as the classic
 *     pawn so `Game.ts` can drive both with the same code path via the
 *     shared `roll()` handle.
 *
 * Per-player color:
 *   Only the blue-family parts (sidewall rings, sphere glow, gap glow)
 *   tint to the player's assigned color. Tire black and tread red stay
 *   constant — they're the pawn's identity anchors. When Day 8.5 lands,
 *   these colored parts become `InstancedMesh` with `setColorAt` so all
 *   20 players' colored parts render in a single draw call per group;
 *   the current per-pawn-cloned-material approach here is a deliberate
 *   simplification to make the comparison against the classic pawn
 *   apples-to-apples under the same rendering path.
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';
import type { PlayerMeshHandles } from './playerMesh';

// ─────────────── Per-part counts ───────────────
const SPOKE_COUNT = 14;

export function createPlayerMeshDual(color: string): PlayerMeshHandles {
  const col = new THREE.Color(color);

  // Dimensions. `r` is the tire outer radius (= playerRadius, matches
  // classic hitbox); everything else scales from it.
  const r = gameConfig.playerRadius;
  const outerR = r;
  const innerR = r * 0.6;
  const tubeR = (outerR - innerR) / 2; // torus tube radius; also half tire width
  const majorR = outerR - tubeR;
  const tireWidth = 2 * tubeR;         // tire axial extent (natural, not squashed)
  const gap = r * 0.06;                // distance between the two tires
  const sphereR = r * 0.44;            // hub sphere radius
  const sphereGlow = 0.05;             // inner emissive intensity (near-off)

  // Detail absolute sizes — kept as fractions of r but floored at a
  // minimum so they remain visible at small playerRadius. Raising these
  // makes rings/spokes "louder"; lowering makes them more subtle.
  const spokeTubeR = Math.max(0.006, r * 0.014);
  const sidewallTubeR = Math.max(0.006, r * 0.014);

  // ─────────────── Scene graph ───────────────
  const group = new THREE.Group();
  // Axle reorientation: with rotation.y = π/2 applied here, the
  // spinGroup's local +Z axis points along the pawn-local +X (the axle
  // direction, horizontal perpendicular to facing). A Mesh rolling via
  // its own rotation.z then rolls the wheel correctly regardless of
  // which world direction the player is facing.
  const axleYaw = new THREE.Group();
  axleYaw.rotation.y = Math.PI / 2;
  group.add(axleYaw);
  const spinGroup = new THREE.Group();
  axleYaw.add(spinGroup);

  // ─────────────── Tires + tread + sidewall rings ───────────────
  // Re-built once per pawn. Day 8.5 will share these geometries across
  // all players via module-level factories.
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x0a0a0a,
    roughness: 0.9,
    metalness: 0.05,
  });
  // Red is constant (identity anchor) — used by the spokes (the grooves
  // were dropped from the in-game pawn; prototype still has them).
  const redSpokeMat = new THREE.MeshStandardMaterial({
    color: 0x440000,
    emissive: 0xff2020,
    emissiveIntensity: 0.9,
    roughness: 0.5,
    metalness: 0.1,
  });
  // Blue tints to the player's color. Cloned material per pawn until
  // Day 8.5's InstancedMesh conversion.
  const playerBlueMat = new THREE.MeshBasicMaterial({
    color: col,
    transparent: true,
    opacity: 0.95,
  });

  function buildTire(side: 1 | -1) {
    const tireGroup = new THREE.Group();
    // axleYaw rotates (X,Y,Z) → (Z,Y,-X). Positioning along spinGroup's
    // local Z puts the tires along the axle direction post-yaw. side=+1
    // lands one tire on positive-Z-local, side=-1 on negative. Because
    // axleYaw swaps X↔-Z, "left tire" vs "right tire" is picked by yaw,
    // not by any preference here — the two are identical.
    tireGroup.position.z = side * (tireWidth / 2 + gap / 2);

    const tireGeo = new THREE.TorusGeometry(majorR, tubeR, 20, 48);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    // Torus's default axis is local Z; we want it along the axle (now
    // also local Z after axleYaw). No rotation needed here — torus
    // already has its hole along Z.
    tireGroup.add(tire);

    // (Red grooves — diagonal tread + circumferential center ring —
    // were removed from the in-game pawn. They read as visual noise at
    // game scale and competed with the blue identity ring and spokes.
    // The prototype still shows them for design reference.)

    // Two concentric blue rings on the OUTER face (facing away from the
    // sphere/gap). Ring radii as fractions of tire radii so they scale.
    const ringRadii = [innerR + r * 0.08, outerR - r * 0.08];
    for (const rr of ringRadii) {
      const ringGeo = new THREE.TorusGeometry(rr, sidewallTubeR, 8, 64);
      const ring = new THREE.Mesh(ringGeo, playerBlueMat);
      // Outer face: same sign as the tire's own side.
      ring.position.z = side * (tireWidth / 2 + r * 0.01);
      tireGroup.add(ring);
    }

    return tireGroup;
  }

  spinGroup.add(buildTire(+1));
  spinGroup.add(buildTire(-1));

  // ─────────────── Spokes ───────────────
  // Fan pattern: each spoke runs from a point on the sphere surface
  // (along the direction of the target rim point) out to a point on
  // the inner rim of the target tire.
  function addSpokes(tireCenterZ: number) {
    for (let i = 0; i < SPOKE_COUNT; i++) {
      const theta = (i / SPOKE_COUNT) * Math.PI * 2;
      const rim = new THREE.Vector3(
        innerR * Math.cos(theta),
        innerR * Math.sin(theta),
        tireCenterZ,
      );
      const dir = rim.clone().normalize();
      const hub = dir.clone().multiplyScalar(sphereR);
      const len = rim.distanceTo(hub);
      const mid = rim.clone().add(hub).multiplyScalar(0.5);
      const axis = rim.clone().sub(hub).normalize();
      const spokeGeo = new THREE.CylinderGeometry(spokeTubeR, spokeTubeR, len, 8);
      const spoke = new THREE.Mesh(spokeGeo, redSpokeMat);
      spoke.position.copy(mid);
      spoke.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
      spinGroup.add(spoke);
    }
  }
  addSpokes(+(tireWidth / 2 + gap / 2));
  addSpokes(-(tireWidth / 2 + gap / 2));

  // ─────────────── Sphere hub ───────────────
  // MeshStandardMaterial (not Physical — we're skipping transmission
  // on purpose; much cheaper and visually near-identical at this size).
  // Dark base + player-colored emissive yields the smoky glowing orb.
  const sphereGeo = new THREE.SphereGeometry(sphereR, 32, 24);
  const sphereMat = new THREE.MeshStandardMaterial({
    color: 0x2a3640,
    transparent: true,
    opacity: 0.35,
    emissive: col,
    emissiveIntensity: sphereGlow,
    roughness: 0.35,
    metalness: 0.2,
  });
  const sphere = new THREE.Mesh(sphereGeo, sphereMat);
  spinGroup.add(sphere);

  // ─────────────── Gap glow ───────────────
  // Core cylinder at innerR (the "warm core" visible through the tire
  // holes) + a thin rim cylinder at outerR ("neon band" visible from
  // side profile). Both use the player color.
  const gapCoreGeo = new THREE.CylinderGeometry(innerR, innerR, gap, 48, 1, true);
  const gapCoreMat = new THREE.MeshBasicMaterial({
    color: col,
    transparent: true,
    opacity: 0.25,
    side: THREE.DoubleSide,
  });
  const gapCore = new THREE.Mesh(gapCoreGeo, gapCoreMat);
  // Cylinder default axis Y → our axle is Z (post-yaw local); rotate
  // around X so cylinder axis becomes Z.
  gapCore.rotation.x = Math.PI / 2;
  spinGroup.add(gapCore);

  const gapRimGeo = new THREE.CylinderGeometry(
    outerR * 1.003,
    outerR * 1.003,
    gap,
    48,
    1,
    true,
  );
  const gapRimMat = new THREE.MeshBasicMaterial({
    color: col,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
  });
  const gapRim = new THREE.Mesh(gapRimGeo, gapRimMat);
  gapRim.rotation.x = Math.PI / 2;
  spinGroup.add(gapRim);

  // Lift so the bottom of the tire sits on the arena floor. The axle
  // yaw doesn't move the world-Y center — tires' world-Y extent is
  // ±outerR around the group's Y position.
  group.position.y = outerR;

  return {
    group,
    // Trail half-width spans the full axle including the gap so the
    // track looks like a dual-tire-footprint rather than a single thin
    // line. Tweak ratio if the trail feels too wide/narrow.
    tireTubeR: tireWidth + gap / 2,
    roll: (dAngle: number) => {
      spinGroup.rotation.z += dAngle;
    },
  };
}
