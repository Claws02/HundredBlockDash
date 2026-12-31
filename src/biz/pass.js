// ============================================================
// PASS: the Host Pass. One purchase, and every room its owner opens is dressed
// up for everybody in it: a room name, a theme, an outfit. Looks only: nothing
// here may touch a score, a chance, a move or a match.
//
// Who has paid is never decided here. The owner's restore code goes to our
// server (cloudflare/pass-worker in the CLAWGames repo), which knows from
// Paddle's signed messages what was bought and what was refunded. It answers
// with a note for this one room, signed. Every phone in the room checks the
// signature itself (`check`) before it shows anything, so a made-up note, an
// old one, or one for another room does nothing.
//
//   on()                    the pass exists here: switch on, set up, not in an app
//   code() / useCode(c)     the restore code kept on this device
//   state(code)             'active' | 'refunded' | 'unknown' | 'down', from the server
//   note(room)              the signed note for a room, or null
//   check(note, room)       true only for a good note for this room
//   tidy(look)              whatever came from another phone, made safe: { name, theme, wear }
//
// Shared by every CLAW game: same file, letter for letter (qa/biz/copies.mjs).
// ============================================================
import { SITE } from '../site.js';
import { native } from './address.js';

/** The looks. `theme` colours a room's screens; `wear` is drawn over each player's picture. */
export const THEMES = {
    plain: { name: 'Plain', back: '', ink: '', bright: '' },
    midnight: { name: 'Midnight', back: 'linear-gradient(170deg,#101a3c,#2a1b52)', ink: '#ffffff', bright: '#ffd23f' },
    seaside: { name: 'Seaside', back: 'linear-gradient(170deg,#06485c,#0b6b6f)', ink: '#ffffff', bright: '#ffe08a' },
    bonfire: { name: 'Bonfire', back: 'linear-gradient(170deg,#4a1414,#7a2b0c)', ink: '#ffffff', bright: '#ffcf5a' },
    garden: { name: 'Garden', back: 'linear-gradient(170deg,#123d22,#2b5a1c)', ink: '#ffffff', bright: '#ffe27a' },
};
export const WEAR = {
    none: { name: 'As they are', art: '' },
    crown: { name: 'Crowns', art: '<path d="M4 20 2 7l6 5 4-9 4 9 6-5-2 13z" fill="#ffd23f" stroke="#7a4a00" stroke-width="1.4" stroke-linejoin="round"/>' },
    party: { name: 'Party hats', art: '<path d="M12 1 20 21H4z" fill="#ff5fa2" stroke="#6b1140" stroke-width="1.4" stroke-linejoin="round"/><path d="m9 9 7 3M7 14l11 4" stroke="#fff" stroke-width="2"/><circle cx="12" cy="2.5" r="2.4" fill="#ffd23f" stroke="#7a4a00"/>' },
    flower: { name: 'Flowers', art: '<g fill="#ff8fc7" stroke="#8a1f5a" stroke-width="1"><circle cx="12" cy="6.5" r="4"/><circle cx="17" cy="11" r="4"/><circle cx="15" cy="17" r="4"/><circle cx="9" cy="17" r="4"/><circle cx="7" cy="11" r="4"/></g><circle cx="12" cy="12" r="3.6" fill="#ffd23f" stroke="#7a4a00"/>' },
    shades: { name: 'Sunglasses', art: '<path d="M1 9h22v3a5 5 0 0 1-10 1h-2a5 5 0 0 1-10-1z" fill="#14181f" stroke="#fff" stroke-width="1"/>', low: true },
};
const KEY = () => `${SITE.save}biz.pass`, AHEAD = 24 * 3600e3;      // a phone's clock may be a day out
const LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ';                   // read aloud, none is another
const CODE = new RegExp(`^[${LETTERS}]{20}$`);

export const on = () => !!(SITE.on.pass && SITE.pass?.url && SITE.pass?.key && !native() && globalThis.crypto?.subtle);

// ---- the code ---------------------------------------------------------------------
const _kept = () => { try { return JSON.parse(localStorage.getItem(KEY())) || {}; } catch (e) { return {}; } };
const _keep = s => { try { localStorage.setItem(KEY(), JSON.stringify(s)); return true; } catch (e) { return false; } };
export const clean = c => String(c || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^CLAW/, '');
export const pretty = c => clean(c).replace(/(.{5})(?=.)/g, '$1-');
export const isCode = c => CODE.test(clean(c));
/** A new code, made here before the purchase. Only its hash ever goes to Paddle. */
export const newCode = () => { let out = ''; while (out.length < 20) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 240 && out.length < 20) out += LETTERS[b % 30]; return out; };
export async function hash(code) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`claw-pass:${clean(code)}`)); return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); }
export const code = () => (isCode(_kept().code) ? _kept().code : '');
export const useCode = c => isCode(c) && _keep({ ..._kept(), code: clean(c) });
export const forget = () => _keep({});
/** How the owner wants their rooms to look. */
export const look = () => tidy(_kept().look);
export const setLook = l => _keep({ ..._kept(), look: tidy({ ...look(), ...l }) });

// ---- the server -------------------------------------------------------------------
async function _post(path, body) {
    const r = await fetch(SITE.pass.url + path, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), signal: AbortSignal.timeout?.(8000) });
    return r.json();
}
export async function state(c = code()) {
    if (!on() || !isCode(c)) return 'unknown';
    try { const a = await _post('/state', { code: clean(c) }); return ['active', 'refunded', 'unknown'].includes(a?.state) ? a.state : 'down'; } catch (e) { return 'down'; }
}
export async function note(room) {
    if (!on() || !code()) return null;
    try { const a = await _post('/note', { code: code(), game: SITE.game, room: String(room) }); return typeof a?.note === 'string' && await check(a.note, room) ? a.note : null; } catch (e) { return null; }
}

// ---- on every phone ---------------------------------------------------------------
const _raw = s => { const t = atob(s.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(t, c => c.charCodeAt(0)); };
let _key = null;
export async function check(text, room, now = Date.now()) {
    try {
        if (!on() || typeof text !== 'string' || text.length > 600) return false;
        const [body, sig, more] = text.split('.'); if (!body || !sig || more !== undefined) return false;
        _key ||= crypto.subtle.importKey('jwk', { ...SITE.pass.key, key_ops: ['verify'], ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await _key, _raw(sig), new TextEncoder().encode(body))) return false;
        const p = JSON.parse(new TextDecoder().decode(_raw(body)));
        return p.v === 1 && p.g === SITE.game && p.r === String(room) && Number.isFinite(p.x) && p.x + AHEAD > now;
    } catch (e) { return false; }
}
export function tidy(l) {
    const has = (all, k) => (typeof k === 'string' && Object.hasOwn(all, k) ? k : Object.keys(all)[0]);
    return { name: String(typeof l?.name === 'string' ? l.name : '').normalize('NFKC').replace(/[^\p{L}\p{N} '!?&.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20).trim(), theme: has(THEMES, l?.theme), wear: has(WEAR, l?.wear) };
}
/** Something to wear, over a round picture. The element it goes in must be position: relative. */
export function wearing(id) {
    const w = WEAR[Object.hasOwn(WEAR, id) ? id : 'none']; if (!w.art) return null;
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'biz-wear'); s.innerHTML = w.art;      // our own drawings, above
    s.style.cssText = `position:absolute;left:50%;top:${w.low ? '30%' : '-34%'};width:${w.low ? 74 : 62}%;height:auto;transform:translateX(-50%);pointer-events:none;overflow:visible`;
    return s;
}
