import '../debug/debugFlags';
import { Game } from '../game/Game';
import { Client } from 'colyseus.js';
import { gameConfig } from '../config/gameConfig';

const statusEl = document.getElementById('connection-status')!;

async function init(): Promise<void> {
  const game = new Game();
  game.start();

  const client = new Client(`ws://localhost:${gameConfig.serverPort}`);

  try {
    const room = await client.joinOrCreate('game');
    statusEl.textContent = `Connected: ${room.sessionId}`;
    console.log(`[Client] Joined room ${room.id} as ${room.sessionId}`);

    room.onStateChange((state) => {
      const playerCount = state.players?.size ?? 0;
      statusEl.textContent = `Connected: ${room.sessionId} | Players: ${playerCount}`;
    });

    room.onLeave((code) => {
      statusEl.textContent = `Disconnected (code: ${code})`;
      console.log(`[Client] Left room (code: ${code})`);
    });

    room.onError((code, message) => {
      statusEl.textContent = `Error: ${message}`;
      console.error(`[Client] Room error: ${code} ${message}`);
    });
  } catch (err) {
    statusEl.textContent = `Connection failed`;
    console.error('[Client] Failed to join room:', err);
  }
}

init();
