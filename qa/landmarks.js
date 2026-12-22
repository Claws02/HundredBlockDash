// ============================================================
// LANDMARKS — Tidal Isles' "Landmarks you claim" (Caleb, Dec 21), which
//   replace the Harbours / District HQs there (src/core/Landmarks.js).
//   a. The board: four landmarks (one per island, no HQs), and the map tour
//      has a LANDMARKS stop.
//   b. Walking past an unowned landmark claims it: +5, the flag goes up in the
//      claimer's colour, and the token stays on the space while it happens.
//   c. A rival walking past pays the owner 3, with the token held there.
//   d. A rival person landing pays 6 and gets the takeover card; BUY makes it
//      theirs (-12), NOT NOW leaves it.
//   e. A bot that lands with coins to spare buys it.
//   f. Round-end rent pays each owner 2 per landmark.
//   g. A whole four-bot match plays out to the win screen with no page errors.
// usage: node qa/landmarks.js     (writes qa/shot-landmarks-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-landmarks-${name}.png`) });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = async (fn, ms, every = 150) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(every); } return null; };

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
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });

    // ---- a. The board ----
    const a = await page.evaluate(async () => {
        const M = (await import('/src/config/maps/tidal_isles.js')).default;
        const G = M.graph;
        const lm = Object.keys(G).filter(id => G[id].type === 'landmark');
        const hq = Object.keys(G).filter(id => G[id].type === 'hq');
        return { lm, hq, cfg: M.landmarks, feat: M.features };
    });
    ok('a four landmarks, one per island, and no HQs left', a.lm.length === 4 && a.hq.length === 0 && a.lm.every(id => a.cfg.nodes[id]), `${a.lm.join(',')} / hq: ${a.hq.join(',')}`);
    ok('a the numbers: claim 5, pass toll 3, land toll 6, takeover 12, rent 2', a.cfg.claim === 5 && a.cfg.passToll === 3 && a.cfg.landToll === 6 && a.cfg.takeover === 12 && a.cfg.rent === 2, JSON.stringify(a.cfg));

    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'tidal_isles', players: 2, rounds: 6 }));
    let st = '';
    for (let i = 0; i < 300; i++) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-map-tour-skip', 'btn-hbd-story-begin']) { const x = document.getElementById(id); if (x && x.offsetParent) x.click(); }
            const m = document.querySelector('#modal-overlay button'); if (m && m.offsetParent) m.click();
            const { state } = await import('/src/core/GameState.js');
            if (state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot) return 'READY';
            if (state.gameState !== 'PRE_ROLL' && state.gameState !== 'INIT') window.__QA.step();
            return state.gameState;
        }).catch(() => '');
        if (st === 'READY') break;
        await sleep(500);
    }
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    ok('a the match reaches P1\'s first roll', st === 'READY', st);
    const tour = await page.evaluate(async () => (await import('/src/engine/MapTour.js')).buildStops().map(s => s[0]));
    ok('a the map tour has a LANDMARKS stop', tour.includes('landmark'), tour.join(','));

    // Put `seat` on `from` and walk `n` with the real move code, recording
    // where the token is during each hold (PassHold).
    const walk = (seat, from, n, coins, bot) => page.evaluate(async ({ seat, from, n, coins, bot }) => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        const R = await import('/src/engine/Renderer.js');
        const PH = await import('/src/core/PassHold.js');
        const PC = await import('/src/ui/PassCallout.js');
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        for (const id of ['palm_4', 'reef_4', 'br_a_0']) if (state.board[id] && state.board[id].type !== 'landmark') state.board[id].type = 'coin';
        state.allyOnMap = null; state.players.forEach(q => { q.allies = []; });
        state.activePlayer = seat;
        const p = state.players[seat];
        p.isBot = bot; p.coins = coins;
        p.pos = from; R.placeToken(p, from);
        state.cameraState = 'FOLLOW'; R.resetCameraSmoothing(); R.snapCameraToActive();
        await new Promise(r => setTimeout(r, 400));
        const S = { samples: [], t0: performance.now() };
        window.__lm = S;
        S.iv = setInterval(() => {
            const co = document.getElementById('pass-callout');
            S.samples.push({ t: Math.round(performance.now() - S.t0), pos: p.pos, held: PH.active(), text: co && PC.isUp() ? co.textContent : '' });
        }, 100);
        state.gameState = 'MOVING';
        GC.moveThroughGraph(p, n);
        return true;
    }, { seat, from, n, coins, bot });
    const stopWalk = () => page.evaluate(async () => {
        const S = window.__lm; clearInterval(S.iv);
        const h = (await import('/src/core/PassHold.js')).lastHold();
        return { samples: S.samples, hold: h && h.end ? { start: Math.round(h.start - S.t0), end: Math.round(h.end - S.t0), kind: h.kind } : null };
    });
    const st8 = () => page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        const F = R.landmarkFlags();
        return { gs: state.gameState, own: { ...state.landmarks }, coins: state.players.map(q => q.coins), pos: state.players.map(q => q.pos),
                 flags: F ? F.qaInfo() : [], offer: (() => { const m = document.getElementById('landmark-offer-modal'); return !!m && getComputedStyle(m).display !== 'none' && m.offsetParent !== null; })(),
                 msg: (() => { const b = document.getElementById('btn-msg-continue'); return !!b && !!b.offsetParent; })() };
    });
    const heldOn = (samples, hold, node) => {
        const inside = hold ? samples.filter(s => s.t >= hold.start && s.t <= hold.end) : [];
        return { dur: hold ? hold.end - hold.start : 0, inside: inside.length, off: inside.filter(s => s.pos !== node).length, text: (inside.find(s => s.text) || {}).text || '' };
    };

    // After a BUY or NOT NOW the turn really ends (and may end the round):
    // let it run to the next person's roll before the next test.
    const quiet = async () => {
        await page.evaluate(() => window.__QA.bind());
        for (let i = 0; i < 160; i++) {
            const q = await page.evaluate(async () => {
                for (const id of ['btn-msg-continue', 'btn-cb-start']) { const x = document.getElementById(id); if (x && x.offsetParent) x.click(); }
                const m = document.querySelector('#modal-overlay button'); if (m && m.offsetParent) m.click();
                const { state } = await import('/src/core/GameState.js');
                if (state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot) return true;
                if (state.gameState !== 'PRE_ROLL' && state.gameState !== 'MOVING') window.__QA.step();
                return false;
            }).catch(() => false);
            if (q) break;
            await sleep(400);
        }
        await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    };

    // ---- b. Claim by walking past ----
    await walk(0, 'palm_3', 3, 10, false);
    let pic = false;
    await waitFor(async () => { const s = await page.evaluate(async () => (await import('/src/core/PassHold.js')).active()); if (s && !pic) { await sleep(600); await shot(page, 'claim'); pic = true; } const w = await st8(); return w.pos[0] === 'br_a_0' && w.gs !== 'MOVING' ? w : null; }, 30000);
    let r = await stopWalk(), s = await st8(), h = heldOn(r.samples, r.hold, 'palm_5');
    const f5 = s.flags.find(f => f.node === 'palm_5') || {};
    ok('b walking past claims it: +5 coins', s.own.palm_5 === 0 && s.coins[0] >= 15, `owner ${s.own.palm_5}, coins ${s.coins[0]}`);
    ok('b the flag goes up in P1\'s colour', f5.seat === 0 && f5.raised !== false && f5.shown, JSON.stringify(f5));
    ok('b the token stays on the landmark >= 1.5 s while it happens', r.hold && r.hold.kind === 'landmark' && h.dur >= 1500 && h.inside > 0 && h.off === 0, JSON.stringify({ ...h, kind: r.hold && r.hold.kind }));
    ok('b the callout shows +5 coins', /\+5 coins/.test(h.text), h.text);
    await page.evaluate(async () => { (await import('/src/ui/ModalManager.js')).closeAllModals(); });

    // ---- c. A rival walking past pays the toll ----
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.players[0].coins = 20; });
    await walk(1, 'palm_3', 3, 20, false);
    await waitFor(async () => { const w = await st8(); return w.pos[1] === 'br_a_0' && w.gs !== 'MOVING' ? w : null; }, 30000);
    r = await stopWalk(); s = await st8(); h = heldOn(r.samples, r.hold, 'palm_5');
    ok('c a rival walking past pays the owner 3', s.coins[0] === 23 && /−3 coins/.test(h.text), `rival ${s.coins[1]}, owner ${s.coins[0]}`);
    ok('c the rival\'s token stays on the landmark while the toll is paid', r.hold && r.hold.kind === 'toll' && h.dur >= 1500 && h.off === 0, JSON.stringify({ ...h, kind: r.hold && r.hold.kind }));
    await page.evaluate(async () => { (await import('/src/ui/ModalManager.js')).closeAllModals(); });

    // ---- d. A rival person lands: toll 6 and the takeover card ----
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.players[0].coins = 20; });
    await walk(1, 'palm_3', 2, 40, false);
    let w = await waitFor(async () => { const x = await st8(); if (x.msg && !x.offer) await page.click('#btn-msg-continue').catch(() => {}); return x.offer ? x : null; }, 30000);
    await stopWalk();
    ok('d landing pays the land toll of 6', !!w && w.coins[1] === 34 && w.coins[0] === 26, w ? `rival ${w.coins[1]}, owner ${w.coins[0]}` : 'no card');
    ok('d the takeover card comes up', !!w);
    if (w) {
        await sleep(400); await shot(page, 'offer');
        const txt = await page.evaluate(() => document.getElementById('landmark-offer-modal').textContent.replace(/\s+/g, ' '));
        ok('d the card names the price', /12/.test(txt), txt.slice(0, 120));
        await page.click('#btn-lm-buy');
        await sleep(800);
        s = await st8();
        ok('d BUY makes it theirs for 12 and repaints the flag', s.own.palm_5 === 1 && s.coins[1] === 22 && (s.flags.find(f => f.node === 'palm_5') || {}).seat === 1, `owner ${s.own.palm_5}, coins ${s.coins[1]}`);
        ok('d the card is gone afterwards', !s.offer);
        await quiet();
    }
    await page.evaluate(async () => { (await import('/src/ui/ModalManager.js')).closeAllModals(); });

    // NOT NOW
    await walk(0, 'palm_3', 2, 40, false);
    w = await waitFor(async () => { const x = await st8(); if (x.msg && !x.offer) await page.click('#btn-msg-continue').catch(() => {}); return x.offer ? x : null; }, 30000);
    await stopWalk();
    if (w) { await page.click('#btn-lm-skip'); await sleep(800); s = await st8(); await quiet(); }
    ok('d NOT NOW leaves it with its owner', !!w && s.own.palm_5 === 1 && !s.offer, w ? `owner ${s.own.palm_5}` : 'no card');
    await page.evaluate(async () => { (await import('/src/ui/ModalManager.js')).closeAllModals(); });

    // ---- e. A bot with coins to spare buys it ----
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        state.landmarks.reef_5 = 0; R.landmarkFlag('reef_5', 0, false);
    });
    await walk(1, 'reef_3', 2, 40, true);
    await waitFor(async () => { const x = await st8(); return x.own.reef_5 === 1 ? x : null; }, 30000);
    await stopWalk(); s = await st8();
    ok('e a bot that lands with coins to spare buys it', s.own.reef_5 === 1, `owner ${s.own.reef_5}, coins ${s.coins[1]}`);
    await shot(page, 'bot-buy');

    // ---- f. Rent ----
    const rent = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const L = await import('/src/core/Landmarks.js');
        const c0 = state.players.map(q => q.coins);
        const paid = L.payRent();
        return { paid, d: state.players.map((q, k) => q.coins - c0[k]), held: { ...state.landmarks } };
    });
    ok('f rent pays each owner 2 per landmark', rent.d[1] === 2 * Object.values(rent.held).filter(v => v === 1).length && rent.d[1] >= 4, JSON.stringify(rent));

    // ---- g. A whole bot match (the isles.js pattern: everyone a bot) ----
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        state.players.forEach(p => { p.isBot = true; p.coins = 10; p.landmarkClaims = 0; });
        state.landmarks = {};
        for (const id of ['palm_5', 'reef_5', 'wreck_5', 'peak_5']) (await import('/src/engine/Renderer.js')).landmarkFlag(id, null, false);
        state.currentRound = 0; state.tideShown = -1; state.activePlayer = 0; state.gameState = 'PRE_ROLL';
    });
    await page.evaluate(() => { window.__QA.bind(); window.__QA.setMinigameFastResolve(3000); });
    await page.evaluate(async () => { (await import('/src/core/GameController.js')).proceedTurn(); });
    let endGs = '';
    const t1 = Date.now();
    while (Date.now() - t1 < 900000) {
        endGs = await page.evaluate(() => window.__QA.step()).catch(() => '');
        if (endGs === 'WIN_SCREEN' || endGs === 'BOOT_ERROR') break;
        await sleep(250);
    }
    const end = endGs === 'WIN_SCREEN' ? await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        return { claims: state.players.reduce((a, q) => a + (q.landmarkClaims || 0), 0), held: Object.keys(state.landmarks).length, takeovers: state.players.reduce((a, q) => a + (q.landmarkTakeovers || 0), 0) };
    }) : null;
    await shot(page, 'match-end');
    ok('g a whole bot match plays to the win screen', !!end, `${endGs} after ${Math.round((Date.now() - t1) / 1000)} s ${JSON.stringify(end)}`);
    ok('g landmarks were claimed during it', !!end && end.claims > 0, end && `${end.claims} claims, ${end.held} held`);
    ok('g no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`LANDMARKS ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
