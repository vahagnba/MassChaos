# TASKS_CLAUDE.md — 12-Day Build Plan

## Planning assumptions

This plan is optimized for:
- 12 days
- 1 to 1.5 hours per day
- browser-first delivery
- small, sharp MVP
- heavy AI assistance
- **multiplayer-first**: the game is designed for 2-6 human players, no bots, no single-player fallback

It follows the project direction already established:
- browser game, no login friction beyond a name field
- one arena
- custom tilt/game-feel logic
- debug instrumentation from the beginning
- neon / Tron-like readability
- glowing tire-ball player silhouettes
- Colyseus server for authoritative simulation
- avoid large backend and art pipelines early

## Hard rule for the whole plan

Multiplayer is not a stretch goal. It is the game.
The scaffold includes Colyseus from Day 1.
Two local clients on localhost is the minimum test setup throughout.

## MVP for this 12-day phase

### Must-have
- circular arena with concentric zone-based item placement
- center home zone that is mass-neutral
- 2–6 controllable players (human, networked)
- weighted items, count = playerCount per weight class
- tilt driven by active mass outside home (server-authoritative)
- uphill / downhill feel difference
- sliding on steep tilt
- multi-item carry (player mass stacks with each carried item)
- pickup / carry / deliver loop
- score = item mass on delivery
- weight value label visible above item and on radar
- fall / respawn (drop all carried items on fall)
- radar minimap: tilt color, item positions + values, player positions
- debug overlay and tunable parameters
- readable neon placeholder visuals

### Nice-to-have
- team modes (2v2, 3v3) with shared score
- basic sound
- basic menu / round flow
- basic postprocessing

### Hard cuts for this phase
- accounts / backend persistence
- matchmaking (room codes only)
- multiple arenas
- bots or AI players of any kind
- progression / cosmetics
- elaborate handcrafted art pipeline
- rollback netcode

---

## Day 1 — Bootstrap, repo structure, server skeleton

### Goal
Running repo with Colyseus server, Vite client, rendered arena, and a Colyseus room that two local browser tabs can join.

### Tasks
1. Create repo and install base stack:
   - Client: Vite, TypeScript, Three.js, Rapier, colyseus.js
   - Server: Colyseus, TypeScript, ts-node / tsx for dev
   - Shared: `/shared/types`, `/shared/config`
2. Set up scripts:
   - `dev:client` — Vite dev server
   - `dev:server` — Colyseus server with hot reload
   - `build`, `lint`, `typecheck`
3. Create folder structure per SCAFFOLD_SPEC_CLAUDE §3 and §5
4. Create one Colyseus `GameRoom`:
   - handles `onJoin`, `onLeave`, `onMessage`
   - broadcasts a minimal heartbeat state for now
5. Client connects to room on load, logs confirmation in console
6. Render:
   - dark background
   - circular arena disk
   - inner home ring
   - simple static camera
   - basic lights
7. Add central `gameConfig.ts` with arena radius, home radius, item masses array, camera defaults
8. Add debug hotkey `F1`, URL flag `?debug=1`

### Acceptance criteria
- `pnpm dev:client` and `pnpm dev:server` both run
- two browser tabs can connect to the same room (verify in server console)
- arena is visible in browser
- config values are not hardcoded across multiple files

### Deliverable
Screenshot of arena + server console showing two connected clients.

---

## Day 2 — Player pawn, keyboard movement, mouse camera

### Goal
Move one local player around a flat arena. Camera follows with mouse orbit and scroll zoom.

<!-- OLD DESIGN (world-relative WASD; left OR right drag orbit)
### Tasks
1. Create `PlayerState` type (see SCAFFOLD_SPEC_CLAUDE §8):
   - position, velocity, facing, baseMass, carriedItemIds[], totalMass, radius, color, isSliding, isRespawning, score
2. Implement keyboard input (WASD + arrow keys):
   - world-relative, not camera-relative
3. Add flat-ground movement:
   - acceleration, deceleration, max speed
4. Add chase camera with mouse orbit:
   - left-click drag or right-click drag = horizontal orbit around player
   - scroll wheel = zoom in/out (clamped to config min/max)
   - smooth position damping
   - `cameraDistance`, `cameraAngle`, `cameraOrbitSensitivity`, `cameraZoomSensitivity`, `cameraDamping` all in config
