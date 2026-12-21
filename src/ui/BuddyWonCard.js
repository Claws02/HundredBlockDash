// ============================================================
// BUDDY WON — the card that says what you just won
// ============================================================
// Caleb (Dec 21): "after a buddy is won, show their 3d model with a screen that
// tells you what exactly the buddy does." A buddy used to arrive as one toast
// line ("Ana gained 🌮 Street Vendor!") and a gold figure trotting beside the
// token, and nobody could say what it did without opening the rules.
//
// The card: the buddy's own figure turning on a little stage, its name, one
// plain sentence of what it does with the real numbers, an example, how long it
// stays, and whose it is now in that player's colour.
//
// Who closes it: a human winner taps; a bot winner's card holds for a readable
// beat and moves on by itself. A buddy taken by passing its holder shows the
// same card, smaller, headed STOLEN, for a shorter beat (the walk has steps
// still owed); a person can tap it away sooner.
//
// Online: raised and lowered through Fx 'buddyWon' (seat + buddy type only), so
// every phone shows it. The tap is the `buddyWonAck` command, which any seat may
// send (NetSync ANY_SEAT), like the buddy report's GOT IT.
//
// Cost: the figure is drawn by its OWN small WebGL canvas (the board's context
// can't draw into a DOM card), pixel ratio ≤ 1.5, at most 30 frames a second,
// and only while the card is up. Reduce motion or Battery saver: one still
// frame. On close the figure's geometry and materials are disposed and the
// context is thrown away (forceContextLoss), the same way HomeHero does it.
// No WebGL: the card shows the big emoji instead and says the same things.
//
// window.__buddyWon is read by qa/buddyreveal.js.
// ============================================================

import { state } from '../core/GameState.js';
import { ALLIES, ALLY_TURNS } from '../config/GameConfig.js';
import { createCharacterMesh } from '../claw-core/engine/CharacterModels.js';
import * as Settings from '../core/Settings.js';
import * as Director from '../core/Director.js';
import * as Commands from '../core/Commands.js';

const FPS = 30;
const MAX_RATIO = 1.5;
/** How long a bot winner's card holds before it moves on by itself. */
export const BOT_HOLD_MS = 3500;
/** ...and the smaller STOLEN card. */
export const STEAL_BOT_HOLD_MS = 2600;

