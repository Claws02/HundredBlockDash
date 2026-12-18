// ============================================================
// JUNCTION GUIDE — where each road out of a fork goes, said on the board.
// ============================================================
// "It's pretty easy to get lost when looking around in the map" (Caleb). The
// fork's dock named each road and pointed an arrow at it, but the moment the
// player opened the map and dragged it around, nothing on the board said which
// road was which or where it led.
//
// This module works out, for each road out of a fork:
//   - the spaces it runs through for the next several spaces (up to the next
//     fork, a closed gate, or the edge of its district), for the trail the
//     renderer paints (engine/JunctionTrails.js);
//   - the space the roll would stop on, if it stops on this road;
//   - what is worth knowing down it: the Star, a shop, the Mall, an HQ, a gate.
// ...and hangs a label in the road's colour over each trail, kept on screen
// (pinned to the edge with an arrow when the road is off it) in the play view
// and in the map view alike.
//
// It is purely a view of the fork the dock already shows: it is raised and
// cleared with it, so it reaches exactly the phones that see the dock today.
// ============================================================

import { state } from '../core/GameState.js';
import * as ActiveMap from '../config/ActiveMap.js';
import * as Stars from '../core/Stars.js';
import { getPos, getCamera, showJunctionTrails } from '../engine/Renderer.js';

const MAX_TRAIL = 8;     // spaces painted past the fork, at most
const MIN_TRAIL = 4;     // ...and at least, when the road is that long
const MAX_WALK  = 16;    // how far to look for something worth naming

let _labels = [];        // [{ el, nodeId, at: THREE.Vector3 }]
let _trailIds = [];      // every space the trails cover
let _box = null;
let _limits = null;      // { top, bottom } in screen px, read when the view changes
let _limitsFor = '';
const _v = new THREE.Vector3();

// ---- What is down a road ---------------------------------------------------

function _gateShut(id) {
    return ActiveMap.has('gate') && id === ActiveMap.gateNode() && !state.gateOpen;
}

// What a space is worth naming as, or null. In order of how much it matters.
function _noteFor(id) {
    const n = ActiveMap.graph()[id];
    if (!n) return null;
    if (Stars.isLiveOffice(id)) return { icon: '⭐', name: 'Star', rank: 0 };
    if (_gateShut(id))          return { icon: '🔒', name: 'Gate', rank: 1 };
    if (n.isGrandMall)          return { icon: '🏬', name: 'Mall', rank: 2 };
    if (n.type === 'shop')      return { icon: '🛒', name: 'Shop', rank: 3 };
    if (n.isHQ)                 return { icon: '🏢', name: 'HQ',   rank: 4 };
    if (n.type === 'plinth')    return { icon: '🏛️', name: 'Office', rank: 5 };
    return null;
}

/**
 * The road that starts at `nodeId`, out of fork `junctionId`.
 * `stepsLeft` counts the step into the fork, so after choosing, the roll
 * covers `stepsLeft` spaces of this road (the first is `nodeId` itself).
 */
export function roadInfo(junctionId, nodeId, stepsLeft) {
    const G = ActiveMap.graph();
    const road = [];
    const startDistrict = G[nodeId]?.district;
    let cur = nodeId, stopAt = -1;
    for (let i = 0; i < MAX_WALK && cur && G[cur] && !ActiveMap.isJunction(cur); i++) {
        // A road ends where it leaves its district (a territory rejoining the
        // ring) — past that it is someone else's road.
        if (i > 0 && G[cur].district !== startDistrict) break;
        road.push(cur);
        if (_gateShut(cur) && stopAt < 0) stopAt = i;   // the roll stops at a shut gate
        cur = G[cur].next?.[0];
    }
    const n = Number(stepsLeft);
    let landIdx = Number.isFinite(n) && n > 0 ? n - 1 : -1;
    if (stopAt >= 0 && (landIdx < 0 || landIdx > stopAt)) landIdx = stopAt;
    if (landIdx >= road.length) landIdx = -1;           // carries on past this road
    let len = Math.min(road.length, Math.max(MIN_TRAIL, landIdx + 1));
    len = Math.min(len, MAX_TRAIL);
    const notes = [];
    road.forEach((id, i) => { const k = _noteFor(id); if (k) notes.push({ ...k, at: i + 1, nodeId: id }); });
    notes.sort((a, b) => a.rank - b.rank || a.at - b.at);
    return {
        trail: [junctionId, ...road.slice(0, len)],
        landId: landIdx >= 0 && landIdx < len ? road[landIdx] : null,
        labelAt: road[Math.min(len - 1, 4)] || nodeId,
        notes: notes.slice(0, 2),
    };
}

/** The road's pattern mark: as many › as the chevrons painted on its trail
 *  (road 1 ›, road 2 ››, road 3 ›››), on its card and its label too, so the
 *  roads can be told apart without their colours. */
export function markFor(i) { return '›'.repeat(Math.min(3, i + 1)); }

/** "⭐ Star in 7 · 🛒 Shop in 3", or '' when the road holds nothing notable. */
export function notesText(info) {
    return (info.notes || []).map(k => `${k.icon} ${k.name} in ${k.at}`).join(' · ');
}

// ---- Showing it -------------------------------------------------------------

/**
 * Paint every road and label it. `roads`: [{ opt, color (number), info }] in
 * the dock's order.
 */
