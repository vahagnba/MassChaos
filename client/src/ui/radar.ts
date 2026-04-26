/**
 * client/src/ui/radar.ts — bottom-left minimap.
 *
 * Purpose:
 *   Orientation-fixed (north-up) top-down overview of the arena:
 *   tilt-tinted disk, two reference circles (solid = level; dotted =
 *   tilt indicator), home zone, idle items + mass labels, player dots.
 *   Reads room state only; never mutates.
 *
 * Layers (painted bottom → top each frame):
 *   1. Tilt gradient fill clipped to the arena disk (warm downhill,
 *      cool uphill; intensity ∝ tiltAngleRad).
 *   2. Solid reference outline at arenaRadius (the "level" ring —
 *      analogue of the world-space horizonRing in createScene.ts).
 *   3. Dotted tilt indicator at arenaRadius with its CENTER offset
 *      downhill by arenaRadius × sin(tiltAngle). Level → overlaps the
 *      reference; tilted → slides toward downhill. Matches the feel of
 *      the 3D double-ring from the orbit camera without requiring 3D
 *      projection math on the canvas.
 *   4. Home zone circle.
 *   5. Idle items: dot + small mass label.
 *   6. Players: colored dot; self has a ring.
 *
 * Coordinate mapping:
 *   worldX → canvasX = center + worldX * pxPerWorld
 *   worldZ → canvasY = center + worldZ * pxPerWorld
 *   This keeps the radar "north-up" in the sense that W movement (camera-
 *   relative forward at default yaw) shows the dot moving upward on the
 *   radar. The radar is NOT rotated with the camera.
 *
 * Sizing:
 *   `radarSizePx` is read once at construction. Resizing mid-session
 *   isn't supported — reload to apply a new config value. Keeps the
 *   draw loop free of resize handling overhead.
 */
import { Room } from 'colyseus.js';
import { gameConfig } from '../config/gameConfig';
import type { NetworkState, NetworkItem, NetworkPlayer } from 'shared/types';

export class Radar {
  private room: Room<NetworkState> | null = null;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  // Cached at construction — the whole draw loop is written against these.
  private readonly size: number;
  private readonly center: number;
  // pxPerWorld is the canvas-pixels-per-world-unit factor. Recomputed
  // whenever the arena resizes via rescale() — instance field, not const.
  private pxPerWorld: number;

  constructor() {
    this.canvas = document.getElementById('radar') as HTMLCanvasElement;
    this.size = gameConfig.radarSizePx;
    // Setting width/height attributes (not CSS) sizes the bitmap. CSS
    // only needs positioning — the canvas is exactly `size × size` px.
    this.canvas.width = this.size;
    this.canvas.height = this.size;
    this.ctx = this.canvas.getContext('2d')!;
    this.center = this.size / 2;
    // Seed pxPerWorld from the N=2 arena (base + grace). The first
    // server-broadcast fallRadius will overwrite this via rescale() when
    // Game.ts wires the resize listener — until then the radar reads as
    // if the arena were base-sized, which is also what the scene shows.
    this.pxPerWorld = this.computePxPerWorld(
      gameConfig.arenaRadiusBase + gameConfig.fallGraceMargin,
    );
  }

  private computePxPerWorld(fallRadius: number): number {
    // fallRadius (not arenaRadius) is the outer world bound so the brief
    // edge-overshoot grace window stays visible — players can see
    // themselves tip off the edge before the respawn triggers.
    return (this.size / 2 - gameConfig.radarMarginPx) / fallRadius;
  }

  /** Update the radar's world-to-pixel scale to match a new arena size.
   *  Called by Game.ts when the server broadcasts a per-round resize. */
  rescale(newFallRadius: number): void {
    this.pxPerWorld = this.computePxPerWorld(newFallRadius);
  }

  attachRoom(room: Room<NetworkState>): void {
    this.room = room;
  }

  update(): void {
    if (!this.room?.state) return;
    const state = this.room.state;
    const mySid = this.room.sessionId;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.size, this.size);

    // Read per-round arena dimensions from network state. Fall back to the
    // N=2 base values during the brief window after join when the schema
    // exists but startRound() hasn't written the live values yet.
    const arenaRadiusWorld = state.arena?.radius || gameConfig.arenaRadiusBase;
    const homeRadiusWorld =
      state.arena?.homeRadius ||
      gameConfig.arenaRadiusBase * gameConfig.homeRadiusFraction;

    const arenaR = arenaRadiusWorld * this.pxPerWorld;
    const homeR = homeRadiusWorld * this.pxPerWorld;

