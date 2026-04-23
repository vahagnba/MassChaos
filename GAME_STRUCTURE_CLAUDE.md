# GAME_STRUCTURE_CLAUDE.md — Core Game Structure Reference

## 1. Purpose of this file

This file is the **high-level structural reference** for AI coding agents working on the project.

It exists to answer these questions quickly and consistently:
- What game are we building?
- What is the main player loop?
- What systems matter most?
- What should be built first?
- What should be cut if time is short?
- What visual direction should implementation follow?

Use this file together with:
- `TASKS_CLAUDE.md` for day-by-day execution
- `PROMPTS_CLAUDE.md` for implementation prompts
- `SCAFFOLD_SPEC_CLAUDE.md` for the initial technical scaffold

This file should remain stable and should only change when the game direction itself changes.

---

## 2. Game definition

A browser-based multiplayer arcade game where 2–6 human players compete on a circular arena suspended from its center point in space.

**The core mechanic:** every player and every item located outside the center home zone changes the tilt of the entire arena. Mass × distance from center = torque. The arena physically tilts toward wherever the most torque is concentrated.

### Player loop
- Players spawn in the home zone (a small concentric circle at the center of the arena)
- Players move out onto the arena to collect weighted items
- Picking up an item adds its mass to the player's total mass: `playerMass = baseMass + sum(carriedItemMasses)`
- A player can carry multiple items simultaneously
- Players fight tilt, slope, sliding, and each other while carrying items back to home
- When a player enters the home zone while carrying items, all carried items are automatically scored and removed
- Score per delivery = item mass value (the mass number is also the score number)
- The player's weight shown above them and their mass contribution both reflect current total mass including all carried items
- If a player falls off the arena, all carried items drop at the fall position and revert to idle; the player respawns in home after a short delay

### Modes
- `1v1` — 2 players, individual scores
- `2v2` — 4 players, two teams of 2, shared team score
- `3v3` — 6 players, two teams of 3, shared team score
- `ffa` — 2 to 6 players, every player for themselves

**No bots. No single-player mode. This is a multiplayer-only game.**

---

## 3. Core design thesis

The game is built around one strong, readable idea:

**Mass outside the center destabilizes the arena.**

That single idea drives:
- movement difficulty (heavier load = harder to control on a slope)
- risk/reward decisions (go for the heavy item near the edge or play it safe?)
- chaos between players (everyone's mass affects everyone's footing)
- dramatic failures (one greedy player tips the whole arena for everyone)
- watchable clip moments (mass cascade, someone sliding off with three heavy items)

This is more important than feature count.

---

## 4. Primary product goal

The project has two goals, in this order:

1. **Create a visually memorable game that is good for build-in-public and short clips**
2. **Make the jam version polished enough to have real contest upside**

Because of that, the project should optimize for:
- legibility
- dramatic cause and effect
- fast prototype iteration
- short rounds
- strong visual identity
- low join friction (name entry + room code, no account required)

It should **not** optimize first for scale, backend complexity, or content breadth.

---

## 5. Core player fantasy

The player should feel like they are:
- controlling a fast neon vehicle-like pawn
- fighting gravity and slope on a shifting surface
- making greedy decisions under risk (carry one more item or run for home now?)
- causing or surviving arena-wide instability
- coordinating or competing with teammates on a physically shared surface

The experience should feel more like:
- arcade control
- controlled physics-chaos
- readable collision pressure

It should feel less like:
- strict realism
- simulation-heavy platforming
- random ragdoll behavior

---

## 6. The main gameplay loop

### Macro loop
1. Spawn in the center home zone
2. Leave home (your mass now contributes to arena tilt)
3. Move across the arena toward a weighted item
4. Pick it up (your total mass increases, tilt changes)
5. Pick up more items if risk is acceptable (each one increases tilt contribution)
6. Carry items back to home while fighting tilt, slope, sliding, and other players
7. Enter home zone — all carried items auto-score, player mass resets to base
8. Repeat until round timer ends

### Moment-to-moment decisions
At any moment the player is deciding:
- go for a nearby light item or a risky heavy one near the edge?
- carry one item home safely or stay out and stack more?
- move uphill slowly and safely or use downhill momentum recklessly?
- recover balance or exploit the tilt for speed?
- collide with an opponent to disrupt their run or avoid contact?
- in team modes: coordinate with teammates to keep mass distributed or cluster for defense?

---

## 7. Arena structure

### Main arena
- Shape: circular disk
- Theme: suspended / floating in space
- Starts balanced and horizontal at round start
- Tilts according to active mass distribution throughout the round

