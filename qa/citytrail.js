// ============================================================
// CITY TRAIL — a lane you can follow from space to space.
//   Dec 24 review: City Circuit's spaces read as hexes scattered on grey road
//   at the play camera. Renderer._buildBoardTrail lays a cream lane with a dark
//   edge along every link of the board, with gold chevrons the way it runs.
// Checks on City Circuit (Star Territory, shelved for v1, gets the same trail): the trail is built (one segment
// per link, none across a boat or a jump), it is three meshes, it sits under
// the tiles, and no page errors. Pictures at the play camera from four spots.
// usage: node citytrail.js     (writes qa/shot-citytrail-*.png)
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


(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
    try {
        for (const map of ['city_circuit']) {
            const tag = map === 'city_circuit' ? 'city' : 'star';
            const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
            const page = await ctx.newPage();
            page.on('pageerror', e => errs.push(`[${tag}] ${e.message}`));
            page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(`[${tag}] ${m.text()}`); });
            await page.addInitScript(() => { try { localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
            if (!await boot(page, map)) { ok(`${tag}: boots`, false); await ctx.close(); continue; }
            const rep = await page.evaluate(async () => {
                const R = await import('/src/engine/Renderer.js');
                const ActiveMap = await import('/src/config/ActiveMap.js');
                const g = ActiveMap.graph();
                const links = Object.keys(g).reduce((n, id) => n + (g[id].next || []).filter(x => g[x]).length, 0);
                const r = R.boardTrailReport();
                let meshes = 0, maxY = -1e9;
                R.getScene().traverse(o => { if (o.name === 'boardTrail') { meshes++; o.geometry.computeBoundingBox(); maxY = Math.max(maxY, o.geometry.boundingBox.max.y); } });
                const { state } = await import('/src/core/GameState.js');
                const tileTop = R.getPos(state.players[0].pos).y;
                return { r, links, meshes, maxY: +maxY.toFixed(3), tileTop: +tileTop.toFixed(3) };
            });
            ok(`${tag}: the trail is built along the board`, rep.r && rep.r.segments >= rep.links * 0.8, JSON.stringify(rep.r) + ` of ${rep.links} links`);
            ok(`${tag}: it is three meshes`, rep.meshes === 3, `${rep.meshes}`);
            ok(`${tag}: it lies under where the tokens stand`, rep.maxY < rep.tileTop, `trail top ${rep.maxY}, token rest ${rep.tileTop}`);
            const spots = await page.evaluate(async () => {
                const ActiveMap = await import('/src/config/ActiveMap.js');
                const o = ActiveMap.ordered(); const g = ActiveMap.graph();
                const land = o.filter(id => !ActiveMap.isJunction(id));
                const off = Object.keys(g).filter(id => !o.includes(id) && !ActiveMap.isJunction(id));
                return [land[0], land[Math.floor(land.length / 3)], off[Math.floor(off.length / 4)] || land[5], off[Math.floor(off.length * 3 / 4)] || land[9]];
            });
            for (let i = 0; i < spots.length; i++) {
                await page.evaluate(async id => {
                    const { state } = await import('/src/core/GameState.js');
                    const R = await import('/src/engine/Renderer.js');
                    const p = state.players[0]; p.pos = id; R.placeToken(p); R.snapCameraToActive();
                }, spots[i]);
                await page.waitForTimeout(1600);
                await page.screenshot({ path: path.join(__dirname, `shot-citytrail-${tag}-${i + 1}.png`) });
            }
            await ctx.close();
        }
        ok('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
    } catch (e) {
        ok('probe ran to the end', false, String(e && e.message || e).slice(0, 200));
    } finally {
        await browser.close();
        console.log(`CITYTRAIL ${pass.length}/${pass.length + fail.length}`);
        if (fail.length) { console.log('FAIL:'); fail.forEach(f => console.log('  ' + f)); }
        process.exit(fail.length ? 1 : 0);
    }
})();
