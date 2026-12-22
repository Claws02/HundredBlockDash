// ============================================================
// CLEAN FORKS — the fork is said by the board, and the screen is clear.
// (Dec 21, docs/FORK_UI.md; Caleb: "players should be able to see exactly
// where they'd land by highlighting the spot they'd land on. Players screens
// should also be pretty free from pop ups".)
//   On City Circuit, Star Territory and Tidal Isles (incl. the boat fork),
//   with real rolls into real forks:
//   1. One arrow per road ON the board: real touch taps at their screen
//      positions work, each is >= 48 px, apart from the others, on screen,
//      labelled for a reader, and carries its road's pattern mark.
//   2. The lit landing for each road is the right space: the probe walks the
//      roll down each road itself and finds the chip, the ring, the glow and
//      the column on exactly that space.
//   3. Preview, then confirm: a tap previews (that arrow on, the others,
//      their trails and chips dimmed, the camera frames the landing, the line
//      names it, GO appears); a single tap never commits, nor does a quick
//      double tap; GO commits and the token ends on the lit space.
//   4. A tap on the lit landing itself previews that road.
//   5. Clean screen: with a buddy out, the tide chip, a bounty and a toast up,
//      at most 3 non-essential overlays are visible during the choice (it is
//      0 now); outside a choice the standing chips sit in one row at the top,
//      not over the middle of the board.
//   6. A flooded road (high tide): grey arrow, no glow, no chip; tapping it
//      previews nothing.
//   7. The map view during a choice: lit landings stay, slim chips, back to
//      choosing.
// Writes qa/shot-cleanforks-*.png.
// usage: node cleanforks.js
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-cleanforks-${name}.png`) });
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
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); state.allyOnMap = null; state.tideTreasure = null; });
    // A log of every fork raised and every change to the line, with who was
    // up and the call site: said in a failure's detail.
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const Sc = await import('/src/ui/Scenes.js');
        const t0 = performance.now();
        window.__cfLog = [];
        const log = what => { window.__cfLog.push(`${((performance.now() - t0) / 1000).toFixed(1)}s ${what} ap=${state.activePlayer} gs=${state.gameState} p1=${state.players[0].pos} p2=${state.players[1] && state.players[1].pos}`); if (window.__cfLog.length > 40) window.__cfLog.shift(); };
        Sc.onScene((name, p) => { if (name === 'junction') log(`junction ${p.junctionId} seat=${p.seat} from ${(new Error().stack || '').split('\n').slice(3, 6).map(l => l.trim().replace(/^at /, '').replace(/https?:\/\/[^/]+/, '')).join(' < ')}`); });
        const b = document.getElementById('junction-banner');
        new MutationObserver(() => log(`line "${b.textContent.slice(0, 30)}"`)).observe(b, { childList: true, characterData: true, subtree: true });
    });
    return { page, errors, ready: st === 'READY' && sel === map };
}

// The probe's own walk: from the road's first space take next[0] until the
// roll is spent or another fork comes.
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

// No shop or gate on the walks (a passed shop asks a question).
const noShops = (page, ids) => page.evaluate(async ids => {
    const { state } = await import('/src/core/GameState.js');
    for (const id of ids) if (state.board[id] && state.board[id].type === 'shop') state.board[id].type = 'coin';
}, ids);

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
        await new Promise(r => setTimeout(r, 2400));
        return { from, open: document.body.classList.contains('junction-open'), roads: (A.branches()[j] || []).map(o => o.nodeId) };
    }, [j, steps, from || null]);
}

const read = page => page.evaluate(async () => {
    const R = await import('/src/engine/Renderer.js');
    const JG = await import('/src/ui/JunctionGuide.js');
    const FC = await import('/src/ui/ForkChoice.js');
    const UI = await import('/src/ui/UIManager.js');
    const { state } = await import('/src/core/GameState.js');
    const dock = document.getElementById('junction-dock').getBoundingClientRect();
    const go = document.getElementById('btn-junction-go');
    const gr = go.getBoundingClientRect();
    return {
        W: innerWidth, H: innerHeight, cam: state.cameraState, pending: UI.junctionPending(), pos: state.players[0].pos, gs: state.gameState,
        arrows: FC.describe(), chips: JG.describe(), trails: R.junctionTrailInfo(), sel: FC.selected(),
        line: document.getElementById('junction-banner').textContent,
        dock: { top: dock.top | 0, bottom: dock.bottom | 0, h: dock.height | 0 },
        go: go.hidden ? null : { x: (gr.left + gr.right) / 2 | 0, y: (gr.top + gr.bottom) / 2 | 0, w: gr.width | 0, h: gr.height | 0 },
    };
});

// What is visible over the board that is not the choice itself.
const OVERLAYS = ['#buddy-chip', '#tide-chip', '#star-strip', '#board-event-pill', '#contracts-strip', '#toast-box > *',
    '#shield-marker', '#opp-ticker', '#board-event-banner', '#round-counter', '#p1-actions', '#p2-actions', '#buddy-arrive', '.jt-label .jt-name'];
const overlays = page => page.evaluate(sels => {
    const out = [];
    sels.forEach(sel => document.querySelectorAll(sel).forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        let e = el, seen = true;
        while (e && e.nodeType === 1) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) { seen = false; break; } e = e.parentElement; }
        if (seen) out.push({ sel, top: r.top | 0, bottom: r.bottom | 0, text: (el.textContent || '').trim().slice(0, 30) });
    }));
    return out;
}, OVERLAYS);

const tap = (page, x, y) => page.touchscreen.tap(x, y);
async function tapArrow(page, node) {
    // Wait for the arrow to stand still (the camera may still be easing in).
    let a = null;
    for (let i = 0; i < 20; i++) {
        const b = (await read(page)).arrows.find(x => x.nodeId === node);
        if (b && a && Math.abs(b.x - a.x) < 2 && Math.abs(b.y - a.y) < 2) { a = b; break; }
        a = b; await sleep(250);
    }
    if (!a) return false;
    await tap(page, a.x, a.y);
    return true;
}
async function tapGo(page) {
    const s = await read(page);
    if (!s.go) return false;
    await tap(page, s.go.x, s.go.y);
    return true;
}
async function settle(page, want, tries = 120) {
    let s = null;
    for (let i = 0; i < tries; i++) {
        s = await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); return { pos: state.players[0].pos, gs: state.gameState, open: document.body.classList.contains('junction-open') }; });
        if (want(s)) return s;
        await sleep(200);
    }
    return s;
}

// Where space `id` is on screen now.
const onScreen = (page, id) => page.evaluate(async id => {
    const R = await import('/src/engine/Renderer.js');
    const p = R.worldToScreen(R.getPos(id));
    return p ? { x: p.x | 0, y: p.y | 0 } : null;
}, id);
const worldOf = (page, ids) => page.evaluate(async ids => {
    const R = await import('/src/engine/Renderer.js');
    return Object.fromEntries(ids.map(id => { const p = R.getPos(id); return [id, p ? { x: +p.x.toFixed(2), z: +p.z.toFixed(2) } : null]; }));
}, ids);
const near = (a, b) => a && b && Math.hypot(a.x - b.x, a.z - b.z) < 0.05;

// 1 + 2: the arrows and the lit landings, for every road of an open fork.
async function checkFork(page, tag, f, steps, expectShut = []) {
    const s = await read(page);
    const open = f.roads.filter(n => !expectShut.includes(n));
    ok(`${tag}: one arrow per road on the board`, s.arrows.length === f.roads.length, JSON.stringify(s.arrows.map(a => a.nodeId)));
    ok(`${tag}: every arrow >= 48 px, on the visible board, labelled for a reader`,
        s.arrows.every(a => a.w >= 48 && a.h >= 48 && a.x - a.w / 2 >= 0 && a.x + a.w / 2 <= s.W && a.y > 60 && a.y + a.h / 2 <= s.dock.top + 2 && a.aria.length > 8),
        JSON.stringify(s.arrows.map(a => [a.nodeId, a.x, a.y, a.w, a.h])));
    let minGap = 1e9;
    for (let i = 0; i < s.arrows.length; i++) for (let k = i + 1; k < s.arrows.length; k++) minGap = Math.min(minGap, Math.hypot(s.arrows[i].x - s.arrows[k].x, s.arrows[i].y - s.arrows[k].y));
    ok(`${tag}: the arrows don't overlap (min ${minGap | 0} px apart)`, minGap >= 56, String(minGap | 0));
    ok(`${tag}: each arrow carries its pattern mark (› ›› ›››) and its own colour`,
        s.arrows.every((a, i) => a.mark === '›'.repeat(Math.min(4, i + 1))) && new Set(s.arrows.map(a => a.color)).size === s.arrows.length,
        JSON.stringify(s.arrows.map(a => [a.mark, a.color])));
    ok(`${tag}: no road cards, no road-name boxes; one line at the bottom`,
        (await page.evaluate(() => document.querySelectorAll('.j-land, .j-desc, .jt-name').length)) === 0 && s.dock.h <= 72 && /Pick a road/.test(s.line),
        JSON.stringify([s.dock, s.line]));
    // The lit landing is the right space, for every open road.
    const walks = {};
    for (const n of open) walks[n] = await expectWalk(page, n, steps);
    const ends = Object.values(walks).map(w => w.land || w.fork);
    const wp = await worldOf(page, ends);
    const bad = [];
    for (const n of open) {
        const w = walks[n], end = w.land || w.fork;
        const chip = s.chips.find(c => c.nodeId === n), tr = s.trails.find(t => t.nodeId === n);
        const lit = w.land ? (tr && tr.ring && tr.pin && tr.disc && near(tr.land, wp[end])) : (tr && !tr.pin);
        if (!chip || chip.landId !== end || !chip.shown || !lit) bad.push({ n, end, chip: chip && [chip.landId, chip.text], tr: tr && [tr.ring, tr.pin, tr.disc, tr.land] });
    }
    ok(`${tag}: the lit landing and its chip are on exactly the space the roll ends on, for every road`, bad.length === 0, JSON.stringify(bad.length ? bad : open.map(n => [n, walks[n].land || walks[n].fork])));
    for (const n of expectShut) {
        const a = s.arrows.find(x => x.nodeId === n), tr = s.trails.find(t => t.nodeId === n);
        ok(`${tag}: the flooded road ${n} is greyed, with no glow and no chip`, !!a && a.shut && !s.chips.some(c => c.nodeId === n) && (!tr || (!tr.ring && !tr.pin && !tr.disc)), JSON.stringify([a, tr]));
    }
    return walks;
}

