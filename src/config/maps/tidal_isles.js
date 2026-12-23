// ============================================================
// TIDAL ISLES — the map module (design: docs/TIDAL_ISLES.md).
//
// Four islands round a lagoon, joined by an island road, with a sandbar from
// each island out to Lantern Rock in the middle. EVERY ROUND THE TIDE TURNS
// (src/core/Tide.js): at low tide the sandbars are out of the water and a fork
// can turn down one; at high tide they are flooded and the fork only offers
// the island road. The lighthouse boat from Lantern Rock always runs, to the
// dock on any island, so nobody is ever stranded: the tide only closes the way
// IN.
//
//     ring (the island road, hub 'coast'), clockwise from START at the top:
//     br_d_1 START · br_d_2 · Palm Cove (palm_0..5) · bridge br_a ·
//     Coral Reef (reef_0..5) · bridge br_b · Shipwreck Bay (wreck_0..5) ·
//     bridge br_c · Smoke Peak (peak_0..5) · bridge br_d
//
//     fork fk_<island> sits between <island>_2 and <island>_3, on the island's
//     point nearest the lagoon:  <island>_3 (road)  |  sb_<island>_0 (sandbar)
//     sandbar sb_<island>_0..2 → rock (Lantern Rock) → jn_boat (the boat)
//     jn_boat → any island's dock, which is <island>_3
//
// 36 + 12 + 1 = 49 spaces you can stand on, plus 5 forks nobody stands on.
// ============================================================

export const ISLANDS = ['palm', 'reef', 'wreck', 'peak'];

export const JUNCTIONS = new Set(['fk_palm', 'fk_reef', 'fk_wreck', 'fk_peak', 'jn_boat']);

export const REGION_NAMES = {
    coast:  'the Island Road',
    palm:   'Palm Cove',
    reef:   'Coral Reef',
    wreck:  'Shipwreck Bay',
    peak:   'Smoke Peak',
    lagoon: 'the Sandbars',
};

// The four islands are the regions a lap goes round. The sandbars are their own
// region but not one of the four. There are no HQs on this board and no circuit
// bonus: each island has a LANDMARK you claim instead (below, core/Landmarks.js).
export const REGION_KEYS = ['palm', 'reef', 'wreck', 'peak'];

// ---- Landmarks (core/Landmarks.js, docs/TIDAL_ISLES.md §4b) -----------------
// Caleb, Dec 21: "district hq" doesn't make sense here; he wants somewhere on
// the map players want to go, but not Mario Party's Star. Each island's
// landmark (<isle>_5) takes the flag of whoever passes it first. Every number
// of the rule is here, in one place, so it is easy to tune.
export const LANDMARKS = {
    // Caleb, Dec 23: "people should have to purchase the landmark for 10 coins.
    // Then others can either pay the fee for passing or buy the other owner
    // out, they just have to pay more than the last person paid (let people
    // select how much they'd like to pay)."
    buy:       10,  // an unowned landmark costs 10 to claim (pass or land on it)
    passToll:  3,   // a rival walking past a landmark you hold pays you 3 (or buys you out)
    landToll:  6,   // ...landing on it pays you 6 (or buys you out)
    botKeep:   5,   // a bot buys only if it keeps at least this many coins
    botRaise:  3,   // a bot bids up to this much over the last price
    rent:      2,   // at each round's end every landmark pays its owner 2
    nodes: {
        palm_5:  { name: 'Beach Hut',  icon: '\uD83D\uDED6', isle: 'palm' },
        reef_5:  { name: 'Reef Arch',  icon: '\uD83E\uDEB8', isle: 'reef' },
        wreck_5: { name: 'The Wreck',  icon: '\u2693',       isle: 'wreck' },
        peak_5:  { name: 'Volcano',    icon: '\uD83C\uDF0B', isle: 'peak' },
    },
};

const _ISLE = {
    palm:  { name: 'Palm Cove',     icon: '\uD83C\uDF34', short: 'PALM COVE' },
    reef:  { name: 'Coral Reef',    icon: '\uD83E\uDEB8', short: 'CORAL REEF' },
    wreck: { name: 'Shipwreck Bay', icon: '\uD83C\uDFF4\u200D\u2620\uFE0F', short: 'SHIPWRECK' },
    peak:  { name: 'Smoke Peak',    icon: '\uD83C\uDF0B', short: 'SMOKE PEAK' },
};

