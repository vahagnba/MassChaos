/**
 * client/src/render/OrbitCamera.ts — Chase camera with yaw orbit + scroll zoom.
 *
 * Purpose:
 *   Own a THREE.PerspectiveCamera and place it on a sphere around the
 *   follow target each frame. Yaw is driven by right-mouse drag (read
 *   from input/mouse), distance by scroll wheel. Pitch is fixed at
 *   `cameraAngle` from config.
 *
 * Contains:
 *   - `OrbitCamera` class with `camera` (public), `update(pos, dt)`, and
 *     `getYawRad()` for debug.
 *   - Target-vs-current smoothing for yaw and distance (lerp by
 *     `cameraDamping`).
 *
 * Interaction with input:
 *   In camera-relative movement mode (default), Game.ts reads `getYawRad()`
 *   each frame and passes `-yaw` into the movement integrator so W tracks
 *   camera forward. OrbitCamera itself stays purely presentational — it
 *   does not look at keyboard state. The M hotkey flips the mode by
 *   changing what Game.ts passes, not anything here.
 *
 * Config consumed:
 *   cameraAngle (pitch, deg), cameraDistance (initial),
 *   cameraMinDistance / cameraMaxDistance (zoom clamp),
 *   cameraOrbitSensitivity, cameraZoomSensitivity (input scaling),
 *   cameraDamping (smoothing lerp factor).
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';
import { consumeYawDelta, consumeZoomDelta } from '../input/mouse';
import type { Vec2 } from 'shared/types';

// Pixel-to-radian scale for orbit drag: at sensitivity=0.3, ~300px of
// drag ≈ 0.9 rad (~50°). Tuned by feel; keeps cameraOrbitSensitivity in
// a human-readable range (fractions around 1.0).
const ORBIT_PX_TO_RAD = 0.01;
// Wheel-to-units scale for zoom: at sensitivity=0.5, 100px of wheel
// delta = 0.5 world units closer/farther.
const ZOOM_PX_TO_UNITS = 0.01;

export class OrbitCamera {
  readonly camera: THREE.PerspectiveCamera;

  private targetYaw = 0;
  private currentYaw = 0;
  private targetDistance: number;
  private currentDistance: number;
  private readonly pitchRad: number;

  // Zoom limits become per-instance state because the arena can resize at
  // round start. Static cameraDistance / cameraMinDistance / cameraMaxDistance
  // values in config are treated as calibrated for arenaRadiusBase (N=2);
  // rescale() scales them proportionally to the new R.
  private minDistance: number;
  private maxDistance: number;
  private lastArenaRadius: number;

  constructor() {
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      200,
    );

    // Pitch is fixed. cameraAngle is degrees above the arena plane.
    this.pitchRad = (gameConfig.cameraAngle * Math.PI) / 180;

    // Seed zoom range from config (calibrated against arenaRadiusBase).
    this.minDistance = gameConfig.cameraMinDistance;
    this.maxDistance = gameConfig.cameraMaxDistance;
    this.lastArenaRadius = gameConfig.arenaRadiusBase;

    // Clamp the initial distance into [min, max]. See "Known quirk" above.
    const d = clamp(gameConfig.cameraDistance, this.minDistance, this.maxDistance);
    this.targetDistance = d;
    this.currentDistance = d;

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    });
  }

  /** Scale zoom range and current distance to a new arena size. Called by
   *  Game.ts when the server broadcasts a per-round resize. Preserves the
   *  player's framing (same fraction-of-arena visible) instead of snapping
   *  back to default zoom. */
  rescale(newArenaRadius: number): void {
    if (newArenaRadius <= 0) return;
    const ratio = newArenaRadius / this.lastArenaRadius;
    this.minDistance *= ratio;
    this.maxDistance *= ratio;
    this.targetDistance *= ratio;
    this.currentDistance *= ratio;
    this.lastArenaRadius = newArenaRadius;
  }

  /**
   * Advance the camera one frame.
   * @param playerPos  Sim-space position (x = world X, y = world Z).
   * @param _dt        Frame delta. Unused today — damping is frame-lerp,
   *                   not time-correct (see follow-ups).
   */
  update(playerPos: Vec2, _dt: number): void {
    // Input → targets. Sensitivity + a small constant converts pixel-space
    // mouse units to radians / world units. See the constants above.
    this.targetYaw += consumeYawDelta() * gameConfig.cameraOrbitSensitivity * ORBIT_PX_TO_RAD;
    this.targetDistance = clamp(
      this.targetDistance + consumeZoomDelta() * gameConfig.cameraZoomSensitivity * ZOOM_PX_TO_UNITS,
      this.minDistance,
      this.maxDistance,
    );

    // Lerp current toward target. cameraDamping is "fraction of the gap
    // closed per frame" — smaller = sloppier/slower, larger = snappier.
    this.currentYaw += (this.targetYaw - this.currentYaw) * gameConfig.cameraDamping;
    this.currentDistance += (this.targetDistance - this.currentDistance) * gameConfig.cameraDamping;

    // Orbit placement:
    //   horiz = distance projected onto arena plane
    //   vert  = distance projected up
    //   yaw rotates the horizontal component around the player.
    const horiz = this.currentDistance * Math.cos(this.pitchRad);
    const vert = this.currentDistance * Math.sin(this.pitchRad);

    // Screen-left shift. The HUD radar sits bottom-left, so shifting the
    // lookAt target (and camera position by the same delta) in the
    // camera's world-space "left" direction translates the whole rendered
    // view right on screen — the arena visually recenters in the free
    // space to the right of the radar.
    //
    // Camera-forward (horizontal) = (-sin yaw, -cos yaw). Taking its
    // perpendicular in world XZ gives right = (cos yaw, -sin yaw), and
    // left = (-cos yaw, sin yaw). Multiplying by the config offset
    // produces a fixed-magnitude world-space translation that rotates
    // with the camera yaw — always "screen left," never wobbling as the
    // player orbits the camera.
    //
    // Shifting BOTH the camera position and the lookAt target by the
    // same vector preserves the relative geometry (same forward, same
    // framing), only the world-space origin of the pair moves.
    const offset = gameConfig.cameraLookOffsetWorld;
    const leftX = -Math.cos(this.currentYaw) * offset;
    const leftZ = Math.sin(this.currentYaw) * offset;

    this.camera.position.set(
      playerPos.x + horiz * Math.sin(this.currentYaw) + leftX,
      vert,
      playerPos.y + horiz * Math.cos(this.currentYaw) + leftZ,
    );
    // Look slightly above the floor so the pawn sits in the middle of the
    // frame rather than at the bottom edge. Same leftX/leftZ offset as
    // the position — see note above.
    this.camera.lookAt(playerPos.x + leftX, 0.5, playerPos.y + leftZ);
  }

  /** Current (smoothed) yaw in radians — for the debug overlay. */
  getYawRad(): number {
    return this.currentYaw;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
