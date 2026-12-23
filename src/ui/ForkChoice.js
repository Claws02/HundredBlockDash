// ============================================================
// FORK CHOICE — the arrows on the board and the one line under them.
// ============================================================
// "This UI is just egregious, very difficult for anybody playing to look and
// say 'yes I'd like to go that way'. Players should be able to see exactly
// where they'd land by highlighting the spot they'd land on. Players screens
// should also be pretty free from pop ups" (Caleb, Dec 21, over a phone shot of
// a 2x2 grid of road cards, four floating label boxes and a buddy chip on top
// of the board).
//
// So the fork is now said by the board itself (docs/FORK_UI.md):
//   - one round arrow per road, ON the board just past the fork, in the road's
//     colour, its chevrons (›, ››, ›››: the same count as the chevrons painted
//     on the road) pointing down the road — colour AND count, so the roads are
//     told apart without colour;
//   - the space each road lands on is lit on the board in the road's colour
//     (engine/JunctionTrails.js) with a small chip over it saying what it does
//     (ui/JunctionGuide.js);
//   - ONE line at the bottom: "Pick a road · 4 spaces left", a map icon, and
//     once a road is picked, what it lands on and a GO button.
//
// PREVIEW, THEN GO. The first tap on an arrow (or on a lit landing space)
// picks that road: the camera eases to frame its path and landing, the other
// roads dim, and the line names the landing. GO commits — or a second tap on
// the same arrow, but only once 0.45 s have passed, so a jittery double tap
// on the board never sends a token down a road the player did not mean. A
// single tap never commits.
//
// View only: nothing here writes game state or goes through Commands; the
// caller (UIManager) commits through Commands when this says 'confirm'. It
// only runs on the phone that is choosing (UIManager.showJunctionArrows is
// only called there).
//
// COST. The arrows are a handful of DOM buttons moved by transform once a
// frame while the fork is open, and only when they have moved by half a pixel;
// nothing is allocated per frame.
// ============================================================

import * as JunctionGuide from './JunctionGuide.js';
import { getPos, worldToScreen } from '../engine/Renderer.js';

const CONFIRM_GUARD_MS = 450;    // a second tap on the same arrow sooner than this is ignored
const ARROW = 60;                // arrow button size, px (>= 48)
const MIN_GAP = 68;              // arrows never closer than this, centre to centre

let _open = null;   // { junctionId, roads: [{ opt, color, info, anchorId, el, x, y, ang }], stepsLeft, sel, selAt }
let _msgTimer = 0;

