// ============================================================
// MGCLIP — record a short clip of a minigame being played, for the demo
// loop on the minigame intro card (Caleb, Dec 19 2026). Not a check.
//   Launches each named game from the arcade, lets the QA agent play it, and
//   records the screen; prints how many frames per second the page drew, so
//   a clip can be judged smooth or not before it is used.
// usage: MG_CLIPS="snapstrike sumospheres" node qa/mgclip.js
//        (writes qa/clip-<game>.webm)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const TYPES = (process.env.MG_CLIPS || 'snapstrike sumospheres rhythmforge').split(/\s+/).filter(Boolean);
const SECS = +(process.env.MG_CLIP_SECS || 14);

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const tmp = fs.mkdtempSync('/tmp/mgclip-');
    for (const type of TYPES) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, recordVideo: { dir: tmp, size: { width: 390, height: 844 } } });
        const page = await ctx.newPage();
        await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
        await page.addScriptTag({ content: AGENT });
        await page.evaluate(() => window.__QA.bind());
        await page.evaluate(t => window.__QA.launchArcade(t), type);
        // Count frames the page draws while the game is on.
        await page.evaluate(() => { window.__fr = 0; const f = () => { window.__fr++; requestAnimationFrame(f); }; requestAnimationFrame(f); });
        const t0 = Date.now();
        let playingAt = -1, fr0 = 0;
        while (Date.now() - t0 < 60000) {
            const st = await page.evaluate(() => { try { window.__QA.step(); } catch (e) {} const S = window.__QA.snapshot(); return { mg: S.mgActive, gs: S.gameState, fr: window.__fr, intro: !!document.querySelector('#mg-page-info') && getComputedStyle(document.querySelector('#mg-page-info')).display !== 'none' }; });
            if (playingAt < 0 && st.mg && !st.intro) { playingAt = Date.now(); fr0 = st.fr; console.log(`MGCLIP ${type} playing at ${((playingAt - t0) / 1000).toFixed(1)}s of video`); }
            if (playingAt > 0 && Date.now() - playingAt > SECS * 1000) {
                console.log(`MGCLIP ${type} fps ${((st.fr - fr0) / ((Date.now() - playingAt) / 1000)).toFixed(1)}`);
                break;
            }
            await page.waitForTimeout(100);
        }
        const v = page.video();
        await ctx.close();
        if (v) fs.copyFileSync(await v.path(), path.join(__dirname, `clip-${type}.webm`));
    }
    await browser.close();
})();