// ---- Branch options shown on the on-board arrows ----------------------------
// `tidal: true` marks a road the tide can close (Tide.isClosed); the fork shows
// it as FLOODED and the bot and the player can't take it. `ride: 'boat'` marks
// a road travelled by the lighthouse boat rather than on foot.
function _fork(isle) {
    const I = _ISLE[isle];
    return [
        { nodeId: `${isle}_3`,  label: I.name,        short: 'ISLAND ROAD', desc: 'Stay on the island \u00b7 1 space', icon: I.icon, district: isle, spaces: 1 },
        { nodeId: `sb_${isle}_0`, label: 'The Sandbar', short: 'SANDBAR',   desc: 'Wade out to the lighthouse \u00b7 low tide', icon: '\uD83C\uDFDD\uFE0F', district: 'lagoon', spaces: 4, tidal: true },
    ];
}
export const BRANCHES = {
    fk_palm:  _fork('palm'),
    fk_reef:  _fork('reef'),
    fk_wreck: _fork('wreck'),
    fk_peak:  _fork('peak'),
    jn_boat: ISLANDS.map(isle => ({
        nodeId: `${isle}_3`, label: _ISLE[isle].name, short: _ISLE[isle].short,
        desc: 'The lighthouse boat \u00b7 1 space', icon: '\u26F5', district: isle, spaces: 1, ride: 'boat',
    })),
};

