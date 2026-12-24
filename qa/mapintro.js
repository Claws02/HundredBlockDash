// ============================================================
// MAPINTRO — every new match opens with a captioned tour of the board.
//   A City Circuit match plays the whole tour (start, gold, shop, junction and
//   its roads, gate, buddies, how to win), each caption held until a tap
//   (Dec 21: no timer; qa/flowholds.js and qa/pacepass.js time the wait and
//   the tap), then the first turn.
//   SKIP (>= 44 px, on screen) on a Hundred Block Dash match goes straight to
//   the first turn: no story card.
//   Resuming that saved match does NOT replay the tour.
//   Reduce Motion: hard cuts between stops, no camera flights.
// usage: node mapintro.js     (writes qa/shot-mapintro-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-mapintro-${name}.png`) });


(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // Clear storage once per session only, so the resume check can find the save.
    await page.addInitScript(() => {
        try {
            if (!sessionStorage.getItem('qa_mapintro')) {
                localStorage.clear();
                localStorage.setItem('hbd_seen_howto', 'true');
                localStorage.setItem('hbd_seen_city_briefing', 'true');
                sessionStorage.setItem('qa_mapintro', '1');
            }
        } catch (e) {}
    });
    const boot = async () => {
        await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
        await page.addScriptTag({ content: AGENT });
        await page.evaluate(() => window.__QA.bind());
    };
    const tourUp = () => page.evaluate(() => { const el = document.getElementById('map-tour'); return !!el && getComputedStyle(el).display !== 'none'; }).catch(() => false);
    const caption = () => page.evaluate(() => {
        const el = document.getElementById('map-tour');
        if (!el || getComputedStyle(el).display === 'none') return null;
        return { title: el.querySelector('.mt-title').textContent, line: el.querySelector('.mt-line').textContent,
                 out: el.querySelector('.mt-cap').classList.contains('mt-out') };
    }).catch(() => null);
    const gs = () => page.evaluate(() => window.__QA.snapshot().gameState).catch(() => '');
    const waitTour = async (ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await tourUp()) return true; await page.waitForTimeout(150); } return false; };

    // Watch a whole tour: every caption, in order, with a picture of the ones asked for.
    const watchTour = async (pics, calm) => {
        const seen = [];
        const t0 = Date.now();
        let cams = 0, lastCam = null;
        // Software GL on CI draws a few frames a second, and the tour's clock
        // (like every animation's) caps a frame at 0.1 s, so wall time runs long.
        while (Date.now() - t0 < 300000) {
            const c = await caption();
            if (!c) break;
            if (!c.out && (!seen.length || seen[seen.length - 1].title !== c.title)) {
                // Software GL runs a few frames a second, so hold the tour still
                // a third of the way into the stop (rings faded in) while it is
                // measured and pictured, then let it go on.
                await page.evaluate(async () => {
                    const R = await import('/src/engine/Renderer.js');
                    for (let k = 0; k < 80; k++) {
                        const a = R.getActiveAnims().find(x => x.isTour);
                        if (!a || (a.isTourHold && (a.t || 0) >= 1.2)) break;
                        await new Promise(r => setTimeout(r, 40));
                    }
                    R.setGamePaused(true);
                });
                // Is what the caption names actually in the shot? (The overview
                // is checked against the start space.)
                const vis = await page.evaluate(async () => {
                    const R = await import('/src/engine/Renderer.js');
                    const MT = await import('/src/engine/MapTour.js');
                    const AM = await import('/src/config/ActiveMap.js');
                    const st = MT.currentStop();
                    if (!st) return null;
                    const tapOnly = MT.progress() ? MT.progress().tapOnly : false;
                    const node = st[1] == null ? AM.startPos() : st[1];
                    const cam = R.getCamera(); cam.updateMatrixWorld(); // frames are slow here: the last render may predate the cut
                    const ids = st[0] === 'junction' ? [node, ...MT.junctionRoads(node)] : [node];
                    const vs = ids.map(id => R.getPos(id).clone().project(cam));
                    const v = vs[0];
                    return { kind: st[0], node, tapOnly, x: +v.x.toFixed(2), y: +v.y.toFixed(2), roads: vs.length - 1,
                             in: vs.every(p => Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1) };
                });
                seen.push({ title: c.title, line: c.line, at: Date.now() - t0, vis });
                const want = pics.find(p => p.match.test(c.title) && !p.done);
                if (want) { want.done = true; await page.waitForTimeout(400); await shot(page, want.name); }
                await page.evaluate(async () => (await import('/src/engine/Renderer.js')).setGamePaused(false));
                // Measured and pictured: move on, as a tap would. Each stop
                // waits for a tap now; qa/flowholds.js checks the wait.
                await page.evaluate(async () => (await import('/src/engine/MapTour.js')).nextStop());
            }
            if (calm) {
                const cp = await page.evaluate(async () => { const c = (await import('/src/engine/Renderer.js')).getCamera(); return c ? [c.position.x, c.position.y, c.position.z].map(v => +v.toFixed(2)).join(',') : ''; });
                if (cp !== lastCam) { cams++; lastCam = cp; }
            }
            await page.waitForTimeout(calm ? 60 : 120);
        }
        return { seen, wall: (Date.now() - t0) / 1000, cams };
    };

    // ── 1. City Circuit: the whole tour, then the first turn ───────────────
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await boot();
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'city_circuit', players: 2, keepTour: true }));
    ok('1 a new City Circuit match opens with the map tour', await waitTour());
    const city = await watchTour([
        { match: /City Circuit/i, name: 'overview' },
        { match: /JUNCTION/, name: 'junction' },
        { match: /SHOP|HQ/, name: 'shop' },
        { match: /GATE/, name: 'gate' },
    ]);
    const titles = city.seen.map(s => s.title);
    ok('1 the tour visits the start, a shop, a junction, the gate and the finish',
        ['START', 'ITEM SHOP', 'JUNCTION', 'THE GATE', 'BUDDIES', 'HOW TO WIN'].every(t => titles.includes(t)), titles.join(' > '));
    const jn = city.seen.find(s => s.title === 'JUNCTION');
    ok('1 the junction names both of its roads', !!jn && /Pick your road: .+ or .+\./.test(jn.line), jn && jn.line);
    ok('1 every stop has a caption line', city.seen.every(s => s.line.length > 4), JSON.stringify(city.seen.map(s => s.line)));
    const off = city.seen.filter(s => !s.vis || !s.vis.in);
    ok('1 every stop puts its space in the shot (a junction: both roads too)', off.length === 0, JSON.stringify(off.map(s => s.vis)));
    ok('1 every stop waits for a tap (no timer)', city.seen.length >= 6 && city.seen.every(s => s.vis && s.vis.tapOnly), JSON.stringify(city.seen.map(s => s.vis && s.vis.tapOnly)));
    // The harness's own briefing dismisser gives up after 90 s, and a slow CI
    // tour can outlast it, so the briefing is dismissed here too.
    let st = ''; { const t0 = Date.now(); while (Date.now() - t0 < 30000) {
        await page.evaluate(() => { const b = document.getElementById('btn-cb-start'); if (b && b.offsetParent) b.click(); }).catch(() => {});
        st = await gs(); if (st === 'PRE_ROLL' || st === 'ROLLING' || st === 'MOVING') break; await page.waitForTimeout(300); } }
    ok('1 after the tour the first turn starts', ['PRE_ROLL', 'ROLLING', 'MOVING'].includes(st), st);
    ok('1 the camera follows again after the tour', await page.evaluate(async () => (await import('/src/core/GameState.js')).state.cameraState) === 'FOLLOW');

    // ── 2. Hundred Block Dash: SKIP goes straight to the first turn ─────────
    await page.reload({ waitUntil: 'domcontentloaded' });
    await boot();
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 2, keepTour: true }));
    ok('2 a new Hundred Block Dash match opens with the map tour', await waitTour());
    // The opening stop: a three-quarter shot down the first stretch, not the
    // whole ribbon from straight above (Dec 24). Picture it once the camera is there.
    await page.waitForTimeout(3500);
    await shot(page, 'hbd-board');
    const openCam = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const c = R.getCamera(), a = R.getPos(0);
        return { y: +(c.position.y - a.y).toFixed(1), d: +Math.hypot(c.position.x - a.x, c.position.z - a.z).toFixed(1) };
    });
    ok('2 the race board opens on a three-quarter shot behind the start, not from straight above', openCam.y < 45 && openCam.d > 12, JSON.stringify(openCam));
    // Tap on to the START stop (stops wait for a tap now), and picture it.
    { let tapped = false; const t0 = Date.now(); while (Date.now() - t0 < 15000) { const c = await caption();
        if (c && !c.out && c.title === 'START') break;
        if (c && !c.out && !tapped) { await page.waitForTimeout(600); await page.touchscreen.tap(195, 330); tapped = true; }
        await page.waitForTimeout(120); } }
    await page.waitForTimeout(500);
    await shot(page, 'hbd-start');
    const hbdCap = await caption();
    const btn = await page.evaluate(() => { const b = document.getElementById('btn-map-tour-skip'); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, x: r.x, y: r.y, r: r.right, b: r.bottom, vw: innerWidth, vh: innerHeight, text: b.textContent }; });
    ok('2 SKIP is at least 44 px and fully on screen', btn.w >= 44 && btn.h >= 44 && btn.x >= 0 && btn.y >= 0 && btn.r <= btn.vw && btn.b <= btn.vh, JSON.stringify(btn));
    await page.tap('#btn-map-tour-skip');
    let st2 = '', gone = false, story = false;
    { const t0 = Date.now(); while (Date.now() - t0 < 8000) {
        gone = !(await tourUp()); st2 = await gs();
        story = await page.evaluate(() => { const o = document.getElementById('hbd-story-overlay'); return !!o && getComputedStyle(o).display !== 'none' && o.childElementCount > 0; });
        if (gone && st2 && st2 !== 'INIT') break; await page.waitForTimeout(150); } }
    ok('2 SKIP ends the tour', gone, hbdCap && hbdCap.title);
    ok('2 SKIP goes straight to the first turn (no story card)', st2 && st2 !== 'INIT' && !story, `${st2} story=${story}`);
    await page.waitForTimeout(1500);
    await shot(page, 'hbd-first-turn');

    // ── 3. Resume does not replay it ────────────────────────────────────────
    const saved = await page.evaluate(() => !!localStorage.getItem('hbd_saved_match'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await boot();
    let resumed = false;
    { const t0 = Date.now(); while (Date.now() - t0 < 15000) {
        resumed = await page.evaluate(() => { const b = document.getElementById('btn-resume'); if (b && b.offsetParent) { b.click(); return true; } return false; });
        if (resumed) break; await page.waitForTimeout(300); } }
    ok('3 the skipped match was saved and RESUME is offered', resumed, `saved=${saved}`);
    let replayed = false, st3 = '';
    { const t0 = Date.now(); while (Date.now() - t0 < 9000) { if (await tourUp()) replayed = true; st3 = await gs(); await page.waitForTimeout(150); } }
    ok('3 a resumed match does not replay the tour', resumed && !replayed, `state ${st3}`);

    // ── 4. Reduce Motion: cuts, not flights ─────────────────────────────────
    await page.evaluate(() => { localStorage.removeItem('hbd_saved_match'); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await boot();
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', true));
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'city_circuit', players: 2, keepTour: true }));
    ok('4 Reduce Motion still plays the tour', await waitTour());
    const calm = await watchTour([], true);
    ok('4 Reduce Motion cuts between stops (one camera move per stop)', calm.seen.length >= 5 && calm.cams <= calm.seen.length + 2, `${calm.cams} camera positions for ${calm.seen.length} stops`);
    ok('4 Reduce Motion stops wait for a tap too', calm.seen.every(s => s.vis && s.vis.tapOnly), JSON.stringify(calm.seen.map(s => s.vis && s.vis.tapOnly)));

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`MAPINTRO ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