5. Add visible player placeholder:
   - emissive sphere core + torus/tire shell
   - player color from config array
6. Add short trail prototype
7. Add debug readouts: input vector, player position, speed, camera orbit angle

### Acceptance criteria
- player moves smoothly with WASD and arrows
- WASD direction does not change when camera is orbited
- mouse drag orbits camera cleanly
- scroll zooms in/out within config limits
- trail does not clutter the screen
-->

<!-- UPDATED DESIGN -->
### Tasks
1. Create `PlayerState` type (see SCAFFOLD_SPEC_CLAUDE §8):
   - position, velocity, facing, baseMass, carriedItemIds[], totalMass, radius, color, isSliding, isRespawning, score
2. Implement keyboard input (WASD + arrow keys):
   - raw 2D axes (W/S on forward axis, A/D on strafe axis); movement module rotates this by the camera angle when `cameraRelativeMovement` is true
3. Add flat-ground movement:
   - acceleration, deceleration, max speed
   - pure module takes `cameraForwardAngleRad` as input; no camera or THREE imports inside the sim
4. Add chase camera with mouse orbit:
   - **right mouse button held + drag** = horizontal orbit around player (no orbit while button is up)
   - scroll wheel = zoom in/out (clamped to config min/max)
   - smooth position damping
   - left mouse button is left free for future gameplay actions
   - `cameraDistance`, `cameraAngle`, `cameraOrbitSensitivity`, `cameraZoomSensitivity`, `cameraDamping` all in config
5. Add visible player placeholder:
   - emissive sphere core + torus/tire shell
   - player color from config array
6. Add short trail prototype
7. Add debug readouts: input vector, player position, speed, camera orbit angle, movement mode (camera-rel / world-rel)
8. Wire up the movement-mode toggle:
   - add `cameraRelativeMovement: boolean` to shared config (default `true`)
   - **M key** flips the mode at runtime; debug overlay shows the current mode

### Acceptance criteria
- player moves smoothly with WASD and arrows
- in camera-relative mode (default), W always drives the pawn toward the camera's forward direction; pressing M switches to world-relative and W goes world-north regardless of camera angle
- mouse is free by default; holding right-click and dragging orbits the camera cleanly; releasing stops orbit
- scroll zooms in/out within config limits
- trail does not clutter the screen

### Deliverable
Short clip: player moving while camera orbits with mouse.

---

## Day 3 — Arena balance model and tilt visualization

### Goal
Implement the core mechanic server-side: mass outside home changes arena tilt.

### Tasks
1. Move `ArenaSim` to the server (authoritative tilt)
2. Create balance simulation state:
   - `tiltDirection`, `tiltAngle`, `angularVelocity`, `totalTorque`
3. Define active-mass rule:
   - only players / items outside home contribute
   - players inside home contribute zero mass
4. Compute torque using: mass × radial distance × direction from center
5. Clamp maximum tilt to `maxTiltAngleRad`
6. Smooth tilt with damping
7. Server broadcasts `tiltDirection` + `tiltAngle` each tick
8. Client receives and visually tilts the arena mesh
9. Add debug visualization:
   - tilt vector arrow
   - angle number
   - per-entity torque contribution

### Acceptance criteria
- moving the player farther from center increases tilt influence
- returning to home reduces or neutralizes influence
- tilt changes feel stable, not jittery
- debug clearly shows why the arena is tilting
- second client sees the same tilt state

### Deliverable
Clip: player moving from center to edge and back while arena tilts. Both tabs show same tilt.

---

## Day 4 — Slope movement and sliding

### Goal
Make movement respond to the tilted arena in a readable, tunable way, using a **force-based near-physics model** (see GAME_STRUCTURE §9). Input and slope are summed as vectors; no artificial uphill/downhill multipliers.

### Tasks
1. Derive a `slopeVec: Vec2` on the client from `room.state.arena` — direction is the downhill unit vector, magnitude is `sin(tiltAngleRad)`. Pass it into the pure `updatePlayerMovement` integrator (keep the sim module free of THREE / Colyseus imports).
2. Replace the current "input → target velocity" model with a **force-based** one:
   - WASD produces an input force of magnitude `playerInputForce` in the chosen direction.
   - Downhill force `F_downhill = totalMass × slopeGravity × slopeVec` is added every tick.
   - Velocity is integrated as `v += (F_input + F_downhill) / mass × dt`, with drag/friction damping toward zero.
   - No `uphillPenalty` / `downhillAssist` multipliers — the uphill-feels-heavy effect emerges naturally from vector addition.