export function show(roads) {
    hide();
    _trailIds = roads.flatMap(r => r.info.trail);
    showJunctionTrails(roads.map(({ opt, color, info }) => ({
        nodeId: opt.nodeId, color, nodes: info.trail, landId: info.landId,
    })));
    _box = document.getElementById('junction-trail-labels');
    if (!_box) {
        _box = document.createElement('div');
        _box.id = 'junction-trail-labels';
        _box.setAttribute('aria-hidden', 'true');   // the dock says the same, for a reader
        document.body.appendChild(_box);
    }
    _box.innerHTML = '';
    _labels = roads.map(({ opt, color, info }, i) => {
        const el = document.createElement('div');
        el.className = 'jt-label';
        el.dataset.node = opt.nodeId;
        el.style.setProperty('--jc', '#' + color.toString(16).padStart(6, '0'));
        const name = (opt.label || opt.short || '').toUpperCase();
        const note = notesText(info);
        el.innerHTML = `<i class="jt-edge">➤</i><b class="jt-mark bfont">${markFor(i)}</b><b class="jt-name bfont">${opt.icon ? opt.icon + ' ' : ''}${_esc(name)}</b>`
            + (note ? `<span class="jt-note">${_esc(note)}</span>` : '');
        _box.appendChild(el);
        // Where the label may hang, best first: its own spot a few spaces
        // down, then each space back toward the fork. The first one on the
        // visible board wins, so the label sits on its trail whenever any of
        // the trail is in view (the dock covers the bottom of the play view).
        const road = info.trail.slice(1);
        const k = Math.max(0, road.indexOf(info.labelAt));
        const at = road.slice(0, k + 1).reverse().map(id => getPos(id).clone());
        return { el, nodeId: opt.nodeId, at, x: -1, y: -1, hw: 0, hh: 0 };
    });
    _box.style.display = 'block';
    // Half sizes, measured once: a label is kept wholly on screen.
    _labels.forEach(L => { L.hw = (L.el.offsetWidth || 120) / 2; L.hh = (L.el.offsetHeight || 30) / 2; });
    _limitsFor = '';
    position();
}

export function hide() {
    _labels = [];
    _trailIds = [];
    if (_box) { _box.innerHTML = ''; _box.style.display = 'none'; }
}

export function labelCount() { return _labels.length; }

/** Every space the open fork's trails run through (for the map's recentre). */
export function trailIds() { return _trailIds.slice(); }

// Where on screen a label may sit: under the top HUD, above whichever panel
// owns the bottom (the dock while choosing, the map sheet in the map view).
function _readLimits(mode) {
    const H = window.innerHeight || 500;
    let top = 64, bottom = H - 12;
    const panel = mode === 'MAP' ? document.querySelector('#map-ui .map-panel') : document.getElementById('junction-dock');
    const r = panel && panel.getBoundingClientRect();
    if (r && r.height) {
        // In tabletop the panel sits at the top for P2's turn.
        if (r.top < H / 2) top = Math.max(top, r.bottom + 10);
        else bottom = Math.min(bottom, r.top - 10);
    }
    _limits = { top, bottom };
    _limitsFor = mode;
}

/** Once a frame while the fork is open (driven by UIManager's arrow loop). */
export function position() {
    if (!_labels.length) return;
    const cam = getCamera();
    if (!cam) return;
    const mode = state.cameraState === 'MAP' ? 'MAP' : 'JUNCTION';
    if (_limitsFor !== mode) _readLimits(mode);
    const W = window.innerWidth || 300, H = window.innerHeight || 500;
    const flip = document.body.classList.contains('tabletop-p2-turn');
    for (let i = 0; i < _labels.length; i++) {
        const L = _labels[i];
        let x = 0, y = 0, behind = false;
        for (let a = 0; a < L.at.length; a++) {
            _v.copy(L.at[a]).setY(1.2).project(cam);
            const back = _v.z > 1;
            let px = (_v.x * 0.5 + 0.5) * W, py = (-_v.y * 0.5 + 0.5) * H;
            if (back) { px = W - px; py = H; }
            if (flip) { px = W - px; py = H - py; }
            const seen = !back && px > 0 && px < W && py > _limits.top && py < _limits.bottom;
            if (a === 0 || seen) { x = px; y = py; behind = back; }
            if (seen) break;
        }
        // Slid in far enough to be read whole; only a road whose spot is out of
        // the visible board is called off screen (dashed, with an arrow to it).
        const cx = Math.min(W - L.hw - 4, Math.max(L.hw + 4, x));
        const cy = Math.min(_limits.bottom - L.hh, Math.max(_limits.top + L.hh, y));
        const off = behind || x < 0 || x > W || y < _limits.top || y > _limits.bottom;
        if (Math.abs(cx - L.x) < 0.5 && Math.abs(cy - L.y) < 0.5 && off === L.off) continue;
        L.x = cx; L.y = cy; L.off = off;
        L.el.style.transform = `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px) translate(-50%, -50%)${flip ? ' rotate(180deg)' : ''}`;
        L.el.classList.toggle('jt-off', off);
        if (off) {
            const ang = Math.atan2(y - cy, x - cx) * 180 / Math.PI + (flip ? 180 : 0);
            L.el.querySelector('.jt-edge').style.transform = `rotate(${ang.toFixed(0)}deg)`;
        }
    }
}

/** For probes: each label's text and where it sits. */
export function describe() {
    return _labels.map(L => {
        const r = L.el.getBoundingClientRect();
        return { nodeId: L.nodeId, text: L.el.textContent, x: (r.left + r.right) / 2 | 0, y: (r.top + r.bottom) / 2 | 0,
                 off: !!L.off, col: L.el.style.getPropertyValue('--jc'), shown: r.width > 0 };
    });
}

function _esc(t) {
    return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
