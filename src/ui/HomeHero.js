// ============================================================
// HOME HERO — the little live board behind the front screen.
// ============================================================
//
// The front screen used to be a logo on a gradient. Nothing on it said "board
// game", "these are the characters" or "this is fun"; the game's own look only
// started after three taps. This is the game itself, small: a curl of the
// board's own hex tiles on a grass island, the coin rings and a Star to race
// to, a die, and four of the cast in the four seat colours on their start pads,
// hopping in turn as if somebody were rolling.
//
// It is built to cost as little as possible:
//   · one small WebGL canvas, pixel ratio ≤ 1.5, drawn at most 30 times a second
//   · every repeated thing (tiles, shadows, trees, houses, pips) is ONE
//     InstancedMesh; ~70 draws a frame, most of them the four figures
//   · nothing allocates per frame
//   · it runs only while the HOME panel is showing and the tab is visible. The
//     PLAY / FRIENDS sheets pause it; leaving the splash (a match, the arcade,
//     the lobby) throws the WebGL context away, and coming back builds a new one
//   · Battery saver or reduce motion: one still frame, no loop
//   · no WebGL at all: #splash gets .hero-off and the CSS falls back to the
//     old row of blocks
//
// The scene is placed over #home-stage, the empty box the layout leaves between
// the logo and the buttons, so the figures always land in the gap whatever the
// screen shape is.
//
// window.__homeHero is read by qa/home.js: running, frames, draw calls, ms.
// ============================================================

import { createCharacterMesh, _roundedBox, _tint } from '../claw-core/engine/CharacterModels.js';
import { bevelHex, tileShadows } from '../engine/BoardLook.js';
import { PLAYER_SLOTS } from '../config/GameConfig.js';
import * as Settings from '../core/Settings.js';

const FPS = 30;
const MAX_RATIO = 1.5;
const TILE_R = 1.6, TILE_H = 0.4, TILE_TOP = TILE_H / 2;
const HOP_EVERY = 2.2;            // seconds between one figure's hop and the next
const HOP_LEN = 0.72;             // how long a hop takes
const DIE_X = -3.7, DIE_Y = 4.3;     // the die hovers on the left, clear of the Star and the coins

// Where things stand (x, z). The four figures share the START tile, the way
// tokens share a tile in a match (and so they can be big on a narrow phone);
// the road curls away behind them to the Star.
const START = [0, 0.6], START_R = 3.5;
const PADS = [[-2.45, 0.35], [-0.82, 1.45], [0.82, 1.45], [2.45, 0.35]];
const ROAD = [
    // x,    z,     top colour, what floats over it
    [ 4.3, -3.0,  0x2f9e57, 'coin'],
    [ 4.9, -6.4,  0x7c3aed, 'gem'],
    [ 2.0, -7.9,  0x2f9e57, 'coin'],
    [-1.3, -8.6,  0xdc4040, null],
    [-4.4, -9.8,  0xeab308, null],
    [-3.2, -12.8, 0x2f9e57, 'coin'],
    [ 0.4, -13.6, 0xf5b301, 'star'],
];
// Who stands on the pads: the four seats as a new match deals them.
const CAST = PLAYER_SLOTS.slice(0, 4).map(s => ({ type: s.charType, color: s.color }));

const $ = id => document.getElementById(id);
const stats = { running: false, mode: 'off', frames: 0, stills: 0, drawCalls: 0, triangles: 0,
                avgMs: 0, maxMs: 0, builds: 0, contexts: 0, error: '' };
let _scene = null, _cam = null, _gl = null, _canvas = null;
let _figs = [], _spin = [], _die = null, _star = null, _charShadows = null, _turnRing = null;
let _raf = 0, _last = 0, _t0 = 0, _t = 0, _wired = false;
let _msSum = 0, _msN = 0;
const _o = new THREE.Object3D();

