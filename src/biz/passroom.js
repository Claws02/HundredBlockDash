// ============================================================
// PASS ROOM: the host's panel in a room, and dressing a room in what they chose.
//
//   panel({ room, changed })    the host's controls, as an element, or null when there is no pass here.
//                               `changed(send)` is called with what to tell the room: { note, look }, or null
//   dress(el, look)             colours a screen (or undoes it: no look)
//   greet(el, look)             the room's name, as a line of text
//
// The game carries { note, look } to the other phones in its own way, and each of
// them runs it through seen() before it shows anything.
//
//   seen(sent, room)            → a safe look if the note is good, else null
//
// Shared by every CLAW game: same file, letter for letter (qa/biz/copies.mjs).
// ============================================================
import { SITE } from '../site.js';
import * as Pass from './pass.js';

export async function seen(sent, room) {
    if (!sent || typeof sent !== 'object' || !(await Pass.check(sent.note, room))) return null;
    return Pass.tidy(sent.look);
}
export function dress(el, look) {
    if (!el) return; const t = look && Pass.THEMES[look.theme], put = (k, v) => (v ? el.style.setProperty(k, v) : el.style.removeProperty(k));
    el.classList.toggle('biz-dressed', !!(t && t.back)); put('background', t?.back); put('--biz-ink', t?.ink); put('--biz-bright', t?.bright);
}
export function greet(el, look) { if (!el) return; el.textContent = look?.name || ''; el.hidden = !look?.name; }

const LOOK = `.biz-pass-body{display:grid;gap:12px}.biz-pass-body input{min-height:48px;font-size:18px;width:100%;box-sizing:border-box}
.biz-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.biz-label{flex:1 0 100%;font-weight:800;font-size:16px;text-align:left}
.biz-chip{min-height:46px;padding:0 14px;border-radius:12px;border:3px solid currentColor;background:#fff;color:#16202b;font:800 16px system-ui,sans-serif;cursor:pointer}
.biz-chip[aria-checked=true]{outline:4px solid #ffb300;outline-offset:2px}.biz-say{font-size:16px;line-height:1.45;margin:0}`;
let _styled = false; const _style = () => { if (_styled) return; _styled = true; document.head.append(Object.assign(document.createElement('style'), { textContent: LOOK })); };
const _el = (tag, cls, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const _btn = (text, cls, fn) => { const b = _el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };

export function panel({ room, changed, cls = {} }) {
    if (!Pass.on()) return null; _style();
    const C = { box: 'panel', head: 'panel-h', go: 'go-btn', quiet: 'ghost-btn', field: 'field', ...cls }, box = _el('div', `${C.box} biz-pass`), body = _el('div', 'biz-pass-body');
    box.append(_el('div', C.head, 'Host Pass'), body);
    let note = null, asked = 0;
    const tell = () => changed(note ? { note, look: Pass.look() } : null);
    const row = (label, all, now, pick) => { const r = _el('div', 'biz-row'); r.setAttribute('role', 'radiogroup'); r.setAttribute('aria-label', label); r.append(_el('span', 'biz-label', label)); for (const [k, v] of Object.entries(all)) { const b = _btn(v.name, 'biz-chip', () => { pick(k); draw(); tell(); }); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(k === now)); if (v.back) { b.style.background = v.back; b.style.color = v.ink; } r.append(b); } return r; };
    const offer = say => {
        const f = Object.assign(_el('input', C.field), { placeholder: 'Restore code', autocomplete: 'off', maxLength: 32 }); f.setAttribute('aria-label', 'Restore code'); f.setAttribute('autocapitalize', 'characters');
        const p = _el('p', 'biz-say', say || 'Name your room, colour it, and give everybody something to wear. Looks only: it never helps anybody win.');
        const have = _btn('Use a restore code', C.quiet, async () => { if (f.hidden) { f.hidden = false; f.focus(); return; } if (!Pass.isCode(f.value)) { p.textContent = 'That code isn’t complete. It has 20 letters and numbers.'; return; } Pass.useCode(f.value); open(); }); f.hidden = true;
        body.replaceChildren(p, _btn(`See the Host Pass · ${SITE.pass.price}`, C.go, () => window.open('pass.html', '_blank', 'noopener')), f, have);
    };
    const draw = () => {
        const l = Pass.look(), f = Object.assign(_el('input', C.field), { value: l.name, maxLength: 20, placeholder: 'Room name', autocomplete: 'off' }); f.setAttribute('aria-label', 'Room name');
        f.onchange = () => { Pass.setLook({ name: f.value }); f.value = Pass.look().name; tell(); };
        body.replaceChildren(f, row('Theme', Pass.THEMES, l.theme, k => Pass.setLook({ theme: k })), row('Everybody wears', Pass.WEAR, l.wear, k => Pass.setLook({ wear: k })));
    };
    const open = async () => {
        if (!Pass.code()) return offer(); const mine = ++asked; body.replaceChildren(_el('p', 'biz-say', 'Checking your Host Pass…'));
        note = await Pass.note(room); if (mine !== asked) return;
        if (note) { draw(); tell(); return; }
        const s = await Pass.state(); if (mine !== asked) return;
        if (s === 'down') { body.replaceChildren(_el('p', 'biz-say', 'The Host Pass can’t be checked right now. The room works as usual.'), _btn('Try again', C.quiet, open)); return; }
        if (s === 'unknown' || s === 'refunded') Pass.forget();
        offer(s === 'refunded' ? 'That Host Pass was refunded, so it has ended.' : 'That code isn’t one we know. Check it and try again.');
    };
    open(); return box;
}
