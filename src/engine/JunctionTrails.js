// ============================================================
// JUNCTION TRAILS — the roads out of a fork, painted on the board.
// ============================================================
// At a fork the player is choosing a direction, and the board is a city: from
// the overhead shot, and even more from the map view once they have dragged it
// around, "which road is which" had to be worked out from one arrow per road
// near the fork. Each candidate road now carries a ribbon of chevrons flowing
// away from the fork for several spaces, in the colour of the card that names
// it, with a ring on the space the roll would stop on.
//
// COST. A small pool of trail slots (one per road; a fork has two or three),
// each with ONE mesh, ONE preallocated geometry and ONE material that live for
// the whole session: a new fork rewrites the slot's vertex data in place and
// sets its draw range, so no shader is compiled and nothing is allocated after
// the first fork. The chevrons move by a single shared time uniform read in
// the shader, so a frame is one float add. Battery saver and Reduce Motion
// hold the time still: the chevrons are still there, they just do not flow.
// The match being paused holds it too, because the renderer passes dt = 0.
//
// NOT COLOUR ALONE. Each slot has its own pattern as well as its own colour:
// road 1 carries single chevrons, road 2 double, road 3 triple, road 4 four — the
// same count of › marks that its card and its label on the board show — so a
// player who cannot tell the colours apart still tells the roads apart, and
// every chevron points the way the road runs.
//
// The ribbon's width is a uniform as well, so the map view (camera far up) can
// fatten the trails without rebuilding anything.
//
// WHERE YOU LAND. "Players should be able to see exactly where they'd land by
// highlighting the spot they'd land on" (Caleb, Dec 21). The space the roll
// stops on if the player takes a road is lit in the road's colour: a glowing
// disc filling the tile, a bright ring round it and a soft column of light
// standing on it, so it reads from the overhead fork shot and from the far-off
// map camera alike (ui/JunctionGuide.js hangs a small chip over it saying what
// the space does). When the road meets another fork before the roll is used
// up, the spaces it could still end on get fainter, smaller rings instead (no
// glow: nothing is certain yet). One shared ring, disc and column geometry for
// every slot; each slot owns its few materials, made once and recoloured.
//
// PREVIEW. When the player taps a road (ui/ForkChoice.js), focus() keeps that
// road bright and dims the others: one alpha per slot (a uniform for the trail,
// the opacity of the landing's materials), nothing rebuilt.
//
// LIGHT. The trail is a light guide to the landing, not the headline: a thin
// band and small chevrons. The landing is the headline.
// ============================================================

import { TILE_TOP } from './TokenRest.js';
import { authoredHex } from './BoardLook.js';

const _time = { value: 0 };   // shared by every trail material
const _wide = { value: 1 };   // 1 in play, more in the map view
const _tex = [];              // chevron patterns (1, 2, 3 marks), drawn once each
let _ringGeo = null;          // the landing ring, shared by every slot
let _pinGeo = null;           // the landing's column of light, shared by every slot
let _discGeo = null;          // the landing's glow disc, shared by every slot
const DISC_A = 0.62;          // the glow disc's opacity, in full
const COLUMN_A = 0.8;         // the column's
const RING_A = 1;             // the ring's
const EDGE_A = 0.6;           // the dark edge round the ring (reads on a pale road)
let _edgeGeo = null;          // that edge, shared by every slot
const DIM = 0.22;             // a road that is not the previewed one
const MAX_GHOSTS = 6;         // possible landings past a second fork, per road
const PIN = 6;                // column height, in ring sizes
const _pool = [];             // trail slots, made on first use and kept
let _live = 0;                // how many slots the open fork uses
let _scene = null;

const Y = TILE_TOP + 0.09;    // just above the tile tops
const MAX_SEG = 192;          // segments a slot's geometry holds
const SEG_LEN = 0.6;          // world units per segment, before the cap

// `count` chevrons side by side, pointing along +u: white fill, dark rim,
// transparent elsewhere. The shader multiplies by the road's colour, so the rim
// reads dark on any board and the fill reads as the card's colour.
function _chevronTexture(count) {
    if (_tex[count]) return _tex[count];
    const c = document.createElement('canvas');
    c.width = 64 * count; c.height = 64;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, 64);
    g.lineJoin = 'round';
    // Packed tighter than one per cell, so 2 and 3 read as a group (» ⋙).
    const step = count === 1 ? 0 : 22;
    const x0 = (c.width - (30 + step * (count - 1))) / 2 - 6;
    for (let i = 0; i < count; i++) {
        const x = x0 + i * step;
        g.beginPath();
        g.moveTo(x, 8); g.lineTo(x + 30, 32); g.lineTo(x, 56); g.lineTo(x + 12, 32); g.closePath();
        g.lineWidth = 7; g.strokeStyle = 'rgba(10,14,24,0.95)'; g.stroke();
        g.fillStyle = '#ffffff'; g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = 4;
    return (_tex[count] = t);
}

