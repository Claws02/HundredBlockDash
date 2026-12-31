// ============================================================
// WIN SCREEN — final scoring, winner determination, and the
// game-over card / confetti presentation.
//
// Imports earnCoins from Economy to apply City Circuit dominance bonuses.
// ============================================================

import { state } from './GameState.js';
import * as MatchSave from './MatchSave.js';
import { DISTRICT_DOMINANCE_BONUS, HQ_META, HBD_FINISH_BONUS, PLAYER_SLOTS } from '../config/GameConfig.js';
import { earnCoins } from './Economy.js';
import * as Stats from './Stats.js';
import * as ModalManager from '../ui/ModalManager.js';
import { sfx, setMusicMood } from '../claw-core/engine/AudioManager.js';
import * as ActiveMap from '../config/ActiveMap.js';
import * as Scenes from '../ui/Scenes.js';
import * as Awards from './Awards.js';
import * as MatchRng from './MatchRng.js';
import * as AwardReveal from '../ui/AwardReveal.js';
import * as Biz from '../ui/Biz.js';
import { awardById } from '../config/BonusAwards.js';

/**
 * Score the match and put the result on screen.
 *
 * `applyBonuses` exists for online play. This function does two things — it
 * MUTATES (City's district-dominance bonuses are paid here, at the end) and it
 * RENDERS. On a networked client the mutation has already happened on the host
 * and arrived in a snapshot, so paying the bonuses again would inflate every
 * number on the card. Clients pass false and render the host's figures.
 */
export function calculateWinner(applyBonuses = true) {
    // BONUS AWARDS first (src/core/Awards.js): drawn and paid by whoever runs
    // the match, before the score is counted, so they can change the winner.
    // A client renders the host's, which arrived in the snapshot. The reveal
    // runs once per match; a second call goes straight to the result.
    if (applyBonuses) Awards.settle({ rng: MatchRng.stream('awards') });
    const awards = state.bonusAwards || [];
    const key = `${state.matchSeed}|${awards.map(a => a.id).join(',')}`;
    if (awards.length && _revealedFor !== key) {
        _revealedFor = key;
        AwardReveal.show(awards, () => _declareWinner(applyBonuses));
        return;
    }
    _declareWinner(applyBonuses);
}

let _revealedFor = '';

