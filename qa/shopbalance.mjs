// ============================================================
// Shop balance check. Prints every shop item on the two live maps with its
// price, what it does, and how many rounds of average income it takes to
// afford — and fails if the shop has drifted out of shape:
//   - nothing is free
//   - nothing costs more than a player can hold during a match
//   - every description names the number its effect turns on
//
// Income is MEASURED, not assumed: whole all-bot matches run on the real turn
// engine (qa/sim/, the same harness as turnsim.mjs) with the round minigame
// paying the real place ladder. Bots shop, so "held" is what a player who
// shops like a bot actually has in hand; "earned" is gross income.
//
// usage: node qa/shopbalance.mjs [matches-per-config]     (default 12)
//        npm run shopbalance
// No browser and no server needed.
// ============================================================
import { register } from 'node:module';

const MATCHES = parseInt(process.argv[2] || '12', 10);

// ---------- one match per child process (the engine keeps module state) ----------
if (process.env.SB_CHILD) {
    const Clock = await import('./sim/clock.mjs');
    Clock.install();
    register('./sim/hooks.mjs', import.meta.url);
    const Stubs = await import('./sim/stubs.mjs');
    const GS = await import('../src/core/GameState.js');
    const GC = await import('../src/core/GameController.js');
    const Director = await import('../src/core/Director.js');
    const { MINIGAME_PLACE_COINS } = await import('../src/config/GameConfig.js');
    const { state } = GS;
    Stubs.bindState(state);
    for (const lvl of ['error', 'warn', 'log']) console[lvl] = () => {};

    const job = JSON.parse(process.env.SB_CHILD);
    let seed = job.seed;
    const rng = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    Math.random = rng; Stubs.setRng(rng); Clock.reset(); Director.reset();
    Stubs.hooks.gateDice = true;   // real gate rolls, or no Dash match ever finishes

    // The real round minigame pays by place: winner first, the rest in a
    // random order. Duels and buddy fights are left to the engine.
    Stubs.hooks.onMinigameWinner = (w, seats) => {
        if (state.mgContext) return;
        const ladder = MINIGAME_PLACE_COINS[seats.length] || MINIGAME_PLACE_COINS[4];
        const rest = seats.filter(s => s !== w).sort(() => rng() - 0.5);
        [w, ...rest].forEach((s, i) => { const p = state.players[s]; const c = ladder[i] || 0; p.coins += c; p.coinsEarned += c; });
    };
    const bought = {}, used = {}, fx = { anchorSet: 0, anchorSprung: 0 };
    let over = false;
    Stubs.hooks.onCall = (rel, name, args) => {
        if (name === 'showPassModal') setTimeout(() => GC.resolvePassModal(), 700);
        if (name === 'emit' && args[0] === 'winScreen') over = true;
        if (name === 'play' && args[0] === 'anchorSpring') fx.anchorSprung++;
        if (name !== 'toast' || typeof args[0] !== 'string') return;
        if (args[0].startsWith('⚓ Anchor set')) fx.anchorSet++;
        const m = args[0].match(/ (bought|grabbed|used) (.+)!$/);
        if (m) { const t = m[1] === 'used' ? used : bought; t[m[2]] = (t[m[2]] || 0) + 1; }
    };

    GS.setPlayerCount(job.players);
    state.selectedMap = job.map;
    state.playStyle = '1p';
    state.botDifficulty = 'medium';
    state.hbdLength = 100;
    state.cityRounds = 12;
    state.gameStarted = false;
    state.players.forEach((p, i) => { p.isBot = true; p.name = 'BOT' + i; });

    const rounds = [];      // per round end: [{ coins, earned }]
    let lastGS = null;
    GC.startGame();
    for (let guard = 0; guard < 2_000_000; guard++) {
        if (!Clock.step()) break;
        if (state.gameState !== lastGS) {
            if (state.gameState === 'MINIGAME' && !state.mgContext)
                rounds.push(state.players.map(p => ({ coins: p.coins, earned: p.coinsEarned })));
            lastGS = state.gameState;
        }
        if (over || state.totalTurns >= 400) break;
    }
    const end = state.players.map(p => ({ coins: p.coins, earned: p.coinsEarned, pos: p.pos }));
    process.stdout.write('\n@@RESULT ' + JSON.stringify({ rounds, end, over, turns: state.totalTurns, bought, used, fx }) + '\n');
    process.exit(0);
}

