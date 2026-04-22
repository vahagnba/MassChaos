# PROMPTS_CLAUDE.md — Working Prompts for Cursor / Claude Code / Codex

## 1. Global working rules for all coding prompts

Use this block at the top of every implementation prompt.

```md
You are working on a browser-based VibeJam multiplayer game prototype.

Tech stack:
- TypeScript (strict)
- Vite (client)
- Three.js (rendering)
- Rapier (selective physics)
- Colyseus (authoritative server, multiplayer)

Game concept:
- circular arena suspended from center in space
- center home zone is mass-neutral (players and items inside home do not affect balance)
- active mass outside home tilts the arena via torque = mass × radial distance × direction
- players pick up weighted items and carry them home to score
- score on delivery = item mass value (same number)
- players can carry multiple items simultaneously; total carried mass stacks
- the more items a player carries, the heavier they are, the more tilt they cause
- falling drops all carried items at the fall position
- tilt direction and angle are computed server-side (Colyseus), broadcast to all clients
- no bots; 2–6 human players only
- modes: 1v1, 2v2, 3v3, FFA

Visual direction:
- dark space-like background
- neon / Tron-like contrast
- player silhouette = emissive sphere core inside glowing torus/tire ring
- items scale in size and glow intensity with mass
- floating mass label above each item (always faces camera)
- radar minimap in corner: tilt color gradient, item dots + values, player colored dots

Camera:
<!-- OLD DESIGN (world-relative WASD, left/right mouse drag orbit)
- third-person chase camera
- mouse drag = free horizontal orbit around player (world-relative controls, not camera-relative)
- scroll wheel = zoom in/out (config min/max)
- WASD/arrows = movement always world-relative regardless of camera angle
-->
<!-- UPDATED DESIGN -->
- third-person chase camera
- mouse is free by default; **right mouse button held + drag** orbits the camera horizontally around the player (release to stop orbiting)
- scroll wheel = zoom in/out (config min/max)
- left mouse button is reserved for future gameplay actions
- WASD/arrows = **camera-relative** by default (`cameraRelativeMovement: true`): W drives the pawn toward camera forward. Flip the config flag or press **M** at runtime to switch to world-relative. The movement module takes the camera's horizontal forward angle as an input parameter and has no THREE/camera imports.

Engineering rules:
- keep scope tight; do not add features not requested
- prefer small composable modules
- use strict TypeScript
- server owns simulation state; client predicts and reconciles
- separate simulation logic from rendering logic
- do not hide important values in magic numbers
- all tunable values live in gameConfig.ts (or shared/config for server-shared values)
- add lightweight debug hooks for non-trivial gameplay systems
- when math or architecture is non-obvious, explain it in comments
- avoid unnecessary libraries

Output rules:
- explain the plan in 5–10 bullets first
- list files to create/change
- produce code
- list manual test steps
- list known risks / TODOs
- do not rewrite unrelated files
- do not invent APIs not asked for
- at the end, explicitly state what you deliberately did NOT implement and why
```

---

## 2. How to use each AI tool

### Cursor
Best for:
- in-file implementation
- targeted refactors
- UI/HUD scaffolding (including radar canvas)
- small scene or component work

Use Cursor when:
- you know the file or subsystem to change
- you want faster iterative edits
- you want to inspect diffs immediately

### Claude Code
Best for:
- repo-wide edits
- creating multiple files at once (e.g. full subsystem: server room + shared types + client sim)
- architecture passes
- cleanup/refactor passes
- command execution and verification

Use Claude Code when:
- you want a full subsystem added (e.g. the item spawner + shared types + server integration)
- you want a coordinated pass across server + client + shared folders
- you want a stronger reasoning pass before coding

### Codex
Best for:
- second opinion
- bug isolation
- focused implementation of one subsystem
- code review and "what is wrong here" passes

Use Codex when:
- one AI already produced code and you want a hard review
- you want a cleaner alternative implementation
- you need help isolating a bad bug

---

## 3. Master bootstrap prompt

