// ============================================================
// MOVING SPACES — every space that moves a token has a set piece.
//   Boost:        a speed burst + afterimages; the token stays put, re-roll armed.
//   Launch:       fired off a spring pad in an arc (cfwd, +10).
//   Shortcut:     a chute down the road (+3..8).
//   Pulled Back:  a hook on a tether reels it back (cbwd, −10).
//   Anchor:       after the spring, the token is dragged back 5.
// For each one, on each map it appears on: the set piece ran, the token ended
// on exactly the right space (seat and all), the camera is back on FOLLOW,
// nothing the set piece added is left in the scene, a bot's turn still
// advances through one, Reduce Motion plays a shorter one, a joined phone's
// replay lands the same, and no page errors. A mid-animation picture of each.
// usage: node movespaces.js     (writes qa/shot-movespaces-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
// Printed as they happen, so a probe that dies part-way still says how far it got.
const ok = (n, c, d) => { const l = n + (d ? ` — ${d}` : ''); (c ? pass : fail).push(l); console.log((c ? 'PASS ' : 'FAIL ') + l); };
const consoleErrors = [];

async function boot(page, map) {
    const want = map;
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(m => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, players: 2 }), map);
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 240000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            const S = window.__QA.snapshot();
            return S.gameState + ':' + S.activePlayer;
        }).catch(() => '');
        if (st === 'PRE_ROLL:0') {
            // The opening story card sits over a board that is already at the roll.
            const clear = await page.evaluate(() => !['btn-hbd-story-begin', 'btn-cb-start'].some(id => { const b = document.getElementById(id); return b && b.offsetParent; }));
            if (clear) break;
        }
        await page.waitForTimeout(700);
    }
    const onMap = await page.evaluate(async () => (await import("/src/core/GameState.js")).state.selectedMap);
    return st === "PRE_ROLL:0" && onMap === want ? true : (console.log(`boot: ${st} on ${onMap}`), false);
}

// Put seat `seat` on `start`, make that space `type`, land on it. Returns once
// the result card is up (or the bot is past it).
const land = (page, seat, type, start) => page.evaluate(async ({ seat, type, start }) => {
    const { state } = await import('/src/core/GameState.js');
    const GC = await import('/src/core/GameController.js');
    const R = await import('/src/engine/Renderer.js');
    const ActiveMap = await import('/src/config/ActiveMap.js');
    const p = state.players[seat];
    state.activePlayer = seat;
    state.rollAgainPending = false;
    p.pos = start;
    R.placeToken(p);
    R.snapCameraToActive();
    if (!state.board[start]) state.board[start] = {};
    state.board[start].type = type;
    if (type === 'anchor_trap') state.board[start].owner = seat === 0 ? 1 : 0;
    window.__mvBefore = { pos: start, turns: state.totalTurns, linear: ActiveMap.isLinear() };
    // A clean clock, so "the result card is up" can only mean THIS landing's.
    (await import('/src/core/Director.js')).reset();
    GC.resolveSpace(p);
}, { seat, type, start });

// The destination by the board's own rules, written out independently of the
// game's planner: clamp on the linear board; next[0] over junctions forward
// and the ordered ring backward on a graph.
const expectAndClear = (page, seat) => page.evaluate(async (seat) => {
    const { state } = await import('/src/core/GameState.js');
    const ActiveMap = await import('/src/config/ActiveMap.js');
    const p = state.players[seat];
    const steps = state.pendingForcedMove, style = state.pendingForcedStyle;
    let to = p.pos;
    if (ActiveMap.isLinear()) to = Math.max(0, Math.min(state.hbd.finish, p.pos + steps));
    else if (steps >= 0) {
        for (let i = 0; i < steps; i++) { const n = ActiveMap.graph()[to].next[0]; to = ActiveMap.isJunction(n) ? ActiveMap.graph()[n].next[0] : n; }
    } else {
        const ring = ActiveMap.ordered();
        to = ring[((ring.indexOf(p.pos) + steps) % ring.length + ring.length) % ring.length];
    }
    // Land somewhere quiet, so the space under it does not start its own scene.
    if (state.board[to]) state.board[to].type = 'coin';
    const card = (document.getElementById('msg-modal') || {}).innerText || '';
    return { steps, style, to, card: card.replace(/\s+/g, ' ').slice(0, 90), at: p.pos, type: state.board[p.pos] && state.board[p.pos].type };
}, seat);