const CSS = `
/* Above the toast rail (300): the minigame's result line lands in the same
   beat and sat across the card's header, hiding whose buddy it is. The pause
   menu and the win screen stay above this. */
#buddy-won {
    position: fixed; inset: 0; z-index: 310; display: none;
    align-items: center; justify-content: center;
    background: radial-gradient(ellipse at 50% 40%, rgba(40,26,2,.55), rgba(6,8,18,.86));
    font-family: 'Nunito', system-ui, sans-serif;
}
#buddy-won .bw-card {
    position: relative; width: min(88vw, 360px); max-height: 92vh; overflow: hidden;
    background: linear-gradient(170deg, #2a1c04 0%, #15100a 55%, #0d0f1a 100%);
    border: 2.5px solid var(--bw-c, #fbbf24); border-radius: 22px; padding: 14px 18px 16px;
    box-shadow: 0 18px 44px rgba(0,0,0,.6), 0 0 40px -6px var(--bw-c, #fbbf24);
    color: #fff; text-align: center; animation: bwIn .38s cubic-bezier(.2,1.3,.4,1);
}
#buddy-won .bw-tag {
    font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; letter-spacing: 2.5px;
    font-size: calc(17px * var(--ts, 1)); color: #fbbf24;
}
#buddy-won .bw-who {
    display: inline-flex; align-items: center; gap: 7px; margin-top: 2px;
    font-weight: 900; font-size: calc(15px * var(--ts, 1)); color: var(--bw-c, #fbbf24);
}
#buddy-won .bw-dot { width: 11px; height: 11px; border-radius: 50%; background: var(--bw-c, #fbbf24); box-shadow: 0 0 8px var(--bw-c, #fbbf24); }
#buddy-won .bw-stage { position: relative; height: 190px; margin: 4px auto 0; width: 100%; }
#buddy-won .bw-stage canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
#buddy-won .bw-floor {
    position: absolute; left: 50%; bottom: 10px; width: 150px; height: 26px; transform: translateX(-50%);
    border-radius: 50%; background: radial-gradient(ellipse, rgba(251,191,36,.55), rgba(251,191,36,0) 70%);
}
#buddy-won .bw-fallback { position: absolute; inset: 0; display: none; align-items: center; justify-content: center; font-size: 96px; }
#buddy-won.no-gl .bw-fallback { display: flex; }
#buddy-won .bw-name {
    font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; letter-spacing: 1.5px;
    font-size: calc(32px * var(--ts, 1)); line-height: 1.05; margin-top: 2px;
}
#buddy-won .bw-does {
    margin: 8px 0 4px; font-weight: 900; font-size: calc(17px * var(--ts, 1)); line-height: 1.3; color: #fde68a;
}
#buddy-won .bw-eg { font-weight: 700; font-size: calc(14px * var(--ts, 1)); line-height: 1.3; color: rgba(255,255,255,.72); }
#buddy-won .bw-stay {
    display: inline-block; margin: 10px 0 12px; padding: 5px 12px; border-radius: 12px;
    background: rgba(251,191,36,.14); border: 1px solid rgba(251,191,36,.45);
    font-weight: 900; font-size: calc(14px * var(--ts, 1)); color: #fbbf24;
}
#buddy-won .bw-btn { width: 100%; }
#buddy-won .bw-auto { height: 5px; border-radius: 3px; background: rgba(255,255,255,.12); overflow: hidden; display: none; }
#buddy-won .bw-auto i { display: block; height: 100%; width: 100%; background: var(--bw-c, #fbbf24); transform-origin: left; }
#buddy-won.bot .bw-btn { display: none; }
#buddy-won.auto .bw-auto { display: block; }
#buddy-won.auto:not(.bot) .bw-auto { margin-top: 8px; }
#buddy-won.auto .bw-auto i { animation: bwBar var(--bw-ms, 3500ms) linear forwards; }
#buddy-won.small .bw-card { width: min(80vw, 300px); padding: 10px 14px 12px; }
#buddy-won.small .bw-stage { height: 120px; }
#buddy-won.small .bw-fallback { font-size: 64px; }
#buddy-won.small .bw-name { font-size: calc(26px * var(--ts, 1)); }
#buddy-won.small .bw-eg { display: none; }
#buddy-won.small .bw-stay { margin: 6px 0 10px; }
@keyframes bwIn { from { opacity: 0; transform: scale(.82) translateY(16px); } to { opacity: 1; transform: none; } }
@keyframes bwBar { from { transform: scaleX(1); } to { transform: scaleX(0); } }
body.reduce-motion #buddy-won .bw-card { animation: none; }
body.reduce-motion #buddy-won.auto .bw-auto i { animation: none; }
.tabletop-p2-turn #buddy-won .bw-card { transform: rotate(180deg); }
`;

// What the probe reads.
const stats = { shown: 0, closed: 0, mode: 'off', frames: 0, contexts: 0, error: null, open: false };
if (typeof window !== 'undefined') window.__buddyWon = stats;

let _el = null, _canvas = null;
let _gl = null, _scene = null, _cam = null, _fig = null, _floor = null;
let _raf = 0, _last = 0, _t = 0;
let _timer = null;
let _onDone = null;

function _calm() {
    try { return !!Settings.get('batterySaver') || !!Settings.get('reduceMotion'); } catch (e) { return false; }
}

function _ensureDom() {
    if (_el) return _el;
    const st = document.createElement('style');
    st.id = 'buddy-won-css';
    st.textContent = CSS;
    document.head.appendChild(st);
    _el = document.createElement('div');
    _el.id = 'buddy-won';
    _el.setAttribute('role', 'dialog');
    _el.setAttribute('aria-live', 'assertive');
    _el.innerHTML = `
        <div class="bw-card" id="bw-card">
            <div class="bw-tag" id="bw-tag">BUDDY WON</div>
            <div class="bw-who"><span class="bw-dot"></span><span id="bw-who"></span></div>
            <div class="bw-stage"><div class="bw-floor"></div><canvas id="bw-canvas"></canvas><div class="bw-fallback" id="bw-fallback"></div></div>
            <div class="bw-name" id="bw-name"></div>
            <div class="bw-does" id="bw-does"></div>
            <div class="bw-eg" id="bw-eg"></div>
            <div class="bw-stay" id="bw-stay"></div>
            <button class="btn-close primary bfont bw-btn" id="btn-buddy-won">NICE!</button>
            <div class="bw-auto"><i></i></div>
        </div>`;
    document.body.appendChild(_el);
    _canvas = _el.querySelector('#bw-canvas');
    // A tap anywhere on a HUMAN winner's card takes it down (the button is the
    // obvious target, the rest is forgiveness). A bot's card is not tappable:
    // it is already on its way.
    _el.addEventListener('click', () => {
        if (_el.classList.contains('bot')) return;
        // Down here at once; the command tells the host (and so every phone).
        _hide();
        Commands.run('buddyWonAck');
    });
    return _el;
}

