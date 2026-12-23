// ============================================================
// A WHOLE ONLINE MATCH, ON TWO PHONES
//
// The other net probes each test one slice: the lobby (lobby.js), turns
// agreeing (net.js), a duel (netduel.js), what a client sees (netfx.js), one
// minigame round started by hand (netmg.js). None of them plays a match from
// the lobby to the end screen, which is the thing a player actually does. This
// one does, over the loopback transport (`?net=local`, a BroadcastChannel
// between two pages of one browser), so it covers everything but the WebRTC
// hop:
//
//   lobby → join → City Circuit (6-round sprint) → turns from BOTH pages →
//   the round's minigame on both → … → the final round's minigame → the
//   match-end screen on both.
//
// Checks:
//   • both pages agree on positions, coins, whose turn and the round at every
//     turn boundary (sampled while the host is provably still);
//   • the turn counter never jumps by more than one, and both seats take turns;
//   • nothing stalls: outside a minigame, the game never sits unchanged for
//     more than 20 s (the longest freeze is printed, with where it was);
//   • every minigame round shows its card, its game and its scoreboard on both
//     pages, and the scoreboard comes down on both;
//   • the match-end screen appears on both pages;
//   • no page errors.
//
// To fit a CI budget the match skips ahead after the first minigame round: the
// host's round counter is moved to the second-to-last round (a host-side state
// change the snapshot carries to the other page), so the next round end is the
// final one and the match ends after it. QA_FULL=1 plays all six rounds.
//
// usage: node netmatch.js          env: QA_FULL=1, QA_BUDGET=<seconds>
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
            '--enable-unsafe-swiftshader', '--mute-audio'];
const FULL = process.env.QA_FULL === '1';
const BUDGET_S = parseInt(process.env.QA_BUDGET || (FULL ? '7200' : '3000'), 10);
const STALL_MS = 20000;
// QA_MAP=tidal_isles plays the same match on Tidal Isles (forks with the tide,
// the boat, landmarks and their takeover card, the chest).
const MAP = process.env.QA_MAP || 'city_circuit';

const pass = [], fail = [], notes = [];
const ok = (n, c, d) => (c ? pass : fail).push(`${n}${d ? ` — ${d}` : ''}`);
const t0 = Date.now();
const el = () => `${Math.round((Date.now() - t0) / 1000)}s`;
const log = m => console.log(`[${el()}] ${m}`);

