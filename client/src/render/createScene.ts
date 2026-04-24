/**
 * client/src/render/createScene.ts — Scene + arena geometry factory.
 *
 * Purpose:
 *   Build the THREE.Scene and populate it with the arena visuals: the
 *   dark blue-grey disk, the red emissive edge ring (fall boundary),
 *   the green home-zone indicators, the level horizon reference ring,
 *   and the Tron-style mirror reflector on the arena surface.
 *
 * Contains:
 *   - `createScene()` — returns { scene, arenaMesh, homeZoneMesh, arenaGroup }.
 *   - All arena parts are added to `arenaGroup` so they tilt as a unit.
 *   - The horizon reference ring is added to `scene` (NOT arenaGroup)
 *     so it stays level and reads the tilt visually.
 *
 * Arena visual layer stack (bottom → top, all inside arenaGroup):
 *   y=-0.075  arena cylinder (side walls + hidden top face; dark blue-grey,
 *             subtle emissive glow, mildly metallic)
 *   y=0.002   Reflector plane — the Tron mirror floor. Reflects players,
 *             items, and rings in real time; tints reflections dark blue
 *             so the arena reads as "cold polished surface" even in
 *             areas with nothing above.
 *   y=0.004   home-zone floor decal (thin translucent disc, teal tint)
 *   y=0.010   home-zone ring (neon green torus)
 *   y=0.012   arena edge ring (emissive red danger line at arenaRadius)
 *
 * Mirror performance:
 *   The Reflector renders the scene once extra per frame from a mirrored
 *   camera, at half the main framebuffer resolution. At 20 players that's
 *   still one extra render pass — acceptable, monitor in profiling. If
 *   it becomes a bottleneck, drop the texture scale to 0.35 or strip
 *   distant objects from the Reflector's render layer.
 */
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { gameConfig } from '../config/gameConfig';

