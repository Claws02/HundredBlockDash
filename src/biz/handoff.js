// ============================================================
// HANDOFF: carries saved progress from the game's old address to its new one.
//
// A browser keeps each address's saves apart, so a new address starts empty.
// The old page packs what the game has saved into the link it opens (after the
// #, which browsers never send to a server), and the new page unpacks it, checks
// it, asks, and keeps it. The old copy is never touched.
//
//   leave()     on the old address, with the switch on: offers the way to the new one
//   arrive()    on the new address: takes in what a link brought → 'none' | 'kept' | 'nothing' | 'refused'
//
// What makes it safe:
//   - only a page at one of SITE.old can hand anything over (the browser says where it came from)
//   - only this game's own keys, only sizes and shapes a save can have
//   - a save that is here already stays, unless SITE.newer says the one arriving is later
//   - the player is asked, and the link is wiped from the address bar before anything else
//
// Off (SITE.on.move) until the new address is up. Shared by every CLAW game:
// same file, letter for letter (qa/biz/copies.mjs).
// ============================================================
import { SITE } from '../site.js';
import { at, moved, native } from './address.js';

export const LIMITS = { link: 1500000, all: 4000000, one: 1500000, keys: 400, deep: 40, parts: 300000 };
const OURS = k => k.startsWith(SITE.save) && !k.startsWith(`${SITE.save}biz.`) && /^[\w.:-]{1,120}$/.test(k);
const BAD = new Set(['__proto__', 'constructor', 'prototype']);

// ---- packing ----------------------------------------------------------------------
const _b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const _bytes = s => { const t = atob(s.replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i); return out; };
async function _through(stream, bytes, most) {
    const r = new Blob([bytes]).stream().pipeThrough(stream).getReader(), got = []; let n = 0;
    for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > most) { r.cancel().catch(() => {}); throw new Error('too big'); } got.push(value); }
    const out = new Uint8Array(n); let k = 0; for (const p of got) { out.set(p, k); k += p.length; } return out;
}
/** What this game has saved here. */
export function collect(store = localStorage) { const keys = {}; for (let i = 0; i < store.length; i++) { const k = store.key(i); if (OURS(k)) keys[k] = store.getItem(k); } return keys; }
export async function pack(keys, now = Date.now()) {
    const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, game: SITE.game, at: now, keys }));
    return typeof CompressionStream === 'function' ? `z${_b64(await _through(new CompressionStream('deflate-raw'), bytes, LIMITS.all))}` : `j${_b64(bytes)}`;
}
export async function unpack(text) {
    if (typeof text !== 'string' || text.length > LIMITS.link || !/^[zj][\w-]+$/.test(text)) throw new Error('not a save');
    let bytes = _bytes(text.slice(1)); if (text[0] === 'z') bytes = await _through(new DecompressionStream('deflate-raw'), bytes, LIMITS.all);
    const p = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!p || p.v !== 1 || p.game !== SITE.game || !p.keys || typeof p.keys !== 'object' || Array.isArray(p.keys)) throw new Error('not this game’s save');
    return p;
}

// ---- checking ---------------------------------------------------------------------
/** Could the game have written this? Plain data, not too deep, nothing in it that could act as markup. */
export function sound(value) {
    if (typeof value !== 'string' || value.length > LIMITS.one) return false;
    let v; try { v = JSON.parse(value); } catch (e) { return value.length <= 200 && !/[<>\u0000-\u001f]/.test(value); }
    let parts = 0; const ok = (x, d) => {
        if (++parts > LIMITS.parts || d > LIMITS.deep) return false;
        if (typeof x === 'string') return !/<\s*[a-z!/]/i.test(x);
        if (Array.isArray(x)) return x.every(y => ok(y, d + 1));
        if (x && typeof x === 'object') return Object.keys(x).every(k => !BAD.has(k) && !/[<>]/.test(k) && ok(x[k], d + 1));
        return true;
    };
    return ok(v, 0);
}
/** What would be kept, key by key. `here`: what is saved at this address now. */
export function plan(keys, here = collect()) {
    const take = {}, stay = [], refuse = [], names = Object.keys(keys);
    if (names.length > LIMITS.keys) return { take, stay, refuse: names };
    for (const k of names) {
        if (!OURS(k) || !sound(keys[k])) { refuse.push(k); continue; }
        if (here[k] === undefined) take[k] = keys[k];
        else if (here[k] === keys[k]) continue;
        else { let later = false; try { later = SITE.newer?.(k, here[k], keys[k]) === true; } catch (e) { /* can't tell: what is here stays */ } if (later) take[k] = keys[k]; else stay.push(k); }
    }
    return { take, stay, refuse };
}
/** Written all or nothing: a full store puts back what was there. */
export function keep(take, store = localStorage) {
    const was = {}; try { for (const k of Object.keys(take)) { was[k] = store.getItem(k); store.setItem(k, take[k]); } return true; }
    catch (e) { for (const k of Object.keys(was)) try { if (was[k] === null) store.removeItem(k); else store.setItem(k, was[k]); } catch (_) { /* nothing more to try */ } return false; }
}

