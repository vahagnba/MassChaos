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

  private centerEl: HTMLElement;
  private scoresEl: HTMLElement;
  private carryEl: HTMLElement;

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
  }

  /** Same lifecycle pattern as ItemRenderer — main.ts calls this once
   *  the Colyseus room has joined. Before this is called, update() is
   *  a no-op. */
  attachRoom(room: Room<NetworkState>): void {
    this.room = room;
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
      case 'countdown':
        // Reserved empty slot for future cyberpunk hologram. Deliberately
        // blank today — the scoreboard keeps the HUD from feeling empty.
        main = '';
        break;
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
