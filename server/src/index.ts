import { Server } from 'colyseus';
import { createServer } from 'http';
import express from 'express';
import { GameRoom } from './rooms/GameRoom';
import { gameConfig } from 'shared/config';

const app = express();
const httpServer = createServer(app);

const gameServer = new Server({
  server: httpServer,
});

gameServer.define('game', GameRoom);

const port = gameConfig.serverPort;
httpServer.listen(port, () => {
  console.log(`[Server] Listening on ws://localhost:${port}`);
  console.log(`[Server] Game room "game" registered`);
});
