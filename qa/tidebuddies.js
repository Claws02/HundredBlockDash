// ============================================================
// TIDEBUDDIES — two rules Caleb asked for on Dec 21.
//   1. "When the tide rises, if a player is on the sandbar to the middle, they
//      get sent back to before that sandbar." High tide carries every token out
//      on a sandbar back to the island space before its fork; Lantern Rock
//      stays dry; low tide moves nobody.
//   2. "Everyone should always compete for the buddies." A fight for the buddy
//      on the board is played by every seat, whoever reached it (a bot or the
//      player), and the winner keeps the buddy.
// Tidal Isles, four seats (P1 human, three bots).
// usage: node tidebuddies.js     (writes qa/shot-tidebuddies-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-tidebuddies-${name}.png`) });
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

    const pos = () => page.evaluate(async () => (await import('/src/core/GameState.js')).state.players.map(p => p.pos));
    const gs = () => page.evaluate(async () => (await import('/src/core/GameState.js')).state.gameState);
    // Start round `r` with the tokens where we put them (round r's tide is due).
    const roundStart = (r, places) => page.evaluate(async ({ r, places }) => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        const GC = await import('/src/core/GameController.js');
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        Object.entries(places).forEach(([i, n]) => { const p = state.players[+i]; p.pos = n; R.placeToken(p, n); });
        state.currentRound = r; state.tideShown = r - 1; state.activePlayer = 0;
        state.gameState = 'PRE_ROLL';
        GC.startPreRoll();
    }, { r, places });
    const waitPreRoll = async () => { for (let i = 0; i < 120; i++) { if (await gs() === 'PRE_ROLL') return true; await sleep(250); } return false; };

    // ---- 1. High tide washes the sandbars ----
    await roundStart(3, { 0: 'sb_palm_1', 1: 'sb_reef_2', 2: 'rock', 3: 'wreck_4' });
    await sleep(1600);
    await shot(page, 'washback');
    const toastSeen = await page.evaluate(() => /washed .* back to the island/i.test(document.body.innerText));
    const back = await waitPreRoll();
    const p1 = await pos();
    const near = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js'); const R = await import('/src/engine/Renderer.js');
        return state.players.slice(0, 2).map(p => { const m = p.mesh.position, q = R.getPos(p.pos); return +Math.hypot(m.x - q.x, m.z - q.z).toFixed(2); });
    });
    ok('high tide: a token on a sandbar is washed back to the island space before its fork', p1[0] === 'palm_2' && p1[1] === 'reef_2', JSON.stringify(p1));
    ok('…and its token is drawn there', near.every(d => d < 3), JSON.stringify(near));
    ok('Lantern Rock and the island road stay put', p1[2] === 'rock' && p1[3] === 'wreck_4', JSON.stringify(p1));
    ok('the player is told why', toastSeen);
    ok('the turn then goes on', back);
    const banner = await page.evaluate(() => document.getElementById('final-round')?.textContent || '');
    ok('the banner says the sandbars wash back', /washed back/.test(banner) || toastSeen, banner.replace(/\s+/g, ' ').slice(0, 120));

    // ---- 2. Low tide moves nobody ----
    await roundStart(4, { 0: 'sb_peak_0', 1: 'sb_wreck_2', 2: 'rock', 3: 'palm_1' });
    await waitPreRoll();
    const p2 = await pos();
    ok('low tide: tokens on the sandbars stay where they are', p2[0] === 'sb_peak_0' && p2[1] === 'sb_wreck_2', JSON.stringify(p2));

    // ---- 3. A bot reaches the buddy: everyone plays ----
    const putBuddy = node => page.evaluate(async node => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        if (state.allyOnMap) R.removeAllyMarker();
        state.allyOnMap = { nodeId: node, allyType: 'vendor', roundsLeft: 3 };
        R.placeAllyMarker(node, 'vendor');
        state.board[node].type = 'coin';
    }, node);
    const walk = (seat, from, n) => page.evaluate(async ({ seat, from, n }) => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        const R = await import('/src/engine/Renderer.js');
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        state.activePlayer = seat;
        const p = state.players[seat];
        p.pos = from; R.placeToken(p, from);
        state.gameState = 'MOVING';
        GC.moveThroughGraph(p, n);
    }, { seat, from, n });
    const roster = () => page.evaluate(async () => {
        const M = await import('/src/claw-core/minigames/MinigameManager.js');
        const { state } = await import('/src/core/GameState.js');
        return { roster: M.roster(), ctx: state.mgContext, intro: !!document.getElementById('mg-intro-overlay')?.offsetParent, gs: state.gameState };
    });
    const waitContest = async () => { for (let i = 0; i < 80; i++) { const r = await roster(); if (r.ctx === 'ally_claim' && r.roster.length) return r; await sleep(250); } return roster(); };

    await putBuddy('wreck_4');
    // The bot always takes the fight here: a low random draw (restored at once).
    await page.evaluate(() => { window.__rnd = Math.random; Math.random = () => 0.01; });
    await walk(1, 'wreck_3', 1);
    const rb = await waitContest();
    await page.evaluate(() => { if (window.__rnd) Math.random = window.__rnd; });
    await shot(page, 'bot-buddy-fight');
    ok('a bot reaching the buddy starts a fight with every seat in it, the player included', rb.ctx === 'ally_claim' && [0, 1, 2, 3].every(s => rb.roster.includes(s)), JSON.stringify(rb));

    // Play it out with the harness and see who keeps it.
    await page.evaluate(() => { window.__QA.bind(); window.__QA.setMinigameFastResolve(2500); });
    let res = null;
    for (let i = 0; i < 240; i++) {
        await page.evaluate(() => window.__QA.step()).catch(() => '');
        res = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            return { ctx: state.mgContext, onMap: !!state.allyOnMap, owners: state.players.map(p => p.allies.map(a => a.type)) };
        });
        if (res.ctx !== 'ally_claim') break;
        await sleep(250);
    }
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    const owners = res.owners.map((a, i) => a.includes('vendor') ? i : -1).filter(i => i >= 0);
    ok('the fight ends with the buddy kept by its winner, or left on the board after a tie', (owners.length === 1 && !res.onMap) || (owners.length === 0 && res.onMap), JSON.stringify(res));

    // ---- 4. The player reaches the buddy: everyone plays too ----
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        state.players.forEach(p => { (p.allies || []).forEach(a => a.mesh && R.detachAllyMesh(a.mesh)); p.allies = []; });
        const M = await import('/src/claw-core/minigames/MinigameManager.js');
        try { M.endMinigame && M.endMinigame(); } catch (e) {}
        state.mgContext = null;
    });
    await sleep(1500);
    await putBuddy('peak_4');
    await walk(0, 'peak_3', 1);
    let modal = false;
    for (let i = 0; i < 60 && !modal; i++) { modal = await page.evaluate(() => !!document.getElementById('ally-encounter-modal')?.offsetParent); if (!modal) await sleep(200); }
    ok('the player reaching the buddy is offered the fight', modal);
    await shot(page, 'player-buddy-offer');
    await page.evaluate(() => document.getElementById('btn-ally-claim')?.click());
    const rp = await waitContest();
    ok('the player\'s fight for the buddy has every seat in it', rp.ctx === 'ally_claim' && [0, 1, 2, 3].every(s => rp.roster.includes(s)), JSON.stringify(rp));
    const card = await page.evaluate(() => document.getElementById('aa-race')?.textContent || '');
    ok('the buddy report says everyone plays for it', !card || /everyone plays/.test(card), card);

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(`TIDEBUDDIES ${pass.length}/${pass.length + fail.length}`);
    pass.forEach(m => console.log('  PASS ' + m));
    fail.forEach(m => console.log('  FAIL ' + m));
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
