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
import * as Tide from '../core/Tide.js';
import * as BoardEvents from '../core/BoardEvents.js';
import * as Targeting from '../core/Targeting.js';
import { SPACE_META, ALLIES, FINE_AMOUNT, BIG_FINE_AMOUNT, TRAP_AMOUNT,
         DISTRICT_HQ_FIRST_BONUS, DISTRICT_HQ_REVISIT_BONUS } from '../config/GameConfig.js';
import { getPos, getCamera, showJunctionTrails } from '../engine/Renderer.js';

const MAX_TRAIL = 8;     // spaces painted past the fork, at most
const MIN_TRAIL = 4;     // ...and at least, when the road is that long
const MAX_WALK  = 16;    // how far to look for something worth naming
const MAX_LAND_TRAIL = 14;   // the trail runs on to the landing, up to this far
const MAX_FORK_DEPTH = 2;    // forks looked through when a road meets another

let _labels = [];        // [{ el, nodeId, at: THREE.Vector3 }]
let _roads = [];         // what show() was given: [{ opt, color, info }]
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

// ---- Where the roll stops -----------------------------------------------------
//
// "I should know where I'm landing" (Caleb, Dec 21). The move code is
// deterministic once a road is chosen: every step after the fork takes next[0]
// until the roll is spent, the fork node itself costs no step, and nothing
// passed on the way (a shop, an HQ, Lantern Rock, the buddy, the Star) stops
// the walk. So the space a road ends on can be worked out exactly, the same way
// GameController._moveThroughGraphNow walks it. Two things make it uncertain:
//   - another fork before the roll is spent: the player chooses again there,
//     so every road out of THAT fork gives a possible landing;
//   - a shut gate at the head of the road: the token stops at it and has to
//     break it to carry on.

function _player() { return state.players?.[state.activePlayer] || null; }

function _typeOf(id) {
    return state.board?.[id]?.type || ActiveMap.graph()[id]?.type || null;
}

// "BIG COIN" -> "Big Coin", "DISTRICT HQ" -> "District HQ".
function _title(t) {
    return String(t || '').split(' ').map(w => w.length <= 2 ? w : w[0] + w.slice(1).toLowerCase()).join(' ');
}

// What landing on a space does, as a short signed phrase, or ''.
function _effect(type, id) {
    const p = _player();
    switch (type) {
        case 'coin':        return `+${BoardEvents.coinPay(3)}`;
        case 'coin_big':    return `+${BoardEvents.coinPay(8)}`;
        case 'lose':        return `\u2212${BoardEvents.penalty(FINE_AMOUNT)}`;
        case 'lose_big':    return `\u2212${BoardEvents.penalty(BIG_FINE_AMOUNT)}`;
        case 'trap':        return `\u2212${BoardEvents.penalty(TRAP_AMOUNT)}`;
        case 'mystery':     return 'free item';
        case 'boost':       return 'roll again';
        case 'shortcut':    return 'skip 3\u20138';
        case 'cfwd':        return '10 forward';
        case 'cbwd':        return '10 back';
        case 'swap_space':  return 'swap places';
        case 'magnet':      return 'steal 5';
        case 'truce':       return 'all +5';
        case 'anchor_trap': return 'sent back';
        case 'player_trap': {
            const own = state.board?.[id]?.owner;
            return p && own === p.id ? 'yours' : '\u22125 toll';
        }
        case 'shop':        return 'shop';
        case 'hq': {
            const d = ActiveMap.regionOf(id);
            const seen = p && d ? (p.districtsVisited?.[d] || 0) : 0;
            return `+${seen ? DISTRICT_HQ_REVISIT_BONUS : DISTRICT_HQ_FIRST_BONUS}`;
        }
        case 'duel':        return 'duel';
        case 'plinth':      return Stars.isLiveOffice(id) ? 'the Star' : 'empty';
        case 'lighthouse':  return `+${Tide.lighthouseCoins()}`;
        case 'gate':        return `roll ${ActiveMap.gateThreshold() || 15}+`;
        default:            return '';
    }
}

/**
 * What a space is, for "you land here": { icon, name, fx, extras, text, short }.
 * `text` reads "💰 Big Coin (+8)"; `short` "💰 +8".
 */
