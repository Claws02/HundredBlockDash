// qa/boardevents.mjs — board events (src/config/BoardEvents.js, src/core/BoardEvents.js)
// Run: node --no-warnings qa/boardevents.mjs   (no browser; the turn sim's stubs)
//
// 1. Cadence: every 3 rounds from round 4 by default (4, 7, 10 ...), every 2
//    from round 3 when set, none when off; never the same event twice running;
//    the pick is a pure function of seed + round (a resume and every phone agree);
//    Bounty Surge never comes up on a board without Bounties.
// 2. Hooks: Coin Rush doubles coin spaces, Tailwind adds 1 to a normal roll and
//    not to a forced one, Flash Sale stacks with Back Alley's 25% and the Grand
//    Mall's 50% and never prices below 1, Double Dues doubles fines, Bounty
//    Surge pays once per round. Off-event rounds change nothing.
// 3. A whole all-bot 4-seat City match: events start and end on cadence, each lasts
//    exactly its round, the event survives a MatchSave round trip, and it is
//    in the net snapshot. Turns still flow (no stall).
import { register } from 'node:module';
import * as Clock from './sim/clock.mjs';

Clock.install();
register('./sim/hooks.mjs', import.meta.url);
const Stubs = await import('./sim/stubs.mjs');
const GS = await import('../src/core/GameState.js');
const { state } = GS;
Stubs.bindState(state);
const BE = await import('../src/core/BoardEvents.js');
const { BOARD_EVENTS } = await import('../src/config/BoardEvents.js');
const { BA_DISCOUNT, GRAND_MALL_DISCOUNT, ITEMS, FINE_AMOUNT, BIG_FINE_AMOUNT, TRAP_AMOUNT } = await import('../src/config/GameConfig.js');
const MatchSave = await import('../src/core/MatchSave.js');
const { readFileSync, writeFileSync, mkdtempSync } = await import('node:fs');
const os = await import('node:os'); const pth = await import('node:path');
const tmpProto = pth.join(mkdtempSync(pth.join(os.tmpdir(), 'hbd-net-')), 'NetProtocol.mjs');
writeFileSync(tmpProto, readFileSync(new URL('../src/net/NetProtocol.js', import.meta.url), 'utf8'));
const { snapshot } = await import(tmpProto);
globalThis.getComputedStyle ||= () => ({ display: 'none' });

const fails = []; let n = 0;
const t = (ok, msg) => { n++; if (!ok) fails.push(msg); };
for (const lvl of ['error', 'warn']) console[lvl] = () => {};

// ── 1. Cadence and the pick ────────────────────────────────────────────────
const rounds = (every) => Array.from({ length: 20 }, (_, i) => i + 1).filter(r => BE.isEventRound(r, every));
t(rounds(3).join() === '4,7,10,13,16,19', `every 3: ${rounds(3)}`);
t(rounds(2).join() === '3,5,7,9,11,13,15,17,19', `every 2: ${rounds(2)}`);
t(rounds(0).length === 0, 'off still has event rounds');
for (let seed = 1; seed <= 150; seed++) {
    for (const mapId of ['city_circuit', 'hundred_block_dash']) {
        let prev = null;
        for (const r of rounds(3)) {
            const ids = BE.pickFor(r, { mapId, seed, n: 3, k: 1 });
            t(ids.length === 1, `seed ${seed} ${mapId} r${r}: ${ids.length} events`);
            t(JSON.stringify(ids) === JSON.stringify(BE.pickFor(r, { mapId, seed, n: 3, k: 1 })), `seed ${seed} r${r}: not reproducible`);
            if (prev) t(ids[0] !== prev, `seed ${seed} ${mapId} r${r}: ${ids[0]} twice running`);
            if (mapId === 'hundred_block_dash') t(ids[0] !== 'bounty_surge', `seed ${seed}: Bounty Surge on the Dash`);
            prev = ids[0];
        }
        t(BE.pickFor(5, { mapId, seed, n: 3, k: 1 }).length === 0, 'a non-event round picked an event');
        const two = BE.pickFor(3, { mapId, seed, n: 2, k: 2 });
        t(two.length === 2 && two[0] !== two[1], `chaos: two distinct events (${two})`);
    }
}
t(BOARD_EVENTS.every(e => e.durationRounds === 1), 'an event lasts more than one round');
t(!BOARD_EVENTS.some(e => /lead|behind|last|comeback|frenzy|slayer/i.test(e.id + e.name + e.shortDesc)), 'a leader or comeback event is in the pool');

