// ============================================================
// MAP TOUR — the board introduces itself at the start of every new match
// ============================================================
// Before anybody rolls, the camera visits what is actually on THIS board, in
// the order a player will meet it: the start, the Star (or the golden spaces),
// a shop, a junction and its roads, a moving space, a hazard, the gate, and the
// finish. Each stop gets a highlight ring and a caption that says what the
// thing means for the player. The camera arrives first, then the caption STAYS
// until the player taps: a tap moves on exactly one stop, SKIP goes straight to
// the first turn. (Caleb, Dec 21: "if a player taps the screen that's when the
// thing will move to the next one. I couldn't read all of them that quickly."
// Timed holds of 4-5 s were still too fast for some captions.) After ~2 s the
// "Tap for the next stop" hint starts to pulse gently, so nobody sits there
// wondering whether it is stuck.
//
// A match with nobody at this phone to tap — every seat a bot — still runs on
// timed holds (4-5 s a stop), so a bots-only table never waits on nobody.
//
// Built on the live scene: no new geometry beyond three pooled rings, nothing
// allocated per frame, and the steps ride Renderer's own animation list, so the
// tour stands still while the match is paused. Reduce Motion cuts between stops
// instead of flying.
//
// The stops are DATA — [kind, node id, space type] — so the host names them and
// every other phone plays the same tour on its own copy of the board (Fx
// 'mapTour'). Skipping is local: the phone that pressed SKIP skips, nobody else
// is held up or cut short.
//
// Never on a resumed match: startGame's resume path returns before it.

import * as Renderer from './Renderer.js';
import * as ActiveMap from '../config/ActiveMap.js';
import * as Settings from '../core/Settings.js';
import { state } from '../core/GameState.js';
import * as Tide from '../core/Tide.js';
import { cityTotal } from '../core/Rounds.js';
import { MAP_REGISTRY } from '../config/MapRegistry.js';
import { ALLIES, SPACE_META, FINE_AMOUNT, BIG_FINE_AMOUNT, TRAP_AMOUNT, GATE_NUM_DICE, HBD_FINISH_BONUS, HBD_DEFAULT_CONFIG } from '../config/GameConfig.js';
import { TILE_TOP } from './TokenRest.js';

// Seconds. The camera flies (FLY), then the caption holds until a tap. The
// timed holds below are only for a table of bots (nobody to tap): HOLD_MIN, plus
// a little per word past the first dozen, up to HOLD_MAX; the overview a little
// longer. Reduce Motion cuts, so its holds carry the flight time too. RING_IN
// is how long the rings take to fade in; HINT_PULSE is when the tap hint starts
// to pulse.
const T = { OVERVIEW: 4.6, FLY: 1.0, HOLD_MIN: 3.9, HOLD_MAX: 5.4, PER_WORD: 0.13, CUT_EXTRA: 0.4, RING_IN: 1.0, HINT_PULSE: 2.0 };
// A tap-held stop's animation step never runs out on its own (a tap ends it).
const TAP_HOLD = 1e9;

// Nobody at this phone can tap: every seat is a bot (a demo table). A phone that
// joined a match always has its own player on it.
function _autoAdvance() {
    if (state.netReplica) return false;
    const ps = state.players || [];
    return ps.length > 0 && ps.every(p => p && p.isBot);
}
// Overview + up to 10 stops. A board has at most ten kinds to show.
const MAX_STOPS = 11;
// What goes first when a board has more to show than that.
const DROP_FIRST = ['hazard', 'move', 'gold'];

// Moving spaces and hazards, most telling first: the first of these types that
// the board actually has is the one shown.
const MOVERS  = ['boost', 'shortcut', 'cfwd', 'swap_space', 'cbwd'];
const HAZARDS = ['trap', 'anchor_trap', 'lose_big', 'lose'];

