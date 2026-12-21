// Stand-ins for everything the turn engine touches that is not the turn
// engine: renderer, physics, UI, modals, audio, minigames. Generic by default
// (every export exists and accepts anything); specific where the engine reads
// a return value or waits on a callback.
export const log = { calls: [], messages: [], callbacks: 0 };
export const hooks = {};          // test driver plugs in here (e.g. onMessage)
let rng = Math.random;
export function setRng(f) { rng = f; }

// ---------- a value that tolerates any use ----------
const ANY = new Proxy(function () {}, {
    get(t, k) {
        if (k === Symbol.toPrimitive) return () => 0;
        if (k === 'then') return undefined;
        if (k === 'length') return 0;
        if (k === Symbol.iterator) return function* () {};
        return ANY;
    },
    set() { return true; },
    apply() { return ANY; },
    construct() { return ANY; },
});
export { ANY };

// ---------- minimal THREE ----------
class V3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new V3(this.x, this.y, this.z); }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
    lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
    length() { return Math.sqrt(this.lengthSq()); }
    normalize() { const l = this.length() || 1; return this.multiplyScalar(1 / l); }
    distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
    crossVectors(a, b) { return this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
    lerp(v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; }
}
globalThis.THREE = new Proxy({ Vector3: V3 }, { get: (t, k) => (k in t ? t[k] : ANY) });
globalThis.CANNON = ANY;

// ---------- minimal DOM ----------
function el(id) {
    const e = {
        id, style: {}, dataset: {}, children: [], textContent: '', innerHTML: '', value: '',
        classList: { _s: new Set(), add(...c) { c.forEach(x => this._s.add(x)); }, remove(...c) { c.forEach(x => this._s.delete(x)); },
                     contains(c) { return this._s.has(c); }, toggle(c, f) { const on = f ?? !this._s.has(c); on ? this._s.add(c) : this._s.delete(c); return on; } },
        addEventListener() {}, removeEventListener() {}, appendChild(c) { return c; }, removeChild() {}, remove() {},
        setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
        querySelector: () => el(), querySelectorAll: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
        focus() {}, blur() {}, offsetParent: null,
    };
    return e;
}
const byId = new Map();
globalThis.document = {
    getElementById: id => { if (!byId.has(id)) byId.set(id, el(id)); return byId.get(id); },
    createElement: () => el(), querySelector: () => el(), querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}, body: el('body'), documentElement: el('html'), hidden: false,
};
const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
                            removeItem: k => store.delete(k), clear: () => store.clear() };
globalThis.window = globalThis;
globalThis.innerWidth = 412; globalThis.innerHeight = 892;
globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
if (!globalThis.navigator) globalThis.navigator = {};
globalThis.Node = class Node {}; globalThis.HTMLElement = class HTMLElement {};

// ---------- specific behaviour ----------
const LATER = 250;   // virtual ms before an animation callback fires
const later = (fn, ms = LATER) => setTimeout(fn, ms);
let state = null;
export function bindState(s) { state = s; }

const specific = {
    'src/engine/Physics.js': {
        onSettle(mode, cb) {
            const n = mode === 'cursed_forced' ? 1 : 1 + Math.floor(rng() * 6);
            const tok = (specific._settleTok = (specific._settleTok || 0) + 1);
            later(() => { if (specific._settleTok === tok && specific._settleArmed) cb(n); }, 1200);
            specific._settleArmed = true;
        },
        clearDice() { specific._settleArmed = false; },
        spawnDie: () => ({ body: { position: new V3(), velocity: new V3(), angularVelocity: new V3() }, mesh: ANY }),
        // The gate reads its five dice back face by face. Left generic, every
        // gate roll totals 0 and nobody ever gets past a gate; a driver that
        // needs whole matches (qa/shopbalance.mjs) sets hooks.gateDice.
        // turnsim.mjs leaves it off: with real gate rolls it finds a known
        // turn-order fault at the Dash gate (see docs/LOG.md, 2026-12-17).
        getActiveDice: () => hooks.gateDice ? [0, 1, 2, 3, 4].map(() => ({ body: { position: new V3(), velocity: new V3(), angularVelocity: new V3() }, mesh: ANY })) : ANY,
        readTopFace: () => hooks.gateDice ? 1 + Math.floor(rng() * 6) : ANY,
    },
    'src/engine/Renderer.js': {
        init() { state.players.forEach(p => { p.mesh = { position: new V3(), visible: true, scale: new V3(1, 1, 1), rotation: new V3() }; }); },
        getCamera: () => ({ position: new V3(0, 30, 30) }),
        getDiceGroup: () => ({ add() {}, remove() {} }),
    },
    'src/claw-core/config/MinigameLayout.js': {
        SHAPES: { SPLIT: 'split', SOLO: 'solo' },
        frameFor: () => ({ ok: false }),
    },
    'src/claw-core/minigames/MinigameManager.js': {
        _seats: [],
        roster() { return this._seats.slice(); },
        placeCoins: scores => scores.map(() => 0),
        trigger(onComplete, seats) {
            const self = specific['src/claw-core/minigames/MinigameManager.js'];
            self._seats = (seats || state.players.map((_, i) => i)).slice();
            state.mgActive = true;
            state.gameState = 'MINIGAME';
            log.calls.push(['minigame', self._seats.slice()]);
            later(() => {
                const w = self._seats[Math.floor(rng() * self._seats.length)];
                state.mgActive = false;
                state.cameraState = 'FLYOVER';
                state.gameState = 'MINIGAME_ACK';
                state.lastMinigameWinner = w;
                log.calls.push(['minigameWinner', w]);
                // The real manager pays the place ladder; the stub pays nothing
                // unless a driver asks (qa/shopbalance.mjs measures income).
                hooks.onMinigameWinner && hooks.onMinigameWinner(w, self._seats.slice());
                onComplete(w);
            }, 5000);
            return true;
        },
    },
    'src/ui/ModalManager.js': {
        showMessage(title, msg, icon, opts) {
            state.msgModalResolving = false;   // as the real one does
            log.messages.push({ title, msg, opts, t: performance.now(), gs: state.gameState, active: state.activePlayer });
            hooks.onMessage && hooks.onMessage(title, msg, opts);
        },
    },
};

// Engine-side modules whose callbacks are animations: fire them a moment later.
const AUTO_CB = /src\/(engine|claw-core\/engine)\//;
// UI functions that take a continuation the player would normally tap through.
const UI_CB_FN = /^(show(HbdStory|CityBriefing|BuddyReport|.*Then)|play|run|animate|start|after|fade|reveal|celebrate|announce|when)/;

export function makeStub(rel) {
    const spec = specific[rel] || {};
    return new Proxy({}, {
        get(_, name) {
            if (typeof name !== 'string') return undefined;
            if (name in spec) return typeof spec[name] === 'function' ? spec[name].bind(spec) : spec[name];
            if (name === 'default') return ANY;
            return function stub(...args) {
                const fns = args.filter(a => typeof a === 'function');
                if (fns.length && (AUTO_CB.test(rel) || UI_CB_FN.test(name))) {
                    log.callbacks++;
                    const f = fns[fns.length - 1];
                    later(() => f());
                }
                if (hooks.onCall) hooks.onCall(rel, name, args);
                return ANY;
            };
        },
    });
}
