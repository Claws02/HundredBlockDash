// ============================================================
// CITYSURF — City Circuit's shadows and ground, from the views Caleb uses.
//
// Caleb's screenshots (Dec 18) showed two things everywhere on City Circuit:
//   1. stair-stepped, smeared shadows (the sun's shadow map spread over the
//      whole city at once), and
//   2. district ground that reads as see-through, jagged patches stacked over
//      the street grid instead of one clean surface.
//
// SHADOWS, measured where the camera is looking:
//   S1  world units per shadow texel at each City Map district view and at the
//       play camera at the start of a turn (≤ 0.05; the city-wide ±100 map was
//       0.098);
//   S2  the visible ground (screen grid, under the HUD / above the map sheet)
//       is inside the shadow map: nothing the player can see loses its shadow;
//   S3  a small pan moves the shadow window by whole texels (no shimmer);
//   S4  Battery saver still turns shadows off;
//   S5  Hundred Block Dash's sun is untouched.
// GROUND, from the scene itself:
//   G1  no see-through ground: no transparent flat surface over 6 m² at ground
//       level, and no transparent ribbon/tube lying along the track;
//   G2  each district's surface is ONE piece, not a patch per tile;
//   G3  no two ground pieces at the same height overlap each other (the
//       stacked, angled patches and stripes);
//   G4  no folded ribbon triangles (holes the street grid shows through).
// COST: draw calls and frame time per view against origin/main's numbers.
// PICTURES: the City Map at each district (slider framing and a closer one),
// the play camera at the start of a turn, all at 390x844, plus HBD.
//
// usage: node qa/citysurf.js        writes qa/shot-citysurf-*.png
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'];
const W = 390, H = 844;
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));

// origin/main at 0fb6b50, measured by this probe (run 50220910213). Calls and triangles
// are deterministic; frame time is compared with 10% + 2 ms of slack.
const BASELINE = JSON.parse(process.env.CITYSURF_BASE || 'null') || {
    play: { calls: 189, tris: 42094, ms: 605.97 }, 'map-fin': { calls: 103, tris: 23962, ms: 416.77 },
    'map-shop': { calls: 175, tris: 24582, ms: 462.97 }, 'map-ind': { calls: 91, tris: 17798, ms: 402.5 },
    'map-ba': { calls: 154, tris: 25326, ms: 459.63 }, 'map-ring': { calls: 94, tris: 36158, ms: 508.5 },
    hbd: { calls: 101, tris: 24642, ms: 179.47 },
};

const DISTRICTS = [['fin', 'Financial District'], ['shop', 'Market'], ['ind', 'Construction'],
                   ['ba', 'Back Alley'], ['ring', 'Civic Center']];

async function boot(page, map, query = '') {
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE + query, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(m => window.__QA.startRun(m === 'city_circuit'
        ? { mode: '1p', difficulty: 'medium', map: m, players: 4 }
        : { mode: '1p', difficulty: 'medium', map: m, players: 4, len: 50 }), map);
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 300000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            const m = document.querySelector('#modal-overlay button'); if (m && m.offsetParent) m.click();
            const { state } = await import('/src/core/GameState.js');
            if (state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot) return 'READY';
            if (state.gameState !== 'PRE_ROLL' && state.gameState !== 'INIT') window.__QA.step();
            return state.gameState;
        }).catch(() => '');
        if (st === 'READY') break;
        await page.waitForTimeout(600);
    }
    return st === 'READY';
}