// ---------- parent: run the matches, then judge the shop ----------
const { execFileSync } = await import('node:child_process');
const { fileURLToPath } = await import('node:url');
const SELF = fileURLToPath(import.meta.url);
const CFG = await import('../src/config/GameConfig.js');
const { ITEMS, DISTRICT_SHOPS, BA_DISCOUNT, GRAND_MALL_DISCOUNT, MAX_INV } = CFG;

function child(job) {
    const out = execFileSync(process.execPath, ['--no-warnings', SELF], { env: { ...process.env, SB_CHILD: JSON.stringify(job) }, encoding: 'utf8', maxBuffer: 64 << 20 });
    const i = out.lastIndexOf('@@RESULT ');
    if (i < 0) throw new Error('child produced no result');
    return JSON.parse(out.slice(i + 9));
}

const MAPS = { city_circuit: 'City Circuit', hundred_block_dash: 'Hundred Block Dash' };
const income = {};   // map -> players -> { perRound, heldAt: {3,6,12}, rounds, bought, used }
for (const map of Object.keys(MAPS)) {
    income[map] = {};
    for (const players of [2, 4]) {
        const all = [];
        for (let m = 0; m < MATCHES; m++) all.push(child({ map, players, seed: 1 + m * 7919 }));
        const avgAt = (r, k) => {
            const v = all.filter(a => a.rounds[r - 1]).flatMap(a => a.rounds[r - 1].map(s => s[k]));
            return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN;
        };
        const nR = Math.max(...all.map(a => a.rounds.length));
        // Gross income per player per round, over the rounds every match reached.
        const full = Math.min(...all.map(a => a.rounds.length));
        const perRound = full > 1 ? (avgAt(full, 'earned') - avgAt(1, 'earned')) / (full - 1) : NaN;
        const sum = k => { const t = {}; all.forEach(a => Object.entries(a[k]).forEach(([n, c]) => t[n] = (t[n] || 0) + c)); return t; };
        income[map][players] = {
            perRound, rounds: all.reduce((s, a) => s + a.rounds.length, 0) / all.length, maxRounds: nR,
            heldAt: { 3: avgAt(3, 'coins'), 6: avgAt(6, 'coins'), 12: avgAt(12, 'coins') },
            earnedAt: { 3: avgAt(3, 'earned'), 6: avgAt(6, 'earned'), 12: avgAt(12, 'earned') },
            endHeld: all.flatMap(a => a.end.map(e => e.coins)).reduce((s, x) => s + x, 0) / (all.length * players),
            bought: sum('bought'), used: sum('used'), fx: sum('fx'),
        };
    }
}

const f1 = x => Number.isFinite(x) ? x.toFixed(1) : '—';
console.log(`\nCOIN FLOW (all-bot matches, ${MATCHES} per row; City 12 rounds, Dash 100 blocks; everyone starts on 10)`);
console.log('map                 seats  rounds  income/round  held@r3  held@r6  held@r12  held@end');
for (const [map, byN] of Object.entries(income)) for (const [n, s] of Object.entries(byN))
    console.log(`${MAPS[map].padEnd(19)} ${String(n).padStart(5)}  ${f1(s.rounds).padStart(6)}  ${f1(s.perRound).padStart(12)}  ${f1(s.heldAt[3]).padStart(7)}  ${f1(s.heldAt[6]).padStart(7)}  ${f1(s.heldAt[12]).padStart(8)}  ${f1(s.endHeld).padStart(8)}`);
console.log('(a round is two turns each at 2 seats and one turn each at 4; held = in hand after bots shop)');
for (const [map, byN] of Object.entries(income)) for (const [n, s] of Object.entries(byN)) {
    const list = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
    console.log(`  ${MAPS[map]} ${n}p  bots bought: ${list(s.bought)}  ·  Anchors set ${s.fx.anchorSet || 0}, sprung ${s.fx.anchorSprung || 0}`);
}

