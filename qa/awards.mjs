// qa/awards.mjs — match-end bonus awards (src/config/BonusAwards.js, src/core/Awards.js)
// Run: node --no-warnings qa/awards.mjs    (no browser; the turn sim's stubs)
//
// 1. The draw: 2 awards whenever 2+ categories qualify, 1 when one does, 0 when
//    none; never an award nobody qualifies for; a tie pays every tied seat and
//    says TIE; the same seed draws the same awards and winners (what lets a
//    resumed match, and every phone online, agree); boards without duels,
//    buddies or bounties never draw those awards.
// 2. Paying: settle() pays each winner once, a second call pays nothing, and
//    the house rule "awards off" draws none.
// 3. Whole City matches, all bots, 2-4 seats: the counts fill (spaces moved,
//    coins spent, fines), the awards are drawn before the win screen, their
//    coins are in the final totals, they are in the net snapshot, and the
//    pool has no leader or comeback award.
import { register } from 'node:module';
import * as Clock from './sim/clock.mjs';

Clock.install();
register('./sim/hooks.mjs', import.meta.url);
const Stubs = await import('./sim/stubs.mjs');
const GS = await import('../src/core/GameState.js');
const { state } = GS;
Stubs.bindState(state);
const Awards = await import('../src/core/Awards.js');
const MatchRng = await import('../src/core/MatchRng.js');
const { BONUS_AWARDS, AWARDS_PER_MATCH, AWARD_COINS } = await import('../src/config/BonusAwards.js');
// src/net/ is stubbed under the sim, and NetProtocol imports nothing, so load
// a copy of the real file from outside src/.
const { readFileSync, writeFileSync, mkdtempSync } = await import('node:fs');
const os = await import('node:os'); const pth = await import('node:path');
const tmpProto = pth.join(mkdtempSync(pth.join(os.tmpdir(), 'hbd-net-')), 'NetProtocol.mjs');
writeFileSync(tmpProto, readFileSync(new URL('../src/net/NetProtocol.js', import.meta.url), 'utf8'));
const { snapshot } = await import(tmpProto);

const fails = []; let n = 0;
const t = (ok, msg) => { n++; if (!ok) fails.push(msg); };
for (const lvl of ['error', 'warn']) console[lvl] = () => {};

const P = (id, o = {}) => ({ id, name: 'P' + id, coins: 10, coinsEarned: 10, coinsEarnedThisRound: 0, mgWins: 0, duelsWon: 0, contractsClaimed: 0, alliesClaimed: 0,
    awardStats: { hazardsHit: 0, spacesMoved: 0, coinsSpent: 0, ...(o.aw || {}) }, ...o });
const all = () => true;
const pool = Awards.poolFor(all);

// ── 1. The draw ────────────────────────────────────────────────────────────
t(AWARDS_PER_MATCH === 2 && BONUS_AWARDS.length === 7, 'pool size / per-match count');
t(!BONUS_AWARDS.some(a => /lead|behind|last|comeback|slayer|underdog/i.test(a.id + a.title + a.description)), 'a catch-up or leader award is in the pool');
for (let seed = 1; seed <= 200; seed++) {
    const players = [0, 1, 2, 3].map(i => P(i, { mgWins: seed % (i + 2), duelsWon: (seed >> i) & 1, aw: { spacesMoved: (seed * (i + 3)) % 17, coinsSpent: (seed + i) % 3 === 0 ? 6 : 0, hazardsHit: i === 2 ? seed % 2 : 0 } }));
    const stats = Awards.matchStats(players);
    const qualifying = pool.filter(a => players.some(p => a.qualifies(stats, p.id)));
    const got = Awards.draw(players, { rng: MatchRng.stream('awards', seed), pool });
    t(got.length === Math.min(2, qualifying.length), `seed ${seed}: drew ${got.length} with ${qualifying.length} qualifying`);
    t(new Set(got.map(a => a.id)).size === got.length, `seed ${seed}: the same award twice`);
    for (const a of got) {
        const def = BONUS_AWARDS.find(d => d.id === a.id);
        t(qualifying.includes(def), `seed ${seed}: ${a.id} drawn but nobody qualifies`);
        const best = Math.max(...players.map(p => stats[p.id][def.metricKey]));
        t(a.value === best && a.winners.every(w => stats[w][def.metricKey] === best), `seed ${seed}: ${a.id} not paid to the top count`);
        t(a.winners.length === players.filter(p => stats[p.id][def.metricKey] === best).length, `seed ${seed}: ${a.id} left out a tied seat`);
        t(a.tie === (a.winners.length > 1), `seed ${seed}: ${a.id} tie flag`);
    }
    const again = Awards.draw(players, { rng: MatchRng.stream('awards', seed), pool });
    t(JSON.stringify(again) === JSON.stringify(got), `seed ${seed}: the same seed drew different awards`);
}
const one = [P(0, { mgWins: 2 }), P(1)];
t(Awards.draw(one, { pool }).length === 1, 'one qualifying category should draw one award');
t(Awards.draw([P(0), P(1)], { pool }).length === 0, 'nobody qualifying should draw none');
const tie = Awards.draw([P(0, { mgWins: 3 }), P(1, { mgWins: 3 }), P(2, { mgWins: 1 })], { pool: pool.filter(a => a.id === 'minigame_menace') });
t(tie[0]?.tie && tie[0].winners.join() === '0,1', 'a tie should pay both tied seats');
const hbdPool = Awards.poolFor(f => ({ duels: false, buddies: false, bounties: false })[f] ?? true);
t(!hbdPool.some(a => ['duelist', 'buddy_magnet', 'bounty_hunter'].includes(a.id)), 'a board without duels/buddies/bounties can draw them');

