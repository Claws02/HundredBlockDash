// Makes assets/share/home.jpg, the 1200x630 picture that shows with a link to the game: a real match on the city board.
// Playwright, in GitHub Actions (.github/workflows/business.yml, a push whose message says [pictures]).   node scripts/share-picture.cjs
const fs = require('fs'), path = require('path'), { chromium } = require('playwright'), { card } = require('../qa/biz/card.cjs');
const ROOT = path.join(__dirname, '..'), BASE = process.env.QA_BASE || 'http://127.0.0.1:8140/', AGENT = fs.readFileSync(path.join(ROOT, 'qa/agent.js'), 'utf8');
(async () => {
    const b = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] }), p = await (await b.newContext({ viewport: { width: 1200, height: 630 } })).newPage();
    await p.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) { /* private window */ } });
    await p.goto(BASE); await p.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 60000 }); await p.addScriptTag({ content: AGENT }); await p.evaluate(() => window.__QA.bind()); await p.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'city_circuit', rounds: 6 }));
    for (let i = 0; i < 400; i++) { const st = await p.evaluate(async () => { (await import('/src/engine/Renderer.js')).skipFlyover(); for (const id of ['btn-msg-continue', 'btn-cb-start']) { const e = document.getElementById(id); if (e && e.offsetParent) e.click(); } return window.__QA.snapshot().gameState; }).catch(() => ''); if (st === 'PRE_ROLL') break; await p.waitForTimeout(700); }
    await p.evaluate(() => { for (const id of ['ui-layer', 'turn-banner', 'net-waiting', 'toast-box', 'roll-callout']) { const e = document.getElementById(id); if (e) e.style.display = 'none'; } });
    const shots = {}; await p.waitForTimeout(3000); shots.play = await p.screenshot({ type: 'jpeg', quality: 92 });
    for (const [name, pos, look] of [['street', [50, 16, 78], [-6, 0, 20]], ['raised', [0, 95, 105], [-34, 0, 0]], ['low', [34, 26, 66], [-12, 0, 6]]]) { await p.evaluate(async ([a, l]) => { const R = await import('/src/engine/Renderer.js'); (await import('/src/core/GameState.js')).state.cameraState = 'MINIGAME'; const c = R.getCamera(); c.position.set(...a); c.lookAt(...l); }, [pos, look]); await p.waitForTimeout(1500); shots[name] = await p.screenshot({ type: 'jpeg', quality: 92 }); }
    if (process.env.QA_LOG_PICS === '1') for (const [k, s] of Object.entries(shots)) console.log(`PIC share-${k} ${s.toString('base64')}`);
    const f = path.join(ROOT, 'assets/share/home.jpg'), n = await card(b, { file: f, picture: shots[process.env.SHOT || 'low'], title: ['Hundred', 'Block Dash'], line: 'A party board game for one to four', font: path.join(ROOT, 'assets/fonts/BebasNeue-Regular.woff2'), text: path.join(ROOT, 'assets/fonts/Nunito-Variable.woff2'), dark: '#1a0b2e', size: 150 });
    console.log(`ok   assets/share/home.jpg ${Math.round(n / 1024)} KB`); await b.close();
})();
