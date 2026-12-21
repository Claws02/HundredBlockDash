// ============================================================
// UI MANAGER — HUD, toasts, space card, map, branch choice, allies
// Reads GameState; never contains game rules.
// ============================================================

import { state } from '../core/GameState.js';
import * as Commands from '../core/Commands.js';
import * as Scenes from './Scenes.js';
import { ITEMS, ALLIES, ALLY_TURNS, SPACE_META, SPACE_DESCS, DISTRICT_BIOMES, HQ_META, CHAR_ICONS,
         getActiveRealms, HBD_FINISH_BONUS, CITY_DEFAULT_ROUNDS,
         hbdSpaceLabel, getRealmForSpace, PLAYER_SLOTS } from '../config/GameConfig.js';
import { COUNTED_TYPES } from '../config/ContractPool.js';
import { SCENE } from '../config/SceneTiming.js';
import * as DualRead from './DualRead.js';
import { toneFor, applyTone } from './CardTone.js';
import { getPos, getTileMeshes, setMapCameraTarget, setMapOverview, setMapFrame, mapCamera, onResize, getCamera,
         clampMapTarget, worldToScreen, focusJunction, clearJunctionFocus,
         showJunctionMarkers, junctionMarkerScreens } from '../engine/Renderer.js';
import * as ActiveMap from '../config/ActiveMap.js';
import * as Stars from '../core/Stars.js';
import * as Tide from '../core/Tide.js';
import { MAP_REGISTRY } from '../config/MapRegistry.js';
import * as Storage from '../core/Storage.js';
import { roundInfo, cityStretchLen, stretchBannerText } from '../core/Rounds.js';
import * as Settings from '../core/Settings.js';
import * as HudLook from './HudLook.js';
import * as JunctionGuide from './JunctionGuide.js';
import * as ForkMap from './ForkMap.js';
import * as MapGestures from './MapGestures.js';
import * as Toasts from './Toasts.js';
import * as BuddyChip from './BuddyChip.js';

let _controller = null;
const _coinTargets = [];
const _coinCurrent = [];
let   _coinFrame   = null;

// Path choice overlay — one stored callback handles both branch choice and Cabbie picker
let _pathChoiceCb = null;

// Ally modal callbacks
let _allyEncounterCb = null;
let _allyStealCb     = null;

const raycaster = new THREE.Raycaster();
const mouse     = new THREE.Vector2();

export function init(controller) {
    _controller = controller;
    _initBackground();
    _wireMapEvents();
    _wireSwipeEvents();
    _wireBranchChoiceEvents();
    _wireJunctionEvents();
    _wirePanelEvents();
    _wireAllyModalEvents();
    window.addEventListener('resize', onResize);
}

// ---- HUD ----

// ============================================================
// HUD LAYOUT — two seats, or three-to-four
// ============================================================
// Two players get the layout the game shipped with: a full bar pinned to each
// edge of the screen, one per seat. That is what tabletop needs (the top bar is
// rotated 180° for the player on the far side) and what every existing QA probe
// reads, so it is left exactly as it was.
//
// Three or four seats do not fit that way — four full-height bars leave no
// board. So above two, and in online play at any count, the HUD switches to
// ONE full bar for the seat this device is playing, plus a compact strip of
// rival chips along the top. It is also the correct shape for online: on your
// phone you are always the player at the bottom.
function hudMode() {
    return (state.playStyle === 'online' || state.players.length > 2) ? 'solo' : 'duo';
}

/**
 * Is seat `i` the player holding THIS device?
 *
 * Only ever true online. Every local mode passes one device around, so there is
 * no "you" to mark — labelling a seat as yours in pass-and-play would be a lie
 * for three turns out of four.
 */
export function isMySeat(i) {
    return typeof state.localSeat === 'number' && state.localSeat === i;
}

// Which seat owns the full bar on THIS device. Online it is fixed — the seat
// this phone was given in the lobby. Locally the device is passed around, so it
// follows whoever is up.
export function focusSeat() {
    if (typeof state.localSeat === 'number' && state.players[state.localSeat]) return state.localSeat;
    return state.activePlayer;
}

// Where seat `i`'s coin readout lives right now: its own bar in duo mode or
// when it is the focus seat, otherwise its chip in the rival strip.
function _coinEl(i) {
    if (hudMode() === 'duo') return document.getElementById(`p${i + 1}-coins`);
    if (i === focusSeat())   return document.getElementById('p1-coins');
    return document.getElementById(`rival-coins-${i}`);
}

// The controls in an action row, and the dataset key each one answers to.
// Looked up by CLASS, never by the seat already on them: the whole point is
// that the seat is what changes.
const ROW_CONTROLS = [
    ['.roll-btn',   'roll'],
    ['.map-btn',    'map'],
    ['.items-btn',  'items'],
    ['.bounty-btn', 'bounties'],
    ['.cabbie-btn', 'cabbie'],
];

// Stamp an action row with the seat it acts for — or, with `seat === null`,
// take the seat off it entirely.
//
// That null case is not tidiness. `#p2-actions` comes BEFORE `#p1-actions` in
// the document, so while it still carried `data-roll="1"` a plain
// `querySelector('[data-roll="1"]')` returned the hidden row's button and every
// caller concluded there was no roll button on screen. In a three- or
// four-player match that is a soft lock on the first turn seat 1 takes.
function _assignRow(dom, seat) {
    const row = document.getElementById(`p${dom}-actions`);
    if (!row) return;
    ROW_CONTROLS.forEach(([sel, key]) => {
        const b = row.querySelector(sel);
        if (!b) return;
        if (seat === null) delete b.dataset[key];
        else b.dataset[key] = String(seat);
    });
}

// Paint one full HUD bar. `dom` is which bar (1 = bottom, 2 = top), `seat` is
// whose data goes in it. In duo mode those are the same number; in solo mode
// bar 1 carries whichever seat this device is playing.
function _paintBar(dom, seat) {
    const p = state.players[seat];
    if (!p) return;
    const isActive = seat === state.activePlayer;

    // The bag is drawn as its slots, empty ones included, so "room for two
    // more" reads at a glance (HudLook).
    document.getElementById(`p${dom}-inv`).innerHTML = HudLook.invSlotsHTML(p.inv);
    const bar = document.getElementById(`hud-p${dom}`);
    bar.classList.toggle('active-turn', isActive);
    bar.classList.toggle('hud-bot', !!p.isBot);
    HudLook.paintPortrait(document.getElementById(`hud-port-p${dom}`), seat, p);
    // The badge said YOUR TURN on every bar, including the bot's while it was
    // playing (RELEASE_AUDIT UX-05). It speaks to whoever holds this device.
    const badge = bar.querySelector('.hud-turn-badge');
    if (badge) {
        const online = typeof state.localSeat === 'number';
        badge.textContent = p.isBot ? 'THINKING…' : (online && !isMySeat(seat)) ? 'THEIR TURN' : 'YOUR TURN';
    }
    // A custom property, not the border colours directly: each bar accents a
    // different edge and the other three sides are the panel's own hairline.
    // Setting borderTopColor/borderBottomColor here repainted that hairline too.
    bar.style.setProperty('--seat', PLAYER_SLOTS[seat].hex);

    // The action row belongs to the SEAT, not to the bar it is drawn under, so
    // its buttons carry the seat on their dataset and main.js reads it at click
    // time. In solo mode that is how the bottom row acts for seat 2 or 3.
    const row = document.getElementById(`p${dom}-actions`);
    row.style.display = (isActive && state.gameState === 'PRE_ROLL' && !p.isBot) ? 'flex' : 'none';
    _assignRow(dom, seat);

    // The bag carries its own count. Players were reaching the end of a
    // match holding three unused items because nothing on screen said they
    // had any — the button looked identical full or empty.
    const itemsBtn = row.querySelector('.items-btn');
    if (itemsBtn) {
        // Only the label span — the button also holds its icon, and
        // rewriting textContent would throw both away.
        const tx = itemsBtn.querySelector('.ba-tx');
        if (tx) tx.textContent = p.inv.length ? `ITEMS ${p.inv.length}` : 'ITEMS';
        itemsBtn.classList.toggle('empty', p.inv.length === 0);
    }

    document.getElementById(`p${dom}-pos-badge`).textContent = _posLabel(p);
    HudLook.paintProgress(bar, dom, p);
    _paintStars(dom, p);
    _updateAllySlots(dom - 1, p);

    // The map view works on both boards, so the button is always available
    // on your own turn. (It used to be a dead control on HBD.)
    const mapBtn = row.querySelector('.map-btn');
    if (mapBtn) mapBtn.style.display = '';

    // Bounties are a City Circuit rule, so the button only exists there.
    const bqBtn = row.querySelector('.bounty-btn');
    if (bqBtn) bqBtn.style.display = ActiveMap.has('bounties') ? '' : 'none';

    // Show Cabbie button if player has Cabbie ally and hasn't used it this round
    const cabbieBtn = row.querySelector('.cabbie-btn');
    if (cabbieBtn) {
        const hasCabbie = p.allies.some(a => a.type === 'cabbie') && !p.cabbieUsedThisRound;
        cabbieBtn.style.display = (isActive && state.gameState === 'PRE_ROLL' && !p.isBot && hasCabbie) ? '' : 'none';
    }
}

/**
 * The swipe-to-roll zone, decided from state rather than announced.
 *
 * `showSwipeZone()` is called from exactly one place — `startPreRoll()`, deep
 * inside the turn engine — and a networked client never enters that engine.
 * So the joined player had a ROLL button that worked and a swipe that did
 * nothing, because the zone it needs was never armed. Reported as "the player
 * that joined isn't able to swipe to roll".
 *
 * Online it is derived here instead, from facts every device already has: it is
 * my seat, it is my turn, and the game is waiting for a roll. Offline nothing
 * changes — the imperative calls still own it, because the device is in front
 * of whoever is up and the existing flow is what every QA probe reads.
 */
function _updateSwipeZone() {
    if (state.playStyle !== 'online') return;
    const zone = document.getElementById('swipe-zone');
    if (!zone) return;
    const p = state.players[state.activePlayer];
    const mine = isMySeat(state.activePlayer);
    const armed = mine && state.gameState === 'PRE_ROLL' && !!p && !p.isBot
                  && !document.body.classList.contains('modal-open');
    zone.classList.toggle('act', armed);
}

// Watching somebody else's turn used to be a still board and no explanation.
// The snapshot already carries everything needed to narrate it — whose turn it
// is and what beat the game is on — so this needs no new messages: it is read
// off state that was arriving anyway.
//
// Online only. On your own turn the controls say what to do, and in every local
// mode the device is in front of whoever is up.
const WAITING_FOR = {
    ROLLING:  n => `🎲 ${n} is rolling…`,
    MOVING:   n => `${n} is on the move`,
    SHOP:     n => `🏪 ${n} is at the shop`,
    GATE:     n => `🚪 ${n} is at the gate`,
    BRANCH:   n => `${n} is choosing a road`,
    PRE_ROLL: n => `Waiting for ${n} to roll`,
    MINIGAME: n => 'Minigame in progress',
    MINIGAME_INTRO: () => 'Minigame starting',
};

function _updateWaitingLine() {
    const el = document.getElementById('net-waiting');
    if (!el) return;
    const tx = document.getElementById('net-waiting-tx');
    const p  = state.players[state.activePlayer];
    const mine = isMySeat(state.activePlayer);
    const online = state.playStyle === 'online';
    const phrase = WAITING_FOR[state.gameState];
    // Never over a card the player has to read or press.
    const modalUp = document.body.classList.contains('modal-open');
    const on = online && !mine && !modalUp && !!p && !!phrase;
    el.style.display = on ? '' : 'none';
    if (!on) return;
    el.style.setProperty('--nw', PLAYER_SLOTS[p.id].hex);
    if (tx) tx.textContent = phrase(p.name);
}

// Where a player is, in the words that board uses.
function _posLabel(p) {
    if (ActiveMap.isLinear()) {
        // Read the finish from the live layout — a 50- or 75-block run never
        // reaches space 99, so a hardcoded 99 never showed "FINISHED!".
        const finish = state.hbd ? state.hbd.finish : 99;
        return typeof p.pos === 'number'
            ? (p.pos >= finish ? 'FINISHED!' : `Block ${p.pos} / ${finish}`)
            : 'Block 0';
    }
    const node = ActiveMap.graph()[p.pos];
    const key  = node?.district || 'ring';
    return DISTRICT_BIOMES[key]?.name || ActiveMap.regionName(key) || key;
}