const G = {};
G.palm_0  = { id: 'palm_0', type: null, district: 'palm', next: ['palm_1'] };
G.palm_1  = { id: 'palm_1', type: 'shop', district: 'palm', shopDistrict: 'palm', next: ['palm_2'] };
G.palm_2  = { id: 'palm_2', type: null, district: 'palm', next: ['fk_palm'] };
G.palm_3  = { id: 'palm_3', type: null, district: 'palm', next: ['palm_4'] };
G.palm_4  = { id: 'palm_4', type: null, district: 'palm', next: ['palm_5'] };
G.palm_5  = { id: 'palm_5', type: 'landmark', district: 'palm', isLandmark: true, next: ['br_a_0'] };
G.br_a_0  = { id: 'br_a_0', type: null, district: 'coast', next: ['br_a_1'] };
G.br_a_1  = { id: 'br_a_1', type: null, district: 'coast', next: ['br_a_2'] };
G.br_a_2  = { id: 'br_a_2', type: null, district: 'coast', next: ['reef_0'] };
G.reef_0  = { id: 'reef_0', type: null, district: 'reef', next: ['reef_1'] };
G.reef_1  = { id: 'reef_1', type: null, district: 'reef', next: ['reef_2'] };
G.reef_2  = { id: 'reef_2', type: null, district: 'reef', next: ['fk_reef'] };
G.reef_3  = { id: 'reef_3', type: null, district: 'reef', next: ['reef_4'] };
G.reef_4  = { id: 'reef_4', type: null, district: 'reef', next: ['reef_5'] };
G.reef_5  = { id: 'reef_5', type: 'landmark', district: 'reef', isLandmark: true, next: ['br_b_0'] };
G.br_b_0  = { id: 'br_b_0', type: null, district: 'coast', next: ['br_b_1'] };
G.br_b_1  = { id: 'br_b_1', type: 'shop', district: 'coast', shopDistrict: 'coast', next: ['br_b_2'] };
G.br_b_2  = { id: 'br_b_2', type: null, district: 'coast', next: ['wreck_0'] };
G.wreck_0 = { id: 'wreck_0', type: null, district: 'wreck', next: ['wreck_1'] };
G.wreck_1 = { id: 'wreck_1', type: 'shop', district: 'wreck', shopDistrict: 'wreck', next: ['wreck_2'] };
G.wreck_2 = { id: 'wreck_2', type: null, district: 'wreck', next: ['fk_wreck'] };
G.wreck_3 = { id: 'wreck_3', type: null, district: 'wreck', next: ['wreck_4'] };
G.wreck_4 = { id: 'wreck_4', type: null, district: 'wreck', next: ['wreck_5'] };
G.wreck_5 = { id: 'wreck_5', type: 'landmark', district: 'wreck', isLandmark: true, next: ['br_c_0'] };
G.br_c_0  = { id: 'br_c_0', type: null, district: 'coast', next: ['br_c_1'] };
G.br_c_1  = { id: 'br_c_1', type: null, district: 'coast', next: ['br_c_2'] };
G.br_c_2  = { id: 'br_c_2', type: null, district: 'coast', next: ['peak_0'] };
G.peak_0  = { id: 'peak_0', type: null, district: 'peak', next: ['peak_1'] };
G.peak_1  = { id: 'peak_1', type: null, district: 'peak', next: ['peak_2'] };
G.peak_2  = { id: 'peak_2', type: null, district: 'peak', next: ['fk_peak'] };
G.peak_3  = { id: 'peak_3', type: null, district: 'peak', next: ['peak_4'] };
G.peak_4  = { id: 'peak_4', type: null, district: 'peak', next: ['peak_5'] };
G.peak_5  = { id: 'peak_5', type: 'landmark', district: 'peak', isLandmark: true, next: ['br_d_0'] };
G.br_d_0  = { id: 'br_d_0', type: null, district: 'coast', next: ['br_d_1'] };
G.br_d_1  = { id: 'br_d_1', type: 'start', district: 'coast', next: ['br_d_2'] };
G.br_d_2  = { id: 'br_d_2', type: null, district: 'coast', next: ['palm_0'] };
G.fk_palm = { id: 'fk_palm', isJunction: true, district: 'palm', next: ['palm_3', 'sb_palm_0'] };
G.fk_reef = { id: 'fk_reef', isJunction: true, district: 'reef', next: ['reef_3', 'sb_reef_0'] };
G.fk_wreck= { id: 'fk_wreck', isJunction: true, district: 'wreck', next: ['wreck_3', 'sb_wreck_0'] };
G.fk_peak = { id: 'fk_peak', isJunction: true, district: 'peak', next: ['peak_3', 'sb_peak_0'] };
G.sb_palm_0 = { id: 'sb_palm_0', type: null, district: 'lagoon', tidal: true, next: ['sb_palm_1'] };
G.sb_palm_1 = { id: 'sb_palm_1', type: null, district: 'lagoon', tidal: true, next: ['sb_palm_2'] };
G.sb_palm_2 = { id: 'sb_palm_2', type: null, district: 'lagoon', tidal: true, next: ['rock'] };
G.sb_reef_0 = { id: 'sb_reef_0', type: null, district: 'lagoon', tidal: true, next: ['sb_reef_1'] };
G.sb_reef_1 = { id: 'sb_reef_1', type: null, district: 'lagoon', tidal: true, next: ['sb_reef_2'] };
G.sb_reef_2 = { id: 'sb_reef_2', type: null, district: 'lagoon', tidal: true, next: ['rock'] };
G.sb_wreck_0 = { id: 'sb_wreck_0', type: null, district: 'lagoon', tidal: true, next: ['sb_wreck_1'] };
G.sb_wreck_1 = { id: 'sb_wreck_1', type: null, district: 'lagoon', tidal: true, next: ['sb_wreck_2'] };
G.sb_wreck_2 = { id: 'sb_wreck_2', type: null, district: 'lagoon', tidal: true, next: ['rock'] };
G.sb_peak_0 = { id: 'sb_peak_0', type: null, district: 'lagoon', tidal: true, next: ['sb_peak_1'] };
G.sb_peak_1 = { id: 'sb_peak_1', type: null, district: 'lagoon', tidal: true, next: ['sb_peak_2'] };
G.sb_peak_2 = { id: 'sb_peak_2', type: null, district: 'lagoon', tidal: true, next: ['rock'] };
G.rock    = { id: 'rock', type: 'lighthouse', district: 'lagoon', next: ['jn_boat'] };
G.jn_boat = { id: 'jn_boat', isJunction: true, district: 'lagoon', next: ['palm_3', 'reef_3', 'wreck_3', 'peak_3'] };

export const GRAPH = G;

