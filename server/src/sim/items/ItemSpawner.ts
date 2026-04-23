/**
 * server/src/sim/items/ItemSpawner.ts — Zone-based balanced item placement.
 *
 * Purpose:
 *   Generate the starting item layout for a round. Implements the algorithm
 *   in SCAFFOLD_SPEC_CLAUDE §10: the arena is divided into N concentric
 *   zones (N = itemMasses.length), zone W holds items of mass itemMasses[W],
 *   and within each zone `playerCount` items are placed at equal angular
 *   spacing so the zone's net torque is exactly zero.
 *
 * Why this lives here (pure):
 *   Same pattern as ArenaSim.ts / PlayerMovement.ts. No Colyseus, no THREE,
 *   no MapSchema. Takes primitives in, returns plain ItemState objects out.
 *   GameRoom.ts is the only module that bridges these into network schema.
 *
 * Balance derivation:
 *   N items at radius R, same mass M, angles θₖ = β + k·(2π/N) for k=0..N-1.
 *   Torque = M·R · Σₖ (cos θₖ, sin θₖ). The sum is zero for any N ≥ 2
 *   (roots-of-unity identity). Our player range is 2–6, so per-zone
 *   balance is mathematically exact — no odd-count special case needed.
 *
 *   Each zone gets its own random β so different-mass items don't line up
 *   radially (which would read as "rays" across the arena).
 *
 * Obstacle hook (future):
 *   When fall-through holes land (see SCAFFOLD_SPEC §10a), β selection
 *   becomes rejection sampling: pick β, reject if any of the N resulting
 *   slots overlap a hole, retry. The current interface already takes an
 *   AngleSource — replace that with a "valid-β picker" at that point.
 *
 * Determinism:
 *   `randomAngle` is injected so tests can pass a seeded PRNG. Production
 *   uses Math.random via the default argument.
 */
import type { ItemState } from 'shared/types';

export interface SpawnConfig {
  /** How many items to place per weight class (per zone). In production
   *  this equals playerCount; the caller is free to override. The spawner
   *  itself is player-agnostic — it just packs N items per zone. Values
   *  < 2 are valid but not torque-balanceable (single item has no partner
   *  to cancel against); the caller should floor this for dev scenarios. */
  itemsPerZone: number;
  itemMasses: readonly number[];
  arenaRadius: number;
  homeRadius: number;
  /** Visual + pickup radius for items. Today a flat constant from config;
   *  later can scale with mass. Stored on ItemState so downstream collision
   *  logic doesn't re-derive it. */
  itemRadius: number;
}

export type AngleSource = () => number;
const defaultAngleSource: AngleSource = () => Math.random() * Math.PI * 2;

/**
 * Generate `itemMasses.length × itemsPerZone` items with zone-balanced
 * placement. Returns plain ItemState[]; caller writes them into its
 * replicated structure.
 *
 * Returns empty array if `itemsPerZone <= 0` or `itemMasses` is empty.
 */
export function spawnItems(
  config: SpawnConfig,
  randomAngle: AngleSource = defaultAngleSource,
): ItemState[] {
  const { itemsPerZone, itemMasses, arenaRadius, homeRadius, itemRadius } = config;
  if (itemsPerZone <= 0 || itemMasses.length === 0) return [];

  const N = itemMasses.length;
  const playable = arenaRadius - homeRadius;
  const items: ItemState[] = [];

  for (let W = 0; W < N; W++) {
    const mass = itemMasses[W];
    // Midpoint of the zone's inner/outer radii. All items in a zone share
    // this radius so equal-angle placement gives exact torque cancellation.
    const zoneRadius = homeRadius + playable * ((W + 0.5) / N);

    // Fresh β per zone — avoids radial alignment of different-mass items.
    const beta = randomAngle();
    const step = (2 * Math.PI) / itemsPerZone;

    for (let k = 0; k < itemsPerZone; k++) {
      const theta = beta + k * step;
      const x = Math.cos(theta) * zoneRadius;
      const z = Math.sin(theta) * zoneRadius;
      items.push({
        id: `item-${W}-${k}`,
        position: { x, y: z },
        mass,
        radius: itemRadius,
        zoneIndex: W,
        state: 'idle',
        carrierPlayerId: null,
        spawnPosition: { x, y: z },
      });
    }
  }

  return items;
}
