// ============================================================
// TEMPO — how fast a bot's turn plays.
// ============================================================
// Caleb, Dec 24: "make it 100 times better", weighted to pacing. Every beat
// of a bot's turn is paced to be read (SceneTiming.js), which is right for
// what the bot gets and slow for everything around it: about 16 s a bot turn,
// so 45 s or more of watching between your own turns at four seats.
//
// Two ways to hurry a bot, neither of which touches your own turn:
//   - Settings › Fast bot turns: every bot turn plays at 2×.
//   - Hold a finger anywhere on the board during a bot's turn: 3× while held,
//     with a "⏩" pill so you can see it working. Let go and it slows back.
// The rate scales the Director's beats (core/Director.js) and the board's
// animations (Renderer's activeAnims). Online matches always play at 1×:
// every phone has to see the same turn at the same pace.
// ============================================================

import { state } from './GameState.js';
import * as Settings from './Settings.js';

export const HOLD_RATE = 3;
export const FAST_RATE = 2;
const HOLD_DELAY_MS = 220;      // a press shorter than this is a tap, not a hold
const BOARD_STATES = new Set(['PRE_ROLL', 'ROLLING', 'MOVING', 'ACKNOWLEDGE', 'SHOP', 'GATE', 'BOUNTIES']);

let _held = false;
let _rate = 1;
const _subs = [];

/** Is a bot's turn on, in a local match? */
function _botTurn() {
    if (!state.gameStarted || state.localSeat !== null || state.netReplica) return false;
    const p = state.players && state.players[state.activePlayer];
    if (!p || !p.isBot || state.mgActive) return false;
    // The board only: not a minigame's intro or result, not the end.
    return BOARD_STATES.has(state.gameState);
}

/** The rate right now: 1, FAST_RATE or HOLD_RATE. */
export function rate() { return _rate; }

/** Work the rate out again (on a hold, a release, a turn changing hands, a setting). */
export function refresh() {
    let r = 1;
    if (_botTurn()) {
        if (_held) r = HOLD_RATE;
        else if (Settings.get('fastBots')) r = FAST_RATE;
    }
    if (r === _rate) return;
    const was = _rate;
    _rate = r;
    _subs.forEach(fn => { try { fn(r, was); } catch (e) {} });
    _pill();
}

/** fn(rate, was) whenever the rate changes. */
export function onChange(fn) { _subs.push(fn); }

export function isHeld() { return _held; }

// ---- The hold ---------------------------------------------------------------
let _pillEl = null, _timer = null, _wired = false;

function _pill() {
    if (!_pillEl) {
        const css = document.createElement('style');
        css.textContent = `
#tempo-pill { position: fixed; left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 104px); z-index: 240; white-space: nowrap;
    transform: translateX(-50%); display: none; pointer-events: none; padding: 6px 14px; border-radius: 999px;
    background: rgba(14,11,30,.86); border: 1px solid rgba(255,255,255,.22); color: #fde68a;
    font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; font-size: calc(18px * var(--ts, 1)); letter-spacing: 1.5px;
    box-shadow: 0 6px 18px rgba(0,0,0,.45); }
#tempo-pill.up { display: block; animation: tp-pop .18s ease-out both; }
@keyframes tp-pop { from { opacity: 0; transform: translateX(-50%) scale(.85); } to { opacity: 1; transform: translateX(-50%); } }
body.reduce-motion #tempo-pill.up { animation: none; }`;
        document.head.appendChild(css);
        _pillEl = document.createElement('div');
        _pillEl.id = 'tempo-pill';
        _pillEl.setAttribute('role', 'status');
        document.body.appendChild(_pillEl);
    }
    const up = _rate > 1;
    _pillEl.textContent = _rate >= HOLD_RATE ? '⏩ 3× SPEED' : '⏩ FAST BOTS';
    _pillEl.classList.toggle('up', up && (_held || _rate === FAST_RATE));
}

function _down(e) {
    if (!_botTurn()) return;
    // A press on a control (pause, the map, a card's button) is for that control.
    if (e.target && e.target.closest && e.target.closest('button, a, input, select, [role="button"], .modal-box')) return;
    clearTimeout(_timer);
    _timer = setTimeout(() => { _held = true; refresh(); }, HOLD_DELAY_MS);
}
function _up() {
    clearTimeout(_timer); _timer = null;
    if (!_held) return;
    _held = false;
    refresh();
}

/** Listen for the hold, and for anything that should change the rate. Once. */
export function init() {
    if (_wired || typeof document === 'undefined') return;
    _wired = true;
    document.addEventListener('pointerdown', _down, true);
    ['pointerup', 'pointercancel', 'blur'].forEach(k => (k === 'blur' ? window : document).addEventListener(k, _up, true));
    document.addEventListener('visibilitychange', _up);
    try { Settings.onChange(() => refresh()); } catch (e) {}
    // The turn changing hands, a minigame starting: cheap enough to poll.
    setInterval(refresh, 200);
}

/** For tests: a hold without a finger. */
export function setHeldForTests(on) { _held = !!on; refresh(); }
