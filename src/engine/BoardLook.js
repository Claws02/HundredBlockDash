// ============================================================
// BOARD LOOK — light, colour and contact shadows for the board (both maps).
// ============================================================
//
// The board was drawn with three's defaults: every colour in the game written
// as an sRGB hex and lit as if it were linear, written straight to the screen
// with no tone mapping. Lit surfaces came back as one flat value, shadows had
// no depth, and the ground read as a bright sheet of paper.
//
// COLOUR MANAGEMENT. The board renderer now lights in linear space, writes
// sRGB, and tone maps with ACES. Every colour in the game is authored in sRGB,
// so each one is converted to linear the first time it is drawn by the board
// renderer (material colours, vertex and instance colours, colour maps). That
// keeps every material looking like what its author picked, and nothing
// anywhere had to be retuned by hand. It happens in one place: a hook on
// Object3D.onBeforeRender that does nothing for any other renderer (the
// character portraits, the minigame stage) and costs one property check per
// draw after the first frame. A colour the game sets again later (a lamp
// chasing, a ring retinted) is seen to have changed and converted again.
// Shader materials are left alone: they never decoded or encoded anything.
// Fog is applied after the output encoding in three r128, so the fog colours
// stay as written and still match the CSS sky behind the canvas.
//
// HEMISPHERE LIGHT. A sky colour from above and a ground colour from below,
// per realm and per district, so a surface's facing reads as shade.
//
// CONTACT SHADOWS. One soft round texture, one material. Every tile has a blob
// under it (one InstancedMesh for the whole board) and every token has one
// that follows it (a plain mesh each, two to four draws). They are what keeps
// the pieces on the board under Battery saver, where the shadow map is off.
//
// Nothing here animates by itself and nothing allocates per frame.
//
// ?lookoff turns all of it off, for before/after measurements (qa/boardlook.js).

export const LOOK = typeof location === 'undefined' || !/[?&]lookoff\b/.test(location.search);

// ---- Colour management ----

const _lin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const _doneAttrs = new WeakSet();
const _keepLinear = new WeakSet();     // textures and attributes that are multipliers, not colours
let _boardRenderer = null, _hooked = false;

/** Turn on linear lighting, sRGB output and ACES for the board renderer. */
export function setupRenderer(renderer, exposure = 1) {
    if (!LOOK || !renderer) return;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
    _boardRenderer = renderer;
    if (_hooked) return;
    _hooked = true;
    THREE.Object3D.prototype.onBeforeRender = function (r, _s, _c, geo, mat) {
        if (r === _boardRenderer && mat) _prepare(this, geo, mat);
    };
}

function _prepare(obj, geo, mat) {
    if (mat.isShaderMaterial) return;
    linMaterial(mat);
    if (mat.vertexColors && geo && geo.attributes && geo.attributes.color) _linAttr(geo.attributes.color);
    if (obj.isInstancedMesh && obj.instanceColor) _linAttr(obj.instanceColor);
}

function _linAttr(a) {
    if (_doneAttrs.has(a)) return;
    _doneAttrs.add(a);
    if (_keepLinear.has(a)) return;
    const arr = a.array, n = a.count, s = a.itemSize;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) arr[i * s + k] = _lin(arr[i * s + k]);
    a.needsUpdate = true;
}

function _linTex(t, m) {
    if (!t || t.encoding === THREE.sRGBEncoding || _keepLinear.has(t)) return;
    t.encoding = THREE.sRGBEncoding;
    m.needsUpdate = true;
}

/** Convert one material's colours to linear, once (and again if the game sets them anew). */
export function linMaterial(m) {
    if (!LOOK || !m || m.isShaderMaterial) return;
    const ud = m.userData;
    if (ud.__lt !== true) { ud.__lt = true; _linTex(m.map, m); _linTex(m.emissiveMap, m); }
    if (m.color) {
        const h = m.color.getHex();
        if (h !== ud.__lc) { ud.__srgb = h; m.color.convertSRGBToLinear(); ud.__lc = m.color.getHex(); }
    }
    if (m.emissive) {
        const h = m.emissive.getHex();
        if (h !== ud.__le) { m.emissive.convertSRGBToLinear(); ud.__le = m.emissive.getHex(); }
    }
}

/** The colour a material was authored with, for anything that reads it back. */
export function authoredHex(m) {
    return m && m.userData && m.userData.__srgb !== undefined ? m.userData.__srgb : (m && m.color ? m.color.getHex() : 0);
}

/** Lights and anything that sets its own onBeforeRender, converted once after a build. */
export function linTree(root) {
    if (!LOOK || !root) return;
    root.traverse(o => {
        if (o.isLight) {
            if (o.userData.__ll) return;
            o.userData.__ll = true;
            o.color.convertSRGBToLinear();
            if (o.groundColor) o.groundColor.convertSRGBToLinear();
            return;
        }
        if (!o.material) return;
        (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => _prepare(o, o.geometry, m));
    });
}

