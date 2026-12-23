// ============================================================
// FORK LANDING — at a fork, every road says where the roll ends, and the map
// can be looked around while the choice waits. (Dec 21: the clean fork UI —
// arrows on the board, lit landings with a chip each, one line and GO.)
//   City Circuit and Tidal Isles, with real rolls into real forks:
//   a. Each road's chip over its lit landing names what the space does, the
//      line names the space once the road is previewed, and that is where the
//      token really ends up once the road is taken (two roads, two different
//      roll lengths, and a road that meets a second fork: "🔀 N more" over
//      that fork, with the possible landings marked faintly).
//   b. A ring, a glow disc and a column of light on each road's landing space,
//      in the road's colour, gone once the road is chosen.
//   c. Tidal Isles' boat fork: four arrows, each landing on its own dock; at
//      high tide the flooded sandbar has no live landing marker and no chip.
//   d. The map view during a choice: one finger drags, two fingers pinch-zoom
//      (within bounds), the road chips and the landing pins show each road,
//      BACK TO CHOOSING returns with the choice still open (nothing picks for
//      the player meanwhile; the road looked at comes back previewed, not
//      taken), and a tap on an arrow and GO then walks that road.
// Writes qa/shot-forklanding-*.png.
// usage: node forklanding.js
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-forklanding-${name}.png`) });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function boot(browser, map) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(async m => {
        const { MAP_REGISTRY } = await import('/src/config/MapRegistry.js');
        const e = MAP_REGISTRY.find(x => x.id === m); if (e) e.archived = false;
    }, map);
    await page.evaluate(m => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, rounds: 6 }), map);
    let st = '';
    for (let i = 0; i < 400; i++) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-map-tour-skip']) { const x = document.getElementById(id); if (x && x.offsetParent) x.click(); }
            const m = document.querySelector('#modal-overlay button'); if (m && m.offsetParent) m.click();
            const { state } = await import('/src/core/GameState.js');
            if (state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot) return 'READY';
            if (state.gameState !== 'PRE_ROLL' && state.gameState !== 'INIT') window.__QA.step();
            return state.gameState;
        }).catch(() => '');
        if (st === 'READY') break;
        await sleep(600);
    }
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    const sel = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.selectedMap).catch(() => '');
    // Nothing on the board to run away with a walk: no buddy out, no chest.
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.allyOnMap = null; state.tideTreasure = null; });
    return { page, errors, ready: st === 'READY' && sel === map };
}

// Give spaces a type (so a landing reads as something known), and turn every
// shop on the listed walks into a coin space (a passed shop asks a question).
const prep = (page, types, walks) => page.evaluate(async ([types, walks]) => {
    const { state } = await import('/src/core/GameState.js');
    for (const id of walks) if (state.board[id] && state.board[id].type === 'shop') state.board[id].type = 'coin';
    for (const [id, t] of Object.entries(types)) if (state.board[id]) state.board[id].type = t;
}, [types, walks]);

// The probe's own walk (deliberately simple): from the road's first space,
// take next[0] until the roll is spent or another fork comes.
const expectWalk = (page, nodeId, steps) => page.evaluate(async ([nodeId, steps]) => {
    const A = await import('/src/config/ActiveMap.js');
    const G = A.graph(); const path = [nodeId]; let cur = nodeId;
    while (path.length < steps) {
        const nxt = G[cur].next[0];
        if (A.isJunction(nxt)) return { fork: nxt, forkIn: path.length, left: steps - path.length, path };
        path.push(nxt); cur = nxt;
    }
    return { land: cur, path };
}, [nodeId, steps]);

// Stand P1 on `from` (or the space before fork `j`) and roll `steps` for real.
async function reachFork(page, j, steps, from) {
    return page.evaluate(async ([j, steps, from]) => {
        const { state } = await import('/src/core/GameState.js');
        const R = await import('/src/engine/Renderer.js');
        const A = await import('/src/config/ActiveMap.js');
        const GC = await import('/src/core/GameController.js');
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        const G = A.graph();
        if (!from) from = Object.keys(G).find(id => (G[id].next || []).includes(j) && !A.isJunction(id));
        const p = state.players[0];
        state.activePlayer = 0; p.isBot = false; p.pos = from;
        R.placeToken ? R.placeToken(p, from) : p.mesh.position.copy(R.getPos(from));
        R.snapCameraToActive && R.snapCameraToActive();
        state.gameState = 'MOVING';
        GC.moveThroughGraph(p, steps);
        for (let i = 0; i < 80 && !document.body.classList.contains('junction-open'); i++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 2200));
        return { from, open: document.body.classList.contains('junction-open') };
    }, [j, steps, from || null]);
}

const read = page => page.evaluate(async () => {
    const R = await import('/src/engine/Renderer.js');
    const JG = await import('/src/ui/JunctionGuide.js');
    const FC = await import('/src/ui/ForkChoice.js');
    const { state } = await import('/src/core/GameState.js');
    const { SPACE_META } = await import('/src/config/GameConfig.js');
    const trails = R.junctionTrailInfo().map(t => t);
    const labels = JG.describe();
    return {
        cam: state.cameraState, W: innerWidth, H: innerHeight,
        trails, labels, line: (document.getElementById('junction-banner') || {}).textContent || '',
        // One entry per road: its arrow, and the chip over its lit landing.
        cards: FC.describe().map(a => {
            const l = labels.find(x => x.nodeId === a.nodeId);
            return { node: a.nodeId, chip: l ? l.text : '', landId: l ? l.landId : null, flooded: a.shut,
                     col: a.color, x: a.x, y: a.y, on: a.on };
        }),
        meta: Object.fromEntries(Object.entries(SPACE_META).map(([k, v]) => [k, [v.ic, v.n]])),
    };
});

// Where the board says space `id` is, and its type.
const spaceAt = (page, ids) => page.evaluate(async ids => {
    const R = await import('/src/engine/Renderer.js');
    const { state } = await import('/src/core/GameState.js');
    return Object.fromEntries(ids.map(id => { const p = R.getPos(id); return [id, { x: +p.x.toFixed(2), z: +p.z.toFixed(2), type: state.board[id]?.type }]; }));
}, ids);

// Live landing meshes in the scene (rings and pins), counted from the scene itself.
const liveMarkers = page => page.evaluate(async () => {
    const R = await import('/src/engine/Renderer.js');
    let n = 0; R.getScene().traverse(o => { const u = o.userData || {}; if ((u.junctionTrailPin || u.junctionTrailRing || u.junctionTrailGhost) && o.parent) n++; });
    return n;
});

const p1 = page => page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); return { pos: state.players[0].pos, gs: state.gameState, open: document.body.classList.contains('junction-open') }; });
async function settle(page, want, tries = 120) {
    for (let i = 0; i < tries; i++) { const s = await p1(page); if (want(s)) return s; await sleep(200); }
    return p1(page);
}

const title = n => n.split(' ').map(w => w.length <= 2 ? w : w[0] + w.slice(1).toLowerCase()).join(' ');
const near = (a, b) => a && b && Math.hypot(a.x - b.x, a.z - b.z) < 0.05;

// A road's chip stands over the space the probe walked to and shows its icon.
function cardNames(card, sp, meta, id) {
    const m = meta[sp.type]; if (!m) return false;
    return card.landId === id && card.chip.includes(m[0]);
}

// A real touch tap on a road's arrow previews it; the line then names the
// space ("<icon> <Name> ..."). Returns the line.
async function preview(page, node) {
    const s = await read(page);
    const c = s.cards.find(x => x.node === node);
    if (!c) return null;
    await page.touchscreen.tap(c.x, c.y);
    await sleep(700);
    return (await read(page)).line;
}
const lineNames = (line, sp, meta) => { const m = meta[sp.type]; return !!m && !!line && line.includes(m[0]) && line.includes(title(m[1])); };

// Preview, then GO: the road is taken.
async function tapCard(page, node) {
    const line = await preview(page, node);
    if (line === null) return false;
    const g = await page.evaluate(() => { const b = document.getElementById('btn-junction-go'); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; });
    if (!g) return false;
    await page.touchscreen.tap(g[0], g[1]);
    return true;
}

// ---- City Circuit ----------------------------------------------------------
async function city(browser) {
    const { page, errors, ready } = await boot(browser, 'city_circuit');
    ok('city: the match reaches P1\'s first roll', ready);
    if (!ready) { await shot(page, 'city-noboot'); await page.close(); return; }

    // Fork 1: bp_a, a roll of 4 carried into the fork.
    const ringW = await expectWalk(page, 'r1', 4), finW = await expectWalk(page, 'fin_0', 4);
    await prep(page, { [ringW.land]: 'coin_big', [finW.land]: 'lose' }, [...ringW.path, ...finW.path]);
    const f1 = await reachFork(page, 'bp_a', 4);
    ok('city bp_a: a real roll reaches the fork', f1.open, JSON.stringify(f1));
    let s = await read(page);
    const sp = await spaceAt(page, [ringW.land, finW.land]);
    const ring = s.cards.find(c => c.node === 'r1'), fin = s.cards.find(c => c.node === 'fin_0');
    ok('city bp_a (4 left): the ring road\'s chip stands on its landing and says its effect', !!ring && cardNames(ring, sp[ringW.land], s.meta, ringW.land) && /\+8/.test(ring.chip), JSON.stringify([ringW.land, ring]));
    ok('city bp_a (4 left): the Financial road\'s chip stands on its landing and says its effect', !!fin && cardNames(fin, sp[finW.land], s.meta, finW.land) && /−3/.test(fin.chip), JSON.stringify([finW.land, fin]));
    const tR = s.trails.find(t => t.nodeId === 'r1'), tF = s.trails.find(t => t.nodeId === 'fin_0');
    ok('city bp_a: a ring, a glow and a column of light on each road\'s landing, in the road\'s colour',
        !!tR && !!tF && tR.ring && tR.pin && tR.disc && tF.ring && tF.pin && tF.disc && tR.ringColor === tR.color && tF.ringColor === tF.color && tR.pinColor === tR.color && tF.pinColor === tF.color && tR.color !== tF.color
        && near(tR.land, sp[ringW.land]) && near(tF.land, sp[finW.land]),
        JSON.stringify(s.trails.map(t => [t.nodeId, t.ring, t.pin, t.land, (t.ringColor || 0).toString(16), t.color.toString(16)])));
    ok('city bp_a: each arrow is in its road\'s colour', ring && tR && ring.col.replace('#', '').toLowerCase() === tR.color.toString(16).padStart(6, '0'), JSON.stringify([ring && ring.col, tR && tR.color.toString(16)]));
    ok('city bp_a: one chip per road, shown, none of the old road-name boxes', s.labels.length === 2 && s.labels.every(l => l.shown) && !s.labels.some(l => /RING|FINANCIAL/.test(l.text)), JSON.stringify(s.labels.map(l => l.text)));
    await shot(page, 'city-play');
    const lineR = await preview(page, 'r1');
    ok('city bp_a: previewing the ring road names its landing in the line', lineNames(lineR, sp[ringW.land], s.meta) && /\+8/.test(lineR), lineR);

    // ---- d. the map view, while the choice waits ----
    const t0 = Date.now();
    await page.evaluate(() => document.getElementById('btn-junction-map').click());
    await sleep(1800);
    const m0 = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const JG = await import('/src/ui/JunctionGuide.js');
        return { cam: state.cameraState, fork: document.body.classList.contains('map-fork'),
                 chips: [...document.querySelectorAll('#map-fork-roads .mf-road')].map(b => [b.dataset.node, b.textContent.replace(/\s+/g, ' ').trim()]),
                 back: document.getElementById('btn-close-map').textContent, slider: !!document.getElementById('map-slider').offsetParent,
                 counter: document.getElementById('map-counter').textContent,
                 labels: JG.describe().filter(l => l.shown).length };
    });
    ok('map: opens from the fork with a chip per road naming its landing', m0.cam === 'MAP' && m0.fork && m0.chips.length === 2 && m0.chips.some(c => c[0] === 'r1' && /\+8/.test(c[1])) && m0.chips.some(c => c[0] === 'fin_0' && /−3/.test(c[1])), JSON.stringify(m0.chips));
    ok('map: the sheet says BACK TO CHOOSING and how far the roll carries; the ring slider steps aside', /BACK TO CHOOSING/.test(m0.back) && !m0.slider && /4 SPACES LEFT/.test(m0.counter), JSON.stringify([m0.back, m0.slider, m0.counter]));
    s = await read(page);
    ok('map: the trails, lit landings and chips stay up', s.trails.length === 2 && s.trails.every(t => t.ring && t.pin) && m0.labels === 2, JSON.stringify([s.trails.length, m0.labels]));
    await shot(page, 'city-map');

    const cam = () => page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const l = R.mapCamera.targetLook;
        return { x: l.x, z: l.z, d: R.mapViewDistance(), range: R.mapZoomRange() };
    });
    const c0 = await cam();
    // One finger: a drag on the board.
    await page.mouse.move(120, 250); await page.mouse.down();
    for (let k = 1; k <= 10; k++) await page.mouse.move(120 + k * 15, 250 + k * 12);
    await page.mouse.up();
    await sleep(500);
    const c1 = await cam();
    const moved = Math.hypot(c1.x - c0.x, c1.z - c0.z);
    ok('map: a one-finger drag pans the board', moved > 5, `${moved.toFixed(1)} units`);
    // The board follows the finger: 150 px across moves the ground about as
    // far as 150 px of the screen shows at this height (within a factor of 2).
    const want = 150 * (2 * c0.d * Math.tan((await page.evaluate(async () => (await import('/src/engine/Renderer.js')).getCamera().fov)) * Math.PI / 360)) / 844;
    ok('map: the board moves with the finger', Math.abs(c1.x - c0.x) > want * 0.5 && Math.abs(c1.x - c0.x) < want * 2, `${Math.abs(c1.x - c0.x).toFixed(1)} vs ${want.toFixed(1)}`);

    // Two fingers: pinch in, then pinch out far past the limit.
    const cdp = await page.context().newCDPSession(page);
    const pinch = async (a0, b0, a1, b1, steps = 8) => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a0[0], y: a0[1], id: 1 }, { x: b0[0], y: b0[1], id: 2 }] });
        for (let k = 1; k <= steps; k++) {
            const t = k / steps, L = (p, q) => p + (q - p) * t;
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: L(a0[0], a1[0]), y: L(a0[1], a1[1]), id: 1 }, { x: L(b0[0], b1[0]), y: L(b0[1], b1[1]), id: 2 }] });
            await sleep(16);
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await sleep(400);
    };
    await pinch([160, 300], [230, 300], [90, 300], [300, 300]);
    const c2 = await cam();
    ok('map: a two-finger pinch zooms in', c2.d < c1.d * 0.6, `${c1.d.toFixed(1)} → ${c2.d.toFixed(1)}`);
    await shot(page, 'city-map-zoomed');
    for (let i = 0; i < 4; i++) await pinch([60, 300], [330, 300], [185, 300], [205, 300]);
    const c3 = await cam();
    ok('map: pinching out stops at the far limit', c3.d <= c3.range[1] + 0.5 && c3.d > c2.d, `${c3.d.toFixed(1)} (limit ${c3.range[1].toFixed(1)})`);
    for (let i = 0; i < 6; i++) await pinch([180, 300], [210, 300], [10, 300], [380, 300]);
    const c4 = await cam();
    ok('map: pinching in stops at the near limit', c4.d >= c4.range[0] - 0.5, `${c4.d.toFixed(1)} (limit ${c4.range[0]})`);
    // Fling it away: the board can't be lost.
    for (let i = 0; i < 12; i++) {
        await page.mouse.move(40, 160); await page.mouse.down();
        for (let k = 1; k <= 6; k++) await page.mouse.move(40 + k * 50, 160 + k * 60);
        await page.mouse.up();
    }
    await sleep(600);
    const lost = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js'); const A = await import('/src/config/ActiveMap.js');
        const ps = Object.keys(A.graph()).map(id => R.getPos(id)).filter(Boolean);
        const xs = ps.map(p => p.x), zs = ps.map(p => p.z), l = R.mapCamera.targetLook;
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
        const r = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2 + 26;
        return { off: Math.hypot(l.x - cx, l.z - cz), r };
    });
    ok('map: dragging can\'t lose the board (kept within its bounds)', lost.off <= lost.r + 0.5, JSON.stringify(lost));

    // A chip shows its road; a tap on a landing pin shows that road.
    await page.evaluate(() => document.querySelector('#map-fork-roads .mf-road[data-node="fin_0"]').click());
    await sleep(1800);
    const fz = await page.evaluate(async land => {
        const R = await import('/src/engine/Renderer.js'); const FM = await import('/src/ui/ForkMap.js');
        const panel = document.querySelector('#map-ui .map-panel').getBoundingClientRect();
        const p = R.worldToScreen(R.getPos(land));
        return { focus: FM.focused(), on: !!p && p.x > 0 && p.x < innerWidth && p.y > 0 && p.y < panel.top, p, chip: document.querySelector('.mf-road.mf-on')?.dataset.node };
    }, finW.land);
    ok('map: tapping a road chip flies the map to that road\'s landing', fz.focus === 'fin_0' && fz.on && fz.chip === 'fin_0', JSON.stringify(fz));
    await shot(page, 'city-map-road');
    await page.evaluate(() => document.getElementById('btn-map-recenter').click());
    await sleep(1800);
    const pin = await page.evaluate(async () => (await import('/src/engine/Renderer.js')).junctionLandingScreens().find(m => m.nodeId === 'r1'));
    if (pin) await page.mouse.click(pin.x, pin.y);
    await sleep(400);
    const fz2 = await page.evaluate(async () => (await import('/src/ui/ForkMap.js')).focused());
    ok('map: tapping a road\'s landing pin on the board shows that road', fz2 === 'r1', JSON.stringify([pin, fz2]));

    // Back to choosing, one tap; the choice is still open.
    const back = await page.evaluate(() => { const r = document.getElementById('btn-close-map').getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; });
    await page.mouse.click(back[0], back[1]);
    await sleep(900);
    const b = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js'); const UI = await import('/src/ui/UIManager.js');
        const FC = await import('/src/ui/ForkChoice.js');
        return { cam: state.cameraState, gs: state.gameState, pending: UI.junctionPending(), layer: document.getElementById('junction-layer').style.display,
                 fork: document.body.classList.contains('map-fork'), back: document.getElementById('btn-close-map').textContent,
                 cards: document.querySelectorAll('#junction-arrows .j-arrow').length, pos: state.players[0].pos, sel: FC.selected() };
    });
    const secs = (Date.now() - t0) / 1000;
    ok('map: BACK TO CHOOSING returns to the open choice', b.cam === 'JUNCTION' && b.pending && b.layer === 'block' && b.cards === 2 && !b.fork && b.back === 'RETURN TO GAME', JSON.stringify(b));
    ok(`map: nothing picked a road for the player in ${secs.toFixed(0)} s of looking`, b.pending && b.pos === f1.from && secs > 8, `${b.pos}, ${secs.toFixed(0)} s`);
    ok('map: the road last looked at comes back previewed, not taken', b.sel === 'r1' && b.pending, JSON.stringify(b.sel));

    // ...and a tap on a card still walks that road, to the landing it named.
    await tapCard(page, 'fin_0');
    const w1 = await settle(page, x => x.pos === finW.land && x.gs === 'ACKNOWLEDGE');
    ok('city bp_a: taking the Financial card lands exactly where it said', w1.pos === finW.land, JSON.stringify([w1, finW.land]));
    const gone = await read(page);
    const live = await liveMarkers(page);
    ok('city: the landing markers are gone once the road is chosen', gone.trails.length === 0 && live === 0, JSON.stringify([gone.trails.length, live]));

    // Fork 2: bp_a again with 7 left — the ring meets bp_b after 5 spaces.
    const ringW7 = await expectWalk(page, 'r1', 7), finW7 = await expectWalk(page, 'fin_0', 7);
    const baW = await expectWalk(page, 'ba_0', 2), r6W = await expectWalk(page, 'r6', 2);
    await prep(page, { [finW7.land]: 'coin', [baW.land]: 'coin_big', [r6W.land]: 'coin' }, [...ringW7.path, ...finW7.path, ...baW.path, ...r6W.path]);
    const f2 = await reachFork(page, 'bp_a', 7);
    ok('city bp_a (7 left): the fork opens', f2.open, JSON.stringify(f2));
    s = await read(page);
    const ring7 = s.cards.find(c => c.node === 'r1'), fin7 = s.cards.find(c => c.node === 'fin_0');
    ok('city bp_a (7 left): the ring road\'s chip stands over the next fork and says how far on',
        ringW7.fork === 'bp_b' && !!ring7 && ring7.landId === 'bp_b' && new RegExp(`🔀 ${ringW7.left} more`).test(ring7.chip),
        JSON.stringify([ringW7, ring7]));
    const sp7 = await spaceAt(page, [finW7.land, baW.land, r6W.land]);
    ok('city bp_a (7 left): the Financial chip stands on its farther landing', !!fin7 && cardNames(fin7, sp7[finW7.land], s.meta, finW7.land), JSON.stringify([finW7.land, fin7]));
    const tR7 = s.trails.find(t => t.nodeId === 'r1');
    ok('city bp_a (7 left): the ring road marks both possible landings faintly, no pin',
        !!tR7 && !tR7.pin && tR7.ghosts.length === 2 && [baW.land, r6W.land].every(id => tR7.ghosts.some(g => near(g, sp7[id]))),
        JSON.stringify(tR7 && tR7.ghosts));
    await shot(page, 'city-fork-ahead');
    await tapCard(page, 'r1');
    const w2 = await settle(page, x => x.open && x.pos === ringW7.path[ringW7.path.length - 1]);
    await sleep(2200);
    s = await read(page);
    const ba = s.cards.find(c => c.node === 'ba_0'), r6 = s.cards.find(c => c.node === 'r6');
    ok('city bp_b (2 left): the second fork lights both landings', w2.open && !!ba && !!r6 && cardNames(ba, sp7[baW.land], s.meta, baW.land) && cardNames(r6, sp7[r6W.land], s.meta, r6W.land),
        JSON.stringify([w2, ba, r6]));
    await tapCard(page, 'ba_0');
    const w3 = await settle(page, x => x.pos === baW.land && x.gs === 'ACKNOWLEDGE');
    ok('city bp_b: taking the Back Alley lands exactly where it said', w3.pos === baW.land, JSON.stringify([w3, baW.land]));

    ok('city: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.close();
}

// ---- Tidal Isles -------------------------------------------------------------
async function isles(browser) {
    const { page, errors, ready } = await boot(browser, 'tidal_isles');
    ok('isles: the match reaches P1\'s first roll', ready);
    if (!ready) { await shot(page, 'isles-noboot'); await page.close(); return; }
    const setRound = r => page.evaluate(async r => {
        const { state } = await import('/src/core/GameState.js');
        const T = await import('/src/core/Tide.js');
        const R = await import('/src/engine/Renderer.js');
        state.currentRound = r; state.tideShown = r - 1;
        const t = T.turn(() => 0.4);
        state.tideTreasure = null;
        R.isles()?.setTide(t.level, false); R.isles()?.showTreasure(null);
        (await import('/src/ui/UIManager.js')).updateTideChip();
        return T.level();
    }, r);
    const lvl = await setRound(2);
    ok('isles: low tide set for the round', lvl === 'low', lvl);

    // fk_palm with 2 left: island road -> palm_4, sandbar -> sb_palm_1.
    const islW = await expectWalk(page, 'palm_3', 2), sbW = await expectWalk(page, 'sb_palm_0', 2);
    await prep(page, { [islW.land]: 'coin_big', [sbW.land]: 'coin' }, [...islW.path, ...sbW.path]);
    const f1 = await reachFork(page, 'fk_palm', 2, 'palm_2');
    ok('isles fk_palm (low tide, 2 left): the fork opens', f1.open, JSON.stringify(f1));
    let s = await read(page);
    const sp = await spaceAt(page, [islW.land, sbW.land]);
    const isl = s.cards.find(c => c.node === 'palm_3'), sb = s.cards.find(c => c.node === 'sb_palm_0');
    ok('isles fk_palm: both chips stand on their landings', !!isl && !!sb && !sb.flooded && cardNames(isl, sp[islW.land], s.meta, islW.land) && cardNames(sb, sp[sbW.land], s.meta, sbW.land),
        JSON.stringify([isl, sb]));
    ok('isles fk_palm: a ring and pin on each landing', s.trails.length === 2 && s.trails.every(t => t.ring && t.pin && t.ringColor === t.color)
        && near(s.trails.find(t => t.nodeId === 'sb_palm_0')?.land, sp[sbW.land]), JSON.stringify(s.trails.map(t => [t.nodeId, t.land])));
    await shot(page, 'isles-play');
    await tapCard(page, 'sb_palm_0');
    const w1 = await settle(page, x => x.pos === sbW.land && x.gs === 'ACKNOWLEDGE');
    ok('isles fk_palm: wading out lands exactly where the card said', w1.pos === sbW.land, JSON.stringify([w1, sbW.land]));
    ok('isles: the landing markers are gone once the road is chosen', (await read(page)).trails.length === 0 && (await liveMarkers(page)) === 0);

    // The boat fork from Lantern Rock with 1 left: each dock.
    const docks = ['palm_3', 'reef_3', 'wreck_3', 'peak_3'];
    await prep(page, { palm_3: 'coin', reef_3: 'coin_big', wreck_3: 'lose', peak_3: 'mystery' }, []);
    const f2 = await reachFork(page, 'jn_boat', 1, 'rock');
    ok('isles boat: the fork opens at Lantern Rock', f2.open, JSON.stringify(f2));
    s = await read(page);
    const spd = await spaceAt(page, docks);
    ok('isles boat: four arrows, each lighting its own dock', s.cards.length === 4 && docks.every(d => { const c = s.cards.find(x => x.node === d); return c && cardNames(c, spd[d], s.meta, d); }),
        JSON.stringify(s.cards.map(c => [c.node, c.landId, c.chip])));
    ok('isles boat: a ring and pin on each dock', s.trails.length === 4 && docks.every(d => { const t = s.trails.find(x => x.nodeId === d); return t && t.ring && t.pin && near(t.land, spd[d]); }),
        JSON.stringify(s.trails.map(t => [t.nodeId, t.land])));
    await shot(page, 'isles-boat');
    await tapCard(page, 'wreck_3');
    const w2 = await settle(page, x => x.pos === 'wreck_3' && x.gs === 'ACKNOWLEDGE');
    ok('isles boat: the boat lands on the dock its card named', w2.pos === 'wreck_3', JSON.stringify(w2));

    // High tide: the flooded sandbar has no live landing marker.
    const hi = await setRound(3);
    const f3 = await reachFork(page, 'fk_reef', 3, 'reef_2');
    s = await read(page);
    const sbR = s.cards.find(c => c.node === 'sb_reef_0'), tSb = s.trails.find(t => t.nodeId === 'sb_reef_0'), tIs = s.trails.find(t => t.nodeId === 'reef_3');
    ok('isles high tide: the sandbar arrow is flooded and has no chip', hi === 'high' && f3.open && !!sbR && sbR.flooded && !sbR.chip && !s.labels.some(l => l.nodeId === 'sb_reef_0'), JSON.stringify([hi, sbR]));
    ok('isles high tide: no live landing marker on the flooded road; the island road has one', !!tSb && !tSb.ring && !tSb.pin && tSb.ghosts.length === 0 && !!tIs && tIs.ring && tIs.pin,
        JSON.stringify([tSb, tIs && [tIs.ring, tIs.pin]]));
    await shot(page, 'isles-high');
    // The map view on Tidal Isles during a choice.
    await page.evaluate(() => document.getElementById('btn-junction-map').click());
    await sleep(1800);
    const chips = await page.evaluate(() => [...document.querySelectorAll('#map-fork-roads .mf-road')].map(b => [b.dataset.node, b.classList.contains('mf-shut'), b.textContent.replace(/\s+/g, ' ').trim()]));
    ok('isles map: a chip per road, the flooded one marked', chips.length === 2 && chips.some(c => c[0] === 'sb_reef_0' && c[1] && /Flooded/.test(c[2])), JSON.stringify(chips));
    await shot(page, 'isles-map');
    await page.evaluate(() => document.getElementById('btn-close-map').click());
    await sleep(800);
    await tapCard(page, 'reef_3');
    const islR = await expectWalk(page, 'reef_3', 3);
    const w3 = await settle(page, x => x.pos === islR.land && x.gs === 'ACKNOWLEDGE');
    ok('isles high tide: the island road is taken to its landing', w3.pos === islR.land, JSON.stringify([w3, islR.land]));

    ok('isles: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.close();
}

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
    try { await city(browser); } catch (e) { ok('city: ran to the end', false, String(e && e.stack || e).slice(0, 400)); }
    try { await isles(browser); } catch (e) { ok('isles: ran to the end', false, String(e && e.stack || e).slice(0, 400)); }
    console.log('PASS:'); pass.forEach(p => console.log('  ✓', p));
    console.log('FAIL:'); fail.length ? fail.forEach(p => console.log('  ✗', p)) : console.log('  (none)');
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
