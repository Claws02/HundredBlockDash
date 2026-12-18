// ============================================================
// DICE PICKER — Custom Dice picks a SPACE on the map, not a number
// ============================================================
// Using a Custom Dice used to raise a card of six numbers. Caleb's ask: pull
// the camera back, light every space the item can reach, and let the player
// tap the one they want. The options come from core/DiceReach.js, which walks
// the board by the same rules the move does, so the lit space IS where the
// token stops, junctions included (each option carries its route).
//
//   tap a space (its number pin, or the tile itself) → it is marked and the
//   bar names it with a CONFIRM button; tap another to change the choice;
//   CONFIRM sends `customDicePick(to, steps)`; BACK sends `customDiceBack`,
//   which puts the item back in the bag (only offered when the flow allows it).
//
// A UI beat, not a board effect: like the junction arrows it is an OWNER scene
// (Scenes 'dicePick' / 'dicePickEnd'), raised on the phone whose decision it
// is. The move it leads to is the ordinary walk, mirrored as usual.
//
// Cost: one shared ring geometry and two shared materials for the whole match;
// the pin loop runs only while the picker is open and allocates nothing per
// frame. Reduce Motion stops the pulse.

import { state } from '../core/GameState.js';
import * as Commands from '../core/Commands.js';
import * as Scenes from './Scenes.js';
import * as Settings from '../core/Settings.js';
import { SPACE_META } from '../config/GameConfig.js';
import { getPos, getScene, getCamera, getTileMeshes, mapCamera } from '../engine/Renderer.js';

let _open = null;          // { seat, options, interactive, canCancel, sel, rings, prevCam, prevGs }
let _ringGeo = null, _matIdle = null, _matSel = null, _matYou = null;
let _layer = null;
let _frame = 0;
const _v = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();

export function isOpen() { return !!_open; }

/** The options on show ([{ to, steps }]), for the probe and the agent. */
export function shown() { return _open ? _open.options.map(o => ({ to: o.to, steps: o.steps })) : []; }
export function selected() { return _open && _open.sel >= 0 ? { ..._open.options[_open.sel] } : null; }

/**
 * Raise the picker.
 * `options`      [{ to, steps }] from DiceReach.options()
 * `interactive`  false on a device that is only watching someone else decide
 * `canCancel`    whether BACK is offered
 */
export function open({ seat, options, interactive = true, canCancel = true }) {
    if (_open) close({ silent: true });
    const list = (options || []).map(o => ({ to: o.to, steps: o.steps, gate: !!o.gate }));
    Scenes.emit('dicePick', { seat, options: list, canCancel });
    _open = { seat, options: list, interactive, canCancel, sel: -1, rings: [],
              prevCam: state.cameraState, prevGs: state.gameState };
    state.gameState = 'DICE_PICK';
    _build();
    _frameCamera();
    _addRings();
    _render();
    const ui = document.getElementById('ui-layer');
    if (ui) ui.style.display = 'none';
    document.getElementById('swipe-zone')?.classList.remove('act');
    _layer.style.display = 'block';
    document.body.classList.add('dicepick-open');
    cancelAnimationFrame(_frame);
    _frame = requestAnimationFrame(_tick);
}

/** Take the picker down. The caller decides what the game does next. */
export function close({ silent = false } = {}) {
    if (!_open) return;
    const seat = _open.seat;
    cancelAnimationFrame(_frame); _frame = 0;
    const scene = getScene();
    _open.rings.forEach(r => scene && scene.remove(r));
    _open = null;
    if (_layer) _layer.style.display = 'none';
    document.body.classList.remove('dicepick-open');
    const ui = document.getElementById('ui-layer');
    if (ui) ui.style.display = 'block';
    if (state.cameraState === 'MAP') state.cameraState = 'FOLLOW';
    if (!silent) Scenes.emit('dicePickEnd', { seat });
}

/** Mark option `i` (an index into shown()). */
export function select(i) {
    if (!_open || !_open.interactive) return;
    if (i < 0 || i >= _open.options.length) return;
    _open.sel = i;
    _open.rings.forEach((r, k) => { if (r.userData.you) return; const R = r.userData.R * (k === i ? 1.18 : 1); r.material = k === i ? _matSel : _matIdle; r.scale.set(R, 1, R); });
    _render();
}

// ── Build ───────────────────────────────────────────────────────────────────