const LINES = {
    boost:       'Land here and you roll again straight away.',
    shortcut:    'Land here and it skips you 3-8 spaces ahead.',
    cfwd:        'Land here and it launches you forward.',
    cbwd:        'Land here and it drags you backward.',
    swap_space:  'Land here and you swap places with a rival.',
    trap:        `Land here and it costs you ${TRAP_AMOUNT} coins.`,
    anchor_trap: 'Land here and it sends you back a few spaces.',
    lose_big:    `Land here and you pay a ${BIG_FINE_AMOUNT}-coin fine.`,
    lose:        `Land here and you pay a ${FINE_AMOUNT}-coin fine.`,
};

const _calm = () => { try { return !!Settings.get('reduceMotion'); } catch (e) { return false; } };

// ---- Which stops this board has ------------------------------------------------

// The track from the start, in the order a player meets it.
function _track() {
    if (ActiveMap.isLinear()) return Array.isArray(state.board) ? state.board.map((_, i) => i) : [];
    const ord = ActiveMap.ordered().slice();
    const s = ord.indexOf(ActiveMap.startPos());
    return s > 0 ? ord.slice(s).concat(ord.slice(0, s)) : ord;
}

const _type = id => state.board?.[id]?.type;

/**
 * The tour for the board as it stands: [[kind, node, type], ...]. Plain data —
 * node ids and type names — so it can cross the wire.
 */
export function buildStops() {
    const track = _track();
    if (!track.length) return [];
    const at = new Map(track.map((id, i) => [id, i]));
    const first = (types) => {
        for (const t of types) { const id = track.find(n => _type(n) === t); if (id !== undefined) return [id, t]; }
        return null;
    };
    const mid = [];
    const add = (kind, hit) => { if (hit) mid.push([kind, hit[0], hit[1]]); };

    if (ActiveMap.has('stars') && state.starNode != null && at.has(state.starNode)) mid.push(['star', state.starNode, 'plinth']);
    else add('gold', first(['hq', 'coin_big']));
    add('landmark', first(['landmark']));
    add('shop', first(['shop']));
    // The first junction a player reaches, placed in track order just after
    // the space that leads into it.
    if (ActiveMap.isGraph()) {
        const g = ActiveMap.graph();
        for (const id of track) {
            const n = g[id]?.next?.[0];
            if (n && ActiveMap.isJunction(n)) { mid.push(['junction', n, null, at.get(id) + 0.5]); break; }
        }
    }
    add('move', first(MOVERS));
    add('hazard', first(HAZARDS));
    if (ActiveMap.isLinear()) {
        const gp = (state.hbd || HBD_DEFAULT_CONFIG).gatePos;
        if (_type(gp) === 'gate') mid.push(['gate', gp, 'gate']);
    } else if (ActiveMap.has('gate') && ActiveMap.gateNode() && at.has(ActiveMap.gateNode())) {
        mid.push(['gate', ActiveMap.gateNode(), _type(ActiveMap.gateNode()) || 'gate']);
    } else if (Tide.active()) {
        // Tidal Isles: the board's one special rule, shown at its heart.
        const rock = track.find(n => _type(n) === 'lighthouse');
        if (rock !== undefined) mid.push(['tide', rock, 'lighthouse']);
    }
    mid.sort((a, b) => (a[3] ?? at.get(a[1])) - (b[3] ?? at.get(b[1])));

    const start = track[0];
    const stops = [['board', null, null], ['start', start, 'start']];
    mid.forEach(s => { if (s[1] !== start) stops.push(s.slice(0, 3)); });
    // Buddies: the one on the board if there is one (its space and its type),
    // otherwise where and how they turn up, over the whole board. Players
    // said they never knew where the buddy was; this is where they first hear.
    if (ActiveMap.has('buddies')) {
        const b = state.allyOnMap;
        if (b && b.nodeId != null && state.board?.[b.nodeId] !== undefined) stops.push(['buddy', b.nodeId, b.allyType]);
        else stops.push(['buddy', null, null]);
    }
    if (ActiveMap.isLinear()) {
        const fin = track.find(n => _type(n) === 'finish');
        stops.push(['finish', fin ?? track[track.length - 1], 'finish']);
    } else {
        stops.push(['finish', null, null]);
    }
    // Never longer than the budget: the least telling kinds go first, and the
    // overview, start and finish always stay.
    for (const k of DROP_FIRST) {
        if (stops.length <= MAX_STOPS) break;
        const i = stops.findIndex(s => s[0] === k);
        if (i > 0) stops.splice(i, 1);
    }
    while (stops.length > MAX_STOPS) stops.splice(stops.length - 2, 1);
    return stops;
}

