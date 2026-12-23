// ============================================================
// ISLES SCENE — everything you see on Tidal Isles that is not a tile or a
// token: the lagoon, the four islands, the sandbars, the bridges, Lantern
// Rock's lighthouse, the life, and the sky that runs from sunrise to night over
// the match (docs/TIDAL_ISLES.md §5).
//
// Built entirely in code: no model, texture or sound files. Renderer hands the
// scene to build() when the map's layout says `scene: 'isles'`, ticks update()
// every frame, and the game calls setTide() / setDayPhase() / showTreasure().
//
// HOW IT STAYS SMALL AND CHEAP
// - ONE HEIGHT FUNCTION (_height) describes the whole archipelago: islands,
//   sandbars, Lantern Rock, the islets, the reef ring and the lagoon floor. The
//   ground is one mesh sampled from it; the water samples it too, per vertex,
//   so the water shader knows how deep it is everywhere without a texture:
//   turquoise over sand, deep blue past the reef, foam where it meets land.
//   When the tide moves, one number (uLevel) changes.
// - Every static prop (bridges, jetties, the lighthouse, the hut, the galleon,
//   the volcano, the coral arches) is merged into ONE mesh with vertex colours.
//   Repeated things (palms, rocks, coral, gulls, crabs, puffs, fish) are
//   InstancedMesh. One shared material for nearly all of it.
// - Life is pooled: nothing is created after build(). It stops while the match
//   is paused (dt 0), under Battery saver and under Reduce Motion.
//
// API (the game side relies on exactly this):
//   build(group, ctx)            ctx: { THREE, scene, getPos(id), graph, layout,
//                                       sun, hemi, reduceMotion(), batterySaver() }
//   update(time, dt)             per frame; does not allocate
//   setTide(level, animate)      'low' | 'high'; animate=false snaps
//   tideLevel() / tideLevelY()   'low'|'high' / the water's height now
//   setDayPhase(f, animate)      0 = sunrise … 1 = night (round / rounds)
//   showTreasure(nodeId|null, how)  the chest a low tide washes up; how:
//                                'snap' | 'rise' (washes up) | 'sink' (the tide
//                                takes it) | 'claim' (a player opens it)
//   nodeY(id)                    a space's tile height (the sandbars sit low)
//   applySky()                   Renderer.updateBiomeVisuals defers to this
//   rideBegin / rideAt / rideEnd the lighthouse boat (Renderer.boatRide)
//   dispose()
// build() resets the tide (high), the day (0.15) and the chest: call the
// setters after Renderer.init().
// ============================================================

import * as ShadowFit from './ShadowFit.js';

// ---- Heights. The island road is at 0; the tide runs between LOW and HIGH,
// and the sandbars' sand sits between them, so they really go under. ----
const LOW = -1.55, HIGH = -0.3;
const PLATEAU = -0.08;          // island ground along the road
const SB_TOP = -0.95;           // sandbar sand
const SB_TILE = -0.85;          // a sandbar tile's centre (nodeY)
const FLOOR = -3.4;             // the lagoon floor
const RING = 58;                // the island road's radius
const REEF = 100;               // the reef ring's radius

const ISL = [
    { k: 'palm',  a: -45,  sand: 0xf3dca2, wet: 0xc4a56c, g1: 0x7dca4e, g2: 0x58a73b, path: 0xe9d39c, rock: 0x9a8f80, hill: 1.5 },
    { k: 'reef',  a: 45,   sand: 0xf8d8c8, wet: 0xcf9f92, g1: 0x95d668, g2: 0x67b450, path: 0xf1d0bb, rock: 0xa0928c, hill: 1.0 },
    { k: 'wreck', a: 135,  sand: 0xe8d3a3, wet: 0xb39d70, g1: 0xadc562, g2: 0x84a548, path: 0xd8bf8a, rock: 0x8f8577, hill: 1.3 },
    { k: 'peak',  a: -135, sand: 0x625b58, wet: 0x403a38, g1: 0x6e9c40, g2: 0x4a7a2e, path: 0x8b7767, rock: 0x4f4847, hill: 2.6 },
];
const D2R = Math.PI / 180;
// Landmark spots per island: [angle offset from the island's centre, radius].
// Off the road, and out of the corridor the follow camera uses when a token
// turns down the sandbar (the island's own angle, outward).
const SPOT = { hut: [15, 71], wreck: [-15, 81], arch: [-13, 72], pools: [15, 70], volcano: [-17, 80] };
function _at(isle, spot) { const s = SPOT[spot], a = (isle.a + s[0]) * D2R; return [Math.cos(a) * s[1], Math.sin(a) * s[1]]; }
// The little palm islets in the lagoon, one in each stretch of open water
// (clear of the sandbars and the boat routes).
const ISLETS = [22, 112, -158, -68];

// ---- Day keyframes: f, sky top, sky bottom, fog, sun colour, sun intensity,
// elevation°, azimuth° (0 = east), hemi sky, hemi ground, hemi intensity,
// ambient, water brightness, stars ----
const DAY = [
    [0.00, 0x33427a, 0xf4a06a, 0xf7c08f, 0xffb27a, 1.25, 10, 0,   0xffd0b0, 0x3d4660, 0.55, 0.16, 0.80, 0.25],
    [0.15, 0x5aa6ea, 0xa6d8f6, 0xcbe7f6, 0xfff1d8, 1.75, 32, 30,  0xdcefff, 0x56604a, 0.60, 0.20, 1.00, 0],
    [0.45, 0x3b8de0, 0x8ecff5, 0xc2e5f6, 0xfffaf0, 1.90, 62, 90,  0xe0f0ff, 0x5b6248, 0.62, 0.20, 1.05, 0],
    [0.70, 0x4a7fc7, 0xf2c98e, 0xf2d4a4, 0xffd08a, 1.65, 24, 150, 0xffe2b8, 0x52503e, 0.55, 0.18, 0.95, 0],
    [0.85, 0x2e2d6e, 0xff8c5a, 0xf39b72, 0xff8048, 1.10, 8,  180, 0xff9f86, 0x2c2c48, 0.50, 0.14, 0.72, 0.35],
    [1.00, 0x060a22, 0x16244f, 0x1a2850, 0x9db6ff, 0.50, 48, 230, 0x51639e, 0x0f172e, 0.42, 0.10, 0.40, 1],
];
const COLOR_KEYS = [1, 2, 3, 4, 8, 9];

let T = null, _ctx = null, _built = false;
let _tide = 'high', _level = HIGH, _tideAnim = null;
let _day = 0.15, _dayAnim = null, _skyTick = 0;
let _t = 0;                         // the scene's own clock: stops when life stops
let _water = null, _wU = null, _palmU = null;
let _amb = null, _rim = null;
let _lampMat = null, _haloMat = null, _beam = null, _beamMat = null, _sunDisc = null, _sunGlow = null;
let _gulls = null, _crabs = null, _puffs = null, _fish = null, _splash = [], _sail = null, _boats = [], _chest = null;
let _crabSpots = [], _fishState = [], _puffLife = [], _gullDef = [];
let _o = null, _c1 = null, _c2 = null, _v1 = null;
let _treasureAt = null;
// The chest's life (washes up, is washed away, is claimed) and the foam rings
// the water leaves where it crosses sand: pooled, ticked in update().
let _chestAnim = null, _foams = [], _sandbarSpots = [];
const _owned = [];                  // geometries and materials to dispose on a rebuild