function _build() {
    if (!_ringGeo) {
        _ringGeo = new THREE.RingGeometry(0.72, 1, 40);
        _ringGeo.rotateX(-Math.PI / 2);
        _matIdle = new THREE.MeshBasicMaterial({ color: 0x38e8ff, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
        _matSel  = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 1, depthWrite: false, side: THREE.DoubleSide });
        _matYou  = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
    }
    if (_layer) return;
    _layer = document.createElement('div');
    _layer.id = 'dp-layer';
    _layer.innerHTML = `
        <div class="dp-banner bfont" id="dp-banner">CUSTOM DICE · PICK A SPACE</div>
        <div class="dp-pins" id="dp-pins"></div>
        <div class="dp-bar" id="dp-bar">
            <div class="dp-what" id="dp-what"></div>
            <div class="dp-row">
                <button class="dp-back bfont" id="dp-back" type="button">BACK</button>
                <button class="dp-confirm bfont" id="dp-confirm" type="button" disabled>CONFIRM</button>
            </div>
        </div>`;
    document.body.appendChild(_layer);
    _layer.querySelector('#dp-pins').addEventListener('click', e => {
        const b = e.target.closest('[data-i]');
        if (b) select(parseInt(b.dataset.i, 10));
    });
    _layer.querySelector('#dp-confirm').addEventListener('click', () => {
        if (!_open || !_open.interactive || _open.sel < 0) return;
        const o = _open.options[_open.sel];
        // Online the host answers by closing the picker; until then nothing
        // here can be pressed twice.
        _layer.querySelector('#dp-confirm').disabled = true;
        _layer.querySelector('#dp-back').disabled = true;
        Commands.run('customDicePick', o.to, o.steps);
    });
    _layer.querySelector('#dp-back').addEventListener('click', () => {
        if (!_open || !_open.interactive || !_open.canCancel) return;
        _layer.querySelector('#dp-confirm').disabled = true;
        _layer.querySelector('#dp-back').disabled = true;
        Commands.run('customDiceBack');
    });
    // Tapping the lit tile itself works as well as its pin.
    window.addEventListener('pointerup', _onTileTap);
}

function _addRings() {
    const scene = getScene();
    if (!scene || !_open) return;
    const from = getPos(state.players[_open.seat]?.pos ?? 0);
    // A ring sized to the board's own spacing: City spaces sit further apart
    // than the Hundred Block Dash ribbon.
    let gap = 8;
    if (_open.options[0]) gap = Math.max(4, Math.min(14, getPos(_open.options[0].to).distanceTo(from) / Math.max(1, _open.options[0].steps)));
    const R = Math.max(2.1, Math.min(3.2, gap * 0.5));   // the hex is ~1.8 across the flats
    _open.options.forEach(o => {
        // The geometry is a unit ring; the mesh's scale is its radius.
        const m = new THREE.Mesh(_ringGeo, _matIdle);
        m.position.copy(getPos(o.to)); m.position.y += 0.7;
        m.scale.set(R, 1, R);
        m.userData.R = R;
        m.renderOrder = 6;
        scene.add(m);
        _open.rings.push(m);
    });
    // Where the walk starts: a white ring under the token, so "from here" reads
    // from up high. Kept after the lit rings so the indices still match pins.
    const you = new THREE.Mesh(_ringGeo, _matYou);
    you.position.copy(from); you.position.y += 0.7;
    you.scale.set(R * 1.1, 1, R * 1.1);
    you.userData.R = R * 1.1; you.userData.you = true;
    you.renderOrder = 6;
    scene.add(you);
    _open.rings.push(you);
}

// Camera: back and up over the player and every lit space, aimed so the
// picture sits above the bottom bar.
function _frameCamera() {
    const cam = getCamera();
    if (!cam || !_open) return;
    const pts = [getPos(state.players[_open.seat]?.pos ?? 0), ..._open.options.map(o => getPos(o.to))];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    pts.forEach(p => { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); });
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const R = Math.max(14, Math.max(maxX - minX, maxZ - minZ) / 2 + 6);
    const vHalf = (cam.fov * Math.PI / 180) / 2;
    const H = window.innerHeight || 800;
    const sheet = Math.min(0.4, 200 / H);          // the bar at the bottom, the banner at the top
    const tV = Math.tan(vHalf) * (1 - sheet), tH = Math.tan(vHalf) * cam.aspect;
    const h = Math.max(40, (R / Math.min(tV, tH)) * 1.02);
    const lookZ = cz + Math.tan(vHalf) * h * sheet * 0.5;
    mapCamera.targetLook.set(cx, 0, lookZ);
    mapCamera.targetPos.set(cx, h, lookZ + h * 0.32);   // a little tilt keeps the towers reading as towers
    mapCamera.dragCamStart.copy(mapCamera.targetPos);
    mapCamera.dragLookStart.copy(mapCamera.targetLook);
    mapCamera.dragging = false;
    state.cameraState = 'MAP';
}

// ── Draw ────────────────────────────────────────────────────────────────────