3. Grip + sliding state machine with hysteresis:
   - Enter sliding when `|F_downhill| > gripThreshold` (flat threshold — does NOT scale with mass, so heavier players slip at shallower tilts; this is the intentional physics break).
   - Exit sliding when `|F_downhill| < gripReleaseThreshold`.
   - Set `isSliding: boolean` on the local movement state.
4. While sliding:
   - Input force multiplied by `slideInputInfluence` (0..1) — player retains partial control.
   - Standard drag is replaced by `slideDamping` (looser, so the player actually travels).
5. Expose all tuning params in config: `playerInputForce`, `slopeGravity`, `gripThreshold`, `gripReleaseThreshold`, `slideInputInfluence`, `slideDamping`.
6. Debug readouts (overlay + gizmos):
   - Numeric: `|F_input|`, `|F_downhill|`, `isSliding`, slope magnitude.
   - Visual: pawn-relative downhill arrow (extend `playerVectors.ts`); optional input-vs-velocity pair.

### Acceptance criteria
- Steep tilt causes visible sliding; the heavier the player, the shallower the tilt that breaks grip.
- Moderate tilt is still playable — you can fight uphill, but it's clearly harder.
- Uphill/downhill difference is obvious in feel, with no explicit multiplier coefficients in the code.
- Once sliding, player can still influence direction but not stop outright.
- Sliding state visible in debug overlay; second tab sees the same tilt / force numbers.

### Deliverable
Clip: one player drives hard tilt, the other player on the lighter side fights uphill, loses grip when the tilt steepens, and slides toward the edge while still trying to steer.

### Out of scope for Day 4 (defer to Day 5+)
- Mass-dependent "engine feel" / top-speed drop under heavy load. The `a = F/m` model we're building already produces this for free, but it can't be tuned or seen until items give real mass variation.

---

## Day 5 — Item system, zone spawn algorithm, pickup/carry/drop

### Goal
Add the actual objective loop with correctly balanced item spawn.

### Tasks
1. Create `ItemState` type (see SCAFFOLD_SPEC_CLAUDE §9):
   - id, position, mass, radius, zoneIndex, state, carrierPlayerId, spawnPosition
2. Implement `ItemSpawner` (server-side, SCAFFOLD_SPEC_CLAUDE §10):
   - read `itemMasses` array from config
   - read `playerCount` from room state
   - divide arena into N concentric zones (N = itemMasses.length)
   - for each weight class W: place `playerCount` items in zone W using opposing-pair algorithm
   - broadcast final item positions to all clients
3. Render items:
   - size proportional to mass
   - floating mass label in world space (always faces camera)
4. Implement pickup:
   - player walks within `pickupRange` of idle item → auto-pickup or key press
   - item added to `carriedItemIds[]`, `totalMass` recalculated
   - multiple items can be carried
5. Carry behavior:
   - carried items follow player (render offset or cluster around player)
   - `totalMass = baseMass + sum(carried item masses)` contributes to arena balance
6. Implement drop (manual drop key) and fall-drop (all items dropped on fall)
7. Home delivery:
   - any carried item inside home zone → `state = "delivered"`, score += item.mass
8. Add debug readouts: carried item IDs, total carried mass, score

### Acceptance criteria
- arena starts balanced (verify via debug torque overlay: totalTorque ≈ 0)
- items are distributed across zones, heavier items near edge
- player can carry multiple items
- total mass increases with each item carried
- delivering to home removes mass contribution and adds correct score
- all connected clients see the same item states

### Deliverable
Clip: pick up two heavy items near edge, carry both home, score increases by combined mass.

---

## Day 6 — Round loop, scoring, fall, respawn, radar minimap

### Goal
Make it feel like an actual playable round. Add the radar minimap.

### Tasks
1. Add score system (per player, or per team if team mode):
   - score += item.mass on delivery
2. Add round timer (configurable duration)
3. Add win/end state: highest score (or team score) when timer ends
4. Add fall detection:
   - player position beyond `fallRadius` → fall state
   - all carried items dropped at fall position, revert to `idle`
   - player respawns in home zone after short delay
