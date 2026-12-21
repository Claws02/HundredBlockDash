// ============================================================
// ISLESSCENE — the look of Tidal Isles (src/engine/IslesScene.js).
//   The scene is built: the lagoon is one water mesh.
//   The tide: low and high move the water, and the sandbar tiles read dry at
//   low tide and under water at high tide, while the island road stays dry.
//   The day: sunrise, midday, sunset, night (pictures of each).
//   The boat ride from Lantern Rock to a dock lands the token on the dock.
//   Battery saver holds the water and the life still.
//   Frame rate under software GL (reported, not judged).
// Drives IslesScene's API directly; does not depend on the game's tide rules.
// usage: node islesscene.js     (writes qa/shot-islesscene-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
// The pictures are of the board: the HUD is hidden for them, except the first.
const shot = async (page, name, hud) => {
    await page.evaluate(h => { const u = document.getElementById('ui-layer'); if (u) u.style.visibility = h ? '' : 'hidden'; }, !!hud);
    await page.screenshot({ path: path.join(__dirname, `shot-islesscene-${name}.png`) });
    await page.evaluate(() => { const u = document.getElementById('ui-layer'); if (u) u.style.visibility = ''; });
};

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
        await page.waitForTimeout(600);
    }
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    const sel = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.selectedMap).catch(() => '');
    ok('a four-seat Tidal Isles match reaches P1\'s first roll', st === 'READY' && sel === 'tidal_isles', `${st} ${sel}`);
    if (st !== 'READY') await shot(page, 'noboot');

    const info = () => page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const I = R.isles();
        const sc = R.getScene();
        const water = sc && sc.getObjectByName('isles-water');
        const tiles = R.getTileMeshes().filter(m => m.userData && typeof m.userData.nodeId === 'string');
        const ys = pre => tiles.filter(m => m.userData.nodeId.startsWith(pre)).map(m => +m.position.y.toFixed(3));
        return {
            api: !!I, q: I && I.qaInfo(), water: !!water, waterLevel: water ? water.material.uniforms.uLevel.value : null,
            env: !!(sc && sc.getObjectByName('cityEnv')), sb: ys('sb_'), isle: ys('palm_').concat(ys('br_')),
            draws: (() => { let n = 0; sc.getObjectByName('cityEnv').traverse(o => { if (o.isMesh && o.visible) n++; }); return n; })(),
        };
    });
    let s = await info();
    ok('the Tidal Isles scene is built (Renderer.isles())', s.api && s.q && s.q.built, JSON.stringify(s.q));
    ok('the lagoon is one water mesh in the scene', s.water && s.env, `draw calls in the scene group: ${s.draws}`);
    ok('the sandbar tiles sit lower than the island road', s.sb.length === 12 && s.sb.every(y => y < -0.5) && s.isle.every(y => y === 0), JSON.stringify({ sb: s.sb.slice(0, 3), isle: s.isle.slice(0, 3) }));

    // ---- The tide ----
    const TILE_HALF = 0.2;
    await page.evaluate(async () => (await import('/src/engine/Renderer.js')).isles().setTide('low', false));
    const lo = await info();
    await page.evaluate(async () => (await import('/src/engine/Renderer.js')).isles().setTide('high', false));
    const hi = await info();
    ok('low tide: the water drops', lo.waterLevel === lo.q.low && lo.q.tide === 'low', JSON.stringify([lo.waterLevel, lo.q.tide]));
    ok('high tide: the water rises', hi.waterLevel === hi.q.high && hi.waterLevel > lo.waterLevel + 0.8, JSON.stringify([hi.waterLevel, lo.waterLevel]));
    ok('low tide: every sandbar tile is out of the water', lo.sb.every(y => y - TILE_HALF > lo.waterLevel + 0.3), `bottoms ${lo.sb.map(y => (y - TILE_HALF).toFixed(2))[0]} vs water ${lo.waterLevel}`);
    ok('high tide: every sandbar tile is under the water', hi.sb.every(y => y + TILE_HALF < hi.waterLevel - 0.2), `tops ${(hi.sb[0] + TILE_HALF).toFixed(2)} vs water ${hi.waterLevel}`);
    ok('high tide: the island road and bridges stay dry', hi.isle.every(y => y - TILE_HALF > hi.waterLevel), `${hi.isle[0] - TILE_HALF} vs ${hi.waterLevel}`);
    ok('low tide: crabs out on the sandbars, none at high tide', lo.q.crabs && !hi.q.crabs, JSON.stringify([lo.q.crabs, hi.q.crabs]));
    // An animated turn of the tide gets there in about two seconds.
    const turn = await page.evaluate(async () => {
        const I = (await import('/src/engine/Renderer.js')).isles();
        I.setTide('low', true);
        // Measured in steps, not seconds: software GL runs a few frames a second.
        const a = I.tideLevelY(); let b = a;
        for (let i = 0; i < 100 && b === a; i++) await new Promise(r => setTimeout(r, 50));
        b = I.tideLevelY();
        for (let i = 0; i < 160 && I.tideLevelY() !== I.qaInfo().low; i++) await new Promise(r => setTimeout(r, 100));
        return [a, b, I.tideLevelY()];
    });
    ok('an animated tide moves smoothly and arrives', turn[1] < turn[0] && turn[1] > turn[2] && Math.abs(turn[2] - lo.q.low) < 1e-6, JSON.stringify(turn));

    // ---- Cameras for the pictures ----
    const place = (node, toward) => page.evaluate(async ({ node, toward }) => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const p = state.players[state.activePlayer];
        p.pos = node; R.placeToken(p, node);
        if (toward) R.aimAlongRoad(node, toward);
        state.cameraState = 'FOLLOW';
        R.snapCameraToActive && R.snapCameraToActive();
        await new Promise(r => setTimeout(r, 1800));
        return { y: +p.mesh.position.y.toFixed(3) };
    }, { node, toward });
    const mapView = () => page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        R.setMapOverview(0.04);
        state.cameraState = 'MAP';
        await new Promise(r => setTimeout(r, 2500));
    });
    const phase = (f, tide) => page.evaluate(async ({ f, tide }) => {
        const I = (await import('/src/engine/Renderer.js')).isles();
        I.setTide(tide, false); I.setDayPhase(f, false);
        await new Promise(r => setTimeout(r, 700));
        return { day: I.dayPhase(), sky: document.getElementById('bg-gradient').style.background.slice(0, 60), stars: document.getElementById('bg-canvas')?.style.opacity };
    }, { f, tide });

    const sb = await place('sb_palm_0', 'sb_palm_1');
    ok('a token on a sandbar stands on the low tile', sb.y < 0, JSON.stringify(sb));
    for (const [f, name] of [[0, 'sunrise'], [0.5, 'midday'], [0.85, 'sunset'], [1, 'night']]) {
        const d = await phase(f, f === 0.85 ? 'high' : 'low');
        if (f === 0) ok('the day phase sets the sky', d.day === 0 && /gradient/.test(d.sky), JSON.stringify(d));
        if (f === 1) ok('night: the stars come out', +d.stars > 0.9, JSON.stringify(d));
        await shot(page, `sandbar-${name}`, f === 0.5);
    }
    await phase(0.3, 'high');
    await place('sb_palm_0', 'sb_palm_1');
    await shot(page, 'sandbar-hightide');
    await place('wreck_1', 'wreck_2');
    await shot(page, 'road-wreck');
    await place('peak_4', 'peak_5');
    await shot(page, 'road-peak');
    await place('br_a_0', 'br_a_1');
    await shot(page, 'bridge');
    await mapView();
    await shot(page, 'map-hightide');
    await phase(0.3, 'low');
    await page.waitForTimeout(300);
    await shot(page, 'map-lowtide');
    await phase(0.85, 'low');
    await shot(page, 'map-sunset');
    await phase(1, 'high');
    await shot(page, 'map-night');
    await phase(0.3, 'low');

    // ---- The treasure ----
    const chest = await page.evaluate(async () => { const I = (await import('/src/engine/Renderer.js')).isles(); I.showTreasure('sb_reef_1'); const a = I.qaInfo().chest; return a; });
    ok('the treasure chest shows on a sandbar', chest);
    await place('sb_reef_0', 'sb_reef_1');
    await shot(page, 'treasure');
    await page.evaluate(async () => (await import('/src/engine/Renderer.js')).isles().showTreasure(null));

    // ---- The boat ride ----
    await place('rock', 'jn_boat');
    const ride = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const p = state.players[state.activePlayer];
        let doneAt = 0; const t0 = performance.now();
        R.boatRide(p, 'reef_3', () => { doneAt = performance.now() - t0; });
        // The furthest out into the lagoon the token gets before the dock.
        let far = 0, shot = false;
        for (let i = 0; i < 200 && !doneAt; i++) {
            await new Promise(r => setTimeout(r, 50));
            const d = Math.hypot(p.mesh.position.x, p.mesh.position.z);
            if (d < 46) far = Math.max(far, d);
            if (!shot && d > 24) { shot = true; window.__islesRideMid = true; }
        }
        return { far: +far.toFixed(1), doneAt: Math.round(doneAt) };
    });
    const landed = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const p = state.players[state.activePlayer];
        const want = R.tokenRestPos(p, 'reef_3').pos;
        return { d: +p.mesh.position.distanceTo(want).toFixed(3) };
    });
    ok('the boat carries the token across the lagoon', ride.far > 30 && ride.doneAt > 0, JSON.stringify(ride));
    // A picture mid-ride: start another and catch it halfway.
    await place('rock', 'jn_boat');
    await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const p = state.players[state.activePlayer];
        let done = false; R.boatRide(p, 'wreck_3', () => { done = true; });
        for (let i = 0; i < 200 && !done && Math.hypot(p.mesh.position.x, p.mesh.position.z) < 26; i++) await new Promise(r => setTimeout(r, 30));
    });
    await shot(page, 'boatride');
    await page.waitForTimeout(4000);
    ok('the boat ride lands the token on the dock space', landed.d < 0.05, JSON.stringify(landed));

    // ---- Frame rate (reported) ----
    await place('palm_4', 'palm_5');
    const fps = await page.evaluate(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(+(n / ((performance.now() - t0) / 1000)).toFixed(1)); }; requestAnimationFrame(f); }));
    console.log(`INFO frame rate in play under software GL: ${fps} fps (${s.draws} draw calls in the scene group)`);
    ok('the scene renders frames', fps > 0.5, `${fps} fps`);

    // ---- Battery saver: the water and the life hold still ----
    const still = await page.evaluate(async () => {
        const I = (await import('/src/engine/Renderer.js')).isles();
        const S = await import('/src/core/Settings.js');
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const a0 = I.qaInfo().time; await wait(800); const a1 = I.qaInfo().time;
        S.set('batterySaver', true); await wait(300);
        const b0 = I.qaInfo().time; await wait(900); const b1 = I.qaInfo().time;
        S.set('batterySaver', false); await wait(300);
        const c0 = I.qaInfo().time; await wait(800); const c1 = I.qaInfo().time;
        S.set('reduceMotion', true); await wait(300);
        const d0 = I.qaInfo().time; await wait(800); const d1 = I.qaInfo().time;
        S.set('reduceMotion', false);
        return { live: a1 > a0, battery: b1 === b0, back: c1 > c0, reduce: d1 === d0 };
    });
    ok('the water and the life move in play', still.live, JSON.stringify(still));
    ok('Battery saver holds the water and the life still', still.battery, JSON.stringify(still));
    ok('they move again when it is switched off', still.back, JSON.stringify(still));
    ok('Reduce Motion holds them still too', still.reduce, JSON.stringify(still));

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`ISLESSCENE ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
