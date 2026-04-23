# SCAFFOLD_SPEC_CLAUDE.md — Initial Three.js + Rapier Scaffold Specification

## Purpose

This scaffold is for the **first playable truth test**, not the final architecture.

It should prove:
1. circular arena
2. home zone with mass exclusion
3. one player (keyboard + mouse camera)
4. weighted items with zone-based balanced spawn
5. tilt from active mass
6. uphill/downhill movement difference
7. slide on steep tilt

The scaffold should stay lean enough to survive fast AI-assisted iteration.

---

## 1. Scope of the initial scaffold

### Included
- Vite + TypeScript app
- Three.js renderer and scene
- Rapier dependency installed
- one arena scene
- one player pawn
- item entities (count driven by config + player count)
- custom balance simulation
- custom movement/slope/slide logic
- basic HUD/debug overlay
- radar minimap (corner HUD)
- config-driven tunables
- multiplayer architecture from day one (Colyseus)

### Explicitly not included in the first scaffold
- persistence / accounts
- matchmaking lobby
- final art pipeline
- advanced animation system
- large asset pack
- advanced shader stack
- rollback netcode

---

## 2. Core technical decision

### Rendering
Use **Three.js**.

### Physics
Use **Rapier selectively**, not as the owner of the core game mechanic.

### Important rule
The arena tilt, leverage, slope force, and slide onset should be **custom gameplay simulation**, not "whatever the rigidbody engine happens to do".

That matches the project direction:
- custom tilt controller
- active mass outside home
- parameterized feel
- intuitive fun over realism-first behavior

### Multiplayer
This is a **multiplayer-only game**. No bots. No single-player fallback mode.
Use **Colyseus** for the server. The server is authoritative for simulation state.
Clients send input; server runs the sim and broadcasts state.

---

## 3. Recommended repo shape

```text
/game
  /client
    /src
      /app
      /config
      /debug
      /game
      /render
      /sim
      /ui
      /utils
    index.html
    package.json
    tsconfig.json
  /server
    /src
      /rooms
      /sim        ← shared simulation logic (same rules as client sim)
    package.json
    tsconfig.json
  /shared
    /types        ← shared TypeScript types used by both client and server
    /config       ← shared config values
```

Create `/server` and `/shared` from Day 1. The game is multiplayer-first.

---

## 4. Initial dependency set

### Client runtime
- `three`
- `@dimforge/rapier3d-compat`
- `colyseus.js`

### Server runtime
- `colyseus`
- `express` (minimal, for hosting the room)

### Dev
- `typescript`
- `vite`
- `eslint`
- optionally `prettier`

### Optional but acceptable
- `lil-gui` for quick local tuning
- a tiny postprocessing helper later

### Do not add yet
- state management frameworks
- ECS framework
- heavy UI framework
- shader libraries unless clearly needed

---

## 5. Recommended folder structure inside client

```text
src/
  app/
    main.ts
    App.ts
  config/
    gameConfig.ts         ← all tunable values live here
  debug/
    debugFlags.ts
    debugOverlay.ts
    debugDraw.ts
  game/
    Game.ts
    GameLoop.ts
  render/
    createRenderer.ts
    createScene.ts
    createCamera.ts       ← chase camera + mouse orbit + zoom
    lights.ts
  sim/
    arena/
      ArenaSim.ts
      ArenaView.ts
    player/
      PlayerState.ts
      PlayerController.ts
      PlayerView.ts
    items/
      ItemState.ts
      ItemSystem.ts
      ItemSpawner.ts      ← zone-based balanced spawn algorithm
      ItemView.ts
    round/
      RoundState.ts
      RoundSystem.ts
  ui/
    hud.ts
    radar.ts              ← corner radar minimap
  utils/
    math.ts
    input.ts              ← keyboard + mouse input unified
    time.ts
```

---

## 6. Separation of responsibilities

### `sim/*`
Owns canonical gameplay state and update logic.

Examples:
- player position / velocity
- tilt direction / angle
- total torque
- item states
- score
- timer
- fall / respawn

On the server, this is the authoritative simulation.
On the client, this is a predicted/interpolated local copy.

### `render/*`
Owns Three.js scene objects and visual synchronization from sim state.

Examples:
- meshes
- materials
- lights
- camera (including mouse orbit state)
- particles/trail visuals

### `debug/*`
Owns toggles, overlays, debug vectors, and optional dev controls.

### `ui/*`
Owns DOM-based HUD and menus. Includes the radar minimap.

---

## 7. Simulation model

### Arena state

