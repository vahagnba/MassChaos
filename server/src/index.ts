/**
 * server/src/index.ts — Colyseus server entry point.
 *
 * Purpose:
 *   Boot an HTTP server, attach Colyseus to it, register the `game` room,
 *   and listen on the port from shared config. This is the process that
 *   owns the authoritative simulation (CLAUDE.md invariant:
 *   "Server-authoritative multiplayer from Day 1").
 *
 * Contains:
 *   - Express app (kept minimal — only needed so Colyseus has an HTTP server
 *     to upgrade to WebSocket on).
 *   - Colyseus Server wrapping the HTTP server.
 *   - Room registration: `gameServer.define('game', GameRoom)`.
 *   - Listener on `gameConfig.serverPort` (default 2567).
 *
 * How clients connect:
 *   Client calls `client.joinOrCreate('game')` which hits this server, and
 *   GameRoom.onJoin fires. See server/src/rooms/GameRoom.ts.
 */
import { Server } from 'colyseus';
import { createServer } from 'http';
import express from 'express';
import { GameRoom } from './rooms/GameRoom';
import { gameConfig } from 'shared/config';

// Minimal Express app. We don't serve HTTP routes yet — Express is only here
// so Colyseus has a `http.Server` to upgrade WebSocket connections on. When
// we add a Colyseus monitor or REST endpoints (e.g. health check), they go
// on this `app`.
const app = express();
const httpServer = createServer(app);

const gameServer = new Server({
  server: httpServer,
});

// Register the "game" room class. `joinOrCreate('game')` from a client will
// either join an existing room of this type or spawn a new instance.
gameServer.define('game', GameRoom);

const port = gameConfig.serverPort;
httpServer.listen(port, () => {
  console.log(`[Server] Listening on ws://localhost:${port}`);
  console.log(`[Server] Game room "game" registered`);
});
