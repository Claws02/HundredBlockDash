// ============================================================
// MAP GESTURES — one finger pans, two fingers pinch-zoom, the wheel zooms.
// ============================================================
// The map view used to take one pointer at a fixed 0.055 world units per pixel:
// close in, a swipe threw the board; far out (the City overview), the board
// crawled under the finger; and a second finger restarted the drag from
// wherever it touched, so the view jumped. (Caleb, Dec 21: "I should be able to
// look at the map easier and scroll around".)
//
// Now the board moves with the finger at any height (the gain is the ground
// the screen shows per pixel at the camera's current distance), a second finger
// turns the drag into a pinch about the two fingers' midpoint, lifting one
// finger carries on as a drag from where it is, and the view stays within the
// board (Renderer.clampMapTarget) and within a zoom range (Renderer.setMapDistance).
// A tap is a press that never moved and never had a second finger.
//
// View only: no Commands, nothing mirrored.
// ============================================================

import { state } from '../core/GameState.js';
import { mapCamera, clampMapTarget, getCamera, mapViewDistance, setMapDistance } from '../engine/Renderer.js';

const _pts = new Map();          // pointerId -> { x, y }
const _lookAt = new THREE.Vector3();
const _posAt = new THREE.Vector3();
let _start = null;               // { x, y, span, dist }
let _moved = false;
let _multi = false;              // a second finger touched since the first went down
let _onTap = null;

function _flip() { return document.body.classList.contains('tabletop-p2-turn') ? -1 : 1; }

function _centre() {
    let x = 0, y = 0;
    _pts.forEach(p => { x += p.x; y += p.y; });
    const n = Math.max(1, _pts.size);
    return { x: x / n, y: y / n };
}

function _span() {
    if (_pts.size < 2) return 0;
    const [a, b] = [..._pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
}

// (Re)start the gesture from where the fingers are now, so adding or lifting
// a finger never makes the view jump.
function _begin() {
    const c = _centre();
    _start = { x: c.x, y: c.y, span: _span(), dist: mapViewDistance() };
    _lookAt.copy(mapCamera.targetLook);
    _posAt.copy(mapCamera.targetPos);
    mapCamera.dragging = true;
}

// World units the ground moves per screen pixel at distance `d`.
function _gain(d) {
    const cam = getCamera();
    const vHalf = ((cam ? cam.fov : 50) * Math.PI / 180) / 2;
    return (2 * d * Math.tan(vHalf)) / Math.max(1, window.innerHeight || 1);
}

function _apply() {
    if (!_start) return;
    const c = _centre();
    // Pinch: the camera's distance scales with how far apart the fingers are.
    let d = _start.dist;
    if (_pts.size >= 2 && _start.span > 8) d = _start.dist * (_start.span / Math.max(8, _span()));
    mapCamera.targetLook.copy(_lookAt);
    mapCamera.targetPos.copy(_posAt);
    d = setMapDistance(d);
    const f = _flip(), g = _gain(d);
    const dx = (c.x - _start.x) * f * g, dz = (c.y - _start.y) * f * g;
    mapCamera.targetPos.x -= dx; mapCamera.targetPos.z -= dz;
    mapCamera.targetLook.x -= dx; mapCamera.targetLook.z -= dz;
    clampMapTarget();
}

function _down(e) {
    if (state.gameState !== 'MAP') return;
    // e.target is only guaranteed to be an Element for real input.
    if (e.target && e.target.closest && e.target.closest('#map-ui')) return;
    if (!_pts.size) { _moved = false; _multi = false; }
    _pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    if (_pts.size > 1) _multi = true;
    _begin();
}

function _move(e) {
    const p = _pts.get(e.pointerId);
    if (!p || state.gameState !== 'MAP') return;
    p.x = e.clientX; p.y = e.clientY;
    if (Math.hypot(p.x - p.x0, p.y - p.y0) >= 8) _moved = true;
    _apply();
}

function _up(e, cancelled) {
    if (!_pts.has(e.pointerId)) return;
    _pts.delete(e.pointerId);
    if (_pts.size) { _begin(); return; }          // a finger is still down: drag on from here
    mapCamera.dragging = false;
    _start = null;
    if (cancelled || _moved || _multi || state.gameState !== 'MAP') return;
    if (_onTap) _onTap(e);
}

function _wheel(e) {
    if (state.gameState !== 'MAP') return;
    if (e.target && e.target.closest && e.target.closest('#map-ui')) return;
    e.preventDefault();
    setMapDistance(mapViewDistance() * (e.deltaY > 0 ? 1.12 : 1 / 1.12));
    clampMapTarget();
}

/** Wire once. `onTap(e)` gets a press on the board that neither moved nor pinched. */
export function wire({ onTap } = {}) {
    _onTap = onTap || null;
    window.addEventListener('pointerdown', _down, { passive: false });
    window.addEventListener('pointermove', _move, { passive: false });
    window.addEventListener('pointerup', e => _up(e, false));
    window.addEventListener('pointercancel', e => _up(e, true));
    window.addEventListener('wheel', _wheel, { passive: false });
}

/** Drop any gesture in progress (the map closing mid-drag). */
export function reset() {
    _pts.clear();
    _start = null;
    mapCamera.dragging = false;
}

/** For probes: the camera's distance and the range it may zoom in. */
export function describe() { return { dist: mapViewDistance(), pointers: _pts.size }; }