// Shadow window, texel size, and how much of the visible ground it covers.
// `top`/`bottom` are the screen fractions that are actually visible board.
function measureShadow(page, top, bottom) {
    return page.evaluate(async ({ top, bottom }) => {
        const R = await import('/src/engine/Renderer.js');
        const THREE = window.THREE;
        const sc = R.getScene(), cam = R.getCamera();
        let sun = null;
        sc.traverse(o => { if (!sun && o.isDirectionalLight && o.castShadow) sun = o; });
        if (!sun) return null;
        const c = sun.shadow.camera, ms = sun.shadow.mapSize;
        const tx = (c.right - c.left) / c.zoom / ms.x, ty = (c.top - c.bottom) / c.zoom / ms.y;
        cam.updateMatrixWorld(true);
        // shadow.matrix is refreshed on every render; the loop has run since.
        const M = sun.shadow.matrix;
        const ray = new THREE.Raycaster(), v = new THREE.Vector3(), p = new THREE.Vector3();
        let seen = 0, inside = 0, far = 0;
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
        for (let gy = 0; gy <= 20; gy++) for (let gx = 0; gx <= 10; gx++) {
            const fy = top + (bottom - top) * gy / 20;            // 0 = top of screen
            const ndc = new THREE.Vector2(-0.95 + 1.9 * gx / 10, 1 - 2 * fy);
            ray.setFromCamera(ndc, cam);
            if (!ray.ray.intersectPlane(plane, p)) continue;
            if (p.distanceTo(cam.position) > 300) { far++; continue; }   // in the fog
            seen++;
            v.copy(p).applyMatrix4(M);
            if (v.x >= 0 && v.x <= 1 && v.y >= 0 && v.y <= 1) inside++;
        }
        // Where the camera is looking: the ground under the centre of the view.
        ray.setFromCamera(new THREE.Vector2(0, 1 - (top + bottom)), cam);
        const look = ray.ray.intersectPlane(plane, new THREE.Vector3());
        const info = R.getRenderInfo();
        const SF = await import('/src/engine/ShadowFit.js').catch(() => null);
        const fitState = SF && SF.qaState ? SF.qaState() : null;
        return { fit: fitState && { hx: +fitState.hx.toFixed(2), hy: +fitState.hy.toFixed(2) }, texel: +Math.max(tx, ty).toFixed(4), tx: +tx.toFixed(4), ty: +ty.toFixed(4),
                 win: [c.left, c.right, c.bottom, c.top].map(x => +x.toFixed(2)), near: c.near, far: c.far,
                 cover: seen ? +(inside / seen).toFixed(3) : 1, seen, fogged: far,
                 look: look ? [+look.x.toFixed(1), +look.z.toFixed(1)] : null,
                 cam: [cam.position.x, cam.position.y, cam.position.z].map(x => +x.toFixed(1)),
                 shadows: info && info.shadows };
    }, { top, bottom });
}

// Draw calls/triangles of the current view, and its frame time (median), with
// the shadow fit on and, on City, with the old fixed ±100 window put back
// (`old`): the before/after for the shadow change in one run, on one machine.
function cost(page) {
    return page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const SF = await import('/src/engine/ShadowFit.js').catch(() => null);
        const THREE = window.THREE;
        const cam = R.getCamera();
        const look = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).add(cam.position);
        const pos = [cam.position.x, cam.position.y, cam.position.z], at = [look.x, look.y, look.z];
        const cv = [...document.querySelectorAll('canvas')].map(c => ({ c, gl: c.getContext('webgl2') || c.getContext('webgl') }))
            .find(x => x.gl && x.c.offsetParent);
        const gl = cv.gl, px = new Uint8Array(4);
        const measure = () => {
            const one = R.qaRenderFrom(pos, at);
            const times = [];
            for (let r = 0; r < 7; r++) {
                const t0 = performance.now();
                for (let k = 0; k < 3; k++) { R.qaRenderFrom(pos, at); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
                times.push((performance.now() - t0) / 3);
            }
            times.sort((a, b) => a - b);
            return { calls: one.calls, tris: one.triangles, ms: +times[3].toFixed(2) };
        };
        const now = measure();
        const st = SF && SF.qaState && SF.qaState();
        if (st && st.on) {
            SF.setEnabled(false);
            now.old = measure();
            SF.setEnabled(true);
            // Alternate once more so a slow patch of the machine hits both.
            const again = measure();
            now.ms = +Math.min(now.ms, again.ms).toFixed(2);
            SF.setEnabled(false); const o2 = measure(); SF.setEnabled(true);
            now.old.ms = +Math.min(now.old.ms, o2.ms).toFixed(2);
        }
        return now;
    });
}

