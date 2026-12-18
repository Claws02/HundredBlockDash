// ============================================================
// DESIGNPASS — every other screen in the home screen's look.
//
// Walks each menu, sheet, overlay and board moment that the home, cards, HUD
// and win-screen passes did not cover, at 390x844 (phone upright) and a set of
// them at 844x390 (phone on its side). For each one it takes two pictures:
//   shot-designpass-<view>-<screen>-before.png   css/panels.css switched off
//   shot-designpass-<view>-<screen>-after.png    as shipped
// and checks, on the shipped look:
//   T  no text under 14 px
//   B  every button at least 44 x 44
//   O  nothing off the screen (text or buttons outside the window, unless it
//      sits in a box that scrolls that way)
//   and, once at the end, no page errors.
// Screens: PLAY set-up, PLAY WITH FRIENDS, how to play, settings, online lobby
// (door and room), minigames arcade, character select, map select, the Dash
// story card, pause, rules, map view, item shop, use an item, star offer,
// turn banner, round banner, realm banner, minigame title card, minigame
// scoreboard (scores, then coins),
// loading cover, win screen, engine-missing error.
//
// usage: node qa/designpass.js        (pictures: qa/shot-designpass-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const errs = [];

// Measures one screen in the page: small text, small buttons, things off screen.
const AUDIT = ({ sel }) => {
    const root = document.querySelector(sel);
    if (!root) return { missing: true };
    const W = innerWidth, H = innerHeight;
    const out = { small: [], tiny: [], off: [], shown: root.getClientRects().length > 0 };
    const name = el => (el.id ? '#' + el.id : (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : el.tagName.toLowerCase()));
    const hidden = el => {
        for (let e = el; e && e !== document.body; e = e.parentElement) {
            const cs = getComputedStyle(e);
            if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return true;
        }
        return false;
    };
    // Is this element inside a box that scrolls in that direction?
    const scrolls = (el, axis) => {
        for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
            const cs = getComputedStyle(e);
            const o = axis === 'y' ? cs.overflowY : cs.overflowX;
            if ((o === 'auto' || o === 'scroll') && (axis === 'y' ? e.scrollHeight > e.clientHeight + 1 : e.scrollWidth > e.clientWidth + 1)) return true;
        }
        return false;
    };
    // Clipped away by an ancestor with overflow hidden (e.g. a carousel)?
    const clippedAway = (el, r) => {
        for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
            const cs = getComputedStyle(e);
            if (cs.overflow === 'hidden' || cs.overflowX === 'hidden' || cs.overflowY === 'hidden') {
                const p = e.getBoundingClientRect();
                if (r.right <= p.left + 1 || r.left >= p.right - 1 || r.bottom <= p.top + 1 || r.top >= p.bottom - 1) return true;
            }
        }
        return false;
    };
    root.querySelectorAll('*').forEach(el => {
        if (!el.getClientRects().length || hidden(el)) return;
        if (el.closest('[aria-hidden="true"]') && el.closest('.dual-mirror')) return;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        if (clippedAway(el, r)) return;
        const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
        const isBtn = el.tagName === 'BUTTON' || el.tagName === 'SELECT' || (el.tagName === 'A' && el.hasAttribute('href')) || el.getAttribute('role') === 'button';
        if (own && parseFloat(cs.fontSize) < 13.95) out.small.push(`${name(el)} ${cs.fontSize} "${el.textContent.trim().slice(0, 22)}"`);
        if (isBtn && (r.width < 43.5 || r.height < 43.5)) out.tiny.push(`${name(el)} ${Math.round(r.width)}x${Math.round(r.height)} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 18)}"`);
        if (own || isBtn) {
            const offX = r.left < -1 || r.right > W + 1, offY = r.top < -1 || r.bottom > H + 1;
            if ((offX && !scrolls(el, 'x')) || (offY && !scrolls(el, 'y')))
                out.off.push(`${name(el)} ${Math.round(r.left)},${Math.round(r.top)}-${Math.round(r.right)},${Math.round(r.bottom)}`);
        }
    });
    out.small = [...new Set(out.small)]; out.tiny = [...new Set(out.tiny)]; out.off = [...new Set(out.off)];
    return out;
};

