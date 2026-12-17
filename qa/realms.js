// ============================================================
// REALMS — the living Hundred Block Dash realms (src/engine/RealmLife.js).
//
//   Built: every realm on a 100-block run has its life, in a handful of draw
//          calls (one per kind), and the shaders compile.
//   Cost:  draw calls and triangles added, from the play camera and a raised
//          view in each realm (life shown, then hidden, same view), and the
//          time to draw a frame with and without it.
//   Clock: runs in play, stands still while the match is paused and under
//          Battery saver, runs slow under Reduce motion (and the fastest
//          creature is slow too; no comet).
//   Clear: over 90 s of the clock, nothing comes near the path, everything but
//          the comet is over the island's ground (the comet falls past its
//          edge), and nothing comes between the play camera and the token on
//          any block.
//   City:  City Circuit has none of it.
//   Pictures: each realm from the play camera, a raised view, and a close look
//          at its creatures (qa/shot-realms-*.png, contact sheets).
//
// usage: node qa/realms.js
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

async function boot(page, map) {
    await page.addInitScript(() => {
        try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {}
    });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.__QA, null, { timeout: 20000 });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(map => window.__QA.startRun({ mode: 'pass', map, rounds: 6, len: 100 }), map);
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
        await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) {
                const b = document.getElementById(id); if (b && b.offsetParent) b.click();
            }
        }).catch(() => {});
        const gs = await page.evaluate(() => window.__QA.snapshot().gameState).catch(() => '');
        if (gs && gs !== 'INIT') break;
        await page.waitForTimeout(1000);
    }
    const followBy = Date.now() + 60000;
    while (Date.now() < followBy) {
        const cs = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.cameraState);
        if (cs === 'FOLLOW') break;
        await page.waitForTimeout(1000);
    }
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
        ['ui-layer', 'turn-banner', 'net-waiting', 'toast-box', 'roll-callout', 'hud', 'top-bar']
            .forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
    });
}

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    const errors = [], shaderErrors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && /WebGLProgram|Shader Error|ERROR: 0:/.test(m.text())) shaderErrors.push(m.text().slice(0, 300)); });
    await boot(page, 'hundred_block_dash');

    // ---- Built ----
    const built = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const S = (await import('/src/core/GameState.js')).state;
        const life = R.qaRealmLife();
        if (!life) return null;
        const realms = [...new Set(R.qaHbdRef().realms)];
        return { counts: life.counts(), calls: life.drawCalls, kinds: life.group.children.map(c => c.userData.realmLife),
                 realms, last: S.hbd.length - 1 };
    });
    ok('Hundred Block Dash has realm life', !!built, JSON.stringify(built));
    if (!built) { finish(); return; }
    const c = built.counts;
    ok('every realm on the run has its life', ['woods', 'ember', 'fae', 'void'].every(k => built.realms.includes(k)) &&
        c.birds >= 6 && c.critters >= 6 && c.bubbles >= 3 && c.embers >= 20 && c.fireflies >= 20 && c.mushrooms >= 10 && c.shards >= 8 && c.comets >= 1,
        JSON.stringify({ realms: built.realms, counts: c }));
    ok('all of it is one draw call per kind, seven in all', built.calls <= 7 && built.kinds.length === built.calls, JSON.stringify(built.kinds));
    await page.waitForTimeout(1500);
    ok('the shaders compile', shaderErrors.length === 0, shaderErrors.slice(0, 2).join(' | '));

    // ---- Views: per realm, the block with the most life in the play camera's
    // frame, a raised view, and a close look at one cluster ----
    const views = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const S = (await import('/src/core/GameState.js')).state;
        const THREE = window.THREE;
        const life = R.qaRealmLife();
        const last = S.hbd.length - 1;
        const ref = R.qaHbdRef();
        const P = []; for (let i = 0; i <= last; i++) P.push(R.getPos(i).clone());
        const cam = R.getCamera().clone();
        const samples = life.sample(life.time + 3);
        const out = {};
        for (const key of ['woods', 'ember', 'fae', 'void']) {
            const idx = []; for (let i = 2; i < last; i++) if (ref.realms[i] === key) idx.push(i);
            if (!idx.length) continue;
            let best = idx[Math.floor(idx.length / 2)], bestN = -1;
            for (const i of idx) {
                const f = P[i].clone().sub(P[i - 1]).setY(0).normalize();
                cam.position.copy(P[i]).addScaledVector(f, -14).setY(22);
                cam.lookAt(P[i].x + f.x * 10, 1.2, P[i].z + f.z * 10);
                cam.updateMatrixWorld(true);
                let n = 0;
                const v = new THREE.Vector3();
                samples.forEach(s => { if (s.key !== key) return; v.set(s.x, s.y, s.z).project(cam);
                    if (Math.abs(v.x) < 0.95 && Math.abs(v.y) < 0.95 && v.z < 1) n++; });
                if (n > bestN) { bestN = n; best = i; }
            }
            const a = P[best], b = P[Math.min(best + 3, last)];
            let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
            const raised = { pos: [a.x - dx * 30 - dz * 30, 34, a.z - dz * 30 + dx * 30], look: [a.x + dx * 8, 0, a.z + dz * 8] };
            // A close look at the first creature of the realm's main kind.
            const main = { woods: 'critters', ember: 'bubbles', fae: 'mushrooms', void: 'shards' }[key];
            const mine = samples.filter(s => s.kind === main);
            let close = null;
            if (mine.length) {
                const m = mine[Math.floor(mine.length / 3)];
                let near = P[0], nd = 1e9;
                P.forEach(p => { const d = Math.hypot(p.x - m.x, p.z - m.z); if (d < nd) { nd = d; near = p; } });
                let ux = m.x - near.x, uz = m.z - near.z; const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
                close = { pos: [m.x - ux * 11, m.y + 5, m.z - uz * 11], look: [m.x, m.y + 0.5, m.z] };
            }
            // And a look at its second kind: the birds, the embers, the fireflies.
            const second = { woods: 'birds', ember: 'embers', fae: 'fireflies' }[key];
            const two = samples.filter(s => s.kind === second);
            let close2 = null;
            if (two.length) {
                let cx = 0, cy = 0, cz = 0;
                const m = two[0];
                const group = two.filter(s => Math.hypot(s.x - m.x, s.z - m.z) < 12);
                group.forEach(s => { cx += s.x; cy += s.y; cz += s.z; });
                cx /= group.length; cy /= group.length; cz /= group.length;
                let near = P[0], nd = 1e9;
                P.forEach(p => { const d = Math.hypot(p.x - cx, p.z - cz); if (d < nd) { nd = d; near = p; } });
                let ux = cx - near.x, uz = cz - near.z; const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
                const back = second === 'birds' ? 18 : 12;
                close2 = { pos: [cx - ux * back, cy + (second === 'birds' ? 3 : 4), cz - uz * back], look: [cx, cy, cz] };
            }
            const fwd = P[best].clone().sub(P[best - 1]).setY(0).normalize();
            out[key] = { block: best, inView: bestN, raised, close, close2,
                         play: { pos: [P[best].x - fwd.x * 14, 22, P[best].z - fwd.z * 14], look: [P[best].x + fwd.x * 10, 1.2, P[best].z + fwd.z * 10] } };
        }
        return out;
    });

    // ---- Cost: draw calls and triangles, life shown and hidden ----
    const cost = await page.evaluate(async views => {
        const R = await import('/src/engine/Renderer.js');
        const life = R.qaRealmLife();
        const rows = [];
        for (const [key, v] of Object.entries(views)) for (const which of ['play', 'raised']) {
            const view = v[which];
            life.group.visible = true; life.group.children.forEach(m => { m.visible = true; });
            const on = R.qaRenderFrom(view.pos, view.look);
            life.group.visible = false;
            const off = R.qaRenderFrom(view.pos, view.look);
            life.group.visible = true;
            rows.push({ view: key + '-' + which, calls: on.calls - off.calls, tris: on.triangles - off.triangles, base: off.calls });
        }
        return rows;
    }, views);
    console.log('COST ' + JSON.stringify(cost));
    const maxCalls = Math.max(...cost.map(r => r.calls)), maxTris = Math.max(...cost.map(r => r.tris));
    ok('life adds at most 7 draw calls in any view', maxCalls <= 7, cost.map(r => `${r.view} +${r.calls} calls (of ${r.base}) +${r.tris} tris`).join(', '));
    ok('life adds under 8,000 triangles in any view', maxTris < 8000, `max +${maxTris}`);

    // Frame time: the same view drawn with and without life, alternately,
    // each draw finished (a one-pixel read) before the clock stops.
    const ft = await page.evaluate(async views => {
        const R = await import('/src/engine/Renderer.js');
        const life = R.qaRealmLife();
        const cv = [...document.querySelectorAll('canvas')].map(c => ({ c, gl: c.getContext('webgl2') || c.getContext('webgl') }))
            .find(x => x.gl && x.c.offsetParent);
        const gl = cv.gl, px = new Uint8Array(4);
        const res = {};
        for (const key of Object.keys(views)) {
            const v = views[key].play;
            const batch = on => {
                life.group.visible = on; life.group.children.forEach(m => { m.visible = true; });
                const t0 = performance.now();
                for (let k = 0; k < 4; k++) { R.qaRenderFrom(v.pos, v.look); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
                return (performance.now() - t0) / 4;
            };
            batch(true); batch(false);
            const on = [], off = [];
            for (let r = 0; r < 7; r++) { on.push(batch(true)); off.push(batch(false)); }
            const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
            res[key] = { on: +med(on).toFixed(2), off: +med(off).toFixed(2) };
        }
        life.group.visible = true;
        return res;
    }, views);
    console.log('FRAME ' + JSON.stringify(ft));
    const worst = Object.entries(ft).map(([k, r]) => ({ k, extra: r.on - r.off, rel: r.on / r.off }));
    ok('frame time with life is within 10% + 2 ms of without', worst.every(w => w.extra <= 2 || w.rel <= 1.10),
        Object.entries(ft).map(([k, r]) => `${k} ${r.off}→${r.on} ms`).join(', '));

    // ---- Clock ----
    const clockOver = ms => page.evaluate(async ms => {
        const R = await import('/src/engine/Renderer.js');
        const life = R.qaRealmLife();
        const t0 = life.time, u0 = life.uniforms.uTime.value, r0 = performance.now();
        await new Promise(r => setTimeout(r, ms));
        return { dt: life.time - t0, du: life.uniforms.uTime.value - u0, real: (performance.now() - r0) / 1000, calm: life.uniforms.uCalm.value };
    }, ms);
    const run = await clockOver(1500);
    ok('the clock runs in play', run.dt > 0.5 && Math.abs(run.du - run.dt) < 1e-6, JSON.stringify(run));
    await page.evaluate(async () => (await import('/src/engine/Renderer.js')).setGamePaused(true));
    const paused = await clockOver(1500);
    await page.evaluate(async () => (await import('/src/engine/Renderer.js')).setGamePaused(false));
    ok('frozen while the match is paused', paused.dt === 0 && paused.du === 0, JSON.stringify(paused));
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('batterySaver', true));
    await page.waitForTimeout(300);
    const saver = await clockOver(1500);
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('batterySaver', false));
    ok('frozen under Battery saver', saver.dt === 0 && saver.du === 0, JSON.stringify(saver));
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', true));
    await page.waitForTimeout(300);
    const calm = await clockOver(2000);
    const speeds = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const { REALM_LIFE_CALM_RATE } = await import('/src/engine/RealmLife.js');
        const life = R.qaRealmLife();
        const fastest = (calm, rate) => {
            const by = {}; let comets = 0;
            for (let t = 0; t < 60; t += 0.5) {
                const a = life.sample(t, calm), b = life.sample(t + 0.02, calm);
                comets += a.filter(s => s.kind === 'comets').length;
                if (a.length !== b.length) continue;
                a.forEach((s, i) => { if (s.kind === 'comets') return;
                    if (s.kind === 'embers' && b[i].y < s.y) return;      // burnt out, starting again at the bottom
                    const v = Math.hypot(b[i].x - s.x, b[i].y - s.y, b[i].z - s.z) / 0.02 * rate;
                    by[s.kind] = Math.max(by[s.kind] || 0, +v.toFixed(2)); });
            }
            return { by, max: Math.max(...Object.values(by)), comets };
        };
        return { normal: fastest(false, 1), calm: fastest(true, REALM_LIFE_CALM_RATE) };
    });
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', false));
    ok('Reduce motion: the clock runs at under half speed, still moving', calm.dt > 0.2 && calm.dt < calm.real * 0.5 && calm.calm === 1, JSON.stringify(calm));
    ok('Reduce motion: the fastest creature is slow and no comet falls', speeds.calm.max <= Math.min(2.5, speeds.normal.max * 0.5) && speeds.calm.comets === 0,
        JSON.stringify(speeds));

    // ---- Clear of the path, on the island, out of the camera's line ----
    const clear = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const S = (await import('/src/core/GameState.js')).state;
        const THREE = window.THREE;
        const life = R.qaRealmLife();
        const last = S.hbd.length - 1;
        const P = []; for (let i = 0; i <= last; i++) P.push(R.getPos(i).clone());
        let board = R.getTileMeshes()[0];
        while (board && board.parent !== R.getScene()) board = board.parent;
        const ground = board.children.filter(c => c.isMesh && c.material && c.material.vertexColors
            && c.material.type === 'MeshStandardMaterial' && c.geometry.index);
        board.updateMatrixWorld(true);
        const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), from = new THREE.Vector3();
        const groundAt = (x, z) => { ray.set(from.set(x, 80, z), down); const h = ray.intersectObjects(ground, false)[0]; return h ? h.point.y : null; };
        const pathD = (x, z) => {
            let b = 1e9;
            for (let k = 1; k < P.length; k++) {
                const a = P[k - 1], c = P[k], dx = c.x - a.x, dz = c.z - a.z, L2 = dx * dx + dz * dz || 1;
                const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
                b = Math.min(b, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
            }
            return b;
        };
        // The play camera's line to the token on every block: from 14 behind
        // and 22 up to the token's middle and its head.
        const segs = [];
        for (let i = 1; i <= last; i++) {
            const f = P[i].clone().sub(P[i - 1]).setY(0).normalize();
            const cam = P[i].clone().addScaledVector(f, -14).setY(22);
            segs.push([cam, P[i].clone().setY(P[i].y + 1.2), i], [cam, P[i].clone().setY(P[i].y + 2.8), i]);
        }
        const segD = (p, a, b) => {
            const ax = b.x - a.x, ay = b.y - a.y, az = b.z - a.z;
            const t = Math.max(0, Math.min(1, ((p.x - a.x) * ax + (p.y - a.y) * ay + (p.z - a.z) * az) / (ax * ax + ay * ay + az * az)));
            return Math.hypot(p.x - a.x - ax * t, p.y - a.y - ay * t, p.z - a.z - az * t);
        };
        const byKind = {};
        const offIsland = [], onIslandComets = [];
        let camHits = [];
        const p = new THREE.Vector3();
        for (let t = 0; t < 90; t += 0.75) {
            life.sample(t).forEach(s => {
                const k = byKind[s.kind] ||= { minPath: 1e9, minCam: 1e9 };
                k.minPath = Math.min(k.minPath, pathD(s.x, s.z) - s.r);
                const g = (s.kind === 'comets' || t % 3 === 0) ? groundAt(s.x, s.z) : 0;
                if (s.kind === 'comets') { if (g !== null) onIslandComets.push([+s.x.toFixed(1), +s.z.toFixed(1)]); }
                else if (g === null && offIsland.length < 8) offIsland.push(`${s.kind} ${s.x.toFixed(1)},${s.z.toFixed(1)}`);
                p.set(s.x, s.y, s.z);
                for (const [a, b, i] of segs) {
                    if (Math.abs(a.x - s.x) > 40 || Math.abs(a.z - s.z) > 40) continue;
                    const d = segD(p, a, b) - s.r;
                    k.minCam = Math.min(k.minCam, d);
                    if (d < 1 && camHits.length < 8) camHits.push(`${s.kind} on block ${i} (${d.toFixed(2)})`);
                }
            });
        }
        Object.values(byKind).forEach(k => { k.minPath = +k.minPath.toFixed(2); k.minCam = +k.minCam.toFixed(2); });
        return { byKind, offIsland, onIslandComets: onIslandComets.slice(0, 5), camHits };
    });
    console.log('CLEAR ' + JSON.stringify(clear));
    ok('nothing comes within 3.5 of the path (a tile and its seats are 2.3)', Object.values(clear.byKind).every(k => k.minPath >= 3.5),
        JSON.stringify(Object.fromEntries(Object.entries(clear.byKind).map(([k, v]) => [k, v.minPath]))));
    ok('everything but the comet stays over the island', clear.offIsland.length === 0, clear.offIsland.join(', '));
    ok('the comet only ever falls past the island, never over it', clear.onIslandComets.length === 0, JSON.stringify(clear.onIslandComets));
    ok('nothing comes between the play camera and the token, on any block', clear.camHits.length === 0,
        clear.camHits.join(', ') + ' ' + JSON.stringify(Object.fromEntries(Object.entries(clear.byKind).map(([k, v]) => [k, v.minCam]))));

    // ---- Distant realms switch off ----
    const far = await page.evaluate(async views => {
        const R = await import('/src/engine/Renderer.js');
        const S = (await import('/src/core/GameState.js')).state;
        const life = R.qaRealmLife();
        // Stand the camera in the woods and let one frame run.
        const v = views.woods.play;
        S.cameraState = 'MINIGAME';
        const cam = R.getCamera(); cam.position.set(...v.pos); cam.lookAt(...v.look);
        await new Promise(r => setTimeout(r, 200));
        const shown = life.visibleKinds();
        // What should be off: every kind whose reach is past LIFE_FAR (240) from here.
        const dist = life.group.children.map(m => ({ kind: m.userData.realmLife,
            d: +(cam.position.distanceTo(m.geometry.boundingSphere.center) - m.geometry.boundingSphere.radius).toFixed(1) }));
        S.cameraState = 'FOLLOW';
        return { shown, dist };
    }, views);
    const shouldOff = far.dist.filter(d => d.d >= 240).map(d => d.kind);
    ok('kinds far from the camera are switched off, near ones drawn', far.shown.includes('birds') && shouldOff.every(k => !far.shown.includes(k)),
        JSON.stringify(far));

    // ---- Pictures ----
    const shots = [];
    async function snap(name) { const f = path.join(__dirname, `tmp-realms-${name}.png`); await page.screenshot({ path: f }); shots.push([name, f]); }
    for (const [key, v] of Object.entries(views)) {
        await page.evaluate(async i => {
            const R = await import('/src/engine/Renderer.js');
            const S = (await import('/src/core/GameState.js')).state;
            S.cameraState = 'FOLLOW';
            const p = S.players[S.activePlayer];
            const from = R.getPos(typeof p.pos === 'number' ? p.pos : 0);
            const lift = p.mesh.position.y - from.y;
            const to = R.getPos(i);
            p.pos = i;
            p.mesh.position.set(to.x, to.y + lift, to.z);
            R.snapCameraToActive();
        }, v.block);
        await page.waitForTimeout(1200);
        await snap(`${key}-play-b${v.block}`);
    }
    for (const which of ['raised', 'close', 'close2']) for (const [key, v] of Object.entries(views)) {
        if (!v[which]) continue;
        await page.evaluate(async view => {
            const R = await import('/src/engine/Renderer.js');
            const S = (await import('/src/core/GameState.js')).state;
            S.cameraState = 'MINIGAME';
            const cam = R.getCamera(); cam.position.set(...view.pos); cam.lookAt(...view.look);
        }, v[which]);
        await page.waitForTimeout(1200);
        await snap(`${key}-${which}`);
    }
    // A comet a third of the way down its fall, seen from the island: the
    // match is paused (so the clock holds) and the shaders' clock set to it.
    const comet = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const S = (await import('/src/core/GameState.js')).state;
        const life = R.qaRealmLife();
        let hit = null;
        // The first moment a comet has been falling for 0.8 s.
        for (let t = 0.8; t < 90 && !hit; t += 0.05) {
            const c = life.sample(t).find(s => s.kind === 'comets');
            const before = life.sample(t - 0.8).find(s => s.kind === 'comets');
            if (c && before && Math.abs(before.x - c.x) < 20) hit = { t, c };
        }
        if (!hit || !hit.c) return null;
        R.setGamePaused(true);
        life.uniforms.uTime.value = hit.t;
        const last = S.hbd.length - 1;
        let near = R.getPos(0), nd = 1e9;
        for (let i = 0; i <= last; i++) { const p = R.getPos(i); const d = Math.hypot(p.x - hit.c.x, p.z - hit.c.z); if (d < nd) { nd = d; near = p; } }
        S.cameraState = 'MINIGAME';
        const cam = R.getCamera();
        cam.position.set(near.x, 10, near.z); cam.lookAt(hit.c.x, hit.c.y - 6, hit.c.z);
        return hit;
    });
    if (comet) {
        await page.waitForTimeout(700);
        await snap('void-comet');
        await page.evaluate(async () => (await import('/src/engine/Renderer.js')).setGamePaused(false));
    }

    // ---- City has none of it ----
    const city = await browser.newPage({ viewport: { width: W, height: H } });
    city.on('pageerror', e => errors.push('city: ' + e.message));
    await boot(city, 'city_circuit');
    const cityLife = await city.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        let named = 0;
        R.getScene().traverse(o => { if (o.name === 'realm-life' || (o.userData && o.userData.realmLife)) named++; });
        return { life: !!R.qaRealmLife(), named, linear: (await import('/src/config/ActiveMap.js')).isLinear() };
    });
    ok('City Circuit has no realm life', !cityLife.life && cityLife.named === 0 && !cityLife.linear, JSON.stringify(cityLife));
    await city.close();

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    ok('no shader errors', shaderErrors.length === 0, shaderErrors.slice(0, 2).join(' | '));
    await browser.close();

    // Contact sheets, 4 across.
    const { execFileSync } = require('child_process');
    const py = `
import sys, json, os
from PIL import Image, ImageDraw
files = json.loads(sys.argv[1]); out = sys.argv[2]
W, H = ${W}, ${H}
groups = [('play', [f for f in files if '-play' in f[0]]), ('raised', [f for f in files if '-raised' in f[0]]),
          ('close', [f for f in files if '-close' in f[0] and 'close2' not in f[0]]),
          ('close2', [f for f in files if '-close2' in f[0] or 'comet' in f[0]])]
for gname, fs in groups:
    if not fs: continue
    sheet = Image.new('RGB', (W * min(4, len(fs)), H * ((len(fs) + 3) // 4)), (0, 0, 0))
    d = ImageDraw.Draw(sheet)
    for k, (name, f) in enumerate(fs):
        im = Image.open(f).convert('RGB').resize((W, H))
        x, y = (k % 4) * W, (k // 4) * H
        sheet.paste(im, (x, y))
        d.rectangle([x, y, x + 8 * len(name) + 10, y + 18], fill=(0, 0, 0))
        d.text((x + 5, y + 3), name, fill=(255, 255, 0))
    sheet.save(os.path.join(out, 'shot-realms-%s.png' % gname))
`;
    try {
        execFileSync('python3', ['-c', py, JSON.stringify(shots), __dirname], { stdio: 'inherit' });
        shots.forEach(([, f]) => fs.unlinkSync(f));
    } catch (e) { console.log('contact sheets failed:', e.message); }
    finish();

    function finish() {
        console.log(pass.map(p => 'PASS ' + p).join('\n'));
        console.log(fail.map(p => 'FAIL ' + p).join('\n'));
        console.log(`REALMS ${pass.length}/${pass.length + fail.length}`);
        browser.close().catch(() => {});
        process.exit(fail.length ? 1 : 0);
    }
})();
