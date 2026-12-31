// ============================================================
// ADS: "watch an ad, get something to wear". One small door, and nothing behind
// it but a stand-in: there is no ad network's code in this repo.
//
//   canOffer()        an offer may be shown now
//   reward(what)      → 'earned' | 'closed' | 'none'. Only ever after the player asked, by pressing something
//   use(provider)     which provider answers: { name, ready(), show({ what }) → 'earned' | 'closed' }
//
// The rules, for whoever adds a real one:
//   - it only starts from the player's own press (checked below), never by itself
//   - the reward is a look, never power, and never needed to go on
//   - assume a child is playing: no personalised ads, no ids, no profiling, and
//     the provider told so in the way it asks for
//   - never on a page or in a build that has drinking mode
//
// Off (SITE.on.ads). Shared by every CLAW game: same file, letter for letter
// (qa/biz/copies.mjs).
// ============================================================
import { SITE } from '../site.js';

let _provider = null, _busy = false;
export function use(p) { _provider = p; }
export const canOffer = () => !!(SITE.on.ads && _provider && !_busy && _provider.ready());

export async function reward(what) {
    if (!canOffer()) return 'none';
    if (navigator.userActivation && !navigator.userActivation.isActive) return 'none';      // nobody pressed anything
    _busy = true;
    try { return (await _provider.show({ what: String(what) })) === 'earned' ? 'earned' : 'closed'; } catch (e) { return 'none'; } finally { _busy = false; }
}

/** The stand-in: a plain card that says what it is, and a few seconds to wait. */
export const pretend = (secs = 5) => ({
    name: 'pretend', ready: () => true,
    show: ({ what }) => new Promise(done => {
        const d = document.createElement('div'); d.className = 'biz-ad'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Test ad');
        d.style.cssText = 'position:fixed;inset:0;z-index:100000;display:grid;place-content:center;gap:16px;padding:24px;text-align:center;background:#10151d;color:#fff;font:600 20px/1.4 system-ui,sans-serif;touch-action:auto';
        const h = document.createElement('p'), b = document.createElement('button'), x = document.createElement('button'); let left = secs;
        for (const e of [b, x]) { e.type = 'button'; e.style.cssText = 'min-height:52px;padding:0 24px;border:0;border-radius:12px;font:700 18px system-ui,sans-serif;background:#fff;color:#10151d'; }
        x.style.background = '#2b3646'; x.style.color = '#fff'; x.textContent = 'Close, no reward';
        const say = () => { h.textContent = left > 0 ? `This is a test ad. ${left} s` : 'That’s it. Thank you!'; b.disabled = left > 0; b.style.opacity = left > 0 ? 0.5 : 1; b.textContent = `Get ${what}`; };
        const t = setInterval(() => { left--; say(); if (left <= 0) clearInterval(t); }, 1000), end = how => { clearInterval(t); d.remove(); done(how); };
        b.onclick = () => left <= 0 && end('earned'); x.onclick = () => end('closed'); say(); d.append(h, b, x); document.body.append(d);
    }),
});