// ── 2. Paying ──────────────────────────────────────────────────────────────
state.players = [P(0, { mgWins: 2, aw: { spacesMoved: 9 } }), P(1, { mgWins: 2, aw: { spacesMoved: 4 } })];
state.bonusAwards = null; state.bonusAwardsOn = undefined; state.matchSeed = 7;
const paid = Awards.settle({ rng: MatchRng.stream('awards') });
const expect = [0, 1].map(s => 10 + Awards.coinsFor(s, paid));
t(paid.length === 2, `settle drew ${paid.length}`);
t(state.players.every((p, i) => p.coins === expect[i]), 'settle did not pay the winners');
Awards.settle();
t(state.players.every((p, i) => p.coins === expect[i]), 'a second settle paid again');
state.bonusAwards = null; state.bonusAwardsOn = false;
t(Awards.settle().length === 0, 'awards off still drew awards');
state.bonusAwardsOn = undefined;

// ── 3. Whole matches ───────────────────────────────────────────────────────
const GC = await import('../src/core/GameController.js');
const Director = await import('../src/core/Director.js');
function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }
async function match(map, seats, seed) {
    const rng = mulberry(seed); Math.random = rng; Stubs.setRng(rng); Clock.reset(); Director.reset();
    Stubs.hooks.onCall = (rel, name) => { if (name === 'showPassModal') setTimeout(() => GC.resolvePassModal(), 700); };
    // The finish card on the Dash waits for a tap before the win screen.
    Stubs.hooks.onMessage = () => { if (state.gameState === 'GAME_OVER') setTimeout(() => GC.resolveMsgModal(), 900); };
    GS.setPlayerCount(seats);
    state.selectedMap = map; state.playStyle = '1p'; state.botDifficulty = 'medium';
    state.hbdLength = 50; state.cityRounds = 6; state.gameStarted = false;
    state.players.forEach((p, i) => { p.isBot = true; p.name = 'BOT' + i; });
    GC.startGame();
    let guard = 0, over = false;
    while (guard++ < 600000 && Clock.step()) {
        if (state.gameState === 'GAME_OVER') over = true;
        if (over && Array.isArray(state.bonusAwards)) break;
    }
    return over;
}
// (The Dash never reaches its Crown under the sim's dice, so its pool rule is
// checked in part 1 and its whole match on a phone.)
for (const [map, seats, seed] of [['city_circuit', 4, 11], ['city_circuit', 2, 12], ['city_circuit', 3, 13]]) {
    const over = await match(map, seats, seed);
    t(over, `${map} ${seats}p: the match never ended`);
    if (!over) continue;
    const aw = state.bonusAwards;
    t(Array.isArray(aw) && aw.length === 2, `${map} ${seats}p: ${aw ? aw.length : 'no'} awards drawn at the end`);
    t(state.players.every(p => p.awardStats.spacesMoved > 0), `${map} ${seats}p: spaces moved not counted for every seat`);
    t(state.players.some(p => p.awardStats.coinsSpent > 0 || p.awardStats.hazardsHit > 0), `${map} ${seats}p: no coins spent and no fines counted in a whole match`);
    t((aw || []).every(a => a.winners.every(w => state.players[w].coinsEarned >= AWARD_COINS)), `${map}: award coins not in a winner's earnings`);
    if (snapshot) {
        globalThis.getComputedStyle ||= () => ({ display: 'none' });
        const snap = snapshot(state);
        t(JSON.stringify(snap.awards) === JSON.stringify(aw), `${map}: the awards are not in the net snapshot`);
        t(snap.p.every((sp, i) => sp.aw && sp.aw.spacesMoved === state.players[i].awardStats.spacesMoved), `${map}: award counts are not in the net snapshot`);
    }
}

if (fails.length) {
    console.log(`FAIL awards: ${fails.length} of ${n}`);
    [...new Set(fails)].slice(0, 20).forEach(f => console.log('  - ' + f));
    process.exit(1);
}
console.log(`PASS awards: ${n} checks (200 seeded draws: 2 when 2+ qualify, only qualifying, ties pay all, same seed same awards; paid once; three whole City matches)`);
process.exit(0);
