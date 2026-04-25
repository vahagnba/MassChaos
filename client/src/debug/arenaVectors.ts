/**
 * client/src/debug/arenaVectors.ts — Arena-tilt visual debug gizmo.
 *
 * Purpose:
 *   Make the balance simulation readable at a glance. Draws three things
 *   on the arena floor while debug is enabled:
 *     - Tilt direction arrow (magenta), from arena center toward the
 *       downhill direction. Length is proportional to tilt angle so a
 *       hard tilt shows a long arrow, a gentle tilt a short one.
 *     - Net torque arrow (orange), also from center, scaled smaller. Helps
 *       you see how far the torque is from saturation — the tilt arrow
 *       is clamped, the torque arrow is not.
 *     - Per-player torque contribution lines (cyan), center → player.
 *       Line alpha/length indicates how much each player is pulling the
 *       arena. Players inside the home zone draw no line (home is
 *       mass-neutral by design — see GAME_STRUCTURE §8).
 *
 * Contains:
 *   - `ArenaVectorsDebug` class. Public `group: THREE.Group` goes in the
 *     scene (NOT the arenaGroup — these vectors live in world space, not
 *     arena-local, so they stay readable regardless of tilt).
 *   - `update(arena, players)` called per frame from Game.
 *
 * Visibility:
 *   Gated on `debugFlags.enabled`. F1 shows/hides the whole gizmo.
 *
 * Rendering:
 *   `depthTest: false` + high `renderOrder` keeps the lines visible
 *   through the arena disk and pawn meshes — same convention as
 *   playerVectors.ts.
 */
import * as THREE from 'three';
import { debugFlags } from './debugFlags';
import { gameConfig } from '../config/gameConfig';
import type { NetworkState } from 'shared/types';

// Hover height above arena floor to avoid z-fighting with the disk top.
const Y = 0.12;

// Arrow lengths used to scale by `gameConfig.arenaRadius` at module load —
// frozen at import time, so they wouldn't track per-round arena resizes.
// They're now instance fields seeded from arenaRadiusBase, updated via
// rescale(). The fractions (0.8 / 0.6) are kept here as the calibration.
const TILT_ARROW_FRACTION = 0.8;
const TORQUE_ARROW_FRACTION = 0.6;

const COL_TILT = new THREE.Color(0xff00ff);
const COL_TORQUE = new THREE.Color(0xff8800);
const COL_CONTRIB = new THREE.Color(0x44ddff);

export class ArenaVectorsDebug {
  readonly group: THREE.Group;
  /** 2 arrows + up to `maxPlayersPerRoom` contribution lines. */
  private readonly segmentCount: number;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly geo: THREE.BufferGeometry;

  // Arrow lengths track the live arena radius. Seeded from arenaRadiusBase
  // (N=2 default); rescale() updates them when the arena resizes.
  private tiltArrowMaxLen: number;
  private torqueArrowMaxLen: number;
  // Home radius cached locally so update()'s home-zone filter tracks
  // resizes too. Updated by rescale alongside the arrow lengths.
  private homeRadius: number;