// STARS ARE THE SCORE, so they are drawn where the score goes — beside the
// coins, at coin size. The Shard count rides along in smaller type, because it
// is the secondary lane and reading it as a second currency at equal weight is
// what would make the board confusing.
//
// Both elements are stood down entirely on a board with no Offices rather than
// left empty: an element that is present but blank is how a stale readout ends
// up on screen after a rematch on a different map.
function _paintStars(dom, p) {
    const el = document.getElementById(`p${dom}-stars`);
    if (!el) return;
    if (!Stars.enabled()) { el.style.display = 'none'; el.innerHTML = ''; return; }
    el.style.display = 'flex';
    const need = Stars.shardsPerStar();
    const shards = p.shards || 0;
    el.innerHTML = `⭐ ${p.stars || 0}` +
        (shards ? `<span class="hs-shards">✨${shards}/${need}</span>` : '');
}

/**
 * WHERE THE STAR IS — the permanent line under the round counter.
 *
 * Rule 1 of the Star system is that the live Star's location is never hidden.
 * A toast is hidden the moment it scrolls, so this is a fixed strip: which
 * Office holds it, how far the player whose turn it is has to ride, and what
 * the bond will cost them when they get there.
 */
export function updateStarStrip() {
    const el = document.getElementById('star-strip');
    if (!el) return;
    if (!Stars.enabled()) {
        el.style.display = 'none';
        document.body.removeAttribute('data-star');
        return;
    }
    document.body.dataset.star = '1';
    el.style.display = 'flex';
    const at = Stars.liveNode();
    if (!at) { el.innerHTML = '⭐ <b>No Star in the Territory</b>'; return; }
    const region = ActiveMap.regionName(ActiveMap.regionOf(at));
    const p = state.players[focusSeat()] || state.players[state.activePlayer];
    const steps = p ? Stars.stepsToStar(p) : Infinity;
    const price = p ? Stars.priceFor(p) : 0;
    const dist = Number.isFinite(steps) ? `<span class="ss-dist">${steps} spaces</span>` : '';
    const bond = p ? `<span class="ss-dist">bond ${price}</span>` : '';
    el.innerHTML = `⭐ <b>${region} Office</b> ${dist} ${bond}`;
}

// The compact strip: one chip per rival, in seat order so nothing jumps around
// between turns. Carries the four things you actually check on someone else —
// who, how rich, how many items, and whether it is their go.
function _paintRivalStrip(focus) {
    const host = document.getElementById('hud-rivals');
    if (!host) return;
    host.innerHTML = state.players.filter(p => p.id !== focus).map(p => {
        const slot = PLAYER_SLOTS[p.id];
        const up   = p.id === state.activePlayer ? ' rival-up' : '';
        const bot  = p.isBot ? '<span class="bot-badge">BOT</span>' : '';
        const bag  = p.inv.length ? `<span class="rc-bag">🎒${p.inv.length}</span>` : '';
        const bud  = (ActiveMap.has('bounties') && p.allies.length)
            ? `<span class="rc-bud">${p.allies.map(a => ALLIES[a.type]?.icon || '?').join('')}</span>` : '';
        // A rival chip is by definition not you, so no YOU badge here — but the
        // strip is also where a spectator sees the whole table, so the seat
        // this device plays is marked when it somehow appears (it does not
        // today; the guard is here so it cannot start lying if it ever does).
        const me = isMySeat(p.id) ? '<span class="you-badge">YOU</span>' : '';
        // Two lines beside the portrait — who, then coins / bag / where — so
        // three rivals share one phone-width row instead of scrolling.
        return `<div class="rival-chip${up}" style="--rc:${slot.hex}">` +
               HudLook.portraitHTML(p.id, p) + bot +
               `<span class="rc-txt"><span class="rc-name"><span class="hn-ic">${slot.icon} </span>${p.name}${me}</span>` +
               `<span class="rc-meta"><span class="rc-coins">💰<span id="rival-coins-${p.id}">${p.coins}</span></span>` +
               `${bag}${bud}<span class="rc-pos">${_posLabel(p)}</span></span></span></div>`;
    }).join('');
}

export function updateUI() {
    const mode = hudMode();
    document.body.dataset.hudMode = mode;

    // Coin readouts animate for every seat, wherever that seat is drawn.
    state.players.forEach((p, i) => {
        if (_coinTargets[i] !== p.coins) animateCoinDisplay(i, p.coins);
    });

    if (mode === 'duo') {
        document.getElementById('hud-p2').style.display = '';
        const strip = document.getElementById('hud-rivals');
        if (strip) strip.innerHTML = '';
        _paintBar(1, 0);
        _paintBar(2, 1);
    } else {
        // One bar, always at the bottom, always this device's player. The
        // second bar and its action row are stood down entirely — leaving them
        // hidden but populated is how a stale ROLL button ends up live.
        document.getElementById('hud-p2').style.display = 'none';
        document.getElementById('p2-actions').style.display = 'none';
        _assignRow(2, null);
        const f = focusSeat();
        // The bottom bar changes owner every turn in local hot-seat, so the
        // name on it has to be repainted here rather than once at match start.
        _paintBar(1, f);
        setPlayerNames();
        _paintRivalStrip(f);
    }

    _updateSwipeZone();
    _updateWaitingLine();
    updateShieldMarker();
    updateStarStrip();
    BuddyChip.update();       // where the buddy is, under the Star line / tide chip

    if (state.gameState === 'PRE_ROLL' || state.gameState === 'ACKNOWLEDGE') {
        updateContracts();
    }
    updateRoundReadout();

    applyOrientation();
}

// The persistent round counter. Part of updateUI(), and called on its own when
// a round banner goes up — those take the screen before the turn's HUD refresh,
// and the counter behind them should already say the round they announce.
export function updateRoundReadout() {
    if (ActiveMap.has('roundLimit')) {
        updateRoundCounter(state.currentRound, state.cityRounds || CITY_DEFAULT_ROUNDS);
    } else {
        const el = document.getElementById('round-counter');
        // Keep the +finish-bonus goal visible at all times so players know the
        // race to the Crown is worth a big coin boost (even though coins win).
        // It says ROUND, like City and like the turn banner: one word for the
        // same thing everywhere it is on screen.
        if (el) {
            const ri = roundInfo();
            el.innerHTML = HudLook.roundPillHTML(`ROUND ${ri.round}`, `  ·  🏁 Crown +${HBD_FINISH_BONUS}`);
            el.classList.toggle('rc-stretch', ri.stretch);
            el.classList.remove('rc-final');
        }
    }
}

// ---- Screen orientation ----
//
// In tabletop mode the device lies flat between two players, so everything the
// ACTIVE player has to read must be rotated to face them. This used to be a
// single line at the bottom of updateUI(), which meant any scene that didn't
// call updateUI() — the gate overlay above all — kept whatever rotation was
// last applied. The gate then presented Player 1's dice roll upside-down.
//
// Call this on entry to every scene that shows text, not just on HUD refresh.
export function applyOrientation() {
    if (state.playStyle !== 'tabletop') {
        document.body.classList.remove('tabletop-p2-turn');
        return;
    }
    document.body.classList.toggle('tabletop-p2-turn', state.activePlayer === 1);
}

// Force the orientation to a specific player — used when a scene belongs to
// someone who isn't `state.activePlayer` yet (the gate reads its player from
// the overlay's dataset, and minigame results belong to the winner).
export function orientTo(playerIdx) {
    if (state.playStyle !== 'tabletop') return;
    document.body.classList.toggle('tabletop-p2-turn', playerIdx === 1);
}

// ---- Shield marker -----------------------------------------------------------
//
// A Shield is bought and used a turn or more before the hit it stops, and
// nothing on screen said you were still carrying an active one: `_shielded` is
// a flag, and the item leaves the bag the instant it is used, so the ITEMS
// count drops and the bag looks empty. Players re-bought shields they already
// had up, and were surprised when a fine did nothing.
//
// Bottom-left corner, out of the way of the action buttons (which live on the
// right half) and the toast rail (centred). It belongs to the ACTIVE player, so
// in tabletop it flips with everything else.
export function updateShieldMarker() {
    const el = document.getElementById('shield-marker');
    if (!el) return;
    const p = state.players[state.activePlayer];
    // It lives outside #ui-layer (like the toast rail), so it has to respect the
    // same hide: a minigame, the gate and the win screen all take the whole
    // screen and hide the HUD, and a badge floating over them is a bug.
    const uiLayer = document.getElementById('ui-layer');
    const hudUp = !!uiLayer && getComputedStyle(uiLayer).display !== 'none';
    // The Bodyguard buddy is the same idea with a charge count, and hiding it
    // here while showing the item would be arbitrary. Item shield first — it is
    // the one with no other readout anywhere.
    const bg = p && p.allies ? p.allies.find(a => a.type === 'bodyguard' && a.shieldCharges > 0) : null;
    const on = hudUp && !!(p && (p._shielded || bg));
    el.style.display = on ? '' : 'none';
    if (!on) return;
    const tx = document.getElementById('shield-marker-tx');
    if (tx) {
        tx.textContent = p._shielded
            ? (bg ? `SHIELD UP · ${bg.shieldCharges} MORE` : 'SHIELD UP')
            : `BODYGUARD · ${bg.shieldCharges}`;
    }
}

function _updateAllySlots(playerIdx, p) {
    const slotsEl = document.getElementById(`p${playerIdx + 1}-ally-slots`);
    if (!slotsEl) return;
    if (!ActiveMap.has('bounties')) { slotsEl.innerHTML = ''; return; }
    const MAX = 2;
    let html = '';
    for (let i = 0; i < MAX; i++) {
        const a = p.allies[i];
        if (a) {
            const info = ALLIES[a.type] || {};
            html += `<div class="ally-slot-badge" title="${info.name || a.type} · ${a.turnsRemaining} turn${a.turnsRemaining === 1 ? '' : 's'} left">${info.icon || '?'}<span class="ally-turns">${a.turnsRemaining}</span></div>`;
        } else {
            html += `<div class="ally-slot-empty"></div>`;
        }
    }
    slotsEl.innerHTML = html;
}

// The name on each full bar. In duo mode that is seat 0 on the bottom and seat
// 1 on the top; in solo mode the bottom bar names whichever seat this device is
// playing and the top bar is not on screen at all.
export function setPlayerNames() {
    // For the crash reporter's scrubber: names are the one personal thing here.
    window.__hbdPlayerNames = state.players.map(p => p.name);
    const label = seat => {
        const p = state.players[seat];
        if (!p) return '';
        // The seat icon stays in the text (screen readers, probes) but the
        // portrait disc beside the name carries it visually.
        return `<span class="hn-ic">${PLAYER_SLOTS[seat].icon} </span>${p.name.toUpperCase()}` +
               (isMySeat(seat) ? '<span class="you-badge">YOU</span>' : '') +
               (p.isBot ? ' <span class="bot-badge">BOT</span>' : '');
    };
    const paint = (dom, seat) => {
        const el = document.getElementById(`hud-name-p${dom}`);
        if (!el || !state.players[seat]) return;
        el.innerHTML = label(seat);
        el.style.color = PLAYER_SLOTS[seat].hex;
        el.style.textShadow = `0 0 10px ${PLAYER_SLOTS[seat].hex}`;
    };
    if (hudMode() === 'duo') { paint(1, 0); paint(2, 1); }
    else                     { paint(1, focusSeat()); }
}

// ---- Round Counter ----

// `state.currentRound` counts rounds COMPLETED, not the round being played: it
// starts at 0 and is incremented at the close of each round. Printing it raw
// meant the opening round read "ROUND 0/12" and the final one "ROUND 11/12" —
// the counter was a round behind the game all the way through, and a match
// never showed its own last round as the last one.
//
// The number a player wants is the round they are IN, which is one more, capped
// so the final round reads 12/12 rather than 13/12.
export function displayRound(completed, total) {
    return Math.min((completed || 0) + 1, total || 1);
}

