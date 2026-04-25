/**
 * client/src/render/trail.ts — Fading ribbon tire-track trail.
 *
 * Purpose:
 *   Draw a short history trail behind the player as a **flat ribbon** on
 *   the arena floor, the same width as the tire's tread. Reads visually
 *   as a tire mark rather than a hairline.
 *
 * Contains:
 *   - `Trail` class. Public `mesh` is the THREE.Mesh added to the scene.
 *   - `update(pos, nowSec)` per frame — shifts the sample buffer, drops
 *     expired samples, regenerates ribbon vertices + colors.
 *
 * Geometry:
 *   Two vertices per sample (left edge, right edge of the ribbon) stitched
 *   into triangles. For `n` samples the geometry renders `(n-1)` quads =
 *   `(n-1) * 2` triangles. Indices are pre-built once in the constructor;
 *   only positions / colors update each frame.
 *
 * Width:
 *   Taken from the tire: `widthFromTireTubeR * 2` — caller passes the
 *   tube radius (half-width). This keeps the track visually identical
 *   to the wheel's imprint.
 *
 * Why can't we just thicken a THREE.Line:
 *   WebGL's line primitive is stuck at 1 screen pixel on most drivers.
 *   For a consistent world-space width, you have to build a triangle
 *   strip yourself — that's what this class does.
 *
 * Fade:
 *   Per-vertex **alpha** (RGBA color attribute, itemSize 4). Two factors
 *   multiply into the final alpha:
 *     1. `indexFade` — the sample's position in the buffer, head = 1,
 *        oldest = 0. Linear across the live sample set. GUARANTEES the
 *        tail ends at alpha 0, regardless of buffer capacity or frame
 *        rate. Without this, at 144+ fps the capacity limit kicked in
 *        before `trailFadeTime`, so the oldest sample still had
 *        significant alpha → visible hard edge at the tail.
 *     2. `ageFade` — temporal decay (1 at push, 0 at maxAge). Keeps the
 *        whole ribbon dimming when the player stops moving instead of
 *        freezing at full brightness. Applied with a gentle exponent
 *        so it fades softly, not aggressively.
 *
 *   Against the dark arena, an RGB fade to black is invisible — the
 *   dim tail blends into the floor. Alpha fade reads as a gradient
 *   against ANY background, which is the whole reason we're on RGBA.
 *
 * Why not push every frame regardless of motion:
 *   Standing still would stack zero-length ribbon quads at the same
 *   point, causing Z-fighting and wasting buffer slots. We skip pushes
 *   below 1 cm of movement so the buffer only holds meaningful history.
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';
import type { Vec2 } from 'shared/types';

interface Sample {
  x: number;
  z: number;
  t: number; // absolute game time in seconds at push
}

export class Trail {
  readonly mesh: THREE.Mesh;
  private samples: Sample[] = [];
  private readonly positions: Float32Array; // 2 verts/sample × 3 coords
  private readonly colors: Float32Array;
  private readonly baseColor: THREE.Color;
  private readonly capacity: number;
  private readonly halfWidth: number;

  /**
   * @param color           team color (hex string or CSS color)
   * @param halfWidth       half of the ribbon width (= tire tube radius)
   */
  constructor(color: string, halfWidth: number) {
    this.capacity = gameConfig.trailLength;
    this.baseColor = new THREE.Color(color);
    this.halfWidth = halfWidth;

    const vertCount = this.capacity * 2;
    this.positions = new Float32Array(vertCount * 3);
    // RGBA: 4 floats per vertex. MeshBasicMaterial auto-detects the 4th
    // channel and multiplies it into final alpha (three.js r150+).
    this.colors = new Float32Array(vertCount * 4);

    // Pre-build index buffer. Between sample i and i+1 we emit a quad
    //   L_i ─── L_{i+1}
    //    │         │
    //   R_i ─── R_{i+1}
    // as two triangles. L_i = vert (i*2), R_i = vert (i*2 + 1).
    // Winding is intentionally not important — material uses DoubleSide.
    const quadCount = this.capacity - 1;
    const indices = new Uint16Array(quadCount * 6);
    for (let i = 0; i < quadCount; i++) {
      const li = i * 2;
      const ri = li + 1;
      const lj = li + 2;
      const rj = li + 3;
      const base = i * 6;
      indices[base + 0] = li;
      indices[base + 1] = ri;
      indices[base + 2] = lj;
      indices[base + 3] = ri;
      indices[base + 4] = rj;
      indices[base + 5] = lj;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage),
    );
    geo.setAttribute(
      'color',
      new THREE.BufferAttribute(this.colors, 4).setUsage(THREE.DynamicDrawUsage),
    );
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    // No samples yet → draw nothing.
    geo.setDrawRange(0, 0);

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false, // don't occlude things behind the trail
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    // Render after the edge-grid wall + zone rings + edge ring. Both the
    // trail and the edge-grid wall are transparent with depthWrite: false,
    // so three.js falls back to centroid-distance sorting for draw order.
    // When the player is at the far rim, the trail's centroid is FURTHER
    // from the camera than the edge-grid cylinder's centroid (which sits
    // at the arena origin), so without renderOrder the wall's red grid
    // lines paint over the trail and read as "missing trail in the top
    // area." renderOrder=1 forces the trail to draw last, on top of every
    // arena ornament.
    this.mesh.renderOrder = 1;
    // Disable frustum culling. The bounding sphere is computed once at
    // construction time, when every position is zero — that gives a
    // zero-radius sphere at the local origin (i.e. the arena center).
    // THREE then frustum-culls the entire mesh whenever the camera frame
    // doesn't include the arena origin, even though the actual trail
    // vertices ARE in view. With cameraLookOffsetWorld shifting the
    // framing, this manifests as the trail vanishing at specific player
    // positions (e.g. ~(0, -10.5)). The trail has at most ~240 vertices,
    // so skipping the cull check costs nothing measurable.
    this.mesh.frustumCulled = false;
  }

  /**
   * Advance the trail one frame.
   * @param pos          Player position in arena plane (x = world X, y = world Z).
   * @param nowSec       Clock.elapsedTime — used as absolute timestamp.
   * @param arenaRadius  Per-round arena radius from network state. Caller
   *                     passes the live value so the trail clamp tracks
   *                     resizes — Trail itself stays free of state coupling.
   */
  update(pos: Vec2, nowSec: number, arenaRadius: number): void {
    // Trail y must clear the arena edge ring — that torus is centered at
    // y=0.012 with tube 0.06, so its upper extent is ~0.072. Leaving a
    // small margin above so the ribbon doesn't flicker through the ring
    // when the pawn travels near the rim.
    const y = 0.1;

    // Clamp the sample onto the arena disk. The trail is tire tracks on the
    // platform — it should never render past the edge, otherwise a brief
    // overshoot (the grace window between arenaRadius and fallRadius, or
    // slide inertia) leaves ribbon floating in space. Projecting radially
    // onto the edge keeps the tail anchored *at* the edge where the pawn
    // last touched ground; the 1cm movement check below uses these clamped
    // coords so repeated radial-only motion past the edge doesn't stack
    // duplicate samples at the same projected point.
    let sampleX = pos.x;
    let sampleZ = pos.y;
    const r = Math.hypot(sampleX, sampleZ);
    if (r > arenaRadius) {
      const s = arenaRadius / r;
      sampleX *= s;
      sampleZ *= s;
    }

    const newest = this.samples[0];

    // Only push a new sample if the player has moved meaningfully.
    const moved =
      !newest || Math.hypot(sampleX - newest.x, sampleZ - newest.z) > 0.01;

    if (moved) {
      this.samples.unshift({ x: sampleX, z: sampleZ, t: nowSec });
      if (this.samples.length > this.capacity) {
        this.samples.length = this.capacity;
      }
    }

    // Drop samples older than trailFadeTime. Oldest at the end (unshift
    // pushes new samples to the front).
    const maxAge = gameConfig.trailFadeTime;
    while (
      this.samples.length > 0 &&
      nowSec - this.samples[this.samples.length - 1].t > maxAge
    ) {
      this.samples.pop();
    }

    const n = this.samples.length;

    // Compute tangent at each sample, then the perpendicular (for left/
    // right edge offsets). Tangent at sample i = direction from older to
    // newer. Samples are stored newest-first (index 0 = newest), so:
    //   tangent(i) = normalize(samples[i] - samples[i+1])   for i < n-1
    // For the oldest sample (i = n-1) we reuse the previous tangent so
    // the ribbon's tail doesn't pinch to a degenerate direction.
    let prevTX = 0;
    let prevTZ = 0;
    for (let i = 0; i < n; i++) {
      const s = this.samples[i];
      let tx: number;
      let tz: number;
      if (i < n - 1) {
        const next = this.samples[i + 1];
        const dx = s.x - next.x;
        const dz = s.z - next.z;
        const mag = Math.hypot(dx, dz) || 1;
        tx = dx / mag;
        tz = dz / mag;
      } else if (n > 1) {
        tx = prevTX;
        tz = prevTZ;
      } else {
        // Single sample — no geometry will render, values unused.
        tx = 1;
        tz = 0;
      }
      prevTX = tx;
      prevTZ = tz;

      // Perpendicular (left of tangent) on the XZ plane:
      //   rotate (tx, tz) by +90° around Y → (-tz, tx)
      // Offset each edge by halfWidth along this perp (and its negative
      // for the right edge).
      const perpX = -tz * this.halfWidth;
      const perpZ = tx * this.halfWidth;

      const liPosBase = i * 2 * 3;
      const riPosBase = liPosBase + 3;

      // Left edge vertex
      this.positions[liPosBase + 0] = s.x + perpX;
      this.positions[liPosBase + 1] = y;
      this.positions[liPosBase + 2] = s.z + perpZ;
      // Right edge vertex
      this.positions[riPosBase + 0] = s.x - perpX;
      this.positions[riPosBase + 1] = y;
      this.positions[riPosBase + 2] = s.z - perpZ;

      // Alpha = indexFade * ageFade (see file header for rationale).
      // indexFade: linear by position in the live buffer — guarantees the
      //   oldest sample hits alpha 0 so the tail never has a hard edge,
      //   regardless of capacity vs. frame rate.
      // ageFade: temporal decay so the whole ribbon dims when the player
      //   stops. Gentle exponent (0.5) keeps mid-ribbon readable while
      //   still being visibly graduated along the length.
      const indexFade = n > 1 ? 1 - i / (n - 1) : 1;
      const age = nowSec - s.t;
      const ageFade = Math.max(0, 1 - age / maxAge);
      const alpha = indexFade * Math.pow(ageFade, 0.5);

      // RGBA: 4 floats per vertex, so each sample writes 8 floats total.
      const liColBase = i * 2 * 4;
      const riColBase = liColBase + 4;
      const br = this.baseColor.r;
      const bg = this.baseColor.g;
      const bb = this.baseColor.b;
      this.colors[liColBase + 0] = br;
      this.colors[liColBase + 1] = bg;
      this.colors[liColBase + 2] = bb;
      this.colors[liColBase + 3] = alpha;
      this.colors[riColBase + 0] = br;
      this.colors[riColBase + 1] = bg;
      this.colors[riColBase + 2] = bb;
      this.colors[riColBase + 3] = alpha;
    }

    // Need at least 2 samples to render any quad (n-1 quads × 6 indices).
    const indexCount = n >= 2 ? (n - 1) * 6 : 0;
    this.mesh.geometry.setDrawRange(0, indexCount);
    (this.mesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.mesh.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  /** Drop every sample. Call on teleport (respawn) so the next update()
   *  doesn't draw a ribbon connecting the fall spot to the home spawn. */
  clear(): void {
    this.samples.length = 0;
    this.mesh.geometry.setDrawRange(0, 0);
  }
}
