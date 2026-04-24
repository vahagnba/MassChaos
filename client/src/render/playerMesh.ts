/**
 * client/src/render/playerMesh.ts — pawn mesh dispatcher.
 *
 * Purpose:
 *   Exposes the shared `PlayerMeshHandles` interface and picks the
 *   active pawn implementation based on `gameConfig.pawnStyle`. Two
 *   impls coexist during the Day 8.5 optimization pass:
 *     - 'classic' → the Day 2 single-tire Tron wheel
 *       (client/src/render/playerMeshClassic.ts)
 *     - 'dual'    → the dual-tire cyber-wheel from prototypes/pawn.html
 *       (client/src/render/playerMeshDual.ts)
 *
 * Why a dispatcher instead of a direct import:
 *   Keeps Game.ts unchanged regardless of which pawn is active, and
 *   lets the user flip the flag to compare feel + performance without
 *   touching any render-pipeline code.
 *
 * Rolling API:
 *   Both impls return the same handle shape. Instead of exposing the
 *   internal rolling-axis mesh (which differs between the two styles),
 *   we expose a single `roll(dAngle)` method that each impl wires to
 *   its own rolling axis. Game.ts stays impl-agnostic.
 */
import { gameConfig } from '../config/gameConfig';
import { createPlayerMeshClassic } from './playerMeshClassic';
import { createPlayerMeshDual } from './playerMeshDual';
import * as THREE from 'three';

export interface PlayerMeshHandles {
  /** Root group — add to scene; set `position` and `rotation.y` per frame. */
  group: THREE.Group;
  /** Trail half-width in world units (matches the pawn's tire-track width). */
  tireTubeR: number;
  /** Advance the rolling animation by the given signed radians. */
  roll(dAngle: number): void;
}

export function createPlayerMesh(color: string): PlayerMeshHandles {
  if (gameConfig.pawnStyle === 'classic') {
    return createPlayerMeshClassic(color);
  }
  return createPlayerMeshDual(color);
}