const _ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const _mix = (a, b, t) => a + (b - a) * t;
function _h(x, z) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); }
function _n2(x, z) {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
    return _mix(_mix(_h(ix, iz), _h(ix + 1, iz), ux), _mix(_h(ix, iz + 1), _h(ix + 1, iz + 1), ux), uz);
}
const _fbm = (x, z) => _n2(x, z) * 0.65 + _n2(x * 2.1 + 5.2, z * 2.1 - 1.7) * 0.35;
function _wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
function _sdBox(px, py, bx, by, r) {
    const qx = Math.abs(px) - bx + r, qy = Math.abs(py) - by + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function _own(x) { _owned.push(x); return x; }

// ============================================================
// THE GROUND: one function for the whole archipelago
// ============================================================
// _height() also leaves what it found here, for the colouring:
// _K 0 floor, 1 island, 2 sandbar, 3 Lantern Rock, 4 reef, 5 shelf/islet.
let _K = 0, _I = -1, _S = 0, _RAD = 0;
const LOBES = [];   // [isleIndex, x, z, radius] extra land for the landmarks
const SHELF = [];   // [x, z, radius, top] shallow water round a landmark; an islet is a shelf with a dry top

function _height(x, z) {
    const r = Math.hypot(x, z), th = Math.atan2(z, x);
    const n = _fbm(x * 0.06 + 3, z * 0.06 - 2);
    // Where the lagoon ends and the ocean drops away: just past the reef, on a
    // wandering line, so the atoll is not a drawn circle.
    // Wide, slow bulges (the map view showed a 5-unit wobble as a drawn
    // circle), and a slope that fades from the shallows to the deep instead of
    // a step.
    const edge = Math.max(REEF + 5, REEF + 20 + 16 * Math.sin(th * 2 + 0.9) * (0.6 + 0.4 * Math.sin(th * 5 - 0.3))
                                     + 6 * Math.sin(th * 7 + 2.1) + (n - 0.5) * 12);
    const fall = 9 + 7 * n;
    // The shallows shade into the deep over about thirty units (the water
    // shader goes from turquoise to blue across a few units of depth, so a
    // steep drop draws a line).
    const drop = 3.6 * _ss(edge - 2, edge + 26, r) + 6.4 * _ss(edge + 16, edge + 40, r);
    let h = FLOOR + (n - 0.5) * 0.9 * (1 - _ss(edge, edge + 20, r)) - drop;
    _K = 0; _I = -1;
    // The reef ring: breaks the surface at low tide, surf at high. Five channels.
    const gap = _ss(0.8, 0.95, Math.cos(th * 5 + 0.7));
    const hr = -0.95 + (n - 0.5) * 0.7 - 2.6 * _ss(0.5, 5.5, Math.abs(r - REEF - (n - 0.5) * 4)) - 2.6 * gap - 10 * _ss(edge - 1, edge + fall, r);
    if (hr > h) { h = hr; _K = 4; }
    for (let i = 0; i < SHELF.length; i++) {
        const s = SHELF[i], d = Math.hypot(x - s[0], z - s[1]);
        if (d > s[2]) continue;
        const hs = _mix(s[3] + (n - 0.5) * 0.4, FLOOR, _ss(s[2] * 0.42, s[2], d));
        if (hs > h) { h = hs; _K = 5; }
    }
    // Lantern Rock, with a lobe to the north-east where the lighthouse stands.
    const sr = Math.max(7.8 - r, 3.9 - Math.hypot(x - 3.3, z + 6.9)) + (n - 0.5) * 1.6;
    const hk = sr > 0 ? PLATEAU + _ss(4.5, 8, r) * (0.1 + n * 0.5) : _mix(FLOOR, PLATEAU - 0.35, _ss(-5, 0, sr));
    if (hk > h) { h = hk; _K = 3; _S = sr; }
    for (let i = 0; i < 4; i++) {
        const I = ISL[i];
        // The sandbar, straight in from the fork to the rock. Ribbed.
        const along = x * I.ux + z * I.uz, lat = Math.abs(-x * I.uz + z * I.ux);
        if (along > 0) {
            const ca = Math.max(7, Math.min(53, along));
            const ssb = 3.4 + 0.5 * Math.sin(along * 0.31 + i * 2) - Math.hypot(along - ca, lat);
            if (ssb > -5) {
                const hs = ssb > 0 ? SB_TOP + 0.05 * Math.sin(along * 2.4) * _ss(0, 1.2, ssb) : _mix(FLOOR, SB_TOP - 0.1, _ss(-4.5, 0, ssb));
                if (hs > h) { h = hs; _K = 2; _I = i; _S = ssb; }
            }
        }
        // The island: a band along the road, plus its landmark lobes.
        const radial = r - RING, tang = _wrap(th - I.ar) * RING;
        if (Math.abs(tang) > 60) continue;
        let s = -_sdBox(tang, radial - 2.5, 32, 9.5, 7);
        for (let j = 0; j < LOBES.length; j++) { const L = LOBES[j]; if (L[0] === i) s = Math.max(s, L[3] - Math.hypot(x - L[1], z - L[2])); }
        s += (n - 0.5) * 3.2;
        if (s < -8) continue;
        let hi;
        if (s < 0) hi = _mix(FLOOR, -0.75, _ss(-7.5, 0, s));
        else if (s < 3.5) hi = _mix(-0.75, PLATEAU, _ss(0, 3.5, s));
        else hi = PLATEAU + I.hill * _ss(3.5, 9, s) * _ss(4, 10, Math.abs(radial)) * (0.2 + 0.8 * _n2(x * 0.11 + i * 7, z * 0.11));
        if (hi > h) { h = hi; _K = 1; _I = i; _S = s; _RAD = radial; }
    }
    return h;
}

// The ground's colour where _height() was last called.
function _groundColor(x, z, h, out) {
    const n = _n2(x * 0.35, z * 0.35), wet = _ss(-0.2, -1.6, h);
    if (_K === 1) {
        const I = ISL[_I];
        out.set(I.sand);
        if (h < -0.35) out.lerp(_c2.set(I.wet), wet);
        const grass = _ss(1.6, 3.6, _S + n * 1.4);
        if (grass > 0) {
            _c2.set(I.g1).lerp(_c1.set(I.g2), _n2(x * 0.12, z * 0.12));
            _c2.lerp(_c1.set(I.path), 1 - _ss(2.0, 3.2, Math.abs(_RAD) + (n - 0.5) * 0.8));
            if (h > 0.9) _c2.lerp(_c1.set(I.rock), _ss(0.9, 2.2, h + n * 0.5));
            out.lerp(_c2, grass);
        }
    } else if (_K === 2) {
        out.set(0xe4cd98).lerp(_c2.set(0xb8996a), _ss(0.5, -2.5, _S) * 0.85 + 0.15 * _ss(0.6, 1, Math.sin((x + z) * 1.7)));
    } else if (_K === 3) {
        out.set(0xb3aca2).lerp(_c2.set(0x8d9a70), _ss(0.55, 0.9, _n2(x * 0.3, z * 0.3)) * 0.5);
        if (_S < 1.4) out.lerp(_c2.set(0xd9c9a4), 0.6 * _ss(1.4, 0, _S));
    } else if (_K === 4) {
        out.set(0xd88c7e).lerp(_c2.set(0x8a6b5d), n);
    } else if (_K === 5) {
        out.set(0xeedbb0).lerp(_c2.set(0x6f9d6a), _ss(0.55, 0.8, n) * 0.6 * _ss(-0.6, -1.4, h));
    } else {
        out.set(0xe6d3a6).lerp(_c2.set(0x5d8a5e), _ss(0.5, 0.85, _n2(x * 0.08, z * 0.08)) * 0.7);
    }
    if (_K !== 3) { const v = 0.93 + _h(x * 3.1, z * 1.7) * 0.12; out.r *= v; out.g *= v; out.b *= v; }
    return out;
}

// A polar grid: rings of `na` vertices, jittered near the board for a
// hand-cut, low-poly look.
function _polar(rings, na) {
    const pos = [], idx = [];
    for (let i = 0; i < rings.length; i++) {
        const r = rings[i], jit = i > 0 && r < REEF + 19;
        for (let j = 0; j < na; j++) {
            const rr = r + (jit ? (_h(i, j) - 0.5) * 0.45 : 0);
            const a = (j + (i % 2) * 0.5 + (jit ? (_h(j, i) - 0.5) * 0.35 : 0)) / na * Math.PI * 2;
            pos.push(Math.cos(a) * rr, 0, Math.sin(a) * rr);
        }
    }
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < na; j++) {
        const a = i * na + j, b = i * na + (j + 1) % na, c = a + na, d = b + na;
        idx.push(a, b, c, b, d, c);         // wound to face up
    }
    return { pos, idx };
}

