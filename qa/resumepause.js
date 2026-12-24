// ============================================================
// RESUME PAUSE — leaving the app and coming back never leaves a dead menu.
//   Caleb (2026-12-18): out of the app for a minute, back in, the game was
//   paused and no button worked; he had to force-close it.
//   Cause: the minigame layer cancels every touchstart on the page while
//   gameState is MINIGAME or MINIGAME_INTRO, and the pause menu opened over
//   the minigame intro / result card too (state.mgActive is only true while a
//   round is played). A cancelled touchstart makes no click on a phone, so the
//   menu showed and nothing on it could be pressed.
// Every tap here is a real touch (page.touchscreen), not el.click(): a
// synthetic click is exactly what hid the bug.
//   1. Your turn: hide + pagehide + blur, then pageshow(persisted) +
//      visibilitychange + focus. The menu is up; every button is on top and
//      answers a touch; Resume continues and a roll works.
//   2. A bot's turn: the clock stops while away and the bot carries on after
//      Resume.
//   3. WebGL context lost while away, then restored: the notice comes down,
//      the board draws again, Resume continues.
//   4. A minigame intro is up when the app is left: coming back leaves no
//      dead menu on top, and the intro's own button takes a touch.
// usage: node resumepause.js   (writes qa/shot-resumepause-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = n => path.join(__dirname, `shot-resumepause-${n}.png`);

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
        try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {}
        // The page's own idea of whether it is showing, so a probe can hide it.
        window.__hid = false;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hid });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__hid ? 'hidden' : 'visible') });
    });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 4 }));

    const snap = () => page.evaluate(() => window.__QA.snapshot());
    // Play on (agent) until `want(snapshot)` holds.
    const playUntil = async (want, ms) => {
        const t0 = Date.now();
        let s = {};
        while (Date.now() - t0 < ms) {
            s = await page.evaluate(async () => {
                (await import('/src/engine/Renderer.js')).skipFlyover();
                for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
                return window.__QA.snapshot();
            }).catch(() => ({}));
            if (want(s)) return s;
            await page.evaluate(() => { try { window.__QA.step(); } catch (e) {} }).catch(() => {});
            await page.waitForTimeout(400);
        }
        return s;
    };
    const leave = () => page.evaluate(() => {
        window.__hid = true;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        window.dispatchEvent(new Event('blur'));
    });
    const comeBack = () => page.evaluate(() => {
        window.__hid = false;
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
    });
    const paused = () => page.evaluate(async () => {
        const D = await import('/src/core/Director.js');
        const R = await import('/src/engine/Renderer.js');
        const ov = document.getElementById('pause-overlay');
        return { open: getComputedStyle(ov).display !== 'none', clock: D.isPaused(), board: R.isGamePaused() };
    });
    const shown = id => page.evaluate(id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; }, id);
    // A real finger: touchstart/touchend at the element's centre. Returns
    // whether the element was the thing on top there.
    const touch = async sel => {
        // Wait until the target has stopped moving (a card or the HUD sliding
        // in after Resume): on a slow test machine the centre measured before
        // the slide ends is not where the button is when the finger lands.
        let last = '';
        for (let i = 0; i < 15; i++) {
            const r = await page.evaluate(sel => {
                const el = document.querySelector(sel);
                if (!el) return '';
                const b = el.getBoundingClientRect();
                return [b.left, b.top, b.width, b.height].map(v => Math.round(v)).join(',');
            }, sel).catch(() => '');
            if (r && r === last) break;
            last = r;
            await page.waitForTimeout(200);
        }
        const at = await page.evaluate(sel => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            const top = document.elementFromPoint(x, y);
            return { x, y, onTop: !!top && (top === el || el.contains(top)), top: top ? (top.id || top.className || top.tagName) : '' };
        }, sel);
        if (!at) return { onTop: false, top: 'missing' };
        await page.touchscreen.tap(at.x, at.y);
        await page.waitForTimeout(250);
        return at;
    };

    // ---- 1. Your turn ---------------------------------------------------
    let s = await playUntil(x => x.gameState === 'PRE_ROLL' && !x.activeIsBot, 240000);
    ok('a four-seat match reaches your roll', s.gameState === 'PRE_ROLL' && !s.activeIsBot, s.gameState);
    await page.waitForTimeout(800);
    await leave();
    await page.waitForTimeout(300);
    await comeBack();
    await page.waitForTimeout(400);
    let p = await paused();
    ok('your turn: leaving and coming back leaves the match paused, menu up', p.open && p.clock && p.board, JSON.stringify(p));
    await page.screenshot({ path: shot('menu') });

    const onTop = [];
    for (const id of ['pause-resume', 'pause-rules', 'pause-howto', 'pause-settings', 'pause-quit']) {
        const at = await page.evaluate(id => {
            const el = document.getElementById(id), r = el.getBoundingClientRect();
            const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return !!top && (top === el || el.contains(top)) ? '' : `${id} under ${top && (top.id || top.className || top.tagName)}`;
        }, id);
        if (at) onTop.push(at);
    }
    ok('every pause button is on top (nothing covers the menu)', onTop.length === 0, onTop.join(', '));

    await touch('#pause-settings');
    const setOpen = await shown('settings-overlay');
    await touch('#settings-close');
    ok('SETTINGS answers a touch, and closes again', setOpen && !(await shown('settings-overlay')), String(setOpen));
    await touch('#pause-rules');
    const rulesOpen = await shown('rules-overlay');
    await touch('#rules-close');
    ok('RULES answers a touch, and closes again', rulesOpen && !(await shown('rules-overlay')), String(rulesOpen));
    await touch('#pause-howto');
    const howOpen = await shown('howto-overlay');
    await touch('#htp-close');
    ok('HOW TO PLAY answers a touch, and closes again', howOpen && !(await shown('howto-overlay')), String(howOpen));
    await touch('#pause-quit');
    const confirmUp = await shown('pause-confirm');
    await touch('#pause-quit-no');
    ok('QUIT answers a touch (asks to confirm), STAY takes it back', confirmUp && !(await shown('pause-confirm')), String(confirmUp));
    p = await paused();
    ok('the menu is still up after visiting every button', p.open && p.clock, JSON.stringify(p));

    let t = await touch('#pause-resume');
    p = await paused();
    ok('RESUME answers a touch: menu gone, clock and board running', !p.open && !p.clock && !p.board, JSON.stringify(p) + ' top=' + t.top);
    s = await snap();
    t = await touch(`[data-roll="${s.activePlayer}"]`);
    const rolled = await page.waitForFunction(() => window.__QA.snapshot().gameState !== 'PRE_ROLL', null, { timeout: 8000 }).then(() => true).catch(() => false);
    ok('the match continues: a touch on ROLL rolls', s.gameState === 'PRE_ROLL' && t.onTop && rolled, (await snap()).gameState + ' top=' + t.top);

    // ---- 2. A bot's turn ------------------------------------------------
    s = await playUntil(x => x.activeIsBot && x.gameState !== 'PRE_ROLL', 90000);
    ok('a bot turn is under way', !!s.activeIsBot, s.gameState);
    await leave();
    await page.waitForTimeout(300);
    await comeBack();
    const held = await snap();
    await page.waitForTimeout(2500);
    const still = await snap();
    p = await paused();
    ok('bot turn: the menu is up and nothing moved while paused',
        p.open && p.clock && still.activePlayer === held.activePlayer && still.gameState === held.gameState && JSON.stringify(still.p.map(x => x.pos)) === JSON.stringify(held.p.map(x => x.pos)),
        `${held.gameState}->${still.gameState} ${JSON.stringify(p)}`);
    t = await touch('#pause-resume');
    p = await paused();
    ok('bot turn: RESUME answers a touch', !p.open && !p.clock, JSON.stringify(p) + ' top=' + t.top);
    s = await playUntil(x => x.activePlayer !== held.activePlayer || x.totalTurns > held.totalTurns, 120000);
    ok('bot turn: the bot carries on and the turn passes', s.activePlayer !== held.activePlayer || s.totalTurns > held.totalTurns, `${held.activePlayer}/${held.totalTurns} -> ${s.activePlayer}/${s.totalTurns}`);

    // ---- 3. WebGL context lost while away -------------------------------
    // Your roll, and settled: since Dec 24 a coin space ends the turn by itself,
    // so a round can close (and its minigame start) a moment after a PRE_ROLL
    // flashes up. Wait until it is still your roll two seconds later.
    const mine = x => x.gameState === 'PRE_ROLL' && !x.activeIsBot && !x.mgActive;
    for (let k = 0; k < 8; k++) {
        s = await playUntil(mine, 240000);
        await page.waitForTimeout(2000);
        const again = await snap();
        if (mine(again) && again.totalTurns === s.totalTurns) { s = again; break; }
    }
    const yours3 = mine(s);
    await leave();
    const lost = await page.evaluate(async () => {
        // The board's canvas (Renderer.init puts it in #game-container).
        const c = document.querySelector('#game-container canvas');
        const gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
        const ext = gl && gl.getExtension('WEBGL_lose_context');
        if (!ext) return { ok: false };
        window.__loseExt = ext; window.__boardGl = gl;
        ext.loseContext();
        await new Promise(r => setTimeout(r, 400));
        return { ok: true, lost: gl.isContextLost(), notice: !!document.getElementById('ctx-lost') };
    });
    ok('context loss while away shows the "display was reset" notice', lost.ok && lost.lost && lost.notice, JSON.stringify(lost));
    await page.evaluate(() => window.__loseExt && window.__loseExt.restoreContext());
    await page.waitForTimeout(800);
    await comeBack();
    await page.waitForTimeout(600);
    const back = await page.evaluate(() => ({ lost: window.__boardGl ? window.__boardGl.isContextLost() : null, notice: !!document.getElementById('ctx-lost') }));
    p = await paused();
    ok('context restored: the notice comes down and the pause menu is there', back.lost === false && !back.notice && p.open, JSON.stringify({ back, p }));
    await page.screenshot({ path: shot('restored-menu') });
    t = await touch('#pause-resume');
    p = await paused();
    ok('after a context loss RESUME answers a touch', !p.open && !p.clock, JSON.stringify(p) + ' top=' + t.top);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: shot('restored-board') });
    s = await snap();
    t = await touch(`[data-roll="${s.activePlayer}"]`);
    const rolled2 = await page.waitForFunction(() => window.__QA.snapshot().gameState !== 'PRE_ROLL', null, { timeout: 8000 }).then(() => true).catch(() => false);
    ok('after a context loss the match continues: ROLL rolls', yours3 && t.onTop && rolled2, `yours=${yours3} ${(await snap()).gameState} top=${t.top}`);

    // ---- 3b. The menu's own touch guard ---------------------------------
    // Should a minigame state ever come up under an open menu (a timer the
    // match clock does not own), the menu's buttons must still take a touch.
    s = await playUntil(x => x.gameState === 'PRE_ROLL' && !x.activeIsBot, 240000);
    const forced = await page.evaluate(async () => {
        const PM = await import('/src/ui/PauseMenu.js');
        const { state } = await import('/src/core/GameState.js');
        const ok = PM.open({ quiet: true });
        window.__keepState = state.gameState;
        state.gameState = 'MINIGAME_INTRO';
        return ok;
    });
    t = await touch('#pause-resume');
    p = await paused();
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.gameState = window.__keepState; });
    ok('menu open while the minigame gesture block is live: RESUME still takes a touch', forced && !p.open && !p.clock, JSON.stringify(p) + ' top=' + t.top);

    // ---- 4. A minigame intro is up --------------------------------------
    s = await playUntil(x => x.gameState === 'PRE_ROLL', 90000);
    await page.evaluate(async () => {
        const MGM = await import('/src/claw-core/minigames/MinigameManager.js');
        MGM.trigger(() => { window.__mgDone = true; });
    });
    await page.waitForTimeout(700);
    await leave();
    await page.waitForTimeout(300);
    await comeBack();
    await page.waitForTimeout(400);
    p = await paused();
    await page.screenshot({ path: shot('mgintro') });
    let menuDead = false;
    if (p.open) {
        t = await touch('#pause-resume');
        menuDead = (await paused()).open;
    }
    ok('minigame intro: coming back leaves no dead pause menu on top', !menuDead, JSON.stringify(p) + (p.open ? ' resume top=' + t.top : ''));
    const gotIt = await page.waitForFunction(() => {
        const b = document.getElementById('btn-mg-intro-next');
        return !!b && b.offsetParent !== null && getComputedStyle(b).visibility !== 'hidden';
    }, null, { timeout: 8000 }).then(() => true).catch(() => false);
    await page.evaluate(() => {
        window.__gotItDowns = 0;
        document.getElementById('btn-mg-intro-next').addEventListener('pointerdown', () => { window.__gotItDowns++; }, { capture: true });
    });
    t = await touch('#btn-mg-intro-next');
    const downs = await page.evaluate(() => window.__gotItDowns);
    ok('minigame intro: GOT IT is on top and takes a touch', gotIt && t.onTop && downs > 0, `visible=${gotIt} top=${t.top} downs=${downs}`);
    await page.screenshot({ path: shot('mgintro-after') });

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(x => 'PASS ' + x).join('\n'));
    console.log(fail.map(x => 'FAIL ' + x).join('\n'));
    console.log(`RESUMEPAUSE ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
