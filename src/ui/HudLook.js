// ============================================================
// HUD LOOK — the presentation half of the player bars
// ============================================================
// UIManager decides WHAT a bar says (whose it is, whose turn, how rich). This
// module only decides how it is DRAWN: the portrait disc, the progress readout,
// the item slots, the one bounty chip and the round pill's markup. Nothing here
// reads or writes a game rule, and nothing here animates on its own.
//
// Portraits are the same 3D shots the character picker uses
// (Renderer.renderCharacterPortraits): rendered ONCE per character and seat
// colour, off the critical path, and cached for the rest of the session. Until
// a shot exists, or where WebGL refuses a second context, the seat's emoji on a
// disc in the seat colour stands in — the bar never waits for a picture.

import { state } from '../core/GameState.js';
import { ITEMS, MAX_INV, CHAR_ICONS, PLAYER_SLOTS } from '../config/GameConfig.js';
import * as ActiveMap from '../config/ActiveMap.js';
import { renderCharacterPortraits } from '../engine/Renderer.js';

// `${charType}|${color}` → data URL, or '' when the render failed (never retried).
const _shots = new Map();
const _queue = new Map();   // key → { type, color }
let _queued = false;

// The district colours the junction cards and road markers already use, so a
// bar's district chip matches the arrow that sent the player there.
const DISTRICT_TINT = {
    ring: '#d5dde8', fin: '#4ade80', ba: '#a855f7', shop: '#f472b6', ind: '#fb923c',
};

function _key(type, color) { return `${type}|${color}`; }

function _seatColor(seat) { return (PLAYER_SLOTS[seat] || PLAYER_SLOTS[0]).color; }

// Render every queued portrait in one idle slot. Grouped by colour because the
// renderer paints a whole list of characters in one colour per context.
function _flush() {
    _queued = false;
    const byColor = new Map();
    _queue.forEach(({ type, color }) => {
        if (!byColor.has(color)) byColor.set(color, []);
        byColor.get(color).push(type);
    });
    _queue.clear();
    byColor.forEach((types, color) => {
        let out = {};
        try { out = renderCharacterPortraits(types, color, 96) || {}; } catch (e) { out = {}; }
        types.forEach(t => {
            const k = _key(t, color);
            _shots.set(k, out[t] || '');
            if (!out[t]) return;
            document.querySelectorAll(`[data-port-key="${k}"]`).forEach(el => _fillPortrait(el, out[t]));
        });
    });
}

function _want(type, color) {
    const k = _key(type, color);
    if (_shots.has(k) || _queue.has(k)) return;
    _queue.set(k, { type, color });
    if (_queued) return;
    _queued = true;
    // After the frame that put the bar up, in idle time where there is any:
    // a throwaway WebGL context is a few ms the opening flyover should not pay.
    const go = () => setTimeout(_flush, 0);
    if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 1500 });
    else setTimeout(go, 250);
}

function _fillPortrait(el, url) {
    if (el.dataset.portShot === url) return;
    el.dataset.portShot = url;
    el.classList.add('has-shot');
    let img = el.querySelector('img');
    if (!img) { img = document.createElement('img'); img.alt = ''; img.decoding = 'async'; el.appendChild(img); }
    img.src = url;
}

/**
 * Point a portrait disc at seat `seat`'s character. Cheap to call on every HUD
 * refresh: it only touches the DOM when the character or seat changed.
 */
export function paintPortrait(el, seat, p) {
    if (!el || !p) return;
    const type  = p.charType || (PLAYER_SLOTS[seat] || {}).charType || 'slime';
    const color = _seatColor(seat);
    const k = _key(type, color);
    el.style.setProperty('--seat', (PLAYER_SLOTS[seat] || PLAYER_SLOTS[0]).hex);
    if (el.dataset.portKey !== k) {
        el.dataset.portKey = k;
        delete el.dataset.portShot;
        el.classList.remove('has-shot');
        el.innerHTML = `<span class="hp-emo">${CHAR_ICONS[type] || (PLAYER_SLOTS[seat] || {}).icon || '🙂'}</span>`;
    }
    const url = _shots.get(k);
    if (url) _fillPortrait(el, url);
    else if (url === undefined) _want(type, color);
}

