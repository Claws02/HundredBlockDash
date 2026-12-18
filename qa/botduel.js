// ============================================================
// BOTDUEL — a duel between two bots is told on a card, not played.
//   Bot vs bot: no minigame opens, the card shows the pick then the winner,
//   the stake crosses exactly as a played duel's would, the turn carries on.
//   The card goes out through Fx, so a phone that joined draws the same card
//   from the same data (checked with Fx.replay, the client's own path).
//   Reduce motion: the card cuts in, no pop.
//   A duel with a person in it still opens the minigame.
// usage: node botduel.js     (writes qa/shot-botduel-*.png)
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
    await page.evaluate(() => window.__QA.setMinigameFastResolve(4000));
    await page.evaluate(() => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 4 }));

    // Wait until the person (seat 0) is up to roll: nothing else is scheduled
    // then, so a forced landing is the only thing moving.
    const humanAtRoll = async (ms) => {
        const t0 = Date.now();
        let st = '';
        while (Date.now() - t0 < ms) {
            st = await page.evaluate(async () => {
                (await import('/src/engine/Renderer.js')).skipFlyover();
                for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
                const { state } = await import('/src/core/GameState.js');
                const s = state.gameState + ':' + state.activePlayer + ':' + (state.players[state.activePlayer] && state.players[state.activePlayer].isBot ? 'bot' : 'me');
                // Anything else on screen (a round minigame, a card, a shop) the
                // agent drives, so the bots' turns run through to the person.
                if (!/^PRE_ROLL:\d+:me$/.test(s)) { try { window.__QA.step(); } catch (e) {} }
                return s;
            }).catch(() => '');
            if (/^PRE_ROLL:\d+:me$/.test(st)) return st;
            await page.waitForTimeout(600);
        }
        return st;
    };
    let st = await humanAtRoll(240000);
    ok('a four-seat match (one person, three bots) reaches the person\'s roll', /:me$/.test(st), st);

    // Stage a bot-vs-bot duel: seats 1 and 2 on one square, the person and seat
    // 3 as far away as the board allows, so the challenger's pick is seat 2.
    const stage = (lander, foe) => page.evaluate(async ([lander, foe]) => {
        const { state } = await import('/src/core/GameState.js');
        const T  = await import('/src/core/Targeting.js');
        const AM = await import('/src/config/ActiveMap.js');
        const R  = await import('/src/engine/Renderer.js');
        // Every square the board has: numbered on the linear map, named on a graph.
        const fin = (state.hbd && state.hbd.finish) || 99;
        const ids = AM.isLinear() ? Array.from({ length: fin }, (_, i) => i) : AM.ordered();
        const here = state.players[lander].pos;
        state.players[foe].pos = here;
        // A square well away from the lander, for everybody else.
        let far = here, best = -1;
        const probe = state.players[lander];
        const keep = probe.pos;
        const prog = id => { probe.pos = id; const v = T.progressOf(probe); probe.pos = keep; return v; };
        const p0 = prog(here);
        // Clearly further than the foe (who shares the square) but nowhere
        // near the finish, so the bots' later turns cannot end the match.
        best = Infinity;
        for (const id of ids) { const d = Math.abs(Math.abs(prog(id) - p0) - 0.2) + (prog(id) > 0.6 ? 1 : 0); if (d < best) { best = d; far = id; } }
        state.players.forEach(q => {
            if (q.id !== lander && q.id !== foe) q.pos = far;
            if (q.mesh) q.mesh.position.copy(R.getPos(q.pos));
        });
        state.activeContracts = [];
        state.players.forEach(q => { q.coins = 20; });
        state.activePlayer = lander;
        state.gameState = 'ACKNOWLEDGE';
        return { here, far, nearest: (T.nearestRival(state.players[lander]) || {}).id };
    }, [lander, foe]);

    // Land the duel and watch the whole beat, taking a picture of each phase.
    const runBotDuel = async (tag, reduce) => {
        const staged = await stage(1, 2);
        ok(`${tag}: the challenger's nearest rival is the other bot`, staged.nearest === 2, JSON.stringify(staged));
        // Every beat is recorded IN the page as it is played (the card read
        // straight after it is drawn), so a slow poll can never miss one. On
        // the run that takes pictures the match is also held on each beat
        // (the pause menu's own Director.pause) until its picture is taken.
        await page.evaluate(async ([reduce, shoot]) => {
            document.body.classList.toggle('reduce-motion', !!reduce);
            const Scenes = await import('/src/ui/Scenes.js');
            const Director = await import('/src/core/Director.js');
            const Card = await import('/src/ui/BotDuelCard.js');
            const { state } = await import('/src/core/GameState.js');
            window.__bd = { fx: [], seen: {}, want: null, coins: state.players.map(p => p.coins) };
            if (window.__bdOff) window.__bdOff();
            window.__bdOff = Scenes.onScene((name, payload) => {
                if (name !== 'fx' || !payload || payload.fx !== 'botDuel') return;
                const args = JSON.parse(JSON.stringify(payload.args));
                window.__bd.fx.push(Object.assign({ t: Math.round(performance.now()) }, args));
                if (shoot && args.phase !== 'clear') { Director.pause(); window.__bd.want = args.phase; }
                setTimeout(() => {
                    const el = document.getElementById('bot-duel-card');
                    if (args.phase !== 'clear') window.__bd.seen[args.phase] = Object.assign(
                        { t: Math.round(performance.now()), anim: el ? getComputedStyle(el).animationName : '', gs: state.gameState },
                        Card.readout() || { missing: true });
                }, 0);
            });
            const GC = await import('/src/core/GameController.js');
            window.__bd.ret = GC.resolveSpaceEffect(state.players[1], 'duel', {});
        }, [reduce, !reduce]);
        const shots = {};
        let mg = null, cleared = null, turnOn = null;
        const t0 = Date.now();
        while (Date.now() - t0 < 15000) {
            const s = await page.evaluate(async () => {
                const { state } = await import('/src/core/GameState.js');
                const Card = await import('/src/ui/BotDuelCard.js');
                // A minigame opening: its intro card or layer on screen, the
                // board handing over to it, or a duel context set. (Not
                // MINIGAME_ACK or mgActive alone: a fast-resolved round can
                // leave those behind on the way back to the board.)
                const vis = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
                const why = [vis('mg-intro-overlay') && 'intro', vis('minigame-layer') && 'layer',
                             (state.gameState === 'MINIGAME_INTRO' || state.gameState === 'MINIGAME') && state.gameState,
                             state.mgContext === 'duel' && 'duel-context'].filter(Boolean);
                const mgOpen = why.length ? why.join('+') : '';
                const fxs = window.__bd.fx.map(f => f.phase);
                return { up: !!Card.readout(), mgOpen, gs: state.gameState, ap: state.activePlayer,
                         want: window.__bd.want, done: fxs.includes('clear') };
            });
            if (s.want) {
                await page.waitForTimeout(260);   // let the pop land
                const f = path.join(__dirname, `shot-botduel-${s.want}.png`);
                await page.screenshot({ path: f });
                shots[s.want] = f;
                await page.evaluate(async () => { window.__bd.want = null; (await import('/src/core/Director.js')).resume(); });
                continue;
            }
            // Only the duel's own window counts: once the card is down the turn
            // may hand on to a round that rightly opens a minigame of its own.
            if (!s.done && s.mgOpen) mg = mg || s.mgOpen;
            if (s.done && !cleared) cleared = { up: s.up, gs: s.gs };
            if (s.done && s.ap !== 1) { turnOn = { gs: s.gs, ap: s.ap }; break; }
            await page.waitForTimeout(90);
        }
        const out = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            return { fx: window.__bd.fx, seen: window.__bd.seen, before: window.__bd.coins,
                     after: state.players.map(p => p.coins), ret: window.__bd.ret };
        });
        return { seen: Object.assign({ mg, cleared }, out.seen), shots, turnOn, out };
    };

    const a = await runBotDuel('bot duel');
    const face = a.seen.face, res = a.seen.result;
    ok('bot duel: the landing hands the screen to the card (returns null)', a.out.ret === null, String(a.out.ret));
    ok('bot duel: no minigame layer opens', !a.seen.mg, a.seen.mg || '');
    ok('bot duel: the card shows the pick first — challenger vs the bot they picked',
        !!face && face.a.seat === 1 && face.b.seat === 2 && /challenges/.test(face.line), JSON.stringify(face));
    ok('bot duel: then the winner', !!face && !!res && res.t > face.t && (res.a.winner !== res.b.winner) && /wins/.test(res.line), JSON.stringify(res));
    ok('bot duel: the card comes down on the clear beat', !!a.seen.cleared && !a.seen.cleared.up, JSON.stringify(a.seen.cleared));
    const facePlay = a.out.fx.find(f => f.phase === 'face') || {};
    const resPlay  = a.out.fx.find(f => f.phase === 'result') || {};
    const winner = resPlay.winner, loser = winner === 1 ? 2 : 1;
    const ante = 3;   // DUEL_STAKE — the lander's ante, paid on arrival as always
    const dW = a.out.after[winner] - a.out.before[winner] - (winner === 1 ? ante : 0);
    const dL = a.out.after[loser]  - a.out.before[loser]  - (loser  === 1 ? ante : 0);
    ok('bot duel: the stake is the bot\'s own bet and crosses from loser to winner',
        facePlay.stake > 0 && resPlay.coins === facePlay.stake && dW === resPlay.coins && dL === -resPlay.coins,
        `stake ${facePlay.stake}, paid ${resPlay.coins}, winner ${winner} ${dW >= 0 ? '+' : ''}${dW}, loser ${loser} ${dL}`);
    ok('bot duel: the bystanders\' coins do not move', a.out.after[0] === a.out.before[0] && a.out.after[3] === a.out.before[3],
        `${a.out.before} -> ${a.out.after}`);
    ok('bot duel: the turn carries on to the next seat', !!a.turnOn, JSON.stringify(a.turnOn));
    ok('bot duel: mirrored through Fx — face, result, clear', a.out.fx.map(f => f.phase).join(',') === 'face,result,clear', a.out.fx.map(f => f.phase).join(','));
    ok('bot duel: the pop runs with motion on', !!face && face.anim === 'bdcPop', face && face.anim);

    // A phone that joined draws the card from the host's data alone.
    const replay = await page.evaluate(async ([f, r]) => {
        const Fx = await import('/src/engine/Fx.js');
        const Card = await import('/src/ui/BotDuelCard.js');
        Card.hide();
        Fx.replay('botDuel', r);   // a client that missed the face beat
        const got = Card.readout();
        Fx.replay('botDuel', { phase: 'clear' });
        return { got, gone: Card.readout() === null };
    }, [facePlay, resPlay]);
    ok('client replay: the result beat alone draws the whole card', !!replay.got && replay.got.phase === 'result'
        && (replay.got.a.winner ? 1 : 2) === winner && replay.got.a.seat === 1 && replay.got.b.seat === 2, JSON.stringify(replay.got));
    ok('client replay: the clear beat takes it down', replay.gone);

    // Reduce motion: the same beat, cut in.
    st = await humanAtRoll(180000);
    const b = await runBotDuel('reduce motion', true);
    ok('reduce motion: the card cuts in (no pop)', !!b.seen.face && b.seen.face.anim === 'none' && !!b.seen.result && b.seen.result.anim === 'none',
        `${b.seen.face && b.seen.face.anim} / ${b.seen.result && b.seen.result.anim}`);
    ok('reduce motion: still no minigame and the turn moves on', !b.seen.mg && !!b.turnOn, `${b.seen.mg || 'no minigame'} · ${JSON.stringify(b.turnOn)}`);
    // Timed in the page from the beats themselves, on this run, which takes no
    // pictures and so never holds the match.
    const bf = k => b.out.fx.find(f => f.phase === k);
    const span = bf('face') && bf('clear') ? bf('clear').t - bf('face').t : null;
    ok('the card is about three seconds, pick to clear', span != null && span >= 2600 && span <= 3800,
        span != null ? `${span} ms (pick ${bf('result').t - bf('face').t} ms, winner ${bf('clear').t - bf('result').t} ms)` : 'never cleared');
    await page.evaluate(() => document.body.classList.remove('reduce-motion'));

    // A person in the duel: the minigame still opens, no card.
    st = await humanAtRoll(180000);
    ok('back to the person\'s roll for the human duel', /:me$/.test(st), st);
    await stage(0, 1);
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        window.__hd = GC.resolveSpaceEffect(state.players[0], 'duel', {});
    });
    let human = null;
    const t1 = Date.now();
    let betPlaced = false, cardSeen = false;
    while (Date.now() - t1 < 30000 && !human) {
        await page.evaluate(async () => (await import('/src/engine/Renderer.js')).skipFlyover()).catch(() => {});
        const s = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            const Card = await import('/src/ui/BotDuelCard.js');
            const vis = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
            return { card: !!Card.readout(), picker: !!document.querySelector('#duel-picker, .duel-picker, [data-rival]') && [...document.querySelectorAll('[data-rival]')].some(e => e.offsetParent),
                     bet: vis('duel-modal'), intro: vis('mg-intro-overlay'), gs: state.gameState, ctx: state.mgContext };
        });
        cardSeen = cardSeen || s.card;
        if (s.intro || s.gs === 'MINIGAME_INTRO') { human = s; break; }
        if (!betPlaced && (s.bet || s.picker)) {
            await page.waitForTimeout(400);
            await page.evaluate(async () => {
                const { state } = await import('/src/core/GameState.js');
                state.pendingDuelTarget = 1;
                (await import('/src/core/GameController.js')).confirmDuelBet(5);
            });
            betPlaced = true;
        }
        await page.waitForTimeout(250);
    }
    ok('human duel: the wager is offered to the person', betPlaced);
    ok('human duel: the minigame still opens', !!human, JSON.stringify(human));
    ok('human duel: no bot-duel card', !cardSeen);
    if (human) await page.screenshot({ path: path.join(__dirname, 'shot-botduel-human.png') });

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`BOTDUEL ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
