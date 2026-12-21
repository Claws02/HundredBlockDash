// qa/houserules.mjs — House Rules presets (src/config/HouseRules.js, src/ui/HouseRulesUI.js)
// Run: node --no-warnings qa/houserules.mjs   (no browser; whole matches under the turn sim)
//
// 1. The presets: Standard (default), Classic, Chaos, Bounty Focus with the
//    spec's flags; Bounty Focus only on boards with Bounties; apply() puts the
//    flags on the match.
// 2. Placement: the row is inside the existing #map-select, above LET'S GO, and
//    the row code opens no screen, modal or overlay of its own; a tap selects
//    in one go and an unknown or unfit preset falls back to Standard.
// 3. Whole all-bot City matches, one per preset (each in its own process):
//    Standard has events on rounds 4/7/10 and 2 awards; Classic has no event
//    and no award; Chaos has two events at once every 2 rounds; Bounty Focus
//    pays Bounties x1.25. Every match finishes.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SELF = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(SELF), '..');

// ── child: one whole match under one preset ────────────────────────────────
if (process.env.HR_CHILD) {
    const { register } = await import('node:module');
    const Clock = await import('./sim/clock.mjs');
    Clock.install();
    register('./sim/hooks.mjs', import.meta.url);
    const Stubs = await import('./sim/stubs.mjs');
    const GS = await import('../src/core/GameState.js');
    const { state } = GS; Stubs.bindState(state);
    const GC = await import('../src/core/GameController.js');
    const Contracts = await import('../src/core/Contracts.js');
    for (const lvl of ['error', 'warn']) console[lvl] = () => {};
    let seed = 31;
    const rng = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; };
    Math.random = rng; Stubs.setRng(rng);
    Stubs.hooks.onCall = (rel, name) => { if (name === 'showPassModal') setTimeout(() => GC.resolvePassModal(), 700); };
    GS.setPlayerCount(4);
    state.selectedMap = 'city_circuit'; state.playStyle = '1p'; state.botDifficulty = 'medium';
    state.cityRounds = 12; state.gameStarted = false;
    state.players.forEach((p, i) => { p.isBot = true; p.name = 'BOT' + i; });
    GC.selectHouseRule(process.env.HR_CHILD);
    GC.startGame();
    const events = {}; let over = false, guard = 0, bounty = null;
    while (guard++ < 900000 && Clock.step()) {
        if (state.gameState === 'GAME_OVER') over = true;
        if (over && Array.isArray(state.bonusAwards)) break;
        if (state.boardEvent) events[state.boardEvent.round] = state.boardEvent.ids.slice();
    }
    // A claim at a known reward, after the match, with the preset's multiplier.
    state.boardEvent = null;
    {
        const p = state.players[0]; p.allies = [];
        state.contractPool = [];
        state.activeContracts = [{ id: 'qa', icon: '', desc: 'qa', type: 'duel_win', param: null, reward: 20 }];
        const before = p.coins;
        Contracts.checkContract(p, 'duel_win');
        bounty = p.coins - before;
    }
    process.stdout.write('\n@@HR ' + JSON.stringify({ rule: state.houseRule, over, events, awards: state.bonusAwards, every: state.boardEventEvery, atOnce: state.boardEventsAtOnce, mult: state.bountyRewardMult, bounty }) + '\n');
    process.exit(0);
}

const fails = []; let n = 0;
const t = (ok, msg) => { n++; if (!ok) fails.push(msg); };

// ── 1. Presets ─────────────────────────────────────────────────────────────
const HR = await import('../src/config/HouseRules.js');
const ids = HR.HOUSE_RULES.map(r => r.id);
t(ids.join() === 'standard,classic,chaos,bounty_focus', `presets: ${ids}`);
t(HR.DEFAULT_HOUSE_RULE === 'standard', 'Standard is not the default');
const R = id => HR.houseRule(id);
t(R('standard').eventEvery === 3 && R('standard').awards, 'Standard flags');
t(R('classic').eventEvery === 0 && !R('classic').awards, 'Classic flags');
t(R('chaos').eventEvery === 2 && R('chaos').awards && R('chaos').eventsAtOnce === 2, 'Chaos flags');
t(R('bounty_focus').eventEvery === 3 && R('bounty_focus').awards && R('bounty_focus').bountyMult > 1 && R('bounty_focus').bountyMult <= 1.25, 'Bounty Focus flags');
t(R('nope').id === 'standard', 'an unknown preset does not fall back to Standard');
t(HR.rulesFor(f => f !== 'bounties').every(r => r.id !== 'bounty_focus'), 'Bounty Focus offered on a board without Bounties');
const st = {}; HR.apply(st, 'classic');
t(st.houseRule === 'classic' && st.boardEventEvery === 0 && st.bonusAwardsOn === false && st.bountyRewardMult === 1, 'apply() flags');