export function init() {
    if (_wired) return;
    _wired = true;
    window.__homeHero = stats;
    _canvas = $('home-hero-canvas');
    const splash = $('splash');
    if (!_canvas || !splash) return;
    // Leaving the splash is a style change on it (display:none) from half a
    // dozen places; watching the attribute catches all of them.
    new MutationObserver(sync).observe(splash, { attributes: true, attributeFilter: ['style', 'data-panel'] });
    document.addEventListener('visibilitychange', sync);
    const stage = $('home-stage');
    // A new size needs a new still frame only when the still frame is all
    // there is; a live loop draws the next one anyway.
    const resized = () => { _place(); if (_gl && stats.mode === 'still') _still(); };
    if (stage && window.ResizeObserver) new ResizeObserver(resized).observe(stage);
    window.addEventListener('resize', resized);
    Settings.onChange(() => sync());
    sync();
}

/** Start, pause or tear down to match what is on screen. */
export function sync() {
    const splash = $('splash');
    if (!splash || !_canvas) return;
    const onSplash = splash.style.display !== 'none';
    const onHome = onSplash && (splash.dataset.panel || 'home') === 'home' && !document.hidden;
    splash.classList.toggle('home-calm', _calm());
    if (!onSplash) { _teardown(); return; }
    if (!onHome) { _stop(); return; }
    if (!_ensure()) return;
    _place();
    if (_calm()) { _stop(); _still(); stats.mode = 'still'; }
    else _start();
}

function _calm() {
    try { return !!Settings.get('batterySaver') || !!Settings.get('reduceMotion'); } catch (e) { return false; }
}

// ---- lifecycle ----

function _ensure() {
    if (_gl) return true;
    if (stats.error) return false;
    try {
        if (!_scene) _build();
        _gl = new THREE.WebGLRenderer({ canvas: _canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
        _gl.setClearColor(0x000000, 0);
        _gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_RATIO));
        stats.contexts++;
        $('splash').classList.remove('hero-off');
        return true;
    } catch (e) {
        stats.error = String(e && e.message || e);
        console.warn('[HomeHero] no live scene:', e);
        $('splash').classList.add('hero-off');
        _gl = null;
        return false;
    }
}

function _start() {
    if (_raf) return;
    stats.running = true; stats.mode = 'live';
    _last = 0;
    _raf = requestAnimationFrame(_frame);
}

function _stop() {
    if (_raf) cancelAnimationFrame(_raf);
    _raf = 0;
    stats.running = false;
    if (stats.mode === 'live') stats.mode = 'paused';
}

function _teardown() {
    _stop();
    stats.mode = 'off';
    if (!_gl) return;
    // The context is thrown away, not kept: a match needs the board's own, the
    // arcade a stage's, and phones cap live contexts hard.
    try { _gl.forceContextLoss(); } catch (e) {}
    try { _gl.dispose(); } catch (e) {}
    _gl = null;
    // A canvas keeps its (now lost) context for life, so coming back needs a
    // fresh element to make a new one on.
    const fresh = _canvas.cloneNode(false);
    _canvas.replaceWith(fresh);
    _canvas = fresh;
}

function _frame(now) {
    _raf = requestAnimationFrame(_frame);
    if (_last && now - _last < 1000 / FPS - 2) return;
    const dt = _last ? Math.min(0.1, (now - _last) / 1000) : 0;
    _last = now;
    if (!_t0) _t0 = now;
    _t += dt;
    _animate(_t, dt);
    _render();
}

function _still() {
    if (!_gl) return;
    // A posed frame: one figure mid-hop, so even the still says "it's a turn".
    _animate(HOP_EVERY + HOP_LEN * 0.42, 0);
    _render();
    stats.stills++;
}

function _render() {
    const t0 = performance.now();
    _gl.render(_scene, _cam);
    const ms = performance.now() - t0;
    stats.frames++;
    stats.drawCalls = _gl.info.render.calls;
    stats.triangles = _gl.info.render.triangles;
    _msSum += ms; _msN++;
    stats.avgMs = +(_msSum / _msN).toFixed(2);
    if (_msN > 3) stats.maxMs = Math.max(stats.maxMs, +ms.toFixed(2));
}