function _buildGround(mat) {
    const rings = [];
    for (let r = 0.4; r <= REEF + 8; r += 0.85) rings.push(r);
    const g = _polar(rings, 360);
    const nv = g.pos.length / 3, H = new Float32Array(nv), col = new Float32Array(nv * 3);
    for (let v = 0; v < nv; v++) {
        const x = g.pos[v * 3], z = g.pos[v * 3 + 2], h = _height(x, z);
        H[v] = h; g.pos[v * 3 + 1] = h;
        _groundColor(x, z, h, _c1);
        col[v * 3] = _c1.r; col[v * 3 + 1] = _c1.g; col[v * 3 + 2] = _c1.b;
    }
    // Keep only what can be seen through the water or stands out of it: deep
    // water is opaque, so the floor under it is never drawn.
    const used = new Int32Array(nv).fill(-1), idx = [], P = [], C = [];
    for (let t = 0; t < g.idx.length; t += 3) {
        const a = g.idx[t], b = g.idx[t + 1], c = g.idx[t + 2];
        if (Math.max(H[a], H[b], H[c]) < -2.75) continue;
        for (let q = 0; q < 3; q++) {
            const v = g.idx[t + q];
            if (used[v] < 0) { used[v] = P.length / 3; P.push(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]); C.push(col[v * 3], col[v * 3 + 1], col[v * 3 + 2]); }
            idx.push(used[v]);
        }
    }
    const geo = _own(new T.BufferGeometry());
    geo.setAttribute('position', new T.Float32BufferAttribute(P, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(C, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new T.Mesh(geo, mat);
    m.name = 'isles-ground'; m.receiveShadow = true;
    return m;
}

// ============================================================
// THE WATER: one plane, one draw call, no texture
// ============================================================
const WATER_VS = `
attribute float aGround;
uniform float uTime, uLevel, uLive;
varying vec3 vW; varying float vG;
#include <fog_pars_vertex>
void main() {
    vec3 p = position;
    float amp = mix(0.05, 0.4, smoothstep(92.0, 140.0, length(p.xz))) * uLive;
    p.y = uLevel + amp * (sin(p.x * 0.21 + uTime * 1.1) * 0.5 + sin(p.z * 0.17 - uTime * 0.9) * 0.5 + sin((p.x + p.z) * 0.33 + uTime * 1.7) * 0.25);
    vW = p; vG = aGround;
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
}`;
const WATER_FS = `
uniform float uTime, uAmb, uLive;
uniform vec3 uSunDir, uSunCol, uSky, uShallow, uMid, uDeep;
varying vec3 vW; varying float vG;
#include <fog_pars_fragment>
float hs(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hs(i), hs(i + vec2(1.0, 0.0)), f.x), mix(hs(i + vec2(0.0, 1.0)), hs(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
    float d = vW.y - vG, r = length(vW.xz), t = uTime;
    vec3 col = mix(uShallow, uMid, smoothstep(0.15, 2.3, d));
    col = mix(col, uDeep, smoothstep(3.0, 6.5, d));
    float amp = mix(0.05, 0.4, smoothstep(92.0, 140.0, r)) * uLive;
    vec3 E = cameraPosition - vW;
    float dist = length(E), far = 1.0 - smoothstep(50.0, 150.0, dist);
    // Swell from the vertex waves, and ripples in three directions that fade
    // with distance (one direction alone would glint in rows).
    float rip = uLive * (1.0 - smoothstep(30.0, 110.0, dist)) * 0.06;
    float r1 = sin(vW.x * 1.3 + vW.z * 0.4 + t * 2.0), r2 = sin(vW.z * 1.1 - vW.x * 0.7 - t * 1.7), r3 = sin(vW.x * 0.37 - vW.z * 1.6 + t * 1.3);
    float gx = amp * (cos(vW.x * 0.21 + t * 1.1) * 0.105 + cos((vW.x + vW.z) * 0.33 + t * 1.7) * 0.0825) + rip * (r1 * 1.3 - r2 * 0.7 + r3 * 0.37);
    float gz = amp * (-cos(vW.z * 0.17 - t * 0.9) * 0.085 + cos((vW.x + vW.z) * 0.33 + t * 1.7) * 0.0825) + rip * (r1 * 0.4 + r2 * 1.1 - r3 * 1.6);
    vec3 N = normalize(vec3(-gx, 1.0, -gz));
    vec3 V = E / dist;
    float fr = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col = mix(col, uSky, fr * 0.5) * uAmb;
    // The sun's glint, broken up by the ripples, and sparkle that fades with
    // distance (far off it would only shimmer as a moire).
    float sp = pow(max(dot(N, normalize(uSunDir + V)), 0.0), 320.0) * 0.6;
    float sk = 0.0;
    if (far > 0.0) sk = smoothstep(0.62, 0.85, vn(vW.xz * 1.7 + vec2(t * 0.4, -t * 0.3)) * vn(vW.xz * 2.9 - vec2(t * 0.25, t * 0.35))) * far;
    col += uSunCol * (sp + sk * 0.45);
    float fn = vn(vW.xz * 0.9 + t * 0.15);
    float foam = 1.0 - smoothstep(0.0, 0.2 + fn * 0.25, d);
    foam += (1.0 - smoothstep(0.0, 0.85, d)) * smoothstep(0.7, 1.0, sin(d * 9.0 - t * 2.2 + fn * 4.0)) * 0.5;
    foam += smoothstep(1.2, 0.45, d) * smoothstep(90.0, 96.0, r) * smoothstep(0.3, 0.65, fn);
    foam = clamp(foam, 0.0, 1.0);
    col = mix(col, vec3(0.97, 0.99, 1.0) * (0.5 + 0.5 * uAmb), foam * 0.9);
    gl_FragColor = vec4(col, max(mix(0.22, 1.0, smoothstep(-0.05, 1.25, d)), foam * 0.95));
    #include <fog_fragment>
}`;

function _buildWater() {
    const rings = [];
    for (let r = 0; r <= REEF + 18; r += 1.0) rings.push(r);
    for (let r = REEF + 20; r <= REEF + 84; r += 2) rings.push(r);
    for (let r = REEF + 90, s = 6; r < 760; r += s, s *= 1.22) rings.push(r);
    const g = _polar(rings, 300);
    const nv = g.pos.length / 3, aG = new Float32Array(nv);
    for (let v = 0; v < nv; v++) {
        const x = g.pos[v * 3], z = g.pos[v * 3 + 2];
        aG[v] = Math.hypot(x, z) > REEF + 85 ? -13.4 : _height(x, z);
    }
    const geo = _own(new T.BufferGeometry());
    geo.setAttribute('position', new T.Float32BufferAttribute(g.pos, 3));
    geo.setAttribute('aGround', new T.BufferAttribute(aG, 1));
    geo.setIndex(g.idx);
    const U = {
        uTime: { value: 0 }, uLevel: { value: _level }, uLive: { value: 1 }, uAmb: { value: 1 },
        uSunDir: { value: new T.Vector3(0.5, 0.7, 0.3).normalize() }, uSunCol: { value: new T.Color(1, 1, 1) },
        uSky: { value: new T.Color(0xc2e5f6) }, uShallow: { value: new T.Color(0x9cf3e6) },
        uMid: { value: new T.Color(0x1fbfcf) }, uDeep: { value: new T.Color(0x0c4f8c) },
    };
    const mat = _own(new T.ShaderMaterial({
        uniforms: T.UniformsUtils.merge([T.UniformsLib.fog, U]),
        vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, fog: true,
    }));
    _wU = {};
    for (const k in U) _wU[k] = mat.uniforms[k];
    const m = new T.Mesh(geo, mat);
    m.name = 'isles-water'; m.frustumCulled = false;
    // First among the see-through things: what stands above the water (smoke,
    // halos, contact shadows) is depth-tested against it, and what is under it
    // stays under it.
    m.renderOrder = -1;
    return m;
}

// ============================================================
// PROPS: everything static, merged into one mesh with vertex colours
// ============================================================
let _G = null;          // unit geometries, scaled by each part's matrix
let _frame = null;      // parts are placed in this frame when set
function _unitGeos() {
    _G = {
        box: new T.BoxGeometry(1, 1, 1), cyl6: new T.CylinderGeometry(1, 1, 1, 6), cyl8: new T.CylinderGeometry(1, 1, 1, 8),
        cone4: new T.ConeGeometry(1, 1, 4), cone6: new T.ConeGeometry(1, 1, 6), cone3: new T.ConeGeometry(1, 1, 3),
        ico: new T.IcosahedronGeometry(1, 0), dode: new T.DodecahedronGeometry(1, 0), sph: new T.IcosahedronGeometry(1, 1),
    };
    for (const k in _G) _own(_G[k]);
}
// Yaw last, so a part's tilt (x, z) is in its own frame.
function _m(x, y, z, rx, ry, rz, sx, sy, sz) {
    _o.position.set(x, y, z); _o.rotation.set(rx || 0, ry || 0, rz || 0, 'YXZ');
    if (sx === undefined) sx = 1;
    _o.scale.set(sx, sy === undefined ? sx : sy, sz === undefined ? sx : sz);
    _o.updateMatrix();
    return _frame ? _frame.clone().multiply(_o.matrix) : _o.matrix.clone();
}
function _in(x, y, z, ry, rz) { _frame = null; _frame = _m(x, y, z, 0, ry || 0, rz || 0); }
function _out() { _frame = null; }
// A part: geometry, colour (a hex, or fn(x, y, z, out) in world space), transform.
function _p(list, geo, c, x, y, z, rx, ry, rz, sx, sy, sz) { list.push([geo, _m(x, y, z, rx, ry, rz, sx, sy, sz), c]); }

function _merge(list) {
    const gs = [];
    let n = 0;
    for (const [g0, mtx] of list) { const g = g0.index ? g0.toNonIndexed() : g0.clone(); g.applyMatrix4(mtx); gs.push(g); n += g.attributes.position.count; }
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let o = 0;
    gs.forEach((g, i) => {
        const a = g.attributes.position.array, cnt = g.attributes.position.count, c = list[i][2], fn = typeof c === 'function';
        pos.set(a.subarray(0, cnt * 3), o * 3);
        if (!fn) _c1.set(c);
        for (let v = 0; v < cnt; v += 3) {
            // A little shade per face, so a merged prop never reads as one flat colour.
            const s = 0.9 + 0.14 * _h(a[v * 3] * 1.3 + a[v * 3 + 2], a[v * 3 + 1] * 2.1 + i);
            for (let w = v; w < v + 3 && w < cnt; w++) {
                if (fn) c(a[w * 3], a[w * 3 + 1], a[w * 3 + 2], _c1);
                col[(o + w) * 3] = _c1.r * s; col[(o + w) * 3 + 1] = _c1.g * s; col[(o + w) * 3 + 2] = _c1.b * s;
            }
        }
        o += cnt; g.dispose();
    });
    const geo = _own(new T.BufferGeometry());
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('color', new T.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
}

const WOOD = 0x8a5a33, WOOD2 = 0x6e4526, PALE = 0x9c6b40, ROPE = 0xc8a878, DARK = 0x3b2a1e;
const LAMPS = [];       // lights that come on at dusk: [x, y, z, colour, size]

function _lantern(P, x, y, z) {
    _p(P, _G.cyl6, DARK, x, y / 2 - 1.2, z, 0, 0, 0, 0.09, y + 2.4, 0.09);
    _p(P, _G.box, DARK, x, y + 0.02, z, 0, 0, 0, 0.42, 0.06, 0.42);
    _p(P, _G.cone4, DARK, x, y + 0.62, z, 0, Math.PI / 4, 0, 0.34, 0.26, 0.34);
    LAMPS.push([x, y + 0.3, z, 0xffc46b, 1]);
}

// A plank boardwalk on posts, round the ring between two islands.
function _bridge(P, g, rope) {
    const a0 = (g - 19) * D2R, a1 = (g + 19) * D2R, len = (a1 - a0) * RING, n = Math.ceil(len / 1.05);
    const nodes = [-10, 0, 10].map(d => (g + d) * D2R);
    for (let i = 0; i < n; i++) {
        const a = a0 + (i + 0.5) / n * (a1 - a0);
        _p(P, _G.box, i % 3 ? WOOD : PALE, Math.cos(a) * RING, -0.27, Math.sin(a) * RING, 0, -a, (_h(i, g) - 0.5) * 0.05, 5.0, 0.14, 0.95);
    }
    for (const s of [-1.8, 1.8]) for (let i = 0; i < 6; i++) {
        const a = a0 + (i + 0.5) / 6 * (a1 - a0), r = RING + s;
        _p(P, _G.box, WOOD2, Math.cos(a) * r, -0.45, Math.sin(a) * r, 0, -a, 0, 0.25, 0.22, len / 6 + 0.2);
    }
    // Posts and rails, kept back from the spaces so nothing stands at a token.
    const posts = [];
    for (let s = 1.2; s < len - 1; s += 4.2) {
        const a = a0 + s / RING;
        if (nodes.some(b => Math.abs(b - a) * RING < 2.6)) continue;
        posts.push(a);
        for (const side of [-2.65, 2.65]) {
            const r = RING + side;
            _p(P, _G.cyl6, WOOD2, Math.cos(a) * r, -1.15, Math.sin(a) * r, 0, 0, 0, 0.16, 2.3 + (rope ? 0.2 : 0), 0.16);
        }
    }
    const sag = u => rope ? -0.28 * Math.sin(u * Math.PI) : 0;
    for (let i = 0; i < posts.length - 1; i++) {
        const pa = posts[i], pb = posts[i + 1];
        if ((pb - pa) * RING > 6) continue;
        for (const side of [-2.65, 2.65]) {
            const r = RING + side;
            for (let j = 0; j < 3; j++) {
                const u0 = j / 3, u1 = (j + 1) / 3, A = _mix(pa, pb, u0), B = _mix(pa, pb, u1), am = (A + B) / 2, L = (B - A) * r;
                _p(P, _G.box, rope ? ROPE : WOOD, Math.cos(am) * r, 0.85 + (sag(u0) + sag(u1)) / 2, Math.sin(am) * r,
                   -Math.atan((sag(u1) - sag(u0)) / L), -am, 0, rope ? 0.07 : 0.16, rope ? 0.07 : 0.12, L + 0.05);
            }
        }
    }
    // Lanterns between the spaces, sides alternating.
    [-15, -5, 5, 15].forEach((d, i) => { const a = (g + d) * D2R, r = RING + (i % 2 ? 2.65 : -2.65); _lantern(P, Math.cos(a) * r, 1.9, Math.sin(a) * r); });
}

// Each island's dock: a jetty out into the lagoon where the boat comes in.
function _jetty(P, I) {
    const a = (I.a + 9) * D2R, ux = Math.cos(a), uz = Math.sin(a);
    for (let r = 46.8, i = 0; r < 54; r += 0.7, i++) _p(P, _G.box, i % 3 ? WOOD : PALE, ux * r, -0.32, uz * r, 0, -a, 0, 0.62, 0.12, 2.3);
    for (const r of [47, 50.5]) for (const s of [-1.1, 1.1]) _p(P, _G.cyl6, WOOD2, ux * r - uz * s, -1.2, uz * r + ux * s, 0, 0, 0, 0.14, 2.3, 0.14);
    _lantern(P, ux * 47 - uz * 1.1, 1.5, uz * 47 + ux * 1.1);
}

function _lighthouse(P) {
    const x = 3.3, z = -6.9, bands = 6;
    _p(P, _G.cyl8, 0x8d8a86, x, 0.1, z, 0, 0, 0, 2.3, 0.6, 2.3);
    for (let i = 0; i < bands; i++) {
        const g = _own(new T.CylinderGeometry(_mix(1.6, 1.05, (i + 1) / bands), _mix(1.6, 1.05, i / bands), 1.5, 10));
        _p(P, g, i % 2 ? 0xdc2626 : 0xf8f5ee, x, 0.4 + i * 1.5 + 0.75, z);
    }
    const top = 0.4 + bands * 1.5;
    _p(P, _G.cyl8, 0x2b2b30, x, top + 0.1, z, 0, 0, 0, 1.55, 0.2, 1.55);
    for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; _p(P, _G.box, 0x2b2b30, x + Math.cos(a) * 1.45, top + 0.55, z + Math.sin(a) * 1.45, 0, -a, 0, 0.06, 0.7, 0.06); }
    _p(P, _G.cyl8, 0x2b2b30, x, top + 0.9, z, 0, 0, 0, 1.5, 0.05, 1.5);
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; _p(P, _G.box, 0x2b2b30, x + Math.cos(a) * 0.92, top + 0.85, z + Math.sin(a) * 0.92, 0, -a, 0, 0.08, 1.3, 0.08); }
    _p(P, _G.cone6, 0xb91c1c, x, top + 1.95, z, 0, 0, 0, 1.25, 0.95, 1.25);
    _p(P, _G.sph, 0x2b2b30, x, top + 2.5, z, 0, 0, 0, 0.18);
    _p(P, _G.box, 0x4a2c1a, x - 1.0, 1.25, z + 1.05, 0, Math.PI / 4, 0, 0.8, 1.3, 0.12);
    LAMPS.push([x, top + 0.85, z, 0xfff1b0, 3.2]);
    return [x, top + 0.85, z];
}

function _hut(P, I) {
    const [x, z] = _at(I, 'hut');
    _in(x, PLATEAU, z, Math.atan2(-x, -z));        // the door faces the lagoon
    for (const [sx, sz] of [[-1.6, -1.3], [1.6, -1.3], [-1.6, 1.3], [1.6, 1.3]]) _p(P, _G.cyl6, WOOD2, sx, 0.55, sz, 0, 0, 0, 0.16, 1.3, 0.16);
    _p(P, _G.box, 0xb7834f, 0, 1.15, 0.4, 0, 0, 0, 4.2, 0.18, 3.8);
    _p(P, _G.box, 0xe7c48f, 0, 2.3, 0, 0, 0, 0, 3.2, 2.1, 2.6);
    _p(P, _G.box, 0x5a3a22, 0, 1.95, 1.31, 0, 0, 0, 0.8, 1.4, 0.06);
    _p(P, _G.cone4, 0xd7aa52, 0, 4.25, 0, 0, Math.PI / 4, 0, 3.4, 1.9, 3.4);
    _p(P, _G.cone4, 0xc39440, 0, 3.6, 0, 0, Math.PI / 4, 0, 3.6, 0.6, 3.6);
    _p(P, _G.sph, 0xf472b6, 1.95, 2.2, 1.4, 0.15, 0, 0.2, 0.32, 1.3, 0.07);     // a surfboard
    _p(P, _G.sph, 0x38bdf8, -2.5, 0.05, 3.2, 0, 0.6, 0, 0.55, 0.3, 2.0);       // a canoe
    _p(P, _G.sph, 0xfef08a, 2.6, 0.05, 3.0, 0, -0.3, 0, 0.9, 0.12, 1.6);       // a beach towel
    for (const s of [-1.1, 1.1]) { const v = new T.Vector3(s, 2.5, 1.33).applyMatrix4(_frame); LAMPS.push([v.x, v.y, v.z, 0xffb35a, 1.1]); }
    _out();
}

function _galleon(P, I) {
    const [x, z] = _at(I, 'wreck');
    _in(x, -1.25, z, -Math.atan2(z, x) + 0.5, 1.05);    // on its side in the shallows
    _p(P, _G.box, 0x6b4428, 0, 0, 0, 0, 0, 0, 3.6, 2.6, 11);
    _p(P, _G.box, 0x4a2e1a, 0, -1.2, 0, 0, 0, 0, 3.0, 0.4, 10.4);
    _p(P, _G.box, 0xc9a24f, 0, 0.6, 0, 0, 0, 0, 3.7, 0.18, 11.1);
    _p(P, _G.cone4, 0x6b4428, 0, 0, 7.2, Math.PI / 2, 0, Math.PI / 4, 2.5, 3.4, 1.85);
    _p(P, _G.box, 0x7a4e2e, 0, 1.6, -4.2, 0, 0, 0, 3.4, 1.4, 3.0);
    _p(P, _G.box, 0x3b2516, 0, 1.6, -5.75, 0, 0, 0, 3.0, 1.0, 0.1);
    for (let i = 0; i < 4; i++) _p(P, _G.box, 0x3b2516, 1.4 - i * 0.05, 0.2, 2 + i * 0.9, 0, 0, 0.3, 0.18, 2.9, 0.18);   // ribs through a hole
    _p(P, _G.cyl6, 0x5a3a22, 0, 3.6, 1.0, 0, 0, 0, 0.22, 5.2, 0.22);
    _p(P, _G.box, 0xe9dcc0, 0.15, 4.4, 1.0, 0, 0, 0.12, 0.08, 2.6, 3.4);
    _p(P, _G.cyl6, 0x5a3a22, 0, 2.0, -2.6, 0, 0, 0, 0.2, 2.2, 0.2);
    _out();
    // The snapped mainmast lying out across the shallows, sail and all.
    _in(x, -1.2, z, -Math.atan2(z, x) - 1.0);
    _p(P, _G.cyl6, 0x5a3a22, 0, 0.2, 6, Math.PI / 2 - 0.08, 0, 0, 0.26, 9, 0.26);
    _p(P, _G.box, 0xddd0b2, 1.0, 0.35, 6.5, 0, 0, 1.35, 0.06, 2.8, 4.0);
    _out();
    // Barrels and a crate washed up on the beach, and a pirate flag.
    const a = (I.a + 17) * D2R;
    for (let i = 0; i < 6; i++) {
        const rr = 69 + (i % 3) * 1.4, aa = a + (i - 2.5) * 0.026, bx = Math.cos(aa) * rr, bz = Math.sin(aa) * rr;
        if (i === 4) { _p(P, _G.box, 0x9a6b3c, bx, PLATEAU + 0.45, bz, 0, i, 0, 1.0, 0.9, 1.0); continue; }
        const lie = i === 2 ? Math.PI / 2 : 0, by = PLATEAU + (lie ? 0.42 : 0.55);
        _p(P, _G.cyl8, 0x8a5a30, bx, by, bz, lie, i, 0, 0.45, 1.1, 0.45);
        _p(P, _G.cyl8, 0x3b3330, bx, by, bz, lie, i, 0, 0.47, 0.12, 0.47);
    }
    const fx = Math.cos(a + 0.05) * 67.5, fz = Math.sin(a + 0.05) * 67.5;
    _p(P, _G.cyl6, DARK, fx, 2.2, fz, 0, 0, 0, 0.08, 4.6, 0.08);
    _in(fx, 0, fz, -a);
    _p(P, _G.box, 0x111111, 0, 4.0, 0.6, 0, 0, 0, 0.04, 0.8, 1.2);
    _p(P, _G.sph, 0xf5f5f4, 0.03, 4.05, 0.6, 0, 0, 0, 0.04, 0.16, 0.16);
    _out();
}

function _volcano(P, I) {
    const [x, z] = _at(I, 'volcano');
    const prof = [[12.5, -2.2], [11, 0.5], [8.6, 3.6], [6.4, 7.2], [4.3, 10.6], [3.1, 12.2], [2.5, 11.8], [1.2, 10.6], [0.01, 10.4]];
    const lathe = _own(new T.LatheGeometry(prof.map(([r, y]) => new T.Vector2(r, y)), 9));
    _p(P, lathe, (px, py, pz, out) => {
        const k = _ss(-1, 12, py + _h(px, pz) * 1.4);
        out.set(0x55743a).lerp(_c2.set(0x4c4542), _ss(0.12, 0.35, k)).lerp(_c2.set(0x6e3b2c), _ss(0.8, 0.98, k));
    }, x, PLATEAU, z, 0, 0.3, 0);
    _p(P, _G.cone6, 0x4f4744, x + 6, 2.6, z + 4, 0, 0.5, 0, 5, 6, 5);     // a shoulder
    LAMPS.push([x, PLATEAU + 10.7, z, 0xff5a1f, 6]);
    return [x, PLATEAU + 11.6, z];
}

function _arches(P, I) {
    const [x, z] = _at(I, 'arch'), base = Math.atan2(z, x);
    [[0, 0, 3.0, 0xff7aa8], [5.2, 2.5, 2.2, 0xff8f6b], [-4.5, 3.2, 2.5, 0xc084fc], [1.5, -4.6, 1.7, 0xf472b6]].forEach(([dx, dz, s, c], i) => {
        const g = _own(new T.TorusGeometry(1, 0.22, 5, 9, Math.PI));
        _p(P, g, c, x + dx, -1.6, z + dz, 0, base + i * 0.9, 0, s, s * 1.15, s);
    });
}

function _pools(P, I) {
    const [x, z] = _at(I, 'pools');
    [[0, 0, 2.0], [3.6, 1.6, 1.3]].forEach(([dx, dz, r]) => {
        _p(P, _G.cyl8, 0x5fd6d3, x + dx, PLATEAU - 0.04, z + dz, 0, 0, 0, r, 0.1, r);
        for (let i = 0; i < 7; i++) {
            const a = i / 7 * Math.PI * 2 + dx;
            _p(P, _G.dode, i % 2 ? 0x9a8f86 : 0x7f756d, x + dx + Math.cos(a) * (r + 0.25), PLATEAU + 0.1, z + dz + Math.sin(a) * (r + 0.25), i, i * 2, 0, 0.5 + _h(i, dx) * 0.3, 0.35, 0.5);
        }
    });
}

// ---- Instanced kit ----
function _palmGeo() {
    const P = [];
    let x = 0, y = 0;
    for (let i = 0; i < 5; i++) {      // a curved, ringed trunk
        const lean = 0.06 + i * 0.05;
        _p(P, _G.cyl6, i % 2 ? 0x8b6a45 : 0x7a5a3a, x + Math.sin(lean) * 0.6, y + Math.cos(lean) * 0.6, 0, 0, 0, -lean, 0.22 - i * 0.02, 1.25, 0.22 - i * 0.02);
        x += Math.sin(lean) * 1.2; y += Math.cos(lean) * 1.2;
    }
    for (let i = 0; i < 7; i++) {      // drooping fronds
        _in(x, y, 0, i / 7 * Math.PI * 2);
        _p(P, _G.cone4, i % 2 ? 0x3f9a3a : 0x4fb042, 1.3, -0.15, 0, 0, 0, -1.25, 0.45, 2.8, 0.06);
        _p(P, _G.cone4, i % 2 ? 0x3f9a3a : 0x4fb042, 2.4, -0.75, 0, 0, 0, -2.0, 0.3, 1.5, 0.05);
        _out();
    }
    for (let i = 0; i < 3; i++) _p(P, _G.sph, 0x6b4a2a, x + Math.cos(i * 2.1) * 0.25, y - 0.2, Math.sin(i * 2.1) * 0.25, 0, 0, 0, 0.17);
    return _merge(P);
}
function _white(g) { g.setAttribute('color', new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3)); return _own(g); }

