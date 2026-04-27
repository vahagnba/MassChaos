/**
 * client/src/ui/hud.ts — round/score/carry HUD.
 *
 * Purpose:
 *   Render the three in-game heads-up zones: top-center phase+timer,
 *   top-right scoreboard, bottom-right carry indicator. Read-only
 *   relative to room state — the HUD never mutates anything, it just
 *   mirrors what the server replicates.
 *
 * Contains:
 *   - HUD class with `attachRoom(room)` and `update()`.
 *   - Internal scoreboard row recycling keyed by sessionId so player
 *     join/leave doesn't thrash the DOM each frame.
 *
 * Design notes:
 *   - Everything is plain DOM + text. No framework, no virtual DOM —
 *     text assignments are the cheapest thing a browser does, and at
 *     60Hz it's invisible cost.
 *   - Time-remaining uses `phaseEndsAt - Date.now()`. Small clock drift
 *     between server and client is acceptable (sub-second, no gameplay
 *     consequence).
 *   - Countdown phase intentionally renders no text in the center zone
 *     — that slot is reserved for the cyberpunk "3-2-1" hologram that
 *     will mount here later. Scoreboard still updates during countdown
 *     so the UI never feels blank.
 *   - Hide/show via toggling the `hidden` CSS class, not `display` in
 *     JS, so the styling stays in the stylesheet.
 */
import { Room } from 'colyseus.js';
import type { NetworkState, NetworkPlayer } from 'shared/types';

interface ScoreRow {
  el: HTMLDivElement;
  dotEl: HTMLSpanElement;
  labelEl: HTMLSpanElement;
  scoreEl: HTMLSpanElement;
}

export class HUD {
  private room: Room<NetworkState> | null = null;
  /** Game mode set by main.ts at attach time. Drives the team-parity
   *  message for the last spectator and the host-start overlay. Defaults
   *  to 'ffa' before attach. */
  private mode: 'solo' | 'ffa' | 'teams' = 'ffa';

  private centerEl: HTMLElement;
  private scoresEl: HTMLElement;
  private carryEl: HTMLElement;
  private spectatorEl: HTMLElement;
  private hostStartEl: HTMLElement;

  // Persistent nodes inside #hud-host-start — built once, only text +
  // visibility + disabled state are mutated per frame. The original
  // implementation rewrote innerHTML every render, which destroyed the
  // <button> between mousedown and mouseup so the browser never fired
  // a `click` event. Persistent nodes also let the click listener live
  // for the lifetime of the HUD instead of being re-added each frame.
  private hostStartBuilt = false;
  private hostStartLabel!: HTMLElement;
  private hostStartBtn!: HTMLButtonElement;
  private hostStartWaiting!: HTMLElement;
  private hostStartCount!: HTMLElement;

  // Scoreboard rows keyed by sessionId. Recycled frame-to-frame — we
  // create a row once per player, reuse thereafter, and remove only
  // when the player leaves the room.
  private scoreRows = new Map<string, ScoreRow>();

  constructor() {
    // The DOM elements are in index.html. Caching the refs once avoids
    // a getElementById per frame. Non-null-assertion because the three
    // ids are part of the page markup — if one is missing, that's a
    // build-config bug worth failing fast on.
    this.centerEl = document.getElementById('hud-center')!;
    this.scoresEl = document.getElementById('hud-scores')!;
    this.carryEl = document.getElementById('hud-carry')!;
    this.spectatorEl = document.getElementById('hud-spectator')!;
    this.hostStartEl = document.getElementById('hud-host-start')!;
  }

