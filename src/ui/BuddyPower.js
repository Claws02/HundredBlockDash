// ============================================================
// BUDDY POWER — a callout every time a buddy actually pays out
// ============================================================
// A buddy's power used to be silent, or one toast line among the round's
// others. "🌮 Vendor +2" over the token, the moment the coin space pays, is
// what makes a buddy feel like it is doing something for you (Caleb, Dec 21:
// "optimize this to make people want buddies").
//
// Raised through Fx 'buddyPower' { seat, type, kind, amount?, left? } — data a
// phone that joined can draw on its own — so every phone sees it. The words are
// built here from that data, never sent.
//
// Cost: a handful of pooled DOM labels, positioned over the token each frame
// only while one is showing (≤ 1.8 s), then the loop stops. No per-frame
// allocation beyond the projection the renderer already does. Reduce motion:
// the label fades in place instead of rising.
//
// `log` keeps the last few callouts for qa/buddyreveal.js.
// ============================================================

import { state } from '../core/GameState.js';
import { ALLIES } from '../config/GameConfig.js';
import { worldToScreen, getPos } from '../engine/Renderer.js';

const LIFE_MS = 1800;
const CSS = `
.bp-callout {
    position: fixed; left: 0; top: 0; z-index: 190; pointer-events: none;
    display: flex; align-items: center; gap: 6px; white-space: nowrap;
    padding: 5px 12px 5px 8px; border-radius: 16px;
    background: rgba(28,18,2,.92); border: 2px solid var(--bp-c, #fbbf24);
    box-shadow: 0 6px 18px rgba(0,0,0,.45), 0 0 18px -4px var(--bp-c, #fbbf24);
    font-family: 'Nunito', system-ui, sans-serif; font-weight: 900;
    font-size: calc(16px * var(--ts, 1)); color: #fff; line-height: 1.1;
    will-change: transform, opacity; opacity: 0;
}
.bp-callout .bp-ic { font-size: calc(20px * var(--ts, 1)); line-height: 1; }
.bp-callout .bp-amt { color: var(--bp-c, #fbbf24); }
.bp-callout .bp-sub { font-weight: 800; font-size: calc(12px * var(--ts, 1)); color: rgba(255,255,255,.7); }
`;

/** The last callouts shown, newest last: { seat, type, kind, text, at }. */
export const log = [];
if (typeof window !== 'undefined') window.__buddyPower = log;

const _pool = [];
const _live = [];
let _css = false, _raf = 0;

function _reduceMotion() {
    return typeof document !== 'undefined' && document.body && document.body.classList.contains('reduce-motion');
}

/** The words for a callout, from its data. */
export function words(a) {
    const b = ALLIES[a.type] || {};
    const short = (b.name || 'Buddy').replace(/^The /, '').replace(/^Street /, '');
    switch (a.kind) {
        case 'coins':   return { main: `${short} +${a.amount}`, sub: '' };
        case 'interest':return { main: `${short} +${a.amount}`, sub: 'interest' };
        case 'blocked': return { main: `${short} blocked`, sub: `${a.left} left` };
        case 'double':  return { main: `${short} ×2 bounty`, sub: a.amount ? `+${a.amount}` : '' };
        case 'ride':    return { main: `${short} ride`, sub: 'to a junction' };
        default:        return { main: short, sub: '' };
    }
}

/**
 * Show a callout over seat `a.seat`'s token. Plays locally; Fx mirrors it.
 */
export function show(a) {
    const p = state.players[a.seat];
    const b = ALLIES[a.type];
    if (!p || !b || typeof document === 'undefined') return;
    const w = words(a);
    const text = `${b.icon} ${w.main}${w.sub ? ' · ' + w.sub : ''}`;
    log.push({ seat: a.seat, type: a.type, kind: a.kind, text, at: Date.now() });
    while (log.length > 20) log.shift();

    if (!_css) {
        _css = true;
        const st = document.createElement('style');
        st.id = 'buddy-power-css';
        st.textContent = CSS;
        document.head.appendChild(st);
    }
    const el = _pool.pop() || document.createElement('div');
    el.className = 'bp-callout';
    el.style.setProperty('--bp-c', typeof p.hex === 'string' ? p.hex : '#fbbf24');
    el.innerHTML = `<span class="bp-ic">${b.icon}</span><span><span class="bp-amt">${w.main}</span>${w.sub ? ` <span class="bp-sub">${w.sub}</span>` : ''}</span>`;
    if (!el.parentNode) document.body.appendChild(el);
    // Several at once (a round end with two Bankers) stack instead of overlapping.
    const stack = _live.filter(l => l.seat === a.seat).length;
    _live.push({ el, seat: a.seat, t0: performance.now(), stack });
    if (!_raf) _raf = requestAnimationFrame(_tick);
}

function _anchor(seat) {
    const p = state.players[seat];
    if (!p) return null;
    const v = p.mesh ? p.mesh.position.clone() : (p.pos ? getPos(p.pos) : null);
    if (!v) return null;
    v.y += 3.4;
    const s = worldToScreen(v);
    const W = window.innerWidth || 390, H = window.innerHeight || 800;
    // Off screen (a round end with the camera elsewhere): park it high in the
    // middle, where the round's news goes, rather than losing it.
    if (!s || s.x < 30 || s.x > W - 30 || s.y < 60 || s.y > H - 60) return { x: W / 2, y: H * 0.3 + seat * 34 };
    return s;
}

function _tick(now) {
    _raf = 0;
    const calm = _reduceMotion();
    for (let i = _live.length - 1; i >= 0; i--) {
        const l = _live[i];
        const k = (now - l.t0) / LIFE_MS;
        if (k >= 1) {
            l.el.style.opacity = '0';
            if (l.el.parentNode) l.el.parentNode.removeChild(l.el);
            _pool.push(l.el);
            _live.splice(i, 1);
            continue;
        }
        const at = _anchor(l.seat);
        if (!at) continue;
        const rise = calm ? 0 : Math.min(1, k * 1.6) * 34;
        const pop = calm ? 1 : (k < 0.12 ? 0.7 + k / 0.12 * 0.3 : 1);
        const op = k < 0.1 ? k / 0.1 : (k > 0.75 ? (1 - k) / 0.25 : 1);
        l.el.style.opacity = op.toFixed(3);
        l.el.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y - rise - l.stack * 36)}px) translate(-50%, -100%) scale(${pop.toFixed(3)})`;
    }
    if (_live.length) _raf = requestAnimationFrame(_tick);
}

/** How many callouts are on screen now (for probes). */
export function liveCount() { return _live.length; }
