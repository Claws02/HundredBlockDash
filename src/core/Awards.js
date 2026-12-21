// ============================================================
// AWARDS — counting, drawing and paying the match-end bonus awards
// ============================================================
// Pool and rules: src/config/BonusAwards.js.
//
// WHO DECIDES. The awards are drawn and paid once, by whoever runs the match:
// the only device offline and in pass-and-play, the host online. The result
// is stored on `state.bonusAwards` ([{ id, winners: [seat], value, tie }]),
// which MatchSave keeps with the rest of `state` and the net snapshot carries
// to every client (src/net/NetProtocol.js `awards`). A client never draws: it
// shows the host's awards, so every phone shows the same two with the same
// winners. That is the same host-decides rule the rest of the turn flow uses;
// there is no player decision here, so nothing goes through Commands.js.
//
// The draw takes an rng so the probes can replay it; the game passes
// Math.random on the deciding device.
// ============================================================

import { state } from './GameState.js';
import { BONUS_AWARDS, AWARDS_PER_MATCH } from '../config/BonusAwards.js';
import * as ActiveMap from '../config/ActiveMap.js';
import { earnCoins } from './Economy.js';

// Counts that live in p.awardStats rather than on the player directly.
const OWN = ['hazardsHit', 'spacesMoved', 'coinsSpent'];

/** Add `n` to one of this player's award counts. Cheap; called mid-turn. */
export function bump(p, key, n = 1) {
    if (!p || !n) return;
    if (!p.awardStats) p.awardStats = { hazardsHit: 0, spacesMoved: 0, coinsSpent: 0 };
    p.awardStats[key] = (p.awardStats[key] || 0) + n;
}

/** One player's value for an award's metric. */
export function metricOf(p, key) {
    if (OWN.includes(key)) return p.awardStats?.[key] || 0;
    return p[key] || 0;
}

/** { [seat]: { [metricKey]: n } } for every award metric. */
export function matchStats(players = state.players) {
    const out = {};
    for (const p of players) {
        out[p.id] = {};
        for (const a of BONUS_AWARDS) out[p.id][a.metricKey] = metricOf(p, a.metricKey);
    }
    return out;
}

/** Awards this board can hand out at all (no Duelist on a board without duels). */
export function poolFor(has = f => ActiveMap.has(f)) {
    return BONUS_AWARDS.filter(a => !a.needs || has(a.needs));
}

/**
 * Draw up to `count` distinct awards that at least one player qualifies for,
 * and work out who takes each. Pure: no state, no coins.
 * Returns [{ id, winners: [seat], value, tie }].
 */
export function draw(players, { rng = Math.random, count = AWARDS_PER_MATCH, pool = poolFor() } = {}) {
    const stats = matchStats(players);
    const eligible = pool.filter(a => players.some(p => a.qualifies(stats, p.id)));
    // Fisher-Yates on a copy, then take the first `count`.
    const deck = eligible.slice();
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck.slice(0, Math.max(0, count)).map(a => {
        const qualified = players.filter(p => a.qualifies(stats, p.id));
        const best = Math.max(...qualified.map(p => stats[p.id][a.metricKey]));
        const winners = qualified.filter(p => stats[p.id][a.metricKey] === best).map(p => p.id);
        return { id: a.id, winners, value: best, tie: winners.length > 1 };
    });
}

/**
 * Draw and pay the awards for this match, once. Safe to call again (a resumed
 * win screen, a second calculateWinner): it returns what was already paid.
 * `enabled` is the match's house rule (Bonus Awards on/off).
 */
export function settle({ rng = Math.random, enabled = state.bonusAwardsOn !== false } = {}) {
    if (Array.isArray(state.bonusAwards)) return state.bonusAwards;
    if (!enabled) { state.bonusAwards = []; return state.bonusAwards; }
    const drawn = draw(state.players, { rng });
    for (const aw of drawn) {
        const def = BONUS_AWARDS.find(a => a.id === aw.id);
        for (const seat of aw.winners) {
            const p = state.players.find(q => q.id === seat);
            if (p) earnCoins(p, def.coins);
        }
    }
    state.bonusAwards = drawn;
    return drawn;
}

/** Total award coins a seat took this match (for the win card). */
export function coinsFor(seat, awards = state.bonusAwards || []) {
    return awards.reduce((s, aw) => s + (aw.winners.includes(seat) ? (BONUS_AWARDS.find(a => a.id === aw.id)?.coins || 0) : 0), 0);
}

/** Forget the last match's awards (a new match or a rematch). */
export function reset() { state.bonusAwards = null; }
