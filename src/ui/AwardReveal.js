// ============================================================
// AWARD REVEAL — the bonus awards, one card each, before the winner
// ============================================================
// A short beat between the last turn and the win screen: "BONUS AWARDS", then
// each drawn award (src/core/Awards.js) on its own card with who took it and
// the coins. Each card stays about 2.4 s; a tap anywhere moves on, and SKIP
// goes straight to the win screen. Reduce Motion drops the pop-in. On a
// tabletop phone the card is drawn twice, the far copy turned 180°, so both
// sides read it at once (the SHARED rule in DualRead.js).
//
// View only: nothing here changes the match, so nothing goes through
// Commands.js, and every phone online runs its own reveal of the host's awards.
// ============================================================

import { state } from '../core/GameState.js';
import { awardById } from '../config/BonusAwards.js';
import { PLAYER_SLOTS } from '../config/GameConfig.js';

const CARD_MS = 2400;
let _el = null, _timer = 0, _done = null, _queue = [], _i = 0;

function _esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function _root() {
    if (_el && _el.isConnected) return _el;
    _el = document.createElement('div');
    _el.id = 'award-reveal';
    _el.setAttribute('role', 'dialog');
    _el.setAttribute('aria-label', 'Bonus awards');
    _el.addEventListener('click', e => {
        if (e.target.closest('.ar-skip')) { finish(); return; }
        _next();
    });
    document.body.appendChild(_el);
    return _el;
}

function _cardHtml(aw) {
    const def = awardById(aw.id);
    if (!def) return '';
    const names = aw.winners.map(seat => {
        const p = state.players.find(q => q.id === seat);
        const hex = (PLAYER_SLOTS[seat] || PLAYER_SLOTS[0]).hex;
        return `<span class="ar-who" style="--pc:${hex}">${_esc(p ? p.name : 'Player ' + (seat + 1))}</span>`;
    }).join('');
    return `<div class="ar-card">
        <div class="ar-icon">${def.icon}</div>
        <div class="ar-title bfont">${_esc(def.title.toUpperCase())}</div>
        <div class="ar-desc">${_esc(def.description)} <b>(${aw.value})</b></div>
        <div class="ar-winners">${names}${aw.tie ? '<span class="ar-tie bfont">TIE</span>' : ''}</div>
        <div class="ar-coins bfont">+${def.coins} 🪙${aw.tie ? ' EACH' : ''}</div>
    </div>`;
}

function _paint() {
    const aw = _queue[_i];
    const card = _cardHtml(aw);
    const inner = `<div class="ar-head bfont">BONUS AWARDS</div>${card}<div class="ar-step">${_i + 1} of ${_queue.length}</div>`;
    const two = state.playStyle === 'tabletop';
    _el.className = (two ? 'ar-two' : '') + (_reduce() ? ' ar-still' : '');
    _el.innerHTML = (two ? `<div class="ar-half ar-far">${inner}</div>` : '') +
        `<div class="ar-half">${inner}</div><button class="ar-skip bfont" type="button">SKIP ▸</button>`;
    clearTimeout(_timer);
    _timer = setTimeout(_next, CARD_MS);
}

function _next() {
    if (!_el) return;
    _i++;
    if (_i >= _queue.length) { finish(); return; }
    _paint();
}

function _reduce() {
    try {
        if (document.body.classList.contains('reduce-motion')) return true;
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
}

/** Show `awards` ([{ id, winners, value, tie }]), then call `onDone`. With none, `onDone` runs now. */
export function show(awards, onDone) {
    if (!Array.isArray(awards) || !awards.length || typeof document === 'undefined') { if (onDone) onDone(); return; }
    _queue = awards.slice(); _i = 0; _done = onDone || null;
    _root().style.display = 'flex';
    _paint();
}

/** Close the reveal and run its continuation once. */
export function finish() {
    clearTimeout(_timer); _timer = 0;
    if (_el) { _el.style.display = 'none'; _el.innerHTML = ''; }
    const cb = _done; _done = null;
    if (cb) cb();
}

export function isUp() { return !!(_el && _el.style.display === 'flex'); }