### Home zone
- Shape: smaller concentric circle at the center of the arena
- Function: safe scoring and mass-neutral area
- Rule: players and items fully inside home do **not** contribute to arena balance
- Entering home while carrying items triggers automatic scoring and item removal

### Concentric item zones
The arena is divided into N invisible concentric rings beyond the home zone, where N equals the number of distinct item weight classes defined in config. Zone 1 is just outside home and holds the lightest items. Zone N is near the arena edge and holds the heaviest items. These zones are not visible during play — they are a spawn-layout rule only.

### Outer edge
- The farther from center, the stronger the leverage effect (torque = mass × distance)
- Edge positions are more dangerous and more strategically important
- Falling off or being forced off is possible and is a significant punishment
- A visible danger ring marks the outer edge boundary

### Optional inward lanes
May exist visually as acceleration or traction aids toward home. Optional for the first playable version.

---

## 8. Core physical rule set

This game uses **gameplay-driven physics**, not pure rigidbody realism.

### Main rule
Arena tilt is driven by:

**effective torque = mass × radial distance × direction from center**

Applied to every active entity (player or item) outside the home zone.

### Meaning
- same mass near center matters less (short lever arm)
- same mass near edge matters more (long lever arm)
- heavier items create more dramatic tilt shifts
- players outside home count as active mass equal to `baseMass + sum(carriedItemMasses)`
- players and items inside home contribute zero mass to balance

### Starting balance
At round start, items are placed using a zone-based opposing-pair algorithm that guarantees the arena starts balanced (total torque ≈ 0). See SCAFFOLD_SPEC_CLAUDE §10 for the full algorithm.

### Design constraint
Vertical motion does **not** drive tilt. Tilt is derived from horizontal position on the arena plane. There is no jumping mechanic.

---

## 9. Movement model philosophy

Movement should be intuitive first, realistic second. The simulation is **near-physics** — close enough to Newton that player intuition about pushes, slopes, and inertia works out of the box, but deliberately tuned for drama rather than realism.

### How the model works — forces, not target speeds
The player is a **force source**. WASD doesn't set a target velocity; it pushes the pawn in a direction with a fixed force. The slope provides an **always-on downhill force** whose magnitude scales with player mass and tilt angle (see below). The pawn's velocity each tick is the vector sum of those forces, integrated over time, with drag/friction damping toward zero when nothing is pushing.

Because input and downhill are summed as vectors:
- Pushing uphill feels heavy naturally — input fights the downhill pull, no artificial penalty coefficient.
- Pushing downhill feels accelerating naturally — the forces align and velocity grows.
- Pushing across-slope drifts sideways — the perpendicular component picks up downhill velocity over time as the always-on force bleeds in.

### Downhill force — mass matters, realistically
`F_downhill = totalMass × slopeGravity × sin(tiltAngle)`

This is standard inclined-plane physics: `sin(θ)` is the component of gravity along the slope. Mass scales the force linearly — a heavier player feels more pull.

### Grip and sliding — mass matters, deliberately
Real physics has a trap: if friction also scaled linearly with mass (as it does on Earth: `friction ∝ m·g·cos θ`), mass would cancel out of the slide-vs-grip check and heavy and light players would slip at exactly the same tilt angle. That destroys the core thesis of this game, which is that heavy carries are riskier. So we **deliberately break the friction law**:

- The **grip threshold is a flat number**, independent of mass.
- Because downhill force grows with mass but grip doesn't, a heavier player's force crosses the threshold at a shallower tilt — they start sliding sooner.
- Once sliding, the player's input force is reduced (partial control, not zero), and normal friction is replaced with a looser slide damping so they actually slide instead of stopping quickly.
- Coming out of a slide uses a lower release threshold (hysteresis) to avoid flicker near the boundary.

Sliding acceleration still uses `a = F/m`, so once you're slipping, light and heavy players slide at similar *rates* — but the heavy player built more velocity before grip broke and has more momentum, giving the "runaway juggernaut" feel without a second physics break.

### Tuned for drama, not realism
Real-earth slope physics at a 26° tilt would be mild. For this game we tune hotter:
- `slopeGravity` is stronger than real `g`, so tilt matters fast.
- Grip threshold is low enough that **moderate** tilt is already risky with a heavy load.
- Slide damping is light enough that once you're slipping, you really travel.

The goal is tilt changes creating **drama within seconds**, not a leisurely drift.

### Future extension (items land in Day 5)
When a player's total mass can swing widely (carrying 3 items at 5kg each + base mass), the existing `a = F/m` means their input-driven acceleration drops proportionally — heavy carriers feel sluggish to steer. That "engine struggles under load" flavor comes for free from the model we're building; we just can't tune it until items give us real mass variation to test against.

