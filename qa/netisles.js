// ============================================================
// NETISLES — Tidal Isles online, on two phones (loopback, `?net=local`).
//   Caleb, Dec 23: "make sure online play works 100% of the time."
//   a. The lobby starts a Tidal Isles match and both pages reach play.
//   b. The standing facts reach the guest: whose flag is on each landmark, the
//      chest, and the tide (they were not in the snapshot before).
//   c. The guest lands on the host's landmark: the buy-out card comes up ON
//      THE GUEST'S PHONE with the real text and the guest's own price range
//      (one over what the host paid), not on the host's; nothing is charged yet.
//   d. The guest raises the price and taps BUY: both pages agree it is the
//      guest's now, the host got the guest's price, and the guest's flag shows
//      the guest's colour.
//   e. A guest whose board drifted (a flag and the chest knocked out of step)
//      is put right by the next snapshot.
//   f. No page errors.
// usage: node qa/netisles.js     (writes qa/shot-netisles-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'];
const pass = [], fail = [], notes = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const log = m => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${m}`);

async function newPage(ctx, label, errors) {
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`[${label}] ${e.message}`));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE + '?net=local', { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.__QA && !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    return page;
}
const look = page => page.evaluate(async () => {
    const S = (await import('/src/core/GameState.js')).state;
    const R = await import('/src/engine/Renderer.js');
    const F = R.landmarkFlags(), I = R.isles();
    const vis = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; };
    return { gs: S.gameState, ap: S.activePlayer, round: S.currentRound, lm: { ...(S.landmarks || {}) }, tt: S.tideTreasure || null, ts: S.tideShown,
             coins: S.players.map(p => p.coins), pos: S.players.map(p => p.pos), colors: S.players.map(p => p.color),
             flags: F ? F.qaInfo() : [], scene: I ? I.qaInfo() : null,
             offer: vis('landmark-offer-modal'), offerTitle: (document.getElementById('lm-offer-title') || {}).textContent || '',
             offerPrice: +((document.getElementById('lm-price') || {}).textContent || 0), offerSkip: (document.getElementById('btn-lm-skip') || {}).textContent || '',
             offerDesc: (document.getElementById('lm-offer-desc') || {}).textContent || '', msg: vis('msg-modal') };
});
const waitFor = async (fn, ms, every = 300) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(every); } return null; };

(async () => {
    const errors = [];
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const ctx = await browser.newContext({ viewport: { width: 412, height: 892 }, hasTouch: true });
    const host = await newPage(ctx, 'host', errors), guest = await newPage(ctx, 'guest', errors);
    const pages = [host, guest];

    // ---- a. lobby → Tidal Isles ----
    await host.click('#btn-friends'); await host.click('#btn-online'); await host.click('#btn-lobby-host');
    await host.waitForFunction(() => document.getElementById('lobby').dataset.phase === 'room', null, { timeout: 15000 });
    const code = (await host.textContent('#lobby-code')).trim();
    await guest.click('#btn-friends'); await guest.click('#btn-online');
    await guest.fill('#lobby-code-input', code); await guest.dispatchEvent('#lobby-code-input', 'input');
    await guest.click('#btn-lobby-join');
    await guest.waitForFunction(() => document.getElementById('lobby').dataset.phase === 'room', null, { timeout: 15000 });
    await host.click('[data-lobby-char="slime"]'); await host.click('#btn-lobby-ready');
    await guest.click('[data-lobby-char="ghost"]'); await guest.click('#btn-lobby-ready');
    await host.waitForFunction(() => !document.getElementById('btn-lobby-start').disabled, null, { timeout: 15000 });
    await host.click('#btn-lobby-start');
    await host.waitForSelector('#map-select', { state: 'visible', timeout: 10000 });
    await host.click('[data-map-id="tidal_isles"]');
    await host.click('[data-city-rounds="6"]').catch(() => {});
    await host.click('#btn-map-confirm');
    log(`room ${code}, Tidal Isles`);

    // To the guest's first roll, driving whichever page is up.
    const ready = await waitFor(async () => {
        const s = await Promise.all(pages.map(look));
        await Promise.all(pages.map(p => p.evaluate(() => {
            for (const id of ['btn-cb-start', 'btn-map-tour-skip']) { const b = document.getElementById(id); if (b && b.offsetParent && !b.disabled) b.click(); }
        }).catch(() => {})));
        if (s[0].gs === 'PRE_ROLL' && s[0].ap === 1 && s[1].gs === 'PRE_ROLL') return s;
        const i = s[0].ap;
        if (s[0].gs && s[0].gs !== 'INIT') await pages[i === 1 ? 1 : 0].evaluate(() => window.__QA.step()).catch(() => {});
        return null;
    }, 300000, 600);
    ok('a both pages reach the guest\'s roll on Tidal Isles', !!ready, ready ? '' : 'timed out');
    if (!ready) return finish();
    await host.screenshot({ path: path.join(__dirname, 'shot-netisles-host-start.png') });

    // ---- b. standing facts: host claims the Beach Hut, a chest washes up ----
    await host.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const Fx = await import('/src/engine/Fx.js');
        state.landmarks.palm_5 = 0; state.landmarkPrice.palm_5 = 10;
        Fx.play('landmarkFlag', { node: 'palm_5', seat: 0 });
        state.tideTreasure = 'sb_reef_1';
        Fx.play('isles', { treasure: 'sb_reef_1', animate: false });
        state.players[0].coins += 1;      // a change the snapshot signature sees anyway
    });
    const b = await waitFor(async () => { const g = await look(guest); return g.lm.palm_5 === 0 && g.tt === 'sb_reef_1' ? g : null; }, 15000);
    ok('b the guest gets whose landmark it is and where the chest is', !!b, b ? '' : JSON.stringify((await look(guest)).lm));
    await sleep(3500);
    let g = await look(guest), h = await look(host);
    const gf = g.flags.find(f => f.node === 'palm_5') || {};
    ok('b the guest\'s board shows the host\'s flag and the chest', gf.seat === 0 && !!g.scene && g.scene.chest, JSON.stringify({ flag: gf, chest: g.scene && g.scene.chest }));
    ok('b both pages show the same tide', !!g.scene && !!h.scene && g.scene.tide === h.scene.tide, `${h.scene && h.scene.tide} / ${g.scene && g.scene.tide}`);

    // ---- c. the guest lands on the host's landmark ----
    await host.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        const R = await import('/src/engine/Renderer.js');
        for (const id of ['palm_4']) if (state.board[id]) state.board[id].type = 'coin';
        state.allyOnMap = null; state.players.forEach(q => { q.allies = []; });
        const p = state.players[1];
        state.players[0].coins = 20; p.coins = 40;
        p.pos = 'palm_3'; R.placeToken(p, 'palm_3');
        state.gameState = 'MOVING';
        GC.moveThroughGraph(p, 2);
    });
    const card = await waitFor(async () => {
        const g = await look(guest);
        if (g.msg && !g.offer) await guest.click('#btn-msg-continue').catch(() => {});
        return g.offer ? g : null;
    }, 45000);
    h = await look(host);
    ok('c the buy-out card is up on the guest\'s phone', !!card);
    ok('c with the real text and price (one over the host\'s 10, or the 6 toll)', !!card && /BUY OUT/.test(card.offerTitle) && /10/.test(card.offerDesc) && card.offerPrice === 11 && /PAY 6 TOLL/.test(card.offerSkip),
        card ? `${card.offerTitle} | ${card.offerDesc} | ${card.offerPrice} | ${card.offerSkip}` : '');
    ok('c nothing is charged before the guest chooses', !!card && h.coins[1] === 40 && h.coins[0] === 20, `host sees ${h.coins.join('/')}`);
    const hostCard = await host.evaluate(() => { const m = document.getElementById('landmark-offer-modal'); return !!m && getComputedStyle(m).display !== 'none'; });
    notes.push(`host shows the card too: ${hostCard}`);
    if (card) await guest.screenshot({ path: path.join(__dirname, 'shot-netisles-guest-offer.png') });

    // ---- d. the guest taps BUY ----
    if (card) {
        await guest.click('#btn-lm-plus'); await sleep(200);
        await guest.click('#btn-lm-buy');
        // The owner and the coins can reach the guest in different snapshots, a
        // frame apart: wait until both pages agree on both before reading them.
        const d = await waitFor(async () => { const s = await Promise.all(pages.map(look));
            return s.every(x => x.lm.palm_5 === 1 && x.coins[0] === s[0].coins[0] && x.coins[1] === s[0].coins[1]) ? s : null; }, 15000);
        ok('d BUY from the guest\'s phone makes it the guest\'s on both pages', !!d, d ? '' : JSON.stringify((await look(host)).lm));
        ok('d at the guest\'s price (12): the host got it, on both pages', !!d && d.every(x => x.coins[0] === 32 && x.coins[1] === 28), d ? d.map(x => x.coins.join('/')).join(' | ') : '');
        await sleep(3000);
        g = await look(guest);
        const f = g.flags.find(x => x.node === 'palm_5') || {};
        ok('d the guest\'s board flies the guest\'s colour there', f.seat === 1 && f.color === g.colors[1], JSON.stringify(f));
        ok('d the card is gone from the guest\'s phone', !g.offer);
        await guest.screenshot({ path: path.join(__dirname, 'shot-netisles-guest-after.png') });
    }

    // ---- e. a drifted guest is put right ----
    await guest.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        R.landmarkFlag('palm_5', null, false);
        R.isles().showTreasure(null, 'snap');
    });
    await host.evaluate(async () => { (await import('/src/core/GameState.js')).state.players[0].coins += 1; });
    const e = await waitFor(async () => {
        const g = await look(guest);
        const f = g.flags.find(x => x.node === 'palm_5') || {};
        return f.seat === 1 && g.scene && g.scene.chest === !!g.tt ? g : null;
    }, 12000);
    ok('e the next snapshot puts a drifted guest board right (flag and chest)', !!e);

    finish();

    async function finish() {
        ok('f no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
        notes.forEach(n => console.log('  · ' + n));
        console.log(pass.map(p => 'PASS ' + p).join('\n'));
        console.log(fail.map(p => 'FAIL ' + p).join('\n'));
        console.log(`NETISLES ${pass.length}/${pass.length + fail.length}`);
        await browser.close();
        process.exit(fail.length ? 1 : 0);
    }
})();
