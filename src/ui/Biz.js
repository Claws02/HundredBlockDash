// ============================================================
// BIZ: where the game meets the code it shares with CLAW's other games (src/biz):
// counting, sharing, moving saves, the Host Pass. None of it is needed to play, so
// it is loaded once the first screen is up, and if it can't be, only it is missing.
//
//   boot(search)      once, at the end of main.js
//   mark(what)        a number for the private player counts: 'first' 'finish' 'room' 'join' 'share'
//   matchWon(r)       the SHARE button on the win screen
//   gamePlayed(type)  the same after a game in the arcade, as a line above the list
// The Host Pass in a room is PassLobby.js, loaded only while SITE.on.pass.
// ============================================================
import { SITE } from '../site.js';
import { homeLink, native } from '../biz/address.js';
import * as UIManager from './UIManager.js';

let _count = null, _share = null; const _early = [];
export const mark = what => { if (_count) _count.mark(what); else if (_early.length < 40) _early.push(what); };

async function _lib() {
    if (!SITE.on.share) return null;
    if (!_share) { const S = await import('../biz/share.js'); S.setup({ say: t => UIManager.toast(t, '#f5c842'), look: { back: '#1a0b2e', ink: '#ffffff', bright: '#ffd23f', font: 'Nunito, system-ui, sans-serif', head: "'Bebas Neue', Nunito, sans-serif" }, onShared: () => mark('share') }); _share = S; }
    return _share;
}
const _put = (host, r, before = null) => { host.querySelectorAll('.share-btn').forEach(b => b.remove()); _lib().then(S => { if (S && host.isConnected && !host.querySelector('.share-btn')) host.insertBefore(S.button(r, { label: '📤 SHARE', cls: 'share-btn bfont' }), before && before.parentNode === host ? before : null); }).catch(() => {}); };

/** r: { board, players, tie, score } (no player's name goes on the picture: whoever shares it adds that if they want) */
export function matchWon(r) {
    mark('finish'); const inner = document.getElementById('win-inner'); if (!inner || !SITE.on.share) return;
    _put(inner, { title: `Hundred Block Dash · ${r.board}`, big: r.tie ? 'It’s a tie!' : r.score, line: `${r.players} players, one board. Your turn?`, link: homeLink('share') }, document.getElementById('win-body'));
}
// This one's name belongs to a film's bikes, and no picture of ours may borrow it.
const _title = t => (t === 'LIGHT CYCLES' ? 'Neon Trails' : String(t).toLowerCase().replace(/(^|[\s(-])([a-z])/g, (m, a, b) => a + b.toUpperCase()));
export function gamePlayed(type, info, line) {
    mark('finish'); const over = document.getElementById('mg-select-overlay'); if (!over || !SITE.on.share) return;
    over.querySelector('.result-strip')?.remove(); const el = document.createElement('div'); el.className = 'result-strip'; el.setAttribute('role', 'status'); const b = document.createElement('b'); b.textContent = `${info.icon} ${line}`; el.append(b); over.querySelector('.mg-sel-header').after(el);
    _put(el, { title: `${_title(info.title)} · Hundred Block Dash`, big: line, link: SITE.on.links ? `${homeLink('share')}&play=${type}` : homeLink('share') });
}

export function boot(search) {
    const go = async () => {
        try { await _lib(); } catch (e) { /* the share buttons try again themselves */ }
        try { if (SITE.on.counts && SITE.counts) { const C = await import('../biz/count.js'); C.start(search); _count = C; _early.splice(0).forEach(C.mark); } else { _count = { mark() {} }; _early.length = 0; } } catch (e) { /* not counted */ }
        try { if (SITE.on.pass && SITE.pass.url && SITE.pass.key && !native()) (await import('./PassLobby.js')).init(); } catch (e) { /* rooms work without it */ }
        try { if (SITE.on.move) (await import('../biz/handoff.js')).leave(); } catch (e) { /* the old address stays the game */ }
    };
    if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 4000 }); else setTimeout(go, 1200);
}
