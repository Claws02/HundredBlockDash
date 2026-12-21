// ============================================================
// PACEPASS — the Dec 21 pacing pass. Caleb: "the beginning showing off the map
//   screen is too fast for people to actually read ... I never really know
//   where the buddy is ... the game currently feels very rushed."
//   (qa/pacing.js is the older turn-ORDER probe; this one is about holds.)
//
//   a. The map tour (City Circuit, Tidal Isles): each caption holds >= 3.5 s
//      unless tapped, a tap moves on exactly one stop, SKIP ends it, there is a
//      buddy stop, and the last stop says how you win.
//   b. The buddy chip: which buddy, where, and the right number of spaces from
//      the player whose turn it is; it follows the turn, hides with no buddy,
//      and stacks under the round pill / tide chip without overlapping. The
//      beacon over the buddy is on screen in the follow view and the map view.
//   c. A new buddy: the camera holds on them under a banner naming them and
//      where they are, for >= 2.5 s, before the buddy report card.
//   d. A few bot turns run clean, and every bot result card holds >= 2.5 s.
// usage: node qa/pacepass.js     (writes qa/shot-pacepass-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-pacepass-${name}.png`) });

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
        try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {}
    });
    const boot = async () => {
        await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
        await page.addScriptTag({ content: AGENT });
        await page.evaluate(() => window.__QA.bind());
    };
    const cap = () => page.evaluate(async () => {
        const el = document.getElementById('map-tour');
        if (!el || getComputedStyle(el).display === 'none') return null;
        const MT = await import('/src/engine/MapTour.js');
        const pr = MT.progress();
        return { title: el.querySelector('.mt-title').textContent, line: el.querySelector('.mt-line').textContent,
                 hint: (el.querySelector('.mt-hint') || {}).textContent || '',
                 out: el.querySelector('.mt-cap').classList.contains('mt-out'), i: pr ? pr.i : -1, n: pr ? pr.n : 0, hold: pr ? pr.hold : 0 };
    }).catch(() => null);
    const waitFor = async (fn, ms, every = 120) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await page.waitForTimeout(every); } return null; };
    const gs = () => page.evaluate(() => window.__QA.snapshot().gameState).catch(() => '');

    // ── a. The tour ─────────────────────────────────────────────────────────
    const tour = async (map, tag, picStop) => {
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        await boot();
        await page.evaluate((m) => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, players: 2, keepTour: true }), map);
        const first = await waitFor(async () => { const c = await cap(); return c && !c.out ? c : null; }, 60000);
        ok(`a ${tag}: the match opens with the map tour`, !!first, first && first.title);
        if (!first) return;
        // Every stop and its caption, as the tour will show them.
        const plan = await page.evaluate(async () => {
            const MT = await import('/src/engine/MapTour.js');
            return MT.buildStops().map(s => ({ kind: s[0], ...MT.captionFor(s) }));
        });
        // Two stops left to run out on their own: how long is each caption up?
        const natural = [];
        let cur = first, since = Date.now();
        while (natural.length < 2) {
            const c = await cap();
            if (!c) break;
            if (c.out || c.i !== cur.i) {
                natural.push({ title: cur.title, wall: +((Date.now() - since) / 1000).toFixed(2), hold: cur.hold });
                const nx = await waitFor(async () => { const d = await cap(); return d ? (!d.out ? d : null) : 'gone'; }, 30000, 60);
                if (!nx || nx === 'gone') break;
                cur = nx; since = Date.now();
            }
            await page.waitForTimeout(60);
        }
        ok(`a ${tag}: each caption stays up >= 3.5 s when nobody taps`, natural.length === 2 && natural.every(s => s.wall >= 3.5 && s.hold >= 3.5),
            JSON.stringify(natural));
        ok(`a ${tag}: the caption tells you to tap for the next stop`, /tap/i.test(cur.hint), cur.hint);
        // A tap (not on SKIP) moves on exactly one stop.
        await page.waitForTimeout(700);
        const before = await cap();
        await page.touchscreen.tap(195, 330);
        const after = await waitFor(async () => { const c = await cap(); return c && !c.out && c.i !== before.i ? c : null; }, 20000, 60);
        ok(`a ${tag}: a tap moves on exactly one stop`, !!after && after.i === before.i + 1, `${before && before.i} -> ${after && after.i}`);
        // The buddy stop and the way to win.
        const buddy = plan.find(s => s.kind === 'buddy');
        ok(`a ${tag}: there is a buddy stop that says how buddies work`, !!buddy && /buddy|buddies/i.test(buddy.title + buddy.line) && /reach/i.test(buddy.line), buddy && `${buddy.title}: ${buddy.line}`);
        const last = plan[plan.length - 1];
        ok(`a ${tag}: the last stop explains how you win`, /win/i.test(last.title + ' ' + last.line) && /most (coins|Stars)/.test(last.line), `${last.title}: ${last.line}`);
        ok(`a ${tag}: every caption says something in plain words`, plan.every(s => s.line.split(/\s+/).length >= 6), JSON.stringify(plan.map(s => s.line)));
        if (map === 'tidal_isles') ok(`a ${tag}: the tide has its stop`, plan.some(s => s.kind === 'tide'), plan.map(s => s.kind).join(','));
        // Tap on to the stop to picture, then picture it once the caption is up.
        if (picStop) {
            for (let k = 0; k < 14; k++) {
                const c = await cap();
                if (!c) break;
                if (!c.out && picStop.test(c.title)) { await page.waitForTimeout(900); await shot(page, `tour-${tag}`); break; }
                if (!c.out) { await page.waitForTimeout(400); await page.touchscreen.tap(195, 330); }
                await waitFor(async () => { const d = await cap(); return !d || (!d.out && d.i !== c.i) ? true : null; }, 20000, 60);
            }
        }
        // SKIP ends it and the match goes on.
        if (await cap()) await page.tap('#btn-map-tour-skip').catch(() => {});
        const gone = await waitFor(async () => (await cap()) ? null : true, 8000);
        ok(`a ${tag}: SKIP ends the tour`, !!gone);
        const st = await waitFor(async () => { const s = await gs(); return ['PRE_ROLL', 'ROLLING', 'MOVING'].includes(s) ? s : null; }, 30000, 300);
        ok(`a ${tag}: and the first turn starts`, !!st, st || await gs());
    };

    // ── b. The buddy chip and the beacon ────────────────────────────────────
    const chipRead = () => page.evaluate(async () => {
        const el = document.getElementById('buddy-chip');
        const vis = !!el && getComputedStyle(el).display !== 'none' && el.offsetParent !== null;
        const r = el ? el.getBoundingClientRect() : null;
        const box = id => { const e = document.getElementById(id); if (!e || getComputedStyle(e).display === 'none' || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return b.height ? { t: b.top, b: b.bottom, l: b.left, r: b.right } : null; };
        return { vis, text: el ? el.textContent : '', rect: r && { t: r.top, b: r.bottom, l: r.left, r: r.right },
                 others: { round: box('round-counter'), tide: box('tide-chip'), star: box('star-strip'), bounty: box('contracts-strip') } };
    });
    const overlaps = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const want = (p) => p.steps === 0 ? `${p.name} is there` : `${p.steps} space${p.steps === 1 ? '' : 's'} from ${p.name}`;
    const chipCheck = async (tag) => {
        // Put a buddy on the board (the game's own spawn) and read the chip.
        const truth = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            const GC = await import('/src/core/GameController.js');
            const R = await import('/src/engine/Renderer.js');
            const AM = await import('/src/config/ActiveMap.js');
            const { ALLIES } = await import('/src/config/GameConfig.js');
            const UI = await import('/src/ui/UIManager.js');
            (await import('/src/core/Director.js')).pause();
            state.allyOnMap = null; R.removeAllyMarker();
            GC.spawnAlly(); state.pendingAllyReveal = null;
            UI.updateUI();
            const b = state.allyOnMap;
            const at = i => ({ name: state.players[i].name, steps: GC.stepsFrom(state.players[i].pos, 999)[b.nodeId] });
            return { name: ALLIES[b.allyType].name, where: AM.regionName(AM.graph()[b.nodeId].district), active: state.activePlayer,
                     p0: at(0), p1: at(1) };
        });
        const c1 = await chipRead();
        const a0 = truth.active === 0 ? truth.p0 : truth.p1;
        ok(`b ${tag}: the chip shows the buddy, where, and spaces from the player to move`,
            c1.vis && c1.text.includes(truth.name) && c1.text.includes(truth.where) && c1.text.includes(want(a0)), `"${c1.text}" want ${truth.name} / ${truth.where} / ${want(a0)}`);
        const clash = Object.entries(c1.others).filter(([k, r]) => overlaps(c1.rect, r)).map(([k]) => k);
        ok(`b ${tag}: it does not overlap the round pill, tide/Star line or bounty chip`, c1.vis && clash.length === 0, `${clash.join(',')} ${JSON.stringify(c1)}`);
        // The turn changes hands: the count follows.
        await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            state.activePlayer = 1 - state.activePlayer;
            (await import('/src/ui/UIManager.js')).updateUI();
        });
        const c2 = await chipRead();
        const a1 = truth.active === 0 ? truth.p1 : truth.p0;
        ok(`b ${tag}: it updates when the active player changes`, c2.vis && c2.text.includes(want(a1)), `"${c2.text}" want ${want(a1)}`);
        await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            state.activePlayer = 1 - state.activePlayer;
            (await import('/src/ui/UIManager.js')).updateUI();
        });
        return truth;
    };
    const chipGone = async (tag) => {
        const r = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            const R = await import('/src/engine/Renderer.js');
            const BB = await import('/src/engine/BuddyBeacon.js');
            state.allyOnMap = null; R.removeAllyMarker();
            (await import('/src/ui/UIManager.js')).updateUI();
            return { beacon: BB.active(), buddyAttr: document.body.dataset.buddy || '' };
        });
        const c = await chipRead();
        ok(`b ${tag}: no buddy on the board: the chip and the beacon go`, !c.vis && !r.beacon && !r.buddyAttr, JSON.stringify({ chip: c.vis, ...r }));
    };
    // Is the beacon's icon on screen from the camera that is drawing now?
    const beaconInShot = () => page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const BB = await import('/src/engine/BuddyBeacon.js');
        const w = BB.iconWorld();
        if (!w) return null;
        const cam = R.getCamera(); cam.updateMatrixWorld();
        const v = w.clone().project(cam);
        return { x: +v.x.toFixed(2), y: +v.y.toFixed(2), in: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1 };
    }).catch(() => null);
    // A point on the buddy's space, `dy` up (the pillar), from the camera drawing now.
    const buddyInShot = (dy) => page.evaluate(async (dy) => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        if (!state.allyOnMap) return null;
        const cam = R.getCamera(); cam.updateMatrixWorld();
        const w = R.getPos(state.allyOnMap.nodeId).clone(); w.y += dy;
        const v = w.project(cam);
        return { x: +v.x.toFixed(2), y: +v.y.toFixed(2), in: Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1 };
    }, dy).catch(() => null);

    // City Circuit: the tour, then the chip, the beacon, the arrival, bot turns.
    await tour('city_circuit', 'City', /BUDDIES/);
    await chipCheck('City');
    // The beacon from the follow camera: a buddy a few spaces ahead of the player.
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        const AM = await import('/src/config/ActiveMap.js');
        const UI = await import('/src/ui/UIManager.js');
        const p = state.players[state.activePlayer];
        let id = p.pos;
        for (let k = 0; k < 3; k++) id = AM.graph()[id].next[0];
        state.allyOnMap = { nodeId: id, allyType: 'banker', roundsLeft: 3 };
        R.placeAllyMarker(id, 'banker');
        state.cameraState = 'FOLLOW'; R.snapCameraToActive();
        UI.updateUI();
    });
    await page.waitForTimeout(1500);
    const follow = await buddyInShot(6);
    const beaconOn = await page.evaluate(async () => (await import('/src/engine/BuddyBeacon.js')).active());
    ok('b City: the beacon over the buddy is up and in the follow view', beaconOn && !!follow && follow.in, JSON.stringify({ beaconOn, follow }));
    await shot(page, 'buddy-follow');
    await page.evaluate(async () => (await import('/src/ui/UIManager.js')).openMap());
    await page.waitForTimeout(2200);
    const mapv = await beaconInShot();
    ok('b City: and in the map view', !!mapv && mapv.in, JSON.stringify(mapv));
    await shot(page, 'buddy-map');
    await page.evaluate(() => document.getElementById('btn-close-map').click());
    await page.waitForTimeout(800);
    await chipGone('City');

    // ── c. A new buddy appears ──────────────────────────────────────────────
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        const R = await import('/src/engine/Renderer.js');
        const D = await import('/src/core/Director.js');
        const M = await import('/src/ui/ModalManager.js');
        D.reset(); M.closeAllModals();
        state.currentRound = 2;
        state.players.forEach(p => { p.allies = []; p.isBot = false; });
        state.allyOnMap = null; R.removeAllyMarker();
        GC.spawnAlly();
        window.__arrive = { t0: performance.now(), up: null, down: null, card: null, text: '' };
        const iv = setInterval(() => {
            const a = window.__arrive, now = performance.now();
            const ban = document.getElementById('buddy-arrive');
            const on = !!ban && ban.style.display === 'flex';
            if (on && a.up === null) { a.up = now; a.text = ban.textContent; }
            if (!on && a.up !== null && a.down === null) a.down = now;
            const card = document.getElementById('ally-arrival');
            if (a.card === null && card && getComputedStyle(card).display !== 'none') a.card = now;
            if (a.card !== null && a.down !== null) clearInterval(iv);
        }, 50);
        GC.startPreRoll();
    });
    const upAt = await waitFor(() => page.evaluate(() => window.__arrive.up !== null), 4000, 50);
    await page.waitForTimeout(1000);
    await shot(page, 'buddy-arrives');
    const mid = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const { ALLIES } = await import('/src/config/GameConfig.js');
        const AM = await import('/src/config/ActiveMap.js');
        const b = state.allyOnMap;
        return { name: ALLIES[b.allyType].name, where: AM.regionName(AM.graph()[b.nodeId].district), text: window.__arrive.text };
    });
    const arriveShot = await buddyInShot(1);
    ok('c a new buddy: the banner comes up at the start of the round', !!upAt);
    ok('c the banner names the buddy and where they are',
        mid.text.toUpperCase().includes(mid.name.toUpperCase()) && mid.text.includes(mid.where), `"${mid.text}"`);
    ok('c the camera is on the buddy while it is up', !!arriveShot && arriveShot.in, JSON.stringify(arriveShot));
    await waitFor(() => page.evaluate(() => window.__arrive.card !== null && window.__arrive.down !== null), 12000, 100);
    const arr = await page.evaluate(() => window.__arrive);
    const held = arr.up !== null && arr.down !== null ? (arr.down - arr.up) / 1000 : 0;
    ok('c the banner holds >= 2.5 s', held >= 2.5, `${held.toFixed(2)} s`);
    ok('c then the buddy report card comes up', arr.card !== null && arr.card >= arr.up + 2400, JSON.stringify(arr));
    await page.evaluate(() => { const b = document.getElementById('btn-ally-arrival'); if (b) b.click(); });
    const backTo = await waitFor(async () => (await gs()) === 'PRE_ROLL' ? 'PRE_ROLL' : null, 8000, 150);
    ok('c and play goes on after it', !!backTo, await gs());

    // ── d. A few bot turns ──────────────────────────────────────────────────
    await page.evaluate(async () => {
        window.__QA.setAutoAckResults(false);
        window.__QA.setMinigameFastResolve(3000);
        const { state } = await import('/src/core/GameState.js');
        // Both seats bots: every turn is a bot turn, nobody taps any card.
        state.players.forEach(p => { p.isBot = true; });
        (await import('/src/core/GameController.js')).startPreRoll();
    });
    // The card's hold is timed in the page, not by this loop: under software GL
    // one loop of step() + evaluate can take over a second, so a card first seen
    // a loop late read as held 2.5 s when the game held it 4 (run 50896247100).
    await page.evaluate(() => {
        window.__cardLog = []; let o = null;
        setInterval(() => {
            const m = document.getElementById('msg-modal');
            const up = !!m && getComputedStyle(m).display !== 'none';
            if (up && !o) o = { title: (document.getElementById('msg-title') || {}).textContent || '', at: performance.now(), bot: !!window.__botTurn };
            if (!up && o) { window.__cardLog.push({ title: o.title, bot: o.bot, held: +((performance.now() - o.at) / 1000).toFixed(2) }); o = null; }
        }, 40);
    });
    const cards = [];
    let open = null, botTurns = 0, lastActive = -1, pictured = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 360000 && cards.length < 3) {
        await page.evaluate(() => window.__QA.step()).catch(() => {});
        const s = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            const m = document.getElementById('msg-modal');
            const mv = !!m && getComputedStyle(m).display !== 'none';
            return { active: state.activePlayer, bot: !!state.players[state.activePlayer]?.isBot, mv,
                     title: (document.getElementById('msg-title') || {}).textContent || '', gs: state.gameState };
        }).catch(() => null);
        if (!s) { await page.waitForTimeout(150); continue; }
        if (s.active !== lastActive) { lastActive = s.active; if (s.bot) botTurns++; }
        await page.evaluate(b => { window.__botTurn = b; }, s.bot).catch(() => {});
        if (s.mv && s.bot && !open) open = { title: s.title, at: Date.now() };
        if (s.mv && s.bot && open && !pictured && Date.now() - open.at > 1200) { pictured = true; await shot(page, 'bot-result'); }
        if (!s.mv && open) { cards.push(open.title); open = null; }
        await page.waitForTimeout(150);
    }
    // The in-page record of every bot card that opened and closed.
    const log = (await page.evaluate(() => window.__cardLog).catch(() => [])).filter(c => c.bot);
    cards.length = 0; log.forEach(c => cards.push({ title: c.title, held: c.held }));
    ok('d bots take turns', botTurns >= 2 || cards.length >= 2, `${botTurns} bot turns, ${cards.length} cards`);
    ok('d every bot result card holds >= 2.5 s', cards.length >= 2 && cards.every(c => c.held >= 2.5), JSON.stringify(cards));

    // ── a/b on Tidal Isles ──────────────────────────────────────────────────
    await tour('tidal_isles', 'Isles', /BUDDIES/);
    await chipCheck('Isles');
    await page.waitForTimeout(600);
    await shot(page, 'isles-chip');
    await chipGone('Isles');

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`PACEPASS ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
