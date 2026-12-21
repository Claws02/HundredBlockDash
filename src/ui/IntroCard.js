// ============================================================
// INTRO CARD — the title card in front of every minigame
// ============================================================
// The rules card used to be a black screen, an emoji, the game's name and one
// paragraph of prose. Nobody reads a paragraph with a GOT IT button under it,
// so the card now does the reading for them:
//
//   THE BAND     a coloured header per game (the colour is the game's own, so
//                the same game always looks the same), with its icon large on
//                a pattern. Where the game has a clip (MinigameClips.js), a
//                short silent loop of it being played sits in the band, so
//                you see the game before you read about it (Caleb, Dec 19).
//                Reduce Motion and Battery saver show its still instead.
//   THE RULES    two or three rows, each with an icon: how to win, what you
//                do with your fingers (the controls as chips), how to hold the
//                phone. The full paragraph is still there, one tap away.
//   WHO PLAYS    the players in the round, in their own colours.
//
// Two screens use it. The split-screen card (#mg-page-info) is filled by
// claw-core's MinigameManager, which this app may not change, so it is
// DECORATED here: DualRead calls `decorateMgIntro` just before it presents (or
// mirrors) the card, and a watch on the rules text takes the decoration down
// while the reel is still spinning. The across-phones card (#solo-card) is
// this app's own, and SoloRound calls `decorateSolo` directly.
//
// Nothing here renders: a band is CSS on a coloured box, made once per card,
// and the clip is a plain <video>, playing only while its card is up.
// ============================================================

import { state } from '../core/GameState.js';
import { PLAYER_SLOTS } from '../config/GameConfig.js';
import { MG_INFO, MG_ORIENTATIONS, orientationOf } from '../claw-core/config/MinigameRegistry.js';
import { clipFor } from '../config/MinigameClips.js';
import * as Settings from '../core/Settings.js';

