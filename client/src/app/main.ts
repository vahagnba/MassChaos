/**
 * client/src/app/main.ts — Client entry point.
 *
 * Purpose:
 *   Vite loads this module first (via the <script> in index.html). It is
 *   responsible for kicking off the render loop and opening the Colyseus
 *   connection. Anything that must run "on page load" is wired here.
 *
 * Contains:
 *   - Import of `../debug/debugFlags` for its side effects: parses the
 *     ?debug=1 URL flag and registers the F1 keydown listener.
 *   - Game bootstrap (construct + start).
 *   - Colyseus client connect + `joinOrCreate('game')`.
 *   - Room event wiring: onStateChange updates the HUD player count,
 *     onLeave/onError update the connection status chip.
 *
 * Day 1 scope:
 *   Connect and show we're connected. We don't send input yet, and we
 *   don't yet render other players — just the empty arena.
 */
// Side-effect import: registers the F1 handler and applies ?debug=1 URL flag.
import '../debug/debugFlags';
import { Game } from '../game/Game';
import { Client } from 'colyseus.js';
import { gameConfig } from '../config/gameConfig';
import type { NetworkState } from 'shared/types';

// The small text chip in the bottom-left of index.html. We retarget it as
// the connection status display. `!` is safe because the element is static
// markup in index.html.
const statusEl = document.getElementById('connection-status')!;

async function init(): Promise<void> {
  // Construct renderer/scene/camera and start the RAF loop immediately.
  // The arena renders even if the network connection fails — useful when
  // debugging rendering without a server running.
  const game = new Game();
  game.start();

  // Connect to the Colyseus server. Port comes from shared config so the
  // same number can't drift between client and server.
  const client = new Client(`ws://localhost:${gameConfig.serverPort}`);

  try {
    // joinOrCreate: join an existing room of type 'game' or create a new
    // one. Two tabs on localhost join the same room.
    const room = await client.joinOrCreate<NetworkState>('game');
    statusEl.textContent = `Connected: ${room.sessionId}`;
    console.log(`[Client] Joined room ${room.id} as ${room.sessionId}`);

    // Hand the room to the game loop. Day 3: Game uses it to stream local
    // position to the server and read the authoritative arena tilt each
    // frame. Day 4 will extend this to input + reconcile.
    game.attachRoom(room);

    // Fires whenever the server mutates state and broadcasts a patch.
    // For now we only read the player count for the HUD; Game consumes
    // arena tilt directly from room.state each frame.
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
    // Common cause here: server isn't running (`pnpm dev:server`).
    statusEl.textContent = `Connection failed`;
    console.error('[Client] Failed to join room:', err);
  }
}

init();