// ---- Captions --------------------------------------------------------------------

function _caption([kind, node, type]) {
    const meta = SPACE_META[type] || {};
    switch (kind) {
        case 'board': {
            const m = MAP_REGISTRY.find(r => r.id === ActiveMap.id()) || {};
            return { ic: m.icon || '🗺️', title: m.name || 'The board', line: "A quick look at this board before anyone rolls." };
        }
        case 'start':  return { ic: '🏁', title: 'START', line: 'Everyone sets off from here. Roll the dice and move that many spaces.' };
        case 'star':   return { ic: '⭐', title: 'THE STAR', line: 'Reach this Office with enough coins for the bond and the Star is yours. Then a new Star appears far away.' };
        case 'gold':   return type === 'hq'
            ? { ic: meta.ic, title: meta.n, line: 'Walk past it and you collect coins.' }
            : { ic: meta.ic, title: meta.n, line: 'Land exactly here for a big pile of coins.' };
        case 'landmark': return { ic: '🚩', title: 'LANDMARKS', line: 'Buy a landmark for 10 and your flag goes up. Rivals pay you to pass it, or outbid what you paid to take it.' };
        case 'shop':   return { ic: meta.ic, title: meta.n, line: 'Stop here to spend coins on items you can use on later turns.' };
        case 'junction': {
            const roads = (ActiveMap.branches()?.[node] || []).map(b => b.label).filter(Boolean);
            return { ic: '🔀', title: 'JUNCTION',
                line: roads.length >= 2 ? `Pick your road: ${roads[0]} or ${roads[1]}. You choose when you get here.` : 'Pick your road here. You choose when you get here.' };
        }
        case 'move':
        case 'hazard': return { ic: meta.ic, title: meta.n, line: LINES[type] || '' };
        case 'gate': {
            const need = ActiveMap.isLinear() ? '' : ` ${ActiveMap.gateThreshold() || 15}+`;
            return { ic: '🔒', title: 'THE GATE', line: `The road is locked here. Roll${need} on ${GATE_NUM_DICE} dice to break it open.` };
        }
        case 'tide':
            return { ic: '🗼', title: 'THE TIDE', line: 'The tide turns every round. At low tide the sandbars open to Lantern Rock, whose boat goes to any island. At high tide they flood, and anyone out on them is washed back to the island.' };
        case 'buddy': {
            const a = type ? ALLIES[type] : null;
            if (a && node != null) {
                const where = ActiveMap.regionName(ActiveMap.graph()?.[node]?.district) || 'the board';
                return { ic: a.icon || '🤝', title: (a.name || 'A BUDDY').toUpperCase(),
                         line: `A buddy is waiting near ${where}. Reach them and a minigame decides who keeps them.` };
            }
            return { ic: '🤝', title: 'BUDDIES',
                     line: 'After round 1 a buddy appears near the players, marked by a pillar of light. Reach them and a minigame decides who keeps them.' };
        }
        case 'finish':
            if (ActiveMap.isLinear()) return { ic: '👑', title: 'THE CROWN', line: `How to win: reach the Crown first for +${HBD_FINISH_BONUS} coins. When the race ends, the most coins wins.` };
            return { ic: '🏆', title: 'HOW TO WIN', line: ActiveMap.has('stars')
                ? `After ${cityTotal()} rounds, the player with the most Stars wins. Coins break a tie.`
                : `After ${cityTotal()} rounds, the player with the most coins wins.` };
    }
    return { ic: '', title: '', line: '' };
}

/** How long a caption holds once the camera has arrived, in seconds. */
function _holdFor(i, cap, calm) {
    if (i === 0) return T.OVERVIEW;
    const words = String(cap.line || '').split(/\s+/).filter(Boolean).length;
    const h = Math.min(T.HOLD_MAX, Math.max(T.HOLD_MIN, T.HOLD_MIN + (words - 12) * T.PER_WORD));
    return h + (calm ? T.CUT_EXTRA : 0);
}