// In the last stretch the counter also says how many rounds are left (this one
// included) and warms up, so the end of the match is visible on every turn and
// not only in the one banner that announced it.
export function updateRoundCounter(current, total) {
    const el = document.getElementById('round-counter');
    if (!el) return;
    const max  = total || 20;
    const left = Math.max(1, max - (current || 0));
    const final   = left === 1;
    const stretch = left <= cityStretchLen(max);
    // Same words as ever (the turn banner and the probes read them); the
    // markup only lets the numbers be drawn bigger than the label.
    el.innerHTML = final   ? HudLook.roundPillHTML(`FINAL ROUND ${max}/${max}`, '')
                 : stretch ? HudLook.roundPillHTML(`ROUND ${displayRound(current, max)}/${max}`, ` · ${left} LEFT`)
                 : HudLook.roundPillHTML(`ROUND ${displayRound(current, max)}/${max}`, '');
    el.classList.toggle('rc-stretch', stretch);
    el.classList.toggle('rc-final', final);
    updateTideChip();
}

// Tidal Isles: "🌊 HIGH TIDE · low next round", under the round pill.
export function updateTideChip() {
    const el = document.getElementById('tide-chip');
    if (!el) return;
    if (!Tide.active() || !state.gameStarted) {
        el.style.display = 'none';
        delete document.body.dataset.tide;
        return;
    }
    el.textContent = Tide.chipText();
    el.classList.toggle('tc-low', Tide.level() === 'low');
    el.style.display = '';
    document.body.dataset.tide = '1';
}

// The tide turning at a round's start: the round banner in the sea's colours.
export function showTideBanner(level, chest, washed = 0) {
    const low = level === 'low';
    showRoundBanner({
        tag:  low ? 'THE TIDE GOES OUT' : 'THE TIDE COMES IN',
        name: low ? 'LOW TIDE' : 'HIGH TIDE',
        sub:  low ? (chest ? 'The sandbars are open, and a treasure chest washed up!' : 'The sandbars are open to Lantern Rock.')
                  : washed ? 'The sandbars are flooded, and anyone out on them is washed back to the island.'
                  : 'The sandbars are flooded. Take the island road.',
        tone: 'tide',
    });
}

// ---- Contracts Strip ----

export function updateContracts() {
    const strip = document.getElementById('contracts-strip');
    if (!strip) return;
    if (!ActiveMap.has('bounties') || !state.activeContracts || state.activeContracts.length === 0) {
        strip.style.display = 'none';
        return;
    }
    strip.style.display = 'flex';
    // One chip, not a pill per bounty: three pills stacked over the board and
    // were each cut off mid-sentence. The chip says how many and what they are
    // worth; tapping it opens the full both-player read in the bounty panel.
    // It is marked when the active player is one step from finishing one.
    strip.innerHTML = HudLook.bountyChipHTML(state.activeContracts, state.activePlayer);
    if (state.gameState === 'BOUNTIES') _renderBountyList();
}

// ---- Branch / Path Choice Overlay ----

export function showBranchChoice(options) {
    _pathChoiceCb = null; // use _controller.onBranchChosen
    _renderPathOverlay(options, 'CHOOSE YOUR PATH');
}

export function hideBranchChoice() {
    const overlay = document.getElementById('branch-choice-overlay');
    if (overlay) overlay.style.display = 'none';
}

export function showCabbieJunctionPicker(callback) {
    _pathChoiceCb = callback;
    _renderPathOverlay([
        { nodeId: 'bp_a', label: 'Junction A', desc: 'Financial District entrance', icon: '💹', district: 'fin' },
        { nodeId: 'bp_b', label: 'Junction B', desc: 'Back Alley entrance',         icon: '🏚️', district: 'ba'  },
        { nodeId: 'bp_c', label: 'Junction C', desc: 'Shopping Promenade entrance', icon: '🛍️', district: 'shop'},
        { nodeId: 'bp_d', label: 'Junction D', desc: 'Industrial Zone entrance',    icon: '⚙️', district: 'ind' },
    ], '🚕 CABBIE — TELEPORT TO');
}

function _renderPathOverlay(options, title) {
    const overlay = document.getElementById('branch-choice-overlay');
    if (!overlay) return;
    const titleEl = document.getElementById('branch-title');
    if (titleEl) titleEl.textContent = title;
    const cardsEl = document.getElementById('branch-cards');
    if (cardsEl) {
        cardsEl.innerHTML = options.map(opt => {
            const dist    = opt.district || 'ring';
            const spacesHtml = opt.spaces
                ? `<span class="bc-spaces">${opt.spaces} spaces</span>`
                : '';
            return `<button class="branch-card branch-${dist} bfont" data-node="${opt.nodeId}">
                <span class="bc-icon">${opt.icon || '⬤'}</span>
                <span class="bc-body">
                    <span class="bc-name">${opt.label}</span>
                    <span class="bc-details">${spacesHtml}<span class="bc-desc">${opt.desc}</span></span>
                </span>
                <span class="bc-chev">›</span>
            </button>`;
        }).join('');
    }
    overlay.style.display = 'flex';
}

function _wireBranchChoiceEvents() {
    const overlay = document.getElementById('branch-choice-overlay');
    if (!overlay) return;
    overlay.addEventListener('click', e => {
        const btn = e.target.closest('[data-node]');
        if (!btn) return;
        overlay.style.display = 'none';
        Commands.run('pathChoice', btn.dataset.node);
    });
}

// ---- Junction arrows -------------------------------------------------------
//
// The old junction was a full-screen card listing two options — which covered
// the board at the exact moment the board's shape is the thing you need to
// look at. The choice now happens ON the map: an arrow sits over each road
// leaving the fork, pointing the way that road actually goes, with the district
// name and its length on it. The camera lifts to put both roads in shot
// (Renderer.focusJunction), and SCOUT THE MAP hands the player the full map
// view and brings them straight back here afterwards.

let _junction = null;   // { junctionId, fromNodeId, options, frame }