// ---- fitting the scene to the gap ----

function _place() {
    const splash = $('splash'), stage = $('home-stage');
    if (!_canvas || !splash || !stage) return;
    const sr = splash.getBoundingClientRect(), r = stage.getBoundingClientRect();
    if (r.height < 40 || r.width < 40) return;
    // The canvas spans the full width of the screen (the content column is
    // narrower) and reaches a little above the stage so the trees and houses
    // at the back can stand behind the tag line.
    // Portrait: the full width of the screen. A phone on its side puts the
    // doors beside the stage, so the board keeps to the stage's column.
    // (Beside, not merely narrower: on a tablet the stage is a centred column.)
    const main = $('home-main'), mr = main && main.getBoundingClientRect();
    const side = !!mr && mr.width > 0 && mr.left >= r.right - 1;
    // On its side the stage runs the full height with no words above it, so
    // there is nothing to stand behind: no lift.
    const lift = side ? 0 : Math.min(70, r.height * 0.22);
    const W = Math.round(side ? r.right - sr.left + 12 : splash.clientWidth), H = Math.round(r.height + lift);
    const top = r.top - sr.top + splash.scrollTop - lift;
    _canvas.style.top = `${Math.round(top)}px`;
    _canvas.style.height = `${H}px`;
    _canvas.style.width = `${W}px`;
    _canvas.classList.toggle('side', side);
    if (!_gl) return;
    _gl.setSize(W, H, false);
    _frameCamera(W, H, lift / H);
}

// The points that must be on screen: the pad edges, the figures' heads at the
// top of a hop, the die, the far end of the road and the Star.
const _KEY = [[-3.6, 0, 2.4], [3.6, 0, 2.4], [0, 0, 4.1], [-3.3, 3.7, 0.35], [3.3, 3.7, 0.35], [-4.6, 5.2, -1.8],
              [0.4, 3.9, -13.6]].map(p => new THREE.Vector3(...p));
const _v = new THREE.Vector3(), _aim = new THREE.Vector3();
const TILT = 0.3;                          // radians above the horizon (~29°)

// Point the camera from distance d, nudging the aim up or down until the key
// points sit centred in the band [yLo, yHi] (NDC). Returns how tall and how
// wide they come out.
function _pose(d, yLo, yHi) {
    _aim.set(0, 0.9, -4.6);
    let span = 0, wide = 0;
    for (let it = 0; it < 4; it++) {
        _cam.position.set(_aim.x, _aim.y + Math.sin(TILT) * d, _aim.z + Math.cos(TILT) * d);
        _cam.lookAt(_aim);
        _cam.updateMatrixWorld(true);
        let lo = 9, hi = -9; wide = 0;
        for (const k of _KEY) { _v.copy(k).project(_cam); lo = Math.min(lo, _v.y); hi = Math.max(hi, _v.y); wide = Math.max(wide, Math.abs(_v.x)); }
        span = hi - lo;
        const off = (lo + hi) / 2 - (yLo + yHi) / 2;
        // Above the band's middle: aim higher, which moves everything down.
        _aim.y += off * Math.tan((_cam.fov * Math.PI / 180) / 2) * d * 0.9;
    }
    return { span, wide };
}

function _frameCamera(W, H, liftFrac) {
    _cam.aspect = W / H;
    _cam.updateProjectionMatrix();
    // NDC y runs -1 (bottom) .. 1 (top); the top `liftFrac` is behind the words.
    const yLo = -0.94, yHi = 1 - 2 * liftFrac - 0.04;
    let lo = 6, hi = 90;
    for (let i = 0; i < 18; i++) {
        const d = (lo + hi) / 2, r = _pose(d, yLo, yHi);
        if (r.span <= yHi - yLo && r.wide <= 0.9) hi = d; else lo = d;
    }
    _pose(hi, yLo, yHi);
    _cam.userData.base = _cam.position.x;
    _cam.userData.dist = hi;
}