  /** Same lifecycle pattern as ItemRenderer — main.ts calls this once
   *  the Colyseus room has joined. Before this is called, update() is
   *  a no-op.
   *
   *  `mode` is the menu-selected game mode, plumbed through from main.ts.
   *  We could read it from `room.metadata.mode` once it syncs, but the
   *  menu already knows it deterministically — passing it explicitly
   *  avoids the first-frame "metadata not yet replicated" flicker. */
  attachRoom(room: Room<NetworkState>, mode: 'solo' | 'ffa' | 'teams' = 'ffa'): void {
    this.room = room;
    this.mode = mode;
    // When a player leaves, drop their scoreboard row. Join doesn't need
    // a hook — update() will create the row on first read. This keeps
    // the row-lifecycle logic in one spot (update) and the listener
    // surface minimal.
    //
    // Same cast pattern as ItemRenderer.attachRoom: NetworkState's
    // `players` is declared as a plain JS Map (wire-shape), but the
    // runtime value is a Colyseus MapSchema with onAdd/onRemove. We
    // reach through a minimal structural cast rather than importing
    // MapSchema types into this UI layer.
    const players = room.state.players as unknown as {
      onRemove: (cb: (player: NetworkPlayer, sid: string) => void) => void;
    };
    players.onRemove((_player, sid) => {
      const row = this.scoreRows.get(sid);
      if (row) {
        row.el.remove();
        this.scoreRows.delete(sid);
      }
    });
  }

  /** Called once per frame from Game.update(). Reads state, writes DOM. */
  update(): void {
    if (!this.room?.state) return;
    const state = this.room.state;
    const mySid = this.room.sessionId;
    const now = Date.now();

    this.renderCenter(state, now);
    this.renderScores(state, mySid);
    this.renderCarry(state, mySid);
    this.renderSpectator(state, mySid, now);
    this.renderHostStart(state, mySid);
  }

  // ─────────── Center: phase text + timer ───────────

  private renderCenter(state: NetworkState, now: number): void {
    const phase = state.phase ?? 'waiting';
    const endsAt = state.phaseEndsAt ?? 0;
    const remainMs = endsAt > 0 ? Math.max(0, endsAt - now) : 0;

    let main = '';
    let sub = '';

    switch (phase) {
      case 'waiting':
        main = 'WAITING FOR PLAYERS';
        break;
      case 'countdown': {
        // Show the seconds remaining as a big neon counter. Future
        // cyberpunk "3-2-1" hologram can replace the styling without
        // changing the data flow.
        const secs = Math.max(1, Math.ceil(remainMs / 1000));
        main = String(secs);
        sub = 'STARTING';
        break;
      }
      case 'playing':
        main = formatRoundClock(remainMs);
        break;
      case 'ended': {
        const winner = this.winnerLabel(state);
        main = winner ? `WINNER: ${winner}` : 'ROUND OVER';
        sub = `NEXT ROUND IN ${Math.ceil(remainMs / 1000)}S`;
        break;
      }
    }

    if (!main && !sub) {
      this.centerEl.classList.add('hidden');
      return;
    }
    this.centerEl.classList.remove('hidden');
    // Simple innerHTML write: the small tag is the only HTML we inject
    // and `sub` content is our own — no XSS surface here.
    this.centerEl.innerHTML = sub ? `${main}<small>${sub}</small>` : main;
  }

  /** Short label for the winning player: color dot + short sessionId. */
  private winnerLabel(state: NetworkState): string {
    const id = state.winnerId ?? '';
    if (!id) return '';
    const winner = state.players.get(id);
    if (!winner) return id.slice(0, 4).toUpperCase();
    // Inline color swatch using a unicode bullet — no extra span needed.
    return `${id.slice(0, 4).toUpperCase()} (${winner.score.toFixed(1)})`;
  }

  // ─────────── Scoreboard ───────────

