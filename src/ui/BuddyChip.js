// ============================================================
// BUDDY CHIP — where the buddy is, always on screen
// ============================================================
// Players said they "never really know where the buddy is". The buddy report
// says it once a round and then goes away; this line under the round pill says
// it for as long as a buddy is on the board: which buddy, which part of the
// board, and how many spaces the player whose turn it is has to go to reach
// them. It stacks under the Star line (Star Territory) and the tide chip
// (Tidal Isles) rather than on top of them, and pushes the bounty chip down.
//
// Also here: the BUDDY ARRIVES banner, which names a new buddy and where they
// are while the camera holds on them (Fx 'buddyAppear', so every phone shows
// it), before the buddy report card asks for a press.
//
// Distances are board steps forward taking BOTH roads at every junction — the
// same walk as GameController.stepsFrom, so it agrees with where the game
// itself thinks the buddy is reachable from.

import { state } from '../core/GameState.js';
import * as ActiveMap from '../config/ActiveMap.js';
import { ALLIES } from '../config/GameConfig.js';
import { SCENE } from '../config/SceneTiming.js';

const CSS = `
#buddy-chip {
    position: absolute; top: calc(var(--hud-h) + 50px); left: 50%; transform: translateX(-50%);
    z-index: 18; pointer-events: none;
    display: none; align-items: center; gap: 8px;
    background: rgba(40,26,2,.9); border: 1.5px solid rgba(251,191,36,.75);
    border-radius: 16px; padding: 4px 14px 4px 9px;
    font-family: 'Nunito', system-ui, sans-serif; font-weight: 800;
    font-size: calc(13px * var(--ts, 1)); color: #fde68a; letter-spacing: .3px; line-height: 1.25;
    box-shadow: 0 0 16px rgba(251,191,36,.28);
    max-width: calc(100vw - 24px);
}
/* Two short lines rather than one long one: on a phone the single line ran
   off the edge before it reached the distance, which is the part you need.
   Its height is 11 px of padding and border plus two 1.25-line rows of
   13 px x --ts, which is what the bounty chip's offsets below make room for. */
#buddy-chip .bc-ic { font-size: calc(22px * var(--ts, 1)); line-height: 1; flex: none; }
#buddy-chip .bc-txt { display: flex; flex-direction: column; min-width: 0; }
#buddy-chip .bc-l1 { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#buddy-chip .bc-name { color: #fff; }
#buddy-chip .bc-dist { color: #fbbf24; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#buddy-chip .bc-sep { opacity: .5; }
body[data-hud-mode="solo"] #buddy-chip { top: calc(var(--rival-h) + 50px); }
body[data-star="1"] #buddy-chip, body[data-tide="1"] #buddy-chip { top: calc(var(--hud-h) + 84px); }
body[data-hud-mode="solo"][data-star="1"] #buddy-chip,
body[data-hud-mode="solo"][data-tide="1"] #buddy-chip { top: calc(var(--rival-h) + 84px); }
body[data-buddy="1"] #ui-layer #contracts-strip { top: calc(var(--hud-h) + 67px + 33px * var(--ts, 1)); }
body[data-hud-mode="solo"][data-buddy="1"] #ui-layer #contracts-strip { top: calc(var(--rival-h) + 67px + 33px * var(--ts, 1)); }
body[data-buddy="1"][data-star="1"] #ui-layer #contracts-strip,
body[data-buddy="1"][data-tide="1"] #ui-layer #contracts-strip { top: calc(var(--hud-h) + 101px + 33px * var(--ts, 1)); }
body[data-hud-mode="solo"][data-buddy="1"][data-star="1"] #ui-layer #contracts-strip,
body[data-hud-mode="solo"][data-buddy="1"][data-tide="1"] #ui-layer #contracts-strip { top: calc(var(--rival-h) + 101px + 33px * var(--ts, 1)); }
.tabletop-p2-turn #buddy-chip { transform: translateX(-50%) rotate(180deg); }

#buddy-arrive {
    position: fixed; left: 50%; transform: translateX(-50%); z-index: 185; pointer-events: none;
    bottom: calc(var(--hud-h, 120px) + 22px); width: min(92vw, 400px);
    display: none; align-items: center; gap: 12px;
    background: rgba(28,18,2,.92); border: 2px solid #fbbf24; border-radius: 18px; padding: 12px 16px;
    box-shadow: 0 12px 30px rgba(0,0,0,.55), 0 0 30px -8px rgba(251,191,36,.7); color: #fff;
    animation: baIn .35s ease-out;
}
#buddy-arrive .ba-ic { font-size: 40px; line-height: 1; flex: none; }
#buddy-arrive .ba-tag { font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; font-size: 15px; letter-spacing: 2px; color: #fbbf24; }
#buddy-arrive .ba-name { font-family: 'Bebas Neue', 'Arial Narrow', Impact, sans-serif; font-size: 28px; letter-spacing: 1.5px; line-height: 1.05; }
#buddy-arrive .ba-where { font-family: 'Nunito', system-ui, sans-serif; font-weight: 800; font-size: 15px; color: #fde68a; line-height: 1.3; }
.tabletop-p2-turn #buddy-arrive { bottom: auto; top: calc(var(--hud-h, 120px) + 22px); transform: translateX(-50%) rotate(180deg); }
@keyframes baIn { from { opacity: 0; transform: translateX(-50%) translateY(14px); } to { opacity: 1; transform: translateX(-50%) translateY(0); } }
body.reduce-motion #buddy-arrive { animation: none; }
`;

let _css = false;
function _style() {
    if (_css) return;
    _css = true;
    const st = document.createElement('style');
    st.id = 'buddy-chip-css';
    st.textContent = CSS;
    document.head.appendChild(st);
}