// 3: preview then confirm, on `node`. `commit` false: leave it previewed.
async function previewRoad(page, tag, node, walk, commit) {
    const before = await read(page);
    await tapArrow(page, node);
    await sleep(1600);
    const s = await read(page);
    const others = s.arrows.filter(a => a.nodeId !== node);
    const tOn = s.trails.find(t => t.nodeId === node), tOff = s.trails.filter(t => t.nodeId !== node);
    ok(`${tag}: a real tap on the ${node} arrow previews it; the others step back`,
        s.sel === node && s.arrows.find(a => a.nodeId === node).on && others.every(a => a.dim) && tOn && tOn.alpha === 1 && tOff.every(t => t.alpha < 0.5)
        && s.chips.filter(c => c.nodeId !== node).every(c => c.dim),
        JSON.stringify([s.sel, s.arrows.map(a => [a.nodeId, a.on, a.dim]), s.trails.map(t => [t.nodeId, t.alpha])]));
    const end = walk.land || walk.fork;
    const p = await onScreen(page, end);
    ok(`${tag}: the camera frames ${node}'s landing above the line`, !!p && p.x > 0 && p.x < s.W && p.y > 50 && p.y < s.dock.top, JSON.stringify([p, s.dock.top]));
    ok(`${tag}: the line names the landing and GO appears (>= 48 px)`, !!s.go && s.go.h >= 48 && s.go.w >= 48 && s.line.length > 4 && !/Pick a road/.test(s.line), JSON.stringify([s.line, s.go]));
    ok(`${tag}: a single tap did not commit`, s.pending && s.pos === before.pos && s.cam === 'JUNCTION', JSON.stringify([s.pending, s.pos, before.pos, s.cam]));
    if (!commit) return s;
    await tapGo(page);
    const w = await settle(page, x => walk.land ? (x.pos === walk.land && x.gs === 'ACKNOWLEDGE') : x.open);
    ok(`${tag}: GO takes the road and the token ends on the lit space`, walk.land ? w.pos === walk.land : w.open, JSON.stringify([w, end]));
    const gone = await read(page);
    const live = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        let n = 0; R.getScene().traverse(o => { const u = o.userData || {}; if ((u.junctionTrailPin || u.junctionTrailRing || u.junctionTrailGhost) && o.parent) n++; });
        return n;
    });
    if (walk.land) ok(`${tag}: the arrows, chips and lit landings are gone after`, gone.arrows.length === 0 && gone.chips.length === 0 && live === 0, JSON.stringify([gone.arrows.length, gone.chips.length, live]));
    return w;
}

