#!/usr/bin/env node
// ============================================================
// check-maps — every board in MapRegistry meets the map contract
// ============================================================
// Run: node scripts/check-maps.mjs       (part of `npm run check`)
// qa/mapcheck.mjs feeds it broken boards to prove each check still fires.
//
// No browser. Loads the map modules, the registry, the bounty deck and the
// theme tokens as plain ES modules and checks, for every board:
//   registry   unique ids, a module for every card, module id matches its key
//   contract   topology, every feature flag known, a score() function
//   graph      start exists, every `next` exists, forks have 2+ ways, branch
//              buttons point at a real way out, every space reachable from the
//              start, and on a round-count board every space leads back round
//   linear     every selectable length builds, the Gate sits before the finish
//   gate       a Gate board has a threshold GATE_NUM_DICE dice can roll, and
//              (graph) a gateNode of type 'gate'
//   shops/HQ   at least one shop, every listed rack real items, an HQ per
//              region when hqBonus is on
//   pools      each region's pool has one entry per open slot
//   themes     every region and the hub have a palette (ThemeTokens)
//   bounties   a bounty board has enough valid cards to deal from, and no
//              hint still carries a {token}
// Exit 1 with one line per problem.
// ============================================================

import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const load = rel => import(pathToFileURL(path.join(root, rel)).href);

const { MAPS: LIVE_MAPS } = await load('src/config/maps/index.js');
const { MAP_REGISTRY: LIVE_REGISTRY } = await load('src/config/MapRegistry.js');
const { CONTRACT_POOL, validOn, hintFor } = await load('src/config/ContractPool.js');
const { GATE_NUM_DICE, CONTRACT_COUNT, DISTRICT_SHOPS, ITEMS, HBD_LENGTHS, buildHbdConfig } = await load('src/config/GameConfig.js');
const { hasTheme } = await load('src/config/ThemeTokens.js');
const { FEATURE_KEYS } = await load('src/config/MapDefaults.js');

// A board must be able to deal its opening hand twice over before the deck
// repeats a slot.
const MIN_BOUNTIES = CONTRACT_COUNT * 2;

let problems = [];
const bad = (id, msg) => problems.push(`${id}: ${msg}`);
let checked = 0;

