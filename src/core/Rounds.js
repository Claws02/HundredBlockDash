// ============================================================
// ROUNDS — what round it is, and how close the end is
// ============================================================
// One place that answers "which round are we in?" for both maps, so the turn
// banner, the round counter, the stretch banner and the QA probes all read the
// same numbers.
//
// City Circuit has a fixed length (state.cityRounds) and counts COMPLETED
// rounds in state.currentRound. Hundred Block Dash has no round limit — it ends
// when somebody reaches the Crown — so its round is derived from turns played,
// and "the end" is measured in blocks: the leader's distance to the Crown.
//
// Pure reads of GameState. No DOM, no game rules.

import { state, playerCount } from './GameState.js';
import { turnsPerRound, CITY_LENGTHS, CITY_DEFAULT_ROUNDS, HBD_DEFAULT_CONFIG } from '../config/GameConfig.js';

// The stretch is "the last five turns each". City: five rounds, or half the
// match when the match is short (6 rounds → the last 3).
export const STRETCH_ROUNDS = 5;
// Hundred Block Dash: the die is a d6 (average 3.5), so five average rolls is
// about 17.5 blocks. The leader within 18 blocks of the Crown is "about five
// turns out".
export const HBD_STRETCH_BLOCKS = 18;

export function isHbd() { return state.selectedMap === 'hundred_block_dash'; }

export function cityTotal() {
    return CITY_LENGTHS.includes(state.cityRounds) ? state.cityRounds : CITY_DEFAULT_ROUNDS;
}

/** How many rounds the City stretch lasts for a match of `total` rounds. */
export function cityStretchLen(total) {
    return Math.max(1, Math.min(STRETCH_ROUNDS, Math.floor(total / 2)));
}

/** Blocks between the furthest player and the Crown (HBD only). */
export function hbdLeaderGap() {
    const fin = (state.hbd || HBD_DEFAULT_CONFIG).finish || 99;
    let best = 0;
    for (const p of state.players) if (typeof p.pos === 'number' && p.pos > best) best = p.pos;
    return Math.max(0, fin - best);
}

/**
 * Everything a round readout needs.
 *   round   — the round being PLAYED (1-based)
 *   total   — City's round count, null on Hundred Block Dash
 *   left    — rounds left including this one (City), null on HBD
 *   stretch — inside the last stretch
 *   final   — the last round (City only)
 *   line    — the banner line: "ROUND 4 / 12", "ROUND 9 / 12 · 4 LEFT",
 *             "FINAL ROUND · 12 / 12", "ROUND 4", "ROUND 9 · FINAL STRETCH"
 */
export function roundInfo() {
    if (isHbd()) {
        const tpr = turnsPerRound(playerCount()) || 1;
        const round = Math.floor((state.totalTurns || 0) / tpr) + 1;
        const gap = hbdLeaderGap();
        const stretch = gap > 0 && gap <= HBD_STRETCH_BLOCKS;
        return { round, total: null, left: null, stretch, final: false,
                 line: stretch ? `ROUND ${round} · FINAL STRETCH` : `ROUND ${round}` };
    }
    const total = cityTotal();
    const done  = state.currentRound || 0;
    const round = Math.min(done + 1, total);
    const left  = Math.max(1, total - done);
    const final = left === 1;
    const stretch = left <= cityStretchLen(total);
    const line = final ? `FINAL ROUND · ${total} / ${total}`
               : stretch ? `ROUND ${round} / ${total} · ${left} LEFT`
               : `ROUND ${round} / ${total}`;
    return { round, total, left, stretch, final, line };
}

/** The words of the stretch banner for the map in play. */
export function stretchBannerText() {
    if (isHbd()) {
        return { tag: `ROUND ${roundInfo().round}`, name: 'FINAL STRETCH',
                 sub: 'The leader is about 5 turns from the Crown.' };
    }
    const total = cityTotal();
    const n = cityStretchLen(total);
    // Two seats play two turns each in a round; three and four seats play one.
    const per = Math.max(1, Math.round(turnsPerRound(playerCount()) / Math.max(1, playerCount())));
    const turns = n * per;
    return { tag: `ROUND ${total - n + 1} OF ${total}`, name: `LAST ${n} ROUNDS`,
             sub: `Everyone gets ${turns} more turn${turns === 1 ? '' : 's'}. Most coins wins.` };
}
