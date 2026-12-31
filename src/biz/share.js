// ============================================================
// SHARE: a result, as a picture made on this device, with a link to the same game.
//
// The phone's own share sheet when it has one. If it can't take a picture, the
// words and the link; if there's no share sheet, they're copied. Nothing is sent
// anywhere by the game: the player picks where it goes.
//
//   button({ title, big, line, link, … })   a SHARE button for a result screen
//   words(result)                           the text that goes with it
//   picture(result)                         the picture, as a PNG file
//   send(result, picture)                   'shared' | 'copied' | 'cancelled' | 'failed'
//   setup({ say, look, onShared })          once: how this game says things, and its colours
//
// A result:  title  "Mini Golf"        big   "7 under par"      line  "Can you beat it?"
//            link   the direct link    art   a picture's address, for the top half
//
// Shared by every CLAW game: same file, letter for letter (qa/biz/copies.mjs).
// ============================================================
import { SITE } from '../site.js';
import { homeLink, spoken } from './address.js';

const SIZE = 1080, READY = 1500;        // px · ms to wait for the picture after a tap: longer and the phone forgets there was one
let _say = null, _shared = null, _look = {};

export function setup({ say, look, onShared } = {}) { _say = say || _say; _shared = onShared || _shared; _look = { ..._look, ...look }; }

const _dare = r => r.line || 'Can you beat it?';
export const words = r => r.text || `${r.title}: ${r.big}\n${_dare(r)}\n${r.link || homeLink('share')}`;

// ---- the picture ------------------------------------------------------------------
const _load = src => new Promise(ok => {
    if (!src) return ok(null);
    if (typeof src !== 'string') return ok(src);          // a canvas or an image already
    const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src;
});
/** The largest size at which `text` fits in `wide`, on up to `lines` lines. */
function _fit(g, text, font, wide, most, least, lines = 1) {
    const all = String(text).split(/\s+/).filter(Boolean);
    for (let px = most; ; px -= 4) {
        g.font = font(px);
        const out = ['']; for (const w of all) { const t = out[out.length - 1]; if (!t || g.measureText(`${t} ${w}`).width <= wide) out[out.length - 1] = t ? `${t} ${w}` : w; else out.push(w); }
        const fits = out.length <= lines && out.every(l => g.measureText(l).width <= wide);
        if (fits || px <= least) return { px, lines: fits ? out : [_cut(g, all.join(' '), wide)] };
    }
}
function _cut(g, t, wide) { if (g.measureText(t).width <= wide) return t; while (t.length > 1 && g.measureText(`${t}…`).width > wide) t = t.slice(0, -1); return `${t}…`; }

export function draw(canvas, r, art) {
    const L = { back: '#17241d', ink: '#ffffff', bright: '#ffd23f', font: 'system-ui, sans-serif', head: '', ..._look, ...r.look }, head = L.head || L.font;
    const g = canvas.getContext('2d'), W = canvas.width = SIZE, H = canvas.height = SIZE, top = Math.round(H * 0.55), pad = 64;
    g.fillStyle = L.back; g.fillRect(0, 0, W, H);
    if (art) {
        const w = art.naturalWidth || art.width, h = art.naturalHeight || art.height, k = Math.max(W / w, top / h);
        g.imageSmoothingQuality = 'high';
        g.save(); g.beginPath(); g.rect(0, 0, W, top); g.clip(); g.drawImage(art, (W - w * k) / 2, (top - h * k) / 2, w * k, h * k); g.restore();
    }
    g.fillStyle = L.bright; g.fillRect(0, top, W, 12);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    let y = top + 92;
    g.fillStyle = L.ink; const t = _fit(g, r.title, px => `800 ${px}px ${L.font}`, W - pad * 2, 54, 34); g.fillText(t.lines[0], pad, y);
    const b = _fit(g, r.big, px => `900 ${px}px ${head}`, W - pad * 2, 132, 56, 2);
    g.fillStyle = L.bright; y += 26; for (const l of b.lines) { y += b.px * 0.98; g.fillText(l, pad, y); }
    g.fillStyle = L.ink; g.font = `700 40px ${L.font}`; g.fillText(_cut(g, _dare(r), W - pad * 2), pad, Math.max(y + 66, H - 118));
    g.fillStyle = L.ink; g.globalAlpha = 0.86; g.font = `700 32px ${L.font}`; g.fillText(_cut(g, `${SITE.name} · ${spoken(r.link || SITE.home)}`, W - pad * 2), pad, H - 50); g.globalAlpha = 1;
    return canvas;
}
export async function picture(r) {
    try {
        const art = await _load(r.art || SITE.art), c = draw(document.createElement('canvas'), r, art);
        const blob = await new Promise(ok => c.toBlob(ok, 'image/png'));
        return blob ? new File([blob], `${SITE.game}.png`, { type: 'image/png' }) : null;
    } catch (e) { return null; }
}

// ---- sending it -------------------------------------------------------------------
export async function send(r, file = null) {
    const text = words(r), done = how => { if (how === 'shared' || how === 'copied') { try { _shared?.(how); } catch (e) { /* counting never matters here */ } } return how; };
    const ways = []; if (file) ways.push({ files: [file], text }); ways.push({ text });
    if (navigator.share) for (const w of ways) {
        try { if (w.files && !navigator.canShare?.({ files: w.files })) continue; await navigator.share(w); return done('shared'); }
        catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
    }
    try { await navigator.clipboard.writeText(text); _say?.('Copied. Paste it to your friends.'); return done('copied'); }
    catch (e) { _say?.("Couldn't share from here."); return 'failed'; }
}

/** A SHARE button for a result. The picture is started when the button is made, so it is ready when it is pressed. */
export function button(r, { label = 'Share', cls = '' } = {}) {
    const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.dataset.share = '1';
    if (!SITE.on.share) { b.hidden = true; return b; }
    let made = null; const make = () => (made ||= picture(r));
    (globalThis.requestIdleCallback || (f => setTimeout(f, 200)))(() => { if (b.isConnected) make(); });
    b.addEventListener('click', async e => {
        e.stopPropagation(); if (b.disabled) return; b.disabled = true;
        const file = await Promise.race([make(), new Promise(ok => setTimeout(() => ok(null), READY))]);
        await send(r, file); b.disabled = false;
    });
    return b;
}