// ---- Highlight rings (pooled) ---------------------------------------------------

const _rings = [];
function _ring(i) {
    if (_rings[i]) return _rings[i];
    // One geometry for all three; a material each, for its colour.
    const geo = _rings[0]?.geometry || new THREE.RingGeometry(2.15, 2.75, 40).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 9; m.visible = false; m.frustumCulled = false;
    return (_rings[i] = m);
}
function _hideRings() { _rings.forEach(r => { r.visible = false; }); }
function _placeRing(i, node, color) {
    const scene = Renderer.getScene();
    if (!scene || node == null) return;
    const r = _ring(i);
    if (r.parent !== scene) scene.add(r);
    r.position.copy(Renderer.getPos(node)); r.position.y += TILE_TOP + 0.12;
    r.material.color.setHex(color);
    r.material.opacity = 0;
    r.scale.setScalar(1);
    r.visible = true;
}
const _RING_COLOR = { start: 0xfbbf24, star: 0xfbbf24, gold: 0xfbbf24, shop: 0xa855f7, junction: 0xffffff,
                      move: 0x38bdf8, hazard: 0xef4444, gate: 0xf97316, tide: 0x22d3ee, buddy: 0xfde68a, finish: 0xfbbf24 };

// ---- Caption overlay and SKIP button ---------------------------------------------

let _ui = null;
function _overlay() {
    if (_ui) return _ui;
    const css = document.createElement('style');
    css.textContent = `
#map-tour { position: fixed; inset: 0; z-index: 70; pointer-events: none; display: none; }
#map-tour .mt-skip { position: absolute; pointer-events: auto;
    top: max(12px, calc(env(safe-area-inset-top, 0px) + 8px)); right: max(12px, calc(env(safe-area-inset-right, 0px) + 10px));
    min-width: 96px; min-height: 48px; padding: 0 20px; border-radius: 24px; cursor: pointer;
    background: rgba(18,14,38,.82); border: 2px solid rgba(255,255,255,.55); color: #fff;
    font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; font-size: 22px; letter-spacing: 2px;
    box-shadow: 0 6px 18px rgba(0,0,0,.45); touch-action: manipulation; }
#map-tour .mt-skip:active { background: rgba(245,200,66,.28); border-color: var(--gold, #f5c842); }
#map-tour .mt-cap { position: absolute; left: 50%; transform: translateX(-50%);
    bottom: max(28px, calc(env(safe-area-inset-bottom, 0px) + 20px)); width: min(92vw, 440px);
    background: rgba(18,14,38,.86); border: 1px solid rgba(255,255,255,.22); border-left: 5px solid var(--gold, #f5c842);
    border-radius: 16px; padding: 12px 16px; color: #fff; display: flex; align-items: center; gap: 12px;
    box-shadow: 0 10px 26px rgba(0,0,0,.5); transition: opacity .25s ease, transform .25s ease; }
#map-tour .mt-cap.mt-out { opacity: 0; transform: translateX(-50%) translateY(8px); }
#map-tour .mt-ic { font-size: 34px; line-height: 1; flex: none; }
#map-tour .mt-title { font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; font-size: 26px; letter-spacing: 1.5px; color: var(--gold, #f5c842); line-height: 1.05; }
#map-tour .mt-line { font-family: 'Nunito', system-ui, sans-serif; font-weight: 700; font-size: 15px; color: #e8e6f2; line-height: 1.3; }
#map-tour .mt-cap { flex-wrap: wrap; overflow: hidden; }
#map-tour .mt-body { flex: 1; min-width: 0; }
#map-tour .mt-hint { flex-basis: 100%; text-align: right; margin-top: 2px; font-family: 'Nunito', system-ui, sans-serif;
    font-weight: 900; font-size: 14px; letter-spacing: .5px; color: var(--gold, #f5c842); }
#map-tour .mt-hint b { display: inline-block; padding: 3px 12px; border-radius: 12px; font-weight: 900;
    background: rgba(245,200,66,.16); border: 1px solid rgba(245,200,66,.55); }
#map-tour .mt-hint.mt-pulse b { animation: mt-pulse 1.6s ease-in-out infinite; }
@keyframes mt-pulse { 0%, 100% { opacity: .78; transform: scale(1); } 50% { opacity: 1; transform: scale(1.06); background: rgba(245,200,66,.3); } }
#map-tour .mt-dots { position: absolute; left: 50%; transform: translateX(-50%); display: flex; gap: 6px;
    bottom: max(10px, calc(env(safe-area-inset-bottom, 0px) + 6px)); }
#map-tour .mt-dots i { width: 7px; height: 7px; border-radius: 50%; background: rgba(255,255,255,.3); }
#map-tour .mt-dots i.on { background: var(--gold, #f5c842); }
body.reduce-motion #map-tour .mt-cap { transition: none; }
body.reduce-motion #map-tour .mt-hint.mt-pulse b { animation: none; }`;
    document.head.appendChild(css);
    const el = document.createElement('div');
    el.id = 'map-tour';
    el.innerHTML = `<button class="mt-skip" id="btn-map-tour-skip" type="button" aria-label="Skip the map tour">SKIP ▸▸</button>
        <div class="mt-cap" role="status" aria-live="polite"><span class="mt-ic"></span><span class="mt-body"><div class="mt-title"></div><div class="mt-line"></div></span><div class="mt-hint"><b>Tap for the next stop ▸</b></div></div>
        <div class="mt-dots"></div>`;
    document.body.appendChild(el);
    const skip = el.querySelector('.mt-skip');
    // pointerdown, so a tap ends the tour before the tap-anywhere handler can
    // read it as "next stop".
    const onSkip = (e) => { e.preventDefault(); e.stopPropagation(); skipTour(true); };
    skip.addEventListener('pointerdown', onSkip);
    skip.addEventListener('click', onSkip);
    _ui = { el, cap: el.querySelector('.mt-cap'), ic: el.querySelector('.mt-ic'), title: el.querySelector('.mt-title'),
            line: el.querySelector('.mt-line'), dots: el.querySelector('.mt-dots'),
            hint: el.querySelector('.mt-hint') };
    return _ui;
}

