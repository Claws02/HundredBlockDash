// ============================================================
// HOME — the front screen is three doors, not nine buttons.
//
//   1. Fresh home (390x844): at most three main buttons + the two round
//      corner buttons (HOW TO PLAY, SETTINGS), nothing else tappable.
//   2. PLAY opens the set-up sheet: seat count + bot difficulty + NEXT, with
//      2 players / MEDIUM already picked, so one tap on NEXT starts.
//   3. ← BACK (and Escape) return to the front.
//   4. PLAY → NEXT reaches character select as a 1P match.
//   5. PLAY WITH FRIENDS shows SAME PHONE / TABLETOP / ONLINE; NEXT waits
//      for a pick. SAME PHONE shows the seat count (and no bot difficulty)
//      and a 3-seat pass & play reaches character select with 3 seats.
//      TABLETOP shows NEXT and no seat count.
//   6. ONLINE opens the lobby; the lobby's ← BACK comes back to the friends
//      sheet (it used to leave an empty gradient).
//   7. With a saved match, RESUME is the first and biggest button, PLAY under it.
//   8. Tablet 820x1180 and a phone on its side (844x390): same counts, nothing
//      off the edge sideways, every button at least 44x44.
//   9. Reduce motion: the panel fade is off.
//  10. No page errors anywhere.
//
// usage: node qa/home.js        (pictures: qa/shot-home-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(`${n}${d ? ` — ${d}` : ''}`);
const errs = [];

// A saved match, as MatchSave writes it (Storage JSON-encodes the blob string).
const SAVE = JSON.stringify(JSON.stringify({
    v: 1, at: Date.now(), extra: {},
    state: { players: [{}, {}], selectedMap: 'city_circuit', currentRound: 4, cityRounds: 12 },
}));

