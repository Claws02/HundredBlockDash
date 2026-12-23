// ============================================================
// SWEEPER — the crane-arm turntable, face-off hold.
//   1. Built, not turned.
//   2. A real tap on P1's half makes P1 jump.
//   3. Jumping as the arm arrives clears it: no heart lost.
//   4. Standing still as it arrives costs a heart; losing all three throws P1 out.
//   5. A hard bot beats an idle player; nothing leaks; no errors.
// usage: node qa/sweeper.js          (screenshots: qa/shot-sweeper-*.png)
// ============================================================
require('./stageprobe').run('sweeper', async ({ page, ok, launch, state, shot, waitPhase, forceEnd, waitResult, cleanup }) => {
    const G = (fn, ...a) => page.evaluate(([fn, a]) => window.__G[fn](...a), [fn, a]);
    await launch();
    await page.waitForTimeout(900);
    await shot('intro');
    let s = await state();
    ok('the deck is built, face-off hold not turned', s.gl && !s.turned);
    await waitPhase('play');
    await G('_debugCalm', 1.7);

    // 2 + 3: arm 0.6 rad short of P1 at 1.7 rad/s arrives in ~0.35 s; tap now.
    await G('_debugArmAt', 0, 0.6);
    await page.mouse.click(206, 760);
    await page.waitForTimeout(120);
    s = await state();
    ok('a tap on the bottom half makes P1 jump', s.figs[0].air && s.figs[0].y > 0.2, JSON.stringify(s.figs[0]));
    await shot('jump');
    await page.waitForTimeout(900);
    s = await state();
    ok('jumping as the arm arrives clears it', s.figs[0].lives === 3 && !s.figs[0].out, JSON.stringify(s.figs[0]));

    // 4: no jump, the arm arrives: a heart, then out.
    await G('_debugArmAt', 0, 0.3);
    await page.waitForTimeout(500);
    s = await state();
    ok('standing still costs a heart', s.figs[0].lives === 2, JSON.stringify(s.figs[0]));
    for (let k = 0; k < 2; k++) {
        await page.waitForTimeout(1300);                   // past the daze
        await G('_debugArmAt', 0, 0.3);
        await page.waitForTimeout(500);
    }
    s = await state();
    ok('losing all three hearts throws P1 off the deck', s.figs[0].out, JSON.stringify(s.figs[0]));
    await shot('out');
    const r1 = await waitResult(20000);
    ok('with one left standing, that one wins', !!r1 && r1.winner === 1, JSON.stringify(r1));

    await launch({ bot: true, skill: 0.85 });
    let verdict = false;
    const r = await waitResult(120000, async () => {
        const st = await state();
        if (st && st.phase === 'over' && !verdict) { verdict = true; await page.waitForTimeout(1300); await shot('verdict'); }
    });
    ok('a hard bot beats an idle player', !!r && r.winner === 1, r ? `winner=${r.winner} in ${(r.ms / 1000).toFixed(1)}s` : 'timed out');
    await cleanup();
});