    // Read arena tilt fields defensively — on the first few frames after
    // joining, the schema exists but fields may still be at defaults.
    const tiltDirX = state.arena?.tiltDirX ?? 0;
    const tiltDirZ = state.arena?.tiltDirY ?? 0;
    const tiltAngle = state.arena?.tiltAngleRad ?? 0;

    this.drawBackground(arenaR);
    this.drawTiltFill(arenaR, tiltDirX, tiltDirZ, tiltAngle);
    this.drawReferenceRing(arenaR);
    this.drawTiltIndicator(arenaR, arenaRadiusWorld, tiltDirX, tiltDirZ, tiltAngle);
    // Tilt vector draws AFTER the indicator ring but under the home/
    // items/players so data dots stay readable on top of it. The
    // vector's tip by design lands at the center of the offset
    // indicator ring — the two visuals reinforce each other.
    this.drawTiltVector(arenaRadiusWorld, tiltDirX, tiltDirZ, tiltAngle);
    this.drawHomeRing(homeR);
    this.drawItems(state);
    this.drawPlayers(state, mySid);
  }

  // ─────────── Layers ───────────

  /** Subtle dark disk so the tilt gradient reads over a consistent base
   *  and the radar has a visible footprint even at zero tilt. Alpha from
   *  config so "more transparent" is a one-line tune. */
  private drawBackground(arenaR: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = `rgba(0, 10, 15, ${gameConfig.radarBgAlpha})`;
    ctx.beginPath();
    ctx.arc(this.center, this.center, arenaR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Tilt-direction linear gradient across the arena disk: cool (uphill)
   *  → neutral → warm (downhill). Peak alpha scales with tilt magnitude
   *  so a flat arena shows almost no tint and a maxed tilt saturates
   *  (capped at radarTintAlphaMax). Clip to the disk so the gradient
   *  doesn't bleed onto the canvas corners. */
  private drawTiltFill(
    arenaR: number,
    tiltDirX: number,
    tiltDirZ: number,
    tiltAngle: number,
  ): void {
    const mag = Math.hypot(tiltDirX, tiltDirZ);
    if (mag < 1e-6) return; // no tilt → no gradient
    const dx = tiltDirX / mag;
    const dz = tiltDirZ / mag;
    const uphillX = this.center - dx * arenaR;
    const uphillY = this.center - dz * arenaR;
    const downhillX = this.center + dx * arenaR;
    const downhillY = this.center + dz * arenaR;

    const intensity = Math.min(
      1,
      tiltAngle / gameConfig.maxTiltAngleRad,
    );
    const alpha = intensity * gameConfig.radarTintAlphaMax;

    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.arc(this.center, this.center, arenaR, 0, Math.PI * 2);
    ctx.clip();

    const grad = ctx.createLinearGradient(uphillX, uphillY, downhillX, downhillY);
    grad.addColorStop(0, `rgba(60, 120, 255, ${alpha})`);
    grad.addColorStop(0.5, `rgba(0, 0, 0, 0)`);
    grad.addColorStop(1, `rgba(255, 80, 30, ${alpha})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.size, this.size);
    ctx.restore();
  }

  /** Solid "level" reference ring — matches the horizonRing metaphor. */
  private drawReferenceRing(arenaR: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = '#0f0';
    ctx.lineWidth = 1.5;
    ctx.shadowColor = '#0f0';
    ctx.shadowBlur = 4;
    ctx.beginPath();
    ctx.arc(this.center, this.center, arenaR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** Dotted "tilted rim" indicator (option A — offset circle).
   *  Shift the circle's center downhill by arenaRadius × sin(tiltAngle).
   *  At zero tilt it overlaps the reference ring → reads as a single
   *  double-line. At max tilt the dotted ring can slide up to
   *  ~arenaRadius in the downhill direction, making tilt direction +
   *  magnitude readable at a glance. */
  private drawTiltIndicator(
    arenaR: number,
    arenaRadiusWorld: number,
    tiltDirX: number,
    tiltDirZ: number,
    tiltAngle: number,
  ): void {
    const offsetWorld = arenaRadiusWorld * Math.sin(tiltAngle);
    const offsetX = tiltDirX * offsetWorld * this.pxPerWorld;
    const offsetY = tiltDirZ * offsetWorld * this.pxPerWorld;

    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = '#ccff33';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.shadowColor = '#ccff33';
    ctx.shadowBlur = 3;
    ctx.beginPath();
    ctx.arc(this.center + offsetX, this.center + offsetY, arenaR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** Dotted downhill arrow from the arena center, length scaling with
   *  tilt magnitude. Uses the SAME magnitude as the offset indicator
   *  circle (arenaRadius × sin(tiltAngle)), so the tip of the arrow
   *  lands exactly on the center of the offset ring — the two visuals
   *  form a single coherent tilt glyph. No vector drawn on a flat arena
   *  (below a tiny threshold) so the radar's center doesn't flicker
   *  with float noise. */
  private drawTiltVector(
    arenaRadiusWorld: number,
    tiltDirX: number,
    tiltDirZ: number,
    tiltAngle: number,
  ): void {
    const offsetWorld = arenaRadiusWorld * Math.sin(tiltAngle);
    const lenPx = offsetWorld * this.pxPerWorld;
    // Below ~2 pixels the arrow is visual noise — hide it. Also skips
    // the degenerate "zero direction" case when the server hasn't
    // computed a tilt direction yet (fields at default 0).
    if (lenPx < 2) return;

    const mag = Math.hypot(tiltDirX, tiltDirZ);
    if (mag < 1e-6) return;
    const ux = tiltDirX / mag;
    const uz = tiltDirZ / mag;

    const tipX = this.center + ux * lenPx;
    const tipY = this.center + uz * lenPx;

    const ctx = this.ctx;
    ctx.save();
    // Dotted shaft — same color family as the offset indicator ring so
    // they read as one glyph. Slightly thicker stroke than the ring so
    // the arrow stays legible at its shortest (low-tilt) lengths.
    ctx.strokeStyle = '#ccff33';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.shadowColor = '#ccff33';
    ctx.shadowBlur = 3;
    ctx.beginPath();
    ctx.moveTo(this.center, this.center);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    // Solid (not dotted) arrowhead at the tip. A dotted head is unreadable
    // at small sizes; keeping the head solid preserves "this is an arrow"
    // while the shaft communicates the "direction indicator" language via
    // its dashes. Perpendicular vector to the unit direction gives the
    // triangle's base endpoints.
    ctx.setLineDash([]);
    ctx.fillStyle = '#ccff33';
    const headLen = 7;
    const headWid = 4;
    const perpX = -uz;
    const perpY = ux;
    const baseX = tipX - ux * headLen;
    const baseY = tipY - uz * headLen;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(baseX + perpX * headWid, baseY + perpY * headWid);
    ctx.lineTo(baseX - perpX * headWid, baseY - perpY * headWid);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawHomeRing(homeR: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = '#00ffcc';
    ctx.lineWidth = 1;
    ctx.shadowColor = '#00ffcc';
    ctx.shadowBlur = 3;
    ctx.beginPath();
    ctx.arc(this.center, this.center, homeR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawItems(state: NetworkState): void {
    const ctx = this.ctx;
    state.items.forEach((item: NetworkItem) => {
      // Hide carried / delivered items (they're with players / off-board).
      // Respawning items fade so player can see they're "about to move."
      if (item.state !== 'idle') return;
      const x = this.center + item.x * this.pxPerWorld;
      const y = this.center + item.z * this.pxPerWorld;
      const fading = item.respawnTicks > 0;

      ctx.save();
      ctx.fillStyle = fading ? 'rgba(255, 51, 51, 0.7)' : gameConfig.itemColor;
      ctx.shadowColor = ctx.fillStyle as string;
      ctx.shadowBlur = 3;
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fill();

      // Mass label — small, tight to the dot. Skip for fading items to
      // reduce clutter when half the items are in the red lifecycle.
      if (!fading) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.font = '9px monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.mass.toFixed(1), x + 4, y);
      }
      ctx.restore();
    });
  }

  private drawPlayers(state: NetworkState, mySid: string): void {
    const ctx = this.ctx;
    state.players.forEach((player: NetworkPlayer, sid: string) => {
      // Respawning players are visually absent on the main scene; keep
      // the radar consistent — no dot while they're off the board.
      if ((player.respawnTicks ?? 0) > 0) return;
      // Spectators are parked at (0,0) until next round-start promotion.
      // Rendering them as a radar dot at arena center would mislead
      // active players into thinking someone is sitting on the home zone.
      if (player.isSpectator) return;
      const x = this.center + player.x * this.pxPerWorld;
      const y = this.center + player.z * this.pxPerWorld;

      ctx.save();
      ctx.fillStyle = player.color || '#ffffff';
      ctx.shadowColor = ctx.fillStyle as string;
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
      // Self has a bright outer ring so the player can find themselves
      // at a glance in a crowded radar.
      if (sid === mySid) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
}