async function boot(browser, { w = 390, h = 844, save = false, reduced = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: w < 700 || h < 500,
                                           reducedMotion: reduced ? 'reduce' : 'no-preference' });
    const page = await ctx.newPage();
    page.on('pageerror', e => errs.push(`${w}x${h} PAGEERROR: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(`${w}x${h} CONSOLE: ${m.text()}`); });
    await page.addInitScript(s => {
        try {
            localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true');
            if (s) localStorage.setItem('hbd_saved_match', s);
        } catch (e) {}
    }, save ? SAVE : null);
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.__QA, null, { timeout: 20000 });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.waitForTimeout(400);
    return { ctx, page };
}

// Every button a person can see on the splash right now, top to bottom.
const visibleButtons = page => page.evaluate(() => {
    const out = [];
    document.querySelectorAll('#splash button').forEach(b => {
        if (!b.offsetParent) return;
        const r = b.getBoundingClientRect(), cs = getComputedStyle(b);
        if (r.width < 2 || cs.visibility === 'hidden' || +cs.opacity < 0.2) return;
        out.push({ id: b.id, mode: b.dataset.mode || '', icon: b.classList.contains('home-icon'),
                   text: (b.innerText || b.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40),
                   x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom + document.getElementById('splash').scrollTop });
    });
    return out.sort((a, b) => a.y - b.y);
});
// Shown = laid out (an ancestor with display:none gives no client rects) and
// not display:none itself. offsetParent alone reads a position:fixed overlay
// (#lobby, the arcade) as hidden.
const shown = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden'; }, sel);
const panel = page => page.evaluate(() => document.getElementById('splash').dataset.panel);
const small = list => list.filter(b => b.w < 44 || b.h < 44).map(b => `${b.id || b.text} ${Math.round(b.w)}x${Math.round(b.h)}`);
const label = b => b.id || b.mode || b.text;
const tap = async (page, sel) => {   // a real tap at the element's centre, like a finger
    await page.locator(sel).scrollIntoViewIfNeeded();
    const r = await page.locator(sel).boundingBox();
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    await page.waitForTimeout(350);
};
const overflowX = page => page.evaluate(() => {
    const s = document.getElementById('splash');
    return document.documentElement.scrollWidth > innerWidth + 1 || s.scrollWidth > s.clientWidth + 1;
});

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });

    // ── 1–4: fresh phone, PLAY ──
    let { ctx, page } = await boot(browser);
    let btns = await visibleButtons(page);
    await page.screenshot({ path: path.join(__dirname, 'shot-home-fresh.png') });
    const main = btns.filter(b => !b.icon), icons = btns.filter(b => b.icon);
    ok('1 fresh home: at most three main buttons', main.length <= 3 && main.length >= 2, main.map(label).join(', '));
    ok('1 fresh home: HOW TO PLAY and SETTINGS are the two corner icons',
       icons.length === 2 && icons.some(b => b.id === 'btn-how-to-play') && icons.some(b => b.id === 'btn-settings') && icons.every(b => b.y < 80),
       icons.map(b => `${b.id}@${Math.round(b.x)},${Math.round(b.y)}`).join(' '));
    ok('1 fresh home: PLAY is first and the biggest', main[0] && main[0].mode === '1p' && main.every(b => b.h <= main[0].h),
       main.map(b => `${label(b)} ${Math.round(b.h)}`).join(' / '));
    ok('1 fresh home: PLAY WITH FRIENDS and MINIGAMES are there', main.some(b => b.id === 'btn-friends') && main.some(b => b.id === 'btn-minigames'));
    ok('1 fresh home: no RESUME without a saved match', !(await shown(page, '#btn-resume')));
    ok('1 fresh home: every button fits on the first screen', btns.every(b => b.y >= 0 && b.bottom <= 844 && b.x >= 0 && b.right <= 390),
       btns.map(b => `${label(b)} ${Math.round(b.y)}-${Math.round(b.bottom)}`).join(' | '));
    ok('1 fresh home: every button at least 44x44', small(btns).length === 0, small(btns).join(', ') || 'all ≥ 44');
    ok('1 fresh home: nothing off the side', !(await overflowX(page)));
    const titleBox = await page.locator('#splash .stitle').boundingBox();
    ok('1 the title is on screen, whole', titleBox && titleBox.x >= 0 && titleBox.x + titleBox.width <= 390 && titleBox.y >= 0,
       titleBox && `${Math.round(titleBox.x)},${Math.round(titleBox.y)} ${Math.round(titleBox.width)}x${Math.round(titleBox.height)}`);

    await tap(page, '[data-mode="1p"]');
    btns = await visibleButtons(page);
    const setup = { panel: await panel(page), players: await shown(page, '#players-select'), diff: await shown(page, '#difficulty-select'),
                    next: await shown(page, '#btn-next'), back: await shown(page, '#btn-home-back'), front: await shown(page, '#btn-friends'),
                    defaults: await page.evaluate(() => [document.querySelector('[data-players].sel')?.dataset.players, document.querySelector('[data-diff].sel')?.dataset.diff]) };
    await page.screenshot({ path: path.join(__dirname, 'shot-home-setup.png') });
    ok('2 PLAY opens the set-up sheet: players, bot difficulty, NEXT, BACK', setup.panel === 'play' && setup.players && setup.diff && setup.next && setup.back && !setup.front, JSON.stringify(setup));
    ok('2 set-up has sensible defaults (2 players, MEDIUM)', setup.defaults[0] === '2' && setup.defaults[1] === 'medium', setup.defaults.join(' '));
    ok('2 set-up: every button at least 44x44', small(btns).length === 0, small(btns).join(', ') || 'all ≥ 44');
    ok('2 set-up: NEXT is on the first screen', btns.some(b => b.id === 'btn-next' && b.bottom <= 844));

    await tap(page, '#btn-home-back');
    ok('3 ← BACK returns to the front', (await panel(page)) === 'home' && await shown(page, '[data-mode="1p"]') && !(await shown(page, '#btn-next')));
    await tap(page, '[data-mode="1p"]');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    ok('3 Escape is ← BACK too', (await panel(page)) === 'home');

    await tap(page, '[data-mode="1p"]');
    await tap(page, '#btn-next');
    const cs1 = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        return { cs: getComputedStyle(document.getElementById('char-select')).display !== 'none',
                 splash: getComputedStyle(document.getElementById('splash')).display !== 'none',
                 style: state.playStyle, seats: state.players.length, diff: state.botDifficulty };
    });
    ok('4 PLAY → NEXT (one tap, defaults) reaches character select as 1P', cs1.cs && !cs1.splash && cs1.style === '1p' && cs1.seats === 2 && cs1.diff === 'medium', JSON.stringify(cs1));
    await ctx.close();

    // ── 5: PLAY WITH FRIENDS ──
    ({ ctx, page } = await boot(browser));
    await tap(page, '#btn-friends');
    btns = await visibleButtons(page);
    await page.screenshot({ path: path.join(__dirname, 'shot-home-friends.png') });
    const choices = btns.filter(b => b.mode === 'pass' || b.mode === 'tabletop' || b.id === 'btn-online');
    ok('5 PLAY WITH FRIENDS shows SAME PHONE, TABLETOP and ONLINE', (await panel(page)) === 'friends' && choices.length === 3,
       btns.map(label).join(', '));
    ok('5 friends: NEXT waits for a pick, no chips yet', !(await shown(page, '#btn-next')) && !(await shown(page, '#players-select')) && !(await shown(page, '#difficulty-select')));
    ok('5 friends: every button at least 44x44', small(btns).length === 0, small(btns).join(', ') || 'all ≥ 44');
    await tap(page, '[data-mode="tabletop"]');
    ok('5 TABLETOP: NEXT, and no seat count (two edges, two players)', await shown(page, '#btn-next') && !(await shown(page, '#players-select')));
    await tap(page, '[data-mode="pass"]');
    const same = { players: await shown(page, '#players-select'), diff: await shown(page, '#difficulty-select'), next: await shown(page, '#btn-next'),
                   note: await page.textContent('#players-note') };
    await page.screenshot({ path: path.join(__dirname, 'shot-home-samephone.png') });
    ok('5 SAME PHONE shows the seat count and NEXT, no bot difficulty', same.players && !same.diff && same.next, JSON.stringify(same));
    await tap(page, '[data-players="3"]');
    await tap(page, '#btn-next');
    const cs2 = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        return { cs: getComputedStyle(document.getElementById('char-select')).display !== 'none', style: state.playStyle, seats: state.players.length };
    });
    ok('5 SAME PHONE at 3 → NEXT reaches character select with three seats', cs2.cs && cs2.style === 'pass' && cs2.seats === 3, JSON.stringify(cs2));
    await ctx.close();

    // ── 6: ONLINE and back ──
    ({ ctx, page } = await boot(browser));
    await tap(page, '#btn-friends');
    await tap(page, '#btn-online');
    const lob = { lobby: await shown(page, '#lobby'), splash: await page.evaluate(() => getComputedStyle(document.getElementById('splash')).display !== 'none'),
                  host: await shown(page, '#btn-lobby-host') };
    ok('6 ONLINE opens the online lobby', lob.lobby && !lob.splash && lob.host, JSON.stringify(lob));
    await tap(page, '#btn-lobby-back');
    ok('6 the lobby\'s ← BACK returns to PLAY WITH FRIENDS', !(await shown(page, '#lobby')) && (await panel(page)) === 'friends' && await shown(page, '#btn-online'));
    await tap(page, '#btn-home-back');
    await tap(page, '#btn-minigames');
    ok('6 MINIGAMES opens the arcade', await shown(page, '#mg-select-overlay'));
    await ctx.close();

    // ── 7: a saved match ──
    ({ ctx, page } = await boot(browser, { save: true }));
    btns = await visibleButtons(page);
    await page.screenshot({ path: path.join(__dirname, 'shot-home-resume.png') });
    const m7 = btns.filter(b => !b.icon);
    const resumeText = await page.evaluate(() => document.getElementById('btn-resume').innerText.replace(/\s+/g, ' '));
    ok('7 with a saved match RESUME is the first and biggest button', m7[0] && m7[0].id === 'btn-resume' && m7.every(b => b.h <= m7[0].h) && /City Circuit/.test(resumeText),
       m7.map(b => `${label(b)} ${Math.round(b.h)}`).join(' / ') + ` · "${resumeText}"`);
    ok('7 PLAY sits right under RESUME', m7[1] && m7[1].mode === '1p', m7.map(label).join(', '));
    ok('7 with RESUME: four main buttons at most, all on the first screen', m7.length <= 4 && btns.every(b => b.bottom <= 844), btns.map(b => `${label(b)} ${Math.round(b.bottom)}`).join(' | '));
    ok('7 with RESUME: every button at least 44x44', small(btns).length === 0, small(btns).join(', ') || 'all ≥ 44');
    await ctx.close();

    // ── 8: tablet, and a phone on its side ──
    for (const [w, h, name] of [[820, 1180, 'tablet'], [844, 390, 'landscape']]) {
        ({ ctx, page } = await boot(browser, { w, h }));
        btns = await visibleButtons(page);
        await page.screenshot({ path: path.join(__dirname, `shot-home-${name}.png`) });
        const mm = btns.filter(b => !b.icon);
        ok(`8 ${name} ${w}x${h}: three main buttons + two icons`, mm.length <= 3 && btns.filter(b => b.icon).length === 2, btns.map(label).join(', '));
        ok(`8 ${name}: nothing off the side`, !(await overflowX(page)) && btns.every(b => b.x >= 0 && b.right <= w + 1));
        ok(`8 ${name}: every button at least 44x44`, small(btns).length === 0, small(btns).join(', ') || 'all ≥ 44');
        ok(`8 ${name}: the main buttons are on the first screen`, mm.every(b => b.bottom <= h + 1), mm.map(b => `${label(b)} ${Math.round(b.bottom)}`).join(' | '));
        if (name === 'tablet') {
            await tap(page, '#btn-friends');
            await tap(page, '[data-mode="pass"]');
            await page.screenshot({ path: path.join(__dirname, 'shot-home-tablet-friends.png') });
        } else {
            await tap(page, '[data-mode="1p"]');
            const sb = await visibleButtons(page);
            await page.screenshot({ path: path.join(__dirname, 'shot-home-landscape-setup.png') });
            ok('8 landscape: set-up sheet fits sideways, NEXT reachable', !(await overflowX(page)) && sb.some(b => b.id === 'btn-next'), sb.map(label).join(', '));
        }
        await ctx.close();
    }

    // ── 9: reduce motion ──
    ({ ctx, page } = await boot(browser, { reduced: true }));
    await tap(page, '[data-mode="1p"]');
    const anim = await page.evaluate(() => getComputedStyle(document.getElementById('home-setup')).animationName);
    ok('9 reduce motion: the panel opens without its fade', anim === 'none', anim);
    await ctx.close();

    ok('10 no page errors', errs.length === 0, errs.slice(0, 5).join(' | '));
    await browser.close();
    console.log('PASS:'); pass.forEach(p => console.log('  ✓', p));
    console.log('FAIL:'); fail.forEach(p => console.log('  ✗', p));
    console.log(`home: ${pass.length} pass, ${fail.length} fail`);
    process.exit(fail.length ? 1 : 0);
})().catch(e => { console.log('FAIL: crashed —', e.message); process.exit(1); });
