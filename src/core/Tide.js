// ============================================================
// TIDE — Tidal Isles' one special rule
// ============================================================
// Every round the tide turns. Round 1 is low tide (the map's `first`), then high, low, high… It is
// a timetable, not a dice roll, so a player can plan for it.
//
//  - At high tide the sandbars are flooded: a fork's sandbar option is shown
//    but can't be chosen. The tide only ever closes the way IN: the island road
//    never closes, a player already on a sandbar wades on, and the boat from
//    Lantern Rock always runs. Nobody can be stranded.
//  - Each low tide a treasure chest washes up on one sandbar space (a different
//    one each time). The first player to land on it takes the coins. The next
//    high tide washes an unclaimed chest away.
//
// state.currentRound counts rounds COMPLETED, so the round being played is
// currentRound + 1 and its tide is indexed by currentRound.
//
// Pure rules on GameState. The look is IslesScene's (through Fx 'isles').

import { state } from './GameState.js';
import * as ActiveMap from '../config/ActiveMap.js';

export function active() {
    return ActiveMap.isGraph() && ActiveMap.has('tide') && !!ActiveMap.tide();
}

function _cfg() { return ActiveMap.tide() || {}; }

/** The tide for a round, by rounds completed (0 = the first round). */
export function levelFor(roundsDone) {
    const first = _cfg().first === 'low' ? 'low' : 'high';
    const other = first === 'high' ? 'low' : 'high';
    return (Math.max(0, roundsDone | 0) % 2 === 0) ? first : other;
}

/** The tide this round. */
export function level() { return levelFor(state.currentRound || 0); }
export function next()  { return levelFor((state.currentRound || 0) + 1); }
export function isLow() { return active() && level() === 'low'; }

/** True when a fork option leads onto a sandbar that is under water now. */
export function isClosed(opt) {
    return active() && !!(opt && opt.tidal) && level() === 'high';
}

/** Every sandbar space, in map order. */
export function sandbars() {
    const g = ActiveMap.graph() || {};
    return Object.keys(g).filter(id => g[id] && g[id].tidal);
}

/** The turn of the tide is shown once per round. */
export function turnDue() {
    return active() && state.tideShown !== (state.currentRound || 0);
}

/**
 * Turn the tide for the round now starting: mark it shown and move the chest.
 * Returns what changed, for the banner: { level, first, treasure }.
 */
export function turn(rand = Math.random) {
    const round = state.currentRound || 0;
    const first = state.tideShown == null || state.tideShown < 0;
    state.tideShown = round;
    const lvl = levelFor(round);
    if (lvl === 'low') {
        // A new chest each low tide, never on the space the last one used and
        // never under a player (it is found by landing, not by standing still).
        const taken = new Set(state.players.map(p => p.pos));
        const prev  = state.tideTreasure || state.tideTreasureLast || null;
        let pool = sandbars().filter(id => id !== prev && !taken.has(id));
        if (!pool.length) pool = sandbars().filter(id => id !== prev);
        state.tideTreasure = pool.length ? pool[Math.floor(rand() * pool.length) % pool.length] : null;
        state.tideTreasureLast = state.tideTreasure;
    } else {
        state.tideTreasure = null;     // the tide comes in over it
    }
    return { level: lvl, first, treasure: state.tideTreasure };
}

/** How many coins the chest pays, and Lantern Rock. */
export function treasureCoins()  { return _cfg().treasure   ?? 10; }
export function lighthouseCoins() { return _cfg().lighthouse ?? 10; }

/** The chest is on this space. */
export function treasureAt(nodeId) {
    return active() && !!state.tideTreasure && state.tideTreasure === nodeId;
}

/** Take the chest (the caller pays). Returns the coins, or 0. */
export function claimTreasure(nodeId) {
    if (!treasureAt(nodeId)) return 0;
    state.tideTreasure = null;
    return treasureCoins();
}

/** How far through the match the sun is, 0 (sunrise) to 1 (night). */
export function dayFor(roundsDone, total) {
    const t = Math.max(1, total | 0);
    if (t <= 1) return 0.5;
    return Math.max(0, Math.min(1, (roundsDone | 0) / (t - 1)));
}

// ---- Washed back ----
// Caleb: "when the tide rises, if a player is on the sandbar to the middle,
// they get sent back to before that sandbar. Otherwise the water rising
// doesn't really matter." So the rule is no longer "wade on": at high tide
// every token out on a sandbar is carried back to the island space just
// before that sandbar's fork. Lantern Rock is not a sandbar: it stays dry and
// its boat always runs.
let _shoreG = null, _shore = null;
function _shoreMap() {
    const g = ActiveMap.graph() || {};
    if (_shoreG === g && _shore) return _shore;
    _shoreG = g; _shore = {};
    const B = ActiveMap.branches() || {};
    for (const [j, opts] of Object.entries(B)) {
        for (const o of opts) {
            if (!o.tidal) continue;
            // The island space whose road leads into this fork.
            const shore = Object.keys(g).find(id => !g[id].tidal && (g[id].next || []).includes(j));
            if (!shore) continue;
            // Walk the sandbar from the fork outwards; each space remembers
            // the way back (towards the island) for the drag.
            const chain = [];
            for (let id = o.nodeId; id && g[id] && g[id].tidal; id = (g[id].next || [])[0]) chain.push(id);
            chain.forEach((id, i) => { _shore[id] = { to: shore, path: chain.slice(0, i + 1).reverse().concat([shore]) }; });
        }
    }
    return _shore;
}

/** Where a token on this space goes when the tide comes in, or null. */
export function shoreFor(nodeId) { return active() ? (_shoreMap()[nodeId] || null) : null; }

/**
 * Who the incoming tide carries back, as data: [{ seat, from, to, path }].
 * Only at high tide. The caller moves the tokens.
 */
export function washBack() {
    if (!active() || level() !== 'high') return [];
    const out = [];
    for (const p of state.players) {
        const s = shoreFor(p.pos);
        if (s) out.push({ seat: p.id, from: p.pos, to: s.to, path: s.path });
    }
    return out;
}

/** The HUD chip's words. */
export function chipText() {
    const now = level();
    const later = next();
    const icon = now === 'high' ? '🌊' : '🏖️';
    return `${icon} ${now.toUpperCase()} TIDE · ${later} next round`;
}