// ---------- where each item is sold, per map ----------
// Prices before the 2026-12-17 balance pass, kept so the table shows the move.
const OLD_PRICE = { shield: 8, anchor: 12, cursed_die: 16, custom_dice: 16, rocket: 20, steal: 20, swap: 20 };
const { GRAPH } = await import('../src/config/maps/city_circuit.js');
const ALL = Object.keys(ITEMS);
const stockOf = d => DISTRICT_SHOPS[d] || ALL;
const sold = { city_circuit: {}, hundred_block_dash: {} };   // map -> item -> [{ where, disc }]
const add = (map, id, where, disc) => (sold[map][id] ||= []).push({ where, disc });
for (const n of Object.values(GRAPH)) {
    if (n.type === 'shop') { const d = n.shopDistrict || 'ring'; stockOf(d).forEach(id => add('city_circuit', id, d, d === 'ba' ? BA_DISCOUNT : 1)); }
    if (n.isGrandMall) ALL.forEach(id => add('city_circuit', id, 'Grand Mall', GRAND_MALL_DISCOUNT));
}
const hbd = CFG.buildHbdConfig(CFG.HBD_DEFAULT_LENGTH);
for (const pos of hbd.shopSpaces) stockOf(CFG.hbdShopKey(pos)).forEach(id => add('hundred_block_dash', id, CFG.hbdShopKey(pos), 1));

// ---------- the table ----------
const problems = [];
const cost = (id, disc) => Math.ceil(ITEMS[id].price * disc);
console.log('\nSHOP (price = full price; "rounds" = rounds of average income to afford it, at 2 and 4 seats)');
console.log('item          map                 old  new  cheapest  rnds@2p  rnds@4p  shops  effect');
for (const [map, items] of Object.entries(sold)) {
    for (const id of ALL) {
        const it = ITEMS[id];
        const at = items[id] || [];
        if (!at.length) problems.push(`${it.name} is not sold anywhere on ${MAPS[map]}`);
        const cheapest = at.length ? Math.min(...at.map(a => cost(id, a.disc))) : NaN;
        const r = n => it.price / income[map][n].perRound;
        console.log(`${it.name.padEnd(13)} ${MAPS[map].padEnd(19)} ${String(OLD_PRICE[id] ?? '—').padStart(3)}  ${String(it.price).padStart(3)}  ${String(cheapest).padStart(8)}  ${f1(r(2)).padStart(7)}  ${f1(r(4)).padStart(7)}  ${String(at.length).padStart(5)}  ${it.desc}`);
        // 1. Nothing is free, at any discount.
        if (!(it.price > 0)) problems.push(`${it.name}: full price is ${it.price}`);
        at.forEach(a => { if (!(cost(id, a.disc) >= 1)) problems.push(`${it.name}: costs ${cost(id, a.disc)} at ${a.where}`); });
        // 2. Nothing is out of reach for the whole match: a player holding the
        //    average must be able to pay full price by the middle of it.
        for (const [n, s] of Object.entries(income[map])) {
            const mid = Math.min(6, Math.floor(s.rounds)) || 1;
            const held = [s.heldAt[mid], s.heldAt[3]].find(Number.isFinite);
            if (!(it.price <= held)) problems.push(`${it.name} (${it.price}) is more than the average player holds by round ${mid} on ${MAPS[map]} at ${n} seats (${f1(held)})`);
        }
    }
}
// 3. The copy names the number the effect turns on, and the code reads that
//    number from ITEMS rather than carrying its own copy.
const { readFileSync } = await import('node:fs');
const code = ['../src/core/GameController.js', '../src/engine/Physics.js'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
for (const [id, it] of Object.entries(ITEMS)) {
    if (it.amount === undefined) continue;
    if (!new RegExp(`(^|\\D)${it.amount}(\\D|$)`).test(it.desc)) problems.push(`${it.name}: description "${it.desc}" does not say ${it.amount}`);
    if (!code.includes(`ITEMS.${id}.amount`)) problems.push(`${it.name}: the effect does not read ITEMS.${id}.amount, so its ${it.amount} can drift from the copy`);
}
if (!(MAX_INV >= 1)) problems.push(`MAX_INV is ${MAX_INV}`);

if (problems.length) { console.log('\nFAIL'); problems.forEach(p => console.log('  - ' + p)); process.exit(1); }
console.log(`\nPASS  ${ALL.length} items: none free, all affordable by mid-match on both maps, every key number in its copy and read from ITEMS`);
