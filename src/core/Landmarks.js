// ============================================================
// LANDMARKS — Tidal Isles' places worth going to
// ============================================================
// Caleb, Dec 21: on Tidal Isles "district hq" doesn't make sense; he wants
// somewhere on the map players want to go, but not Mario Party's Star. Picked
// "Landmarks you claim". Dec 23: "people should have to purchase the landmark
// for 10 coins. Then others can either pay the fee for passing or buy the other
// owner out, they just have to pay more than the last person paid (let people
// select how much they'd like to pay for the landmark)."
//
// The rule, with the numbers from the map module (maps/tidal_isles.js
// LANDMARKS, the one place to tune them):
//   - passing or landing on an unowned landmark offers it for `buy` (10)
//   - passing or landing on a rival's: pay the toll (passToll / landToll), or
//     buy it from them for MORE than the last price paid, at a price you pick;
//     the whole price goes to the owner you bought it from
//   - passing your own: nothing
//   - at each round's end every landmark pays its owner `rent`
//   - a Shield or the Bodyguard blocks a toll like any coin loss; a broke
//     player pays what they have
//
// Pure rules on GameState: who holds what is `state.landmarks` ({ nodeId:
// seat }) and what was last paid `state.landmarkPrice` ({ nodeId: coins }),
// saved with the match and sent to phones in the snapshot. The turn flow (the
// holds, the card) is GameController's; the flags are engine/LandmarkFlags.js.

import { state } from './GameState.js';
import * as ActiveMap from '../config/ActiveMap.js';
import { earnCoins, loseCoins } from './Economy.js';
import { PLAYER_SLOTS } from '../config/GameConfig.js';

const DEF = { buy: 10, passToll: 3, landToll: 6, botKeep: 5, botRaise: 3, rent: 2 };

export function active() {
    return ActiveMap.isGraph() && ActiveMap.has('landmarks') && !!ActiveMap.landmarks();
}

/** The numbers of the rule (the map's, over the defaults). */
export function cfg() {
    const m = ActiveMap.landmarks() || {};
    return {
        buy: m.buy ?? DEF.buy, passToll: m.passToll ?? DEF.passToll, landToll: m.landToll ?? DEF.landToll,
        botKeep: m.botKeep ?? DEF.botKeep, botRaise: m.botRaise ?? DEF.botRaise, rent: m.rent ?? DEF.rent,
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

export function reset() { state.landmarks = {}; state.landmarkPrice = {}; }

/** What this space does to `player`: 'buy' (unowned) | 'toll' | 'own' | null (not a landmark). */
export function kindFor(player, id) {
    if (!player || !isLandmark(id)) return null;
    const o = ownerOf(id);
    if (o === null) return 'buy';
    return o === player.id ? 'own' : 'toll';
}

/** What was last paid for it (0 when nobody has bought it). */
export function lastPrice(id) {
    const n = state.landmarkPrice ? state.landmarkPrice[id] : 0;
    return typeof n === 'number' && n > 0 ? n : 0;
}

/** The least `player` may pay for it: the price when unowned, else one more than the last price. */
export function minPrice(id) {
    return ownerOf(id) === null ? cfg().buy : Math.max(cfg().buy, lastPrice(id)) + 1;
}

/** Whether `player` can buy it now (not their own, and they have the least price). */
export function canBuy(player, id) {
    if (!player || !isLandmark(id)) return false;
    const o = ownerOf(id);
    return o !== player.id && player.coins >= minPrice(id);
}

/**
 * `player` buys it for `price` (at least minPrice, at most what they hold).
 * An owner who is bought out is paid the whole price. A purchase, not a hit:
 * no Shield or Bodyguard stands between a player and a price they chose.
 * Returns { from (seat or null), price } or null.
 */
export function buy(player, id, price) {
    if (!canBuy(player, id)) return null;
    const p = Math.max(minPrice(id), Math.min(player.coins, Math.round(+price || 0)));
    const from = ownerOf(id);
    player.coins -= p;
    if (player.awardStats) player.awardStats.coinsSpent = (player.awardStats.coinsSpent || 0) + p;
    if (from !== null) earnCoins(state.players[from], p);
    if (!state.landmarks) state.landmarks = {};
    if (!state.landmarkPrice) state.landmarkPrice = {};
    state.landmarks[id] = player.id;
    state.landmarkPrice[id] = p;
    player.landmarkClaims = (player.landmarkClaims || 0) + 1;
    if (from !== null) player.landmarkTakeovers = (player.landmarkTakeovers || 0) + 1;
    return { from, price: p };
}

/**
 * The bot's bid, or null to pass: the least price plus a little (up to
 * botRaise over a rival's last price), only if it still keeps botKeep coins.
 */
export function botBid(player, id, rand = Math.random) {
    if (!canBuy(player, id)) return null;
    const c = cfg(), min = minPrice(id);
    const bid = ownerOf(id) === null ? min : min + Math.floor(rand() * c.botRaise);
    const pay = Math.min(bid, player.coins - c.botKeep);
    return pay >= min ? pay : null;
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
    if (o === null) return `${I.name}: nobody\u2019s yet. Buy it for ${c.buy} and rivals pay you to pass it, and it pays you +${c.rent} every round.`;
    if (player && o === player.id) return `${I.name}: yours. Rivals pay you ${c.passToll} to pass and ${c.landToll} to land, or buy you out for more than ${lastPrice(id)}.`;
    return `${_whose(o)} ${I.name}. Pay ${c.passToll} to pass (${c.landToll} to land), or buy it for ${minPrice(id)} or more.`;
}

/** The fork preview's note for a road through this landmark, or null. */
export function noteFor(id, player) {
    if (!isLandmark(id)) return null;
    const c = cfg(), o = ownerOf(id);
    if (o === null) return { icon: '\uD83D\uDEA9', name: `Landmark \u00b7 buy ${c.buy}`, rank: 4 };
    if (player && o === player.id) return { icon: '\uD83D\uDEA9', name: 'Your landmark', rank: 6 };
    return { icon: '\uD83D\uDEA9', name: `${_whose(o)} \u00b7 toll ${c.passToll}`, rank: 4 };
}

// ---- The bots' route term ---------------------------------------------------------

/**
 * What a road is worth to a bot for the landmark on it: the first landmark
 * along it, within a few spaces and before the next fork. Chases ones it can
 * buy (unowned or a rival's); steers off a toll when the roads are otherwise
 * even.
 */
export function botRouteTerm(player, fromId, smart = true) {
    if (!active() || !player) return 0;
    const g = ActiveMap.graph();
    let id = fromId;
    for (let i = 0; i < 8 && id && g[id]; i++) {
        if (ActiveMap.isJunction(id)) return 0;
        const k = kindFor(player, id);
        if (k === 'buy') return botBid(player, id, () => 0.5) !== null ? (smart ? 5 : 3) : 0;
        if (k === 'toll') return botBid(player, id, () => 0.5) !== null ? 3 : -3;
        if (k === 'own') return 0;
        id = (g[id].next || [])[0];
    }
    return 0;
}