/** "Stays with you for 5 of your turns." */
export function stayLine(turns = ALLY_TURNS, stolen = false) {
    const n = Math.max(1, turns | 0);
    if (stolen) return `Stays with you for the ${n} turn${n === 1 ? '' : 's'} it had left.`;
    return `Stays with you for ${n} of your turns.`;
}

/**
 * Raise the card. `a` is data only: { seat, type, stolen?, from?, turns? }.
 * `onDone` runs once, when the card comes down (tap, the bot's timer, or the
 * host saying so).
 */
export function show(a, onDone) {
    const b = ALLIES[a && a.type];
    const p = a && state.players[a.seat];
    if (!b || !p) { if (onDone) onDone(); return; }
    _ensureDom();
    _finish(false);                 // one card at a time; a stale one is dropped
    _onDone = onDone || null;

    const colour = _cssColour(p);
    _el.style.setProperty('--bw-c', colour);
    const stolen = !!a.stolen;
    const from = typeof a.from === 'number' ? state.players[a.from] : null;
    const set = (id, t) => { const n = _el.querySelector('#' + id); if (n) n.textContent = t; };
    set('bw-tag', stolen ? 'BUDDY STOLEN' : 'BUDDY WON');
    set('bw-who', stolen && from ? `${p.name} took ${from.name}'s buddy` : `${p.name}'s new buddy`);
    set('bw-name', `${b.icon} ${(b.name || 'Buddy').toUpperCase()}`);
    set('bw-does', b.desc || '');
    set('bw-eg', b.example || '');
    set('bw-stay', stayLine(a.turns || ALLY_TURNS, stolen));
    set('bw-fallback', b.icon || '🤝');
    set('btn-buddy-won', stolen ? 'GOT IT' : 'NICE!');

    // A bot's card moves on by itself. So does the smaller STOLEN card for
    // anybody: it interrupts a walk that still has steps owed, so it holds for
    // a readable beat and lets the move carry on (a person can tap it away
    // sooner). A WON card for a person waits for the tap.
    const bot = !!p.isBot;
    const auto = bot || stolen;
    const ms = stolen ? STEAL_BOT_HOLD_MS : BOT_HOLD_MS;
    _el.classList.toggle('bot', bot);
    _el.classList.toggle('auto', auto);
    _el.classList.toggle('small', stolen);
    _el.style.setProperty('--bw-ms', ms + 'ms');
    const bar = _el.querySelector('.bw-auto i');
    if (bar) { bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = ''; }
    _el.style.display = 'flex';
    stats.shown++; stats.open = true; stats.bot = bot; stats.type = a.type; stats.seat = a.seat;
    stats.shownAt = performance.now();

    _stage(a.type);

    // A bot winner: a readable beat, then on. Pause-aware on the host (the
    // Director's clock stops with the pause menu); a phone that joined just
    // runs its own copy and is also told by the host when it closes.
    if (auto) _timer = Director.wait(ms, () => { _timer = null; ack(); });
}

// The tap, as a command: any seat may press it (NetSync ANY_SEAT), and the
// host's copy runs the continuation.
Commands.define({
    buddyWonAck: () => ack(),
});

/**
 * Probe hook: draw one frame and count the figure's pixels straight out of the
 * stage's own context (a WebGL canvas reads back blank once composited).
 */
stats.sample = () => {
    if (!_gl || !_scene) return { pixels: 0, total: 0, mode: stats.mode };
    _render();
    const ctx = _gl.getContext();
    const w = ctx.drawingBufferWidth, h = ctx.drawingBufferHeight;
    const buf = new Uint8Array(w * h * 4);
    ctx.readPixels(0, 0, w, h, ctx.RGBA, ctx.UNSIGNED_BYTE, buf);
    let n = 0;
    for (let i = 3; i < buf.length; i += 4) if (buf[i] > 16) n++;
    return { pixels: n, total: w * h, mode: stats.mode };
};

/** The card is up. */
export function isOpen() { return !!stats.open; }

/** Take the card down and run its continuation (the host's `buddyWonAck`). */
export function ack() { _finish(true); }

/** Take it down without running anything (a phone told by the host). */
export function hideNow() { _finish(false); }

function _hide() {
    if (_el) _el.style.display = 'none';
    _teardown();
    if (stats.open) { stats.closed++; stats.heldMs = Math.round(performance.now() - stats.shownAt); }
    stats.open = false;
}

