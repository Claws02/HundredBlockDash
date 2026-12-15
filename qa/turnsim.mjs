// ============================================================
// Turn-order simulator. Runs the REAL turn engine (src/core + src/config) with
// the renderer, UI, physics and minigames stubbed out (qa/sim/) on a virtual
// clock, so whole matches with any mix of humans and bots play in well under a
// second and every run replays exactly from its seed.
//
// It asserts what a player would otherwise have to notice by watching:
//   - every seat gets its turn, in order, every round — nobody is skipped
//   - only the active player ever rolls, and only once per turn
//   - the match never stalls with nothing scheduled
//
// usage: node qa/turnsim.mjs [matches-per-config]      (default 40)
//        SIM_SEED=7 SIM_VERBOSE=1 node qa/turnsim.mjs 1
// No browser and no server needed.
// ============================================================
import { register } from 'node:module';
import * as Clock from './sim/clock.mjs';

Clock.install();
register('./sim/hooks.mjs', import.meta.url);

const Stubs = await import('./sim/stubs.mjs');
const GS = await import('../src/core/GameState.js');
const GC = await import('../src/core/GameController.js');
const Director = await import('../src/core/Director.js');
const { state } = GS;
Stubs.bindState(state);

// Engine console noise is counted, not printed; SIM_VERBOSE shows it.
const consoleSeen = new Map();
for (const lvl of ['error', 'warn']) {
    const orig = console[lvl];
    console[lvl] = (...a) => { const k = String(a[0]).slice(0, 120); consoleSeen.set(k, (consoleSeen.get(k) || 0) + 1); if (process.env.SIM_VERBOSE) orig(...a); };
}
const MATCHES = parseInt(process.argv[2] || '40', 10);
const VERBOSE = !!process.env.SIM_VERBOSE;