export function createScene(): {
  scene: THREE.Scene;
  arenaMesh: THREE.Mesh;
  homeZoneMesh: THREE.Mesh;
  arenaGroup: THREE.Group;
} {
  const scene = new THREE.Scene();
  // Near-black with a hint of blue — the Reflector tints reflections by
  // its own color, but when nothing's above the floor it returns dark
  // scene background. Keeping the background subtly blue (not pure black)
  // gives the mirror a cool ambient tint everywhere.
  scene.background = new THREE.Color(0x060812);

  const arenaGroup = new THREE.Group();
  scene.add(arenaGroup);

  // ───── Arena cylinder ─────
  // The disk's SIDE walls are visible from angled cameras (the top face
  // will be covered by the Reflector). Dark blue-grey with a subtle
  // emissive glow sells the Tron "polished dark substrate" look; mild
  // metalness + low roughness gives a specular sheen on the sides even
  // without an env map.
  const arenaGeo = new THREE.CylinderGeometry(
    gameConfig.arenaRadius,
    gameConfig.arenaRadius,
    0.15,
    96,
  );
  const arenaMat = new THREE.MeshStandardMaterial({
    // Dark cool grey with a slight cyan tint — shifted from pure navy
    // toward cyan (green channel raised, blue cooled a touch) so the
    // floor outside home reads more as "polished concrete with a
    // cyan wash" than "deep blue pool."
    color: 0x1d2b33,
    emissive: 0x0a1f28,       // faint cyan underglow (was pure blue)
    emissiveIntensity: 0.55,
    metalness: 0.6,
    roughness: 0.28,
  });
  const arenaMesh = new THREE.Mesh(arenaGeo, arenaMat);
  arenaMesh.position.y = -0.075;
  arenaGroup.add(arenaMesh);

  // ───── Reflector floor (Tron mirror) ─────
  // A CircleGeometry one epsilon smaller than arenaRadius so the edge
  // ring's position lands just outside the reflector rim — the reflector
  // doesn't fight the edge ring for pixel at the boundary.
  // `color` is a multiplicative tint on the reflection. A dark blue-grey
  // keeps reflections cold and subdued, matching the Tron palette
  // (bright reflections = reality too "clean", we want "polished but
  // not chrome").
  const reflectorGeo = new THREE.CircleGeometry(
    gameConfig.arenaRadius - 0.02,
    96,
  );
  const reflector = new Reflector(reflectorGeo, {
    // Half screen resolution keeps quality readable while holding the
    // extra render pass to ~1/4 the fragment work of the main pass.
    textureWidth: Math.max(256, Math.floor(window.innerWidth * 0.5)),
    textureHeight: Math.max(256, Math.floor(window.innerHeight * 0.5)),
    // Reflection tint: multiplier applied to the reflected scene. Was
    // 0x4a5c78 (brighter) — dimmed toward 0x303e50 so reflections are
    // hinted rather than crisp. Lets the floor's own cyan-grey color
    // dominate the read; the mirror is atmospheric, not the main event.
    color: 0x303e50,
  });
  // CircleGeometry sits in the XY plane; rotate −π/2 around X so the
  // disc lies flat on the XZ plane (facing up).
  reflector.rotation.x = -Math.PI / 2;
  // Nudged a hair above the cylinder's top face (y=0) to avoid z-fight
  // with the cylinder underneath. The cylinder's top face will be
  // occluded by the reflector, which is exactly what we want — the
  // reflector IS the visible floor.
  reflector.position.y = 0.002;
  arenaGroup.add(reflector);

  // ───── Home zone floor decal ─────
  // Thin translucent disc sitting on top of the Reflector in the home
  // zone. Replaced the old half-embedded cylinder — now behaves like a
  // decal, no geometry clipping through the reflector plane. Teal
  // emissive keeps it readable even without direct light on it.
  const homeDecalGeo = new THREE.CircleGeometry(gameConfig.homeRadius, 48);
  const homeDecalMat = new THREE.MeshStandardMaterial({
    color: 0x003322,
    emissive: 0x005544,
    emissiveIntensity: 0.5,
    transparent: true,
    opacity: 0.45,
    depthWrite: false, // Reflector below should still show through slightly
  });
  const homeDecal = new THREE.Mesh(homeDecalGeo, homeDecalMat);
  homeDecal.rotation.x = -Math.PI / 2;
  homeDecal.position.y = 0.004;
  arenaGroup.add(homeDecal);

  // ───── Zone divider rings (decorative, no gameplay effect) ─────
  // Pure decoration — NOT tied to the balanced-spawn zones in
  // ItemSpawner (those use their own internal math). These divide the
  // playable band between homeRadius and arenaRadius into evenly-spaced
  // visual bands. Count = floor(N / 2) rings (was N − 1; halved because
  // N − 1 read as too busy with the rest of the arena decoration).
  //
  // For `ringCount = M`, rings are placed at i/(M+1) fractions from
  // home to arena edge — i.e. the playable band becomes (M+1) equal
  // parts. With N=5 → M=2 rings at t = 1/3 and 2/3. Clean, symmetric.
  //
  // Sits just above the reflector surface (y=0.005, reflector at 0.002)
  // so the rings read as "painted on the floor." Added to the
  // `noReflect` list below so the mirror doesn't render ghost copies
  // when the arena tilts.
  const zoneCount = gameConfig.itemMasses.length;
  const ringCount = Math.floor(zoneCount / 2);
  const zoneRingMat = new THREE.MeshBasicMaterial({
    color: 0x00ddee,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const zoneRings: THREE.Mesh[] = [];
  for (let i = 1; i <= ringCount; i++) {
    const t = i / (ringCount + 1);
    const r = gameConfig.homeRadius + (gameConfig.arenaRadius - gameConfig.homeRadius) * t;
    const geo = new THREE.TorusGeometry(r, 0.02, 6, 128);
    const ring = new THREE.Mesh(geo, zoneRingMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.005;
    arenaGroup.add(ring);
    zoneRings.push(ring);
  }

  // ───── Radial clock-position lines (decorative, no gameplay effect) ─────
  // Four straight radial spokes running from the home ring outward to
  // the arena edge, anchored at clock positions 01:30 / 04:30 / 07:30 /
  // 10:30. Pure floor ornament; same cyan as the zone rings for visual
  // harmony.
  //
  // Coordinate convention here: arena uses x = r·cos θ, z = r·sin θ
  // (see ItemSpawner). In that convention canvas-up (world −Z, i.e.
  // 12 o'clock) sits at θ = 3π/2, and θ increases clockwise around the
  // clock face. So 1:30 → 7π/4, 4:30 → π/4, 7:30 → 3π/4, 10:30 → 5π/4
  // — evenly 90° apart starting at π/4 gives all four.
  //
  // Implementation: thin cylinders (one per line) oriented along the
  // radial direction. Positioned at the midpoint radius, rotated so the
  // cylinder's default +Y axis aligns with (cos θ, 0, sin θ).
  const radialLineRadius = 0.02;     // matches zone ring tube thickness
  const radialLineStartR = gameConfig.homeRadius;
  const radialLineEndR = gameConfig.arenaRadius;
  const radialLineLen = radialLineEndR - radialLineStartR;
  const radialLineMidR = (radialLineStartR + radialLineEndR) / 2;
  const radialLines: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const angle = Math.PI / 4 + (i * Math.PI) / 2;
    const geo = new THREE.CylinderGeometry(radialLineRadius, radialLineRadius, radialLineLen, 8);
    const line = new THREE.Mesh(geo, zoneRingMat);
    line.position.set(
      radialLineMidR * Math.cos(angle),
      0.005,
      radialLineMidR * Math.sin(angle),
    );
    // Cylinder default axis is +Y; rotate so it points along the radial
    // direction in the XZ plane.
    line.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)),
    );
    arenaGroup.add(line);
    radialLines.push(line);
  }

  // ───── Home zone ring (emissive teal) ─────
  // Neon outline of the home zone. Tuned toward teal rather than pure
  // green so it harmonizes with the blue-grey floor.
  const homeGeo = new THREE.TorusGeometry(gameConfig.homeRadius, 0.05, 8, 64);
  const homeMat = new THREE.MeshStandardMaterial({
    color: 0x00ffaa,
    emissive: 0x00ffaa,
    emissiveIntensity: 1.5,
  });
  const homeZoneMesh = new THREE.Mesh(homeGeo, homeMat);
  homeZoneMesh.rotation.x = Math.PI / 2;
  homeZoneMesh.position.y = 0.010;
  arenaGroup.add(homeZoneMesh);

  // ───── Arena edge ring (emissive red) ─────
  // Bright emissive danger line. The Reflector picks this up and
  // reflects it — you see a faint red halo on the floor near the edge,
  // which is exactly the Tron aesthetic.
  const edgeRingGeo = new THREE.TorusGeometry(gameConfig.arenaRadius, 0.06, 8, 96);
  const edgeRingMat = new THREE.MeshStandardMaterial({
    color: 0xff2244,
    emissive: 0xff2244,
    emissiveIntensity: 2,
  });
  const edgeRing = new THREE.Mesh(edgeRingGeo, edgeRingMat);
  edgeRing.rotation.x = Math.PI / 2;
  edgeRing.position.y = 0.012;
  arenaGroup.add(edgeRing);

  // ───── Edge grid wall (decorative, semi-transparent) ─────
  // Open-ended cylinder at the arena rim showing a 45°/-45° crossed
  // grid pattern — a neon chainlink fence around the arena. Matches the
  // red edge ring color and sits just above it so the two read as
  // "ground-level boundary + rising grid." Transparency keeps the
  // opposite-side player visible through the far wall.
  //
  // Pattern is a canvas texture (one X per cell) with RepeatWrapping
  // so cells repeat around the circumference. Per-instance thickness /
  // spacing comes from gameConfig (edgeGridHeight, edgeGridOpacity,
  // edgeGridCellSize).
  const edgeGridCanvas = document.createElement('canvas');
  edgeGridCanvas.width = 64;
  edgeGridCanvas.height = 64;
  const egCtx = edgeGridCanvas.getContext('2d')!;
  egCtx.clearRect(0, 0, 64, 64);
  // Full-alpha line color — material.opacity controls the overall
  // transparency of the wall, keeping lines themselves crisp.
  egCtx.strokeStyle = '#ff2244';
  egCtx.lineWidth = 1.5;
  // One X per cell — diagonals from corner to corner. Adjacent cells'
  // diagonals connect at the shared corners → continuous grid when
  // repeated across the cylinder.
  egCtx.beginPath();
  egCtx.moveTo(0, 0);
  egCtx.lineTo(64, 64);
  egCtx.moveTo(64, 0);
  egCtx.lineTo(0, 64);
  egCtx.stroke();

  const edgeGridTex = new THREE.CanvasTexture(edgeGridCanvas);
  edgeGridTex.wrapS = THREE.RepeatWrapping;
  edgeGridTex.wrapT = THREE.ClampToEdgeWrapping;
  // Repeat counts so cells are edgeGridCellSize world units square.
  const circumference = 2 * Math.PI * gameConfig.arenaRadius;
  const repeatX = Math.max(1, Math.round(circumference / gameConfig.edgeGridCellSize));
  const repeatY = Math.max(1, Math.round(gameConfig.edgeGridHeight / gameConfig.edgeGridCellSize));
  edgeGridTex.repeat.set(repeatX, repeatY);

  const edgeGridGeo = new THREE.CylinderGeometry(
    gameConfig.arenaRadius,
    gameConfig.arenaRadius,
    gameConfig.edgeGridHeight,
    96,  // radial segments — keep the cylinder silhouette smooth
    1,
    true, // open-ended, no top/bottom caps
  );
  const edgeGridMat = new THREE.MeshBasicMaterial({
    map: edgeGridTex,
    transparent: true,
    opacity: gameConfig.edgeGridOpacity,
    side: THREE.DoubleSide, // visible from inside and outside the arena
    depthWrite: false,      // don't occlude the player standing inside
  });
  const edgeGrid = new THREE.Mesh(edgeGridGeo, edgeGridMat);
  // Bottom of the cylinder sits at y = 0 (arena top surface), so center
  // the mesh vertically at height/2.
  edgeGrid.position.y = gameConfig.edgeGridHeight / 2;
  arenaGroup.add(edgeGrid);

  // ───── Horizon reference ring (NOT in arenaGroup) ─────
  // Stays level regardless of arena tilt. When the arena is flat, this
  // ring and the red edge ring appear concentric. When tilted, the red
  // ring rotates with the disk while this one holds horizontal — you
  // see the arena's uphill/downhill halves diverge from the reference.
  // MeshBasicMaterial → constant-brightness glyph, reads as a gauge.
  const horizonGeo = new THREE.TorusGeometry(gameConfig.arenaRadius, 0.03, 8, 96);
  const horizonMat = new THREE.MeshBasicMaterial({
    color: 0xccffff,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const horizonRing = new THREE.Mesh(horizonGeo, horizonMat);
  horizonRing.rotation.x = Math.PI / 2;
  horizonRing.position.y = 0.018;
  scene.add(horizonRing);

  // ───── Objects excluded from mirror reflections ─────
  // Two reasons to exclude:
  //   1. The horizon reference ring stays level (scene-attached, not
  //      arenaGroup); when the arena tilts, the mirror camera sees it
  //      from a skewed angle and paints a ghost curve on the tilted
  //      floor. The ring must stay visible to the main camera but not
  //      reflect.
  //   2. The zone divider rings sit essentially on the mirror plane
  //      (y=0.005, reflector at y=0.002). Physically "on the surface"
  //      shouldn't cast a reflection — and their reflections would
  //      compete visually with the rings themselves when the arena
  //      tilts. Excluded for the same reason.
  //
  // Reflector assigns `onBeforeRender` on its own instance (not the
  // prototype); wrapping the original preserves its full reflection
  // setup and adds our hide/restore around it.
  const noReflect: THREE.Object3D[] = [horizonRing, ...zoneRings, ...radialLines];
  const originalOnBeforeRender = reflector.onBeforeRender;
  reflector.onBeforeRender = function (renderer, scene2, camera, geometry, material, groupArg) {
    for (const obj of noReflect) obj.visible = false;
    originalOnBeforeRender.call(this, renderer, scene2, camera, geometry, material, groupArg);
    for (const obj of noReflect) obj.visible = true;
  };

  return { scene, arenaMesh, homeZoneMesh, arenaGroup };
}
