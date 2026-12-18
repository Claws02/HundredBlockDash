// ============================================================
// SCENERY CLEAR — the last word on where City scenery may stand.
//
// Caleb's December pictures: Back Alley's brick walls standing on the track
// with tiles against them, the washing line over a tile, Financial's ticker
// arch with a leg beside a tile and a planter under the other, Construction's
// pipe bridge over a tile, the Market banner through an HQ dome, stalls,
// kiosks, cones and crates crowding the tiles. The earlier passes in
// Renderer.js (_kerbAlign, _clearOfTrack, _separateScenery) measured a narrow
// corridor at token height and left the overhead spans alone, so a span could
// stand anywhere the map editor dropped it.
//
// This runs after them, on every item a layout placed, and measures each
// piece the way it is drawn: every mesh's own box, turned and placed as the
// mesh is, not a footprint table.
//
//   1. SPANS cross the road at right angles, on a stretch of road long enough
//      that nothing they hold reaches a tile: the long roads into and out of a
//      district, or between two ring spaces. Legs (and Back Alley's walls)
//      stand clear of every road; only what is overhead (above OVERHEAD)
//      crosses it. A span goes to the nearest such place to where the editor
//      put it, and nowhere it would stand in a building.
//   2. EVERY OTHER PIECE keeps CLEAR_ROAD from every road at any height a
//      token could reach, CLEAR_TILE from every space at any height, and out of
//      the spans and the buildings. A piece that is in the way is slid out the
//      shortest way; one with no clear spot near is taken out.
//
// Deterministic (no randomness, same order every time), so every phone in an
// online match builds the same city. Runs once at build: no per-frame cost.
// ============================================================

export const CLEAR_ROAD = 3.25;   // from the road line: tile 1.6, four seats, a token's width, a margin
export const CLEAR_TILE = 3.65;   // from a space's centre, at any height (its icon, an HQ dome)
export const OVERHEAD   = 4.6;    // a mesh wholly above this may cross a road (a span's deck)
const PIECE_GAP = 0.6;              // from a space's own piece beside it (a shop's stall)
const GROUND = 0.3;               // kerbs, slabs and painted lines are below this
const PUSH_MAX = 9;               // slides before a piece counts as having no clear spot

const _v = new THREE.Vector3(), _inv = new THREE.Matrix4(), _m = new THREE.Matrix4(), _box = new THREE.Box3();

// ---- geometry ---------------------------------------------------------------

function _hull(P) {
    P.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 1e-9) lo.pop(); lo.push(p); }
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 1e-9) up.pop(); up.push(p); }
    up.pop(); lo.pop();
    return lo.concat(up);
}

function _segDist(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2));
    return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

function _inside(x, z, H) {
    if (H.length < 3) return false;
    let s = 0;
    for (let i = 0; i < H.length; i++) {
        const a = H[i], b = H[(i + 1) % H.length];
        const c = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
        if (Math.abs(c) < 1e-12) continue;
        if (!s) s = Math.sign(c); else if (Math.sign(c) !== s) return false;
    }
    return true;
}

function _ptHull(x, z, H) {
    if (_inside(x, z, H)) return 0;
    let d = Infinity;
    for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; d = Math.min(d, _segDist(x, z, a[0], a[1], b[0], b[1])); }
    return d;
}

function _crosses(ax, az, bx, bz, c, d) {
    const o = (px, pz, qx, qz, rx, rz) => Math.sign((qx - px) * (rz - pz) - (qz - pz) * (rx - px));
    return o(ax, az, bx, bz, c[0], c[1]) !== o(ax, az, bx, bz, d[0], d[1]) &&
           o(c[0], c[1], d[0], d[1], ax, az) !== o(c[0], c[1], d[0], d[1], bx, bz);
}

// Distance from a road segment to a hull (0 if they touch), and the nearest
// point of the road to the hull.
function _segHull(s, H) {
    if (_inside(s.ax, s.az, H) || _inside(s.bx, s.bz, H)) return 0;
    let d = Infinity;
    for (let i = 0; i < H.length; i++) {
        const a = H[i], b = H[(i + 1) % H.length];
        if (_crosses(s.ax, s.az, s.bx, s.bz, a, b)) return 0;
        d = Math.min(d, _segDist(a[0], a[1], s.ax, s.az, s.bx, s.bz), _segDist(s.ax, s.az, a[0], a[1], b[0], b[1]), _segDist(s.bx, s.bz, a[0], a[1], b[0], b[1]));
    }
    return d;
}

