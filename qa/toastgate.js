// ============================================================
// TOASTGATE — pop-ups in the player's colour, and a move that waits for them
// (Caleb, Dec 19 2026).
//   A line about a player is drawn in that player's seat colour; outside a
//   match a card keeps its kind's colour.
//   With pop-ups up, a token does not set off until they are gone: on their
//   own timer, or at a tap anywhere on the screen.
//   With nothing up, a move starts at once (no new wait).
//   The real roll on the race board waits the same way.
// usage: node qa/toastgate.js     (writes qa/shot-toastgate-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-toastgate-${name}.png`) });

// Boot to the human's own PRE_ROLL (seat 0), bots' turns played out.
async function boot(browser, map) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    // A bot's turn can land on a minigame before seat 0's roll: the agent
    // plays it out quickly.
    await page.evaluate(() => window.__QA.setMinigameFastResolve(4000));
    await page.evaluate(m => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, players: 2, rounds: 6 }), map);
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 300000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            const { state } = await import('/src/core/GameState.js');
            const s = state.gameState + ':' + state.activePlayer;
            if (s !== 'PRE_ROLL:0' && /MINIGAME/.test(state.gameState)) { try { window.__QA.step(); } catch (e) {} }
            return s;
        }).catch(() => '');
        if (st === 'PRE_ROLL:0') break;
        await page.waitForTimeout(700);
    }
    await page.evaluate(async () => {
        const UI = await import('/src/ui/UIManager.js');
        UI.hideTurnBanner();
        UI.clearToastQueue();
    });
    await page.waitForTimeout(1500);
    return { page, errors, st };
}

const fire = (page, lines) => page.evaluate(async lines => {
    const UI = await import('/src/ui/UIManager.js');
    const { state } = await import('/src/core/GameState.js');
    lines.forEach(([m, seat]) => UI.toast(m.replace('{0}', state.players[0].name).replace('{1}', state.players[1].name), '#fbbf24', { urgent: true, seat }));
}, lines);
const upCount = page => page.evaluate(() => [...document.querySelectorAll('#toast-box .tst')].filter(e => !e.classList.contains('tst-out') && +getComputedStyle(e).opacity > 0.05).length);
const waitUp = async (page, n) => { await page.waitForFunction(n => [...document.querySelectorAll('#toast-box .tst.tst-in')].length >= n, n, { timeout: 5000 }).catch(() => {}); await page.waitForTimeout(250); };