function _showCaption(c, idx, total) {
    const u = _overlay();
    u.ic.textContent = c.ic || ''; u.title.textContent = c.title || ''; u.line.textContent = c.line || '';
    u.hint.firstChild.textContent = idx >= total - 1 ? 'Tap to start ▸' : 'Tap for the next stop ▸';
    u.hint.classList.remove('mt-pulse');
    u.cap.classList.remove('mt-out');
    if (u.dots.childElementCount !== total) u.dots.innerHTML = '<i></i>'.repeat(total);
    for (let i = 0; i < u.dots.children.length; i++) u.dots.children[i].classList.toggle('on', i === idx);
}


// ---- Camera poses ------------------------------------------------------------------

const _centre = new THREE.Vector3();
const _tmp = new THREE.Vector3();
// A camera, not an Object3D: lookAt points a camera down -z, anything else
// down +z, and the shot came out facing the sky.
const _helper = new THREE.PerspectiveCamera();
const _fit = new THREE.Vector3();

// Two spaces into each road out of a junction: where the roads have parted.
function _roadEnds(jn) {
    const g = ActiveMap.graph();
    return (g[jn]?.next || []).slice(0, 2).map(n => {
        let id = n;
        for (let s = 0; s < 2 && g[id]?.next?.[0] && !ActiveMap.isJunction(g[id].next[0]); s++) id = g[id].next[0];
        return id;
    });
}