/** Every problem with these boards, one line each ([] when they all pass). */
export function checkMaps(MAPS = LIVE_MAPS, MAP_REGISTRY = LIVE_REGISTRY) {
    problems = [];
    checked = 0;

    // ── Registry ────────────────────────────────────────────────────────────────
    const seen = new Set();
    for (const e of MAP_REGISTRY) {
        if (!e.id) { bad('(registry)', 'a card has no id'); continue; }
        if (seen.has(e.id)) bad(e.id, 'id appears twice in MapRegistry');
        seen.add(e.id);
        if (!e.name) bad(e.id, 'registry card has no name');
        if (e.available !== false && !MAPS[e.id]) bad(e.id, 'registry card is available but has no module in maps/index.js');
    }
    for (const [key, m] of Object.entries(MAPS)) {
        if (m.id !== key) bad(key, `module id is '${m.id}', key is '${key}'`);
        if (!seen.has(key)) bad(key, 'module has no MapRegistry card');
    }

    // ── Per board ───────────────────────────────────────────────────────────────
    for (const [id, m] of Object.entries(MAPS)) {
        checked++;
        const f = m.features || {};
        if (m.kind !== 'linear' && m.kind !== 'graph') bad(id, `kind/topology must be 'linear' or 'graph', got '${m.kind}'`);
        for (const k of Object.keys(f)) if (!FEATURE_KEYS.includes(k)) bad(id, `unknown feature flag '${k}' (MapDefaults.FEATURE_DEFAULTS)`);
        for (const [k, v] of Object.entries(f)) if (typeof v !== 'boolean') bad(id, `feature '${k}' is not true/false`);
        if (typeof m.score !== 'function') bad(id, 'no score(p) function');

        if (f.gate && m.gateNode !== null && m.gateNode !== undefined || f.gate && m.kind === 'linear') {
            const t = m.gateThreshold;
            if (typeof t !== 'number' || t < GATE_NUM_DICE || t > GATE_NUM_DICE * 6) bad(id, `gateThreshold ${t} cannot be rolled on ${GATE_NUM_DICE} dice`);
        }

        if (m.kind === 'graph') checkGraph(id, m, f);
        if (m.kind === 'linear') checkLinear(id, m, f);

        // Themes: every zone a player can stand in needs a palette.
        const zones = new Set([...(m.regionKeys || []), ...(m.hub ? [m.hub] : [])]);
        if (m.kind === 'graph') for (const n of Object.values(m.graph || {})) if (n.district) zones.add(n.district);
        for (const z of zones) if (!hasTheme(z)) bad(id, `zone '${z}' has no palette in DISTRICT_BIOMES (ThemeTokens)`);

        // Bounties.
        if (f.bounties) {
            const deck = CONTRACT_POOL.filter(c => validOn(c, id));
            if (deck.length < MIN_BOUNTIES) bad(id, `only ${deck.length} valid bounties, needs ${MIN_BOUNTIES}`);
            for (const c of deck) {
                const h = hintFor(c, id);
                if (/\{[a-z]+\}/i.test(h)) bad(id, `bounty ${c.id} hint still has a token: "${h}"`);
                if (c.type === 'visit_hq' && m.kind === 'graph' && !Object.values(m.graph).some(n => n.isHQ && n.district === c.param)) bad(id, `bounty ${c.id} asks for the ${c.param} HQ, which this board has no node for`);
                if (c.type === 'enter_district' && !(m.regionKeys || []).includes(c.param)) bad(id, `bounty ${c.id} names region '${c.param}', which this board does not have`);
            }
            if (!f.gate && deck.some(c => c.type === 'open_gate')) bad(id, 'a Gate bounty deals on a board with no Gate');
        }
    }
    return problems.slice();
}

