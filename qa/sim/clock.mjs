// Virtual clock. Replaces setTimeout / setInterval / requestAnimationFrame /
// performance.now so a whole match runs in milliseconds of real time and every
// run is reproducible from its seed.
let now = 0, seq = 0;
const timers = new Map();   // id -> { due, fn, every }

export function install() {
    globalThis.setTimeout = (fn, ms = 0, ...a) => _add(() => fn(...a), ms, 0);
    globalThis.setInterval = (fn, ms = 0, ...a) => _add(() => fn(...a), ms, Math.max(1, ms));
    globalThis.clearTimeout = globalThis.clearInterval = id => { timers.delete(id); };
    globalThis.requestAnimationFrame = fn => _add(() => fn(now), 16, 0);
    globalThis.cancelAnimationFrame = id => { timers.delete(id); };
    const perf = { now: () => now };
    Object.defineProperty(globalThis, 'performance', { value: perf, configurable: true, writable: true });
    Date.now = () => 1_700_000_000_000 + now;
}
function _add(fn, ms, every) {
    const id = ++seq;
    timers.set(id, { due: now + Math.max(0, +ms || 0), fn, every, seq: id });
    return id;
}
export function time() { return now; }
export function pending() { return timers.size; }
// Fire the earliest timer. Returns false when nothing is scheduled.
export function step() {
    let best = null, bestId = 0;
    for (const [id, t] of timers) {
        if (!best || t.due < best.due || (t.due === best.due && t.seq < best.seq)) { best = t; bestId = id; }
    }
    if (!best) return false;
    now = Math.max(now, best.due);
    if (best.every) { best.due = now + best.every; best.seq = ++seq; } else timers.delete(bestId);
    best.fn();
    return true;
}
export function reset() { timers.clear(); now = 0; seq = 0; }
