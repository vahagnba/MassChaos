● Review: hardcoded values & dependencies on arena radius / player count

  I traced every reference to arenaRadius, homeRadius, fallRadius, playerCount, and the tunables that would interact with them. Here's the picture.

  What you already have working in your favor

  - fallRadius is already derived from ARENA_RADIUS + FALL_GRACE_MARGIN (shared/config/index.ts:184). Change the source, fall radius tracks.
  - itemsPerZone already scales with player count in GameRoom.startRound (server/src/rooms/GameRoom.ts:316): Math.max(this.playerCount, 2). So at round start more players = more items per zone, exactly the
  model you want extended to radius.
  - All sim modules take config as a parameter (ArenaSim, ItemSpawner, PlayerLifecycle). They don't bake values in — if the room passes a new radius next round, those modules adapt for free.
  - Radar's pxPerWorld uses fallRadius (client/src/ui/radar.ts:64), so if the radius changes, the radar would scale correctly — but only if pxPerWorld gets recomputed (it's currently cached at construction).

  Single source of truth — but it's frozen

  shared/config/index.ts is as const. The literal ARENA_RADIUS = 14.4 cannot be mutated at runtime. To go dynamic you need one of:
  1. A mutable per-room config the server computes on round restart (e.g. room.dynamicConfig).
  2. Replicate arenaRadius (and any derived values) on the ArenaSchema, and have every consumer read from state instead of gameConfig.

  Option 2 is cleaner: the schema already has ArenaState.radius/homeRadius/zoneCount fields in shared/types, but they're not in the ArenaSchema wire definition (GameRoom.ts:129-146). They'd need to be added.

  Hardcoded values that will break / mistune when radius scales

  Will break visually (must rebuild on radius change)

  These are constructed once with current gameConfig.arenaRadius/homeRadius and will be wrong if the radius later changes:

  - client/src/render/createScene.ts — every arena visual is geometry built at scene creation:
    - arena cylinder (:60-65)
    - reflector circle (:89-92)
    - home decal (:119)
    - zone divider rings (:159)
    - radial spoke lines (:184-186)
    - home zone torus (:211)
    - red edge ring (:226)
    - edge grid cylinder + texture repeat counts (:271-283)
    - horizon reference ring (:303)
    - These need either (a) a rebuildArena(radius) method, or (b) the scene to be torn down & rebuilt on round restart.
  - client/src/render/OrbitCamera.ts:64-67 — cameraDistance / cameraMaxDistance are clamped & cached at construction. With a bigger arena, the player won't be able to zoom out far enough to see the rim. These
  should scale with arenaRadius (e.g. cameraMaxDistance = arenaRadius * 2.1).
  - client/src/ui/radar.ts:50-65 — this.pxPerWorld is cached in the constructor from gameConfig.fallRadius. If radius changes, the radar would draw the new arena at the old scale (overflow / undershoot).
  Per-frame draws (:79-80) read live config so they'd disagree with the cached scale.
  - client/src/debug/arenaVectors.ts:41-44 — TILT_ARROW_MAX_LEN and TORQUE_ARROW_MAX_LEN are module-level consts captured once at import time. Won't track any radius change. Move these to instance fields
  computed per-frame (or on a config-change event).

  Will silently mistune the gameplay

  These don't crash but the game feel will degrade because they're tuned against today's arenaRadius=14.4:

  - tiltSaturationTorque: 40 (shared/config/index.ts:60) — this is the biggest one. Net torque magnitude scales roughly as Σ(mass × distance). With more players + more items at a larger radius, max achievable
  torque grows ≈ O(playerCount × radius). Keeping saturation at 40 means the arena pegs to max tilt almost immediately at higher player counts. This needs to be a function of playerCount and arenaRadius (e.g.
  proportional to playerCount × arenaRadius × averageItemMass).
  - homeRadius: 3.0 (:48) — fixed. As the arena grows, home becomes a smaller fraction of the playable disk. You probably want homeRadius = arenaRadius × 0.20 or similar so home stays a consistent fraction.
  - gripThreshold: 15 / gripReleaseThreshold: 10 / slopeGravity: 25 — tuned for current scale. Larger arenas have longer slopes but the same sin(tilt), so slide-out distances grow. Probably acceptable to leave
   alone for first pass — note as "may need a tuning pass after multi-player play" (consistent with your tune_on_real_play memory).
  - pickupRange: 1.2, itemRadius: 0.4, playerRadius: 0.35 — these are physical sizes; should NOT scale with arena radius (the player and items don't grow).
  - cameraDistance: 22 initial — see above; scale with arena.

  Server-side, mostly OK

  - GameRoom.onCreate (:184-189) builds arenaSim from current gameConfig. If radius is dynamic per round, arenaSim needs to be rebuilt on round restart with the new values. Today it's only built once.
  - GameRoom.onMessage('pos') (:228) uses gameConfig.fallRadius * 3 — read live, will track.
  - Drop scatter math (:512-515, 540, 581) reads live config — will track.
  - Delivery check (:643) reads live homeRadius — will track.
  - ArenaSim.updateArenaTilt receives config each call — will track.
  - ItemSpawner.spawnItems receives config each call — will track.

  Where player count is read today

  - GameRoom.playerCount (server-only, :179) — incremented in onJoin, decremented in onLeave. Used for: color assignment (:259), gating waiting → countdown (:364), and itemsPerZone at round start (:316).
  - RoundLifecycle.updateRound reads hooks.playerCount() only to gate the start.
  - The natural place to compute the per-round radius is startRound() (GameRoom.ts:307) — same call site that already uses playerCount to size the item set. That's where you'd:
    a. Compute radiusForRound = f(playerCount) (e.g. BASE_RADIUS × √(playerCount / 2) to keep player density roughly constant)
    b. Compute homeRadiusForRound = radiusForRound × homeFraction
    c. Compute tiltSaturationTorqueForRound = playerCount × radiusForRound × C
    d. Write all of those into state.arena (after extending ArenaSchema with the fields)
    e. Rebuild server arenaSim with new dimensions
    f. On the client, listen for arena-radius changes and rebuild scene geometry, radar scale, camera limits, debug arrow constants

  Summary — concrete dependency graph for the change

  playerCount  ──┬──► itemsPerZone           (already done)
                 ├──► arenaRadius            (new: f(playerCount))
                 │     ├──► fallRadius       (already derived)
                 │     ├──► homeRadius       (new: fraction of arenaRadius)
                 │     ├──► tiltSaturationTorque  (new: f(playerCount, radius))
                 │     ├──► cameraMaxDistance    (new: scale with radius)
                 │     ├──► cameraDistance       (new: scale with radius)
                 │     ├──► createScene geometry (rebuild)
                 │     ├──► radar.pxPerWorld     (recompute)
                 │     └──► arenaVectors arrow lengths (instance, not const)
                 └──► tiltSaturationTorque   (linear in playerCount even if radius fixed)

  Things you should NOT scale with radius/playerCount: pickupRange, itemRadius, playerRadius, playerBaseMass, item visual sizes, drop scatter constants — these are physical sizes of game objects, not the
  world.

  Hidden trap: arenaVectors.ts:41-44 uses module-level consts — easy to miss because every other consumer reads gameConfig lazily.

  Architectural decision to make first: put the dynamic per-round dimensions on the replicated ArenaSchema (so the client reads them from network state, not config) vs. having both sides derive them from
  playerCount. The first is safer (single source of truth, server-authoritative); the second is less wire traffic but risks client/server drift if formulas diverge.