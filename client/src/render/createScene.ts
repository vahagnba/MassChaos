/**
 * client/src/render/createScene.ts — Scene + arena geometry, rebuildable.
 *
 * Purpose:
 *   Build the THREE.Scene and its arena visuals. Exposes:
 *     - `createScene()` — back-compat factory used by Game.ts at construction.
 *       Builds the scene at the N=2 base radius. Returns the same shape as
 *       before so existing callers keep working.
 *     - `ArenaScene` class — owns the rebuildable parts. `rebuild(R, homeR)`
 *       disposes old radius-dependent meshes and rebuilds them in-place,
 *       leaving the scene root, arenaGroup, lights, and (importantly) any
 *       child objects added by Game.ts (player mesh, item meshes, debug
 *       gizmos parented to arenaGroup) untouched.
 *
 * Why a class:
 *   With dynamic arena sizing (see dynamic_arena_resize.md), every arena
 *   visual is geometry whose dimensions depend on R or homeR. When R changes
 *   per round, we need to dispose the old GeometryHandles and create new
 *   ones — without destroying the rest of the scene graph.
 *
 * Disposal contract:
 *   Every mesh built in `build()` keeps a handle so `rebuild()` can call
 *   `geometry.dispose()` and `material.dispose()` on it before replacing.
 *   The Reflector also disposes its render target. Without this, every
 *   resize leaks GPU memory.
 *
 * What does NOT rebuild:
 *   - The scene background color
 *   - The arenaGroup itself (its children — player mesh, items, etc. —
 *     are owned by Game.ts and stay parented to it across rebuilds)
 *   - The horizonRing's parent (it's attached to the scene, NOT
 *     arenaGroup, so it stays level)
 *   - The edge-grid canvas TEXTURE (the canvas itself is radius-independent;
 *     only `.repeat` and the cylinder geometry change on resize)
 *
 * Layer stack (bottom → top, all inside arenaGroup unless noted):
 *   y=-0.075  arena cylinder (dark blue-grey, mildly metallic)
 *   y=0.002   Reflector plane (Tron mirror floor)
 *   y=0.004   home-zone floor decal (translucent teal disc)
 *   y=0.005   zone divider rings + radial spokes (cyan)
 *   y=0.010   home-zone outline (neon teal torus)
 *   y=0.012   arena edge ring (emissive red)
 *   y=...     edge grid wall (neon chainlink fence cylinder)
 *   y=0.018   horizon reference ring (NOT in arenaGroup — stays level)
 */
import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { gameConfig } from '../config/gameConfig';

/** Public handle returned to Game.ts. The fields stay stable across
 *  rebuilds — Game.ts's references continue to work, the meshes' geometry
 *  and material just point at fresh objects underneath. */
export interface SceneBuild {
  scene: THREE.Scene;
  arenaMesh: THREE.Mesh;
  homeZoneMesh: THREE.Mesh;
  arenaGroup: THREE.Group;
}

/** Internal handles tracking everything the rebuild path needs to dispose
 *  and re-create. `noReflect` is reassembled per build — its identity
 *  matters because the Reflector's onBeforeRender wrap closes over it. */
interface ArenaBuildHandles {
  arenaMesh: THREE.Mesh;
  reflector: Reflector;
  homeDecal: THREE.Mesh;
  zoneRings: THREE.Mesh[];
  zoneRingMat: THREE.MeshBasicMaterial;
  radialLines: THREE.Mesh[];
  homeZoneMesh: THREE.Mesh;
  edgeRing: THREE.Mesh;
  edgeGrid: THREE.Mesh;
  horizonRing: THREE.Mesh;
  noReflect: THREE.Object3D[];
}

export class ArenaScene {
  readonly scene: THREE.Scene;
  readonly arenaGroup: THREE.Group;

  /** Public mesh handles. Their `.geometry` / `.material` get swapped on
   *  rebuild but the Mesh objects themselves are replaced — Game.ts only
   *  reads via getters. (We can't keep the same Mesh because the Reflector
   *  isn't really a Mesh and we'd rather build one consistent way.) */
  private handles: ArenaBuildHandles;

