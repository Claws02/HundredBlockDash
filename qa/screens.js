// ============================================================
// SCREENS — the minigame title card and the end-of-match podium.
//
//   Title card (offline, claw-core's card dressed by src/ui/IntroCard.js):
//     three different games at two seats, and one at four — the game's colour
//     band, the name, the short rules as rows, who is playing, and a gold
//     button that is on screen and big enough to press.
//   Title card across phones (src/ui/SoloRound.js): three games on the solo
//     card, same checks.
//   Win screen: City and Hundred Block Dash at two and four players —
//     no stat label cut off with an ellipsis, the chart a full-width row with
//     real-size axis text, REMATCH and MAIN MENU wholly on screen and at least
//     44 px, ROTATE overlapping nothing (upright and turned for the table),
//     the winner's own 3D piece on the podium, confetti that stops, and none
//     under reduce motion.
//   Both at 390x844 (phone) and 820x1180 (tablet).
//
// usage: node qa/screens.js      (writes qa/shot-screens-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));

const VIEWS = [{ tag: 'phone', w: 390, h: 844 }, { tag: 'tablet', w: 820, h: 1180 }];
const OFFLINE_GAMES = ['puck', 'speedboat', 'treeclimb'];
const SOLO_GAMES = ['pancakes', 'kartgp', 'oddoneout'];