// ---- Hemisphere light, per realm and district ----

const HEMI = {
    // The sky carries each realm's accent glow (it used to be a point light).
    woods: { sky: 0xd8f0d0, ground: 0x2a3d1a },
    ember: { sky: 0xffb07a, ground: 0x4a1608 },
    fae:   { sky: 0xf0bfff, ground: 0x2c1440 },
    void:  { sky: 0xa8c2ff, ground: 0x10122e },
    city:  { sky: 0xdcecff, ground: 0x4a4238 },
};
export function makeHemi(isHBD) {
    const h = new THREE.HemisphereLight(0xffffff, 0x444444, isHBD ? 0.7 : 0.6);
    h.userData.__ll = true;           // tinted (and converted) by tintHemi
    tintHemi(h, isHBD ? 'woods' : 'city');
    return h;
}
/** key: a realm key, or 'city' (with the district's fog colour for the sky). */
export function tintHemi(h, key, sky) {
    if (!h) return;
    const t = HEMI[key] || HEMI.city;
    h.color.set(sky !== undefined && key === 'city' ? _mix(t.sky, sky, 0.35) : t.sky);
    h.groundColor.set(t.ground);
    h.color.convertSRGBToLinear(); h.groundColor.convertSRGBToLinear();
}
const _mc = new THREE.Color(), _mc2 = new THREE.Color();
function _mix(a, b, k) { return _mc.set(a).lerp(_mc2.set(b), k).getHex(); }

// ---- Painted ground ----

// A soft, tileable grey (0.72 to 1.0, kept linear) multiplied into the realm
// ground and the path: darker patches, lighter meadows and a fine grain, so
// the ground is never one flat value. Drawn once.
let _noiseTex = null;
export function groundNoise() {
    if (_noiseTex) return _noiseTex;
    const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d');
    x.fillStyle = 'rgb(232,232,232)'; x.fillRect(0, 0, S, S);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const blob = (cx, cy, r, rgb, a) => {
        for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
            const g = x.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
            g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(1, `rgba(${rgb},0)`);
            x.fillStyle = g; x.fillRect(cx + ox - r, cy + oy - r, r * 2, r * 2);
        }
    };
    for (let i = 0; i < 30; i++) blob(rnd() * S, rnd() * S, 22 + rnd() * 46, '110,110,110', 0.38);
    for (let i = 0; i < 24; i++) blob(rnd() * S, rnd() * S, 18 + rnd() * 40, '255,255,255', 0.45);
    for (let i = 0; i < 220; i++) blob(rnd() * S, rnd() * S, 2 + rnd() * 5, rnd() < 0.5 ? '140,140,140' : '255,255,255', 0.4);
    const img = x.getImageData(0, 0, S, S), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
        const v = Math.max(150, Math.min(255, d[i] + (rnd() - 0.5) * 30));
        d[i] = d[i + 1] = d[i + 2] = v;
    }
    x.putImageData(img, 0, 0);
    _noiseTex = new THREE.CanvasTexture(c);
    _noiseTex.wrapS = _noiseTex.wrapT = THREE.RepeatWrapping;
    _keepLinear.add(_noiseTex);              // a multiplier, not a colour
    return _noiseTex;
}

// Slow light-and-dark over the realm ground from world position: lighter
// meadows, darker patches, and a darker band toward the island's rim.
// Writes the shaded colour into out (an array of three). u is -1..1 across.
function _sm(a, b, v) { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); }
// Meadows lean warm (more red, a little less blue); patches go to the realm's
// own dark ground colour. Periods of 15 to 40 units, so the play camera,
// which sees about 60 units of ground, always has some of each in view.
const MEADOW_TINT = [1.75, 1.45, 1.0];
export function paintGround(base, dark, x, z, u, out) {
    const n1 = 0.5 + 0.32 * Math.sin(x * 0.19 + 1.3) * Math.sin(z * 0.16 - 0.4) + 0.18 * Math.sin((x - z) * 0.11 + 0.7);
    const n2 = 0.5 + 0.5 * Math.sin(x * 0.31 - z * 0.13 + 2.1) * Math.sin(z * 0.27 + x * 0.07);
    const meadow = 0.7 * _sm(0.5, 0.82, n1);
    const patch  = 0.65 * _sm(0.58, 0.9, n2);
    const rim    = 1 - 0.45 * _sm(0.45, 1.0, Math.abs(u));
    for (let k = 0; k < 3; k++) {
        const b = base[k] * 0.86, d = dark[k];
        let v = b + (Math.min(1, b * MEADOW_TINT[k] + 0.015) - b) * meadow;
        v = v + (d - v) * patch;
        out[k] = v * rim;
    }
    return out;
}