function _pose(stop, pos, look) {
    const [kind, node] = stop;
    if (kind === 'board' && ActiveMap.isLinear()) {
        // The race board is a long ribbon: fitted whole from straight above, a
        // phone held upright showed a dark field with a hairline in it (the
        // Dec 24 review's first-open picture). Open on a three-quarter shot from
        // behind the start instead, looking down the first stretch of the
        // road as it winds away into the first realm.
        const fin = (state.hbd && state.hbd.finish) || 50;
        const a = Renderer.getPos(0), b = Renderer.getPos(Math.min(14, fin)), far = Renderer.getPos(Math.min(26, fin));
        if (a && b && far) {
            _tmp.set(b.x - a.x, 0, b.z - a.z);
            if (_tmp.lengthSq() < 1) _tmp.set(0, 0, -1);
            _tmp.normalize();
            look.copy(b).lerp(far, 0.35);
            pos.copy(a).addScaledVector(_tmp, -26); pos.y = a.y + 30;
            return;
        }
    }
    if (kind === 'board' || ((kind === 'finish' || kind === 'buddy') && node == null)) {
        // The whole board from above, fitted to the screen above the caption.
        Renderer.setMapOverview(0.26);
        pos.copy(Renderer.mapCamera.targetPos); look.copy(Renderer.mapCamera.targetLook);
        if (kind === 'finish') {
            // A lower, closing angle on the same board: the shot the briefing
            // and the first turn take over from.
            _tmp.copy(pos).sub(look);
            pos.copy(look).add(_tmp.set(0, _tmp.length() * 0.62, _tmp.length() * 0.55));
        }
        return;
    }
    const t = Renderer.getPos(node);
    // Camera on the board's inner side looking out, high and steep: steep
    // enough to see over buildings, close enough to read the tile.
    _tmp.set(_centre.x - t.x, 0, _centre.z - t.z);
    if (_tmp.lengthSq() < 4) _tmp.set(0, 0, 1);
    _tmp.normalize();
    if (kind === 'junction') {
        // The fork and the first stretch of both roads, fitted to the screen's
        // narrower side (a phone held upright is narrow), seen steeply from the
        // board's inner side.
        const ends = _roadEnds(node);
        _fit.copy(t); let n = 1;
        ends.forEach(id => { _fit.add(Renderer.getPos(id)); n++; });
        _fit.multiplyScalar(1 / n);
        let r = Math.max(6, _fit.distanceTo(t));
        ends.forEach(id => { r = Math.max(r, _fit.distanceTo(Renderer.getPos(id))); });
        const cam = Renderer.getCamera();
        const vHalf = ((cam?.fov || 50) * Math.PI / 180) / 2;
        const half = Math.min(vHalf, Math.atan(Math.tan(vHalf) * (cam?.aspect || 0.5)));
        const d = (r + 2) / Math.tan(half);
        pos.copy(_fit).addScaledVector(_tmp, d * 0.42); pos.y = _fit.y + d * 0.91;   // ~65 degrees down
        look.copy(_fit).addScaledVector(_tmp, r * 0.25);
        return;
    }
    const back = 15, up = 22;
    pos.copy(t).addScaledVector(_tmp, back); pos.y = t.y + up;
    // Aim a little short of the tile so it sits above the caption.
    look.copy(t).addScaledVector(_tmp, 3.5);
}

// ---- Playing ----------------------------------------------------------------------

let _run = null;          // the tour in progress on this phone

function _owns(run) { return _run === run && state.cameraState === 'TOUR' && !!Renderer.getCamera(); }

function _end(run, skipped) {
    if (_run !== run) return;
    _run = null;
    Renderer.setIntroHook(null);
    _hideRings();
    if (_ui) { _ui.el.style.display = 'none'; _ui.cap.classList.add('mt-out'); }
    document.removeEventListener('pointerdown', run.onTap, true);
    // Cancel whatever step is still on the animation list.
    const anims = Renderer.getActiveAnims();
    for (let i = anims.length - 1; i >= 0; i--) if (anims[i].isTour) anims.splice(i, 1);
    const done = run.onDone; run.onDone = null;
    if (done) done(!!skipped);
}

