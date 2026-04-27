/**
 * shared/config/index.ts — Authoritative game tunables.
 *
 * Purpose:
 *   Single source of truth for every numeric/gameplay constant used by both
 *   client and server. Per CLAUDE.md rule: "All tunables in gameConfig.ts /
 *   shared/config. No magic numbers scattered across logic files."
 *
 * Contains:
 *   - `gameConfig` object — flat record grouped by subsystem (arena, items,
 *     player, camera, multiplayer, scoring, round, debug, network).
 *   - `GameConfig` type — typeof the object, for strongly-typed consumers.
 *
 * Notes:
 *   - `as const` freezes values at the type level so consumers get literal
 *     types (e.g. `2567` not `number`). This means you cannot mutate the
 *     config at runtime — intentional.
 *   - The keys here mirror SCAFFOLD_SPEC_CLAUDE §17. If you add a tunable,
 *     add it here first, then reference it from sim/render code.
 *   - A few module-scope consts appear BEFORE the config literal: they're
 *     values other fields depend on (e.g. fallRadius derives from
 *     arenaRadius + grace margin). `as const` doesn't allow field
 *     self-reference inside the literal, so the dependency graph lives
 *     in named top-level consts. Change the source constant and every
 *     derived field tracks.
 */

export const gameConfig = {
  // ───── Arena (dynamic per-round sizing — see dynamic_arena_resize.md) ─────
  //
  // Per-round dimensions (arenaRadius, homeRadius, fallRadius,
  // tiltSaturationTorque) are computed at startRound() by
  // shared/sim/arenaSizing.computeArenaDimensions(playerCount, ...) and
  // replicated on the ArenaSchema. Consumers read those from network state.
  // The keys below are the inputs to that calculation, not the live values.

  // Base arena radius — what R is at N=2. Bumped from 14.4 → 18.0 because
  // 14.4 felt small in playtests. Today's tiltSaturationTorque (40) was
  // calibrated against R=14.4; with the new scale-invariant formula
  // (K × R × …), saturation auto-rebases to ~50 at R=18.
  arenaRadiusBase: 18.0,

  // Selects which sizing function to use at startRound(). A/B all three
  // in real play before picking. Change here and restart the server.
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

  // Saturation torque coefficient. tiltSaturationTorque = K × R × (1 + …).
  // 40/14.4 ≈ 2.78 preserves today's calibration at the old R=14.4 and
  // scales linearly to ~50 at the new R=18.
  tiltSaturationK: 40 / 14.4,

  // Per-player stability bonus. 0 = no effect (default). Raise slightly
  // (e.g. 0.05–0.15) if 6-player rounds feel too unstable. Adds a
  // (1 + (N−2) × dramatism) factor to tiltSaturationTorque, making big
  // games progressively harder to tip.
  playerCountDramatism: 0,

  // World-unit overshoot past the arena edge before the fall triggers —
  // a tiny visual grace window so the pawn is clearly "off the edge"
  // before respawning. Absolute value (not a ratio): the visual feel is
  // a consistent "nudge past the lip" at every arena size.
  fallGraceMargin: 0.3,

  // Hard cap on how far the arena can tilt (radians). ~0.45 rad ≈ 26°.
  maxTiltAngleRad: 0.45,
  // How quickly tilt responds to torque. Higher = twitchier.
  tiltResponse: 2.0,
  // Per-tick damping applied to angular velocity. 0.85 = 15% bleed per tick.
  tiltDamping: 0.85,

  // ───── Items ─────
  // Mass classes spawned per round. Length N defines the N spawn zones
  // (see SCAFFOLD_SPEC §10). Items-per-class equals player count.
  // Testing values halved from [1,2,3,4,5] so solo testing doesn't
  // overwhelm the force model. Restore for production tuning.
  itemMasses: [0.5, 1, 1.5, 2, 2.5],
  // Visual + pickup radius for every item (flat; Day 5 rendering can scale
  // visually with mass later). Used by ItemSpawner to populate ItemState
  // and by future collision/pickup checks so sim/render agree on size.
  itemRadius: 0.4,
  // How close a player must be to an item to pick it up.
  pickupRange: 1.2,
  // ── Drop / scatter / respawn lifecycle ─────────────────────────────
  // When a player presses Q (or falls), their carried items scatter into
  // a disk around the drop position and enter a 4-phase lifecycle ending
  // in auto-respawn at each item's original spawn position. This keeps
  // arena balance self-healing — a dropped cluster can't permanently bias
  // the tilt.
  //
  // Scatter: zone disk area = dropScatterAreaFactor × Σ(item footprint).
  // Footprint uses disk approximation: π × visualSize². k=4 gives ~2×
  // padding per side so items don't visually overlap on normal drops.
  dropScatterAreaFactor: 4,
  // Phase durations (ms). The sum is the total time from drop → respawn.
  // Pickup is blocked during Arc + SettlingBlink (the "no one grabs it"
  // window), then opens during RedSteady + RedBlink before the teleport.
  //   Arc         — visual in-flight animation from player pos → target
  //   SettlingBlink — on-ground, green-pulsing, still un-pickupable
  //   RedSteady   — red body + a sky-light flash that fades gradually
  //   RedBlink    — red pulsing; countdown to despawn is urgent
  dropArcMs: 400,
  dropSettlingBlinkMs: 600,
  dropRedSteadyMs: 2000,
  dropBlinkMs: 3000,
  // Arc visual peak (world units). Purely cosmetic — affects the Y of the
  // in-flight parabola, not the final landing XZ.
  dropArcHeight: 0.8,
  // Single-frame-ish brightness spike on the item mesh at the green → red
  // transition. Cheap signal ("just became unstable") without spawning a
  // separate VFX mesh. Intensity is multiplied by this factor for the
  // first `dropFlashMs`; decays linearly back to normal.
  dropFlashMs: 180,
  dropFlashIntensityMultiplier: 3.0,
  // Respawn beams at the moment of teleport: red beam UP at the despawn
  // position, green beam DOWN at the spawn position. Both fade over this
  // duration, parented under arenaGroup so they tilt with the arena.
  dropBeamMs: 500,
  dropBeamHeight: 6.0,
  // Delay between the despawn (red) beam and the arrival (green) beam.
  // During this window the item mesh is hidden, so it visually "travels"
  // between the two locations instead of blinking into its new spot.
  dropRespawnTransitMs: 150,
  // ── Item visuals (render-only; sim ignores these) ──
  // Visual half-extent of an item at mass=0. Decoupled from `itemRadius`
  // (sim/pickup) so visuals can be tuned without changing gameplay hitboxes.
  itemVisualBaseSize: 0.3,
  // Extra visual size added per kg. Final mesh size = base + mass × factor.
  // With masses [1..5] and defaults 0.3 / 0.08 → sizes 0.38 .. 0.70.
  itemVisualMassFactor: 0.08,
  // How high above the item the floating mass number sits (world units).
  itemLabelHeight: 1.2,
  // Sprite scale for the mass label. Sprite is camera-facing so this is
  // world-space diameter; tweak with camera distance.
  itemLabelSize: 0.5,
  // Glow intensity for item meshes. Higher = brighter neon cores.
  itemEmissiveIntensity: 1.0,
  // Base item color (yellowish-green). Single color across all masses for
  // now — size alone distinguishes weight classes visually.
  itemColor: '#ccff33',
  // Color for an item during the "dropped" phase of its lifecycle (after
  // the initial arc + settling, until respawn). Red = "unstable, will
  // teleport away soon" — player reads at a glance.
  itemDroppedColor: '#ff3333',

  // ───── Player (force-based movement model — see GAME_STRUCTURE §9) ─────
  // Empty-handed mass. Gets summed with carried item masses outside home zone.
  playerBaseMass: 1.5,
  playerRadius: 0.35,
  // Pawn visual style. Three impls coexist for side-by-side comparison:
  //   'classic' = Day 2 single-tire Tron wheel — comparison baseline.
  //   'dual'    = dual-tire cyber-wheel from prototypes/pawn.html.
  //   'v2'      = Tron monowheel + cockpit + pilot from prototypes/pawn_V2.html.
  // Switch requires reload (chosen at mesh construction time).
  pawnStyle: 'v2' as 'classic' | 'dual' | 'v2',
  // WASD push magnitude (force, not target speed). Terminal speed on flat
  // ground with no slope = playerInputForce / (baseDrag × mass) ≈ 6.67 m/s
  // at mass=1.5, which matches the old baseMoveSpeed of 6. When items add
  // mass (Day 5+), `a = F/m` naturally makes the engine feel sluggish.
  playerInputForce: 40,
  // Per-second linear drag applied as `v *= exp(-baseDrag × dt)`. Tunes how
  // sharply a player stops when they release WASD and how high their
  // terminal speed is. Higher = snappier stops, lower top speed.
  baseDrag: 4,
  // Downhill force per unit mass per unit sin(tilt). Real-earth g is ~10;
  // we tune hotter so moderate tilt creates drama within seconds instead
  // of a leisurely drift. Net downhill force on a player =
  // totalMass × slopeGravity × sin(tiltAngle), applied along the
  // server-broadcast downhill direction.
  slopeGravity: 25,
  // Grip / slide state machine (see PlayerMovement.ts and GAME_STRUCTURE §9).
  // Flat grip threshold (force magnitude, mass-independent). Sliding begins
  // when |F_downhill| > gripThreshold. The mass-independence is the
  // intentional physics break — a heavier player hits this sooner at the
  // same tilt, breaking real friction's mass-cancellation property.
  gripThreshold: 15,
  // Hysteresis band. Once sliding, grip is only regained when |F_downhill|
  // drops BELOW this. Must be < gripThreshold; the gap between them is the
  // band in which state doesn't flicker on small tilt oscillations.
  gripReleaseThreshold: 10,
  // Fraction of normal input force that still reaches the player while
  // sliding. 0 = total loss of control on ice; 1 = sliding is cosmetic.
  // 0.3 = partial control — can steer, can't accelerate fast.
  slideInputInfluence: 0.3,
  // Drag coefficient while sliding. Same semantic as baseDrag (continuous
  // rate, applied as `v *= exp(-slideDrag × dt)`). Lower than baseDrag so
  // terminal speed is higher — once you slide, you travel. Terminal speed
  // on a constant slope is (slopeGravity × sin(tilt)) / slideDrag; mass
  // cancels, so the hill defines the ceiling, not the payload.
  slideDrag: 1.0,
  // ───── Camera ─────
  // Orbit distance from the player (world units).
  cameraDistance: 22,
  // Polar angle above the arena plane in degrees (60° = fairly top-down).
  cameraAngle: 60,
  cameraOrbitSensitivity: 0.3,
  // Zoom responsiveness. Internal constant is 0.01 (wheel px → world units),
  // so a typical wheel click (~100px deltaY) moves the camera by
  //   100 × cameraZoomSensitivity × 0.01 world units.
  // At 2.0: ~2 units per click, ~8 clicks to traverse the full range — a
  // responsive feel. Bumping lower made the zoom feel dead; raising much
  // higher skips past your intended framing in one flick.
  cameraZoomSensitivity: 2.0,
  cameraMinDistance: 5,
  // Must be >= cameraDistance (22) or the initial value gets silently
  // clamped on startup (see clamp() in OrbitCamera constructor). Widened
  // to 30 so there's also headroom to pull back for the "overview" feel.
  cameraMaxDistance: 30,
  // Lerp factor for camera smoothing.
  cameraDamping: 0.1,
  // Shift the camera's lookAt target LEFT in camera-local world units so
  // the 3D arena visually drifts right on screen. Compensates for the
  // bottom-left radar so the gameplay focal point stays near visual
  // center. Rotates with the camera yaw, so the shift is always "screen
  // left" regardless of orbit angle. Set to 0 to disable.
  cameraLookOffsetWorld: 1.5,

  // ───── Multiplayer / modes ─────
  supportedModes: ['1v1', '2v2', '3v3', 'ffa'] as const,
  maxPlayersPerRoom: 6,
  // Assigned in join order (onJoin index % length). See GameRoom.onJoin.
  teamColors: ['#00ffff', '#ff00ff', '#00ff66', '#ffaa00', '#ff3366', '#66aaff'],

  // ───── Scoring ─────
  // Score is 1:1 with mass delivered — mass IS the score (see CLAUDE.md invariant).
  scorePerKgDelivered: 1,

  // ───── Round ─────
  roundDurationMs: 120_000, // 2 minutes
  respawnDelayMs: 2000,
  // Reserved pass-through phase today — a future cyberpunk "3-2-1" hologram
  // will render during this window. The server gates pickups/deliveries on
  // `isRoundLive(phase)` (playing only), so countdown already behaves
  // correctly; only the client visual is missing.
  countdownMs: 3000,
  // Longer countdown when the host manually triggers the round (Teams
  // mode). Solo continues to auto-start with the short countdownMs as
  // soon as min players join. Teams waits for host's START click — and
  // the longer post-click countdown gives any straggler tabs time to
  // reach the right rendering state before play kicks off.
  teamsCountdownMs: 10_000,
  // How long the `ended` phase lingers before auto-restart. Gives players
  // a beat to see the winner + final scores before everything resets.
  roundEndDisplayMs: 5000,
  // Minimum connected players required to leave `waiting` and begin a
  // countdown. 1 for solo dev testing; raise for prod (2+) once the
  // no-bots rule becomes binding in match configs.
  minPlayersToStart: 1,

  // ───── Movement / control mode ─────
  // When true (default), WASD is rotated by the camera's horizontal forward
  // angle so W always drives the pawn toward camera-forward. When false, WASD
  // is world-space (W = world-north regardless of camera). Toggle at runtime
  // with the M key; see client/src/debug/debugFlags.ts.
  cameraRelativeMovement: true,

  // ───── Edge grid wall (decorative) ─────
  // Transparent vertical grid at the arena rim with 45°/-45° crossed
  // lines. Matches the edge ring color; sits on top of the red ring.
  // Player remains visible through it.
  // Height. Was 0.7 (≈ pawn top); doubled to 1.4 so the fence reads as
  // a clear arena boundary rather than a low curb.
  edgeGridHeight: 1.4,
  // Overall material opacity — lower = more see-through. Bumped 0.35 → 0.45.
  edgeGridOpacity: 0.45,
  // World-space size of one grid cell. Smaller = denser grid.
  edgeGridCellSize: 0.35,

  // ───── Radar ─────
  // Square canvas; read once at HUD start so resizing requires a reload
  // (intentional — no resize handling needed). Tune to taste.
  radarSizePx: 240,
  // Inner padding between the canvas edge and the arena outline so the
  // ring + dots at the rim don't clip against the canvas border.
  radarMarginPx: 8,
  // Alpha multipliers. Background stays mostly transparent so the radar
  // never hides the 3D arena even when the user zooms in — player can
  // read the radar without it becoming an opaque overlay.
  radarBgAlpha: 0.2,
  radarTintAlphaMax: 0.5, // peak tint opacity when the arena is at max tilt

  // ───── Debug / visuals ─────
  debugDefault: false,
  // Max samples held in the trail buffer. At ~60fps with the 0.01m push
  // threshold, 120 samples covers a couple of seconds of movement — long
  // enough to read as a streak, short enough to stay readable against tilt.
  trailLength: 120,
  // Samples older than this are dropped, and per-vertex brightness fades
  // to zero at this age. Combined with trailLength, sets the visible length.
  trailFadeTime: 1.5,

  // ───── Network ─────
  // Server simulation tick rate (Hz). Client sends input independently and
  // reconciles when state patches arrive.
  serverTickRate: 20,
  serverPort: 2567,
} as const;

export type GameConfig = typeof gameConfig;