// ---- the two ends -----------------------------------------------------------------
/** The new address, with where you were going and what you had. */
export async function link(loc = location, keys = collect()) {
    const u = new URL(SITE.home); u.search = loc.search;
    const rest = loc.hash.replace(/^#/, ''), save = Object.keys(keys).length ? await pack(keys) : '';
    if (save.length > LIMITS.link) return null;
    u.hash = [save && `save=${save}`, rest].filter(Boolean).join('&');
    return u.href;
}
const _reaches = async () => { try { await fetch(SITE.home, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(6000) }); return true; } catch (e) { return false; } };

export async function leave() {
    if (!SITE.on.move || native() || !moved()) return false;
    const to = await link().catch(() => null); if (!to || !(await _reaches())) return false;      // the new one isn't answering: play here
    const go = await ask({ head: `${SITE.name} has a new address`, say: Object.keys(collect()).length ? 'Your progress comes with you. What you have here stays too.' : 'It’s the same game.', yes: 'Take me there', no: 'Stay here for now' });
    if (go) location.replace(to);
    return go;
}
export async function arrive() {
    const m = /(?:^#|&)save=([\w-]+)/.exec(location.hash); if (!m) return 'none';
    // Out of the address bar first, whatever comes of it: a copied link must not carry somebody's saves.
    const rest = location.hash.replace(/^#/, '').split('&').filter(p => !p.startsWith('save=')).join('&');
    try { history.replaceState(null, '', location.pathname + location.search + (rest ? `#${rest}` : '')); } catch (e) { /* stays: harmless */ }
    if (!SITE.on.move || at() !== SITE.home) return 'refused';
    let from = ''; try { from = new URL(document.referrer).origin; } catch (e) { return 'refused'; }
    if (!(SITE.old || []).some(a => a !== SITE.home && new URL(a).origin === from)) return 'refused';
    let p; try { p = await unpack(m[1]); } catch (e) { return 'refused'; }
    const { take, stay } = plan(p.keys), n = Object.keys(take).length; if (!n) return 'nothing';
    const yes = await ask({ head: 'Bring your progress along?', say: stay.length ? 'You’ve already played here, so what’s here stays, and the rest is added.' : 'We found what you saved at the old address.', yes: 'Bring it', no: 'Start fresh' });
    if (!yes) return 'nothing';
    return keep(take) ? 'kept' : 'refused';
}

/** A question over the page, big enough to read and to hit. */
export function ask({ head, say, yes, no }) {
    return new Promise(done => {
        const d = document.createElement('div'); d.className = 'biz-ask'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', head);
        d.style.cssText = 'position:fixed;inset:0;z-index:100000;display:grid;place-items:center;padding:20px;background:rgba(8,12,20,.72);touch-action:auto';
        const c = document.createElement('div'); c.style.cssText = 'max-width:420px;width:100%;box-sizing:border-box;padding:24px;border-radius:18px;background:#fff;color:#16202b;font:500 18px/1.45 system-ui,sans-serif;text-align:center';
        const h = document.createElement('h2'); h.textContent = head; h.style.cssText = 'margin:0 0 8px;font:800 24px/1.2 system-ui,sans-serif;color:#16202b';
        const p = document.createElement('p'); p.textContent = say; p.style.cssText = 'margin:0 0 18px;color:#16202b';
        const b = (t, v, css) => { const e = document.createElement('button'); e.type = 'button'; e.textContent = t; e.style.cssText = `display:block;width:100%;min-height:52px;margin-top:10px;border:0;border-radius:12px;font:700 18px system-ui,sans-serif;cursor:pointer;${css}`; e.onclick = () => { d.remove(); done(v); }; return e; };
        const first = b(yes, true, 'background:#0b5fd0;color:#fff'); c.append(h, p, first, b(no, false, 'background:#e6ebf1;color:#16202b')); d.append(c); document.body.append(d); first.focus();
    });
}