// The shortest horizontal push that moves hull B off hull A (separating axes),
// or null if they are apart.
function _mtv(A, B) {
    let best = null;
    const test = (H) => {
        for (let i = 0; i < H.length; i++) {
            const a = H[i], b = H[(i + 1) % H.length];
            let nx = a[1] - b[1], nz = b[0] - a[0];
            const L = Math.hypot(nx, nz); if (L < 1e-9) continue;
            nx /= L; nz /= L;
            let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
            A.forEach(p => { const d = p[0] * nx + p[1] * nz; a0 = Math.min(a0, d); a1 = Math.max(a1, d); });
            B.forEach(p => { const d = p[0] * nx + p[1] * nz; b0 = Math.min(b0, d); b1 = Math.max(b1, d); });
            const o = Math.min(a1, b1) - Math.max(a0, b0);
            if (o <= 0) return false;
            // Push B the way it is already off-centre.
            const sgn = (b0 + b1) / 2 >= (a0 + a1) / 2 ? 1 : -1;
            const depth = sgn > 0 ? a1 - b0 : b1 - a0;
            if (!best || depth < best.depth) best = { depth, nx: nx * sgn, nz: nz * sgn };
        }
        return true;
    };
    if (A.length < 3 || B.length < 3) return null;
    if (!test(A) || !test(B)) return null;
    return best;
}

/** Every mesh of an item as a turned box in the parent's frame: XZ hull and height span. */
export function meshBoxes(g, parent) {
    parent.updateMatrixWorld(true);
    _inv.copy(parent.matrixWorld).invert();
    const out = [];
    g.updateMatrixWorld(true);
    g.traverse(o => {
        if (!o.isMesh || !o.visible || !o.geometry) return;
        const mat = Array.isArray(o.material) ? o.material[0] : o.material;
        if (mat && mat.transparent && mat.depthWrite === false) return;      // steam, glow: air
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox;
        if (bb.isEmpty()) return;
        _m.multiplyMatrices(_inv, o.matrixWorld);
        const P = [];
        let y0 = Infinity, y1 = -Infinity;
        for (let k = 0; k < 8; k++) {
            _v.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(_m);
            P.push([_v.x, _v.z]);
            y0 = Math.min(y0, _v.y); y1 = Math.max(y1, _v.y);
        }
        if (y1 <= GROUND) return;
        out.push({ hull: _hull(P), y0, y1 });
    });
    return out;
}

// ---- the measure ------------------------------------------------------------

// The XZ box round a list of boxes: [x0, z0, x1, z1].
function _aabb(boxes) {
    const r = [Infinity, Infinity, -Infinity, -Infinity];
    for (const b of boxes) for (const p of b.hull) {
        if (p[0] < r[0]) r[0] = p[0]; if (p[1] < r[1]) r[1] = p[1];
        if (p[0] > r[2]) r[2] = p[0]; if (p[1] > r[3]) r[3] = p[1];
    }
    return r;
}
const _far = (a, b, gap) => a[0] > b[2] + gap || b[0] > a[2] + gap || a[1] > b[3] + gap || b[1] > a[3] + gap;

