// ============================================================
// MATCH RNG — rolls that come out the same on a resume
// ============================================================
// A few match-level draws (the bonus awards, the board event each few rounds)
// must not change if the app is closed and the match resumed, and must be
// reproducible by the probes. So they are a hash of the match's own seed
// (`state.matchSeed`, drawn by GameState.resetPlayers, kept by MatchSave) and
// a named stream, the same mixer DoubleCoins uses. Online only the host draws;
// clients are sent the result.
// ============================================================

import { state } from './GameState.js';

/** The seed of this match, drawing one if a very old save has none. */
export function seed() {
    if (typeof state.matchSeed !== 'number') state.matchSeed = Math.floor(Math.random() * 0x7fffffff) >>> 0;
    return state.matchSeed;
}

function _salt(name) {
    let h = 2166136261;
    for (const c of String(name)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return h >>> 0;
}

/** [0, 1) from the match seed, a stream name and a counter. Pure for a given seed. */
export function unit(stream, n = 0, s = seed()) {
    let t = ((s ^ _salt(stream)) + Math.imul((n | 0) + 1, 0x6D2B79F5)) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** An rng() for one named draw: unit(stream, 0), unit(stream, 1), ... */
export function stream(name, s = seed()) {
    let n = 0;
    return () => unit(name, n++, s);
}
