// Just enough of a browser for the shared code's tests to run in plain Node: storage, an address, a page, a clock.
import { registerHooks } from 'node:module';
/** src/site.js for a test: `over` replaces whole fields. Returns the object the shared code will see. */
export function site(over = {}) {
    globalThis.__SITE = { game: 'test-game', name: 'Test Game', save: 'test.', home: 'https://new.example/test/', old: ['https://old.example/test/'], art: '', on: { links: true, share: true, counts: true, move: true, pass: true, ads: true }, counts: 'https://count.example', pass: { url: 'https://pass.example', price: '$4.99', key: null, paddle: { env: 'sandbox', token: '', price: '' } }, ...over }; return globalThis.__SITE;
}
registerHooks({ resolve: (s, c, next) => (s === '../site.js' ? { url: 'data:text/javascript,export const SITE = globalThis.__SITE;', shortCircuit: true } : next(s, c)) });
export class Store { constructor(o = {}, room = Infinity) { this.m = new Map(Object.entries(o)); this.room = room; } get length() { return this.m.size; } key(i) { return [...this.m.keys()][i] ?? null; } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { if ([...this.m].reduce((n, [a, b]) => n + (a === k ? 0 : a.length + b.length), 0) + k.length + String(v).length > this.room) throw new Error('QuotaExceededError'); this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } clear() { this.m.clear(); } }
/** Put the page at an address. */
export function page(href, { referrer = '', store = new Store() } = {}) {
    const u = new URL(href), heard = {}; const loc = { get href() { return u.href; }, get origin() { return u.origin; }, get protocol() { return u.protocol; }, get hostname() { return u.hostname; }, get host() { return u.host; }, get pathname() { return u.pathname; }, get search() { return u.search; }, get hash() { return u.hash; }, went: null, replace(x) { this.went = x; } };
    const set = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    set('location', loc); set('localStorage', store); set('sessionStorage', new Store()); set('history', { replaceState: (a, b, to) => { const n = new URL(to, u); u.search = n.search; u.hash = n.hash; } });
    set('document', { referrer, hidden: false, addEventListener: (k, f) => (heard[k] ||= []).push(f) }); set('addEventListener', (k, f) => (heard[k] ||= []).push(f));
    set('navigator', { userActivation: undefined }); set('Capacitor', undefined); set('doNotTrack', undefined);
    return { loc, store, fire: (k, e = {}) => (heard[k] || []).forEach(f => f(e)), leave() { globalThis.document.hidden = true; this.fire('visibilitychange'); this.fire('pagehide'); globalThis.document.hidden = false; } };
}
let bad = 0, n = 0; export const ok = (v, what) => { n++; if (!v) bad++; console.log(`${v ? '  ok  ' : '  FAIL'} ${what}`); }; export const done = name => { console.log(bad ? `FAIL ${name}: ${bad} of ${n}` : `ok   ${name}: ${n} checks`); process.exitCode = bad ? 1 : 0; };
export const wait = ms => new Promise(r => setTimeout(r, ms));