function _label(o) {
    if (o.gate) return { ic: '🚧', n: 'THE GATE' };
    const t = state.board[o.to]?.type;
    const m = SPACE_META[t] || SPACE_META.coin;
    return { ic: m.ic, n: m.n || String(t || '').toUpperCase() };
}

function _render() {
    if (!_open || !_layer) return;
    const p = state.players[_open.seat];
    const who = p ? p.name.toUpperCase() : '';
    _layer.querySelector('#dp-banner').textContent = _open.interactive
        ? 'CUSTOM DICE · PICK A SPACE'
        : `${who} IS PICKING A SPACE`;
    _layer.querySelector('#dp-pins').innerHTML = _open.options.map((o, i) =>
        `<button type="button" class="dp-pin bfont${i === _open.sel ? ' sel' : ''}" data-i="${i}" data-to="${o.to}" data-steps="${o.steps}"
                 aria-label="${o.steps} ${o.steps === 1 ? 'space' : 'spaces'}: ${_label(o).n}"${_open.interactive ? '' : ' disabled'}>${o.steps}</button>`).join('');
    const what = _layer.querySelector('#dp-what');
    const sel = _open.sel >= 0 ? _open.options[_open.sel] : null;
    if (!_open.interactive) what.textContent = `${_open.options.length} spaces in reach`;
    else if (sel) { const l = _label(sel); what.innerHTML = `Move <b>${sel.steps}</b> ${sel.steps === 1 ? 'space' : 'spaces'} to <b>${l.ic} ${l.n}</b>`; }
    else what.textContent = `Tap a lit space · ${_open.options.length} in reach`;
    const conf = _layer.querySelector('#dp-confirm'), back = _layer.querySelector('#dp-back');
    conf.style.display = _open.interactive && sel ? '' : 'none';
    conf.disabled = !sel;
    back.style.display = _open.interactive && _open.canCancel ? '' : 'none';
    back.disabled = false;
    _place();
}

// Hang each pin over its space. Called every frame while open (the camera is
// still easing back), with no allocation.
function _place() {
    const cam = getCamera();
    if (!cam || !_open) return;
    const pins = _layer.querySelectorAll('.dp-pin');
    const W = window.innerWidth || 300, H = window.innerHeight || 500;
    for (let i = 0; i < pins.length; i++) {
        const o = _open.options[i];
        if (!o) continue;
        _v.copy(getPos(o.to)); _v.y += 3.2;
        _v.project(cam);
        const pin = pins[i];
        if (_v.z > 1) { pin.style.visibility = 'hidden'; continue; }
        pin.style.visibility = '';
        pin.style.transform = `translate(${((_v.x * 0.5 + 0.5) * W).toFixed(1)}px, ${((-_v.y * 0.5 + 0.5) * H).toFixed(1)}px) translate(-50%, calc(-100% - 10px))`;
    }
}

let _still = null;
function _tick(time) {
    if (!_open) return;
    _frame = requestAnimationFrame(_tick);
    _place();
    if (_still === null) { try { _still = !!Settings.get('reduceMotion'); } catch (e) { _still = false; } }
    if (!_still) {
        const k = 0.5 + 0.5 * Math.sin(time * 0.006);
        _matIdle.opacity = 0.55 + 0.4 * k;
        for (let i = 0; i < _open.rings.length; i++) {
            const r = _open.rings[i];
            if (r.userData.you) continue;
            const R = r.userData.R * (i === _open.sel ? 1.18 : 1 + 0.06 * k);
            r.scale.set(R, 1, R);
        }
    }
}

function _onTileTap(e) {
    if (!_open || !_open.interactive || state.gameState !== 'DICE_PICK') return;
    if (e.target && e.target.closest && e.target.closest('#dp-layer button')) return;
    if (!(e.target && e.target.tagName === 'CANVAS')) return;
    const W = window.innerWidth || 300, H = window.innerHeight || 500;
    const flipped = document.body.classList.contains('tabletop-p2-turn');
    const px = flipped ? W - e.clientX : e.clientX, py = flipped ? H - e.clientY : e.clientY;
    _ndc.set((px / W) * 2 - 1, -(py / H) * 2 + 1);
    _ray.setFromCamera(_ndc, getCamera());
    const hits = _ray.intersectObjects(getTileMeshes(), true);
    for (const h of hits) {
        let o = h.object;
        while (o && o.userData && o.userData.nodeId === undefined && o.userData.idx === undefined) o = o.parent;
        const addr = o?.userData?.nodeId !== undefined ? o.userData.nodeId : o?.userData?.idx;
        if (addr === undefined) continue;
        const i = _open.options.findIndex(op => String(op.to) === String(addr));
        if (i >= 0) { select(i); return; }
        return;
    }
}