function _finish(run) {
    if (_timer !== null) { Director.cancel(_timer); _timer = null; }
    _hide();
    const cb = _onDone; _onDone = null;
    if (run && cb) cb();
}

function _cssColour(p) {
    if (typeof p.hex === 'string') return p.hex;
    if (typeof p.color === 'number') return '#' + p.color.toString(16).padStart(6, '0');
    if (typeof p.color === 'string') return p.color;
    return '#fbbf24';
}

// ---- the little stage ----

function _stage(type) {
    _el.classList.remove('no-gl');
    try {
        _scene = new THREE.Scene();
        _cam = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
        _scene.add(new THREE.HemisphereLight(0xfff4dd, 0x3a2a10, 1.0));
        const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(3, 6, 5); _scene.add(key);
        const rim = new THREE.DirectionalLight(0xffc35a, 0.7); rim.position.set(-4, 3, -5); _scene.add(rim);
        // The same figure the board draws beside its holder, in the same gold.
        _fig = createCharacterMesh(type, 0xffd700);
        _scene.add(_fig);
        _floor = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.35, 0.16, 32),
            new THREE.MeshStandardMaterial({ color: 0x3b2a0c, roughness: 0.6, metalness: 0.2,
                                             emissive: 0x7a5410, emissiveIntensity: 0.35 }));
        _floor.position.y = -0.08;
        _scene.add(_floor);
        // Frame the figure whatever its size: the board scales them by 0.55,
        // here they stand at full size and the camera backs off to fit.
        const box = new THREE.Box3().setFromObject(_fig);
        const size = box.getSize(new THREE.Vector3());
        const h = Math.max(size.y, 0.5), mid = box.min.y + h * 0.5;
        const dist = (h * 0.62) / Math.tan((_cam.fov * Math.PI / 180) / 2) + size.z * 0.5;
        _cam.position.set(0, mid + h * 0.22, dist);
        _cam.lookAt(0, mid - h * 0.04, 0);

        _gl = new THREE.WebGLRenderer({ canvas: _canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
        _gl.setClearColor(0x000000, 0);
        _gl.outputEncoding = THREE.sRGBEncoding;
        _gl.toneMapping = THREE.ACESFilmicToneMapping;
        _gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_RATIO));
        stats.contexts++;
        stats.error = null;
        const r = _canvas.getBoundingClientRect();
        const w = Math.max(60, Math.round(r.width || 300)), hh = Math.max(60, Math.round(r.height || 190));
        _gl.setSize(w, hh, false);
        _cam.aspect = w / hh; _cam.updateProjectionMatrix();
    } catch (e) {
        stats.error = String(e && e.message || e);
        console.warn('[BuddyWonCard] no live figure:', e);
        _teardown();
        _el.classList.add('no-gl');
        stats.mode = 'emoji';
        return;
    }
    _t = -0.45;                      // just off the front; it turns to face you first
    if (_calm()) { _pose(_t); _render(); stats.mode = 'still'; return; }
    stats.mode = 'live';
    _last = 0;
    _raf = requestAnimationFrame(_frame);
}

function _pose(t) {
    if (!_fig) return;
    _fig.rotation.y = t;
    _fig.position.y = Math.abs(Math.sin(t * 2.2)) * 0.06;     // a small idle bounce
}

function _render() {
    if (!_gl) return;
    _gl.render(_scene, _cam);
    stats.frames++;
}

function _frame(now) {
    _raf = requestAnimationFrame(_frame);
    if (_last && now - _last < 1000 / FPS - 2) return;
    const dt = _last ? Math.min(0.1, (now - _last) / 1000) : 0;
    _last = now;
    _t += dt * 0.5;                  // one turn every ~12 s: slow enough to look at
    _pose(_t);
    _render();
}

function _teardown() {
    if (_raf) cancelAnimationFrame(_raf);
    _raf = 0;
    if (_scene) {
        _scene.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
        });
    }
    _scene = null; _fig = null; _floor = null; _cam = null;
    if (_gl) {
        try { _gl.forceContextLoss(); } catch (e) {}
        try { _gl.dispose(); } catch (e) {}
        _gl = null;
        // A canvas keeps its lost context for life; the next card needs a new one.
        if (_canvas) {
            const fresh = _canvas.cloneNode(false);
            _canvas.replaceWith(fresh);
            _canvas = fresh;
        }
    }
    if (stats.mode === 'live' || stats.mode === 'still') stats.mode = 'off';
}