  constructor() {
    this.group = new THREE.Group();
    this.tiltArrowMaxLen = gameConfig.arenaRadiusBase * TILT_ARROW_FRACTION;
    this.torqueArrowMaxLen = gameConfig.arenaRadiusBase * TORQUE_ARROW_FRACTION;
    this.homeRadius = gameConfig.arenaRadiusBase * gameConfig.homeRadiusFraction;

    // Segment 0 = tilt arrow, segment 1 = torque arrow, then one segment
    // per possible player slot. Colyseus re-uses sessionIds after a leave
    // so the max simultaneous is bounded by maxPlayersPerRoom.
    this.segmentCount = 2 + gameConfig.maxPlayersPerRoom;

    // 2 verts per segment × 3 floats.
    this.positions = new Float32Array(this.segmentCount * 2 * 3);
    this.colors = new Float32Array(this.segmentCount * 2 * 3);

    // Seed static colors for the two fixed arrows. Contribution colors get
    // set dynamically in update() per player so we can tint by magnitude.
    const setSegColor = (segIdx: number, c: THREE.Color) => {
      for (const v of [0, 1]) {
        const i = (segIdx * 2 + v) * 3;
        this.colors[i + 0] = c.r;
        this.colors[i + 1] = c.g;
        this.colors[i + 2] = c.b;
      }
    };
    setSegColor(0, COL_TILT);
    setSegColor(1, COL_TORQUE);
    for (let i = 2; i < this.segmentCount; i++) setSegColor(i, COL_CONTRIB);

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.geo.setAttribute(
      'color',
      new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.geo.setDrawRange(0, 0); // start empty until first update

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const lines = new THREE.LineSegments(this.geo, mat);
    lines.renderOrder = 998; // just under playerVectors so they stack nicely
    this.group.add(lines);
  }

  /** Update arrow lengths and the home-zone filter to a new arena size. */
  rescale(newArenaRadius: number, newHomeRadius: number): void {
    this.tiltArrowMaxLen = newArenaRadius * TILT_ARROW_FRACTION;
    this.torqueArrowMaxLen = newArenaRadius * TORQUE_ARROW_FRACTION;
    this.homeRadius = newHomeRadius;
  }

  /**
   * Update all debug segments from the latest server-broadcast state.
   * @param arena  room.state.arena — the Colyseus ArenaSchema instance.
   * @param players  room.state.players — the Colyseus MapSchema of players.
   */
  update(
    arena: NetworkState['arena'],
    players: NetworkState['players'],
  ): void {
    this.group.visible = debugFlags.enabled;
    if (!debugFlags.enabled) {
      this.geo.setDrawRange(0, 0);
      return;
    }

    // Helper: write segment `idx` from (x0, z0) to (x1, z1) at Y height.
    const writeSeg = (idx: number, x0: number, z0: number, x1: number, z1: number) => {
      const base = idx * 2 * 3;
      this.positions[base + 0] = x0;
      this.positions[base + 1] = Y;
      this.positions[base + 2] = z0;
      this.positions[base + 3] = x1;
      this.positions[base + 4] = Y;
      this.positions[base + 5] = z1;
    };

    // Colyseus doesn't sync untouched default-valued fields in its initial
    // snapshot, so these reads can be `undefined` for the first few frames
    // after join. Coerce with `?? 0` so the gizmo draws a null arrow rather
    // than poisoning downstream math with NaN.
    const tiltAngleRad = arena.tiltAngleRad ?? 0;
    const tiltDirX = arena.tiltDirX ?? 0;
    const tiltDirY = arena.tiltDirY ?? 0;
    const totalTorqueX = arena.totalTorqueX ?? 0;
    const totalTorqueY = arena.totalTorqueY ?? 0;

    // ── Tilt direction arrow ──
    // Length scales tilt 0..maxTiltAngleRad to 0..tiltArrowMaxLen (instance
    // field — tracks per-round arena resizes).
    const tiltFrac = Math.min(tiltAngleRad / gameConfig.maxTiltAngleRad, 1);
    const tiltLen = tiltFrac * this.tiltArrowMaxLen;
    writeSeg(0, 0, 0, tiltDirX * tiltLen, tiltDirY * tiltLen);

    // ── Net torque arrow ──
    // Scale by per-round tiltSaturationTorque (replicated on arena schema).
    // Beyond saturation the arrow keeps growing (capped at 1.5× to avoid
    // going off-screen) so you can see how far past saturation you are.
    // Fall back to the N=2 default during the pre-first-round window.
    const tiltSat =
      arena.tiltSaturationTorque ||
      gameConfig.tiltSaturationK * gameConfig.arenaRadiusBase;
    const torqueMag = Math.hypot(totalTorqueX, totalTorqueY);
    const torqueFrac = torqueMag > 0 ? Math.min(torqueMag / tiltSat, 1.5) : 0;
    const torqueLen = torqueFrac * this.torqueArrowMaxLen;
    if (torqueMag > 0) {
      const invMag = 1 / torqueMag;
      writeSeg(
        1,
        0,
        0,
        totalTorqueX * invMag * torqueLen,
        totalTorqueY * invMag * torqueLen,
      );
    } else {
      writeSeg(1, 0, 0, 0, 0); // degenerate — no visible line
    }

    // ── Per-player contribution lines ──
    // One line per active player, center → (x, z). Home-zone players get
    // a zero-length (invisible) line so their slot is still consumed but
    // nothing renders — keeps the index stable as players move in/out.
    const homeR2 = this.homeRadius * this.homeRadius;
    let slot = 2;
    const maxSlot = this.segmentCount;
    players.forEach((p) => {
      if (slot >= maxSlot) return;
      // Same Colyseus-default nuance as above: a just-joined player's x/z
      // may still read as undefined until their first pos message arrives.
      const px = p.x ?? 0;
      const pz = p.z ?? 0;
      const r2 = px * px + pz * pz;
      if (r2 < homeR2) {
        writeSeg(slot, 0, 0, 0, 0);
      } else {
        writeSeg(slot, 0, 0, px, pz);
      }
      slot++;
    });
    // Zero out any unused trailing slots (player left last tick, etc.).
    for (let i = slot; i < maxSlot; i++) writeSeg(i, 0, 0, 0, 0);

    this.geo.setDrawRange(0, this.segmentCount * 2);
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}
