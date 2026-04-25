 Dynamic Arena Sizing — Implementation Plan

  ▎ How to use this document: This is a self-contained brief. A future Claude Code session can read this plan + CLAUDE.md + TASKS_CLAUDE.md and implement the feature without needing the discussion thread that
  ▎ produced it. Read all sections in order before writing any code.

  ---
  1. Goal

  Make the arena resize itself at every round start based on how many players are in the room, so a 6-player game has a bigger arena than a 2-player game. The dimensions for a round are computed once at
  startRound() and frozen for the duration of that round; mid-round joins/leaves do not resize.

  Three things scale with the round's player count:
  - arenaRadius — bigger arenas for more players
  - homeRadius — keeps a constant fraction of the arena (so home doesn't get crowded)
  - tiltSaturationTorque — keeps the tilt physics feel scale-invariant

  Plus secondary consequences: camera limits, radar scale, all arena visuals (cylinder, rings, edge grid, etc.), and debug gizmo dimensions all need to follow the new radius.

  ---
  2. How the change should feel

  The user has explicitly stated: the game must feel the same as today. Specifically:

  - A player at the rim of the arena, carrying the same items, with the same number of other players at home, produces the same tilt in radians at any arena size. This is "scale invariance."
  - The "more players → harder to tip" effect should emerge naturally from existing physics (home zone is mass-neutral, randomly spread players' torques cancel). It should NOT come from a hardcoded playerCount
   factor.
  - Bigger arenas should feel like "more space to maneuver," not like "different physics."
  - The transition between rounds should be visually smooth — a clean reset, not a jarring rebuild.
  - Solo dev play should feel identical to today (uses 2-player dimensions).

  Calibration note: the user is also raising R_base from 14.4 to 18.0 because the current arena feels small. This is independent of dynamic sizing — it's a one-time tuning bump. Today's tiltSaturationTorque =
  40 was calibrated for R=14.4; with R=18 and the new scale-invariant formula, saturation will rebase automatically.

  ---
  3. Agreed formulas (from prior discussion)

  N_eff               = max(playerCount, 2)               // floor — solo plays a 2-player arena
  arenaRadius         = arenaRadiusFn(N_eff)              // dispatcher — picks one of three functions
  homeRadius          = arenaRadius × homeRadiusFraction  // ≈ 0.208, keeps home/playable ratio constant
  fallRadius          = arenaRadius + FALL_GRACE_MARGIN   // already derived
  tiltSaturationTorque = K × arenaRadius × (1 + (N_eff − 2) × playerCountDramatism)

  Calibration constants (preserve today's feel at the new R_base = 18):
  - R_base = 18.0 (new — was 14.4; user is bumping this regardless of dynamic sizing)
  - homeRadiusFraction = 3.0 / 14.4 ≈ 0.2083 (keeps today's home-to-arena ratio)
  - K = 40 / 14.4 ≈ 2.78 (today's saturation 40 divided by today's R 14.4; preserves the ratio)
  - playerCountDramatism = 0 (no per-player stability bonus by default)

  At launch with R_base = 18 and N=2:
  - arenaRadius = 18
  - homeRadius ≈ 3.75
  - tiltSaturationTorque = 2.78 × 18 ≈ 50 (was 40 at R=14.4 — proportional scale-up matches the bigger arena)

  Three radius functions (A/B test in real play, switched via config)

  sqrt:     R = R_base × √(N_eff / 2)        // constant player density per area
  linear:   R = R_base × (N_eff / 2)          // constant density per circumference
  additive: R = R_base + perPlayer × max(N_eff − 2, 0)

  With R_base = 18 and perPlayer = 3.0, the worked-out radii:

  ┌─────┬──────┬────────┬──────────┐
  │  N  │ sqrt │ linear │ additive │
  ├─────┼──────┼────────┼──────────┤
  │ 1   │ 18.0 │ 18.0   │ 18.0     │
  ├─────┼──────┼────────┼──────────┤
  │ 2   │ 18.0 │ 18.0   │ 18.0     │
  ├─────┼──────┼────────┼──────────┤
  │ 3   │ 22.0 │ 27.0   │ 21.0     │
  ├─────┼──────┼────────┼──────────┤
  │ 4   │ 25.5 │ 36.0   │ 24.0     │
  ├─────┼──────┼────────┼──────────┤
  │ 5   │ 28.5 │ 45.0   │ 27.0     │
  ├─────┼──────┼────────┼──────────┤
  │ 6   │ 31.2 │ 54.0   │ 30.0     │
  └─────┴──────┴────────┴──────────┘

  linear mode at N=6 gives R=54, which is huge. No cap for now — the user wants to feel each mode in real play before deciding.

  ---
  4. New config keys (add to shared/config/index.ts)

  // ───── Dynamic arena sizing ─────
  // Base arena radius — what R is at N=2. Bumped from 14.4 → 18.0 because
  // 14.4 felt small in playtests. Today's `tiltSaturationTorque` (40) was
  // calibrated against 14.4; with the new scale-invariant formula
  // (K × R × (...)), saturation auto-rebases to ~50 at R=18.
  arenaRadiusBase: 18.0,

  // Selects which sizing function to use at startRound(). User wants to
  // A/B all three in real play before picking. Change in config and
  // restart the server to switch — no runtime hotkey.
  //   'sqrt'     — constant player density per area    (gentle growth)
  //   'linear'   — constant density per circumference  (aggressive growth)
  //   'additive' — R = base + C × (N − 2)              (smooth, easy to tune)
  arenaRadiusMode: 'sqrt' as 'sqrt' | 'linear' | 'additive',

  // For 'additive' mode only: world units added per player above N=2.
  arenaRadiusLinearPerPlayer: 3.0,

  // Home zone as fraction of arena radius. Keeps the home/playable ratio
  // constant across arena sizes — otherwise a small fixed home in a big
  // arena reads as cramped. 3.0/14.4 = 0.2083 is today's pre-bump ratio.
  homeRadiusFraction: 3.0 / 14.4,

  // Saturation torque coefficient. tiltSaturationTorque = K × R × (...).
  // 40/14.4 ≈ 2.78 preserves today's calibration at the old R=14.4 and
  // scales linearly to ~50 at the new R=18.
  tiltSaturationK: 40 / 14.4,

  // Per-player stability bonus. 0 = no effect (default). Raise slightly
  // (e.g. 0.05–0.15) if 6-player rounds feel too unstable. Adds a
  // (1 + (N−2) × dramatism) factor to tiltSaturationTorque, making big
  // games progressively harder to tip.
  playerCountDramatism: 0,

  Remove from config (becomes derived per-round):
  - The literal arenaRadius: ARENA_RADIUS — keep arenaRadiusBase instead. Rename or comment-out the static ARENA_RADIUS const at the top of the file.
  - homeRadius: 3.0 — becomes arenaRadius × homeRadiusFraction per round.
  - tiltSaturationTorque: 40 — becomes K × R × (1 + ...) per round.
  - fallRadius — already derived; update its formula to use the per-round arena radius.

  Backwards-compat for code that hasn't been migrated yet: keep gameConfig.arenaRadius, gameConfig.homeRadius, gameConfig.fallRadius, gameConfig.tiltSaturationTorque populated with the N=2 default values
  (R_base, R_base × homeRadiusFraction, etc.) so any consumer that hasn't been updated to read from network state still works at the default. After every consumer is migrated, these can be removed.

  ---
  5. New module: shared/sim/arenaSizing.ts

  A new pure module containing the three sizing functions and a dispatcher. Lives in shared/ so client and server can both call it (e.g. for client-side preview, or to verify scale invariance in a test).

  /**
   * shared/sim/arenaSizing.ts — Per-round arena dimension calculator.
   *
   * Pure function from playerCount → arena dimensions. Server calls this
   * at startRound() to compute the new dimensions; result is written into
   * the replicated ArenaSchema so clients can read it from network state.
   *
   * Three modes are implemented behind a dispatcher (arenaRadiusMode in
   * config). User wants to A/B them in real play before picking.
   *
   * Floor at N=2: solo dev play (N=1) plays a 2-player-sized arena.
   * Mirrors the existing Math.max(playerCount, 2) in itemsPerZone.
   *
   * Scale invariance: the same RELATIVE state (player at fraction X of R,
   * carrying mass M, others at home) produces the same tilt in radians at
   * any arena size, because tiltSaturationTorque also scales with R.
   */

  export interface ArenaSizingConfig {
    arenaRadiusBase: number;
    arenaRadiusMode: 'sqrt' | 'linear' | 'additive';
    arenaRadiusLinearPerPlayer: number;
    homeRadiusFraction: number;
    tiltSaturationK: number;
    playerCountDramatism: number;
    fallGraceMargin: number; // exposed because fallRadius derives from R
  }

  export interface ArenaDimensions {
    arenaRadius: number;
    homeRadius: number;
    fallRadius: number;
    tiltSaturationTorque: number;
    effectivePlayerCount: number; // for debug overlay
  }

  export function computeArenaDimensions(
    playerCount: number,
    cfg: ArenaSizingConfig,
  ): ArenaDimensions {
    const N = Math.max(playerCount, 2);
    const R = computeArenaRadius(N, cfg);
    return {
      arenaRadius: R,
      homeRadius: R * cfg.homeRadiusFraction,
      fallRadius: R + cfg.fallGraceMargin,
      tiltSaturationTorque:
        cfg.tiltSaturationK * R * (1 + (N - 2) * cfg.playerCountDramatism),
      effectivePlayerCount: N,
    };
  }

  function computeArenaRadius(N: number, cfg: ArenaSizingConfig): number {
    switch (cfg.arenaRadiusMode) {
      case 'sqrt':     return cfg.arenaRadiusBase * Math.sqrt(N / 2);
      case 'linear':   return cfg.arenaRadiusBase * (N / 2);
      case 'additive': return cfg.arenaRadiusBase + cfg.arenaRadiusLinearPerPlayer * Math.max(N - 2, 0);
    }
  }

  Also expose FALL_GRACE_MARGIN as a config key (currently a top-of-file const in shared/config/index.ts:37) so it can be passed into this function cleanly.

  ---
  6. Server changes

  6.1 Extend ArenaSchema (in server/src/rooms/GameRoom.ts:129-146)

  Add four float32 fields. Clients read these at runtime instead of reading static config.

  class ArenaSchema extends Schema {
    // ... existing fields (tiltDirX, tiltDirY, tiltAngleRad, etc.) ...
    radius: number = 0;
    homeRadius: number = 0;
    fallRadius: number = 0;
    tiltSaturationTorque: number = 0;
  }
  defineTypes(ArenaSchema, {
    // ... existing entries ...
    radius: 'float32',
    homeRadius: 'float32',
    fallRadius: 'float32',
    tiltSaturationTorque: 'float32',
  });

  Important: because of the Colyseus default-sync quirk in your memory, server must write these fields explicitly even if they happen to match the default — otherwise late-joining clients won't see them. Write
   them at every startRound() regardless of whether they changed.

  6.2 Migrate GameRoom's arenaSim initialization

  GameRoom.onCreate currently calls createArenaState(gameConfig.arenaRadius, ...) once at room creation. Change to:

  - At onCreate: create arenaSim with arenaRadiusBase defaults (room exists before first round, needs valid state).
  - At every startRound():
      1. Zero arenaSim.tiltDirection, tiltAngleRad, angularVelocity, totalTorque explicitly.
      2. Recompute dimensions via computeArenaDimensions(this.playerCount, sizingConfig).
      3. Mutate arenaSim.radius / homeRadius / fallRadius / tiltSaturationTorque in place.
      4. Write all four to state.arena (radius, homeRadius, fallRadius, tiltSaturationTorque).
    Round always begins with a flat arena at the new dimensions — invariant, no surprises.

  6.3 Update server consumers to read from arenaSim, not gameConfig

  Every place that reads gameConfig.arenaRadius / gameConfig.homeRadius / gameConfig.fallRadius / gameConfig.tiltSaturationTorque on the server should read from this.arenaSim (or pass it down):

  ┌────────────────────────────────────────┬──────────────┬────────────────────────┬───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
  │                  File                  │    Lines     │     What it reads      │                                                       Migration                                                       │
  ├────────────────────────────────────────┼──────────────┼────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
  │ GameRoom.onMessage('pos')              │ 228          │ fallRadius             │ this.arenaSim.fallRadius                                                                                              │
  ├────────────────────────────────────────┼──────────────┼────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
  │ GameRoom.startRound                    │ 320-322      │ arenaRadius,           │ pass per-round dims to spawnItems                                                                                     │
  │                                        │              │ homeRadius             │                                                                                                                       │
  ├────────────────────────────────────────┼──────────────┼────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
  │ GameRoom.dropPlayerItems               │ 515, 540,    │ arenaRadius            │ this.arenaSim.radius                                                                                                  │
  │                                        │ 581          │                        │                                                                                                                       │
  ├────────────────────────────────────────┼──────────────┼────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
  │ GameRoom.processDeliveries             │ 643          │ homeRadius             │ this.arenaSim.homeRadius                                                                                              │
  ├────────────────────────────────────────┼──────────────┼────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
  │ GameRoom.update (calls                 │ 421          │ gameConfig (whole)     │ pass { ...gameConfig, homeRadius: this.arenaSim.homeRadius, tiltSaturationTorque: this.arenaSim.tiltSaturationTorque  │
  │ updateArenaTilt)                       │              │                        │ }                                                                                                                     │
  ├────────────────────────────────────────┼──────────────┼────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
  │ PlayerLifecycle.processFalls           │ 93           │ cfg.fallRadius         │ server passes arenaSim.fallRadius (extend the function signature or pass a narrowed config)                           │
  └────────────────────────────────────────┴──────────────┴────────────────────────┴───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

  The pattern is: arenaSim is the server's source of truth for per-round dimensions; static config is only read for things that don't change per round.

  6.4 No changes needed in ArenaSim.ts or ItemSpawner.ts

  Both already take config as parameters. They'll work with the new per-round values automatically.

  ---
  7. Client changes

  The hard part. The client builds geometry once at construction time using gameConfig.arenaRadius. We need to (a) source dimensions from state.arena instead of config, and (b) rebuild geometry when the
  dimensions change.

  7.1 Add a RadiusSubscriber mechanism

  In client/src/game/Game.ts, after attachRoom, listen for changes to arena.radius:

  this.room.state.arena.listen('radius', (newRadius: number) => {
    if (newRadius <= 0) return; // ignore initial 0 default
    if (Math.abs(newRadius - this.currentArenaRadius) < 1e-3) return; // no-op
    this.currentArenaRadius = newRadius;
    this.onArenaResize(newRadius, this.room!.state.arena.homeRadius);
  });

  onArenaResize(R, homeR) calls into:
  - sceneRebuilder.rebuild(R, homeR) — rebuilds arena geometry (see 7.2)
  - orbitCamera.rescale(R) — updates min/max distance + currentDistance proportionally (see 7.3)
  - radar.rescale(R + FALL_GRACE_MARGIN) — updates pxPerWorld (see 7.4)
  - arenaVectorsDebug.rescale(R) — updates instance-field arrow lengths (see 7.5)

  Edge case: arena.radius is 0 (Colyseus default) until the first startRound() writes it. The initial scene build uses gameConfig.arenaRadiusBase (the N=2 default) and the listen callback ignores the 0
  default. First real round resizes from base → actual.

  7.2 Refactor createScene.ts into a class with rebuild(R, homeR)

  Currently createScene() is a one-shot factory. Change it to an ArenaScene class:

  class ArenaScene {
    scene: THREE.Scene;
    arenaGroup: THREE.Group;
    arenaMesh: THREE.Mesh;          // updated by rebuild
    homeZoneMesh: THREE.Mesh;       // updated by rebuild
    // ... internal handles for: reflector, homeDecal, zoneRings, radialLines, edgeRing, edgeGrid, horizonRing
    // ... noReflect array (rebuilt with the rings)

    build(R: number, homeR: number): void; // builds all radius-dependent meshes
    rebuild(R: number, homeR: number): void; // dispose old, build new
    dispose(): void;                          // for room disconnect
  }

  The full list of meshes that must be rebuilt is in section 4 of dynamic_arena_radius.md. Critically, dispose old geometry and materials before rebuilding (mesh.geometry.dispose(), (mesh.material as
  THREE.Material).dispose(), and for the Reflector: dispose its render target via the Reflector's own teardown method) — otherwise GPU memory leaks per resize.

  Reflector special case: the Reflector overrides its own onBeforeRender (createScene.ts:331-337). After rebuild, the new Reflector instance needs the same onBeforeRender wrap with the new noReflect array.

  Edge grid texture: the canvas-generated texture itself doesn't depend on radius — only its .repeat.set(repeatX, repeatY) does. Reuse the texture across rebuilds; only update repeats and recreate the cylinder
   geometry.

  7.3 Update OrbitCamera

  Add a rescale(R) method:

  rescale(newRadius: number): void {
    // Scale current and target distance proportionally so framing stays
    // consistent (player keeps roughly the same fraction-of-arena visible
    // after a resize, instead of jumping to default zoom).
    const ratio = newRadius / this.lastArenaRadius;
    this.currentDistance *= ratio;
    this.targetDistance *= ratio;
    // Also scale min/max so zoom limits track the new arena size.
    this.minDistance *= ratio;  // (these become instance fields, not config reads)
    this.maxDistance *= ratio;
    this.lastArenaRadius = newRadius;
  }

  Initial values: at construction, seed min/max from config but tag them as "based on R_base." The first rescale() call adjusts them.

  User confirmed: scale current zoom proportionally to preserve framing, AND on round restart also reset to default — these two are compatible if you reset to cameraDistance × ratio and let proportional
  scaling handle the rest.

  7.4 Update Radar

  Add a rescale(newFallRadius) method that recomputes pxPerWorld:

  rescale(newFallRadius: number): void {
    this.pxPerWorld = (this.size / 2 - gameConfig.radarMarginPx) / newFallRadius;
  }

  The per-frame draws (radar.ts:79-80) read live gameConfig.arenaRadius / gameConfig.homeRadius. Migrate these to read from state.arena.radius and state.arena.homeRadius with ?? gameConfig.arenaRadiusBase
  fallback for the pre-first-round state.

  The tilt-related calls (radar.ts:184, 213) also reference gameConfig.arenaRadius — same migration.

  7.5 Update arenaVectors.ts — the module-level constant trap

  client/src/debug/arenaVectors.ts:41-44 has:

  const TILT_ARROW_MAX_LEN = gameConfig.arenaRadius * 0.8;
  const TORQUE_ARROW_MAX_LEN = gameConfig.arenaRadius * 0.6;

  These are captured at import time and won't track resizes. Move them to instance fields:

  private tiltArrowMaxLen: number;
  private torqueArrowMaxLen: number;

  constructor() {
    // ... existing setup ...
    this.tiltArrowMaxLen = gameConfig.arenaRadiusBase * 0.8;
    this.torqueArrowMaxLen = gameConfig.arenaRadiusBase * 0.6;
  }

  rescale(newRadius: number): void {
    this.tiltArrowMaxLen = newRadius * 0.8;
    this.torqueArrowMaxLen = newRadius * 0.6;
  }

  And update update() to use instance fields instead of the module consts.

  This is the easiest bug to miss because every other client consumer reads gameConfig lazily. Calling out explicitly.

  7.6 Migrate other client consumers

  These read gameConfig.arenaRadius etc. at frame-time today. Migrate to read from state.arena.radius etc. (with ?? gameConfig.arenaRadiusBase fallback for pre-first-round):

  - client/src/render/trail.ts:154-155 — r > gameConfig.arenaRadius clamp. Migrate to state.arena.radius. Trail is owned by Game.ts, which has access to the room.
  - Anywhere else that pops up under grep for gameConfig.arenaRadius or gameConfig.homeRadius or gameConfig.fallRadius.

  ---
  8. Initial pre-round rendering

  User confirmed: initial scene built with gameConfig.arenaRadiusBase. First startRound() may rebuild it to a different size if playerCount > 2.

  In practice: room starts in waiting. Client connects, scene is built at R=18. First player joins, playerCount=1, startRound() fires with N_eff=2, dimensions computed → R=18, homeRadius=3.75, etc. Server
  writes to state.arena. Client listen('radius') callback fires with R=18 → no-op (matches current). Second player joins later → still mid-round, no resize. Round ends, third player joined → next startRound()
  fires with N_eff=3, R changes per the active mode → client rebuilds.

  ---
  9. Mid-round join / leave behavior

  User confirmed: "Mid round leave/join does not change radius. Radius changes on round start based on number of players."

  - Players joining mid-round play at the current dimensions. Color is assigned (existing logic playerCount % teamColors.length still works).
  - Players leaving mid-round are removed from the players map (existing logic). Their items (if carrying) are dropped — TBD by the user; she said "we'll handle later" and mentioned options:
  timeout-then-remove, allow reconnect, or make idle (mass=0). OUT OF SCOPE for this task. Today's behavior: player removed immediately, carried items orphaned. Leave as-is for this task.
  - Solo warmup: user wants a 1-player room to start a round (countdown → playing) and play, then restart the round (countdown → playing) when a 2nd player joins. Today's behavior already kinda does this —
  minPlayersToStart=1, round runs, when a player joins mid-round nothing special happens. TODO (separate task): add a "restart round on first additional joiner during solo play" behavior. OUT OF SCOPE for this
   task — flag as a follow-up.

  ---
  10. Config-only mode switching

  User confirmed: no runtime hotkey for arenaRadiusMode. Change in shared/config/index.ts, restart the server, rejoin. This is fine for A/B testing; if it becomes a pain we add a hotkey later.

  ---
  11. Verification — scale invariance test harness

  User confirmed: add a test harness.

  Two-pronged approach:

  11.1 Unit test: shared/sim/arenaSizing.test.ts

  A small Vitest (or Jest, whichever the repo uses — check package.json) test that asserts:

  1. Floor: computeArenaDimensions(1, ...) gives same result as computeArenaDimensions(2, ...).
  2. homeRadius ratio: homeRadius / arenaRadius === homeRadiusFraction for all N.
  3. fallRadius derivation: fallRadius - arenaRadius === fallGraceMargin for all N.
  4. Each radius mode produces expected values for N=2..6 (use the worked-out tables in section 3 as expected values).
  5. tiltSaturationTorque scales linearly with R (with playerCountDramatism=0): doubling R doubles saturation.
  6. playerCountDramatism effect: with dramatism=0.1, N=6 produces 1 + 4×0.1 = 1.4× the saturation of dramatism=0 at the same R.

  11.2 Scale-invariance test: shared/sim/arenaScaleInvariance.test.ts

  The critical test. Asserts that the tilt physics produces identical tilt angles for "the same relative state" at different arena sizes:

  test('player at rim with same payload produces same tilt at any arena size', () => {
    const dim2 = computeArenaDimensions(2, sizingCfg); // R=18
    const dim6 = computeArenaDimensions(6, sizingCfg); // R varies by mode

    const arenaCfg2 = { homeRadius: dim2.homeRadius, maxTiltAngleRad: 0.45,
                        tiltResponse: 2.0, tiltDamping: 0.85,
                        tiltSaturationTorque: dim2.tiltSaturationTorque };
    const arenaCfg6 = { ...arenaCfg2, homeRadius: dim6.homeRadius,
                        tiltSaturationTorque: dim6.tiltSaturationTorque };

    // Player at rim carrying full payload. Position = R × (1, 0).
    const body2 = { x: dim2.arenaRadius, z: 0, mass: 9.0 };
    const body6 = { x: dim6.arenaRadius, z: 0, mass: 9.0 };

    // Run integrator to steady state (1000 ticks at dt=0.05).
    const state2 = createArenaState(...); state6 = createArenaState(...);
    for (let i = 0; i < 1000; i++) {
      updateArenaTilt(state2, [body2], 0.05, arenaCfg2);
      updateArenaTilt(state6, [body6], 0.05, arenaCfg6);
    }

    // Steady-state tilt should match within float tolerance.
    expect(state2.tiltAngleRad).toBeCloseTo(state6.tiltAngleRad, 4);
  });

  Run this for all three radius modes. Catches future regressions where someone changes the formula in one place but not another.

  11.3 Manual smoke test (acceptance criteria, not automated)

  After implementation, before declaring done:
  - Set arenaRadiusMode='sqrt', run server, join with 2 clients → arena should be R=18, look identical to today (modulo the R_base bump).
  - Disconnect one client mid-round → arena should NOT shrink.
  - End round, reconnect 2nd client, start fresh round → arena dimensions same (still N=2).
  - Add a 3rd client → next round R should grow to ~22 (sqrt mode).
  - Switch mode to linear, restart server → next 3-player round should have R=27.
  - Switch mode to additive, restart server → next 3-player round should have R=21.
  - Test radar, camera zoom, edge ring, debug arrows all track the new size.
  - Confirm tilt feel: a single rim player tilts the arena to the same VISIBLE fraction at all three modes / all sizes.

  ---
  12. Movement physics tuning — punted

  User confirmed: gripThreshold, gripReleaseThreshold, slopeGravity, playerInputForce, baseDrag, slideDrag stay unchanged. They're tuned for player-feel, not arena scale. They may need a tuning pass after
  multi-player testing reveals slide-out distances feel too long on big arenas. Add a // TODO(post-multiplay): may need rescaling for large arenas comment near each in config, but don't change values.

  ---
  13. Things explicitly OUT OF SCOPE for this task

  - Changes to pickupRange, itemRadius, playerRadius, playerBaseMass, item visual sizes, drop scatter constants. These are physical sizes of game objects, NOT the world — they don't scale.
  - Mid-round player leave handling (timeout / reconnect / idle-mode). User said "we'll handle later."
  - Solo warmup → multiplayer round-restart behavior. Separate task.
  - Tuning movement physics for large arenas. Punted to post-multiplay tuning pass.
  - Runtime hotkey for switching arenaRadiusMode. Config-only.
  - Capping linear mode max radius. None for now; might be revisited after playtesting.

  ---
  14. Step-by-step implementation order

  Recommended sequence (each step compiles + runs before moving on):

  1. Config: Add the new keys (arenaRadiusBase=18, arenaRadiusMode, arenaRadiusLinearPerPlayer, homeRadiusFraction, tiltSaturationK, playerCountDramatism, expose FALL_GRACE_MARGIN). Update arenaRadius,
  homeRadius, fallRadius, tiltSaturationTorque to derive from arenaRadiusBase (N=2 defaults). Game should run identically to before but at R=18.
  2. New module: Create shared/sim/arenaSizing.ts with computeArenaDimensions + dispatcher. No callers yet.
  3. Tests: Write arenaSizing.test.ts and arenaScaleInvariance.test.ts. They should pass with the static formulas before anything dynamic is wired up.
  4. Schema: Add radius, homeRadius, fallRadius, tiltSaturationTorque fields to ArenaSchema. Server writes them at every startRound() using computeArenaDimensions(this.playerCount, ...). Mutate this.arenaSim
  in place. Game still runs (clients ignore the new fields for now).
  5. Server consumers: Migrate GameRoom.dropPlayerItems, processDeliveries, onMessage('pos'), etc. to read from this.arenaSim instead of gameConfig for the dynamic fields. Pass the right values into
  updateArenaTilt, processFalls, spawnItems. Game should still play at R=18 with N=2; verify the new fields are being written by checking debug output.
  6. Client schema reads: Migrate radar.ts, trail.ts, and any other client consumers to read from state.arena.radius / homeRadius / fallRadius (with ?? gameConfig.arenaRadiusBase fallback). Game still plays
  identically.
  7. Refactor createScene.ts into an ArenaScene class with build() / rebuild() / dispose(). Wire Game.ts to construct it via arenaScene.build(arenaRadiusBase, homeRadiusBase). Game still plays identically.
  8. Add rescale methods: OrbitCamera.rescale(R), Radar.rescale(fallR), ArenaVectorsDebug.rescale(R) (move module-level consts to instance fields). Game still plays identically.
  9. Wire the resize listener: Game.ts listens to state.arena.radius changes and calls into ArenaScene.rebuild, the three rescale methods. Now: changing config to arenaRadiusMode='linear', restarting server,
  joining 3 clients should produce R=27 with everything (geometry, camera, radar, debug arrows) tracking.
  10. Smoke-test all three modes with 2, 3, 4, 5, 6 simulated clients (or just 2 + manually edit config to test). Verify scale invariance subjectively (single rim player tilts to same visible fraction at all
  sizes).
  11. Code cleanup: delete the backwards-compat config keys (gameConfig.arenaRadius, homeRadius, fallRadius, tiltSaturationTorque) once all consumers are migrated. Add // TODO(post-multiplay) comments to
  movement physics keys.

  ---
  15. Files this task will touch

  New:
  - shared/sim/arenaSizing.ts
  - shared/sim/arenaSizing.test.ts
  - shared/sim/arenaScaleInvariance.test.ts

  Modified:
  - shared/config/index.ts — new keys, raised base radius
  - server/src/rooms/GameRoom.ts — schema fields, startRound dimension calc, consumer migration
  - server/src/sim/player/PlayerLifecycle.ts — accept fallRadius from arenaSim
  - client/src/render/createScene.ts — refactor into ArenaScene class
  - client/src/render/OrbitCamera.ts — add rescale method
  - client/src/ui/radar.ts — rescale method, schema-state reads
  - client/src/render/trail.ts — schema-state reads
  - client/src/debug/arenaVectors.ts — instance fields + rescale method
  - client/src/game/Game.ts — wire resize listener, instantiate ArenaScene

  Untouched (sim modules already accept config as parameters):
  - server/src/sim/arena/ArenaSim.ts
  - server/src/sim/items/ItemSpawner.ts

  ---
  16. Acceptance criteria (re-stated for clarity)

  - N=2 round at R=18 reproduces today's feel (modulo the R_base bump from 14.4 to 18).
  - Joining the room before round start, the client renders the arena at R=18 (the base default).
  - When startRound() fires with N players, server writes new dimensions to ArenaSchema; client receives them and rebuilds geometry, camera limits, radar scale, debug arrows.
  - Mid-round joins/leaves do NOT trigger a resize. Resize only at startRound.
  - All three arenaRadiusMode values (sqrt, linear, additive) work end-to-end. Switch by config + server restart.
  - Scale-invariance unit test passes for all three modes: a player at rim with same payload produces the same steady-state tilt in radians at any arena size.
  - No GPU memory leak after multiple resizes (visually confirm by resizing 10+ times and watching browser memory).
  - Debug arrows in arenaVectors.ts track the new arena size (the module-level const trap is fixed).
  - No code reads gameConfig.arenaRadius / homeRadius / fallRadius / tiltSaturationTorque directly anymore — all are sourced from state.arena.* (after step 11).

  ---
  17. Quick-reference appendix — calibration numbers

  Constants:
  - arenaRadiusBase = 18.0 (was 14.4 — user bumped because old felt small)
  - homeRadiusFraction = 3.0 / 14.4 ≈ 0.2083
  - tiltSaturationK = 40 / 14.4 ≈ 2.778
  - playerCountDramatism = 0
  - fallGraceMargin = 0.3
  - arenaRadiusLinearPerPlayer = 3.0

  At N=2, R=18 (default mode sqrt):
  - arenaRadius = 18
  - homeRadius = 18 × 0.2083 ≈ 3.75
  - fallRadius = 18.3
  - tiltSaturationTorque = 2.778 × 18 × 1 = 50.0

  At N=6, R varies by mode:
  - sqrt: R=31.2, homeR=6.5, fallR=31.5, sat=86.7
  - linear: R=54.0, homeR=11.25, fallR=54.3, sat=150.0
  - additive: R=30.0, homeR=6.25, fallR=30.3, sat=83.3

  ---
  End of plan. Future Claude session: read this top-to-bottom, then start at section 14 step 1.