```md
Set up the initial scaffold for a browser multiplayer game using:
- Vite + TypeScript (client)
- Three.js (client rendering)
- Rapier (client, installed but minimal use initially)
- Colyseus (server)
- colyseus.js (client SDK)

Folder structure:
- /client/src/app, config, debug, game, render, sim, ui, utils
- /server/src/rooms, sim
- /shared/types, config

Requirements:
- one Colyseus GameRoom with onJoin / onLeave / onMessage stubs
- client connects to room on load, logs confirmation
- one rendered circular arena (disk mesh)
- one inner home zone ring (distinct color)
- simple static camera
- central gameConfig.ts with: arenaRadius, homeRadius, itemMasses[], camera defaults
- game loop with update/render separation
- resize handling
- debug toggle via F1 and URL ?debug=1
- pnpm-compatible setup
- dev:client and dev:server scripts

Do not add player movement yet.
Do not add items yet.
Do not add networking beyond basic room join.
Explain the file structure briefly after the code.
State at the end what you deliberately left out.
```

---

## 4. Prompt template for any implementation day

```md
Implement the following task in the existing VibeJam prototype:

[PASTE TASK HERE]

Context:
[PASTE RELEVANT ACCEPTANCE CRITERIA HERE]

Constraints:
- keep existing architecture; do not restructure unless asked
- do not broaden scope
- preserve current behavior unless the task requires changing it
- keep all tunable parameters in gameConfig.ts or shared/config
- add minimal debug output if behavior is hard to tune
- if a system is ambiguous, choose the smallest workable version
- server is authoritative for simulation; client predicts and reconciles

Deliver:
1. short implementation plan (5–10 bullets)
2. files changed (client / server / shared — list all three categories)
3. code
4. manual test checklist
5. follow-up cleanup suggestions
6. explicit list of what you did NOT implement in this pass
```

---

## 5. Day-specific prompt starters

### Day 1 — bootstrap

```md
Create the initial Vite + TypeScript + Three.js + Rapier + Colyseus scaffold for the VibeJam multiplayer prototype.

Need:
- /client, /server, /shared folder structure
- one Colyseus GameRoom (stub — join/leave only)
- client connects to room and logs confirmation
- arena disk mesh rendered
- home zone ring rendered
- static camera
- gameConfig.ts with arenaRadius, homeRadius, itemMasses array, camera defaults
- game loop: update/render separation
- resize handling
- F1 debug toggle, ?debug=1 URL flag
- pnpm dev:client and dev:server scripts

Keep it lean. State what you left out at the end.
```

### Day 2 — player and camera

<!-- OLD DESIGN (world-relative WASD, left/right drag orbit)
```md
Add one controllable player pawn with a chase camera that supports mouse orbit and scroll zoom.

Need:
- PlayerState type: position, velocity, facing, baseMass, carriedItemIds[], totalMass, radius, color, isSliding, isRespawning, score
- WASD + arrow key movement (world-relative, not camera-relative)
- flat-ground movement: acceleration, deceleration, max speed
- chase camera with:
  - left-click drag or right-click drag = horizontal orbit around player
  - scroll wheel = zoom in/out, clamped to cameraMinDistance / cameraMaxDistance
  - smooth damping on position
  - all camera params in config: cameraDistance, cameraAngle, cameraOrbitSensitivity, cameraZoomSensitivity, cameraDamping
- player visual: emissive sphere core + torus/tire shell
- short trail prototype
- debug readouts: input vector, position, speed, camera orbit yaw

WASD direction must remain world-relative when camera is orbited.
No tilt logic yet.
State what you left out at the end.
```
-->

