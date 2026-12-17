// ============================================================
// DOUBLE COINS — what the table sees of it
// ============================================================
// The rule and the paying live in core/DoubleCoins.js. This is the saying-so:
//
//   THE INTRO CARD   a gold "DOUBLE COINS!" badge under the game's name, on
//                    the shared-screen card (#mg-intro-double) and on the
//                    across-phones card (#solo-double, see SoloRound.js).
//   THE COINS SCREEN every card shows the sum — "10 ×2 = 20" — and its total
//                    with the top-up already in it.
//
// The shared-screen scoreboard is drawn by claw-core, which CLAWGames shares,
// so it is not changed for this. Instead this watches #minigame-layer for the
// scoreboard to arrive — only while a doubled game is in hand, one childList
// observer, gone the moment the game ends — pays the top-up at that instant
// and writes the doubling onto the cards claw-core drew.
// ============================================================

import { state } from '../core/GameState.js';
import { DOUBLE_MULT } from '../core/DoubleCoins.js';

const _el = id => document.getElementById(id);

/** The badge on the shared-screen intro card. */
export function setIntroBadge(on) {
    const b = _el('mg-intro-double');
    if (b) b.style.display = on ? '' : 'none';
}

/** "10 ×2 = 20" — the one way the sum is written everywhere. */
export function sumText(base, mult = DOUBLE_MULT) {
    return `${base} ×${mult} = ${base * mult}`;
}

let _obs = null;

/**
 * While a doubled game is on the shared screen, wait for its scoreboard.
 *
 * `pay()` returns [{ seat, base, coins }] once the game has paid (or null), and
 * `seatOf(slot)` says which seat each card belongs to — claw-core draws one
 * card per SLOT, in slot order, in each of its two panels.
 */
export function watchScoreboard(pay, seatOf) {
    unwatch();
    const layer = _el('minigame-layer');
    if (!layer || typeof MutationObserver === 'undefined') return;
    _obs = new MutationObserver(() => {
        const scr = layer.querySelector(':scope > .mg-score-screen');
        if (!scr || scr.dataset.dbl) return;
        const rows = pay();
        if (!rows) return;            // nothing paid yet: not a real result
        scr.dataset.dbl = '1';
        _decorate(scr, rows, seatOf);
    });
    _obs.observe(layer, { childList: true });
}

export function unwatch() {
    if (_obs) { _obs.disconnect(); _obs = null; }
}

function _decorate(scr, rows, seatOf) {
    const bySeat = {};
    rows.forEach(r => { bySeat[r.seat] = r; });
    scr.classList.add('mg-sc-doubled');
    scr.querySelectorAll('.mg-sc-panel').forEach(panel => {
        const sub = panel.querySelector('.mg-sc-sub');
        if (sub && !panel.querySelector('.mg-sc-double')) {
            const tag = document.createElement('div');
            tag.className = 'mg-sc-double bfont';
            tag.textContent = `🪙 DOUBLE COINS ×${DOUBLE_MULT}`;
            sub.after(tag);
        }
        panel.querySelectorAll('.mg-sc-card').forEach((card, slot) => {
            const seat = seatOf(slot);
            const r = bySeat[seat];
            const p = state.players[seat];
            if (!r || !p) return;
            // The total on the card was drawn before the top-up went in.
            const total = card.querySelector('.mg-sc-coins');
            if (total && total.firstChild && total.firstChild.nodeType === 3) total.firstChild.nodeValue = String(p.coins);
            const line = document.createElement('span');
            line.className = 'mg-sc-line mg-sc-x2';
            line.innerHTML = r.base > 0 ? `🪙 <b>${sumText(r.base)}</b>` : 'nothing to double';
            // Above the "minigames won" line, which is always the card's last.
            const last = card.lastElementChild;
            if (last && last.classList.contains('mg-sc-dim')) card.insertBefore(line, last);
            else card.appendChild(line);
        });
    });
}