// District colours for the fork: the card's border and arrow, and the marker
// painted on the road, are the same colour so they read as one thing. Regions
// without a fixed colour (Territory) get one from a small palette by name.
const _J_COLORS = { ring: 0xd5dde8, fin: 0x4ade80, ba: 0xa855f7, shop: 0xf472b6, ind: 0xfb923c };
const _J_FALLBACK = [0x38bdf8, 0xfacc15, 0xf87171, 0x34d399, 0xc084fc, 0xfb7185];
function _jColor(district) {
    if (_J_COLORS[district] != null) return _J_COLORS[district];
    let h = 0; for (const ch of String(district || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return _J_FALLBACK[h % _J_FALLBACK.length];
}
const _hexCss = n => '#' + n.toString(16).padStart(6, '0');
// One colour per road at a fork, never two the same: a region without a fixed
// colour is hashed onto the palette, and at Star Territory's Boot Hill fork the
// hub and the Badlands hashed onto the same yellow — two cards and two trails
// nobody could tell apart.
function _jColors(options) {
    const used = new Set();
    return options.map(o => {
        let c = _jColor(o.district || 'ring');
        if (used.has(c)) c = _J_FALLBACK.find(f => !used.has(f)) ?? c;
        used.add(c);
        return c;
    });
}

export function showJunctionArrows(junctionId, fromNodeId, options, stepsLeft) {
    Scenes.emit('junction', { junctionId, fromNodeId, options, stepsLeft, seat: state.activePlayer });
    const layer = document.getElementById('junction-layer');
    const box   = document.getElementById('junction-arrows');
    if (!layer || !box) return;

    // Cards left to right as the roads leave the junction on screen: seen from
    // behind the player, a road to the left of travel is on the left.
    const j = getPos(junctionId), from = getPos(fromNodeId);
    const fx = j && from ? j.x - from.x : 0, fz = j && from ? j.z - from.z : -1;
    const ordered = options.map(opt => {
        const a = getPos(_anchorNode(opt.nodeId));
        const right = a && j ? -(a.x - j.x) * fz + (a.z - j.z) * fx : 0;
        return { opt, right };
    }).sort((p, q) => p.right - q.right).map(o => o.opt);

    _junction = { junctionId, fromNodeId, options: ordered, frame: null };
    // Where each road goes and what is down it, for its card, its trail on
    // the board and the label over that trail (JunctionGuide).
    const colors = _jColors(ordered);
    const infos  = ordered.map(o => JunctionGuide.roadInfo(junctionId, o.nodeId, stepsLeft, o));

    // Four roads (the lighthouse boat) sit two by two; a phone can't fit four across.
    box.style.setProperty('--jn', String(ordered.length === 4 ? 2 : Math.min(3, ordered.length)));
    box.innerHTML = ordered.map((opt, i) => {
        const locked = /Locked/i.test(opt.desc || '');
        const flooded = !!opt.closed;
        const col = _hexCss(colors[i]);
        // The main line is where the roll ends down this road (JunctionGuide);
        // the road's own blurb steps back to a hint, except when it says the
        // road is shut (flooded, locked), which is the one thing to know then.
        const land = flooded ? '' : JunctionGuide.landText(infos[i]);
        const pass = flooded ? '' : JunctionGuide.passText(infos[i]);
        const note = land ? '' : JunctionGuide.notesText(infos[i]);
        const aria = [(opt.short || opt.label || ''), land, pass, flooded || !land ? (opt.desc || '') : '']
            .filter(Boolean).join('. ').replace(/"/g, '');
        return `<button class="j-arrow j-${opt.district || 'ring'}${locked ? ' j-locked' : ''}${flooded ? ' j-flooded' : ''}${land ? ' j-has-land' : ''}" data-node="${opt.nodeId}"${flooded ? ' aria-disabled="true"' : ''} style="--jc:${col}"
                    aria-label="${aria}">
            <span class="j-head"><i>➤</i></span>
            <span class="j-label">
                <span class="j-name bfont"><b class="j-mark">${JunctionGuide.markFor(i)}</b> ${opt.short || opt.label}</span>
                ${land ? `<span class="j-land">${_esc(land)}</span>` : ''}
                ${pass ? `<span class="j-pass">${_esc(pass)}</span>` : ''}
                ${land ? '' : `<span class="j-meta">${opt.spaces ? `${opt.spaces} ${opt.spaces === 1 ? 'space' : 'spaces'}` : ''}</span>`}
                ${land ? '' : `<span class="j-desc">${opt.desc || ''}</span>`}
                ${note ? `<span class="j-note">${note}</span>` : ''}
            </span>
        </button>`;
    }).join('');

    document.getElementById('junction-banner').textContent =
        `${state.players[state.activePlayer].name.toUpperCase()} · CHOOSE YOUR ROAD`;

    // How far the roll still carries you: the number the choice is made against.
    const stepsEl = document.getElementById('junction-steps');
    if (stepsEl) {
        const n = Number(stepsLeft);
        if (Number.isFinite(n) && n > 0) {
            document.getElementById('junction-steps-num').textContent = String(n);
            document.getElementById('junction-steps-cap').textContent = n === 1 ? 'SPACE LEFT' : 'SPACES LEFT';
            stepsEl.style.display = '';
        } else {
            stepsEl.style.display = 'none';
        }
    }

    state.cameraState = 'JUNCTION';
    focusJunction(junctionId, fromNodeId, ordered.map(o => _anchorNode(o.nodeId)));
    showJunctionMarkers(junctionId, ordered.map((o, i) => ({ nodeId: o.nodeId, anchorId: _anchorNode(o.nodeId), color: colors[i] })));
    JunctionGuide.show(ordered.map((opt, i) => ({ opt, color: colors[i], info: infos[i] })));
    layer.style.display = 'block';
    document.body.classList.add('junction-open');
    applyOrientation();
    _positionJunctionArrows();
}

export function hideJunctionArrows() {
    const layer = document.getElementById('junction-layer');
    if (layer) layer.style.display = 'none';
    document.body.classList.remove('junction-open');
    if (_junction && _junction.frame) cancelAnimationFrame(_junction.frame);
    _junction = null;
    JunctionGuide.hide();
    clearJunctionFocus();
}

// True while a junction choice is waiting — the map view uses this to know it
// has to come back here instead of returning to the roll screen.
export function junctionPending() { return !!_junction; }

// Each card's arrow points down its road as the camera sees it. The dock turns
// with the board in tabletop, so the angle is taken in the canvas's own frame.
function _positionJunctionArrows() {
    if (!_junction) return;
    _junction.frame = requestAnimationFrame(_positionJunctionArrows);
    // The road labels stay up in the map view too, where the dock is hidden.
    JunctionGuide.position();
    const layer = document.getElementById('junction-layer');
    if (!layer || layer.style.display === 'none') return;
    const jScreen = worldToScreen(getPos(_junction.junctionId));
    _junction.options.forEach(opt => {
        const btn = layer.querySelector(`[data-node="${opt.nodeId}"]`);
        const pt = worldToScreen(getPos(_anchorNode(opt.nodeId)));
        if (!btn || !pt || !jScreen) return;
        const ang = Math.atan2(pt.y - jScreen.y, pt.x - jScreen.x) * 180 / Math.PI;
        btn.querySelector('.j-head i').style.transform = `rotate(${ang.toFixed(1)}deg)`;
    });
}

// Where to aim at a road: a few nodes in, not the very first one. Next to the
// fork the two roads are almost on top of each other; three nodes down they
// have visibly diverged.
function _anchorNode(nodeId) {
    let cur = nodeId;
    for (let i = 0; i < 3; i++) {
        const nxt = ActiveMap.graph()[cur]?.next?.[0];
        if (!nxt || ActiveMap.isJunction(nxt)) break;
        cur = nxt;
    }
    return cur;
}

function _chooseRoad(nodeId) {
    // A flooded sandbar is shown, never taken (Tidal Isles).
    const opt = _junction && _junction.options.find(o => o.nodeId === nodeId);
    if (opt && opt.closed) {
        toast('🌊 Flooded: the sandbar opens next round.', '#22d3ee');
        return;
    }
    hideJunctionArrows();
    state.cameraState = 'FOLLOW';
    Commands.run('pathChoice', nodeId);
}

function _wireJunctionEvents() {
    const layer = document.getElementById('junction-layer');
    if (!layer) return;
    // Tapping a road's arrow on the board picks that road, like its card.
    // Only taps near a marker, and never one meant for a button or a panel:
    // anywhere else on the board does nothing.
    document.addEventListener('pointerup', e => {
        if (!_junction || layer.style.display === 'none') return;
        // Anything but a control: the board shows through transparent HUD
        // layers, so the target is often one of those rather than the canvas.
        if (e.target && e.target.closest && e.target.closest('button, a, input, #junction-dock, #map-ui, #modal-overlay.act, [role="dialog"]')) return;
        let best = null, bd = 80;
        junctionMarkerScreens().forEach(m => {
            // The board canvas is turned a half turn for P2 in tabletop.
            const x = _boardFlipped() ? (window.innerWidth - m.x) : m.x;
            const y = _boardFlipped() ? (window.innerHeight - m.y) : m.y;
            const d = Math.hypot(e.clientX - x, e.clientY - y);
            if (d < bd) { bd = d; best = m.nodeId; }
        });
        if (best) _chooseRoad(best);
    });
    layer.addEventListener('click', e => {
        const btn = e.target.closest('[data-node]');
        if (btn) { _chooseRoad(btn.dataset.node); return; }
        if (e.target.closest('#btn-junction-map')) {
            // Keep the choice alive: the map is a look, not an answer.
            layer.style.display = 'none';
            openMap();
        }
    });
}

// ---- Final round ------------------------------------------------------------
//
// The one moment in a City match where every remaining plan changes: nothing
// left to bank for, nothing left to walk to, and whatever you are holding is
// what you finish with. It went by unmarked — the round counter ticked over and
// that was the whole announcement, and it was ticking a round behind anyway.
//
// Both players need it, so it is drawn twice in tabletop. It does not wait for a
// press: it owns the screen for SCENE.FINAL_ROUND and then the turn begins.

export function showFinalRoundBanner(total) {
    showRoundBanner({
        tag:  `ROUND ${total} OF ${total}`,
        name: 'FINAL ROUND',
        sub:  'Most coins at the end wins the city. Spend what you have.',
        tone: 'final',
    });
}

// The start of the last stretch: "LAST 5 ROUNDS" in City, "FINAL STRETCH" in
// Hundred Block Dash. Shown once a match, warmer than the final round's red —
// it is a heads-up, not the last call.
export function showStretchBanner() {
    const t = stretchBannerText();
    showRoundBanner({ tag: t.tag, name: t.name, sub: t.sub, tone: 'warm' });
}

// The one drawing of a round announcement. Both banners above go through here,
// and so does a phone that joined online: the host's words arrive on the
// `roundBanner` scene and are drawn as they are, not recomputed from a
// snapshot that may be a beat behind.
export function showRoundBanner({ tag = '', name = '', sub = '', tone = 'final' } = {}) {
    Scenes.emit('roundBanner', { tag, name, sub, tone });
    updateRoundReadout();
    const el = document.getElementById('final-round');
    if (!el) return;
    el.innerHTML = DualRead.dualHTML(
        `<div class="fr-tag bfont">${_esc(tag)}</div>`
        + `<div class="fr-name bfont">${_esc(name)}</div>`
        + `<div class="fr-sub">${_esc(sub)}</div>`);
    el.classList.toggle('fr-warm', tone === 'warm');
    el.classList.toggle('fr-tide', tone === 'tide');
    el.style.display = 'flex';
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    applyOrientation();
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => { el.style.display = 'none'; }, SCENE.FINAL_ROUND);
}

function _esc(t) {
    return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

export function hideFinalRoundBanner() {
    const el = document.getElementById('final-round');
    if (!el) return;
    clearTimeout(el._hideTimer);
    el.style.display = 'none';
}

// The FINAL round banner specifically. The stretch banner shares the element
// in its warm key, and "the last call is up" must not read true for it.
export function finalRoundBannerUp() {
    const el = document.getElementById('final-round');
    return !!el && getComputedStyle(el).display !== 'none' && !el.classList.contains('fr-warm');
}

// Either round announcement — final or stretch — and which one.
export function roundBannerUp() {
    const el = document.getElementById('final-round');
    if (!el || getComputedStyle(el).display === 'none') return null;
    return el.classList.contains('fr-warm') ? 'stretch' : 'final';
}

// ---- Roll callout ----------------------------------------------------------
//
// The number you rolled was one line of toast text on the rail, the same weight
// as "+3 coins" and "Passed the Grand Mall". It is not the same weight — it is
// what the whole turn is about — and the token deliberately does not move for
// DICE_READ (1500 ms) after the dice settle. That beat had nothing in it.
//
// It is safe to put this in the middle of the screen, which nothing else that
// fires during a turn is: the rule that keeps notifications off the board is
// about things that appear WHILE the board is moving, and this is gone before
// the token takes its first step.

let _rollOutTimer = null;

export function showRollCallout(n) {
    const el = document.getElementById('roll-callout');
    if (!el) return;
    clearTimeout(_rollOutTimer);
    const num = document.getElementById('rc-num');
    const cap = document.getElementById('rc-cap');
    const pip = document.getElementById('rc-pips');
    if (num) num.textContent = String(n);
    if (cap) cap.textContent = `${(state.players[state.activePlayer]?.name || 'YOU').toUpperCase()} ROLLED`;
    // Pips under the digit, so it reads as a die face rather than a number.
    if (pip) pip.innerHTML = '<i></i>'.repeat(Math.max(0, Math.min(6, n)));
    applyOrientation();
    el.classList.remove('out');
    el.classList.add('up');
}

export function hideRollCallout() {
    const el = document.getElementById('roll-callout');
    if (!el || !el.classList.contains('up')) return;
    el.classList.add('out');
    clearTimeout(_rollOutTimer);
    // Let the shrink-and-fade play out before the element leaves the layout,
    // so the number does not simply vanish on the frame the token sets off.
    _rollOutTimer = setTimeout(() => { el.classList.remove('up', 'out'); }, 220);
}

export function rollCalloutUp() {
    const el = document.getElementById('roll-callout');
    return !!el && el.classList.contains('up') && !el.classList.contains('out');
}

// ---- Buddy report ----------------------------------------------------------
//
// A buddy spawns at the END of a round — which is the same moment the minigame
// takes the whole screen. The announcement was a toast, so it was covered 1.1 s
// later and the player never saw *where* the buddy had landed, and could not go
// and look because the board was gone. That became a card; this is the card
// grown into a per-round report.
//
// The arrival-only version fired on exactly one round per buddy. After that a
// buddy could sit on the board for the rest of a match with nothing on screen
// saying so, and a buddy at your side could expire with no warning at all. Now
// every round says: who is out there, where, how many rounds before they give
// up waiting, and what each player is holding with the clock on it.
//
// Both players are about to race for the same buddy, so it is a SHARED card:
// drawn twice in tabletop, and the hand-off to the minigame waits for a press.

let _allyArrivalCb = null;

export function showBuddyReport(rep, isNew, onDone) {
    Scenes.emit('buddyReport', { rep, isNew });
    BuddyChip.hideArrival();     // the arrival banner hands over to this card
    const el = document.getElementById('ally-arrival');
    if (!el || !rep) { if (onDone) onDone(); return; }
    _allyArrivalCb = onDone || null;

    const set = (id, txt) => { const n = document.getElementById(id); if (n) n.textContent = txt; };
    const show = (id, on) => { const n = document.getElementById(id); if (n) n.style.display = on ? '' : 'none'; };

    const b = rep.onMap ? ALLIES[rep.onMap.type] : null;
    if (b) {
        set('aa-tag', isNew ? 'A NEW BUDDY IS ON THE BOARD' : 'BUDDY STILL UP FOR GRABS');
        set('aa-icon', b.icon || '🤝');
        set('aa-name', (b.name || 'A BUDDY').toUpperCase());
        set('aa-power', b.desc || '');
        set('aa-where', `Waiting near the ${rep.onMap.where}.`);
        const r = rep.onMap.roundsLeft;
        set('aa-clock', r <= 1 ? 'Leaves at the end of this round — last chance.'
                               : `Leaves in ${r} rounds if nobody claims them.`);
        set('aa-race', `Reach them and everyone plays a minigame: the winner keeps them for ${ALLY_TURNS} of their turns.`);
        show('aa-icon', true); show('aa-name', true); show('aa-power', true);
        show('aa-where', true); show('aa-clock', true); show('aa-race', true);
    } else {
        // No buddy out there. The card still has a job: the held list, and
        // saying that somebody walked off rather than leaving it a mystery.
        set('aa-tag', 'BUDDY REPORT');
        set('aa-icon', '🤝');
        set('aa-name', rep.departed ? 'BUDDY MOVED ON' : 'NO BUDDY ON THE BOARD');
        set('aa-power', rep.departed ? `${rep.departed} got tired of waiting and left.` : '');
        set('aa-race', 'A new one turns up soon.');
        show('aa-power', !!rep.departed);
        show('aa-where', false); show('aa-clock', false); show('aa-race', true);
    }

    // Who is holding what, and for how much longer. This is the half that was
    // never shown anywhere except a two-character badge in the HUD.
    const heldEl = document.getElementById('aa-held');
    if (heldEl) {
        const rows = rep.held.map(h => {
            if (!h.buddies.length) return '';
            const chips = h.buddies.map(x => {
                const d = ALLIES[x.type] || {};
                const charge = x.charges !== null && x.charges !== undefined ? ` · ${x.charges} blocks` : '';
                return `<span class="aa-chip">${d.icon || '?'} ${d.name || x.type}`
                     + `<b>${x.turnsLeft} turn${x.turnsLeft === 1 ? '' : 's'}${charge}</b></span>`;
            }).join('');
            return `<div class="aa-held-row"><span class="aa-held-who">${h.name}</span>${chips}</div>`;
        }).join('');
        heldEl.innerHTML = rows;
        heldEl.style.display = rows ? '' : 'none';
    }

    el.style.display = 'flex';
    document.body.classList.add('buddy-report');   // moves the toast rail off the card
    DualRead.present(document.getElementById('aa-card'), { tier: 'shared' });
}

function _closeAllyArrival() {
    const el = document.getElementById('ally-arrival');
    DualRead.unmirror(document.getElementById('aa-card'));
    document.body.classList.remove('buddy-report');
    if (el) el.style.display = 'none';
    const cb = _allyArrivalCb; _allyArrivalCb = null;
    if (cb) cb();
}

export function allyArrivalPending() { return !!_allyArrivalCb; }

/**
 * Take the buddy report down because the host has.
 *
 * Not the same as pressing GOT IT — that is a decision and it travels to the
 * host. This is the consequence arriving back: the table has moved on, so the
 * card goes, through the real close so its mirrored copy and the body class go
 * with it rather than being orphaned by a raw `display: none`.
 */
export function closeBuddyReportNow() {
    const el = document.getElementById('ally-arrival');
    if (el && getComputedStyle(el).display !== 'none') _closeAllyArrival();
}

// ---- Bounty panel ----------------------------------------------------------
//
// The strip along the top can only ever show a truncated line per bounty, and
// on a phone in tabletop mode it is upside down for one of the two players half
// the time. The panel is the full read: what each bounty wants, how to go about
// it, what it pays, and where BOTH players are on the counted ones — a bounty
// is a race, so knowing your rival is one coin space from claiming it is half
// the information.

// A look at the panel from the chip when it is not your roll (a bot is up, a
// token is moving, it is another phone's turn): same panel, but the match is
// left exactly where it was — no BOUNTIES state, nothing to hand back.
let _bountyPeek = false;

function _openBountiesFromChip() {
    if (_controller && _controller.isMyTurn && _controller.isMyTurn(state.activePlayer)) { openBounties(); return; }
    const panel = document.getElementById('bounty-panel');
    if (!panel) return;
    _bountyPeek = true;
    _renderBountyList();
    panel.style.display = 'flex';
    applyOrientation();
}

export function openBounties() {
    const panel = document.getElementById('bounty-panel');
    if (!panel) return;
    _bountyPeek = false;
    _renderBountyList();
    panel.style.display = 'flex';
    state.gameState = 'BOUNTIES';
    applyOrientation();
}

export function closeBounties() {
    const panel = document.getElementById('bounty-panel');
    if (panel) panel.style.display = 'none';
    if (_bountyPeek) { _bountyPeek = false; return; }
    state.gameState = 'PRE_ROLL';
    updateUI();
}

function _renderBountyList() {
    const list = document.getElementById('bounty-list');
    const sub  = document.getElementById('bounty-sub');
    if (!list) return;
    const cards = state.activeContracts || [];
    if (!ActiveMap.has('bounties') || cards.length === 0) {
        list.innerHTML = `<div class="bounty-empty">No bounties on this board.</div>`;
        if (sub) sub.textContent = 'Bounties are a City Circuit rule.';
        return;
    }
    if (sub) sub.textContent = `${cards.length} live · first player to finish one takes the coins · a new bounty replaces it`;

    list.innerHTML = cards.map(c => {
        const counted = COUNTED_TYPES.has(c.type);
        const need    = Math.max(1, c.param || 1);
        const bars = counted ? state.players.map((p, i) => {
            const got = Math.min((c._prog && c._prog[i]) || 0, need);
            return `<div class="bq-track">
                <span class="bq-who" style="color:${i === 0 ? '#ff6b6b' : '#6ba7ff'}">${p.name}</span>
                <span class="bq-bar"><span class="bq-fill" style="width:${(got / need) * 100}%;background:${i === 0 ? '#ff6b6b' : '#6ba7ff'}"></span></span>
                <span class="bq-num">${got}/${need}</span>
            </div>`;
        }).join('') : '';
        return `<div class="bounty-card">
            <div class="bq-icon">${c.icon}</div>
            <div class="bq-body">
                <div class="bq-desc bfont">${c.desc}</div>
                ${c.hint ? `<div class="bq-hint">${c.hint}</div>` : ''}
                ${bars}
            </div>
            <div class="bq-reward bfont">+${c.reward}<span>💰</span></div>
        </div>`;
    }).join('');
}

// ---- City briefing ---------------------------------------------------------
//
// Shown once, after the opening flyover, before the first roll. City Circuit is
// the only board where the player makes a routing decision, and until now
// nothing told them that before the first junction sprang one on them.

let _briefingOpen = false;
let _briefingDone = null;
// Whether THIS player has voted on the briefing. Purely local: nothing on the
// wire says it, and the shared count must never be read as an answer to it —
// doing that disabled the button belonging to the one player the table was
// waiting for.
let _briefingVoted = false;

export function showCityBriefing(onDone) {
    const el = document.getElementById('city-briefing');
    if (!el || !ActiveMap.has('routeChoice')) { if (onDone) onDone(); return; }
    _briefingOpen = true;
    _briefingVoted = false;
    _briefingDone = onDone || null;

    // One card per road you can actually choose, in lap order, so the briefing
    // reads in the same order the junctions will come at you.
    // The briefing is where a player decides what kind of match they want, so
    // each road gets its own STORY line rather than a mechanical blurb. The
    // taglines live with the district in DISTRICT_BIOMES, next to the colours
    // and the props, so the copy and the place can never drift apart.
    // THE BRIEFING IS THE MAP'S, NOT CITY'S.
    //
    // Title, lead and the hub's own row were written into index.html and read
    // DISTRICT_BIOMES.ring directly, so a second graph board would have opened
    // its first match by telling the player they were in the city. Rule 8 of
    // docs/THIRD_MAP_DESIGN.md §5: say what the board is before the first
    // decision — which only works if the board gets to say what it is.
    const reg = MAP_REGISTRY.find(m => m.id === ActiveMap.id());
    const hubKey = ActiveMap.hubKey();
    const hub = DISTRICT_BIOMES[hubKey] || DISTRICT_BIOMES.ring;
    const titleEl = document.getElementById('cb-title');
    const leadEl  = document.getElementById('cb-lead');
    if (titleEl) titleEl.textContent = `${reg?.icon || '🗺️'} ${(reg?.name || 'THE BOARD').toUpperCase()}`;
    if (leadEl) {
        leadEl.textContent = Stars.enabled()
            ? 'One hub ring, four territories, and one Sheriff\u2019s Star at a time. ' +
              'Coins are what you spend; Stars are what you score.'
            : Tide.active()
            ? 'Four islands round a lagoon. The tide turns every round: at low tide the sandbars open to Lantern Rock, ' +
              'whose boat goes to any island. At high tide the sandbars flood and anyone on them is washed back.'
            : 'One ring road, four districts. At every junction you pick which way to go.';
    }

    const rows = [
        { icon: hub.icon, name: hub.name, spaces: ActiveMap.nodesInRegion(hubKey).length,
          desc: hub.tagline, lore: hub.lore },
        ...ActiveMap.regionKeys().map(k => {
            const opt = Object.values(ActiveMap.branches()).flat().find(o => o.district === k);
            const b = DISTRICT_BIOMES[k] || {};
            return {
                icon: b.icon || opt?.icon || '⬤',
                name: b.name || ActiveMap.regionName(k) || k,
                spaces: opt?.spaces || 0,
                desc: b.tagline || opt?.desc || '',
                lore: b.lore || '',
                hq: ActiveMap.has('hqBonus') ? HQ_META[k]?.name : null,
                // Which territory is holding the Star right now, so the very
                // first routing decision of the match is made with the one fact
                // that decides it already on screen.
                star: Stars.enabled() && ActiveMap.regionOf(Stars.liveNode()) === k,
                office: Stars.enabled() && ActiveMap.regionKeys().includes(k),
            };
        }),
    ];
    document.getElementById('cb-paths').innerHTML = rows.map(r => `
        <div class="cb-path">
            <span class="cb-ic">${r.icon}</span>
            <span class="cb-body">
                <span class="cb-name bfont">${r.name}</span>
                <span class="cb-desc">${r.desc}</span>
                ${r.lore ? `<span class="cb-lore">${r.lore}</span>` : ''}
                ${r.hq ? `<span class="cb-hq">🏛️ ${r.hq} at the far end — coins for passing it</span>` : ''}
                ${r.star ? `<span class="cb-hq">⭐ The Sheriff's Star is on its plinth here — passing the Office is enough</span>`
                         : (r.office ? `<span class="cb-hq">⭐ Territory Office at the far end — empty for now</span>` : '')}
            </span>
            <span class="cb-len bfont">${r.spaces}</span>
        </div>`).join('');

    // Seen it before: the headline and the roads, without the paragraphs of
    // lore. The full version every single match was a page to scroll through
    // before you could play (RELEASE_AUDIT UX-02).
    el.classList.toggle('cb-compact', !!Storage.load('seen_city_briefing', false));
    Storage.save('seen_city_briefing', true);
    el.style.display = 'flex';
    // Both players are about to play this board, so in tabletop mode the card
    // is drawn twice, the top copy turned to face Player 2.
    DualRead.present(document.getElementById('cb-sheet'), { tier: 'shared' });
}

// The briefing is the one screen the whole table reads at once, so pressing
// START does not move THIS device on — it says this player is ready, and the
// card waits until everybody has. Offline that is one press and no wait.
function _pressBriefingReady() {
    const btn = document.getElementById('btn-cb-start');
    if (btn && btn.disabled) return;
    _briefingVoted = true;
    // Repaint before the vote leaves, so a client sees its press land even
    // though the authoritative count is a round trip away.
    markBriefingWaiting(null);
    Commands.run('briefingReady');
}

// Called when the gate actually opens: everybody has pressed.
function _closeBriefing() {
    const el = document.getElementById('city-briefing');
    DualRead.unmirror(document.getElementById('cb-sheet'));
    if (el) el.style.display = 'none';
    _briefingOpen = false;
    const done = _briefingDone; _briefingDone = null;
    if (done) done();
}

/**
 * The state of the ready vote, on this device.
 *
 * TWO facts, and conflating them broke it: how many the table is still waiting
 * on, and whether THIS player has voted. The count is shared — it reaches every
 * device — but the button state is personal. Reading only the count disabled
 * the button on a player who had not pressed yet, which is the one person whose
 * press the table was waiting for.
 *
 * `waiting` is null on a client that has voted but not yet heard the count
 * back; it still has to read as "you are in", because a button that has quietly
 * stopped responding is indistinguishable from one that is broken.
 */
export function markBriefingWaiting(waiting) {
    const iHaveVoted = _briefingVoted;
    const btn = document.getElementById('btn-cb-start');
    if (!btn) return;

    if (iHaveVoted) {
        btn.disabled = true;
        btn.classList.add('cb-waiting');
        btn.textContent = waiting ? `✓ READY — WAITING FOR ${waiting} MORE`
                                  : '✓ READY — WAITING FOR THE OTHERS';
        return;
    }

    // Not voted: the button stays live, because this player is the hold-up.
    // Saying how many are already in turns waiting into a nudge.
    btn.disabled = false;
    btn.classList.remove('cb-waiting');
    const total = state.players.length;
    const ready = (typeof waiting === 'number') ? Math.max(0, total - waiting) : 0;
    btn.textContent = ready > 0
        ? `START THE MATCH · ${ready}/${total} READY`
        : 'START THE MATCH';
}

export function briefingIsOpen() { return _briefingOpen; }

/**
 * The gate opened: everybody has pressed, so the card comes down and the match
 * begins. Not a Command — nobody "runs" this, it is the consequence of the last
 * player pressing, and it fires on every device at once.
 */
export function closeBriefingNow() { _briefingVoted = false; if (_briefingOpen) _closeBriefing(); }

function _wirePanelEvents() {
    document.getElementById('btn-ally-arrival')?.addEventListener('click', () => Commands.run('buddyReportAck'));
    document.getElementById('btn-close-bounties')?.addEventListener('click', () => closeBounties());
    document.getElementById('contracts-strip')?.addEventListener('click', e => {
        if (e.target.closest && e.target.closest('.bounty-chip')) _openBountiesFromChip();
    });
    document.getElementById('btn-cb-start')?.addEventListener('click', () => _pressBriefingReady());
    document.getElementById('btn-cb-tour')?.addEventListener('click', () => {
        document.getElementById('city-briefing').style.display = 'none';
        openMap();
    });
}

// ---- Ally Encounter Modal ----

export function showAllyEncounterModal(ally, playerAllies, callback) {
    Scenes.emit('allyEncounter', { ally, playerAllies, seat: state.activePlayer });
    _allyEncounterCb = callback;
    const modal = document.getElementById('ally-encounter-modal');
    if (!modal) return;
    const slotsLeft = 2 - (playerAllies ? playerAllies.length : 0);
    const iconEl   = document.getElementById('ally-enc-icon');
    const nameEl   = document.getElementById('ally-enc-name');
    const descEl   = document.getElementById('ally-enc-desc');
    const slotsEl  = document.getElementById('ally-enc-slots');
    if (iconEl)  iconEl.textContent  = ally?.icon  || '?';
    if (nameEl)  nameEl.textContent  = ally?.name  || 'Buddy';
    // What you are fighting for, in plain words with the real numbers, and
    // how long the winner keeps it — the same lines as the BUDDY WON card.
    if (descEl) {
        descEl.innerHTML = `<b style="color:#fde68a;">${_esc(ally?.desc || '')}</b>`
            + (ally?.example ? `<br><span style="font-size:.88em;color:rgba(255,255,255,.75);">${_esc(ally.example)}</span>` : '')
            + `<br><span style="font-size:.88em;color:#fbbf24;font-weight:800;">The winner keeps them for ${ALLY_TURNS} of their turns.</span>`;
    }
    if (slotsEl) slotsEl.textContent = slotsLeft > 0
        ? `You have ${slotsLeft} Buddy slot${slotsLeft !== 1 ? 's' : ''} free.`
        : 'Your Buddy slots are full — your oldest Buddy will be replaced.';
    document.querySelectorAll('.modal-box').forEach(b => b.style.display = 'none');
    modal.style.display = 'block';
    document.getElementById('modal-overlay').classList.add('act');
}

// ---- Ally Steal Modal ----

export function showAllyStealModal(target, callback) {
    Scenes.emit('allySteal', { targetSeat: target.id, allies: target.allies.map(a => a.type), seat: state.activePlayer });
    _allyStealCb = callback;
    const modal = document.getElementById('ally-steal-modal');
    if (!modal) return;
    const pnameEl = document.getElementById('ally-steal-pname');
    const listEl  = document.getElementById('ally-steal-list');
    if (pnameEl) pnameEl.textContent = `Choose which of ${target.name}'s Buddies to go after:`;
    if (listEl) {
        listEl.innerHTML = target.allies.map((a, idx) => {
            const info = ALLIES[a.type] || {};
            return `<button class="ally-steal-btn" data-ally-idx="${idx}">
                <span class="ally-steal-icon">${info.icon || '?'}</span>
                <div class="ally-steal-info">
                    <b>${info.name || a.type}</b>
                    <small>${info.desc || ''} &middot; ${a.turnsRemaining} turn${a.turnsRemaining !== 1 ? 's' : ''} left</small>
                </div>
            </button>`;
        }).join('');
    }
    document.querySelectorAll('.modal-box').forEach(b => b.style.display = 'none');
    modal.style.display = 'block';
    document.getElementById('modal-overlay').classList.add('act');
}

function _wireAllyModalEvents() {
    // Ally encounter buttons
    document.getElementById('btn-ally-claim')?.addEventListener('click', () => Commands.run('allyEncounter', true));
    document.getElementById('btn-ally-pass')?.addEventListener('click',  () => Commands.run('allyEncounter', false));

    // Ally steal list (event delegation)
    document.getElementById('ally-steal-list')?.addEventListener('click', e => {
        const btn = e.target.closest('[data-ally-idx]');
        if (!btn) return;
        document.getElementById('modal-overlay').classList.remove('act');
        document.getElementById('ally-steal-modal').style.display = 'none';
        Commands.run('allySteal', parseInt(btn.dataset.allyIdx));
    });
    document.getElementById('btn-ally-steal-cancel')?.addEventListener('click', () => Commands.run('allySteal', -1));
}

// ============================================================
// COMMAND REGISTRATION — the decisions UIManager is holding
// ============================================================
// These live here rather than in GameController because the continuation IS a
// closure this module is holding: the branch callback, the buddy-report
// hand-back, the two ally modals. Naming them makes them reachable from the
// net layer without any of them having to be re-plumbed through the
// controller.
//
// Each one hides its own modal first, so a command that arrives from the host
// clears the screen on every device, not just on the one that pressed.
Commands.define({
    pathChoice: nodeId => {
        const overlay = document.getElementById('branch-choice-overlay');
        if (overlay) overlay.style.display = 'none';
        hideJunctionArrows();
        if (_pathChoiceCb) { const cb = _pathChoiceCb; _pathChoiceCb = null; cb(nodeId); }
        else if (_controller) _controller.onBranchChosen(nodeId);
    },
    allyEncounter: fight => {
        document.getElementById('modal-overlay').classList.remove('act');
        document.getElementById('ally-encounter-modal').style.display = 'none';
        if (_allyEncounterCb) { const cb = _allyEncounterCb; _allyEncounterCb = null; cb(!!fight); }
    },
    allySteal: idx => {
        document.getElementById('modal-overlay').classList.remove('act');
        document.getElementById('ally-steal-modal').style.display = 'none';
        if (_allyStealCb) { const cb = _allyStealCb; _allyStealCb = null; cb(idx); }
    },
    buddyReportAck: () => _closeAllyArrival(),
});

// ---- Hundred Block Dash: story intro + realm-entry banner ----

let _storyWired = false;
export function showHbdStory(onBegin) {
    const ov = document.getElementById('hbd-story-overlay');
    if (!ov) { onBegin(); return; }
    const realms  = getActiveRealms();
    const realmsHtml = realms.map((r, i) => {
        const edge = '#' + (r.floorEdge ?? 0xffffff).toString(16).padStart(6, '0');
        return `<div class="hbd-story-realm" style="border-left-color:${edge};animation-delay:${0.1 + i * 0.08}s">
            <span class="r-ic">${r.icon}</span>
            <span><span class="r-name">${r.name}</span><br><span class="r-tag">${r.tagline || ''}</span></span>
        </div>`;
    }).join('');
    ov.innerHTML = `
        <div class="hbd-story-crown">👑</div>
        <div class="hbd-story-title bfont">THE CROWN<br>OF A HUNDRED BLOCKS</div>
        <div class="hbd-story-sub">The Crown waits at the end of the road. Dash through ${realms.length} living realms, scooping up every coin you can, and tear through the Rift to reach it.</div>
        <div class="hbd-story-bonus">🏁 First to seize the Crown earns <b>+${HBD_FINISH_BONUS} coins</b> — a huge boost. But the player holding the <b>most coins</b> wins the hustle, so grab loot the whole way down!</div>
        <div class="hbd-story-realms">${realmsHtml}</div>
        <button class="bfont" id="btn-hbd-story-begin">BEGIN THE DASH →</button>`;
    ov.style.display = 'flex';
    const begin = () => { ov.style.display = 'none'; onBegin(); };
    // Re-query the button each show (innerHTML was rebuilt) and wire once.
    document.getElementById('btn-hbd-story-begin').addEventListener('click', begin, { once: true });
    _storyWired = true;
}

// Fills the PRE_MINIGAME beat: says what is about to happen so the gap between
// the turn's payoff and the minigame reads as a scene change, not a stall.
export function announceMinigameIncoming(pair, double = false) {
    const el = document.getElementById('realm-banner');
    if (!el) return;
    // Above two seats the round's minigame is a duel between two of them, so
    // the banner has to say WHICH two — otherwise four people all pick the
    // phone up and two of them find out afterwards it was not their turn.
    const n = Array.isArray(pair) ? pair.length : 0;
    // Across phones everybody plays at once, so a banner naming two of four
    // would be telling the other two to sit down when they are not.
    const who = n > 2
        ? `All ${n} of you — highest score wins`
        : (n === 2 && state.players.length > 2
            ? `${state.players[pair[0]].name} vs ${state.players[pair[1]].name}`
            : 'Winner takes the coins — and rolls first');
    el.innerHTML = DualRead.dualHTML(
        '<div class="rb-ic">⚔️</div><div class="rb-name">MINIGAME NEXT</div>' +
        `<div class="rb-tag">${who}</div>` +
        // A double coins game (core/DoubleCoins.js) says so before it starts.
        (double ? '<div class="rb-double">🪙 DOUBLE COINS ×2</div>' : ''));
    el.style.display = 'flex';
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => { el.style.display = 'none'; }, SCENE.PRE_MINIGAME);
}

function _firstVisit(key) {
    const seen = Storage.load('seen_realms', []) || [];
    if (seen.includes(key)) return false;
    Storage.save('seen_realms', seen.concat(key));
    return true;
}

export function showRealmBanner(realm) {
    const el = document.getElementById('realm-banner');
    if (!el || !realm) return;
    el.innerHTML = DualRead.dualHTML(
        `<div class="rb-ic">${realm.icon}</div><div class="rb-name">${realm.name}</div>`
        + `<div class="rb-tag">${realm.tagline || ''}</div>`
        // The paragraph of lore once per district per device; after that the
        // name and its one-line rule. Every entry, mid-turn, was a page of
        // prose to wait out (RELEASE_AUDIT C-04).
        + (realm.lore && _firstVisit(realm.name) ? `<div class="rb-lore">${realm.lore}</div>` : ''));
    el.style.display = 'flex';
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => { el.style.display = 'none'; }, SCENE.REALM_BANNER);
}

// ---- Turn banner --------------------------------------------------------
//
// Whose turn it is was only ever implied — by which HUD bar lit up, and by
// which side of the screen the action buttons appeared on. Both are easy to
// miss when you have just looked away for a minigame result. This says it out
// loud on every hand-over.
//
// Two copies, one at each edge, because it matters to BOTH players: the one
// taking the turn needs to know they are up, and the one who just finished
// needs to know they are done. The top copy is turned in tabletop so it faces
// Player 2. It never takes pointer events — a roll must never land on it.

let _lastAnnouncedTurn = -1;

export function showTurnBanner(playerIdx, opts = {}) {
    // The round rides on the payload so a phone that joined draws the host's
    // round, not one worked out from a snapshot that may be a turn behind.
    const ri = roundInfo();
    const round = opts.round || ri.line;
    const hot   = opts.round ? !!opts.hot : (ri.stretch || ri.final);
    Scenes.emit('turnBanner', { seat: playerIdx, sub: opts.sub, round, hot });
    const el = document.getElementById('turn-banner');
    if (!el) return;
    const p = state.players[playerIdx];
    if (!p) return;

    const icon = CHAR_ICONS[p.charType] || PLAYER_SLOTS[playerIdx].icon;
    const col  = PLAYER_SLOTS[playerIdx].hex;
    // Whose turn it is, said in the second person when it is yours. On a phone
    // that is the difference between reading a name and knowing to pick the
    // device up — the name alone made everybody check the HUD to work out
    // whether it meant them.
    // Online, "me" is the seat this phone was given. Off the network there is
    // no such seat: the device belongs to whichever human is up, so any human's
    // own turn is theirs. Only testing localSeat said "waiting on them" to the
    // player whose turn it was, in every 1P and pass-and-play match
    // (RELEASE_AUDIT G-02).
    const online = typeof state.localSeat === 'number';
    const isMe = online ? isMySeat(playerIdx) : !p.isBot;
    const sub  = opts.sub || (p.isBot ? 'thinking…'
               : isMe ? 'YOUR TURN — roll the dice'
               : 'waiting on them');

    el.querySelectorAll('.tb-card').forEach(card => {
        // The banner is drawn twice, once at each edge, for tabletop's two
        // seats. `data-tb` is the EDGE, not a seat id, so above two players
        // only the near copy can claim the turn — the far edge belongs to
        // nobody in particular.
        const edge = Number(card.dataset.tb);
        const mine = hudMode() === 'duo' ? edge === playerIdx : edge === 0;
        card.innerHTML =
            `<span class="tb-ic">${icon}</span>` +
            `<span class="tb-txt"><span class="tb-round bfont${hot ? ' tb-round-hot' : ''}">${_esc(round)}</span>` +
            `<span class="tb-name bfont">${p.name.toUpperCase()}` +
            `${isMe ? '<span class="tb-you">YOU</span>' : ''}</span>` +
            `<span class="tb-sub">${mine ? sub : 'their turn'}</span></span>`;
        card.style.setProperty('--tb-col', col);
        card.classList.toggle('tb-active', mine);
        card.classList.toggle('tb-mine', isMe);
    });

    el.style.display = 'block';
    // Restart the animation even if the banner is already up.
    el.classList.remove('tb-show'); void el.offsetWidth; el.classList.add('tb-show');
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => {
        el.classList.remove('tb-show');
        el.style.display = 'none';
    }, SCENE.TURN_BANNER || 1700);
}

