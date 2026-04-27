# VibeJam

A browser-based, server-authoritative arcade game built for **Vibe Jam 2025**. Players share one tilting arena: every step you take and every item you carry shifts the platform's balance. Run heavy items home for points without sliding off the edge.

- **Client:** Three.js + TypeScript on Vite
- **Server:** Colyseus (authoritative simulation) on Node
- **Shared:** `/shared` package consumed by both sides (config, types, pure sim modules)
- **Physics:** Custom tilt + slope force + grip/slide. Rapier is used only for collision queries.
- **Modes:** `solo` (1-player locked practice), `ffa` (free-for-all), `teams` (host-started, 10s countdown)
- **Players:** 2–6 humans, no bots

## Repo layout

```
/client    Vite + Three.js front-end
/server    Colyseus + Express back-end
/shared    Config, types, and pure sim modules used by both
/tests     Vitest unit tests for pure sim modules
```

This is a pnpm workspace. `pnpm-workspace.yaml` includes `client`, `server`, `shared`.

## Local development

Requires Node 20+ and pnpm 9+.

```bash
pnpm install

# Two terminals, or run them in parallel:
pnpm dev:server     # Colyseus on ws://localhost:2567
pnpm dev:client     # Vite on http://localhost:3000
```

Open `http://localhost:3000` in two browser tabs to test multiplayer locally.

### Useful scripts

```bash
pnpm build          # build client + server
pnpm typecheck      # strict TS check across both packages
pnpm --filter tests test   # run Vitest suite (pure sim modules)
```

### Debug overlay

Press `F1` in-game or load with `?debug=1` to toggle the live overlay (tilt vector, mass distribution, slope force, etc.). Press `M` to flip between camera-relative and world-relative WASD movement.

## Deployment — Vercel (client) + Railway (server)

The Colyseus server holds a long-lived WebSocket per player, so it needs a stateful host (Railway). The client is a static bundle (Vercel).

### One-time code changes

The repo defaults to `localhost` for local dev. Two small edits make it production-ready:

**1. Server: read the port from the platform.**

In `server/src/index.ts`, swap the hardcoded port for `process.env.PORT` with a fallback:

```ts
const port = Number(process.env.PORT) || gameConfig.serverPort;
```

Railway injects `PORT` at runtime — without this it will reject the deploy.

**2. Client: read the server URL from a build-time env var.**

In `client/src/app/main.ts`, replace the hardcoded URL:

```ts
const serverUrl = import.meta.env.VITE_SERVER_URL
  ?? `ws://localhost:${gameConfig.serverPort}`;
const client = new Client(serverUrl);
```

Vercel will inject `VITE_SERVER_URL` at build time; local dev still works because of the fallback.

### Deploy the server to Railway

1. Push this repo to GitHub.
2. On [Railway](https://railway.app), **New Project → Deploy from GitHub repo** → pick this repo.
3. Set the service's **root directory** to `/` (Railway needs the workspace root to resolve `shared`).
4. Set:
   - **Build command:** `pnpm install --frozen-lockfile && pnpm --filter server build`
   - **Start command:** `node server/dist/index.js`
5. Generate a public domain in **Settings → Networking → Generate Domain**. Note the URL (e.g. `vibejam-production.up.railway.app`).
6. Verify it's up: visit the domain in a browser — Colyseus replies with a small JSON payload on `/`.

Railway gives you HTTPS automatically, so the WebSocket URL is `wss://<your-domain>` (no port).

### Deploy the client to Vercel

1. On [Vercel](https://vercel.com), **Add New → Project** → import the same GitHub repo.
2. Configure the project:
   - **Root Directory:** `client`
   - **Framework Preset:** Vite
   - **Build Command:** `cd .. && pnpm install --frozen-lockfile && pnpm --filter client build`
   - **Output Directory:** `dist`
   - **Install Command:** leave blank (the build command handles it)
3. Under **Environment Variables**, add:
   - `VITE_SERVER_URL` = `wss://<your-railway-domain>`
4. Deploy. Vercel returns a `*.vercel.app` URL — that's the playable game.

### Smoke test the live build

- Open the Vercel URL in two browser windows.
- Both clients should land in the same FFA room and see each other's pawns.
- DevTools → Network → WS should show a connection to your Railway domain over `wss://`.

## Vibe Jam 2025 submission

Vibe Jam entries must be free, browser-playable with no login wall, and display the Vibe Jam badge. Add the badge snippet from [jam.pieter.com](https://jam.pieter.com) to `client/index.html` before submitting, and link your Vercel URL.

## Architectural invariants

These define the game — see `CLAUDE.md` for the full list:

- Server-authoritative sim from day one. Clients send input; the server owns state.
- Custom tilt/torque math (`torque = mass × radial distance × direction`). No rigidbody engine owns the tilt.
- Score = `item.mass`. The mass shown above an item is its balance contribution, carry cost, and delivery score.
- All tunables live in `shared/config`. No magic numbers in logic files.
- Item spawn uses the equal-angle β + `k·(2π/N)` algorithm so each round starts perfectly balanced.

## Design docs

- `GAME_STRUCTURE_CLAUDE.md` — game design and player loop
- `SCAFFOLD_SPEC_CLAUDE.md` — technical blueprint
- `TASKS_CLAUDE.md` — execution plan
- `PROMPTS_CLAUDE.md` — engineering rules and prompt templates