// ---- City Circuit ----------------------------------------------------------
async function city(browser) {
    const { page, errors, ready } = await boot(browser, 'city_circuit');
    ok('city: the match reaches P1\'s first roll', ready);
    if (!ready) { await shot(page, 'city-noboot'); await page.close(); return; }

    // Clutter on purpose: a buddy out, a bounty up, a toast.
    const setup = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const UI = await import('/src/ui/UIManager.js');
        const { ALLIES } = await import('/src/config/GameConfig.js');
        const type = Object.keys(ALLIES)[0];
        const G = (await import('/src/config/ActiveMap.js')).graph();
        state.allyOnMap = { allyType: type, nodeId: G.r10 ? 'r10' : Object.keys(G)[20], roundsLeft: 3 };
        UI.updateUI();
        UI.toast('Test line +5 coins', '#fbbf24');
        await new Promise(r => setTimeout(r, 400));
        const b = document.getElementById('buddy-chip');
        return { buddy: !!b && getComputedStyle(b).display !== 'none', inRow: !!b && b.parentElement && b.parentElement.id === 'status-row' };
    });
    const out = await overlays(page);
    await shot(page, 'city-turn');
    const row = await page.evaluate(() => { const r = document.getElementById('status-row').getBoundingClientRect(); return { top: r.top | 0, bottom: r.bottom | 0 }; });
    const H = 844;
    const mid = out.filter(o => ['#buddy-chip', '#tide-chip', '#star-strip', '#board-event-pill', '#contracts-strip'].includes(o.sel) && o.bottom > H * 0.3);
    ok('turn: the buddy chip sits in the status row, one short line', setup.buddy && setup.inRow
        && (await page.evaluate(() => document.getElementById('buddy-chip').getBoundingClientRect().height)) <= 36, JSON.stringify(setup));
    ok('turn: the standing chips stay at the top edge, never over the middle of the board', mid.length === 0 && row.bottom < H * 0.3, JSON.stringify([row, mid]));

    const ringW = await expectWalk(page, 'r1', 4), finW = await expectWalk(page, 'fin_0', 4);
    await noShops(page, [...ringW.path, ...finW.path]);
    await page.evaluate(async ([a, b]) => { const { state } = await import('/src/core/GameState.js'); state.board[a].type = 'coin_big'; state.board[b].type = 'lose'; }, [ringW.land, finW.land]);
    const f = await reachFork(page, 'bp_a', 4);
    ok('city bp_a: a real roll reaches the fork', f.open, JSON.stringify(f));
    await page.evaluate(async () => (await import('/src/ui/UIManager.js')).toast('Another line +3 coins', '#fbbf24'));
    await sleep(500);
    const during = await overlays(page);
    ok(`city bp_a: at most 3 non-essential overlays during the choice (${during.length})`, during.length <= 3, JSON.stringify(during));
    await checkFork(page, 'city bp_a', f, 4);
    await shot(page, 'city-play');

    // A tap on a road's lit landing (in the opening shot) previews that road.
    let s = await read(page);
    const chipR = s.chips.find(c => c.nodeId === 'r1');
    const tileR = chipR && chipR.tile;
    if (tileR) await tap(page, tileR.x, tileR.y);
    await sleep(900);
    s = await read(page);
    ok('city bp_a: a tap on a road\'s lit landing previews that road', !!tileR && s.sel === 'r1' && s.pending, JSON.stringify([tileR, s.sel]));
    // A quick double tap on the other arrow previews it, never commits.
    const a0 = s.arrows.find(a => a.nodeId === 'fin_0');
    await tap(page, a0.x, a0.y); await sleep(90); await tap(page, a0.x, a0.y);
    await sleep(1200);
    s = await read(page);
    ok('city bp_a: a quick double tap previews but does not commit', s.pending && s.sel === 'fin_0' && s.pos === f.from, JSON.stringify([s.pending, s.sel, s.pos]));
    await previewRoad(page, 'city bp_a', 'r1', ringW, false);
    await shot(page, 'city-preview');

    // The map view: lit landings stay, slim chips, back to choosing.
    const mb = await page.evaluate(() => { const r = document.getElementById('btn-junction-map').getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2, r.width | 0]; });
    ok('city bp_a: the map icon is a >= 48 px target', mb[2] >= 48, JSON.stringify(mb));
    await tap(page, mb[0], mb[1]);
    await sleep(1800);
    const m = await page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js'); const JG = await import('/src/ui/JunctionGuide.js');
        const { state } = await import('/src/core/GameState.js');
        return { cam: state.cameraState, chips: [...document.querySelectorAll('#map-fork-roads .mf-road')].map(b => [b.dataset.node, b.textContent.replace(/\s+/g, ' ').trim(), b.getBoundingClientRect().height | 0]),
                 lit: R.junctionTrailInfo().filter(t => t.pin && t.ring).length, labels: JG.describe().filter(l => l.shown).length };
    });
    ok('map: the lit landings and their chips stay up; one slim chip per road', m.cam === 'MAP' && m.lit === 2 && m.labels === 2 && m.chips.length === 2 && m.chips.every(c => c[2] <= 56),
        JSON.stringify(m));
    await shot(page, 'city-map');
    await page.evaluate(() => document.getElementById('btn-close-map').click());
    await sleep(900);
    s = await read(page);
    ok('map: back to choosing, the previewed road still previewed, nothing taken', s.cam === 'JUNCTION' && s.pending && s.sel === 'r1' && s.pos === f.from, JSON.stringify([s.cam, s.pending, s.sel, s.pos]));
    // The second tap on the same arrow (after the guard) commits too.
    await tapArrow(page, 'r1');
    const w = await settle(page, x => x.pos === ringW.land && x.gs === 'ACKNOWLEDGE');
    ok('city bp_a: a deliberate second tap on the previewed arrow takes it, to the lit space', w.pos === ringW.land, JSON.stringify([w, ringW.land]));

    // Reduce Motion: the picked arrow does not pulse.
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', true));
    const finW2 = await expectWalk(page, 'fin_0', 3), ringW2 = await expectWalk(page, 'r1', 3);
    await noShops(page, [...finW2.path, ...ringW2.path]);
    const f2 = await reachFork(page, 'bp_a', 3);
    await tapArrow(page, 'fin_0');
    await sleep(500);
    const anim = await page.evaluate(() => { const h = document.querySelector('#junction-arrows .j-arrow.j-on .j-head'); return h ? getComputedStyle(h).animationName : 'none?'; });
    ok('city: under Reduce Motion the picked arrow holds still', f2.open && anim === 'none', anim);
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', false));
    await tapGo(page);
    await settle(page, x => x.gs === 'ACKNOWLEDGE');

    ok('city: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.close();
}

