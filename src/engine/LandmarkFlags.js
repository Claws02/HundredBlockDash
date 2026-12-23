// ============================================================
// LANDMARK FLAGS — whose flag is up on each Tidal Isles landmark
// ============================================================
// The look of core/Landmarks.js. Each landmark space gets a flagpole beside
// the tile with a cloth flag in the holder's seat colour, and a ring on the
// ground in the same colour so ownership reads from the map view too. Nobody's
// landmark flies a pale flag low on its pole.
//
// Driven by data only: sync() draws every flag from `state.landmarks` (a new
// board, a resume, a snapshot), set(node, seat, animate) changes one (the Fx
// 'landmarkFlag' effect, so every phone in an online match sees it go up).
//
// COST: one shared geometry per part (pole, finial, base, flag, ring), one
// pole/base/finial material for all four, a flag and a ring material per
// landmark (colour). The cloth waves in the vertex shader from ONE shared
// uniform, ticked by the renderer's loop; no per-frame allocation. The wave
// holds still while the match is paused (dt 0), under Battery saver and under
// Reduce Motion, which also snaps the flag up instead of raising it.
// ============================================================

import { state } from '../core/GameState.js';
import * as Landmarks from '../core/Landmarks.js';
import { authoredHex, linMaterial } from './BoardLook.js';

const POLE_H = 6.6;          // the pole's height
const FLAG_W = 2.6, FLAG_H = 1.6;
const TOP_Y = POLE_H - FLAG_H / 2 - 0.15;   // a raised flag's centre
const LOW_Y = 1.0;                         // a lowered (nobody's) flag's centre
const OUT = 2.9;             // how far beside the tile, away from the lagoon
const PALE = 0xf3ead2;       // nobody's flag
const RAISE_S = 0.9, LOWER_S = 0.45;

let _G = null, _M = null;            // shared geometries / materials
let _root = null;
const _flags = new Map();            // nodeId -> { grp, flag, ring, flagMat, ringMat, seat, y, anim }
const _waveU = { value: 0 };
let _calm = () => false;

function _shared() {
    if (_G) return;
    const flag = new THREE.PlaneGeometry(FLAG_W, FLAG_H, 10, 2);
    flag.translate(FLAG_W / 2, 0, 0);          // the left edge on the pole
    _G = {
        pole:   new THREE.CylinderGeometry(0.09, 0.12, POLE_H, 6).translate(0, POLE_H / 2, 0),
        finial: new THREE.SphereGeometry(0.2, 8, 6),
        base:   new THREE.CylinderGeometry(0.42, 0.55, 0.3, 8).translate(0, 0.15, 0),
        flag,
        ring:   new THREE.RingGeometry(2.35, 2.85, 32).rotateX(-Math.PI / 2),
    };
    _M = {
        pole:   new THREE.MeshLambertMaterial({ color: 0xe9e2d0 }),
        finial: new THREE.MeshLambertMaterial({ color: 0xfbbf24, emissive: 0x6b4a00 }),
        base:   new THREE.MeshLambertMaterial({ color: 0x5a3a22 }),
    };
}

// The cloth: one program for every flag (the colour is the material's own).
function _flagMat(color) {
    const m = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });
    m.onBeforeCompile = sh => {
        sh.uniforms.uWave = _waveU;
        sh.vertexShader = 'uniform float uWave;\n' + sh.vertexShader.replace('#include <begin_vertex>',
            `#include <begin_vertex>
            float k = clamp(position.x / ${FLAG_W.toFixed(1)}, 0.0, 1.0);
            float ph = modelMatrix[3].x * 0.31 + modelMatrix[3].z * 0.17;
            transformed.z += sin(uWave * 3.2 + position.x * 2.4 + ph) * 0.22 * k;
            transformed.y += sin(uWave * 2.1 + position.x * 1.7 + ph) * 0.05 * k;`);
    };
    m.customProgramCacheKey = () => 'landmark-flag';
    return m;
}

