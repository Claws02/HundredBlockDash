// ============================================================
// DOUBLE COINS — now and then a round's minigame pays twice.
// ============================================================
// Caleb's ask: "a randomizer for double coin rounds for minigames, once every
// couple of games it will double the coins won in that game."
//
// THE RULE (simple on purpose, so it can be said in one breath):
//
//   · each round's minigame has a 30% chance of being a DOUBLE COINS game,
//   · never two in a row,
//   · never more than three plain games in a row — the fourth is double.
//
// Over a long match that comes to roughly one game in three (the chain's
// average is ~31%), and nobody can go a whole short match without seeing one.
//
// DETERMINISTIC FROM STATE. The roll is a hash of the match's own seed and the
// number of round games decided so far, kept in `state.doubleCoins`. So a match
// resumed from the save (MatchSave keeps the whole of `state`) rolls exactly
// the same answer it would have, and online ONLY THE HOST rolls: clients are
// told in the round's announcement and result and never decide anything.
//
// WHAT DOUBLES: every coin a player is paid for that game — the place ladder
// (10 / 5 / 2 / 0), a tie's shared places, and a payday game's haul. Nothing
// else moves: mgWins, turn order, Shards, a duel's stake and a buddy fight are
// untouched, and only the round-end minigame is ever rolled.
// ============================================================

import { state } from './GameState.js';

export const DOUBLE_CHANCE  = 0.3;
export const DOUBLE_MAX_DRY = 3;   // plain games in a row before one is forced
export const DOUBLE_MULT    = 2;

/** A fresh match. `seed` is for the probe; a match draws its own. */
export function reset(seed) {
    const s = (typeof seed === 'number') ? seed : Math.floor(Math.random() * 0x7fffffff);
    state.doubleCoins = { seed: s >>> 0, games: 0, dry: 0, last: false, on: false, pending: false };
}

function _dc() {
    if (!state.doubleCoins || typeof state.doubleCoins !== 'object') reset();
    return state.doubleCoins;
}

// A small integer hash (mulberry32's mixer) of seed and game number, as [0, 1).
// Pure: the same two numbers give the same roll on every device and every run.
function _unit(seed, n) {
    let t = (seed + Math.imul(n + 1, 0x6D2B79F5)) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Would the next game be double, from this record? Pure — the probe uses it. */
export function wouldDouble(dc) {
    if (dc.last) return false;                       // never two in a row
    if (dc.dry >= DOUBLE_MAX_DRY) return true;       // the dry spell ends here
    return _unit(dc.seed >>> 0, dc.games | 0) < DOUBLE_CHANCE;
}

/**
 * Decide the coming round's game. Called once per round minigame, on the
 * device that runs the match (offline, or the host). A second call before
 * `finish()` returns the same answer rather than rolling again, so the banner
 * and the contest cannot disagree.
 */
export function decide() {
    if (state.netReplica) return false;   // a client is told, never rolls
    const dc = _dc();
    if (dc.pending) return dc.on;
    const on = wouldDouble(dc);
    dc.on = on;
    dc.pending = true;
    dc.games = (dc.games | 0) + 1;
    dc.last = on;
    dc.dry = on ? 0 : (dc.dry | 0) + 1;
    return on;
}

/** Is the game in hand a double coins game? */
export function isOn() { return !!(state.doubleCoins && state.doubleCoins.pending && state.doubleCoins.on); }

/** The multiplier for the game in hand. */
export function mult() { return isOn() ? DOUBLE_MULT : 1; }

/** The game is over: nothing is doubled until the next one is decided. */
export function finish() {
    const dc = _dc();
    dc.pending = false;
    dc.on = false;
}

// ── Paying it, on a shared screen ───────────────────────────────────────────
//
// Offline the round is run by claw-core's MinigameManager, which pays the place
// ladder and any haul itself and is shared with CLAWGames, so it is not changed
// for this. The board instead reads what each seat GAINED over the game — the
// wallet before against the wallet after — and pays the same again. That is
// every minigame coin by construction (ladder, tie split, haul) and nothing
// else, because nothing else pays out while a minigame holds the screen.

let _before = null;    // { seat: coins } at the start of the game in hand
let _paid   = null;    // [{ seat, base, coins }] once the top-up has gone in

/** Note the wallets as the doubled game starts. */
export function armOffline(seats) {
    _before = {};
    (seats || []).forEach(s => { const p = state.players[s]; if (p) _before[s] = p.coins; });
    _paid = null;
}

/**
 * Pay the doubled game's top-up, once. Returns what each seat was paid in all
 * — `base` is what the game paid, `coins` is the doubled total — or null when
 * the game has not paid anything yet (a practice run, or a call that came too
 * early), so a later call can still settle it.
 */
export function topUpOffline() {
    if (_paid) return _paid;
    if (!_before) return null;
    const seats = Object.keys(_before).map(Number);
    const base = seats.map(s => Math.max(0, (state.players[s]?.coins ?? 0) - _before[s]));
    if (!base.some(Boolean)) return null;
    const extra = DOUBLE_MULT - 1;
    _paid = seats.map((s, i) => {
        const p = state.players[s];
        const add = base[i] * extra;
        if (p && add > 0) { p.coins += add; p.coinsEarned += add; }
        return { seat: s, base: base[i], coins: base[i] * DOUBLE_MULT };
    });
    return _paid;
}

/** The doubled game is over: settle anything still owed and forget it. */
export function disarmOffline() {
    const out = topUpOffline();
    _before = null;
    _paid = null;
    return out;
}