### Control goal
The player should usually feel:
> "I understand why I lost control."

Not:
> "The physics randomly threw me away."

<!-- OLD DESIGN (world-relative movement)
### Camera and movement independence
Movement direction is always **world-relative**. The camera can orbit freely without changing which direction WASD moves the player. This is especially important on a tilting surface where camera angle and slope angle may not agree.
-->

<!-- UPDATED DESIGN -->
### Camera and movement alignment
Movement direction is **camera-relative by default**. W moves in the camera's horizontal forward direction (camera forward projected onto the arena plane); S moves backward; A/D strafe left/right relative to camera facing. This matches standard third-person game conventions.

A `cameraRelativeMovement: boolean` config flag (default `true`) and a runtime debug hotkey (e.g. the `M` key) let both modes be compared during play. When the flag is `false`, WASD is world-relative and its direction does not change when the camera orbits — useful when slope direction and camera direction disagree and the player wants a stable frame of reference.

The movement module receives the camera's horizontal forward angle as an explicit input parameter (with `0` passed in when world-relative mode is active). The module has no direct dependency on camera code and therefore remains portable to the server.

---

## 10. Multi-carry and mass stacking

Players can carry more than one item simultaneously.

### Mass stacking rule
```
playerTotalMass = playerBaseMass + sum(mass of each carried item)
```

This total mass is what contributes to arena balance and what determines movement penalty.

### Strategic implications
- Carrying one heavy item is risky
- Carrying multiple items is dramatically riskier — both for control and for arena balance
- Greedy multi-carry is a high-reward, high-tilt, high-fall-risk play
- Watching a heavily loaded player slide toward the edge is the core clip moment

### On fall
When a player falls, **all** carried items drop at the fall position and revert to `idle` state. They remain on the arena contributing to balance until another player picks them up.

---

## 11. Item system

### Purpose
Weighted items are the main objective and the main source of risk.

### Item properties
Each item has:
- `mass` — a number from the `itemMasses[]` config array; this is also the score value on delivery
- `position` — current world position
- `zoneIndex` — which concentric zone this item spawns in
- `state` — `idle`, `carried`, `delivered`, or `falling`
- `carrierPlayerId` — null if idle or delivered

### Score rule
**Score on delivery = item.mass.** There is no separate score value. The mass number shown above the item is exactly what you score for delivering it.

### Weight classes
Weight classes are **config-driven**, not hardcoded to light/medium/heavy. The `itemMasses` array in config defines all classes:
```ts
itemMasses: [1, 2, 3, 4, 5]  // 5 classes, 5 zones
```

### Item count per round
```
itemsPerClass = playerCount
```
For 4 players with `itemMasses: [1, 2, 3, 4, 5]`: 4× 1kg, 4× 2kg, 4× 3kg, 4× 4kg, 4× 5kg = 20 items total.

### Visual readout
Every item displays its mass value as a floating label in world space (always faces camera). The same value appears on the radar minimap. This number is simultaneously: the item's mass, its balance contribution weight, and its score on delivery.

---

## 12. Scoring and round logic

### Core scoring rule
```
score += item.mass
```
Applied per player (FFA) or per team (team modes) when any carried item enters the home zone.

### Round structure
- Server-driven countdown starts round
- Round timer runs (duration configurable)
- Round ends when timer expires
- Scores displayed (individual or team)
- Rematch or new room

### Round length
Rounds should be short enough for frequent retries, fast playtesting, and clip-friendly moments.

---

## 13. Fall and respawn

Players can fall off the arena edge or be pushed off.

### Fall consequences
- All carried items are dropped at the fall position (they remain on the arena as idle)
- Player is removed from balance calculation during respawn
- Player respawns in home zone after a short configurable delay

### Design intent
Falling should matter and briefly punish mistakes, but not create long downtime. The respawn delay should be long enough to feel punishing but short enough to keep the player engaged.

---

## 14. Camera

### Primary view
Third-person chase camera that follows the local player from behind and above.

<!-- OLD DESIGN (free orbit on either mouse button)
### Mouse camera controls
- Left-click drag or right-click drag: orbits camera horizontally around the player
- Scroll wheel: zooms in/out (clamped to config `cameraMinDistance` / `cameraMaxDistance`)
- Camera always looks at the player
-->

