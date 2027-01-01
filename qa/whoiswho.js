// ============================================================
// WHO IS WHO — every token carries its player's name on the board, and an
// online room says who you are before the match.
//   - four players: four name blocks at the start space, in seat colours, none
//     covering another, all on the screen, in the follow view and on the map
//   - online: the room shows each player's own piece and "YOU'RE THE <colour>
//     <character>"; on the board this phone's own name says YOU
// usage: node whoiswho.js     (writes qa/shot-who-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [], errors = [];
const ok = (n, c, d) => { (c ? pass : fail).push(n + (d ? ` — ${d}` : '')); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${d ? ` — ${d}` : ''}`); };
const shot = (p, n) => p.screenshot({ path: path.join(__dirname, `shot-who-${n}.png`) });

async function open(ctx, url, vp) {
    const page = await ctx.newPage(); await page.setViewportSize(vp);
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.__QA && !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    return page;
}
async function toFirstRoll(page) {
    const t0 = Date.now();
    while (Date.now() - t0 < 180000) {
        const at = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            if (state.mapId || state.players.some(p => p.mesh)) (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return `${state.gameState} ${state.cameraState}`;
        }).catch(() => '');
        if (/PRE_ROLL FOLLOW/.test(at)) break;
        await page.waitForTimeout(600);
    }
    await page.waitForTimeout(3200);
}
// What is on the board now, in pixels.
const tags = page => page.evaluate(async () => {
    const T = await import('/src/engine/NameTags.js'), { state } = await import('/src/core/GameState.js');
    return { cam: state.cameraState, tags: T.debug().map(t => ({ text: t.text, l: (t.x - t.w / 2 + 1) / 2 * innerWidth, r: (t.x + t.w / 2 + 1) / 2 * innerWidth, t: (1 - t.top) / 2 * innerHeight, b: (1 - t.bot) / 2 * innerHeight })) };
});
const apart = ts => !ts.some((a, i) => ts.some((b, k) => k > i && a.l < b.r - 2 && b.l < a.r - 2 && a.t < b.b - 2 && b.t < a.b - 2));
const say = ts => ts.map(t => `${t.text} ${Math.round(t.l)},${Math.round(t.t)} ${Math.round(t.r - t.l)}x${Math.round(t.b - t.t)}`).join('; ');

(async () => {
    const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
    const local = async (map, vp, name) => {
        const ctx = await browser.newContext({ hasTouch: true }), page = await open(ctx, BASE, vp);
        await page.evaluate(m => window.__QA.startRun({ mode: '2p', players: 4, map: m }), map);
        await toFirstRoll(page);
        const a = await tags(page); await shot(page, `${name}-follow`);
        ok(`${name}: four names over four pieces`, a.tags.length === 4 && apart(a.tags), `${a.cam}: ${say(a.tags)}`);
        ok(`${name}: readable`, a.tags.every(t => t.b - t.t >= 24), '');
        await page.evaluate(async () => (await import('/src/ui/UIManager.js')).openMap());
        await page.waitForTimeout(2500);
        const m = await tags(page); await shot(page, `${name}-map`);
        ok(`${name}: and on the map`, m.cam === 'MAP' && m.tags.length === 4 && apart(m.tags), `${m.cam}: ${say(m.tags)}`);
        await ctx.close();
    };
    try {
        await Promise.all([local('city_circuit', { width: 390, height: 844 }, 'city-phone'), local('hundred_block_dash', { width: 1180, height: 820 }, 'hbd-tablet')]);
        // Online: three people in a room, and the board they see.
        const ctx = await browser.newContext({ hasTouch: true }), VP = { width: 390, height: 844 };
        const host = await open(ctx, BASE + '?net=local', VP), two = await open(ctx, BASE + '?net=local', { width: 375, height: 667 });
        for (const p of [host, two]) { await p.click('#btn-friends'); await p.click('#btn-online'); }
        await host.click('#btn-lobby-host'); await host.waitForFunction(() => document.getElementById('lobby').dataset.phase === 'room', null, { timeout: 20000 });
        const code = (await host.textContent('#lobby-code')).trim();
        await two.fill('#lobby-code-input', code); await two.dispatchEvent('#lobby-code-input', 'input'); await two.click('#btn-lobby-join');
        await two.waitForFunction(() => document.getElementById('lobby').dataset.phase === 'room', null, { timeout: 20000 });
        for (const [p, n] of [[host, 'Ana'], [two, 'Mo']]) { await p.fill('#lobby-name', n); await p.dispatchEvent('#lobby-name', 'input'); }
        await two.waitForTimeout(1200); ok('before the pick: which colour you are', /YOU'RE BLUE/.test(await two.textContent('#lobby-you')), await two.textContent('#lobby-you')); await shot(two, 'room-before');
        await host.click('[data-lobby-char="slime"]'); await two.click('[data-lobby-char="ghost"]'); await two.waitForTimeout(2500);
        const say2 = await two.textContent('#lobby-you'); ok('after it: who you are', /^YOU'RE THE BLUE /.test(say2), say2);
        const row = await two.evaluate(() => [...document.querySelectorAll('#lobby-seats .lobby-seat:not(.ls-empty)')].map(r => ({ text: r.innerText.replace(/\s+/g, ' '), pic: !!r.querySelector('.rc-port img'), wide: r.scrollWidth <= r.clientWidth + 1 })));
        ok("the room shows everybody's own piece", row.length === 2 && row.every(r => r.pic && r.wide), JSON.stringify(row));
        ok('all twelve characters and READY are on the screen together', await two.evaluate(() => { const on = e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; }; document.getElementById('lobby').scrollTop = document.getElementById('lobby-you').getBoundingClientRect().top - 20; return [...document.querySelectorAll('#lobby-chars .lobby-char')].every(on) && on(document.getElementById('btn-lobby-ready')); }), ''); await shot(two, 'room-two'); await shot(host, 'room-host');
        await host.click('#btn-lobby-ready'); await two.click('#btn-lobby-ready'); await host.waitForTimeout(700); await host.click('#btn-lobby-start');
        for (const sel of ['[data-map-id="city_circuit"]', '#btn-start-game', '#btn-map-confirm']) { await host.waitForTimeout(600); await host.evaluate(s => { const b = document.querySelector(s); if (b && b.offsetParent) b.click(); }, sel); }
        await Promise.all([toFirstRoll(host), toFirstRoll(two)]);
        for (const [p, n, me, other] of [[host, 'host', 'Ana', 'Mo'], [two, 'guest', 'Mo', 'Ana']]) {
            const t = (await tags(p)).tags, x = t.map(q => q.text); await shot(p, `online-${n}`);
            ok(`online, ${n}: my piece says YOU and theirs doesn't`, x.some(q => q.startsWith(`${me}|1`)) && x.some(q => q.startsWith(`${other}|0`)) && apart(t), say(t));
        }
        ok("both phones' coins are numbers", !/nan/i.test(await host.textContent('#p1-coins') + await two.textContent('#p1-coins') + await two.textContent('#hud-rivals')), `${await two.textContent('#p1-coins')}`);
        ok('no page errors', !errors.length, errors.slice(0, 3).join(' | '));
    } catch (e) { ok('HARNESS', false, String(e.message).slice(0, 400)); }
    await browser.close();
    console.log(`\n${pass.length} passed, ${fail.length} failed`); process.exit(fail.length ? 1 : 0);
})();
