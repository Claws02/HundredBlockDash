// ============================================================
// ISLESFX — Tidal Isles' effects, beat by beat (Caleb, Dec 23: "think about
//   what happened before, what's happening during, what's happening after,
//   does that collide with anything, should that interact with something else").
//   a. The chest WASHES UP: it rises out of the sand after the water has gone
//      down, with foam, and ends resting on the sand (not popping in).
//   b. A player OPENS it: it hops, spins and is gone (not vanishing in a frame).
//   c. The tide TAKES it: it rolls over and goes under, with foam.
//   d. The tide turning: foam runs over every sandbar while the water moves,
//      and is all gone after; the crabs come out at low tide and dig in at high.
//   e. A toll: coins arc from the payer to the owner's flag, the flag flashes
//      as they land, and every coin is cleared away after.
//   f. A new owner: the flag comes down and goes up in the new colour, and the
//      ring spreads out from the pole rather than appearing.
//   g. Nothing collides: no flagpole stands where a token stands on its
//      landmark (four seats), and the chest never sits where a token stands
//      on its sandbar.
//   h. Reduce Motion: the chest and the tide snap, with no foam.
//   i. No page errors.
// usage: node qa/islesfx.js     (writes qa/shot-islesfx-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-islesfx-${name}.png`) });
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
    for (let i = 0; i < 300; i++) {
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
    ok('the match reaches P1\'s roll', st === 'READY', st);
    // Freeze the turn where it is: these are effects, not a turn.
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.gameState = 'ACKNOWLEDGE'; });

    // Look at a space from above, close in, so the pictures show the effect.
    const aim = (node) => page.evaluate(async (node) => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const p = state.players[0]; p.pos = node; R.placeToken(p, node);
        state.activePlayer = 0; state.cameraState = 'FOLLOW'; R.resetCameraSmoothing(); R.snapCameraToActive();
    }, node);
    // Record the scene on every drawn frame, starting BEFORE `fx` is played (in
    // the same call), so nothing short is missed between two round trips.
    // Counted in FRAMES, not seconds: software GL draws one or two frames a
    // second and the game clock steps at most 0.1 s a frame, so `n` frames is
    // at least n / 10 seconds of game time however slow the machine is.
    const sample = (n, fx) => page.evaluate(async ({ n, fx }) => {
        const R = await import('/src/engine/Renderer.js');
        const I = R.isles(), F = R.landmarkFlags(), sc = R.getScene();
        const out = [], t0 = performance.now();
        const FX = fx ? await import('/src/engine/Fx.js') : null;
        await new Promise(res => {
            let started = false;
            const frame = () => {
                if (FX && !started) { started = true; FX.play(fx.name, fx.args); }
                const q = I.qaInfo();
                out.push({ t: Math.round(performance.now() - t0), chest: q.chest, y: q.chestY, anim: q.chestAnim, foam: q.foamShown, level: +q.level.toFixed(2),
                           crabs: q.crabs, flags: F.qaInfo().map(f => [f.node, f.seat, f.ringScale, f.pulsing, +f.y]), kids: sc.children.length });
                if (out.length >= n || performance.now() - t0 > 120000) { res(); return; }
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
        });
        return out;
    }, { n, fx: fx || null });
    const play = (name, a, n) => sample(n, { name, args: a });
    const info = () => page.evaluate(async () => (await import('/src/engine/Renderer.js')).isles().qaInfo());
    const Fx = (name, a) => page.evaluate(async ({ name, a }) => (await import('/src/engine/Fx.js')).play(name, a), { name, a });

    const base = await info();
    // ---- d (first): the tide goes out, foam over the sandbars ----
    await aim('palm_2');
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.tideTreasure = null; });
    await Fx('isles', { tide: 'high', animate: false, treasure: null });
    await sleep(300);
    const kids0 = (await sample(1))[0].kids;
    let s = await play('isles', { tide: 'low', animate: true, treasure: 'sb_palm_1' }, 45);
    const foamMax = Math.max(...s.map(x => x.foam));
    // Software GL draws a few frames a second and the game clock steps at most
    // 0.1 s a frame, so let the water settle before judging "after".
    let last = s[s.length - 1];
    for (let k = 0; k < 12 && (last.foam || last.anim || Math.abs(last.level - base.low) > 0.02); k++) { const m = await sample(10); last = m[m.length - 1]; }
    ok('d the tide going out runs foam over the sandbars while the water moves', foamMax >= Math.min(8, base.sandbars), `max ${foamMax} rings for ${base.sandbars} sandbars`);
    ok('d the foam is all gone once the water has settled, at the low mark', last.foam === 0 && Math.abs(last.level - base.low) < 0.02, JSON.stringify(last));
    ok('d the crabs are out at low tide', last.crabs);
    // ---- a. the chest washes up ----
    const rise = s.filter(x => x.anim === 'rise');
    const firstSeen = s.find(x => x.chest);
    ok('a the chest rises out of the sand (not popping in)', rise.length > 3 && !!firstSeen && firstSeen.y < base.sandbarTop - 0.3, firstSeen ? `first seen at y ${firstSeen.y}, sand ${base.sandbarTop}` : 'never seen');
    ok('a ...after the water has gone down past it', !!firstSeen && firstSeen.level < base.sandbarTop, firstSeen ? `water ${firstSeen.level} when it appears` : '');
    ok('a it ends resting on the sand', last.chest && Math.abs(last.y - base.sandbarTop) < 0.05 && !last.anim, JSON.stringify(last));
    await shot(page, 'chest-up');

    // ---- b. a player opens it ----
    s = await play('isles', { treasure: null, treasureHow: 'claim' }, 22);
    const hop = Math.max(...s.map(x => x.y || -9));
    ok('b opening it: it hops, spins and is gone over ~1 s, not in one frame', s.filter(x => x.anim === 'claim').length >= 4 && hop > base.sandbarTop + 0.5 && !s[s.length - 1].chest,
        `${s.filter(x => x.anim === 'claim').length} frames, top ${hop}`);

    // ---- c. the tide takes it ----
    await Fx('isles', { treasure: 'sb_palm_1', animate: false });
    await sleep(200);
    await aim('sb_palm_0');
    s = await play('isles', { tide: 'high', animate: true, treasure: null }, 36);
    for (let k = 0; k < 10 && s[s.length - 1].chest; k++) s = s.concat(await sample(10));
    const sink = s.filter(x => x.anim === 'sink');
    ok('c the rising tide rolls the chest under (not vanishing)', sink.length >= 4 && Math.min(...sink.map(x => x.y)) < base.sandbarTop - 0.5 && !s[s.length - 1].chest,
        `${sink.length} frames, lowest ${sink.length ? Math.min(...sink.map(x => x.y)) : '-'}`);
    await sleep(1200);
    s = await sample(6);
    ok('d the crabs dig in at high tide', !s[s.length - 1].crabs);

    // ---- e. a toll: coins to the owner's flag ----
    await aim('palm_4');
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        state.landmarks.palm_5 = 0; R.landmarkFlag('palm_5', 0, false);
        const p = state.players[1]; p.pos = 'palm_5'; R.placeToken(p, 'palm_5');
    });
    await sleep(400);
    const before = (await sample(1))[0].kids;
    s = await play('landmarkCoins', { node: 'palm_5', seat: 1, owner: 0, amount: 3 }, 26);
    ok('e a toll: coins fly (props on the board while it plays)', s.some(x => x.kids > before), `${before} -> max ${Math.max(...s.map(x => x.kids))}`);
    ok('e the owner\'s flag flashes as the coins land', s.some(x => x.flags.some(f => f[0] === 'palm_5' && f[3])));
    await sample(15);
    ok('e every coin is cleared away after', (await sample(1))[0].kids === before, `${before} -> ${(await sample(1))[0].kids}`);

    // ---- f. a new owner ----
    s = await play('landmarkFlag', { node: 'palm_5', seat: 1 }, 30);
    for (let k = 0; k < 8 && s[s.length - 1].flags.some(f => f[0] === 'palm_5' && (f[2] < 1 || f[4] < 5.6)); k++) s = s.concat(await sample(10));
    const pf = s.map(x => x.flags.find(f => f[0] === 'palm_5'));
    const lowered = pf.some(f => f && f[4] < 2), grown = pf.some(f => f && f[1] === 1 && f[2] < 0.8);
    const endF = pf[pf.length - 1];
    ok('f the old flag comes down, the new one goes up', lowered && endF[1] === 1 && endF[4] > 4, JSON.stringify(endF));
    ok('f the new owner\'s ring spreads out from the pole', grown && endF[2] === 1, JSON.stringify(pf.filter(f => f && f[1] === 1).slice(0, 4)));
    await shot(page, 'new-owner');
    // Pictures mid-effect (the checks above are the evidence; these are to look at).
    await Fx('landmarkCoins', { node: 'palm_5', seat: 2, owner: 1, amount: 6 }); await sleep(250); await shot(page, 'toll-coins');

    // ---- g. collisions ----
    const g = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const I = R.isles(), F = R.landmarkFlags();
        const out = { poles: [], chests: [] };
        for (const f of F.qaInfo()) {
            const d = Math.min(...state.players.map(p => { const r = R.tokenRestPos(p, f.node).pos; return Math.hypot(r.x - f.pole[0], r.z - f.pole[1]); }));
            out.poles.push([f.node, +d.toFixed(2)]);
        }
        const sb = Object.keys(window.CITY_GRAPH_REF).filter(id => id.startsWith('sb_'));
        for (const id of sb) {
            I.showTreasure(id, 'snap');
            const c = I.qaInfo().chestXZ;
            const d = Math.min(...state.players.map(p => { const r = R.tokenRestPos(p, id).pos; return Math.hypot(r.x - c[0], r.z - c[1]); }));
            out.chests.push([id, +d.toFixed(2)]);
        }
        I.showTreasure(null, 'snap');
        return out;
    });
    ok('g no flagpole stands where a token stands on its landmark (4 seats, >= 1.0 apart)', g.poles.length === 4 && g.poles.every(([, d]) => d >= 1.0), JSON.stringify(g.poles));
    ok('g the chest never sits where a token stands on its sandbar (4 seats, >= 1.0 apart)', g.chests.length >= 8 && g.chests.every(([, d]) => d >= 1.0), JSON.stringify(g.chests.filter(([, d]) => d < 1.2)));

    // ---- h. Reduce Motion ----
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', true));
    await Fx('isles', { tide: 'low', animate: true, treasure: 'sb_reef_1' });
    s = await sample(5);
    ok('h Reduce Motion: the tide and the chest snap, no foam', s.every(x => x.foam === 0) && s[0].chest && !s.some(x => x.anim) && Math.abs(s[0].level - base.low) < 0.02, JSON.stringify(s[0]));
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', false));

    ok('i no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    ok('i nothing left behind on the board', (await sample(1))[0].kids <= kids0 + 0, `${kids0} -> ${(await sample(1))[0].kids}`);
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`ISLESFX ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