// ---- Randomisable slots per region (type === null nodes) --------------------
// Reds (lose / lose_big / trap): 4 of 49, under the one-per-ten-spaces rule the
// other boards keep. Nothing here moves a player along the track (the same rule
// as City: a route you chose is the run of spaces you get). Three duels.
export const POOLS = {
    // 10 null: br_a_0..2, br_b_0, br_b_2, br_c_0..2, br_d_0, br_d_2
    coast:  [...Array(4).fill('coin'), 'coin_big', 'mystery', 'mystery', 'lose', 'truce', 'magnet'],
    // 4 null: palm_0, palm_2, palm_3, palm_4. The friendly beach: no reds.
    palm:   ['coin', 'coin', 'coin_big', 'boost'],
    // 5 null: reef_0..4. Colourful and odd.
    reef:   ['mystery', 'mystery', 'magnet', 'coin', 'swap_space'],
    // 4 null: wreck_0, wreck_2..4. Pirates pick fights.
    wreck:  ['duel', 'trap', 'coin_big', 'swap_space'],
    // 5 null: peak_0..4. The richest island, and it bites.
    peak:   ['coin_big', 'coin_big', 'lose_big', 'boost', 'coin'],
    // 12 null: the sandbars. Shells (big coins) are what low tide uncovers.
    lagoon: [...Array(6).fill('coin_big'), 'mystery', 'mystery', 'duel', 'trap', 'boost', 'coin'],
};

// Flat ordered list used for the camera path and the map slider.
export const ORDERED = ['palm_0', 'palm_1', 'palm_2', 'palm_3', 'palm_4', 'palm_5', 'br_a_0', 'br_a_1', 'br_a_2', 'reef_0', 'reef_1', 'reef_2', 'reef_3', 'reef_4', 'reef_5', 'br_b_0', 'br_b_1', 'br_b_2', 'wreck_0', 'wreck_1', 'wreck_2', 'wreck_3', 'wreck_4', 'wreck_5', 'br_c_0', 'br_c_1', 'br_c_2', 'peak_0', 'peak_1', 'peak_2', 'peak_3', 'peak_4', 'peak_5', 'br_d_0', 'br_d_1', 'br_d_2', 'sb_palm_0', 'sb_palm_1', 'sb_palm_2', 'sb_reef_0', 'sb_reef_1', 'sb_reef_2', 'sb_wreck_0', 'sb_wreck_1', 'sb_wreck_2', 'sb_peak_0', 'sb_peak_1', 'sb_peak_2', 'rock'];

export const BOT_BIAS = { lagoon: 2, peak: 1, palm: 1, reef: 0, wreck: -1, coast: 0 };