export function spaceLine(id) {
    const type = _typeOf(id);
    const meta = SPACE_META[type];
    const icon = meta ? meta.ic : '\u2B1C';
    const name = meta ? _title(meta.n) : 'Open space';
    const fx = type ? _effect(type, id) : '';
    // The things that sit ON a space and change what landing there means.
    const extras = [];
    if (Tide.treasureAt(id)) extras.push(`\uD83E\uDE99 Chest +${Tide.treasureCoins()}`);
    if (ActiveMap.has('buddies') && state.allyOnMap && state.allyOnMap.nodeId === id) {
        extras.push(`\uD83E\uDD1D ${ALLIES[state.allyOnMap.allyType]?.name || 'Buddy'}`);
    }
    const p = _player();
    if (p && ActiveMap.has('buddies') && Targeting.stealableRivalOn(p, id)) extras.push('\uD83E\uDEF3 Steal buddy');
    const text = `${icon} ${name}${fx && fx !== 'shop' ? ` (${fx})` : ''}${extras.length ? ' + ' + extras.join(' + ') : ''}`;
    const short = `${icon} ${fx || name}`;
    return { icon, name, fx, extras, text, short };
}

// What passing a space gives (it does not stop the walk), or null.
function _passNote(id, p) {
    const type = _typeOf(id);
    if (Stars.isLiveOffice(id)) return { icon: '\u2B50', name: 'Star', rank: 0 };
    if (ActiveMap.has('buddies') && state.allyOnMap && state.allyOnMap.nodeId === id) return { icon: '\uD83E\uDD1D', name: 'Buddy', rank: 1 };
    if (p && ActiveMap.has('buddies') && Targeting.stealableRivalOn(p, id)) return { icon: '\uD83E\uDEF3', name: 'Steal buddy', rank: 2 };
    if (type === 'hq' && ActiveMap.regionOf(id)) return { icon: '\uD83C\uDFDB\uFE0F', name: `HQ ${_effect('hq', id)}`, rank: 3 };
    if (type === 'lighthouse') return { icon: '\uD83D\uDDFC', name: `Lantern Rock +${Tide.lighthouseCoins()}`, rank: 4 };
    if (ActiveMap.graph()[id]?.isGrandMall) return { icon: '\uD83C\uDFEC', name: 'Mall', rank: 5 };
    if (type === 'shop') return { icon: '\uD83D\uDED2', name: 'Shop', rank: 5 };
    if (Tide.treasureAt(id)) return { icon: '\uD83E\uDE99', name: 'Chest (land on it)', rank: 6 };
    return null;
}

function _passes(ids) {
    const p = _player(), out = [];
    ids.forEach((id, i) => { const k = _passNote(id, p); if (k) out.push({ ...k, at: i + 1, nodeId: id }); });
    return out;
}

/** True when a fork option can be taken now (a flooded sandbar can't). */
export function optionOpen(opt) { return !!opt && !opt.closed && !Tide.isClosed(opt); }

/**
 * Walk the roll down the road that starts at `nodeId` (the step onto `nodeId`
 * is the first of `stepsLeft`). Returns null with no roll to walk, else:
 *   { kind: 'land', landId, path, passes }      — stops on landId
 *   { kind: 'gate', landId, path, passes }      — stops at a shut gate
 *   { kind: 'fork', forkId, forkIn, left, path, passes, outs: [{ opt, land }] }
 *                                               — meets another fork after
 *                                                 `forkIn` spaces, `left` to go
 */
export function landingFor(nodeId, stepsLeft, depth = 0) {
    const G = ActiveMap.graph();
    const n = Math.floor(Number(stepsLeft));
    if (!G[nodeId] || !Number.isFinite(n) || n <= 0) return null;
    if (_gateShut(nodeId)) return { kind: 'gate', landId: nodeId, path: [nodeId], passes: [] };
    const path = [nodeId];
    let cur = nodeId;
    while (path.length < n) {
        const nxt = G[cur]?.next?.[0];
        if (!nxt || !G[nxt]) break;
        if (ActiveMap.isJunction(nxt)) {
            const left = n - path.length;
            const opts = (ActiveMap.branches()[nxt] || []).filter(o => !Tide.isClosed(o));
            const outs = depth < MAX_FORK_DEPTH
                ? opts.map(o => ({ opt: o, land: landingFor(o.nodeId, left, depth + 1) })) : [];
            return { kind: 'fork', forkId: nxt, forkIn: path.length, left, path, outs, passes: _passes(path) };
        }
        path.push(nxt);
        cur = nxt;
    }
    return { kind: 'land', landId: cur, path, passes: _passes(path.slice(0, -1)) };
}

// Every space a 'fork' result could still end on, at any depth (deduped).
function _forkEnds(land, out = []) {
    if (!land) return out;
    if (land.kind === 'land' || land.kind === 'gate') { if (!out.includes(land.landId)) out.push(land.landId); return out; }
    (land.outs || []).forEach(o => _forkEnds(o.land, out));
    return out;
}

