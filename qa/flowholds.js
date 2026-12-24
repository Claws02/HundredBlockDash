// ============================================================
// FLOWHOLDS — Caleb, Dec 21: "if a player taps the screen that's when the
//   thing will move to the next one" and "when I got the district hq my
//   character kept moving but the camera was not following. Any action that
//   happens during a move needs to have the character stay at that action
//   until it is done ... it should all flow together."
//
//   a. The map tour (City Circuit, Tidal Isles): a stop is still up after 8 s
//      with no tap, the tap hint is on it, a tap moves on exactly one stop,
//      SKIP ends it and the first turn starts.
//   b. Walking past a City HQ (first visit: the crane), a Tidal Isles landmark
//      and Lantern Rock with steps left: the token stays on that space for
//      >= 1.5 s while the payout plays and the callout shows the amount; the
//      camera is FOLLOW (or the hold's own CINEMATIC crane) and its target is
//      near the token, with the token in the shot, at every 100 ms sample of
//      the whole walk; then the walk goes on and lands where it should.
//   c. The same camera check over a whole bot walk past a City shop, which
//      the bot stops at while what it bought is shown.
//   d. No page errors.
// usage: node qa/flowholds.js     (writes qa/shot-flowholds-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-flowholds-${name}.png`) });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// How far the camera's aim may be from the token. The follow camera looks
// 7 units ahead of the token (its ray meets the ground ~8.5 units ahead), plus
// a few units of lag mid-hop while it turns a corner; the HQ crane looks down
// onto the token (~10). A camera left behind at an HQ while the token walks on
// is 25-40 units off (measured before the fix); the token must also be in
// the shot at every sample.
const AIM_MAX = 18;

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });

    const boot = async () => {
        await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
        await page.addScriptTag({ content: AGENT });
        await page.evaluate(() => window.__QA.bind());
    };
    const cap = () => page.evaluate(async () => {
        const el = document.getElementById('map-tour');
        if (!el || getComputedStyle(el).display === 'none') return null;
        const pr = (await import('/src/engine/MapTour.js')).progress();
        const h = el.querySelector('.mt-hint');
        return { title: el.querySelector('.mt-title').textContent, hint: h ? h.textContent : '', pulse: !!h && h.classList.contains('mt-pulse'),
                 out: el.querySelector('.mt-cap').classList.contains('mt-out'), i: pr ? pr.i : -1, tapOnly: pr ? pr.tapOnly : false, up: pr ? pr.up : 0,
                 bar: !!el.querySelector('.mt-bar') };
    }).catch(() => null);
    const waitFor = async (fn, ms, every = 120) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(every); } return null; };

    // ── a. The tour, then the first turn ────────────────────────────────────
    const tourAndStart = async (map, tag) => {
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        await boot();
        await page.evaluate((m) => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, players: 2, rounds: 6, keepTour: true }), map);
        const first = await waitFor(async () => { const c = await cap(); return c && !c.out ? c : null; }, 60000);
        ok(`a ${tag}: the match opens with the map tour`, !!first, first && first.title);
        if (first) {
            // No tap for 8 s: the same stop is still up.
            let moved = false, cur = first;
            const t0 = Date.now();
            while (Date.now() - t0 < 8000) {
                const c = await cap();
                if (!c || c.out || c.i !== first.i) { moved = true; break; }
                cur = c;
                await sleep(250);
            }
            ok(`a ${tag}: a stop stays up >= 8 s with no tap`, !moved && cur.tapOnly, JSON.stringify({ moved, i: cur.i, up: cur.up, tapOnly: cur.tapOnly }));
            ok(`a ${tag}: the tap hint is on the caption, pulsing, and there is no timer bar`, /tap for the next stop/i.test(cur.hint) && cur.pulse && !cur.bar, JSON.stringify({ hint: cur.hint, pulse: cur.pulse, bar: cur.bar }));
            if (tag === 'City') await shot(page, 'tour-hint');
            // A tap moves on exactly one stop, and it stays there.
            await page.touchscreen.tap(195, 330);
            const after = await waitFor(async () => { const c = await cap(); return c && !c.out && c.i !== cur.i ? c : null; }, 20000, 80);
            await sleep(2500);
            const still = await cap();
            ok(`a ${tag}: a tap moves on exactly one stop (and no further on its own)`, !!after && after.i === cur.i + 1 && !!still && still.i === cur.i + 1,
                `${cur.i} -> ${after && after.i} -> ${still && still.i}`);
            await page.tap('#btn-map-tour-skip').catch(() => {});
            const gone = await waitFor(async () => (await cap()) ? null : true, 8000);
            ok(`a ${tag}: SKIP ends the tour`, !!gone);
        }
        // To P1's first roll.
        let st = '';
        for (let i = 0; i < 240; i++) {
            st = await page.evaluate(async () => {
                (await import('/src/engine/Renderer.js')).skipFlyover();
                for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-map-tour-skip', 'btn-hbd-story-begin']) { const x = document.getElementById(id); if (x && x.offsetParent) x.click(); }
                const m = document.querySelector('#modal-overlay button'); if (m && m.offsetParent) m.click();
                const { state } = await import('/src/core/GameState.js');
                if (state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot) return 'READY';
                if (state.gameState !== 'PRE_ROLL' && state.gameState !== 'INIT') window.__QA.step();
                return state.gameState;
            }).catch(() => '');
            if (st === 'READY') break;
            await sleep(500);
        }
        await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
        ok(`a ${tag}: after SKIP the match reaches P1's first roll`, st === 'READY', st);
        return st === 'READY';
    };

    // ── The walk sampler ─────────────────────────────────────────────────────
    // Put `seat` on `from` (camera snapped onto it), walk `n` steps with the
    // real move code, and sample every 100 ms: where the token is, how far it
    // is from `hold`'s space, the camera's mode, how far its aim (its forward
    // ray where it meets the ground) is from the token, and whether the token
    // is in the shot.
    const startWalk = (seat, from, n, hold, plain) => page.evaluate(async ({ seat, from, n, hold, plain }) => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        const R = await import('/src/engine/Renderer.js');
        const PH = await import('/src/core/PassHold.js');
        const PC = await import('/src/ui/PassCallout.js');
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        for (const id of plain) if (state.board[id]) state.board[id].type = 'coin';
        state.allyOnMap = null;
        // Nobody else holds a buddy (no steal on the way).
        state.players.forEach((q, k) => { if (k !== seat) q.allies = []; });
        state.activePlayer = seat;
        const p = state.players[seat];
        p.pos = from; R.placeToken(p, from);
        state.cameraState = 'FOLLOW';
        R.resetCameraSmoothing(); R.snapCameraToActive();
        await new Promise(r => setTimeout(r, 600));
        const cam = R.getCamera();
        const rest = hold ? R.tokenRestPos(p, hold).pos : null;
        const fwd = new THREE.Vector3(), ndc = new THREE.Vector3();
        const S = { samples: [], t0: performance.now(), done: false };
        window.__fh = S;
        const sample = () => {
            const m = p.mesh.position;
            cam.updateMatrixWorld();
            cam.getWorldDirection(fwd);
            let aim = 999;
            if (fwd.y < -0.05) {
                const k = -cam.position.y / fwd.y;
                aim = Math.hypot(cam.position.x + fwd.x * k - m.x, cam.position.z + fwd.z * k - m.z);
            }
            ndc.copy(m).project(cam);
            const co = document.getElementById('pass-callout');
            S.samples.push({ t: Math.round(performance.now() - S.t0), pos: p.pos, gs: state.gameState, cs: state.cameraState, mx: +m.x.toFixed(2), mz: +m.z.toFixed(2),
                dHold: rest ? +Math.hypot(m.x - rest.x, m.z - rest.z).toFixed(2) : null, aim: +aim.toFixed(1),
                nx: +ndc.x.toFixed(2), ny: +ndc.y.toFixed(2), nz: +ndc.z.toFixed(3), held: PH.active(), callout: PC.isUp(),
                text: co && PC.isUp() ? co.textContent : '' });
        };
        S.iv = setInterval(sample, 100);
        state.gameState = 'MOVING';
        if (GC.moveThroughGraph) GC.moveThroughGraph(p, n);
        return true;
    }, { seat, from, n, hold, plain });
    const stopWalk = () => page.evaluate(async () => {
        const S = window.__fh; clearInterval(S.iv);
        // A coin space the walk ends on ends the turn by itself since Dec 24:
        // stop the clock so the next turn does not start under the next walk.
        (await import('/src/core/Director.js')).reset();
        // The walk's own hold, not the landing's: a coin space the walk ends on
        // now holds the token too (kind 'land', quick landings, Dec 24).
        const PH = await import('/src/core/PassHold.js');
        const h = PH.recentHolds().filter(x => x.kind !== 'land' && x.start >= S.t0).shift() || null;
        // The hold's own start and end, on the samples' clock.
        S.samples.hold = h && h.end ? { start: Math.round(h.start - S.t0), end: Math.round(h.end - S.t0), kind: h.kind } : null;
        return { samples: S.samples, hold: S.samples.hold };
    });
    const walkState = () => page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const PH = await import('/src/core/PassHold.js');
        const p = state.players[state.activePlayer];
        const last = PH.lastHold();
        return { pos: p.pos, gs: state.gameState, held: PH.active(), landHold: PH.active() && !!last && last.kind === 'land',
                 n: window.__fh ? window.__fh.samples.length : 0 };
    });
    const waitFork = async () => waitFor(() => page.evaluate(() => { const l = document.getElementById('junction-layer'); return !!l && l.style.display !== 'none' && !!document.querySelector('#junction-arrows .j-arrow'); }), 15000, 150);

    // Check one walk's samples. `hold`: the space it must stand on.
    const judge = (tag, samples, hold, land, ht) => {
        // The hold's own clock (PassHold.lastHold), and every sample inside it
        // must have the token standing on the space. (Sampling alone was too
        // sparse on CI's software GL to time a 2 s hold.)
        const inside = ht ? samples.filter(s => s.t >= ht.start && s.t <= ht.end) : [];
        const away = inside.filter(s => !(s.pos === hold && s.dHold !== null && s.dHold < 1.5));
        const dur = ht ? ht.end - ht.start : 0;
        ok(`${tag}: the token stays on the space >= 1.5 s while the payout plays`, dur >= 1500 && inside.length > 0 && away.length === 0,
            `${(dur / 1000).toFixed(2)} s, ${inside.length} samples inside, ${away.length} off the space ${JSON.stringify(away.slice(0, 2))}`);
        const shown = samples.filter(s => s.held && s.callout);
        ok(`${tag}: the callout names it and shows the amount`, shown.length > 0 && /[+−]\d+ coins|bought|looked/.test(shown[0].text), shown.length ? shown[0].text : 'never shown');
        // The camera, over the whole walk. A fork has its own shot (the roads,
        // not the token), and after the choice the camera comes back down onto
        // the token while it stands still; those samples are the fork's, not
        // the walk's. Once the token moves again, it is checked.
        let forkAt = null;
        const forkShot = s => {
            if (s.cs === 'JUNCTION') { forkAt = { x: s.mx, z: s.mz }; return true; }
            if (forkAt && Math.hypot(s.mx - forkAt.x, s.mz - forkAt.z) < 0.3) return true;
            forkAt = null;
            return false;
        };
        const bad = samples.filter(s => {
            if (forkShot(s)) return false;
            const modeOk = s.cs === 'FOLLOW' || (s.cs === 'CINEMATIC' && s.held);
            const inShot = Math.abs(s.nx) <= 1 && Math.abs(s.ny) <= 1 && s.nz < 1;
            return !modeOk || s.aim > AIM_MAX || !inShot;
        });
        forkAt = null;
        const worst = samples.reduce((a, s) => forkShot(s) ? a : Math.max(a, s.aim), 0);
        ok(`${tag}: the camera follows the token at every 100 ms sample (FOLLOW or the hold's crane, aim <= ${AIM_MAX}, token in shot)`,
            bad.length === 0 && samples.length > 10, `${samples.length} samples, worst aim ${worst}, bad: ${JSON.stringify(bad.slice(0, 4))}`);
        const last = samples[samples.length - 1];
        const after = samples.findIndex(s => s.pos !== hold && samples.indexOf(s) > samples.findIndex(x => x.pos === hold));
        ok(`${tag}: then the walk goes on and lands where it should`, !!last && last.pos === land && after > 0, `${last && last.pos} (want ${land})`);
    };

    // Run one walk to its landing, picturing the hold mid-payout.
    const walkPast = async (tag, seat, from, n, hold, land, plain, pic, onFork) => {
        await startWalk(seat, from, n, hold, plain);
        let pictured = false, forked = false;
        const t0 = Date.now();
        while (Date.now() - t0 < 40000) {
            const w = await walkState();
            if (w.held && !pictured && pic) { await sleep(700); await shot(page, pic); pictured = true; }
            if (onFork && !forked && await page.evaluate(() => { const l = document.getElementById('junction-layer'); return !!l && l.style.display !== 'none'; })) {
                forked = true; await sleep(600); await onFork();
            }
            if (w.pos === land && ((w.gs !== 'MOVING' && !w.held) || w.landHold)) break;
            await sleep(150);
        }
        await sleep(400);
        const { samples, hold: ht } = await stopWalk();
        judge(tag, samples, hold, land, ht);
        return samples;
    };

    // ── b/c. City Circuit ───────────────────────────────────────────────────
    if (await tourAndStart('city_circuit', 'City')) {
        // An HQ with two plain spaces before it and one after: walk 3 from two back.
        const route = await page.evaluate(async () => {
            const A = await import('/src/config/ActiveMap.js');
            const { state } = await import('/src/core/GameState.js');
            const G = A.graph();
            const prev = {};
            for (const [id, nd] of Object.entries(G)) for (const t of nd.next || []) (prev[t] = prev[t] || []).push(id);
            const plain = id => G[id] && !A.isJunction(id) && (prev[id] || []).length === 1;
            // Two plain spaces before it; after it either a plain space (the
            // landing) or a fork (the probe picks the first open road, whose
            // first space is the landing).
            const find = (want) => {
                for (const [id, nd] of Object.entries(G)) {
                    if (!want(id)) continue;
                    const a = (prev[id] || [])[0], b = a && (prev[a] || [])[0], c = nd.next && nd.next[0];
                    if (!(plain(id) && a && plain(a) && b && !A.isJunction(b) && c)) continue;
                    if (!A.isJunction(c)) return { from: b, mid: a, hold: id, land: c };
                    const opt = (A.branches()[c] || []).find(o => o.nodeId !== A.gateNode() && G[o.nodeId] && !A.isJunction(o.nodeId));
                    if (opt) return { from: b, mid: a, hold: id, land: opt.nodeId, fork: true };
                }
                return null;
            };
            return {
                hq: find(id => state.board[id]?.type === 'hq' && !!A.regionOf(id) && A.regionOf(id) !== 'ind'),
                shop: find(id => state.board[id]?.type === 'shop'),
            };
        });
        ok('b City: found an HQ and a shop to walk past', !!route.hq && !!route.shop, JSON.stringify(route));
        if (route.hq) {
            const s = await walkPast('b City HQ (first visit, crane)', 0, route.hq.from, 3, route.hq.hold, route.hq.land, [route.hq.mid, route.hq.land], 'hq-hold',
                route.hq.fork ? async () => { await page.evaluate(n => document.querySelector(`#junction-arrows [data-node="${n}"]`)?.click(), route.hq.land); await sleep(250); await page.evaluate(() => { const g = document.getElementById('btn-junction-go'); if (g && !g.hidden) g.click(); }); } : null);
            ok('b City HQ: the crane shot plays during the hold', s.some(x => x.held && x.cs === 'CINEMATIC'), [...new Set(s.map(x => x.cs))].join(','));
        }
        if (route.shop) {
            // The bot always stops (and can afford something).
            await page.evaluate(async (sh) => {
                const { state } = await import('/src/core/GameState.js');
                const b = state.players[1]; b.coins = 60; b.inv = [];
                window.__fhRand = Math.random; Math.random = () => 0.01;
            }, route.shop);
            await walkPast('c City bot shop', 1, route.shop.from, 3, route.shop.hold, route.shop.land, [route.shop.mid, route.shop.land], 'shop-hold');
            await page.evaluate(() => { if (window.__fhRand) Math.random = window.__fhRand; });
            await page.evaluate(async () => (await import('/src/core/Director.js')).pause());
        }
    }

    // ── b. Tidal Isles: a landmark, then Lantern Rock and the boat ────────────
    if (await tourAndStart('tidal_isles', 'Isles')) {
        // A rival's landmark that P1 can't afford to buy out (Dec 23 rules: buying
        // brings up a card), so walking past it pays the toll with the token held.
        await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            const R = await import('/src/engine/Renderer.js');
            state.landmarks.palm_5 = 1; state.landmarkPrice.palm_5 = 10; R.landmarkFlag('palm_5', 1, false);
            state.players[0].coins = 6;
        });
        await walkPast('b Isles landmark', 0, 'palm_3', 3, 'palm_5', 'br_a_0', ['palm_4', 'br_a_0'], 'landmark-hold');
        const coins0 = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.players[0].coins);
        await walkPast('b Isles Lantern Rock', 0, 'sb_palm_1', 3, 'rock', 'reef_3', ['sb_palm_2', 'palm_3', 'reef_3', 'wreck_3', 'peak_3'], 'lantern-hold',
            async () => { await page.evaluate(() => document.querySelector('#junction-arrows [data-node="reef_3"]')?.click()); await sleep(250); await page.evaluate(() => { const g = document.getElementById('btn-junction-go'); if (g && !g.hidden) g.click(); }); });
        const coins1 = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.players[0].coins);
        ok('b Isles Lantern Rock: passing it still pays', coins1 >= coins0 + 10, `${coins0} -> ${coins1}`);

        // ── e. High tide washes the OTHER player back: the camera goes with them ──
        await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            const GC = await import('/src/core/GameController.js');
            const R = await import('/src/engine/Renderer.js');
            (await import('/src/ui/ModalManager.js')).closeAllModals();
            const b = state.players[1];
            b.pos = 'sb_reef_1'; R.placeToken(b, 'sb_reef_1');
            state.currentRound = 3; state.tideShown = 2; state.activePlayer = 0;   // a high tide (round 4)
            state.allyOnMap = null; state.pendingBuddyDeparture = null;   // no buddy report in the way
            state.cameraState = 'FOLLOW'; R.snapCameraToActive();
            const cam = R.getCamera(), fwd = new THREE.Vector3(), ndc = new THREE.Vector3();
            const S = { samples: [], t0: performance.now() };
            window.__fw = S;
            S.iv = setInterval(() => {
                const m = b.mesh.position;
                cam.updateMatrixWorld(); cam.getWorldDirection(fwd);
                let aim = 999;
                if (fwd.y < -0.05) { const k = -cam.position.y / fwd.y; aim = Math.hypot(cam.position.x + fwd.x * k - m.x, cam.position.z + fwd.z * k - m.z); }
                ndc.copy(m).project(cam);
                S.samples.push({ t: Math.round(performance.now() - S.t0), mx: +m.x.toFixed(2), mz: +m.z.toFixed(2), follow: R.followSeat(), cs: state.cameraState,
                                 gs: state.gameState, aim: +aim.toFixed(1), nx: +ndc.x.toFixed(2), ny: +ndc.y.toFixed(2), pos: b.pos });
            }, 100);
            state.gameState = 'PRE_ROLL';
            GC.startPreRoll();
        });
        let pictured = false;
        { const t0 = Date.now(); while (Date.now() - t0 < 30000) {
            const w = await page.evaluate(() => { const S = window.__fw.samples; const a = S[0], z = S[S.length - 1]; return { moving: !!a && !!z && Math.hypot(z.mx - a.mx, z.mz - a.mz) > 1.5, gs: z && z.gs, follow: z && z.follow }; });
            if (w.moving && !pictured) { await shot(page, 'tide-drag'); pictured = true; }
            if (w.gs === 'PRE_ROLL' && w.follow === null && pictured) break;
            await sleep(200);
        } }
        const fw = await page.evaluate(() => { clearInterval(window.__fw.iv); return window.__fw.samples; });
        const a0 = fw[0], zN = fw[fw.length - 1];
        const moving = fw.filter((s, k) => k > 0 && Math.hypot(s.mx - fw[k - 1].mx, s.mz - fw[k - 1].mz) > 0.05);
        const off = moving.filter(s => s.follow !== 1 || s.aim > AIM_MAX || Math.abs(s.nx) > 1 || Math.abs(s.ny) > 1);
        ok('e high tide: the player out on the sandbar is washed back to the island', !!zN && zN.pos !== 'sb_reef_1' && !/^sb_/.test(zN.pos), `${a0 && a0.pos} -> ${zN && zN.pos}`);
        ok('e the camera follows THEM for the whole drag (aim near their token, token in shot)', moving.length >= 3 && off.length === 0,
            `${moving.length} moving samples, off: ${JSON.stringify(off.slice(0, 3))}`);
        ok('e then the camera goes back to the player whose turn it is', !!zN && zN.follow === null && zN.gs === 'PRE_ROLL', JSON.stringify(zN));
    }

    ok('d no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`FLOWHOLDS ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