/** The same disc as markup, for the rival chips that are rebuilt wholesale. */
export function portraitHTML(seat, p) {
    const type  = p.charType || (PLAYER_SLOTS[seat] || {}).charType || 'slime';
    const color = _seatColor(seat);
    const k = _key(type, color);
    const url = _shots.get(k);
    if (url === undefined) _want(type, color);
    const face = url ? `<img alt="" src="${url}">` : `<span class="hp-emo">${CHAR_ICONS[type] || '🙂'}</span>`;
    return `<span class="rc-port${url ? ' has-shot' : ''}" data-port-key="${k}">${face}</span>`;
}

/** The bag as MAX_INV slots: filled ones show the item, empty ones read as room. */
export function invSlotsHTML(inv) {
    let html = '';
    for (let i = 0; i < MAX_INV; i++) {
        const it = inv[i];
        html += it
            ? `<div class="inv-slot" title="${ITEMS[it]?.name || it}">${ITEMS[it]?.icon || '?'}</div>`
            : '<div class="inv-slot inv-empty"></div>';
    }
    // A bag over capacity (mid-swap) still shows everything it holds.
    for (let i = MAX_INV; i < inv.length; i++) {
        const it = inv[i];
        html += `<div class="inv-slot" title="${ITEMS[it]?.name || it}">${ITEMS[it]?.icon || '?'}</div>`;
    }
    return html;
}

/**
 * The bar's progress readout. On the race board it is a slim track filled to
 * where the player is on the run; on a district board the track stands down
 * and the district chip takes that board's colour.
 */
export function paintProgress(bar, dom, p) {
    if (!bar || !p) return;
    const fill = document.getElementById(`p${dom}-prog-fill`);
    if (ActiveMap.isLinear()) {
        const finish = (state.hbd && state.hbd.finish) || 99;
        const pos = typeof p.pos === 'number' ? p.pos : 0;
        bar.dataset.prog = 'race';
        if (fill) fill.style.width = `${Math.max(0, Math.min(1, pos / finish)) * 100}%`;
        bar.style.removeProperty('--dc');
        return;
    }
    bar.dataset.prog = 'district';
    if (fill) fill.style.width = '0%';
    let key = 'ring';
    try { key = (ActiveMap.graph()[p.pos] || {}).district || 'ring'; } catch (e) {}
    bar.style.setProperty('--dc', DISTRICT_TINT[key] || '#fbbf24');
}

/**
 * The bounties, folded into one chip. The three pills it replaces stacked
 * under the round counter and covered a strip of the board, each one cut off
 * mid-sentence; the full read already lives in the bounty panel the chip opens.
 */
export function bountyChipHTML(contracts, pid) {
    const live  = contracts.filter(c => !c.done);
    const n     = live.length || contracts.length;
    const top   = (live.length ? live : contracts).reduce((s, c) => s + (c.reward || 0), 0);
    const close = live.some(c => {
        const need = Math.max(1, c.param || 1);
        const got  = (c._prog && c._prog[pid]) || 0;
        return need > 1 && got >= need - 1;
    });
    return `<button type="button" class="bounty-chip bfont${close ? ' bc-close' : ''}" ` +
           `aria-label="${n} bounties, up to ${top} coins. Open the bounty list.">` +
           `<span class="bc-ic">🎯</span><span class="bc-n">${n}</span>` +
           `<span class="bc-tx">${n === 1 ? 'BOUNTY' : 'BOUNTIES'}</span>` +
           `<span class="bc-sep">·</span><span class="bc-up">UP TO</span>` +
           `<span class="bc-rw">+${top}</span>${close ? '<span class="bc-dot" aria-hidden="true"></span>' : ''}</button>`;
}

/**
 * The round pill's markup. The words are exactly the plain text the probes
 * and the turn banner agree on — only wrapped, so the numbers can be drawn
 * larger than the label. `main` is "ROUND 3/12" (or "FINAL ROUND 12/12"),
 * `tail` is what follows it (" · 5 LEFT", "  ·  🏁 Crown +50") or ''.
 */
export function roundPillHTML(main, tail) {
    const m = /^(.*?ROUND )(.+)$/.exec(main);
    const head = m ? `<span class="rc-lbl">${m[1]}</span><b class="rc-num">${m[2]}</b>` : `<b class="rc-num">${main}</b>`;
    return head + (tail ? `<span class="rc-tail">${tail}</span>` : '');
}
