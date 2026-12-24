// ============================================================
// QUICK LANDINGS — a plain coin or fine space plays out on the board.
//   Caleb, Dec 24: "make it 100 times better", weighted to pacing, look and
//   effects. Every landing used to raise the result card: 3 s and a CONTINUE
//   tap on your own turn, 4 s on every bot's. A coin, big coin, fine, big fine
//   or trap now shows its amount over the token while the coins burst and the
//   HUD counts, and the turn goes on by itself (SCENE.LAND_QUICK, 1.7 s; the
//   player whose token it is can tap on after 0.6 s). Every other space keeps
//   its card.
// Checks, on City Circuit and Hundred Block Dash: no card, the callout with
// the signed amount, the coins really moved, the turn moves on with no tap,
// a tap hurries it, a bot's fine is told the same way, a mystery crate still
// gets its card, and no page errors. Pictures of the callout.
// usage: node quicklanding.js     (writes qa/shot-quicklanding-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => { const l = n + (d ? ` — ${d}` : ''); (c ? pass : fail).push(l); console.log((c ? 'PASS ' : 'FAIL ') + l); };
const consoleErrors = [];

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

const land = (page, seat, type, start) => page.evaluate(async ({ seat, type, start }) => {
    const { state } = await import('/src/core/GameState.js');
    const GC = await import('/src/core/GameController.js');
    const R = await import('/src/engine/Renderer.js');
    const ActiveMap = await import('/src/config/ActiveMap.js');
    const p = state.players[seat];
    state.activePlayer = seat;
    state.rollAgainPending = false;
    p.pos = start;
    R.placeToken(p);
    R.snapCameraToActive();
    if (!state.board[start]) state.board[start] = {};
    state.board[start].type = type;
    if (type === 'anchor_trap') state.board[start].owner = seat === 0 ? 1 : 0;
    window.__mvBefore = { pos: start, turns: state.totalTurns, linear: ActiveMap.isLinear() };
    // A clean clock, so "the result card is up" can only mean THIS landing's.
    (await import('/src/core/Director.js')).reset();
    GC.resolveSpace(p);
}, { seat, type, start });


// Land seat `seat` on a `type` space and watch it every 40 ms for `ms`: was a
// card ever up, the callout's text, the coins, and when the hold ended (the
// turn moved on). Once the hold ends the clock is stopped, so the next turn
// does not start under the next check.
const landWatch = (page, seat, type, start, ms, tapAt) => page.evaluate(async ({ seat, type, start, ms, tapAt }) => {
    const { state } = await import('/src/core/GameState.js');
    const GC = await import('/src/core/GameController.js');
    const R = await import('/src/engine/Renderer.js');
    const D = await import('/src/core/Director.js');
    const PH = await import('/src/core/PassHold.js');
    const p = state.players[seat];
    state.activePlayer = seat; state.rollAgainPending = false;
    p.pos = start; R.placeToken(p); R.snapCameraToActive();
    if (!state.board[start]) state.board[start] = {};
    state.board[start].type = type;
    D.reset();
    const c0 = p.coins, t0 = performance.now();
    const out = { card: false, callout: '', heldSeen: false, endAt: null, coins0: c0, coins1: c0, tapped: false, info: false };
    GC.resolveSpace(p);
    while (performance.now() - t0 < ms) {
        const t = performance.now() - t0;
        const m = document.getElementById('msg-modal');
        if (m && getComputedStyle(m).display !== 'none' && m.offsetParent !== null) out.card = true;
        const pc = document.getElementById('pass-callout');
        if (pc && pc.classList.contains('up') && !pc.classList.contains('out') && !out.callout) {
            out.callout = pc.innerText.replace(/\s+/g, ' ').trim();
            const ic = document.getElementById('space-info-card');
            out.info = !!ic && getComputedStyle(ic).display !== 'none' && ic.offsetParent !== null;
        }
        if (PH.active()) out.heldSeen = true;
        else if (out.heldSeen && out.endAt === null) { out.endAt = Math.round(t); out.coins1 = p.coins; D.reset(); break; }
        if (PH.active() && out.heldAt === undefined) out.heldAt = Math.round(t);
        if (tapAt && !out.tapped && out.heldAt !== undefined && t >= out.heldAt + tapAt && PH.active()) {
            out.tapAt = Math.round(t);
            out.tapped = true;
            document.querySelector('canvas').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 420 }));
        }
        out.coins1 = p.coins;
        await new Promise(r => setTimeout(r, 40));
    }
    D.reset();
    (await import('/src/ui/ModalManager.js')).closeAllModals();
    state.msgModalResolving = false;
    return out;
}, { seat, type, start, ms, tapAt });

