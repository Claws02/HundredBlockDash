// ============================================================
// CITY CLASH — nothing on City Circuit stands in the token's way.
//
// Caleb's twelve phone pictures (Dec 2026): Back Alley's brick walls on the
// track and in front of the play camera, the washing line across the road,
// Financial's ticker-arch legs beside the tiles with a planter under one,
// Construction's pipe bridge and crates over a tile, the Market banner through
// a tile's dome and stalls on the tiles, the opening shot parked behind a civic
// hall, and peg people standing on the road. This probe is the question those
// pictures ask, asked of the real scene after the city is built:
//
//  a. TRACK. Every scenery mesh's real geometry (its own bounding box, turned
//     and placed as the mesh is) against the token path: every road between
//     two spaces, CORRIDOR either side, from the ground to an overhead height a
//     token and its seat-mates could reach. Overhead pieces (a sign, a span's
//     deck) may cross above that.
//  b. TILES. The same boxes against every space: TILE_CLEAR round its centre at
//     any height, so a token standing on a tile, or its icon, touches nothing.
//  c. EACH OTHER. The big pieces (buildings, landmarks, spans, street props)
//     mesh against mesh, as turned boxes: a banner through a dome, crates into
//     a wall's base.
//  d. PEG PEOPLE. Every point of every walker's whole path is on the district
//     pavement, off the track and off every tile.
//  e. CAMERA. The play camera, settled on the active token at spaces across
//     every district: a ray from the lens to the token that meets solid
//     scenery (not faded out of the way) is a blocked view. And the opening
//     shot's camera is not inside a mesh, and sees the middle of the board.
//
// Counts are printed per district; any count above zero is a FAIL. Pictures
// are taken from the City Map explorer at each district and from the play
// camera, at Caleb's phone size (390 x 844).
//
// usage: node qa/cityclash.js      (writes qa/shot-cityclash-*.png)
// The check itself is clashCheck() below; it also runs without a browser
// (the scene built in Node), which is how it was developed.
// ============================================================
const fs = require('fs');
const path = require('path');