function _instanced(geo, mat, list, name, cast) {
    const m = new T.InstancedMesh(geo, mat, list.length);
    list.forEach(([x, y, z, ry, s, sy, c], i) => {
        _o.position.set(x, y, z); _o.rotation.set(0, ry || 0, 0); _o.scale.set(s, (sy || 1) * s, s); _o.updateMatrix();
        m.setMatrixAt(i, _o.matrix);
        if (c !== undefined) m.setColorAt(i, _c1.set(c));
    });
    m.name = name; m.castShadow = !!cast; m.receiveShadow = true;
    return m;
}

// Spots on an island's land, clear of every space, the road, the landmarks and
// the sandbar corridor the follow camera uses.
function _scatter(isle, count, seed, nodes, minS, rMin, rMax) {
    const out = [], ii = ISL.indexOf(isle);
    for (let t = 0; out.length < count && t < 500; t++) {
        const a = (isle.a + (_h(t, seed) - 0.5) * 64) * D2R, r = _mix(rMin, rMax, _h(seed, t));
        const x = Math.cos(a) * r, z = Math.sin(a) * r, h = _height(x, z);
        if (_K !== 1 || _I !== ii || _S < minS || Math.abs(_RAD) < 4.5) continue;
        if (Math.abs(_wrap(a - isle.ar)) * RING < 9 && r > RING) continue;
        if (nodes.some(p => Math.hypot(x - p.x, z - p.z) < 5)) continue;
        if (out.some(p => Math.hypot(p[0] - x, p[2] - z) < 3.2)) continue;
        if (Object.keys(SPOT).some(k => { const s = _at(isle, k); return Math.hypot(s[0] - x, s[1] - z) < (k === 'volcano' ? 15 : 6.5); })) continue;
        out.push([x, h - 0.1, z, _h(t, 7) * 6.3, 0.85 + _h(t, 3) * 0.45]);
    }
    return out;
}