function _chipEl() {
    let el = document.getElementById('buddy-chip');
    if (el) return el;
    // In the status row under the round pill (css/forks.css), beside the
    // tide and the bounties, not a second line across the board.
    const host = document.getElementById('status-row') || document.getElementById('ui-layer');
    if (!host) return null;
    _style();
    el = document.createElement('div');
    el.id = 'buddy-chip';
    el.setAttribute('role', 'status');
    host.appendChild(el);
    return el;
}

/** Board steps forward from `from` to every space, both roads at each fork. */
export function stepsFrom(from) {
    const G = ActiveMap.graph() || {};
    const dist = {};
    if (!G[from]) return dist;
    dist[from] = 0;
    let frontier = [from];
    for (let d = 1; frontier.length && d < 400; d++) {
        const next = [];
        for (const id of frontier) for (const n of (G[id]?.next || [])) {
            if (dist[n] !== undefined) continue;
            dist[n] = d; next.push(n);
        }
        frontier = next;
    }
    return dist;
}

/** What the chip says: { type, name, icon, where, steps, from } or null. */
export function info() {
    const b = state.allyOnMap;
    if (!b || !ActiveMap.isGraph() || !ActiveMap.has('buddies')) return null;
    const a = ALLIES[b.allyType];
    if (!a) return null;
    const where = ActiveMap.regionName(ActiveMap.graph()?.[b.nodeId]?.district) || 'the board';
    const p = state.players?.[state.activePlayer];
    const d = p ? stepsFrom(p.pos)[b.nodeId] : undefined;
    return { type: b.allyType, name: a.name, icon: a.icon || '🤝', where, node: b.nodeId,
             steps: d === undefined ? null : d, from: p ? p.name : '' };
}

function _distText(i) {
    if (i.steps === null) return 'out of reach this lap';
    if (i.steps === 0) return `${i.from} is there`;
    return `${i.steps} space${i.steps === 1 ? '' : 's'} from ${i.from}`;
}

// The chip's own short form: "18 away", "here", "out of reach".
function _distShort(i) {
    if (i.steps === null) return 'out of reach';
    if (i.steps === 0) return 'here';
    return `${i.steps} away`;
}

let _last = '';
/** Repaint. Called from UIManager.updateUI(), which runs on every turn change. */
export function update() {
    const i = state.gameStarted ? info() : null;
    const el = i ? _chipEl() : document.getElementById('buddy-chip');
    if (!i) {
        if (el) el.style.display = 'none';
        delete document.body.dataset.buddy;
        _last = '';
        return;
    }
    if (!el) return;
    // One short line (Caleb, Dec 21: "pretty free from pop ups"): the buddy
    // and how far. The whole sentence, with where, is its label and tooltip.
    const html = `<span class="bc-ic">${i.icon}</span><span class="bc-txt">`
        + `<span class="bc-l1"><span class="bc-name">${i.name.replace(/^The /, '')}</span> <span class="bc-sep">·</span> `
        + `<span class="bc-dist">${_distShort(i)}</span></span></span>`;
    if (html !== _last) {
        el.innerHTML = html; _last = html;
        const full = `Buddy: ${i.name}, ${i.where}, ${_distText(i)}`;
        el.setAttribute('aria-label', full); el.title = full;
    }
    el.style.display = 'flex';
    document.body.dataset.buddy = '1';
}

// ---- The arrival banner ------------------------------------------------------

let _arriveTimer = null;
function _arriveEl() {
    let el = document.getElementById('buddy-arrive');
    if (el) return el;
    _style();
    el = document.createElement('div');
    el.id = 'buddy-arrive';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<span class="ba-ic"></span><span><div class="ba-tag">A NEW BUDDY APPEARED</div>'
        + '<div class="ba-name"></div><div class="ba-where"></div></span>';
    document.body.appendChild(el);
    return el;
}

/**
 * "A NEW BUDDY APPEARED · THE BANKER · Back Alley, 6 spaces from Ana". Shown
 * for SCENE.BUDDY_ARRIVAL while the camera holds on them; the host's Director
 * waits the same beat before the buddy report card goes up. Named by data
 * (node id, buddy type), so a phone that joined draws the same words.
 */
export function showArrival(node, type) {
    const a = ALLIES[type];
    if (!a) return;
    const el = _arriveEl();
    const where = ActiveMap.regionName(ActiveMap.graph()?.[node]?.district) || 'the board';
    const p = state.players?.[state.activePlayer];
    const d = p ? stepsFrom(p.pos)[node] : undefined;
    el.querySelector('.ba-ic').textContent = a.icon || '🤝';
    el.querySelector('.ba-name').textContent = (a.name || 'A buddy').toUpperCase();
    el.querySelector('.ba-where').textContent = `Waiting in ${where}`
        + (d === undefined ? '.' : d === 0 ? ` — ${p.name} is right there.` : ` — ${d} space${d === 1 ? '' : 's'} from ${p.name}.`);
    el.style.display = 'flex';
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(_arriveTimer);
    // The buddy report replaces it (UIManager.showBuddyReport hides it); this is
    // only the fallback for a phone that never gets the report.
    _arriveTimer = setTimeout(hideArrival, SCENE.BUDDY_ARRIVAL + 2500);
}

export function hideArrival() {
    clearTimeout(_arriveTimer); _arriveTimer = null;
    const el = document.getElementById('buddy-arrive');
    if (el) el.style.display = 'none';
}

export function arrivalShowing() {
    const el = document.getElementById('buddy-arrive');
    return !!el && el.style.display === 'flex';
}
