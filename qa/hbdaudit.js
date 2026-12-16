// ============================================================
// HBD AUDIT — what on the Hundred Block Dash board gets in the way of the
// path, and pictures of every stretch of it from the play camera.
//
// The board is one path through four realms (woods, ember, fae, void). Its
// scenery is the layout's (src/config/layouts/hundred_block_dash.js, placed
// by _placeItems in src/engine/Renderer.js) on a realm ground ribbon.
//
// 1. Path clearance. The path between consecutive spaces is a corridor as wide
//    as a tile plus the seats round it, from just above the tile to a token's
//    head. Any scenery vertex inside it is something a token walks through.
// 2. Pieces standing in each other: the true footprint of each solid piece
//    (the convex hull of its lowest metre, seen from above) against every
//    other piece's. Ground scatter is counted separately, as clutter.
// 3. Off the ground: a piece whose footprint is not over the realm ground (the
//    island) stands in the sky; one whose bottom is well above the ground at
//    its feet floats; one buried or a flat piece level with the ground fights
//    it for depth. The Void's bobbing shards and the planet hover by design and
//    are listed apart.
// 4. The ground itself: ribbon triangles folded back over themselves (the
//    inside of a tight bend) are two surfaces at one height.
// 5. A picture tour: the active token stood on every third space, the play
//    camera snapped behind it, packed into contact sheets, plus a raised look
//    at each realm.
//
// usage: node qa/hbdaudit.js [length=100]   writes qa/result-hbdaudit-<len>.json
//                                          and qa/shot-hbdaudit-*.png
//        AUDIT_TOUR=0 skips the pictures and exits 1 on path hits, overlaps,
//        floating or off-island pieces.
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
            '--enable-unsafe-swiftshader', '--mute-audio'];
const LEN = +(process.argv[2] || 100);
const TOUR = process.env.AUDIT_TOUR !== '0';
const W = 390, H = 844;