  /** The edge-grid pattern is a canvas texture; its repeat counts depend
   *  on R but the canvas pixels do not. Cached once and reused across
   *  rebuilds — only `.repeat.set()` runs per resize. */
  private readonly edgeGridTex: THREE.CanvasTexture;

  constructor() {
    this.scene = new THREE.Scene();
    // Near-black with a hint of blue — see file header for rationale.
    this.scene.background = new THREE.Color(0x060812);

    this.arenaGroup = new THREE.Group();
    this.scene.add(this.arenaGroup);

    this.edgeGridTex = createEdgeGridTexture();

    // Initial build at N=2 dimensions. The first server-broadcast resize
    // (when startRound() fires) will rebuild to the actual round size.
    const R = gameConfig.arenaRadiusBase;
    const homeR = R * gameConfig.homeRadiusFraction;
    this.handles = this.buildArenaParts(R, homeR);
  }

  /** Public mesh accessors. The objects can change on rebuild — callers
   *  should re-read these if they cache, OR (better) just call into
   *  ArenaScene methods. Game.ts only reads them at construction today. */
  get arenaMesh(): THREE.Mesh { return this.handles.arenaMesh; }
  get homeZoneMesh(): THREE.Mesh { return this.handles.homeZoneMesh; }

  /** Rebuild every radius-dependent mesh at the new dimensions. Disposes
   *  the previous GPU resources first. Children added to arenaGroup by
   *  other modules (player mesh, item meshes, trail, debug gizmos) are
   *  not touched — only the meshes ArenaScene itself created. */
  rebuild(arenaRadius: number, homeRadius: number): void {
    this.disposeArenaParts(this.handles);
    this.handles = this.buildArenaParts(arenaRadius, homeRadius);
  }

  /** Tear down all owned GPU resources. Call when the scene is going away
   *  (room disconnect, page unload). Leaves the Scene/Group empty but
   *  alive — caller is responsible for the renderer and root scene. */
  dispose(): void {
    this.disposeArenaParts(this.handles);
    this.edgeGridTex.dispose();
  }

  // ───────────────────── Build ─────────────────────

  /** Construct every arena visual at the given dimensions and parent them
   *  into arenaGroup / scene. Returns the handle bundle so rebuild() and
   *  dispose() can reach every owned object. */
  private buildArenaParts(R: number, homeR: number): ArenaBuildHandles {
    const arenaMesh = buildArenaCylinder(R);
    this.arenaGroup.add(arenaMesh);

    const reflector = buildReflector(R);
    this.arenaGroup.add(reflector);

    const homeDecal = buildHomeDecal(homeR);
    this.arenaGroup.add(homeDecal);

    const { zoneRings, zoneRingMat } = buildZoneRings(R, homeR);
    for (const ring of zoneRings) this.arenaGroup.add(ring);

    const radialLines = buildRadialLines(R, homeR, zoneRingMat);
    for (const line of radialLines) this.arenaGroup.add(line);

    const homeZoneMesh = buildHomeRing(homeR);
    this.arenaGroup.add(homeZoneMesh);

    const edgeRing = buildEdgeRing(R);
    this.arenaGroup.add(edgeRing);

    const edgeGrid = buildEdgeGrid(R, this.edgeGridTex);
    this.arenaGroup.add(edgeGrid);

    // Horizon ring stays level — attached to scene, not arenaGroup.
    const horizonRing = buildHorizonRing(R);
    this.scene.add(horizonRing);

    // Reflections to suppress: see file header. Wrapping the Reflector's
    // onBeforeRender hides these objects during the mirror render pass.
    const noReflect: THREE.Object3D[] = [horizonRing, ...zoneRings, ...radialLines];
    wrapReflectorOnBeforeRender(reflector, noReflect);

    return {
      arenaMesh,
      reflector,
      homeDecal,
      zoneRings,
      zoneRingMat,
      radialLines,
      homeZoneMesh,
      edgeRing,
      edgeGrid,
      horizonRing,
      noReflect,
    };
  }

  // ───────────────────── Dispose ─────────────────────

