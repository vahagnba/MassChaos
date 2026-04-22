/**
 * client/src/render/playerMesh.ts — Tron-style rolling-tire pawn.
 *
 * Purpose:
 *   Build the pawn mesh:
 *     - a wide vertical tire (torus standing on its edge) with a DARK
 *       tread (outer rolling surface) and glowing neon stripes painted
 *       onto each sidewall
 *     - an emissive hub disk inside the tire hole
 *     - a flat neon "ground ring" on the floor around the pawn so the
 *       player's footprint reads cleanly on a dark tilted arena
 *
 * Exported:
 *   - `PlayerMeshHandles` — `{ group, tire, tireTubeR }`. The caller adds
 *     `group` to the scene and sets its `position` + `rotation.y` each
 *     frame. To animate rolling, the caller advances `tire.rotation.z` by
 *     `speed * dt / playerRadius` — see Game.ts. `tireTubeR` is the tire's
 *     tube radius (half its width along the axle), exported so the trail
 *     can match the tire's track width.
 *   - `createPlayerMesh(color)` — builds and returns the handles.
 *
 * Scene-graph layout (why it's nested like this):
 *   group                       // placed + Y-rotated by Game.ts (facing)
 *   ├── tireAxle                // static rot.y = 90° so tire hole → local X
 *   │     └── tire (torus)      // DARK tread; spun around local Z for rolling
 *   │         ├── sidewall rings (x4)  // neon stripes; children so they spin
 *   ├── hub (cylinder)          // stationary wheel cap inside the hole
 *   └── groundRing              // flat neon ring on the floor
 *
 *   The sidewall stripes are parented to `tire`, so `tire.rotation.z`
 *   spins them along with the tread — they read as rotating rings painted
 *   on the wheel, the classic Tron light-cycle look.
 *
 * Z-fighting:
 *   The sidewall stripes sit very close to the tire's sidewall face.
 *   They're placed at z = ±(tubeR * 1.02) with `depthWrite: false` on the
 *   stripe material so they blend cleanly without flicker.
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';

export interface PlayerMeshHandles {
  /** Root group — add to scene; set `position` and `rotation.y` per frame. */
  group: THREE.Group;
  /** Tire mesh. Advance `tire.rotation.z` to animate rolling. */
  tire: THREE.Mesh;
  /** Tube radius — half of the tire's width along its axle. Trail consumes this. */
  tireTubeR: number;
}

export function createPlayerMesh(color: string): PlayerMeshHandles {
  const group = new THREE.Group();
  const col = new THREE.Color(color);

  const r = gameConfig.playerRadius;
  const tireMajorR = r;
  // Wider than before (0.4 → 0.55). Tire total width = 2 * tubeR.
  const tireTubeR = r * 0.55;
  const tireOuterR = tireMajorR + tireTubeR; // center → outer tread

  // ── Tire axle wrapper ──
  // rotation.y = 90° rotates the wrapper's local frame so its local Z
  // axis points along the parent's X. A THREE.TorusGeometry sits in the
  // XY plane with its hole along Z by default, so inside this wrapper
  // the torus's hole now points along the pawn's X — i.e. the tire is a
  // vertical circle whose axle runs left-right. Forward motion (pawn's
  // local -Z) then rolls the tire naturally.
  const tireAxle = new THREE.Group();
  tireAxle.rotation.y = Math.PI / 2;

  // ── Tire body (DARK tread) ──
  // Near-black base color, almost no emissive, so the outer rolling
  // surface reads as a solid dark rubber band. The colored identity
  // comes entirely from the sidewall stripes + hub + ground ring below.
  const tireGeo = new THREE.TorusGeometry(tireMajorR, tireTubeR, 16, 40);
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x101016,
    emissive: 0x050508,
    emissiveIntensity: 1.0,
    metalness: 0.55,
    roughness: 0.45,
  });
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tireAxle.add(tire);
  group.add(tireAxle);

  // ── Sidewall neon stripes ──
  // Two concentric rings on each sidewall face (4 rings total). Parented
  // to `tire` so they spin with the rolling animation, which sells the
  // wheel visually — the rings appear to "spin" as glyphs around the
  // axle. MeshBasicMaterial ignores scene lighting, giving a pure neon
  // glow regardless of tilt / camera angle.
  const stripeMat = new THREE.MeshBasicMaterial({
    color: col,
    transparent: true,
    opacity: 0.95,
    depthWrite: false, // prevents z-fight vs tire sidewall
  });
  const stripeTube = r * 0.035;
  const outerStripeR = tireMajorR + tireTubeR * 0.35; // near the outer edge
  const innerStripeR = tireMajorR * 0.55;              // near the hub
  // In the tire's local frame, ±Z is "along the axle" (out each sidewall).
  // A 2% push-out from the sidewall face keeps the stripe visible without
  // embedding it into the torus mesh.
  const sidewallZ = tireTubeR * 1.02;

  const addStripe = (majorR: number, z: number) => {
    const g = new THREE.TorusGeometry(majorR, stripeTube, 6, 48);
    const m = new THREE.Mesh(g, stripeMat);
    m.position.z = z;
    tire.add(m);
  };
  addStripe(outerStripeR, +sidewallZ);
  addStripe(outerStripeR, -sidewallZ);
  addStripe(innerStripeR, +sidewallZ);
  addStripe(innerStripeR, -sidewallZ);

  // ── Hub ──
  // A short cylinder filling the tire hole, representing the wheel cap.
  // CylinderGeometry's axis is Y by default. Rotating around Z by 90°
  // aligns the cylinder axis with the pawn's local X — same axle as the
  // tire. Color near-white with emissive tinted by team color so it
  // reads as a bright core inside a colored ring.
  const hubR = r * 0.4;
  const hubW = r * 0.9; // width along the axle, close to full tire width
  const hubGeo = new THREE.CylinderGeometry(hubR, hubR, hubW, 24);
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: col,
    emissiveIntensity: 1.6,
    metalness: 0.9,
    roughness: 0.2,
  });
  const hub = new THREE.Mesh(hubGeo, hubMat);
  hub.rotation.z = Math.PI / 2;
  group.add(hub);

  // ── Ground ring ──
  // Thin flat torus lying on the arena floor, slightly larger than the
  // tire's footprint. MeshBasicMaterial → pure neon glyph on the dark
  // arena, like a Tron identity disc outline.
  const ringR = r * 1.6;
  const ringThickness = r * 0.06;
  const ringGeo = new THREE.TorusGeometry(ringR, ringThickness, 8, 48);
  const ringMat = new THREE.MeshBasicMaterial({
    color: col,
    transparent: true,
    opacity: 0.9,
  });
  const groundRing = new THREE.Mesh(ringGeo, ringMat);
  groundRing.rotation.x = Math.PI / 2; // flat on floor
  // group.position.y below lifts everything by tireOuterR, so the floor
  // in group-local space is at y = -tireOuterR. Nudge up slightly to
  // avoid z-fighting with the arena disk.
  groundRing.position.y = -tireOuterR + 0.02;
  group.add(groundRing);

  // Lift the whole pawn so the tire's bottom tread sits on the arena floor.
  group.position.y = tireOuterR;

  return { group, tire, tireTubeR };
}