const stats = page => page.evaluate(async () => {
    const SP = await import('/src/engine/SetPieces.js');
    const { state } = await import('/src/core/GameState.js');
    return { ...SP.movingStats(), cam: state.cameraState, gs: state.gameState };
});

const cardUp = page => page.waitForFunction(async () => {
    const { state } = await import('/src/core/GameState.js');
    const D = await import('/src/core/Director.js');
    const b = document.getElementById('btn-msg-continue');
    return state.gameState === 'ACKNOWLEDGE' && b && b.offsetParent && !state.msgModalResolving
        && D.debugState().beats.includes('LAND_RESULT');
}, null, { timeout: 15000, polling: 100 }).then(() => true).catch(() => false);

// Where the token is against where it should stand on `to`.
const restCheck = (page, seat, to) => page.evaluate(async ({ seat, to }) => {
    const { state } = await import('/src/core/GameState.js');
    const R = await import('/src/engine/Renderer.js');
    const p = state.players[seat];
    const want = R.tokenRestPos(p, to).pos;
    return { pos: p.pos, off: +p.mesh.position.distanceTo(want).toFixed(3), scale: +p.mesh.scale.y.toFixed(3) };
}, { seat, to });

// Back to seat 0 at the roll, with the board quiet.
const reset = page => page.evaluate(async () => {
    const { state } = await import('/src/core/GameState.js');
    const GC = await import('/src/core/GameController.js');
    const Director = await import('/src/core/Director.js');
    const MM = await import('/src/ui/ModalManager.js');
    Director.reset();
    MM.closeAllModals();
    state.msgModalResolving = false;
    state.rollAgainPending = false;
    state.pendingForcedMove = 0;
    state.activePlayer = 0;
    state.gateOpen = true;          // a token parked on a shut gate would open the gate scene
    GC.startPreRoll();
});

async function safe(label, fn) {
    try { return await fn(); }
    catch (e) { ok(`${label}: ran without throwing`, false, String(e && e.message).split('\n')[0]); return 0; }
}

async function shot(page, name) { await page.screenshot({ path: path.join(__dirname, `shot-movespaces-${name}.png`) }); }