async function newPage(ctx, label, errors) {
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`[${label}] PAGEERROR ${e.message}`));
    page.on('console', m => {
        const t = m.text();
        if (m.type() === 'error' && !/Failed to load resource/.test(t)) errors.push(`[${label}] ${t}`);
        if (m.type() === 'warning' && /\[net\]|\[solo\]|\[cmd\]/.test(t)) errors.push(`[${label}] WARN ${t}`);
    });
    await page.addInitScript(() => {
        try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {}
    });
    await page.goto(BASE + '?net=local', { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.__QA, null, { timeout: 20000 });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    // Two things this probe cannot get by polling from outside, because one
    // poll of two software-GL pages takes seconds:
    //   • the round's screens, sampled every 100 ms and OR-ed until read, so a
    //     3.8 s scoreboard cannot fall between two polls;
    //   • a game clock: the renderer steps every animation (set pieces, hops,
    //     flyovers) by min(frame time, 0.1 s), so at the 2-3 fps of software GL
    //     a 6 s set piece takes 25 s of wall time. A freeze is measured in this
    //     clock, which is what a phone drawing at full rate would sit through.
    await page.evaluate(() => {
        const vis = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
        window.__soloAcc = { card: false, board: false, play: false, title: '', winRow: -1 };
        setInterval(() => {
            const a = window.__soloAcc;
            const layer = vis('solo-layer');
            if (layer && vis('solo-card')) {
                a.card = true;
                a.title = (document.getElementById('solo-title') || {}).textContent || a.title;
            }
            if (layer && vis('solo-board')) {
                a.board = true;
                // Rows are RANKED (the winner on top), not in seat order: winRow is a place, not a seat.
                const w = [...document.querySelectorAll('#solo-rows .solo-row')].findIndex(r => r.classList.contains('is-win'));
                if (w >= 0) a.winRow = w;
            }
            if (vis('minigame-layer') && document.querySelector('#minigame-layer canvas')) a.play = true;
        }, 100);
        // A trace of the flow (state, whose turn, the round winner held for the
        // next turn, which modal is up), kept on change, so "who went first
        // after the round" can be read back when it goes wrong.
        window.__flow = [];
        import('/src/core/GameState.js').then(({ state: S }) => {
            let last = '';
            setInterval(() => {
                const m = [...document.querySelectorAll('.modal-box')].find(b => b.style.display === 'block');
                const k = `${S.gameState}|${S.activePlayer}|${S.lastMinigameWinner}|${m ? m.id : ''}|${S.mgContext || ''}|${S.totalTurns}|${S.currentRound}`;
                if (k !== last) { last = k; window.__flow.push(`${Math.round(performance.now() / 100) / 10}s ${k}`); if (window.__flow.length > 80) window.__flow.shift(); }
            }, 50);
        });
        window.__gclock = 0;
        let last = performance.now();
        const tick = now => { window.__gclock += Math.min((now - last) / 1000, 0.1); last = now; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
    });
    return page;
}

// Everything about one page the checks need, in one round trip.
const look = page => page.evaluate(async () => {
    const S = (await import('/src/core/GameState.js')).state;
    const SA = await import('/src/claw-core/minigames/SoloArena.js');
    const vis = id => {
        const e = document.getElementById(id);
        if (!e) return false;
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    };
    const layer = vis('solo-layer');
    const go = document.getElementById('btn-solo-go');
    const mgLayer = vis('minigame-layer');
    const acc = window.__soloAcc || {};
    window.__soloAcc = { card: false, board: false, play: false, title: '', winRow: -1 };
    return {
        acc, gclock: window.__gclock || 0, ctx: S.mgContext || null,
        gs: S.gameState, ap: S.activePlayer, turns: S.totalTurns, round: S.currentRound,
        rounds: S.cityRounds, seat: S.localSeat,
        p: S.players.map(p => ({ pos: p.pos, coins: p.coins })),
        soloCard: layer && vis('solo-card'),
        soloBoard: layer && vis('solo-board'),
        soloTitle: (document.getElementById('solo-title') || {}).textContent || '',
        goReady: layer && !!go && getComputedStyle(go).display !== 'none' && !go.disabled,
        playing: SA.isSolo() || (mgLayer && !!document.querySelector('#minigame-layer canvas')),
        win: vis('win-screen'),
        over: ['ally-arrival', 'gate-overlay', 'junction-layer', 'branch-choice-overlay', 'city-briefing',
               'mg-intro-overlay', 'minigame-layer', 'map-ui', 'pass-modal'].filter(vis),
        modals: [...document.querySelectorAll('.modal-box, .modal')].filter(m => {
            const cs = getComputedStyle(m); return cs.display !== 'none' && m.getBoundingClientRect().width > 0;
        }).map(m => m.id).filter(Boolean),
    };
});

const sameGame = (a, b) => a.ap === b.ap && a.turns === b.turns && a.round === b.round
    && a.p.length === b.p.length
    && a.p.every((q, k) => q.pos === b.p[k].pos && q.coins === b.p[k].coins);

// What a page is doing while the game looks frozen: the Director's pending
// beats, the camera, a forced move in flight, and how fast it is drawing.
const diag = page => page.evaluate(async () => {
    const S = (await import('/src/core/GameState.js')).state;
    const D = await import('/src/core/Director.js');
    const fps = await new Promise(res => {
        let n = 0; const t = performance.now();
        const f = () => { n++; if (performance.now() - t < 1000) requestAnimationFrame(f); else res(n); };
        requestAnimationFrame(f);
    });
    return { gs: S.gameState, cam: S.cameraState, forced: S.pendingForcedMove || 0,
             dir: D.debugState(), fps };
});

(async () => {
    const errors = [];
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const ctx = await browser.newContext({ viewport: { width: 412, height: 892 }, hasTouch: true });
    let pages = [];

    try {
        const host = await newPage(ctx, 'host', errors);
        const guest = await newPage(ctx, 'guest', errors);
        pages = [host, guest];

        // ---- lobby → join ----------------------------------------------------
        await host.click('#btn-friends');   // ONLINE lives behind PLAY WITH FRIENDS
        await host.click('#btn-online');
        await host.click('#btn-lobby-host');
        await host.waitForFunction(() => document.getElementById('lobby').dataset.phase === 'room', null, { timeout: 15000 });
        const code = (await host.textContent('#lobby-code')).trim();
        await host.fill('#lobby-name', 'Host'); await host.dispatchEvent('#lobby-name', 'input');

        await guest.click('#btn-friends');   // ONLINE lives behind PLAY WITH FRIENDS
        await guest.click('#btn-online');
        await guest.fill('#lobby-code-input', code);
        await guest.dispatchEvent('#lobby-code-input', 'input');
        await guest.click('#btn-lobby-join');
        await guest.waitForFunction(() => document.getElementById('lobby').dataset.phase === 'room', null, { timeout: 15000 });
        await guest.fill('#lobby-name', 'Guest'); await guest.dispatchEvent('#lobby-name', 'input');
        await guest.waitForTimeout(400);
        const roster = await Promise.all(pages.map(p => p.evaluate(async () => {
            const N = await import('/src/net/NetSession.js');
            return { seat: N.mySeat(), role: N.role(), names: N.roster().map(r => r.name) };
        })));
        ok('lobby: guest joins the host\'s room with its own seat',
            roster[0].seat === 0 && roster[1].seat === 1 && roster[0].role === 'host',
            JSON.stringify(roster));

        await host.click('[data-lobby-char="slime"]');   await host.waitForTimeout(200);
        await host.click('#btn-lobby-ready');            await host.waitForTimeout(200);
        await guest.click('[data-lobby-char="ghost"]');  await guest.waitForTimeout(200);
        await guest.click('#btn-lobby-ready');           await guest.waitForTimeout(400);
        await host.waitForFunction(() => !document.getElementById('btn-lobby-start').disabled, null, { timeout: 15000 });
        await host.click('#btn-lobby-start');
        await host.waitForSelector('#map-select', { state: 'visible', timeout: 10000 });
        await host.click(`[data-map-id="${MAP}"]`);
        await host.click('[data-city-rounds="6"]');
        await host.click('#btn-map-confirm');
        log(`room ${code}, ${MAP} 6 rounds started`);

        // ---- boot: past the flyover and the briefing --------------------------
        const bootEnd = Date.now() + 240000;
        let booted = false;
        while (Date.now() < bootEnd) {
            await Promise.all(pages.map(p => p.evaluate(() => {
                const go = document.getElementById('btn-cb-start');
                const ov = document.getElementById('city-briefing');
                if (go && ov && getComputedStyle(ov).display !== 'none' && !go.disabled) go.click();
            }).catch(() => {})));
            const s = await Promise.all(pages.map(look));
            if (s.every(x => x.gs && x.gs !== 'INIT')) { booted = true; break; }
            await host.waitForTimeout(1000);
        }
        ok('the match starts on both pages', booted, booted ? '' : 'still INIT after 240s');
        log('booted');

        // ---- the match ---------------------------------------------------------
        const deadline = Date.now() + BUDGET_S * 1000;
        const disagreements = [];
        const skips = [];
        const turnsBySeat = [0, 0];
        let rollsFromGuest = 0;
        let lastTurns = null, lastAp = null, lastChecked = -1;
        let sig = '', sigSince = Date.now(), sigClock = 0, longest = { ms: 0, where: '' };
        const stalls = [];
        let skipped = false;
        // Per minigame round, what each page showed.
        const rounds = [];
        let cur = null;
        let winSeen = [false, false], winAt = null, hostOverAt = null;

        while (Date.now() < deadline) {
            const s = await Promise.all(pages.map(look));
            const h = s[0];

            // The end.
            s.forEach((x, i) => { if (x.win) winSeen[i] = true; });
            if (h.gs === 'GAME_OVER' && !hostOverAt) { hostOverAt = Date.now(); log('host GAME_OVER'); }
            if (winSeen.every(Boolean) && !winAt) {
                winAt = Date.now();
                log(`win screen on both pages; host ${h.gs}, turn ${h.turns}`);
            }
            // Keep driving for a few seconds past the win screen: a CONTINUE
            // pressed in the beat before it must not start another turn.
            if (winAt && Date.now() - winAt > 8000) break;
            if (hostOverAt && Date.now() - hostOverAt > 60000) break;

            // Turn bookkeeping on the host.
            if (lastTurns !== null && h.turns !== lastTurns) {
                if (h.turns - lastTurns > 1) skips.push(`turns ${lastTurns}→${h.turns}`);
                if (h.turns > lastTurns) turnsBySeat[lastAp] = (turnsBySeat[lastAp] || 0) + 1;
                log(`turn ${h.turns} · round ${h.round}/${h.rounds} · seat ${h.ap} up · coins ${h.p.map(q => q.coins).join('/')}`);
            }
            lastTurns = h.turns; lastAp = h.ap;

            // Minigame rounds: one entry per card that goes up.
            const anySolo = s.some(x => x.soloCard || x.soloBoard || x.playing);
            const seenSolo = s.some(x => x.acc.card || x.acc.board || x.acc.play);
            if ((anySolo || seenSolo) && !cur) {
                // The round-end contest runs with no context; a duel or a buddy
                // fight sets one, and only the round-end one hands the turn to
                // its winner.
                cur = { start: Date.now(), round: h.round, turns: h.turns, kind: h.ctx || 'round',
                        title: ['', ''], card: [false, false],
                        played: [false, false], board: [false, false], down: [false, false], end: null,
                        winner: null, next: null };
                rounds.push(cur);
                log(`minigame (${cur.kind}) opens, board round ${h.round}, turn ${h.turns}`);
            }
            if (cur) {
                s.forEach((x, i) => {
                    if (x.soloCard || x.acc.card) cur.card[i] = true;
                    const t = x.acc.title || (x.soloCard && x.soloTitle);
                    if (t) cur.title[i] = t;
                    if (x.playing || x.acc.play) cur.played[i] = true;
                    if (x.soloBoard || x.acc.board) cur.board[i] = true;
                    if (i === 0 && x.acc.winRow >= 0) cur.winner = x.acc.winRow;
                });
                // Two quiet polls, so the gap between the card coming down and
                // the game loading is not read as the round ending.
                cur.quiet = (!anySolo && !seenSolo) ? (cur.quiet || 0) + 1 : 0;
                if (cur.quiet >= 2) {
                    cur.down = [true, true];
                    cur.end = Date.now();
                    log(`minigame (${cur.kind}) closes after ${Math.round((cur.end - cur.start) / 1000)}s: ${JSON.stringify({ t: cur.title, card: cur.card, played: cur.played, board: cur.board, winner: cur.winner })}`);
                    cur = null;
                }
            }

            // The first turn after a round: the card said the winner goes
            // first, and a round is not a turn, so the counter must not move.
            const lastRound = rounds[rounds.length - 1];
            if (lastRound && lastRound.end && !lastRound.next && h.gs === 'PRE_ROLL') {
                lastRound.next = { turns: h.turns, ap: h.ap };
                // The round's end is noticed from the screens, two quiet polls
                // later; on a slow runner the host can already have played the
                // winner's turn by then. Read the first roll after the round's
                // result off the host's own flow trace instead.
                const fl = await host.evaluate(() => (window.__flow || []).slice()).catch(() => []);
                const ack = fl.map(x => x.split(' ')[1] || '').reduce((at, k, i) => (k.startsWith('MINIGAME_ACK|') ? i : at), -1);
                const nxt = ack >= 0 ? fl.slice(ack).map(x => (x.split(' ')[1] || '').split('|')).find(f => f[0] === 'PRE_ROLL') : null;
                if (nxt) lastRound.next = { turns: +nxt[5], ap: +nxt[1], from: 'trace' };
                // The winner as the HOST holds it for the next turn. The
                // scoreboard's rows are ranked (winner on top), not in seat
                // order, so the row read above always said seat 0.
                const ackRow = ack >= 0 ? (fl[ack].split(' ')[1] || '').split('|') : null;
                if (ackRow && +ackRow[2] >= 0) { lastRound.boardTop = lastRound.winner; lastRound.winner = +ackRow[2]; }
                log(`after the round: turn ${lastRound.next.turns}, seat ${lastRound.next.ap} up (winner ${lastRound.winner}, round opened at turn ${lastRound.turns}; ${lastRound.next.from || 'sampled'})`);
                if (lastRound.winner >= 0 && lastRound.next.ap !== lastRound.winner) {
                    const fl = await host.evaluate(() => (window.__flow || []).slice(-40)).catch(() => []);
                    log('host flow (gs|ap|lastMinigameWinner|modal|mgContext):\n    ' + fl.join('\n    '));
                }
            }

            // Stall watch: a signature of everything that moves, outside minigames.
            const nsig = JSON.stringify([h.gs, h.ap, h.turns, h.round, h.p, s.map(x => x.modals), s.map(x => x.over), anySolo]);
            if (nsig !== sig || anySolo || seenSolo) { sig = nsig; sigSince = Date.now(); sigClock = h.gclock; }
            else {
                // Game seconds: what a phone at full frame rate would sit through.
                const frozen = (h.gclock - sigClock) * 1000;
                const wall = Math.round((Date.now() - sigSince) / 1000);
                const where = `${h.gs} seat ${h.ap} turn ${h.turns} (${wall}s wall) modals ${JSON.stringify(s.map(x => x.modals))} overlays ${JSON.stringify(s.map(x => x.over))}`;
                if (frozen > longest.ms) longest = { ms: frozen, where };
                if (frozen > STALL_MS && !stalls.some(x => x.since === sigSince)) {
                    const d = await Promise.all(pages.map(p => diag(p).catch(e => String(e))));
                    stalls.push({ since: sigSince, where, diag: d });
                    log(`STALL >20 game-s at ${where} · ${JSON.stringify(d)}`);
                }
            }

            // Agreement at turn boundaries: host still, then guest, then host still.
            if (h.gs === 'PRE_ROLL' && h.turns !== lastChecked) {
                lastChecked = h.turns;
                await host.waitForTimeout(500);
                const a = await look(host);
                const g = await look(guest);
                const b = await look(host);
                if (a.gs === 'PRE_ROLL' && sameGame(a, b) && sameGame(a, h)) {
                    if (!sameGame(a, g)) disagreements.push({ turn: a.turns, host: a, guest: g });
                }
            }

            // Skip ahead once, after the first minigame round has closed.
            if (!FULL && !skipped && rounds.length >= 1 && !cur && h.gs === 'PRE_ROLL'
                && h.round >= 1 && h.round < h.rounds - 1) {
                const r = await host.evaluate(async () => {
                    const S = (await import('/src/core/GameState.js')).state;
                    S.currentRound = S.cityRounds - 1;
                    return S.currentRound;
                });
                skipped = true;
                notes.push(`skipped ahead: host round counter set to ${r} of ${h.rounds} after the first minigame round`);
                log(`skip ahead to round ${r}`);
            }

            // Drive. The page whose turn it is plays it; every page plays its
            // own side of a minigame round.
            await Promise.all(pages.map(async (p, i) => {
                const x = s[i];
                if (x.goReady) { await p.click('#btn-solo-go').catch(() => {}); return; }
                if (x.playing) {
                    const ang = Date.now() / 400 + i;
                    await p.mouse.move(206 + Math.sin(ang) * 90, 446 + Math.cos(ang) * 160).catch(() => {});
                    await p.mouse.down().catch(() => {});
                    await p.mouse.up().catch(() => {});
                    return;
                }
                if (x.soloCard || x.soloBoard) return;
                if (i === h.ap) {
                    const acted = await p.evaluate(() => window.__QA.step()).catch(() => '');
                    if (i === 1 && acted === 'ROLL') rollsFromGuest++;
                }
            }));
            await host.waitForTimeout(250);
        }

        // ---- verdicts ----------------------------------------------------------
        const fin = await Promise.all(pages.map(look));
        const secs = Math.round((Date.now() - t0) / 1000);
        notes.push(`played ${fin[0].turns} turns, ${rounds.length} minigame rounds, in ${secs}s; seat turns ${JSON.stringify(turnsBySeat)}`);
        notes.push(`longest freeze outside a minigame: ${Math.round(longest.ms / 1000)} game-s at ${longest.where}`);

        ok('both pages agree on positions, coins, turn and round at every turn boundary',
            disagreements.length === 0,
            disagreements.length ? JSON.stringify(disagreements[0]).slice(0, 400) : `${lastChecked >= 0 ? 'checked' : 'NO boundary checked'}`);
        ok('the turn counter never skips', skips.length === 0, skips.join(', '));
        ok('both seats take turns, the guest rolling from its own page',
            turnsBySeat[0] > 0 && turnsBySeat[1] > 0 && rollsFromGuest > 0,
            `seat turns ${JSON.stringify(turnsBySeat)}, guest rolls ${rollsFromGuest}`);
        ok('nothing stalls for over 20 s (game clock) outside a minigame', stalls.length === 0,
            stalls.map(x => x.where).slice(0, 3).join(' | '));
        const fullRounds = rounds.filter(r => r.card.every(Boolean) && r.played.every(Boolean)
            && r.board.every(Boolean) && r.end);
        ok('every minigame round shows card, game and scoreboard on both pages',
            rounds.length > 0 && fullRounds.length === rounds.length,
            `${fullRounds.length}/${rounds.length} complete on both`);
        ok('a minigame round starts and ends on both pages', fullRounds.length >= 1,
            JSON.stringify(rounds.map(r => ({ k: r.kind, t: r.title[0], card: r.card, played: r.played, board: r.board, closed: !!r.end }))).slice(0, 500));
        ok('every minigame round names the same game on both pages',
            rounds.every(r => r.title[0] === r.title[1]),
            JSON.stringify(rounds.map(r => r.title)));
        ok('every minigame round that opened also closed', rounds.every(r => r.end),
            `${rounds.filter(r => !r.end).length} left open`);
        const after = rounds.filter(r => r.next && r.kind === 'round');
        ok('after a minigame round no turn is spent and the winner goes first',
            after.length > 0 && after.every(r => r.next.turns === r.turns && r.next.ap === r.winner),
            JSON.stringify(rounds.map(r => ({ kind: r.kind, opened: r.turns, winner: r.winner, next: r.next }))));
        const last = rounds[rounds.length - 1];
        // From the host's own trace: once the last minigame's result is up, the
        // next thing is the end of the match, never another roll. (Judged from
        // the screens alone, a duel that ran into the final round on a slow
        // runner read as one long round that opened a turn early.)
        // currentRound counts rounds COMPLETED: once it reaches the match's
        // length, nobody may roll or move again.
        const flowEnd = await host.evaluate(() => (window.__flow || []).slice()).catch(() => []);
        const rows = flowEnd.map(x => (x.split(' ')[1] || '').split('|'));
        const total = fin[0].rounds || 6;
        const late = rows.filter(f => +f[6] >= total && ['PRE_ROLL', 'ROLLING', 'MOVING'].includes(f[0]));
        const ended = rows.filter(f => +f[6] >= total).map(f => f[0]);
        ok('no turn starts after the final round',
            winSeen.every(Boolean) && ended.length > 0 && late.length === 0 && fin[0].gs !== 'PRE_ROLL',
            `after round ${total} ended: ${[...new Set(ended)].join(' > ') || '(not in trace)'}; host now turn ${fin[0].turns}, ${fin[0].gs}` + (last ? `; last screen-read round opened at turn ${last.turns}` : ''));
        ok('the host reaches the end of the match', !!hostOverAt || fin[0].gs === 'GAME_OVER',
            `host ${fin[0].gs}, round ${fin[0].round}/${fin[0].rounds}`);
        ok('the match-end screen appears on both pages', winSeen.every(Boolean),
            `host ${winSeen[0]}, guest ${winSeen[1]}${winAt && hostOverAt ? `, ${Math.round((winAt - hostOverAt) / 1000)}s after GAME_OVER` : ''}`);
        if (winSeen.every(Boolean)) {
            const ranks = await Promise.all(pages.map(p => p.evaluate(() =>
                (document.getElementById('win-screen') || {}).innerText || '')));
            notes.push(`win screen text — host: ${ranks[0].replace(/\s+/g, ' ').slice(0, 140)}`);
            notes.push(`win screen text — guest: ${ranks[1].replace(/\s+/g, ' ').slice(0, 140)}`);
            ok('both end screens agree on final coins', sameGame({ ...fin[0], ap: 0, turns: 0 }, { ...fin[1], ap: 0, turns: 0 }),
                `host ${JSON.stringify(fin[0].p)}, guest ${JSON.stringify(fin[1].p)}`);
        }
        // The solo watchdog ending a round is a backstop working, not an
        // error: blind taps rarely sink a putt, and golf has no clock of its own.
        const watchdog = errors.filter(e => /watchdog fired/.test(e));
        if (watchdog.length) notes.push(`solo watchdog ended a round: ${watchdog.join(' | ')}`);
        const real = errors.filter(e => !/watchdog fired/.test(e));
        ok('no page errors', real.length === 0, real.slice(0, 4).join(' | '));
        for (let i = 0; i < pages.length; i++) {
            await pages[i].screenshot({ path: path.join(__dirname, `shot-netmatch-seat${i}.png`) }).catch(() => {});
        }
    } catch (e) {
        fail.push('HARNESS: ' + (e && e.message));
    }

    await browser.close();
    console.log(`\n=== A WHOLE ONLINE MATCH, TWO PAGES (loopback)${FULL ? ', all rounds' : ', skip-ahead'} ===`);
    notes.forEach(n => console.log('  ·     ' + n));
    pass.forEach(p => console.log('  PASS  ' + p));
    fail.forEach(f => console.log('  FAIL  ' + f));
    if (errors.length) { console.log('\n  ERRORS'); errors.slice(0, 12).forEach(e => console.log('    ' + e)); }
    console.log(`\n${pass.length} passed, ${fail.length} failed`);
    process.exit(fail.length ? 1 : 0);
})();