// ---- the scene ----

function _build() {
    stats.builds++;
    const s = new THREE.Scene();
    s.fog = new THREE.Fog(0x3a1361, 24, 62);
    _cam = new THREE.PerspectiveCamera(32, 1, 0.5, 120);

    s.add(new THREE.HemisphereLight(0xfff0ff, 0x3b2160, 0.95));
    const key = new THREE.DirectionalLight(0xfff1d6, 1.05); key.position.set(5, 11, 9); s.add(key);
    const rim = new THREE.DirectionalLight(0xff8ad8, 0.55); rim.position.set(-8, 6, -10); s.add(rim);

    // The island: grass on top, earth round the side, a darker band at the lip.
    const isl = new THREE.Mesh(new THREE.CylinderGeometry(17, 15.5, 1.6, 40, 1),
        [new THREE.MeshLambertMaterial({ color: 0x6b3f2a }), new THREE.MeshLambertMaterial({ color: 0x41a84f }),
         new THREE.MeshLambertMaterial({ color: 0x41a84f })]);
    isl.position.set(0, -0.8, -5);
    s.add(isl);

    // START: one big tile of the board's own bevelled hex, with a seat-coloured
    // spot under each figure. Its colour is a dim multiplier: the scene is lit
    // past 1.0 on top, and a white tile would clip the check flat.
    const start = new THREE.Mesh(bevelHex(START_R, 0.5), new THREE.MeshLambertMaterial({ color: 0xaea4c4, vertexColors: true, map: _checker() }));
    start.position.set(START[0], 0.25 - TILE_TOP, START[1]);
    s.add(start);
    const spots = new THREE.InstancedMesh(new THREE.CircleGeometry(1.0, 24), new THREE.MeshLambertMaterial({ color: 0xffffff }), PADS.length);
    const col = new THREE.Color();
    PADS.forEach(([x, z], i) => {
        _o.position.set(x, TILE_TOP + 0.012, z); _o.rotation.set(-Math.PI / 2, 0, 0); _o.updateMatrix();
        spots.setMatrixAt(i, _o.matrix); spots.setColorAt(i, col.setHex(CAST[i].color));
    });
    _o.rotation.set(0, 0, 0);
    s.add(spots);

    // The road: one InstancedMesh of the same hex, coloured per space.
    const tiles = new THREE.InstancedMesh(bevelHex(TILE_R, TILE_H),
        new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }), ROAD.length);
    ROAD.forEach(([x, z, c], i) => {
        _o.position.set(x, 0, z); _o.updateMatrix();
        tiles.setMatrixAt(i, _o.matrix);
        tiles.setColorAt(i, col.setHex(c));
    });
    s.add(tiles);
    s.add(tileShadows(ROAD.map(([x, z]) => [x, 0.012, z + 0.25]).concat([[START[0], 0.012, START[1] + 0.4]]), 4.4));

    // Little stepping stones between road tiles: the "this is a path" cue.
    const stones = [];
    const chain = [[1.9, -2.0]].concat(ROAD.map(r => [r[0], r[1]]));
    for (let i = 0; i < chain.length - 1; i++) {
        const [ax, az] = chain[i], [bx, bz] = chain[i + 1];
        for (let k = 1; k <= 2; k++) { const f = k / 3; stones.push([ax + (bx - ax) * f, az + (bz - az) * f]); }
    }
    const stoneMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.34, 0.38, 0.12, 10),
        new THREE.MeshLambertMaterial({ color: 0xf3e9c8 }), stones.length);
    stones.forEach(([x, z], i) => { _o.position.set(x, 0.02, z); _o.updateMatrix(); stoneMesh.setMatrixAt(i, _o.matrix); });
    s.add(stoneMesh);

    // What floats over the road: coin rings, a mystery gem, and the Star.
    const gold = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xb45309, emissiveIntensity: 0.55, metalness: 0.45, roughness: 0.3, fog: false });
    const ringGeo = new THREE.TorusGeometry(0.5, 0.15, 8, 20);
    _spin = [];
    ROAD.forEach(([x, z, , what], i) => {
        if (what === 'coin') {
            const m = new THREE.Mesh(ringGeo, gold); m.position.set(x, 0.95, z);
            s.add(m); _spin.push({ m, base: 0.95, ph: i * 1.3, sp: 1.6 });
        } else if (what === 'gem') {
            const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 0),
                new THREE.MeshStandardMaterial({ color: 0xc084fc, emissive: 0x6d28d9, emissiveIntensity: 0.5, roughness: 0.25, flatShading: true }));
            m.scale.set(1, 1.35, 1); m.position.set(x, 1.25, z);
            s.add(m); _spin.push({ m, base: 1.25, ph: 2.1, sp: 1.1 });
        } else if (what === 'star') {
            const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.15, 1.0, 8), new THREE.MeshLambertMaterial({ color: 0xc4a2ff }));
            plinth.position.set(x, 0.7, z); s.add(plinth);
            _star = new THREE.Mesh(_starGeo(1.25, 0.55, 0.42), new THREE.MeshStandardMaterial({
                color: 0xffd43b, emissive: 0xf59e0b, emissiveIntensity: 0.9, metalness: 0.3, roughness: 0.3, fog: false }));
            _star.position.set(x, 2.7, z);
            s.add(_star);
            const glow = new THREE.Mesh(new THREE.CircleGeometry(2.6, 28), new THREE.MeshBasicMaterial({
                map: _glowTex(), color: 0xffd27a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
            glow.position.set(x, 2.7, z - 0.3);
            s.add(glow);
        }
    });

    // The die, hovering over the pads: the board-game signal.
    _die = new THREE.Group();
    _die.add(new THREE.Mesh(_roundedBox(1.25, 1.25, 1.25, 0.24, 3), new THREE.MeshStandardMaterial({ color: 0xfdfdff, roughness: 0.35 })));
    _die.add(_pips(1.25));
    _die.position.set(DIE_X, DIE_Y, -1.8);
    s.add(_die);

    // The cast.
    _figs = CAST.map((c, i) => {
        const g = createCharacterMesh(c.type, c.color);
        // Its own contact shadow would hop with it; the pad keeps one instead.
        g.traverse(o => { if (o.userData.contact) o.visible = false; });
        const [x, z] = PADS[i];
        g.position.set(x, TILE_TOP, z);
        g.userData.yaw = Math.atan2(-x * 0.06, 1);           // a touch towards the middle
        g.rotation.y = g.userData.yaw;
        s.add(g);
        return g;
    });
    // Whose turn it is: the gold ring a match puts under the player to move.
    _turnRing = new THREE.Mesh(new THREE.RingGeometry(1.02, 1.32, 32), new THREE.MeshBasicMaterial({
        color: 0xffd23f, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
    _turnRing.rotation.x = -Math.PI / 2;
    _turnRing.renderOrder = 2;
    s.add(_turnRing);
    _charShadows = tileShadows(PADS.map(([x, z]) => [x, TILE_TOP + 0.01, z]), 1.9);
    s.add(_charShadows);

    // Scenery at the back: trees and a few houses (three draws for all of them).
    _trees(s);
    _houses(s);

    _scene = s;
}

function _starGeo(R, r, depth) {
    const sh = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R;
        const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
        if (i) sh.lineTo(x, y); else sh.moveTo(x, y);
    }
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 2 });
    g.center();
    return g;
}

