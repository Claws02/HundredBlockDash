// ============================================================
// PASS PAGE: pass.html. What the Host Pass is, buying it, and using a restore code.
//
// The only place in the game that loads Paddle, and only after somebody presses
// Buy. Left out of the iPhone and Android builds (scripts/build-web.js), whose
// stores have rules of their own about this: docs/HOST_PASS.md in CLAWGames.
//
// The code is made here before the checkout opens, and only its hash goes along
// (customData.pass). What Paddle's window says when it closes proves nothing:
// the page asks our server, and shows what the server says.
//
// Shared by every CLAW game: same file, letter for letter (qa/biz/copies.mjs).
// ============================================================
import { SITE } from '../site.js';
import * as Pass from './pass.js';

const el = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls }), btn = (text, fn, cls = '') => { const b = el('button', text, cls); b.type = 'button'; b.onclick = fn; return b; };
const LATER = () => `${SITE.save}biz.buying`, waitFor = ms => new Promise(r => setTimeout(r, ms));
const buying = { get: () => { try { return localStorage.getItem(LATER()) || ''; } catch (e) { return ''; } }, set: c => { try { if (c) localStorage.setItem(LATER(), c); else localStorage.removeItem(LATER()); } catch (e) { /* shown on the page all the same */ } } };

let begun = false, heard = null;
const paddle = () => new Promise((ok, no) => {
    if (window.Paddle) return ok(window.Paddle);
    const s = document.createElement('script'); s.src = 'https://cdn.paddle.com/paddle/v2/paddle.js'; s.onload = () => (window.Paddle ? ok(window.Paddle) : no()); s.onerror = no; document.head.append(s);
});

export function start(root) {
    const main = el('div'); root.append(main);
    const show = (...kids) => main.replaceChildren(...kids);
    const codeBox = c => { const b = el('p', Pass.pretty(c), 'code'); b.setAttribute('aria-label', 'Your restore code'); return [el('p', 'Your restore code. Keep it: it brings the pass back on a new phone.'), b, btn('Copy the code', async e => { try { await navigator.clipboard.writeText(Pass.pretty(c)); e.target.textContent = 'Copied'; } catch (_) { e.target.textContent = 'Press and hold the code to copy it'; } })]; };
    const owned = c => show(el('h2', 'Your Host Pass is on'), el('p', 'Open a room, and its panel lets you dress it up.'), ...codeBox(c), btn(`Back to ${SITE.name}`, () => { location.href = './'; }, 'go'));

    async function settle(c, tries = 30) {
        show(el('h2', 'Confirming your payment…'), el('p', 'This usually takes a few seconds. You can close this page: the code below works as soon as it’s confirmed.'), ...codeBox(c));
        for (let i = 0; i < tries; i++) { const s = await Pass.state(c); if (s === 'active') { Pass.useCode(c); buying.set(''); return owned(c); } if (s === 'refunded') { buying.set(''); return shop('That purchase was refunded.'); } await waitFor(2000); }
        show(el('h2', 'Still waiting for the payment'), el('p', 'Nothing is lost. Keep this code and look again in a few minutes.'), ...codeBox(c), btn('Look again', () => settle(c), 'go'), btn('I didn’t pay', () => { buying.set(''); shop(); }));
    }
    async function buy(b) {
        b.disabled = true; b.textContent = 'Opening the checkout…';
        const c = buying.get() || Pass.newCode(), P = SITE.pass.paddle; buying.set(c);
        try {
            const Paddle = await paddle(); let paid = false;
            heard = e => { if (e?.name === 'checkout.completed') paid = true; if (e?.name === 'checkout.closed') { if (paid) settle(c); else { buying.set(''); shop(); } } };
            if (!begun) { begun = true; if (P.env === 'sandbox') Paddle.Environment.set('sandbox'); Paddle.Initialize({ token: P.token, eventCallback: e => heard?.(e) }); }      // once a page, says Paddle
            Paddle.Checkout.open({ items: [{ priceId: P.price, quantity: 1 }], customData: { pass: await Pass.hash(c), game: SITE.game }, settings: { displayMode: 'overlay', theme: 'light' } });
        } catch (e) { shop('The checkout didn’t open. Nothing was charged. Check the connection and try again.'); }
    }
    function shop(say = '') {
        const ready = !!(SITE.pass.paddle?.token && SITE.pass.paddle?.price), f = el('input'); f.placeholder = 'Restore code'; f.setAttribute('aria-label', 'Restore code'); f.maxLength = 32; f.autocomplete = 'off';
        const told = el('p', say, 'say'); told.setAttribute('role', 'status');
        const list = el('ul'); for (const t of ['A name for your room', 'Four themes for everybody’s screens', 'Something to wear for everybody in it', 'Every room you open, for good']) list.append(el('li', t));
        show(el('p', `Dress up every room you open in ${SITE.name}, for everybody in it. One payment of ${SITE.pass.price}. It’s looks only: it never helps anybody win, and the game stays free.`), list,
            ready ? btn(`Buy the Host Pass · ${SITE.pass.price}`, e => buy(e.target), 'go') : el('p', 'It isn’t on sale yet.', 'say'), el('p', 'Under 18? Ask a parent or guardian to buy it.'), told,
            el('h2', 'Already have it?'), f, btn('Use my code', async () => { if (!Pass.isCode(f.value)) { told.textContent = 'That code isn’t complete. It has 20 letters and numbers.'; return; } const s = await Pass.state(f.value); if (s === 'active') { Pass.useCode(f.value); owned(Pass.code()); } else told.textContent = { refunded: 'That pass was refunded, so it has ended.', down: 'We can’t check codes right now. Try again in a while.', unknown: 'That code isn’t one we know yet. Check each letter. If you’ve just paid, give it a minute.' }[s]; }));
    }
    if (!Pass.on()) return show(el('p', 'The Host Pass isn’t available yet. Every game here is free to play.'), btn(`Back to ${SITE.name}`, () => { location.href = './'; }, 'go'));
    if (buying.get()) return settle(buying.get(), 3); if (Pass.code()) return Pass.state().then(s => (s === 'active' || s === 'down' ? owned(Pass.code()) : shop()));
    shop();
}