const sheet = (page, on) => page.evaluate(on => {
    const l = document.querySelector('link[href="css/panels.css"]');
    if (l) l.disabled = !on;
    return !!l;
}, on);

async function snap(page, view, tag, sel, { settle = 260, check = true } = {}) {
    await page.waitForTimeout(settle);
    await sheet(page, false);
    await page.waitForTimeout(140);
    await page.screenshot({ path: path.join(__dirname, `shot-designpass-${view}-${tag}-before.png`) });
    await sheet(page, true);
    await page.waitForTimeout(160);
    await page.screenshot({ path: path.join(__dirname, `shot-designpass-${view}-${tag}-after.png`) });
    if (!check) return;
    const a = await page.evaluate(AUDIT, { sel });
    if (a.missing || !a.shown) { ok(`${view} ${tag}: the screen is up`, false, a.missing ? `${sel} missing` : `${sel} not shown`); return; }
    ok(`${view} ${tag}: T no text under 14 px`, a.small.length === 0, a.small.slice(0, 8).join(' | '));
    ok(`${view} ${tag}: B buttons at least 44 px`, a.tiny.length === 0, a.tiny.slice(0, 8).join(' | '));
    ok(`${view} ${tag}: O nothing off the screen`, a.off.length === 0, a.off.slice(0, 8).join(' | '));
}

const tap = async (page, sel) => {
    const ok2 = await page.evaluate(s => {
        const el = document.querySelector(s);
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
    }, sel);
    await page.waitForTimeout(320);
    return ok2;
};
const imp = (page, fn, arg) => page.evaluate(`(${fn.toString()})(${JSON.stringify(arg === undefined ? null : arg)})`);

async function boot(browser, w, h) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(`${w}x${h} ${e.message}`));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.waitForTimeout(500);
    return { ctx, page };
}

async function menus(page, view, all) {
    await tap(page, '#btn-play');
    await snap(page, view, 'play-setup', '#splash');
    await tap(page, '#btn-home-back');
    await tap(page, '#btn-friends');
    await tap(page, '#btn-pass-play, [data-mode="pass"], [data-mode="2p"]');
    await snap(page, view, 'friends', '#splash');
    await tap(page, '#btn-home-back');
    if (all) {
        await tap(page, '#btn-how-to-play');
        await snap(page, view, 'howto', '#howto-overlay');
        await page.evaluate(async () => (await import('/src/ui/Onboarding.js')).closeHowToPlay());
    }
    await tap(page, '#btn-settings');
    await snap(page, view, 'settings', '#settings-overlay');
    await page.evaluate(async () => (await import('/src/ui/Onboarding.js')).closeSettings());
    // The online lobby: its door, then the room (drawn empty — no network here).
    await tap(page, '#btn-friends');
    await tap(page, '#btn-online');
    await snap(page, view, 'lobby', '#lobby');
    await page.evaluate(() => {
        const l = document.getElementById('lobby'); l.dataset.phase = 'room';
        document.getElementById('lobby-code').textContent = 'K7QF';
        document.getElementById('lobby-status').textContent = 'Waiting for players…';
    });
    await snap(page, view, 'lobby-room', '#lobby');
    await page.evaluate(() => { document.getElementById('lobby').dataset.phase = 'pick'; });
    await tap(page, '#btn-lobby-back');
    await tap(page, '#btn-home-back');
    // The arcade, with a game picked.
    await tap(page, '#btn-minigames');
    await tap(page, '.mg-sel-card:not(.blocked)');
    await snap(page, view, 'arcade', '#mg-select-overlay');
    await tap(page, '#btn-mg-select-back');
    // PLAY → NEXT → character select → map select.
    await tap(page, '#btn-play');
    await tap(page, '#btn-next');
    await tap(page, '[data-char="slime"]');
    await snap(page, view, 'charselect', '#char-select');
    await tap(page, '#btn-char-confirm');
    await tap(page, '[data-map-id="hundred_block_dash"]');
    await snap(page, view, 'mapselect', '#map-select');
}

