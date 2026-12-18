// ============================================================
// BOT DUEL CARD — two computers fight, the table reads the result
// ============================================================
// Caleb: "if two bots are dueling, I do not need to watch that. Show their
// choice of who they play against, then show the victor."
//
// So a duel with no person in it never opens a minigame. The board keeps the
// screen and this one card says the whole thing in two beats:
//
//   face     who stepped into the ring, who they picked, and the stake
//   result   the winner, and the coins that crossed over
//
// It is drawn from DATA only — seat numbers and a coin count — because it is
// played through Fx (engine/Fx.js 'botDuel'), so a phone that joined draws the
// same card from the same numbers. The timing belongs to the host's Director;
// this module only shows what it is told and takes itself down. A safety timer
// takes the card down if the 'clear' beat never arrives (a client that missed
// it, a match abandoned mid-card), so it can never sit over a board forever.
//
// One element, built once, reused. No per-frame work: the only motion is a
// CSS pop on each beat, which body.reduce-motion already flattens.
// ============================================================

import { state } from '../core/GameState.js';
import { PLAYER_SLOTS } from '../config/GameConfig.js';
import * as HudLook from './HudLook.js';

const SAFETY_MS = 7000;

let _el = null;
let _safety = null;

// The styles live in their own file, linked once when this module loads so the
// first card is never drawn unstyled. Kept out of index.html so the card is
// one self-contained piece.
(function _linkStyles() {
    try {
        if (typeof document === 'undefined' || document.getElementById('bdc-css')) return;
        const l = document.createElement('link');
        l.id = 'bdc-css'; l.rel = 'stylesheet'; l.href = 'css/botduel.css';
        document.head.appendChild(l);
    } catch (e) { /* no DOM — nothing to style */ }
})();

function _esc(t) {
    return String(t == null ? '' : t)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const _hex  = seat => (PLAYER_SLOTS[seat] || PLAYER_SLOTS[0]).hex;
const _name = seat => (state.players[seat] && state.players[seat].name) || `Player ${seat + 1}`;
const _coins = n => `${n} coin${n === 1 ? '' : 's'}`;

function _build() {
    if (_el) return _el;
    _el = document.createElement('div');
    _el.id = 'bot-duel-card';
    _el.setAttribute('role', 'status');
    _el.setAttribute('aria-live', 'polite');
    _el.innerHTML =
        '<div class="bdc-badge">⚔️</div>' +
        '<div class="bdc-title">BOT DUEL</div>' +
        '<div class="bdc-row">' +
            '<div class="bdc-side" data-side="a"><span class="bdc-port"></span><span class="bdc-name"></span><span class="bdc-delta"></span></div>' +
            '<div class="bdc-vs">VS</div>' +
            '<div class="bdc-side" data-side="b"><span class="bdc-port"></span><span class="bdc-name"></span><span class="bdc-delta"></span></div>' +
        '</div>' +
        '<div class="bdc-line"></div>';
    document.body.appendChild(_el);
    return _el;
}

function _side(which, seat) {
    const s = _el.querySelector(`.bdc-side[data-side="${which}"]`);
    s.style.setProperty('--seat', _hex(seat));
    s.dataset.seat = String(seat);
    HudLook.paintPortrait(s.querySelector('.bdc-port'), seat, state.players[seat]);
    s.querySelector('.bdc-name').textContent = _name(seat);
    s.querySelector('.bdc-delta').textContent = '';
    s.classList.remove('is-winner', 'is-loser');
    return s;
}

// Restart the pop on every beat: drop the class, force a style read, put it back.
function _pop() {
    _el.classList.remove('bdc-pop');
    void _el.offsetWidth;
    _el.classList.add('bdc-pop');
}

function _armSafety() {
    clearTimeout(_safety);
    _safety = setTimeout(hide, SAFETY_MS);
}

/**
 * Beat one: `a` stepped onto the duel square and picked `b`; `stake` coins each.
 */
export function showFace({ a, b, stake }) {
    if (!state.players[a] || !state.players[b]) return;
    _build();
    _el.classList.remove('is-result');
    _el.dataset.phase = 'face';
    _side('a', a);
    _side('b', b);
    _el.querySelector('.bdc-title').textContent = 'BOT DUEL';
    _el.querySelector('.bdc-line').innerHTML =
        `<b style="color:${_hex(a)}">${_esc(_name(a))}</b> challenges ` +
        `<b style="color:${_hex(b)}">${_esc(_name(b))}</b>` +
        (stake > 0 ? `<span class="bdc-stake">for ${_coins(stake)} 🪙</span>` : '');
    _el.style.display = 'flex';
    _pop();
    _armSafety();
}

/**
 * Beat two: `winner` took `coins` off the other one. Draws both sides again
 * from the seats, so a phone that missed beat one still gets a whole card.
 */
export function showResult({ a, b, winner, coins }) {
    if (!state.players[a] || !state.players[b] || (winner !== a && winner !== b)) return;
    _build();
    const loser = winner === a ? b : a;
    const sa = _side('a', a), sb = _side('b', b);
    const sw = winner === a ? sa : sb, sl = winner === a ? sb : sa;
    sw.classList.add('is-winner');
    sl.classList.add('is-loser');
    sw.querySelector('.bdc-delta').textContent = coins > 0 ? `+${coins} 🪙` : '👑';
    sl.querySelector('.bdc-delta').textContent = coins > 0 ? `−${coins} 🪙` : '';
    _el.classList.add('is-result');
    _el.dataset.phase = 'result';
    _el.querySelector('.bdc-title').textContent = 'DUEL WON';
    _el.querySelector('.bdc-line').innerHTML =
        `<b style="color:${_hex(winner)}">${_esc(_name(winner))}</b> wins` +
        (coins > 0 ? ` <span class="bdc-stake">${_coins(coins)} from ${_esc(_name(loser))}</span>` : '!');
    _el.style.display = 'flex';
    _pop();
    _armSafety();
}

export function hide() {
    clearTimeout(_safety); _safety = null;
    if (!_el) return;
    _el.style.display = 'none';
    _el.dataset.phase = '';
    _el.classList.remove('bdc-pop', 'is-result');
}

/** For the probe: what the card is saying right now. */
export function readout() {
    if (!_el || _el.style.display === 'none') return null;
    const side = w => {
        const s = _el.querySelector(`.bdc-side[data-side="${w}"]`);
        return { seat: +s.dataset.seat, name: s.querySelector('.bdc-name').textContent,
                 delta: s.querySelector('.bdc-delta').textContent,
                 winner: s.classList.contains('is-winner') };
    };
    return { phase: _el.dataset.phase, a: side('a'), b: side('b'),
             line: _el.querySelector('.bdc-line').textContent };
}
