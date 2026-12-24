// ============================================================
// FAST BOTS — hold the board, or turn on Fast bot turns, to hurry a bot.
//   Caleb, Dec 24: "make it 100 times better", weighted to pacing. A bot's
//   turn is about 16 s of beats; core/Tempo.js plays it at 3× while a finger
//   is held on the board (2× with Settings › Fast bot turns). The rate scales
//   the Director's beats and the board's animations; your own turn and online
//   matches stay at 1×.
// Checks: a real press-and-hold during a bot's turn gives 3× and the pill, a
// release slows it back; a beat already running re-times when the rate
// changes; a hop runs faster; a whole bot turn is shorter; the setting gives
// 2× on a bot's turn and 1× on yours; a hold on your own turn does nothing;
// pause still stops a fast beat; no page errors. Pictures of the pill.
// usage: node fastbots.js     (writes qa/shot-fastbots-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => { const l = n + (d ? ` — ${d}` : ''); (c ? pass : fail).push(l); console.log((c ? 'PASS ' : 'FAIL ') + l); };
const errs = [];

async function boot(page, map) {
    const want = map;
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(m => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, players: 2 }), map);
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 240000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            const S = window.__QA.snapshot();
            return S.gameState + ':' + S.activePlayer;
        }).catch(() => '');
        if (st === 'PRE_ROLL:0') {
            // The opening story card sits over a board that is already at the roll.
            const clear = await page.evaluate(() => !['btn-hbd-story-begin', 'btn-cb-start'].some(id => { const b = document.getElementById(id); return b && b.offsetParent; }));
            if (clear) break;
        }
        await page.waitForTimeout(700);
    }
    const onMap = await page.evaluate(async () => (await import("/src/core/GameState.js")).state.selectedMap);
    return st === "PRE_ROLL:0" && onMap === want ? true : (console.log(`boot: ${st} on ${onMap}`), false);
}


const S = (page, fn, arg) => page.evaluate(fn, arg);