// ============================================================
// BUILD
// ============================================================
export function build(group, ctx) {
    dispose();
    T = ctx.THREE; _ctx = ctx;
    _o = new T.Object3D(); _c1 = new T.Color(); _c2 = new T.Color(); _v1 = new T.Vector3();
    _tide = 'high'; _level = HIGH; _day = 0.15; _treasureAt = null; _t = 0;
    ISL.forEach(I => { I.ar = I.a * D2R; I.ux = Math.cos(I.ar); I.uz = Math.sin(I.ar); });
    LOBES.length = 0; SHELF.length = 0; LAMPS.length = 0;
    ISL.forEach((I, i) => {
        const p = s => _at(I, s);
        if (I.k === 'palm') LOBES.push([i, ...p('hut'), 9]);
        if (I.k === 'reef') { LOBES.push([i, ...p('pools'), 8]); SHELF.push([...p('arch'), 14, -1.75]); }
        if (I.k === 'wreck') { SHELF.push([...p('wreck'), 15, -1.9]); const a = (I.a + 17) * D2R; LOBES.push([i, Math.cos(a) * 69, Math.sin(a) * 69, 7]); }
        if (I.k === 'peak') LOBES.push([i, ...p('volcano'), 14]);
    });
    // A bay or headland or two so no island is a plain crescent.
    [[0, -21, 67, 6], [0, 6, 70, 5], [1, 21, 68, 6], [1, -4, 70, 5], [2, -24, 66, 5], [2, 4, 69, 6], [3, 23, 67, 6], [3, 3, 70, 5]].forEach(([i, da, r, rad]) => {
        const a = (ISL[i].a + da) * D2R; LOBES.push([i, Math.cos(a) * r, Math.sin(a) * r, rad]);
    });
    ISLETS.forEach(a => SHELF.push([Math.cos(a * D2R) * 30, Math.sin(a * D2R) * 30, 7.5, -0.02]));
    _unitGeos();
    const nodes = Object.keys(ctx.layout.points || {}).map(id => ctx.getPos(id));
    const mat = _own(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, flatShading: true }));

    group.add(_buildGround(mat));
    _water = _buildWater();
    group.add(_water);

    // ---- The static props, one mesh ----
    const P = [];
    [[0, true], [90, false], [180, true], [-90, false]].forEach(([g, rope]) => _bridge(P, g, rope));
    ISL.forEach(I => _jetty(P, I));
    const lamp = _lighthouse(P);
    ISL.forEach(I => {
        if (I.k === 'palm') _hut(P, I);
        if (I.k === 'reef') { _arches(P, I); _pools(P, I); }
        if (I.k === 'wreck') _galleon(P, I);
        if (I.k === 'peak') I.crater = _volcano(P, I);
    });
    // Islands on the horizon, faded by the fog: the sea goes on.
    [[20, 360, 46, 26], [75, 420, 60, 34], [160, 380, 40, 20], [215, 340, 52, 30], [290, 400, 70, 22], [330, 330, 34, 18]].forEach(([a, r, w, h], i) => {
        _p(P, _G.cone6, i % 2 ? 0x3f6f62 : 0x4c7d5a, Math.cos(a * D2R) * r, h / 2 - 3, Math.sin(a * D2R) * r, 0, i, 0, w, h, w * 0.8);
    });
    const props = new T.Mesh(_merge(P), mat);
    props.name = 'isles-props'; props.castShadow = true; props.receiveShadow = true;
    group.add(props);

    // ---- Palms, swaying in the vertex shader ----
    const palmMat = _own(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }));
    _palmU = { value: 0 };
    palmMat.onBeforeCompile = sh => {
        sh.uniforms.uSway = _palmU;
        sh.vertexShader = 'uniform float uSway;\n' + sh.vertexShader.replace('#include <begin_vertex>',
            `#include <begin_vertex>
            float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
            float k = max(position.y, 0.0) / 6.0;
            transformed.x += sin(uSway * 1.3 + ph) * 0.22 * k * k;
            transformed.z += cos(uSway * 1.1 + ph * 1.3) * 0.16 * k * k;`);
    };
    palmMat.customProgramCacheKey = () => 'isles-palm';
    const palms = [];
    const PALMS = { palm: [16, 63, 78], reef: [6, 62, 74], wreck: [6, 62, 74], peak: [3, 62, 70] };
    ISL.forEach((I, i) => palms.push(..._scatter(I, PALMS[I.k][0], 11 + i, nodes, 3.5, PALMS[I.k][1], PALMS[I.k][2])));
    ISL.forEach((I, i) => palms.push(..._scatter(I, 2, 31 + i, nodes, 2.5, 51, 54)));
    ISLETS.forEach((a, i) => { const x = Math.cos(a * D2R) * 30, z = Math.sin(a * D2R) * 30; palms.push([x - 0.8, PLATEAU, z, i, 0.85], [x + 1.2, PLATEAU, z + 0.9, i + 2, 0.7]); });
    group.add(_instanced(_palmGeo(), palmMat, palms, 'isles-palms', true));

    // ---- Rocks: round Lantern Rock, on the reef ring, by the islets ----
    const rocks = [];
    for (let i = 0; i < 14; i++) {
        const a = i / 14 * Math.PI * 2 + 0.2;
        if (ISL.some(I => Math.abs(_wrap(a - I.ar)) < 0.35 || Math.abs(_wrap(a - I.ar - 40 * D2R)) < 0.25)) continue;
        rocks.push([Math.cos(a) * 7.6, -0.4, Math.sin(a) * 7.6, i, 0.7 + _h(i, 1) * 0.6, 0.6, i % 2 ? 0x8a8580 : 0x6f6a66]);
    }
    for (let i = 0; i < 44; i++) {
        const a = _h(i, 9) * Math.PI * 2, r = REEF + (_h(9, i) - 0.5) * 6;
        rocks.push([Math.cos(a) * r, -1.2, Math.sin(a) * r, i, 0.8 + _h(i, 4) * 1.4, 0.7, i % 3 ? 0x7d6f66 : 0x9b6f66]);
    }
    ISLETS.forEach((a, i) => {
        const x = Math.cos(a * D2R) * 30, z = Math.sin(a * D2R) * 30;
        rocks.push([x + 2.4, -0.5, z - 1.5, i, 1.1, 0.8, 0x8a8580], [x - 2.2, -0.9, z + 1.8, i + 1, 0.8, 0.6, 0x77716c]);
    });
    group.add(_instanced(_white(new T.DodecahedronGeometry(1, 0)), mat, rocks, 'isles-rocks', false));

    // ---- Coral in the shallows, seen through the water ----
    const coral = [];
    ISL.forEach((I, i) => {
        const n = I.k === 'reef' ? 30 : 8;
        for (let t = 0; t < n; t++) {
            const a = (I.a + (_h(t, i) - 0.5) * 70) * D2R, r = I.k === 'reef' ? _mix(64, 84, _h(i, t)) : _mix(44, 49, _h(i, t));
            const x = Math.cos(a) * r, z = Math.sin(a) * r, h = _height(x, z);
            if (h > -1.0 || h < -3.0) continue;
            coral.push([x, h, z, t, 0.35 + _h(t, 5) * 0.5, 0.9 + _h(5, t) * 1.2, [0xff7aa8, 0xff8f6b, 0xc084fc, 0xfde047, 0x2dd4bf][t % 5]]);
        }
    });
    group.add(_instanced(_white(new T.ConeGeometry(1, 1.4, 5)), mat, coral, 'isles-coral', false));

    // ---- Lights that come on at dusk: lanterns, windows, the lamp room, lava ----
    _lampMat = _own(new T.MeshBasicMaterial({ vertexColors: true }));
    _haloMat = _own(new T.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
    const L = [], Hl = [];
    LAMPS.forEach(([x, y, z, c, s]) => { _p(L, _G.ico, c, x, y, z, 0, 0, 0, 0.2 * s); _p(Hl, _G.sph, 0xffffff, x, y, z, 0, 0, 0, 0.85 * Math.min(s, 2.5)); });
    const lamps = new T.Mesh(_merge(L), _lampMat); lamps.name = 'isles-lamps';
    const halos = new T.Mesh(_merge(Hl), _haloMat); halos.name = 'isles-halos';
    group.add(lamps, halos);

    // ---- The lighthouse beam ----
    _beam = new T.Group(); _beam.position.set(lamp[0], lamp[1], lamp[2]); _beam.name = 'isles-beam';
    _beamMat = _own(new T.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide }));
    const beamGeo = _own(new T.ConeGeometry(2.6, 34, 12, 1, true)); beamGeo.translate(0, -17, 0); beamGeo.rotateZ(Math.PI / 2);
    for (const s of [0, Math.PI]) { const b = new T.Mesh(beamGeo, _beamMat); b.rotation.set(0, s, -0.06); _beam.add(b); }
    group.add(_beam);

    // ---- The sun (or the moon), low over the sea ----
    _sunDisc = new T.Mesh(_own(new T.CircleGeometry(14, 24)), _own(new T.MeshBasicMaterial({ color: 0xffffff, fog: false, transparent: true, depthWrite: false })));
    _sunGlow = new T.Mesh(_own(new T.CircleGeometry(40, 24)), _own(new T.MeshBasicMaterial({ color: 0xffd9a0, fog: false, transparent: true, opacity: 0.25, depthWrite: false, blending: T.AdditiveBlending })));
    _sunDisc.renderOrder = _sunGlow.renderOrder = -2;
    group.add(_sunDisc, _sunGlow);

    _buildLife(group, mat);

    // The scene owns the board's light and sky; its colours are set here in
    // linear space, so BoardLook must not convert them again.
    _amb = _rim = null;
    ctx.scene.children.forEach(o => { if (o.isAmbientLight) _amb = o; else if (o.isDirectionalLight && o !== ctx.sun) _rim = o; });
    [ctx.sun, ctx.hemi, _amb, _rim].forEach(l => { if (l) l.userData.__ll = true; });
    _built = true;
    _dayAnim = null; _tideAnim = null;
    _setLevel(_level);
    _applyDay(_day, true);
}

