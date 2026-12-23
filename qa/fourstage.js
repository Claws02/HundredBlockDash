// ============================================================
// FOUR ON A STAGE — the 3D face-off games converted to 3-4 seats.
//
// qa/livegames.js already proves a live game runs at 3 and 4 and resolves to a
// real seat. What it cannot see is whether each PERSON is playing their own
// figure: its agent taps all over the surface, and a game that sent every
// touch to seat 0 would still resolve. This probe seats four humans, drags in
// each corner zone in turn, and checks that the figure that reacts is the one
// in that seat, and only that one. It also checks every seat has its own strip
// and takes a screenshot of the table at four.
//
// Each game says what "reacted" means for it (ADAPT below).
//
// usage: node qa/fourstage.js [game ...]    (default: every adapted game)
//        QA_SEATS=3 to seat three instead.
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');

const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
            '--enable-unsafe-swiftshader', '--mute-audio'];
const SEATS = +(process.env.QA_SEATS || 4);

const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(`${n}${d ? ` — ${d}` : ''}`);

// module: the game's file. ready(st): the moment a drag means something.
// reacted(before, after, slot): did that slot's figure respond to the drag?
const ADAPT = {
    musicalchairs: {
        module: 'MusicalChairs.js',
        // While the band plays, running is a false start: that walker freezes.
        ready: st => st.phase === 'play' && st.sub === 'walk',
        reacted: (a, b, slot) => b.walkers[slot].frozen > 0,
        // The band plays on through the four drags (a stop mid-way would turn
        // a false start into a legal run), then stops so the round can end.
        prep: () => window.__G._debugHoldMusic(),
        extra: async page => { await page.evaluate(() => window.__G._debugStop()); },
    },
    bumpercars: {
        module: 'BumperCars.js',
        ready: st => st.phase === 'play',
        reacted: (a, b, slot) => b.cars[slot].v > a.cars[slot].v + 0.3,
        // Every car parked and still before each drag, so a car zapped by the
        // last one is not mid-stun for this one.
        prep: () => [[-2, 4], [2, 4], [-2, -4], [2, -4]].forEach(([x, z], i) => window.__G._debugPlace(i, x, z)),
        // The blame rule: a car shoved into the rail scores for the shover; a
        // car that drives in on its own scores for nobody.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                const s0 = G._debugState().score.slice();
                // Open floor at z = 3: the rubber posts sit on z = 0.
                G._debugPlace(0, 2.4, 3); G._debugPlace(2, 0.4, 3, 9, 0);
                for (let k = 0; k < 40 && G._debugState().score[2] === s0[2]; k++) await wait(50);
                const s1 = G._debugState().score.slice();
                G._debugPlace(3, 1, -4, 0, 0); G._debugPlace(3, 2.5, -4, 9, 0);
                await wait(900);
                const s2 = G._debugState().score.slice();
                return { s0, s1, s2 };
            });
            ok(`${tag}: a shove into the rail scores for the shover`, r.s1[2] === r.s0[2] + 1, JSON.stringify(r));
            ok(`${tag}: driving in on your own scores for nobody`, r.s2.reduce((a, b) => a + b, 0) === r.s1.reduce((a, b) => a + b, 0), JSON.stringify(r));
        },
    },
    tag: {
        module: 'TagYoureIt.js',
        ready: st => st.phase === 'play',
        reacted: (a, b, slot) => Math.hypot(b.figs[slot].x - a.figs[slot].x, b.figs[slot].z - a.figs[slot].z) > 0.25,
        // Everybody spread out on open ground and nobody frozen, before each drag.
        prep: () => { const G = window.__G; G._debugIt(0); [[-3, 6.5], [3, 6.5], [-3, -6.5], [3, -6.5]].forEach(([x, z], i) => G._debugPlace(i, x, z)); },
        // IT can tag any of the others, not just one rival.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                const last = G._debugState().n - 1;
                G._debugIt(last);
                [[-3, 6.5], [3, 6.5], [-3, -6.5], [3, -6.5]].forEach(([x, z], i) => G._debugPlace(i, x, z));
                G._debugPlace(last, 3, -6.5);
                G._debugPlace(1, 3, -5.9);                    // right beside IT (the last seat)
                for (let k = 0; k < 30 && G._debugState().it === last; k++) await wait(50);
                return G._debugState().it;
            });
            ok(`${tag}: IT tags whichever runner it reaches`, r === 1, `it = ${r}`);
        },
    },
    turfwar: {
        module: 'TurfWar.js',
        ready: st => st.phase === 'play',
        reacted: (a, b, slot) => Math.hypot(b.pos[slot][0] - a.pos[slot][0], b.pos[slot][1] - a.pos[slot][1]) > 0.25,
        prep: () => [[-2.5, 7.5], [2.5, 7.5], [-2.5, -7.5], [2.5, -7.5]].forEach(([x, z], i) => window.__G._debugPlace(i, x, z)),
        // Anybody else's paint counts as theirs: a seat standing on a third
        // seat's colour is on wet paint, and rolling over it takes it.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                G._debugPaint(3, -1, -1, 1, 1);
                G._debugPlace(1, 0, 0);
                await wait(1200);
                return G._debugState();
            });
            ok(`${tag}: a seat parked on a third colour paints over it`, r.under[1] === 1, `under = ${JSON.stringify(r.under)}`);
            ok(`${tag}: the yard is counted for all four colours`, r.count.length === 4, JSON.stringify(r.count));
        },
    },
    lilypad: {
        module: 'LilyPad.js',
        ready: st => st.phase === 'play',
        // A drag aims: that seat's aim ring lights on a pad.
        reacted: (a, b, slot) => b.aim[slot] >= 0,
        // Everybody dry on their home pad, every pad healthy, before each drag.
        prep: () => { const G = window.__G; G._debugRefill(); (G._debugState().n === 3 ? [37, 1, 3] : [37, 39, 1, 3]).forEach((p, i) => G._debugPad(i, p)); },
        // Landing on a pad two others share stomps both of them off it.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                G._debugRefill();
                G._debugPad(1, 22); G._debugPad(2, 22); G._debugPad(0, 21); if (G._debugState().n > 3) G._debugPad(3, 3);
                const before = G._debugState().pad;
                G._debugHop(0, 22);
                // Wait for the stomper to land (a busy box drops frames), then
                // look: a knocked figure is in the air, on another pad, or in.
                for (let k = 0; k < 60 && (G._debugState().pad[0] !== 22 || G._debugState().hopping[0]); k++) await wait(50);
                const st = G._debugState();
                return { before, after: st.pad, out: st.out, hopping: st.hopping };
            });
            const off = [1, 2].every(s => r.after[s] !== 22 || r.out[s] || r.hopping[s]);
            ok(`${tag}: one landing stomps everybody on the pad`, r.before[1] === 22 && r.before[2] === 22 && off && r.after[0] === 22, JSON.stringify(r));
        },
    },
    redlight: {
        module: 'RedLightGreenLight.js',
        ready: st => st.phase === 'play',
        // Held on green for the drags: a hold runs, and nothing else should.
        prep: () => window.__G._debugLight('green', 99),
        reacted: (a, b, slot) => b.runners[slot].v > a.runners[slot].v + 0.1,
        // Two lanes at each end, one per seat, nobody sharing a lane.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const K = await import('/src/claw-core/engine/StageKit.js');
                const st = window.__G._debugState();
                return { runners: st.runners, edges: st.runners.map((_, i) => K.seatEdge(i)) };
            });
            const xs = r.runners.map(q => q.x), ends = r.runners.map(q => Math.sign(q.z));
            const atOwnEnd = ends.every((e, i) => (e > 0) === (r.edges[i] === 'bottom'));
            ok(`${tag}: a lane each, at each runner's own end`, new Set(xs.map((x, i) => `${x},${ends[i]}`)).size === SEATS && atOwnEnd, JSON.stringify({ xs, ends }));
        },
    },
    snowball: {
        module: 'SnowballFight.js',
        ready: st => st.phase === 'play',
        reacted: (a, b, slot) => Math.hypot(b.figs[slot].x - a.figs[slot].x, b.figs[slot].z - a.figs[slot].z) > 0.2,
        // Everybody in the middle of their own ground before each drag.
        prep: () => { const G = window.__G; const n = G._debugState().n; (n === 3 ? [[0, 5], [-2.5, -5], [2.5, -5]] : [[-2.5, 5], [2.5, 5], [-2.5, -5], [2.5, -5]]).forEach(([x, z], i) => G._debugPlace(i, x, z)); },
        // A snowball hits whoever it reaches, not just "the other one": seat 1
        // lobs one over at the seat across the yard on its own side (seat 3 at
        // four, seat 2 at three), which lands far enough out to beat a crouch.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                const n = G._debugState().n, target = n === 4 ? 2 : 1;
                (n === 3 ? [[0, 5], [-2.5, -5], [2.5, -5]] : [[-2.5, 5], [2.5, 5], [-2.5, -5], [2.5, -5]]).forEach(([x, z], i) => G._debugPlace(i, x, z));
                G._debugPlace(0, -0.8, 2.0, 3); G._debugPlace(target, -0.8, -2.6);
                const before = G._debugState().figs.map(f => f.hits);
                G._debugThrow(0, 0, -1, 0);
                await wait(1200);
                return { target, before, after: G._debugState().figs.map(f => f.hits) };
            });
            const others = r.after.every((h, i) => i === r.target || h === r.before[i]);
            ok(`${tag}: a snowball hits whoever it reaches, and only them`, r.after[r.target] === r.before[r.target] + 1 && others, JSON.stringify(r));
        },
    },
    shellgame: {
        module: 'ShellGame.js',
        // A tap game: each seat presses its own LEFT button rather than dragging.
        ready: st => st.phase === 'play' && st.sub === 'pick',
        prep: () => window.__G._debugFreeze(true),
        act: async (page, slot) => {
            const at = await page.evaluate(s => window.__G._debugPad(s, 0), slot);
            await page.mouse.click(at.x, at.y);
            await page.waitForTimeout(150);
        },
        reacted: (a, b, slot) => b.picks[slot] != null,
        // Every seat pressed the LEFT button as it sees the table: the near
        // end's left is the table's left, the far end's is the table's right.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const K = await import('/src/claw-core/engine/StageKit.js');
                const st = window.__G._debugState();
                return { picks: st.picks, edges: st.picks.map((_, i) => K.seatEdge(i)) };
            });
            ok(`${tag}: each seat's LEFT is the left as it sees the table`, r.picks.every((p, i) => p === (r.edges[i] === 'bottom' ? 0 : 2)), JSON.stringify(r));
            await page.evaluate(() => window.__G._debugFreeze(false));
        },
    },
    balloonpump: {
        module: 'BalloonPump.js',
        ready: st => st.phase === 'play' && st.sub === 'pump',
        // Every balloon flat and the limit out of reach, so a hold never pops.
        prep: () => { const G = window.__G; G._debugLimit(99); for (let i = 0; i < G._debugState().n; i++) G._debugSize(i, 0); },
        // The side hold: the phone lies sideways and the seats share one long
        // edge, slot 0 at the bottom of the portrait screen. A hold is a press
        // in the middle of that seat's strip.
        act: async (page, slot) => {
            const n = await page.evaluate(() => window.__G._debugState().n);
            const y = Math.round(892 * (n - 1 - slot + 0.5) / n);
            await page.mouse.move(206, y); await page.mouse.down();
            await page.waitForTimeout(300);
            page.__held = await page.evaluate(() => window.__G._debugState());
            await page.mouse.up();
        },
        reacted: (a, b, slot) => b.size[slot] > a.size[slot] + 1,
        // A pop ends the round for everybody, and the popper scores nothing.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                for (let k = 0; k < 100 && G._debugState().sub !== 'pump'; k++) await wait(100);
                const n = G._debugState().n, before = G._debugState().score.slice();
                G._debugLimit(40);
                for (let i = 0; i < n; i++) G._debugSize(i, 20);
                G._debugSize(n - 1, 39.95);
                return { n, before };
            });
            // Hold the last seat's strip: its balloon goes over the limit.
            const y = Math.round(892 * 0.5 / r.n);
            await page.mouse.move(206, y); await page.mouse.down();
            await page.waitForTimeout(400);
            await page.mouse.up();
            const st = await page.evaluate(() => window.__G._debugState());
            const gained = st.score.map((v, i) => v - r.before[i]);
            ok(`${tag}: a pop ends the round for everybody, and scores the popper nothing`,
               st.popped[r.n - 1] && st.sub === 'tally' && gained[r.n - 1] === 0 && gained.slice(0, -1).every(g => g > 0), JSON.stringify({ sub: st.sub, popped: st.popped, gained }));
        },
    },
    pancakes: {
        module: 'PancakeStack.js',
        // A tap game held sideways: a press in a seat's strip drops its pancake.
        ready: st => st.phase === 'play' && st.players.every(p => p.reload === 0 && p.held),
        prep: () => window.__G._debugClock(0),
        act: async (page, slot) => {
            const n = await page.evaluate(() => window.__G._debugState().n);
            const y = Math.round(892 * (n - 1 - slot + 0.5) / n);
            await page.mouse.click(206, y);
            await page.waitForTimeout(150);
        },
        reacted: (a, b, slot) => b.players[slot].drops > a.players[slot].drops,
        // Each seat stacks on its own plate: a pancake dropped dead over the
        // last seat's plate lands there and on nobody else's.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                // Let the pancakes from the seat taps land first, or one still
                // falling onto the last plate is counted as this drop's.
                G._debugClock(0);
                await wait(2000);
                const n = G._debugState().n, before = G._debugState().players.map(p => p.count);
                G._debugClock(0);
                G._debugDropAt(n - 1, 0);
                await wait(2500);
                const after = G._debugState().players.map(p => p.count);
                return { n, before, after };
            });
            const gained = r.after.map((v, i) => v - r.before[i]);
            ok(`${tag}: a pancake over the last seat's plate lands on that plate only`,
               gained[r.n - 1] === 1 && gained.slice(0, -1).every(g => g === 0), JSON.stringify(r));
        },
    },
    sackrace: {
        module: 'SackRace.js',
        // A tap game held sideways: a press in a seat's strip hops its racer.
        ready: st => st.phase === 'race' && st.racers.every(r => !r.hop),
        act: async (page, slot) => {
            const n = await page.evaluate(() => window.__G._debugState().n);
            const y = Math.round(892 * (n - 1 - slot + 0.5) / n);
            await page.mouse.click(206, y);
            await page.waitForTimeout(100);
        },
        reacted: (a, b, slot) => b.racers[slot].hops > a.racers[slot].hops,
        // Each lane has its own bales: a chained hop in the last lane clears its
        // bale, and nobody else moves.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                for (let k = 0; k < 30 && G._debugState().racers.some(x => x.hop); k++) await wait(100);
                const st = G._debugState(), n = st.n, bx = st.bales[0];
                const before = st.racers.map(x => x.x);
                G._debugPlace(n - 1, bx - 1.2, 3);
                G._debugLaunch(n - 1, true);
                const hop = G._debugState().racers[n - 1].hop;
                await wait(800);
                const after = G._debugState().racers.map(x => x.x);
                return { n, bx, hop, before, after };
            });
            ok(`${tag}: a chained hop in the last lane clears its bale, and only that racer moves`,
               r.hop && r.hop.blocked == null && r.after[r.n - 1] > r.bx && r.after.slice(0, -1).every((x, i) => x === r.before[i]), JSON.stringify(r));
        },
    },
    blockparty: {
        module: 'BlockParty.js',
        // Held sideways, a strip each. The music clock is held on a response
        // beat so a tap (a clap) lands on it however slow the renderer is.
        ready: st => st.phase === 'dance' && st.part === 'resp',
        prep: () => window.__G._debugHold(true),
        act: async (page, slot) => {
            const n = await page.evaluate(() => window.__G._debugState().n);
            const y = Math.round(892 * (n - 1 - slot + 0.5) / n);
            await page.mouse.click(206, y);
            await page.waitForTimeout(100);
        },
        reacted: (a, b, slot) => b.danced[slot] > a.danced[slot],
        // A swipe in the last seat's strip is a dance move (not a clap), and
        // it is that seat's.
        extra: async (page, tag) => {
            const pos = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                const s0 = G._debugState(), n = s0.n;
                G._debugHold(false);
                for (let k = 0; k < 200; k++) {
                    const st = G._debugState();
                    if (st.part === 'resp' && (st.phrase !== s0.phrase || st.idx !== s0.idx) && st.resp[n - 1][st.idx] == null) { G._debugHold(true); return { n, before: st.danced }; }
                    await wait(25);
                }
                return null;
            });
            if (!pos) { ok(`${tag}: a swipe in the last seat's strip dances that seat's move`, false, 'never reached a fresh response beat'); return; }
            const y = Math.round(892 * 0.5 / pos.n);
            await page.mouse.move(206, y); await page.mouse.down();
            await page.mouse.move(206 - 70, y, { steps: 4 }); await page.mouse.up();
            await page.waitForTimeout(150);
            const st = await page.evaluate(() => window.__G._debugState());
            const gained = st.danced.map((d, i) => d - pos.before[i]);
            ok(`${tag}: a swipe in the last seat's strip dances that seat's move`,
               gained[pos.n - 1] === 1 && gained.slice(0, -1).every(g => g === 0) && st.lastIn && st.lastIn.move !== 'clap', JSON.stringify({ gained, lastIn: st.lastIn }));
            await page.evaluate(() => window.__G._debugHold(false));
        },
    },
    minigolf: {
        module: 'MiniGolf.js',
        // Everybody at once is CHAOS mode (turns is one at a time), on the
        // straight bunker hole (flat to x 8). Held upright, a band each. Every ball parked
        // on its own spot near the tee with its shot clock reset, so the only
        // stroke is the one this drag plays.
        setup: () => { window.__G.configure({ mode: 'chaos' }); window.__G._debugForceHoles(['bunker']); },
        ready: st => st.phase === 'play' && st.sub === 'play' && st.hole >= 0 && st.balls.every(b => b.state === 'aim'),
        prep: () => { const G = window.__G; for (let i = 0; i < G._debugState().n; i++) G._debugBall(i, 0.5, -1.1 + i * 0.7); },
        act: async (page, slot) => {
            const n = await page.evaluate(() => window.__G._debugState().n);
            const y = Math.round(892 * (n - 1 - slot + 0.5) / n) - 30;
            await page.mouse.move(206, y); await page.mouse.down();
            await page.mouse.move(206, y + Math.min(80, 892 / n / 2), { steps: 5 }); await page.mouse.up();
            await page.waitForTimeout(150);
        },
        reacted: (a, b, slot) => b.strokes[slot][b.hole] > a.strokes[slot][a.hole],
        // Every ball knocks every other: the last seat's ball putted into P1's
        // moves it, and P1 is charged no stroke for it.
        extra: async (page, tag) => {
            const r = await page.evaluate(async () => {
                const G = window.__G, wait = ms => new Promise(f => setTimeout(f, ms));
                for (let k = 0; k < 100 && !G._debugState().balls.every(b => b.state === 'aim'); k++) await wait(100);
                const st = G._debugState(), n = st.n;
                for (let i = 1; i < n - 1; i++) G._debugBall(i, 0.2, 0.6 + (i - 1) * 0.5);
                G._debugBall(0, 4.0, -0.6);
                G._debugBall(n - 1, 2.0, -0.6);
                const s0 = G._debugState().strokes[0][st.hole];
                G._debugShoot(n - 1, 1, 0, 0.4);
                await wait(1500);
                const b = G._debugState();
                G.configure({ mode: 'turns' }); G._debugForceHoles(null);
                return { n, x0: b.balls[0].x, s0, s1: b.strokes[0][st.hole] };
            });
            ok(`${tag}: the last seat's ball knocks P1's, and P1 is charged nothing`, r.x0 > 4.2 && r.s1 === r.s0, JSON.stringify(r));
        },
    },
    rooftop: {
        module: 'RooftopRun.js',
        // Held sideways, a strip each. Everybody stood back on the first roof
        // before each swipe, so nobody has run into a gap meanwhile.
        ready: st => st.phase === 'play',
        prep: () => { const G = window.__G; for (let i = 0; i < G._debugState().n; i++) G._debugPlace(i, -12); },
        // Swipe UP (as the sideways phone sees it) in the seat's strip: a jump.
        act: async (page, slot) => {
            const n = await page.evaluate(() => window.__G._debugState().n);
            const y = Math.round(892 * (n - 1 - slot + 0.5) / n);
            await page.mouse.move(206, y); await page.mouse.down();
            await page.mouse.move(206 + 70, y, { steps: 4 });
            await page.waitForTimeout(60);
            page.__held = await page.evaluate(() => window.__G._debugState());
            await page.mouse.up();
        },
        reacted: (a, b, slot) => !b.ground[slot] && b.y[slot] > a.y[slot],
        // The slide tackle works across lanes: the last seat slides into P1,
        // just in front of it in another lane, and only P1 goes down. Sampled
        // every frame in the page: a stumble is over in under a second.
        extra: async (page, tag) => {
            const n = await page.evaluate(() => {
                const G = window.__G, n = G._debugState().n;
                for (let i = 1; i < n - 1; i++) G._debugPlace(i, -13);
                G._debugPlace(0, -9.2); G._debugPlace(n - 1, -10);
                window.__TRIP = new Array(n).fill(false);
                window.__TRIPT = setInterval(() => { G._debugState().stumble.forEach((v, i) => { if (v) window.__TRIP[i] = true; }); }, 10);
                return n;
            });
            const y = Math.round(892 * 0.5 / n);
            await page.mouse.move(206, y); await page.mouse.down();
            await page.mouse.move(206 - 70, y, { steps: 3 });
            await page.waitForTimeout(600);
            await page.mouse.up();
            const tripped = await page.evaluate(() => { clearInterval(window.__TRIPT); return window.__TRIP; });
            ok(`${tag}: the last seat's slide trips P1 in another lane, and nobody else`,
               tripped[0] && tripped.slice(1).every(x => !x), JSON.stringify({ tripped }));
        },
    },
    // The fast trio (Dec 2026). Sweeper: a tap anywhere in a zone jumps that
    // seat (on pointerdown), so the drag is a jump. The arm is all but stopped
    // so nobody is swept out between drags.
    sweeper: {
        module: 'Sweeper.js',
        ready: st => st.phase === 'play' && st.figs.every(f => !f.air),
        prep: () => window.__G._debugCalm(0.05),
        // A jump is over in about 0.6 s, so the page samples every 10 ms.
        act: async (page, slot) => {
            const z = await page.evaluate(async ([slot, n]) => {
                const L = await import('/src/claw-core/config/MinigameLayout.js');
                const ov = [...document.getElementById('minigame-layer').children].find(el => !el.id && el.getBoundingClientRect().width > 0);
                const r = ov.getBoundingClientRect(), zz = L.zonesFor(n, r.width, r.height)[slot].rect;
                window.__JUMP = new Array(n).fill(false);
                window.__JUMPT = setInterval(() => window.__G._debugState().figs.forEach((f, i) => { if (f.air) window.__JUMP[i] = true; }), 10);
                return { x: r.left + zz.x + zz.w / 2, y: r.top + zz.y + zz.h / 2 };
            }, [slot, SEATS]);
            await page.mouse.move(z.x, z.y); await page.mouse.down();
            await page.waitForTimeout(150); await page.mouse.up();
            await page.waitForTimeout(250);
            page.__held = await page.evaluate(() => { clearInterval(window.__JUMPT); return { ...window.__G._debugState(), jumped: window.__JUMP }; });
            await page.waitForTimeout(700);
        },
        reacted: (a, b, slot) => !!(b.jumped && b.jumped[slot]),
    },
    coinrush: {
        module: 'CoinRush.js',
        ready: st => st.phase === 'play',
        prep: () => [[-2.5, 4], [2.5, 4], [-2.5, -4], [2.5, -4]].forEach(([x, z], i) => window.__G._debugPlace(i, x, z)),
        reacted: (a, b, slot) => Math.hypot(b.pos[slot][0] - a.pos[slot][0], b.pos[slot][1] - a.pos[slot][1]) > 0.25,
    },
    skyfall: {
        module: 'SkyFall.js',
        ready: st => st.phase === 'play',
        prep: () => { window.__G._debugQuiet(); [[-2.5, 4], [2.5, 4], [-2.5, -4], [2.5, -4]].forEach(([x, z], i) => window.__G._debugPlace(i, x, z)); },
        reacted: (a, b, slot) => Math.hypot(b.pos[slot][0] - a.pos[slot][0], b.pos[slot][1] - a.pos[slot][1]) > 0.25,
    },
};