  private disposeArenaParts(h: ArenaBuildHandles): void {
    // Detach from scene graph first so the meshes don't render mid-dispose.
    this.arenaGroup.remove(h.arenaMesh);
    this.arenaGroup.remove(h.reflector);
    this.arenaGroup.remove(h.homeDecal);
    for (const r of h.zoneRings) this.arenaGroup.remove(r);
    for (const l of h.radialLines) this.arenaGroup.remove(l);
    this.arenaGroup.remove(h.homeZoneMesh);
    this.arenaGroup.remove(h.edgeRing);
    this.arenaGroup.remove(h.edgeGrid);
    this.scene.remove(h.horizonRing);

    // Release GPU resources. Materials are sometimes shared (zoneRings
    // and radialLines share zoneRingMat) — dispose once. Geometries are
    // unique per mesh.
    disposeMesh(h.arenaMesh);
    disposeReflector(h.reflector);
    disposeMesh(h.homeDecal);
    for (const r of h.zoneRings) (r.geometry as THREE.BufferGeometry).dispose();
    h.zoneRingMat.dispose();
    for (const l of h.radialLines) (l.geometry as THREE.BufferGeometry).dispose();
    disposeMesh(h.homeZoneMesh);
    disposeMesh(h.edgeRing);
    disposeMesh(h.edgeGrid); // material disposed; texture is shared/reused
    disposeMesh(h.horizonRing);
  }
}

/** Back-compat factory for callers that don't yet hold an ArenaScene. */
export function createScene(): SceneBuild {
  const arena = new ArenaScene();
  return {
    scene: arena.scene,
    arenaMesh: arena.arenaMesh,
    homeZoneMesh: arena.homeZoneMesh,
    arenaGroup: arena.arenaGroup,
  };
}

// ───────────────────── Mesh builders (pure helpers) ─────────────────────

function buildArenaCylinder(R: number): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(R, R, 0.15, 96);
  // Dark cool grey with a slight cyan tint — see prior file's note for
  // the palette intent.
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1d2b33,
    emissive: 0x0a1f28,
    emissiveIntensity: 0.55,
    metalness: 0.6,
    roughness: 0.28,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = -0.075;
  return mesh;
}

function buildReflector(R: number): Reflector {
  // CircleGeometry one epsilon smaller than R so the edge ring lands just
  // outside the reflector rim — no fight at the boundary.
  const geo = new THREE.CircleGeometry(R - 0.02, 96);
  const reflector = new Reflector(geo, {
    textureWidth: Math.max(256, Math.floor(window.innerWidth * 0.5)),
    textureHeight: Math.max(256, Math.floor(window.innerHeight * 0.5)),
    color: 0x303e50,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = 0.002;
  return reflector;
}

function buildHomeDecal(homeR: number): THREE.Mesh {
  const geo = new THREE.CircleGeometry(homeR, 48);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x003322,
    emissive: 0x005544,
    emissiveIntensity: 0.5,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.004;
  return mesh;
}

function buildZoneRings(R: number, homeR: number): {
  zoneRings: THREE.Mesh[];
  zoneRingMat: THREE.MeshBasicMaterial;
} {
  const zoneCount = gameConfig.itemMasses.length;
  const ringCount = Math.floor(zoneCount / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x00ddee,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
  });
  const rings: THREE.Mesh[] = [];
  for (let i = 1; i <= ringCount; i++) {
    const t = i / (ringCount + 1);
    const r = homeR + (R - homeR) * t;
    const geo = new THREE.TorusGeometry(r, 0.02, 6, 128);
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.005;
    rings.push(ring);
  }
  return { zoneRings: rings, zoneRingMat: mat };
}

function buildRadialLines(
  R: number,
  homeR: number,
  mat: THREE.MeshBasicMaterial,
): THREE.Mesh[] {
  // Four spokes at clock positions 1:30 / 4:30 / 7:30 / 10:30 (every 90°
  // starting at π/4). See the original createScene.ts comment block for
  // the coordinate-convention reasoning.
  const lineRadius = 0.02; // matches zone ring tube thickness
  const len = R - homeR;
  const midR = (homeR + R) / 2;
  const lines: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const angle = Math.PI / 4 + (i * Math.PI) / 2;
    const geo = new THREE.CylinderGeometry(lineRadius, lineRadius, len, 8);
    const line = new THREE.Mesh(geo, mat);
    line.position.set(
      midR * Math.cos(angle),
      0.005,
      midR * Math.sin(angle),
    );
    line.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)),
    );
    lines.push(line);
  }
  return lines;
}