```ts
type ArenaState = {
  radius: number;           // from config
  homeRadius: number;       // from config
  zoneCount: number;        // = number of distinct weight classes
  maxTiltAngleRad: number;  // from config
  tiltDirection: { x: number; y: number };
  tiltAngleRad: number;
  angularVelocity: number;
  totalTorque: { x: number; y: number };
};
```

### Rules
- torque comes from active entities outside home
- leverage increases with radial distance
- total torque updates tilt direction and angle
- damping prevents endless oscillation
- tilt angle is clamped to `maxTiltAngleRad`

---

## 8. Player model

```ts
type PlayerState = {
  id: string;
  teamId: string | null;          // null = FFA
  position: { x: number; z: number };
  velocity: { x: number; z: number };
  facing: { x: number; z: number };
  baseMass: number;               // fixed base weight from config
  carriedItemIds: string[];       // multiple items allowed
  totalMass: number;              // baseMass + sum of carried item masses (computed)
  radius: number;
  color: string;
  isSliding: boolean;
  isRespawning: boolean;
  score: number;
};
```

### Important design rules
- `totalMass = baseMass + sum(carriedItems.map(i => i.mass))`
- `totalMass` is what contributes to arena balance when outside home
- player movement penalty scales with `totalMass`
- multiple items can be carried simultaneously; greedier = heavier = more dangerous
- collision feel should bias toward readable side contacts, not pinball bounce
- when a player falls, all carried items are dropped at the fall position and revert to `idle`

---

## 9. Item model

```ts
type ItemState = {
  id: string;
  position: { x: number; z: number };
  mass: number;                          // = score value on delivery
  radius: number;
  zoneIndex: number;                     // which concentric zone this item belongs to
  state: "idle" | "carried" | "delivered" | "falling";
  carrierPlayerId: string | null;
  spawnPosition: { x: number; z: number }; // original spawn, used for reset if needed
};
```

### Rules
- items contribute to balance only when `state === "idle"` and outside home
- `state === "carried"`: item moves with player, adds to player's `totalMass`
- `state === "delivered"`: mass-neutral, no longer on arena
- `state === "falling"`: dropped on fall, resets to `idle` at fall position after short delay
- **score on delivery = item.mass** (mass and score value are the same number)
- item's mass value is shown as a floating label above the item in world space and on the radar

### Weight classes and zones
Weight classes are not hardcoded to "light / medium / heavy".
They are **fully config-driven**. The config defines an array of mass values.
The number of zones equals the number of entries in that array.

Example config:
```ts
itemMasses: [1, 2, 3, 4, 5]  // → 5 zones, 5 weight classes
```

For 4 players this produces: 4× 1kg, 4× 2kg, 4× 3kg, 4× 4kg, 4× 5kg items.

---

## 10. Item spawn algorithm — zone-based balanced placement

### Overview
The arena is divided into `N` invisible concentric circular zones, where `N = itemMasses.length`.
Zone 1 (innermost, just outside home) holds the lightest items.
Zone N (outermost, near edge) holds the heaviest items.

### Why this produces balance
Torque = mass × radius. Placing heavier items further out creates larger torque contribution per item.
The algorithm counteracts this by ensuring opposing torque vectors cancel within each zone.

### Algorithm (run once at round start)

```
for each weight class W (index 0..N-1):
  zoneInnerRadius = homeRadius + (arenaRadius - homeRadius) * (W / N)
  zoneOuterRadius = homeRadius + (arenaRadius - homeRadius) * ((W + 1) / N)
  zoneRadius = midpoint of inner and outer  // items placed at this radius
  itemCount = playerCount                   // N_items per class

  Step 1 — pick a fresh random base angle β for this zone (different β
           per zone prevents different-mass items lining up radially)
  Step 2 — for k = 0..itemCount-1, place an item at angle β + k·(2π/itemCount)
           at `zoneRadius`, all with mass itemMasses[W]
```

### Why this balances (roots-of-unity identity)
For N items at equal angular spacing and identical radius + mass, the sum
Σ (cos θₖ, sin θₖ) = 0 for any N ≥ 2. Torque = mass × radius × Σ(cos, sin) = 0.
Per-zone balance is mathematically exact, not approximate, for every
supported player count (2–6). No special case for odd counts.

### Result
Every zone is independently torque-balanced.
Therefore the full arena starts balanced.
Random per-zone β makes each round feel different without breaking balance.