// One forced-travel space, end to end, for the human seat.
async function forced(page, map, type, start, label) {
    const tag = `${map}/${label}`;
    const before = await stats(page);
    // Resolve the space's effect exactly as the landing does, and let any set
    // piece of its own (the Anchor's spring) finish before the card is read.
    const exp = await page.evaluate(async ({ type, start }) => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        const R = await import('/src/engine/Renderer.js');
        const SP = await import('/src/engine/SetPieces.js');
        const MM = await import('/src/ui/ModalManager.js');
        const ActiveMap = await import('/src/config/ActiveMap.js');
        const p = state.players[0];
        state.activePlayer = 0;
        p.pos = start;
        R.placeToken(p);
        R.snapCameraToActive();
        if (!state.board[start]) state.board[start] = {};
        state.board[start].type = type;
        if (type === 'anchor_trap') state.board[start].owner = 1;
        state.gameState = 'ACKNOWLEDGE';
        state.msgModalResolving = false;
        // A real landing has no roll controls up; the reset between cases does.
        const UI = await import('/src/ui/UIManager.js');
        UI.hideActionRows(); UI.hideSwipeZone();
        const msg = GC.resolveSpaceEffect(p, type, state.board[start]);
        for (let i = 0; i < 80 && (state.cameraState !== 'FOLLOW' || SP.movingStats().props); i++) await new Promise(r => setTimeout(r, 100));
        const steps = state.pendingForcedMove, style = state.pendingForcedStyle;
        let to = p.pos;
        if (ActiveMap.isLinear()) to = Math.max(0, Math.min(state.hbd.finish, p.pos + steps));
        else if (steps >= 0) {
            for (let i = 0; i < steps; i++) { const n = ActiveMap.graph()[to].next[0]; to = ActiveMap.isJunction(n) ? ActiveMap.graph()[n].next[0] : n; }
        } else {
            const ring = ActiveMap.ordered();
            to = ring[((ring.indexOf(p.pos) + steps) % ring.length + ring.length) % ring.length];
        }
        if (state.board[to]) state.board[to].type = 'coin';
        // Watch the flight from inside the page, frame by frame: the token is
        // measured on the first frame after it lands, before anything else
        // (the coin's cheer) can move it.
        const w = window.__mvWatch = { seen: false, cams: [], done: false, t0: 0, ms: 0, r: null,
                                       freezeAt: SP.travelMs(style || 'drag') * 0.4, froze: false, frozen: false };
        const tick = () => {
            const st = SP.movingStats();
            if (!w.cams.includes(state.cameraState)) w.cams.push(state.cameraState);
            if (st.flights && !w.seen) { w.seen = true; w.t0 = performance.now(); }
            // Hold the game clock part-way through for the picture (QA only).
            if (w.seen && !w.froze && performance.now() - w.t0 > w.freezeAt) { w.froze = true; w.frozen = true; R.setGamePaused(true); }
            if (w.seen && !st.flights) {
                w.ms = Math.round(performance.now() - w.t0 - (w.heldMs || 0));
                const want = R.tokenRestPos(p, to).pos;
                w.r = { pos: p.pos, off: +p.mesh.position.distanceTo(want).toFixed(3), scale: +p.mesh.scale.y.toFixed(3) };
                w.done = true;
                return;
            }
            // The clock held for the picture does not count: on a slow CI machine
            // the screenshot alone can take five seconds.
            const held = w.frozen ? performance.now() - w.t0 - w.freezeAt : (w.heldMs || 0);
            w.lastFlights = st.flights; w.lastT = Math.round(performance.now() - w.start - held);
            if (performance.now() - w.start - held < 30000) requestAnimationFrame(tick); else { w.done = true; w.timedOut = true; }
        };
        w.start = performance.now();
        // A coin space plays out on the board and ends the turn by itself since
        // Dec 24: catch its amount while it is up, and stop the clock once it
        // is over, so the next turn does not start under the checks below.
        {
            const PH = await import('/src/core/PassHold.js');
            const D = await import('/src/core/Director.js');
            window.__mvLand = '';
            const iv = setInterval(() => {
                const c = document.getElementById('pass-callout');
                if (!window.__mvLand && c && c.classList.contains('up') && /coins/i.test(c.innerText)) window.__mvLand = c.innerText.replace(/\s+/g, ' ').slice(0, 60);
                if (window.__mvLand && !PH.active()) { D.reset(); clearInterval(iv); }
            }, 40);
            setTimeout(() => clearInterval(iv), 30000);
        }
        if (steps) { MM.closeAllModals(); GC.resolveMsgModal(); requestAnimationFrame(tick); }
        return { steps, style, to, msg: (msg || '').slice(0, 60) };
    }, { type, start });
    ok(`${tag}: the move is queued with its animation style`, exp.steps !== 0 && !!exp.style, JSON.stringify(exp));
    const ms = await page.evaluate(async st => (await import('/src/engine/SetPieces.js')).travelMs(st), exp.style || 'drag');
    let w = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 45000) {
        w = await page.evaluate(() => window.__mvWatch);
        if (!w || w.done) break;
        if (w.frozen) {
            await page.waitForTimeout(120);
            await shot(page, `${map}-${label}`);
            await page.evaluate(async () => {
                const w = window.__mvWatch;
                w.heldMs = performance.now() - w.t0 - w.freezeAt;
                w.frozen = false;
                (await import('/src/engine/Renderer.js')).setGamePaused(false);
            });
        }
        await page.waitForTimeout(30);
    }
    const s = await stats(page);
    ok(`${tag}: the set piece ran (${exp.style})`, !!w && w.seen && (s.runs[exp.style] || 0) > (before.runs[exp.style] || 0), JSON.stringify({ runs: s.runs, w }));
    ok(`${tag}: the camera stayed on FOLLOW`, !!w && w.cams.length === 1 && w.cams[0] === 'FOLLOW', JSON.stringify(w && w.cams));
    const r = w && w.r || {};
    ok(`${tag}: the token ended on exactly the right space`, r.pos === exp.to && r.off < 0.05 && Math.abs(r.scale - 1) < 0.01, JSON.stringify({ ...r, want: exp.to, timedOut: !!(w && w.timedOut), flights: w && w.lastFlights, t: w && w.lastT }));
    // The coin space it lands on resolves: since Dec 24 a coin space plays out
    // on the board (the amount over the token, no card), so either counts.
    const card = await page.waitForFunction(() => {
        const m = document.getElementById('msg-modal');
        if (m && m.offsetParent && /coin/i.test(m.innerText)) return m.innerText.replace(/\s+/g, ' ').slice(0, 60);
        return window.__mvLand || false;
    }, null, { timeout: 12000, polling: 100 }).then(h => h.jsonValue()).catch(() => '');
    ok(`${tag}: the space it landed on resolves (its card or its amount comes up)`, !!card, card);
    // A coin space's moment ends the turn by itself now: stop the clock there,
    // so the next player's turn does not start under the next check.
    await page.waitForFunction(async () => !(await import('/src/core/PassHold.js')).active(), null, { timeout: 8000, polling: 100 }).catch(() => {});
    await page.evaluate(async () => (await import('/src/core/Director.js')).reset());
    await page.waitForTimeout(900);
    const after = await stats(page);
    ok(`${tag}: camera FOLLOW and nothing left in the scene`, after.cam === 'FOLLOW' && after.onBoard === 0 && after.props === 0 && after.flights === 0, JSON.stringify(after));
    await reset(page);
    return w && w.ms || 0;
}

