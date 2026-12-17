// ============================================================
// DOUBLE COINS — now and then a round's minigame pays twice.
//   The randomizer: ~30% of games, never two in a row, never more than three
//   plain in a row, the same answer from the same seed, kept in the save.
//   Shared screen: a doubled game shows the badge on its intro card, pays every
//   seat twice what the game paid (place, haul, tie split) and shows the sum on
//   the coins screen; the plain game after it pays and shows exactly as before.
//   Across phones: the host's flag reaches the card and the scoreboard, the
//   haul and the place ladder both double, a plain round does not.
// usage: node doublecoins.js     (writes qa/shot-doublecoins-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());

    // ── 1. The randomizer, on its own ────────────────────────────────────────
    const rng = await page.evaluate(async () => {
        const DC = await import('/src/core/DoubleCoins.js');
        const { state } = await import('/src/core/GameState.js');
        const keep = state.doubleCoins;
        const run = (seed, n) => {
            DC.reset(seed);
            const seq = [];
            for (let g = 0; g < n; g++) { seq.push(DC.decide() ? 1 : 0); DC.finish(); }
            return seq;
        };
        const one = run(12345, 40);
        const again = run(12345, 40);
        let total = 0, dbl = 0, twoInRow = 0, maxDry = 0, minRate = 1, maxRate = 0;
        for (let s = 1; s <= 200; s++) {
            const seq = run(s * 7919, 40);
            let dry = 0;
            seq.forEach((v, i) => {
                if (v && seq[i - 1]) twoInRow++;
                dry = v ? 0 : dry + 1; maxDry = Math.max(maxDry, dry);
            });
            const r = seq.reduce((a, b) => a + b, 0) / seq.length;
            minRate = Math.min(minRate, r); maxRate = Math.max(maxRate, r);
            total += seq.length; dbl += seq.reduce((a, b) => a + b, 0);
        }
        // decide() twice before finish() is one decision, not two.
        DC.reset(99); const a = DC.decide(); const b = DC.decide(); const games = state.doubleCoins.games; DC.finish();
        state.doubleCoins = keep;
        return { one: one.join(''), same: one.join('') === again.join(''),
                 rate1: one.reduce((x, y) => x + y, 0) / 40, rate: dbl / total,
                 twoInRow, maxDry, minRate, maxRate, stable: a === b && games === 1 };
    });
    ok('randomizer: 40 games from one seed land near one in three', rng.rate1 >= 0.2 && rng.rate1 <= 0.45, `${rng.one} → ${rng.rate1}`);
    ok('randomizer: 200 matches of 40 games average ~31%', rng.rate >= 0.27 && rng.rate <= 0.35, `rate ${rng.rate.toFixed(3)} (each match ${rng.minRate}–${rng.maxRate})`);
    ok('randomizer: never two double games in a row', rng.twoInRow === 0, `pairs ${rng.twoInRow}`);
    ok('randomizer: never more than three plain games in a row', rng.maxDry <= 3, `longest dry run ${rng.maxDry}`);
    ok('randomizer: the same seed gives the same games (resume/host safe)', rng.same);
    ok('randomizer: asking twice for one game rolls once', rng.stable);

    // ── 2. A two-seat match on one phone ────────────────────────────────────
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 2 }));
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 240000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return window.__QA.snapshot().gameState;
        }).catch(() => '');
        if (st === 'PRE_ROLL') break;
        await page.waitForTimeout(700);
    }
    ok('a two-seat match reaches the first roll', st === 'PRE_ROLL', st);
    await page.evaluate(async () => (await import('/src/core/Director.js')).pause());

    const wallets = () => page.evaluate(async () => (await import('/src/core/GameState.js')).state.players.map(p => p.coins));

    // Runs the round's minigame through the real contest. `prep` forces the
    // randomizer through its own rules: dry=3 means the next game IS double,
    // last=true means it is NOT.
    const round = async (label, prep, result, shot) => {
        await page.evaluate(async (prep) => {
            const { state } = await import('/src/core/GameState.js');
            const DC = await import('/src/core/DoubleCoins.js');
            if (!state.doubleCoins) DC.reset(4242);
            Object.assign(state.doubleCoins, prep, { pending: false, on: false });
            const GC = await import('/src/core/GameController.js');
            window.__dcDone = undefined;
            GC.runRoundContest(w => { window.__dcDone = { w }; });
        }, prep);
        // The reel stops on a game.
        await page.waitForFunction(() => {
            const t = document.getElementById('mg-intro-title');
            // The reel flicks through names first; the rules text arrives with
            // the real one.
            const d = document.getElementById('mg-intro-desc');
            return t && d && d.textContent.trim().length > 0 && document.getElementById('mg-intro-overlay').style.display !== 'none';
        }, null, { timeout: 15000 });
        await page.waitForTimeout(450);
        const intro = await page.evaluate(() => {
            const b = document.getElementById('mg-intro-double');
            return { shown: !!(b && b.offsetParent), text: b ? b.textContent : '' };
        });
        if (shot) await page.screenshot({ path: path.join(__dirname, `shot-doublecoins-${shot}-intro.png`) });
        const before = await wallets();
        // Drive the card, the hold screen and the ready gate to a live game.
        let live = false;
        for (let k = 0; k < 120 && !live; k++) {
            live = await page.evaluate(() => { try { window.__QA.step(); } catch (e) {} return window.__QA.snapshot().mgActive; });
            if (!live) await page.waitForTimeout(250);
        }
        await page.evaluate(async (r) => {
            const MGM = await import('/src/claw-core/minigames/MinigameManager.js');
            MGM.winMinigame(r.w, r.payouts || undefined);
        }, result);
        await page.waitForFunction(() => !!document.querySelector('#minigame-layer > .mg-score-screen'), null, { timeout: 8000 });
        await page.waitForTimeout(350);
        const board = await page.evaluate(() => {
            const scr = document.querySelector('#minigame-layer > .mg-score-screen');
            const panel = scr.querySelector('.mg-sc-bottom') || scr;
            return {
                doubled: scr.classList.contains('mg-sc-doubled'),
                tag: (panel.querySelector('.mg-sc-double') || {}).textContent || '',
                cards: [...panel.querySelectorAll('.mg-sc-card')].map(c => ({
                    total: (c.querySelector('.mg-sc-coins') || {}).textContent || '',
                    x2: (c.querySelector('.mg-sc-x2') || {}).textContent || '',
                })),
            };
        });
        const mid = await wallets();
        if (shot) await page.screenshot({ path: path.join(__dirname, `shot-doublecoins-${shot}-coins.png`) });
        // CONTINUE, then the round hands back.
        await page.waitForTimeout(500);
        await page.evaluate(() => { const b = document.querySelector('#minigame-layer .mg-sc-bottom .mg-sc-btn'); if (b) b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
        await page.waitForFunction(() => !!window.__dcDone, null, { timeout: 12000 }).catch(() => {});
        const after = await wallets();
        const tail = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            const b = document.getElementById('mg-intro-double');
            return { done: !!window.__dcDone, pending: !!state.doubleCoins.pending, badgeOff: !b || b.style.display === 'none', dc: state.doubleCoins };
        });
        const gain = after.map((c, i) => c - before[i]);
        return { label, intro, board, before, mid, after, gain, tail };
    };

    // A doubled game with a haul: 1st place 10 + caught 6 for seat 0, 2nd place
    // 5 + caught 4 for seat 1 — each doubled.
    const d1 = await round('double', { dry: 3, last: false }, { w: 0, payouts: [6, 4] }, 'local');
    ok('doubled game: DOUBLE COINS badge on the intro card', d1.intro.shown && /DOUBLE COINS/.test(d1.intro.text), JSON.stringify(d1.intro));
    ok('doubled game: every seat is paid twice (16→32, 9→18)', d1.gain[0] === 32 && d1.gain[1] === 18, JSON.stringify(d1.gain));
    ok('doubled game: the coins screen says DOUBLE COINS', d1.board.doubled && /DOUBLE COINS/.test(d1.board.tag), JSON.stringify(d1.board));
    ok('doubled game: each card shows the sum', /16 ×2 = 32/.test(d1.board.cards[0]?.x2 || '') && /9 ×2 = 18/.test(d1.board.cards[1]?.x2 || ''), JSON.stringify(d1.board.cards));
    ok('doubled game: the card totals already include the top-up', d1.board.cards.every((c, i) => c.total.startsWith(String(d1.mid[i]))) && d1.mid.join() === d1.after.join(), JSON.stringify({ cards: d1.board.cards, mid: d1.mid, after: d1.after }));
    ok('doubled game: the round hands back and the flag clears', d1.tail.done && !d1.tail.pending && d1.tail.badgeOff, JSON.stringify(d1.tail));

    // The next game cannot be double (never two in a row) — no forcing needed.
    const p1 = await round('plain', {}, { w: 1 }, null);
    ok('the game after a double is plain (never two in a row)', !p1.intro.shown && p1.tail.dc && p1.tail.dc.last === false, JSON.stringify({ intro: p1.intro, dc: p1.tail.dc }));
    ok('plain game: paid exactly the ladder (10 / 5)', p1.gain[1] === 10 && p1.gain[0] === 5, JSON.stringify(p1.gain));
    ok('plain game: no doubling on the coins screen', !p1.board.doubled && !p1.board.tag && p1.board.cards.every(c => !c.x2), JSON.stringify(p1.board));

    // A doubled tie: the shared first and second places (7 each) are doubled.
    const t1 = await round('tie', { dry: 3, last: false }, { w: -1 }, null);
    ok('doubled tie: both seats paid twice their share (7→14)', t1.gain[0] === 14 && t1.gain[1] === 14, JSON.stringify(t1.gain));
    ok('doubled tie: each card shows 7 ×2 = 14', t1.board.cards.every(c => /7 ×2 = 14/.test(c.x2)), JSON.stringify(t1.board.cards));

    // The "minigame next" banner says so too.
    const banner = await page.evaluate(async () => {
        const UI = await import('/src/ui/UIManager.js');
        UI.announceMinigameIncoming([0, 1], true);
        const on = document.getElementById('realm-banner').textContent;
        UI.announceMinigameIncoming([0, 1], false);
        const off = document.getElementById('realm-banner').textContent;
        document.getElementById('realm-banner').style.display = 'none';
        return { on, off };
    });
    ok('the MINIGAME NEXT banner names a double coins game, and only that', /DOUBLE COINS/.test(banner.on) && !/DOUBLE COINS/.test(banner.off), JSON.stringify(banner));

    // The record is plain match data, so the save keeps it.
    const saved = await page.evaluate(async () => {
        const MS = await import('/src/core/MatchSave.js');
        const { state } = await import('/src/core/GameState.js');
        MS.save({});
        const snap = MS.load();
        return { live: JSON.stringify(state.doubleCoins), saved: JSON.stringify(snap && snap.state.doubleCoins) };
    });
    ok('the match save keeps the randomizer record', saved.saved === saved.live && saved.saved !== 'null', JSON.stringify(saved));

    // ── 3. Across phones (the host's path, run on this page) ────────────────
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); window.__dcStyle = state.playStyle; });
    const net = async (prep, scores, shot) => {
        await page.evaluate(async ({ prep }) => {
            const { state } = await import('/src/core/GameState.js');
            const GC = await import('/src/core/GameController.js');
            const NM = await import('/src/net/NetMinigame.js');
            state.playStyle = 'online'; state.localSeat = 0;
            Object.assign(state.doubleCoins, prep, { pending: false, on: false });
            // The same hook NetGame registers on the host.
            GC.setOnlineContest((seats, done, opts = {}) => { NM.hostRun('lootcatch', seats, done, { award: !!opts.award, double: !!opts.double }); return true; });
            window.__dcDone = undefined;
            GC.runRoundContest(w => { window.__dcDone = { w }; });
        }, { prep });
        await page.waitForTimeout(500);
        const card = await page.evaluate(() => {
            const b = document.getElementById('solo-double');
            return { shown: !!(b && b.offsetParent), text: b ? b.textContent : '' };
        });
        if (shot) await page.screenshot({ path: path.join(__dirname, `shot-doublecoins-${shot}-intro.png`) });
        const before = await wallets();
        await page.evaluate(async (sc) => {
            const NM = await import('/src/net/NetMinigame.js');
            NM.hostScore(0, sc[0]); NM.hostScore(1, sc[1]);
        }, scores);
        // The scores show first; the coins screen follows SCORE_MS later.
        await page.waitForTimeout(4800);
        const board = await page.evaluate(() => ({
            tag: (() => { const b = document.getElementById('solo-board-double'); return b && b.offsetParent ? b.textContent : ''; })(),
            rows: [...document.querySelectorAll('#solo-rows .solo-row')].map(r => r.textContent),
            note: (document.getElementById('solo-board-note') || {}).textContent || '',
        }));
        if (shot) await page.screenshot({ path: path.join(__dirname, `shot-doublecoins-${shot}-coins.png`) });
        await page.waitForFunction(() => !!window.__dcDone, null, { timeout: 10000 }).catch(() => {});
        const after = await wallets();
        return { card, board, gain: after.map((c, i) => c - before[i]) };
    };
    // Loot Catch pays its haul (capped at 30) on top of the place ladder.
    // Doubled: seat 0 caught 12 + 1st 10 = 22 → 44; seat 1 caught 5 + 2nd 5 = 10 → 20.
    const n1 = await net({ dry: 3, last: false }, [12, 5], 'net');
    ok('online: the host\'s DOUBLE COINS flag reaches the round card', n1.card.shown && /DOUBLE COINS/.test(n1.card.text), JSON.stringify(n1.card));
    ok('online: haul and place both doubled (+44 / +20)', n1.gain[0] === 44 && n1.gain[1] === 20, JSON.stringify(n1.gain));
    ok('online: the scoreboard shows DOUBLE COINS and each sum', /DOUBLE COINS/.test(n1.board.tag) && n1.board.rows.some(r => /22 ×2 = 44/.test(r)) && n1.board.rows.some(r => /10 ×2 = 20/.test(r)), JSON.stringify(n1.board));
    const n2 = await net({}, [3, 8], null);
    ok('online: the next round is plain — no badge, ladder and haul once (+8 / +18)', !n2.card.shown && !n2.board.tag && n2.gain[0] === 8 && n2.gain[1] === 18 && n2.board.rows.some(r => /\+18/.test(r)), JSON.stringify(n2));
    // A phone that joined is told, never rolls: the client replays the
    // announcement with the flag, and a replica's decide() refuses to roll.
    const client = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const NM = await import('/src/net/NetMinigame.js');
        const DC = await import('/src/core/DoubleCoins.js');
        const games = state.doubleCoins.games;
        state.netReplica = true;
        const rolled = DC.decide();
        const untouched = state.doubleCoins.games === games && !state.doubleCoins.pending;
        state.netReplica = false;
        NM.playLocally('lootcatch', 7, [0, 1], true);
        const b = document.getElementById('solo-double');
        const shown = !!(b && b.offsetParent);
        NM.clearScreens();
        state.playStyle = window.__dcStyle; state.localSeat = null;
        return { rolled, untouched, shown };
    });
    ok('online client: shows the flag it is told and never rolls', client.rolled === false && client.untouched && client.shown, JSON.stringify(client));

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`DOUBLECOINS ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