// ---- The Hundred Block Dash path ----

// A walkway under the tiles: a stone curb either side, a dark stripe inside
// it, and the realm's own surface down the middle.
const PATH = {
    woods: { mid: 0xa98d5e, stripe: 0x4a3826, curb: 0xa39a86 },
    ember: { mid: 0x4f362d, stripe: 0x1a100d, curb: 0xb8480c },
    fae:   { mid: 0x8f7bb8, stripe: 0x33204a, curb: 0xc7a9e6 },
    void:  { mid: 0x2e3570, stripe: 0x0a0c22, curb: 0x5c8fe0 },
};
export const PATH_HALF = 2.5;
// Across the path: offset from the centre line, height above the path's base,
// and which colour. Duplicated points keep the curb's edges crisp.
const PROFILE = [
    [-(PATH_HALF + 0.55), -0.14, 'stripe'], [-(PATH_HALF + 0.32), 0.14, 'curb'], [-(PATH_HALF + 0.02), 0.14, 'curb'],
    [-(PATH_HALF - 0.04), 0.02, 'stripe'], [-(PATH_HALF - 0.36), 0.03, 'stripe'], [-(PATH_HALF - 0.62), 0.04, 'mid'],
    [0, 0.05, 'mid'],
    [PATH_HALF - 0.62, 0.04, 'mid'], [PATH_HALF - 0.36, 0.03, 'stripe'], [PATH_HALF - 0.04, 0.02, 'stripe'],
    [PATH_HALF + 0.02, 0.14, 'curb'], [PATH_HALF + 0.32, 0.14, 'curb'], [PATH_HALF + 0.55, -0.14, 'stripe'],
];
export const PATH_TOP = 0.05;        // the middle of the walkway, above its base
/**
 * env: curve (the board's), last (highest block), keyOf(block) → realm key,
 * baseY. Returns one mesh.
 */
export function buildPath(env) {
    const { curve, last, keyOf, baseY } = env;
    const rows = Math.max(40, last * 4), ext = 3, P = PROFILE.length;
    const len = curve.getLength();
    const verts = [], cols = [], uvs = [], idx = [];
    const p = new THREE.Vector3(), t = new THREE.Vector3(), n = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const ca = new THREE.Color();
    const pal = {};
    for (const k in PATH) pal[k] = { mid: new THREE.Color(PATH[k].mid), stripe: new THREE.Color(PATH[k].stripe), curb: new THREE.Color(PATH[k].curb) };
    const total = rows + 2;
    for (let r = 0; r < total; r++) {
        // Row 0 and the last row run on past the start and the Crown.
        const u = Math.max(0, Math.min(1, (r - 1) / rows));
        curve.getPointAt(u, p); curve.getTangentAt(Math.max(0.001, Math.min(u, 0.999)), t); t.y = 0; t.normalize();
        if (r === 0) p.addScaledVector(t, -ext);
        if (r === total - 1) p.addScaledVector(t, ext);
        n.crossVectors(up, t).normalize();
        const bf = u * last, b0 = Math.floor(bf), b1 = Math.min(last, b0 + 1), f = bf - b0;
        const A = pal[keyOf(b0)] || pal.woods, B = pal[keyOf(b1)] || pal.woods;
        const along = (u * len + (r === 0 ? -ext : r === total - 1 ? ext : 0));
        for (let k = 0; k < P; k++) {
            const [off, h, which] = PROFILE[k];
            const x = p.x + n.x * off, z = p.z + n.z * off;
            verts.push(x, baseY + h, z);
            ca.copy(A[which]).lerp(B[which], f);
            cols.push(ca.r, ca.g, ca.b);
            uvs.push(along / 7, off / 7);
        }
        if (r > 0) {
            const a0 = (r - 1) * P, b0i = r * P;
            for (let k = 0; k < P - 1; k++) idx.push(a0 + k, b0i + k, a0 + k + 1, a0 + k + 1, b0i + k, b0i + k + 1);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // Face up whichever way round the rows were wound.
    const nrm = geo.attributes.normal;
    if (nrm.getY(Math.floor(P / 2)) < 0) { for (let i = 0; i < idx.length; i += 3) { const s = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = s; } geo.setIndex(idx); geo.computeVertexNormals(); }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: groundNoise(), roughness: 0.9, metalness: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'board-path';
    return mesh;
}

// ---- Tiles: a bevelled hex ----

/**
 * The same hex as before (radius r, height h, top mapped the way the old
 * cylinder's cap was, so every tile's face reads the same) with a bevel round
 * the top that catches the light and darker sides, in vertex colour.
 */
export function bevelHex(r, h) {
    const b = 0.16, c = 0.05, y0 = -h / 2, y1 = h / 2;
    // [radius, height, shade]; pairs at the same point keep the edges crisp.
    const prof = [
        [0, y0, 0.32], [r - c, y0, 0.32], [r - c, y0, 0.5], [r, y0 + c, 0.5], [r, y0 + c, 0.62],
        [r, y1 - b, 0.62], [r, y1 - b, 1.0], [r - b, y1, 1.0], [r - b, y1, 1.0], [0, y1, 1.0],
    ];
    const g = new THREE.LatheGeometry(prof.map(q => new THREE.Vector2(Math.max(q[0], 1e-4), q[1])), 6);
    const pos = g.attributes.position, uv = g.attributes.uv, n = pos.count, P = prof.length;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
        uv.setXY(i, pos.getZ(i) / (2 * r) + 0.5, pos.getX(i) / (2 * r) + 0.5);
        const s = prof[i % P][2];
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = s;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    _keepLinear.add(g.attributes.color);
    g.rotateY(Math.PI / 6);
    return g;
}

// ---- Contact shadows ----

let _blobMat = null, _blobGeo = null;
function _blob() {
    if (_blobMat) return;
    const S = 64, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.62)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.42)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, S, S);
    const tex = new THREE.CanvasTexture(c);
    _keepLinear.add(tex);
    _blobMat = new THREE.MeshBasicMaterial({ color: 0x000000, map: tex, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false });
    _blobMat.name = 'blob-shadow';
    _blobGeo = new THREE.PlaneGeometry(1, 1);
    _blobGeo.rotateX(-Math.PI / 2);
}