async function boot(page) {
    await page.addInitScript(() => {
        try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {}
    });
    // ?noopt keeps meshes separate so each finding can be named.
    await page.goto(BASE + '?noopt', { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.__QA, null, { timeout: 20000 });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(len => window.__QA.startRun({ mode: 'pass', map: 'hundred_block_dash', rounds: 6, len }), LEN);
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
        await page.evaluate(() => {
            const hb = document.getElementById('btn-hbd-story-begin');
            const hov = document.getElementById('hbd-story-overlay');
            if (hb && hov && getComputedStyle(hov).display !== 'none') hb.click();
        }).catch(() => {});
        const gs = await page.evaluate(() => window.__QA.snapshot().gameState);
        if (gs && gs !== 'INIT') break;
        await page.waitForTimeout(1000);
    }
    const followBy = Date.now() + 60000;
    while (Date.now() < followBy) {
        const cs = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.cameraState);
        if (cs === 'FOLLOW') break;
        await page.waitForTimeout(1000);
    }
    // Stop driving the match: the audit moves the token itself, and nobody
    // rolls while it does.
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
        ['ui-layer', 'turn-banner', 'net-waiting', 'toast-box', 'roll-callout', 'hud', 'top-bar']
            .forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
    });
}

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const ctx = await browser.newContext({ viewport: { width: W, height: H } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await boot(page);

    const result = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const S = (await import('/src/core/GameState.js')).state;
        const THREE = window.THREE;
        const scene = R.getScene();
        const cfg = S.hbd;
        const last = cfg.length - 1;
        const P = []; for (let i = 0; i <= last; i++) P.push(R.getPos(i).clone());

        // ---- Which group is the board, what is scenery, what is ground ----
        let board = R.getTileMeshes()[0];
        while (board && board.parent !== scene) board = board.parent;
        const items = board.children.filter(c => c.userData && c.userData.kit);
        const ribbons = board.children.filter(c => c.isMesh && c.material && c.material.vertexColors
            && c.material.type === 'MeshStandardMaterial' && c.geometry.index);
        board.updateMatrixWorld(true);

        const ray = new THREE.Raycaster();
        const down = new THREE.Vector3(0, -1, 0);
        // Height of the topmost ground at (x, z), or null over the sky.
        function groundAt(x, z) {
            ray.set(new THREE.Vector3(x, 60, z), down);
            const hit = ray.intersectObjects(ribbons, false)[0];
            return hit ? hit.point.y : null;
        }
        function nearest(x, z) {
            let bi = 0, bd = 1e9;
            P.forEach((p, i) => { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; bi = i; } });
            return { i: bi, d: bd };
        }
        // Path corridor, as cityaudit has it.
        const RAD = 2.3, HEAD = 3.2, FOOT = 0.35;
        function inCorridor(x, y, z) {
            let best = null;
            for (let k = 1; k < P.length; k++) {
                const a = P[k - 1], b = P[k];
                const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
                const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
                const px = a.x + dx * t, pz = a.z + dz * t, py = a.y + (b.y - a.y) * t;
                const d = Math.hypot(x - px, z - pz);
                if (d < RAD && y > py + FOOT && y < py + HEAD && (!best || d < best.d)) best = { d, node: t < 0.5 ? k - 1 : k };
            }
            return best;
        }
        // Convex hull (XZ) and polygon intersection area.
        function hull(pts) {
            const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
            if (p.length < 3) return p;
            const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
            const lo = [], up = [];
            for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
            for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
            return lo.slice(0, -1).concat(up.slice(0, -1));
        }
        const area = poly => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; };
        function clip(subj, clipPoly) {   // Sutherland–Hodgman, both CCW convex
            let out = subj;
            for (let i = 0; i < clipPoly.length && out.length; i++) {
                const A = clipPoly[i], B = clipPoly[(i + 1) % clipPoly.length];
                const inside = q => (B[0] - A[0]) * (q[1] - A[1]) - (B[1] - A[1]) * (q[0] - A[0]) >= 0;
                const isect = (p, q) => {
                    const a1 = B[1] - A[1], b1 = A[0] - B[0], c1 = a1 * A[0] + b1 * A[1];
                    const a2 = q[1] - p[1], b2 = p[0] - q[0], c2 = a2 * p[0] + b2 * p[1];
                    const det = a1 * b2 - a2 * b1 || 1e-9;
                    return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det];
                };
                const inp = out; out = [];
                for (let k = 0; k < inp.length; k++) {
                    const cur = inp[k], prev = inp[(k + inp.length - 1) % inp.length];
                    if (inside(cur)) { if (!inside(prev)) out.push(isect(prev, cur)); out.push(cur); }
                    else if (inside(prev)) out.push(isect(prev, cur));
                }
            }
            return out;
        }
        const ptIn = (pt, poly) => { for (let i = 0; i < poly.length; i++) { const A = poly[i], B = poly[(i + 1) % poly.length]; if ((B[0] - A[0]) * (pt[1] - A[1]) - (B[1] - A[1]) * (pt[0] - A[0]) < 0) return false; } return poly.length > 2; };

        // ---- Measure every piece ----
        const v = new THREE.Vector3(), inst = new THREE.Matrix4();
        const hits = [], pieces = [];
        items.forEach(item => {
            item.updateMatrixWorld(true);
            const k = item.userData.kit;
            const label = `${k.model}#${k.seed}`;
            const at = [+item.position.x.toFixed(1), +item.position.z.toFixed(1)];
            const verts = [];
            item.traverse(o => {
                if (!o.isMesh || !o.visible || !o.geometry || !o.geometry.attributes.position) return;
                const pos = o.geometry.attributes.position;
                const step = Math.max(1, Math.floor(pos.count / 400));
                const mats = o.isInstancedMesh ? Array.from({ length: o.count }, (_, i) => { o.getMatrixAt(i, inst); return inst.clone().premultiply(o.matrixWorld); }) : [o.matrixWorld];
                mats.forEach(M => { for (let i = 0; i < pos.count; i += step) { v.fromBufferAttribute(pos, i).applyMatrix4(M); verts.push([v.x, v.y, v.z]); } });
            });
            if (!verts.length) return;
            let minY = Infinity, maxY = -Infinity;
            verts.forEach(p => { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); });
            // Track.
            let hit = null, nv = 0;
            verts.forEach(p => { const h = inCorridor(p[0], p[1], p[2]); if (h) { nv++; if (!hit || h.d < hit.d) hit = h; } });
            if (hit) hits.push({ item: label, at, node: hit.node, verts: nv, minDist: +hit.d.toFixed(2) });
            const base = hull(verts.filter(p => p[1] < minY + 1.0).map(p => [p[0], p[2]]));
            const all = hull(verts.map(p => [p[0], p[2]]));
            const c = base.reduce((s, p) => [s[0] + p[0] / base.length, s[1] + p[1] / base.length], [0, 0]);
            const g0 = groundAt(c[0], c[1]);
            const gs = base.map(p => groundAt(p[0], p[1]));
            const overSky = gs.filter(g => g === null).length;
            const ground = g0 !== null ? g0 : Math.max(...gs.filter(g => g !== null), -1.1);
            const nr = nearest(c[0], c[1]);
            pieces.push({ label, model: k.model, at, base, all, c, minY, maxY, ground, onGround: g0 !== null, overSky, edgePts: base.length,
                          near: nr.i, dist: +nr.d.toFixed(1), flat: maxY - minY < 0.2 });
        });

        // ---- Overlaps between solid pieces ----
        const solid = pieces.filter(p => !p.model.startsWith('scatter-') && p.base.length > 2 && p.minY < p.ground + 0.3);
        const overlaps = [];
        for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
            const a = solid[i], b = solid[j];
            if (Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]) > 30) continue;
            const ar = area(clip(a.base, b.base));
            if (ar > 0.05) overlaps.push({ a: `${a.label}@${a.at}`, b: `${b.label}@${b.at}`, area: +ar.toFixed(2), near: a.near,
                                           frac: +(ar / Math.min(area(a.base), area(b.base))).toFixed(2) });
        }
        // Scatter standing inside a solid piece.
        const scat = pieces.filter(p => p.model.startsWith('scatter-'));
        let scatterInside = 0; const scatterInsideAt = [];
        scat.forEach(s => { if (solid.some(d => Math.hypot(d.c[0] - s.c[0], d.c[1] - s.c[1]) < 4 && ptIn(s.c, d.base))) { scatterInside++; scatterInsideAt.push(`${s.label}@${s.at}`); } });

        // ---- Off the ground ----
        const designed = p => /^lm-void/.test(p.model) || (p.model === 'decor-void' && p.minY > p.ground + 0.5);
        const hovering = pieces.filter(designed).map(p => `${p.label}@${p.at}`);
        const offIsland = pieces.filter(p => !designed(p) && (!p.onGround || p.overSky > p.edgePts * 0.3))
            .map(p => ({ item: `${p.label}@${p.at}`, near: p.near, dist: p.dist, overSky: `${p.overSky}/${p.edgePts}` }));
        const floating = pieces.filter(p => p.onGround && !designed(p) && p.minY > p.ground + 0.12)
            .map(p => ({ item: `${p.label}@${p.at}`, near: p.near, bottom: +p.minY.toFixed(2), ground: +p.ground.toFixed(2) }));
        const sunken = pieces.filter(p => p.onGround && !p.flat && p.maxY < p.ground + 0.05)
            .map(p => ({ item: `${p.label}@${p.at}`, near: p.near, top: +p.maxY.toFixed(2), ground: +p.ground.toFixed(2) }));
        // Flat pieces (lava pools) against the ground at every footprint point.
        const flatFight = [];
        pieces.filter(p => p.flat && p.onGround).forEach(p => {
            const ys = p.all.map(q => groundAt(q[0], q[1])).filter(g => g !== null);
            const gap = Math.min(...ys.map(g => p.maxY - g));
            if (gap < 0.02) flatFight.push({ item: `${p.label}@${p.at}`, near: p.near, gap: +gap.toFixed(3), under: gap < 0 });
        });

        // ---- Ground ribbons folded back over themselves ----
        const folds = [];
        ribbons.forEach((rb, ri) => {
            const pos = rb.geometry.attributes.position, ix = rb.geometry.index.array;
            const pos0 = [], neg = [];
            for (let t = 0; t < ix.length; t += 3) {
                const a = ix[t], b = ix[t + 1], c = ix[t + 2];
                const ax = pos.getX(a), az = pos.getZ(a), bx = pos.getX(b), bz = pos.getZ(b), cx = pos.getX(c), cz = pos.getZ(c);
                const s = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
                const mid = [(ax + bx + cx) / 3, (az + bz + cz) / 3];
                if (s > 1e-4) pos0.push(mid); else if (s < -1e-4) neg.push(mid);
            }
            // The ribbon's own winding is whichever most triangles have; the
            // rest are folded back over their neighbours.
            const flipped = neg.length < pos0.length ? neg : pos0;
            if (flipped.length) folds.push({ ribbon: ri, y: +pos.getY(0).toFixed(3), triangles: flipped.length,
                near: [...new Set(flipped.map(q => nearest(q[0], q[1]).i))].sort((x, y) => x - y) });
        });

        // Distance bands of solid pieces from the path, for clutter.
        const bands = { '<4': 0, '4-7': 0, '7-10': 0, '10+': 0 };
        solid.forEach(p => { const d = p.dist; bands[d < 4 ? '<4' : d < 7 ? '4-7' : d < 10 ? '7-10' : '10+']++; });
        const ribbonY = ribbons.map(r => +r.geometry.attributes.position.getY(0).toFixed(3));
        return {
            landmarks: pieces.filter(p => p.model.startsWith('lm-')).map(p => ({ model: p.model, c: p.c })),
            length: cfg.length, items: items.length, solid: solid.length, scatter: scat.length, ribbons: ribbonY,
            hits, overlaps: overlaps.sort((a, b) => b.area - a.area), scatterInside, scatterInsideAt: scatterInsideAt.slice(0, 20),
            offIsland, floating, sunken, flatFight, hovering, folds, bands,
            cleared: R.trackClearReport ? R.trackClearReport() : [],
            nodes: P.map(p => [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)]),
        };
    });

    const L = s => console.log(s);
    L(`HBD ${result.length}: ${result.items} scenery pieces (${result.solid} solid, ${result.scatter} scatter), ground ribbons at y ${result.ribbons.join(', ')}`);
    L(`PATH CLEARANCE: ${result.hits.length} pieces reach into the path`);
    result.hits.forEach(h => L(`  ${h.item.padEnd(20)} at ${JSON.stringify(h.at).padEnd(16)} near ${h.node}  ${h.verts} verts, ${h.minDist} from the path line`));
    L(`OVERLAPS: ${result.overlaps.length} pairs of solid pieces stand in each other`);
    result.overlaps.forEach(o => L(`  ${o.a}  x  ${o.b}  ${o.area} sq (${Math.round(o.frac * 100)}% of the smaller) near ${o.near}`));
    L(`SCATTER INSIDE A SOLID PIECE: ${result.scatterInside}`);
    L(`OFF THE ISLAND: ${result.offIsland.length}`);
    result.offIsland.forEach(o => L(`  ${o.item} near ${o.near}, ${o.dist} from the path, footprint over sky ${o.overSky}`));
    L(`FLOATING: ${result.floating.length}`);
    result.floating.forEach(o => L(`  ${o.item} near ${o.near} bottom ${o.bottom} ground ${o.ground}`));
    L(`SUNKEN: ${result.sunken.length}`);
    result.sunken.forEach(o => L(`  ${o.item} near ${o.near} top ${o.top} ground ${o.ground}`));
    L(`FLAT PIECES AT GROUND DEPTH: ${result.flatFight.length}`);
    result.flatFight.forEach(o => L(`  ${o.item} near ${o.near} gap ${o.gap}${o.under ? ' (under the ground)' : ''}`));
    L(`HOVERING BY DESIGN: ${result.hovering.length}`);
    L(`GROUND FOLDS: ${result.folds.length} ribbons fold over themselves`);
    result.folds.forEach(f => L(`  ribbon ${f.ribbon} (y ${f.y}) ${f.triangles} triangles near blocks ${f.near.join(',')}`));
    L(`solid pieces by distance from the path: ${JSON.stringify(result.bands)}`);
    L(`PLACEMENT PASS: ${result.cleared.length} pieces moved or taken out (path: off the path, island: onto the ground, plot: inside a landmark)`);
    result.cleared.forEach(c => L(`  ${(c.why || 'path').padEnd(7)} ${c.model.padEnd(16)} from ${JSON.stringify(c.from.map(n => +n.toFixed(1)))} ${c.removed ? 'REMOVED' : 'to ' + JSON.stringify(c.to.map(n => +n.toFixed(1)))}`));
    const bad = result.hits.length + result.overlaps.length + result.floating.length + result.offIsland.length;
    const out = path.join(__dirname, `result-hbdaudit-${LEN}.json`);
    if (!TOUR) {
        fs.writeFileSync(out, JSON.stringify({ ...result, errors }, null, 1));
        L('errors: ' + (errors.length ? errors.slice(0, 3).join(' | ') : 'none'));
        await browser.close();
        process.exit(bad ? 1 : 0);
    }

    // ---- The picture tour --------------------------------------------------
    // The active token stands on the space and the play camera snaps behind
    // it, then the scene runs ~900 ms so the occluder fade settles.
    const shots = [];
    async function snap(name) {
        const f = path.join(__dirname, `tour-${name}.png`);
        await page.screenshot({ path: f });
        shots.push({ name, file: f });
    }
    const stops = [];
    for (let i = 1; i < result.length; i += 3) stops.push(i);
    if (stops[stops.length - 1] !== result.length - 1) stops.push(result.length - 1);
    for (const i of stops) {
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
        }, i);
        await page.waitForTimeout(900);
        await snap(`b${String(i).padStart(2, '0')}`);
    }
    // A raised look at each realm: the island's edge, the landmarks, the sky.
    const N = result.nodes;
    for (const q of [0.12, 0.37, 0.62, 0.87]) {
        const i = Math.round(q * (result.length - 1));
        const a = N[i], b = N[Math.min(i + 3, N.length - 1)];
        let dx = b[0] - a[0], dz = b[2] - a[2]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        await page.evaluate(async ({ pos, look }) => {
            const R = await import('/src/engine/Renderer.js');
            const S = (await import('/src/core/GameState.js')).state;
            S.cameraState = 'MINIGAME';
            const cam = R.getCamera();
            cam.position.set(...pos); cam.lookAt(...look);
        }, { pos: [a[0] - dx * 30 - dz * 30, 34, a[2] - dz * 30 + dx * 30], look: [a[0] + dx * 8, 0, a[2] + dz * 8] });
        await page.waitForTimeout(900);
        await snap(`realm-b${i}`);
    }
    // Straight down on each realm boundary and each landmark: the ground's
    // seams and edges read best from above.
    const tops = [];
    for (let r = 25; r < result.length; r += 25) tops.push([`seam-b${r}`, N[r]]);
    result.landmarks.forEach(l => tops.push([`top-${l.model}`, [l.c[0], 0, l.c[1]]]));
    for (const [name, at] of tops) {
        await page.evaluate(async at => {
            const R = await import('/src/engine/Renderer.js');
            const S = (await import('/src/core/GameState.js')).state;
            S.cameraState = 'MINIGAME';
            const cam = R.getCamera();
            cam.position.set(at[0], 95, at[2] + 0.1); cam.lookAt(at[0], 0, at[2]);
        }, at);
        await page.waitForTimeout(700);
        await snap(name);
    }
    fs.writeFileSync(out, JSON.stringify({ ...result, shots: shots.map(s => s.name), errors }, null, 1));
    L(`tour: ${shots.length} pictures`);
    L('errors: ' + (errors.length ? errors.slice(0, 3).join(' | ') : 'none'));
    await browser.close();

    // Contact sheets, 4 x 2 per sheet, labelled.
    const { execFileSync } = require('child_process');
    const py = `
import sys, json, os
from PIL import Image, ImageDraw
files = json.loads(sys.argv[1]); out = sys.argv[2]
W, H = ${W}, ${H}; per = 8
for s in range(0, len(files), per):
    sheet = Image.new('RGB', (W * 4, H * 2), (0, 0, 0))
    d = ImageDraw.Draw(sheet)
    for k, (name, f) in enumerate(files[s:s + per]):
        im = Image.open(f).convert('RGB').resize((W, H))
        x, y = (k % 4) * W, (k // 4) * H
        sheet.paste(im, (x, y))
        d.rectangle([x, y, x + 8 * len(name) + 10, y + 18], fill=(0, 0, 0))
        d.text((x + 5, y + 3), name, fill=(255, 255, 0))
    sheet.save(os.path.join(out, 'shot-hbdaudit-%02d.png' % (s // per)))
`;
    try {
        execFileSync('python3', ['-c', py, JSON.stringify(shots.map(s => [s.name, s.file])), __dirname], { stdio: 'inherit' });
        shots.forEach(s => fs.unlinkSync(s.file));
    } catch (e) { console.log('contact sheets failed:', e.message); }
})();
