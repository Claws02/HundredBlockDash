// ============================================================
// SOLO ROUND — the screens around a game played on every phone at once
// ============================================================
// The split-screen chrome in #minigame-layer is built for two people sharing
// one device: two zones, two READY buttons, a status strip mirrored so both
// ends of the table can read it. None of that means anything when four people
// are each holding their own phone and playing the same challenge alone.
//
// So a parallel round gets its own three screens:
//
//   THE CARD      what the game is, how it is played, and who is in it. Every
//                 device shows it, including the ones not playing — a phone
//                 that goes quiet for thirty seconds with no explanation reads
//                 as a crash.
//   THE GAME      only on the phones actually playing.
//   THE BOARD     the scores, ranked, on every phone. This is the bit that
//                 makes it a contest rather than four people playing alone: it
//                 is the first time anybody sees how they did against the rest.
//
// There is no READY gate in front of the game. A gate would mean the slowest
// person to look up decides when everybody starts, and the whole reason this
// works across phones is that nothing has to be simultaneous to the frame — the
// challenge is identical because the seed is, not because the clocks are.

import { state } from '../core/GameState.js';
import { PLAYER_SLOTS } from '../config/GameConfig.js';
import { MG_INFO, MG_NET_INFO, MG_COURSE } from '../claw-core/config/MinigameRegistry.js';
import { createCourseMap } from '../claw-core/minigames/CourseMap.js';
import { sfx } from '../claw-core/engine/AudioManager.js';
import { decorateSolo } from './IntroCard.js';

const _el = id => document.getElementById(id);

function _layer(on) {
    const l = _el('solo-layer');
    if (l) l.style.display = on ? 'flex' : 'none';
}

function _esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function _chip(seat, cls = '') {
    const slot = PLAYER_SLOTS[seat] || PLAYER_SLOTS[0];
    const name = (state.players[seat] && state.players[seat].name) || slot.name;
    return `<span class="sp ${cls}" style="--sp:${slot.hex}">${slot.icon} ${_esc(name)}</span>`;
}

/**
 * The card in front of a round.
 *
 * `onGo` is called when this device is ready to start. A player who is not in
 * the round has nothing to press: they are told who is playing and the card
 * stays up until the scoreboard replaces it.
 */
export function showIntro(type, seats, playing, onGo, opts = {}) {
    const info = MG_INFO[type] || {};
    _layer(true);
    const card = _el('solo-card'), board = _el('solo-board');
    if (card) card.style.display = 'flex';
    if (board) board.style.display = 'none';

    if (_el('solo-icon'))  _el('solo-icon').textContent = info.icon || '🎮';
    if (_el('solo-title')) _el('solo-title').textContent = info.title || 'MINIGAME';
    // A double coins game, as the host decided it (core/DoubleCoins.js). The
    // flag arrives in the announcement; no phone rolls its own.
    if (_el('solo-double')) _el('solo-double').style.display = opts.double ? '' : 'none';
    // The across-phones wording where there is one. MG_INFO's copy was written
    // for two people sharing a screen and talks about "your half" and "three
    // lives each" — which sends somebody looking for a second player who is not
    // there.
    if (_el('solo-desc')) _el('solo-desc').textContent = MG_NET_INFO[type] || info.desc || '';
    if (_el('solo-kicker')) {
        _el('solo-kicker').textContent = playing
            ? (seats.length > 2 ? 'EVERYONE PLAYS AT ONCE' : 'BOTH OF YOU, AT ONCE')
            : 'WATCHING';
    }
    if (_el('solo-players')) {
        _el('solo-players').innerHTML = seats
            .map(s => _chip(s, s === state.localSeat ? 'is-me' : '')).join('');
    }
    if (_el('solo-note')) {
        _el('solo-note').textContent = playing
            ? 'Same challenge on every phone — highest score wins.'
            : 'Sit this one out. The scores come back here.';
    }

    // START IS A VOTE, NOT A GO.
    //
    // It used to take this device's card down and start its game immediately,
    // which meant four phones started four clocks at four different moments —
    // whoever tapped first was already ten seconds in when the last player
    // began. For a round scored by comparing what each player managed in the
    // same time, that is not a fair comparison, and it does not feel like one
    // game either. The press now says "I am ready" and the round begins for
    // everybody at once, when the last of them has said it.
    const go = _el('btn-solo-go');
    if (go) {
        go.style.display = playing ? '' : 'none';
        go.textContent = 'READY';
        go.disabled = false;
        go.classList.remove('is-waiting');
        go.onclick = () => {
            go.disabled = true;
            go.classList.add('is-waiting');
            go.textContent = '✓ READY';
            sfx('ui_confirm');
            if (onGo) onGo();
        };
    }
    if (_el('solo-wait')) _el('solo-wait').textContent = '';
    // The title card: the game's colour band, short rules, the paragraph a tap away.
    decorateSolo(card, type, seats);
}

