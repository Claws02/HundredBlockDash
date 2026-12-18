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
// COST. One ribbon mesh and one ring per road (two or three roads), built once
// when the fork opens and thrown away when it closes. The chevrons move by a
// single shared time uniform read in the shader, so a frame is one float add —
// no matrices, no allocation. Battery saver and Reduce Motion hold the time
// still: the chevrons are still there, they just do not flow. The match being
// paused holds it too, because the renderer passes dt = 0 then.
//
// The ribbon's width is a uniform as well, so the map view (camera far up) can
// fatten the trails without rebuilding anything.
// ============================================================

import { TILE_TOP } from './TokenRest.js';

const _time = { value: 0 };   // shared by every trail material
const _wide = { value: 1 };   // 1 in play, more in the map view
let _tex = null;              // the chevron, drawn once and kept
let _ringGeo = null;          // the landing ring, shared
let _trails = [];             // [{ mesh, ring, nodeId }]
let _scene = null;

const Y = TILE_TOP + 0.09;    // just above the tile tops

// A chevron pointing along +u: white fill, dark rim, transparent elsewhere.
// The shader multiplies by the road's colour, so the rim reads dark on any
// board and the fill reads as the card's colour.
function _chevronTexture() {
    if (_tex) return _tex;
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 64, 64);
    g.beginPath();
    g.moveTo(14, 8); g.lineTo(44, 32); g.lineTo(14, 56); g.lineTo(26, 32); g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = 7; g.strokeStyle = 'rgba(10,14,24,0.95)'; g.stroke();
    g.fillStyle = '#ffffff'; g.fill();
    _tex = new THREE.CanvasTexture(c);
    _tex.wrapS = THREE.RepeatWrapping;
    _tex.wrapT = THREE.ClampToEdgeWrapping;
    _tex.anisotropy = 4;
    return _tex;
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
varying vec2 vUv;
varying float vFrac;
void main() {
    vec4 t = texture2D(map, vec2(vUv.x - uTime, vUv.y));
    float edge = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
    float ends = smoothstep(0.0, 0.06, vFrac) * smoothstep(1.0, 0.82, vFrac);
    vec3 fill = mix(uColor, vec3(1.0), 0.18);
    vec3 col = mix(uColor * 0.55, fill * t.r, t.a);
    float a = max(t.a, 0.30 * edge) * ends;
    gl_FragColor = vec4(col, a);
}`;

/**
 * Paint the roads.
 * @param scene  the board scene
 * @param roads  [{ nodeId, color, points: [THREE.Vector3], landAt: THREE.Vector3|null }]
 *               `points` run from the fork down the road; y is ignored.
 */
export function show(scene, roads) {
    clear();
    if (!scene || !roads || !roads.length) return;
    _scene = scene;
    const tex = _chevronTexture();
    roads.forEach(r => {
        const pts = (r.points || []).filter(Boolean).map(p => new THREE.Vector3(p.x, Y, p.z));
        if (pts.length < 2) return;
        const mesh = _ribbon(pts, r.color, tex);
        if (!mesh) return;
        mesh.userData = { nodeId: r.nodeId, junctionTrail: true };
        scene.add(mesh);
        let ring = null;
        if (r.landAt) {
            if (!_ringGeo) { _ringGeo = new THREE.RingGeometry(1.25, 1.75, 40); _ringGeo.rotateX(-Math.PI / 2); }
            ring = new THREE.Mesh(_ringGeo, new THREE.MeshBasicMaterial({ color: r.color, transparent: true, opacity: 0.95, depthWrite: false }));
            ring.position.set(r.landAt.x, Y + 0.02, r.landAt.z);
            ring.renderOrder = 7;
            ring.userData = { junctionTrailRing: true, nodeId: r.nodeId, base: mesh.userData.halfW / 1.1 };
            ring.scale.setScalar(ring.userData.base);
            scene.add(ring);
        }
        _trails.push({ mesh, ring, nodeId: r.nodeId });
    });
}

function _ribbon(pts, color, tex) {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const len = curve.getLength();
    if (!(len > 0.5)) return null;
    // Width from how far apart the spaces are, so it suits both boards.
    let seg = 0;
    for (let i = 1; i < pts.length; i++) seg += pts[i].distanceTo(pts[i - 1]);
    seg /= (pts.length - 1);
    const halfW = Math.min(2.2, Math.max(0.9, seg * 0.2));
    const spacing = halfW * 2.3;
    const n = Math.max(2, Math.ceil(len / 0.6));
    const pos = new Float32Array((n + 1) * 2 * 3), side = new Float32Array((n + 1) * 2 * 3);
    const uv = new Float32Array((n + 1) * 2 * 2), au = new Float32Array((n + 1) * 2), fr = new Float32Array((n + 1) * 2);
    const idx = [];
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
            uv[v * 2] = 0; uv[v * 2 + 1] = k ? 1 : 0;
            au[v] = (f * len) / spacing;
            fr[v] = f;
        }
        if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(side, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aU', new THREE.BufferAttribute(au, 1));
    geo.setAttribute('aFrac', new THREE.BufferAttribute(fr, 1));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
        uniforms: { map: { value: tex }, uColor: { value: new THREE.Color(color) }, uTime: _time, uWide: _wide },
        vertexShader: VERT, fragmentShader: FRAG,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    // The width is changed in the shader, so the bounds the culler would use
    // are too small in the map view. Two or three meshes: just draw them.
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    mesh.userData.halfW = halfW;
    return mesh;
}

/** Take every trail down. Safe to call when there are none. */
export function clear() {
    _trails.forEach(({ mesh, ring }) => {
        if (_scene) { _scene.remove(mesh); if (ring) _scene.remove(ring); }
        mesh.geometry.dispose(); mesh.material.dispose();
        if (ring) ring.material.dispose();
    });
    _trails = [];
    _time.value = 0;
}

export function active() { return _trails.length > 0; }

/**
 * Once a frame while trails are up. `flow` is false under Battery saver and
 * Reduce Motion (static chevrons); `dt` is 0 while the match is paused.
 * `mapView` fattens the ribbons for the far-off map camera.
 */
export function tick(dt, time, flow, mapView) {
    _wide.value = mapView ? 2.2 : 1;
    if (flow) _time.value = (_time.value + dt * 1.4) % 1000;
    const k = flow ? 1 + 0.12 * Math.sin(time * 5) : 1;
    for (let i = 0; i < _trails.length; i++) {
        const r = _trails[i].ring;
        if (r) r.scale.setScalar(r.userData.base * k * (mapView ? 1.6 : 1));
    }
}

/** For probes: what is up, and its colours. */
export function describe() {
    return _trails.map(({ mesh, ring, nodeId }) => ({
        nodeId, color: mesh.material.uniforms.uColor.value.getHex(), visible: mesh.visible && !!mesh.parent,
        ring: !!ring, time: _time.value, wide: _wide.value,
    }));
}