// ── 2. Placement ───────────────────────────────────────────────────────────
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const ms = html.indexOf('<div id="map-select"'), hr = html.indexOf('id="house-rules-select"'), go = html.indexOf('id="btn-map-confirm"');
const msEnd = html.indexOf('<div id="game-container">');
t(ms >= 0 && hr > ms && hr < go && go < msEnd, 'the House Rules row is not inside #map-select above LET\'S GO');
const uiSrc = readFileSync(path.join(root, 'src/ui/HouseRulesUI.js'), 'utf8');
t(!/createElement|modal|overlay|\.style\.display\s*=\s*'none'|getElementById\('map-select'\)/i.test(uiSrc.replace(/\/\/.*$/gm, '')), 'the House Rules row code opens or hides a screen');
// A fake row: one tap selects.
const box = { style: {}, dataset: {}, _chips: { innerHTML: '', addEventListener(_, f) { this._f = f; } }, _desc: { textContent: '' },
    querySelector(sel) { return sel === '.hr-chips' ? this._chips : this._desc; } };
globalThis.document = { getElementById: id => (id === 'house-rules-select' ? box : null) };
const UI = await import('../src/ui/HouseRulesUI.js');
let picked = null;
const sel = UI.render({ has: () => true, selected: 'chaos', onPick: id => { picked = id; } });
t(sel === 'chaos' && /data-house-rule="chaos"[^>]*aria-pressed="true"/.test(box._chips.innerHTML) && box.style.display === 'block', 'render() does not show the selection');
t((box._chips.innerHTML.match(/data-house-rule=/g) || []).length === 4, 'not four chips on City');
box._chips._f({ target: { closest: () => ({ dataset: { houseRule: 'classic' } }) } });
t(picked === 'classic', 'one tap does not select');
t(UI.render({ has: f => f !== 'bounties', selected: 'bounty_focus' }) === 'standard' && !/bounty_focus/.test(box._chips.innerHTML), 'the Dash row offers Bounty Focus, or keeps it selected');
t(box._desc.textContent === R('standard').desc, 'the line under the row does not say what the preset does');

// ── 3. Whole matches ───────────────────────────────────────────────────────
const run = rule => {
    const out = execFileSync(process.execPath, ['--no-warnings', SELF], { env: { ...process.env, HR_CHILD: rule }, encoding: 'utf8', timeout: 300000 });
    const m = out.match(/@@HR (.*)/); return m ? JSON.parse(m[1]) : null;
};
const s = run('standard'), c = run('classic'), x = run('chaos'), b = run('bounty_focus');
for (const r of [s, c, x, b]) t(r && r.over, `${r ? r.rule : '?'}: the match did not finish`);
t(Object.keys(s.events).join() === '4,7,10' && Object.values(s.events).every(e => e.length === 1), `Standard events: ${JSON.stringify(s.events)}`);
t(Array.isArray(s.awards) && s.awards.length === 2, 'Standard: not 2 awards');
t(Object.keys(c.events).length === 0, `Classic had events: ${JSON.stringify(c.events)}`);
t(Array.isArray(c.awards) && c.awards.length === 0, 'Classic drew awards');
t(Object.keys(x.events).join() === '3,5,7,9,11' && Object.values(x.events).every(e => e.length === 2 && e[0] !== e[1]), `Chaos events: ${JSON.stringify(x.events)}`);
t(Array.isArray(x.awards) && x.awards.length === 2, 'Chaos: not 2 awards');
t(b.mult === 1.25 && b.bounty === 25, `Bounty Focus paid ${b.bounty} for a 20-coin Bounty`);
t(s.bounty === 20, `Standard paid ${s.bounty} for a 20-coin Bounty`);

if (fails.length) {
    console.log(`FAIL houserules: ${fails.length} of ${n}`);
    fails.forEach(f => console.log('  - ' + f));
    process.exit(1);
}
console.log(`PASS houserules: ${n} checks (4 presets and their flags, the row sits on the map-select screen with no screen of its own, one tap selects, whole 12-round matches under each preset)`);