async function settle(page, ms = 9000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
        const d = await page.evaluate(async () => {
            const R = await import('/src/engine/Renderer.js');
            const cam = R.getCamera(), m = R.mapCamera;
            return cam.position.distanceTo(m.targetPos);
        });
        if (d < 0.05) break;
        await page.waitForTimeout(250);
    }
    await page.waitForTimeout(1500);
}

// The ground, piece by piece (needs ?noopt so pieces stay separate).
function groundPieces(page) {
    return page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const A = await import('/src/config/ActiveMap.js');
        const THREE = window.THREE;
        const sc = R.getScene();
        sc.updateMatrixWorld(true);
        const CELL = 0.5, YMAX = 0.12;
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
        const label = o => { const out = []; for (let q = o; q && q !== sc && out.length < 3; q = q.parent) out.push(q.name || q.geometry?.type || q.type); return out.join('<'); };
        const look = m => `${m.type}:${m.color ? m.color.getHexString() : ''}${m.transparent ? ':t' + (+m.opacity).toFixed(2) : ''}`;
        const pieces = [];   // flat ground pieces
        const tubes = [];    // transparent things lying along the track
        let folded = 0; const foldedIn = {};
        sc.traverse(o => {
            if (!o.isMesh || o.isInstancedMesh || !o.geometry?.attributes?.position) return;
            for (let q = o; q; q = q.parent) if (!q.visible) return;
            const m = Array.isArray(o.material) ? o.material[0] : o.material;
            if (!m || m.visible === false) return;
            const box = new THREE.Box3().setFromObject(o);
            if (box.min.y > YMAX) return;
            const ext = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
            if ((m.transparent || m.opacity < 1) && box.max.y < 1.2 && box.min.y > -2 && ext > 10 && (box.max.y - box.min.y) > 0.2)
                tubes.push({ name: label(o), look: look(m), ext: +ext.toFixed(1), y: [+box.min.y.toFixed(2), +box.max.y.toFixed(2)] });
            const pos = o.geometry.attributes.position, idx = o.geometry.index;
            const tri = idx ? idx.count / 3 : pos.count / 3;
            if (tri > 30000) return;
            const cells = new Map(); let area = 0, y0 = null, flat = true, down = 0;
            for (let t = 0; t < tri; t++) {
                const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
                a.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld);
                b.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld);
                c.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
                if (Math.abs(a.y - b.y) > 0.002 || Math.abs(a.y - c.y) > 0.002 || a.y > YMAX) { flat = false; continue; }
                e1.subVectors(b, a); e2.subVectors(c, a); n.crossVectors(e1, e2);
                const len = n.length(); if (len < 1e-7) continue;
                // A ribbon whose inside edge crosses over itself turns a quad
                // face-down: invisible, a hole in the surface.
                if (n.y < 0 && m.side === THREE.FrontSide) { down++; continue; }
                area += len / 2;
                if (y0 === null) y0 = a.y;
                const minX = Math.floor(Math.min(a.x, b.x, c.x) / CELL), maxX = Math.floor(Math.max(a.x, b.x, c.x) / CELL);
                const minZ = Math.floor(Math.min(a.z, b.z, c.z) / CELL), maxZ = Math.floor(Math.max(a.z, b.z, c.z) / CELL);
                const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
                for (let gx = minX; gx <= maxX; gx++) for (let gz = minZ; gz <= maxZ; gz++) {
                    const px = (gx + 0.5) * CELL, pz = (gz + 0.5) * CELL;
                    const w1 = ((b.z - c.z) * (px - c.x) + (c.x - b.x) * (pz - c.z)) / d;
                    const w2 = ((c.z - a.z) * (px - c.x) + (a.x - c.x) * (pz - c.z)) / d;
                    if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) cells.set(gx * 100003 + gz, a.y);
                }
            }
            // Only a surface that is flat all over can fold; a box's underside is not a fold.
            if (flat && down) { folded += down; const k = label(o); foldedIn[k] = (foldedIn[k] || 0) + down; }
            if (!cells.size || y0 === null) return;
            pieces.push({ id: o.uuid, name: label(o), look: look(m), mat: m.uuid, y: +y0.toFixed(3), area: +area.toFixed(1),
                          transparent: !!(m.transparent || m.opacity < 1), depthWrite: m.depthWrite !== false,
                          district: !!(o.userData && o.userData.followsSpaces) || !!(o.userData && o.userData.districtSurface), cells });
        });
        // G1: see-through ground.
        const seeThrough = pieces.filter(p => p.transparent && p.area > 6)
            .map(p => `${p.name} ${p.look} ${p.area}m² @${p.y}`);
        // G2: the surface each district's tiles stand on, and how many pieces make it.
        const byMat = new Map(); pieces.forEach(p => { if (!byMat.has(p.mat)) byMat.set(p.mat, []); byMat.get(p.mat).push(p); });
        const regions = {};
        (A.regionKeys() || []).forEach(key => {
            const ids = A.nodesInRegion(key) || [];
            const tally = new Map();
            ids.forEach(id => {
                const v = R.getPos(id); if (!v) return;
                // Just off the tile, on the road either side of it.
                for (const [dx, dz] of [[2.6, 0], [-2.6, 0], [0, 2.6], [0, -2.6]]) {
                    const k = Math.floor((v.x + dx) / CELL) * 100003 + Math.floor((v.z + dz) / CELL);
                    let top = null;
                    pieces.forEach(p => { const y = p.cells.get(k); if (y !== undefined && (!top || y > top.y)) top = { y, p }; });
                    if (top) tally.set(top.p.mat, (tally.get(top.p.mat) || 0) + 1);
                }
            });
            const best = [...tally.entries()].sort((x, y) => y[1] - x[1])[0];
            if (!best) return;
            const ps = byMat.get(best[0]) || [];
            regions[key] = { look: ps[0] && ps[0].look, pieces: ps.length, y: ps[0] && ps[0].y };
        });
        // G3: two different pieces at (nearly) the same height on the same ground.
        const sorted = pieces.slice().sort((p, q) => p.y - q.y);
        const overlaps = [];
        for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) {
            const P = sorted[i], Q = sorted[j];
            if (Q.y - P.y >= 0.02) break;
            if (!P.district && !Q.district) continue;           // the city's own road network is checked by zfight
            if ((!Q.depthWrite || !P.depthWrite) && P.area < 8 && Q.area < 8) continue;   // small decals
            const [s, l] = P.cells.size < Q.cells.size ? [P, Q] : [Q, P];
            let shared = 0; for (const k of s.cells.keys()) if (l.cells.has(k)) shared++;
            if (shared) overlaps.push({ a: P.name + ' ' + P.look, b: Q.name + ' ' + Q.look, y: P.y, cells: shared });
        }
        const sum = {}; overlaps.forEach(o => { const k = `${o.a} × ${o.b} @${o.y}`; sum[k] = (sum[k] || 0) + o.cells; });
        // Around the gate (the see-through patches in Caleb's Back Alley shot).
        const gate = A.gateNode && A.gateNode();
        const gp = gate ? R.getPos(gate) : null;
        const atGate = gp ? pieces.filter(p => p.cells.has(Math.floor(gp.x / CELL) * 100003 + Math.floor(gp.z / CELL)) ||
                                              p.cells.has(Math.floor((gp.x + 4) / CELL) * 100003 + Math.floor(gp.z / CELL)))
            .map(p => `${p.name} ${p.look} ${p.area}m² @${p.y}${p.transparent ? ' SEE-THROUGH' : ''}`) : [];
        return { pieces: pieces.length, seeThrough, tubes, regions, overlapPairs: overlaps.length,
                 overlapCells: overlaps.reduce((s, o) => s + o.cells, 0),
                 topOverlaps: Object.entries(sum).sort((x, y) => y[1] - x[1]).slice(0, 25), folded, foldedIn, atGate };
    });
}

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const errors = [];
    const shots = [];
    const views = {};

    // ---- 1. City Circuit as shipped: shadows, pictures, cost ----
    {
        const page = await browser.newPage({ viewport: { width: W, height: H }, hasTouch: true });
        page.on('pageerror', e => errors.push(e.message));
        const ready = await boot(page, 'city_circuit');
        ok('City Circuit reaches the first roll', ready);
        await page.waitForTimeout(2500);

        // The play camera at the start of a turn. The HUD covers the top ~12%.
        const play = await measureShadow(page, 0.12, 0.97);
        views.play = { shadow: play, cost: await cost(page) };
        await page.screenshot({ path: path.join(__dirname, 'shot-citysurf-play.png') }); shots.push('play');

        // The City Map explorer, at each district: the slider's own framing
        // and a closer look like Caleb's.
        await page.evaluate(async () => (await import('/src/ui/UIManager.js')).openMap());
        await page.waitForTimeout(1500);
        const sheetTop = await page.evaluate(() => {
            const p = document.querySelector('#map-ui .map-panel');
            return p ? p.getBoundingClientRect().top / window.innerHeight : 0.7;
        });
        await settle(page);
        views.overview = { shadow: await measureShadow(page, 0.02, sheetTop - 0.01) };
        await page.screenshot({ path: path.join(__dirname, 'shot-citysurf-map-overview.png') }); shots.push('map-overview');
        for (const [key, name] of DISTRICTS) {
            const node = await page.evaluate(async key => {
                const A = await import('/src/config/ActiveMap.js');
                const ids = A.ordered().filter(id => A.graph()[id]?.district === key && !A.isJunction(id));
                return ids[Math.floor(ids.length / 2)] || null;
            }, key);
            if (!node) { ok(`${name}: has spaces`, false); continue; }
            for (const [frame, up, back] of [['map', 40, 25], ['close', 26, 16]]) {
                await page.evaluate(async ({ node, up, back }) => {
                    const A = await import('/src/config/ActiveMap.js');
                    const U = await import('/src/ui/UIManager.js');
                    const R = await import('/src/engine/Renderer.js');
                    const s = document.getElementById('map-slider');
                    s.value = A.ordered().indexOf(node); U.updateMapSlider();
                    R.setMapCameraTarget(node, up, back);
                }, { node, up, back });
                await settle(page);
                const v = `${frame}-${key}`;
                views[v] = { node, shadow: await measureShadow(page, 0.02, sheetTop - 0.01) };
                if (frame === 'map') views[v].cost = await cost(page);
                await page.screenshot({ path: path.join(__dirname, `shot-citysurf-${v}.png`) }); shots.push(v);
            }
        }

        // S3: pan the map by a fraction of a unit: the window moves by whole texels.
        const pan = await page.evaluate(async () => {
            const R = await import('/src/engine/Renderer.js');
            let sun = null; R.getScene().traverse(o => { if (!sun && o.isDirectionalLight && o.castShadow) sun = o; });
            const c = sun.shadow.camera, n = sun.shadow.mapSize.x;
            const before = { l: c.left, r: c.right, b: c.bottom, t: c.top };
            const m = R.mapCamera;
            m.targetPos.x += 0.37; m.targetLook.x += 0.37; m.targetPos.z += 0.23; m.targetLook.z += 0.23;
            await new Promise(r => setTimeout(r, 2500));
            const after = { l: c.left, r: c.right, b: c.bottom, t: c.top };
            const tx = (before.r - before.l) / n, ty = (before.t - before.b) / sun.shadow.mapSize.y;
            const frac = x => Math.abs(x - Math.round(x));
            return { before, after, sameSize: Math.abs((after.r - after.l) - (before.r - before.l)) < 1e-6 && Math.abs((after.t - after.b) - (before.t - before.b)) < 1e-6,
                     snapped: frac((after.l - before.l) / tx) < 1e-3 && frac((after.b - before.b) / ty) < 1e-3 };
        });
        ok('S3 a small map pan moves the shadow window by whole texels, same size (no shimmer)', pan.sameSize && pan.snapped, JSON.stringify(pan));

        // S4: Battery saver still turns shadows off (and back on).
        const batt = await page.evaluate(async () => {
            const S = await import('/src/core/Settings.js');
            const R = await import('/src/engine/Renderer.js');
            S.set('batterySaver', true); await new Promise(r => setTimeout(r, 300));
            const off = R.getRenderInfo().shadows;
            S.set('batterySaver', false); await new Promise(r => setTimeout(r, 300));
            return { off, on: R.getRenderInfo().shadows };
        });
        ok('S4 Battery saver turns shadows off, and back on', batt.off === false && batt.on === true, JSON.stringify(batt));

        // G1 (shipped build): transparent ground, merged or not.
        views.groundShipped = await groundPieces(page);
        await page.close();
    }

    // ---- 2. City Circuit piece by piece (?noopt) ----
    let G = null;
    {
        const page = await browser.newPage({ viewport: { width: W, height: H }, hasTouch: true });
        page.on('pageerror', e => errors.push('noopt: ' + e.message));
        await boot(page, 'city_circuit', '?noopt');
        G = await groundPieces(page);
        await page.close();
    }

    // ---- 3. Hundred Block Dash: the sun as it was ----
    {
        const page = await browser.newPage({ viewport: { width: W, height: H }, hasTouch: true });
        page.on('pageerror', e => errors.push('hbd: ' + e.message));
        const ready = await boot(page, 'hundred_block_dash');
        await page.waitForTimeout(2500);
        views.hbd = { shadow: await measureShadow(page, 0.12, 0.97), cost: await cost(page) };
        await page.screenshot({ path: path.join(__dirname, 'shot-citysurf-hbd-play.png') }); shots.push('hbd-play');
        ok('S5 Hundred Block Dash reaches the first roll', ready);
        const s = views.hbd.shadow;
        ok('S5 Hundred Block Dash keeps its sun (±30, 2048)', s && s.win.join() === '-30,30,-30,30' && Math.abs(s.texel - 60 / 2048) < 1e-4, JSON.stringify(s && s.win));
        await page.close();
    }
    await browser.close();

    // ---- Report ----
    for (const [k, v] of Object.entries(views)) {
        if (!v || !v.shadow) continue;
        console.log(`VIEW ${k.padEnd(12)} texel ${v.shadow.texel} (${v.shadow.tx}×${v.shadow.ty})  cover ${v.shadow.cover} of ${v.shadow.seen}  win ${v.shadow.win} fit ${JSON.stringify(v.shadow.fit)}  near/far ${v.shadow.near}/${v.shadow.far}  look ${v.shadow.look}  cam ${v.shadow.cam}` +
            (v.cost ? `  calls ${v.cost.calls} tris ${v.cost.tris} ${v.cost.ms} ms` : ''));
    }
    const cityViews = Object.keys(views).filter(k => /^(play|map-|close-)/.test(k));
    const worstTexel = Math.max(...cityViews.map(k => views[k].shadow ? views[k].shadow.texel : 9));
    ok('S1 shadow texel ≤ 0.05 units at every district view and the play camera',
        worstTexel <= 0.05, cityViews.map(k => `${k} ${views[k].shadow && views[k].shadow.texel}`).join(', '));
    const worstCover = Math.min(...[...cityViews, 'overview'].map(k => views[k].shadow ? views[k].shadow.cover : 0));
    ok('S2 the visible ground is inside the shadow map (≥ 97%) in every view',
        worstCover >= 0.97, [...cityViews, 'overview'].map(k => `${k} ${views[k].shadow && views[k].shadow.cover}`).join(', '));

    console.log('GROUND pieces ' + G.pieces + '; per district: ' + JSON.stringify(G.regions));
    console.log('GROUND at the gate:\n  ' + G.atGate.join('\n  '));
    console.log('GROUND overlaps (' + G.overlapPairs + ' pairs, ' + G.overlapCells + ' cells):\n  ' + G.topOverlaps.map(([k, n]) => n + '  ' + k).join('\n  '));
    console.log('GROUND folded triangles ' + G.folded + ' ' + JSON.stringify(G.foldedIn));
    const seeAll = [...new Set([...G.seeThrough, ...views.groundShipped.seeThrough])];
    const tubeAll = [...G.tubes, ...views.groundShipped.tubes];
    ok('G1 no see-through ground surfaces (transparent flat > 6 m²)', seeAll.length === 0, `${seeAll.length}: ${seeAll.slice(0, 8).join(' | ')}`);
    ok('G1 no transparent ribbons or tubes lying along the track', tubeAll.length === 0, `${tubeAll.length}: ${tubeAll.slice(0, 5).map(t => `${t.name} ${t.look} ${t.ext}`).join(' | ')}`);
    const multi = Object.entries(G.regions).filter(([, r]) => r.pieces !== 1);
    ok('G2 every district surface is one piece', Object.keys(G.regions).length >= 4 && multi.length === 0,
        Object.entries(G.regions).map(([k, r]) => `${k} ${r.pieces} (${r.look})`).join(', '));
    ok('G3 no district ground pieces stacked over each other at the same height', G.overlapPairs === 0, `${G.overlapPairs} pairs over ${G.overlapCells} cells`);
    ok('G4 no folded (face-down) ground triangles', G.folded === 0, JSON.stringify(G.foldedIn));

    // Cost against origin/main.
    const costViews = Object.keys(views).filter(k => views[k] && views[k].cost);
    console.log('COST ' + JSON.stringify(Object.fromEntries(costViews.map(k => [k, views[k].cost]))));
    if (BASELINE) {
        const rows = costViews.filter(k => BASELINE[k]).map(k => ({ k, c: views[k].cost, b: BASELINE[k] }));
        ok('cost: draw calls within +10% of origin/main in every view', rows.every(r => r.c.calls <= r.b.calls * 1.10),
            rows.map(r => `${r.k} ${r.b.calls}→${r.c.calls}`).join(', '));
        console.log('COST frame time against origin/main\'s run (different machine, for the record): ' +
            rows.map(r => `${r.k} ${r.b.ms}→${r.c.ms} ms`).join(', '));
    }
    const ab = costViews.filter(k => views[k].cost.old);
    ok('cost: frame time with the fitted shadow window within +10% (+2 ms) of the old fixed window, same run',
        ab.length >= 5 && ab.every(k => views[k].cost.ms <= views[k].cost.old.ms * 1.10 || views[k].cost.ms - views[k].cost.old.ms <= 2),
        ab.map(k => `${k} ${views[k].cost.old.ms}→${views[k].cost.ms} ms, ${views[k].cost.old.calls}→${views[k].cost.calls} calls`).join(', '));
    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

    // Contact sheet of the pictures, 4 across.
    try {
        const { execFileSync } = require('child_process');
        const py = `
import sys, json, os
from PIL import Image, ImageDraw
names = json.loads(sys.argv[1]); d0 = sys.argv[2]
W, H = 390, 844
for part, ns in (('a', names[:6]), ('b', names[6:])):
    if not ns: continue
    sheet = Image.new('RGB', (W * min(3, len(ns)), H * ((len(ns) + 2) // 3)), (0, 0, 0))
    d = ImageDraw.Draw(sheet)
    for k, n in enumerate(ns):
        im = Image.open(os.path.join(d0, 'shot-citysurf-%s.png' % n)).convert('RGB').resize((W, H))
        x, y = (k % 3) * W, (k // 3) * H
        sheet.paste(im, (x, y)); d.rectangle([x, y, x + 8 * len(n) + 10, y + 18], fill=(0, 0, 0)); d.text((x + 5, y + 3), n, fill=(255, 255, 0))
    sheet.save(os.path.join(d0, 'shot-citysurf-sheet-%s.png' % part))
`;
        execFileSync('python3', ['-c', py, JSON.stringify(shots), __dirname], { stdio: 'inherit' });
    } catch (e) { console.log('contact sheet failed: ' + e.message); }

    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`CITYSURF ${pass.length}/${pass.length + fail.length}`);
    process.exit(fail.length ? 1 : 0);
})();