export function hideTurnBanner() {
    const el = document.getElementById('turn-banner');
    if (!el) return;
    clearTimeout(el._hideTimer);
    el.classList.remove('tb-show');
    el.style.display = 'none';
}

// Announce only when the turn actually changed hands. A BOOST re-roll, or the
// gate handing a player their roll back, is the same player continuing — saying
// "PLAYER 1" again there is noise, not information.
export function announceTurnIfChanged(playerIdx) {
    if (playerIdx === _lastAnnouncedTurn) return false;
    _lastAnnouncedTurn = playerIdx;
    showTurnBanner(playerIdx);
    return true;
}

// A new match has not seen a fork yet, so the primer is due again.

export function resetTurnAnnouncer() { _lastAnnouncedTurn = -1; }

// ---- Toasts ----

// Toasts had two problems, and between them they made the board unwatchable
// while anything was happening on it:
//
//   1. `#toast-box` sat at top:50%, left:50% — dead centre of the screen, which
//      is exactly where the token, the dice and the tile you are moving toward
//      all are. Up to five of them could stack there at once.
//   2. Nothing stopped one appearing mid-move. Passing an HQ, claiming a bounty
//      and gaining an ally all fire DURING the walk, so the board disappeared
//      behind a black pill at the precise moment the player was trying to watch
//      it.
//
// The box is now a rail at the top, under the HUD and clear of the middle of
// the screen (Toasts.js measures where), and anything that is not urgent WAITS
// while the board is animating. Nothing is lost — the queue is flushed the moment the
// token lands, which is when the player is looking for it anyway.