/** The card's main line for a road: where the roll ends, in words. */
export function landText(info) {
    const L = info && info.land;
    if (!L) return '';
    if (L.kind === 'land') return `\uD83C\uDFAF Land on ${spaceLine(L.landId).text}`;
    if (L.kind === 'gate') return `\uD83D\uDD12 Stops at the Gate \u00b7 roll ${ActiveMap.gateThreshold() || 15}+ to go on`;
    return `\uD83D\uDD00 Another fork in ${L.forkIn} \u00b7 then ${L.left} more`;
}

/** The second line: what the walk passes, or where a later fork may end. */
export function passText(info) {
    const L = info && info.land;
    if (!L) return '';
    if (L.kind === 'fork') {
        const ends = _forkEnds(L).map(id => spaceLine(id).short);
        const uniq = [...new Set(ends)].slice(0, 4);
        return uniq.length ? `Could land: ${uniq.join(' \u00b7 ')}` : '';
    }
    const ps = (L.passes || []).slice().sort((a, b) => a.rank - b.rank || a.at - b.at).slice(0, 3);
    return ps.length ? `Passes ${ps.map(k => `${k.icon} ${k.name}`).join(' \u00b7 ')}` : '';
}

/**
 * The road that starts at `nodeId`, out of fork `junctionId`.
 * `stepsLeft` counts the step into the fork, so after choosing, the roll
 * covers `stepsLeft` spaces of this road (the first is `nodeId` itself).
 * `opt` (the fork option) says whether the road can be taken now: a flooded
 * sandbar gets no landing.
 */
export function roadInfo(junctionId, nodeId, stepsLeft, opt) {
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
    // Where the roll ends, walked the way the move code walks it (past the
    // edge of the district too: the token does not stop there).
    const land = (opt && !optionOpen(opt)) ? null : landingFor(nodeId, stepsLeft);
    let trail = [junctionId, ...road.slice(0, len)];
    // The trail runs on to the landing (or to the next fork) when that is
    // further than the painted stretch, so the road leads to its pin.
    if (land && land.path.length > trail.length - 1) trail = [junctionId, ...land.path.slice(0, MAX_LAND_TRAIL)];
    const landId = land && (land.kind === 'land' || land.kind === 'gate') ? land.landId : null;
    return {
        trail,
        landId,
        ghostIds: land && land.kind === 'fork' ? _forkEnds(land) : [],
        labelAt: road[Math.min(len - 1, 4)] || nodeId,
        notes: notes.slice(0, 2),
        land,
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
    _roads = roads.slice();
    _trailIds = roads.flatMap(r => [...r.info.trail, ...(r.info.ghostIds || [])]);
    showJunctionTrails(roads.map(({ opt, color, info }) => ({
        nodeId: opt.nodeId, color, nodes: info.trail, landId: info.landId, ghostIds: info.ghostIds || [],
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
        // The label says where the roll ends down this road; a road that can't
        // be taken (flooded) or has no roll to walk keeps its old note.
        const L = info.land;
        const note = L && L.kind === 'land' ? `\uD83C\uDFAF ${spaceLine(L.landId).short}`
                   : L && L.kind === 'gate' ? '\uD83D\uDD12 Gate'
                   : L && L.kind === 'fork' ? `\uD83D\uDD00 Fork in ${L.forkIn}`
                   : notesText(info);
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
        // Best of all: just over the landing pin, so the label names it.
        const up = !!info.landId && !!getPos(info.landId);
        if (up) at.unshift(getPos(info.landId).clone());
        return { el, nodeId: opt.nodeId, at, up, x: -1, y: -1, hw: 0, hh: 0 };
    });
    _box.style.display = 'block';
    // Half sizes, measured once: a label is kept wholly on screen.
    _labels.forEach(L => { L.hw = (L.el.offsetWidth || 120) / 2; L.hh = (L.el.offsetHeight || 30) / 2; });
    _limitsFor = '';
    position();
}

export function hide() {
    _labels = [];
    _roads = [];
    _trailIds = [];
    if (_box) { _box.innerHTML = ''; _box.style.display = 'none'; }
}

export function labelCount() { return _labels.length; }

/** The open fork's roads as show() got them: [{ opt, color, info }]. */
export function roads() { return _roads.slice(); }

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
            // Hung over the landing pin, not on top of it.
            if (a === 0 && L.up) py -= L.hh + 26;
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
        return { nodeId: L.nodeId, text: L.el.textContent, x: (r.left + r.right) / 2 | 0, y: (r.top + r.bottom) / 2 | 0, up: !!L.up,
                 off: !!L.off, col: L.el.style.getPropertyValue('--jc'), shown: r.width > 0 };
    });
}

function _esc(t) {
    return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