function _declareWinner(applyBonuses) {
    Scenes.emit('winScreen', {});
    const players = state.players;
    const HBD_FIN = state.hbd ? state.hbd.finish : 99;
    let subtitle;

    if (ActiveMap.has('stars')) {
        subtitle = 'TAKES THE BADGE!';
    } else if (ActiveMap.has('finishBonus')) {
        subtitle = 'WINS THE HUSTLE!';
    } else {
        // City Circuit: district dominance. Was a pairwise comparison; with
        // three or four players a district is controlled by whoever visited it
        // MOST, and a tie at the top pays nobody — splitting the bonus would
        // reward two players for failing to take it off each other.
        if (applyBonuses && ActiveMap.has('hqBonus')) {
            ActiveMap.regionKeys().forEach(dk => {
                const best = Math.max(...players.map(q => q.districtsVisited[dk] || 0));
                if (best <= 0) return;
                const holders = players.filter(q => (q.districtsVisited[dk] || 0) === best);
                if (holders.length === 1) earnCoins(holders[0], DISTRICT_DOMINANCE_BONUS);
            });
        }
        subtitle = 'WINS THE CITY!';
    }

    // FINAL SCORE IS THE MAP'S DEFINITION, NOT A NUMBER THIS FILE PICKS.
    //
    // It used to be "coins, plus the finish bonus if linear", which worked while
    // both boards were scored in coins. Star Territory is not: it is scored in
    // STARS, with coins as the first TIEBREAK rather than as a fraction of a
    // Star. Folding the two into one number would mean inventing an exchange
    // rate the game never states — a player on 2 Stars and 3 coins beats one on
    // 1 Star and 300, and no weighting expresses that.
    //
    // So the map returns { value, tiebreak: [...] } and this ranks on the chain.
    // The finish bonus is still added HERE rather than in the map module,
    // because this is the only place that knows whether the bonuses have already
    // been paid on a networked host.
    const scoreOf = (p) => {
        const sc = ActiveMap.score(p);
        const fin = ActiveMap.has('finishBonus') && p.pos >= HBD_FIN ? HBD_FINISH_BONUS : 0;
        return { value: sc.value + fin, tiebreak: sc.tiebreak || [] };
    };
    const full   = new Map(players.map(p => [p.id, scoreOf(p)]));
    const scores = new Map(players.map(p => [p.id, full.get(p.id).value]));

    // Rank on value, then down the tiebreak chain, then seat order so the result
    // is identical on every device in an online match.
    const cmp = (a, b) => {
        const A = full.get(a.id), B = full.get(b.id);
        if (B.value !== A.value) return B.value - A.value;
        const n = Math.max(A.tiebreak.length, B.tiebreak.length);
        for (let i = 0; i < n; i++) {
            const d = (B.tiebreak[i] || 0) - (A.tiebreak[i] || 0);
            if (d) return d;
        }
        return a.id - b.id;
    };
    const ranked = players.slice().sort(cmp);

    const winner = ranked[0];
    const runnerUp = ranked[1];
    // A tie is only a tie if NOTHING in the chain could separate them — seat
    // order orders the cards, but it never decides a match.
    const sameChain = (a, b) => {
        const A = full.get(a.id), B = full.get(b.id);
        if (A.value !== B.value) return false;
        const n = Math.max(A.tiebreak.length, B.tiebreak.length);
        for (let i = 0; i < n; i++) if ((A.tiebreak[i] || 0) !== (B.tiebreak[i] || 0)) return false;
        return true;
    };
    const isTie = !!runnerUp && sameChain(winner, runnerUp);

    ModalManager.closeAllModals();
    document.getElementById('ui-layer').style.display = 'none';
    document.getElementById('win-name').textContent = isTie ? 'TIE GAME!' : winner.name.toUpperCase();
    const totalEl = document.getElementById('win-total');
    if (totalEl) {
        const unit = ActiveMap.has('stars') ? 'STARS' : 'COINS';
        totalEl.innerHTML = `<i>${unit === 'STARS' ? '⭐' : '🪙'}</i><b>${scores.get(winner.id)}</b> ${unit}`;
    }
    document.getElementById('win-subtitle').textContent = isTie
        ? (players.length > 2 ? 'The top of the table finishes equal.' : 'Both players finish equal.')
        : subtitle;

    Biz.matchWon({ board: ActiveMap.id().replace(/_/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase()), players: players.length, tie: isTie, score: `Won with ${scores.get(winner.id)} ${ActiveMap.has('stars') ? 'stars' : 'coins'}` });

    // Each stat is one tile in a two-across grid rather than a full-width row.
    // Ten stacked label/value rows per card did not fit the landscape screen —
    // they ran past the chart and pushed REMATCH off the edge entirely. Two
    // columns halves the height, and the list scrolls inside the card so the
    // buttons below it can never be displaced again.
    // Labels are whole words that fit a tile — they wrap rather than truncate
    // ("earn…" and "finis…" told nobody anything).
    function stat(icon, label, val) {
        return `<div class="ws-tile"><span class="ws-vrow"><span class="ws-ic">${icon}</span>` +
               `<span class="ws-v">${val}</span></span><span class="ws-l">${label}</span></div>`;
    }
    function districtStrip(pl) {
        // On City the crown means "controlled" and pays a bonus. Star Territory
        // pays nothing for it, so the chips are a record of WHERE YOU RODE and
        // the crown is dropped rather than shown for a bonus that does not exist.
        const dominance = ActiveMap.has('hqBonus');
        const label = dominance ? 'Districts' : 'Territories';
        const chips = ActiveMap.regionKeys().map(dk => {
            const icon = HQ_META[dk]?.icon || '🏛️';
            const mine = pl.districtsVisited[dk] || 0;
            // Held outright — matching the bonus rule above, so the crown on
            // the card and the coins actually paid never disagree.
            const held = dominance && mine > 0 && state.players.every(q =>
                q.id === pl.id || (q.districtsVisited[dk] || 0) < mine);
            return `<span class="ws-chip${held ? ' ws-held' : ''}" title="${ActiveMap.regionName(dk)}${held ? ' — controlled' : ''}">` +
                   `${icon}<b>${mine}</b>${held ? '<i>👑</i>' : ''}</span>`;
        }).join('');
        return `<div class="ws-districts"><span class="ws-dlabel">${label}</span><span class="ws-chips">${chips}</span></div>`;
    }
    const RANK = ['1ST', '2ND', '3RD', '4TH'];
    // One tile per award a player took, first in their grid.
    function awardTiles(p) {
        return (state.bonusAwards || []).filter(a => a.winners.includes(p.id)).map(a => {
            const def = awardById(a.id);
            return def ? `<div class="ws-tile ws-award"><span class="ws-vrow"><span class="ws-ic">${def.icon}</span>` +
                `<span class="ws-v">+${def.coins}</span></span><span class="ws-l">${def.title}${a.tie ? ' (tie)' : ''}</span></div>` : '';
        }).join('');
    }
    function card(p, s, i) {
        const isW = !isTie && p === winner;
        let details;
        if (ActiveMap.has('finishBonus')) {
            const fin = p.pos >= HBD_FIN ? HBD_FINISH_BONUS : 0;
            details = `<div class="ws-grid">${
                stat('💰', 'Earned', p.coinsEarned)}${
                stat('💵', 'Left', p.coins)}${
                stat('🏆', 'Minigames', p.mgWins)}${
                stat('📍', 'Space', p.pos >= HBD_FIN ? '🏁' : p.pos)}${
                fin ? stat('🏁', 'Finish bonus', '+' + fin) : ''}</div>`;
        } else if (ActiveMap.has('stars')) {
            // The two LANES are reported separately — bought and fused — because
            // "how did you get there" is the argument people actually have about
            // this board, and one combined total answers it for nobody.
            details = `<div class="ws-grid">${
                stat('⭐', 'Stars', p.stars || 0)}${
                stat('🤠', 'Bought', p.starsBought || 0)}${
                stat('✨', 'Shards', p.shardStars || 0)}${
                stat('💵', 'Coins', p.coins)}${
                stat('🏆', 'Minigames', p.mgWins)}${
                stat('🔄', 'Laps', p.fullCircuitsCompleted)}</div>${districtStrip(p)}`;
        } else {
            details = `<div class="ws-grid">${
                stat('💰', 'Earned', p.coinsEarned)}${
                stat('💵', 'Coins', p.coins)}${
                stat('🏆', 'Minigames', p.mgWins)}${
                stat('🔄', 'Laps', p.fullCircuitsCompleted)}${
                stat('🎯', 'Bounties', p.contractsClaimed)}${
                stat('⚔️', 'Duels', p.duelsWon)}</div>${districtStrip(p)}`;
        }
        details = details.replace('<div class="ws-grid">', '<div class="ws-grid">' + awardTiles(p));
        const hex = (PLAYER_SLOTS[p.id] || PLAYER_SLOTS[0]).hex;
        // A tie shares the top place, so both read 1ST.
        const rank = isTie && sameChain(p, winner) ? 0 : i;
        return `<div class="win-card${isW ? ' winner-card' : ''}" style="--pc:${hex}">` +
               `<div class="win-card-head"><span class="win-rank">${RANK[rank] || ''}</span>` +
               `<span class="win-face" data-seat="${p.id}"></span>` +
               `<div class="win-card-name">${isW ? '👑 ' : ''}${_esc(p.name)}</div>` +
               `<div class="win-card-score">${s}</div></div>` +
               `<div class="win-card-stats">${details}</div></div>`;
    }
    // Best first, so a four-way result reads as a table rather than as seat order.
    document.getElementById('win-cards').innerHTML =
        ranked.map((p, i) => card(p, scores.get(p.id), i)).join('');
    document.getElementById('win-cards').classList.toggle('win-cards-many', players.length > 2);

    // The podium. The result used to open on a grid of 10 to 40 numbers; it now
    // opens on the top three standing on steps that rise 3rd, 2nd, 1st, with the
    // crown dropping onto the winner. The numbers are one tap away under MATCH
    // DETAILS. Places follow the same tie rule as the cards: a tie for the top
    // stands both players on the top step.
    const placeOf = (p, i) => (isTie && sameChain(p, winner)) ? 0 : i;
    _buildPodium(ranked.slice(0, 3).map((p, i) => ({
        p, place: placeOf(p, i), score: scores.get(p.id),
        hex: (PLAYER_SLOTS[p.id] || PLAYER_SLOTS[0]).hex,
    })), ActiveMap.has('stars') ? '⭐' : '🪙');
    _setDetails(false);

    // Persist 1-player record and surface a streak/record line.
    const statsEl = document.getElementById('win-stats');
    if (statsEl) {
        if (state.playStyle === '1p') {
            const playerWon = !isTie && winner.id === 0;
            const rec = Stats.recordVsBot(playerWon, isTie);
            const streakStr = (playerWon && rec.streak > 1) ? ` · 🔥 ${rec.streak} in a row` : '';
            statsEl.innerHTML = `Record vs Bot: <b>${rec.wins}W</b>–<b>${rec.losses}L</b>${rec.ties ? `–${rec.ties}T` : ''}${streakStr}`;
        } else {
            statsEl.innerHTML = '';
        }
    }

    _wireRotate();
    // Upright in whatever way the phone is actually held. The screen used to
    // open rotated 90° unconditionally — right for TABLETOP, where the phone lies
    // flat between two players and the long edge faces them, but on every phone
    // held upright in 1P or pass-and-play the match's payoff appeared on its side
    // (RELEASE_AUDIT UX-04). Tabletop keeps the rotated read; ROTATE flips either.
    const upright = window.innerHeight > window.innerWidth && state.playStyle !== 'tabletop';
    const scr = document.getElementById('win-screen');
    scr.classList.toggle('portrait', upright);

    // Confetti for a few seconds, then gone — and none at all under reduce
    // motion (the game's own setting or the system's).
    const confettiEl = document.getElementById('win-confetti'); confettiEl.innerHTML = '';
    clearTimeout(_confettiT);
    if (!_reduceMotion()) {
        const colors = ['#f59e0b','#a855f7','#3b82f6','#ef4444','#4ade80','#fbbf24','#ec4899'];
        for (let i = 0; i < 60; i++) {
            const el = document.createElement('div'); el.className = 'confetti-piece';
            el.style.cssText = `left:${Math.random()*100}%;top:-10px;background:${colors[Math.floor(Math.random()*colors.length)]};width:${6+Math.random()*8}px;height:${6+Math.random()*8}px;animation-duration:${2+Math.random()*1.6}s;animation-delay:${Math.random()*1.2}s;`;
            confettiEl.appendChild(el);
        }
        _confettiT = setTimeout(() => { confettiEl.innerHTML = ''; }, 4800);
    }
    MatchSave.clear();   // the match is over; there is nothing to come back to
    scr.style.display = 'flex';
    // The chart is drawn at the size its row actually has, so its labels are
    // real 12 px text rather than a squashed picture — which means the screen
    // has to be laid out first.
    const inner = document.getElementById('win-inner');
    if (inner) inner.scrollTop = 0;
    _renderRaceChart();
    _paintPortraits(ranked);
    (setMusicMood('menu'), sfx('win'));
}