function _buildLife(group, mat) {
    // Gulls: a V that flaps by flipping its own height.
    const GP = [];
    _p(GP, _G.box, 0xf8fafc, 0, 0, 0, 0, 0, 0, 0.22, 0.18, 0.8);
    for (const s of [-1, 1]) {
        _p(GP, _G.box, 0xf1f5f9, s * 0.62, 0.18, 0, 0, 0, s * 0.35, 1.25, 0.05, 0.36);
        _p(GP, _G.box, 0x334155, s * 1.2, 0.4, 0, 0, 0, s * 0.35, 0.3, 0.06, 0.3);
    }
    _p(GP, _G.cone4, 0xf59e0b, 0, 0, 0.5, Math.PI / 2, 0, 0, 0.06, 0.2, 0.06);
    _gullDef = [[0, 0, 34], [0, 0, 38], [-45, 62, 13], [45, 64, 14], [135, 63, 12], [-135, 70, 17], [90, 40, 20], [-90, 40, 15]].map(([a, r, y], i) => ({
        cx: Math.cos(a * D2R) * r, cz: Math.sin(a * D2R) * r, r: 7 + (i % 3) * 4, y, w: (i % 2 ? 1 : -1) * (0.35 + 0.08 * i), ph: i * 1.7,
    }));
    _gulls = _pool(_merge(GP), mat, _gullDef.length, 'isles-gulls', group);

    // Crabs on the sandbars at low tide, between the spaces.
    const CP = [];
    _p(CP, _G.sph, 0xef4444, 0, 0.14, 0, 0, 0, 0, 0.32, 0.16, 0.26);
    for (const s of [-1, 1]) {
        _p(CP, _G.sph, 0xdc2626, s * 0.34, 0.16, 0.24, 0, 0, 0, 0.12);
        _p(CP, _G.sph, 0x111827, s * 0.1, 0.3, 0.15, 0, 0, 0, 0.04);
        for (let l = 0; l < 3; l++) _p(CP, _G.box, 0xb91c1c, s * 0.38, 0.06, -0.12 + l * 0.12, 0, 0, s * 0.5, 0.28, 0.04, 0.04);
    }
    _crabSpots = [];
    ISL.forEach((I, i) => [38.7, 26.2].forEach((al, j) => {
        const side = (i + j) % 2 ? 2.5 : -2.5;
        _crabSpots.push({ x: I.ux * al - I.uz * side, z: I.uz * al + I.ux * side, ux: I.ux, uz: I.uz, ph: i * 2 + j * 3.1 });
    }));
    _crabs = _pool(_merge(CP), mat, _crabSpots.length, 'isles-crabs', group);

    // Smoke off Smoke Peak.
    _puffs = _pool(_own(new T.IcosahedronGeometry(1, 0)),
        _own(new T.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 1, transparent: true, opacity: 0.62, depthWrite: false, flatShading: true })), 12, 'isles-smoke', group);
    _puffs.userData.at = ISL.find(I => I.k === 'peak').crater;
    _puffLife = Array.from({ length: 12 }, (_, i) => i / 12);

    // Fish that jump now and then, each with a splash ring.
    const FP = [];
    _p(FP, _G.ico, 0x7dd3fc, 0, 0, 0, 0, 0, 0, 0.18, 0.22, 0.55);
    _p(FP, _G.cone4, 0x38bdf8, 0, 0, -0.62, -Math.PI / 2, 0, 0, 0.22, 0.3, 0.05);
    _fish = _pool(_merge(FP), mat, 3, 'isles-fish', group);
    const ringGeo = _own(new T.RingGeometry(0.6, 0.85, 20)); ringGeo.rotateX(-Math.PI / 2);
    _fishState = []; _splash = [];
    for (let i = 0; i < 3; i++) {
        _fishState.push({ t: -1 - i * 2.3, x: 0, z: 0, a: 0 });
        const s = new T.Mesh(ringGeo, _own(new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })));
        s.visible = false; _splash.push(s); group.add(s);
    }
    // Foam: where the water runs over a sandbar as the tide turns, and where
    // the chest comes up out of the sand or goes under. Pooled, never made
    // after build().
    _foams = [];
    for (let i = 0; i < 20; i++) {
        const m = new T.Mesh(ringGeo, _own(new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })));
        m.visible = false; m.renderOrder = 3; m.name = 'isles-foam';
        _foams.push({ m, t: 0, dur: 1, delay: 0, s0: 1, s1: 3, live: false, op: 0.75 });
        group.add(m);
    }
    _sandbarSpots = Object.keys(_ctx.graph || {}).filter(id => id.startsWith('sb_')).map(id => { const q = _ctx.getPos(id); return [q.x, q.z]; });

    // A sailing boat on a slow lap of the outer sea.
    const SP = [];
    _p(SP, _G.box, 0xf8fafc, 0, 0.3, 0, 0, 0, 0, 1.6, 0.8, 4.4);
    _p(SP, _G.cone4, 0xf8fafc, 0, 0.3, 2.85, Math.PI / 2, 0, Math.PI / 4, 1.12, 1.5, 0.56);
    _p(SP, _G.box, 0x1d4ed8, 0, 0.62, 0, 0, 0, 0, 1.65, 0.16, 4.45);
    _p(SP, _G.cyl6, 0x5b3a22, 0, 3.4, 0.3, 0, 0, 0, 0.08, 5.6, 0.08);
    _p(SP, _G.cone3, 0xfffbeb, 0, 3.6, -0.6, 0, Math.PI / 2, 0, 1.6, 5.0, 0.1);
    _p(SP, _G.cone3, 0xfca5a5, 0, 2.9, 1.5, 0, Math.PI / 2, 0, 1.1, 3.8, 0.08);
    _sail = new T.Mesh(_merge(SP), mat); _sail.name = 'isles-sailboat'; _sail.castShadow = true;
    group.add(_sail);

    // The lighthouse boats: one moored off Lantern Rock for each island.
    const BP = [];
    _p(BP, _G.box, 0xfafaf9, 0, 0.15, 0, 0, 0, 0, 1.5, 0.5, 2.9);
    _p(BP, _G.cone4, 0xfafaf9, 0, 0.15, 1.95, Math.PI / 2, 0, Math.PI / 4, 1.06, 1.0, 0.35);
    _p(BP, _G.box, 0xdc2626, 0, 0.35, 0.1, 0, 0, 0, 1.55, 0.12, 3.0);
    _p(BP, _G.box, 0x8a5a33, 0, 0.32, -0.6, 0, 0, 0, 1.3, 0.08, 0.5);
    _p(BP, _G.cyl6, 0x2b2b30, 0, 1.0, -1.25, 0, 0, 0, 0.05, 1.4, 0.05);
    _p(BP, _G.box, 0xfde68a, 0, 1.75, -1.25, 0, 0, 0, 0.22, 0.26, 0.22);
    const boatGeo = _merge(BP);
    _boats = ISL.map((I, i) => {
        const b = new T.Mesh(boatGeo, mat), a = (I.a + 40) * D2R;
        b.userData = { home: [Math.cos(a) * 10, Math.sin(a) * 10], yaw: Math.atan2(Math.cos(a), Math.sin(a)) + Math.PI / 2, isle: i, ride: null, back: -1 };
        b.name = 'isles-boat-' + I.k; b.castShadow = true;
        group.add(b);
        return b;
    });

    // The treasure chest, glowing a little.
    const TP = [];
    _p(TP, _G.box, 0x8b5a2b, 0, 0.3, 0, 0, 0, 0, 1.1, 0.6, 0.75);
    _p(TP, _G.cyl8, 0x7a4b22, 0, 0.6, 0, 0, 0, Math.PI / 2, 0.38, 1.1, 0.38);
    for (const s of [-0.35, 0.35]) _p(TP, _G.box, 0xfacc15, s, 0.45, 0, 0, 0, 0, 0.1, 0.9, 0.8);
    _p(TP, _G.sph, 0xfde047, 0.05, 0.95, 0.1, 0, 0, 0, 0.28, 0.12, 0.22);
    _chest = new T.Group(); _chest.name = 'isles-chest';
    const cm = new T.Mesh(_merge(TP), mat); cm.castShadow = true; cm.scale.setScalar(1.6);
    const glow = new T.Mesh(_G.sph, _own(new T.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.35, depthWrite: false, blending: T.AdditiveBlending })));
    glow.scale.setScalar(1.5); glow.position.y = 0.9;
    _chest.add(cm, glow); _chest.visible = false;
    group.add(_chest);
}
function _pool(geo, mat, n, name, group) {
    const m = new T.InstancedMesh(geo, mat, n);
    m.name = name; m.instanceMatrix.setUsage(T.DynamicDrawUsage); m.frustumCulled = false;
    // Every InstancedMesh on a shared material carries instance colours: three
    // r128 reuses the program across them and would read a missing one.
    for (let i = 0; i < n; i++) m.setColorAt(i, _c1.setRGB(1, 1, 1));
    group.add(m);
    return m;
}

// ============================================================
// THE TIDE
// ============================================================
function _setLevel(y) { _level = y; if (_wU) _wU.uLevel.value = y; }
export function setTide(level, animate = true) {
    _tide = level === 'low' ? 'low' : 'high';
    const to = _tide === 'low' ? LOW : HIGH;
    if (!_built || !animate || _calm()) { _tideAnim = null; _setLevel(to); return; }
    _tideAnim = { from: _level, to, t: 0, dur: 2.0 };
    // The water crosses the sand about halfway through the turn: a ring of
    // foam runs over each sandbar then, one after another down the bar.
    _sandbarSpots.forEach(([x, z], i) => _foam(x, z, 1.1, 3.6, 0.8 + (i % 3) * 0.14, 1.3, 0.7));
}

