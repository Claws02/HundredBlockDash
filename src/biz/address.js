// ============================================================
// ADDRESS: where this game lives on the web. The one setting is SITE.home in
// src/site.js; everything that needs an address asks here.
//
//   at()          the known address this page is at, or null (an app, a file, a dev server)
//   base()        the address to put in a link: this page's own when it's a known one, else home
//   homeLink(from)            the game           …/?from=share
//   playLink(id, from)        one game inside it …/play/bowling/?from=share
//   moved()       this page is at an old address and the game has a new one
//   native()      running inside the iPhone or Android app
//
// Shared by every CLAW game: same file, letter for letter (qa/biz/copies.mjs).
// ============================================================
import { SITE } from '../site.js';

const _dir = path => path.replace(/[^/]*$/, '');
const _tag = from => (from ? `?from=${encodeURIComponent(from)}` : '');

export function native() {
    try { return !!globalThis.Capacitor?.isNativePlatform?.() || location.protocol === 'capacitor:'; } catch (e) { return false; }
}
/** Every address the game may be opened from: the current one first. */
export const known = () => [SITE.home, ...(SITE.old || [])].filter((a, i, all) => a && all.indexOf(a) === i);

export function at(loc = globalThis.location) {
    try { const here = loc.origin + _dir(loc.pathname); return known().find(a => here.startsWith(a)) || null; } catch (e) { return null; }
}
export const base = loc => at(loc) || SITE.home;
export const moved = loc => { const a = at(loc); return !!a && a !== SITE.home; };
export const homeLink = (from, loc) => base(loc) + _tag(from);
export const playLink = (id, from, loc) => `${base(loc)}play/${encodeURIComponent(id)}/${_tag(from)}`;
/** The address as people say it: no https://, no slash at the end. */
export const spoken = url => String(url).replace(/^https?:\/\//, '').replace(/[?#].*$/, '').replace(/\/$/, '');