const settle = page => page.evaluate(async () => {
    const { state } = await import('/src/core/GameState.js');
    (await import('/src/core/Director.js')).reset();
    (await import('/src/ui/ModalManager.js')).closeAllModals();
    state.msgModalResolving = false;
    state.gameState = 'ACKNOWLEDGE';
});

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
    try {
        for (const map of ['city_circuit', 'hundred_block_dash']) {
            const tag = map === 'city_circuit' ? 'city' : 'hbd';
            const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
            const page = await ctx.newPage();
            page.on('pageerror', e => consoleErrors.push(`[${tag}] ${e.message}`));
            page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(`[${tag}] ${m.text()}`); });
            await page.addInitScript(() => { try { localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
            if (!await boot(page, map)) { ok(`${tag}: match boots to the first roll`, false); await ctx.close(); continue; }
            const spot = await page.evaluate(async () => {
                const { state } = await import('/src/core/GameState.js');
                return state.players[0].pos;
            });

            const spot1 = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.players[1].pos);
            const shotWhenUp = async name => {
                for (let i = 0; i < 40; i++) {
                    await page.waitForTimeout(100);
                    const up = await page.evaluate(() => { const e = document.getElementById('pass-callout'); return !!e && e.classList.contains('up'); });
                    if (up) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(__dirname, `shot-quicklanding-${tag}-${name}.png`) }); return; }
                }
            };

            // 1. your own coin space: no card, the amount over the token, no tap needed
            const p1 = landWatch(page, 0, 'coin', spot, 9000, 0);
            await shotWhenUp('coin');
            const w1 = await p1;
            ok(`${tag}: a coin space raises no result card`, !w1.card);
            ok(`${tag}: the amount shows over the token`, /\+\d+ coins/i.test(w1.callout), w1.callout);
            ok(`${tag}: the tile card makes way for it (one line, not two)`, w1.callout && !w1.info);
            ok(`${tag}: the coins really moved`, w1.coins1 > w1.coins0, `${w1.coins0} → ${w1.coins1}`);
            ok(`${tag}: the turn moves on by itself, no tap`, w1.endAt !== null && w1.endAt < 8000,
               `landing to turn over: ${w1.endAt} ms, of which the moment itself ${w1.endAt - w1.heldAt} ms (CI's software GL runs slow)`);
            await settle(page);

            // 2. a tap 0.8 s into the moment hurries it on
            const w2 = await landWatch(page, 0, 'coin_big', spot, 9000, 800);
            const held2 = w2.endAt - w2.heldAt, held1 = w1.endAt - w1.heldAt;
            ok(`${tag}: a tap moves the turn on sooner`, w2.tapped && w2.endAt !== null && held2 < held1 - 400,
               `moment ${held2} ms with a tap at +800 ms, ${held1} ms without`);
            await settle(page);

            // 3. a bot's fine, told the same way
            await page.evaluate(async () => { (await import('/src/core/GameState.js')).state.players[1].coins = 20; });
            const p3 = landWatch(page, 1, 'lose', spot1, 9000, 0);
            await shotWhenUp('botfine');
            const w3 = await p3;
            ok(`${tag}: a bot's fine raises no card`, !w3.card);
            ok(`${tag}: the bot's loss shows over its token`, /[−-]\d+ coins/i.test(w3.callout), w3.callout);
            ok(`${tag}: the coins really went`, w3.coins1 < w3.coins0, `${w3.coins0} → ${w3.coins1}`);
            ok(`${tag}: the bot's turn moves on`, w3.endAt !== null && w3.endAt < 8000, `landing to turn over: ${w3.endAt} ms`);
            await settle(page);

            // 4. a mystery crate still gets its card
            const w4 = await landWatch(page, 0, 'mystery', spot, 9000, 0);
            ok(`${tag}: a mystery crate still shows its card`, w4.card);
            await settle(page);
            await ctx.close();
        }
        ok('no page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
    } catch (e) {
        ok('probe ran to the end', false, String(e && e.message || e).slice(0, 200));
    } finally {
        await browser.close();
        console.log(`QUICKLANDING ${pass.length}/${pass.length + fail.length}`);
        if (fail.length) { console.log('FAIL:'); fail.forEach(f => console.log('  ' + f)); }
        process.exit(fail.length ? 1 : 0);
    }
})();