const _toastQueue = [];
const TOAST_MAX_QUEUE = 6;

// States in which the board itself is the thing to look at.
function _boardIsBusy() {
    return state.gameState === 'MOVING' || state.gameState === 'ROLLING';
}

export function toast(msg, color, opts = {}) {
    // `urgent` is for things the player must see AS they happen rather than
    // after — currently only the shield absorbing a hit, which explains why a
    // fine cost them nothing.
    if (!opts.urgent && _boardIsBusy()) {
        _toastQueue.push({ msg, color, opts });
        while (_toastQueue.length > TOAST_MAX_QUEUE) _toastQueue.shift();
        return;
    }
    _emitToast(msg, color, opts);
}

// Drawing, placement, stacking and merging live in Toasts.js — one look for
// every line. This only announces it for the other phones: a line about a seat
// (coins, an item, a buddy) is the table's news and goes to everybody; a "no"
// meant for one player (Cabbie already used, no items at the gate) goes only to
// that player's phone.
function _emitToast(msg, color, opts = {}) {
    const kind = opts.kind || Toasts.kindOf(msg, color);
    const inMatch = !!state.gameStarted;
    if (inMatch) {
        if (kind === 'warn') Scenes.emit('toastOwn', { msg, color, kind, seat: typeof opts.seat === 'number' ? opts.seat : state.activePlayer });
        else Scenes.emit('toast', { msg, color, kind, seat: opts.seat });
    }
    Toasts.show(msg, color, { kind, seat: opts.seat });
}