// One foam ring from the pool: grows from s0 to s1 over dur after delay, fading.
function _foam(x, z, s0, s1, delay, dur, op) {
    const f = _foams.find(q => !q.live) || _foams[0];
    if (!f) return;
    Object.assign(f, { t: 0, dur, delay, s0, s1, live: true, op });
    f.m.position.set(x, 0, z); f.m.visible = false;
}
function _tickFoam(dt) {
    for (const f of _foams) {
        if (!f.live) continue;
        f.t += dt;
        const u = (f.t - f.delay) / f.dur;
        if (u < 0) continue;
        if (u >= 1) { f.live = false; f.m.visible = false; continue; }
        f.m.visible = true;
        f.m.position.y = _level + 0.04;
        f.m.scale.setScalar(f.s0 + (f.s1 - f.s0) * _ss(0, 1, u));
        f.m.material.opacity = f.op * (1 - u) * _ss(0, 0.15, u);
    }
}
export function tideLevel() { return _tide; }
export function tideLevelY() { return _level; }
export function nodeY(id) { return typeof id === 'string' && id.startsWith('sb_') ? SB_TILE : 0; }

// ============================================================
// THE DAY
// ============================================================
const _K0 = [], _K1 = [];
function _lerpKey(f, out) {
    f = Math.max(0, Math.min(1, f));
    let i = 0;
    while (i < DAY.length - 2 && f > DAY[i + 1][0]) i++;
    const a = DAY[i], b = DAY[i + 1], k = _ss(0, 1, (f - a[0]) / (b[0] - a[0]));
    for (let j = 1; j < a.length; j++) {
        if (COLOR_KEYS.includes(j)) { const q = out[j] || (out[j] = [0, 0, 0]); q[0] = a[j]; q[1] = b[j]; q[2] = k; }
        else out[j] = _mix(a[j], b[j], k);
    }
    return out;
}
const _hex = (q, c) => c.set(q[0]).lerp(_c2.set(q[1]), q[2]);
let _skyCss = '';

function _applyDay(f, full) {
    if (!_ctx) return;
    const k = _lerpKey(f, _K0), sun = _ctx.sun, hemi = _ctx.hemi;
    const el = Math.max(14, k[6]) * D2R, az = k[7] * D2R;
    if (sun) {
        sun.position.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).multiplyScalar(110);
        _hex(k[4], sun.color).convertSRGBToLinear();
        sun.intensity = k[5];
    }
    if (hemi) { _hex(k[8], hemi.color).convertSRGBToLinear(); _hex(k[9], hemi.groundColor).convertSRGBToLinear(); hemi.intensity = k[10]; }
    if (_amb) _amb.intensity = k[11];
    if (_rim) _rim.intensity = 0.15 + 0.35 * k[12];
    if (_ctx.scene && _ctx.scene.fog) _hex(k[3], _ctx.scene.fog.color);
    if (_wU) {
        _wU.uAmb.value = k[12];
        _hex(k[3], _wU.uSky.value);
        _hex(k[4], _wU.uSunCol.value).multiplyScalar(Math.min(1, k[5] / 1.6));
        _wU.uSunDir.value.set(Math.cos(az) * Math.cos(k[6] * D2R), Math.sin(Math.max(4, k[6]) * D2R), Math.sin(az) * Math.cos(k[6] * D2R)).normalize();
    }
    // Lanterns light at dusk (and are still burning at sunrise); the beam turns at night.
    const lit = Math.max(_ss(0.68, 0.86, f), 1 - _ss(0, 0.07, f));
    _lampMat.color.setScalar(0.35 + 0.65 * lit);
    _haloMat.opacity = 0.42 * lit;
    _beamMat.opacity = 0.16 * Math.max(_ss(0.74, 0.92, f), 0.5 * (1 - _ss(0, 0.06, f)));
    const night = f > 0.93, se = Math.max(3, k[6] * (night ? 1 : 0.55)) * D2R;
    _sunDisc.position.set(Math.cos(az) * Math.cos(se), Math.sin(se), Math.sin(az) * Math.cos(se)).multiplyScalar(430);
    _sunGlow.position.copy(_sunDisc.position).multiplyScalar(1.01);
    _sunDisc.lookAt(0, 0, 0); _sunGlow.lookAt(0, 0, 0);
    _hex(k[4], _sunDisc.material.color).lerp(_c1.set(0xffffff), 0.45);
    _hex(k[4], _sunGlow.material.color);
    _sunGlow.material.opacity = night ? 0.1 : 0.22 + 0.2 * (1 - _ss(10, 40, k[6]));
    _sunDisc.scale.setScalar(night ? 0.55 : 1);
    // The CSS sky and the shadow fit are the costly part: a few times a second.
    if (full || ++_skyTick > 5) { _skyTick = 0; applySky(); if (sun) ShadowFit.attach(sun); }
}

/** The sky behind the canvas, from the day phase (Renderer.updateBiomeVisuals defers here). */
export function applySky() {
    if (typeof document === 'undefined' || !_c1) return;
    const k = _lerpKey(_dayAnim ? _dayNow() : _day, _K1);
    const top = '#' + _hex(k[1], _c1).getHexString(), bot = '#' + _hex(k[2], _c1).getHexString(), fog = '#' + _hex(k[3], _c1).getHexString();
    const s = `linear-gradient(to bottom, ${top} 0%, ${bot} 58%, ${fog} 100%)`;
    if (s !== _skyCss) { _skyCss = s; const el = document.getElementById('bg-gradient'); if (el) el.style.background = s; }
    const bgc = document.getElementById('bg-canvas');
    if (bgc) bgc.style.opacity = k[13].toFixed(2);
}
function _dayNow() { const a = _dayAnim; return _mix(a.from, a.to, _ss(0, 1, a.t / a.dur)); }

export function setDayPhase(f, animate = true) {
    f = Math.max(0, Math.min(1, +f || 0));
    if (!_built || !animate || _calm()) { _dayAnim = null; _day = f; if (_built) _applyDay(f, true); return; }
    _dayAnim = { from: _dayAnim ? _dayNow() : _day, to: f, t: 0, dur: 2.4 };
    _day = f;
}
export function dayPhase() { return _day; }

// ============================================================
// THE TREASURE
// ============================================================
export function showTreasure(nodeId, how = 'snap') {
    _treasureAt = nodeId || null;
    if (!_chest) return;
    const calm = _calm() || how === 'snap' || !_ctx;
    if (!nodeId) {
        // Gone: the tide takes it, or a player opens it. Either way it leaves
        // where it was standing, so it plays out in place.
        if (!_chest.visible || calm) { _chestAnim = null; _chest.visible = false; return; }
        _chestAnim = how === 'claim' ? { how, t: 0, dur: 0.95 } : { how: 'sink', t: 0, dur: 1.3, delay: 0.55 };
        _foam(_chest.position.x, _chest.position.z, 0.8, how === 'claim' ? 2.2 : 3.2, how === 'claim' ? 0 : 0.6, 1.0, 0.8);
        return;
    }
    const p = _ctx.getPos(nodeId);
    const isle = ISL.find(I => String(nodeId).startsWith('sb_' + I.k));
    const ux = isle ? isle.ux : 1, uz = isle ? isle.uz : 0;
    // Beside the tile, on the sand, so a token landing there stands next to it.
    _chest.position.set(p.x - uz * 2.6, SB_TOP, p.z + ux * 2.6);
    _chest.rotation.set(0, Math.atan2(ux, uz) + 0.4, 0);
    _chest.scale.setScalar(1);
    _chest.visible = true;
    if (calm || how !== 'rise') { _chestAnim = null; return; }
    // Washes up: it rises out of the sand once the water has gone down past it.
    _chestAnim = { how: 'rise', t: 0, dur: 0.9, delay: 1.1 };
    _chest.position.y = SB_TOP - 1.4;
    _chest.visible = false;
    _foam(_chest.position.x, _chest.position.z, 0.7, 3.0, 1.1, 1.1, 0.85);
}

/** Water breaking over a space (a token washed off a sandbar). */
export function splash(nodeId) {
    if (!_built || !_ctx || _calm() || typeof nodeId !== 'string') return;
    const p = _ctx.getPos(nodeId);
    _foam(p.x, p.z, 0.6, 3.4, 0, 0.9, 0.9);
    _foam(p.x, p.z, 0.4, 2.2, 0.25, 0.8, 0.7);
}

function _tickChest(dt) {
    const a = _chestAnim;
    if (!a || !_chest) return;
    a.t += dt;
    const u = Math.max(0, (a.t - (a.delay || 0)) / a.dur);
    const glow = _chest.children[1];
    if (a.how === 'rise') {
        if (a.t < (a.delay || 0)) return;
        _chest.visible = true;
        // Up out of the sand with a little overshoot, then settles.
        const k = Math.min(1, u), back = 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
        _chest.position.y = SB_TOP - 1.4 + 1.4 * back;
        _chest.rotation.z = Math.sin(k * Math.PI * 2) * 0.12 * (1 - k);
        if (glow) glow.material.opacity = 0.6 * k;
    } else if (a.how === 'sink') {
        if (a.t < (a.delay || 0)) return;
        // The tide rolls it over and pulls it under.
        const k = Math.min(1, u), e = k * k;
        _chest.position.y = SB_TOP - 1.6 * e;
        _chest.rotation.z = 0.6 * e;
        if (glow) glow.material.opacity = 0.35 * (1 - k);
    } else {
        // Claimed: the lid's glow flares, the chest hops and spins, then is gone.
        const k = Math.min(1, u);
        _chest.position.y = SB_TOP + Math.sin(k * Math.PI) * 1.3;
        _chest.rotation.y += dt * 9;
        _chest.scale.setScalar(Math.max(0.001, 1 - _ss(0.55, 1, k)));
        if (glow) glow.material.opacity = 0.9 * (1 - k) + 0.1;
    }
    if (u >= 1) {
        _chestAnim = null;
        if (a.how !== 'rise') { _chest.visible = false; _chest.scale.setScalar(1); _chest.rotation.z = 0; _chest.position.y = SB_TOP; }
        else { _chest.position.y = SB_TOP; _chest.rotation.z = 0; }
    }
}

