// ============================================================
// Win-screen check: opens upright on a phone held upright (1P), ROTATE lays it
// along the long axis for the table, and the turn-by-turn race chart.
//
// Drives a real match briefly so `state.history` is populated by the real
// recorder, then ends it and inspects what the player would see. Screenshots
// both orientations — this is the one surface where a picture is the evidence.
//
// usage: node winscreen.js [map]
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const MAP = process.argv[2] || 'hundred_block_dash';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
               '--enable-unsafe-swiftshader', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
    });
    const ctx = await browser.newContext({ viewport: { width: 412, height: 892 }, deviceScaleFactor: 2, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('CONSOLE: ' + m.text()); });

    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 20000 });
    await page.evaluate(() => window.__QA.bind());

    const cfg = MAP === 'city_circuit'
        ? { mode: '1p', difficulty: 'medium', map: 'city_circuit' }
        : { mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', len: 50 };
    await page.evaluate(c => window.__QA.startRun(c), cfg);
    await page.waitForFunction(async () => {
        const R = await import('/src/engine/Renderer.js');
        return R.getTileMeshes().length > 0;
    }, null, { timeout: 40000 });

    // Play long enough for the real recorder to build a history worth charting.
    await page.evaluate(() => window.__QA.setMinigameFastResolve(2500));
    const t0 = Date.now();
    while ((Date.now() - t0) / 1000 < 170) {
        const r = await page.evaluate(() => window.__QA.step());
        if (r === 'WIN_SCREEN') break;
        const n = await page.evaluate(() => window.__QA.snapshot().totalTurns);
        if (n >= 10) break;
        await page.waitForTimeout(100);
    }

    const hist = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        return { len: state.history.length, sample: state.history.slice(0, 3), turns: state.totalTurns };
    });
    ok('history: the recorder captured turns during real play', hist.len >= 3,
       `${hist.len} entries over ${hist.turns} turns`);
    ok('history: entries carry progress and coins for both players',
       hist.sample.every(e => Array.isArray(e.prog) && e.prog.length === 2 && Array.isArray(e.coins)),
       JSON.stringify(hist.sample[0] || {}));

    // End the match for real.
    await page.evaluate(async () => {
        const W = await import('/src/core/WinScreen.js');
        W.calculateWinner();
        // The bonus awards are revealed first (src/ui/AwardReveal.js); tap SKIP.
        const AR = await import('/src/ui/AwardReveal.js');
        window.__qaAwards = (await import('/src/core/GameState.js')).state.bonusAwards;
        window.__qaRevealUp = AR.isUp();
        AR.finish();
    });
    await page.waitForTimeout(900);

    const view = await page.evaluate(() => {
        const scr = document.getElementById('win-screen');
        const inner = document.getElementById('win-inner');
        const svg = document.querySelector('#win-chart svg');
        const cs = getComputedStyle(inner);
        return {
            visible: getComputedStyle(scr).display !== 'none',
            rotated: /matrix/.test(cs.transform) && !scr.classList.contains('portrait'),
            transform: cs.transform,
            hasSvg: !!svg,
            polylines: svg ? svg.querySelectorAll('polyline').length : 0,
            legend: (document.getElementById('win-chart-legend') || {}).innerText || '',
            innerW: inner.clientWidth, innerH: inner.clientHeight,
            viewW: window.innerWidth, viewH: window.innerHeight,
            cls: document.getElementById('win-screen').className,
            awards: (window.__qaAwards || []).length, revealUp: !!window.__qaRevealUp,
            awardTiles: document.querySelectorAll('#win-cards .ws-award').length,
            cardsText: (document.getElementById('win-cards') || {}).innerText.slice(0, 60),
        };
    });
    ok('bonus awards drawn and revealed before the win screen', view.awards === 2 && view.revealUp && view.awardTiles >= 2, `awards ${view.awards}, reveal ${view.revealUp}, tiles ${view.awardTiles}`);
    ok('win screen: shows', view.visible);
    // A phone held upright in a 1P match opens UPRIGHT (RELEASE_AUDIT UX-04):
    // it used to open rotated 90° in every mode, which is only right for the
    // flat-on-the-table TABLETOP read.
    ok('win screen: opens upright on a phone held upright (1P)',
       !view.rotated && /portrait/.test(view.cls || ''), `${view.transform} class="${view.cls}"`);
    ok('chart: renders an SVG', view.hasSvg);
    ok('chart: one line per player', view.polylines === 2, `${view.polylines} polylines`);
    // City is scored on coins and played in rounds, so its chart counts rounds;
    // HBD is a race to a finish line, so its chart counts turns.
    ok('chart: legend names both players and the unit the board is measured in',
       /(turns|rounds):/.test(view.legend)
       && /Player 1/.test(view.legend)
       && (MAP === 'city_circuit' ? /rounds:/ : /turns:/).test(view.legend),
       view.legend.replace(/\n/g, ' | '));
    // The podium: rises 3rd, 2nd, 1st, then the crown; the stat cards folded away.
    const pod0 = await page.evaluate(() => ({
        done: !!document.getElementById('win-podium').dataset.done,
        cardsShown: document.getElementById('win-cards').offsetParent !== null,
    }));
    await page.waitForFunction(() => document.getElementById('win-podium').dataset.done, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(250);
    const pod = await page.evaluate(() => {
        const spots = [...document.querySelectorAll('#win-podium .wp-spot')];
        const step = sp => sp.querySelector('.wp-step').getBoundingClientRect();
        return {
            places: spots.map(sp => sp.dataset.place).join(','),
            heights: spots.map(sp => Math.round(step(sp).height)),
            scores: spots.map(sp => sp.querySelector('.wp-score b').textContent + '/' + sp.querySelector('.wp-score').dataset.to),
            crowned: document.getElementById('win-podium').classList.contains('wp-crowned') || document.getElementById('win-podium').classList.contains('wp-still'),
            crown: getComputedStyle(document.querySelector('#win-podium .wp-crown')).opacity,
            names: spots.map(sp => sp.querySelector('.wp-name').textContent),
        };
    });
    ok('podium: it is still rising when the screen first shows (it animates in)', !pod0.done, JSON.stringify(pod0));
    ok('podium: 2nd then 1st, the winner on the tallest step', pod.places === '1,0' && pod.heights[1] > pod.heights[0] + 10, JSON.stringify(pod));
    ok('podium: each score counted up to the final total', pod.scores.every(x => x.split('/')[0] === x.split('/')[1]), pod.scores.join(' '));
    // The crown's drop is a CSS transition; on a heavy board CI's software GL can
    // hold frames back, so give the transition time to finish before reading it.
    const crownOp = pod.crowned ? await page.waitForFunction(() => +getComputedStyle(document.querySelector('#win-podium .wp-crown')).opacity > 0.9, null, { timeout: 4000 }).then(() => 1).catch(() => pod.crown) : pod.crown;
    ok('podium: the crown has landed', pod.crowned && +crownOp > 0.9, `crowned ${pod.crowned}, opacity ${crownOp}`);
    ok('MATCH DETAILS: the stat cards start folded away', !pod0.cardsShown);
    await page.screenshot({ path: path.join(__dirname, `shot-win-portrait-${MAP}.png`) });
    await page.evaluate(() => document.getElementById('btn-win-details').click());
    await page.waitForTimeout(700);
    const det = await page.evaluate(() => ({ shown: document.getElementById('win-cards').offsetParent !== null,
        cards: document.querySelectorAll('#win-cards .win-card').length,
        exp: document.getElementById('btn-win-details').getAttribute('aria-expanded') }));
    ok('MATCH DETAILS: one tap opens a card per player', det.shown && det.cards === 2 && det.exp === 'true', JSON.stringify(det));
    await page.screenshot({ path: path.join(__dirname, `shot-win-details-${MAP}.png`) });
    await page.evaluate(() => { document.getElementById('btn-win-details').click(); document.getElementById('win-inner').scrollTop = 0; });
    await page.waitForTimeout(300);

    // ROTATE turns it for the table
    await page.evaluate(() => document.getElementById('btn-win-rotate').click());
    await page.waitForTimeout(500);
    const portrait = await page.evaluate(() => {
        const inner = document.getElementById('win-inner');
        return { w: inner.clientWidth, h: inner.clientHeight,
                 cls: document.getElementById('win-screen').className };
    });
    ok('win screen: ROTATE lays it along the long axis for the table', portrait.w > portrait.h && !/portrait/.test(portrait.cls),
       `${portrait.w}x${portrait.h} class="${portrait.cls}"`);
    await page.screenshot({ path: path.join(__dirname, `shot-win-landscape-${MAP}.png`) });

    ok('no console/page errors', errors.length === 0, [...new Set(errors)].slice(0, 3).join(' | '));
    fs.writeFileSync(path.join(__dirname, `result-winscreen-${MAP}.json`),
        JSON.stringify({ pass, fail, hist, view, portrait, errors: [...new Set(errors)] }, null, 2));
    console.log('PASS:'); pass.forEach(p => console.log('  ✓', p));
    console.log('FAIL:'); fail.length ? fail.forEach(p => console.log('  ✗', p)) : console.log('  (none)');
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