function buildHomeRing(homeR: number): THREE.Mesh {
  const geo = new THREE.TorusGeometry(homeR, 0.05, 8, 64);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x00ffaa,
    emissive: 0x00ffaa,
    emissiveIntensity: 1.5,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = 0.010;
  return mesh;
}

function buildEdgeRing(R: number): THREE.Mesh {
  const geo = new THREE.TorusGeometry(R, 0.06, 8, 96);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xff2244,
    emissive: 0xff2244,
    emissiveIntensity: 2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = 0.012;
  return mesh;
}

/** Build the canvas texture for the edge grid wall. The canvas itself is
 *  radius-independent — only `.repeat` changes on resize, so we cache this
 *  texture on the ArenaScene instance and reuse it. */
function createEdgeGridTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.strokeStyle = '#ff2244';
  ctx.lineWidth = 1.5;
  // One X per cell — diagonals from corner to corner. Adjacent cells'
  // diagonals connect at the shared corners, giving a continuous grid
  // when repeated across the cylinder.
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(64, 64);
  ctx.moveTo(64, 0);
  ctx.lineTo(0, 64);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function buildEdgeGrid(R: number, tex: THREE.CanvasTexture): THREE.Mesh {
  // Repeat counts so each cell is edgeGridCellSize world units square.
  const circumference = 2 * Math.PI * R;
  const repeatX = Math.max(1, Math.round(circumference / gameConfig.edgeGridCellSize));
  const repeatY = Math.max(1, Math.round(gameConfig.edgeGridHeight / gameConfig.edgeGridCellSize));
  // Each rebuild updates the shared texture's repeat. CanvasTexture's
  // .repeat is a Vector2 — set() avoids reallocating it.
  tex.repeat.set(repeatX, repeatY);

  const geo = new THREE.CylinderGeometry(
    R,
    R,
    gameConfig.edgeGridHeight,
    96,
    1,
    true, // open-ended, no top/bottom caps
  );
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: gameConfig.edgeGridOpacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = gameConfig.edgeGridHeight / 2;
  return mesh;
}

function buildHorizonRing(R: number): THREE.Mesh {
  const geo = new THREE.TorusGeometry(R, 0.03, 8, 96);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xccffff,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = 0.018;
  return mesh;
}

/** Wrap the Reflector's `onBeforeRender` so the listed objects vanish
 *  during the mirror render pass and reappear afterward. The Reflector's
 *  default `onBeforeRender` does the actual mirror render — we sandwich
 *  the visibility flips around it. */
function wrapReflectorOnBeforeRender(
  reflector: Reflector,
  noReflect: THREE.Object3D[],
): void {
  const original = reflector.onBeforeRender;
  reflector.onBeforeRender = function (renderer, scene, camera, geometry, material, group) {
    for (const obj of noReflect) obj.visible = false;
    original.call(this, renderer, scene, camera, geometry, material, group);
    for (const obj of noReflect) obj.visible = true;
  };
}

// ───────────────────── Disposal helpers ─────────────────────

/** Standard mesh disposal: geometry + material. Materials with maps are
 *  responsible for keeping shared textures alive — we don't dispose
 *  textures here (the edge grid texture is owned by ArenaScene). */
function disposeMesh(mesh: THREE.Mesh): void {
  (mesh.geometry as THREE.BufferGeometry).dispose();
  const m = mesh.material as THREE.Material | THREE.Material[];
  if (Array.isArray(m)) for (const x of m) x.dispose();
  else m.dispose();
}

/** Reflector owns a render target (the off-screen scene texture) plus its
 *  own internal geometry/material. Three.js's Reflector exposes `dispose()`
 *  in r150+ which releases the render target; we also dispose the
 *  geometry the user passed in. */
function disposeReflector(reflector: Reflector): void {
  // Reflector.dispose() exists in three r150+; tolerate older builds.
  const anyR = reflector as unknown as { dispose?: () => void };
  if (typeof anyR.dispose === 'function') anyR.dispose();
  (reflector.geometry as THREE.BufferGeometry).dispose();
  // Reflector's internal material is disposed by Reflector.dispose() — no
  // separate teardown needed.
}
