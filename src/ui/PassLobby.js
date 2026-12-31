// ============================================================
// PASS LOBBY: the Host Pass in an online room: the host's panel, and the lobby
// dressed in what they chose on every phone. Loaded only while SITE.on.pass and
// never in an app; looks only (src/biz/pass.js). Each phone checks the note itself.
// ============================================================
import * as Session from '../net/NetSession.js';
import * as Pass from '../biz/pass.js';
import * as P from '../biz/passroom.js';

export function init() {
    let look = null, panelFor = '', turn = 0;
    const paint = () => { const sheet = document.querySelector('.lobby-sheet'); if (!sheet) return; P.dress(sheet, look); let t = sheet.querySelector('.room-name'); if (!t && look?.name) { t = document.createElement('p'); t.className = 'room-name bfont'; sheet.querySelector('.lobby-code-row').after(t); } P.greet(t, look); document.querySelectorAll('#lobby-seats .ls-num').forEach((d, i) => { d.querySelector('.biz-wear')?.remove(); const w = look && i < Session.seatCount() && Pass.wearing(look.wear); if (w) { d.style.position = 'relative'; d.append(w); } }); };
    const panel = () => { const code = Session.isHost() ? Session.code() : ''; if (code === panelFor) return; document.querySelectorAll('.biz-pass').forEach(e => e.remove()); panelFor = code || ''; if (!code) return; const p = P.panel({ room: code, changed: Session.setPass, cls: { box: 'lobby-pass', head: 'lobby-label bfont', go: 'btn-primary bfont', quiet: 'mg-arcade-btn bfont', field: 'lobby-input' } }); if (p) document.querySelector('.lobby-actions').before(p); };
    Session.on('pass', async sent => { const mine = ++turn, l = await P.seen(sent, Session.code()); if (mine === turn) { look = l; paint(); } });
    Session.on('roster', () => { panel(); setTimeout(paint, 0); }); Session.on('status', () => setTimeout(panel, 0)); panel();
}