// The worst way an item's boxes break the rules, and which way is out.
function _worst(boxes, ctx, obstacles, self) {
    let worst = null;
    const take = (depth, nx, nz, why) => { if (depth > 0.02 && (!worst || depth > worst.depth)) worst = { depth, nx, nz, why }; };
    // Only what is near enough to matter is measured.
    const box = _aabb(boxes);
    const segs = ctx.segs.filter(s => !_far(box, s.box, CLEAR_ROAD));
    const tiles = ctx.tiles.filter(t => !_far(box, [t.x, t.z, t.x, t.z], CLEAR_TILE));
    const pieces = (ctx.pieces || []).filter(t => !_far(box, [t.x, t.z, t.x, t.z], t.r + PIECE_GAP));
    const obs = obstacles.filter(o => o.owner !== self && !_far(box, o.box, 0.05));
    if (!segs.length && !tiles.length && !pieces.length && !obs.length) return null;
    for (const b of boxes) {
        let cx = 0, cz = 0; b.hull.forEach(p => { cx += p[0]; cz += p[1]; }); cx /= b.hull.length; cz /= b.hull.length;
        if (b.y0 < OVERHEAD) for (const s of segs) {
            const d = _segHull(s, b.hull);
            if (d >= CLEAR_ROAD) continue;
            // Away from the road: from its nearest point to the box's centre.
            const dx = s.bx - s.ax, dz = s.bz - s.az, L2 = dx * dx + dz * dz || 1;
            const t = Math.max(0, Math.min(1, ((cx - s.ax) * dx + (cz - s.az) * dz) / L2));
            let nx = cx - (s.ax + dx * t), nz = cz - (s.az + dz * t);
            let L = Math.hypot(nx, nz);
            if (L < 1e-3) { nx = -dz; nz = dx; L = Math.hypot(nx, nz) || 1; if (nx * cx + nz * cz < 0) { nx = -nx; nz = -nz; } }
            // A box across the road line has further to go than its gap says.
            const reach = d === 0 ? Math.max(0, Math.max(...b.hull.map(p => -((p[0] - cx) * nx + (p[1] - cz) * nz) / L)) - L) : 0;
            take(CLEAR_ROAD - d + reach, nx / L, nz / L, 'road');
        }
        for (const t of tiles) {
            const d = _ptHull(t.x, t.z, b.hull);
            if (d >= CLEAR_TILE) continue;
            let nx = cx - t.x, nz = cz - t.z, L = Math.hypot(nx, nz);
            if (L < 1e-3) { nx = t.x; nz = t.z; L = Math.hypot(nx, nz) || 1; }
            const reach = d === 0 ? Math.max(0, Math.max(...b.hull.map(p => -((p[0] - cx) * nx + (p[1] - cz) * nz) / L)) - L) : 0;
            take(CLEAR_TILE - d + reach, nx / L, nz / L, 'tile');
        }
        for (const t of pieces) {
            const d = _ptHull(t.x, t.z, b.hull), want = t.r + PIECE_GAP;
            if (d >= want) continue;
            let nx = cx - t.x, nz = cz - t.z, L = Math.hypot(nx, nz);
            if (L < 1e-3) { nx = t.x; nz = t.z; L = Math.hypot(nx, nz) || 1; }
            const reach = d === 0 ? Math.max(0, Math.max(...b.hull.map(p => -((p[0] - cx) * nx + (p[1] - cz) * nz) / L)) - L) : 0;
            take(want - d + reach, nx / L, nz / L, 'stall');
        }
        for (const ob of obs) {
            for (const q of ob.boxes) {
                if (q.y1 <= b.y0 || b.y1 <= q.y0) continue;
                const hit = _mtv(q.hull, b.hull);
                if (hit) take(hit.depth + 0.15, hit.nx, hit.nz, ob.model);
            }
        }
    }
    return worst;
}

// ---- spans ------------------------------------------------------------------

// Where a span may cross: points along each road of its district, from one
// space (or junction) to the next, sampled every metre. Nearest the editor's
// spot first.
function _spanSpots(district, ctx, x, z) {
    const spots = [];
    ctx.roads.filter(r => r.district === district).forEach(r => {
        for (let i = 1; i < r.pts.length; i++) {
            const a = r.pts[i - 1], b = r.pts[i];
            const L = Math.hypot(b.x - a.x, b.z - a.z);
            for (let s = 1; s < L; s += 1) {
                const t = s / L;
                const px = a.x + (b.x - a.x) * t, pz = a.z + (b.z - a.z) * t;
                spots.push({ x: px, z: pz, ux: (b.x - a.x) / L, uz: (b.z - a.z) / L, d: Math.hypot(px - x, pz - z) });
            }
        }
    });
    return spots.sort((p, q) => p.d - q.d || p.x - q.x || p.z - q.z);
}