// ---- Star Territory ---------------------------------------------------------
async function star(browser) {
    const { page, errors, ready } = await boot(browser, 'star_territory');
    ok('star: the match reaches P1\'s first roll', ready);
    if (!ready) { await shot(page, 'star-noboot'); await page.close(); return; }
    const j = await page.evaluate(async () => Object.keys((await import('/src/config/ActiveMap.js')).branches())[0]);
    const roads = await page.evaluate(async j => (await import('/src/config/ActiveMap.js')).branches()[j].map(o => o.nodeId), j);
    const walks = {};
    for (const n of roads) walks[n] = await expectWalk(page, n, 4);
    await noShops(page, Object.values(walks).flatMap(w => w.path));
    const f = await reachFork(page, j, 4);
    ok(`star ${j}: a real roll reaches the fork`, f.open, JSON.stringify(f));
    const during = await overlays(page);
    ok(`star ${j}: at most 3 non-essential overlays during the choice (${during.length})`, during.length <= 3, JSON.stringify(during));
    await checkFork(page, `star ${j}`, f, 4);
    await shot(page, 'star-play');
    const pick = roads[roads.length - 1];
    await previewRoad(page, `star ${j}`, pick, walks[pick], false);
    await shot(page, 'star-preview');
    await tapGo(page);
    const w = await settle(page, x => walks[pick].land ? x.pos === walks[pick].land && x.gs === 'ACKNOWLEDGE' : x.open);
    ok(`star ${j}: GO lands on the lit space`, walks[pick].land ? w.pos === walks[pick].land : w.open, JSON.stringify([w, walks[pick]]));
    ok('star: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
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
    const lvl = await setRound(1);
    ok('isles: low tide set for the round', lvl === 'low', lvl);
    const tideIn = await page.evaluate(() => { const t = document.getElementById('tide-chip'); return !!t && t.parentElement.id === 'status-row' && getComputedStyle(t).display !== 'none'; });
    ok('isles: the tide chip sits in the status row', tideIn);

    // fk_palm with 2 left: island road and sandbar.
    const islW = await expectWalk(page, 'palm_3', 2), sbW = await expectWalk(page, 'sb_palm_0', 2);
    await noShops(page, [...islW.path, ...sbW.path]);
    const f1 = await reachFork(page, 'fk_palm', 2, 'palm_2');
    ok('isles fk_palm (low tide): the fork opens', f1.open, JSON.stringify(f1));
    const during = await overlays(page);
    ok(`isles fk_palm: at most 3 non-essential overlays during the choice, the tide chip among the hidden (${during.length})`, during.length <= 3 && !during.some(o => o.sel === '#tide-chip'), JSON.stringify(during));
    await checkFork(page, 'isles fk_palm', f1, 2);
    await shot(page, 'isles-play');
    await previewRoad(page, 'isles fk_palm', 'sb_palm_0', sbW, true);

    // The boat fork, four roads, 1 left: each dock lit.
    // Plain docks: a swap or a move space would carry the token off the dock.
    await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js'); const t = { palm_3: 'coin', reef_3: 'coin_big', wreck_3: 'lose', peak_3: 'mystery' }; for (const k in t) if (state.board[k]) state.board[k].type = t[k]; });
    const f2 = await reachFork(page, 'jn_boat', 1, 'rock');
    ok('isles boat: the fork opens at Lantern Rock with four roads', f2.open && f2.roads.length === 4, JSON.stringify(f2));
    await checkFork(page, 'isles boat', f2, 1);
    await shot(page, 'isles-boat');
    await previewRoad(page, 'isles boat', 'reef_3', { land: 'reef_3', path: ['reef_3'] }, false);
    await shot(page, 'isles-boat-preview');
    await page.evaluate(() => document.getElementById('btn-junction-map').click());
    await sleep(1800);
    await shot(page, 'isles-boat-map');
    const mc = await page.evaluate(() => document.querySelectorAll('#map-fork-roads .mf-road').length);
    ok('isles boat map: four slim road chips', mc === 4, String(mc));
    await page.evaluate(() => document.getElementById('btn-close-map').click());
    await sleep(900);
    await tapGo(page);
    const wb = await settle(page, x => x.pos === 'reef_3' && x.gs === 'ACKNOWLEDGE');
    ok('isles boat: GO sails to the lit dock', wb.pos === 'reef_3', JSON.stringify(wb) + ' LOG ' + (await page.evaluate(() => window.__cfLog.slice(-14).join(' | '))));

    // High tide: the sandbar is shut.
    const hi = await setRound(2);
    const islR0 = await expectWalk(page, 'reef_3', 3);
    await noShops(page, islR0.path);
    await page.evaluate(async id => { const { state } = await import('/src/core/GameState.js'); if (state.board[id]) state.board[id].type = 'coin'; }, islR0.land);
    const f3 = await reachFork(page, 'fk_reef', 3, 'reef_2');
    ok('isles high tide: the fork opens', hi === 'high' && f3.open, JSON.stringify([hi, f3]));
    await checkFork(page, 'isles high tide', f3, 3, ['sb_reef_0']);
    const at = (await read(page)).arrows.find(a => a.nodeId === 'sb_reef_0');
    const hit = await page.evaluate(([x, y]) => {
        const e = document.elementFromPoint(x, y);
        window.__cfClicks = 0;
        document.getElementById('junction-layer').addEventListener('click', () => { window.__cfClicks++; }, { once: true });
        return e ? (e.closest('[data-node]') ? 'arrow:' + e.closest('[data-node]').dataset.node : (e.id || e.className || e.tagName)) : null;
    }, [at.x, at.y]);
    await tapArrow(page, 'sb_reef_0');
    await sleep(300);
    const s = await read(page);
    const clicks = await page.evaluate(() => window.__cfClicks);
    // The line says it for a moment (CI's slow reads can come after it has
    // gone back), so read it from the line's own log.
    const said = await page.evaluate(() => window.__cfLog.some(l => /line "🌊 Flooded/.test(l)));
    ok('isles high tide: tapping the flooded arrow previews nothing and says why in the line', !s.sel && said && s.pending, JSON.stringify([s.sel, s.line, hit, clicks, at]) + ' LOG ' + (await page.evaluate(() => window.__cfLog.slice(-10).join(' | '))));
    await shot(page, 'isles-high');
    const islR = await expectWalk(page, 'reef_3', 3);
    await previewRoad(page, 'isles high tide', 'reef_3', islR, true);

    ok('isles: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.close();
}

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
    try { await city(browser); } catch (e) { ok('city: ran to the end', false, String(e && e.stack || e).slice(0, 400)); }
    try { await star(browser); } catch (e) { ok('star: ran to the end', false, String(e && e.stack || e).slice(0, 400)); }
    try { await isles(browser); } catch (e) { ok('isles: ran to the end', false, String(e && e.stack || e).slice(0, 400)); }
    console.log('PASS:'); pass.forEach(p => console.log('  ✓', p));
    console.log('FAIL:'); fail.length ? fail.forEach(p => console.log('  ✗', p)) : console.log('  (none)');
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