// The rules, short. `win` is how the round is decided; `how` is the one move
// that matters; `ctl` names the gestures (chips). Written by hand because the
// long descriptions bury both inside a paragraph; a game missing from here
// falls back to sentences pulled from its description.
const RULES = {
    sumospheres:  { win: 'Last one left in the ring wins', how: 'Drag in your zone to roll your ball and knock the others out', ctl: ['drag'] },
    tankclash:    { win: 'First to land 3 hits wins', how: 'Left stick moves and aims, tap the right side to fire', ctl: ['stick', 'tap'] },
    rhythmforge:  { win: 'Most points after 3 rounds wins', how: 'Tap the lane as each note reaches the hit zone', ctl: ['tap'] },
    orbdeflect:   { win: 'Knock out their 3 HP, or have more when time is up', how: 'Draw barriers to bounce the orb into their core', ctl: ['draw'] },
    snapstrike:   { win: 'Highest total after 5 rounds wins', how: 'Tap to stop the needle on the bullseye', ctl: ['tap'] },
    gridrecall:   { win: 'Win the most rounds', how: 'Watch the pattern flash, then tap it back from memory', ctl: ['tap'] },
    oddoneout:    { win: 'Most found in 30 seconds wins', how: 'Tap the one tile that is a different shade', ctl: ['tap'] },
    steadyhand:   { win: 'Hold the target longest in 22 seconds', how: 'Keep your finger on the drifting target', ctl: ['hold'] },
    sortrush:     { win: 'First to 3 rounds wins', how: 'Slam the button that matches the shape before your rival', ctl: ['tap'] },
    speedboat:    { win: 'First to the flag wins', how: 'Steer through the gate in each line of rocks; tap to change gear', ctl: ['drag', 'tap'] },
    lootcatch:    { win: 'Biggest haul in 34 seconds wins', how: 'Slide your basket under the coins and gems, dodge the bombs', ctl: ['drag'] },
    clearout:     { win: 'First to clear their own side wins', how: 'Pull back and let go to fire discs through the gap', ctl: ['drag', 'release'] },
    puck:         { win: 'First to 5 goals wins', how: 'Drag your mallet in your half and strike the puck', ctl: ['drag'] },
    penalty:      { win: 'Most goals from 3 kicks each wins', how: 'Shooter: pull back and let go. Keeper: slide and dive', ctl: ['drag', 'release'] },
    lightcycles:  { win: 'Best of 3: the last cycle still riding wins', how: 'Steer up, down, left, right and never hit a trail', ctl: ['stick'] },
    fourinarow:   { win: 'First to line up four wins', how: 'Tap a column on your side to drop a disc', ctl: ['tap'] },
    memorymatch:  { win: 'Most pairs wins', how: 'Turn two cards; a match keeps them and you go again', ctl: ['tap'] },
    bombpass:     { win: 'First to 3 wins', how: 'Tap to bat the bomb back while it is on your side', ctl: ['tap'] },
    treeclimb:    { win: 'Highest up the tree after 30 seconds wins', how: 'Tap the side the glowing leaf sprouts on', ctl: ['tap'] },
    highnoon:     { win: 'First to 3 rounds wins', how: 'Hold to pace away; let go first after the bell to fire', ctl: ['hold', 'release'] },
    barrage:      { win: 'Most fort left on the pedestal wins', how: 'Drag back to aim the cannon and let go to fire', ctl: ['drag', 'release'] },
    vaultheist:   { win: 'Most gold banked wins', how: 'Thief sneaks gold home; guard catches them in the torchlight', ctl: ['drag'] },
    express:      { win: 'First to 2 rounds wins', how: 'Drag to walk, tap to shove, hold to duck the bridge', ctl: ['drag', 'tap', 'hold'] },
    minecart:     { win: 'Most gems in 40 seconds wins', how: 'Tap to throw the next switch; steer clear of TNT', ctl: ['tap'] },
    turfwar:      { win: 'Most of the yard in your colour wins', how: 'Drag to roll paint over every tile you can', ctl: ['drag'] },
    lilypad:      { win: 'Last one dry takes the round; first to 2', how: 'Drag to aim at a pad and let go to hop', ctl: ['drag', 'release'] },
    rooftop:      { win: 'First to 2 races wins', how: 'Swipe up to jump the gaps, swipe down to slide under signs', ctl: ['swipe'] },
    blockparty:   { win: 'Most points wins', how: 'Watch the DJ, then dance the moves back on the beat', ctl: ['swipe', 'tap'] },
    riftdive:     { win: 'First to the core wins', how: 'Steer through the rings, dodge the red shards', ctl: ['drag'] },
    balloonpump:  { win: 'Most points after 5 rounds wins', how: 'Hold to pump; the bigger balloon scores, but do not pop it', ctl: ['hold'] },
    musicalchairs:{ win: 'Do not be the one left standing', how: 'When the music stops, drag to run for a free chair', ctl: ['drag'] },
    bumpercars:   { win: 'First to 3 zaps wins', how: 'Drag to drive, tap to boost, shove them into the rail', ctl: ['drag', 'tap'] },
    kartgp:       { win: 'First to finish 3 laps wins', how: 'Drag to steer, drift for a turbo, tap to use items', ctl: ['drag', 'tap'] },
    redlight:     { win: 'First to the light wins', how: 'Hold to run on green, let go before it turns red', ctl: ['hold'] },
    tag:          { win: 'Least time spent as IT wins', how: 'Drag to run; touch someone to pass on IT', ctl: ['drag'] },
    balloontoss:  { win: 'Best of 3: the first one soaked loses', how: 'Tap as the ring closes on your hands to catch', ctl: ['tap'] },
    minigolf:     { win: 'Fewest strokes wins', how: 'Drag back and let go to putt', ctl: ['drag', 'release'] },
    bowling:      { win: 'Most pins wins', how: 'Drag to line up, flick up to bowl; bend the flick for spin', ctl: ['drag', 'flick'] },
    sackrace:     { win: 'First to the flag wins', how: 'Tap in rhythm as the ring turns green to chain hops', ctl: ['tap'] },
    snowball:     { win: 'Three hits and you are out', how: 'Drag to run, flick to throw, stand still to pack snow', ctl: ['drag', 'flick'] },
    pancakes:     { win: 'Tallest stack after 40 seconds wins', how: 'Tap to drop the pancake when the ring goes green', ctl: ['tap'] },
    shellgame:    { win: 'First to 3 rounds wins', how: 'Follow the pea, then tap the cup it is under', ctl: ['tap'] },
    brainrot:     { win: 'Whoever knocks something off loses', how: 'Slide to aim the claw, then press DROP', ctl: ['drag', 'tap'] },
    sweeper:      { win: 'Last one standing wins', how: 'Tap to jump the crane arm as it sweeps past', ctl: ['tap'] },
    coinrush:     { win: 'Most coins in 20 seconds wins', how: 'Drag to run for coins, tap to dash into a rival', ctl: ['drag', 'tap'] },
    skyfall:      { win: 'Last one standing wins', how: 'Drag to run out of the shadows before the meteors land', ctl: ['drag'] },
};

