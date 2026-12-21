// ============================================================
// SKY FALL — meteors on Boot Hill, face-off hold.
//   1. Built, not turned.
//   2. A real drag on P1's half moves P1.
//   3. A rock that lands on P1 costs a heart; one that lands away does not.
//   4. A second hit puts P1 out, and the last one standing wins.
//   5. A hard bot beats an idle player; nothing leaks; no errors.
// usage: node qa/skyfall.js          (screenshots: qa/shot-skyfall-*.png)
// ============================================================
require('./stageprobe').run('skyfall', async ({ page, ok, launch, state, shot, waitPhase, forceEnd, waitResult, cleanup }) => {
    const G = (fn, ...a) => page.evaluate(([fn, a]) => window.__G[fn](...a), [fn, a]);
    await launch();
    await page.waitForTimeout(900);
    await shot('intro');
    let s = await state();
    ok('the pad is built, face-off hold not turned', s.gl && !s.turned);
    await waitPhase('play');
    await page.waitForTimeout(2600);
    await shot('play');
    await G('_debugQuiet');

    const from = (await state()).pos[0];
    await page.mouse.move(206, 780); await page.mouse.down();
    await page.mouse.move(206, 700, { steps: 4 });
    await page.waitForTimeout(500);
    await page.mouse.up();
    s = await state();
    ok('a drag on the bottom half moves P1', Math.hypot(s.pos[0][0] - from[0], s.pos[0][1] - from[1]) > 0.3, `${from} → ${s.pos[0]}`);

    await G('_debugPlace', 0, 0, 4);
    await G('_debugPlace', 1, 0, -5);
    await G('_debugRock', 3.5, -1);
    await G('_debugRock', 0, 4);
    await page.waitForTimeout(700);
    await shot('shadow');
    await page.waitForTimeout(1200);
    s = await state();
    ok('a rock on P1 costs a heart, one far away costs nobody', s.lives[0] === 1 && s.lives[1] === 2, JSON.stringify(s.lives));
    await page.waitForTimeout(1200);                       // past the cover
    await G('_debugRock', 0, 4);
    await page.waitForTimeout(2000);
    s = await state();
    ok('a second hit puts P1 out', s.out[0], JSON.stringify(s));
    const r1 = await waitResult(20000);
    ok('the last one standing wins', !!r1 && r1.winner === 1, JSON.stringify(r1));

    await launch({ bot: true, skill: 0.85 });
    let verdict = false;
    const r = await waitResult(120000, async () => {
        const st = await state();
        if (st && st.phase === 'over' && !verdict) { verdict = true; await page.waitForTimeout(1300); await shot('verdict'); }
    });
    ok('a hard bot beats an idle player', !!r && r.winner === 1, r ? `winner=${r.winner} in ${(r.ms / 1000).toFixed(1)}s` : 'timed out');
    await cleanup();
});
