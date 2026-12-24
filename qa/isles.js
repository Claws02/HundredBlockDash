// ============================================================
// ISLES — Tidal Isles' rules (src/core/Tide.js and its hooks).
//   The board: every road leads somewhere, the pools fill every blank space,
//     and every space can be reached from START.
//   The tide timetable: low, high, low… (Caleb, Dec 23: start at low tide)
//     and only the sandbars ever close.
//   The first round opens at low tide with the chip on screen.
//   A flooded sandbar at a fork is shown, refused when tapped, never picked by
//     a bot, and missing from a "pick a space" route.
//   Low tide: the sandbar can be taken; a chest washes up on a sandbar.
//   Lantern Rock pays for passing; the boat fork offers all four docks, and
//     the boat ride lands the token on the dock it picked.
//   The chest pays the first player to land on it, once.
//   The tide turning at a round's start shows its banner and moves the water.
//   A whole bot match plays out to the win screen with no page errors.
// usage: node isles.js     (writes qa/shot-isles-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-isles-${name}.png`) });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });

    // ---- 1. The board, as data ----
    const g = await page.evaluate(async () => {
        const M = (await import('/src/config/maps/tidal_isles.js')).default;
        const G = M.graph, B = M.branches, out = { bad: [], unreached: [], pools: {} };
        for (const [id, n] of Object.entries(G)) for (const t of n.next || []) if (!G[t]) out.bad.push(`${id}->${t}`);
        for (const [j, opts] of Object.entries(B)) for (const o of opts) if (!G[o.nodeId]) out.bad.push(`${j}=>${o.nodeId}`);
        const seen = new Set([M.start]), q = [M.start];
        while (q.length) { const id = q.shift(); for (const t of (G[id].next || [])) if (!seen.has(t)) { seen.add(t); q.push(t); } }
        const JN = new Set(M.junctions || []);
        const standable = Object.keys(G).filter(id => !JN.has(id));
        out.unreached = standable.filter(id => !seen.has(id));
        out.standable = standable.length;
        const blanks = {};
        for (const id of standable) if (G[id].type == null) blanks[G[id].district] = (blanks[G[id].district] || 0) + 1;
        for (const [d, list] of Object.entries(M.pools || {})) out.pools[d] = [list.length, blanks[d] || 0];
        out.sandbars = standable.filter(id => G[id].tidal).length;
        out.boat = (B.jn_boat || []).filter(o => o.ride === 'boat').length;
        out.tidalOpts = Object.values(B).flat().filter(o => o.tidal).map(o => o.nodeId);
        return out;
    });
    ok('every road and fork option leads to a real space', g.bad.length === 0, g.bad.join(', '));
    ok('every space can be reached from START', g.unreached.length === 0 && g.standable === 49, `${g.standable} spaces, unreached: ${g.unreached.join(',')}`);
    ok('each region\'s pool fills exactly its blank spaces', Object.values(g.pools).every(([a, b]) => a === b), JSON.stringify(g.pools));
    ok('12 sandbar spaces, 4 sandbar forks, a 4-dock boat', g.sandbars === 12 && g.tidalOpts.length === 4 && g.boat === 4, JSON.stringify(g));

    // ---- 2. Boot a four-seat match (P1 human, three bots) ----
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'tidal_isles', players: 4, rounds: 6 }));
    let st = '';
    for (let i = 0; i < 400; i++) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-map-tour-skip']) { const x = document.getElementById(id); if (x && x.offsetParent) x.click(); }
            const m = document.querySelector('#modal-overlay button'); if (m && m.offsetParent) m.click();
            const { state } = await import('/src/core/GameState.js');
            if (state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot) return 'READY';
            if (state.gameState !== 'PRE_ROLL' && state.gameState !== 'INIT') window.__QA.step();
            return state.gameState;
        }).catch(() => '');
        if (st === 'READY') break;
        await sleep(500);
    }
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    ok('a four-seat Tidal Isles match reaches P1\'s first roll', st === 'READY', st);

    // ---- 3. The timetable and the first round ----
    const t0 = await page.evaluate(async () => {
        const T = await import('/src/core/Tide.js');
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        const A = await import('/src/config/ActiveMap.js');
        const opts = Object.values(A.branches()).flat();
        const chip = document.getElementById('tide-chip');
        const round = state.currentRound;
        const closedAt = lvl => { const keep = state.currentRound; state.currentRound = lvl === 'high' ? 1 : 0;
            const r = opts.filter(o => T.isClosed(o)).map(o => o.nodeId); state.currentRound = keep; return r; };
        return {
            table: [0, 1, 2, 3, 4, 5].map(T.levelFor),
            round, shown: state.tideShown, scene: R.isles()?.tideLevel(),
            chip: chip && chip.offsetParent ? chip.textContent : null,
            closedHigh: closedAt('high'), closedLow: closedAt('low'),
            day: R.isles()?.dayPhase(),
        };
    });
    ok('the tide timetable: low, high, low, high…', t0.table.join() === 'low,high,low,high,low,high', t0.table.join());
    ok('only the four sandbars close, and only at high tide', t0.closedHigh.length === 4 && t0.closedHigh.every(id => id.startsWith('sb_')) && t0.closedLow.length === 0, JSON.stringify([t0.closedHigh, t0.closedLow]));
    ok('round 1 opens at low tide, sunrise, with the tide chip up', t0.shown === 0 && t0.scene === 'low' && /LOW TIDE/.test(t0.chip || '') && t0.day === 0, JSON.stringify(t0));
    await shot(page, 'chip');

    // ---- helpers ----
    // Put P1 on a space, then walk n steps with the real move code.
    const walk = (from, n) => page.evaluate(async ({ from, n }) => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        const R = await import('/src/engine/Renderer.js');
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        state.activePlayer = 0;
        const p = state.players[0];
        p.pos = from; R.placeToken(p, from);
        state.gameState = 'MOVING';
        GC.moveThroughGraph(p, n);
    }, { from, n });
    const fork = () => page.evaluate(() => {
        const box = document.getElementById('junction-arrows');
        const layer = document.getElementById('junction-layer');
        if (!layer || layer.style.display === 'none') return null;
        return { jn: box.style.getPropertyValue('--jn'), opts: [...box.querySelectorAll('.j-arrow')].map(b => ({ node: b.dataset.node, flooded: b.classList.contains('j-flooded'), text: b.textContent.replace(/\s+/g, ' ').trim() })) };
    });
    const waitFork = async () => { for (let i = 0; i < 60; i++) { const f = await fork(); if (f) return f; await sleep(150); } return null; };
    // The clean fork screen (ui/ForkChoice.js): the first tap previews a road,
    // GO takes it. A flooded arrow never selects, so GO stays hidden there.
    const tapRoad = async node => {
        await page.evaluate(n => document.querySelector(`#junction-arrows [data-node="${n}"]`)?.click(), node);
        await sleep(250);
        await page.evaluate(() => { const g = document.getElementById('btn-junction-go'); if (g && !g.hidden) g.click(); });
    };
    const p1 = () => page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); const p = state.players[0]; return { pos: p.pos, coins: p.coins, gs: state.gameState }; });
    // Waits without tapping anything: the landing card is left up, so the turn
    // never ends and no bot starts moving under the next test.
    const settle = async (want) => {
        for (let i = 0; i < 100; i++) {
            const s = await p1();
            if (want(s)) return s;
            await sleep(200);
        }
        return p1();
    };
    // The spaces these tests land on are made quiet, so a landing is a card and
    // nothing more (no duel or swap to run away with the test). They used to be
    // coin spaces; since Dec 24 a coin space plays out on the board and ends the
    // turn by itself, so they are 'start' spaces now, which only raise a card.
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        for (const id of ['palm_4', 'sb_palm_0', 'reef_4', 'sb_reef_1']) if (state.board[id]) state.board[id].type = 'start';
    });
    const setRound = r => page.evaluate(async r => {
        const { state } = await import('/src/core/GameState.js');
        const T = await import('/src/core/Tide.js');
        const R = await import('/src/engine/Renderer.js');
        state.currentRound = r; state.tideShown = r - 1;
        const t = T.turn(() => 0.4);
        R.isles()?.setTide(t.level, false); R.isles()?.showTreasure(t.treasure);
        return t;
    }, r);

    // ---- 4. High tide: the flooded sandbar ----
    await setRound(1);   // round 2 is the first high tide now
    await walk('palm_1', 3);
    let f = await waitFork();
    const sand = f && f.opts.find(o => o.node === 'sb_palm_0');
    ok('high tide: the fork shows the sandbar as flooded', !!sand && sand.flooded && /Flooded|🌊/.test(sand.text) && f.opts.some(o => o.node === 'palm_3' && !o.flooded), JSON.stringify(f));
    await shot(page, 'flooded');
    await tapRoad('sb_palm_0');
    await sleep(500);
    const still = await fork();
    ok('tapping the flooded sandbar does nothing: the choice stays open', !!still, JSON.stringify(still && still.opts.map(o => o.node)));
    await tapRoad('palm_3');
    let s = await settle(x => x.pos === 'palm_4' && x.gs === 'ACKNOWLEDGE');
    ok('the island road is taken and the walk finishes', s.pos === 'palm_4', JSON.stringify(s));

    const botPick = await page.evaluate(async () => {
        const Bot = await import('/src/core/Bot.js');
        const A = await import('/src/config/ActiveMap.js');
        const { state } = await import('/src/core/GameState.js');
        const T = await import('/src/core/Tide.js');
        const opts = A.branches().fk_peak.map(o => T.isClosed(o) ? { ...o, closed: true } : o);
        const picks = new Set();
        for (let i = 0; i < 300; i++) picks.add(Bot.branch(state.players[1], opts));
        const DR = await import('/src/core/DiceReach.js');
        const reach = DR.options({ ...state.players[0], pos: 'peak_1' }, 1, 6);
        return { picks: [...picks], reach: reach ? reach.map(r => r.to) : null };
    });
    ok('a bot never picks a flooded sandbar', botPick.picks.length === 1 && botPick.picks[0] === 'peak_3', botPick.picks.join(','));
    if (botPick.reach) ok('"pick a space" never routes across a flooded sandbar', !botPick.reach.some(id => id.startsWith('sb_') || id === 'rock'), botPick.reach.join(','));

    // ---- 5. Low tide: sandbar, Lantern Rock, the boat ----
    const lo = await setRound(2);
    ok('low tide: a chest washes up on a sandbar', lo.level === 'low' && /^sb_/.test(lo.treasure || ''), JSON.stringify(lo));
    await walk('palm_1', 2);
    f = await waitFork();
    const sand2 = f && f.opts.find(o => o.node === 'sb_palm_0');
    ok('low tide: the sandbar can be chosen', !!sand2 && !sand2.flooded, JSON.stringify(f && f.opts));
    await tapRoad('sb_palm_0');
    s = await settle(x => x.pos === 'sb_palm_0' && x.gs === 'ACKNOWLEDGE');
    ok('the token wades out onto the sandbar', s.pos === 'sb_palm_0', JSON.stringify(s));

    // From the last sandbar space: Lantern Rock (passed: +10), the boat fork,
    // the ride to Coral Reef's dock, one more step.
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.tideTreasure = null; const R = await import('/src/engine/Renderer.js'); R.isles()?.showTreasure(null); });
    const before = (await p1()).coins;
    await walk('sb_palm_2', 3);
    f = await waitFork();
    ok('the boat fork offers all four island docks', !!f && f.opts.length === 4 && f.opts.every(o => /_3$/.test(o.node)), JSON.stringify(f));
    await shot(page, 'boat-fork');
    const mid = await p1();
    ok('passing Lantern Rock pays its 10 coins', mid.coins >= before + 10, `${before} -> ${mid.coins}`);
    await tapRoad('reef_3');
    await sleep(900);
    await shot(page, 'boat-ride');
    s = await settle(x => x.pos === 'reef_4' && x.gs === 'ACKNOWLEDGE');
    const tok = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js'); const R = await import('/src/engine/Renderer.js');
        const m = state.players[0].mesh.position, q = R.getPos('reef_4');
        return Math.hypot(m.x - q.x, m.z - q.z);
    });
    ok('the boat lands the token on Coral Reef\'s dock and the walk goes on', s.pos === 'reef_4' && tok < 3, `${s.pos}, ${tok.toFixed(2)} from the space`);

    // ---- 6. The chest ----
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.tideTreasure = 'sb_reef_1'; (await import('/src/engine/Renderer.js')).isles()?.showTreasure('sb_reef_1'); });
    const c0 = (await p1()).coins;
    await walk('sb_reef_0', 1);
    s = await settle(x => x.pos === 'sb_reef_1' && x.gs === 'ACKNOWLEDGE');
    const chest = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.tideTreasure);
    ok('landing on the chest pays 10 coins and takes it off the board', chest === null && s.coins >= c0 + 10, `${c0} -> ${s.coins}, chest ${chest}`);

    // ---- 7. The tide turning at a round's start ----
    const turn = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        const R = await import('/src/engine/Renderer.js');
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        // Nothing left over from the landings above (a coin space ends its turn by itself since Dec 24).
        (await import('/src/core/Director.js')).reset();
        state.currentRound = 3; state.tideShown = 2; state.activePlayer = 0;
        state.gameState = 'PRE_ROLL';
        GC.startPreRoll();
        await new Promise(r => setTimeout(r, 400));
        const b = document.getElementById('final-round');
        const out = { gs: state.gameState, banner: b && getComputedStyle(b).display !== 'none' ? b.textContent.replace(/\s+/g, ' ').trim() : null, tide: R.isles()?.tideLevel(), chip: document.getElementById('tide-chip').textContent };
        return out;
    });
    await shot(page, 'tide-banner');
    ok('the tide turning shows its banner and the water follows', /HIGH TIDE/.test(turn.banner || '') && turn.tide === 'high' && turn.gs === 'ACKNOWLEDGE' && /HIGH TIDE/.test(turn.chip), JSON.stringify(turn));
    const after = await settle(x => x.gs === 'PRE_ROLL');
    ok('…and then the turn goes on', after.gs === 'PRE_ROLL', JSON.stringify(after));

    // ---- 8. A whole bot match ----
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        state.players.forEach(p => { p.isBot = true; });
        state.currentRound = 0; state.tideShown = -1;
        window.__islesSeen = { nodes: {}, tides: [] };
        setInterval(() => {
            const S = state; if (!S.players) return;
            S.players.forEach(p => { window.__islesSeen.nodes[p.pos] = 1; });
            const last = window.__islesSeen.tides[window.__islesSeen.tides.length - 1];
            if (S.tideShown >= 0 && last !== S.tideShown) window.__islesSeen.tides.push(S.tideShown);
        }, 150);
    });
    await page.evaluate(() => { window.__QA.bind(); window.__QA.setMinigameFastResolve(3000); });
    await page.evaluate(async () => { (await import('/src/core/GameController.js')).proceedTurn(); });
    let end = '';
    const t1 = Date.now();
    while (Date.now() - t1 < 900000) {
        end = await page.evaluate(() => window.__QA.step()).catch(() => '');
        if (end === 'WIN_SCREEN' || end === 'BOOT_ERROR') break;
        await sleep(250);
    }
    const seen = await page.evaluate(() => window.__islesSeen);
    const nodes = Object.keys(seen.nodes);
    await shot(page, 'win');
    ok('a full bot match on Tidal Isles reaches the win screen', end === 'WIN_SCREEN', `${end} after ${Math.round((Date.now() - t1) / 1000)} s`);
    ok('the tide turned every round of it', seen.tides.join() === '0,1,2,3,4,5', seen.tides.join());
    ok('the bots used the sandbars, Lantern Rock or the boat', nodes.some(id => id.startsWith('sb_') || id === 'rock'), nodes.filter(id => id.startsWith('sb_') || id === 'rock').join(','));
    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

    console.log(`ISLES ${pass.length}/${pass.length + fail.length}`);
    pass.forEach(m => console.log('  PASS ' + m));
    fail.forEach(m => console.log('  FAIL ' + m));
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