function clashCheck(ctx) {
    // The rules live inside so the page gets them with clashCheck.toString().
    // The token path. A tile is a hex of radius 1.6; four seats spread 0.95 from
    // the centre and the widest figure is 0.86 either side of its feet: 1.8 from
    // the road line. CORRIDOR keeps a metre more than that.
    const CORRIDOR = 3.0;
    const TILE_CLEAR = 3.4;          // tile 1.6 + seats and a margin, any height
    const OVERHEAD = 4.6;            // a piece wholly above this may cross the road
    const GROUND = 0.3;              // flat ground, kerbs and painted lines below this
    const SINK = 0.12;               // how deep two big pieces may touch
    // The district pavement is 23 wide and the slabs the tiles sit on 16: a walker
    // keeps to the pavement between them, a metre in from the street.
    const PAVE_HALF = 11.5 - 0.7;
    const WALK_ROAD = 8.6;
    // The central lawn is 20 across the middle; buildings keep off its edge.
    const LAWN = 20.6;

    const { R, A, S, THREE } = ctx;
    const scene = R.getScene();
    const g = A.graph();
    const isJ = id => A.isJunction(id);
    const nodes = Object.keys(g).filter(id => R.getPos(id));
    const segs = [];
    nodes.forEach(id => (g[id].next || []).forEach(m => {
        if (!g[m]) return;
        const a = R.getPos(id), b = R.getPos(m);
        segs.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, from: id, to: m });
    }));
    const tiles = nodes.filter(id => !isJ(id)).map(id => { const p = R.getPos(id); return { id, x: p.x, z: p.z }; });
    const districtAt = (x, z) => {
        let best = null, bd = Infinity;
        tiles.forEach(t => { const d = Math.hypot(t.x - x, t.z - z); if (d < bd) { bd = d; best = t; } });
        const d = best && g[best.id].district;
        return d === 'ring' && Math.hypot(x, z) < 26 ? 'civic' : (d || '?');
    };

    // ---- what counts as scenery: the city's environment group --------------
    const skip = new Set();
    const tm = R.getTileMeshes();
    const board = scene.children.find(c => c.children && c.children.length && tm.some(t => { let o = t; while (o && o.parent !== scene) o = o.parent; return o === c; }));
    if (board) skip.add(board);
    skip.add(R.getDiceGroup());
    (S.players || []).forEach(p => p && p.mesh && skip.add(p.mesh));
    const env = scene.children.filter(c => !skip.has(c) && c.children).sort((x, y) => y.children.length - x.children.length)[0];

    const label = it => {
        const k = it.userData && it.userData.kit;
        return k ? `${k.model}#${k.seed}` : (it.name || (it.isInstancedMesh ? 'instanced' : it.type));
    };
    // A mesh's turned box: centre, three axes (unit), half sizes; and its XZ hull.
    const v = new THREE.Vector3(), M = new THREE.Matrix4(), I = new THREE.Matrix4();
    function obb(geo, mw) {
        if (!geo.boundingBox) geo.computeBoundingBox();
        const bb = geo.boundingBox;
        if (bb.isEmpty()) return null;
        const pts = [];
        for (let k = 0; k < 8; k++) {
            v.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(mw);
            pts.push([v.x, v.y, v.z]);
        }
        const e = mw.elements;
        const ax = [0, 1, 2].map(c => { const x = e[c * 4], y = e[c * 4 + 1], z = e[c * 4 + 2]; const L = Math.hypot(x, y, z) || 1; return [x / L, y / L, z / L, L]; });
        const half = [(bb.max.x - bb.min.x) / 2 * ax[0][3], (bb.max.y - bb.min.y) / 2 * ax[1][3], (bb.max.z - bb.min.z) / 2 * ax[2][3]];
        const c = new THREE.Vector3((bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, (bb.min.z + bb.max.z) / 2).applyMatrix4(mw);
        let y0 = Infinity, y1 = -Infinity;
        pts.forEach(p => { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
        return { c: [c.x, c.y, c.z], ax, half, pts, y0, y1, hull: hull2(pts.map(p => [p[0], p[2]])) };
    }
    function hull2(P) {
        P = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
        const lo = [], up = [];
        P.forEach(p => { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 1e-9) lo.pop(); lo.push(p); });
        for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 1e-9) up.pop(); up.push(p); }
        up.pop(); lo.pop();
        return lo.concat(up);
    }
    const segDist = (px, pz, ax, az, bx, bz) => {
        const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2));
        return Math.hypot(px - ax - dx * t, pz - az - dz * t);
    };
    const inPoly = (x, z, H) => {
        if (H.length < 3) return false;
        let s = 0;
        for (let i = 0; i < H.length; i++) {
            const a = H[i], b = H[(i + 1) % H.length];
            const c = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
            if (Math.abs(c) < 1e-12) continue;
            if (!s) s = Math.sign(c); else if (Math.sign(c) !== s) return false;
        }
        return true;
    };
    const ptPoly = (x, z, H) => {
        if (inPoly(x, z, H)) return 0;
        let d = Infinity;
        for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; d = Math.min(d, segDist(x, z, a[0], a[1], b[0], b[1])); }
        return d;
    };
    const cross2 = (a, b, c, d) => {   // segments ab, cd intersect
        const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
        return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
    };
    const segPoly = (s, H) => {
        let d = Math.min(ptPoly(s.ax, s.az, H), ptPoly(s.bx, s.bz, H));
        if (!d) return 0;
        for (let i = 0; i < H.length; i++) {
            const a = H[i], b = H[(i + 1) % H.length];
            if (cross2([s.ax, s.az], [s.bx, s.bz], a, b)) return 0;
            d = Math.min(d, segDist(a[0], a[1], s.ax, s.az, s.bx, s.bz));
        }
        return d;
    };
    // 3D separating-axis test; returns penetration depth (0 = apart).
    function obbPen(A, B) {
        const axes = [];
        A.ax.forEach(a => axes.push(a)); B.ax.forEach(b => axes.push(b));
        A.ax.forEach(a => B.ax.forEach(b => {
            const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
            const L = Math.hypot(c[0], c[1], c[2]); if (L > 1e-6) axes.push([c[0] / L, c[1] / L, c[2] / L]);
        }));
        const d = [B.c[0] - A.c[0], B.c[1] - A.c[1], B.c[2] - A.c[2]];
        let pen = Infinity;
        for (const n of axes) {
            const r = (O) => O.ax.reduce((s, a, i) => s + O.half[i] * Math.abs(a[0] * n[0] + a[1] * n[1] + a[2] * n[2]), 0);
            const p = r(A) + r(B) - Math.abs(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]);
            if (p <= 0) return 0;
            pen = Math.min(pen, p);
        }
        return pen;
    }

    // ---- collect every scenery mesh as a box --------------------------------
    const items = [];
    const isAir = o => o.material && !Array.isArray(o.material) && o.material.transparent && o.material.depthWrite === false;
    env.updateMatrixWorld(true);
    env.children.forEach(it => {
        const kit = it.userData && it.userData.kit;
        if (it.userData && it.userData.walkers) return;              // checked as paths (d)
        if (it.isInstancedMesh && it.userData && it.userData.moving) return;  // traffic on its avenues
        const boxes = [];
        it.traverse(o => {
            if (!o.isMesh || !o.visible || !o.geometry || isAir(o)) return;
            // The infill is a few hundred boxes merged into one mesh, 30
            // vertices each (five faces): measured box by box.
            if (o.name === 'cityInfill' && !o.geometry.index) {
                const pa = o.geometry.attributes.position;
                for (let s = 0; s + 30 <= pa.count; s += 30) {
                    const bb = new THREE.Box3();
                    for (let i = s; i < s + 30; i++) bb.expandByPoint(v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld));
                    const pts = [];
                    for (let k = 0; k < 8; k++) pts.push([k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z]);
                    const h = [(bb.max.x - bb.min.x) / 2, (bb.max.y - bb.min.y) / 2, (bb.max.z - bb.min.z) / 2];
                    if (bb.max.y > GROUND) boxes.push({ c: [(bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, (bb.min.z + bb.max.z) / 2],
                        ax: [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]], half: h, pts, y0: bb.min.y, y1: bb.max.y, hull: hull2(pts.map(p => [p[0], p[2]])) });
                }
                return;
            }
            const n = o.isInstancedMesh ? o.count : 1;
            for (let k = 0; k < n; k++) {
                if (o.isInstancedMesh) { o.getMatrixAt(k, I); M.multiplyMatrices(o.matrixWorld, I); } else M.copy(o.matrixWorld);
                const b = obb(o.geometry, M);
                if (b && b.y1 > GROUND) boxes.push(b);
            }
        });
        if (boxes.length) items.push({ it, kit, name: label(it), boxes, model: kit ? kit.model : '' });
    });

    const byDistrict = {};
    const bump = (k, d, what) => { (byDistrict[d] = byDistrict[d] || { track: 0, tile: 0, overlap: 0, walker: 0, camera: 0, lawn: 0 })[k]++; if (what) list[k].push(what); };
    const list = { track: [], tile: [], overlap: [], walker: [], camera: [], lawn: [] };

    // a + b: track and tiles
    items.forEach(e => {
        let track = null, tile = null;
        e.boxes.forEach(b => {
            if (b.y0 < OVERHEAD) for (const s of segs) {
                const d = segPoly(s, b.hull);
                if (d < CORRIDOR && (!track || d < track.d)) track = { d, near: isJ(s.from) ? s.to : s.from };
            }
            for (const t of tiles) {
                const d = ptPoly(t.x, t.z, b.hull);
                if (d < TILE_CLEAR && (!tile || d < tile.d)) tile = { d, near: t.id };
            }
        });
        const at = `${e.name}@${e.it.position.x.toFixed(1)},${e.it.position.z.toFixed(1)}`;
        const dist = districtAt(e.it.position.x, e.it.position.z);
        if (track) bump('track', dist, `${at} ${track.d.toFixed(2)} from the road by ${track.near}`);
        if (tile) bump('tile', dist, `${at} ${tile.d.toFixed(2)} from tile ${tile.near}`);
    });

    // ...and the civic centre's lawn stays open: nothing but its own trees,
    // benches and fountain within LAWN of the middle.
    items.forEach(e => {
        if (!e.kit || /^(tree|bench|fountain)$/.test(e.model)) return;
        let d = Infinity;
        e.boxes.forEach(b => { d = Math.min(d, ptPoly(0, 0, b.hull)); });
        if (d < LAWN) bump('lawn', 'civic', `${e.name}@${e.it.position.x.toFixed(1)},${e.it.position.z.toFixed(1)} reaches ${d.toFixed(1)} from the middle of the lawn`);
    });

    // c: the big pieces against each other
    const big = items.filter(e => e.kit && !/^(lamp|tree|bench|fountain)$/.test(e.model));
    big.forEach(e => {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        e.boxes.forEach(b => b.pts.forEach(p => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }));
        e.aabb = [x0, x1, z0, z1];
    });
    for (let i = 0; i < big.length; i++) for (let j = i + 1; j < big.length; j++) {
        const a = big[i], b = big[j];
        if (a.aabb[1] < b.aabb[0] || b.aabb[1] < a.aabb[0] || a.aabb[3] < b.aabb[2] || b.aabb[3] < a.aabb[2]) continue;
        let worst = 0;
        a.boxes.forEach(p => b.boxes.forEach(q => { worst = Math.max(worst, obbPen(p, q)); }));
        if (worst > SINK) bump('overlap', districtAt(a.it.position.x, a.it.position.z),
            `${a.name}@${a.it.position.x.toFixed(1)},${a.it.position.z.toFixed(1)} x ${b.name}@${b.it.position.x.toFixed(1)},${b.it.position.z.toFixed(1)} ${worst.toFixed(2)} deep`);
    }
    // ...and against the pieces the board stands on its tiles (a gate, a
    // plinth, a dome): those are the tiles' own, and nothing may run through one.
    if (board) {
        const pieces = [];
        board.updateMatrixWorld(true);
        tm.forEach(t => t.traverse(o => {
            if (!o.isMesh || !o.visible || !o.geometry || isAir(o)) return;
            const b = obb(o.geometry, o.matrixWorld);
            if (b && b.y1 > GROUND) { b.what = `${(t.userData && (t.userData.type || t.userData.nodeId)) || 'tile'} ${o.geometry.type}`; pieces.push(b); }
        }));
        items.forEach(e => {
            let worst = 0, what = '';
            e.boxes.forEach(p => pieces.forEach(q => { if (Math.abs(p.c[0] - q.c[0]) < 30 && Math.abs(p.c[2] - q.c[2]) < 30) { const w = obbPen(p, q); if (w > worst) { worst = w; what = q.what; } } }));
            if (worst > SINK) bump('overlap', districtAt(e.it.position.x, e.it.position.z), `${e.name}@${e.it.position.x.toFixed(1)},${e.it.position.z.toFixed(1)} runs through ${what} ${worst.toFixed(2)} deep`);
        });
    }

    // d: peg people, every point of every path
    const paths = ctx.walkerPaths || (R.qaWalkerPaths ? R.qaWalkerPaths(48) : null);
    let walkerPoints = 0;
    if (paths) {
        const runs = R.districtRuns();
        const curves = runs.map(run => R.lobeSamples(run, 80));
        paths.forEach((pts, wi) => {
            let bad = null;
            pts.forEach(([x, z]) => {
                walkerPoints++;
                if (bad) return;
                let pave = Infinity;
                curves.forEach(c => { for (let i = 1; i < c.length; i++) pave = Math.min(pave, segDist(x, z, c[i - 1].x, c[i - 1].z, c[i].x, c[i].z)); });
                let road = Infinity; segs.forEach(s => { road = Math.min(road, segDist(x, z, s.ax, s.az, s.bx, s.bz)); });
                let tile = Infinity; tiles.forEach(t => { tile = Math.min(tile, Math.hypot(t.x - x, t.z - z)); });
                if (pave > PAVE_HALF) bad = `off the pavement (${pave.toFixed(1)} from the district's centre line) at ${x.toFixed(1)},${z.toFixed(1)}`;
                else if (road < WALK_ROAD) bad = `on the track (${road.toFixed(2)} from the road) at ${x.toFixed(1)},${z.toFixed(1)}`;
                else if (tile < TILE_CLEAR) bad = `on a tile (${tile.toFixed(2)}) at ${x.toFixed(1)},${z.toFixed(1)}`;
                else if (Math.hypot(x, z) < 43) bad = `on the ring road at ${x.toFixed(1)},${z.toFixed(1)}`;
            });
            if (bad) bump('walker', districtAt(pts[0][0], pts[0][1]), `walker ${wi} ${bad}`);
        });
    }
    return { byDistrict, list, items: items.length, segs: segs.length, tiles: tiles.length, walkers: paths ? paths.length : -1, walkerPoints, env };
}