async function boost(page, map, start) {
    const tag = `${map}/boost`;
    const before = await stats(page);
    // Freeze the game clock a quarter-second into the burst for the picture.
    await page.evaluate(async (n0) => {
        const SP = await import('/src/engine/SetPieces.js');
        const R = await import('/src/engine/Renderer.js');
        const w = window.__mvBoost = { seen: false, frozen: false, onBoard: 0, others: null };
        const { state } = await import('/src/core/GameState.js');
        const t = performance.now();
        const tick = () => {
            const st = SP.movingStats();
            if (!w.seen && (st.runs.boost || 0) > n0) w.seen = performance.now();
            // The burst's pieces can come in a frame after the run is counted.
            if (w.seen) w.onBoard = Math.max(w.onBoard, st.onBoard);
            // What else is moving the token while the burst runs (it lets go
            // of the token, and drops its afterimages, if anything does).
            if (w.seen && w.others === null) {
                const m = state.players[0].mesh;
                w.others = R.getActiveAnims().filter(a => a.obj === m || a.obj === (m && m.position)).map(a => Object.keys(a).filter(k => typeof a[k] !== 'object').join(',') + ' dur=' + a.dur);
            }
            if (w.seen && performance.now() - w.seen > 250) { w.frozen = true; R.setGamePaused(true); return; }
            // Long enough to outlast the landing's own set-up (it waits up to 8 s
            // for the camera to settle on City before the space resolves).
            if (performance.now() - t < 30000) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }, before.runs.boost || 0);
    await land(page, 0, 'boost', start);
    const t0 = Date.now();
    let s = null, seen = false;
    while (Date.now() - t0 < 8000) {
        const b = await page.evaluate(() => window.__mvBoost);
        if (b.frozen) { seen = b.onBoard > 0; break; }
        await page.waitForTimeout(40);
    }
    await page.waitForTimeout(120);
    await shot(page, `${map}-boost`);
    await page.evaluate(async () => (await import('/src/engine/Renderer.js')).setGamePaused(false));
    s = await stats(page);
    ok(`${tag}: the speed burst ran, on the board`, seen, JSON.stringify({ ...s, others: (await page.evaluate(() => window.__mvBoost.others)) }));
    ok(`${tag}: the result card comes up`, await cardUp(page));
    await page.waitForTimeout(700);
    const r = await restCheck(page, 0, start);
    const flags = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.rollAgainPending);
    ok(`${tag}: the token is back on its own space, the re-roll is armed`, r.pos === start && r.off < 0.05 && flags, JSON.stringify(r));
    const after = await stats(page);
    ok(`${tag}: camera FOLLOW and nothing left in the scene`, after.cam === 'FOLLOW' && after.onBoard === 0 && after.flights === 0, JSON.stringify(after));
    await reset(page);
}