let _confettiT = null;

// ---- The podium ------------------------------------------------------------
//
// Steps in podium order (2nd, 1st, 3rd), each rising in turn: 3rd, then 2nd,
// then 1st, then the crown. A score counts up on its step as it lands, with a
// tick of sound. Under reduce motion it is all simply there. `data-done` goes on
// the podium once the last of it has settled (QA waits on it for pictures).
const _podiumTimers = [];
const PODIUM_BEAT = { 2: 250, 1: 650, 0: 1100, crown: 1650, done: 2300 };

function _buildPodium(spots, unit) {
    const el = document.getElementById('win-podium');
    if (!el) return;
    _podiumTimers.splice(0).forEach(clearTimeout);
    // A second render of a screen already up (a repeated end-of-match call)
    // shows the podium settled rather than knocking it down to rise again.
    const scr = document.getElementById('win-screen');
    const still = _reduceMotion() || (!!scr && scr.style.display === 'flex');
    const NUM = ['1', '2', '3'];
    // Two players: 2nd | 1st. Three or more: 2nd | 1st | 3rd.
    const order = spots.length >= 3 ? [1, 0, 2] : [1, 0];
    el.className = 'win-podium' + (still ? ' wp-still' : '') + (spots.length < 3 ? ' wp-two' : '');
    el.removeAttribute('data-done');
    el.innerHTML = order.filter(i => spots[i]).map(i => {
        const s = spots[i];
        const top = s.place === 0;
        return `<div class="wp-spot wp-p${s.place + 1}${top ? ' wp-top' : ''}" style="--pc:${s.hex}" data-place="${s.place}">` +
            (top ? `<div class="wp-crown" aria-hidden="true">👑</div>` : '') +
            `<img class="wp-face" data-seat="${s.p.id}" alt="">` +
            `<div class="wp-name">${_esc(s.p.name)}</div>` +
            `<div class="wp-score" data-to="${s.score}"><i>${unit}</i><b>${still ? s.score : 0}</b></div>` +
            `<div class="wp-step"><span class="wp-num">${NUM[s.place] || ''}</span></div></div>`;
    }).join('');
    if (still) { el.setAttribute('data-done', '1'); return; }
    const later = (ms, fn) => _podiumTimers.push(setTimeout(fn, ms));
    // The places rise lowest first; a tie on top rises together.
    [2, 1, 0].forEach(place => {
        const mine = [...el.querySelectorAll(`.wp-spot[data-place="${place}"]`)];
        if (!mine.length) return;
        later(PODIUM_BEAT[place], () => {
            mine.forEach(sp => {
                sp.classList.add('wp-up');
                _countUp(sp.querySelector('.wp-score'), place === 0 ? 900 : 600);
            });
            try { sfx(place === 0 ? 'land_good' : 'dice_land'); } catch (e) {}
        });
    });
    later(PODIUM_BEAT.crown, () => { el.classList.add('wp-crowned'); try { sfx('coin_gain'); } catch (e) {} });
    later(PODIUM_BEAT.done, () => el.setAttribute('data-done', '1'));
}