### Future: obstacle-aware β selection
Once obstacles (planned as fall-through holes, see §10a) land, β is chosen
by rejection sampling: pick random β, reject if any of the N resulting
slots overlap a hole, retry. Hole layouts with rotational symmetry
compatible with N are guaranteed solvable; layouts that aren't may
require relaxing to approximate balance.

### Design note
This algorithm is implemented in `ItemSpawner.ts`.
It must be run by the server at round start, not the client.
The server broadcasts final item positions to all clients.

---

## 10a. Obstacles (planned, post-MVP)

Obstacles are planned as a future feature, not in the 12-day MVP plan.

### Key design rule: obstacles are holes, not walls
Obstacles the player encounters on the arena are **holes** — a sliding
player passes over them and falls through (→ respawn). This preserves the
"slide toward the edge" mechanic. Walls would introduce a platformer
stopping layer that fights the tilt identity.

### Placement rule: random but symmetric
Each round, obstacle layout is randomized but must be **symmetric** so no
player starts with a positional advantage. Exact symmetry mode (bilateral,
rotational, etc.) is TBD at implementation time.

### Interaction with ItemSpawner
β selection (see §10) must reject β values where any of the N resulting
item slots would land inside a hole. Keep the spawner's β-per-zone
interface open so a hole-check predicate can slot in without restructuring
the algorithm.

---

## 11. Movement model

<!-- OLD DESIGN (world-relative movement)
Suggested inputs:
- raw input vector (from keyboard, world-relative — not camera-relative)
- arena downhill vector
- gravity-along-plane force
- grip threshold
- slide acceleration
- carry penalty (scales with `totalMass`)

### Update order
1. read input
2. compute desired move (world-relative, WASD/arrows)
3. compute slope effect
4. decide grip vs slip
5. update velocity
6. update position
7. resolve arena bounds / fall
8. update facing

### Design note
Movement direction is always **world-relative**, not camera-relative.
The camera can orbit freely without changing movement direction.
This keeps controls predictable on a tilting surface.
-->

<!-- UPDATED DESIGN -->
Suggested inputs:
- raw input vector (from keyboard, 2D axes — W/S on forward axis, A/D on strafe axis)
- camera horizontal forward angle (radians) — passed in by the caller, movement module has no camera dependency
- `cameraRelativeMovement` flag (config boolean) — when `true`, rotate raw input by the camera angle before integration; when `false`, treat raw input as world-space directly
- arena downhill vector
- gravity-along-plane force
- grip threshold
- slide acceleration
- carry penalty (scales with `totalMass`)

### Update order
1. read raw input (keyboard axes)
2. resolve move direction — if `cameraRelativeMovement`, rotate raw input by `cameraForwardAngleRad`; else use raw input as world-space
3. compute slope effect
4. decide grip vs slip
5. update velocity
6. update position
7. resolve arena bounds / fall
8. update facing

### Design note
Default is **camera-relative** movement: W always drives the pawn toward the camera's forward direction, regardless of camera yaw. A config flag `cameraRelativeMovement: boolean` (default `true`) switches to world-relative mode, and a debug hotkey (M) toggles it at runtime for side-by-side comparison during tuning.

The movement module itself stays portable: it takes `cameraForwardAngleRad` as an input parameter and performs the rotation internally. It does not import any camera or THREE code, so it can move to the server unchanged when movement becomes server-authoritative.

---

## 12. Camera model

### Primary view
Third-person chase camera following the local player from behind and above.

<!-- OLD DESIGN (left OR right drag; world-relative WASD)
### Mouse camera controls
- **Mouse drag (left button held) or right-click drag**: orbits the camera horizontally around the player
- **Scroll wheel**: zooms in/out (clamped to `cameraMinDistance` / `cameraMaxDistance`)
- Camera always looks at the player position
- WASD/arrow movement remains world-relative regardless of camera angle
-->

<!-- UPDATED DESIGN -->
### Mouse camera controls
- **Mouse is free by default** — no camera orbit while the cursor moves normally.
- **Right mouse button held + drag**: orbits the camera horizontally around the player. Releasing the button stops orbiting.
- **Scroll wheel**: zooms in/out (clamped to `cameraMinDistance` / `cameraMaxDistance`).
- Camera always looks at the player position.
- WASD/arrow movement is **camera-relative** by default (`cameraRelativeMovement: true`): W drives the pawn toward camera forward, A/D strafe in screen space. Flip the config flag or press M to switch to world-relative for comparison.
- Left mouse button is intentionally unused — reserved for future gameplay actions (pickup / throw / ability).

