// ============================================================
// MGTRIM — a Hundred Block Dash match never deals Bowling, Brainrot Tower or
// Mini Golf (Caleb, 2026-12-21: "the faster games"). Four in a Row stays.
//   (a) the pool for a 2-seat, 4-seat (phone and tablet) and online table
//       has none of the three, still has Four in a Row where claw-core says
//       it is playable, and is never empty; the host's online pick never
//       lands on one of them
//   (b) 60 deals per surface through the real deal (trimBag + claw-core's
//       nextMgType), starting from a bag full of the cut games: none dealt,
//       no back-to-back repeats
//   (c) a real two-seat match plays to its round minigame, its bag seeded
//       with ONLY the cut games, and deals a kept game without errors
// usage: node mgtrim.js     (writes qa/shot-mgtrim-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const CUT = ['bowling', 'brainrot', 'minigolf'];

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

    // ── (a) + (b): the pools and the deal, per surface ───────────────────────
    const res = await page.evaluate(async (CUT) => {
        const R   = await import('/src/config/MinigameRoster.js');
        const MGM = await import('/src/claw-core/minigames/MinigameManager.js');
        const REG = await import('/src/claw-core/config/MinigameRegistry.js');
        const NM  = await import('/src/net/NetMinigame.js');
        const GS  = await import('/src/core/GameState.js');
        const { state } = GS;
        const saved = { style: state.playStyle, n: GS.playerCount(), dev: state.mgDevice };
        const surfaces = {
            two:        { style: 'pass',   n: 2, dev: undefined },
            fourPhone:  { style: 'pass',   n: 4, dev: 'phone' },
            fourTablet: { style: 'pass',   n: 4, dev: 'tablet' },
            online:     { style: 'online', n: 4, dev: undefined },
        };
        const out = { excluded: [...R.EXCLUDED].sort(), inRegistry: CUT.every(t => REG.MG_TYPES.includes(t)), surfaces: {} };
        for (const [k, s] of Object.entries(surfaces)) {
            state.playStyle = s.style; GS.setPlayerCount(s.n); state.mgDevice = s.dev;
            const eligible = MGM.eligibleTypes();
            const pool = R.matchPool();
            // Start from the worst case: a bag claw-core filled itself, cut games and all.
            state.mgBag = [...eligible, ...CUT]; state.mgLastType = '';
            const deals = [];
            for (let i = 0; i < 60; i++) { R.trimBag(); deals.push(MGM.nextMgType()); }
            let repeats = 0;
            for (let i = 1; i < deals.length; i++) if (deals[i] === deals[i - 1]) repeats++;
            out.surfaces[k] = {
                surface: MGM.matchSurface(), eligible: eligible.length, pool,
                poolCut: pool.filter(t => CUT.includes(t)),
                expected: eligible.filter(t => !CUT.includes(t)),
                fourEligible: eligible.includes('fourinarow'), fourInPool: pool.includes('fourinarow'),
                dealtCut: deals.filter(t => CUT.includes(t)), outsidePool: deals.filter(t => !pool.includes(t)),
                distinct: new Set(deals).size, repeats, undef: deals.filter(t => !t).length,
            };
        }
        // The host's online pick, over a spread of seeds.
        const picks = new Set();
        for (let i = 0; i < 400; i++) picks.add(NM.pickGame(i * 7 + 3));
        out.parallel = REG.MG_PARALLEL.slice();
        out.dealtParallel = R.dealtParallel();
        out.picks = [...picks];
        state.playStyle = saved.style; GS.setPlayerCount(saved.n); state.mgDevice = saved.dev;
        state.mgBag = []; state.mgLastType = '';
        return out;
    }, CUT);

    ok('the cut is exactly bowling, brainrot (Brainrot Tower), minigolf, all real registry ids',
       res.excluded.join(',') === 'bowling,brainrot,minigolf' && res.inRegistry, res.excluded.join(','));
    for (const [k, s] of Object.entries(res.surfaces)) {
        ok(`(a) ${k} (${s.surface}): the pool has none of the cut games`, s.poolCut.length === 0, s.poolCut.join(','));
        ok(`(a) ${k}: the pool is claw-core's surface pool minus the cut, never empty`,
           s.pool.length > 0 && s.pool.join(',') === s.expected.join(','), `${s.pool.length} of ${s.eligible}`);
        ok(`(a) ${k}: Four in a Row ${s.fourEligible ? 'stays in' : 'stays out (not playable here in claw-core)'}`,
           s.fourInPool === s.fourEligible, `eligible=${s.fourEligible} pool=${s.fourInPool}`);
        ok(`(b) ${k}: 60 deals, none of the cut games`, s.dealtCut.length === 0 && s.undef === 0, s.dealtCut.slice(0, 5).join(','));
        ok(`(b) ${k}: every deal is from the table's own pool`, s.outsidePool.length === 0, s.outsidePool.slice(0, 5).join(','));
        ok(`(b) ${k}: no game follows itself`, s.repeats === 0 || s.pool.length < 2, `${s.repeats} repeat(s)`);
        ok(`(b) ${k}: the whole pool comes round`, s.distinct === s.pool.length, `${s.distinct} distinct of ${s.pool.length}`);
    }
    ok('(a) online: Mini Golf was across-phones before the cut', res.parallel.includes('minigolf'), res.parallel.join(','));
    ok('(a) online: the host picks from the parallel games minus the cut',
       res.dealtParallel.join(',') === res.parallel.filter(t => !CUT.includes(t)).join(',') && res.dealtParallel.length > 0, res.dealtParallel.join(','));
    ok('(a) online: 400 host picks, none of the cut games', res.picks.every(t => t && !CUT.includes(t)), res.picks.join(','));

    // ── (c): a real match to its round minigame ──────────────────────────────
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 2 }));
    let st = '';
    const t0 = Date.now();
    while (Date.now() - t0 < 240000) {
        st = await page.evaluate(async () => {
            try { (await import('/src/engine/Renderer.js')).skipFlyover(); } catch (e) {}
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return window.__QA.snapshot().gameState;
        }).catch(() => '');
        if (st === 'PRE_ROLL') break;
        await page.evaluate(() => window.__QA.step()).catch(() => {});
        await page.waitForTimeout(400);
    }
    ok('(c) a two-seat Hundred Block Dash match reaches the first roll', st === 'PRE_ROLL', st);
    // Only the cut games left in the bag: a deal that skipped the trim would hand one out.
    await page.evaluate(async (CUT) => {
        const { state } = await import('/src/core/GameState.js');
        state.mgBag = CUT.slice(); state.mgLastType = '';
        window.__QA.setMinigameFastResolve(4000);
    }, CUT);
    // The deal sets state.mgType the moment the round's game is triggered, so
    // that is what is watched; the agent is not stepped again until the card
    // has finished its reel, so the picture is of the dealt game's card.
    let mg = null, lastSt = '';
    const t1 = Date.now();
    while (Date.now() - t1 < 300000) {
        mg = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            return (state.gameState === 'MINIGAME_INTRO' || state.mgActive) && state.mgType
                ? { type: state.mgType, bag: state.mgBag.slice() } : null;
        }).catch(() => null);
        if (mg) break;
        const r = await page.evaluate(() => window.__QA.step()).catch(e => 'ERR ' + e.message);
        const g = await page.evaluate(() => window.__QA.snapshot().gameState).catch(() => '?');
        if (!lastSt.startsWith(g + '|')) console.log(`  [${Math.round((Date.now() - t1) / 1000)}s] ${g} ${r}`);
        lastSt = g + '|' + r;
        await page.waitForTimeout(250);
    }
    ok('(c) the round deals its minigame', !!mg, mg ? mg.type : 'never, last ' + lastSt);
    if (!mg) await page.screenshot({ path: path.join(__dirname, 'shot-mgtrim-stuck.png') });
    if (mg) {
        await page.waitForFunction(() => (document.getElementById('mg-intro-desc').textContent || '').trim().length > 0, null, { timeout: 8000 }).catch(() => {});
        mg.title = await page.evaluate(() => document.getElementById('mg-intro-title').textContent);
        ok('(c) the minigame card names the dealt game', !!mg.title && mg.title !== 'SELECTING...', mg.title);
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(__dirname, 'shot-mgtrim-intro.png') });
        const pool = await page.evaluate(async () => (await import('/src/config/MinigameRoster.js')).matchPool());
        ok('(c) it deals a kept game, not a cut one', !CUT.includes(mg.type) && pool.includes(mg.type), `${mg.type} (${mg.title})`);
        ok('(c) the bag left behind has none of the cut games', mg.bag.every(t => !CUT.includes(t)), mg.bag.join(','));
        // Play into the game itself, then a picture.
        let playing = false;
        const t2 = Date.now();
        while (Date.now() - t2 < 60000 && !playing) {
            await page.evaluate(() => window.__QA.step()).catch(() => {});
            playing = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.mgActive).catch(() => false);
            await page.waitForTimeout(250);
        }
        ok('(c) the minigame starts', playing);
        await page.waitForTimeout(1200);
        await page.screenshot({ path: path.join(__dirname, 'shot-mgtrim-play.png') });
    }

    ok('no page errors', errors.length === 0, [...new Set(errors)].slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`MGTRIM ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