function _step(run, i) {
    if (!_owns(run)) { _end(run, false); return; }
    if (i >= run.stops.length) { _end(run, false); return; }
    run.i = i;
    const stop = run.stops[i];
    const calm = _calm();
    const cam = Renderer.getCamera();
    _pose(stop, run.toPos, run.toLook);
    _helper.position.copy(run.toPos); _helper.lookAt(run.toLook);
    run.toQuat.copy(_helper.quaternion);
    run.fromPos.copy(cam.position); run.fromQuat.copy(cam.quaternion);

    // Rings: the stop itself, and for a junction the first stretch of each road.
    _hideRings();
    const kind = stop[0];
    const col = _RING_COLOR[kind] || 0xfbbf24;
    if (stop[1] != null) _placeRing(0, stop[1], col);
    if (kind === 'junction') _roadEnds(stop[1]).forEach((id, k) => _placeRing(1 + k, id, k === 0 ? 0x38bdf8 : 0xfbbf24));
    const cap = _caption(stop);
    if (_ui) _ui.cap.classList.add('mt-out');

    const hold = () => {
        if (!_owns(run)) { _end(run, false); return; }
        cam.position.copy(run.toPos); cam.quaternion.copy(run.toQuat);
        _showCaption(cap, i, run.stops.length);
        // Held until a tap, unless nobody here can tap (a table of bots).
        const timed = _autoAdvance();
        const dur = timed ? _holdFor(i, cap, calm) : TAP_HOLD;
        run.holdDur = dur; run.tapOnly = !timed; run.holdAt = performance.now();
        let pulsed = false;
        const step = { obj: { v: 0 }, start: { v: 0 }, to: { v: 1 }, dur, isTour: true, isTourHold: true,
            onUpdate: () => {
                if (!_owns(run)) return;
                // Seconds on this stop, from the animation's own clock (it stands
                // still while the match is paused).
                const t = step.t || 0;
                if (!pulsed && !timed && _ui && performance.now() - run.holdAt >= T.HINT_PULSE * 1000) { pulsed = true; _ui.hint.classList.add('mt-pulse'); }
                // Fade the rings in, then a slow breath (a still ring under Reduce Motion).
                const a = Math.min(1, t / T.RING_IN);
                // The junction is shot from further back, so its rings are drawn bigger.
                const s = (kind === 'junction' ? 1.8 : 1) * (calm ? 1 : 1 + 0.1 * Math.sin(t * 2.2));
                for (let k = 0; k < _rings.length; k++) {
                    const r = _rings[k];
                    if (!r.visible) continue;
                    r.material.opacity = 0.9 * a;
                    r.scale.setScalar(s);
                }
            },
            onComplete: () => _step(run, i + 1) };
        Renderer.getActiveAnims().push(step);
    };
    // The first stop is where the camera already is; Reduce Motion cuts.
    if (i === 0 || calm) { hold(); return; }
    Renderer.getActiveAnims().push({ obj: { v: 0 }, start: { v: 0 }, to: { v: 1 }, dur: T.FLY, isTour: true,
        onUpdate: (p) => {
            if (!_owns(run)) return;
            const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
            cam.position.lerpVectors(run.fromPos, run.toPos, e);
            cam.position.y += Math.sin(p * Math.PI) * 6;
            cam.quaternion.slerpQuaternions(run.fromQuat, run.toQuat, e);
        },
        onComplete: hold });
}

/**
 * Put the camera on the tour's first frame (the overview). Called before the
 * board is warmed, so the first picture anyone sees is the tour's.
 */
export function placeStart() {
    const cam = Renderer.getCamera();
    if (!cam) return;
    const p = new THREE.Vector3(), l = new THREE.Vector3();
    _pose(['board', null], p, l);
    cam.position.copy(p); cam.lookAt(l);
}

/**
 * Play `stops` on this phone. `onDone(skippedByButton)` runs once, when the
 * tour ends or is skipped. Returns false (and calls nothing) if there is no
 * board to tour.
 */
