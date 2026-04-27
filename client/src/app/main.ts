/**
 * client/src/app/main.ts — Client entry point.
 *
 * Purpose:
 *   Vite loads this module first (via the <script> in index.html). It
 *   shows the Menu, awaits the user's choice (mode + room), then mounts
 *   the Game on the resolved Colyseus room.
 *
 * Why mount the Game LAZILY:
 *   The Game spins up the THREE.js renderer + RAF loop in its
 *   constructor. Doing that before the user has chosen a room would
 *   waste a frame budget on a scene the user can't see, and would also
 *   force us to dispose+recreate it if the user backs out. Lazy mount
 *   keeps the menu cheap and the game lifecycle linear.
 *
 * Side-effect import:
 *   `../debug/debugFlags` registers the F1 handler and applies ?debug=1
 *   on first import. Loaded here so it runs before either menu or game.
 */
import '../debug/debugFlags';
import { Game } from '../game/Game';
import { Menu } from '../menu/Menu';
import { Client } from 'colyseus.js';
import { gameConfig } from '../config/gameConfig';
import type { NetworkState } from 'shared/types';

// The small text chip in the bottom-left of index.html. Repurposed as
// the connection status display once the user enters a room.
const statusEl = document.getElementById('connection-status')!;

async function init(): Promise<void> {
  // Single Colyseus client for menu (lobby polling + create + join) and
  // game (room handle wiring). Reusing one client avoids opening a second
  // websocket on hand-off.
  const client = new Client(`ws://localhost:${gameConfig.serverPort}`);
  statusEl.textContent = 'Idle';

  // Menu owns its own DOM (#menu-root in index.html) and resolves with
  // the active Room + chosen mode once the user joins or creates one.
  const menu = new Menu(client);
  let room;
  let mode: 'solo' | 'ffa' | 'teams' = 'ffa';
  try {
    const choice = await menu.show();
    room = choice.room;
    mode = choice.mode;
  } catch (err) {
    statusEl.textContent = `Menu error: ${(err as Error).message}`;
    console.error('[Client] Menu failed:', err);
    return;
  }
  menu.hide();

  // Mount Game now that we have a room. Constructor spins up the
  // renderer + RAF loop; attachRoom wires every state subscription.
  statusEl.textContent = `Connected: ${room.sessionId}`;
  console.log(`[Client] Joined room ${room.id} as ${room.sessionId}`);

  const game = new Game();
  game.start();
  // mode flows from the menu into Game so HUD can show the team-parity
  // spectator message when applicable. Server is also authoritative
  // (room.metadata.mode); using the menu choice avoids a first-frame
  // flicker before metadata syncs.
  game.attachRoom(room, mode);

  // Player-count chip. Game subscribes to richer state internally —
  // this listener is purely the connection-status footer.
  room.onStateChange((state: NetworkState) => {
    const playerCount = state.players?.size ?? 0;
    statusEl.textContent = `Connected: ${room.sessionId} | Players: ${playerCount}`;
  });

  room.onLeave((code: number) => {
    statusEl.textContent = `Disconnected (code: ${code})`;
    console.log(`[Client] Left room (code: ${code})`);
  });

  room.onError((code: number, message?: string) => {
    statusEl.textContent = `Error: ${message ?? code}`;
    console.error(`[Client] Room error: ${code} ${message ?? ''}`);
  });
}

init();