  private renderScores(state: NetworkState, mySid: string): void {
    // Snapshot to a sortable array. Players map size is tiny (≤ 6 for
    // standard modes, ≤ 20 planned for open mode) — O(N log N) sort each
    // frame is imperceptible.
    const sorted: [string, NetworkPlayer][] = [];
    state.players.forEach((p, sid) => sorted.push([sid, p]));
    sorted.sort((a, b) => (b[1].score ?? 0) - (a[1].score ?? 0));

    const leaderScore = sorted.length > 0 ? sorted[0][1].score ?? 0 : 0;
    // Leader highlight is suppressed when nobody has scored yet — otherwise
    // the first row always glows leader-bold even at 0 points, which reads
    // as noise. Require at least one point on the board.
    const hasLeader = leaderScore > 0;

    for (const [sid, player] of sorted) {
      let row = this.scoreRows.get(sid);
      if (!row) {
        row = this.createScoreRow();
        this.scoreRows.set(sid, row);
      }
      // Text + color updates every frame. DOM keeps node identity → no
      // reflow thrash.
      row.dotEl.style.color = player.color ?? '#ffffff';
      row.labelEl.textContent = sid.slice(0, 4).toUpperCase();
      row.scoreEl.textContent = (player.score ?? 0).toFixed(1);
      row.el.classList.toggle('self', sid === mySid);
      row.el.classList.toggle(
        'leader',
        hasLeader && (player.score ?? 0) === leaderScore,
      );
      // Reorder: appendChild on an existing node moves it. One call per
      // row each frame is cheap and handles score swaps automatically.
      this.scoresEl.appendChild(row.el);
    }
  }

  private createScoreRow(): ScoreRow {
    const el = document.createElement('div');
    el.className = 'row';
    const dotEl = document.createElement('span');
    dotEl.className = 'dot';
    dotEl.textContent = '●';
    const labelEl = document.createElement('span');
    const scoreEl = document.createElement('span');
    el.appendChild(dotEl);
    el.appendChild(labelEl);
    el.appendChild(scoreEl);
    return { el, dotEl, labelEl, scoreEl };
  }

  // ─────────── Host start (Teams mode only) ───────────

  /** Build the persistent DOM children of #hud-host-start. Runs lazily
   *  on the first frame the overlay needs to be visible — keeps the
   *  initial DOM lean for solo / non-waiting states. The click handler
   *  is bound here exactly once for the lifetime of the HUD; per-frame
   *  re-binding caused the original "button does nothing" bug. */
  private buildHostStart(): void {
    this.hostStartEl.innerHTML = '';

    this.hostStartLabel = document.createElement('div');
    this.hostStartLabel.className = 'label';

    this.hostStartBtn = document.createElement('button');
    this.hostStartBtn.className = 'start-btn';
    this.hostStartBtn.textContent = 'START';
    this.hostStartBtn.addEventListener('click', () => {
      // Defensive double-check: the server validates host + phase + count
      // anyway, but ignoring clicks on a disabled button keeps the local
      // UX honest and skips a wasted round-trip.
      if (this.hostStartBtn.disabled) return;
      this.room?.send('startRound');
    });

    this.hostStartWaiting = document.createElement('div');
    this.hostStartWaiting.className = 'waiting';
    this.hostStartWaiting.textContent = 'WAITING FOR HOST TO START';

    this.hostStartCount = document.createElement('div');
    this.hostStartCount.className = 'count';

    this.hostStartEl.append(
      this.hostStartLabel,
      this.hostStartBtn,
      this.hostStartWaiting,
      this.hostStartCount,
    );
    this.hostStartBuilt = true;
  }

  /** Render the host-start overlay during `waiting` in Teams mode. The
   *  host sees a clickable START button (disabled below minPlayers); all
   *  other clients see a "WAITING FOR HOST TO START" message. Hidden in
   *  every other phase, and entirely absent in Solo mode (auto-start
   *  removes the need). The button click sends `startRound` — the server
   *  validates host + phase + min-player count before transitioning. */
  private renderHostStart(state: NetworkState, mySid: string): void {
    const phase = state.phase ?? 'waiting';
    if (this.mode !== 'teams' || phase !== 'waiting') {
      this.hostStartEl.classList.add('hidden');
      return;
    }
    if (!this.hostStartBuilt) this.buildHostStart();

    const totalPlayers = state.players.size;
    const hostSid = state.hostSessionId ?? '';
    const isHost = hostSid !== '' && hostSid === mySid;
    const minPlayers = 2; // Teams needs ≥ 2 actual players to be meaningful.
    const enoughPlayers = totalPlayers >= minPlayers;

    this.hostStartEl.classList.remove('hidden');
    // Toggle which view nodes are visible. Persistent nodes — show/hide
    // via inline display so we never thrash the DOM tree (which would
    // also kill the button's click handler).
    this.hostStartLabel.style.display = isHost ? '' : 'none';
    this.hostStartBtn.style.display = isHost ? '' : 'none';
    this.hostStartWaiting.style.display = isHost ? 'none' : '';

    if (isHost) {
      this.hostStartBtn.disabled = !enoughPlayers;
      this.hostStartLabel.textContent = enoughPlayers
        ? 'CLICK TO BEGIN A 10-SECOND COUNTDOWN'
        : `NEED AT LEAST ${minPlayers} PLAYERS`;
    }
    this.hostStartCount.textContent = `PLAYERS: ${totalPlayers}`;
  }