async function startMatch(page, view) {
    await tap(page, '[data-hbd-len="50"]');
    await tap(page, '#btn-map-confirm');
    // The loading cover is up while the board builds.
    await page.evaluate(async () => (await import('/src/ui/LoadVeil.js')).show('Hundred Block Dash'));
    await snap(page, view, 'loading', '#load-veil', { settle: 120 });
    // The veil this probe put up is its own: take it down, or it covers every
    // board picture after it (the game's own hide already ran, or runs later).
    await page.evaluate(async () => (await import('/src/ui/LoadVeil.js')).hide());
    const t0 = Date.now();
    let st = '', story = false;
    while (Date.now() - t0 < 180000) {
        // Skip the opening map tour first, on its own: ending the tour puts the
        // story card up straight away, and it must be pictured before it is
        // tapped through below.
        await page.evaluate(async () => (await import('/src/engine/Renderer.js')).skipFlyover()).catch(() => {});
        await page.waitForTimeout(300);
        const up = await page.evaluate(() => { const s = document.getElementById('hbd-story-overlay'); return !!s && getComputedStyle(s).display !== 'none' && !!document.getElementById('btn-hbd-story-begin'); });
        if (up && !story) { story = true; await snap(page, view, 'story', '#hbd-story-overlay'); }
        st = await page.evaluate(async () => {
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return window.__QA.snapshot().gameState;
        }).catch(() => '');
        if (st === 'PRE_ROLL') break;
        await page.waitForTimeout(600);
    }
    ok(`${view} the match reaches the first roll`, st === 'PRE_ROLL', st);
    await page.evaluate(async () => (await import('/src/core/Director.js')).pause());
    return st === 'PRE_ROLL';
}

async function board(page, view, all) {
    const clear = () => page.evaluate(async () => {
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        ['turn-banner', 'final-round', 'realm-banner'].forEach(id => { const e = document.getElementById(id); if (e) e.style.display = 'none'; });
    });
    await snap(page, view, 'hud', '#ui-layer', { check: false });
    await page.evaluate(async () => (await import('/src/ui/PauseMenu.js')).open({ quiet: true }));
    await snap(page, view, 'pause', '#pause-overlay');
    await page.evaluate(async () => (await import('/src/ui/PauseMenu.js')).close());
    await page.evaluate(async () => (await import('/src/core/Director.js')).pause());
    await page.evaluate(async () => (await import('/src/ui/Onboarding.js')).openRules());
    await snap(page, view, 'rules', '#rules-overlay');
    await page.evaluate(async () => (await import('/src/ui/Onboarding.js')).closeRules());
    if (all) {
        await page.evaluate(async () => (await import('/src/ui/UIManager.js')).openMap());
        await snap(page, view, 'mapview', '#map-ui', { settle: 700 });
        await page.evaluate(async () => (await import('/src/ui/UIManager.js')).closeMap());
        await page.waitForTimeout(400);
    }
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        state.activePlayer = 0; state.players[0].coins = 30;
        (await import('/src/ui/ModalManager.js')).openShop('woods', 1);
    });
    await snap(page, view, 'shop', '#shop-modal');
    await clear();
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        state.players[0].inv = ['shield', 'cursed_die', 'anchor'];
        (await import('/src/ui/ModalManager.js')).openUseModal();
    });
    await snap(page, view, 'useitem', '#use-modal');
    await clear();
    if (all) {
        await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            (await import('/src/ui/ModalManager.js')).showStarOffer(state.players[0], state.players[0].pos, 10);
        });
        await snap(page, view, 'star', '#star-offer-modal');
        await clear();
        await page.evaluate(async () => { (await import('/src/ui/UIManager.js')).showTurnBanner(0); clearTimeout(document.getElementById('turn-banner')._hideTimer); });
        await snap(page, view, 'turnbanner', '#turn-banner', { settle: 450 });
        await clear();
        await page.evaluate(async () => { (await import('/src/ui/UIManager.js')).showRoundBanner({ tag: 'ROUND 9 / 12 · 4 LEFT', name: 'LAST 5 ROUNDS', sub: 'The race for the Star is on. Spend what you have.', tone: 'warm' }); clearTimeout(document.getElementById('final-round')._hideTimer); });
        await snap(page, view, 'roundbanner', '#final-round', { settle: 450 });
        await clear();
        await page.evaluate(async () => {
            const C = await import('/src/config/GameConfig.js');
            const r = (C.getActiveRealms && C.getActiveRealms()[1]) || C.getRealmForSpace(30);
            (await import('/src/ui/UIManager.js')).showRealmBanner(r);
            clearTimeout(document.getElementById('realm-banner')._hideTimer);
        });
        await snap(page, view, 'realmbanner', '#realm-banner', { settle: 450 });
        await clear();
    }
    // The minigame title card, then the scoreboard: scores, then coins.
    await page.evaluate(async () => {
        const R = await import('/src/ui/SoloRound.js');
        R.showIntro('pancakes', [0, 1], true, null, {});
    });
    await snap(page, view, 'mgintro', '#solo-layer', { settle: 500 });
    await page.evaluate(async () => {
        const R = await import('/src/ui/SoloRound.js');
        R.showResults('pancakes', [{ seat: 0, name: 'Player 1', score: 14 }, { seat: 1, name: 'Bot Bea', score: 9 }], 0, false, [],
            [{ seat: 0, coins: 10 }, { seat: 1, coins: 5 }]);
    });
    await snap(page, view, 'mgscore', '#solo-layer', { settle: 500 });
    await page.waitForTimeout(4300);
    await snap(page, view, 'mgcoins', '#solo-layer', { settle: 100 });
    await page.evaluate(async () => (await import('/src/ui/SoloRound.js')).hide());
}

