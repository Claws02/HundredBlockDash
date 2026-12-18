// ============================================================
// DICEPICK — Custom Dice picks a SPACE on the map.
//   Using the item pulls the camera back and lights every space a number from
//   1 to 6 can reach, both roads at a junction included.
//   The lit set equals the reach worked out here independently.
//   Each pin carries the number that reaches its space.
//   CONFIRM shows only once a space is picked, and is at least 48 px.
//   Tapping another space moves the choice.
//   BACK returns to the roll screen with the item still in the bag.
//   CONFIRM walks the exact route: no junction question, and the token stops
//   on the space that was picked.
// usage: node dicepick.js     (writes qa/shot-dicepick-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));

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
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'city_circuit', players: 2 }));

    // To the first roll that is the human's.
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 240000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            const { state } = await import('/src/core/GameState.js');
            if (state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot) return 'MINE';
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return state.gameState;
        }).catch(() => '');
        if (st === 'MINE') break;
        if (st !== 'INIT' && st !== '') await page.evaluate(() => window.__QA.step()).catch(() => {});
        await page.waitForTimeout(600);
    }
    ok('a City match reaches the human\'s roll', st === 'MINE', st);

    // Stand the human a few spaces before a fork, with a Custom Dice in the bag.
    // The start is the space whose reach (worked out HERE, independently of
    // DiceReach) is largest: that is the one with a junction in range.
    const setup = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const AM = await import('/src/config/ActiveMap.js');
        const R = await import('/src/engine/Renderer.js');
        const UI = await import('/src/ui/UIManager.js');
        const g = AM.graph(), br = AM.branches() || {};
        const gate = AM.has('gate') ? AM.gateNode() : null;
        const reach = (start) => {
            const got = new Map();   // node -> fewest steps
            const go = (cur, n) => {
                if (n >= 1) { if (!got.has(cur) || got.get(cur) > n) got.set(cur, n); }
                if (n >= 6) return;
                const nx = g[cur]?.next?.[0];
                if (!nx) return;
                const roads = AM.isJunction(nx) ? (br[nx] || []).map(o => o.nodeId) : [nx];
                for (const r of roads) {
                    if (AM.isJunction(nx) && r === gate && !state.gateOpen) { const k = n + 1; if (!got.has(r) || got.get(r) > k) got.set(r, k); continue; }
                    go(r, n + 1);
                }
            };
            go(start, 0);
            return got;
        };
        let best = null, bestN = 0;
        for (const id of Object.keys(g)) {
            if (AM.isJunction(id) || !state.board[id]) continue;
            const r = reach(id);
            // No gate in reach: the walk to it would stop for the gate scene.
            if ([...r.keys()].includes(gate)) continue;
            if (r.size > bestN) { bestN = r.size; best = id; }
        }
        const p = state.players[state.activePlayer];
        p.pos = best;
        R.placeToken(p, best);
        R.snapCameraToActive();
        p.inv = ['shield', 'custom_dice'];
        UI.updateUI();
        const r = reach(best);
        return { seat: p.id, start: best, expect: [...r.entries()].map(([to, steps]) => ({ to, steps })) };
    });
    ok('a start with a junction in reach was found', setup.expect.length > 6, `${setup.start}: ${setup.expect.length} spaces`);
    await page.waitForTimeout(500);

    const useDice = () => page.evaluate(async seat => {
        const Commands = await import('/src/core/Commands.js');
        const { state } = await import('/src/core/GameState.js');
        Commands.run('useItem', seat, state.players[seat].inv.indexOf('custom_dice'));
    }, setup.seat);
    const read = () => page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const D = await import('/src/ui/DicePicker.js');
        const R = await import('/src/engine/Renderer.js');
        let rings = 0;
        R.getScene().traverse(o => { if (o.isMesh && o.geometry && o.geometry.type === 'RingGeometry' && o.renderOrder === 6 && !o.userData.you) rings++; });
        const vis = el => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
        const conf = document.getElementById('dp-confirm');
        const cb = conf ? conf.getBoundingClientRect() : null;
        return {
            gs: state.gameState, cam: state.cameraState, open: D.isOpen(), shown: D.shown(), sel: D.selected(),
            layer: vis(document.getElementById('dp-layer')), rings,
            pins: [...document.querySelectorAll('#dp-pins .dp-pin')].map(b => ({ to: b.dataset.to, steps: +b.dataset.steps, text: b.textContent.trim(), sel: b.classList.contains('sel') })),
            confirm: vis(conf) ? { w: cb.width, h: cb.height } : null,
            back: vis(document.getElementById('dp-back')),
            what: document.getElementById('dp-what')?.textContent || '',
            inv: state.players[state.activePlayer].inv.slice(),
            camY: R.getCamera().position.y,
        };
    });

    // ---- 1. BACK puts the item back ----
    await useDice();
    await page.waitForTimeout(900);
    let s = await read();
    ok('using the dice opens the map picker', s.open && s.layer && s.gs === 'DICE_PICK' && s.cam === 'MAP', JSON.stringify({ gs: s.gs, cam: s.cam, open: s.open }));
    ok('BACK is offered', s.back);
    await page.tap('#dp-back');
    await page.waitForTimeout(600);
    s = await read();
    ok('BACK closes the picker and returns to the roll', !s.open && !s.layer && s.gs === 'PRE_ROLL', JSON.stringify({ gs: s.gs, open: s.open }));
    ok('BACK keeps the item in the bag', s.inv.includes('custom_dice') && s.inv.length === 2, s.inv.join(','));

    // ---- 2. The map view ----
    await useDice();
    await page.waitForTimeout(1600);   // the camera eases back
    s = await read();
    const key = o => `${o.to}@${o.steps}`;
    const want = setup.expect.map(key).sort(), got = s.shown.map(key).sort();
    ok('the camera pulled back over the board', s.camY > 38, `y=${s.camY.toFixed(1)}`);
    ok('the lit spaces equal the reachable set', JSON.stringify(want) === JSON.stringify(got), `want ${want.length} [${want.join(' ')}] got ${got.length} [${got.join(' ')}]`);
    ok('one ring and one pin per lit space', s.rings === want.length && s.pins.length === want.length, `rings=${s.rings} pins=${s.pins.length}`);
    ok('each pin shows the number that reaches it', s.pins.every(p => p.text === String(p.steps)));
    ok('no CONFIRM before a space is picked', !s.confirm);
    await page.screenshot({ path: path.join(__dirname, 'shot-dicepick-map.png') });

    // ---- 3. Pick, change, pick ----
    // The target: a space down a junction road (so the route is tested), as far
    // as possible. A second, different space to change to first.
    const target = await page.evaluate(async seat => {
        const { state } = await import('/src/core/GameState.js');
        const DR = await import('/src/core/DiceReach.js');
        const opts = DR.options(state.players[seat]);
        const routed = opts.filter(o => o.route.length && !o.gate);
        const t = (routed.length ? routed : opts).reduce((a, b) => (b.steps > a.steps ? b : a));
        return { to: t.to, steps: t.steps, route: t.route };
    }, setup.seat);
    const other = s.pins.find(p => p.to !== String(target.to));
    const pinSel = to => `#dp-pins .dp-pin[data-to="${to}"]`;
    await page.tap(pinSel(other.to), { force: true });
    await page.waitForTimeout(300);
    s = await read();
    ok('tapping a space marks it', s.sel && String(s.sel.to) === other.to && s.pins.filter(p => p.sel).length === 1, JSON.stringify(s.sel));
    ok('CONFIRM appears, at least 48 px', s.confirm && s.confirm.h >= 48 && s.confirm.w >= 48, JSON.stringify(s.confirm));
    await page.tap(pinSel(target.to), { force: true });
    await page.waitForTimeout(400);
    s = await read();
    ok('tapping another space changes the choice', s.sel && String(s.sel.to) === String(target.to) && s.pins.filter(p => p.sel).length === 1, `${JSON.stringify(s.sel)} — ${s.what}`);
    ok('the bar names the move', /Move \d+ space/.test(s.what), s.what);
    await page.screenshot({ path: path.join(__dirname, 'shot-dicepick-confirm.png') });

    // ---- 4. CONFIRM walks there ----
    await page.tap('#dp-confirm');
    const t1 = Date.now();
    let landed = null, sawFork = false, trace = [];
    while (Date.now() - t1 < 25000) {
        const r = await page.evaluate(async seat => {
            const { state } = await import('/src/core/GameState.js');
            const fork = !!(document.getElementById('junction-layer') && getComputedStyle(document.getElementById('junction-layer')).display !== 'none');
            const skip = document.getElementById('btn-shop-offer-skip');
            if (skip && skip.offsetParent) skip.click();      // a shop passed on the way
            return { gs: state.gameState, pos: state.players[seat].pos, fork, picker: document.getElementById('dp-layer')?.style.display };
        }, setup.seat);
        sawFork = sawFork || r.fork;
        if (trace[trace.length - 1] !== r.pos) trace.push(r.pos);
        if (r.gs === 'ACKNOWLEDGE' || r.gs === 'GATE' || r.gs === 'END_TURN' || r.gs === 'GAME_OVER') { landed = r; break; }
        await page.waitForTimeout(60);
    }
    ok('CONFIRM closes the picker and the token walks', landed && landed.picker === 'none', JSON.stringify(landed));
    ok('no junction question on the way', !sawFork);
    ok('the token stops on the picked space', landed && String(landed.pos) === String(target.to), `want ${target.to} (${target.steps}, route ${JSON.stringify(target.route)}) got ${landed && landed.pos} via ${trace.join('>')}`);
    ok('the item is spent', !(await read()).inv.includes('custom_dice'));
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(__dirname, 'shot-dicepick-landed.png') });

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`DICEPICK ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