// A bot's turn through a forced move still ends and hands on.
async function botTurn(page, map, type, start) {
    const tag = `${map}/bot ${type}`;
    const before = await stats(page);
    await land(page, 1, type, start);
    // The bot reads its own card; set the landing quiet once the move is queued.
    let exp = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
        const q = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.pendingForcedMove);
        if (q) { exp = await expectAndClear(page, 1); break; }
        await page.waitForTimeout(60);
    }
    ok(`${tag}: the move is queued`, !!exp, JSON.stringify(exp));
    let done = false, s = null;
    const t1 = Date.now();
    while (Date.now() - t1 < 25000) {
        s = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            return { turns: state.totalTurns, ap: state.activePlayer, gs: state.gameState, pos: state.players[1].pos };
        });
        if (s.turns > 0 && s.ap !== 1) { done = true; break; }
        await page.waitForTimeout(150);
    }
    const st = await stats(page);
    ok(`${tag}: the set piece ran and the turn handed on`, done && (st.runs[exp && exp.style] || 0) > (before.runs[exp && exp.style] || 0), JSON.stringify({ s, runs: st.runs }));
    ok(`${tag}: the bot ended on the right space`, exp && s.pos === exp.to, JSON.stringify({ pos: s && s.pos, want: exp && exp.to }));
}

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });

    // ── Hundred Block Dash: every moving space lives here ───────────────────
    ok('hbd: a match reaches the first roll', await boot(page, 'hundred_block_dash'));
    const H = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        state.gateOpen = true;          // the Rift is its own scene; keep it out of the way
        state.totalTurns = 0;
        return { gate: state.hbd.gatePos, fin: state.hbd.finish };
    });
    // Starts and ends kept off the Rift and the Crown.
    const pick = (s, steps) => { let x = s; while ([x, x + steps].some(v => v === H.gate || v <= 0 || v >= H.fin)) x++; return x; };
    await safe('boost hbd', () => boost(page, 'hbd', pick(5, 0)));
    const tLaunch = await safe('forced hbd launch', () => forced(page, 'hbd', 'cfwd', pick(8, 10), 'launch'));
    await safe('forced hbd shortcut', () => forced(page, 'hbd', 'shortcut', pick(4, 8), 'shortcut'));
    await safe('forced hbd pulledback', () => forced(page, 'hbd', 'cbwd', pick(34, -10), 'pulledback'));
    await safe('forced hbd anchor', () => forced(page, 'hbd', 'anchor_trap', pick(27, -5), 'anchor'));
    // Reduce Motion: the same move, shorter and calmer, same landing.
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', true));
    const tCalm = await safe('forced hbd calm', () => forced(page, 'hbd', 'cfwd', pick(12, 10), 'launch-calm'));
    ok('hbd: Reduce Motion plays a shorter launch', tCalm > 0 && tCalm < tLaunch, `${tCalm} ms vs ${tLaunch} ms (measured, software renderer)`);
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', false));
    // A joined phone: the replay flies the other seat's token and lands it on
    // its seat, and gives nothing back but the camera.
    const rep = await page.evaluate(async (to) => {
        const Fx = await import('/src/engine/Fx.js');
        const SP = await import('/src/engine/SetPieces.js');
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        const p = state.players[1];
        const from = p.pos;
        Fx.replay('forcedTravel', { seat: 1, to, path: [from, to], style: 'launch' });
        const mid = SP.movingStats().flights;
        // Game time, not wall time: a software renderer may run the clock slow.
        for (let i = 0; i < 100 && SP.movingStats().flights; i++) await new Promise(r => setTimeout(r, 80));
        const off = p.mesh.position.distanceTo(R.tokenRestPos(p, to).pos);
        R.placeToken(p);
        return { mid, off: +off.toFixed(3), cam: state.cameraState, posUnchanged: p.pos === from, ...SP.movingStats() };
    }, pick(20, 0));
    ok('hbd: a replayed launch lands the token on its seat and leaves nothing', rep.mid === 1 && rep.off < 0.05 && rep.cam === 'FOLLOW' && rep.onBoard === 0 && rep.flights === 0 && rep.posUnchanged, JSON.stringify(rep));
    await safe('botTurn hbd', () => botTurn(page, 'hbd', 'cfwd', pick(40, 10)));

    // ── City Circuit: Boost, and the Anchor (an item sets it) ───────────────
    ok('city: a match reaches the first roll', await boot(page, 'city_circuit'));
    const ring = await page.evaluate(async () => {
        const ActiveMap = await import('/src/config/ActiveMap.js');
        const { state } = await import('/src/core/GameState.js');
        state.totalTurns = 0;
        const g = ActiveMap.gateNode();
        return ActiveMap.ordered().filter(n => n !== g && n !== 'r1');
    });
    await safe('boost city', () => boost(page, 'city', ring[4]));
    await safe('forced city', () => forced(page, 'city', 'anchor_trap', ring[14], 'anchor'));
    // Launch is not in City's pools, but the graph walk still has to hold if
    // anything ever puts one there.
    await safe('forced city', () => forced(page, 'city', 'cfwd', ring[2], 'launch'));
    await safe('botTurn city', () => botTurn(page, 'city', 'anchor_trap', ring[20]));

    // Star Territory is archived (MapRegistry: shelved for v1, not selectable),
    // so it is not booted here; its Boost and Anchor run the same code.

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    if (consoleErrors.length) console.log('console errors: ' + consoleErrors.slice(0, 5).join(' | '));
    console.log(`MOVESPACES ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