export function play(stops, onDone) {
    if (_run) _end(_run, false);
    if (!Array.isArray(stops) || !stops.length || !Renderer.getCamera()) return false;
    // Stops that name a space this phone's board does not have are dropped
    // rather than flown to the origin.
    const ok = stops.filter(s => Array.isArray(s) && (s[1] == null || (state.board && state.board[s[1]] !== undefined) || ActiveMap.isJunction(s[1])));
    if (!ok.length) return false;
    Renderer.setMapOverview(0);
    _centre.copy(Renderer.mapCamera.targetLook);
    const run = {
        stops: ok, i: 0, onDone,
        fromPos: new THREE.Vector3(), toPos: new THREE.Vector3(), toLook: new THREE.Vector3(),
        fromQuat: new THREE.Quaternion(), toQuat: new THREE.Quaternion(),
        // A tap anywhere but SKIP moves on to the next stop.
        onTap: (e) => { if (_ui && _ui.el.contains(e.target)) return; nextStop(); },
    };
    _run = run;
    state.cameraState = 'TOUR';
    _overlay().el.style.display = 'block';
    // Renderer.skipFlyover() (what the probes and the old tap-to-skip call)
    // reaches the tour through this hook.
    Renderer.setIntroHook(() => { skipTour(false); return true; });
    document.addEventListener('pointerdown', run.onTap, true);
    _step(run, 0);
    return true;
}

/** Cut the current stop short and fly to the next. */
export function nextStop() {
    const run = _run;
    if (!run) return;
    const anims = Renderer.getActiveAnims();
    const a = anims.find(x => x.isTour);
    // A tap in the first moment of a caption was meant for the one before it
    // (a double tap would otherwise skip a stop unread).
    if (a && a.isTourHold && performance.now() - (run.holdAt || 0) < 300) return;
    if (a) a.t = a.dur;     // the step completes on the next frame and moves on
}

/**
 * End the tour on THIS phone. `byButton` is the SKIP button: it goes straight
 * to the first turn. Nobody else's tour is touched.
 */
export function skipTour(byButton) {
    if (_run) _end(_run, !!byButton);
}

export function isPlaying() { return !!_run; }

/** The two road spaces a junction stop rings (for the probe). */
export function junctionRoads(jn) { return _roadEnds(jn); }

/** The stop on screen now, [kind, node, type] (for the probe). */
export function currentStop() { return _run ? _run.stops[_run.i] : null; }

/**
 * Where the tour is (for the probe): stop index, stop count, whether the stop
 * waits for a tap (`tapOnly`), the timed hold in seconds when it does not
 * (0 when it does), and the seconds this stop's caption has been up.
 */
export function progress() {
    if (!_run) return null;
    const a = Renderer.getActiveAnims().find(x => x.isTourHold);
    return { i: _run.i, n: _run.stops.length, tapOnly: !!_run.tapOnly,
             hold: _run.tapOnly ? 0 : (_run.holdDur || 0), up: a ? +(a.t || 0).toFixed(2) : 0 };
}

/** A stop's caption, as the tour would show it (for the probe). */
export function captionFor(stop) { return _caption(stop); }

// ---- Online: the host names the stops, every phone plays them ---------------------

let _expecting = false;   // this phone is a client that has not had its tour yet
let _pending = null;      // stops that arrived before this phone was ready
let _waiter = null;       // this phone's own start flow, waiting for them

/** A client's startGame: a tour from the host is on its way. */
export function expectHost() { _expecting = true; _pending = null; _waiter = null; }

/**
 * The 'mapTour' effect. On the host (and offline) it just plays. On a client
 * it hands the host's stops to the client's own start flow, which is what owns
 * the first turn's HUD there.
 */
export function fromFx(stops, done) {
    if (!state.netReplica) { if (!play(stops, done)) done && done(false); return; }
    if (!_expecting) return;
    if (_waiter) { const w = _waiter; _waiter = null; _expecting = false; clearTimeout(w.timer); if (!play(stops, w.onDone)) w.onDone(false); }
    else _pending = stops;
}

/**
 * A client's start flow, once its board is drawn: play the host's tour, or
 * — if it has not arrived within a few seconds — this phone's own reading of
 * the same board, so a lost message never leaves a phone without its intro.
 */
export function awaitHost(onDone) {
    const go = (stops) => { _expecting = false; _waiter = null; if (!play(stops, onDone)) onDone(false); };
    if (_pending) { const s = _pending; _pending = null; go(s); return; }
    const w = { onDone, timer: setTimeout(() => { if (_waiter === w) go(buildStops()); }, 3500) };
    _waiter = w;
}