<!-- UPDATED DESIGN -->
```md
Add one controllable player pawn with a chase camera that supports right-click orbit and scroll zoom.

Need:
- PlayerState type: position, velocity, facing, baseMass, carriedItemIds[], totalMass, radius, color, isSliding, isRespawning, score
- WASD + arrow key movement, camera-relative by default:
  - raw 2D input (W/S on forward axis, A/D on strafe axis)
  - pure movement module accepts `cameraForwardAngleRad: number` and a `cameraRelativeMovement: boolean` from config; rotates raw input before integration when the flag is true
  - no camera or THREE imports in the movement module — it stays portable for the server
- flat-ground movement: acceleration, deceleration, max speed
- chase camera with:
  - mouse free by default; **right mouse button held + drag** = horizontal orbit around player; release = stop orbit
  - scroll wheel = zoom in/out, clamped to cameraMinDistance / cameraMaxDistance
  - smooth damping on position
  - left mouse button is unused (reserved for later gameplay)
  - all camera params in config: cameraDistance, cameraAngle, cameraOrbitSensitivity, cameraZoomSensitivity, cameraDamping
- player visual: emissive sphere core + torus/tire shell
- short trail prototype
- debug readouts: input vector, position, speed, camera orbit yaw, current movement mode
- movement-mode toggle:
  - add `cameraRelativeMovement: boolean` to shared config (default `true`)
  - **M key** flips the mode at runtime
  - debug overlay shows which mode is active

Acceptance: in camera-relative mode W always drives the pawn toward camera forward regardless of orbit yaw; pressing M switches to world-relative where W is world-north regardless of camera angle.
No tilt logic yet.
State what you left out at the end.
```

### Day 3 — balance and tilt

```md
Implement the arena balance simulation server-side in the Colyseus GameRoom.

Need:
- ArenaSim module on server:
  - receives all active entity positions and masses
  - active = outside home zone
  - computes totalTorque = sum(mass × radialDistance × directionFromCenter) per entity
  - updates tiltDirection, tiltAngle with damping
  - clamps tiltAngle to maxTiltAngleRad from config
- server broadcasts tiltDirection + tiltAngle in state each tick
- client receives and visually tilts the arena mesh accordingly
- debug visualization on client:
  - tilt vector arrow
  - tilt angle number
  - per-entity torque contribution arrows

Do not rely on Rapier rigidbody tilt for any of this. This is custom gameplay simulation.
State what you left out at the end.
```

### Day 4 — slope movement and slide

```md
Implement movement response to arena tilt on the client (and validate on server).

Need:
- derive local downhill vector from current tiltDirection + tiltAngle
- movement modifications:
  - uphillPenalty: reduces effective speed when moving against downhill
  - downhillAssist: boosts effective speed when moving with downhill
- grip model:
  - compare slope force against gripThreshold
  - if slope force > gripThreshold: isSliding = true
  - while sliding: slideAccel applied in downhill direction, partial player input still works
- slideDamping to prevent runaway acceleration
- all params in config: uphillPenalty, downhillAssist, gripThreshold, slideAccel, slideDamping
- debug readouts: slope vector, slope force magnitude, grip/slip state, actual movement vector

The result must feel gamey and intuitive, not physically realistic.
State what you left out at the end.
```

### Day 5 — item spawner, carry loop, multi-carry

```md
Add weighted items with zone-based balanced spawn and multi-item carry.

Need:
- ItemState type: id, position, mass, radius, zoneIndex, state (idle/carried/delivered/falling), carrierPlayerId, spawnPosition
- ItemSpawner on server:
  - reads itemMasses[] array from config (e.g. [1, 2, 3, 4, 5])
  - reads playerCount from room state
  - N zones = itemMasses.length; each zone is a concentric ring
  - zone 0 (innermost, just outside home) = lightest mass
  - zone N-1 (outermost) = heaviest mass
  - items per class = playerCount
  - placement: opposing pair algorithm (see SCAFFOLD_SPEC_CLAUDE §10) — each pair at equal radius, opposing angles, randomized angle start
  - server broadcasts all item positions to clients at round start
- item rendering:
  - size proportional to mass
  - floating mass label in world space (always faces camera using lookAt)
- pickup: player within pickupRange of idle item → item added to carriedItemIds[], totalMass recalculated
- multi-carry: player can pick up more than one item
- carry: carried items rendered clustered near player
- manual drop key
- fall-drop: all carried items drop to fall position on player fall
- home delivery: carried item inside home zone → state = "delivered", score += item.mass
- debug readouts: carriedItemIds, totalMass, per-item mass, score

Score on delivery = item.mass (not a separate value field).
State what you left out at the end.
```