// A soft two-tone check for the START tile, like the board's start line.
function _checker() {
    const S = 64, N = 8, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d');
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        x.fillStyle = (i + j) % 2 ? '#bfa8ee' : '#ffffff';
        x.fillRect(i * S / N, j * S / N, S / N, S / N);
    }
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter;
    return t;
}

function _glowTex() {
    const S = 64, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d'), g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,.75)'); g.addColorStop(0.4, 'rgba(255,255,255,.25)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, S, S);
    return new THREE.CanvasTexture(c);
}

// The 21 pips of a die as one InstancedMesh of flattened spheres.
function _pips(size) {
    const h = size / 2 + 0.005, q = size * 0.27;
    const faces = [   // [normal axis, sign, pips as (u, v) in -1..1]
        ['z', 1, [[0, 0]]],
        ['z', -1, [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]]],
        ['x', 1, [[-1, -1], [1, 1]]],
        ['x', -1, [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, 0]]],
        ['y', 1, [[-1, -1], [0, 0], [1, 1]]],
        ['y', -1, [[-1, -1], [-1, 1], [1, -1], [1, 1]]],
    ];
    const pts = [];
    faces.forEach(([ax, sg, list]) => list.forEach(([u, v]) => {
        const p = ax === 'x' ? [sg * h, u * q, v * q] : ax === 'y' ? [u * q, sg * h, v * q] : [u * q, v * q, sg * h];
        pts.push({ p, ax });
    }));
    const m = new THREE.InstancedMesh(new THREE.SphereGeometry(0.12, 10, 6),
        new THREE.MeshStandardMaterial({ color: 0x1f2340, roughness: 0.5 }), pts.length);
    pts.forEach(({ p, ax }, i) => {
        _o.position.set(p[0], p[1], p[2]);
        _o.scale.set(ax === 'x' ? 0.35 : 1, ax === 'y' ? 0.35 : 1, ax === 'z' ? 0.35 : 1);
        _o.updateMatrix(); m.setMatrixAt(i, _o.matrix);
    });
    _o.scale.set(1, 1, 1);
    return m;
}