5. Add very basic HUD:
   - score per player (or team)
   - round timer
   - current carried weight
6. Add restart hotkey (host only, or all clients vote)
7. **Implement radar minimap** (`ui/radar.ts`):
   - small canvas in corner (e.g. top-right)
   - arena outline circle
   - home zone circle
   - each item: dot + mass value label
   - each player: colored dot (team color or player color)
   - tilt encoded as background color gradient: downhill side warm (orange-red), uphill side cool (blue-neutral), intensity = tilt magnitude
   - radar is orientation-fixed (always north-up, does not rotate with camera)

### Acceptance criteria
- full round can start, run, end, and restart
- falling drops all items and respawns player
- scoring updates correctly on all clients
- radar shows correct tilt color, all player positions, all item positions and values
- loop is understandable to a new player without reading code

### Deliverable
First playable MVP checkpoint. Two clients playing, radar visible.

---

## Day 7 — Debug pass and tuning session

### Goal
Stabilize feel before adding more scope.

### Tasks
1. Ensure all tunable values are in `gameConfig.ts` with no magic numbers in logic files
2. Add preset profiles (switchable via URL or debug panel):
   - `arcade` (responsive, moderate tilt)
   - `slippery` (low grip, high slide)
   - `heavy-chaos` (high item masses, aggressive tilt response)
3. Improve debug overlay:
   - tilt angle, tilt direction, angular velocity
   - player speed, slope force, grip threshold, grip/slip state
   - radial distance from center
   - torque contribution (this player + all items)
   - total carried mass + item count
   - FPS
4. Remove noisy logs, centralize a logging wrapper
5. Play 15–20 short two-client tests, note what feels wrong
6. Tune: tilt damping, move acceleration, slide onset, item mass values, home radius

### Acceptance criteria
- game feel is better than Day 6
- all parameters tunable without code archaeology
- overlay makes behavior immediately explainable
- radar remains readable at all tilt angles

### Deliverable
Tuning note: top 5 config settings tested and their observed effect.

---

## Day 8 — Visual blockout pass

### Goal
Move from programmer art to readable neon identity.

### Tasks
1. Replace placeholder player with:
   - emissive inner core sphere
   - tire/ring shell (torus)
   - distinct emissive color per player (6 colors in config)
2. Improve arena look:
   - emissive ring at arena edge
   - distinct home zone color (safe zone feel)
   - outer danger boundary ring (warm/red emissive)
3. Improve item readability:
   - size scales with mass
   - glow intensity scales with mass
   - floating mass label always faces camera, readable size
4. Improve trail:
   - short, subtle, not noisy
5. Add subtle VFX cues:
   - sliding: visual cue on player (e.g. sparks or streak direction change)
   - pickup: brief flash
   - delivery: brief flash + score popup
   - fall: brief flash before respawn
6. Improve radar readability:
   - player dots clearly colored
   - item dots sized by mass

### Acceptance criteria
- one screenshot looks like the intended game
- player, item, home zone, and edge readable at a glance
- radar provides real tactical information

### Deliverable
2–3 screenshots suitable for build-in-public posting.

---

## Day 8.5 — Pawn port + render optimization

### Goal
Ship the dual-tire cyber-wheel pawn (designed in `prototypes/pawn.html`)
into the game without inflating draw-call or VRAM budgets. Target: 20
players × 50 items at 60fps on mid-range integrated GPUs.

### Context
The prototype is assembled naively — one `Mesh` per visual part (~111
meshes per pawn). At 20 players that's ~2,200 draw calls from pawns
alone and a costly `MeshPhysicalMaterial.transmission` pass per sphere.
Geometry total is fine (~15k tris/pawn); the cost is in draw calls and
the transmissive sphere. None of the fixes change the look.

### Tasks
1. **Extract geometry factories.** Create `buildTireGeometry()`,
   `buildSpokeGeometry()`, `buildSidewallRingGeometry()`,
   `buildSphereGeometry()`, etc. in `client/src/render/playerMesh.ts`.
   Each returns a `BufferGeometry` once — shared across all players.
2. **InstancedMesh for repeated sub-parts:**
   - 36 tread grooves per tire → 1 `InstancedMesh`
   - 14 spokes per tire → 1 `InstancedMesh`
   - Per-instance matrix set once at creation; nothing per-frame.