function _colorOf(seat) {
    const p = typeof seat === 'number' ? state.players[seat] : null;
    return p && typeof p.color === 'number' ? p.color : PALE;
}

function _build(id, at) {
    const grp = new THREE.Group();
    grp.position.copy(at.pos);
    // Beside the tile, on the side away from the middle of the board, so the
    // tokens standing on it never stand in the pole.
    const d = Math.hypot(at.pos.x, at.pos.z) || 1;
    const pole = new THREE.Group();
    pole.position.set(at.pos.x / d * OUT, 0, at.pos.z / d * OUT);
    // The flag streams round the ring (clockwise), the way the road goes.
    pole.rotation.y = Math.atan2(at.pos.x, at.pos.z) + Math.PI;
    pole.add(new THREE.Mesh(_G.base, _M.base));
    pole.add(new THREE.Mesh(_G.pole, _M.pole));
    const fin = new THREE.Mesh(_G.finial, _M.finial); fin.position.y = POLE_H + 0.1; pole.add(fin);
    const flagMat = _flagMat(PALE);
    const flag = new THREE.Mesh(_G.flag, flagMat);
    flag.position.set(0.1, LOW_Y, 0);
    pole.add(flag);
    grp.add(pole);
    const ringMat = new THREE.MeshBasicMaterial({ color: PALE, transparent: true, opacity: 0.85, depthWrite: false });
    const ring = new THREE.Mesh(_G.ring, ringMat);
    ring.position.y = 0.12; ring.visible = false; ring.renderOrder = 2;
    grp.add(ring);
    grp.traverse(o => { o.castShadow = false; o.receiveShadow = false; });
    grp.userData = { landmark: id };
    return { grp, flag, ring, flagMat, ringMat, fin, seat: null, y: LOW_Y, anim: null, ringT: -1, pulse: -1 };
}

function _paint(f, seat, grow) {
    f.seat = typeof seat === 'number' ? seat : null;
    const c = _colorOf(f.seat);
    f.flagMat.color.setHex(c);
    f.ringMat.color.setHex(c);
    // Straight into the linear look (BoardLook), as every other material on the
    // board is, so a repainted flag is never one frame (or one pass) too bright
    // and reads back as the colour it was painted.
    linMaterial(f.flagMat); linMaterial(f.ringMat);
    f.ring.visible = f.seat !== null;
    // A new owner's ring spreads out from the pole rather than appearing.
    f.ringT = grow && f.ring.visible ? 0 : -1;
    f.ring.scale.setScalar(f.ringT >= 0 ? 0.2 : 1);
    f.ringMat.opacity = 0.85;
}

/**
 * The landmark just took money (a toll, a takeover, its rent): the finial
 * flashes and the ring brightens and swells once, so the eye goes to the flag
 * the coins went to. Nothing new is made; it rides on tick().
 */
export function pulse(id) {
    const f = _flags.get(id);
    if (f && !_calm()) f.pulse = 0;
}

function _place(f, y) { f.y = y; f.flag.position.y = y; }

/**
 * Draw every landmark's flag from state, under `parent` (the board group).
 * `spotOf(id)` -> { pos: THREE.Vector3 } is the tile's centre. `calm()` is
 * Reduce Motion or Battery saver. Idempotent: cheap to call on every redraw.
 */
export function sync(parent, spotOf, calm) {
    if (calm) _calm = calm;
    const ids = Landmarks.nodes();
    if (!ids.length || !parent) { if (_root && _root.parent) _root.parent.remove(_root); return; }
    _shared();
    if (!_root) { _root = new THREE.Group(); _root.name = 'landmark-flags'; }
    if (_root.parent !== parent) parent.add(_root);
    for (const id of ids) {
        let f = _flags.get(id);
        if (!f) { f = _build(id, spotOf(id)); _flags.set(id, f); _root.add(f.grp); }
        else f.grp.position.copy(spotOf(id).pos);
        const seat = Landmarks.ownerOf(id);
        f.anim = null;
        _paint(f, seat);
        _place(f, seat === null ? LOW_Y : TOP_Y);
    }
    for (const [id, f] of _flags) if (!ids.includes(id)) { _root.remove(f.grp); _flags.delete(id); }
}

