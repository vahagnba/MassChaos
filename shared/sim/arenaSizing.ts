/**
 * shared/sim/arenaSizing.ts — Per-round arena dimension calculator.
 *
 * Pure function from playerCount → arena dimensions. Server calls this at
 * startRound() to compute the new dimensions; result is written into the
 * replicated ArenaSchema so clients can read it from network state.
 *
 * Three modes are implemented behind a dispatcher (`arenaRadiusMode` in
 * config). A/B them in real play before picking — config-only, no runtime
 * hotkey.
 *
 * Floor at N=2: solo dev play (N=1) plays a 2-player-sized arena. Mirrors
 * the existing Math.max(playerCount, 2) in itemsPerZone.
 *
 * Scale invariance: the same RELATIVE state (player at fraction X of R,
 * carrying mass M, others at home) produces the same tilt in radians at any
 * arena size, because tiltSaturationTorque also scales linearly with R.
 * Verified by tests/unit/arenaScaleInvariance.test.ts.
 *
 * Pure module: no THREE / Colyseus / network imports. Both client and
 * server can call it (e.g. for client-side preview, or in unit tests).
 */

/** Minimum config surface this module needs. Mirrors the relevant subset of
 *  GameConfig — accepting a narrow type keeps the signature self-documenting
 *  and avoids forcing callers to drag the entire gameConfig through. */
export interface ArenaSizingConfig {
  arenaRadiusBase: number;
  arenaRadiusMode: 'sqrt' | 'linear' | 'additive';
  arenaRadiusLinearPerPlayer: number;
  homeRadiusFraction: number;
  tiltSaturationK: number;
  playerCountDramatism: number;
  fallGraceMargin: number;
}

/** All four per-round dimensions plus the effective player count used.
 *  Effective N is exposed for the debug overlay so the user can see the
 *  N=2 floor kicking in during solo play. */
export interface ArenaDimensions {
  arenaRadius: number;
  homeRadius: number;
  fallRadius: number;
  tiltSaturationTorque: number;
  effectivePlayerCount: number;
}

export function computeArenaDimensions(
  playerCount: number,
  cfg: ArenaSizingConfig,
): ArenaDimensions {
  // Floor at N=2 — see top-of-file note.
  const N = Math.max(playerCount, 2);
  const R = computeArenaRadius(N, cfg);
  return {
    arenaRadius: R,
    homeRadius: R * cfg.homeRadiusFraction,
    fallRadius: R + cfg.fallGraceMargin,
    // K × R keeps physics scale-invariant. (1 + (N-2)·dramatism) is an
    // optional per-player stability bonus; defaults to 0 (no effect).
    tiltSaturationTorque:
      cfg.tiltSaturationK * R * (1 + (N - 2) * cfg.playerCountDramatism),
    effectivePlayerCount: N,
  };
}

function computeArenaRadius(N: number, cfg: ArenaSizingConfig): number {
  switch (cfg.arenaRadiusMode) {
    case 'sqrt':
      // Constant player density per area. Gentle growth.
      return cfg.arenaRadiusBase * Math.sqrt(N / 2);
    case 'linear':
      // Constant density per circumference. Aggressive growth.
      return cfg.arenaRadiusBase * (N / 2);
    case 'additive':
      // R = base + perPlayer × max(N − 2, 0). Easiest to tune.
      return (
        cfg.arenaRadiusBase +
        cfg.arenaRadiusLinearPerPlayer * Math.max(N - 2, 0)
      );
  }
}