function _trees(s) {
    const spots = [[-9.5, -3], [-11, -7.5], [-8.5, -12], [8.8, -6.5], [10.6, -10.5], [6.5, -13.8],
                   [-6.8, -15.5], [12, -2.5], [-12.6, -1.5], [3.8, -16.6]];
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.3, 1.2, 6),
        new THREE.MeshLambertMaterial({ color: 0x7a4a2a }), spots.length);
    const crown = new THREE.InstancedMesh(new THREE.ConeGeometry(1.25, 2.8, 7),
        new THREE.MeshLambertMaterial({ color: 0xffffff }), spots.length);
    const c = new THREE.Color();
    spots.forEach(([x, z], i) => {
        const k = 0.85 + ((i * 37) % 10) / 22;
        _o.position.set(x, 0.6 * k, z); _o.scale.set(k, k, k); _o.updateMatrix(); trunk.setMatrixAt(i, _o.matrix);
        _o.position.set(x, 2.3 * k, z); _o.updateMatrix(); crown.setMatrixAt(i, _o.matrix);
        crown.setColorAt(i, c.setHex(i % 3 === 0 ? 0x1f8a4c : i % 3 === 1 ? 0x2fa85a : 0x178045));
    });
    _o.scale.set(1, 1, 1);
    s.add(trunk, crown);
}