function mulberry(seed) {
    return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// One match. `humans` is a list of seat indices played by a scripted human.
async function runMatch({ map, players, humans, seed, maxTurns = 48 }) {
    const rng = mulberry(seed);
    Math.random = rng;
    Stubs.setRng(rng);
    Clock.reset();
    Director.reset();

    const ev = [];                 // { t, kind, seat, turn }
    const problems = [];
    const isHuman = i => humans.includes(i);

    Stubs.hooks.onCall = (rel, name) => {
        if (name === 'showSwipeZone' && isHuman(state.activePlayer)) {
            const seat = state.activePlayer;
            setTimeout(() => {
                if (state.gameState === 'PRE_ROLL' && state.activePlayer === seat && GC.isMyTurn(seat)) GC.executeRoll(1.6);
            }, 900);
        }
    };
    Stubs.hooks.onMessage = (title, msg, opts) => {
        // The human reads the card and taps CONTINUE. A bot's own card is
        // dismissed by the engine; the minigame card waits for a human if any.
        const needsTap = state.gameState === 'MINIGAME_ACK'
            ? humans.length > 0
            : isHuman(state.activePlayer) && state.gameState === 'ACKNOWLEDGE';
        if (needsTap) setTimeout(() => { if (state.gameState === 'MINIGAME_ACK' || state.gameState === 'ACKNOWLEDGE') GC.resolveMsgModal(); }, 1400);
    };

    // Watch state transitions after every timer.
    let lastGS = null, lastKey = null, boostFor = -1;
    const watch = () => {
        // A BOOST space hands the same seat another roll; that is a rule, not a skip.
        if (state.rollAgainPending) boostFor = state.activePlayer;
        if (state.gameState !== lastGS) {
            // A seat parked at a shut gate spends its turn on the gate, never in PRE_ROLL.
            if (state.gameState === 'PRE_ROLL' || state.gameState === 'GATE') {
                // A turn is (turn counter, seat). Re-entering PRE_ROLL inside the
                // same turn (an item, the Cabbie, a BOOST re-roll) is not a new turn.
                const key = state.totalTurns + ':' + state.activePlayer;
                if (key !== lastKey && boostFor === state.activePlayer) { ev.push({ t: Clock.time(), kind: 'reenter', seat: state.activePlayer, turn: state.totalTurns }); boostFor = -1; }
                else if (key !== lastKey) { ev.push({ t: Clock.time(), kind: 'turn', seat: state.activePlayer, turn: state.totalTurns }); boostFor = -1; }
                else ev.push({ t: Clock.time(), kind: 'reenter', seat: state.activePlayer, turn: state.totalTurns });
                lastKey = key;
            }
            if (state.gameState === 'ROLLING') ev.push({ t: Clock.time(), kind: 'roll', seat: state.activePlayer, turn: state.totalTurns });
            // Only the round-end contest closes a round; duels and buddy fights
            // are minigames inside a turn.
            if (state.gameState === 'MINIGAME' && !state.mgContext) { ev.push({ t: Clock.time(), kind: 'minigame', turn: state.totalTurns }); lastKey = null; boostFor = -1; }
            if (state.gameState === 'MINIGAME_ACK' && !state.mgContext) ev.push({ t: Clock.time(), kind: 'mgwin', seat: state.lastMinigameWinner, turn: state.totalTurns });
            if (process.env.SIM_TRACE) { const ap = state.players[state.activePlayer]; ev.push({ t: Clock.time(), kind: 'state', to: state.gameState, seat: state.activePlayer, turn: state.totalTurns, cam: state.cameraState + ' pos ' + (ap && ap.pos) + ' ' + (ap && state.board[ap.pos] ? state.board[ap.pos].type : '') }); }
            lastGS = state.gameState;
        }
    };

    // Seat the table exactly as the menus would.
    GS.setPlayerCount(players);
    state.selectedMap = map;
    state.playStyle = humans.length > 1 ? 'pass' : '1p';
    state.botDifficulty = 'medium';
    state.hbdLength = 100;
    state.cityRounds = 6;
    state.gameStarted = false;
    state.players.forEach((p, i) => { p.isBot = !isHuman(i); p.name = (p.isBot ? 'BOT' : 'P') + i; });
    // pass-and-play prompt: the next human picks the phone up.
    const origPass = Stubs.hooks.onCall;
    Stubs.hooks.onCall = (rel, name, args) => {
        origPass(rel, name, args);
        if (name === 'showPassModal') setTimeout(() => GC.resolvePassModal(), 700);
        if (!isHuman(state.activePlayer)) return;
        // The scripted human's answer to every prompt the board can raise:
        // the cheapest "no thanks" or first option, after a human-ish pause.
        const soon = fn => setTimeout(fn, 800);
        if (name === 'showModal' && args[0] === 'shop-offer-modal') soon(() => GC.shopOfferSkip());
        if (name === 'openShop' && /ModalManager/.test(rel)) soon(() => GC.closeShopModal());
        if (name === 'showJunctionArrows') soon(() => GC.onBranchChosen(args[2][0].nodeId));
        if (name === 'showStarOffer') soon(() => GC.starOfferSkip());
        if (name === 'showAllyEncounterModal') soon(() => args[2](false));
        if (name === 'showAllyStealModal') soon(() => args[1](-1));
        if (name === 'showDuelPicker') soon(() => args[2](-1));
        if (name === 'showDuelModal') soon(() => args[2](1));
        if (name === 'openDropModal') soon(() => GC.cancelDrop());
        if (name === 'orientTo' && state.gameState === 'GATE') soon(() => { if (state.gameState === 'GATE' && !state.gateRolling) GC.rollGate(); });
        if (name === 'getElementById') return;
    };
    // The gate's CONTINUE button for a human.
    const gateBtn = document.getElementById('gate-continue-btn');
    gateBtn.style.display = 'none';

    GC.startGame();
    let guard = 0;
    while (guard++ < 400000) {
        if (!Clock.step()) {
            if (state.gameState !== 'GAME_OVER') problems.push(`STALL: nothing scheduled in state ${state.gameState}, active ${state.activePlayer}, turn ${state.totalTurns}`);
            break;
        }
        watch();
        if (state.gameState === 'GATE' && isHuman(state.activePlayer) && !state.gateRolling && gateBtn.style.display === 'block') {
            gateBtn.style.display = 'none';
            setTimeout(() => { if (state.gameState === 'GATE') GC.closeGate(); }, 800);
        }
        if (state.gameState === 'GAME_OVER') break;
        if (state.totalTurns >= maxTurns) break;
    }
    if (guard >= 400000) problems.push('RUNAWAY: timer loop never settled');

    // ---- invariants ----
    // 1. Every roll belongs to the turn that was opened for that seat.
    let open = null, rollsThisTurn = 0;
    for (const e of ev) {
        if (e.kind === 'turn') { open = e; rollsThisTurn = 0; }
        if (e.kind === 'reenter') rollsThisTurn = 0;   // BOOST: the same seat rolls again
        if (e.kind === 'roll') {
            rollsThisTurn++;
            if (!open) problems.push(`roll by seat ${e.seat} with no turn open`);
            else if (e.seat !== open.seat) problems.push(`seat ${e.seat} rolled during seat ${open.seat}'s turn (turn ${e.turn})`);
            else if (rollsThisTurn > 1) problems.push(`seat ${e.seat} rolled twice in one turn (turn ${e.turn})`);
        }
    }
    // 2. Between two minigames every seat gets exactly the same number of
    //    turns, and the rotation never jumps a seat.
    const segments = [[]];
    for (const e of ev) {
        if (e.kind === 'minigame') segments.push([]);
        else if (e.kind === 'turn') segments[segments.length - 1].push(e.seat);
    }
    const full = segments.slice(0, -1);   // the last segment may be cut off
    full.forEach((seg, r) => {
        const counts = Array(players).fill(0); seg.forEach(s => counts[s]++);
        if (new Set(counts).size > 1) problems.push(`round ${r + 1}: uneven turns ${JSON.stringify(counts)} (order ${seg.join(',')})`);
    });
    segments.forEach((seg, r) => {
        for (let i = 1; i < seg.length; i++) {
            const want = (seg[i - 1] + 1) % players;
            if (seg[i] !== want) problems.push(`round ${r + 1}: seat ${want} skipped (order ${seg.join(',')})`);
        }
    });
    if (VERBOSE) console.log(map, players, 'humans', humans, 'seed', seed, '\n ', segments.map(s => s.join(',')).join(' | '));
    return { problems, turns: state.totalTurns, rounds: full.length, ev };
}

// ---- one match per process: the engine keeps module-level state (bot think
// timers, the BOOST flag, the final-round latch) that only a page reload
// clears, so matches must not share a module graph. ----
if (process.env.SIM_CHILD) {
    const job = JSON.parse(process.env.SIM_CHILD);
    const r = await runMatch(job);
    if (process.env.SIM_TRACE) r.ev.forEach(e => console.log(String(e.t).padStart(8), e.kind.padEnd(8), e.to || '', 'seat', e.seat, 'turn', e.turn, e.cam || ''));
    process.stdout.write('\n@@RESULT ' + JSON.stringify({ problems: r.problems, turns: r.turns, rounds: r.rounds, console: [...consoleSeen] }) + '\n');
    process.exit(0);
}

const { execFileSync } = await import('node:child_process');
const { fileURLToPath } = await import('node:url');
const SELF = fileURLToPath(import.meta.url);
function child(job) {
    let out;
    try {
        out = execFileSync(process.execPath, ['--no-warnings', SELF], { env: { ...process.env, SIM_CHILD: JSON.stringify(job) }, encoding: 'utf8', maxBuffer: 64 << 20 });
    } catch (e) { out = String(e.stdout || '') + '\n@@RESULT ' + JSON.stringify({ problems: ['CRASH: ' + String(e.stderr || e.message).split('\n').slice(0, 3).join(' | ')], turns: 0, rounds: 0, console: [] }); }
    const i = out.lastIndexOf('@@RESULT ');
    if (process.env.SIM_TRACE) process.stdout.write(i < 0 ? out : out.slice(0, i));
    if (i < 0) return { problems: ['CRASH: no result'], turns: 0, rounds: 0, console: [] };
    return JSON.parse(out.slice(i + 9));
}

const configs = [];
for (const map of ['hundred_block_dash', 'city_circuit']) {
    for (const players of [2, 3, 4]) {
        configs.push({ map, players, humans: [0] });          // you + 1..3 bots
        configs.push({ map, players, humans: [] });           // all bots
    }
}
const base = parseInt(process.env.SIM_SEED || '1', 10);
// SIM_ONLY=city_circuit:4:1  (map:players:humans) runs one configuration;
// with SIM_TRACE=1 it prints every state change.
if (process.env.SIM_ONLY) {
    const [m, n, h] = process.env.SIM_ONLY.split(':');
    configs.length = 0; configs.push({ map: m, players: +n, humans: +h ? [0] : [] });
}
let fails = 0;
const allConsole = new Map();
for (const c of configs) {
    const counts = new Map(); let turns = 0, rounds = 0;
    for (let m = 0; m < MATCHES; m++) {
        const seed = base + m * 7919;
        const r = child({ ...c, seed });
        turns += r.turns; rounds += r.rounds;
        r.console.forEach(([k, n]) => allConsole.set(k, (allConsole.get(k) || 0) + n));
        r.problems.forEach(p => { const k = p.replace(/\(.*\)|\d+/g, '#'); if (!counts.has(k)) counts.set(k, { n: 0, ex: p, seed }); counts.get(k).n++; });
    }
    const label = `${c.map.padEnd(18)} ${c.players}p ${c.humans.length ? '1 human + ' + (c.players - 1) + ' bot' + (c.players > 2 ? 's' : ' ') : 'all bots    '}`;
    if (!counts.size) console.log(`PASS  ${label}  (${MATCHES} matches, ${turns} turns, ${rounds} rounds)`);
    else {
        fails++;
        console.log(`FAIL  ${label}`);
        counts.forEach(v => console.log(`      ${v.n}× ${v.ex}  [SIM_SEED=${v.seed} SIM_ONLY=${c.map}:${c.players}:${c.humans.length}]`));
    }
}
if (allConsole.size) { console.log('\nengine console errors/warnings (count):'); allConsole.forEach((n, k) => console.log(`  ${n}× ${k}`)); }
console.log(fails ? `\n${fails} configuration(s) failed` : '\nall configurations pass');
process.exit(fails ? 1 : 0);
