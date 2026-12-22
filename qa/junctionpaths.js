// ============================================================
// JUNCTION PATHS — every road out of a fork is painted, marked and findable.
//   On City Circuit and Star Territory, a real roll that reaches a fork:
//   1. Every road carries a trail on the board (its own colour AND its own
//      chevron pattern, 1/2/3 marks), an arrow on the board with the same
//      pattern mark, and a chip on screen over where it lands (Dec 21: the
//      clean fork UI, ui/ForkChoice.js).
//   2. The trails flow in play, and hold still under Reduce Motion, under
//      Battery saver and while the match is paused (one shared time uniform).
//   3. In the map view the labels stay up; dragging the map away and pressing
//      RECENTRE brings the player and the fork back on screen.
//   4. A real tap on an arrow, then GO, takes that road: the token walks down
//      it and the trails and chips are gone.
//   5. A second fork reuses the same pooled trail meshes (nothing new built).
// Writes qa/shot-junctionpaths-*.png.
// usage: node junctionpaths.js
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-junctionpaths-${name}.png`) });

async function boot(browser, map) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    // Star Territory is shelved for v1 (archived: its card is hidden from map
    // select) but still registered; show its card for this page only.
    await page.evaluate(async m => {
        const { MAP_REGISTRY } = await import('/src/config/MapRegistry.js');
        const e = MAP_REGISTRY.find(x => x.id === m); if (e) e.archived = false;
    }, map);
    await page.evaluate(m => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, rounds: 6 }), map);
    let st = '';
    for (let i = 0; i < 400; i++) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start']) { const x = document.getElementById(id); if (x && x.offsetParent) x.click(); }
            const m = document.querySelector('#modal-overlay button'); if (m && m.offsetParent) m.click();
            const { state } = await import('/src/core/GameState.js');
            if (state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot) return 'READY';
            if (state.gameState !== 'PRE_ROLL' && state.gameState !== 'INIT') window.__QA.step();
            return state.gameState;
        }).catch(() => '');
        if (st === 'READY') break;
        await page.waitForTimeout(600);
    }
    // The agent would answer the fork itself: from here on the probe plays.
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    const sel = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.selectedMap).catch(() => '');
    return { page, errors, ready: st === 'READY' && sel === map };
}

// Stand P1 on the space before fork `j` and roll `steps` for real: the fork
// opens exactly as a turn opens it, with the controller waiting on the choice.
async function reachFork(page, j, steps) {
    return page.evaluate(async ([j, steps]) => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        const A = await import('/src/config/ActiveMap.js');
        const GC = await import('/src/core/GameController.js');
        const G = A.graph();
        const from = Object.keys(G).find(id => (G[id].next || []).includes(j) && !A.isJunction(id));
        if (!from) return { err: 'no space leads into ' + j };
        const p = state.players[0];
        state.activePlayer = 0; p.isBot = false; p.pos = from; p.mesh.position.copy(R.getPos(from));
        R.snapCameraToActive && R.snapCameraToActive();
        GC.moveThroughGraph(p, steps);
        for (let i = 0; i < 40 && !document.body.classList.contains('junction-open'); i++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 2200));      // the camera settles
        return { from, open: document.body.classList.contains('junction-open'), roads: A.branches()[j].length };
    }, [j, steps]);
}

const read = page => page.evaluate(async () => {
    const R = await import('/src/engine/Renderer.js');
    const JG = await import('/src/ui/JunctionGuide.js');
    const { state } = await import('/src/core/GameState.js');
    return {
        trails: R.junctionTrailInfo(), labels: JG.describe(), cam: state.cameraState, W: innerWidth, H: innerHeight,
        cards: [...document.querySelectorAll('#junction-arrows .j-arrow')].map(b => {
            const r = b.getBoundingClientRect();
            return { node: b.dataset.node, mark: (b.querySelector('.j-mark') || {}).textContent || '', x: (r.left + r.right) / 2 | 0, y: (r.top + r.bottom) / 2 | 0, w: r.width | 0 };
        }),
    };
});

const timeAfter = (page, ms) => page.evaluate(async ms => {
    const R = await import('/src/engine/Renderer.js');
    const t0 = (R.junctionTrailInfo()[0] || {}).time;
    await new Promise(r => setTimeout(r, ms));
    return [t0, (R.junctionTrailInfo()[0] || {}).time];
}, ms);

async function checkFork(page, map, j, tag, opts) {
    const f = await reachFork(page, j, 5);
    if (!f.open) { ok(`${map} ${j}: a real roll reaches the fork and it opens`, false, JSON.stringify(f)); return; }
    ok(`${map} ${j}: a real roll reaches the fork and it opens`, true, `from ${f.from}, ${f.roads} roads`);
    let s = await read(page);
    await shot(page, `${tag}-play`);
    const T = s.trails, L = s.labels;
    ok(`${map} ${j}: a trail on the board for every road`, T.length === f.roads && T.every(t => t.visible && t.segs > 4), JSON.stringify(T.map(t => [t.nodeId, t.segs])));
    ok(`${map} ${j}: every trail has its own colour`, new Set(T.map(t => t.color)).size === T.length, JSON.stringify(T.map(t => t.color.toString(16))));
    ok(`${map} ${j}: every trail has its own chevron pattern (not colour alone)`, new Set(T.map(t => t.chevrons)).size === T.length, JSON.stringify(T.map(t => t.chevrons)));
    ok(`${map} ${j}: a landing chip for every road, on screen`, L.length === f.roads && L.every(l => l.shown && l.x > 0 && l.x < s.W && l.y > 0 && l.y < s.H), JSON.stringify(L.map(l => [l.text, l.x, l.y])));
    ok(`${map} ${j}: an arrow for every road on the board, on screen and >= 48 px`,
        s.cards.length === f.roads && s.cards.every(c => c.w >= 48 && c.x > 0 && c.x < s.W && c.y > 0 && c.y < s.H), JSON.stringify(s.cards.map(c => [c.node, c.x, c.y, c.w])));
    ok(`${map} ${j}: each arrow and chip carries the road's pattern mark`,
        s.cards.every((c, i) => c.mark === '›'.repeat(i + 1)) && L.every(l => { const i = s.cards.findIndex(c => c.node === l.nodeId); return i >= 0 && l.text.startsWith('›'.repeat(i + 1) + ' '); }),
        JSON.stringify([s.cards.map(c => c.mark), L.map(l => l.text)]));
    if (opts.ids) ok(`${map} ${j}: the second fork reuses the pooled trail meshes`, T.every((t, i) => i >= opts.ids.length || t.id === opts.ids[i]), JSON.stringify([opts.ids, T.map(t => t.id)]));

    if (opts.motion) {
        const [a, b] = await timeAfter(page, 600);
        ok(`${map} ${j}: the trails flow in play`, b > a, `${a} → ${b}`);
        await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', true));
        const [c, d] = await timeAfter(page, 600);
        await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', false));
        ok(`${map} ${j}: still under Reduce Motion`, c === d, `${c} → ${d}`);
        await page.evaluate(async () => (await import('/src/core/Settings.js')).set('batterySaver', true));
        await page.waitForTimeout(300);
        const [e, g] = await timeAfter(page, 600);
        await page.evaluate(async () => (await import('/src/core/Settings.js')).set('batterySaver', false));
        ok(`${map} ${j}: still under Battery saver`, e === g, `${e} → ${g}`);
        await page.evaluate(async () => (await import('/src/engine/Renderer.js')).setGamePaused(true));
        const [h, k] = await timeAfter(page, 600);
        await page.evaluate(async () => (await import('/src/engine/Renderer.js')).setGamePaused(false));
        ok(`${map} ${j}: still while the match is paused`, h === k, `${h} → ${k}`);
    }
    if (opts.lite) {
        // Put this fork away unanswered; the next roll replaces the waiting choice.
        await page.evaluate(async () => (await import('/src/ui/UIManager.js')).hideJunctionArrows());
        await page.waitForTimeout(300);
        const gone = await read(page);
        ok(`${map} ${j}: closing the fork takes trails and chips down`, gone.trails.length === 0 && gone.labels.length === 0, JSON.stringify([gone.trails.length, gone.labels.length]));
        return T.map(t => t.id);
    }

    // The map view: labels stay up, drag away, recentre.
    await page.evaluate(() => document.getElementById('btn-junction-map').click());
    await page.waitForTimeout(1800);
    s = await read(page);
    await shot(page, `${tag}-map`);
    ok(`${map} ${j}: the landing chips stay up in the map view`, s.cam === 'MAP' && s.labels.length === f.roads && s.labels.every(l => l.shown), JSON.stringify(s.labels.map(l => [l.x, l.y])));
    ok(`${map} ${j}: the trails widen for the map camera`, s.trails.every(t => t.wide > 1.5), JSON.stringify(s.trails.map(t => t.wide)));
    const look = () => page.evaluate(async () => { const R = await import('/src/engine/Renderer.js'); const l = R.mapCamera.targetLook; return [l.x, l.z, R.mapCamera.targetPos.y]; });
    const before = await look();
    // Real drags on the board, the same way each time.
    for (let i = 0; i < 4; i++) {
        await page.mouse.move(80, 200); await page.mouse.down();
        for (let k = 1; k <= 8; k++) await page.mouse.move(80 + k * 30, 200 + k * 25);
        await page.mouse.up();
        await page.waitForTimeout(150);
    }
    await page.waitForTimeout(1200);
    const panned = await look();
    const moved = Math.hypot(panned[0] - before[0], panned[1] - before[1]);
    ok(`${map} ${j}: dragging the map moves it away`, moved > 15, `${moved.toFixed(1)} units`);
    await shot(page, `${tag}-panned`);
    const btn = await page.evaluate(() => { const r = document.getElementById('btn-map-recenter').getBoundingClientRect(); return r.width ? [(r.left + r.right) / 2, (r.top + r.bottom) / 2] : null; });
    ok(`${map} ${j}: a RECENTRE button in the map view`, !!btn, JSON.stringify(btn));
    if (btn) await page.mouse.click(btn[0], btn[1]);
    // The map pans at the finger's own scale now (ui/MapGestures.js), so the
    // drags above take it further off and the flight back can take longer on
    // a slow runner: give it up to 5 s to arrive, checked every 0.5 s.
    let back = null;
    for (let w = 0; w < 10; w++) {
        await page.waitForTimeout(500);
        back = await page.evaluate(async j => {
            const R = await import('/src/engine/Renderer.js');
            const { state } = await import('/src/core/GameState.js');
            const panel = document.querySelector('#map-ui .map-panel').getBoundingClientRect();
            const on = p => p && p.x > 0 && p.x < innerWidth && p.y > 0 && p.y < panel.top;
            const jp = R.worldToScreen(R.getPos(j)), pp = R.worldToScreen(state.players[0].mesh.position);
            return { fork: on(jp), you: on(pp), jp, pp, panelTop: panel.top | 0, cam: state.cameraState };
        }, j);
        back.waited = (w + 1) * 0.5;
        if (back.fork && back.you && w >= 3) break;
    }
    await shot(page, `${tag}-recentred`);
    ok(`${map} ${j}: RECENTRE brings the player and the fork back on screen`, back.fork && back.you && back.cam === 'MAP', JSON.stringify(back));
    await page.evaluate(() => document.getElementById('btn-close-map').click());
    await page.waitForTimeout(900);

    // Take the right-hand road for real (tap its arrow, then GO) and watch
    // the token go that way.
    s = await read(page);
    const pick = s.cards[s.cards.length - 1];
    ok(`${map} ${j}: back from the map, still choosing`, s.cam === 'JUNCTION' && !!pick, s.cam);
    if (!pick) return;
    await page.touchscreen.tap(pick.x, pick.y);
    await page.waitForTimeout(600);
    const go = await page.evaluate(() => { const b = document.getElementById('btn-junction-go'); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; });
    ok(`${map} ${j}: a tap on an arrow previews the road and shows GO`, !!go, JSON.stringify(go));
    if (go) await page.touchscreen.tap(go[0], go[1]);
    const walk = await page.evaluate(async ([pick]) => {
        const { state } = await import('/src/core/GameState.js');
        const A = await import('/src/config/ActiveMap.js');
        const R = await import('/src/engine/Renderer.js');
        const G = A.graph();
        const road = new Set(); let cur = pick;
        for (let i = 0; i < 12 && cur && G[cur]; i++) { road.add(cur); cur = G[cur].next[0]; }
        let pos = null;
        for (let i = 0; i < 50; i++) { await new Promise(r => setTimeout(r, 200)); pos = state.players[0].pos; if (road.has(pos) && pos !== pick) break; }
        return { pos, onRoad: road.has(pos), trails: R.junctionTrailInfo().length, labels: document.querySelectorAll('#junction-trail-labels .jt-label').length };
    }, [pick.node]);
    await shot(page, `${tag}-walked`);
    ok(`${map} ${j}: a real tap on an arrow, then GO, walks the token down that road`, walk.onRoad, JSON.stringify(walk));
    ok(`${map} ${j}: trails and chips are gone once the road is chosen`, walk.trails === 0 && walk.labels === 0, JSON.stringify(walk));
}

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
    for (const map of ['city_circuit', 'star_territory']) {
        const { page, errors, ready } = await boot(browser, map);
        ok(`${map}: the match reaches P1's first roll`, ready);
        if (!ready) await shot(page, `${map}-noboot`);
        if (!ready) { await page.close(); continue; }
        const forks = await page.evaluate(async () => Object.keys((await import('/src/config/ActiveMap.js')).branches()));
        // Two forks per board: the first checks the look and the motion, and is
        // put away; the second is played through — map, recentre, a real pick —
        // and must reuse the first fork's pooled meshes.
        const tag = j => `${map === 'city_circuit' ? 'city' : 'star'}-${j}`;
        const ids = await checkFork(page, map, forks[0], tag(forks[0]), { motion: true, lite: true });
        if (forks[1]) await checkFork(page, map, forks[1], tag(forks[1]), { ids });
        ok(`${map}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
        await page.close();
    }
    console.log('PASS:'); pass.forEach(p => console.log('  ✓', p));
    console.log('FAIL:'); fail.length ? fail.forEach(p => console.log('  ✗', p)) : console.log('  (none)');
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