3. **Merge static colored geometry per pawn** via
   `BufferGeometryUtils.mergeGeometries`. Target layout:
   - one merged mesh for black rubber (both tires)
   - one merged mesh for red emissive (grooves + spokes + center rings)
   - one merged mesh for blue emissive (sidewall rings + gap rim)
   - separate translucent sphere
4. **Drop `MeshPhysicalMaterial.transmission`.** Replace the sphere's
   material with `MeshStandardMaterial` using `transparent: true`,
   `opacity: 0.35`, and a strong `emissive` driven by the shared
   `neonBlue` config key. Visually close; single-pass, cheap.
5. **Per-player color system — distinguishable and optimized.**
   Each player in a room must be visually distinct at a glance.
   - **Palette**: config-driven (`gameConfig.teamColors`, already used).
     Must be perceptually distinguishable for FFA (up to 6 unique hues,
     ideally up to 20 for open-arena mode) and team-grouped for 3v3
     (2 team colors × 3 players each).
   - **Color source**: server assigns `player.color` in `onJoin`
     (`GameRoom.ts`); client reads it straight from the replicated
     schema. No client-side color negotiation needed.
   - **Which parts tint**: sidewall rings + sphere emissive + optional
     ground ring pick up the player color. Tire black, tread red, gap
     blue stay constant (pawn-identity anchors).
   - **Rendering approach**: `InstancedMesh` with `setColorAt(i, color)`
     for the colored merged meshes. One draw call per color-group covers
     all 20 players at once — color variation is zero extra draw calls.
     Shared geometry is untouched.
   - **Lifecycle**:
     - On player add: pick a free instance slot, write matrix + color,
       store sessionId → slot mapping.
     - On player leave: free the slot (move last instance into the freed
       slot to keep the instance array compact; `InstancedMesh.count`
       decrements).
     - On team reassignment: `setColorAt(slot, newColor)` — no
       instance churn.
   - **Verify in both modes**: spawn a 6-player FFA stress and a 3v3
     stress (2 teams × 3 players each). Colors must be immediately
     legible at typical play distance; teammates must share exact hue
     in 3v3.
6. **Move the new pawn constants into `gameConfig`** under a `pawn` group:
   outer radius, tube radius, gap, sphere radius, `neonBlue`,
   `sphereGlow`, groove count, spoke count, tread/groove dims.
7. **Retire the classic pawn path** once the new one has clearly won
   the comparison. The classic impl should live at
   `client/src/render/playerMeshClassic.ts` and stay selectable via
   `gameConfig.pawnStyle` ('classic' | 'dual') until retired — this
   preserves a known-good baseline for perf + feel comparisons during
   the Day 8.5 optimization pass. Prototype HTML stays in
   `prototypes/pawn.html` as the design reference.
8. **Stress-test** with 20 fake pawns in a dev scene (no server needed):
   a loop that spawns 20 instances and jitters their positions. Record
   draw calls, FPS, and VRAM in the debug overlay.

### Acceptance criteria
- Single pawn visually matches the prototype within a minute of side-by-side
- 20 pawns in the stress scene hold 60fps on mid-range integrated GPU
- Per-pawn draw-call count ≤ 6 (was ~111 in prototype)
- VRAM usage for 20 pawns under 5 MB (all geometry shared)
- No `MeshPhysicalMaterial.transmission` in the scene
- Team color variation works without any geometry duplication

### Deliverable
Screenshot comparison: one client-side stress scene at 20 pawns with
FPS + draw-call overlay visible. Commit includes the stress-scene
entry point behind a URL flag (e.g. `?stress=pawns`).

---

## Day 9 — Structure cleanup and second real player path

### Goal
Reduce technical debt and verify two-player networked gameplay feels right.

### Tasks
1. Refactor any duplicated code identified during Days 1–8
2. Ensure clean boundaries: sim state / render state / UI state / network state
3. Add entity update loop boundaries (no hidden state mutations across systems)
4. Verify second connected player:
   - movement syncs correctly
   - mass contribution syncs correctly
   - collision between two human players works
5. Tune collision feel:
   - side-impact between two players should feel like vehicle nudge, not pinball
   - no vertical pop chaos