### Implementation
This is a free-orbit camera. The camera position is computed from:
- player world position (target)
- `cameraDistance` (radial distance from player)
- `cameraAngle` (elevation angle from horizontal, in degrees)
- `cameraOrbitYaw` (horizontal rotation, driven by mouse drag)

All three are in `gameConfig.ts`. Mouse sensitivity is also a config value.

<!-- OLD DESIGN (world-relative only)
### Why free orbit, not camera-relative movement
On a tilting arena, camera-relative WASD creates confusing interactions — the player may intend to go "up" but the slope and the camera are disagreeing about which direction that is. World-relative WASD is more predictable under tilt.
-->

<!-- UPDATED DESIGN -->
### Why camera-relative by default (with a world-relative toggle)
Camera-relative WASD matches the convention most 3D action games use, so new players are not fighting their own instincts in the first ten seconds. The risk under tilt — that "forward" from camera-space may not be the same as "uphill" — is real but manageable: the arena is always centered on the player's view, tilt is modest in magnitude, and the debug radar + vectors make the actual motion direction visible for tuning.

World-relative remains one config toggle away. If playtesting shows camera-relative becomes confusing on steep slopes, we flip `cameraRelativeMovement` to `false` and ship world-relative without touching the movement code. The M hotkey lets us A/B this in a live session.

### Day 2 implementation note
Mouse orbit is not hard to add alongside chase camera — it is approximately 30-40 lines on top of basic follow logic. Implement it on Day 2 together with the player.

### Radar minimap (corner HUD)
A 2D top-down view rendered in the corner (canvas overlay or DOM canvas).

Shows:
- arena circle outline
- home zone circle
- all item positions as dots, with mass value label next to each
- all player positions as colored dots
- tilt encoded as a color gradient across the radar background:
  - downhill side shifts toward red/warm
  - uphill side stays neutral/cool
  - intensity of color = magnitude of tilt angle

The radar is orientation-fixed (north = always up on radar), not rotating with the camera.
It updates every frame from simulation state.

---

## 13. Rapier usage recommendation

### Good uses for Rapier in this scaffold
- simple collider queries
- overlap tests (pickup range detection)
- optional broad-phase help
- simple contact helpers for player-vs-player collisions

### Bad use for Rapier in this scaffold
- letting rigidbody physics fully decide arena tilt
- letting default rigidbody bounce define player-vs-player feel
- overcomplicating character motion too early

### Practical recommendation
Install Rapier from the beginning, but keep the core loop playable even if most motion is still custom.

---

## 14. Render plan

### Arena
- cylinder or disk mesh
- emissive edge ring
- separate home zone ring (distinct color)
- outer danger ring (visible edge boundary)
- zone rings rendered as faint invisible-ish lines (debug mode only, not visible in play)

### Player
- emissive sphere/core
- torus or low-poly ring shell
- color-coded materials per player (6 distinct colors in config)
- short trail visual
- floating team label if team mode

### Items
Readable by:
- size (larger mesh = heavier)
- glow intensity
- floating mass/score label in world space (always faces camera)

### Camera
- third-person follow with mouse orbit and scroll zoom
- smooth position damping (configurable)
- always looks at player

### Radar
- corner canvas overlay
- updates every frame
- tilt color background
- dots for players (team color) and items (white/gray with label)

---

## 15. Visual style rules

### Desired
- dark space-like background
- neon / Tron-adjacent contrast
- strong emissive accents
- clear silhouettes
- sparse environment
- readable geometry

### Avoid
- visual noise
- long trails
- heavy bloom that destroys readability
- detailed realism
- cluttered textures

---

## 16. Debug system requirements

Debug should exist from the first scaffold.

### Toggle
- `F1` global debug show/hide
- URL flag `?debug=1`

### Overlay fields
- tilt angle
- tilt direction
- angular velocity
- total torque
- player speed
- input vector
- movement vector
- slope vector
- grip/slip state
- radial distance from center
- total carried mass
- number of carried items
- FPS

### Nice debug visuals
- torque arrows per entity
- downhill arrow
- home radius circle
- danger edge ring
- zone boundary rings (faint)

---

## 17. Config plan — complete key list

All tunable values live in `gameConfig.ts` (client) and `shared/config/` (shared with server).