function checkGraph(id, m, f) {
    const G = m.graph || {};
    const ids = Object.keys(G);
    if (!ids.length) { bad(id, 'graph is empty'); return; }
    if (!G[m.start]) bad(id, `start '${m.start}' is not a node`);
    const junctions = m.junctions instanceof Set ? m.junctions : new Set(m.junctions || []);
    for (const [nid, n] of Object.entries(G)) {
        if (n.id !== undefined && n.id !== nid) bad(id, `node '${nid}' says its id is '${n.id}'`);
        const next = n.next || [];
        if (!next.length) bad(id, `node '${nid}' has no way out`);
        for (const t of next) if (!G[t]) bad(id, `node '${nid}' leads to '${t}', which does not exist`);
        if ((n.isJunction || junctions.has(nid)) && next.length < 2) bad(id, `fork '${nid}' has only ${next.length} way out`);
        if (n.type === 'shop') {
            // A key DISTRICT_SHOPS does not list (or lists as null) sells the
            // whole rack (ModalManager, Bot). A listed rack must be real items.
            const key = n.shopDistrict || n.district;
            const rack = DISTRICT_SHOPS[key];
            if (Array.isArray(rack)) {
                if (!rack.length) bad(id, `shop '${nid}' (${key}) sells nothing`);
                for (const it of rack) if (!ITEMS[it]) bad(id, `shop '${nid}' (${key}) sells '${it}', which is not an item`);
            }
        }
    }
    for (const j of junctions) if (!G[j]) bad(id, `junction '${j}' is not a node`);
    for (const [j, opts] of Object.entries(m.branches || {})) {
        if (!G[j]) { bad(id, `branch buttons for '${j}', which is not a node`); continue; }
        for (const o of opts) if (!(G[j].next || []).includes(o.nodeId)) bad(id, `branch button '${o.label || o.nodeId}' at '${j}' points at '${o.nodeId}', which is not a way out of it`);
    }
    for (const o of m.ordered || []) if (!G[o]) bad(id, `ordered lists '${o}', which is not a node`);

    // Reachable from the start, and (round-count boards) back to it.
    const fwd = _reach(m.start, k => G[k]?.next || []);
    const unreached = ids.filter(k => !fwd.has(k));
    if (unreached.length) bad(id, `${unreached.length} node(s) cannot be reached from the start: ${unreached.slice(0, 6).join(', ')}`);
    if (f.roundLimit) {
        const rev = {};
        for (const [k, n] of Object.entries(G)) for (const t of n.next || []) (rev[t] ||= []).push(k);
        const back = _reach(m.start, k => rev[k] || []);
        const stuck = ids.filter(k => !back.has(k));
        if (stuck.length) bad(id, `${stuck.length} node(s) never lead back round to the start: ${stuck.slice(0, 6).join(', ')}`);
    }

    if (f.gate && m.gateNode !== null && m.gateNode !== undefined) {
        if (!G[m.gateNode]) bad(id, `gateNode '${m.gateNode}' is not a node`);
        else if (G[m.gateNode].type !== 'gate') bad(id, `gateNode '${m.gateNode}' is not a 'gate' space`);
    }
    if (!Object.values(G).some(n => n.type === 'shop')) bad(id, 'no shop space');
    if (f.hqBonus) for (const r of m.regionKeys || []) if (!Object.values(G).some(n => n.isHQ && n.district === r)) bad(id, `hqBonus is on but region '${r}' has no HQ node`);
    if (f.landmarks) {
        const L = m.landmarks && m.landmarks.nodes;
        if (!L || !Object.keys(L).length) bad(id, 'landmarks is on but the board lists no landmarks');
        else for (const nid of Object.keys(L)) if (!G[nid] || G[nid].type !== 'landmark') bad(id, `landmark '${nid}' is not a 'landmark' space`);
    }

    // Pools: one entry per open slot (BoardSetup falls back to plain coins on a
    // short pool and silently drops the rest of a long one).
    if (m.pools) {
        const open = {};
        for (const n of Object.values(G)) if (!n.isJunction && n.type === null) open[n.district] = (open[n.district] || 0) + 1;
        for (const [k, cnt] of Object.entries(open)) {
            const pool = m.pools[k] || m.pools[m.hub];
            if (!pool) bad(id, `region '${k}' has ${cnt} open slot(s) and no pool`);
            else if (m.pools[k] && pool.length !== cnt) bad(id, `pool '${k}' has ${pool.length} spaces for ${cnt} open slot(s)`);
        }
    }
}

function checkLinear(id, m, f) {
    for (const len of HBD_LENGTHS) {
        const c = buildHbdConfig(len);
        if (c.length !== len) bad(id, `length ${len} does not build`);
        if (c.finish !== len - 1) bad(id, `length ${len}: finish is ${c.finish}`);
        if (f.gate && !(c.gatePos > 0 && c.gatePos < c.finish)) bad(id, `length ${len}: the Gate (${c.gatePos}) is not between start and finish`);
        if (!c.shopSpaces.size) bad(id, `length ${len}: no shop`);
        if (c.shopSpaces.has(c.gatePos)) bad(id, `length ${len}: a shop sits on the Gate`);
    }
    if (f.roundLimit) bad(id, 'a linear board ends at its finish line; roundLimit must be false');
}

function _reach(from, step) {
    const out = new Set([from]);
    const q = [from];
    while (q.length) for (const t of step(q.shift())) if (!out.has(t)) { out.add(t); q.push(t); }
    return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
    checkMaps();
    if (problems.length) {
        console.log(`FAIL check-maps: ${problems.length} problem(s) across ${checked} board(s)`);
        problems.forEach(p => console.log('  - ' + p));
        process.exit(1);
    }
    console.log(`PASS check-maps: ${checked} board(s) meet the map contract (graph, gate, shops, HQs, pools, themes, bounties)`);
}
