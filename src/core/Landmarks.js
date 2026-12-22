// ============================================================
// LANDMARKS — Tidal Isles' places worth going to
// ============================================================
// Caleb, Dec 21: on Tidal Isles "district hq" doesn't make sense; he wants
// somewhere on the map players want to go, but not Mario Party's Star. Picked:
// "Landmarks you claim: each island's landmark (the hut, the reef arch, the
// wreck, the volcano) takes your flag when you pass it; rivals who pass a
// landmark you hold pay you a small toll."
//
// The rule, with the numbers from the map module (maps/tidal_isles.js
// LANDMARKS, the one place to tune them):
//   - passing or landing on an unclaimed landmark claims it: your flag, +claim
//   - a rival passing a landmark you hold pays you passToll; landing, landToll
//     (a Shield or the Bodyguard blocks it like any coin loss; a broke player
//     pays what they have)
//   - landing on a rival's landmark offers a takeover: pay its owner `takeover`
//     and your flag goes up instead (a bot takes it if it keeps botKeep coins)
//   - passing your own: nothing
//   - at each round's end every landmark pays its owner `rent`
//
// Pure rules on GameState: who holds what is `state.landmarks` ({ nodeId:
// seat }), saved with the match by MatchSave and sent to phones in the
// snapshot. The turn flow around it (the holds, the card) is GameController's;
// the flags are engine/LandmarkFlags.js, driven through Fx.

import { state } from './GameState.js';
import * as ActiveMap from '../config/ActiveMap.js';
import { earnCoins, loseCoins } from './Economy.js';
import { PLAYER_SLOTS } from '../config/GameConfig.js';

const DEF = { claim: 5, passToll: 3, landToll: 6, takeover: 12, botKeep: 5, rent: 2 };

export function active() {
    return ActiveMap.isGraph() && ActiveMap.has('landmarks') && !!ActiveMap.landmarks();
}

/** The numbers of the rule (the map's, over the defaults). */
export function cfg() {
    const m = ActiveMap.landmarks() || {};
    return {
        claim: m.claim ?? DEF.claim, passToll: m.passToll ?? DEF.passToll, landToll: m.landToll ?? DEF.landToll,
        takeover: m.takeover ?? DEF.takeover, botKeep: m.botKeep ?? DEF.botKeep, rent: m.rent ?? DEF.rent,
    };
}

function _nodes() { return (ActiveMap.landmarks() || {}).nodes || {}; }

/** Every landmark's node id, in map order. */
export function nodes() { return active() ? Object.keys(_nodes()) : []; }

export function isLandmark(id) {
    return active() && !!_nodes()[id] && state.board?.[id]?.type === 'landmark';
}

/** { name, icon } of a landmark. */
export function info(id) {
    const n = _nodes()[id] || {};
    return { name: n.name || 'Landmark', icon: n.icon || '\uD83D\uDEA9' };
}

/** The seat holding it, or null. */
export function ownerOf(id) {
    const o = state.landmarks ? state.landmarks[id] : undefined;
    return typeof o === 'number' && state.players[o] ? o : null;
}

/** How many landmarks a seat holds. */
export function heldBy(seat) { return nodes().filter(id => ownerOf(id) === seat).length; }

/** A seat's colour, as '#rrggbb'. */
export function hexOf(seat) { return (PLAYER_SLOTS[seat] || PLAYER_SLOTS[0]).hex; }

export function reset() { state.landmarks = {}; }

/** What this space does to `player`: 'claim' | 'toll' | 'own' | null (not a landmark). */
export function kindFor(player, id) {
    if (!player || !isLandmark(id)) return null;
    const o = ownerOf(id);
    if (o === null) return 'claim';
    return o === player.id ? 'own' : 'toll';
}

/** Plant `player`'s flag on an unclaimed landmark and pay the claim. Returns the coins. */
export function claim(player, id) {
    if (!state.landmarks) state.landmarks = {};
    state.landmarks[id] = player.id;
    player.landmarkClaims = (player.landmarkClaims || 0) + 1;
    const n = cfg().claim;
    earnCoins(player, n);
    return n;
}

/**
 * `player` pays the toll to the landmark's owner. Returns { owner (seat), due,
 * paid, blocked }: `blocked` when a Shield or the Bodyguard took the hit.
 */