// The across-phones versions that play differently (a time trial, not a race).
const NET_RULES = {
    kartgp:     { win: 'Fastest two laps wins', how: 'Drag to steer, drift for a turbo, tap to fire a mushroom' },
    speedboat:  { win: 'Fastest to the flag wins', how: 'Steer through the gates; tap to change gear' },
    riftdive:   { win: 'Fastest to the core wins', how: 'Steer through the rings, dodge the red shards' },
    minigolf:   { win: 'Most golf points over 3 holes wins', how: 'Drag back and let go to putt' },
    shellgame:  { win: 'Fastest right answer takes each round; first to 3', how: 'Follow the pea, then tap the cup it is under' },
    steadyhand: { win: 'Hold the target longest wins', how: 'Keep your finger on the drifting target' },
    treeclimb:  { win: 'Highest up the tree wins', how: 'Tap the side the glowing leaf sprouts on' },
};

const CTL = {
    tap:     { ic: '👆', label: 'TAP' },
    drag:    { ic: '✋', label: 'DRAG' },
    hold:    { ic: '✊', label: 'HOLD' },
    release: { ic: '🖐️', label: 'LET GO' },
    swipe:   { ic: '👉', label: 'SWIPE' },
    flick:   { ic: '☝️', label: 'FLICK' },
    draw:    { ic: '✏️', label: 'DRAW' },
    stick:   { ic: '🕹️', label: 'STICK' },
    tilt:    { ic: '📱', label: 'TILT' },
};

const _WIN_RE  = /\b(wins?|first to|highest|fewest|last one|loses|takes it|takes the round)\b/i;
const _CTL_RE  = /\b(drag|tap|hold|swipe|flick|draw|tilt|let go|steer|joystick|stick)\b/i;