// Release anything that was held back while the board was moving. Called when
// the token lands and again at the top of every turn, so a queued line can
// never be stranded by a scene that took an unusual exit.
export function flushToasts() {
    if (!_toastQueue.length) return;
    const batch = _toastQueue.splice(0, _toastQueue.length);
    batch.forEach((t, i) => setTimeout(() => _emitToast(t.msg, t.color, t.opts), i * 220));
}

export function pendingToastCount() { return _toastQueue.length; }
/** Run `cb` once the pop-ups on screen are gone (a move waits on this). */
export function whenToastsClear(cb) { Toasts.whenClear(cb); }
export function clearToastQueue() { _toastQueue.length = 0; Toasts.clearAll(); }

// ---- Space info card ----

export function showSpaceInfoCard(typeName, desc, kind, icon) {
    const card = document.getElementById('space-info-card');
    document.getElementById('sic-type').textContent = typeName;
    document.getElementById('sic-desc').textContent  = desc;
    // Same colour language as the result card that follows it (CardTone).
    const ic = document.getElementById('sic-ic');
    if (ic) { ic.textContent = icon || ''; ic.style.display = icon ? '' : 'none'; }
    applyTone(card, toneFor(kind, 0));
    card.style.display = 'flex';
    clearTimeout(card._hideTimer);
    card._hideTimer = setTimeout(() => { card.style.display = 'none'; }, SCENE.SPACE_CARD);
}

export function hideSpaceInfoCard() { document.getElementById('space-info-card').style.display = 'none'; }

// ---- Map ----

// True when the running board is the linear Hundred Block Dash track.
function _isHBD() { return ActiveMap.isLinear(); }

// Highest slider index for the running board.
function _mapMaxIndex() {
    return _isHBD() ? ((state.hbd ? state.hbd.finish : 99)) : (ActiveMap.ordered().length - 1);
}

// Slider index → the address the renderer and board use (number on HBD,
// node-id string on City Circuit).
function _mapAddress(idx) {
    return _isHBD() ? idx : ActiveMap.ordered()[idx];
}

// Where the active player currently sits, as a slider index.
function _playerMapIndex() {
    const pos = state.players[state.activePlayer].pos;
    if (_isHBD()) return typeof pos === 'number' ? pos : 0;
    const i = ActiveMap.ordered().indexOf(pos);
    return i >= 0 ? i : 0;
}

function _mapSheetFrac() {
    const panel = document.querySelector('#map-ui .map-panel');
    const h = panel ? panel.getBoundingClientRect().height : 0;
    return Math.min(0.45, Math.max(0.12, (h + 24) / Math.max(1, window.innerHeight)));
}

export function openMap() {
    state.gameState  = 'MAP';
    state.cameraState = 'MAP';
    document.getElementById('ui-layer').style.display = 'none';
    document.getElementById('map-ui').style.display   = 'flex';

    const posIdx = _playerMapIndex();
    const slider = document.getElementById('map-slider');
    slider.max   = _mapMaxIndex();
    slider.value = posIdx;

    // Track ends are labelled for the board you're actually on.
    const labels = document.querySelector('.map-labels');
    if (labels) {
        labels.innerHTML = _isHBD()
            ? '<span>START</span><span>REALMS</span><span>👑 CROWN</span>'
            : '<span>START</span><span>DISTRICTS</span><span>LOOP</span>';
    }
    const title = document.querySelector('.map-title');
    if (title) title.textContent = _isHBD() ? '🗺️ THE ROAD' : '🗺️ CITY MAP';
    const hint = document.getElementById('map-drag-hint');
    if (hint) hint.textContent = _isHBD()
        ? '👆 Drag to scout the road ahead · Tap a block for details'
        : '👆 Drag the 3D board to explore · Tap a tile for details';

    document.getElementById('map-tooltip').style.display = 'none';
    // City opens on the whole circuit; the slider still flies to any point on
    // it. HBD is a long ribbon and keeps its scout-the-road-ahead view.
    if (_isHBD()) setMapCameraTarget(_mapAddress(posIdx), 34, 26);
    else setMapOverview(_mapSheetFrac());
    updateMapSlider({ keepCamera: !_isHBD() });
    // Opened from a fork: the sheet lists the roads and where each one lands,
    // and its button goes back to the choice (ForkMap).
    if (_junction && ForkMap.enter()) {
        document.getElementById('map-tooltip').style.display = 'none';
        document.getElementById('map-counter').textContent = ForkMap.counterText();
        // The sheet is taller with the road chips in it: frame the fork and
        // its roads in what is left above it.
        recenterMap();
    }
}

// The map flies back to the active player's token, as the slider would. At a
// fork it frames the player, the fork and every road's trail together, so the
// choice being made is what comes back into view.
export function recenterMap() {
    const slider = document.getElementById('map-slider');
    if (!slider) return;
    slider.value = _playerMapIndex();
    if (_junction) {
        const ids = [state.players[state.activePlayer].pos, _junction.junctionId, ...JunctionGuide.trailIds()];
        setMapFrame(ids, _mapSheetFrac());
        updateMapSlider({ keepCamera: true });
        return;
    }
    updateMapSlider();
}

export function closeMap() {
    mapCamera.dragging = false;
    MapGestures.reset();
    ForkMap.exit();
    document.getElementById('map-ui').style.display    = 'none';
    document.getElementById('map-tooltip').style.display = 'none';

    // The map can be opened FROM a junction choice, and from the opening
    // briefing. Neither of those is the roll screen, so closing the map has to
    // return to whatever asked for it rather than assuming it was a scout
    // between rolls — which used to drop the player straight into PRE_ROLL with
    // an unanswered junction still pending behind it.
    if (_junction) {
        document.getElementById('junction-layer').style.display = 'block';
        state.gameState   = 'MOVING';
        state.cameraState = 'JUNCTION';
        applyOrientation();
        return;
    }
    if (_briefingOpen) {
        document.getElementById('city-briefing').style.display = 'flex';
        state.gameState   = 'INIT';
        state.cameraState = 'INIT';
        return;
    }

    document.getElementById('ui-layer').style.display  = 'block';
    state.gameState  = 'PRE_ROLL';
    state.cameraState = 'FOLLOW';
    updateUI();
}

export function updateMapSlider(opts) {
    const val = parseInt(document.getElementById('map-slider').value);
    // Opening the City map shows the whole circuit: refresh the label without
    // flying the camera back down to the player's space (RELEASE_AUDIT C-05).
    // Moving the slider still flies to the space it names.
    if (!(opts && opts.keepCamera)) setMapCameraTarget(_mapAddress(val), _isHBD() ? 30 : 40, _isHBD() ? 22 : 25);
    document.getElementById('map-tooltip').style.display = 'none';

    let label;
    if (_isHBD()) {
        const realm  = getRealmForSpace(val);
        const finish = state.hbd ? state.hbd.finish : 99;
        const you    = _playerMapIndex();
        const ahead  = val - you;
        const rel    = ahead === 0 ? 'you are here'
                     : ahead > 0   ? `${ahead} ahead`
                                   : `${-ahead} behind`;
        label = `${realm.icon} ${realm.name} · Block ${val}/${finish} · ${rel}`;
    } else {
        const nodeId = ActiveMap.ordered()[val];
        const node = ActiveMap.graph()[nodeId];
        label = node ? (DISTRICT_BIOMES[node.district]?.name || ActiveMap.regionName(node.district) || node.district) : '—';
        // The map is the screen a player opens to decide where to go, so the
        // one fact that decides it goes on the label rather than only on the
        // HUD they just navigated away from.
        if (Stars.isLiveOffice(nodeId)) label = `⭐ THE STAR IS HERE · ${label}`;
    }
    // At a fork the sheet is about the choice: how far the roll still carries.
    document.getElementById('map-counter').textContent = ForkMap.active() ? ForkMap.counterText() : label;
}

// What this space does to you, in one line. Prefers the realm-flavoured blurb on
// HBD and falls back to the generic one; owned traps name their owner, because
// whose Tollbooth it is changes whether you care.
function _spaceEffectText(addr, type) {
    const tile = state.board[addr];
    if (typeof addr === 'number') {
        const lbl = hbdSpaceLabel(addr, type);
        if (lbl && lbl.desc) return lbl.desc;
    }
    let txt = SPACE_DESCS[type] || '';
    // A Territory Office says whether it is holding anything. Three of the four
    // are empty at any moment and a card that reads the same on all four is a
    // card that answers the wrong question.
    if (type === 'plinth' && typeof addr === 'string') {
        txt = Stars.isLiveOffice(addr)
            ? 'The Sheriff\u2019s Star is on its plinth here. Reach it or pass it with the bond in hand and it is yours.'
            : 'A Territory Office, standing empty. ' + Stars.statusLine().replace('\u2b50 ', '');
    }
    if ((type === 'player_trap' || type === 'anchor_trap') && tile && tile.owner !== undefined) {
        const owner = state.players[tile.owner];
        if (owner) txt = `${owner.name}'s. ${txt}`;
    }
    return txt;
}

// How many spaces ahead of (or behind) the ACTIVE player this space is, and
// whether a single roll can reach it. On City Circuit the count follows the
// canonical lap order, which is the order you actually travel.
function _distanceText(addr) {
    const you = _playerMapIndex();
    let idx;
    if (typeof addr === 'number') idx = addr;
    else {
        idx = ActiveMap.ordered().indexOf(addr);
        if (idx < 0) return '';
    }
    let ahead = idx - you;
    // The City board loops, so "12 behind" on a 60-node ring is really 48 ahead.
    if (!_isHBD() && ahead < 0) ahead += ActiveMap.ordered().length;

    if (ahead === 0) return '📍 You are standing here';
    if (ahead < 0)   return `↩︎ ${-ahead} space${-ahead === 1 ? '' : 's'} behind you`;
    const reach = ahead <= 6 ? `  ·  reachable with a ${ahead}` : '';
    return `➜ ${ahead} space${ahead === 1 ? '' : 's'} ahead${reach}`;
}