### Day 6 — round loop, scoring, fall, respawn, radar

```md
Add the full playable round and the radar minimap.

Round need:
- score system: score += item.mass on delivery; per-player (FFA) or per-team
- round timer (configurable)
- end state: highest score when timer ends
- fall detection: position beyond fallRadius → drop all items → respawn in home after delay
- basic HUD: scores, timer, carried weight
- restart hotkey

Radar minimap need (ui/radar.ts):
- small canvas overlay in top-right corner
- draws: arena circle, home zone circle
- items: dot sized by mass, mass value label next to dot
- players: colored dot (player color or team color)
- tilt: background color gradient across radar canvas
  - downhill side = warm (orange to red), uphill side = cool (blue/neutral)
  - gradient intensity = tiltAngle magnitude (flat arena = no gradient)
- radar is orientation-fixed: always north-up, does not rotate with camera orbit
- updates every frame from simulation state

State what you left out at the end.
```

### Day 7 — debug and tuning

```md
Refactor gameplay parameters and improve the debug overlay.

Need:
- all tunable values confirmed in gameConfig.ts, no magic numbers in logic files
- preset profiles switchable via URL param or debug panel:
  - arcade: responsive feel, moderate tilt
  - slippery: low grip, high slide
  - heavy-chaos: high item masses, aggressive tilt
- improved debug overlay showing:
  tilt angle, tilt direction, angular velocity,
  player speed, slope force, gripThreshold, grip/slip state,
  radial distance from center, torque contribution,
  total carried mass, carried item count, FPS
- centralized logging wrapper (no raw console.log in gameplay code)
- play 15–20 short two-client tests and note what feels wrong

Focus on iteration speed. State what you left out.
```

### Day 8 — visual blockout

```md
Upgrade visuals without changing core architecture.

Need:
- player: emissive sphere core + torus tire shell, distinct emissive color per player (6 colors from config)
- arena: emissive edge ring, distinct home zone color, warm/red outer danger ring
- items: size scales with mass, glow intensity scales with mass, mass label always faces camera
- trail: short, subtle, not noisy
- VFX cues: sliding cue on player, pickup flash, delivery flash + score popup, fall flash
- radar: player dots clearly colored, item dots sized by mass

Avoid expensive shaders. State what you left out.
```

### Day 9 — cleanup and two-player validation

```md
Clean code structure and verify two-player networked gameplay feel.

Need:
- refactor duplicated code identified in Days 1–8
- enforce boundaries: sim state / render state / UI state / network state (no leakage)
- entity update loop clean boundaries
- test two human players: movement sync, mass contribution sync, tilt with two actors
- tune collision between two players: side-impact feel, not pinball
- team mode scaffold if time allows (team score accumulation)

State what you left out.
```

### Day 10 — lobby and mode selection

```md
Add a functional pre-game lobby and mode selection.

Need:
- lobby screen: name entry, mode selection (1v1/2v2/3v3/FFA), room code display/entry
- server: GameRoom validates player count vs selected mode, waits for all slots
- server: emits game-start countdown (3-2-1) then starts round
- end screen: final scores, rematch button
- test all player counts: 2, 4, 6 — verify item count = playerCount per weight class for each

State what you left out.
```

### Day 11 — juice and capture

```md
Add minimum presentation layer and capture content.

Need:
- pickup flash, delivery flash + score number popup, fall feedback, respawn flash
- minimal sound hooks if fast: pickup click, delivery chime, fall whoosh, round end
- polish radar for screenshots
- keep release mode (no debug overlay, no zone rings)
- capture: 3 GIFs (tilt chaos, delivery, fall), 5 screenshots, one 20–30s clip

State what you left out.
```

### Day 12 — freeze and deploy