// Little houses far back: a body and a pyramid roof each, two draws for all.
function _houses(s) {
    const spots = [[-12.5, -17.5, 0xf9a8d4, 0xbe185d], [-7.5, -20.5, 0x93c5fd, 0x1d4ed8], [9.5, -18.5, 0xfde68a, 0xb45309],
                   [13.5, -14.5, 0xc4b5fd, 0x6d28d9], [4.5, -21.5, 0xfca5a5, 0xb91c1c], [-2, -22.5, 0x86efac, 0x15803d],
                   [-15.5, -12.5, 0xfdba74, 0xc2410c]];
    const body = new THREE.InstancedMesh(_roundedBox(1, 1, 1, 0.06, 2), new THREE.MeshLambertMaterial({ color: 0xffffff }), spots.length);
    const roof = new THREE.InstancedMesh(new THREE.ConeGeometry(0.78, 0.62, 4), new THREE.MeshLambertMaterial({ color: 0xffffff }), spots.length);
    const c = new THREE.Color();
    spots.forEach(([x, z, wall, top], i) => {
        const h = 1.7 + (i % 3) * 0.45, w = 2.3;
        _o.position.set(x, h / 2, z); _o.rotation.set(0, 0.3 * (i % 2 ? 1 : -1), 0); _o.scale.set(w, h, w); _o.updateMatrix();
        body.setMatrixAt(i, _o.matrix); body.setColorAt(i, c.setHex(wall));
        _o.position.set(x, h + 0.62 * w / 2 - 0.05, z); _o.rotation.y += Math.PI / 4; _o.scale.set(w, w, w); _o.updateMatrix();
        roof.setMatrixAt(i, _o.matrix); roof.setColorAt(i, c.setHex(top));
    });
    _o.rotation.set(0, 0, 0); _o.scale.set(1, 1, 1);
    s.add(body, roof);
}

// ---- motion ----

function _animate(t, dt) {
    const turn = Math.floor(t / HOP_EVERY) % _figs.length;
    const u = (t % HOP_EVERY) / HOP_LEN;           // 0..1 while hopping, >1 resting
    _figs.forEach((g, i) => {
        const [x, z] = PADS[i];
        let y = TILE_TOP, sy = 1 + 0.025 * Math.sin(t * 3.4 + i * 1.7), lean = 0;
        if (i === turn && u < 1) {
            if (u < 0.18) sy = 1 - 0.16 * Math.sin(u / 0.18 * Math.PI / 2);                    // crouch
            else if (u < 0.82) { const a = (u - 0.18) / 0.64; y += 1.25 * Math.sin(a * Math.PI); sy = 1.09 - 0.12 * a; lean = 0.25 * Math.sin(a * Math.PI * 2); }
            else sy = 0.88 + 0.12 * ((u - 0.82) / 0.18);                                     // land
        }
        g.position.y = y;
        g.scale.set(1 + (1 - sy) * 0.5, sy, 1 + (1 - sy) * 0.5);
        g.rotation.y = g.userData.yaw + 0.14 * Math.sin(t * 0.7 + i * 2.1) + lean;
        // The shadow stays on the pad and shrinks as the figure leaves it.
        const k = 1.9 * (1 - Math.min(0.45, (y - TILE_TOP) * 0.32));
        _o.position.set(x, TILE_TOP + 0.01, z); _o.rotation.set(0, 0, 0); _o.scale.set(k, 1, k); _o.updateMatrix();
        _charShadows.setMatrixAt(i, _o.matrix);
    });
    _charShadows.instanceMatrix.needsUpdate = true;
    _turnRing.position.set(PADS[turn][0], TILE_TOP + 0.03, PADS[turn][1]);
    const pulse = 1 + 0.06 * Math.sin(t * 6);
    _turnRing.scale.set(pulse, pulse, pulse);
    _o.scale.set(1, 1, 1);

    _spin.forEach(p => { p.m.rotation.y = t * p.sp + p.ph; p.m.position.y = p.base + 0.12 * Math.sin(t * 2 + p.ph); });
    if (_star) { _star.rotation.y = Math.sin(t * 0.9) * 0.6; _star.position.y = 2.7 + 0.15 * Math.sin(t * 1.6); }
    if (_die) {
        _die.rotation.set(0.55 + t * 0.45, 0.75 + t * 0.6, 0.2);
        _die.position.y = DIE_Y + 0.18 * Math.sin(t * 1.3);
    }
    // A slow sway of the camera: depth without anything moving fast.
    if (_cam.userData.base !== undefined) _cam.position.x = _cam.userData.base + 0.55 * Math.sin(t * 0.22);
    if (dt === 0 && _cam.userData.base !== undefined) _cam.position.x = _cam.userData.base;
}
