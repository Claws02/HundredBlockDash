// ============================================================
// BOARD EVENTS UI — the start banner and the small pill
// ============================================================
// When a round opens with a board event (src/core/BoardEvents.js), a banner
// slides in under the HUD for ~2.8 s and never blocks a tap. For the rest of
// the round a small pill under the round counter shows the event's icon and
// name; tapping it shows what it does. Reduce Motion: no slide. Text size
// follows the game's setting (--ts). View only: no Commands.
// ============================================================

const BANNER_MS = 2800;
let _banner = null, _pill = null, _bannerT = 0, _openKey = '';

function _esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function _host() { return document.getElementById('ui-layer') || document.body; }

function _ensure() {
    if (!_pill || !_pill.isConnected) {
        _pill = document.createElement('button');
        _pill.id = 'board-event-pill';
        _pill.type = 'button';
        _pill.className = 'bfont';
        _pill.setAttribute('aria-expanded', 'false');
        _pill.addEventListener('click', e => {
            e.stopPropagation();
            const open = _pill.classList.toggle('bep-open');
            _pill.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
        // In the status row under the round pill (css/forks.css).
        (document.getElementById('status-row') || _host()).appendChild(_pill);
    }
    if (!_banner || !_banner.isConnected) {
        _banner = document.createElement('div');
        _banner.id = 'board-event-banner';
        _banner.setAttribute('role', 'status');
        _host().appendChild(_banner);
    }
}

/** The pill for the events in play (`[]` hides it). */
export function render(events) {
    if (typeof document === 'undefined') return;
    _ensure();
    if (!events || !events.length) { _pill.style.display = 'none'; _openKey = ''; return; }
    const key = events.map(e => e.id).join(',');
    if (key !== _openKey) { _pill.classList.remove('bep-open'); _pill.setAttribute('aria-expanded', 'false'); _openKey = key; }
    _pill.innerHTML = events.map(e =>
        `<span class="bep-row"><span class="bep-ic">${e.icon}</span><span class="bep-name">${_esc(e.name.toUpperCase())}</span>` +
        `<span class="bep-desc">${_esc(e.shortDesc)}</span></span>`).join('');
    _pill.setAttribute('aria-label', events.map(e => `${e.name}: ${e.shortDesc}`).join(' '));
    _pill.style.display = 'flex';
}

/** The "this round" banner, once, when the event starts. */
export function announce(events) {
    if (typeof document === 'undefined' || !events || !events.length) return;
    _ensure();
    _banner.innerHTML = `<div class="beb-kicker bfont">BOARD EVENT · THIS ROUND</div>` + events.map(e =>
        `<div class="beb-line"><span class="beb-ic">${e.icon}</span><span><b class="bfont">${_esc(e.name.toUpperCase())}</b><br>${_esc(e.shortDesc)}</span></div>`).join('');
    _banner.classList.remove('beb-on');
    void _banner.offsetWidth;
    _banner.classList.add('beb-on');
    clearTimeout(_bannerT);
    _bannerT = setTimeout(() => _banner && _banner.classList.remove('beb-on'), BANNER_MS);
}

export function bannerUp() { return !!(_banner && _banner.classList.contains('beb-on')); }
