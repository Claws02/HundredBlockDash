// qa/mapcheck.mjs — the map pipeline: check-maps, theme tokens, Gate hints.
// Run: node --no-warnings qa/mapcheck.mjs   (no browser, no server)
//
// 1. scripts/check-maps.mjs passes on the live boards, and FAILS on each kind
//    of broken board it exists to catch (a check that never fires is no check).
// 2. ThemeTokens: every zone yields every token, colours are #rrggbb, the
//    tokens carry exactly the values the renderer reads today (no visual
//    change), and cssVars() names them --theme-*.
// 3. Gate hints say the board's own score: 15 on City, 15 on Star Territory.
// 4. MapDefaults.defineMap fills a minimal blueprint into a board check-maps passes.
import { checkMaps } from '../scripts/check-maps.mjs';
import { MAPS } from '../src/config/maps/index.js';
import { MAP_REGISTRY } from '../src/config/MapRegistry.js';
import { CONTRACT_POOL, hintFor, validOn, mapBountyTags } from '../src/config/ContractPool.js';
import { DISTRICT_BIOMES, HBD_BIOMES } from '../src/config/GameConfig.js';
import * as Theme from '../src/config/ThemeTokens.js';
import { defineMap, registryEntry } from '../src/config/MapDefaults.js';

const fails = [];
const check = (ok, msg) => { if (!ok) fails.push(msg); };
let n = 0;
const t = (ok, msg) => { n++; check(ok, msg); };

// ── 1. check-maps ───────────────────────────────────────────────────────────
t(checkMaps().length === 0, `live boards fail check-maps: ${checkMaps().join(' | ')}`);

const city = MAPS.city_circuit;
const cloneGraph = g => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, { ...v, next: [...(v.next || [])] }]));
const broken = (label, mutate, expect) => {
    const g = cloneGraph(city.graph);
    const m = { ...city, graph: g, features: { ...city.features }, pools: { ...city.pools } };
    const reg = MAP_REGISTRY.map(e => ({ ...e }));
    mutate(m, g, reg);
    const out = checkMaps({ ...MAPS, city_circuit: m }, reg);
    t(out.some(p => expect.test(p)), `check-maps missed: ${label} (got: ${out.join(' | ') || 'nothing'})`);
};
broken('a next that points nowhere',       (m, g) => { g.r2.next = ['nowhere']; },                 /does not exist/);
broken('a fork with one way out',          (m, g) => { g.bp_a.next = ['r1']; },                    /fork 'bp_a' has only 1/);
broken('an unreachable space',             (m, g) => { g.orphan = { id: 'orphan', type: 'coin', district: 'ring', next: ['r1'] }; }, /cannot be reached/);
broken('a dead end on a lap board',        (m, g) => { g.r20.next = ['dead']; g.dead = { id: 'dead', type: 'coin', district: 'ring', next: ['dead'] }; }, /never lead back/);
broken('a Gate no dice can open',          m => { m.gateThreshold = 40; },                        /cannot be rolled/);
broken('a gateNode that is not a gate',    m => { m.gateNode = 'r2'; },                            /not a 'gate' space/);
broken('a region with no palette',         (m, g) => { g.r2.district = 'moon'; },                  /'moon' has no palette/);
broken('a pool the wrong size',            m => { m.pools.fin = m.pools.fin.slice(1); },           /pool 'fin' has/);
broken('hqBonus with a region missing its HQ', (m, g) => { g.fin_9.isHQ = false; },               /region 'fin' has no HQ/);
broken('a branch button off the fork',     m => { m.branches = { ...m.branches, bp_a: [{ nodeId: 'r9', label: 'X' }] }; }, /not a way out/);
broken('an unknown feature flag',          m => { m.features.teleporters = true; },                /unknown feature flag/);
broken('a duplicate registry id',          (m, g, reg) => { reg.push({ ...reg[0] }); },            /appears twice/);
broken('a bounty naming a missing region', m => { m.regionKeys = ['fin', 'ba', 'shop']; },        /names region 'ind'/);

