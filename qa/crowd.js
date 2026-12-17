// ============================================================
// CROWD — the other tokens react to a rival's big moment.
//   A rival's big coin gain: everyone else slumps.
//   A rival's big fine:      everyone else cheers.
//   A minigame result:       the winner cheers, the players who lost slump.
//   A crowd queued behind a set piece waits for the camera to come back.
//   Everything settles back to exactly where it was.
// usage: node crowd.js     (writes qa/shot-crowd-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));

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
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 4 }));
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
    ok('a four-seat match reaches the first roll', st === 'PRE_ROLL', st);
    await page.evaluate(async () => (await import('/src/core/Director.js')).pause());

    // Play an effect and sample every token for 1.6 s.
    const watch = (fx, args, extra) => page.evaluate(async ({ fx, args, extra }) => {
        const Fx = await import('/src/engine/Fx.js');
        const { state } = await import('/src/core/GameState.js');
        const ms = state.players.map(p => p.mesh);
        const base = ms.map(m => ({ y: m.position.y, s: m.scale.y }));
        const peak = ms.map(() => 0), squash = ms.map(() => 1);
        if (extra === 'cinematic') state.cameraState = 'CINEMATIC';
        Fx.play(fx, args);
        let held = true;
        for (let i = 0; i < 20; i++) {
            await new Promise(r => setTimeout(r, 80));
            if (extra === 'cinematic' && i < 8) { held = held && ms.every(m => Math.abs(m.scale.y - 1) < 1e-6); continue; }
            if (extra === 'cinematic' && i === 8) state.cameraState = 'FOLLOW';
            ms.forEach((m, k) => { peak[k] = Math.max(peak[k], m.position.y - base[k].y); squash[k] = Math.min(squash[k], m.scale.y); });
        }
        await new Promise(r => setTimeout(r, 1600));
        const settled = ms.every((m, k) => Math.abs(m.position.y - base[k].y) < 1e-6 && Math.abs(m.scale.y - 1) < 0.04 && m.rotation.z === 0);
        return { peak: peak.map(v => +v.toFixed(2)), squash: squash.map(v => +v.toFixed(2)), settled, held };
    }, { fx, args, extra });

    const node = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.players[0].pos);
    const big = await watch('coinPop', { node, seat: 0, big: true });
    ok('big coin gain: the other three slump', [1, 2, 3].every(k => big.squash[k] < 0.88), JSON.stringify(big));
    ok('big coin gain: the winner jumps', big.peak[0] > 0.4, JSON.stringify(big));
    ok('big coin gain: everything settles', big.settled, JSON.stringify(big));
    const small = await watch('coinPop', { node, seat: 0, big: false });
    ok('a small coin gain leaves the others alone', [1, 2, 3].every(k => small.squash[k] > 0.96 && small.peak[k] < 0.01), JSON.stringify(small));
    const fine = await watch('finePop', { node, seat: 0, big: true, lost: true });
    ok('big fine: the other three cheer', [1, 2, 3].every(k => fine.peak[k] > 0.3), JSON.stringify(fine));
    ok('big fine: everything settles', fine.settled, JSON.stringify(fine));
    const mg = await watch('mgResult', { seat: 2, played: [0, 1, 2, 3], tied: false });
    ok('minigame: the winner cheers', mg.peak[2] > 0.4, JSON.stringify(mg));
    ok('minigame: the three who lost slump', [0, 1, 3].every(k => mg.squash[k] < 0.88), JSON.stringify(mg));
    const tie = await watch('mgResult', { seat: 1, played: [0, 1], tied: true });
    ok('minigame tie: both players cheer, the two who sat out do not', tie.peak[0] > 0.4 && tie.peak[1] > 0.4 && tie.peak[2] < 0.01 && tie.squash[3] > 0.96, JSON.stringify(tie));
    const cine = await watch('coinPop', { node, seat: 0, big: true }, 'cinematic');
    ok('a crowd behind a set piece waits for the camera, then reacts', cine.held && [1, 2, 3].every(k => cine.squash[k] < 0.88), JSON.stringify(cine));

    // A picture mid-slump, from where the game's own camera is.
    await page.evaluate(async () => {
        const Fx = await import('/src/engine/Fx.js');
        Fx.play('mgResult', { seat: 0, played: [0, 1, 2, 3], tied: false });
    });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(__dirname, 'shot-crowd-mg.png') });

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`CROWD ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