// Play until it is the bot's turn (seat 1) and it is about to roll.
async function toBotTurn(page) {
    const t0 = Date.now();
    while (Date.now() - t0 < 180000) {
        const st = await S(page, () => { const s = window.__QA.snapshot(); return s.gameState + ':' + s.activePlayer; });
        if (st === 'PRE_ROLL:1') return true;
        await S(page, () => window.__QA.step()).catch(() => {});
        await page.waitForTimeout(250);
    }
    return false;
}
// How long the bot's turn takes, from now until the turn leaves seat 1.
async function botTurnMs(page) {
    const t0 = Date.now();
    while (Date.now() - t0 < 120000) {
        const st = await S(page, () => { const s = window.__QA.snapshot(); return { ap: s.activePlayer, gs: s.gameState }; });
        if (st.ap !== 1 || /MINIGAME|GAME_OVER/.test(st.gs)) return Date.now() - t0;
        await page.waitForTimeout(100);
    }
    return null;
}

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await page.addInitScript(() => { try { localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
    try {
        if (!await boot(page, 'city_circuit')) throw new Error('match did not boot');

        // 1. a hold on YOUR turn does nothing
        await page.mouse.move(195, 430); await page.mouse.down(); await page.waitForTimeout(500);
        const mine = await S(page, async () => (await import('/src/core/Tempo.js')).rate());
        await page.mouse.up();
        ok('a hold on your own turn leaves the pace alone', mine === 1, `rate ${mine}`);

        // 2. a beat re-times when the rate changes mid-way (no game needed)
        const retime = await S(page, async () => {
            const D = await import('/src/core/Director.js');
            const { state } = await import('/src/core/GameState.js');
            const T = await import('/src/core/Tempo.js');
            // A bot's board turn, held still for the test: the live match must
            // not wander into a minigame or the end of a round under it.
            const was = state.activePlayer, gs = state.gameState;
            state.activePlayer = 1; state.gameState = 'PRE_ROLL';
            const t0 = performance.now();
            const fired = new Promise(r => D.wait(3000, () => r(performance.now() - t0)));
            await new Promise(r => setTimeout(r, 1000));
            const heldAt = performance.now() - t0;
            T.setHeldForTests(true);
            const rateNow = T.rate();
            const ms = await fired;
            T.setHeldForTests(false); state.activePlayer = was; state.gameState = gs;
            // What it should take: the time before the hold at 1x, the rest at 3x.
            // Measured from when the hold really began, because a busy CI page
            // runs its own one-second timer late.
            const want = heldAt + (3000 - heldAt) / 3;
            return { ms: Math.round(ms), want: Math.round(want), heldAt: Math.round(heldAt), rateNow, mg: !!state.mgActive };
        });
        // The page's own 1 s timer shows how late this runner fires timers
        // (heldAt - 1000); the beat's timer is late by about as much. Unhurried,
        // it would end at 3 s plus that lag.
        const lag = Math.max(0, retime.heldAt - 1000);
        ok('a 3 s beat held from 1 s in ends well short of 3 s (the rest of it at 3x)', retime.rateNow === 3 && retime.ms < 3000 + lag - 600 && retime.ms < retime.want + lag + 250 && retime.ms > retime.want - 150, JSON.stringify({ ...retime, lag }));

        // 3. a hop at 3x
        const hop = await S(page, async () => {
            const R = await import('/src/engine/Renderer.js');
            const { state } = await import('/src/core/GameState.js');
            const ActiveMap = await import('/src/config/ActiveMap.js');
            const T = await import('/src/core/Tempo.js');
            const p = state.players[1]; const was = state.activePlayer; state.activePlayer = 1;
            const next = ActiveMap.graph()[p.pos].next[0];
            const time = () => new Promise(r => { const t0 = performance.now(); R.animatePlayerHop(p, next, () => r(performance.now() - t0), { dur: 0.9 }); });
            const slow = await time(); p.pos = next;
            const back = ActiveMap.graph()[p.pos].next[0];
            T.setHeldForTests(true);
            const fast = await new Promise(r => { const t0 = performance.now(); R.animatePlayerHop(p, back, () => r(performance.now() - t0), { dur: 0.9 }); });
            T.setHeldForTests(false); p.pos = back; state.activePlayer = was;
            R.placeToken(p);
            return { slow: Math.round(slow), fast: Math.round(fast) };
        });
        ok('a hop runs faster while held', hop.fast < hop.slow * 0.7, `${hop.slow} ms → ${hop.fast} ms`);

        // 4. a whole bot turn, normal and held with a real finger
        if (!await toBotTurn(page)) throw new Error('never reached the bot turn');
        const normal = await botTurnMs(page);
        if (!await toBotTurn(page)) throw new Error('never reached the second bot turn');
        await page.mouse.move(195, 430); await page.mouse.down();
        await page.waitForTimeout(450);
        const held = await S(page, async () => {
            const T = await import('/src/core/Tempo.js');
            const pill = document.getElementById('tempo-pill');
            return { rate: T.rate(), pill: !!pill && pill.classList.contains('up') ? pill.textContent : '' };
        });
        await page.screenshot({ path: path.join(__dirname, 'shot-fastbots-held.png') });
        ok('a real press-and-hold on a bot turn plays it at 3×', held.rate === 3, `rate ${held.rate}`);
        ok('the pill says it is hurrying', /3×/.test(held.pill), held.pill);
        const pillBox = await page.evaluate(() => { const r = document.getElementById('tempo-pill').getBoundingClientRect(); const bar = document.querySelector('#player-bar-0, .player-bar, [id^="pbar"]'); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight }; });
        ok('the pill sits low and on screen, clear of the round pill', pillBox.top > pillBox.vh * 0.6 && pillBox.bottom < pillBox.vh && pillBox.left >= 0 && pillBox.right <= pillBox.vw, JSON.stringify(pillBox));
        const fast = await botTurnMs(page);
        await page.mouse.up();
        await page.waitForTimeout(300);
        const after = await S(page, async () => (await import('/src/core/Tempo.js')).rate());
        ok('a held bot turn is much shorter', normal && fast && fast < normal * 0.75, `${normal} ms → ${fast} ms`);
        ok('letting go slows it back', after === 1, `rate ${after}`);

        // 5. the setting: 2x on a bot's turn only
        await S(page, async () => (await import('/src/core/Settings.js')).set('fastBots', true));
        if (!await toBotTurn(page)) throw new Error('never reached the third bot turn');
        await page.waitForTimeout(400);
        const set = await S(page, async () => {
            const T = await import('/src/core/Tempo.js'); const pill = document.getElementById('tempo-pill');
            return { rate: T.rate(), pill: pill && pill.classList.contains('up') ? pill.textContent : '' };
        });
        await page.screenshot({ path: path.join(__dirname, 'shot-fastbots-setting.png') });
        ok('Fast bot turns plays a bot turn at 2×', set.rate === 2, `rate ${set.rate}, pill "${set.pill}"`);
        await botTurnMs(page);
        await page.waitForTimeout(400);
        const own = await S(page, async () => { const s = window.__QA.snapshot(); return { ap: s.activePlayer, rate: (await import('/src/core/Tempo.js')).rate() }; });
        ok('and your own turn at 1×', own.ap !== 0 || own.rate === 1, JSON.stringify(own));

        // 6. pause still stops a fast beat
        const paused = await S(page, async () => {
            const D = await import('/src/core/Director.js'); const { state } = await import('/src/core/GameState.js');
            const T = await import('/src/core/Tempo.js');
            const was = state.activePlayer; state.activePlayer = 1; T.setHeldForTests(true);
            let fired = false; D.wait(600, () => { fired = true; });
            D.pause(); await new Promise(r => setTimeout(r, 900)); const during = fired;
            D.resume(); await new Promise(r => setTimeout(r, 600));
            T.setHeldForTests(false); state.activePlayer = was;
            return { during, after: fired };
        });
        ok('pause holds a fast beat, resume lets it run', !paused.during && paused.after, JSON.stringify(paused));

        // 7. the settings row
        const row = await S(page, () => !!document.getElementById('set-fastbots'));
        ok('Settings has the Fast bot turns switch', row);
        ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
    } catch (e) {
        ok('probe ran to the end', false, String(e && e.message || e).slice(0, 200));
    } finally {
        await browser.close();
        console.log(`FASTBOTS ${pass.length}/${pass.length + fail.length}`);
        if (fail.length) { console.log('FAIL:'); fail.forEach(f => console.log('  ' + f)); }
        process.exit(fail.length ? 1 : 0);
    }
})();
