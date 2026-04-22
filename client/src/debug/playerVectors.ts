/**
 * client/src/debug/playerVectors.ts — Visual debug gizmo on the player.
 *
 * Purpose:
 *   Draw a small set of line segments rooted at the player to make
 *   orientation and motion inspectable in debug mode:
 *     - Movement vector (yellow)  — length scales with speed.
 *     - Top / forward vector (green) — along facing, fixed length.
 *     - Left + right wings (cyan)    — perpendicular to facing, short.
 *     - Downhill arrow (orange)   — downhill direction; length scales with
 *                                   sin(tilt), so it vanishes on a flat
 *                                   arena and grows as the slope steepens.
 *
 * Contains:
 *   - `PlayerVectorsDebug` class. Public `group: THREE.Group` is added
 *     to the scene once; `update(pos, facing, velocity, slopeVec)` is called
 *     per frame with the player's sim state + arena slope.
 *
 * Visibility:
 *   Entirely driven by `debugFlags.enabled`. F1 toggles debug → this
 *   group hides/shows along with the HUD overlay. No Game.ts wiring
 *   needed beyond calling `update`.
 *
 * Rendering:
 *   `depthTest: false` + high `renderOrder` means the vectors are always
 *   visible, including through the pawn mesh. That's the point — you're
 *   debugging what the sim thinks, so the gizmo must not be occluded.
 *
 * Coordinate convention:
 *   Vec2 in the arena plane: .x = world X, .y = world Z. With facing
 *   (0, -1) = "forward / north", player's right is +X.
 *   - Right  = rotate facing 90° as (x,y) → (-y, x)
 *   - Left   = rotate facing 90° the other way as (x,y) → (y, -x)
 */
import * as THREE from 'three';
import { debugFlags } from './debugFlags';
import { gameConfig } from '../config/gameConfig';
import type { Vec2 } from 'shared/types';

// All lengths scale off playerRadius so the gizmo grows with the pawn.
const FORWARD_LEN = gameConfig.playerRadius * 2.2;
const WING_LEN = gameConfig.playerRadius * 0.9;
// Meters of arrow per (m/s) of speed. Calibrated against typical terminal
// speeds so the arrow stays readable without eclipsing the pawn.
const VEL_SCALE = 0.3;
// Meters of arrow per unit of slopeVec magnitude. slopeVec maxes out near
// sin(maxTiltAngleRad) ≈ 0.43, so SCALE=5 gives ~2.2m arrow at full tilt —
// matches the forward arrow's footprint.
const SLOPE_SCALE = 5;
// Hover height above arena floor so lines don't z-fight with the disk.
const Y = 0.1;

const COL_VEL = new THREE.Color(0xffff00);
const COL_FWD = new THREE.Color(0x00ff66);
const COL_WING = new THREE.Color(0x44ddff);
const COL_SLOPE = new THREE.Color(0xff8800);

// Keep segment indices symbolic — easier to read than bare numbers and
// trivial to re-order if we add more.
const SEG_VEL = 0;
const SEG_FWD = 1;
const SEG_LEFT = 2;
const SEG_RIGHT = 3;
const SEG_SLOPE = 4;
const NUM_SEGMENTS = 5;

export class PlayerVectorsDebug {
  readonly group: THREE.Group;
  private readonly positions: Float32Array;
  private readonly geo: THREE.BufferGeometry;

  constructor() {
    this.group = new THREE.Group();

    // N segments → 2N vertices → 6N floats (xyz per vertex).
    this.positions = new Float32Array(NUM_SEGMENTS * 2 * 3);
    const colors = new Float32Array(NUM_SEGMENTS * 2 * 3);

    // Colors are static — set once and leave. Each segment = 2 verts with
    // the same color.
    const setSegColor = (segIdx: number, c: THREE.Color) => {
      for (const v of [0, 1]) {
        const i = (segIdx * 2 + v) * 3;
        colors[i + 0] = c.r;
        colors[i + 1] = c.g;
        colors[i + 2] = c.b;
      }
    };
    setSegColor(SEG_VEL, COL_VEL);
    setSegColor(SEG_FWD, COL_FWD);
    setSegColor(SEG_LEFT, COL_WING);
    setSegColor(SEG_RIGHT, COL_WING);
    setSegColor(SEG_SLOPE, COL_SLOPE);

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      depthTest: false, // draw over the pawn / arena
    });
    const lines = new THREE.LineSegments(this.geo, mat);
    lines.renderOrder = 999;
    this.group.add(lines);
  }

  /** Call per frame from Game.update. */
  update(pos: Vec2, facing: Vec2, velocity: Vec2, slopeVec: Vec2): void {
    // Hide wholesale when debug is off — saves a buffer write too.
    this.group.visible = debugFlags.enabled;
    if (!debugFlags.enabled) return;

    const px = pos.x;
    const pz = pos.y;

    // Helper: write segment `idx` from (px, pz) to (px+ex, pz+ez) at Y height.
    const writeSeg = (idx: number, ex: number, ez: number) => {
      const base = idx * 2 * 3;
      this.positions[base + 0] = px;
      this.positions[base + 1] = Y;
      this.positions[base + 2] = pz;
      this.positions[base + 3] = px + ex;
      this.positions[base + 4] = Y;
      this.positions[base + 5] = pz + ez;
    };

    // Movement vector: world-space velocity scaled. Zero speed → degenerate
    // segment that WebGL silently skips, no special case needed.
    writeSeg(SEG_VEL, velocity.x * VEL_SCALE, velocity.y * VEL_SCALE);

    // Top / forward vector along facing.
    writeSeg(SEG_FWD, facing.x * FORWARD_LEN, facing.y * FORWARD_LEN);

    // Left  = (fy, -fx). Right = (-fy, fx).
    writeSeg(SEG_LEFT, facing.y * WING_LEN, -facing.x * WING_LEN);
    writeSeg(SEG_RIGHT, -facing.y * WING_LEN, facing.x * WING_LEN);

    // Downhill arrow. slopeVec magnitude is sin(tilt), so the arrow naturally
    // vanishes on flat ground and grows with steeper slope — giving a visual
    // read on "how much gravity is pulling me right now" without any math.
    writeSeg(SEG_SLOPE, slopeVec.x * SLOPE_SCALE, slopeVec.y * SLOPE_SCALE);

    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}