// Where every node stands, in world units, worked out by angle round the
// lagoon (the island road on a circle of radius 58, one space every 10°; each
// sandbar straight in along its island's angle; Lantern Rock at the centre).
export const LAYOUT = {
    kind: 'points',
    scene: 'isles',
    R: 58,
    points: {
        palm_0: [19.84, -54.5],
        palm_1: [29.0, -50.23],
        palm_2: [37.28, -44.43],
        palm_3: [44.43, -37.28],
        palm_4: [50.23, -29.0],
        palm_5: [54.5, -19.84],
        br_a_0: [57.12, -10.07],
        br_a_1: [58.0, -0.0],
        br_a_2: [57.12, 10.07],
        reef_0: [54.5, 19.84],
        reef_1: [50.23, 29.0],
        reef_2: [44.43, 37.28],
        reef_3: [37.28, 44.43],
        reef_4: [29.0, 50.23],
        reef_5: [19.84, 54.5],
        br_b_0: [10.07, 57.12],
        br_b_1: [0.0, 58.0],
        br_b_2: [-10.07, 57.12],
        wreck_0: [-19.84, 54.5],
        wreck_1: [-29.0, 50.23],
        wreck_2: [-37.28, 44.43],
        wreck_3: [-44.43, 37.28],
        wreck_4: [-50.23, 29.0],
        wreck_5: [-54.5, 19.84],
        br_c_0: [-57.12, 10.07],
        br_c_1: [-58.0, 0.0],
        br_c_2: [-57.12, -10.07],
        peak_0: [-54.5, -19.84],
        peak_1: [-50.23, -29.0],
        peak_2: [-44.43, -37.28],
        peak_3: [-37.28, -44.43],
        peak_4: [-29.0, -50.23],
        peak_5: [-19.84, -54.5],
        br_d_0: [-10.07, -57.12],
        br_d_1: [-0.0, -58.0],
        br_d_2: [10.07, -57.12],
        fk_palm: [41.01, -41.01],
        sb_palm_0: [31.82, -31.82],
        sb_palm_1: [22.98, -22.98],
        sb_palm_2: [14.14, -14.14],
        fk_reef: [41.01, 41.01],
        sb_reef_0: [31.82, 31.82],
        sb_reef_1: [22.98, 22.98],
        sb_reef_2: [14.14, 14.14],
        fk_wreck: [-41.01, 41.01],
        sb_wreck_0: [-31.82, 31.82],
        sb_wreck_1: [-22.98, 22.98],
        sb_wreck_2: [-14.14, 14.14],
        fk_peak: [-41.01, -41.01],
        sb_peak_0: [-31.82, -31.82],
        sb_peak_1: [-22.98, -22.98],
        sb_peak_2: [-14.14, -14.14],
        rock: [0.0, 0.0],
        jn_boat: [0.0, 0.0],
    },
    // The faint guide tubes under the board, one run per road.
    roads: [
        { district: 'coast',  nodes: ['br_d_0','br_d_1','br_d_2','palm_0'] },
        { district: 'palm',   nodes: ['palm_0','palm_1','palm_2','fk_palm','palm_3','palm_4','palm_5','br_a_0'] },
        { district: 'coast',  nodes: ['palm_5','br_a_0','br_a_1','br_a_2','reef_0'] },
        { district: 'reef',   nodes: ['reef_0','reef_1','reef_2','fk_reef','reef_3','reef_4','reef_5','br_b_0'] },
        { district: 'coast',  nodes: ['reef_5','br_b_0','br_b_1','br_b_2','wreck_0'] },
        { district: 'wreck',  nodes: ['wreck_0','wreck_1','wreck_2','fk_wreck','wreck_3','wreck_4','wreck_5','br_c_0'] },
        { district: 'coast',  nodes: ['wreck_5','br_c_0','br_c_1','br_c_2','peak_0'] },
        { district: 'peak',   nodes: ['peak_0','peak_1','peak_2','fk_peak','peak_3','peak_4','peak_5','br_d_0'] },
        { district: 'lagoon', nodes: ['fk_palm','sb_palm_0','sb_palm_1','sb_palm_2','rock'] },
        { district: 'lagoon', nodes: ['fk_reef','sb_reef_0','sb_reef_1','sb_reef_2','rock'] },
        { district: 'lagoon', nodes: ['fk_wreck','sb_wreck_0','sb_wreck_1','sb_wreck_2','rock'] },
        { district: 'lagoon', nodes: ['fk_peak','sb_peak_0','sb_peak_1','sb_peak_2','rock'] },
    ],
};

// The tide (src/core/Tide.js reads these through ActiveMap).
export const TIDE = {
    first: 'low',           // round 1 (Caleb, Dec 23: start at low tide); it alternates from there
    treasure: 10,           // coins in the chest a low tide washes up
    lighthouse: 10,         // landing on Lantern Rock
};

export default {
    id:      'tidal_isles',
    kind:    'graph',
    start:   'br_d_1',
    graph:   G,
    pools:   POOLS,
    ordered: ORDERED,
    junctions:   JUNCTIONS,
    branches:    BRANCHES,
    regionKeys:  REGION_KEYS,
    regionNames: REGION_NAMES,
    hub:     'coast',
    stars:   null,
    botBias: BOT_BIAS,
    layout:  LAYOUT,
    gateNode: null,
    gateThreshold: 15,
    tide:    TIDE,
    landmarks: LANDMARKS,
    features: {
        bounties:      true,
        buddies:       true,
        duels:         true,
        gate:          false,
        hqBonus:       false,   // no HQs here: the landmarks replaced them
        circuitBonus:  false,
        landmarks:     true,
        stars:         false,
        roundLimit:    true,
        finishBonus:   false,
        realms:        false,
        routeChoice:   true,
        tide:          true,
    },
    score(p) { return { value: p.coins, tiebreak: [p.fullCircuitsCompleted || 0] }; },
};
