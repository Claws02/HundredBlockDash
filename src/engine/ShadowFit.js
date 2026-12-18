// ============================================================
// SHADOW FIT — the sun's shadow map spent on what the camera can see.
//
// City Circuit's sun used one 2048² shadow map spread over the whole city
// (±100 units): 0.1 units a texel, stretched half as much again along the
// ground by the low sun. From the play camera or the City Map at a district,
// that is two or three screen pixels a texel, and every shadow came out
// stair-stepped and smeared (Caleb's screenshots, Dec 18).
//
// Same map, same light, same casters; the window moves instead. Each frame:
//
//   1. the camera's view of the ground is taken from its corner rays (on the
//      ground and at roof height, cut off DIST_PER_HEIGHT × camera height away
//      so a camera looking at the horizon does not ask for the whole world);
//   2. that footprint is boxed in the light's own frame, padded for the
//      shadow filter and for walls standing at the edge;
//   3. each half-size is rounded UP to a fixed ladder of sizes, so texels only
//      change size when the view really changes (zooming the map, a camera
//      cut) and not as the camera turns a corner;
//   4. the window's corner is snapped to whole texels, so panning slides the
//      window under the scene a texel at a time and nothing shimmers.
//
// The light never moves (its direction is the lighting); only the shadow
// camera's left/right/top/bottom and near/far change, and only when they
// round to something new. No allocation per frame.
// ============================================================

const DIST_PER_HEIGHT = 3.3;  // footprint cut-off: 86 units from the play camera, under the HUD
const ROOF_Y = 18;            // second plane the corner rays are cut at: walls and roofs that take shadows
const PAD = 3;                // units round the box: the filter's reach and a little wall
const MIN_HALF = 12;          // the tightest window, for a camera right down at the board
const MAX_HALF = 140;         // the loosest: the whole city (the map overview)
const DEPTH_HALF = 250;       // casters this far toward the sun still reach the window
const STEP = Math.pow(2, 0.25);   // size ladder: 19% a rung

let THREE_ = null;
let _sun = null, _maxHalf = MAX_HALF, _on = true, _orig = null;
const _st = { hx: 0, hy: 0, l: 0, r: 0, b: 0, t: 0, n: 0, f: 0 };
let _inv = null, _v = null, _p = null, _dir = null, _gp = null;
const _ndc = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 1], [0, -1]];

/** Hand the fitter the sun it is to steer. `maxHalf` caps the window. */
export function attach(sun, opts = {}) {
    THREE_ = window.THREE;
    _sun = sun;
    _maxHalf = opts.maxHalf || MAX_HALF;
    _st.hx = _st.hy = 0; _st.l = _st.r = _st.b = _st.t = _st.n = _st.f = 0;
    _on = true;
    const c0 = sun.shadow.camera;
    _orig = { l: c0.left, r: c0.right, b: c0.bottom, t: c0.top, n: c0.near, f: c0.far };
    _inv = new THREE_.Matrix4(); _v = new THREE_.Vector3(); _p = new THREE_.Vector3();
    _dir = new THREE_.Vector3(); _gp = new THREE_.Vector3();
    // The light's frame. The light and its target never move, so this is the
    // same matrix the shadow pass builds every frame.
    const cam = sun.shadow.camera;
    cam.position.copy(sun.position);
    cam.lookAt(sun.target.position);
    cam.updateMatrixWorld(true);
    _inv.copy(cam.matrixWorldInverse);
}

export function detach() { _sun = null; }

/** QA: switch the fit off, putting back the fixed window the sun was made with. */
export function setEnabled(on) {
    _on = !!on;
    if (_on || !_sun || !_orig) return;
    const c = _sun.shadow.camera;
    c.left = _orig.l; c.right = _orig.r; c.bottom = _orig.b; c.top = _orig.t; c.near = _orig.n; c.far = _orig.f;
    c.updateProjectionMatrix();
    _st.hx = _st.hy = 0; _st.l = NaN;
}

/** QA: the window as last fitted. */
export function qaState() { return _sun ? { on: _on, ..._st } : null; }