<!-- UPDATED DESIGN -->
### Mouse camera controls
- Mouse is free by default (normal cursor).
- **Hold right mouse button + drag**: orbits camera horizontally around the player. Release to stop orbiting.
- **Scroll wheel**: zooms in/out (clamped to config `cameraMinDistance` / `cameraMaxDistance`).
- Left-click is NOT captured — reserved for future gameplay actions.
- Camera always looks at the player.

<!-- OLD DESIGN (world-relative WASD as the rationale)
### Why free orbit
On a tilting arena, camera-relative WASD creates confusing interactions between slope direction and input direction. World-relative WASD is more predictable. Free orbit lets players look around to coordinate without changing their movement direction.
-->

<!-- UPDATED DESIGN -->
### Why camera-relative by default (with a world-relative toggle)
Camera-relative WASD matches standard third-person conventions and is the more intuitive default. The slope-vs-camera disagreement noted above is still a real concern on a tilting arena — world-relative movement is therefore retained as an opt-in via `cameraRelativeMovement: false`, so either behavior can be compared and tuned during play before committing long-term.

### All camera parameters live in config
`cameraDistance`, `cameraAngle`, `cameraOrbitSensitivity`, `cameraZoomSensitivity`, `cameraDamping`, `cameraMinDistance`, `cameraMaxDistance`

### Radar minimap
A 2D top-down overlay rendered in the corner of the screen (always visible during a round).

Shows:
- Arena circle outline and home zone circle
- All item positions as dots, with mass value label
- All player positions as colored dots (player color or team color)
- Arena tilt encoded as a background color gradient: downhill side = warm (orange/red), uphill side = cool (blue/neutral), intensity proportional to tilt magnitude

The radar is orientation-fixed (north always up) and does not rotate with the camera. It is the primary way players read tilt angle and coordinate in multiplayer.

---

## 15. Player visual identity

### Player silhouette
Each player looks like:
- a glowing inner core / ball
- surrounded by a glowing tire or ring (torus)
- with a distinct emissive player color (6 colors defined in config)
- with a short Tron-like trail when moving

### Why this works
Simple, memorable, readable from a distance, mechanically aligned with the collision model, easy to implement without 3D humanoid assets.

### Visual caution
The trail must stay short and subtle. Long trails damage gameplay clarity.

---

## 16. Collision model

Players are **not** physics balls.

### Desired feel
Collisions should feel like:
- side impacts between small neon vehicles
- readable shoves
- frontal slowdown
- slight recoil

Collisions should not feel like:
- pinball
- billiard-ball bounce
- vertical pop chaos

This supports more intuitive controls, fewer strange bounces, and better multiplayer readability.

---

## 17. Game state layers

### Layer 1 — Simulation state (server-authoritative)
Canonical gameplay truth:
- arena tilt direction and angle
- player positions, velocities, total mass, carried item IDs
- item states and positions
- scores (per player and per team)
- round state and timer

### Layer 2 — Presentation state (client)
Visual representation of simulation:
- Three.js meshes, materials, lights
- trails, particle feedback
- camera position and orbit state
- HUD and radar

### Layer 3 — Debug / tuning state
Developer-facing controls:
- debug flags and overlays
- vector displays (tilt, torque, slope, input)
- live config values
- logging wrapper

Simulation must remain conceptually separate from rendering. The server never touches rendering code.

---

## 18. System breakdown

### Arena balance system
Computes torque from all active entities, updates tilt direction and angle, applies damping and clamping. Runs on the server.

### Player movement system
Handles input, locomotion, slope response, slide onset, multi-carry penalty, fall detection. Server-authoritative; client predicts locally.

### Item system
Handles zone-based balanced spawn (server), pickup, multi-item carry, drop on fall, delivery detection, and score application.

### Round system
Handles lobby wait, countdown, round start, score tracking, timer, round end, rematch flow.

### Network system (Colyseus)
Server: GameRoom owns simulation, broadcasts state each tick.
Client: receives state, interpolates, predicts local player input, reconciles on server update.

### Render sync system
Maps server simulation state to Three.js objects on the client. Never mutates sim state.

### Camera system
Manages chase camera position, mouse orbit yaw, scroll zoom. Reads player position from local sim state.

### Radar system
Reads sim state each frame. Renders 2D top-down overlay canvas. Encodes tilt as color gradient.

### Debug system
Overlays, flags, hotkeys, runtime instrumentation.

### UI system
HUD, scoreboard, timer, lobby screen, end screen, radar canvas.

---

## 19. Technical architecture direction

### Rendering
**Three.js** on the client.

### Physics
**Rapier selectively** — for collision queries and overlap tests. Not for arena tilt, slope force, or sliding onset. Those remain custom and tunable.

