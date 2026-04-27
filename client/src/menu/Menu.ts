/**
 * client/src/menu/Menu.ts — Home / mode-select / lobby controller.
 *
 * Purpose:
 *   Render the pre-game menu, walk the user through Home → (Solo direct
 *   create | Multiplayer → FFA/Teams → Action → Lobby), and resolve into
 *   a connected Colyseus room. The Game itself is mounted only AFTER
 *   `show()` resolves — meaning Game.ts has zero awareness of how the
 *   room was acquired.
 *
 * Screen flow:
 *     home  ─[Solo]──────────────────────────► (create solo, locked)
 *           └[Multiplayer]→ mp-mode  → action → lobby  → (joinById)
 *                                            ↘ (create)
 *
 *   Back-stack: 'lobby' → 'action' → 'mp-mode' → 'home'. 'home' is the
 *   root and has no back.
 *
 * Mode semantics:
 *   - All three modes use the same Colyseus room class ('game').
 *   - 'solo'  — single-player practice room. Server caps maxClients=1
 *     and locks the room so it never appears in lobby lists and rejects
 *     all joins past the creator. Picking Solo skips the lobby entirely.
 *   - 'ffa'   — multiplayer free-for-all (current "solo" semantics).
 *   - 'teams' — multiplayer team mode (host-controlled start).
 *
 * Lobby refresh:
 *   `getAvailableRooms('game')` is polled every 2s while the lobby screen
 *   is visible. Stops on screen leave (back button or join). 2s is a
 *   compromise between feeling live and not hammering the matchmaker.
 *   Solo rooms are locked → never returned by getAvailableRooms, so they
 *   stay invisible to FFA/Teams lobby lists naturally.
 */
import { Client, Room } from 'colyseus.js';
import type { NetworkState } from 'shared/types';
import { gameConfig } from '../config/gameConfig';

export type MenuMode = 'solo' | 'ffa' | 'teams';

export interface MenuChoice {
  room: Room<NetworkState>;
  mode: MenuMode;
}

/** Shape returned by Colyseus `client.getAvailableRooms()`. We only need
 *  the fields actually displayed. metadata is `unknown` per the lib but
 *  we own the writes (server-side setMetadata) so we can narrow safely. */
interface AvailableRoom {
  roomId: string;
  clients: number;
  maxClients: number;
  metadata?: { mode?: MenuMode; name?: string } | null;
}

const LOBBY_POLL_INTERVAL_MS = 2000;

export class Menu {
  private root: HTMLElement;
  private screens: Map<string, HTMLElement> = new Map();
  private mode: MenuMode = 'ffa';
  /** Resolver fired exactly once when a room is joined or created. */
  private resolve: ((choice: MenuChoice) => void) | null = null;
  private reject: ((err: Error) => void) | null = null;
  private lobbyTimer: number | null = null;

  constructor(private client: Client) {
    const root = document.getElementById('menu-root');
    if (!root) throw new Error('[Menu] #menu-root not found in index.html');
    this.root = root;

    // Cache screen elements once. Layout is static — index.html owns it.
    this.root.querySelectorAll<HTMLElement>('.menu-screen').forEach((el) => {
      const name = el.dataset.screen;
      if (name) this.screens.set(name, el);
    });

    this.wireHandlers();
  }