// ── 2. Hooks ───────────────────────────────────────────────────────────────
state.selectedMap = 'city_circuit';
const on = id => { state.boardEvent = { round: 4, ids: [id], surgeUsed: false }; };
state.boardEvent = null;
t(BE.coinPay(3) === 3 && BE.rollDistance(4, 'normal') === 4 && BE.shopRate(BA_DISCOUNT) === BA_DISCOUNT && BE.penalty(FINE_AMOUNT) === FINE_AMOUNT && BE.takeBountyBonus() === 0, 'a round with no event changes something');
on('coin_rush'); t(BE.coinPay(3) === 6 && BE.coinPay(8) === 16, 'Coin Rush does not double coin spaces');
on('tailwind');  t(BE.rollDistance(4, 'normal') === 5 && BE.rollDistance(1, 'cursed_forced') === 1, 'Tailwind: +1 on a normal roll only');
on('flash_sale');
t(BE.shopRate(1) === 0.75 && Math.abs(BE.shopRate(BA_DISCOUNT) - 0.5625) < 1e-9 && BE.shopRate(GRAND_MALL_DISCOUNT) === 0.375, 'Flash Sale does not stack with the board discounts');
t(Object.values(ITEMS).every(it => BE.priceAt(it.price, BE.shopRate(GRAND_MALL_DISCOUNT)) >= 1), 'a Flash Sale price went below 1');
t(BE.priceAt(1, 0.01) === 1 && BE.priceAt(12, 0.75) === 9, 'priceAt rounding / floor');
on('double_dues'); t(BE.penalty(FINE_AMOUNT) === FINE_AMOUNT * 2 && BE.penalty(BIG_FINE_AMOUNT) === BIG_FINE_AMOUNT * 2 && BE.penalty(TRAP_AMOUNT) === TRAP_AMOUNT * 2, 'Double Dues does not double fines');
on('bounty_surge'); t(BE.takeBountyBonus() === 5 && BE.takeBountyBonus() === 0, 'Bounty Surge pays more than once a round');
state.boardEvent = null;

// ── 3. A whole match ───────────────────────────────────────────────────────
const GC = await import('../src/core/GameController.js');
const Director = await import('../src/core/Director.js');
function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
// One match per process: the engine keeps module-level state between matches
// (see qa/turnsim.mjs), and turnsim already covers 2-4 seats.
for (const [seats, seed] of [[4, 21]]) {
    const rng = mulberry(seed); Math.random = rng; Stubs.setRng(rng); Clock.reset(); Director.reset();
    Stubs.hooks.onCall = (rel, name) => { if (name === 'showPassModal') setTimeout(() => GC.resolvePassModal(), 700); };
    Stubs.hooks.onMessage = () => {};
    GS.setPlayerCount(seats);
    state.selectedMap = 'city_circuit'; state.playStyle = '1p'; state.botDifficulty = 'medium';
    state.cityRounds = 12; state.gameStarted = false;
    state.players.forEach((p, i) => { p.isBot = true; p.name = 'BOT' + i; });
    GC.startGame();
    const seen = new Map();   // round -> event key seen during it
    let guard = 0, over = false, savedOk = null, snapOk = null;
    while (guard++ < 800000 && Clock.step()) {
        if (state.gameState === 'GAME_OVER') { over = true; break; }
        if (!state.gameStarted) continue;
        const r = (state.currentRound || 0) + 1;
        const key = state.boardEvent ? `${state.boardEvent.round}:${state.boardEvent.ids}` : '';
        if (state.gameState === 'PRE_ROLL') {
            if (!seen.has(r)) seen.set(r, new Set());
            seen.get(r).add(key);
            if (key && savedOk === null) {
                const blob = MatchSave.load();
                savedOk = !!blob && JSON.stringify(blob.state.boardEvent) === JSON.stringify(state.boardEvent);
                snapOk = JSON.stringify(snapshot(state).ev) === JSON.stringify(state.boardEvent);
            }
        }
    }
    t(over, `${seats}p: the match did not finish`);
    for (const [r, keys] of seen) {
        const want = BE.isEventRound(r, 3);
        const ks = [...keys];
        t(ks.length === 1, `${seats}p round ${r}: the event changed mid-round (${ks})`);
        t(want ? ks[0].startsWith(r + ':') : ks[0] === '', `${seats}p round ${r}: ${want ? 'no event' : 'an event'} (${ks[0]})`);
    }
    t(seen.size >= 11, `${seats}p: only ${seen.size} rounds seen`);
    t(savedOk === true, `${seats}p: the event is not in the match save`);
    t(snapOk === true, `${seats}p: the event is not in the net snapshot`);
}

if (fails.length) {
    console.log(`FAIL boardevents: ${fails.length} of ${n}`);
    [...new Set(fails)].slice(0, 20).forEach(f => console.log('  - ' + f));
    process.exit(1);
}
console.log(`PASS boardevents: ${n} checks (cadence 3 / 2 / off, 150 seeds x 2 boards never repeat or drift, every hook, Flash Sale stacking and floor, a whole 12-round 4-seat City match with save and snapshot)`);
process.exit(0);
