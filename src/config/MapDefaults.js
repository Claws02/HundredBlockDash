// ============================================================
// MAP DEFAULTS — the blueprint a new board is filled in from
// ============================================================
// The contract every map module meets is written up in MapSchema.md next to
// this file. This module is the code half of it: the defaults, so a new board
// only states what makes it different, and two builders.
//
//   (in maps/my_board.js, importing defineMap from this file)
//   export default defineMap({
//       id: 'my_board', topology: 'graph', start: 'a0', graph: G, pools: POOLS,
//       regionKeys: ['north', 'south'], hub: 'loop',
//       features: { bounties: true, duels: true },
//       layout: { kind: 'points', points: { ... } },   // no `scene`: generic props
//   });
//
// Then one line in maps/index.js, one card in MapRegistry.js (registryEntry()
// fills its defaults), a palette per zone in DISTRICT_BIOMES, and
// `npm run check` (scripts/check-maps.js) says what is missing.
//
// Existing boards (city_circuit, hundred_block_dash, star_territory) predate
// this file and spell every field out. They meet the same contract, and
// check-maps.js holds them to it.
// ============================================================

// Every feature flag the turn engine reads through ActiveMap.has(). A board
// that leaves one out gets it OFF, apart from the two that describe how a
// graph board plays by default.
export const FEATURE_DEFAULTS = Object.freeze({
    bounties:     false,   // City Bounties deck (ContractPool.js)
    buddies:      false,   // Buddies spawn on the board
    duels:        false,   // duel spaces start a wager minigame
    gate:         false,   // a Gate needs `gateThreshold` on GATE_NUM_DICE dice
    hqBonus:      false,   // each region's HQ node pays on first visit / revisit
    circuitBonus: false,   // a full lap pays FULL_CIRCUIT_BONUSES
    stars:        false,   // Star Territory's Offices
    roundLimit:   true,    // ends on a round count (false: ends at a finish line)
    finishBonus:  false,   // first to the finish gets HBD_FINISH_BONUS
    realms:       false,   // per-space biome re-skinning (linear boards)
    routeChoice:  true,    // junctions ask which way
    tide:         false,   // the tide turns every round (Tidal Isles, src/core/Tide.js)
    landmarks:    false,   // claimable landmarks with tolls (Tidal Isles, src/core/Landmarks.js)
});

export const FEATURE_KEYS = Object.keys(FEATURE_DEFAULTS);

// The generic dressing a board gets when its layout names no `scene`. It is
// what makes a brand-new board playable before any bespoke 3D art exists: the
// renderer's own tiles, paths and the zone's palette (ThemeTokens.js), with
// the City kit's civic props along the road.
export const GENERIC_SCENE = Object.freeze({ props: 'civic', surface: 'paving' });

/** Junction ids of a graph: nodes flagged isJunction, or with more than one way out. */
export function deriveJunctions(graph) {
    const out = new Set();
    for (const [id, n] of Object.entries(graph || {})) if (n.isJunction || (n.next || []).length > 1) out.add(id);
    return out;
}

/** Region keys of a graph, in first-seen order, without the hub. */
export function deriveRegions(graph, hub) {
    const seen = [];
    for (const n of Object.values(graph || {})) if (n.district && n.district !== hub && !seen.includes(n.district)) seen.push(n.district);
    return seen;
}

/**
 * Fill a map module from its blueprint. `topology` is accepted as the name for
 * `kind` ('linear' | 'graph'); `winCondition` as the explicit form of
 * features.roundLimit / finishBonus. Nothing is invented that the board did
 * not imply, and the result is frozen at the top level so a typo in a
 * consumer cannot rewrite the board.
 */
export function defineMap(spec) {
    if (!spec || !spec.id) throw new Error('defineMap: id is required');
    const kind = spec.kind || spec.topology;
    if (kind !== 'linear' && kind !== 'graph') throw new Error(`defineMap(${spec.id}): topology must be 'linear' or 'graph'`);
    const features = { ...FEATURE_DEFAULTS, ...(spec.features || {}) };
    if (spec.winCondition === 'finish') { features.roundLimit = false; }
    if (spec.winCondition === 'rounds') { features.roundLimit = true; }
    const graph = spec.graph || null;
    const hub = spec.hub ?? null;
    const map = {
        ordered: graph ? Object.keys(graph).filter(k => !graph[k].isJunction) : null,
        junctions: graph ? deriveJunctions(graph) : new Set(),
        branches: {},
        regionKeys: graph ? deriveRegions(graph, hub) : [],
        regionNames: {},
        stars: null,
        botBias: {},
        gateNode: null,
        gateThreshold: features.gate ? 15 : null,
        pools: null,
        score(p) { return { value: p.coins, tiebreak: [] }; },
        ...spec,
        kind,
        topology: kind,
        winCondition: features.roundLimit ? 'rounds' : 'finish',
        hub,
        graph,
        features,
    };
    return Object.freeze(map);
}

/**
 * A MapRegistry card with its defaults. `lengthPicker` follows the topology:
 * a round-count board shares City's 6 / 12 / 20 chip row.
 */
export function registryEntry(spec) {
    if (!spec || !spec.id || !spec.name) throw new Error('registryEntry: id and name are required');
    return {
        icon: '🗺️',
        desc: '',
        longDesc: spec.desc || '',
        tags: [],
        color: '#60a5fa',
        lengthPicker: 'city-length-select',
        available: true,
        archived: false,
        ...spec,
    };
}