// ============================================================
// THE LIGHTHOUSE BOAT (Renderer.boatRide drives it)
// ============================================================
// The boat leaves Lantern Rock on the side facing its island's dock, runs
// through the open water between two sandbars, and comes alongside the dock's
// jetty: a quadratic curve from its mooring, through a bend, to the jetty end.
export function rideBegin(toNodeId) {
    if (!_built || typeof toNodeId !== 'string') return null;
    const i = ISL.findIndex(I => toNodeId.startsWith(I.k + '_'));
    if (i < 0) return null;
    const I = ISL[i], b = _boats[i], h = b.userData.home, a1 = (I.a + 34) * D2R, a2 = (I.a + 9) * D2R;
    b.userData.ride = { p0: [h[0], h[1]], p1: [Math.cos(a1) * 30, Math.sin(a1) * 30], p2: [Math.cos(a2) * 46.4, Math.sin(a2) * 46.4] };
    b.userData.back = -1;
    return b;
}
function _bez(r, u, out) {
    const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
    out.x = a * r.p0[0] + b * r.p1[0] + c * r.p2[0];
    out.z = a * r.p0[1] + b * r.p1[1] + c * r.p2[1];
    return out;
}
/** Put the boat at u (0..1) along its run; `seat` (a Vector3) gets where the token sits. */
export function rideAt(boat, u, bob, seat) {
    const r = boat && boat.userData.ride;
    if (!r) return;
    _bez(r, u, boat.position);
    _bez(r, Math.min(1, u + 0.02), _v1);
    const yaw = u < 0.99 ? Math.atan2(_v1.x - boat.position.x, _v1.z - boat.position.z) : boat.rotation.y;
    boat.rotation.set(bob ? Math.sin(u * 19) * 0.05 : 0, yaw, bob ? Math.sin(u * 13) * 0.06 : 0);
    boat.position.y = _level - 0.05 + (bob ? Math.sin(u * 23) * 0.08 : 0);
    if (seat) seat.set(boat.position.x, boat.position.y + 0.45, boat.position.z);
    // A wake behind it while it runs (only when it is moving: bob is off for
    // the snaps at either end and under Reduce Motion), and a splash as it
    // comes alongside the jetty.
    if (bob) {
        const ud = boat.userData;
        if (u < 0.02) ud.wakeU = 0;
        if (u - (ud.wakeU || 0) > 0.09 && u < 0.97) {
            ud.wakeU = u;
            _foam(boat.position.x - Math.sin(yaw) * 1.6, boat.position.z - Math.cos(yaw) * 1.6, 0.5, 2.2, 0, 0.9, 0.55);
        }
        if (u >= 0.97 && !ud.docked) { ud.docked = true; _foam(boat.position.x, boat.position.z, 1.0, 3.0, 0, 0.8, 0.7); }
        if (u < 0.5) ud.docked = false;
    }
}
export function rideEnd(boat) {
    if (boat && boat.userData.ride) boat.userData.back = 0;     // rows home in update(); snaps home when life is off
}
function _moor(b, t) {
    const h = b.userData.home;
    b.position.set(h[0], _level - 0.05 + Math.sin(t * 1.3 + b.userData.isle) * 0.05, h[1]);
    b.rotation.set(0, b.userData.yaw, Math.sin(t * 1.1 + b.userData.isle) * 0.04);
}

// ============================================================
// PER FRAME
// ============================================================
function _calm() { try { return !!(_ctx && (_ctx.reduceMotion() || _ctx.batterySaver())); } catch (e) { return false; } }

export function update(time, dt) {
    if (!_built) return;
    // The tide and the day are the game's clock: they run while the match runs,
    // even under Battery saver (motion off snaps them when they are set).
    if (_tideAnim && dt > 0) {
        const a = _tideAnim; a.t += dt;
        _setLevel(_mix(a.from, a.to, _ss(0, 1, a.t / a.dur)));
        if (a.t >= a.dur) _tideAnim = null;
    }
    if (_dayAnim && dt > 0) {
        _dayAnim.t += dt;
        const done = _dayAnim.t >= _dayAnim.dur;
        _applyDay(done ? _dayAnim.to : _dayNow(), done);
        if (done) _dayAnim = null;
    }
    if (dt > 0) { _tickChest(dt); _tickFoam(dt); }
    const live = dt > 0 && !_calm(), lv = _wU.uLive;
    if (dt > 0) lv.value = live ? Math.min(1, lv.value + dt) : Math.max(0, lv.value - dt * 2);
    if (!live) {
        // Still life: the water holds still, the boats sit at their moorings
        // (a boat mid-ride is the ride's), the crabs stay where they are.
        for (const b of _boats) if (!b.userData.ride || b.userData.back >= 0) { b.userData.ride = null; b.userData.back = -1; _moor(b, _t); }
        _tickCrabs(false);
        return;
    }
    _t += dt;
    const t = _t;
    _wU.uTime.value = t;
    _palmU.value = t;
    if (_beamMat.opacity > 0.001) _beam.rotation.y = t * 0.55;

    for (let i = 0; i < _gullDef.length; i++) {
        const g = _gullDef[i], a = t * g.w + g.ph;
        _o.position.set(g.cx + Math.cos(a) * g.r, g.y + Math.sin(t * 0.7 + g.ph) * 1.2, g.cz + Math.sin(a) * g.r);
        _o.rotation.set(0, -a + (g.w > 0 ? 0 : Math.PI), (g.w > 0 ? 1 : -1) * 0.3);
        const flap = Math.sin(t * 7 + g.ph * 3), glide = Math.sin(t * 0.9 + g.ph) > 0.2;
        _o.scale.set(1, glide ? 0.75 : flap, 1);
        _o.updateMatrix(); _gulls.setMatrixAt(i, _o.matrix);
    }
    _gulls.instanceMatrix.needsUpdate = true;

    const sa = t * 0.012;
    _sail.position.set(Math.cos(sa) * 132, -0.2 + Math.sin(t * 1.4) * 0.12, Math.sin(sa) * 132);
    _sail.rotation.set(Math.sin(t * 1.1) * 0.04, -sa, -0.12 + Math.sin(t * 0.8) * 0.04);

    const c = _puffs.userData.at;
    for (let i = 0; i < _puffLife.length; i++) {
        let l = _puffLife[i] + dt / 8; if (l > 1) l -= 1; _puffLife[i] = l;
        _o.position.set(c[0] + l * 7 + Math.sin(t * 0.6 + i) * 0.8, c[1] + l * 15, c[2] - l * 4 + Math.cos(t * 0.5 + i * 2) * 0.6);
        _o.rotation.set(i, i * 2 + l, 0); _o.scale.setScalar((0.7 + l * 3.4) * (1 - _ss(0.82, 1, l)));
        _o.updateMatrix(); _puffs.setMatrixAt(i, _o.matrix);
    }
    _puffs.instanceMatrix.needsUpdate = true;

    // Fish: a jump every few seconds somewhere in the open water.
    for (let i = 0; i < _fishState.length; i++) {
        const f = _fishState[i];
        f.t += dt;
        if (f.t > 4.4 + i) {
            const q = (Math.floor(_h(t, i) * 4) * 90 + 22 + (_h(i, t) - 0.5) * 24) * D2R, r = 14 + _h(t * 3, i) * 28;
            f.x = Math.cos(q) * r; f.z = Math.sin(q) * r; f.a = _h(i, t * 2) * 6.28; f.t = 0;
        }
        const k = f.t / 0.9;
        if (k <= 1) {
            _o.position.set(f.x + Math.sin(f.a) * (k - 0.5) * 2.4, _level + Math.sin(k * Math.PI) * 1.5 - 0.2, f.z + Math.cos(f.a) * (k - 0.5) * 2.4);
            _o.rotation.set(-Math.cos(k * Math.PI) * 0.9, f.a, 0); _o.scale.setScalar(1);
        } else { _o.position.set(0, -20, 0); _o.rotation.set(0, 0, 0); _o.scale.setScalar(0.001); }
        _o.updateMatrix(); _fish.setMatrixAt(i, _o.matrix);
        const s = _splash[i], st = (f.t - 0.85) / 1.2, out = f.t < 0.25;
        s.visible = out || (st > 0 && st < 1);
        if (s.visible) {
            const u = out ? f.t / 0.6 : st, e = out ? -1.2 : 1.2;
            s.position.set(f.x + Math.sin(f.a) * e, _level + 0.03, f.z + Math.cos(f.a) * e);
            s.scale.setScalar(0.6 + u * 2.4); s.material.opacity = 0.7 * (1 - u);
        }
    }
    _fish.instanceMatrix.needsUpdate = true;

    _tickCrabs(true);

    for (const b of _boats) {
        const ud = b.userData;
        if (ud.ride && ud.back >= 0) {
            ud.back += dt / 4;
            if (ud.back >= 1) { ud.ride = null; ud.back = -1; }
            else { rideAt(b, 1 - _ss(0, 1, ud.back), true, null); b.rotation.y += Math.PI; continue; }
        }
        if (!ud.ride) _moor(b, t);
    }
    if (_chest.visible && !_chestAnim) _chest.children[1].material.opacity = 0.25 + 0.15 * Math.sin(t * 3);
}

function _tickCrabs(live) {
    // The crabs dig in as the water comes up and climb out as it goes down,
    // rather than popping in and out at one height.
    const k = _ss(SB_TOP - 0.1, SB_TOP - 0.4, _level);
    const show = k > 0.01;
    _crabs.visible = show;
    if (!show) return;
    for (let i = 0; i < _crabSpots.length; i++) {
        const c = _crabSpots[i], s = live ? Math.sin(_t * 0.8 + c.ph) * 1.2 : 0;
        _o.position.set(c.x + c.ux * s, SB_TOP + 0.02, c.z + c.uz * s);
        _o.rotation.set(0, Math.atan2(c.uz, -c.ux) + (live ? Math.sin(_t * 9 + c.ph) * 0.08 : 0), 0);
        _o.scale.setScalar(1.3 * k);
        _o.position.y -= 0.35 * (1 - k);
        _o.updateMatrix(); _crabs.setMatrixAt(i, _o.matrix);
    }
    _crabs.instanceMatrix.needsUpdate = true;
}

/** QA (qa/islesscene.js). */
export function qaInfo() {
    return { built: _built, level: _level, tide: _tide, day: _day, time: _wU ? _wU.uTime.value : null,
             water: !!(_water && _water.parent), crabs: !!(_crabs && _crabs.visible), chest: !!(_chest && _chest.visible),
             chestY: _chest ? +_chest.position.y.toFixed(2) : null, chestXZ: _chest ? [+_chest.position.x.toFixed(2), +_chest.position.z.toFixed(2)] : null, tideStill: !_tideAnim, chestAnim: _chestAnim ? _chestAnim.how : null,
             foam: _foams.filter(f => f.live).length, foamShown: _foams.filter(f => f.m.visible).length, sandbars: _sandbarSpots.length,
             low: LOW, high: HIGH, sandbarTop: SB_TOP, sandbarTile: SB_TILE };
}

export function dispose() {
    _owned.forEach(x => { try { x.dispose(); } catch (e) {} });
    _owned.length = 0;
    _built = false; _water = null; _wU = null; _tideAnim = null; _dayAnim = null;
    _boats = []; _chest = null; _splash = []; _chestAnim = null; _foams = []; _sandbarSpots = [];
}