6. Add team mode scaffold if time allows (team score accumulation)

### Acceptance criteria
- codebase is cleaner than Day 8
- two human players on two browser tabs feel well-synchronized
- collision is readable and not chaotic
- tilt with two players moving simultaneously is dramatic and legible

### Deliverable
Clip: two players colliding and causing arena tilt together.

---

## Day 10 — Mode selection, lobby, and session flow

### Goal
Make the game presentable to someone who wasn't watching you build it.

### Tasks
1. Add a pre-game lobby screen:
   - player name entry
   - mode selection (1v1 / 2v2 / 3v3 / FFA)
   - room code share (host generates, others enter)
   - "waiting for players" state
2. Add game start countdown (server-driven, 3–2–1)
3. Add end screen showing final scores, rematch option
4. Test all supported player counts: 2, 4, 6 players
5. Verify item count scales correctly with player count for all modes

### Acceptance criteria
- a new player can join without reading any instructions
- all modes produce correctly scaled item counts
- round starts, ends, and restarts cleanly

### Deliverable
Full session test: lobby → round → end screen → rematch.

---

## Day 11 — Juice, feedback, and content capture

### Goal
Make the build shareable.

### Tasks
1. Add pickup flash, delivery flash, fall feedback, respawn flash
2. Add minimal sound hooks if time allows (pickup, delivery, fall, round end)
3. Polish radar: ensure it's readable at a glance in all modes
4. Capture:
   - 3 short GIFs showing key moments (tilt chaos, delivery, fall)
   - 5 screenshots
   - one 20–30 second gameplay clip with two players
5. Prepare one short build-in-public post draft

### Acceptance criteria
- a viewer understands the game hook within 10 seconds of watching the clip
- screenshots look intentional, not like programmer art
- radar and tilt are both visible and comprehensible in screenshots

### Deliverable
Media pack. Post draft.

---

## Day 12 — Freeze, deploy, next-step list

### Goal
Ship this phase cleanly.

### Tasks
1. Bug sweep
2. Remove debug clutter from release mode (release mode hides debug overlay and zone rings)
3. Create release build
4. Deploy:
   - client: Vercel or Netlify
   - server: Railway, Fly.io, or similar (Colyseus needs a persistent process)
5. Write:
   - known issues
   - next 5 priorities
   - hard cuts kept
6. Tag: `prototype-v0.1`

### Acceptance criteria
- game is playable online by two people in different locations
- there is a stable fallback build
- next phase direction is clear

### Deliverable
Playable link + short retrospective.

---

## Dynamic arena sizing — design spec (agreed, not yet implemented)

Goal: arena radius, home radius, and tilt saturation become a function of the
round's player count, computed at round start. A round restart with a new
roster automatically resizes everything. **Game feel must be scale-invariant**:
the same *relative* state (player at "the rim", carrying same mass, others at
"home") produces the same tilt in radians at any arena size.

### Agreed formulas

```
N_eff               = max(playerCount, 2)               // floor — solo plays a 2-player arena
arenaRadius         = arenaRadiusFn(N_eff)              // see "radius dispatcher" below
homeRadius          = arenaRadius × (3.0 / 14.4)        // ≈ 0.208 of R, keeps home/playable ratio constant
fallRadius          = arenaRadius + FALL_GRACE_MARGIN   // already derived in config
tiltSaturationTorque = K × arenaRadius × (1 + (N_eff − 2) × playerCountDramatism)
                      // K ≈ 2.78  →  preserves today's saturation=40 at R=14.4
                      // playerCountDramatism = 0 by default → no per-player stability bonus.
                      //   Raise slightly (e.g. 0.05–0.15) if 6-player rounds feel too unstable.
```

### Why no `playerCount` factor in `tiltSaturationTorque` by default

The "more players → harder to tip" effect already emerges from the home-zone
rule (home bodies contribute zero torque) plus the fact that randomly spread
players' torque vectors mostly cancel. Adding a `playerCount` factor would
break scale-invariance: a fully-loaded rim solo player should peg the tilt
the same way at any arena size / room size, given the same *relative* state.
`playerCountDramatism` is the explicit escape hatch if testing reveals big
games feel too easy to peg.

### Radius dispatcher — three functions to A/B test in real play