// Ends the match on whatever map is named, with six rounds of history.
const FORCE_WIN = async ({ map }) => {
    const { state } = await import('/src/core/GameState.js');
    const WS = await import('/src/core/WinScreen.js');
    const n = state.players.length;
    state.selectedMap = map;
    if (map === 'hundred_block_dash') state.hbd = Object.assign({}, state.hbd || {}, { finish: 49 });
    // Six rounds of n turns, everybody's coins and progress moving.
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

// What the win screen shows, measured.
const READ_WIN = () => {
    const vis = el => !!el && el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
    const inside = r => r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
    const portraitNow = document.getElementById('win-screen').classList.contains('portrait');
    const btns = ['btn-rematch', 'btn-main-menu'].map(id => {
        const b = document.getElementById(id);
        const r = b.getBoundingClientRect();
        // Nothing on top of it: the middle of the button is the button.
        const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        // Its label on one line: every piece of text sits on the same row.
        const rg = document.createRange(); rg.selectNodeContents(b);
        const rows = [];
        [...rg.getClientRects()].filter(q => q.width > 0).forEach(q => {
            const c = portraitNow ? (q.top + q.bottom) / 2 : (q.left + q.right) / 2;
            if (!rows.some(v => Math.abs(v - c) < 10)) rows.push(c);
        });
        return { id, on: inside(r), h: Math.round(Math.min(r.width, r.height)), top: !!hit && (hit === b || b.contains(hit)), lines: rows.length };
    });
    const labels = [...document.querySelectorAll('#win-cards .ws-l')];
    const cutLabels = labels.filter(l => getComputedStyle(l).textOverflow === 'ellipsis' || l.scrollWidth > l.clientWidth + 1
        || l.getBoundingClientRect().right > l.closest('.ws-tile').getBoundingClientRect().right + 1).map(l => l.textContent);
    // A word split across two lines ("Miniga / mes") is as unreadable as one cut.
    const brokenWords = [];
    labels.forEach(l => {
        const tn = l.firstChild; if (!tn || tn.nodeType !== 3) return;
        for (const m of tn.data.matchAll(/\S+/g)) {
            const rg = document.createRange(); rg.setStart(tn, m.index); rg.setEnd(tn, m.index + m[0].length);
            const rs = [...rg.getClientRects()].filter(q => q.width > 0);
            if (rs.length > 1) brokenWords.push(m[0]);
        }
    });
    const chart = document.getElementById('win-chart').getBoundingClientRect();
    const svg = document.querySelector('#win-chart svg');
    const vb = svg ? svg.viewBox.baseVal : null;
    const sr = svg ? svg.getBoundingClientRect() : null;
    // Upright the chart's width is its screen width; turned for the
    // table it is its height on screen.
    const portrait = document.getElementById('win-screen').classList.contains('portrait');
    const chartW = portrait ? chart.width : chart.height;
    const svgScale = vb && sr ? (portrait ? sr.width : sr.height) / vb.width : 0;
    const rot = document.getElementById('btn-win-rotate');
    const rr = rot.getBoundingClientRect();
    const overlaps = [...document.querySelectorAll('#win-inner *')].filter(el => {
        if (el === rot || rot.contains(el) || el.contains(rot) || !vis(el)) return false;
        if (el.children.length && el.tagName !== 'svg' && !el.matches('.win-face, .ws-tile, .win-rank')) return false;
        if (el.closest('svg') && el.tagName !== 'svg') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && !(r.right <= rr.left || r.left >= rr.right || r.bottom <= rr.top || r.top >= rr.bottom);
    }).map(el => el.className || el.tagName);
    const small = [...document.querySelectorAll('#win-inner .ws-l, #win-inner .ws-v, #win-inner .win-card-name, #win-chart-legend span, #win-inner .win-name, #win-inner .win-subtitle')]
        .filter(e => vis(e) && parseFloat(getComputedStyle(e).fontSize) < 14).length;
    const svgText = svg ? [...svg.querySelectorAll('text')].map(t => parseFloat(t.getAttribute('font-size'))) : [];
    return {
        portrait, btns, labels: labels.length, cutLabels, brokenWords,
        chartW: Math.round(chartW), viewW: portrait ? innerWidth : innerHeight,
        svgScale: +svgScale.toFixed(2), svgMinFont: svgText.length ? Math.min(...svgText) : 0,
        rotSize: Math.round(Math.min(rr.width, rr.height)), overlaps,
        small,
        cards: document.querySelectorAll('#win-cards .win-card').length,
        ranks: [...document.querySelectorAll('#win-cards .win-rank')].map(r => r.textContent).join(' '),
        dots: svg ? svg.querySelectorAll('circle').length : 0,
        lines: svg ? svg.querySelectorAll('polyline').length : 0,
        title: (document.querySelector('.win-chart-title') || {}).textContent || '',
        total: (document.getElementById('win-total') || {}).textContent || '',
        portraitImg: !!document.querySelector('#win-podium .wp-top .wp-face.is-on'),
        podium: [...document.querySelectorAll('#win-podium .wp-spot')].map(sp => sp.dataset.place + ':' + sp.querySelector('.wp-score b').textContent).join(' '),
        crown: document.querySelectorAll('#win-podium .wp-top .wp-crown').length,
        faces: document.querySelectorAll('#win-cards .win-face.is-on').length,
        confetti: document.getElementById('win-confetti').children.length,
    };
};

// The podium rises first (WinScreen.js marks it data-done); a picture of it,
// then MATCH DETAILS opened so the stat cards can be measured.
const PODIUM_THEN_DETAILS = async (page, file) => {
    await page.waitForFunction(() => { const p = document.getElementById('win-podium'); return p && p.dataset.done; }, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(200);
    if (file) await page.screenshot({ path: file });
    await page.evaluate(() => { const b = document.getElementById('btn-win-details'); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); });
    await page.waitForTimeout(500);
    await page.evaluate(() => { const i = document.getElementById('win-inner'); if (i) i.scrollTop = 0; });
};

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });

    const startMatch = async (page, players) => {
        await page.evaluate(n => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: n }), players);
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
        await page.evaluate(async () => (await import('/src/core/Director.js')).pause());
        return st === 'PRE_ROLL';
    };

    // What the title card shows, measured. `sel` is the card's root.
    const readCard = (page, sel) => page.evaluate((sel) => {
        const card = document.querySelector(sel);
        const vis = el => !!el && el.offsetParent !== null && el.getBoundingClientRect().height > 0;
        const on = r => r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
        const band = card && card.querySelector(':scope > .mgx-band');
        const rows = card ? [...card.querySelectorAll(':scope > .mgx-rules .mgx-row')].filter(vis) : [];
        const players = card ? [...card.querySelectorAll('.mgx-pl, .solo-players .sp')].filter(vis) : [];
        const title = card && card.querySelector('.mg-intro-title, .solo-title');
        const btn = card && card.querySelector('#btn-mg-intro-next, #btn-solo-go');
        const br = btn ? btn.getBoundingClientRect() : { height: 0 };
        // Text cut short: any element in the card whose own text overflows its box.
        const cut = card ? [...card.querySelectorAll('p, b, .mgx-ctl, .mgx-pl, .mg-intro-title, .solo-title')]
            .filter(e => vis(e) && getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1).length : -1;
        const small = card ? [...card.querySelectorAll('.mgx-row p, .mgx-row b, .mgx-ctl, .mgx-pl')]
            .filter(e => vis(e) && parseFloat(getComputedStyle(e).fontSize) < 14).length : -1;
        return {
            decorated: !!card && card.classList.contains('mgx-on'),
            band: band && vis(band) ? Math.round(band.getBoundingClientRect().height) : 0,
            bandBg: band ? getComputedStyle(band).backgroundImage.slice(0, 40) : '',
            title: title ? title.textContent.trim() : '',
            titleVis: vis(title),
            rows: rows.map(r => r.className.replace('mgx-row ', '')),
            winText: (card && card.querySelector('.mgx-win p') || {}).textContent || '',
            players: players.length,
            btn: { vis: vis(btn), on: btn ? on(br) : false, h: Math.round(br.height), text: btn ? btn.textContent.trim() : '' },
            cut, small,
            double: (() => { const d = card && card.querySelector('.mg-double-badge'); return !!d && vis(d); })(),
        };
    }, sel);

    for (const V of VIEWS) {
        const ctx = await browser.newContext({ viewport: { width: V.w, height: V.h }, hasTouch: true });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
        await page.addScriptTag({ content: AGENT });
        await page.evaluate(() => window.__QA.bind());

        ok(`${V.tag}: a two-seat match reaches the first roll`, await startMatch(page, 2));

        // ── The offline title card, three games ─────────────────────────────
        const offline = async (type, prep, shot) => {
            await page.evaluate(async ({ type, prep }) => {
                const { state } = await import('/src/core/GameState.js');
                const DC = await import('/src/core/DoubleCoins.js');
                if (!state.doubleCoins) DC.reset(4242);
                Object.assign(state.doubleCoins, prep, { pending: false, on: false });
                state.mgBag = [type];
                const GC = await import('/src/core/GameController.js');
                window.__scrDone = undefined;
                GC.runRoundContest(w => { window.__scrDone = { w }; });
            }, { type, prep });
            await page.waitForFunction(() => {
                const d = document.getElementById('mg-intro-desc');
                return d && d.textContent.trim().length > 0 && document.getElementById('mg-intro-overlay').style.display !== 'none';
            }, null, { timeout: 15000 });
            await page.waitForTimeout(500);
            const card = await readCard(page, '#mg-page-info');
            const want = await page.evaluate(async t => (await import('/src/claw-core/config/MinigameRegistry.js')).MG_INFO[t].title, type);
            if (shot) await page.screenshot({ path: path.join(__dirname, `shot-screens-intro-${type}-${V.tag}.png`) });
            // Open the full rules once: the paragraph is still there.
            const more = await page.evaluate(() => {
                const b = document.querySelector('#mg-page-info > .mgx-more');
                if (!b) return { ok: false };
                b.click();
                const d = document.getElementById('mg-intro-desc');
                const open = !!d.offsetParent && d.textContent.length > 20;
                b.click();
                return { ok: open, closed: !d.offsetParent };
            });
            // Play the round out so the match carries on.
            let live = false;
            for (let k = 0; k < 120 && !live; k++) {
                live = await page.evaluate(() => { try { window.__QA.step(); } catch (e) {} return window.__QA.snapshot().mgActive; });
                if (!live) await page.waitForTimeout(250);
            }
            await page.evaluate(async () => {
                const MGM = await import('/src/claw-core/minigames/MinigameManager.js');
                MGM.winMinigame(0);
            });
            await page.waitForFunction(() => !!document.querySelector('#minigame-layer > .mg-score-screen'), null, { timeout: 10000 }).catch(() => {});
            await page.waitForTimeout(600);
            await page.evaluate(() => { const b = document.querySelector('#minigame-layer .mg-sc-bottom .mg-sc-btn'); if (b) b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
            await page.waitForFunction(() => !!window.__scrDone, null, { timeout: 12000 }).catch(() => {});
            const done = await page.evaluate(() => !!window.__scrDone);
            return { card, want, more, done };
        };
        for (let i = 0; i < OFFLINE_GAMES.length; i++) {
            const type = OFFLINE_GAMES[i];
            const r = await offline(type, i === 0 ? { dry: 3, last: false } : {}, true);
            const c = r.card;
            ok(`${V.tag} intro ${type}: the card is dressed (band ${c.band}px in the game's colour)`, c.decorated && c.band >= 36 && /gradient/.test(c.bandBg), JSON.stringify({ band: c.band, bg: c.bandBg }));
            ok(`${V.tag} intro ${type}: the title is the game's name`, c.titleVis && c.title === r.want, `"${c.title}" vs "${r.want}"`);
            ok(`${V.tag} intro ${type}: rules as rows — how to win and the controls`, c.rows.includes('mgx-win') && c.rows.includes('mgx-how') && c.winText.length > 5, JSON.stringify(c.rows) + ' ' + c.winText);
            ok(`${V.tag} intro ${type}: who is playing (2 chips)`, c.players === 2, `${c.players}`);
            ok(`${V.tag} intro ${type}: GOT IT on screen and ≥44 px`, c.btn.vis && c.btn.on && c.btn.h >= 44, JSON.stringify(c.btn));
            ok(`${V.tag} intro ${type}: no text cut short, none under 14 px`, c.cut === 0 && c.small === 0, `cut ${c.cut}, small ${c.small}`);
            ok(`${V.tag} intro ${type}: FULL RULES opens the paragraph and closes it`, r.more.ok && r.more.closed, JSON.stringify(r.more));
            if (i === 0) ok(`${V.tag} intro ${type}: the DOUBLE COINS badge still shows`, c.double);
            ok(`${V.tag} intro ${type}: the round plays out and hands back`, r.done);
        }

        // ── The title card across phones (the solo card), three games ───────
        for (const type of SOLO_GAMES) {
            await page.evaluate(async (type) => {
                const { state } = await import('/src/core/GameState.js');
                window.__scrStyle = state.playStyle;
                state.playStyle = 'online'; state.localSeat = 0;
                const NM = await import('/src/net/NetMinigame.js');
                NM.playLocally(type, 7, [0, 1], type === 'pancakes');
            }, type);
            await page.waitForTimeout(400);
            const c = await readCard(page, '#solo-card');
            const want = await page.evaluate(async t => (await import('/src/claw-core/config/MinigameRegistry.js')).MG_INFO[t].title, type);
            await page.screenshot({ path: path.join(__dirname, `shot-screens-solo-${type}-${V.tag}.png`) });
            ok(`${V.tag} solo ${type}: dressed card with the game's name`, c.decorated && c.band >= 36 && c.title === want, JSON.stringify({ band: c.band, title: c.title }));
            ok(`${V.tag} solo ${type}: rules as rows, who is playing, READY on screen ≥44 px`,
                c.rows.includes('mgx-win') && c.players === 2 && c.btn.vis && c.btn.on && c.btn.h >= 44, JSON.stringify({ rows: c.rows, players: c.players, btn: c.btn }));
            ok(`${V.tag} solo ${type}: no text cut short, none under 14 px`, c.cut === 0 && c.small === 0, `cut ${c.cut}, small ${c.small}`);
            if (type === 'pancakes') ok(`${V.tag} solo ${type}: the DOUBLE COINS badge still shows`, c.double);
            await page.evaluate(async () => {
                const { state } = await import('/src/core/GameState.js');
                const NM = await import('/src/net/NetMinigame.js');
                NM.clearScreens();
                state.playStyle = window.__scrStyle; state.localSeat = null;
            });
        }

        // ── The win screen ──────────────────────────────────────────────────
        const forceWin = map => page.evaluate(FORCE_WIN, { map });

        const readWin = () => page.evaluate(READ_WIN);

        const winChecks = async (label, map, n) => {
            await forceWin(map);
            // The 3D pieces are painted a moment after the screen is up.
            await page.waitForFunction(n => document.querySelectorAll('#win-cards .win-face.is-on').length >= n, n, { timeout: 12000 }).catch(() => {});
            await page.waitForTimeout(700);
            await PODIUM_THEN_DETAILS(page, path.join(__dirname, `shot-screens-podium-${label}-${V.tag}.png`));
            const w = await readWin();
            await page.screenshot({ path: path.join(__dirname, `shot-screens-win-${label}-${V.tag}.png`) });
            ok(`${V.tag} win ${label}: opens upright on an upright phone`, w.portrait);
            ok(`${V.tag} win ${label}: one ranked card per player`, w.cards === n && /^1ST 2ND/.test(w.ranks), `${w.cards} cards, ${w.ranks}`);
            ok(`${V.tag} win ${label}: no stat label cut off (${w.labels} labels)`, w.labels >= n * 4 && w.cutLabels.length === 0, w.cutLabels.join(', '));
            ok(`${V.tag} win ${label}: the chart is a full-width row (${w.chartW}/${w.viewW})`, w.chartW >= (V.tag === 'phone' ? 0.8 : 0.75) * w.viewW, `${w.chartW} of ${w.viewW}`);
            ok(`${V.tag} win ${label}: chart text is real size, not stretched`, Math.abs(w.svgScale - 1) < 0.06 && w.svgMinFont >= 12, `scale ${w.svgScale}, min font ${w.svgMinFont}`);
            ok(`${V.tag} win ${label}: REMATCH and MAIN MENU wholly on screen, ≥44 px, nothing on top`, w.btns.every(b => b.on && b.h >= 44 && b.top), JSON.stringify(w.btns));
            ok(`${V.tag} win ${label}: no label word broken across lines, button labels on one line`, w.brokenWords.length === 0 && w.btns.every(b => b.lines === 1), `${w.brokenWords.join(', ')} ${w.btns.map(b => b.id + ':' + b.lines).join(' ')}`);
            ok(`${V.tag} win ${label}: ROTATE (≥44 px) overlaps nothing`, w.rotSize >= 44 && w.overlaps.length === 0, `${w.rotSize}px; ${w.overlaps.join(', ')}`);
            ok(`${V.tag} win ${label}: no text under 14 px`, w.small === 0, `${w.small}`);
            ok(`${V.tag} win ${label}: the winner's total and their 3D piece on the podium`, /\d/.test(w.total) && w.portraitImg && w.faces === n, `"${w.total}" portrait=${w.portraitImg} faces=${w.faces}`);
            ok(`${V.tag} win ${label}: the podium stands 2nd then 1st, the winner crowned`, /^1:\d+ 0:\d+/.test(w.podium) && w.crown >= 1, `${w.podium} crown ${w.crown}`);
            if (map === 'city_circuit') ok(`${V.tag} win ${label}: City still charts coins, one dot per round per player`, /COINS.*ROUND/.test(w.title) && w.dots === 6 * n && w.lines === n, `"${w.title}" ${w.dots} dots, ${w.lines} lines`);
            else ok(`${V.tag} win ${label}: HBD still charts the race`, /RACE/.test(w.title) && w.lines === n, `"${w.title}" ${w.lines} lines`);
            return w;
        };

        await winChecks('hbd-2p', 'hundred_block_dash', 2);
        await winChecks('city-2p', 'city_circuit', 2);

        // Turned for the table: the same checks that matter, sideways.
        // Wait for the quarter turn to finish (it is a .35 s transition, longer
        // on a slow runner) before measuring where things ended up.
        const turned = want => page.waitForFunction(want => {
            const m = getComputedStyle(document.getElementById('win-inner')).transform;
            const a = m && m.startsWith('matrix(') ? m.slice(7, -1).split(',').map(Number) : [1, 0];
            return want ? Math.abs(a[0]) < 0.01 && Math.abs(a[1] - 1) < 0.01 : Math.abs(a[0] - 1) < 0.01;
        }, want, { timeout: 5000 }).catch(() => {});
        await page.evaluate(() => document.getElementById('btn-win-rotate').click());
        await turned(true);
        await page.waitForTimeout(300);
        const t = await readWin();
        await page.screenshot({ path: path.join(__dirname, `shot-screens-win-city-2p-table-${V.tag}.png`) });
        ok(`${V.tag} win turned for the table: buttons on screen, ROTATE clear, chart wide`,
            !t.portrait && t.btns.every(b => b.on && b.h >= 44) && t.overlaps.length === 0 && t.chartW >= 0.75 * t.viewW,
            JSON.stringify({ btns: t.btns, overlaps: t.overlaps, chartW: t.chartW, viewW: t.viewW }));
        ok(`${V.tag} win turned for the table: chart redrawn to its new width`, Math.abs(t.svgScale - 1) < 0.06, `${t.svgScale}`);
        ok(`${V.tag} win turned for the table: no word broken, button labels on one line`, t.brokenWords.length === 0 && t.btns.every(b => b.lines === 1), `${t.brokenWords.join(', ')} ${t.btns.map(b => b.id + ':' + b.lines).join(' ')}`);
        await page.evaluate(() => document.getElementById('btn-win-rotate').click());
        await turned(false);

        // Confetti: a few seconds, then gone; none under reduce motion.
        await page.waitForTimeout(4200);
        const after = await page.evaluate(() => document.getElementById('win-confetti').children.length);
        ok(`${V.tag} win: the confetti stops after a few seconds`, after === 0, `${after} pieces left`);
        const still = await page.evaluate(async () => {
            document.body.classList.add('reduce-motion');
            const WS = await import('/src/core/WinScreen.js');
            WS.calculateWinner(false);
            const n = document.getElementById('win-confetti').children.length;
            document.body.classList.remove('reduce-motion');
            return n;
        });
        ok(`${V.tag} win: no confetti under reduce motion`, still === 0, `${still}`);
        await page.evaluate(() => { document.getElementById('win-screen').style.display = 'none'; });

        ok(`${V.tag}: no page errors (two seats)`, errors.length === 0, errors.slice(0, 3).join(' | '));
        await ctx.close();

        // ── Four seats: the title card and both win screens ────────────────
        const ctx4 = await browser.newContext({ viewport: { width: V.w, height: V.h }, hasTouch: true });
        const p4 = await ctx4.newPage();
        const err4 = [];
        p4.on('pageerror', e => err4.push(e.message));
        await p4.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
        await p4.goto(BASE, { waitUntil: 'domcontentloaded' });
        await p4.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
        await p4.addScriptTag({ content: AGENT });
        await p4.evaluate(() => window.__QA.bind());
        ok(`${V.tag}: a four-seat match reaches the first roll`, await startMatch(p4, 4));

        // A four-seat round's own game, whatever the bag deals.
        await p4.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            const DC = await import('/src/core/DoubleCoins.js');
            if (!state.doubleCoins) DC.reset(4242);
            Object.assign(state.doubleCoins, { pending: false, on: false });
            const GC = await import('/src/core/GameController.js');
            GC.runRoundContest(() => {});
        });
        await p4.waitForFunction(() => {
            const d = document.getElementById('mg-intro-desc');
            return d && d.textContent.trim().length > 0 && document.getElementById('mg-intro-overlay').style.display !== 'none';
        }, null, { timeout: 15000 }).catch(() => {});
        await p4.waitForTimeout(500);
        const c4 = await readCard(p4, '#mg-page-info');
        await p4.screenshot({ path: path.join(__dirname, `shot-screens-intro-4p-${V.tag}.png`) });
        ok(`${V.tag} intro at four seats: four players in their colours, button on screen`, c4.decorated && c4.players === 4 && c4.btn.on && c4.btn.h >= 44, JSON.stringify({ players: c4.players, btn: c4.btn, title: c4.title }));
        await p4.evaluate(async () => {
            const MGM = await import('/src/claw-core/minigames/MinigameManager.js');
            try { MGM.forceEndMinigame(); } catch (e) {}
            document.getElementById('mg-intro-overlay').style.display = 'none';
        });

        for (const [label, map] of [['hbd-4p', 'hundred_block_dash'], ['city-4p', 'city_circuit']]) {
            await p4.evaluate(FORCE_WIN, { map });
            await p4.waitForFunction(() => document.querySelectorAll('#win-cards .win-face.is-on').length >= 4, null, { timeout: 15000 }).catch(() => {});
            await p4.waitForTimeout(700);
            await PODIUM_THEN_DETAILS(p4, path.join(__dirname, `shot-screens-podium-${label}-${V.tag}.png`));
            const ww = await p4.evaluate(READ_WIN);
            ok(`${V.tag} win ${label}: three places on the podium, the winner crowned, scores counted up`, /^1:\d+ 0:\d+ 2:\d+$/.test(ww.podium) && ww.crown === 1 && ww.portraitImg, `${ww.podium} crown ${ww.crown}`);
            await p4.screenshot({ path: path.join(__dirname, `shot-screens-win-${label}-${V.tag}.png`) });
            ok(`${V.tag} win ${label}: four ranked cards, 1ST to 4TH`, ww.cards === 4 && ww.ranks === '1ST 2ND 3RD 4TH', ww.ranks);
            ok(`${V.tag} win ${label}: no stat label cut off (${ww.labels} labels)`, ww.labels >= 16 && ww.cutLabels.length === 0, ww.cutLabels.join(', '));
            ok(`${V.tag} win ${label}: the chart is a full-width row (${ww.chartW}/${ww.viewW})`, ww.chartW >= (V.tag === 'phone' ? 0.8 : 0.75) * ww.viewW);
            ok(`${V.tag} win ${label}: REMATCH and MAIN MENU wholly on screen, ≥44 px, nothing on top`, ww.btns.every(b => b.on && b.h >= 44 && b.top), JSON.stringify(ww.btns));
            ok(`${V.tag} win ${label}: no label word broken across lines, button labels on one line`, ww.brokenWords.length === 0 && ww.btns.every(b => b.lines === 1), `${ww.brokenWords.join(', ')} ${ww.btns.map(b => b.id + ':' + b.lines).join(' ')}`);
            ok(`${V.tag} win ${label}: ROTATE overlaps nothing`, ww.overlaps.length === 0, ww.overlaps.join(', '));
            ok(`${V.tag} win ${label}: four lines on the chart, four faces`, ww.lines === 4 && ww.faces === 4, `${ww.lines} lines, ${ww.faces} faces`);
            ok(`${V.tag} win ${label}: no text under 14 px`, ww.small === 0, `${ww.small}`);
        }
        ok(`${V.tag}: no page errors (four seats)`, err4.length === 0, err4.slice(0, 3).join(' | '));
        await ctx4.close();
    }

    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`SCREENS ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