function _placeSpan(g, parent, ctx, solids, log) {
    const model = g.userData.kit.model;
    const district = model.slice(5);
    const from = [g.position.x, g.position.z, g.rotation.y];
    for (const sp of _spanSpots(district, ctx, g.position.x, g.position.z)) {
        g.position.x = sp.x; g.position.z = sp.z;
        g.rotation.y = Math.atan2(sp.ux, sp.uz);          // local z along the road: legs either side
        const boxes = meshBoxes(g, parent);
        if (_worst(boxes, ctx, solids, g)) continue;
        log.push({ model, from: from.map(n => +n.toFixed(2)), to: [g.position.x, g.position.z, g.rotation.y].map(n => +n.toFixed(2)) });
        return boxes;
    }
    log.push({ model, from: from.map(n => +n.toFixed(2)), removed: true });
    parent.remove(g);
    return null;
}

// ---- the pass ---------------------------------------------------------------

const _ob = (owner, model, rank, boxes) => ({ owner, model, rank, boxes, box: _aabb(boxes) });
const _rankOf = m => m.startsWith('span-') ? 4 : m.startsWith('lm-') ? 3
    : /^(fin|ba|shop|ind|ring)$/.test(m) ? 2 : 1;

/**
 * Settle every layout item: spans onto the road, everything else off the road,
 * off the tiles and out of the spans and buildings.
 *   ctx.roads  [{ district, pts: [{ x, z }] }]  each road, space by space
 *   ctx.tiles  [{ x, z }]                        every space (not the junctions)
 *   ctx.pieces [{ x, z, r }]                     what stands beside a space (a shop's stall)
 * Returns the log of what moved or was taken out.
 */
export function settleScenery(placed, parent, ctx) {
    const log = [];
    ctx.segs = [];
    ctx.roads.forEach(r => { for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i];
        ctx.segs.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, box: [Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z)] });
    } });
    const items = placed.filter(g => g.parent === parent && g.userData.kit).map(g => ({ g, model: g.userData.kit.model, rank: _rankOf(g.userData.kit.model) + (g.userData.kit.hq ? 0.5 : 0) }));

    // Buildings, landmarks, trees and lamps a span must not stand in.
    const fixed = items.filter(e => e.rank >= 2 || /^(tree|lamp)$/.test(e.model))
        .map(e => _ob(e.g, e.model, e.rank, meshBoxes(e.g, parent)));
    const spans = [];
    items.filter(e => e.rank === 4).forEach(e => {
        const boxes = _placeSpan(e.g, parent, ctx, fixed.concat(spans), log);
        if (boxes) spans.push(_ob(e.g, e.model, 4, boxes));
    });

    // Everything else, most important first, so a prop moves round a building
    // that has already found its place.
    const rest = items.filter(e => e.rank < 4).sort((a, b) => b.rank - a.rank);
    const settled = spans.slice();
    rest.forEach(e => {
        const g = e.g;
        if (g.parent !== parent) return;
        const from = [g.position.x, g.position.z];
        // Only what outranks it, or stood first at its rank, can push it.
        const obs = settled.filter(o => o.rank >= e.rank);
        let boxes = meshBoxes(g, parent);
        let moved = false;
        for (let k = 0; k < PUSH_MAX; k++) {
            const w = _worst(boxes, ctx, obs, g);
            if (!w) break;
            if (e.rank >= 3) { k = PUSH_MAX; break; }                 // a landmark is not moved
            g.position.x += w.nx * w.depth; g.position.z += w.nz * w.depth;
            boxes = meshBoxes(g, parent);
            moved = true;
        }
        if (_worst(boxes, ctx, obs, g)) {
            if (e.rank >= 3) { log.push({ model: e.model, from, stuck: true }); settled.push(_ob(g, e.model, e.rank, boxes)); return; }
            log.push({ model: e.model, from: from.map(n => +n.toFixed(2)), removed: true });
            parent.remove(g);
            return;
        }
        if (moved) log.push({ model: e.model, from: from.map(n => +n.toFixed(2)), to: [+g.position.x.toFixed(2), +g.position.z.toFixed(2)] });
        settled.push(_ob(g, e.model, e.rank, boxes));
    });
    return log;
}
