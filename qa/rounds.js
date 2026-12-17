// ============================================================
// ROUNDS — which round it is, on every turn, and the last-stretch banner.
//   City (12 rounds): every turn banner names the round ("ROUND 4 / 12"), the
//   counter agrees, the last five rounds count down and warm up, "LAST 5
//   ROUNDS" shows once at the start of round 8 and never again, the final
//   round still announces itself, and both banners are mirrored scenes.
//   Hundred Block Dash: the banner and counter say ROUND (turns / round + 1),
//   and "FINAL STRETCH" shows once when the leader is ~5 rolls from the Crown.
// usage: node rounds.js     (writes qa/shot-rounds-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));

async function boot(browser, run, errors) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(r => window.__QA.startRun(r), run);
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 240000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return window.__QA.snapshot().gameState;
        }).catch(() => '');
        if (st === 'PRE_ROLL') break;
        await page.waitForTimeout(700);
    }
    // A clean table: nobody is a bot (no bot roll fires under the probe), no
    // buddy report is due, nothing is queued on the Director.
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const D = await import('/src/core/Director.js');
        const M = await import('/src/ui/ModalManager.js');
        const R = await import('/src/engine/Renderer.js');
        const U = await import('/src/ui/UIManager.js');
        D.reset(); R.getActiveAnims().length = 0; M.closeAllModals();
        U.hideFinalRoundBanner(); U.hideTurnBanner();
        const aa = document.getElementById('ally-arrival'); if (aa) aa.style.display = 'none';
        state.allyOnMap = null; state.pendingAllyReveal = null; state.pendingBuddyDeparture = null; R.removeAllyMarker && R.removeAllyMarker();
        state.players.forEach(p => { p.allies = []; p.isBot = false; });
        state.activePlayer = 0;
        // Every mirrored beat, as the host would send it.
        const S = await import('/src/ui/Scenes.js');
        window.__scenes = [];
        S.onScene((name, payload) => window.__scenes.push({ name, payload: JSON.parse(JSON.stringify(payload)) }));
    });
    return { page, st };
}

// One turn start under the probe: returns what came up and the round readouts.
const START = async (page, setup) => page.evaluate(async (setup) => {
    const { state } = await import('/src/core/GameState.js');
    const GC = await import('/src/core/GameController.js');
    const U  = await import('/src/ui/UIManager.js');
    const D  = await import('/src/core/Director.js');
    D.reset(); U.hideFinalRoundBanner(); U.hideTurnBanner(); U.resetTurnAnnouncer();
    Object.assign(state, setup.state || {});
    if (setup.pos) state.players.forEach((p, i) => { p.pos = setup.pos[i]; });
    state.activePlayer = 0;
    window.__scenes.length = 0;
    GC.startPreRoll();
    await new Promise(r => setTimeout(r, 450));
    const fr = document.getElementById('final-round');
    const rc = document.getElementById('round-counter');
    return {
        banner: U.roundBannerUp(),
        text:   (fr && fr.style.display !== 'none' ? fr.innerText : '').replace(/\s+/g, ' ').trim(),
        gs:     state.gameState,
        counter: rc ? rc.textContent : '',
        rcStretch: !!rc && rc.classList.contains('rc-stretch'),
        rcFinal:   !!rc && rc.classList.contains('rc-final'),
        scenes: window.__scenes.map(s => s.name),
        roundScene: (window.__scenes.find(s => s.name === 'roundBanner') || {}).payload || null,
    };
}, setup);

// Draw the turn banner for seat 0 and read it back.
const TURN = async (page) => page.evaluate(async () => {
    const { state } = await import('/src/core/GameState.js');
    const U = await import('/src/ui/UIManager.js');
    U.hideFinalRoundBanner();
    window.__scenes.length = 0;
    U.updateUI();
    U.showTurnBanner(state.activePlayer);
    await new Promise(r => setTimeout(r, 350));
    const card = document.querySelector('#turn-banner .tb-card.tb-active') || document.querySelector('#turn-banner .tb-bottom');
    const rl = card && card.querySelector('.tb-round');
    const tb = (window.__scenes.find(s => s.name === 'turnBanner') || {}).payload || {};
    const rc = document.getElementById('round-counter');
    return { round: rl ? rl.textContent : '', hot: !!rl && rl.classList.contains('tb-round-hot'),
             visible: !!rl && rl.getBoundingClientRect().height > 0,
             payloadRound: tb.round || '', counter: rc ? rc.textContent : '',
             rcStretch: !!rc && rc.classList.contains('rc-stretch') };
});