async function run(type) {
    const A = ADAPT[type];
    const tag = `${type}@${SEATS}P`;
    const browser = await chromium.launch({ args: GL });
    try {
        const ctx = await browser.newContext({ viewport: { width: 412, height: 892 }, hasTouch: true });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
        await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); } catch (e) {} });
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !!document.getElementById('minigame-layer'), null, { timeout: 20000 });
        await page.evaluate(async ([type, mod, n, readySrc, setupSrc]) => {
            const G = await import('/src/core/GameState.js');
            G.setPlayerCount(n);
            G.state.players.forEach(p => { p.isBot = false; });
            const sp = document.getElementById('splash'); if (sp) sp.style.display = 'none';
            window.__M = await import('/src/claw-core/minigames/MinigameManager.js');
            window.__G = await import('/src/claw-core/minigames/' + mod);
            if (setupSrc) eval(setupSrc)();
            window.__READY = eval(readySrc);
            window.__RES = 'pending';
            window.__M.triggerStandalone(type, false, n, {
                bots: new Array(n).fill(false), onComplete: w => { window.__RES = w; },
            });
        }, [type, A.module, SEATS, A.ready.toString(), A.setup ? A.setup.toString() : null]);

        // Rules card → hold card → ready gate, every seat pressed.
        const press = id => page.evaluate(i => {
            const b = document.getElementById(i);
            if (b && b.offsetParent) b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
            return !!(b && b.offsetParent);
        }, id);
        for (const id of ['btn-mg-intro-next', 'btn-mg-launch']) {
            await page.waitForFunction(i => { const b = document.getElementById(i); return b && b.offsetParent; }, id, { timeout: 20000 }).catch(() => {});
            await page.waitForTimeout(400);
            await press(id);
        }
        await page.waitForTimeout(600);
        await page.evaluate(n => { for (let s = 0; s < n; s++) window.__M.setReady(s); }, SEATS);
        await page.waitForFunction(() => {
            try { return ['play', 'race', 'dance'].includes(window.__G._debugState().phase); } catch (e) { return false; }
        }, null, { timeout: 30000 });

        const slots = await page.evaluate(() => window.__M.slotCount());
        ok(`${tag}: the game was handed ${SEATS} slots`, slots === SEATS, `slotCount() = ${slots}`);

        // Where each seat's zone is, from the same layout the game uses.
        const zones = await page.evaluate(async n => {
            const L = await import('/src/claw-core/config/MinigameLayout.js');
            const ov = [...document.getElementById('minigame-layer').children].find(el => !el.id && el.getBoundingClientRect().width > 0);
            const r = ov.getBoundingClientRect();
            return L.zonesFor(n, r.width, r.height).map(z => ({ x: r.left + z.rect.x + z.rect.w / 2, y: r.top + z.rect.y + z.rect.h / 2 }));
        }, SEATS);

        // One strip per seat, each in its own seat's colour.
        const strips = await page.evaluate(() => [...document.querySelectorAll('#minigame-layer div')]
            .filter(d => /border: 2px solid/.test(d.getAttribute('style') || '') && d.getBoundingClientRect().width > 0 &&
                         getComputedStyle(d).whiteSpace === 'nowrap').length);
        ok(`${tag}: a strip for every seat`, strips >= SEATS, `${strips} strips`);
        await page.screenshot({ path: path.join(__dirname, `shot-4p-${type}.png`) });

        // Drag in each zone in turn; only that seat's figure should respond.
        for (let slot = 0; slot < SEATS; slot++) {
            await page.waitForFunction(() => {
                try { return window.__READY(window.__G._debugState()); } catch (e) { return false; }
            }, null, { timeout: 20000 }).catch(() => {});
            if (A.prep) await page.evaluate(src => eval(src)(), A.prep.toString());
            const before = await page.evaluate(() => window.__G._debugState());
            let after;
            if (A.act) {
                page.__held = null;
                await A.act(page, slot);
                after = page.__held || await page.evaluate(() => window.__G._debugState());
            } else {
                const z = zones[slot];
                await page.mouse.move(z.x, z.y);
                await page.mouse.down();
                // Toward the middle of the screen: a direction that means something
                // from every seat (a corner pad has nothing further out to aim at).
                const vw = 412, vh = 892, dx = vw / 2 - z.x, dy = vh / 2 - z.y, dl = Math.hypot(dx, dy) || 1;
                await page.mouse.move(z.x + dx / dl * 60, z.y + dy / dl * 60, { steps: 4 });
                await page.waitForTimeout(250);
                after = await page.evaluate(() => window.__G._debugState());
                await page.mouse.up();
            }
            const others = [...Array(SEATS).keys()].filter(s => s !== slot && !A.reacted(before, before, s) && A.reacted(before, after, s));
            ok(`${tag}: a drag in seat ${slot + 1}'s zone moves seat ${slot + 1}`, A.reacted(before, after, slot), process.env.QA_DEBUG ? JSON.stringify({ g: after.ground, y: after.y, x: after.x, ph: after.phase}) : "");
            ok(`${tag}: ...and nobody else`, others.length === 0, others.length ? `also seat ${others.map(s => s + 1).join(',')}` : '');
        }

        if (A.extra) await A.extra(page, tag);

        // Let it run out on its own (idle humans), so the round still resolves.
        const deadline = Date.now() + 120000;
        let res = 'pending';
        while (Date.now() < deadline) {
            res = await page.evaluate(() => {
                document.querySelectorAll('.mg-sc-btn').forEach(b => b.offsetParent && b.click());
                return window.__RES;
            });
            if (res !== 'pending') break;
            await page.waitForTimeout(300);
        }
        ok(`${tag}: resolves with four idle humans`, res !== 'pending', `winner = ${res}`);
        ok(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
    } finally {
        await browser.close().catch(() => {});
    }
}

(async () => {
    const want = process.argv.slice(2).filter(t => ADAPT[t]);
    for (const t of (want.length ? want : Object.keys(ADAPT))) {
        try { await run(t); } catch (e) { ok(`${t}: ran to the end`, false, e.message.split('\n')[0]); }
    }
    pass.forEach(p => console.log('  ✓ ' + p));
    fail.forEach(f => console.log('  ✗ ' + f));
    console.log(`\n${pass.length}/${pass.length + fail.length}`);
    process.exit(fail.length ? 1 : 0);
})();
