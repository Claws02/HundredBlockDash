// ============================================================
// PASS CALLOUT — what just happened to the token, while it stands there
// ============================================================
// A token that walks past an HQ, a Harbour or Lantern Rock now STOPS on it for
// a beat (core/PassHold.js, SCENE.PASS_ACTION). This is the line that beat
// shows: the place, and the amount in big gold numbers, above the middle of
// the board where the token stands. It replaces the toast those payouts used
// to raise, which was queued behind the walk and only appeared once the token
// had landed somewhere else.
//
// Shown by the 'passHold' effect (engine/PassMoment.js), so every phone in an
// online match shows it from the same data; each phone takes it down on its own
// timer, and the host's also when its hold ends early (a tap).
//
// Pointer-events none: it never eats the tap that moves the hold on.

let _el = null;
let _timer = null;

function _build() {
    if (_el) return _el;
    const css = document.createElement('style');
    css.textContent = `
#pass-callout { position: fixed; left: 0; right: 0; top: 24%; z-index: 230; display: none;
    justify-content: center; pointer-events: none; }
#pass-callout.up { display: flex; }
#pass-callout .pc-card { display: flex; flex-direction: column; align-items: center; gap: 2px;
    min-width: 200px; max-width: min(88vw, 380px); padding: 10px 22px 12px; border-radius: 20px;
    background: rgba(14,11,30,.84); border: 1px solid rgba(255,255,255,.2); border-top: 4px solid var(--pc, #fbbf24);
    box-shadow: 0 10px 26px rgba(0,0,0,.5); animation: pc-pop .32s cubic-bezier(.2,1.4,.4,1) both; }
#pass-callout .pc-title { font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; font-size: calc(22px * var(--ts, 1));
    letter-spacing: 1.5px; color: #fff; text-align: center; line-height: 1.05; }
#pass-callout .pc-amt { font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; font-size: calc(54px * var(--ts, 1));
    line-height: .95; color: var(--pc, #fbbf24); text-shadow: 0 4px 18px rgba(0,0,0,.9); }
#pass-callout .pc-line { font-family: 'Nunito', system-ui, sans-serif; font-weight: 800; font-size: calc(14px * var(--ts, 1));
    color: #e8e6f2; text-align: center; line-height: 1.25; }
#pass-callout .pc-amt:empty, #pass-callout .pc-line:empty { display: none; }
#pass-callout.out .pc-card { animation: pc-out .22s ease-in both; }
.tabletop-p2-turn #pass-callout .pc-card { transform: rotate(180deg); animation-name: pc-pop-flip; }
@keyframes pc-pop { 0% { opacity: 0; transform: translateY(10px) scale(.8); } 100% { opacity: 1; transform: none; } }
@keyframes pc-pop-flip { 0% { opacity: 0; transform: rotate(180deg) scale(.8); } 100% { opacity: 1; transform: rotate(180deg); } }
@keyframes pc-out { to { opacity: 0; transform: translateY(-8px); } }
body.reduce-motion #pass-callout .pc-card { animation: none; }`;
    document.head.appendChild(css);
    const el = document.createElement('div');
    el.id = 'pass-callout';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<div class="pc-card"><div class="pc-title"></div><div class="pc-amt"></div><div class="pc-line"></div></div>';
    document.body.appendChild(el);
    _el = el;
    return el;
}

/**
 * Show { icon, title, amount, line, color }. `ms` takes it down on its own
 * (a client phone has nobody to tell it the hold is over).
 */
export function show(a, ms) {
    const el = _build();
    clearTimeout(_timer);
    el.style.setProperty('--pc', a.color || '#fbbf24');
    el.querySelector('.pc-title').textContent = `${a.icon ? a.icon + ' ' : ''}${a.title || ''}`.trim();
    el.querySelector('.pc-amt').textContent = typeof a.amount === 'number' && a.amount !== 0
        ? `${a.amount > 0 ? '+' : '−'}${Math.abs(a.amount)} coins` : '';
    el.querySelector('.pc-line').textContent = a.line || '';
    el.classList.remove('out');
    // Restart the pop on a second callout in a row.
    const card = el.firstElementChild;
    card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
    el.classList.add('up');
    if (ms > 0) _timer = setTimeout(hide, ms);
}

export function hide() {
    clearTimeout(_timer); _timer = null;
    if (!_el || !_el.classList.contains('up')) return;
    _el.classList.add('out');
    _timer = setTimeout(() => { if (_el) _el.classList.remove('up', 'out'); _timer = null; }, 220);
}

export function isUp() { return !!_el && _el.classList.contains('up') && !_el.classList.contains('out'); }
