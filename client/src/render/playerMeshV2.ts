/**
 * client/src/render/playerMeshV2.ts — Tron monowheel pawn (V2 port).
 *
 * Ported from `prototypes/pawn_V2.html`. Side-by-side comparison candidate
 * against `playerMeshDual.ts`. The prototype is the "single source of
 * truth" for visuals; this file re-creates the same scene-graph but
 * (a) wraps it in the `PlayerMeshHandles` contract Game.ts expects,
 * (b) scales prototype-units → in-game arena-units, and
 * (c) drops the prototype's own scene/camera/composer/lights/animate loop.
 *
 * Scale:
 *   The prototype hard-codes a tire major radius of 2.0 prototype-units.
 *   We apply a single uniform `group.scale` so the rendered tire major
 *   radius matches `gameConfig.playerRadius`, preserving the hitbox.
 *   `tireTubeR` returns half the tire's axial extent in WORLD units so
 *   the trail width matches the contact patch.
 *
 * Rolling model:
 *   - Outer `group` carries world position + facing (rotation.y),
 *     uniform scale, and the floor lift so the wheel bottom sits at y=0.
 *   - `axleYaw` is a static child (rotation.y = π/2) — same as the dual
 *     pawn — so the prototype's local +Z axle direction lines up with
 *     world-X (perpendicular to the pawn's facing). Game.ts rotates the
 *     outer group on Y to face along velocity; the axle yaw + the
 *     prototype's local geometry then put the wheel in the right
 *     orientation regardless of facing.
 *   - `wheelSpin` (the prototype's spin group) is what `roll(dAngle)`
 *     advances on local Z. `body` (cockpit + side shields + bridge +
 *     pilot) does NOT spin — it stays upright while the wheel turns.
 *
 * Per-player color:
 *   `playerColor` parameter drives every shade derived in the prototype.
 *   Solid shades that are NOT player-tinted (tire dark metal, panel
 *   blacks, glass cockpit, pilot suit) stay constant — they're identity
 *   anchors shared across the whole match.
 *
 * Differences vs. the prototype on purpose:
 *   - No bloom/composer pass: the game scene doesn't run post-processing,
 *     so the neon parts read brighter in the prototype than they will
 *     in-game. This is an honest comparison cost — the dual pawn pays
 *     the same.
 *   - No `cyanPoint` per-pawn point light: 6 players × per-pawn point
 *     lights is too expensive. The scene's directional + fill lights
 *     already shape the pawn.
 *   - No floor-glow ring under the wheel: redundant with the arena's
 *     own home-zone ring and the trail.
 *   - The prototype's per-frame `matGlow` pulse and idle yaw/pitch sway
 *     are dropped — Game.ts doesn't expose a per-pawn `tick(dt)` hook,
 *     and the pawn's facing/position are already being driven by the
 *     simulation. `matGlow.emissiveIntensity` is pinned to the average
 *     of the prototype's pulse (~4.2).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { gameConfig } from '../config/gameConfig';
import type { PlayerMeshHandles } from './playerMesh';

export function createPlayerMeshV2(color: string): PlayerMeshHandles {
  // ─────────────── Outer scene-graph ───────────────
  const group = new THREE.Group();
  // Match the prototype's tire OUTER radius (major 2.0 + tube 0.48 = 2.48
  // proto units) to the game's playerRadius. The OUTER radius is what
  // contacts the arena, so lifting the group by `playerRadius` is exactly
  // what plants the wheel on the floor — same convention as the dual
  // pawn. (Scaling against the major radius instead would sink the tube
  // ~tubeR below the floor; the trail at y=0.1 would then sit inside
  // the wheel's interior hole and leak through the bridge cuts.)
  // It also makes the rolling rate correct: Game.ts divides linear
  // speed by `playerRadius` to compute the spin angular velocity, which
  // is right when `playerRadius == outer radius`.
  const protoOuterR = 2.48;
  const worldScale = gameConfig.playerRadius / protoOuterR;
  group.scale.setScalar(worldScale);
  group.position.y = gameConfig.playerRadius;

  // axleYaw: rotates the prototype's local +Z (its wheel axle) onto
  // world-X (perpendicular to the pawn's facing). Same trick as the
  // dual pawn. Without this, the wheel would appear lying on its side
  // when the pawn is at facing = 0.
  const axleYaw = new THREE.Group();
  axleYaw.rotation.y = Math.PI / 2;
  group.add(axleYaw);

  // root holds the wheel and the body. Matches the prototype's `root`.
  const root = new THREE.Group();
  axleYaw.add(root);

  // wheelSpin: everything that visually spins with the tire (tread,
  // grooves, side lips, ribs, neon channels). Z-axis spin via roll().
  const wheelSpin = new THREE.Group();
  wheelSpin.scale.z = 1.10; // 10% wider tire profile, per prototype.
  root.add(wheelSpin);

  // body: everything that stays upright (side shields, top bridge, glass
  // cockpit, pilot, dashboard, struts).
  const body = new THREE.Group();
  root.add(body);

  // ─────────────── Player-color palette ───────────────
  const playerColor = new THREE.Color(color);
  const _phsl = { h: 0, s: 0, l: 0 };
  playerColor.getHSL(_phsl);
  const pcShade = (l: number, s: number = _phsl.s) =>
    new THREE.Color().setHSL(_phsl.h, s, l);
  const playerColorLight = pcShade(0.7);
  const playerColorVeryLight = pcShade(0.92);
  const playerColorEmissive = pcShade(0.55);
  const playerColorDimEmis = pcShade(0.22, _phsl.s * 0.85);
  const playerColorDimBase = pcShade(0.07, _phsl.s * 0.4);
  const playerColorGroove = pcShade(0.35);

  // ─────────────── Shared materials ───────────────
  const matTire = new THREE.MeshStandardMaterial({
    color: 0x11161a,
    metalness: 0.88,
    roughness: 0.22,
    envMapIntensity: 1.2,
  });
  const matDark = new THREE.MeshStandardMaterial({
    color: 0x05070a,
    metalness: 0.95,
    roughness: 0.18,
  });
  const matPanel = new THREE.MeshStandardMaterial({
    color: 0x1d2328,
    metalness: 0.85,
    roughness: 0.2,
  });
  const matPilot = new THREE.MeshStandardMaterial({
    color: 0x2b3137,
    metalness: 0.65,
    roughness: 0.35,
  });
  const matPilotDark = new THREE.MeshStandardMaterial({
    color: 0x12161b,
    metalness: 0.75,
    roughness: 0.3,
  });
  const matGlass = new THREE.MeshStandardMaterial({
    color: 0x0a1822,
    transparent: true,
    opacity: 0.32,
    metalness: 0.35,
    roughness: 0.08,
  });
  const matGlow = new THREE.MeshStandardMaterial({
    color: playerColor,
    emissive: playerColorEmissive,
    // Pinned to the average of the prototype's pulse (4.2 ± 0.8).
    // Game.ts has no per-pawn tick hook to drive the pulse from here;
    // adding one for one impl would leak its detail into the dispatcher.
    emissiveIntensity: 4.2,
    roughness: 0.18,
    metalness: 0.1,
  });
  const matGlowDim = new THREE.MeshStandardMaterial({
    color: playerColorDimBase,
    emissive: playerColorDimEmis,
    emissiveIntensity: 0.18,
    roughness: 0.45,
    metalness: 0.4,
  });
  const matGlowWhite = new THREE.MeshStandardMaterial({
    color: playerColorVeryLight,
    emissive: playerColorLight,
    emissiveIntensity: 2.5,
    roughness: 0.2,
  });
  // matGlowWhite is exposed in the prototype for future dashboard accents
  // but isn't read in the prototype's current scene. Reference it once
  // here so the unused-variable lint stays quiet without changing the
  // material set we ported.
  void matGlowWhite;
  // matPilot is the prototype's body-suit material. Pilot was removed
  // from this port (seat stays empty under the glass dome); keep the
  // material declared so re-enabling the pilot later is a one-block
  // restore instead of a material reconstruction.
  void matPilot;

  // ─────────────── Helpers ───────────────
  function roundedBox(
    w: number,
    h: number,
    d: number,
    radius: number,
    segments = 2,
  ): THREE.ExtrudeGeometry {
    const shape = new THREE.Shape();
    const x = -w / 2,
      y = -h / 2;
    shape.moveTo(x + radius, y);
    shape.lineTo(x + w - radius, y);
    shape.quadraticCurveTo(x + w, y, x + w, y + radius);
    shape.lineTo(x + w, y + h - radius);
    shape.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    shape.lineTo(x + radius, y + h);
    shape.quadraticCurveTo(x, y + h, x, y + h - radius);
    shape.lineTo(x, y + radius);
    shape.quadraticCurveTo(x, y, x + radius, y);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: d,
      bevelEnabled: true,
      bevelSize: radius * 0.35,
      bevelThickness: radius * 0.35,
      bevelSegments: segments,
    });
    geo.center();
    return geo;
  }

  function addRing(
    radius: number,
    tube: number,
    z: number,
    material: THREE.Material,
    name: string,
  ): THREE.Mesh {
    const geo = new THREE.TorusGeometry(radius, tube, 12, 96);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.z = z;
    mesh.name = name;
    wheelSpin.add(mesh);
    return mesh;
  }

  function cylBetween(
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
    material: THREE.Material,
    parent: THREE.Object3D = body,
  ): THREE.Mesh {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const geo = new THREE.CylinderGeometry(radius, radius, len, 10);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize(),
    );
    parent.add(mesh);
    return mesh;
  }

  // ─────────────── Tire torus stack ───────────────
  addRing(2.0, 0.48, 0, matTire, 'main wide torus tire');
  addRing(2.0, 0.18, 0.54, matPanel, 'front raised side lip');
  addRing(2.0, 0.18, -0.54, matPanel, 'rear raised side lip');
  addRing(1.62, 0.055, 0.6, matDark, 'front inner black rim');
  addRing(1.62, 0.055, -0.6, matDark, 'rear inner black rim');

  // Inner cyan rims live on `body` (still while the wheel turns).
  for (const z of [1.08, -1.08]) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.52, 0.055, 8, 64),
      matGlow,
    );
    ring.position.z = z;
    ring.name = (z > 0 ? 'front' : 'rear') + ' inner cyan rim (shield-mounted)';
    body.add(ring);
  }

  // Center barrel ribs.
  for (const z of [-0.32, -0.16, 0, 0.16, 0.32]) {
    addRing(2.28, 0.018, z, z === 0 ? matGlow : matDark, 'thin center tire rib');
  }

  // ─────────────── Tread grooves (merged + instanced) ───────────────
  const grooveMat = new THREE.MeshStandardMaterial({
    color: 0x02060a,
    metalness: 0.6,
    roughness: 0.9,
    emissive: playerColorGroove,
    emissiveIntensity: 2.0,
  });
  const tireR = 2.0;
  const tireTube = 0.485;

  // Horizontal grooves: one merged BufferGeometry per side (single draw call).
  const hGrooveCount = 13;
  {
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < hGrooveCount; i++) {
      const phi = -Math.PI / 2 + (i / (hGrooveCount - 1)) * Math.PI;
      const ringR = tireR + tireTube * Math.cos(phi);
      const z = tireTube * Math.sin(phi);
      const g = new THREE.TorusGeometry(ringR, 0.006, 4, 64);
      g.translate(0, 0, z);
      parts.push(g);
    }
    const merged = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, grooveMat);
    mesh.name = 'horizontal tread grooves (merged)';
    wheelSpin.add(mesh);
  }

  // Vertical grooves: 72 instances of one half-ring curve.
  class OuterHalfRingCurve extends THREE.Curve<THREE.Vector3> {
    constructor(
      private theta: number,
      private R: number,
      private r: number,
    ) {
      super();
    }
    override getPoint(
      t: number,
      target: THREE.Vector3 = new THREE.Vector3(),
    ): THREE.Vector3 {
      const v = -Math.PI / 2 + t * Math.PI;
      const ct = Math.cos(this.theta),
        st = Math.sin(this.theta);
      const ringR = this.R + this.r * Math.cos(v);
      target.set(ringR * ct, ringR * st, this.r * Math.sin(v));
      return target;
    }
  }
  const vCount = 72;
  {
    const baseCurve = new OuterHalfRingCurve(0, tireR, tireTube);
    const baseGeo = new THREE.TubeGeometry(baseCurve, 12, 0.006, 4, false);
    const inst = new THREE.InstancedMesh(baseGeo, grooveMat, vCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < vCount; i++) {
      dummy.rotation.set(0, 0, (i / vCount) * Math.PI * 2);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.name = 'vertical tread grooves (instanced)';
    wheelSpin.add(inst);
  }

  // Continuous neon shield channels.
  for (const side of [-1, 1]) {
    const neon = addRing(
      2.18 - 0.19,
      0.018,
      side * 0.66,
      matGlow,
      'continuous cyan shield channel',
    );
    neon.scale.z = 0.9;
  }

  // ─────────────── Inner annulus side shields ───────────────
  function makeAnnulus(
    inner: number,
    outer: number,
    material: THREE.Material,
    z: number,
  ): THREE.Mesh {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const geo = new THREE.ShapeGeometry(shape, 160);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.z = z;
    body.add(mesh);
    return mesh;
  }

  const shieldMat = new THREE.MeshStandardMaterial({
    color: 0x040810,
    transparent: true,
    opacity: 0.4,
    metalness: 0.4,
    roughness: 0.1,
  });
  makeAnnulus(1.18, 1.55, shieldMat, 0.48);
  makeAnnulus(1.18, 1.55, shieldMat, -0.48);

  // ─────────────── Layered side shields ───────────────
  const shieldOuterMat = new THREE.MeshStandardMaterial({
    color: 0x080a0d,
    metalness: 0.95,
    roughness: 0.16,
    envMapIntensity: 1.6,
  });
  const shieldInnerMat = new THREE.MeshStandardMaterial({
    color: 0x0d1116,
    metalness: 0.85,
    roughness: 0.24,
    envMapIntensity: 1.2,
  });
  const shieldEdgeMat = new THREE.MeshStandardMaterial({
    color: 0x14181d,
    metalness: 0.7,
    roughness: 0.4,
  });

  const sideLayers: { z: number; rIn: number; rOut: number; mat: THREE.MeshStandardMaterial }[] =
    [
      { z: 1.08, rIn: 1.55, rOut: 1.82, mat: shieldInnerMat },
      { z: 0.98, rIn: 1.82, rOut: 2.05, mat: shieldOuterMat },
      { z: 0.88, rIn: 2.05, rOut: 2.25, mat: shieldInnerMat },
      { z: 0.8, rIn: 2.25, rOut: 2.42, mat: shieldOuterMat },
      { z: 0.74, rIn: 2.42, rOut: 2.48, mat: shieldEdgeMat },
    ];
  const chamfer = 0.03;
  const eps = 1e-5;

  for (const sideSign of [-1, 1]) {
    for (let i = 0; i < sideLayers.length; i++) {
      const layer = sideLayers[i];
      const prev = i > 0 ? sideLayers[i - 1] : null;
      const next = i < sideLayers.length - 1 ? sideLayers[i + 1] : null;
      const points: THREE.Vector2[] = [];

      if (prev) {
        const h = prev.z - layer.z;
        const c = Math.min(chamfer, h / 2);
        const midZ = (prev.z + layer.z) / 2;
        const rStep = layer.rIn;
        points.push(new THREE.Vector2(rStep, midZ));
        if (h > 2 * c + eps) points.push(new THREE.Vector2(rStep, layer.z + c));
        points.push(new THREE.Vector2(rStep + c, layer.z));
      } else {
        points.push(new THREE.Vector2(layer.rIn, layer.z));
      }

      if (next) {
        const h = layer.z - next.z;
        const c = Math.min(chamfer, h / 2);
        const midZ = (layer.z + next.z) / 2;
        const rStep = layer.rOut;
        points.push(new THREE.Vector2(rStep - c, layer.z));
        points.push(new THREE.Vector2(rStep, layer.z - c));
        if (h > 2 * c + eps) points.push(new THREE.Vector2(rStep, midZ));
      } else {
        points.push(new THREE.Vector2(layer.rOut, layer.z));
      }

      const sided = points.map((p) => new THREE.Vector2(p.x, p.y * sideSign));
      const geo = new THREE.LatheGeometry(sided, 48, Math.PI / 2, Math.PI);
      geo.rotateX(Math.PI / 2);
      geo.computeVertexNormals();
      layer.mat.side = THREE.DoubleSide;
      const mesh = new THREE.Mesh(geo, layer.mat);
      mesh.name = 'side shield layer ' + i + ' (chamfered)';
      body.add(mesh);
    }
  }

  // ─────────────── Top bridge ───────────────
  const bridgeLayers: { r: number; zLen: number; mat: THREE.MeshStandardMaterial }[] = [
    { r: 2.48, zLen: 1.62, mat: shieldOuterMat },
    { r: 2.46, zLen: 1.5, mat: shieldEdgeMat },
    { r: 2.51, zLen: 1.75, mat: shieldInnerMat },
  ];
  for (const B of bridgeLayers) {
    B.mat.side = THREE.DoubleSide;
    const L = B.zLen;
    const r = B.r;
    const arcSegments = [
      { thetaStart: Math.PI / 2, arcLen: Math.PI / 4, cutFrac: 0.5 },
      { thetaStart: Math.PI / 2 + Math.PI / 4, arcLen: Math.PI / 2, cutFrac: 0.1 },
      { thetaStart: Math.PI / 2 + (3 * Math.PI) / 4, arcLen: Math.PI / 4, cutFrac: 0.5 },
    ];
    for (const A of arcSegments) {
      const innerZ = (A.cutFrac / 2) * L;
      const stripSpan = L / 2 - innerZ;
      const stripCenter = (innerZ + L / 2) / 2;
      const topGeo = new THREE.CylinderGeometry(
        r,
        r,
        stripSpan,
        24,
        1,
        true,
        A.thetaStart,
        A.arcLen,
      );
      const topMesh = new THREE.Mesh(topGeo, B.mat);
      topMesh.rotation.x = Math.PI / 2;
      topMesh.position.z = stripCenter;
      topMesh.name = 'top shield bridge strip';
      body.add(topMesh);
      const botGeo = new THREE.CylinderGeometry(
        r,
        r,
        stripSpan,
        24,
        1,
        true,
        A.thetaStart,
        A.arcLen,
      );
      const botMesh = new THREE.Mesh(botGeo, B.mat);
      botMesh.rotation.x = Math.PI / 2;
      botMesh.position.z = -stripCenter;
      botMesh.name = 'top shield bridge strip';
      body.add(botMesh);
    }
  }

  // Edge cap rings at bridge front/back openings.
  for (const sideSign of [-1, 1]) {
    const cap = new THREE.Mesh(
      new THREE.TorusGeometry(2.49, 0.025, 6, 48, Math.PI),
      shieldEdgeMat,
    );
    cap.position.z = sideSign * 0.875;
    body.add(cap);
  }

  // Corner chamfers at the bridge cuts.
  function makeCornerChamfer(
    r: number,
    t1: number,
    z1: number,
    t2c: number,
    z2: number,
    t3c: number,
    z3: number,
    mat: THREE.Material,
  ): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    const verts = new Float32Array([
      r * Math.sin(t1),
      -r * Math.cos(t1),
      z1,
      r * Math.sin(t2c),
      -r * Math.cos(t2c),
      z2,
      r * Math.sin(t3c),
      -r * Math.cos(t3c),
      z3,
    ]);
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setIndex([0, 1, 2]);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'corner chamfer';
    return mesh;
  }

  {
    const cChamfer = 0.2;
    const tC = (3 * Math.PI) / 4;
    const tF = (5 * Math.PI) / 4;
    for (const B of bridgeLayers) {
      const r = B.r;
      const cArc = cChamfer / r;
      const cZ = cChamfer;
      const zW = 0.25 * B.zLen;
      body.add(makeCornerChamfer(r, tC - cArc, zW, tC, zW, tC, zW - cZ, B.mat));
      body.add(makeCornerChamfer(r, tF + cArc, zW, tF, zW, tF, zW - cZ, B.mat));
      body.add(makeCornerChamfer(r, tC - cArc, -zW, tC, -zW, tC, -zW + cZ, B.mat));
      body.add(makeCornerChamfer(r, tF + cArc, -zW, tF, -zW, tF, -zW + cZ, B.mat));
    }
  }

  // ─────────────── Cockpit + seat + dash ───────────────
  const cockpitOuter = new THREE.Mesh(
    new THREE.SphereGeometry(0.92, 24, 14, 0, Math.PI * 2, 0.15, Math.PI * 0.72),
    matGlass,
  );
  cockpitOuter.scale.set(1.06, 0.88, 0.75);
  cockpitOuter.rotation.x = Math.PI / 2;
  cockpitOuter.position.set(-0.05, -0.05, 0);
  body.add(cockpitOuter);

  const seat = new THREE.Group();
  body.add(seat);
  const seatBase = new THREE.Mesh(roundedBox(0.95, 0.18, 0.5, 0.06, 3), matPilotDark);
  seatBase.position.set(-0.35, -0.62, 0);
  seatBase.rotation.z = -0.08;
  seat.add(seatBase);
  const seatBack = new THREE.Mesh(roundedBox(0.18, 0.9, 0.52, 0.08, 3), matPilotDark);
  seatBack.position.set(-0.78, -0.25, 0);
  seatBack.rotation.z = -0.38;
  seat.add(seatBack);
  const headRest = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), matPilotDark);
  headRest.scale.set(1, 1.15, 0.55);
  headRest.position.set(-0.87, 0.36, 0);
  seat.add(headRest);

  const dash = new THREE.Mesh(roundedBox(0.72, 0.12, 0.44, 0.05, 3), matDark);
  dash.position.set(0.72, -0.02, 0);
  dash.rotation.z = 0.18;
  body.add(dash);
  const dashGlow = new THREE.Mesh(roundedBox(0.6, 0.025, 0.32, 0.02, 2), matGlowDim);
  dashGlow.position.set(0.73, 0.055, 0);
  dashGlow.rotation.z = 0.18;
  body.add(dashGlow);

  // Cockpit support struts.
  cylBetween(
    new THREE.Vector3(-1.05, -0.24, 0.38),
    new THREE.Vector3(-1.44, -0.36, 0.52),
    0.055,
    matPanel,
  );
  cylBetween(
    new THREE.Vector3(-1.05, -0.24, -0.38),
    new THREE.Vector3(-1.44, -0.36, -0.52),
    0.055,
    matPanel,
  );
  cylBetween(
    new THREE.Vector3(0.86, -0.04, 0.34),
    new THREE.Vector3(1.32, -0.1, 0.53),
    0.045,
    matGlowDim,
  );
  cylBetween(
    new THREE.Vector3(0.86, -0.04, -0.34),
    new THREE.Vector3(1.32, -0.1, -0.53),
    0.045,
    matGlowDim,
  );

  // ─────────────── Pilot ───────────────
  // Removed: prototype includes a seated armored driver (pelvis, torso,
  // helmet, arms, legs, suit panels). At in-game scale the pilot reads
  // as visual noise inside the cockpit and competes with the wheel +
  // shield silhouette that defines the pawn's identity. The cockpit
  // glass dome stays so the empty seat reads as a vehicle, not a hollow
  // shell.

  // ─────────────── Handle ───────────────
  // Trail half-width: tire tube radius in WORLD units. tubeR=0.48 in
  // proto units is the half-width of the tire's axial cross-section,
  // which is the contact-patch half-width.
  const tireTubeRWorld = 0.48 * worldScale;

  return {
    group,
    tireTubeR: tireTubeRWorld,
    roll: (dAngle: number) => {
      wheelSpin.rotation.z += dAngle;
    },
  };
}