const FORCE_WIN = async () => {
    const { state } = await import('/src/core/GameState.js');
    const WS = await import('/src/core/WinScreen.js');
    const n = state.players.length;
    state.hbd = Object.assign({}, state.hbd || {}, { finish: 49 });
    state.history = [];
    const c = state.players.map(() => 10);
    for (let t = 1; t <= 6 * n; t++) {
        c.forEach((_, i) => { c[i] = Math.max(0, c[i] + ((t * (i + 3)) % 9) - 3); });
        state.history.push({ turn: t, round: Math.floor((t - 1) / n), coins: c.slice(),
            prog: state.players.map((_, i) => Math.min(1, t * (0.03 + 0.004 * ((i + t) % 4)))) });
    }
    state.players.forEach((p, i) => {
        p.coins = c[i]; p.coinsEarned = c[i] + 20 + i; p.mgWins = 3 - i; p.fullCircuitsCompleted = 2;
        p.contractsClaimed = 4; p.duelsWon = 1; p.pos = i === 0 ? 49 : 30 - i * 4;
        p.districtsVisited = { fin: 2 + i, ba: 1, shop: 3, ind: i };
    });
    WS.calculateWinner(false);
    return true;
};

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    // ── phone upright: everything ──
    {
        const { ctx, page } = await boot(browser, 390, 844);
        ok('panels.css is linked', await sheet(page, true));
        await menus(page, 'p', true);
        if (await startMatch(page, 'p')) {
            await board(page, 'p', true);
            await page.evaluate(`(${FORCE_WIN.toString()})()`);
            await snap(page, 'p', 'win', '#win-screen', { settle: 1800 });
        }
        // The engine-missing cover, drawn over whatever is there.
        await page.evaluate(() => { document.getElementById('boot-error').style.display = 'flex'; });
        await snap(page, 'p', 'booterror', '#boot-error');
        await ctx.close();
    }
    // ── phone on its side: the screens most likely to run off the edge ──
    {
        const { ctx, page } = await boot(browser, 844, 390);
        await menus(page, 'l', false);
        if (await startMatch(page, 'l')) await board(page, 'l', false);
        await ctx.close();
    }
    ok('no page errors', errs.length === 0, errs.slice(0, 4).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`DESIGNPASS ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