function _esc(t) {
    return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
const _hex = n => '#' + (n >>> 0).toString(16).padStart(6, '0');

// The arrow's chevrons, drawn (a font's › is a speck at this size): `n`
// solid arrowheads side by side pointing right, the same notched shape as the
// chevrons painted on the road's trail, turned down the road by position().
function _chevrons(n) {
    const w = n === 1 ? 20 : 15, step = n <= 2 ? 12 : 9;
    const h = n === 1 ? 30 : 26, y0 = 24 - h / 2, notch = w * 0.38;
    const x0 = 24 - (w + step * (n - 1)) / 2;
    let d = '';
    for (let k = 0; k < n; k++) {
        const x = x0 + k * step;
        d += `M${x} ${y0}L${x + w} 24L${x} ${y0 + h}L${x + notch} 24Z`;
    }
    return `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="${d}" fill="currentColor" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}

const _shut = opt => !JunctionGuide.optionOpen(opt);

/** What the road ends on, for the line and the arrow's label. */
export function landingWords(info) {
    const L = info && info.land;
    if (!L) return '';
    if (L.kind === 'land') {
        const s = JunctionGuide.spaceLine(L.landId);
        return `${s.icon} ${s.name}${s.fx && s.fx !== 'shop' ? ' ' + s.fx : ''}${s.extras.length ? ' + ' + s.extras.join(' + ') : ''}`;
    }
    if (L.kind === 'gate') return '\uD83D\uDD12 the Gate';
    return `\uD83D\uDD00 another fork in ${L.forkIn}, then ${L.left} more`;
}

// The headline things a road passes (the Star, the buddy), as icons.
function _passIcons(info) {
    const L = info && info.land;
    if (!L || !L.passes) return '';
    return L.passes.filter(k => k.rank <= 1).map(k => k.icon).join('');
}

/**
 * Raise the fork. `roads`: [{ opt, color, info, anchorId }] in the order the
 * roads leave the fork on screen. Fills #junction-arrows and the line.
 */
export function open(junctionId, roads, stepsLeft) {
    const box = document.getElementById('junction-arrows');
    if (!box) return;
    _open = { junctionId, roads: roads.map(r => ({ ...r, el: null, x: -1, y: -1, ang: 999, sx: 0, sy: 0 })), stepsLeft, sel: null, selAt: 0 };
    box.innerHTML = _open.roads.map(({ opt, color, info }, i) => {
        const shut = _shut(opt);
        const locked = /Locked/i.test(opt.desc || '');
        const name = opt.short || opt.label || '';
        const aria = shut ? `${name}. Flooded, opens next round.`
                   : `${name}. Lands on ${landingWords(info).replace(/[^\w\s+\-\u2212.,]/gu, '').trim() || 'a space further on'}. Tap to preview this road.`;
        return `<button class="j-arrow j-${_esc(opt.district || 'ring')}${shut ? ' j-flooded' : ''}${locked ? ' j-locked' : ''}" data-node="${_esc(opt.nodeId)}"`
            + ` style="--jc:${_hex(color)}"${shut ? ' aria-disabled="true"' : ''} aria-pressed="false" aria-label="${_esc(aria)}">`
            + `<span class="j-head"><i class="j-mark">${_chevrons(JunctionGuide.markFor(i).length)}<span class="j-mark-t">${JunctionGuide.markFor(i)}</span></i></span>`
            + (shut ? '<span class="j-badge" aria-hidden="true">\uD83C\uDF0A</span>' : locked ? '<span class="j-badge" aria-hidden="true">\uD83D\uDD12</span>' : '')
            + `</button>`;
    }).join('');
    _open.roads.forEach(r => { r.el = box.querySelector(`[data-node="${CSS.escape(r.opt.nodeId)}"]`); });
    box.style.setProperty('--jsize', ARROW + 'px');
    _line();
}

export function close() {
    _open = null;
    clearTimeout(_msgTimer);
    const box = document.getElementById('junction-arrows');
    if (box) box.innerHTML = '';
    const go = document.getElementById('btn-junction-go');
    if (go) go.hidden = true;
    document.body.classList.remove('junction-picked');
}

export function isOpen() { return !!_open; }
export function selected() { return _open ? _open.sel : null; }

/** The road record for `nodeId`, or null. */
export function road(nodeId) { return _open ? _open.roads.find(r => r.opt.nodeId === nodeId) || null : null; }

/**
 * A tap on a road's arrow (or its lit landing): 'select' (now previewed),
 * 'confirm' (a deliberate second tap: take it), or null (shut or ignored).
 */
export function tap(nodeId) {
    const r = road(nodeId);
    if (!r) return null;
    if (_shut(r.opt)) { flash('\uD83C\uDF0A Flooded \u00b7 this sandbar opens next round'); return null; }
    if (_open.sel === nodeId) return (performance.now() - _open.selAt) >= CONFIRM_GUARD_MS ? 'confirm' : null;
    select(nodeId);
    return 'select';
}

/** Preview a road (no commit). */
export function select(nodeId) {
    const r = road(nodeId);
    if (!r || _shut(r.opt)) return false;
    _open.sel = nodeId;
    _open.selAt = performance.now();
    _open.roads.forEach(x => {
        if (!x.el) return;
        const on = x.opt.nodeId === nodeId;
        x.el.classList.toggle('j-on', on);
        x.el.classList.toggle('j-dim', !on);
        x.el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    document.body.classList.add('junction-picked');
    _line();
    return true;
}

/** A short word in the line (a flooded road tapped), then back to normal. */
export function flash(text) {
    const b = document.getElementById('junction-banner');
    if (!b) return;
    b.textContent = text;
    b.classList.add('jd-flash');
    clearTimeout(_msgTimer);
    _msgTimer = setTimeout(() => { b.classList.remove('jd-flash'); _line(); }, 2600);
}

// The one line: "Pick a road · 4 spaces left", or the picked road's landing and GO.
function _line() {
    if (!_open) return;
    const banner = document.getElementById('junction-banner');
    const steps = document.getElementById('junction-steps');
    const go = document.getElementById('btn-junction-go');
    const n = Number(_open.stepsLeft);
    const hasN = Number.isFinite(n) && n > 0;
    if (hasN) {
        document.getElementById('junction-steps-num').textContent = String(n);
        document.getElementById('junction-steps-cap').textContent = n === 1 ? 'space left' : 'spaces left';
    }
    const r = _open.sel ? road(_open.sel) : null;
    const dock = document.getElementById('junction-dock');
    if (!r) {
        if (banner) banner.textContent = 'Pick a road';
        if (steps) steps.style.display = hasN ? '' : 'none';
        if (go) go.hidden = true;
        if (dock) dock.style.removeProperty('--jsel');
        return;
    }
    const i = _open.roads.indexOf(r);
    const pass = _passIcons(r.info);
    if (banner) banner.innerHTML = `<b class="jd-mark">${JunctionGuide.markFor(i)}</b> ${_esc(landingWords(r.info) || (r.opt.short || r.opt.label || ''))}`
        + (pass ? ` <span class="jd-pass">\u00b7 passes ${pass}</span>` : '');
    if (steps) steps.style.display = 'none';
    if (dock) dock.style.setProperty('--jsel', _hex(r.color));
    if (go) {
        go.hidden = false;
        go.setAttribute('aria-label', `Go down ${r.opt.short || r.opt.label || 'this road'}`);
    }
}

/**
 * Once a frame while the fork is open: each arrow sits just past the fork,
 * along its road as the camera sees it, kept apart from the others and on the
 * visible board (under the top HUD, over the line).
 */
export function position() {
    if (!_open) return;
    const j = getPos(_open.junctionId);
    const js = j && worldToScreen(j);
    if (!js) return;
    const W = window.innerWidth || 300, H = window.innerHeight || 500;
    const flip = document.body.classList.contains('tabletop-p2-turn');
    const lim = _limits(W, H, flip);
    const half = ARROW / 2 + 6;
    const top = lim.top + half, bottom = lim.bottom - half;
    const R = _open.roads;
    for (const r of R) {
        const a = getPos(r.anchorId || r.opt.nodeId);
        const as = a && worldToScreen(a);
        let dx = as ? as.x - js.x : 0, dy = as ? as.y - js.y : -1;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        const d = Math.min(130, Math.max(74, len * 0.6));
        r.sx = js.x + dx * d; r.sy = js.y + dy * d; r.ang = Math.atan2(dy, dx);
    }
    // Keep them apart (a fork's roads leave side by side).
    for (let it = 0; it < 4; it++) {
        for (let a = 0; a < R.length; a++) for (let b = a + 1; b < R.length; b++) {
            let ux = R[b].sx - R[a].sx, uy = R[b].sy - R[a].sy;
            const dd = Math.hypot(ux, uy);
            if (dd >= MIN_GAP) continue;
            if (dd < 1e-3) { ux = 1; uy = 0; } else { ux /= dd; uy /= dd; }
            const push = (MIN_GAP - dd) / 2;
            R[a].sx -= ux * push; R[a].sy -= uy * push;
            R[b].sx += ux * push; R[b].sy += uy * push;
        }
    }
    for (const r of R) {
        if (!r.el) continue;
        let x = Math.min(W - half, Math.max(half, r.sx));
        let y = Math.min(bottom, Math.max(top, r.sy));
        let ang = r.ang * 180 / Math.PI;
        if (flip) { x = W - x; y = H - y; ang += 180; }
        if (Math.abs(x - r.x) < 0.5 && Math.abs(y - r.y) < 0.5 && Math.abs(ang - r.ang2) < 0.5) continue;
        r.x = x; r.y = y; r.ang2 = ang;
        r.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
        const m = r.el.firstElementChild && r.el.firstElementChild.firstElementChild;
        if (m) m.style.transform = `rotate(${ang.toFixed(1)}deg)`;
    }
}

// The visible board in the reader's frame: under the top HUD, over the line.
// Measured once per fork (and again on a resize or a flip), not every frame.
let _lim = null;
function _limits(W, H, flip) {
    const key = `${W}x${H}${flip ? 'f' : ''}`;
    if (_lim && _lim.key === key && _open && _lim.fork === _open) return _lim;
    let top = 64;
    document.querySelectorAll('#ui-layer .hud-bar, #hud-rivals').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.height < 2 || r.width < 2) return;
        const t = flip ? H - r.bottom : r.top, b = flip ? H - r.top : r.bottom;
        if ((t + b) / 2 < H * 0.4) top = Math.max(top, b + 8);
    });
    const dock = document.getElementById('junction-dock');
    const dr = dock && dock.getBoundingClientRect();
    const bottom = dr && dr.height ? (flip ? H - dr.bottom : dr.top) - 8 : H - 8;
    return (_lim = { key, fork: _open, top, bottom });
}

/** For probes: each arrow's centre on screen and its state. */
export function describe() {
    if (!_open) return [];
    return _open.roads.map((r, i) => {
        const b = r.el ? r.el.getBoundingClientRect() : { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
        return { nodeId: r.opt.nodeId, x: (b.left + b.right) / 2 | 0, y: (b.top + b.bottom) / 2 | 0, w: b.width | 0, h: b.height | 0,
                 mark: JunctionGuide.markFor(i), shut: _shut(r.opt), on: _open.sel === r.opt.nodeId,
                 dim: !!r.el && r.el.classList.contains('j-dim'), color: _hex(r.color), aria: r.el ? r.el.getAttribute('aria-label') : '' };
    });
}