const waitDown = async (page) => page.evaluate(async () => {
    const U = await import('/src/ui/UIManager.js');
    const { state } = await import('/src/core/GameState.js');
    for (let i = 0; i < 60; i++) {
        await new Promise(r => setTimeout(r, 100));
        if (!U.roundBannerUp() && state.gameState === 'PRE_ROLL') return { down: true, gs: state.gameState };
    }
    return { down: !U.roundBannerUp(), gs: state.gameState };
});

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const errors = [];

    // ── City Circuit, 12 rounds, four seats ────────────────────────────────
    {
        const { page, st } = await boot(browser, { mode: '1p', difficulty: 'medium', map: 'city_circuit', players: 4, rounds: 12 }, errors);
        ok('city: a 12-round match reaches the first roll', st === 'PRE_ROLL', st);
        const tier = await page.evaluate(async () => (await import('/src/ui/Scenes.js')).SCENE_TIER.roundBanner);
        ok('round banners are a SHARED scene (mirrored to every phone)', tier === 'shared', String(tier));

        await page.evaluate(async () => { (await import('/src/core/GameState.js')).state.currentRound = 0; });
        const t1 = await TURN(page);
        ok('city: the turn banner names round 1 of 12', /ROUND 1 \/ 12/.test(t1.round) && t1.visible, JSON.stringify(t1));
        ok('city: the counter says ROUND 1/12', /ROUND 1\/12/.test(t1.counter) && !t1.rcStretch, t1.counter);
        ok('city: the round rides on the mirrored turn banner', t1.payloadRound === t1.round, t1.payloadRound);

        await page.evaluate(async () => { (await import('/src/core/GameState.js')).state.currentRound = 3; });
        const t4 = await TURN(page);
        ok('city: round 4 reads ROUND 4 / 12, no countdown yet', t4.round === 'ROUND 4 / 12' && !t4.hot, JSON.stringify(t4));

        // Mid-match: round 7 is not the stretch.
        const mid = await START(page, { state: { currentRound: 6 } });
        ok('city: nothing is announced at round 7', mid.banner === null && mid.gs === 'PRE_ROLL', JSON.stringify(mid));

        // Round 8 of 12: the first of the last five.
        const s = await START(page, { state: { currentRound: 7 } });
        ok('city: the stretch announces itself at round 8 of 12', s.banner === 'stretch', JSON.stringify(s));
        ok('city: it says LAST 5 ROUNDS', /LAST 5 ROUNDS/.test(s.text), s.text);
        ok('city: it says how many turns everyone has left', /Everyone gets 5 more turns\. Most coins wins\./.test(s.text), s.text);
        ok('city: it names the round', /ROUND 8 OF 12/.test(s.text), s.text);
        ok('city: nothing can be rolled underneath it', s.gs !== 'PRE_ROLL', s.gs);
        ok('city: the stretch banner is mirrored online', !!s.roundScene && s.roundScene.name === 'LAST 5 ROUNDS' && s.roundScene.tone === 'warm', JSON.stringify(s.roundScene));
        ok('city: the counter counts down and warms up', /ROUND 8\/12 · 5 LEFT/.test(s.counter) && s.rcStretch, s.counter);
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(__dirname, 'shot-rounds-city-stretch.png') });
        const down = await waitDown(page);
        ok('city: then it hands the turn over by itself', down.down && down.gs === 'PRE_ROLL', JSON.stringify(down));

        const again = await START(page, { state: { currentRound: 8 } });
        ok('city: and it only fires once', again.banner === null, JSON.stringify(again));
        const t9 = await TURN(page);
        ok('city: round 9 banner reads ROUND 9 / 12 · 4 LEFT', t9.round === 'ROUND 9 / 12 · 4 LEFT' && t9.hot, JSON.stringify(t9));
        ok('city: counter reads ROUND 9/12 · 4 LEFT', /ROUND 9\/12 · 4 LEFT/.test(t9.counter) && t9.rcStretch, t9.counter);
        await page.waitForTimeout(80);
        await page.screenshot({ path: path.join(__dirname, 'shot-rounds-city-turn.png') });

        // The stretch flag is in the match save.
        const saved = await page.evaluate(async () => {
            const GC = await import('/src/core/GameController.js');
            const MS = await import('/src/core/MatchSave.js');
            const D  = await import('/src/core/Director.js');
            GC.proceedTurn();
            D.reset();
            const s = MS.load();
            return s && s.extra ? s.extra : null;
        });
        ok('city: the stretch flag is kept in the match save', !!saved && saved.stretchAnnounced === true, JSON.stringify(saved));

        // The final round still announces itself, in its own key, and mirrored.
        const f = await START(page, { state: { currentRound: 11 } });
        ok('city: the final round still announces itself', f.banner === 'final' && /FINAL ROUND/.test(f.text) && /ROUND 12 OF 12/.test(f.text), JSON.stringify(f));
        ok('city: the final round banner is mirrored online', !!f.roundScene && f.roundScene.name === 'FINAL ROUND' && f.roundScene.tone === 'final', JSON.stringify(f.roundScene));
        ok('city: the counter says FINAL ROUND 12/12', /FINAL ROUND 12\/12/.test(f.counter) && f.rcFinal, f.counter);
        await waitDown(page);
        const t12 = await TURN(page);
        ok('city: the last turn banner says FINAL ROUND', /FINAL ROUND · 12 \/ 12/.test(t12.round), JSON.stringify(t12));

        // A phone that joined draws the host's words as sent.
        const replay = await page.evaluate(async () => {
            const S = await import('/src/ui/Scenes.js');
            const U = await import('/src/ui/UIManager.js');
            U.hideFinalRoundBanner();
            window.__scenes.length = 0;
            S.replaying(() => U.showRoundBanner({ tag: 'ROUND 8 OF 12', name: 'LAST 5 ROUNDS', sub: 'x', tone: 'warm' }));
            const up = U.roundBannerUp();
            const echoed = window.__scenes.length;
            U.hideFinalRoundBanner();
            return { up, echoed };
        });
        ok('online: a replayed round banner shows and does not echo', replay.up === 'stretch' && replay.echoed === 0, JSON.stringify(replay));
        const net = fs.readFileSync(path.join(__dirname, '..', 'src', 'net', 'NetGame.js'), 'utf8');
        ok('online: the client has a roundBanner case', /case 'roundBanner':[\s\S]{0,200}showRoundBanner/.test(net));
        await page.close();
    }

    // ── Hundred Block Dash, 100 blocks, four seats ─────────────────────────
    {
        const { page, st } = await boot(browser, { mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 4, len: 100 }, errors);
        ok('hbd: a four-seat dash reaches the first roll', st === 'PRE_ROLL', st);
        await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            state.totalTurns = 0; state.players.forEach((p, i) => { p.pos = [10, 8, 6, 4][i]; });
        });
        const h1 = await TURN(page);
        ok('hbd: the turn banner says ROUND 1', h1.round === 'ROUND 1', JSON.stringify(h1));
        ok('hbd: the counter says ROUND, and keeps the Crown bonus', /^ROUND 1\s+·\s+🏁 Crown \+50$/.test(h1.counter) && !h1.rcStretch, h1.counter);

        await page.evaluate(async () => { (await import('/src/core/GameState.js')).state.totalTurns = 9; });
        const h3 = await TURN(page);
        ok('hbd: 9 turns at four seats is round 3', h3.round === 'ROUND 3' && /^ROUND 3/.test(h3.counter), JSON.stringify(h3));

        const fin = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.hbd.finish);
        const far = await START(page, { state: { totalTurns: 40 }, pos: [fin - 19, 50, 40, 30] });
        ok('hbd: 19 blocks out is not yet the stretch', far.banner === null && far.gs === 'PRE_ROLL', JSON.stringify(far));

        const near = await START(page, { state: { totalTurns: 44 }, pos: [fin - 18, 60, 50, 40] });
        ok('hbd: the leader 18 blocks out starts the FINAL STRETCH', near.banner === 'stretch' && /FINAL STRETCH/.test(near.text), JSON.stringify(near));
        ok('hbd: it says the leader is about 5 turns from the Crown', /about 5 turns from the Crown/.test(near.text), near.text);
        ok('hbd: it names the round', /ROUND 12/.test(near.text), near.text);
        ok('hbd: the stretch banner is mirrored online', !!near.roundScene && near.roundScene.name === 'FINAL STRETCH', JSON.stringify(near.roundScene));
        ok('hbd: the counter warms up', near.rcStretch, near.counter);
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(__dirname, 'shot-rounds-hbd-stretch.png') });
        const down = await waitDown(page);
        ok('hbd: then it hands the turn over by itself', down.down && down.gs === 'PRE_ROLL', JSON.stringify(down));

        const again = await START(page, { state: { totalTurns: 45 }, pos: [fin - 10, 60, 50, 40] });
        ok('hbd: and it only fires once', again.banner === null, JSON.stringify(again));
        const ht = await TURN(page);
        ok('hbd: the turn banner says ROUND 12 · FINAL STRETCH', ht.round === 'ROUND 12 · FINAL STRETCH' && ht.hot, JSON.stringify(ht));
        await page.waitForTimeout(80);
        await page.screenshot({ path: path.join(__dirname, 'shot-rounds-hbd-turn.png') });
        await page.close();
    }

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`ROUNDS ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