export function payToll(player, id, landed) {
    const seat = ownerOf(id);
    const owner = seat === null ? null : state.players[seat];
    const due = landed ? cfg().landToll : cfg().passToll;
    if (!owner || owner === player) return { owner: seat, due, paid: 0, blocked: false };
    const guard = !!player._shielded || (player.allies || []).some(a => a.type === 'bodyguard' && a.shieldCharges > 0);
    const paid = loseCoins(player, due);
    if (paid > 0) {
        earnCoins(owner, paid);
        owner.landmarkTolls = (owner.landmarkTolls || 0) + 1;
    }
    return { owner: seat, due, paid, blocked: guard && paid === 0 };
}

export function takeoverPrice() { return cfg().takeover; }

/** Landing on a rival's landmark with the price in hand. */
export function canTakeOver(player, id) {
    const o = ownerOf(id);
    return o !== null && o !== player.id && player.coins >= cfg().takeover;
}

/** The bot's rule: take it if it can pay and still keep botKeep coins. */
export function botTakesOver(player, id) {
    return canTakeOver(player, id) && player.coins - cfg().takeover >= cfg().botKeep;
}

/** Pay the owner the price and put `player`'s flag up. Returns { from, price } or null. */
export function takeOver(player, id) {
    if (!canTakeOver(player, id)) return null;
    const from = ownerOf(id);
    const price = cfg().takeover;
    // A purchase, not a hit: no Shield or Bodyguard stands between a player
    // and a price they chose to pay.
    player.coins -= price;
    if (player.awardStats) player.awardStats.coinsSpent = (player.awardStats.coinsSpent || 0) + price;
    earnCoins(state.players[from], price);
    state.landmarks[id] = player.id;
    player.landmarkClaims = (player.landmarkClaims || 0) + 1;
    player.landmarkTakeovers = (player.landmarkTakeovers || 0) + 1;
    return { from, price };
}

/** Round's end: every landmark pays its owner. Returns [{ node, seat, amount }]. */
export function payRent() {
    if (!active()) return [];
    const n = cfg().rent, out = [];
    if (!(n > 0)) return out;
    for (const id of nodes()) {
        const seat = ownerOf(id);
        if (seat === null) continue;
        earnCoins(state.players[seat], n);
        out.push({ node: id, seat, amount: n });
    }
    return out;
}

// ---- Words ---------------------------------------------------------------------

function _whose(seat) {
    const p = state.players[seat];
    return p ? `${p.name}\u2019s` : 'A rival\u2019s';
}

/** The landing card's line for this landmark, from `player`'s seat. */
export function describe(id, player) {
    const c = cfg(), I = info(id), o = ownerOf(id);
    if (o === null) return `${I.name}: nobody\u2019s flag yet. Pass or land on it to claim it (+${c.claim}). It pays its owner +${c.rent} every round.`;
    if (player && o === player.id) return `${I.name}: your flag. Rivals pay you ${c.passToll} to pass and ${c.landToll} to land, and it pays you +${c.rent} every round.`;
    return `${_whose(o)} ${I.name}. Passing costs ${c.passToll}, landing ${c.landToll}. Land on it to buy it for ${c.takeover}.`;
}

/** The fork preview's note for a road through this landmark, or null. */
export function noteFor(id, player) {
    if (!isLandmark(id)) return null;
    const c = cfg(), o = ownerOf(id);
    if (o === null) return { icon: '\uD83D\uDEA9', name: `Landmark \u00b7 claim +${c.claim}`, rank: 4 };
    if (player && o === player.id) return { icon: '\uD83D\uDEA9', name: 'Your landmark', rank: 6 };
    return { icon: '\uD83D\uDEA9', name: `${_whose(o)} \u00b7 toll ${c.passToll}`, rank: 4 };
}

// ---- The bots' route term ---------------------------------------------------------

/**
 * What a road is worth to a bot for the landmark on it: the first landmark
 * along it, within a few spaces and before the next fork. Chases unclaimed
 * ones, and rivals' ones it could take over; steers off a toll when the roads
 * are otherwise even.
 */
export function botRouteTerm(player, fromId, smart = true) {
    if (!active() || !player) return 0;
    const g = ActiveMap.graph();
    let id = fromId;
    for (let i = 0; i < 8 && id && g[id]; i++) {
        if (ActiveMap.isJunction(id)) return 0;
        const k = kindFor(player, id);
        if (k === 'claim') return smart ? 5 : 3;
        if (k === 'toll') return botTakesOver(player, id) ? 3 : -3;
        if (k === 'own') return 0;
        id = (g[id].next || [])[0];
    }
    return 0;
}