function _esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// A game with no hand-written rules: the last sentence that says how it is won
// and the first that names a gesture.
function _fromText(text) {
    const ss = (String(text || '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+|[^.!?]+$/g) || []).map(s => s.trim());
    let win = '';
    for (let i = ss.length - 1; i >= 0; i--) if (_WIN_RE.test(ss[i])) { win = ss[i]; break; }
    const how = ss.find(s => _CTL_RE.test(s) && s !== win) || '';
    const ctl = Object.keys(CTL).filter(k => new RegExp('\\b' + (k === 'release' ? 'let go' : k) + '\\b', 'i').test(text));
    return { win, how, ctl };
}

/** The short rules for a game: { win, how, ctl: [...] }. */
export function rulesFor(type, online = false) {
    const base = RULES[type] || _fromText((MG_INFO[type] || {}).desc);
    const net  = online ? NET_RULES[type] : null;
    return { win: (net && net.win) || base.win, how: (net && net.how) || base.how, ctl: base.ctl || [] };
}

/** The game's own colour: a hue from its id, so a game always looks the same. */
export function hueOf(type) {
    let h = 7;
    for (const ch of String(type || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    // Spread across the wheel, skipping the muddy greens-to-teals a little.
    return (h * 137) % 360;
}

function _holdLine(type) {
    try {
        const o = MG_ORIENTATIONS[orientationOf(type)];
        if (!o) return '';
        const sub = String(o.subtitle || '').replace(/<[^>]*>/g, '');
        return sub || o.name || '';
    } catch (e) { return ''; }
}

function _rowsHTML(r, hold) {
    const chips = r.ctl.filter(k => CTL[k]).map(k =>
        `<span class="mgx-ctl"><i>${CTL[k].ic}</i>${CTL[k].label}</span>`).join('');
    return (r.win ? `<div class="mgx-row mgx-win"><span class="mgx-ic">🏆</span><div><b>HOW TO WIN</b><p>${_esc(r.win)}</p></div></div>` : '') +
           (r.how || chips ? `<div class="mgx-row mgx-how"><span class="mgx-ic">🎮</span><div><b>CONTROLS</b>` +
               (chips ? `<span class="mgx-ctls">${chips}</span>` : '') +
               (r.how ? `<p>${_esc(r.how)}</p>` : '') + `</div></div>` : '') +
           (hold ? `<div class="mgx-row mgx-hold"><span class="mgx-ic">📱</span><div><b>HOLD IT</b><p>${_esc(hold)}</p></div></div>` : '');
}

function _playersHTML(seats) {
    if (!seats || !seats.length) return '';
    const chip = s => {
        const slot = PLAYER_SLOTS[s] || PLAYER_SLOTS[0];
        const p = state.players[s];
        const name = (p && p.name) || slot.name;
        return `<span class="mgx-pl" style="--pc:${slot.hex}"><i></i>${_esc(name)}</span>`;
    };
    const vs = seats.length === 2 ? '<span class="mgx-vs">VS</span>' : '';
    return seats.map(chip).join(vs);
}

function _band(host, type, info) {
    let band = host.querySelector(':scope > .mgx-band');
    if (!band) {
        band = document.createElement('div');
        band.className = 'mgx-band';
        band.setAttribute('aria-hidden', 'true');
        host.insertBefore(band, host.firstChild);
    }
    band.dataset.icon = info.icon || '🎮';
    _clip(host, band, type);
    host.style.setProperty('--mg-h', hueOf(type));
    // A mirrored copy (tabletop) takes the card's classes but not its style, so
    // the colour is set on the parent the two copies share as well.
    if (host.parentNode && host.parentNode.style) host.parentNode.style.setProperty('--mg-h', hueOf(type));
    return band;
}

// The game's clip in the band: muted and inline, so a phone plays it without a
// tap; its still for Reduce Motion and Battery saver.
function _still() {
    try { return !!Settings.get('reduceMotion') || !!Settings.get('batterySaver'); } catch (e) { return false; }
}
// Plays only while the card is on screen: an IntersectionObserver starts it
// when the card shows and pauses it the moment the card goes (GOT IT, the
// next reel), so a clip never runs behind the game it showed.
let _io = null;
function _watch(v) {
    if (_io === null) {
        _io = typeof IntersectionObserver === 'function'
            ? new IntersectionObserver(es => es.forEach(e => _playIf(e.target, e.isIntersecting)), { threshold: 0.1 })
            : false;
    }
    if (_io) _io.observe(v); else _playIf(v, true);
}
function _playIf(v, onScreen) {
    if (!onScreen || _still()) { try { v.pause(); } catch (e) {} return; }
    const p = v.play && v.play();
    if (p && p.catch) p.catch(() => {});   // a refused autoplay leaves the still
}
function _clip(host, band, type) {
    const c = clipFor(type);
    let v = band.querySelector('video.mgx-clip');
    host.classList.toggle('mgx-has-clip', !!c);
    if (!c) { if (v) { try { v.pause(); } catch (e) {} v.remove(); } return; }
    if (!v) {
        v = document.createElement('video');
        v.className = 'mgx-clip';
        v.muted = true; v.loop = true; v.playsInline = true;
        v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('loop', '');
        v.setAttribute('preload', 'auto');
        v.setAttribute('disablepictureinpicture', '');
        band.appendChild(v);
        _watch(v);
    }
    if (v.dataset.type !== type) { v.dataset.type = type; v.poster = c.poster; v.src = c.video; }
    _playIf(v, !!v.offsetParent);
}
function _stopClip(host) {
    const v = host && host.querySelector(':scope > .mgx-band video.mgx-clip');
    if (v) try { v.pause(); } catch (e) {}
}

function _ensure(host, cls, before) {
    let el = host.querySelector(':scope > .' + cls);
    if (!el) {
        el = document.createElement('div');
        el.className = cls;
        if (before && before.parentNode === host) host.insertBefore(el, before);
        else host.appendChild(el);
    }
    return el;
}

// The FULL RULES toggle. A press opens the paragraph in place; on a mirrored
// card the press is forwarded to the real card, so both copies open together.
function _moreButton(host, before) {
    let b = host.querySelector(':scope > .mgx-more');
    if (!b) {
        b = document.createElement('button');
        b.type = 'button';
        b.className = 'mgx-more';
        b.addEventListener('click', () => {
            host.classList.toggle('mgx-open');
            b.textContent = host.classList.contains('mgx-open') ? 'HIDE FULL RULES ▴' : 'FULL RULES ▾';
            _refresh(host);
        });
        if (before && before.parentNode === host) host.insertBefore(b, before);
        else host.appendChild(b);
    }
    host.classList.remove('mgx-open');
    b.textContent = 'FULL RULES ▾';
    return b;
}

let _refresher = null;
function _refresh(host) { if (_refresher) try { _refresher(host); } catch (e) {} }

/**
 * Decorate the split-screen rules card for the game claw-core just dealt.
 * `seats` is the round's roster (MinigameManager.roster()).
 */
export function decorateMgIntro(page, type, seats) {
    if (!page || !type || !MG_INFO[type]) return;
    const info = MG_INFO[type];
    _band(page, type, info);
    const desc = page.querySelector('#mg-intro-desc');
    const icon = page.querySelector('#mg-intro-icon');
    if (icon) icon.classList.add('mgx-medal');
    if (desc) desc.classList.add('mgx-desc');
    const rules = _ensure(page, 'mgx-rules', desc);
    rules.innerHTML = _rowsHTML(rulesFor(type), _holdLine(type));
    _moreButton(page, desc);
    const next = page.querySelector('#btn-mg-intro-next');
    const pl = _ensure(page, 'mgx-players', next);
    pl.innerHTML = _playersHTML(seats);
    page.dataset.mgType = type;
    page.classList.add('mgx-card', 'mgx-on');
}

/** The reel is spinning again: no game, no decoration. */
export function clearMgIntro(page) {
    if (!page) return;
    _stopClip(page);
    page.classList.remove('mgx-on', 'mgx-open');
    delete page.dataset.mgType;
}

/** The across-phones card (SoloRound). */
export function decorateSolo(card, type, seats) {
    if (!card || !MG_INFO[type]) return;
    _band(card, type, MG_INFO[type]);
    const desc = card.querySelector('#solo-desc');
    const icon = card.querySelector('#solo-icon');
    if (icon) icon.classList.add('mgx-medal');
    if (desc) desc.classList.add('mgx-desc');
    const rules = _ensure(card, 'mgx-rules', desc);
    // Every phone is held the same way across phones: upright, in your hand.
    rules.innerHTML = _rowsHTML(rulesFor(type, true), '');
    _moreButton(card, desc);
    card.classList.add('mgx-card', 'mgx-on');
}

/**
 * Wire the split-screen card: decorate whenever DualRead presents it (so a
 * mirrored copy carries the decoration too), and take it down when the rules
 * text is emptied for the next reel.
 */
export function init({ present, refresh, roster }) {
    const page = document.getElementById('mg-page-info');
    const desc = document.getElementById('mg-intro-desc');
    if (!page || !desc) return;
    _refresher = refresh || null;
    const sync = () => {
        if (!desc.textContent.trim()) { clearMgIntro(page); return; }
        const type = state.mgType;
        if (type && page.dataset.mgType !== type) {
            let seats = [];
            try { seats = roster ? roster() : []; } catch (e) {}
            decorateMgIntro(page, type, seats);
        }
    };
    if (present) present('mg-page-info', () => {
        // Always repaint on present: the roster can change between two games
        // of the same type (a duel, then the round's game).
        delete page.dataset.mgType;
        sync();
    });
    new MutationObserver(sync).observe(desc, { childList: true, characterData: true, subtree: true });
}