/** One landmark changes hands: lower, recolour, raise (snapped when calm). */
export function set(id, seat, animate = true) {
    const f = _flags.get(id);
    if (!f) return;
    const to = typeof seat === 'number' ? seat : null;
    if (!animate || _calm()) { f.anim = null; _paint(f, to, false); _place(f, to === null ? LOW_Y : TOP_Y); return; }
    // Somebody else's flag comes down first; a pale (nobody's) one just
    // changes colour at the foot of the pole and goes up.
    f.anim = { to, phase: f.seat !== null && f.seat !== to ? 'lower' : 'raise', from: f.y, t: 0 };
    if (f.anim.phase === 'raise') { _paint(f, to, true); f.anim.from = Math.min(f.y, LOW_Y); _place(f, f.anim.from); }
}

/** Per frame, from the renderer. `live`: the wave may move. Allocates nothing. */
export function tick(dt, live) {
    if (!_root || !_root.parent) return;
    if (live) _waveU.value += dt;
    if (!(dt > 0)) return;
    for (const f of _flags.values()) {
        if (f.ringT >= 0) {
            f.ringT += dt;
            const k = Math.min(1, f.ringT / 0.7), e = 1 - Math.pow(1 - k, 3);
            f.ring.scale.setScalar(0.2 + 0.8 * e);
            if (k >= 1) f.ringT = -1;
        }
        if (f.pulse >= 0) {
            f.pulse += dt;
            const k = Math.min(1, f.pulse / 0.6), b = Math.sin(k * Math.PI);
            f.fin.scale.setScalar(1 + 0.9 * b);
            if (f.ringT < 0) f.ring.scale.setScalar(1 + 0.18 * b);
            f.ringMat.opacity = 0.85 + 0.15 * b;
            if (k >= 1) { f.pulse = -1; f.fin.scale.setScalar(1); f.ringMat.opacity = 0.85; if (f.ringT < 0) f.ring.scale.setScalar(1); }
        }
        const a = f.anim;
        if (!a) continue;
        a.t += dt;
        if (a.phase === 'lower') {
            const k = Math.min(1, a.t / LOWER_S);
            _place(f, a.from + (LOW_Y - a.from) * k);
            if (k >= 1) { _paint(f, a.to, true); a.phase = 'raise'; a.from = LOW_Y; a.t = 0; }
        } else {
            const k = Math.min(1, a.t / RAISE_S), e = k * k * (3 - 2 * k);
            const top = a.to === null ? LOW_Y : TOP_Y;
            _place(f, a.from + (top - a.from) * e);
            if (k >= 1) f.anim = null;
        }
    }
}

/** Where a landmark's flag flies, in world space (for callouts over it). */
export function flagTop(id, out) {
    const f = _flags.get(id);
    if (!f || !out) return null;
    f.flag.updateWorldMatrix(true, false);
    out.set(FLAG_W / 2, 0.4, 0).applyMatrix4(f.flag.matrixWorld);
    return out;
}

/** QA: [{ node, seat, color, y, raised, ring, moving }]. */
export function qaInfo() {
    const out = [];
    // The colour as authored: the linear look (BoardLook) converts a material's
    // colour in place, so reading it back gives the linear value.
    for (const [id, f] of _flags) out.push({ node: id, seat: f.seat, color: authoredHex(f.flagMat), y: +f.y.toFixed(2),
        raised: f.y > TOP_Y - 0.05, ring: f.ring.visible, moving: !!f.anim, shown: !!(_root && _root.parent),
        ringScale: +f.ring.scale.x.toFixed(2), pulsing: f.pulse >= 0, pole: (() => { const v = new THREE.Vector3(); f.grp.children[0].getWorldPosition(v); return [+v.x.toFixed(2), +v.z.toFixed(2)]; })() });
    return out;
}