const VERT = `
attribute vec3 aSide;
attribute float aU;
attribute float aFrac;
uniform float uWide;
varying vec2 vUv;
varying float vFrac;
void main() {
    vec3 p = position + aSide * uWide;
    vUv = vec2(aU / uWide, uv.y);
    vFrac = aFrac;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

// A soft band in the road's colour under the chevrons, so the road reads as
// one stripe even between them; both ends fade so the trail starts at the fork
// and runs out rather than stopping in a hard edge.
const FRAG = `
uniform sampler2D map;
uniform vec3 uColor;
uniform float uTime;
uniform float uAlpha;
varying vec2 vUv;
varying float vFrac;
void main() {
    vec4 t = texture2D(map, vec2(vUv.x - uTime, vUv.y));
    float edge = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
    float ends = smoothstep(0.0, 0.06, vFrac) * smoothstep(1.0, 0.82, vFrac);
    vec3 fill = mix(uColor, vec3(1.0), 0.18);
    vec3 col = mix(uColor * 0.55, fill * t.r, t.a);
    float a = max(t.a * 0.8, 0.18 * edge) * ends * uAlpha;
    gl_FragColor = vec4(col, a);
}`;

// Slot `i` (its pattern is i + 1 chevrons). Built once, reused at every fork.
function _slot(i) {
    if (_pool[i]) return _pool[i];
    const V = (MAX_SEG + 1) * 2;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(V * 3), 3));
    geo.setAttribute('aSide',    new THREE.BufferAttribute(new Float32Array(V * 3), 3));
    geo.setAttribute('uv',       new THREE.BufferAttribute(new Float32Array(V * 2), 2));
    geo.setAttribute('aU',       new THREE.BufferAttribute(new Float32Array(V), 1));
    geo.setAttribute('aFrac',    new THREE.BufferAttribute(new Float32Array(V), 1));
    const idx = new Uint16Array(MAX_SEG * 6);
    for (let s = 0; s < MAX_SEG; s++) {
        const a = s * 2;
        idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], s * 6);
    }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const uv = geo.attributes.uv.array;
    for (let v = 0; v < V; v++) uv[v * 2 + 1] = v & 1;
    const count = Math.min(4, i + 1);
    const mat = new THREE.ShaderMaterial({
        uniforms: { map: { value: _chevronTexture(count) }, uColor: { value: new THREE.Color() }, uTime: _time, uWide: _wide, uAlpha: { value: 1 } },
        vertexShader: VERT, fragmentShader: FRAG,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    // The width is changed in the shader, so the bounds the culler would use
    // are too small in the map view. Two or three meshes: just draw them.
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    if (!_ringGeo) { _ringGeo = new THREE.RingGeometry(1.25, 1.75, 40); _ringGeo.rotateX(-Math.PI / 2); }
    const ring = new THREE.Mesh(_ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false }));
    ring.renderOrder = 7;
    if (!_pinGeo) _pinGeo = _makeColumn();
    if (!_discGeo) { _discGeo = new THREE.CircleGeometry(1.75, 40); _discGeo.rotateX(-Math.PI / 2); }
    // The column of light on the landing ("pin" kept as its name: probes and
    // the map's tap read it as the landing marker).
    const pin = new THREE.Mesh(_pinGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: COLUMN_A,
        alphaMap: _columnFade(), depthWrite: false, side: THREE.DoubleSide }));
    pin.renderOrder = 8;
    const disc = new THREE.Mesh(_discGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: DISC_A, depthWrite: false }));
    disc.renderOrder = 6;
    if (!_edgeGeo) { _edgeGeo = new THREE.RingGeometry(1.7, 2.15, 40); _edgeGeo.rotateX(-Math.PI / 2); }
    const edge = new THREE.Mesh(_edgeGeo, new THREE.MeshBasicMaterial({ color: 0x0b0913, transparent: true, opacity: EDGE_A, depthWrite: false }));
    edge.renderOrder = 6;
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false });
    const ghosts = [];
    for (let g = 0; g < MAX_GHOSTS; g++) {
        const m = new THREE.Mesh(_ringGeo, ghostMat);
        m.renderOrder = 7;
        ghosts.push(m);
    }
    return (_pool[i] = { mesh, ring, pin, disc, edge, ghosts, nGhosts: 0, count, nodeId: null, base: 1, halfW: 1, landAt: null, alpha: 1 });
}

// The column of light: an open tube one unit tall standing on y = 0, faded
// to nothing at its top by a shared alpha ramp. One draw per landing.
function _makeColumn() {
    const g = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
    g.translate(0, 0.5, 0);
    return g;
}
let _fadeTex = null;
function _columnFade() {
    if (_fadeTex) return _fadeTex;
    const c = document.createElement('canvas');
    c.width = 4; c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 64);
    grd.addColorStop(0, '#000'); grd.addColorStop(0.55, '#555'); grd.addColorStop(1, '#fff');
    g.fillStyle = grd; g.fillRect(0, 0, 4, 64);
    return (_fadeTex = new THREE.CanvasTexture(c));
}

/**
 * Paint the roads.
 * @param scene  the board scene
 * @param roads  [{ nodeId, color, points: [THREE.Vector3], landAt: THREE.Vector3|null,
 *                  ghosts: [THREE.Vector3] }]
 *               `points` run from the fork down the road; y is ignored.
 *               `landAt` is the space the roll stops on down this road (ring + pin);
 *               `ghosts` the spaces it may stop on past another fork (faint rings).
 */
export function show(scene, roads) {
    clear();
    if (!scene || !roads || !roads.length) return;
    _scene = scene;
    roads.forEach((r, i) => {
        const pts = (r.points || []).filter(Boolean).map(p => new THREE.Vector3(p.x, Y, p.z));
        if (pts.length < 2) return;
        const S = _slot(i);
        if (!_fill(S, pts)) return;
        S.nodeId = r.nodeId;
        S.mesh.material.uniforms.uColor.value.set(r.color);
        _setAlpha(S, 1);
        S.mesh.userData = { nodeId: r.nodeId, junctionTrail: true };
        scene.add(S.mesh);
        S.hasRing = !!r.landAt;
        S.base = S.tile / 1.1;
        S.landAt = r.landAt ? { x: r.landAt.x, z: r.landAt.z } : null;
        if (r.landAt) {
            S.ring.material.color.set(r.color);
            S.ring.position.set(r.landAt.x, Y + 0.02, r.landAt.z);
            S.ring.scale.setScalar(S.base);
            S.ring.userData = { junctionTrailRing: true, nodeId: r.nodeId };
            scene.add(S.ring);
            S.pin.material.color.set(r.color);
            S.pin.position.set(r.landAt.x, Y, r.landAt.z);
            S.pin.scale.set(S.base * 1.45, S.base * PIN, S.base * 1.45);
            S.pin.userData = { junctionTrailPin: true, nodeId: r.nodeId };
            scene.add(S.pin);
            S.disc.material.color.set(r.color);
            S.disc.position.set(r.landAt.x, Y + 0.01, r.landAt.z);
            S.disc.scale.setScalar(S.base);
            S.disc.userData = { junctionTrailRing: true, nodeId: r.nodeId };
            scene.add(S.disc);
            S.edge.position.set(r.landAt.x, Y + 0.012, r.landAt.z);
            S.edge.scale.setScalar(S.base);
            S.edge.userData = { junctionTrailRing: true, nodeId: r.nodeId };
            scene.add(S.edge);
        }
        S.nGhosts = 0;
        (r.ghosts || []).slice(0, MAX_GHOSTS).forEach(g => {
            if (!g) return;
            const m = S.ghosts[S.nGhosts++];
            m.material.color.set(r.color);
            m.position.set(g.x, Y + 0.01, g.z);
            m.scale.setScalar(S.base * 0.75);
            m.userData = { junctionTrailGhost: true, nodeId: r.nodeId };
            scene.add(m);
        });
        _live = i + 1;
    });
}

// Rewrite slot S's ribbon along `pts`. False when the road is too short.
function _fill(S, pts) {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const len = curve.getLength();
    if (!(len > 0.5)) return false;
    // Width from how far apart the spaces are, so it suits every board.
    let seg = 0;
    for (let i = 1; i < pts.length; i++) seg += pts[i].distanceTo(pts[i - 1]);
    seg /= (pts.length - 1);
    const halfW = Math.min(1.7, Math.max(0.7, seg * 0.15));
    // One pattern cell is wider when it holds more chevrons, so each chevron
    // keeps the same size on every road.
    const spacing = halfW * (1.6 + 0.9 * S.count);
    const n = Math.min(MAX_SEG, Math.max(2, Math.ceil(len / SEG_LEN)));
    const A = S.mesh.geometry.attributes;
    const pos = A.position.array, side = A.aSide.array, au = A.aU.array, fr = A.aFrac.array;
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    for (let i = 0; i <= n; i++) {
        const f = i / n;
        curve.getPointAt(f, p);
        curve.getTangentAt(f, t);
        t.y = 0; if (t.lengthSq() < 1e-8) t.set(0, 0, 1); t.normalize();
        // Left of travel is (t.z, -t.x) seen from above.
        const sx = t.z * halfW, sz = -t.x * halfW;
        for (let k = 0; k < 2; k++) {
            const v = i * 2 + k, s = k ? -1 : 1;
            pos[v * 3] = p.x; pos[v * 3 + 1] = Y; pos[v * 3 + 2] = p.z;
            side[v * 3] = sx * s; side[v * 3 + 1] = 0; side[v * 3 + 2] = sz * s;
            au[v] = (f * len) / spacing;
            fr[v] = f;
        }
    }
    A.position.needsUpdate = A.aSide.needsUpdate = A.aU.needsUpdate = A.aFrac.needsUpdate = true;
    S.mesh.geometry.setDrawRange(0, n * 6);
    S.halfW = halfW;
    // The landing's size goes by the spacing of the spaces, not the (thinner)
    // trail: it should fill the tile it lights.
    S.tile = Math.min(2.2, Math.max(0.9, seg * 0.2));
    return true;
}

/** Take every trail down (the slots are kept for the next fork). */
export function clear() {
    for (let i = 0; i < _pool.length; i++) {
        const S = _pool[i];
        if (S.mesh.parent) S.mesh.parent.remove(S.mesh);
        if (S.ring.parent) S.ring.parent.remove(S.ring);
        if (S.pin.parent) S.pin.parent.remove(S.pin);
        if (S.disc.parent) S.disc.parent.remove(S.disc);
        if (S.edge.parent) S.edge.parent.remove(S.edge);
        for (const g of S.ghosts) if (g.parent) g.parent.remove(g);
        S.nodeId = null; S.hasRing = false; S.nGhosts = 0; S.landAt = null;
    }
    _live = 0;
    _time.value = 0;
}

export function active() { return _live > 0; }

/**
 * Once a frame while trails are up. `flow` is false under Battery saver and
 * Reduce Motion (static chevrons); `dt` is 0 while the match is paused.
 * `mapView` fattens the ribbons for the far-off map camera.
 */
export function tick(dt, time, flow, mapView) {
    _wide.value = mapView ? 2.2 : 1;
    if (flow) _time.value = (_time.value + dt * 1.4) % 1000;
    const k = flow ? 1 + 0.12 * Math.sin(time * 5) : 1;
    const big = mapView ? 1.6 : 1, pinBig = mapView ? 2.2 : 1;
    const glow = flow ? 0.82 + 0.18 * Math.sin(time * 4) : 1;
    for (let i = 0; i < _live; i++) {
        const S = _pool[i];
        if (!S.hasRing) continue;
        S.ring.scale.setScalar(S.base * k * big);
        S.edge.scale.setScalar(S.base * k * big);
        S.disc.scale.setScalar(S.base * big);
        S.disc.material.opacity = DISC_A * S.alpha * glow;
        S.pin.scale.set(S.base * 1.45 * big, S.base * PIN * pinBig, S.base * 1.45 * big);
    }
}

function _setAlpha(S, a) {
    S.alpha = a;
    S.mesh.material.uniforms.uAlpha.value = a;
    S.ring.material.opacity = RING_A * a;
    S.pin.material.opacity = COLUMN_A * a;
    S.disc.material.opacity = DISC_A * a;
    S.edge.material.opacity = EDGE_A * a;
}

/** Preview one road: it stays at full strength, the others dim. null: all full. */
export function focus(nodeId) {
    for (let i = 0; i < _live; i++) {
        const S = _pool[i];
        if (!S.nodeId) continue;
        _setAlpha(S, !nodeId || S.nodeId === nodeId ? 1 : DIM);
    }
}

/** [{ nodeId, x, z }] — each road's sure landing on the board (for map taps). */
export function landings() {
    const out = [];
    for (let i = 0; i < _live; i++) {
        const S = _pool[i];
        if (S.nodeId && S.landAt) out.push({ nodeId: S.nodeId, x: S.landAt.x, z: S.landAt.z });
    }
    return out;
}

/** For probes: what is up, its colours and patterns. */
export function describe() {
    const out = [];
    for (let i = 0; i < _live; i++) {
        const S = _pool[i];
        if (!S.nodeId) continue;
        out.push({ nodeId: S.nodeId, id: S.mesh.id, color: S.mesh.material.uniforms.uColor.value.getHex(),
            visible: S.mesh.visible && !!S.mesh.parent, chevrons: S.count, ring: !!S.hasRing && !!S.ring.parent,
            pin: !!S.pin.parent, disc: !!S.disc.parent, alpha: S.alpha, ringColor: S.hasRing ? authoredHex(S.ring.material) : null,
            pinColor: S.hasRing ? authoredHex(S.pin.material) : null,
            land: S.landAt ? { x: +S.landAt.x.toFixed(2), z: +S.landAt.z.toFixed(2) } : null,
            ghosts: S.ghosts.filter(g => !!g.parent).map(g => ({ x: +g.position.x.toFixed(2), z: +g.position.z.toFixed(2) })),
            segs: S.mesh.geometry.drawRange.count / 6, time: _time.value, wide: _wide.value });
    }
    return out;
}