Implement all three in `shared/sim/arenaSizing.ts` (new file). Pick the active
one via `gameConfig.arenaRadiusMode = 'sqrt' | 'linear' | 'additive'`. Comment
each with its design intent and the worked-out radii for N = 2..6.

- `sqrt`     — `R = R_base × √(N / 2)`        constant player density (per area)
- `linear`   — `R = R_base × (N / 2)`         constant player density (per circumference)
- `additive` — `R = R_base + C × max(N−2, 0)` simple linear, easy to tune per-player

`R_base = 14.4` (today's value, preserved at N=2).

### Touch list (everything that depends on radius)

Server (sim/state owners — most read config live, just need the new dynamic value):
- `GameRoom.startRound` — compute `arenaRadius`/`homeRadius`/`tiltSaturationTorque`/etc. for this round, write to replicated `ArenaSchema`, rebuild `arenaSim`.
- `GameRoom.onCreate` — `arenaSim` currently built once with static config; needs to defer to round start (or rebuild on each `startRound`).
- `ArenaSchema` (in `GameRoom.ts`) — add `radius`, `homeRadius`, `fallRadius`, `tiltSaturationTorque` fields so clients read the active values from state, not config.
- `ItemSpawner.spawnItems` — already takes `arenaRadius`/`homeRadius` as parameters; just pass the new per-round values.

Client (mostly construction-time consumers — need either rebuild on radius change, or read from replicated state):
- `client/src/render/createScene.ts` — every arena visual (cylinder, reflector, home decal, zone rings, radial spokes, home torus, edge ring, edge grid, horizon ring) is built at scene construction. Needs a rebuild-on-radius-change path.
- `client/src/render/OrbitCamera.ts` — `cameraDistance` / `cameraMaxDistance` cached at construction; scale with R (e.g. `cameraMaxDistance ≈ R × 2.1`).
- `client/src/ui/radar.ts` — `pxPerWorld` cached at construction from `fallRadius`; recompute when radius changes.
- `client/src/debug/arenaVectors.ts` — **`TILT_ARROW_MAX_LEN` and `TORQUE_ARROW_MAX_LEN` are module-level `const`s** captured at import. Move to instance fields recomputed per-frame (or on radius change). Easy to miss.

Things that should NOT scale with R (physical sizes of game objects, not the world):
- `pickupRange`, `itemRadius`, `playerRadius`, `playerBaseMass`, item visual sizes, drop scatter constants.

### New config keys to add

```
arenaRadiusBase: 14.4            // R at N=2 (today's value)
arenaRadiusMode: 'sqrt'          // dispatcher selector — sqrt | linear | additive
arenaRadiusLinearPerPlayer: 3.0  // C for 'additive' mode
homeRadiusFraction: 3.0 / 14.4   // home-to-arena ratio (≈ 0.208)
tiltSaturationK: 2.78            // K in the saturation formula (preserves today's 40)
playerCountDramatism: 0          // per-player stability bonus; raise if big games feel too unstable
```

Architectural decision: replicate the per-round dimensions on `ArenaSchema`
(server-authoritative, client reads from state). Keeps a single source of
truth and prevents client/server drift if formulas ever diverge.

### Acceptance criteria

- 2-player round with `R=14.4` reproduces today's feel exactly (regression check).
- Joining a round with N players resizes the arena, home zone, item layout, camera zoom, radar, and edge geometry — all without code paths that read stale cached values.
- Scale-invariance check: a player at radial fraction 1.0 (rim) carrying the same mass produces the same tilt in radians for N=2 and N=6.
- All three radius modes selectable via config; switching modes between rounds works without restart.

---

## After Day 12 — Best next expansion order

1. Tighten core loop feel: tilt response, carry weight feel, collision
<!-- OLD DESIGN: "2. Improve camera: optional camera-relative movement as a setting" — resolved: camera-relative is the default from Day 2 onward, world-relative is the opt-in. -->
2. Settings UI to expose the `cameraRelativeMovement` toggle (and the M hotkey) outside of debug mode
3. Add team modes fully if scaffold was only partial
4. Sound pass
5. Add real matchmaking only after the base loop is proven fun with strangers

## What is explicitly not in this phase

- bots or AI players (cut permanently for this jam scope)
- rollback netcode (latency compensation is minimal interpolation only)
- multiple arenas
- progression, cosmetics, accounts
