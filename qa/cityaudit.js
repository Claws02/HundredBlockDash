// ============================================================
// CITY AUDIT — what on City Circuit gets in the way of the track, and
// pictures of every stretch of it.
//
// 1. Track clearance. Every road between two spaces (branches included) is a
//    corridor as wide as a tile plus the seats around it, from the tile top
//    to a token's head. Every vertex of every city mesh is tested against it;
//    anything inside is a thing a token walks through. Reported per scenery
//    item, with the nearest space.
// 2. Buildings standing in each other: scenery items whose footprints
//    overlap by more than a square unit.
// 3. Floating or sunken scenery: an item whose lowest point is well above or
//    below the ground it stands on.
// 4. A picture tour: the play camera at every second space on every route,
//    and a street-level look at each district, packed into contact sheets.
//
// usage: node qa/cityaudit.js        writes qa/result-cityaudit.json and
//                                    qa/shot-cityaudit-*.png
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
            '--enable-unsafe-swiftshader', '--mute-audio'];
const MAP = process.argv[2] || 'city_circuit';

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
    await page.evaluate(m => window.__QA.startRun({ mode: 'pass', map: m, rounds: 6 }), MAP);
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
        await page.evaluate(() => {
            const go = document.getElementById('btn-cb-start');
            const ov = document.getElementById('city-briefing');
            if (go && ov && getComputedStyle(ov).display !== 'none' && !go.disabled) go.click();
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
    await page.waitForTimeout(1500);
    await page.evaluate(async () => {
        ['ui-layer', 'turn-banner', 'net-waiting', 'toast-box', 'roll-callout', 'hud', 'top-bar']
            .forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
        // Freeze the match where it is: the audit moves the camera itself.
        const S = (await import('/src/core/GameState.js')).state;
        S.cameraState = 'MINIGAME';
        window.__QA.unbind && window.__QA.unbind();
    });
}

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const ctx = await browser.newContext({ viewport: { width: 450, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await boot(page);

    const result = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const A = await import('/src/config/ActiveMap.js');
        const S = (await import('/src/core/GameState.js')).state;
        const THREE = window.THREE;
        const scene = R.getScene();
        const g = A.graph();

        // The roads, as segments between consecutive nodes.
        const segs = [];
        Object.values(g).forEach(n => (n.next || []).forEach(m => {
            const a = R.getPos(n.id), b = R.getPos(m);
            if (a && b) segs.push({ a: [a.x, a.y, a.z], b: [b.x, b.y, b.z], from: n.id, to: m });
        }));
        const visible = id => !A.isJunction(id);
        const RAD = 2.3;               // tile radius 1.6 + seat spread
        const HEAD = 3.2;              // the tallest token, with a little room
        function nearSeg(x, y, z) {
            let best = null;
            for (const s of segs) {
                const dx = s.b[0] - s.a[0], dz = s.b[2] - s.a[2];
                const L2 = dx * dx + dz * dz || 1;
                let t = ((x - s.a[0]) * dx + (z - s.a[2]) * dz) / L2;
                t = Math.max(0, Math.min(1, t));
                const px = s.a[0] + dx * t, pz = s.a[2] + dz * t, py = s.a[1] + (s.b[1] - s.a[1]) * t;
                const d = Math.hypot(x - px, z - pz);
                if (d < RAD && y > py + 0.35 && y < py + HEAD && (!best || d < best.d)) {
                    best = { d, node: t < 0.5 ? (visible(s.from) ? s.from : s.to) : (visible(s.to) ? s.to : s.from) };
                }
            }
            return best;
        }

        // What is NOT scenery: the board group (tiles, plinths, icons, gates,
        // path tubes), the dice, tokens and their allies.
        const skip = new Set();
        const board = scene.children.find(c => c.children && c.children.length && R.getTileMeshes().some(t => { let o = t; while (o && o.parent !== scene) o = o.parent; return o === c; }));
        if (board) skip.add(board);
        skip.add(R.getDiceGroup());
        (S.players || []).forEach(p => p.mesh && skip.add(p.mesh));
        // The city's environment group is the biggest remaining child.
        const env = scene.children.filter(c => !skip.has(c) && c.children).sort((x, y) => y.children.length - x.children.length)[0];

        function labelOf(item) {
            const k = item.userData && item.userData.kit;
            if (k) return `${k.model}${k.hq ? '-hq' : ''}#${k.seed}`;
            if (item.name) return item.name;
            let geo = null; item.traverse(o => { if (!geo && o.isMesh) geo = o.geometry && o.geometry.type; });
            return (item.isMesh ? 'mesh' : 'group') + ':' + (geo || '?');
        }

        const v = new THREE.Vector3(), mtx = new THREE.Matrix4(), inst = new THREE.Matrix4();
        const hits = new Map();        // label@x,z -> info
        const boxes = [];
        const vert = [];
        // Drifting motes (dust, sparks, leaves) are air, not scenery: they move
        // through everything by design.
        const isMote = it => !it.userData?.kit && it.isMesh && it.material && it.material.transparent && it.material.depthWrite === false;
        env.children.forEach((item, idx) => {
            if (isMote(item)) return;
            item.updateMatrixWorld(true);
            const label = labelOf(item);
            const key = `${label}@${item.position.x.toFixed(1)},${item.position.z.toFixed(1)}`;
            const box = new THREE.Box3();
            item.traverse(o => {
                if (!o.isMesh || !o.visible || !o.geometry || !o.geometry.attributes.position) return;
                const pos = o.geometry.attributes.position;
                const step = Math.max(1, Math.floor(pos.count / 600));
                const mats = o.isInstancedMesh ? Array.from({ length: o.count }, (_, i) => { o.getMatrixAt(i, inst); return inst.clone().premultiply(o.matrixWorld); }) : [o.matrixWorld];
                mats.forEach(M => {
                    for (let i = 0; i < pos.count; i += step) {
                        v.fromBufferAttribute(pos, i).applyMatrix4(M);
                        box.expandByPoint(v);
                        const h = nearSeg(v.x, v.y, v.z);
                        if (h) {
                            const cur = hits.get(key) || { item: label, at: [+item.position.x.toFixed(1), +item.position.z.toFixed(1)], node: h.node, minDist: 99, verts: 0, top: -99, mesh: o.name || o.geometry.type };
                            cur.verts++; cur.minDist = Math.min(cur.minDist, +h.d.toFixed(2)); cur.top = Math.max(cur.top, +v.y.toFixed(2));
                            hits.set(key, cur);
                        }
                    }
                });
            });
            if (!box.isEmpty()) boxes.push({ label, key, kit: !!(item.userData && item.userData.kit), min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] });
        });

        // Footprint overlaps between scenery items that stand on the ground.
        const solid = boxes.filter(b => b.kit && !/lamp|tree|bench|span|sign|car|ring/.test(b.label));
        const overlaps = [];
        for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
            const a = solid[i], b = solid[j];
            const ox = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
            const oz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
            if (ox > 0.5 && oz > 0.5 && ox * oz > 1) overlaps.push({ a: a.key, b: b.key, area: +(ox * oz).toFixed(1) });
        }
        // Floating / sunken: lowest point well off the city ground.
        const off = boxes.filter(b => b.kit).filter(b => b.min[1] > 0.6 || b.min[1] < -2.5)
            .map(b => ({ item: b.key, bottom: +b.min[1].toFixed(2), top: +b.max[1].toFixed(2) }));

        // The routes in order, for the tour.
        const routes = {};
        A.roads().forEach(r => { (routes[r.district] = routes[r.district] || []).push(...r.nodes.filter(visible)); });
        const nodes = {};
        Object.keys(g).forEach(id => { const p = R.getPos(id); if (p) nodes[id] = [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)]; });
        return {
            envChildren: env.children.length, segments: segs.length,
            hits: [...hits.values()].sort((a, b) => b.verts - a.verts),
            overlaps: overlaps.sort((a, b) => b.area - a.area), off, routes, nodes,
            labels: [...new Set(boxes.map(b => b.label.replace(/#.*/, '')))],
            cleared: R.trackClearReport ? R.trackClearReport() : [],
            kerb: R.kerbReport ? R.kerbReport() : [],
            // The true (rotated) footprints, as the separation pass sees them.
            // The boxes above are world-aligned, so a rotated building throws a
            // bigger box than it stands in: those are kept only as a hint.
            obb: R.sceneryOverlaps ? R.sceneryOverlaps() : null,
            separated: R.separationReport ? R.separationReport() : [],
        };
    });

    console.log(`scenery items ${result.envChildren}, road segments ${result.segments}`);
    console.log(`TRACK CLEARANCE: ${result.hits.length} items reach into the track`);
    result.hits.forEach(h => console.log(`  ${h.item.padEnd(22)} at ${JSON.stringify(h.at).padEnd(16)} near ${h.node.padEnd(8)} ${h.verts} verts, ${h.minDist} from the road line, up to y ${h.top} (${h.mesh})`));
    console.log(`BOX OVERLAPS (world-aligned boxes, a hint): ${result.overlaps.length}`);
    result.overlaps.forEach(o => console.log(`  ${o.a}  ×  ${o.b}  ${o.area} sq`));
    if (result.obb) {
        console.log(`OVERLAPS: ${result.obb.length} pairs of solid scenery stand in each other (true footprints)`);
        result.obb.forEach(o => console.log(`  ${o.a}  ×  ${o.b}  ${o.depth} deep`));
    }
    console.log(`SEPARATION PASS: ${result.separated.length} items moved out of each other`);
    result.separated.forEach(c => console.log(`  ${c.model.padEnd(26)} from ${JSON.stringify(c.from)} ${c.to ? 'to ' + JSON.stringify(c.to) : 'REMOVED (into the road)'}`));
    console.log(`FLOATING/SUNKEN: ${result.off.length}`);
    result.off.forEach(o => console.log(`  ${o.item} bottom ${o.bottom} top ${o.top}`));
    console.log('labels:', result.labels.join(', '));
    console.log(`KERBSIDE TIDY: ${result.kerb.length} street props turned square to the road and set on the kerb line`);
    result.kerb.forEach(c => console.log(`  ${c.model.padEnd(26)} ${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)}`));
    console.log(`CLEARANCE PASS: ${result.cleared.length} items slid off the road`);
    result.cleared.forEach(c => console.log(`  ${c.model.padEnd(26)} from ${JSON.stringify(c.from.map(n => +n.toFixed(1)))} ${c.removed ? 'REMOVED' : 'to ' + JSON.stringify(c.to.map(n => +n.toFixed(1)))}`));
    if (process.env.AUDIT_TOUR === '0') {
        fs.writeFileSync(path.join(__dirname, 'result-cityaudit.json'), JSON.stringify({ ...result, errors }, null, 1));
        await browser.close();
        process.exit(result.hits.length || (result.obb && result.obb.length) || result.off.length ? 1 : 0);
    }

    // ---- The picture tour --------------------------------------------------
    const shots = [];
    // The active token stands on the space being looked at, as it would in
    // play, so the occluder fade (anything between the lens and the token goes
    // see-through) runs for the picture. Without it, every wall between the
    // camera and an empty space looked like a blocked shot that play never shows.
    async function shoot(name, pos, look, token) {
        await page.evaluate(async ({ pos, look, token }) => {
            const R = await import('/src/engine/Renderer.js');
            const S = (await import('/src/core/GameState.js')).state;
            const p = S.players[S.activePlayer];
            if (token && p && p.mesh) p.mesh.position.set(token[0], p.mesh.position.y, token[2]);
            const cam = R.getCamera();
            cam.position.set(pos[0], pos[1], pos[2]);
            cam.lookAt(look[0], look[1], look[2]);
        }, { pos, look, token: token || null });
        await page.waitForTimeout(token ? 900 : 450);
        const out = path.join(__dirname, `tour-${name}.png`);
        await page.screenshot({ path: out });
        shots.push({ name, file: out });
    }
    const N = result.nodes;
    for (const [district, ids] of Object.entries(result.routes)) {
        for (let i = 0; i < ids.length; i += 2) {
            const a = N[ids[i]], b = N[ids[Math.min(i + 1, ids.length - 1)]] || a;
            let dx = b[0] - a[0], dz = b[2] - a[2]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
            if (L < 0.01) { dx = -a[0]; dz = -a[2]; const l2 = Math.hypot(dx, dz) || 1; dx /= l2; dz /= l2; }
            // The play camera: 19 back, 26 up, looking 7 ahead.
            await shoot(`${district}-${ids[i]}`, [a[0] - dx * 19, 26, a[2] - dz * 19], [a[0] + dx * 7, 1.2, a[2] + dz * 7], a);
            // Street level, beside the track, looking along it.
            if (i % 4 === 0) await shoot(`${district}-${ids[i]}-street`, [a[0] - dx * 6 - dz * 4, 3.5, a[2] - dz * 6 + dx * 4], [a[0] + dx * 10, 1.5, a[2] + dz * 10]);
        }
    }
    fs.writeFileSync(path.join(__dirname, 'result-cityaudit.json'), JSON.stringify({ ...result, shots: shots.map(s => s.name), errors }, null, 1));
    console.log(`tour: ${shots.length} pictures`);
    console.log('errors:', errors.length ? errors.slice(0, 3) : 'none');
    await browser.close();

    // Contact sheets: 4 x 2 per sheet, labelled.
    const { execFileSync } = require('child_process');
    const py = `
import sys, json, os
from PIL import Image, ImageDraw
files = json.loads(sys.argv[1]); out = sys.argv[2]
W, H = 450, 800; per = 8
for s in range(0, len(files), per):
    sheet = Image.new('RGB', (W * 4, H * 2), (0, 0, 0))
    d = ImageDraw.Draw(sheet)
    for k, (name, f) in enumerate(files[s:s + per]):
        im = Image.open(f).convert('RGB').resize((W, H))
        x, y = (k % 4) * W, (k // 4) * H
        sheet.paste(im, (x, y))
        d.rectangle([x, y, x + 8 * len(name) + 10, y + 18], fill=(0, 0, 0))
        d.text((x + 5, y + 3), name, fill=(255, 255, 0))
    sheet.save(os.path.join(out, 'shot-cityaudit-%02d.png' % (s // per)))
`;
    try {
        execFileSync('python3', ['-c', py, JSON.stringify(shots.map(s => [s.name, s.file])), __dirname], { stdio: 'inherit' });
        shots.forEach(s => fs.unlinkSync(s.file));
    } catch (e) { console.log('contact sheets failed:', e.message); }
})();