// The camera half of the check, in the browser only: rays from the lens to the
// token against solid (unfaded) scenery.
function blockedRay(ctx, from, to) {
    const { THREE, env } = ctx;
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    const ray = new THREE.Raycaster(from, dir.normalize(), 0.5, len - 1.2);
    const hits = ray.intersectObjects(env.children, true);
    for (const h of hits) {
        let o = h.object, top = o;
        while (top.parent && top.parent !== env) top = top.parent;
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!m || (m.transparent && m.opacity < 0.5) || (m.transparent && m.depthWrite === false)) continue;
        if (top.userData && top.userData.occNow !== undefined && top.userData.occNow < 0.5) continue;
        if (top.userData && (top.userData.walkers || top.userData.moving)) continue;
        if (h.point.y < 0.4) continue;                       // the ground under the token
        const k = top.userData && top.userData.kit;
        return k ? `${k.model}#${k.seed}` : (top.name || top.type);
    }
    return null;
}

module.exports = { clashCheck, blockedRay };

// ============================================================
// The browser run
// ============================================================
if (require.main === module) (async () => {
    const { chromium } = require('/opt/node22/lib/node_modules/playwright');
    const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
    const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
    const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'];
    const pass = [], fail = [];
    const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const errors = [];

    async function open(query) {
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
        page.on('pageerror', e => errors.push(e.message));
        await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
        await page.goto(BASE + query, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
        await page.addScriptTag({ content: AGENT });
        await page.evaluate(() => window.__QA.bind());
        await page.evaluate(() => window.__QA.startRun({ mode: 'pass', map: 'city_circuit', players: 4, rounds: 12 }));
        return page;
    }
    const src = `(${clashCheck.toString()})`;
    const raySrc = `(${blockedRay.toString()})`;

    // ---- 1. the scene check, meshes kept apart (?noopt) so each is named ----
    const p1 = await open('?noopt');
    await p1.waitForFunction(() => { const s = window.__QA.snapshot().gameState; return s && s !== 'SETUP'; }, null, { timeout: 120000 }).catch(() => {});
    await p1.waitForTimeout(1500);
    const res = await p1.evaluate(async ({ src }) => {
        const R = await import('/src/engine/Renderer.js');
        const A = await import('/src/config/ActiveMap.js');
        const S = (await import('/src/core/GameState.js')).state;
        const THREE = window.THREE;
        // A build without qaWalkerPaths (before this fix): watch the walkers
        // walk instead, twelve looks a second apart.
        let walkerPaths = null;
        if (!R.qaWalkerPaths) {
            const env = R.getScene().children.filter(c => c.children && c.children.length > 50).sort((a, b) => b.children.length - a.children.length)[0];
            const bodies = env.children.find(o => o.isInstancedMesh && o.geometry.type === 'CylinderGeometry' && o.geometry.parameters.radiusTop === 0.3);
            if (bodies) {
                walkerPaths = Array.from({ length: bodies.count }, () => []);
                const m = new THREE.Matrix4(), v = new THREE.Vector3();
                for (let k = 0; k < 12; k++) {
                    for (let i = 0; i < bodies.count; i++) { bodies.getMatrixAt(i, m); v.setFromMatrixPosition(m); walkerPaths[i].push([v.x, v.z]); }
                    await new Promise(r => setTimeout(r, 1000));
                }
                bodies.userData.walkers = true;
                env.children.forEach(o => { if (o.isInstancedMesh && o !== bodies && o.count === bodies.count) o.userData.walkers = true; });
            }
        }
        const out = (0, eval)(src)({ R, A, S, THREE, walkerPaths });
        delete out.env;
        return out;
    }, { src });
    console.log(`scenery items ${res.items}, road segments ${res.segs}, tiles ${res.tiles}, walkers ${res.walkers} (${res.walkerPoints} path points)`);

    // ---- 2. the opening shot and the play camera, the real (optimised) build ----
    const p2 = await open('');
    // The last frame of the opening sweep is the opening shot: it stays on
    // screen for the whole city briefing.
    await p2.waitForFunction(() => document.getElementById('city-briefing') && getComputedStyle(document.getElementById('city-briefing')).display !== 'none', null, { timeout: 120000 }).catch(() => {});
    await p2.waitForTimeout(800);
    const lens = () => p2.evaluate(async ({ raySrc }) => {
        const R = await import('/src/engine/Renderer.js');
        const A = await import('/src/config/ActiveMap.js');
        const S = (await import('/src/core/GameState.js')).state;
        const THREE = window.THREE;
        const env = R.getScene().children.filter(c => c.children && c.children.length > 50).sort((a, b) => b.children.length - a.children.length)[0];
        const cam = R.getCamera();
        const at = cam.position.clone();
        // Inside a mesh: the lens inside any scenery box.
        let inside = null;
        const inv = new THREE.Matrix4(), v = new THREE.Vector3();
        env.updateMatrixWorld(true);
        env.traverse(o => {
            if (inside || !o.isMesh || o.isInstancedMesh || !o.geometry) return;
            if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
            inv.copy(o.matrixWorld).invert();
            v.copy(at).applyMatrix4(inv);
            if (o.geometry.boundingBox.containsPoint(v)) inside = o.name || o.geometry.type;
        });
        const ray = (0, eval)(raySrc);
        const blocked = [[0, 1, 0], [0, 4, 0]].map(p => ray({ THREE, env }, at, new THREE.Vector3(...p))).filter(Boolean);
        return { at: at.toArray().map(n => +n.toFixed(1)), inside, blocked, state: S.cameraState };
    }, { raySrc });
    const opening = await lens();
    await p2.screenshot({ path: path.join(__dirname, 'shot-cityclash-opening.png') });
    console.log('opening shot', JSON.stringify(opening));
    ok('the opening shot\'s camera is not inside a mesh', !opening.inside, opening.inside || '');
    ok('the opening shot sees the middle of the board', !opening.blocked.length, opening.blocked.join(', '));

    // Into play: briefing closed, then the board is frozen and the camera is
    // walked round the districts on the active token.
    await p2.evaluate(() => { const b = document.getElementById('btn-cb-start'); if (b) b.click(); });
    // The shots between Start and the first roll (Caleb's first picture is
    // one of these): the lens must not sit inside or behind a building.
    const startBad = [];
    for (const [i, ms] of [[0, 400], [1, 1200], [2, 2600]]) {
        await p2.waitForTimeout(ms - (i ? [400, 1200, 2600][i - 1] : 0));
        const l = await lens();
        console.log(`after Start +${ms} ms`, JSON.stringify(l));
        if (l.inside) startBad.push(`+${ms} ms inside ${l.inside}`);
        await p2.screenshot({ path: path.join(__dirname, `shot-cityclash-start-${i}.png`) });
    }
    ok('the camera after Start is never inside a mesh', !startBad.length, startBad.join(', '));
    await p2.waitForFunction(() => window.__QA.snapshot().gameState === 'PRE_ROLL', null, { timeout: 120000 }).catch(() => {});
    await p2.evaluate(async () => (await import('/src/core/Director.js')).pause());
    const perf0 = await p2.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        await new Promise(r => setTimeout(r, 600));
        return R.getRenderInfo();
    });
    const stops = await p2.evaluate(async () => {
        const A = await import('/src/config/ActiveMap.js');
        const out = [];
        A.roads().forEach(r => { const ids = r.nodes.filter(id => !A.isJunction(id)); for (let i = 0; i < ids.length; i += 2) out.push(ids[i]); });
        return out;
    });
    const blocked = [];
    let looked = 0;
    for (const id of stops) {
        const r = await p2.evaluate(async ({ id, raySrc }) => {
            const R = await import('/src/engine/Renderer.js');
            const A = await import('/src/config/ActiveMap.js');
            const S = (await import('/src/core/GameState.js')).state;
            const THREE = window.THREE;
            const p = S.players[S.activePlayer];
            const g = A.graph();
            p.pos = id;
            R.placeToken(p, id);
            const nx = (g[id].next || [])[0];
            if (nx) R.aimAlongRoad(id, nx);
            S.cameraState = 'FOLLOW';
            R.snapCameraToActive();
            for (let i = 0; i < 40 && !R.followCameraSettled(); i++) await new Promise(r => setTimeout(r, 100));
            await new Promise(r => setTimeout(r, 900));         // the fade has time to run
            const env = R.getScene().children.filter(c => c.children && c.children.length > 50).sort((a, b) => b.children.length - a.children.length)[0];
            const cam = R.getCamera().position.clone();
            const tok = p.mesh.position.clone();
            const ray = (0, eval)(raySrc);
            const hit = [1.0, 2.0].map(h => ray({ THREE, env }, cam, tok.clone().setY(tok.y + h))).filter(Boolean);
            return { district: g[id].district, hit: hit[0] || null };
        }, { id, raySrc });
        looked++;
        if (r.hit) { blocked.push(`${id}: ${r.hit}`); res.byDistrict[r.district] = res.byDistrict[r.district] || { track: 0, tile: 0, overlap: 0, walker: 0, camera: 0, lawn: 0 }; res.byDistrict[r.district].camera++; }
        if (/_(2|6)$/.test(id) || id === 'r1') await p2.screenshot({ path: path.join(__dirname, `shot-cityclash-play-${id}.png`) });
    }
    res.list.camera = blocked;

    // ---- pictures from the City Map explorer, framed like Caleb's ----
    const mapShots = { fin: ['fin_2', 'fin_6'], ba: ['ba_3', 'ba_8'], shop: ['shop_3', 'shop_7'], ind: ['ind_2', 'ind_5'], ring: ['r1', 'r12'] };
    await p2.evaluate(async () => { (await import('/src/ui/UIManager.js')).openMap(); });
    await p2.waitForTimeout(600);
    for (const [d, ids] of Object.entries(mapShots)) for (const id of ids) {
        await p2.evaluate(async (id) => {
            const R = await import('/src/engine/Renderer.js');
            R.setMapCameraTarget(id, 26, 20);
        }, id);
        await p2.waitForTimeout(1400);
        await p2.screenshot({ path: path.join(__dirname, `shot-cityclash-map-${d}-${id}.png`) });
    }
    // The road-spanning pieces Caleb pictured (alley walls and washing line,
    // market banner, ticker arch, pipe bridge, gantry), wherever they now stand.
    const spans = await p2.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const env = R.getScene().children.filter(c => c.children && c.children.length > 50).sort((a, b) => b.children.length - a.children.length)[0];
        return env.children.filter(c => c.userData.kit && /^span-/.test(c.userData.kit.model) && !c.userData.kit.seed)
            .map(c => ({ model: c.userData.kit.model, x: c.position.x, z: c.position.z }));
    });
    for (const sp of spans) {
        await p2.evaluate(async (sp) => {
            const R = await import('/src/engine/Renderer.js');
            const THREE = window.THREE;
            // Stand off towards the middle, as Caleb's phone did.
            const out = new THREE.Vector3(sp.x, 0, sp.z).normalize();
            R.mapCamera.targetLook.set(sp.x, 0, sp.z);
            R.mapCamera.targetPos.set(sp.x - out.x * 18, 24, sp.z - out.z * 18);
            R.mapCamera.dragCamStart.copy(R.mapCamera.targetPos);
            R.mapCamera.dragLookStart.copy(R.mapCamera.targetLook);
        }, sp);
        await p2.waitForTimeout(1400);
        await p2.screenshot({ path: path.join(__dirname, `shot-cityclash-span-${sp.model}.png`) });
    }
    const perf1 = await p2.evaluate(async () => (await import('/src/engine/Renderer.js')).getRenderInfo());

    // ---- report ----
    const D = ['fin', 'ba', 'shop', 'ind', 'ring', 'civic'];
    const tot = { track: 0, tile: 0, overlap: 0, walker: 0, camera: 0, lawn: 0 };
    console.log('district   track  tile  overlap  walker  camera  lawn');
    D.concat(Object.keys(res.byDistrict).filter(k => !D.includes(k))).forEach(d => {
        const c = res.byDistrict[d] || { track: 0, tile: 0, overlap: 0, walker: 0, camera: 0, lawn: 0 };
        Object.keys(tot).forEach(k => { tot[k] += c[k]; });
        console.log(`${d.padEnd(10)} ${String(c.track).padStart(5)} ${String(c.tile).padStart(5)} ${String(c.overlap).padStart(8)} ${String(c.walker).padStart(7)} ${String(c.camera).padStart(7)} ${String(c.lawn || 0).padStart(5)}`);
    });
    Object.entries(res.list).forEach(([k, l]) => { if (l.length) { console.log(`${k.toUpperCase()} (${l.length}):`); l.slice(0, 40).forEach(s => console.log('  ' + s)); } });
    console.log(`play camera: ${looked} spaces looked at, ${blocked.length} blocked`);
    console.log('render info at the first roll:', JSON.stringify(perf0), 'after the tour:', JSON.stringify(perf1));
    ok('nothing stands on the track', tot.track === 0, `${tot.track} pieces`);
    ok('nothing stands on or over a tile', tot.tile === 0, `${tot.tile} pieces`);
    ok('no big piece runs through another', tot.overlap === 0, `${tot.overlap} pairs`);
    ok('the civic lawn\'s edge is clear of buildings', tot.lawn === 0, `${tot.lawn} pieces`);
    ok('every peg person keeps to the pavement', res.walkers > 0 && tot.walker === 0, `${tot.walker} of ${res.walkers} walkers`);
    ok('the play camera sees the token at every space looked at', looked > 20 && blocked.length === 0, `${blocked.length} of ${looked}`);
    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`CITYCLASH ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
