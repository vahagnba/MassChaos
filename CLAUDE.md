# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project context
This is a browser-based arcade game. Core design in GAME_STRUCTURE.md.
Implementation order and tasks in TASKS.md.
Technical scaffold spec in SCAFFOLD_SPEC.md.
Prompts for each system in PROMPTS.md.

## Stack
- Three.js for rendering
- Custom tilt/physics (no blind Rapier delegation)
- Single HTML file to start, then modular JS

## Current repo state

This repo is **pre-scaffold**. There is no source code, no `package.json`, no build system yet — only four design specification documents. The first real coding task (Day 1 in `TASKS_CLAUDE.md`) is to create the monorepo layout and bootstrap the Vite client + Colyseus server.

Do not invent commands like `pnpm dev` or file paths like `client/src/...` as if they exist. They are targets described in the specs, not current reality. When asked to build something, consult the specs below, then scaffold.

## The four spec files and how they relate

Read them in this order when you need context:

1. **`GAME_STRUCTURE_CLAUDE.md`** — stable high-level reference: what the game is, the player loop, the core physics thesis (`torque = mass × radial distance × direction`), arena/home-zone rules, multi-carry, fall/respawn, scope cuts. Change this only if the game direction itself changes.
2. **`SCAFFOLD_SPEC_CLAUDE.md`** — the technical blueprint for the initial build: repo shape (`/client`, `/server`, `/shared`), dependency set, folder structure, simulation/player/item types, the zone-based balanced item spawn algorithm (§10), full `gameConfig.ts` key list (§17).
3. **`TASKS_CLAUDE.md`** — the 12-day execution plan with day-by-day goals, tasks, acceptance criteria, and deliverables. This is the roadmap.
4. **`PROMPTS_CLAUDE.md`** — working prompt templates and a canonical "global working rules" block intended to be prepended to implementation prompts. Contains the project's authoritative engineering rules (strict TS, server-authoritative sim, config-driven tunables, no magic numbers).

These files cross-reference each other. When one says "see SCAFFOLD_SPEC §10" or "see GAME_STRUCTURE §8", follow the pointer rather than guessing.

## Architectural invariants (do not violate)

These are not style preferences — they define the game:

- **Custom sim, not physics engine.** Arena tilt, torque from mass distribution, slope force, sliding onset, and carry penalties must be custom and tunable. Rapier is allowed only for collision queries, overlap tests, and player-vs-player contact helpers. Do **not** let a rigidbody engine own the tilt mechanic.
- **Server-authoritative multiplayer from Day 1.** Colyseus server owns simulation state. Clients send input, predict locally, reconcile on server update. There are no bots and no single-player fallback — the game is multiplayer-only (2–6 humans).
- **Home zone is mass-neutral.** Players and items fully inside the home zone contribute zero to balance. Outside home, `playerTotalMass = baseMass + sum(carriedItemMasses)` is the active mass.
<!-- OLD DESIGN
- **World-relative movement.** WASD direction never changes with camera orbit. The camera orbits freely around the player; input stays in world space. This is deliberate — camera-relative controls are confusing on a tilting surface.
-->
<!-- UPDATED DESIGN -->
- **Camera-relative movement by default, with a world-relative toggle.** WASD is rotated by the camera's horizontal forward angle so W always drives the pawn toward camera-forward (`cameraRelativeMovement: true` in config). The flag can be flipped in config or via the **M hotkey** at runtime to switch to world-relative. The movement module takes the camera angle as an input parameter — it has no THREE/camera imports and stays portable for the server. Mouse is free by default; right-click-hold orbits the camera, left-click is reserved for future gameplay.
- **Score = item.mass.** The mass number shown above an item is simultaneously its balance contribution, its carry cost, and its score on delivery. Do not introduce a separate score value.
- **Item spawn must start balanced.** Use the zone-based opposing-pair algorithm in `SCAFFOLD_SPEC_CLAUDE §10`. Zones are config-driven (`N = itemMasses.length`), not hardcoded light/medium/heavy. Items-per-class equals player count.
- **All tunables in `gameConfig.ts` / `shared/config`.** No magic numbers scattered across logic files. The key list in `SCAFFOLD_SPEC_CLAUDE §17` is authoritative.
- **Separation of layers.** `sim/*` owns state and update logic; `render/*` reads sim state and never mutates it; `ui/*` owns DOM/HUD/radar; `debug/*` owns overlays and flags. Server never imports rendering code.
- **Debug is not optional.** The game depends on feel, feel requires tuning, tuning requires visibility. `F1` toggle and `?debug=1` URL flag must exist from the first scaffold. Required overlay fields are listed in `SCAFFOLD_SPEC_CLAUDE §16`.

## Tech stack (target, not yet installed)

- Client: Vite + TypeScript (strict), Three.js, `@dimforge/rapier3d-compat`, `colyseus.js`
- Server: Colyseus, Express (minimal), TypeScript
- Shared: `/shared/types` and `/shared/config` used by both sides
- Do **not** add yet: ECS frameworks, heavy UI frameworks, state-management libraries, shader libraries, rollback netcode

## Scope discipline

When adding features, check against `GAME_STRUCTURE_CLAUDE §22` (protect first / cut first lists) and `§26`:

> Does this improve the core experience of destabilizing the arena, fighting slope, and making risky multi-carry runs?

If not, it is probably secondary. The game wins by clarity and feel, not breadth.