/**
 * How many are still to press. Repaints the waiting line under the button so a
 * player who has pressed can see WHY nothing is happening yet.
 */
export function markWaiting(n) {
    const el = _el('solo-wait');
    if (!el) return;
    el.textContent = n > 0
        ? `Waiting for ${n} more player${n === 1 ? '' : 's'}…`
        : 'Everybody ready — here we go!';
}

/** The gate opened: take the card down so the game has the layer. */
export function beginNow() {
    _layer(false);
}

// The two screens after a round: the scores, then the coins they earned.
// NetMinigame holds the board for both before the match carries on.
export const SCORE_MS = 4200;
export const COINS_MS = 3400;
let _flipT = null;

/**
 * The scoreboard, then the coins. Every device shows the same table.
 *
 * First screen: each player's exact score, ranked, with a line saying by how
 * much the winner won, so a close round reads as close and a rout as a rout.
 * Second screen, SCORE_MS later: the coins each player takes away.
 */
export function showResults(type, table, winner, tied, paid, coins, double = false) {
    const info = MG_INFO[type] || {};
    _layer(true);
    const card = _el('solo-card'), board = _el('solo-board');
    if (card) card.style.display = 'none';
    if (board) board.style.display = 'flex';
    if (_flipT) { clearTimeout(_flipT); _flipT = null; }

    if (_el('solo-board-kicker')) _el('solo-board-kicker').textContent = 'FINAL SCORE';
    if (_el('solo-board-title')) _el('solo-board-title').textContent = info.title || 'MINIGAME';
    // A DOUBLE COINS game says so on both screens, so the doubled sums on the
    // coins screen never look like a mistake.
    if (_el('solo-board-double')) _el('solo-board-double').style.display = double ? '' : 'none';

    const rows = (table || []).slice().sort((a, b) => b.score - a.score || a.seat - b.seat);
    const best = rows.length ? rows[0].score : 0;
    if (_el('solo-rows')) {
        _el('solo-rows').innerHTML = rows.map((r, i) => {
            const slot = PLAYER_SLOTS[r.seat] || PLAYER_SLOTS[0];
            const win  = r.seat === winner;
            const me   = r.seat === state.localSeat;
            // A zero from somebody who never reported is not the same as a zero
            // from somebody who played badly, and pretending otherwise reads as
            // an insult. It is not distinguishable from here, so a zero is just
            // shown quietly.
            return `<div class="solo-row${win ? ' is-win' : ''}${r.score === 0 ? ' is-quiet' : ''}" style="--sp:${slot.hex}">` +
                   `<span class="sr-rank">${i + 1}</span>` +
                   `<span class="sr-name">${slot.icon} ${_esc(r.name)}${me ? '<span class="sr-you">YOU</span>' : ''}</span>` +
                   `<span class="sr-score">${_esc(_fmt(type, r.score, best))}</span></div>`;
        }).join('');
    }
    const nameOf = seat => (state.players[seat] && state.players[seat].name)
        || ((table || []).find(t => t.seat === seat) || {}).name || 'Nobody';
    if (_el('solo-board-margin')) _el('solo-board-margin').textContent = marginLine(type, rows, winner, tied, nameOf);
    if (_el('solo-board-note')) _el('solo-board-note').textContent = '';
    _courseMap(type, rows);
    sfx('mg_win');

    // Older hosts send no coin list; their board stays on the scores.
    if (!Array.isArray(coins)) return;
    _flipT = setTimeout(() => { _flipT = null; _showCoins(rows, coins, winner, paid, double); }, SCORE_MS);
}

function _showCoins(rows, coins, winner, paid, double = false) {
    const board = _el('solo-board');
    if (!board || board.style.display === 'none') return;
    _courseMap(null);
    if (_el('solo-board-kicker')) _el('solo-board-kicker').textContent = 'COINS';
    if (_el('solo-board-margin')) _el('solo-board-margin').textContent = '';
    const by = new Map(coins.map(c => [c.seat, c]));
    if (_el('solo-rows')) {
        _el('solo-rows').innerHTML = rows.map((r, i) => {
            const slot = PLAYER_SLOTS[r.seat] || PLAYER_SLOTS[0];
            const c = by.get(r.seat) || {};
            const n = c.coins || 0;
            // Doubled, the row shows the sum ("10 ×2 = 20") so the player sees
            // what the game earned and what the double made of it.
            const shown = !n ? '—'
                : double && c.base ? `🪙 ${c.base} ×2 = ${n}`
                : `+${n} 🪙`;
            const me = r.seat === state.localSeat;
            return `<div class="solo-row${r.seat === winner ? ' is-win' : ''}${n ? '' : ' is-quiet'}" style="--sp:${slot.hex}">` +
                   `<span class="sr-rank">${i + 1}</span>` +
                   `<span class="sr-name">${slot.icon} ${_esc(r.name)}${me ? '<span class="sr-you">YOU</span>' : ''}</span>` +
                   `<span class="sr-score sr-coins${double && n ? ' is-x2' : ''}">${shown}</span></div>`;
        }).join('');
    }
    if (_el('solo-board-note')) {
        // A payday game paid everybody, and saying so is the point of it: the
        // person who came last still walked away with something.
        _el('solo-board-note').textContent = (paid || []).length
            ? 'Payday: everyone keeps what they caught, on top of their place.'
            : 'Coins by place.';
    }
    sfx('coin_gain');
}