function _countUp(scoreEl, ms) {
    if (!scoreEl) return;
    const b = scoreEl.querySelector('b');
    const to = +scoreEl.dataset.to || 0;
    const t0 = performance.now();
    const step = () => {
        if (!b.isConnected) return;
        const k = Math.min(1, (performance.now() - t0) / ms);
        b.textContent = Math.round(to * (1 - Math.pow(1 - k, 3)));
        if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

// MATCH DETAILS: the per-player stat cards, folded away until asked for.
function _setDetails(open) {
    const body = document.getElementById('win-body');
    const btn = document.getElementById('btn-win-details');
    if (!body || !btn) return;
    body.classList.toggle('details-open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.querySelector('span').textContent = open ? '▴' : '▾';
}

function _reduceMotion() {
    try {
        if (document.body.classList.contains('reduce-motion')) return true;
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
}

function _esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// ---- The players' own 3D pieces -------------------------------------------
//
// The same render the character picker uses (Renderer.renderCharacterPortraits:
// one throwaway WebGL context per call, released straight after). Made once per
// character and colour and kept, so a rematch's win screen costs nothing, and
// painted a frame after the screen is up so it never holds the screen back. No
// WebGL: the cards simply have no face.
const _faceCache = new Map();

function _paintPortraits(ranked) {
    setTimeout(async () => {
        let R = null;
        try { R = await import('../engine/Renderer.js'); } catch (e) { return; }
        ranked.forEach((p, i) => {
            const key = `${p.charType}|${p.color}`;
            let url = _faceCache.get(key);
            if (url === undefined) {
                try { url = (R.renderCharacterPortraits([p.charType], p.color, 176) || {})[p.charType] || null; }
                catch (e) { url = null; }
                _faceCache.set(key, url);
            }
            if (!url) return;
            document.querySelectorAll(`#win-podium .wp-face[data-seat="${p.id}"]`).forEach(el => {
                el.src = url; el.classList.add('is-on');
            });
            document.querySelectorAll(`#win-cards .win-face[data-seat="${p.id}"]`).forEach(el => {
                el.style.backgroundImage = `url("${url}")`;
                el.classList.add('is-on');
            });
        });
    }, 60);
}

// ---- The race, turn by turn ----------------------------------------------
//
// Board progress for both players against turn number. `state.history` stores
// progress normalised 0..1 (HBD) or laps + lap-fraction (City Circuit), so one
// chart shape serves both maps. Drawn as inline SVG — no dependency, scales to
// whatever box the landscape layout gives it.
// City Circuit is a lap map scored on coins. Where you happen to be standing
// when the last round ends says almost nothing about who won — a player can be
// half a lap behind and 40 coins up. So City plots the COIN totals at each
// round boundary, and HBD (an actual race to a finish line) keeps position.
//
// Round boundaries, not turns: the round is the unit City is played in, coins
// swing hard inside one (an HQ payout, a minigame, a duel), and a per-turn line
// is a sawtooth nobody can read. Taking the last sample of each round gives one
// point per round — the standing as each round closed.
function _coinsByRound(h) {
    const out = [];
    let cur = null;
    h.forEach(e => {
        // `history.round` is state.currentRound at record time, which counts
        // rounds COMPLETED — so the opening round's samples carry 0. The HUD
        // counter now prints the round being PLAYED, and an axis that starts at
        // 0 next to a counter that said ROUND 1 reads as a different match.
        const r = (e.round || 0) + 1;
        if (!cur || cur.round !== r) { cur = { round: r, coins: e.coins.slice() }; out.push(cur); }
        else cur.coins = e.coins.slice();
    });
    // A match that never completed a round still has a story to tell; fall back
    // to the raw turn samples rather than drawing a single dot.
    return out.length >= 2 ? out : null;
}

function _renderRaceChart() {
    const host = document.getElementById('win-chart');
    const legend = document.getElementById('win-chart-legend');
    if (!host) return;
    const h = state.history || [];
    if (h.length < 2) {
        host.innerHTML = '<div class="win-chart-empty">Match too short to chart</div>';
        if (legend) legend.innerHTML = '';
        return;
    }

    const isHBD  = ActiveMap.isLinear();
    const rounds = isHBD ? null : _coinsByRound(h);
    // What the line actually is, per board.
    const series = rounds
        ? rounds.map(e => ({ x: e.round, v: e.coins }))
        : h.map(e => ({ x: e.turn, v: isHBD ? e.prog : e.coins }));
    const unit   = rounds ? 'ROUND' : 'TURN';

    // Drawn at the pixel size of its row (1 unit = 1 CSS px), so the axis text
    // is real 12 px text at any width. It used to be a 320×150 picture
    // stretched with preserveAspectRatio="none", which squashed every label.
    const W = Math.max(240, Math.round(host.clientWidth || 320));
    const H = Math.max(140, Math.round(host.clientHeight || 200));
    const FS = 12, FONT = `font-size="${FS}" font-family="Nunito,system-ui,sans-serif" font-weight="700"`;
    const padL = isHBD ? 48 : 36, padR = 14, padT = 18, padB = 34;
    const iw = W - padL - padR, ih = H - padT - padB;
    const maxX = Math.max(...series.map(e => e.x), 1);
    const minX = Math.min(...series.map(e => e.x), 0);
    const spanX = Math.max(1, maxX - minX);
    const maxV = Math.max(1, ...series.map(e => Math.max(...e.v)));
    const x = t => padL + ((t - minX) / spanX) * iw;
    const y = v => padT + ih - (v / maxV) * ih;

    // One line per seat, in that seat's colour. Was two hard-coded strings.
    const colors = PLAYER_SLOTS.map(sl => sl.hex);
    const seats  = state.players.map(p => p.id);
    const last   = series[series.length - 1];
    const paths = seats.map(pi => {
        const pts = series.map(e => `${x(e.x).toFixed(1)},${y(e.v[pi]).toFixed(1)}`);
        const line = `<polyline fill="none" stroke="${colors[pi]}" stroke-width="3" ` +
                     `stroke-linejoin="round" stroke-linecap="round" points="${pts.join(' ')}"/>`;
        // One dot per round makes the sample points legible — a coin line is a
        // series of standings, not a continuous quantity. A turn-by-turn race
        // gets one dot where each runner ended instead.
        const dots = rounds
            ? series.map(e => `<circle cx="${x(e.x).toFixed(1)}" cy="${y(e.v[pi]).toFixed(1)}" r="3.2" fill="${colors[pi]}"/>`).join('')
            : `<circle cx="${x(last.x).toFixed(1)}" cy="${y(last.v[pi]).toFixed(1)}" r="5" fill="${colors[pi]}" stroke="#0d0820" stroke-width="2"/>`;
        return line + dots;
    }).join('');

    // Mark where the lead changed hands — the story beat people argue about.
    // At more than two seats "the lead" is whoever is top, so a flip is the
    // top seat changing rather than a sign change between two numbers.
    const leaderAt = e => {
        let best = -Infinity, who = -1, tied = false;
        seats.forEach(pi => {
            const v = e.v[pi];
            if (v > best) { best = v; who = pi; tied = false; }
            else if (v === best) { tied = true; }
        });
        return tied ? -1 : who;
    };
    const flips = [];
    for (let i = 1; i < series.length; i++) {
        const a = leaderAt(series[i - 1]), b = leaderAt(series[i]);
        if (a >= 0 && b >= 0 && a !== b) flips.push(series[i]);
    }
    const flipMarks = flips.map(e =>
        `<line x1="${x(e.x).toFixed(1)}" y1="${padT}" x2="${x(e.x).toFixed(1)}" y2="${padT + ih}" ` +
        `stroke="rgba(251,191,36,.45)" stroke-width="1" stroke-dasharray="3 3"/>`).join('');

    // Three faint guide lines: the floor, the middle, the top.
    const grid = [0, 0.5, 1].map(f =>
        `<line x1="${padL}" y1="${(padT + ih * (1 - f)).toFixed(1)}" x2="${W - padR}" y2="${(padT + ih * (1 - f)).toFixed(1)}" ` +
        `stroke="rgba(255,255,255,${f === 0 ? .28 : .09})" stroke-width="1"/>`).join('');

    // As many x labels as fit at ~44 px apart, always including the last.
    const ticks = [];
    const step = Math.max(1, Math.ceil(spanX / Math.max(2, Math.floor(iw / 44))));
    for (let t = minX; t <= maxX; t += step) {
        if (maxX - t < step * 0.6 && t !== maxX) continue;
        ticks.push(`<text x="${x(t).toFixed(1)}" y="${padT + ih + 17}" fill="rgba(255,255,255,.62)" ${FONT} text-anchor="middle">${t}</text>`);
    }
    if ((maxX - minX) % step !== 0) {
        ticks.push(`<text x="${x(maxX).toFixed(1)}" y="${padT + ih + 17}" fill="rgba(255,255,255,.62)" ${FONT} text-anchor="middle">${maxX}</text>`);
    }
    const xCaption = `<text x="${W - padR}" y="${H - 2}" fill="rgba(255,255,255,.45)" ${FONT} text-anchor="end" letter-spacing="1">${unit}S →</text>`;
    const finishLine = isHBD
        ? `<line x1="${padL}" y1="${y(1).toFixed(1)}" x2="${W - padR}" y2="${y(1).toFixed(1)}" ` +
          `stroke="rgba(251,191,36,.65)" stroke-width="1.5" stroke-dasharray="6 4"/>` +
          `<text x="${W - padR}" y="${(y(1) - 5).toFixed(1)}" fill="rgba(251,191,36,.9)" ${FONT} ` +
          `text-anchor="end">👑 CROWN</text>`
        : '';
    // A coin axis needs numbers on it; a normalised progress axis does not.
    const yl = (txt, vy) => `<text x="${padL - 6}" y="${(vy + 4).toFixed(1)}" fill="rgba(255,255,255,.62)" ${FONT} text-anchor="end">${txt}</text>`;
    const yLabels = isHBD
        ? yl('FINISH', padT) + yl('START', padT + ih)
        : yl(maxV, padT) + yl(Math.round(maxV / 2), padT + ih / 2) + yl(0, padT + ih);

    host.innerHTML =
        `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" ` +
        `aria-label="${isHBD ? 'Board progress per turn' : 'Coin totals at the end of each round'} for all players">` +
        grid + flipMarks + finishLine + paths + yLabels +
        ticks.join('') + xCaption + `</svg>`;

    const title = document.querySelector('.win-chart-title');
    if (title) title.textContent = isHBD ? 'THE RACE, TURN BY TURN' : 'COINS, ROUND BY ROUND';

    if (legend) {
        const flipTxt = flips.length
            ? `<span><span class="wc-swatch" style="background:rgba(251,191,36,.8)"></span>lead changed <b>${flips.length}×</b></span>`
            : '<span>lead never changed</span>';
        legend.innerHTML =
            state.players.map(pl =>
                `<span><span class="wc-swatch" style="background:${colors[pl.id]}"></span><b>${_esc(pl.name)}</b></span>`).join('') +
            `<span>${unit.toLowerCase()}s: <b>${maxX}</b></span>` + flipTxt;
    }
}

// The toggle, for a phone being passed round a table.
function _wireRotate() {
    const btn = document.getElementById('btn-win-rotate');
    const scr = document.getElementById('win-screen');
    if (!btn || !scr || btn._wired) return;
    btn._wired = true;
    const det = document.getElementById('btn-win-details');
    if (det) det.addEventListener('click', () => {
        const open = !document.getElementById('win-body').classList.contains('details-open');
        _setDetails(open);
        try { sfx('ui_confirm'); } catch (e) {}
        // Bring the cards into view as they open.
        if (open) setTimeout(() => det.scrollIntoView({ block: 'start', behavior: _reduceMotion() ? 'auto' : 'smooth' }), 30);
    });
    // The chart is drawn to its row's size, and the row changes shape.
    btn.addEventListener('click', () => { scr.classList.toggle('portrait'); _renderRaceChart(); });
    let t = null;
    window.addEventListener('resize', () => {
        if (scr.style.display === 'none' || !scr.style.display) return;
        clearTimeout(t); t = setTimeout(_renderRaceChart, 150);
    });
}