  // ─────────── Spectator chip + counter ───────────

  /** Renders bottom-center HUD content for spectators (and a spectator
   *  count visible to everyone). Three states:
   *    1. No spectators in the room  → hidden
   *    2. Active player + spectators present  → "Spectators: N" small line
   *    3. Local player IS spectator  → big "SPECTATING — round in M:SS"
   *       (or in team mode, last spectator with odd count gets the
   *       "WAITING FOR ONE MORE PLAYER" parity-stuck message instead)
   *  Cases 2 and 3 stack: a spectator viewing also wants to know how
   *  many others are in the same boat. */
  private renderSpectator(state: NetworkState, mySid: string, now: number): void {
    // Walk players in insertion order to find both: total spectator count,
    // and the LAST spectator's sessionId (drives the team-parity message).
    let spectatorCount = 0;
    let lastSpectatorSid = '';
    let mePlayer: NetworkPlayer | undefined;
    state.players.forEach((p, sid) => {
      if (sid === mySid) mePlayer = p;
      if (p.isSpectator) {
        spectatorCount++;
        lastSpectatorSid = sid;
      }
    });

    const meIsSpectator = mePlayer?.isSpectator === true;
    if (spectatorCount === 0 && !meIsSpectator) {
      this.spectatorEl.classList.add('hidden');
      return;
    }
    this.spectatorEl.classList.remove('hidden');

    const counterLine = spectatorCount > 0 ? `Spectators: ${spectatorCount}` : '';

    if (!meIsSpectator) {
      // Case 2: I'm playing; show only the small counter.
      this.spectatorEl.innerHTML = `<small>${counterLine}</small>`;
      return;
    }

    // Case 3: I'm a spectator. Decide which message gets the bold treatment.
    const phase = state.phase ?? 'waiting';
    const endsAt = state.phaseEndsAt ?? 0;
    const isLastSpectator = lastSpectatorSid === mySid;
    const isParityStuck =
      this.mode === 'teams' && spectatorCount % 2 === 1 && isLastSpectator;

    let mainHTML: string;
    if (isParityStuck) {
      mainHTML = `<span class="main parity">WAITING FOR ONE MORE PLAYER</span>`;
    } else if (phase === 'playing' && endsAt > 0) {
      const remainMs = Math.max(0, endsAt - now);
      mainHTML = `<span class="main">SPECTATING — ROUND IN ${formatRoundClock(remainMs)}</span>`;
    } else {
      mainHTML = `<span class="main">SPECTATING — JOINING NEXT ROUND&hellip;</span>`;
    }

    this.spectatorEl.innerHTML = `${mainHTML}<small>${counterLine}</small>`;
  }

  // ─────────── Carry indicator ───────────

  private renderCarry(state: NetworkState, mySid: string): void {
    let count = 0;
    let mass = 0;
    state.items.forEach((it) => {
      if (it.state === 'carried' && it.carrierId === mySid) {
        count++;
        mass += it.mass ?? 0;
      }
    });
    if (count === 0) {
      this.carryEl.classList.add('hidden');
      return;
    }
    this.carryEl.classList.remove('hidden');
    this.carryEl.textContent = `CARRYING ${count} × ${mass.toFixed(1)}KG`;
  }
}

/** MM:SS. Used only during `playing`. Zero-padded seconds, bare minutes. */
function formatRoundClock(ms: number): string {
  const totalSec = Math.ceil(ms / 1000);
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${mm}:${ss.toString().padStart(2, '0')}`;
}