  /** Show the menu and resolve once the user enters a room. Rejects if a
   *  network error makes joining impossible — main.ts can surface it. */
  show(): Promise<MenuChoice> {
    return new Promise<MenuChoice>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
      this.root.classList.remove('hidden');
      this.showScreen('home');
    });
  }

  /** Tear down the menu DOM tree. Called by main.ts after the room handle
   *  is in hand and Game.attachRoom has run. */
  hide(): void {
    this.stopLobbyPolling();
    this.root.classList.add('hidden');
  }

  // ───── handlers ─────

  private wireHandlers(): void {
    // Home-screen "Solo" → create a private solo room immediately, no
    // lobby/action detour. Server-side onCreate locks the room and caps
    // maxClients=1 so nobody else can join.
    this.root.querySelectorAll<HTMLButtonElement>('[data-action="solo"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mode = 'solo';
        void this.handleCreate();
      });
    });

    // Home-screen "Multiplayer" → submenu where the user picks FFA / Teams.
    this.root.querySelectorAll<HTMLButtonElement>('[data-action="multiplayer"]').forEach((btn) => {
      btn.addEventListener('click', () => this.showScreen('mp-mode'));
    });

    // Multiplayer-mode buttons (FFA / Teams) → set this.mode + advance to
    // the action screen (Join existing or Create new).
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mode = btn.dataset.mode as MenuMode;
        this.updateModeLabel();
        this.showScreen('action');
      });
    });

    // Action-screen + lobby-screen "Create New" buttons share the same
    // selector — both create a room directly with the current mode.
    this.root.querySelectorAll<HTMLButtonElement>('[data-action="create"]').forEach((btn) => {
      btn.addEventListener('click', () => void this.handleCreate());
    });

    // Action-screen "Join Room" → lobby screen + start polling.
    this.root.querySelectorAll<HTMLButtonElement>('[data-action="join"]').forEach((btn) => {
      btn.addEventListener('click', () => this.showScreen('lobby'));
    });

    // Back buttons walk the implicit stack (back-target stored in dataset).
    this.root.querySelectorAll<HTMLButtonElement>('[data-back]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.back;
        if (target) this.showScreen(target);
      });
    });
  }

  /** Activate one screen and deactivate all others. Side-effect: starts
   *  lobby polling on entering 'lobby', stops it on leaving. Clears any
   *  prior error message — each screen entry is a fresh attempt. */
  private showScreen(name: string): void {
    this.screens.forEach((el, key) => {
      el.classList.toggle('active', key === name);
    });
    this.clearError();

    if (name === 'lobby') this.startLobbyPolling();
    else this.stopLobbyPolling();
  }

  private updateModeLabel(): void {
    const label =
      this.mode === 'solo'
        ? 'Solo Practice'
        : this.mode === 'teams'
          ? 'Teams'
          : 'Free-for-All';
    this.root.querySelectorAll<HTMLElement>('[data-mode-label]').forEach((el) => {
      el.textContent = label;
    });
  }

  // ───── lobby polling ─────

  private startLobbyPolling(): void {
    if (this.lobbyTimer !== null) return;
    void this.refreshLobby(); // immediate fetch so UI doesn't sit on stale "searching"
    this.lobbyTimer = window.setInterval(() => void this.refreshLobby(), LOBBY_POLL_INTERVAL_MS);
  }

  private stopLobbyPolling(): void {
    if (this.lobbyTimer === null) return;
    window.clearInterval(this.lobbyTimer);
    this.lobbyTimer = null;
  }

  private async refreshLobby(): Promise<void> {
    const listEl = this.root.querySelector<HTMLElement>('[data-lobby-list]');
    if (!listEl) return;

    let rooms: AvailableRoom[];
    try {
      rooms = (await this.client.getAvailableRooms('game')) as AvailableRoom[];
    } catch (err) {
      this.showError(`Lobby fetch failed: ${(err as Error).message}`);
      return;
    }

    // Filter to the chosen mode. Rooms with NO metadata fall through to
    // both lists — they may be in transition (server tick race) or were
    // created before metadata plumbing existed. Better to show one ghost
    // row in the wrong list than to silently hide a valid room. Rooms
    // with explicit metadata.mode are filtered strictly.
    const filtered = rooms.filter((r) => {
      const mode = r.metadata?.mode;
      return !mode || mode === this.mode;
    });

    listEl.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lobby-empty';
      const modeLabel = this.mode === 'teams' ? 'Teams' : 'Free-for-All';
      empty.textContent = `No active ${modeLabel} rooms. Create one!`;
      listEl.appendChild(empty);
      return;
    }

    // Cap displayed maxClients at teamColors.length — the game can't seat
    // more distinct players than that today (color palette). If the server
    // sets maxClients explicitly, prefer that value.
    const fallbackMax = gameConfig.teamColors.length;

    filtered.forEach((r) => {
      const row = document.createElement('div');
      row.className = 'lobby-row';
      const name = r.metadata?.name || `Room ${r.roomId.slice(0, 6)}`;
      const max = Number.isFinite(r.maxClients) ? r.maxClients : fallbackMax;
      row.innerHTML = `<span class="name">${escapeHtml(name)}</span><span class="meta">${r.clients} / ${max}</span>`;
      row.addEventListener('click', () => void this.handleJoin(r.roomId));
      listEl.appendChild(row);
    });
  }

  // ───── join / create ─────

  private async handleJoin(roomId: string): Promise<void> {
    this.clearError();
    try {
      const room = await this.client.joinById<NetworkState>(roomId, { mode: this.mode });
      this.resolveWith(room);
    } catch (err) {
      this.showError(`Join failed: ${(err as Error).message}`);
    }
  }

  private async handleCreate(): Promise<void> {
    this.clearError();
    const name = generateRoomName(this.mode);
    try {
      const room = await this.client.create<NetworkState>('game', {
        mode: this.mode,
        name,
      });
      this.resolveWith(room);
    } catch (err) {
      this.showError(`Create failed: ${(err as Error).message}`);
    }
  }

  private resolveWith(room: Room<NetworkState>): void {
    this.stopLobbyPolling();
    if (this.resolve) {
      const r = this.resolve;
      this.resolve = null;
      this.reject = null;
      r({ room, mode: this.mode });
    }
  }

  // ───── error display ─────

  private showError(msg: string): void {
    const active = Array.from(this.screens.values()).find((el) => el.classList.contains('active'));
    if (!active) return;
    const errEl = active.querySelector<HTMLElement>('[data-error]');
    if (errEl) errEl.textContent = msg;
  }

  private clearError(): void {
    this.root.querySelectorAll<HTMLElement>('[data-error]').forEach((el) => {
      el.textContent = '';
    });
  }
}

/** Short, human-readable, mode-prefixed room names. Random suffix so two
 *  near-simultaneous creates don't collide visually. Using base-36 keeps
 *  it short and Tron-coded. */
function generateRoomName(mode: MenuMode): string {
  const suffix = Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .toUpperCase()
    .padStart(4, '0');
  const prefix = mode === 'solo' ? 'SOLO' : mode === 'teams' ? 'TEAM' : 'FFA';
  return `${prefix}-${suffix}`;
}

/** Bare minimum HTML escaping for room names that flow through innerHTML.
 *  Server-assigned today, but treat as untrusted in case future code wires
 *  user input into the name. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