/** One InstancedMesh: a soft shadow of `size` at each [x, y, z]. */
export function tileShadows(points, size) {
    _blob();
    const m = new THREE.InstancedMesh(_blobGeo, _blobMat, Math.max(1, points.length));
    const o = new THREE.Object3D();
    points.forEach((q, i) => { o.position.set(q[0], q[1], q[2]); o.scale.set(size, 1, size); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
    m.count = points.length;
    m.instanceMatrix.needsUpdate = true;
    m.renderOrder = 1;
    m.name = 'tile-shadows';
    m.userData.blobShadows = points.length;
    return m;
}

// Token shadows: one per seat, following the token over whatever it last
// stood on. A token in the air (a hop, a jump) leaves its shadow on the
// surface below, smaller.
const TOKEN_SHADOW = 1.8;
const _tok = [];
const _wp = new THREE.Vector3();
export function tickTokenShadows(players, scene, clearance) {
    if (!LOOK || !scene) return;
    _blob();
    for (let i = 0; i < players.length; i++) {
        let s = _tok[i];
        if (!s) {
            s = _tok[i] = { mesh: new THREE.Mesh(_blobGeo, _blobMat), ref: null, rest: 0, last: 0 };
            s.mesh.renderOrder = 1; s.mesh.name = 'token-shadow'; s.mesh.matrixAutoUpdate = true;
        }
        if (s.mesh.parent !== scene) scene.add(s.mesh);
        const m = players[i].mesh;
        if (!m || !m.visible || !m.parent) { s.mesh.visible = false; continue; }
        if (m.parent === scene) _wp.copy(m.position); else m.getWorldPosition(_wp);
        if (s.ref !== m) { s.ref = m; s.rest = _wp.y; s.last = _wp.y; }
        if (Math.abs(_wp.y - s.last) < 1e-4 || _wp.y < s.rest) s.rest = _wp.y;
        s.last = _wp.y;
        const k = 1 - Math.min(0.5, Math.max(0, _wp.y - s.rest) / 4);
        s.mesh.visible = true;
        s.mesh.position.set(_wp.x, s.rest - clearance + 0.012, _wp.z);
        s.mesh.scale.set(TOKEN_SHADOW * k, 1, TOKEN_SHADOW * k);
    }
    for (let i = players.length; i < _tok.length; i++) _tok[i].mesh.visible = false;
}
/** QA: each seat's shadow and its token. */
export function tokenShadowReport(players) {
    return players.map((p, i) => {
        const s = _tok[i], m = p.mesh;
        if (!s || !m) return { seat: i, shadow: !!s, token: !!m };
        m.getWorldPosition(_wp);
        return { seat: i, shadow: true, visible: s.mesh.visible && !!s.mesh.parent, token: true,
                 dx: +(s.mesh.position.x - _wp.x).toFixed(3), dz: +(s.mesh.position.z - _wp.z).toFixed(3),
                 below: +(_wp.y - s.mesh.position.y).toFixed(3) };
    });
}