```ts
// Arena
arenaRadius: number           // e.g. 12
homeRadius: number            // e.g. 2.5
maxTiltAngleRad: number       // e.g. 0.45 (~26°)
tiltResponse: number          // how fast tilt chases torque
tiltDamping: number           // oscillation damping

// Items
itemMasses: number[]          // e.g. [1, 2, 3, 4, 5] — drives zone count
itemsPerClass: number         // = playerCount (set at room creation, not hardcoded)
pickupRange: number           // proximity required to pick up

// Player (force-based movement model — see GAME_STRUCTURE §9)
playerBaseMass: number           // e.g. 1.5
playerRadius: number             // e.g. 0.35
playerInputForce: number         // WASD push magnitude (force, not target speed)
baseDrag: number                 // per-second velocity bleed when grounded and not sliding
slopeGravity: number             // downhill force per unit mass per sin(tilt); tuned hotter than real g
gripThreshold: number            // |F_downhill| at which grip breaks — flat, does NOT scale with mass
gripReleaseThreshold: number     // lower bound for exiting sliding (hysteresis)
slideInputInfluence: number      // 0..1 multiplier on input force while sliding (partial control)
slideDamping: number             // friction replacement while sliding (per-tick discrete bleed)
fallRadius: number               // distance beyond arenaRadius = fall
// Note: no uphillPenalty / downhillAssist / slideAccel — the force-based vector
// sum produces those effects without explicit multipliers. Mass-dependent
// "engine feel" is implicit via a = F/m once items give real mass variation (Day 5+).

// Camera
cameraDistance: number        // e.g. 10
cameraAngle: number           // elevation degrees, e.g. 50
cameraOrbitSensitivity: number
cameraZoomSensitivity: number
cameraMinDistance: number     // e.g. 5
cameraMaxDistance: number     // e.g. 20
cameraDamping: number         // position smoothing

// Multiplayer / modes
supportedModes: ["1v1", "2v2", "3v3", "ffa"]
maxPlayersPerRoom: number     // 6
teamColors: string[]          // 6 distinct hex colors

// Scoring
scorePerKgDelivered: number   // always 1 (score = item.mass), keep explicit

// Movement / control mode
cameraRelativeMovement: boolean   // default true — WASD rotates with camera yaw; false = world-relative

// Debug / visuals
debugDefault: boolean
trailLength: number
trailFadeTime: number
```

---

## 18. Multiplayer modes

### Supported modes
- `1v1` — 2 players, two teams of 1
- `2v2` — 4 players, two teams of 2
- `3v3` — 6 players, two teams of 3
- `ffa` — 2 to 6 players, every player for themselves

### No bots
There are no AI-controlled players. A room waits for human players to fill slots.
If a player disconnects mid-round, their pawn freezes in place (still contributes mass) until reconnect or round end.

### Scoring
- `ffa`: each player has an individual score
- team modes: team score = sum of all teammates' deliveries

### Session flow
1. Player opens game, enters name
2. Selects mode (or host selects mode and shares room code)
3. Room waits for all slots to fill
4. Server runs countdown, then starts round
5. Round ends when timer expires
6. Scores shown, rematch or new room

---

## 19. Game loop plan

### Main loop responsibilities
1. compute `dt`
2. update input (keyboard + mouse state)
3. send input to server (client)
4. receive server state update (client)
5. step local prediction / interpolation
6. sync render objects from sim state
7. update camera (apply mouse orbit delta)
8. update UI/debug + radar
9. render frame

### Important rule
Do not mix simulation mutations into rendering utilities.
Server is authoritative. Client predicts locally and reconciles on server update.

---

## 20. Minimum acceptance for the scaffold

The scaffold is successful if:
- project boots and server connects
- two clients can join the same room
- scene renders for both clients
- one player moves and the other sees it
- arena tilts from active mass (computed server-side)
- home zone neutralizes mass
- slope affects movement
- sliding occurs on steep tilt
- at least one item can be picked up and delivered
- radar shows tilt and item positions
- debug makes the behavior explainable

---

## 21. Open decisions that remain intentionally flexible

- whether zone ring lines are visible in non-debug play mode
<!-- OLD DESIGN: "- whether camera-relative movement is added as an option later" — resolved: camera-relative is now the default, world-relative is the opt-in toggle. -->
- whether to keep the M-key movement-mode toggle in release builds or restrict it to debug only
- exact acceleration lane gameplay effect vs visual-only
- whether player-vs-player collision is custom impulse or Rapier-assisted
- exact timing of Colyseus authority vs client prediction model

Those should be decided after the core loop is fun.

---

## 22. Final recommendation

Start with:
- multiplayer architecture from day 1 (Colyseus room + client)
- custom sim on server
- Three.js visuals on client
- Rapier installed but used lightly
- strong debug overlay
- radar minimap early (Day 6)
- readable neon blockout
- two local clients on localhost before worrying about deployment
