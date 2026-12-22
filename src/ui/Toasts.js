// ============================================================
// TOASTS — the one system every pop-up line on the board goes through
// ============================================================
// Every "Ana gained Bodyguard!" / "+5 coins" / "Cabbie already used" line in
// the game used to be a black pill with coloured text, raised by
// UIManager.toast() straight into #toast-box: a different look per colour,
// 15 px text, two at a time with the older one simply deleted, and a rail
// that sat on the active player's edge right over the action buttons.
//
// This module draws them all the same way:
//   - a compact card in the Candy look (Caleb's pick, Dec 19): the card in
//     the colour of the player the line is about, a white rim and a 3D lip,
//     dark bold text, and a white icon chip whose glyph says the KIND (coins,
//     item, buddy, star, event, warning, info);
//   - placed at the top, under whatever HUD is up there (measured, not
//     guessed, so it is right in every HUD mode and orientation), safe-area
//     aware, and never on the dice callout, the turn banner or a button;
//   - two on screen at most (one when the band is too short), the rest wait
//     in order; the same line again merges into the one already up;
//   - slide + fade in and out; a plain cut under Reduce Motion;
//   - gone on its own, or at a tap — and the tap still lands on whatever is
//     underneath, because the cards never take pointer events;
//   - a move waits for them (whenClear): the token starts walking only once
//     the cards are gone, on their timer or at a tap anywhere.
//
// Who calls it: only UIManager.toast() (which keeps its own "wait while the
// board is moving" queue in front of this one). No game state is written
// here; nothing animates per frame — timers and CSS transitions only.

import { state } from '../core/GameState.js';
import { PLAYER_SLOTS } from '../config/GameConfig.js';
import { SCENE } from '../config/SceneTiming.js';

const MAX_VISIBLE = 2;
const MAX_WAITING = 6;
const GAP = 8;
// A line seen this recently is the same event said twice (a client replaying
// the host's copy of a line it also drew itself, a handler firing twice).
const SAME_EVENT_MS = 3000;

