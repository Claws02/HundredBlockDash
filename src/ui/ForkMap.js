// ============================================================
// FORK MAP — the map view while a fork is waiting on the player.
// ============================================================
// "When selecting which path to go ... I should be able to look at the map
// easier and scroll around if I want to to see what my options are" (Caleb,
// Dec 21). SCOUT THE MAP used to open the plain map: a slider along the ring
// (which says nothing about the choice), and RETURN TO GAME. Now, while a fork
// is open, the map sheet carries one chip per road in that road's colour and
// pattern, saying where the roll ends down it; tapping a chip (or a road's
// landing pin on the board) flies the map to that road and its landing; and the
// sheet's button reads BACK TO CHOOSING. The choice stays open the whole time:
// nothing here answers it.
//
// View only: nothing here goes through Commands, and it only ever runs on the
// phone that sees the fork's dock.
// ============================================================

import * as JunctionGuide from './JunctionGuide.js';
import { setMapFrame, junctionLandingScreens } from '../engine/Renderer.js';

let _on = false;
let _focus = null;
let _wired = false;

function _sheetFrac() {
    const panel = document.querySelector('#map-ui .map-panel');
    const h = panel ? panel.getBoundingClientRect().height : 0;
    return Math.min(0.5, Math.max(0.12, (h + 24) / Math.max(1, window.innerHeight)));
}

function _hex(c) { return '#' + (c >>> 0).toString(16).padStart(6, '0'); }

function _esc(t) {
    return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function _wire(box) {
    if (_wired) return;
    _wired = true;
    box.addEventListener('click', e => {
        const b = e.target.closest && e.target.closest('[data-node]');
        if (b) focusRoad(b.dataset.node);
    });
}

/** Fill the map sheet for the open fork. False when there is no fork. */
export function enter() {
    const box = document.getElementById('map-fork-roads');
    const roads = JunctionGuide.roads();
    if (!box || !roads.length) return false;
    _wire(box);
    _on = true;
    _focus = null;
    document.body.classList.add('map-fork');
    // One slim chip per road: its pattern mark and what it lands on, the
    // same words as the chip over its lit landing on the board.
    box.innerHTML = roads.map(({ opt, color, info }, i) => {
        const shut = !JunctionGuide.optionOpen(opt);
        const short = JunctionGuide.chipText(info, i).replace(/^›+\s*/, '');
        const land = shut ? '\uD83C\uDF0A Flooded' : (short || opt.short || opt.label || '');
        const full = shut ? 'Flooded, opens next round' : (JunctionGuide.landText(info) || opt.desc || '');
        return `<button class="mf-road${shut ? ' mf-shut' : ''}" data-node="${_esc(opt.nodeId)}" style="--jc:${_hex(color)}"
                    aria-label="Show ${_esc(opt.short || opt.label || '')} on the map. ${_esc(full)}">
            <span class="mf-name bfont"><b class="mf-mark">${JunctionGuide.markFor(i)}</b></span>
            <span class="mf-land">${_esc(land)}</span>
        </button>`;
    }).join('');
    const close = document.getElementById('btn-close-map');
    if (close) close.textContent = '\u21A9 BACK TO CHOOSING';
    const title = document.querySelector('#map-ui .map-title');
    if (title) title.textContent = '\uD83D\uDD00 YOUR ROADS';
    const hint = document.getElementById('map-drag-hint');
    if (hint) hint.textContent = '\uD83D\uDC46 Drag to look around \u00b7 pinch to zoom \u00b7 tap a road to see where it lands';
    return true;
}

/** Put the sheet back as the plain map has it. */
export function exit() {
    if (!_on) return;
    _on = false;
    _focus = null;
    document.body.classList.remove('map-fork');
    const box = document.getElementById('map-fork-roads');
    if (box) box.innerHTML = '';
    const close = document.getElementById('btn-close-map');
    if (close) close.textContent = 'RETURN TO GAME';
}

export function active() { return _on; }

/** The sheet's counter while choosing: how far the roll still carries. */
export function counterText() {
    const n = parseInt((document.getElementById('junction-steps-num') || {}).textContent, 10);
    return Number.isFinite(n) && n > 0 ? `${n} ${n === 1 ? 'SPACE' : 'SPACES'} LEFT` : 'CHOOSE A ROAD';
}
export function focused() { return _focus; }

/** Fly the map to one road: the fork, its trail and where it lands. */
export function focusRoad(nodeId) {
    const r = JunctionGuide.roads().find(x => x.opt.nodeId === nodeId);
    if (!r) return false;
    const ids = [...r.info.trail, ...(r.info.landId ? [r.info.landId] : []), ...(r.info.ghostIds || [])];
    setMapFrame(ids, _sheetFrac());
    _focus = nodeId;
    document.querySelectorAll('#map-fork-roads .mf-road').forEach(b => b.classList.toggle('mf-on', b.dataset.node === nodeId));
    return true;
}

/** A tap on the board in the map view: near a road's landing pin, show that road. */
export function tapAt(clientX, clientY) {
    if (!_on) return false;
    const flipped = document.body.classList.contains('tabletop-p2-turn');
    const W = window.innerWidth || 300, H = window.innerHeight || 500;
    let best = null, bd = 48;
    junctionLandingScreens().forEach(m => {
        const x = flipped ? W - m.x : m.x, y = flipped ? H - m.y : m.y;
        const d = Math.hypot(clientX - x, clientY - y);
        if (d < bd) { bd = d; best = m.nodeId; }
    });
    return best ? focusRoad(best) : false;
}