### Multiplayer
**Colyseus** — server owns simulation state. Clients send input, server runs sim, broadcasts state. No bots. No single-player fallback.

### Important rule
The core arena mechanic must **not** be delegated to the physics engine. These systems are custom and must stay tunable:
- torque from mass distribution
- arena tilt controller
- slope force on players
- sliding onset
- carry penalties

---

## 20. Visual design production guidance

### What AI coding tools can do well
Cursor / Claude Code can help create:
- Three.js scene composition
- emissive materials and lighting
- simple procedural geometry
- trails, radar canvas, HUD markup
- debug visuals

### Recommended workflow
- code-first visual pipeline: primitive geometry, emissive materials, strong silhouettes
- image/concept tools for moodframes if needed
- Figma for HUD layout if it grows complex
- Blender only for a very small number of simple meshes if code-generated shapes are insufficient

Avoid a heavy asset pipeline during the jam build.

---

## 21. Debug-first requirement

Debugging and tuning are not optional. The game depends on feel, and feel requires tuning, and tuning requires visibility.

From early builds, the project must support:
- `F1` debug toggle hotkey, `?debug=1` URL flag
- visible tilt angle and tilt vector
- player movement vector, input vector
- slope force and grip/slip state
- radial distance from center
- torque contribution (this player + all items)
- total carried mass and item count
- FPS

Because the game depends on tuning, hidden math is dangerous.

---

## 22. Scope control rules

### Protect these first under time pressure
- arena tilt feel
- player movement feel
- multi-carry risk/reward loop
- pickup / deliver cycle
- readability at a glance
- debug visibility
- fast restart

### Cut these first if needed
- team scoring (reduce to FFA only)
- lobby / room code UI (hard-code a single room for testing)
- radar minimap (defer to Day 7+)
- advanced post-processing
- elaborate menus
- sound
- progression systems
- cosmetics

The game wins by **clarity and feel**, not by breadth.

---

## 23. MVP definition

A valid MVP exists when all of the following are true:
- two human players can connect to the same room
- the arena is visible and tilts from player mass
- players can move reliably; uphill/downhill difference is noticeable
- steep slopes trigger sliding
- weighted items exist and spawn in a balanced layout
- players can carry multiple items simultaneously
- carrying more items visibly increases tilt
- items can be delivered to home; score updates correctly
- falling drops all carried items; player respawns
- the game is readable enough to record a good short clip

That is enough to prove the concept.

---

## 24. Stretch goals (only after MVP is fun)

- team modes (2v2, 3v3) with shared team score
- radar minimap polish
- lobby and room code UI
- additional visual juice (VFX, sound)
- better camera options
- postprocessing pass
- deployment to public URL
- **arena obstacles as fall-through holes** — not walls. Sliding players
  pass over them and fall through to respawn. Placement is randomized per
  round but symmetric so no player has a positional advantage. Holes raise
  fall risk without breaking the slide-to-edge mechanic; walls would add
  a platformer stopping surface that fights the tilt identity, so they
  are rejected. See SCAFFOLD_SPEC §10a.

Do not move to stretch goals before the core loop is fun with two real players.

---

## 25. Definitions for AI agents

### Home zone
The inner circular zone at the center of the arena. Players and items inside home contribute zero mass to arena balance. Entering home while carrying items automatically scores all carried items.

### Active mass
Any player or item outside home that contributes to arena balance. For a player: `baseMass + sum(carriedItemMasses)`.

### Tilt direction
The 2D horizontal direction in which the arena is currently tilting (pointing toward the heavy side).

### Tilt angle
The current rotation magnitude of the arena tilt. Clamped to `maxTiltAngleRad`.

### Torque
The rotational force contribution of a single entity: `mass × radialDistance`. Direction comes from the entity's position relative to center.

### Sliding
Loss of stable movement control when slope force exceeds `gripThreshold`. Player enters sliding state; slide acceleration applies in the downhill direction; partial input control is retained.

### Carry penalty
Movement and control reduction that scales with `totalMass`. The more items a player carries, the slower and harder to control they become.

### Multi-carry
Carrying more than one item at once. Each additional item adds to `totalMass`, increasing tilt contribution and carry penalty simultaneously.

### Zone index
Which concentric item spawn zone an item belongs to. Zone 0 = lightest, innermost. Zone N-1 = heaviest, outermost.

### Readability
How quickly a player or viewer can understand what is happening and why. The game wins or loses on readability.

---

## 26. Final build principle

Every implementation choice should be tested against this question:

**Does this improve the core experience of destabilizing the arena, fighting slope, and making risky multi-carry runs?**

If not, it is probably secondary.