```md
Prepare a release-ready prototype build.

Need:
- bug sweep
- release mode: hide debug overlay, hide dev artifacts
- production build (client: Vite build; server: compiled Node process)
- deploy client to Vercel/Netlify, server to Railway/Fly.io
- known issues list
- next 5 priorities list
- tag: prototype-v0.1

State what is deliberately deferred to the next phase.
```

---

## 6. Debugging / review prompt

```md
Review this subsystem as a senior multiplayer gameplay engineer.

Focus on:
- hidden bugs
- bad coupling between server sim and client render
- tunability issues (magic numbers, missing config keys)
- frame-rate dependence in simulation math
- unstable or non-deterministic math
- server authority violations (client mutating sim state directly)
- places where the design intent is being violated

Return:
1. critical issues
2. medium issues
3. safe refactors
4. what to test manually with two clients
5. what to defer
```

---

## 7. Prompt for bad-feel gameplay tuning

```md
The feature works technically, but the game feel is weak.

Analyze the following subsystem through the lens of:
- readability (can a player understand why they lost control?)
- responsiveness
- controllability under tilt
- dramatic payoff of tilt + multi-carry decisions
- clip-worthy chaos moments
- keeping the mechanic intuitive despite physics complexity

Then propose:
- top 5 parameter changes to test first (specific key names from gameConfig.ts)
- top 3 logic changes if parameters are not enough
- which parts should be simplified
```

---

## 8. Camera and radar review prompt

```md
Review the camera and radar systems.

Camera checklist:
- does mouse orbit (right-click hold + drag) feel smooth and not fight player movement?
<!-- OLD DESIGN: "is WASD truly world-relative when camera is orbited to any angle?" -->
- in camera-relative mode (default), does W always drive the pawn toward camera forward regardless of orbit yaw?
- does the **M key** toggle cleanly switch between camera-relative and world-relative without glitching facing or velocity?
- in world-relative mode, does WASD direction stay constant as the camera orbits?
- is zoom clamped correctly at min and max?
- does camera damping feel responsive without being laggy?
- does the camera maintain arena edge readability during max tilt?

Radar checklist:
- is the tilt color gradient clearly readable at max tilt angle?
- are item mass labels legible at small canvas size?
- does radar orientation stay fixed (north-up) when camera orbits?
- are player dots distinguishable from item dots?
- does the radar update correctly during rapid tilt changes?

Return: issues found, proposed fixes, config values to adjust.
```

---

## 9. Item spawn balance verification prompt

```md
Verify that the item spawn algorithm produces a balanced arena.

Test procedure:
1. Enable debug overlay
2. Start a new round with [N] players
3. Before any player moves, read totalTorque from debug overlay
4. Expected: totalTorque ≈ (0, 0) or very small value
5. Check that heavier items appear in outer zones, lighter in inner zones

If torque is not near zero at spawn:
- check that opposing pairs are placed at exactly equal radii
- check that angle offsets are exactly 180°
- check that the odd-item balancing logic is running when playerCount is odd
- print per-item torque contributions and sum them

Return: test results, identified issues, proposed fixes.
```

---

## 10. Visual design prompt for code-first visuals

```md
Given this neon / Tron-like multiplayer arena game, propose a code-first visual treatment that is fast to implement in Three.js.

Need:
- emissive materials for all key elements
- readable player silhouettes at distance (sphere core + torus ring + color)
- 6 distinct player/team colors that are readable against dark background and against each other
- short subtle trails
- clear home zone visual distinction
- clear edge danger zone (warm/red emissive ring)
- item weight readability (size + glow scaling with mass)
- floating mass labels that stay readable during tilt
- minimal shader complexity

Output:
- style rules
- material plan per element type
- geometry plan
- lighting setup
- postprocessing plan (what to add, what to avoid)
- what to skip entirely
```

---

## 11. One operational rule

Never let the model silently broaden scope.

At the end of each coding prompt, force it to say:
- what it deliberately did **not** implement
- what should wait until later

This applies to every single prompt, every single day.
