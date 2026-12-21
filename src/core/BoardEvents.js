// ============================================================
// BOARD EVENTS — which twist is on this round, and what it changes
// ============================================================
// Rows and rules: src/config/BoardEvents.js. Cadence: GameConfig
// BOARD_EVENT_EVERY_ROUNDS, or the match's House Rule (`state.boardEventEvery`,
// 0 = off; `state.boardEventsAtOnce`).
//
// The event in play lives on `state.boardEvent`
//   { round, ids: [...], surgeUsed: false } or null
// so MatchSave keeps it and a resumed match is still in the same event.
//
// WHO DECIDES: syncRound() runs at the top of every turn on the device that
// runs the match (offline, pass-and-play, the host online). It is a pure
// function of the round number and the match seed (MatchRng), so it gives the
// same event on a resume; clients are sent `state.boardEvent` in the snapshot
// and never pick one. Like the bonus awards it is not a player decision, so it
// does not go through Commands.js.
// ============================================================

import { state } from './GameState.js';
import { BOARD_EVENTS, eventById } from '../config/BoardEvents.js';
import { BOARD_EVENT_EVERY_ROUNDS, BOARD_EVENTS_AT_ONCE } from '../config/GameConfig.js';
import { MAPS } from '../config/maps/index.js';
import * as Rounds from './Rounds.js';
import * as MatchRng from './MatchRng.js';

export function every()  { return typeof state.boardEventEvery === 'number' ? state.boardEventEvery : BOARD_EVENT_EVERY_ROUNDS; }
export function atOnce() { return typeof state.boardEventsAtOnce === 'number' ? state.boardEventsAtOnce : BOARD_EVENTS_AT_ONCE; }

/** Is round `r` (1-based) an event round, at one every `n` rounds? Rounds n+1, 2n+1, ... */
export function isEventRound(r, n = every()) {
    return n > 0 && r > n && (r - 1) % n === 0;
}

/** The events that can come up on this board. */
export function poolFor(mapId = state.selectedMap) {
    const map = MAPS[mapId];
    return BOARD_EVENTS.filter(e => e.validOn(mapId, map));
}

/**
 * The event ids for round `r`: a pure function of the round, the match seed
 * and the previous event round's pick (never the same event twice running).
 */
export function pickFor(r, { mapId = state.selectedMap, seed = MatchRng.seed(), n = every(), k = atOnce() } = {}) {
    if (!isEventRound(r, n)) return [];
    const prev = r - n > n ? pickFor(r - n, { mapId, seed, n, k }) : [];
    let pool = poolFor(mapId).filter(e => !prev.includes(e.id));
    if (pool.length < k) pool = poolFor(mapId);
    const rng = MatchRng.stream('events:' + r, seed);
    const deck = pool.slice();
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    return deck.slice(0, Math.max(1, k)).map(e => e.id);
}

/**
 * Top of a turn: start the round's event, or clear last round's. Returns the
 * event record when one has just started (the caller announces it), else null.
 * Clients never call this.
 */
export function syncRound() {
    if (state.netReplica) return null;
    const r = Rounds.roundInfo().round;
    if (state.boardEvent && state.boardEvent.round === r) return null;
    const ids = pickFor(r);
    state.boardEvent = ids.length ? { round: r, ids, surgeUsed: false } : null;
    return state.boardEvent;
}

/** The event rows in play this round ([] most rounds). */
export function active() {
    const ev = state.boardEvent;
    if (!ev || !Array.isArray(ev.ids)) return [];
    return ev.ids.map(eventById).filter(Boolean);
}

function _hook(name, combine, start) {
    return active().reduce((acc, e) => (e.hooks[name] !== undefined ? combine(acc, e.hooks[name]) : acc), start);
}

/** Coins for a coin space this round. */
export function coinPay(base) { return base * _hook('coinMult', (a, b) => a * b, 1); }

/** A normal roll's distance this round (items and forced rolls are not rolls). */
export function rollDistance(n, mode = state.currentRollMode) {
    if (mode !== 'normal') return n;
    return n + _hook('rollBonus', (a, b) => a + b, 0);
}

/** A shop's discount multiplier with this round's sale on top of the board's own. */
export function shopRate(base = 1) { return (base || 1) * _hook('shopRate', (a, b) => a * b, 1); }

/** The price of an item at a given rate. Never below 1 coin. */
export function priceAt(raw, rate) { return rate < 1 ? Math.max(1, Math.ceil(raw * rate)) : raw; }

/** A fine, big fine or trap this round, rounded up. */
export function penalty(amount) { return Math.ceil(amount * _hook('penaltyMult', (a, b) => a * b, 1)); }

/** Extra coins for a Bounty claim: the first claim of the round takes the surge, once. */
export function takeBountyBonus() {
    const bonus = _hook('bountyBonus', (a, b) => a + b, 0);
    if (!bonus || state.boardEvent?.surgeUsed) return 0;
    state.boardEvent.surgeUsed = true;
    return bonus;
}
