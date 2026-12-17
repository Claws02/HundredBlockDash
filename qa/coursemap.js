// ============================================================
// Speed Boat river map: pictures of the three places it shows.
//   shot-course-race    two players racing on one phone (the strips between the halves)
//   shot-course-final   the FINAL SCORE screen with the map under the times
//   shot-course-online  the online results board with the map under the scores
// The race is played from the arcade with synthetic input; the two end screens
// are drawn from a made-up result, because a software-rendered race does not
// reach the flag inside a CI budget. Fails if any of the three has no map.
// usage: node qa/coursemap.js
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-course-${name}.png`) });

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
               '--enable-unsafe-swiftshader', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
    });
    const ctx = await browser.newContext({ viewport: { width: 412, height: 892 }, deviceScaleFactor: 2, hasTouch: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));

    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 20000 });
    await page.evaluate(() => window.__QA.bind());

    const results = [];
    const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} — ${detail}`); };

    // 1. The race.
    await page.evaluate(() => window.__QA.launchArcade('speedboat'));
    const t0 = Date.now();
    let maps = 0;
    while (Date.now() - t0 < 40000) {
        await page.evaluate(() => { try { window.__QA.step(); } catch (e) {} });
        maps = await page.evaluate(() => document.querySelectorAll('[data-course-map]').length);
        if (maps && Date.now() - t0 > 18000) break;
        await page.waitForTimeout(400);
    }
    await shot(page, 'race');
    check('the race shows the river map', maps >= 1, `${maps} strip(s) on screen`);

    // 2. FINAL SCORE, as Speed Boat reports it: one finisher, one still on the river.
    const fin = await page.evaluate(async () => {
        const { normalise, showFinalScore } = await import('/src/claw-core/minigames/FinalScore.js');
        const layer = document.createElement('div');
        layer.id = 'qa-course-layer';
        layer.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0b1020;';
        document.body.appendChild(layer);
        const rep = normalise([41.37, '63% down river'], { lower: true, label: 'FINISH TIME',
            fmt: v => v.toFixed(2) + 's', track: [1, 0.634] });
        showFinalScore({ layer, slots: [0, 1], names: ['PLAYER 1', 'PLAYER 2'], hues: ['#ff3b3b', '#3b8eff'],
            winnerId: 0, rep, register: () => {} }, () => {});
        return layer.querySelectorAll('[data-course-map]').length;
    });
    await page.waitForTimeout(600);
    await shot(page, 'final');
    check('FINAL SCORE draws the map', fin >= 1, `${fin} map(s)`);

    // 3. The online board, from the scores the phones sent.
    const online = await page.evaluate(async () => {
        document.getElementById('qa-course-layer')?.remove();
        const R = await import('/src/ui/SoloRound.js');
        R.showResults('speedboat', [
            { seat: 0, name: 'Caleb', score: 1214 },
            { seat: 1, name: 'Bot Bea', score: 712 },
            { seat: 2, name: 'Bot Ray', score: 388 },
        ], 0, false, [], null);
        return document.querySelectorAll('#solo-course').length;
    });
    await page.waitForTimeout(600);
    await shot(page, 'online');
    check('the online board draws the map', online === 1, `${online} map(s)`);

    check('no page errors', errs.length === 0, errs.slice(0, 3).join(' / ') || 'none');
    await browser.close();
    const bad = results.filter(r => !r).length;
    console.log(`${results.length - bad} passed, ${bad} failed`);
    process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