// The smallest rung that holds `need`. A window grows the moment the view
// needs it to; it shrinks only once the smaller rung has been enough for
// SHRINK_MS without a break, so it settles on the tightest fit once the
// camera stops (after a map pan or a camera flight) and never flaps between
// two rungs while a turn is being taken.
const SHRINK_MS = 300;
function _rung(need, prev, axis, now) {
    let h = MIN_HALF;
    while (h < need && h < _maxHalf) h *= STEP;
    h = Math.min(h, _maxHalf);
    if (!prev || h >= prev) { _shrink[axis] = 0; return h; }
    if (!_shrink[axis]) { _shrink[axis] = now; return prev; }
    if (now - _shrink[axis] < SHRINK_MS) return prev;
    _shrink[axis] = 0;
    return h;
}
const _shrink = [0, 0];

/** Fit the sun's shadow window to what `camera` sees. Call before rendering. */
export function fit(camera) {
    if (!_sun || !_on || !camera) return;
    const sc = _sun.shadow.camera;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    camera.updateMatrixWorld();
    const cp = camera.position;
    const reach = Math.max(20, Math.abs(cp.y) * DIST_PER_HEIGHT);
    const add = p => {
        _v.copy(p).applyMatrix4(_inv);
        if (_v.x < minX) minX = _v.x; if (_v.x > maxX) maxX = _v.x;
        if (_v.y < minY) minY = _v.y; if (_v.y > maxY) maxY = _v.y;
        if (_v.z < minZ) minZ = _v.z; if (_v.z > maxZ) maxZ = _v.z;
    };
    for (let i = 0; i < _ndc.length; i++) {
        _dir.set(_ndc[i][0], _ndc[i][1], 0.5).unproject(camera).sub(cp).normalize();
        const hLen = Math.hypot(_dir.x, _dir.z) || 1e-6;
        for (let k = 0; k < 2; k++) {
            const y = k ? ROOF_Y : 0;
            if (k && cp.y <= y + 0.5) continue;
            // Where the ray meets this plane, or the cut-off if that is nearer.
            let t = _dir.y < -1e-4 ? (y - cp.y) / _dir.y : Infinity;
            if (t * hLen > reach) t = reach / hLen;
            _p.copy(cp).addScaledVector(_dir, t);
            _p.y = y;
            add(_p);
        }
    }
    // The ground straight under the camera, so a camera looking straight
    // down (the overview) still boxes its own middle.
    _gp.set(cp.x, 0, cp.z); add(_gp);
    if (!isFinite(minX)) return;

    const n = _sun.shadow.mapSize.x, m = _sun.shadow.mapSize.y;
    const now = performance.now();
    const hx = _rung((maxX - minX) / 2 + PAD, _st.hx, 0, now);
    const hy = _rung((maxY - minY) / 2 + PAD, _st.hy, 1, now);
    const tx = 2 * hx / n, ty = 2 * hy / m;
    // Centre the window on the box, on the texel grid.
    const cx = Math.round((minX + maxX) / 2 / tx) * tx;
    const cy = Math.round((minY + maxY) / 2 / ty) * ty;
    // Depth: the light looks down -z. Centre a fixed-depth slab on the box so
    // the bias means the same distance everywhere; step it in whole units.
    const cz = Math.round(-(minZ + maxZ) / 2 / 10) * 10;
    const l = cx - hx, r = cx + hx, b = cy - hy, t = cy + hy;
    const nr = cz - DEPTH_HALF, fr = cz + DEPTH_HALF;
    if (l === _st.l && r === _st.r && b === _st.b && t === _st.t && nr === _st.n && fr === _st.f) return;
    _st.hx = hx; _st.hy = hy; _st.l = l; _st.r = r; _st.b = b; _st.t = t; _st.n = nr; _st.f = fr;
    sc.left = l; sc.right = r; sc.bottom = b; sc.top = t; sc.near = nr; sc.far = fr;
    sc.updateProjectionMatrix();
}
