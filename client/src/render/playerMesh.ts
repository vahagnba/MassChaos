/**
 * client/src/render/playerMesh.ts — pawn mesh dispatcher.
 *
 * Purpose:
 *   Exposes the shared `PlayerMeshHandles` interface and picks the
 *   active pawn implementation based on `gameConfig.pawnStyle`. Three
 *   impls coexist for the side-by-side comparison:
 *     - 'classic' → the Day 2 single-tire Tron wheel
 *       (client/src/render/playerMeshClassic.ts)
 *     - 'dual'    → the dual-tire cyber-wheel from prototypes/pawn.html
 *       (client/src/render/playerMeshDual.ts)
 *     - 'v2'      → the Tron monowheel from prototypes/pawn_V2.html
 *       (client/src/render/playerMeshV2.ts)
 *
 * Why a dispatcher instead of a direct import:
 *   Keeps Game.ts unchanged regardless of which pawn is active, and
 *   lets the user flip the flag to compare feel + performance without
 *   touching any render-pipeline code.
 *
 * Rolling API:
 *   All impls return the same handle shape. Instead of exposing the
 *   internal rolling-axis mesh (which differs between the styles), we
 *   expose a single `roll(dAngle)` method that each impl wires to its
 *   own rolling axis. Game.ts stays impl-agnostic.
 */
import { gameConfig } from '../config/gameConfig';
import { createPlayerMeshClassic } from './playerMeshClassic';
import { createPlayerMeshDual } from './playerMeshDual';
import { createPlayerMeshV2 } from './playerMeshV2';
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
  switch (gameConfig.pawnStyle) {
    case 'classic':
      return createPlayerMeshClassic(color);
    case 'v2':
      return createPlayerMeshV2(color);
    case 'dual':
    default:
      return createPlayerMeshDual(color);
  }
}