// Races with a course (Speed Boat) show where everyone got to, under the
// scores, the same river map the race showed. The score each phone sent is
// turned back into a place on the course by MG_COURSE; null takes it down.
function _courseMap(type, rows) {
    const old = document.getElementById('solo-course');
    if (old) old.remove();
    const toP = type && MG_COURSE[type];
    const list = _el('solo-rows');
    if (!toP || !list || !rows || !rows.length) return;
    const map = createCourseMap({});
    map.el.id = 'solo-course';
    map.el.style.margin = '10px 4px 0';
    list.insertAdjacentElement('afterend', map.el);
    map.update(rows.map(r => {
        const slot = PLAYER_SLOTS[r.seat] || PLAYER_SLOTS[0];
        return { id: r.seat, p: toP(r.score), color: slot.hex, label: String(r.name || '').slice(0, 10) };
    }));
}

/** Take everything down. */
export function hide() {
    if (_flipT) { clearTimeout(_flipT); _flipT = null; }
    _courseMap(null);
    _layer(false);
    const go = _el('btn-solo-go');
    if (go) go.onclick = null;
}

// Scores are reported as integers so they can be compared without worrying
// about how any one game counts. Turning them back into something a player can
// read is per game, and so is the line that says by how much the winner won.
//
// The three time trials score a finish as 1000 plus a point for every tenth of
// a second under the cap, and an unfinished run as its share of the course
// (0–1000). So two finishers are apart by (a - b) / 10 seconds.
const RACES = new Set(['kartgp', 'speedboat', 'riftdive']);
const UNITS = {
    steadyhand:  { tenths: true, unit: 's' },
    pancakes:    { tenths: true, unit: ' cm', words: ['centimetre', 'centimetres'] },
    minigolf:    { words: ['point', 'points'] },
    balloonpump: { words: ['point', 'points'] },
    snapstrike:  { words: ['point', 'points'] },
    shellgame:   { words: ['point', 'points'] },
    oddoneout:   { words: ['tile', 'tiles'], suffix: ' found' },
    lootcatch:   { words: ['coin', 'coins'], suffix: ' 🪙' },
    treeclimb:   { words: ['coin', 'coins'], suffix: ' 🪙' },
};

function _fmt(type, score, best) {
    if (RACES.has(type)) {
        if (score < 1000) return `${Math.round(score / 10)}% of the way`;
        if (best >= 1000 && score < best) return `+${((best - score) / 10).toFixed(1)}s`;
        return 'FINISHED';
    }
    const u = UNITS[type];
    if (u && u.tenths) return `${(score / 10).toFixed(1)}${u.unit}`;
    return `${score}${(u && u.suffix) || ''}`;
}

function _gap(type, d) {
    const u = UNITS[type] || {};
    if (u.tenths) return `${(d / 10).toFixed(1)}${u.unit === 's' ? 's' : u.unit}`;
    const w = u.words || ['point', 'points'];
    return `${d} ${d === 1 ? w[0] : w[1]}`;
}

/** One line under the scores: who won, and by how much. */
export function marginLine(type, rows, winner, tied, nameOf) {
    if (!rows || !rows.length) return '';
    const w = nameOf(winner);
    if (rows.length < 2) return `${w} takes the round.`;
    const [a, b] = rows;
    if (tied) return `Level at the top, ${w} takes it on seat order.`;
    if (RACES.has(type)) {
        if (a.score >= 1000 && b.score >= 1000) return `${w} won by ${((a.score - b.score) / 10).toFixed(1)} seconds.`;
        if (a.score >= 1000) return rows.filter(r => r.score >= 1000).length === 1
            ? `${w} was the only one to finish.` : `${w} finished first.`;
        return `Nobody finished. ${w} got furthest, ${Math.round((a.score - b.score) / 10)}% of the course ahead of ${nameOf(b.seat)}.`;
    }
    const d = a.score - b.score;
    return rows.length > 2
        ? `${w} won by ${_gap(type, d)} over ${nameOf(b.seat)}.`
        : `${w} won by ${_gap(type, d)}.`;
}
