// ============================================================
// LANDMARKS — Tidal Isles' landmarks (src/core/Landmarks.js). Caleb, Dec 23:
//   "people should have to purchase the landmark for 10 coins. Then others can
//   either pay the fee for passing or buy the other owner out, they just have
//   to pay more than the last person paid (let people select how much they'd
//   like to pay for the landmark)." Also: "When I landed on a landmark, I
//   couldn't really read it fast enough."
//   a. The board: four landmarks (no HQs), the numbers, a map tour stop.
//   b. A person walking past an unowned one gets the buy card mid-walk (the
//      token stands on it): price 10, up to every coin; BUY plants their flag
//      for 10, the callout holds >= 3 s, and the walk goes on to its landing.
//   c. A rival who can't afford to buy out pays the passing toll (3) to the
//      owner, held on the space.
//   d. A person landing on a rival's: the card starts at one over the last
//      price, offers PAY 6 TOLL; + raises the price; BUY pays the OWNER that
//      price (no toll) and the flag changes.
//   e. PAY TOLL instead: 6 to the owner, the landmark stays theirs.
//   f. A bot with coins to spare buys a rival out for more than they paid.
//   g. Round-end rent pays each owner 2 per landmark.
//   h. A whole four-bot match plays to the win screen with landmarks bought
//      and no page errors.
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
    ok('a the numbers: buy 10, pass toll 3, land toll 6, rent 2', a.cfg.buy === 10 && a.cfg.passToll === 3 && a.cfg.landToll === 6 && a.cfg.rent === 2, JSON.stringify(a.cfg));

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
        // Quiet landings: a card and nothing more ('start'; a coin space ends the turn by itself since Dec 24).
        for (const id of ['palm_4', 'reef_4', 'br_a_0']) if (state.board[id] && state.board[id].type !== 'landmark') state.board[id].type = 'start';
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
        // The walk's own hold: a coin space the walk ends on holds the token
        // too since Dec 24 (kind 'land', quick landings), and comes after it.
        const PH = await import('/src/core/PassHold.js');
        const h = PH.recentHolds().filter(x => x.kind !== 'land' && x.start >= S.t0).shift() || PH.lastHold();
        return { samples: S.samples, hold: h && h.end ? { start: Math.round(h.start - S.t0), end: Math.round(h.end - S.t0), kind: h.kind } : null };
    });
    const st8 = () => page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        const F = R.landmarkFlags();
        return { gs: state.gameState, own: { ...state.landmarks }, lp: { ...(state.landmarkPrice || {}) }, coins: state.players.map(q => q.coins), pos: state.players.map(q => q.pos),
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

    const card = () => page.evaluate(async () => {
        const m = document.getElementById('landmark-offer-modal');
        const up = !!m && getComputedStyle(m).display !== 'none' && m.offsetParent !== null;
        const MM = await import('/src/ui/ModalManager.js');
        const t = id => (document.getElementById(id) || {}).textContent || '';
        return up ? { up, title: t('lm-offer-title'), desc: t('lm-offer-desc'), buy: t('btn-lm-buy'), skip: t('btn-lm-skip'), price: +t('lm-price'), st: MM.landmarkOfferState() } : null;
    });
    const owners = async (fn) => { const w = await st8(); return fn(w) ? w : null; };
    const setOwner = (node, seat, price) => page.evaluate(async ({ node, seat, price }) => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        if (seat === null) { delete state.landmarks[node]; delete state.landmarkPrice[node]; }
        else { state.landmarks[node] = seat; state.landmarkPrice[node] = price; }
        R.landmarkFlag(node, seat, false);
        (await import('/src/ui/ModalManager.js')).closeAllModals();
    }, { node, seat, price });

    // ---- b. A person walks past an unowned landmark: the buy card ----
    await setOwner('palm_5', null, 0);
    await walk(0, 'palm_3', 3, 30, false);
    let c = await waitFor(card, 30000);
    let w = await st8();
    ok('b walking past an unowned landmark brings up the buy card, with the token on it', !!c && w.pos[0] === 'palm_5',
        c ? `${c.title} | ${c.buy} | range ${c.st.min}-${c.st.max} | token on ${w.pos[0]}` : 'no card');
    ok('b it costs 10, and the price can go up to every coin they hold', !!c && c.st.min === 10 && c.st.max === 30 && c.price === 10 && /NOT NOW/.test(c.skip), JSON.stringify(c && c.st));
    if (c) { await sleep(300); await shot(page, 'buy-card'); await page.click('#btn-lm-buy'); }
    await waitFor(async () => { const x = await st8(); return x.pos[0] === 'br_a_0' && x.gs !== 'MOVING' ? x : null; }, 40000);
    let r = await stopWalk(), s2 = await st8(), h = heldOn(r.samples, r.hold, 'palm_5');
    const f5 = s2.flags.find(f => f.node === 'palm_5') || {};
    ok('b BUY: their flag for 10', s2.own.palm_5 === 0 && s2.coins[0] <= 20 + 3 && s2.coins[0] >= 20, `owner ${s2.own.palm_5}, coins ${s2.coins[0]}`);
    ok('b the flag goes up in their colour', f5.seat === 0 && f5.raised !== false, JSON.stringify(f5));
    ok('b the token stands on it >= 3 s while the callout reads', r.hold && r.hold.kind === 'landmark' && h.dur >= 3000 && h.off === 0, JSON.stringify({ ...h, kind: r.hold && r.hold.kind }));
    ok('b the callout shows what it cost', /−10 coins/.test(h.text), h.text);
    ok('b then the walk goes on to its landing', s2.pos[0] === 'br_a_0', s2.pos[0]);
    await page.evaluate(async () => { (await import('/src/ui/ModalManager.js')).closeAllModals(); });

    // ---- c. A rival who can't buy out pays the passing toll ----
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.players[0].coins = 20; });
    await walk(1, 'palm_3', 3, 8, true);
    await waitFor(async () => { const x = await st8(); return x.pos[1] === 'br_a_0' && x.gs !== 'MOVING' ? x : null; }, 30000);
    r = await stopWalk(); s2 = await st8(); h = heldOn(r.samples, r.hold, 'palm_5');
    ok('c a rival who can\'t buy it out pays the owner 3 in passing', s2.coins[0] === 23 && /−3 coins/.test(h.text) && s2.own.palm_5 === 0, `owner ${s2.coins[0]}, ${h.text}`);
    ok('c held on the space while it pays', r.hold && r.hold.kind === 'toll' && h.dur >= 3000 && h.off === 0, JSON.stringify({ ...h, kind: r.hold && r.hold.kind }));
    // The coin space it walked on to ends the turn by itself now: stop the
    // clock so the next turn (and a round's rent) does not run under section d.
    await page.evaluate(async () => { (await import('/src/core/Director.js')).reset(); (await import('/src/ui/ModalManager.js')).closeAllModals(); });

    // ---- d. A person lands on a rival's: buy them out at a price they pick ----
    await setOwner('palm_5', 0, 10);
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.players[0].coins = 20; });
    await walk(1, 'palm_3', 2, 40, false);
    c = await waitFor(async () => { const x = await st8(); if (x.msg && !(await card())) await page.click('#btn-msg-continue').catch(() => {}); return await card(); }, 40000);
    await stopWalk();
    ok('d landing on a rival\'s: the card starts one over what they paid, and offers the toll', !!c && c.st.min === 11 && c.price === 11 && /PAY 6 TOLL/.test(c.skip) && /BUY OUT/.test(c.title),
        c ? `${c.title} | ${c.desc} | ${c.skip} | min ${c.st.min}` : 'no card');
    w = await st8();
    ok('d nothing is charged before they choose', w.coins[1] === 40 && w.coins[0] === 20, `${w.coins.join('/')}`);
    if (c) {
        await page.click('#btn-lm-plus'); await page.click('#btn-lm-plus');
        const c2 = await card();
        ok('d + raises the price they will pay', !!c2 && c2.price === 13 && /BUY FOR 13/.test(c2.buy), c2 && `${c2.price} ${c2.buy}`);
        await page.click('#btn-lm-minus');
        const c3 = await card();
        ok('d − lowers it, never under the least price', !!c3 && c3.price === 12, c3 && String(c3.price));
        await page.click('#btn-lm-plus');
        await sleep(300); await shot(page, 'buyout-card');
        await page.click('#btn-lm-buy');
        await sleep(1200);
        w = await st8();
        ok('d BUY: theirs now, the owner got the 13 they paid, and no toll', w.own.palm_5 === 1 && w.coins[1] === 27 && w.coins[0] === 33 && w.lp.palm_5 === 13, `owner ${w.own.palm_5}, coins ${w.coins.join('/')}, price ${w.lp.palm_5}`);
        ok('d the card is gone afterwards', !(await card()));
        await quiet();
    }

    // ---- e. PAY TOLL instead ----
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.players[1].coins = 20; });
    await walk(0, 'palm_3', 2, 40, false);
    c = await waitFor(async () => { const x = await st8(); if (x.msg && !(await card())) await page.click('#btn-msg-continue').catch(() => {}); return await card(); }, 40000);
    await stopWalk();
    ok('e the next buyout has to beat 13', !!c && c.st.min === 14, c && String(c.st.min));
    if (c) { await page.click('#btn-lm-skip'); await sleep(1200); }
    w = await st8();
    ok('e PAY TOLL: 6 to the owner, and it stays theirs', !!c && w.own.palm_5 === 1 && w.coins[0] === 34 && w.coins[1] === 26, `owner ${w.own.palm_5}, coins ${w.coins.join('/')}`);
    await quiet();

    // ---- f. A bot buys a rival out for more than they paid ----
    await setOwner('reef_5', 0, 10);
    await walk(1, 'reef_3', 3, 40, true);
    await waitFor(async () => { const x = await st8(); return x.own.reef_5 === 1 ? x : null; }, 30000);
    await stopWalk(); w = await st8();
    ok('f a bot with coins to spare buys a rival out, paying more than they did', w.own.reef_5 === 1 && w.lp.reef_5 > 10 && w.lp.reef_5 <= 13, `owner ${w.own.reef_5}, price ${w.lp.reef_5}`);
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
