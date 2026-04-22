/**
 * client/src/render/createScene.ts — Scene + arena geometry factory.
 *
 * Purpose:
 *   Build the THREE.Scene and populate it with the arena visuals: the dark
 *   disk, the red emissive edge ring (fall boundary indicator), the green
 *   home-zone ring, and the subtle home-zone floor tint.
 *
 * Contains:
 *   - `createScene()` — returns { scene, arenaMesh, homeZoneMesh, arenaGroup }.
 *   - All four meshes are added to `arenaGroup` so they can be tilted as a
 *     single unit later (one rotation on the group = everything tilts).
 *
 * Coordinate system:
 *   - XZ is the arena plane (horizontal).
 *   - Y is up.
 *   - The arena disk is 0.15 units thick and centered vertically on y=0
 *     (mesh y = -0.075 pushes its top surface to y=0 so things at y=0 sit
 *     on the floor).
 *   - Rings are slightly above (y=0.01, 0.02) to prevent z-fighting with
 *     the disk top.
 *
 * Why rings are Tori with rotation.x = π/2:
 *   THREE.TorusGeometry lies in the XY plane by default. Rotating 90° about
 *   X makes them lie flat on the XZ plane, which is what we want.
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';

export function createScene(): {
  scene: THREE.Scene;
  arenaMesh: THREE.Mesh;
  homeZoneMesh: THREE.Mesh;
  arenaGroup: THREE.Group;
} {
  const scene = new THREE.Scene();
  // Near-black with a hint of blue — gives the emissive rings something
  // to pop against without being pure #000.
  scene.background = new THREE.Color(0x050510);

  // Group wrapper so tilt/rotation of the whole arena is one transform.
  const arenaGroup = new THREE.Group();
  scene.add(arenaGroup);

  // ───── Arena disk ─────
  // Thin cylinder (radius x radius x 0.15 height, 64 radial segments).
  const arenaGeo = new THREE.CylinderGeometry(
    gameConfig.arenaRadius,
    gameConfig.arenaRadius,
    0.15,
    64
  );
  const arenaMat = new THREE.MeshStandardMaterial({
    color: 0x111122,
    metalness: 0.3,
    roughness: 0.7,
  });
  const arenaMesh = new THREE.Mesh(arenaGeo, arenaMat);
  // Sink disk by half its thickness so its top face is at y=0.
  arenaMesh.position.y = -0.075;
  arenaGroup.add(arenaMesh);

  // ───── Arena edge ring (emissive red) ─────
  // Torus at the disk edge. Bright emissive makes it read as a danger line —
  // past this radius (fallRadius > arenaRadius) players fall off.
  const edgeRingGeo = new THREE.TorusGeometry(gameConfig.arenaRadius, 0.06, 8, 64);
  const edgeRingMat = new THREE.MeshStandardMaterial({
    color: 0xff2244,
    emissive: 0xff2244,
    emissiveIntensity: 2,
  });
  const edgeRing = new THREE.Mesh(edgeRingGeo, edgeRingMat);
  edgeRing.rotation.x = Math.PI / 2; // torus XY → XZ plane
  edgeRing.position.y = 0.01;        // above disk to avoid z-fight
  arenaGroup.add(edgeRing);

  // ───── Home zone ring (emissive green) ─────
  // Smaller torus marking the mass-neutral home zone (see GAME_STRUCTURE §8).
  const homeGeo = new THREE.TorusGeometry(gameConfig.homeRadius, 0.05, 8, 48);
  const homeMat = new THREE.MeshStandardMaterial({
    color: 0x00ffaa,
    emissive: 0x00ffaa,
    emissiveIntensity: 1.5,
  });
  const homeZoneMesh = new THREE.Mesh(homeGeo, homeMat);
  homeZoneMesh.rotation.x = Math.PI / 2;
  homeZoneMesh.position.y = 0.02;
  arenaGroup.add(homeZoneMesh);

  // ───── Home zone filled area (subtle translucent disc) ─────
  // A second cylinder just inside the home ring, same height as the disk but
  // tinted green at low opacity. Gives a visible floor to the home zone
  // without washing it out.
  const homeDiscGeo = new THREE.CylinderGeometry(
    gameConfig.homeRadius,
    gameConfig.homeRadius,
    0.16, // slightly taller than the arena disk so it peeks above the top surface
    48
  );
  const homeDiscMat = new THREE.MeshStandardMaterial({
    color: 0x003322,
    metalness: 0.2,
    roughness: 0.8,
    transparent: true,
    opacity: 0.4,
  });
  const homeDisc = new THREE.Mesh(homeDiscGeo, homeDiscMat);
  homeDisc.position.y = -0.07; // sit just above the arena floor
  arenaGroup.add(homeDisc);

  // ───── Horizon reference ring ─────
  // A thin, un-tilting ring at world y=0 with r = arenaRadius, sitting just
  // above the arena's (tilting) red edge ring. Added to `scene`, NOT
  // `arenaGroup`, so it stays flat no matter how the arena rolls.
  //
  // When the arena is level, the two rings appear concentric and stacked —
  // reads as a single double ring. When the arena tilts, the red ring
  // rotates with the disk while this one stays horizontal; you immediately
  // see one half of the arena rise above the reference and the other half
  // dip below. That's the whole point: a silent, minimal tilt gauge.
  //
  // Why MeshBasicMaterial: we want a constant-brightness glyph that reads
  // as a reference line, not a lit prop. Intensity doesn't change as the
  // arena tilts, which is what you want in a reference.
  const horizonGeo = new THREE.TorusGeometry(gameConfig.arenaRadius, 0.03, 8, 64);
  const horizonMat = new THREE.MeshBasicMaterial({
    color: 0xccffff,
    transparent: true,
    opacity: 0.85,
    depthWrite: false, // prevents the arena edge ring from flickering under it
  });
  const horizonRing = new THREE.Mesh(horizonGeo, horizonMat);
  horizonRing.rotation.x = Math.PI / 2;
  // Nudged slightly above the arena edge ring (y=0.01 in arenaGroup-local,
  // which is world y=0.01 when flat) so the stack is deterministic at flat.
  horizonRing.position.y = 0.015;
  scene.add(horizonRing);

  return { scene, arenaMesh, homeZoneMesh, arenaGroup };
}