// Start a move for seat 0 on City through the exported mover, then watch:
// when the token first leaves its space, and whether cards were still up then.
const watchMove = (page, tapAtMs) => page.evaluate(async tapAtMs => {
    const GC = await import('/src/core/GameController.js');
    const { state } = await import('/src/core/GameState.js');
    const Toasts = await import('/src/ui/Toasts.js');
    const p = state.players[0];
    const from = p.pos;
    const t0 = performance.now();
    GC.moveThroughGraph(p, 2);
    const gated = Toasts.gatesWaiting() > 0;
    let movedAt = -1, upWhenMoved = -1, tapped = false, clearedAt = -1, gateOpenAt = -1; const trace = [];
    while (performance.now() - t0 < 14000) {
        await new Promise(r => setTimeout(r, 50));
        const t = performance.now() - t0;
        if (tapAtMs >= 0 && !tapped && t >= tapAtMs) {
            tapped = true;
            // A real-looking touch on the open board (dispatching the same
            // event the browser sends), well away from every button.
            document.elementFromPoint(195, 560)?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 195, clientY: 560, pointerType: 'touch' }));
        }
        if (clearedAt < 0 && !Toasts.busy()) clearedAt = t;
        if (gateOpenAt < 0 && Toasts.gatesWaiting() === 0) gateOpenAt = t;
        if (trace.length < 40 && (!trace.length || trace[trace.length - 1][1] !== Toasts.visibleCount() + '/' + Toasts.waitingCount())) trace.push([Math.round(t), Toasts.visibleCount() + '/' + Toasts.waitingCount()]);
        if (p.pos !== from) {
            movedAt = t; upWhenMoved = Toasts.busy() ? 1 : 0; break;
        }
    }
    return { gated, movedAt: Math.round(movedAt), clearedAt: Math.round(clearedAt), gateOpenAt: Math.round(gateOpenAt), upWhenMoved, from, to: p.pos, trace: JSON.stringify(trace) };
}, tapAtMs);

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });

    // ── City: colours, then a move that waits for the timer ─────────────────
    {
        const { page, errors, st } = await boot(browser, 'city_circuit');
        ok('city: reaches the human\'s first roll', st === 'PRE_ROLL:0', st);
        // City's button column leaves room for one card at a time: one line each.
        const colourOf = async (line, seat) => {
            await page.evaluate(async () => (await import('/src/ui/UIManager.js')).clearToastQueue());
            await fire(page, [[line, seat]]);
            await waitUp(page, 1);
            return page.evaluate(() => { const e = document.querySelector('#toast-box .tst.tst-in'); return e ? [getComputedStyle(e).backgroundColor, getComputedStyle(e).color] : ['none', 'none']; });
        };
        const c0 = await colourOf('{0} claims contract: +5 coins!', 0);
        ok('a line about Player 1 is in Player 1\'s red', c0[0] === 'rgb(255, 59, 59)', c0[0]);
        await shot(page, 'colours');
        const c1 = await colourOf('{1} gained 🦺 Bodyguard!', 1);
        ok('a line about the seat-2 bot is in seat 2\'s blue', c1[0] === 'rgb(59, 142, 255)', c1[0]);
        ok('the text on the coloured cards is dark', c0[1] === 'rgb(27, 16, 51)' && c1[1] === 'rgb(27, 16, 51)', c0[1] + ' | ' + c1[1]);
        await shot(page, 'colours-seat2');
        await page.evaluate(async () => (await import('/src/ui/UIManager.js')).clearToastQueue());
        await fire(page, [['{0} claims contract: +5 coins!', 0], ['{0} used Rocket!', 0]]);
        await waitUp(page, 1);
        const m = await watchMove(page, -1);
        ok('city: with cards up, the move waits for them', m.gated, JSON.stringify(m));
        ok('city: the token sets off only once the cards are gone', m.movedAt > 0 && m.upWhenMoved === 0 && m.gateOpenAt >= m.clearedAt, JSON.stringify(m));
        ok('city: the wait is the cards\' own timer (over 1 s, under 11 s)', m.gateOpenAt > 1000 && m.gateOpenAt < 11000, `${m.gateOpenAt} ms`);
        ok('city: no page errors', !errors.length, errors.slice(0, 2).join(' | '));
        await page.close();
    }

    // ── City: a tap anywhere clears the cards and the move goes at once ─────
    {
        const { page, errors, st } = await boot(browser, 'city_circuit');
        ok('city 2: reaches the human\'s first roll', st === 'PRE_ROLL:0', st);
        await fire(page, [['Cabbie already used this round!', 0], ['{0} claims contract: +5 coins!', 0]]);
        await waitUp(page, 1);
        await shot(page, 'warn');
        const m = await watchMove(page, 400);
        ok('city 2: a tap on the board clears the cards', m.clearedAt >= 0 && m.clearedAt < 1200, JSON.stringify(m));
        ok('city 2: and the move is let go straight after (and the token goes)', m.gateOpenAt >= 0 && m.gateOpenAt < m.clearedAt + 600 && m.movedAt > 0 && m.upWhenMoved === 0, JSON.stringify(m));
        ok('city 2: no page errors', !errors.length, errors.slice(0, 2).join(' | '));

        // Nothing up: no wait at all.
        await page.waitForFunction(async () => (await import('/src/core/GameState.js')).state.gameState === 'PRE_ROLL', null, { timeout: 120000, polling: 500 }).catch(() => {});
        const none = await page.evaluate(async () => {
            const Toasts = await import('/src/ui/Toasts.js');
            Toasts.clearAll();
            let ran = false;
            Toasts.whenClear(() => { ran = true; });
            return { ran, waiting: Toasts.gatesWaiting() };
        });
        ok('nothing up: a move starts at once', none.ran && none.waiting === 0, JSON.stringify(none));
        await page.close();
    }

    // ── Race board: the real ROLL waits for the cards ───────────────────────
    {
        const { page, errors, st } = await boot(browser, 'hundred_block_dash');
        ok('race: reaches the human\'s first roll', st === 'PRE_ROLL:0', st);
        const from = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.players[0].pos);
        await page.evaluate(() => { const b = document.querySelector('#p1-actions .roll-btn') || [...document.querySelectorAll('.roll-btn')].find(x => x.offsetParent); b && b.click(); });
        // Raise the cards as the dice land, then watch.
        await page.waitForFunction(async () => (await import('/src/ui/UIManager.js')).rollCalloutUp(), null, { timeout: 15000, polling: 50 }).catch(() => {});
        await fire(page, [['{0} gained 🦺 Bodyguard!', 0], ['{0} claims contract: +5 coins!', 0]]);
        const r = await page.evaluate(async from => {
            const { state } = await import('/src/core/GameState.js');
            const Toasts = await import('/src/ui/Toasts.js');
            const t0 = performance.now();
            let sawGate = false, movedAt = -1, upWhenMoved = -1;
            while (performance.now() - t0 < 25000) {
                await new Promise(res => setTimeout(res, 50));
                if (Toasts.gatesWaiting() > 0) sawGate = true;
                if (state.players[0].pos !== from) { movedAt = Math.round(performance.now() - t0); upWhenMoved = Toasts.busy() ? 1 : 0; break; }
            }
            return { sawGate, movedAt, upWhenMoved };
        }, from);
        ok('race: after ROLL the move waits for the cards', r.sawGate, JSON.stringify(r));
        ok('race: the token moves only once they are gone', r.movedAt > 0 && r.upWhenMoved === 0, JSON.stringify(r));
        ok('race: no page errors', !errors.length, errors.slice(0, 2).join(' | '));
        await page.close();
    }

    await browser.close();
    pass.forEach(p => console.log('PASS ' + p));
    fail.forEach(f => console.log('FAIL ' + f));
    console.log(`TOASTGATE ${pass.length}/${pass.length + fail.length}`);
    process.exit(fail.length ? 1 : 0);
})();
