// ============================================================
// COIN RUSH — the fountain park lawn, face-off hold.
//   1. Built, not turned.
//   2. A real drag on P1's half moves P1.
//   3. A coin under P1 scores for P1; a gem scores 3.
//   4. A real tap dashes P1, and dashing into P2 makes P2 spill up to 3 coins.
//   5. A hard bot beats an idle player; nothing leaks; no errors.
// usage: node qa/coinrush.js          (screenshots: qa/shot-coinrush-*.png)
// ============================================================
require('./stageprobe').run('coinrush', async ({ page, ok, launch, state, shot, waitPhase, forceEnd, waitResult, cleanup }) => {
    const G = (fn, ...a) => page.evaluate(([fn, a]) => window.__G[fn](...a), [fn, a]);
    await launch();
    await page.waitForTimeout(900);
    await shot('intro');
    let s = await state();
    ok('the lawn is built, face-off hold not turned', s.gl && !s.turned);
    await waitPhase('play');
    await page.waitForTimeout(2500);
    await shot('play');
    await G('_debugQuiet');

    const from = (await state()).pos[0];
    await page.mouse.move(206, 780); await page.mouse.down();
    await page.mouse.move(206, 700, { steps: 4 });
    await page.waitForTimeout(500);
    await page.mouse.up();
    s = await state();
    ok('a drag on the bottom half moves P1', Math.hypot(s.pos[0][0] - from[0], s.pos[0][1] - from[1]) > 0.3, `${from} → ${s.pos[0]}`);

    await G('_debugPlace', 0, 2, 4);
    await G('_debugCoinAt', 2, 4, 1);
    await page.waitForTimeout(250);
    await G('_debugCoinAt', 2, 4, 3);
    await page.waitForTimeout(250);
    s = await state();
    ok('a coin then a gem under P1 score 1 + 3', s.score[0] === 4, JSON.stringify(s.score));

    // P1 at z=3 facing P2's end (-z), P2 just ahead holding 5.
    await G('_debugPlace', 0, 2.5, 3, Math.PI);
    await G('_debugPlace', 1, 2.5, 1.4);
    await G('_debugScore', 1, 5);
    await page.mouse.click(206, 800);
    await page.waitForTimeout(250);
    s = await state();
    ok('a tap dashes P1 into P2, who spills 3 of 5', s.score[1] === 2 && s.stun[1] > 0 && s.coins >= 3, JSON.stringify({ score: s.score, stun: s.stun, coins: s.coins }));
    await shot('shove');
    await forceEnd();

    await launch({ bot: true, skill: 0.85 });
    let verdict = false;
    const r = await waitResult(120000, async () => {
        const st = await state();
        if (st && st.phase === 'over' && !verdict) { verdict = true; await page.waitForTimeout(1300); await shot('verdict'); }
    });
    ok('a hard bot beats an idle player', !!r && r.winner === 1, r ? `winner=${r.winner} in ${(r.ms / 1000).toFixed(1)}s` : 'timed out');
    await cleanup();
});