// In tabletop mode on Player 2's turn the board canvas is turned a half turn by
// CSS (`.tabletop-p2-turn #game-container canvas`) so P2 sees the board the right
// way up from their end. The canvas pixels move; the pointer coordinates do not.
// Anything that converts a screen position into a position ON the board has to
// undo that rotation, or it works on the mirror image — which is why P2's drag
// went the wrong way and tapping a tile either selected the wrong one or nothing.
function _boardFlipped() {
    return document.body.classList.contains('tabletop-p2-turn');
}

function _wireMapEvents() {
    const slider = document.getElementById('map-slider');
    slider.addEventListener('input', updateMapSlider);

    document.getElementById('btn-close-map').addEventListener('click', () => closeMap());
    // Dragged off somewhere and lost: straight back to your own token.
    document.getElementById('btn-map-recenter')?.addEventListener('click', () => recenterMap());

    // One finger pans, two pinch-zoom (MapGestures). A tap near a road's
    // landing pin while a fork is open shows that road; any tap names the tile.
    MapGestures.wire({ onTap: e => {
        if (_junction) ForkMap.tapAt(e.clientX, e.clientY);
        _inspectTileAt(e);
    } });
}

// What is on the tile under this point? Shared by the MAP view and a tap on
// the board during your own turn, which used to swallow every touch in the
// swipe zone (RELEASE_AUDIT G-04).
function _inspectTileAt(e) {
    const W = window.innerWidth || 300, H = window.innerHeight || 500;
    // Undo the canvas's half turn before casting, or P2 picks the tile
    // diagonally opposite the one they touched.
    const flipped = _boardFlipped();
    const px = flipped ? W - e.clientX : e.clientX;
    const py = flipped ? H - e.clientY : e.clientY;
    mouse.x = (px / W) * 2 - 1;
    mouse.y = -(py / H) * 2 + 1;
    raycaster.setFromCamera(mouse, getCamera());
    const hits = raycaster.intersectObjects(getTileMeshes());
    const tt   = document.getElementById('map-tooltip');
    if (hits.length > 0) {
        const td = hits[0].object.userData;
        // HBD tiles carry a numeric `idx`; City tiles carry a `nodeId`.
        const addr = td.nodeId !== undefined ? td.nodeId : td.idx;
        if (addr === undefined) { tt.style.display = 'none'; return; }
        const tile = state.board[addr];
        const node = typeof addr === 'string' ? ActiveMap.graph()[addr] : null;
        const type = tile?.type || node?.type || 'coin';
        const meta = SPACE_META[type] || { ic: '❓', n: type, c: 0xffffff };
        const cStr = meta.c.toString(16).padStart(6, '0');
        let title, sub;
        if (typeof addr === 'number') {
            // Realm-flavoured name and the block number, so scouting ahead
            // tells you something the board itself doesn't.
            const lbl = hbdSpaceLabel(addr, type);
            const realm = getRealmForSpace(addr);
            title = `${lbl.icon} ${lbl.name}`;
            sub   = `${realm.icon} ${realm.name} · Block ${addr}`;
        } else {
            title = `${meta.ic} ${meta.n}`;
            sub   = node ? (DISTRICT_BIOMES[node.district]?.name || ActiveMap.regionName(node.district) || '') : '';
        }
        // What the space actually DOES, and how far away it is. Scouting the
        // road was previously a name and a block number — you could see that
        // block 31 was "The Ember Toll" without any way to know it costs you
        // four coins, or that it is exactly one 6 away.
        const effect = _spaceEffectText(addr, type);
        const dist   = _distanceText(addr);
        // While a buddy is standing beside a tile, that tile IS the buddy
        // space — the one square on the board worth routing towards — so
        // scouting has to say so, not just report whatever it normally is.
        const buddyHere = state.allyOnMap && state.allyOnMap.nodeId === addr
            ? ALLIES[state.allyOnMap.allyType] : null;
        tt.innerHTML =
            (buddyHere ? `<span class="map-buddy">🤝 BUDDY SPACE · ${buddyHere.name}</span><br>` : '') +
            `<span style="color:#${cStr}">${title}</span>` +
            `<br><span class="map-dist">${sub}</span>` +
            (effect ? `<br><span class="map-effect">${effect}</span>` : '') +
            (dist ? `<br><span class="map-range">${dist}</span>` : '');
        // The card is taller now that it carries an effect line, so keep it
        // clear of both edges rather than only the bottom. The control panel
        // sits at whichever edge belongs to the player whose turn it is, so
        // the bigger margin swaps ends with it.
        const nearPad = flipped ? 90 : 170, farPad = flipped ? 170 : 90;
        tt.style.left = Math.min(Math.max(e.clientX, 140), W - 140) + 'px';
        tt.style.top  = Math.min(Math.max(e.clientY, nearPad), H - farPad) + 'px';
        tt.style.display = 'block';
        clearTimeout(tt._hideTimer);
        tt._hideTimer = setTimeout(() => { tt.style.display = 'none'; }, 3000);
    } else {
        tt.style.display = 'none';
    }
}

// ---- Swipe zone ----

function _wireSwipeEvents() {
    const zone = document.getElementById('swipe-zone');
    let sx = 0, sy = 0, st = 0;
    const down = (x, y) => { sx = x; sy = y; st = Date.now(); };
    const up = (x, y) => {
        if (state.gameState !== 'PRE_ROLL' || state.players[state.activePlayer].isBot) return;
        const rawDy = sy - y;
        const dt    = Math.max(Date.now() - st, 16);
        // A short still touch is a look, not a throw: show what is on the
        // tile under it (RELEASE_AUDIT G-04).
        if (Math.abs(rawDy) < 10 && Math.abs(x - sx) < 10 && dt < 350) { _inspectTileAt({ clientX: x, clientY: y }); return; }
        // In tabletop mode P2 swipes downward from their perspective (upward in screen coords
        // for P1, downward for P2). Accept either direction so both players can flick.
        const dy  = state.playStyle === 'tabletop' ? Math.abs(rawDy) : rawDy;
        const vel = dy / dt;
        if (dy > 20 && vel > 0.2) Commands.run('roll', Math.min(vel, 3.5));
    };
    zone.addEventListener('touchstart', e => down(e.touches[0].clientX, e.touches[0].clientY));
    zone.addEventListener('touchend', e => { up(e.changedTouches[0].clientX, e.changedTouches[0].clientY); e.preventDefault(); });
    zone.addEventListener('mousedown', e => down(e.clientX, e.clientY));
    zone.addEventListener('mouseup', e => up(e.clientX, e.clientY));
}

/**
 * Arm the swipe-to-roll zone.
 *
 * Online this defers to the derived rule instead of arming blindly. The host
 * runs the turn engine for EVERY seat, so `startPreRoll()` fires on the host
 * when it is a client's go — and armed the host's own swipe for a turn that
 * was not its own. The press would have been refused by the authority check,
 * which is the worst shape of bug in this system: a control that looks live and
 * silently does nothing.
 */
export function showSwipeZone() {
    if (state.playStyle === 'online') { _updateSwipeZone(); return; }
    document.getElementById('swipe-zone').classList.add('act');
}
export function hideSwipeZone()  { document.getElementById('swipe-zone').classList.remove('act'); }
export function hideActionRows() {
    document.getElementById('p1-actions').style.display = 'none';
    document.getElementById('p2-actions').style.display = 'none';
}

// ---- Coin animation ----

export function initCoinDisplays() {
    state.players.forEach((p, i) => { _coinTargets[i] = p.coins; _coinCurrent[i] = p.coins; });
}

export function animateCoinDisplay(pid, target) {
    const gained = target - _coinTargets[pid];
    if (gained > 0) _spawnCoinParticles(pid, gained);
    _coinTargets[pid] = target;
    if (!_coinFrame) _coinFrame = requestAnimationFrame(_tickCoin);
}

function _spawnCoinParticles(pid, gained) {
    const el = _coinEl(pid);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const count = gained >= 8 ? 7 : gained >= 3 ? 5 : 3;
    for (let i = 0; i < count; i++) {
        const p = document.createElement('div');
        p.className = 'coin-particle';
        p.textContent = '🪙';
        const tx = (Math.random() - 0.5) * 72;
        const ty = -28 - Math.random() * 52;
        p.style.cssText = `left:${rect.left + rect.width * 0.5}px;top:${rect.top + rect.height * 0.5}px;--tx:${tx.toFixed(1)}px;--ty:${ty.toFixed(1)}px;animation-delay:${i * 58}ms;`;
        document.body.appendChild(p);
        setTimeout(() => p.remove(), 900 + i * 60);
    }
}

function _tickCoin() {
    _coinFrame = null;
    let going = false;
    state.players.forEach((p, i) => {
        const cur = _coinCurrent[i], tgt = _coinTargets[i];
        if (cur === tgt) return;
        const diff = tgt - cur;
        const step = Math.sign(diff) * Math.max(1, Math.round(Math.abs(diff) * 0.2));
        const next = Math.abs(diff) <= Math.abs(step) ? tgt : cur + step;
        _coinCurrent[i] = next;
        const el = _coinEl(i);
        if (el) { el.textContent = next; el.classList.remove('coin-changed'); void el.offsetWidth; el.classList.add('coin-changed'); }
        if (next !== tgt) going = true;
    });
    if (going) _coinFrame = requestAnimationFrame(_tickCoin);
}

// ---- Starfield background canvas ----

// The starfield behind the board's sky. It used to redraw every frame forever,
// including under the home screen and every other full-screen page that hides
// it. Now it draws only while something can see it: the page is in front, the
// district's sky lets stars through (Renderer sets the canvas opacity), and no
// opaque screen covers it. It twinkles at about 12 frames a second (the slowest
// star takes ~15 s per cycle, so more frames buy nothing), keyed to the clock so
// the speed is the same as before, and holds still under Battery saver or
// Reduce Motion. While nothing can see it, it checks twice a second and draws
// nothing.
const BG_COVERS = ['splash', 'char-select', 'minigame-layer', 'mg-intro-overlay',
                   'win-screen', 'mg-select-overlay'];
const BG_FRAME_MS = 80, BG_IDLE_MS = 500;
export const bgStats = { draws: 0, running: false };
function _bgVisible(bgc) {
    if (document.hidden) return false;
    if (bgc.style.opacity !== '' && parseFloat(bgc.style.opacity) <= 0.01) return false;
    for (const id of BG_COVERS) {
        const el = document.getElementById(id);
        if (el && getComputedStyle(el).display !== 'none') return false;
    }
    return true;
}
function _initBackground() {
    const bgc = document.getElementById('bg-canvas');
    if (!bgc) return;
    const bx  = bgc.getContext('2d');
    let W, H, dirty = true;
    const resize = () => { W = bgc.width = window.innerWidth || 300; H = bgc.height = window.innerHeight || 500; dirty = true; };
    resize(); window.addEventListener('resize', resize);
    const stars = Array.from({ length: 60 }, () => ({
        x: Math.random(), y: Math.random(), r: 0.5 + Math.random(),
        base: 0.15 + Math.random() * 0.5, phase: Math.random() * 6,
        speed: 0.007 + Math.random() * 0.006,
    }));
    try { window.__bgStars = bgStats; } catch (e) {}
    let still = false;
    try { Settings.onChange(s => { still = !!(s.batterySaver || s.reduceMotion); dirty = true; }); } catch (e) {}
    const paint = (frame) => {
        bx.clearRect(0, 0, W, H);
        stars.forEach(s => {
            bx.fillStyle = `rgba(255,255,255,${s.base + Math.sin(frame * s.speed + s.phase) * 0.2})`;
            bx.beginPath(); bx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2); bx.fill();
        });
        bgStats.draws++;
    };
    const tick = () => {
        const on = _bgVisible(bgc);
        bgStats.running = on && !still;
        if (on && (dirty || !still)) {
            // frame count at the old 60 fps, from the clock
            paint(still ? 0 : performance.now() * 0.06);
            dirty = false;
        }
        setTimeout(tick, on && !still ? BG_FRAME_MS : BG_IDLE_MS);
    };
    tick();
}
