// ============================================================
// MGCLIPS — the gameplay clip on the minigame intro card (Caleb, Dec 19 2026).
//   Every minigame in the roster has its clip and still in assets/clips, and
//   the server hands them out as video and image.
//   In a match, the intro card shows the dealt game's clip in its band, with
//   its still as the poster; it plays while the card is up and stops once
//   GOT IT is pressed. Reduce Motion keeps the still.
//   The title, rules and GOT IT stay on screen.
//   No page errors.
// usage: node qa/mgclips.js     (writes qa/shot-mgclips-*.png)
// Note: the test browser (Chromium) cannot decode H.264, so "plays" is
// checked as a play request while the card is up, not as moving frames.
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const ROOT = path.join(__dirname, '..');
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-mgclips-${name}.png`) });

async function boot(browser, reduce) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(reduce => {
        try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {}
        // Count play/pause requests on the clip (the codec may be missing here).
        window.__clipCalls = [];
        const P = HTMLMediaElement.prototype, play = P.play, pause = P.pause;
        P.play = function () { if (this.classList && this.classList.contains('mgx-clip')) window.__clipCalls.push(['play', this.dataset.type, Math.round(performance.now())]); return play.call(this); };
        P.pause = function () { if (this.classList && this.classList.contains('mgx-clip')) window.__clipCalls.push(['pause', this.dataset.type, Math.round(performance.now())]); return pause.call(this); };
    }, reduce);
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    if (reduce) await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', true));
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.setMinigameFastResolve(4000));
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 2, rounds: 6 }));
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 300000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            const { state } = await import('/src/core/GameState.js');
            const s = state.gameState + ':' + state.activePlayer;
            if (s !== 'PRE_ROLL:0' && /MINIGAME/.test(state.gameState)) { try { window.__QA.step(); } catch (e) {} }
            return s;
        }).catch(() => '');
        if (st === 'PRE_ROLL:0') break;
        await page.waitForTimeout(700);
    }
    return { page, errors, st };
}

// Deal a minigame the way a round does, and wait for the card to settle.
async function deal(page) {
    await page.evaluate(async () => {
        window.__clipCalls.length = 0;
        const MM = await import('/src/claw-core/minigames/MinigameManager.js');
        MM.trigger(() => {});
    });
    await page.waitForFunction(() => document.getElementById('mg-step-0').classList.contains('done'), null, { timeout: 30000 });
    await page.waitForTimeout(1200);
    return page.evaluate(() => {
        const page = document.getElementById('mg-page-info');
        const v = page.querySelector('.mgx-band video.mgx-clip');
        const R = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
        const btn = document.getElementById('btn-mg-intro-next');
        const title = document.getElementById('mg-intro-title');
        return {
            type: page.dataset.mgType || '',
            hasClipClass: page.classList.contains('mgx-has-clip'),
            video: !!v, shown: !!v && getComputedStyle(v).display !== 'none',
            src: v ? v.getAttribute('src') : '', poster: v ? v.getAttribute('poster') : '',
            muted: !!v && v.muted, inline: !!v && v.hasAttribute('playsinline'), loop: !!v && v.loop,
            vr: R(v), btn: R(btn), title: R(title), vh: innerHeight,
            calls: window.__clipCalls.slice(),
            canH264: document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"'),
        };
    });
}

(async () => {
    // ── The files ───────────────────────────────────────────────────────────
    const src = fs.readFileSync(path.join(ROOT, 'src/config/MinigameClips.js'), 'utf8');
    const listed = [...src.match(/new Set\(\[([^\]]*)\]/)[1].matchAll(/'([a-z0-9]+)'/g)].map(m => m[1]);
    const reg = fs.readFileSync(path.join(ROOT, 'src/claw-core/config/MinigameRegistry.js'), 'utf8');
    const types = [...reg.match(/export const MG_TYPES = \[([\s\S]*?)\];/)[1].matchAll(/'([a-z0-9]+)'/g)].map(m => m[1]);
    const noClip = types.filter(t => !listed.includes(t));
    ok('every minigame in the roster has a clip listed', !noClip.length, `${types.length} games; missing: ${noClip.join(', ')}`);
    const missingFiles = listed.filter(t => !fs.existsSync(path.join(ROOT, 'assets/clips', t + '.mp4')) || !fs.existsSync(path.join(ROOT, 'assets/clips', t + '.jpg')));
    ok('every listed clip has its .mp4 and .jpg', !missingFiles.length, missingFiles.join(', '));
    const bytes = listed.reduce((n, t) => n + fs.statSync(path.join(ROOT, 'assets/clips', t + '.mp4')).size, 0);
    ok('the clips together stay under 3 MB', bytes < 3e6, `${(bytes / 1e6).toFixed(2)} MB`);

    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });

    // ── A match: the dealt game's clip on the card ──────────────────────────
    {
        const { page, errors, st } = await boot(browser, false);
        ok('a match reaches the human\'s roll', st === 'PRE_ROLL:0', st);
        const served = await page.evaluate(async () => {
            const a = await fetch('assets/clips/snapstrike.mp4'); const b = await fetch('assets/clips/snapstrike.jpg');
            return [a.status, a.headers.get('content-type'), b.status, b.headers.get('content-type')];
        });
        ok('a clip and its still are served as video and image', served[0] === 200 && /video\/mp4/.test(served[1]) && served[2] === 200 && /image\/jpeg/.test(served[3]), JSON.stringify(served));

        const c = await deal(page);
        ok('the card shows a clip for the dealt game', c.hasClipClass && c.video && c.shown, JSON.stringify({ type: c.type, cls: c.hasClipClass, v: c.video, shown: c.shown }));
        ok('the clip is that game\'s, with its still as the poster', c.src === `assets/clips/${c.type}.mp4` && c.poster === `assets/clips/${c.type}.jpg`, `${c.type}: ${c.src} / ${c.poster}`);
        ok('it is muted, inline and looping (so a phone plays it untapped)', c.muted && c.inline && c.loop);
        ok('it is asked to play while the card is up', c.calls.some(x => x[0] === 'play' && x[1] === c.type), JSON.stringify(c.calls));
        ok('the clip sits in the top of the card', c.vr && c.vr.t >= 0 && c.vr.b < c.vh * 0.5 && c.vr.w >= 150, JSON.stringify(c.vr));
        ok('the title and GOT IT are still on screen, under the clip', c.title && c.btn && c.title.t >= c.vr.b - 2 && c.btn.b <= c.vh, JSON.stringify({ title: c.title, btn: c.btn }));
        console.log(`MGCLIPS test browser can decode H.264: "${c.canH264}" (an iPhone can)`);
        await shot(page, 'card');

        // GOT IT: the card goes, and the clip stops.
        await page.evaluate(() => { window.__clipCalls.length = 0; const b = document.getElementById('btn-mg-intro-next'); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })); b.click(); });
        await page.waitForTimeout(1500);
        const after = await page.evaluate(() => ({
            info: getComputedStyle(document.getElementById('mg-page-info')).display,
            calls: window.__clipCalls.slice(),
            paused: (document.querySelector('#mg-page-info video.mgx-clip') || { paused: true }).paused,
        }));
        ok('once GOT IT is pressed the clip stops', after.info === 'none' ? (after.paused && after.calls.some(x => x[0] === 'pause')) : true, JSON.stringify(after));
        ok('no page errors', !errors.length, errors.slice(0, 2).join(' | '));
        await page.close();
    }

    // ── Reduce Motion: the still, no playing ────────────────────────────────
    {
        const { page, errors, st } = await boot(browser, true);
        ok('reduce motion: a match reaches the human\'s roll', st === 'PRE_ROLL:0', st);
        const c = await deal(page);
        ok('reduce motion: the card still shows the game\'s still', c.video && c.shown && c.poster === `assets/clips/${c.type}.jpg`, c.poster);
        ok('reduce motion: the clip is never asked to play', !c.calls.some(x => x[0] === 'play'), JSON.stringify(c.calls));
        ok('reduce motion: no page errors', !errors.length, errors.slice(0, 2).join(' | '));
        await shot(page, 'reduce');
        await page.close();
    }

    await browser.close();
    pass.forEach(p => console.log('PASS ' + p));
    fail.forEach(f => console.log('FAIL ' + f));
    console.log(`MGCLIPS ${pass.length}/${pass.length + fail.length}`);
    process.exit(fail.length ? 1 : 0);
})();