// ── 2. Theme tokens ─────────────────────────────────────────────────────────
const all = Theme.themes();
const zones = [...Object.keys(DISTRICT_BIOMES), ...HBD_BIOMES.map(b => b.key)];
t(zones.every(z => all[z]), 'a zone has no theme');
for (const z of zones) {
    const tok = all[z];
    for (const k of Theme.TOKEN_KEYS) t(k in tok, `${z} is missing token ${k}`);
    for (const k of ['road', 'accent', 'uiPrimary', 'uiMuted', 'fog', 'skyTop', 'skyBottom']) t(/^#[0-9a-f]{6}$/.test(tok[k] || ''), `${z}.${k} is not #rrggbb: ${tok[k]}`);
    const b = DISTRICT_BIOMES[z] || HBD_BIOMES.find(r => r.key === z);
    const hex = v => typeof v === 'number' ? '#' + v.toString(16).padStart(6, '0') : String(v).toLowerCase();
    t(tok.skyTop === hex(b.bgTop) && tok.skyBottom === hex(b.bgBot) && tok.fog === hex(b.fog), `${z}: sky/fog tokens differ from the values the renderer draws`);
    t(tok.accent === hex(b.floorEdge) && tok.road === hex(b.pathTint), `${z}: accent/road tokens differ from floorEdge/pathTint`);
}
t(Theme.theme('nope').key === 'ring', 'an unknown zone does not fall back to the Ring Road');
t(all.ba.timeOfDay === 'night' && all.ring.timeOfDay === 'midday', 'time of day lost for City zones');
const vars = Theme.cssVars(all.fin);
t(vars['--theme-sky-top'] === all.fin.skyTop && vars['--theme-ui-primary'] === all.fin.uiPrimary, 'cssVars names are not --theme-kebab-case');
const fake = { style: { props: {}, setProperty(k, v) { this.props[k] = v; } }, dataset: {} };
Theme.applyTheme(fake, 'shop');
t(fake.style.props['--theme-accent'] === all.shop.accent && fake.dataset.theme === 'shop', 'applyTheme does not set the variables');

// The renderer draws the sky and fog from the tokens, not from the raw table.
const { readFileSync } = await import('node:fs');
const rsrc = readFileSync(new URL('../src/engine/Renderer.js', import.meta.url), 'utf8');
const ubv = rsrc.slice(rsrc.indexOf('export function updateBiomeVisuals('), rsrc.indexOf('function _skyStars('));
t(/ThemeTokens\.(theme|tokensOf)\(/.test(ubv) && !/\bb\.(bgTop|bgBot|fog)\b/.test(ubv), 'updateBiomeVisuals reads the biome table instead of the theme tokens');
t(Theme.theme('fin', 'city_circuit').skyTop === all.fin.skyTop, 'a board with no layout looks changes the tokens');

// ── 3. Gate hints follow the board ──────────────────────────────────────────
const card = id => CONTRACT_POOL.find(c => c.id === id);
t(hintFor(card('c24'), 'city_circuit').includes('15 or more'), `City Gate hint: "${hintFor(card('c24'), 'city_circuit')}"`);
t(hintFor(card('c12'), 'city_circuit').includes('15+'), `City Industrial hint: "${hintFor(card('c12'), 'city_circuit')}"`);
t(hintFor(card('c24'), 'star_territory').includes('15 or more'), 'Star Territory Gate hint');
t(hintFor(card('w06'), 'star_territory').includes('15+'), 'Star Territory Mine hint');
t(!CONTRACT_POOL.some(c => /\b20(\+| or more)/.test(c.hint)), 'a bounty hint still types a Gate score');
const hbdReg = MAP_REGISTRY.find(e => e.id === 'hundred_block_dash');
t(hbdReg.longDesc.includes(`${MAPS.hundred_block_dash.gateThreshold}+`), 'the Dash card names a Rift score other than its own');
t(mapBountyTags('city_circuit').has('duel') && !mapBountyTags('hundred_block_dash').has('duel'), 'bounty tags not derived from features');
t(validOn(card('c13'), 'city_circuit') && !validOn(card('c13'), 'hundred_block_dash'), 'needs: [duel] does not filter');

// ── 4. defineMap ────────────────────────────────────────────────────────────
const G = {
    a0: { id: 'a0', type: 'start', district: 'loop', next: ['a1'] },
    a1: { id: 'a1', type: 'shop',  district: 'loop', next: ['fk'] },
    fk: { id: 'fk', isJunction: true, district: 'loop', next: ['a2', 'b0'] },
    a2: { id: 'a2', type: 'coin',  district: 'loop', next: ['a0'] },
    b0: { id: 'b0', type: 'coin',  district: 'ring', next: ['a0'] },
};
const tiny = defineMap({ id: 'tiny', topology: 'graph', start: 'a0', graph: G, hub: 'loop', features: { bounties: true } });
t(tiny.kind === 'graph' && tiny.junctions.has('fk') && tiny.regionKeys.join() === 'ring' && tiny.features.duels === false, 'defineMap defaults');
t(tiny.winCondition === 'rounds', 'defineMap winCondition');
const reg2 = [...MAP_REGISTRY, registryEntry({ id: 'tiny', name: 'Tiny' })];
const out = checkMaps({ ...MAPS, tiny: { ...tiny, regionKeys: [] } }, reg2).filter(p => p.startsWith('tiny'));
t(out.every(p => /zone 'loop'/.test(p)) && out.length === 1, `a defineMap board only lacks its new hub palette: ${out.join(' | ')}`);

if (fails.length) {
    console.log(`FAIL mapcheck: ${fails.length} of ${n}`);
    fails.forEach(f => console.log('  - ' + f));
    process.exit(1);
}
console.log(`PASS mapcheck: ${n} checks (check-maps fires on 13 kinds of broken board, theme tokens match today's colours, Gate hints follow the board, defineMap)`);