// Kind → icon chip colour and glyph (inline SVG, so it never depends on the
// device having an emoji font).
const KINDS = {
    coins: { tone: '#fbbf24', svg: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 7.5v9M9.6 9.6h3.6a1.6 1.6 0 0 1 0 3.2h-2.4a1.6 1.6 0 0 0 0 3.2h3.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' },
    item:  { tone: '#c084fc', svg: '<path d="M6 9h12l-1 10.5H7z" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/><path d="M9 9V7.5a3 3 0 0 1 6 0V9" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>' },
    buddy: { tone: '#38bdf8', svg: '<circle cx="9" cy="9" r="3" fill="currentColor"/><circle cx="16.5" cy="10" r="2.4" fill="currentColor"/><path d="M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5zM14.6 19c-.2-1.7-.8-3-1.7-4 .9-.6 2-.9 3.1-.9 2.2 0 3.9 1.4 4.4 4.9z" fill="currentColor"/>' },
    star:  { tone: '#e879f9', svg: '<path d="M12 3.6l2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.5l-5.1 2.8 1.1-5.7-4.3-4 5.8-.7z" fill="currentColor"/>' },
    event: { tone: '#fb923c', svg: '<path d="M13.2 3 5.5 13.4h5.4L9.8 21l8.7-11h-5.6z" fill="currentColor"/>' },
    warn:  { tone: '#f87171', svg: '<path d="M12 4 21 19.5H3z" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/><path d="M12 10v4.2" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17" r="1.3" fill="currentColor"/>' },
    info:  { tone: '#94a3b8', svg: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.3"/><path d="M12 11v5.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="7.8" r="1.4" fill="currentColor"/>' },
};
export const TOAST_KINDS = Object.keys(KINDS);

const _LEAD_EMOJI = /^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*/u;

// The red the game uses for "no" lines.
const _RED = /^#(ef4444|f87171|dc2626)$/i;

/**
 * What a line is about, from its words (callers never had to say, and the 50
 * call sites stay as they are). `opts.kind` wins when a caller does say.
 */
export function kindOf(msg, color) {
    const m = String(msg || '');
    // A duel's result is about what changed hands (coins, a Shard), not the duel.
    if (/⚔️|DUEL!|BREAKS THROUGH|gate holds|Gate open|Office joins|Cursed Die|Anchor|Full Circuit|goes first|Welcome back|Ante up/.test(m)) return 'event';
    if (/Shard|\bStars?\b|bond/i.test(m)) return 'star';
    if (_RED.test(color || '') && !/stole/i.test(m)) return 'warn';
    if (/already|first!|failed|nothing|no items|inventory empty|stayed put/i.test(m)) return 'warn';
    if (/Buddy|Bodyguard|Cabbie|stole|has left|brushed past|gained/i.test(m)) return 'buddy';
    if (/coins?\b|\+\d|interest|Lifted|reward/i.test(m)) return 'coins';
    if (/used|bought|grabbed|dropped|Custom Dice|Left the|\bitem/i.test(m)) return 'item';
    return 'info';
}

// The acting seat: the player named earliest in the line, else whoever is up.
// Outside a match (menus) there is no seat and the card has no accent.
function _seatOf(msg, opts) {
    if (typeof opts.seat === 'number') return opts.seat;
    const ps = state.players || [];
    if (!ps.length || state.gameState === 'INIT' && !state.gameStarted) return -1;
    let best = -1, at = Infinity;
    ps.forEach((p, i) => {
        if (!p || !p.name) return;
        const k = msg.indexOf(p.name);
        if (k >= 0 && (k < at || (k === at && p.name.length > ps[best].name.length))) { at = k; best = i; }
    });
    if (best >= 0) return best;
    return ps[state.activePlayer] ? state.activePlayer : -1;
}

const _visible = [];   // { el, msg, timer }
const _gates = [];     // moves waiting for the cards to go (whenClear)
let _gateTimer = 0;
// However many lines are queued, a move never waits longer than this.
const GATE_MAX_MS = 10000;
const _waiting = [];   // { msg, color, kind, seat }
const _recent = new Map();   // msg → time last shown
let _wired = false;
let _qaAvoid = null;

function _box() { return document.getElementById('toast-box'); }
function _reduce() { return !!(document.body && document.body.classList.contains('reduce-motion')); }

function _wire() {
    if (_wired) return;
    _wired = true;
    window.addEventListener('resize', () => _place(), { passive: true });
    // Tap-to-dismiss without ever eating the tap: the cards have
    // pointer-events:none, so the press goes to whatever is under them (a
    // button still fires, the board still inspects the tile) and this
    // capture-phase look just clears the card it landed on.
    document.addEventListener('pointerdown', e => {
        if (!_visible.length) return;
        // A move is waiting on the cards: a tap anywhere clears them all.
        if (_gates.length) { _visible.filter(t => !t.leaving).forEach(_dismiss); return; }
        const v = _visible.find(t => {
            const r = t.el.getBoundingClientRect();
            return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        });
        if (v) _dismiss(v);
    }, { capture: true, passive: true });
}

/** Show a line. Same signature as UIManager.toast(); opts: { kind, seat }. */
export function show(msg, color, opts = {}) {
    msg = String(msg == null ? '' : msg);
    if (!msg || !_box()) return;
    _wire();
    const now = performance.now();
    // Merge: already up → restart its clock and give it a nudge; already
    // waiting → nothing to add; just shown → the same event again.
    const up = _visible.find(t => t.msg === msg && !t.leaving);
    if (up) { _arm(up); up.el.classList.remove('tst-bump'); void up.el.offsetWidth; up.el.classList.add('tst-bump'); return; }
    if (_waiting.some(t => t.msg === msg)) return;
    const last = _recent.get(msg);
    if (last && now - last < SAME_EVENT_MS) return;
    const kind = KINDS[opts.kind] ? opts.kind : kindOf(msg, color);
    const t = { msg, color, kind, seat: _seatOf(msg, opts) };
    _waiting.push(t);
    while (_waiting.length > MAX_WAITING) _waiting.shift();
    _pump();
}

/** Take everything down at once (match end, QA). */
export function clearAll() {
    _waiting.length = 0;
    _visible.splice(0).forEach(t => { clearTimeout(t.timer); t.el.remove(); });
    _recent.clear();
    const b = _box();
    if (b) b.innerHTML = '';
    _openGates();
}

/** Is a card up, or waiting its turn to go up? */
export function busy() { return _visible.some(t => !t.leaving) || _waiting.length > 0; }

/**
 * Run `cb` once no card is up or waiting (Caleb, Dec 19: a character doesn't
 * start moving while a pop-up is still being read). The cards still go on
 * their own timer, a tap anywhere clears the ones that are up, and after
 * GATE_MAX_MS the move goes regardless. With nothing up, `cb` runs now.
 */
export function whenClear(cb) {
    if (!busy()) { cb(); return; }
    _gates.push(cb);
    if (!_gateTimer) _gateTimer = setTimeout(_openGates, GATE_MAX_MS);
}
export function gatesWaiting() { return _gates.length; }

function _openGates() {
    clearTimeout(_gateTimer);
    _gateTimer = 0;
    _gates.splice(0).forEach(f => { try { f(); } catch (e) { console.error('[Toasts] gate', e); } });
}
function _checkGates() { if (_gates.length && !busy()) _openGates(); }

export function visibleCount() { return _visible.filter(t => !t.leaving).length; }
export function waitingCount() { return _waiting.length; }

/** QA: pretend something sits at this screen point that the rail must leave clear. */
export function qaAvoidPoint(p) { _qaAvoid = p || null; _place(); }

function _pump() {
    // Cards someone deleted from outside (tests, a screen wipe) are gone.
    for (let i = _visible.length - 1; i >= 0; i--) if (!_visible[i].el.isConnected) { clearTimeout(_visible[i].timer); _visible.splice(i, 1); }
    // A card still folding away hands over first: the next one slides in
    // from above, and would ride over it.
    if (_visible.some(t => t.leaving)) return;
    const room = _place();
    while (_waiting.length && _visible.filter(t => !t.leaving).length < room) _raise(_waiting.shift());
}

function _raise(t) {
    const box = _box();
    if (!box) return;
    const k = KINDS[t.kind] || KINDS.info;
    const el = document.createElement('div');
    el.className = `toast tst tst-${t.kind}`;
    el.setAttribute('role', t.kind === 'warn' ? 'alert' : 'status');
    el.style.setProperty('--tst-tone', k.tone);
    el.style.setProperty('--tst-seat', t.seat >= 0 && PLAYER_SLOTS[t.seat] ? PLAYER_SLOTS[t.seat].hex : 'rgba(255,255,255,.28)');
    // The card is the colour of the player it is about (Caleb, Dec 19). Outside
    // a match there is no player, and it keeps the kind's colour.
    if (t.seat >= 0 && PLAYER_SLOTS[t.seat]) el.style.setProperty('--tst-face', PLAYER_SLOTS[t.seat].hex);
    const ic = document.createElement('span');
    ic.className = 'tst-ic';
    ic.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${k.svg}</svg>`;
    const tx = document.createElement('span');
    tx.className = 'tst-tx';
    // The chip is the line's icon now; a leading emoji would say it twice.
    tx.textContent = t.msg.replace(_LEAD_EMOJI, '') || t.msg;
    el.append(ic, tx);
    box.appendChild(el);
    const v = { el, msg: t.msg, timer: 0, leaving: false };
    _visible.push(v);
    _recent.set(t.msg, performance.now());
    if (_recent.size > 40) _recent.delete(_recent.keys().next().value);
    _place();
    // Commit the start state, then enter. A forced style flush rather than
    // waiting on frames: on a slow GPU two frames can be a third of a second
    // of a card sitting there invisible.
    void el.offsetWidth;
    el.classList.add('tst-in');
    _arm(v);
}

// How long a card stays: the game's toast beat, a little longer for a long
// line, and no longer than the beat when others are queued behind it.
function _arm(v) {
    clearTimeout(v.timer);
    const base = SCENE.TOAST || 2600;
    const extra = Math.min(1400, Math.max(0, v.msg.length - 28) * 25);
    const ms = _waiting.length ? base : base + extra;
    v.timer = setTimeout(() => _dismiss(v), ms);
}

function _dismiss(v) {
    if (v.leaving) return;
    v.leaving = true;
    clearTimeout(v.timer);
    // The last card going lets a waiting move set off now, while it fades.
    _checkGates();
    const el = v.el;
    const done = () => {
        const i = _visible.indexOf(v);
        if (i >= 0) _visible.splice(i, 1);
        el.remove();
        _pump();
        _checkGates();
    };
    if (_reduce() || !el.isConnected) { done(); return; }
    // Fade out, then fold its height so the card below slides up into place
    // rather than jumping.
    el.style.height = el.offsetHeight + 'px';
    void el.offsetWidth;
    el.classList.remove('tst-in');
    el.classList.add('tst-out');
    el.style.height = '0px';
    setTimeout(done, 260);
}

// Everything the rail must never sit on. Measured each time a card goes up
// or comes down — a handful of rects, no per-frame work.
const AVOID = [
    '#ui-layer .hud-bar', '#hud-rivals', '#round-counter', '#board-event-pill', '#contracts-strip', '#star-strip',
    '#ui-layer .hud-icon', '#ui-layer .action-row', '.bounty-chip', '#junction-dock', '#status-row',
    '#roll-callout .rc-card', '#turn-banner .tb-card.tb-active', '#space-info-card',
    '#modal-overlay.act .modal-box',
];

function _shown(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return null;
    return r;
}

/**
 * Put the rail at the reader's top edge, just under the HUD, and say how many
 * cards fit there. Tabletop, Player 2's turn: the same thing from their side
 * of the table — at the bottom, turned to face them.
 */
function _place() {
    const box = _box();
    if (!box) return MAX_VISIBLE;
    const vw = innerWidth, vh = innerHeight;
    const flip = document.body.classList.contains('tabletop-p2-turn');
    const railW = Math.min(vw * 0.92, 400);
    const x0 = (vw - railW) / 2, x1 = x0 + railW;
    let near = 0, far = vh;      // in the reader's frame: near = top edge
    AVOID.forEach(sel => document.querySelectorAll(sel).forEach(el => {
        const r = _shown(el);
        if (!r || r.right <= x0 || r.left >= x1) return;
        // Into the reader's frame.
        const top = flip ? vh - r.bottom : r.top;
        const bot = flip ? vh - r.top : r.bottom;
        if ((top + bot) / 2 < vh * 0.42) near = Math.max(near, bot);
        else far = Math.min(far, top);
    }));
    if (_qaAvoid) {
        const y = flip ? vh - _qaAvoid.y : _qaAvoid.y;
        if (y < vh * 0.42) near = Math.max(near, y + 24); else far = Math.min(far, y - 24);
    }
    // Never pushed past the middle: a top stack that tall is a card, not HUD.
    const y = Math.round(Math.min(near, vh * 0.5) + GAP);
    box.style.left = '50%';
    box.style.width = railW + 'px';
    box.style.maxWidth = 'none';
    if (flip) {
        box.style.top = 'auto';
        box.style.bottom = `max(calc(env(safe-area-inset-bottom, 0px) + ${GAP}px), ${y}px)`;
        box.style.transform = 'translateX(-50%) rotate(180deg)';
    } else {
        box.style.bottom = 'auto';
        box.style.top = `max(calc(env(safe-area-inset-top, 0px) + ${GAP}px), ${y}px)`;
        box.style.transform = 'translateX(-50%)';
    }
    box.dataset.edge = flip ? 'bottom' : 'top';
    const cardH = (_visible[0] && _visible[0].el.offsetHeight) || 50;
    const band = far - GAP - y;
    return band >= cardH * 2 + GAP ? MAX_VISIBLE : 1;
}
