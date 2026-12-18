// ============================================================
// BUDDY STEAL — walking past (or onto) a rival who holds a buddy takes it.
//
// Reported: "When a player passes someone else that has a buddy, they should
// just steal the buddy." No offer, no minigame. This checks:
//   1. a person passing a holder takes the buddy mid-move, the buddy HOPS
//      (a stand-in in flight, the victim's own follower hidden meanwhile), a
//      toast names who stole from whom, and the move carries on
//   2. a bot passing a holder does exactly the same
//   3. landing on a holder with full hands: the stolen buddy is kept and the
//      thief's OLDEST lets go; a victim with two loses the more valuable one
//   4. one steal per move: passing two holders takes only from the first
//   5. nothing is left behind in the scene, and no page errors
// usage: node buddysteal.js     (writes qa/shot-buddysteal-*.png)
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
    page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
    page.on('console', m => {
        if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('CONSOLE: ' + m.text());
    });
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.startRun({ mode: 'pass', map: 'city_circuit', players: 3 }));
    let ready = false;
    for (let i = 0; i < 400 && !ready; i++) {
        ready = await page.evaluate(async () => {
            try { (await import('/src/engine/Renderer.js')).skipFlyover(); } catch (e) {}
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return window.__QA.snapshot().gameState === 'PRE_ROLL';
        }).catch(() => false);
        if (ready) break;
        await page.evaluate(() => window.__QA.step()).catch(() => {});
        await page.waitForTimeout(140);
    }
    ok('boot: three-seat City match at the roll', ready);

    // A clean board between scenarios: nothing queued, no modal, no buddy on
    // the map, a plain coin road r1..r7, and the seats placed by the scenario.
    // `seats` maps seat → { pos, allies: [types], bot }. Seats not named are
    // parked well off the road. Every held buddy gets a real follower model, so
    // the hop has something to hide.
    const setup = (seats, mover) => page.evaluate(async ({ seats, mover }) => {
        const M  = await import('/src/ui/ModalManager.js');
        const D  = await import('/src/core/Director.js');
        const R  = await import('/src/engine/Renderer.js');
        const SP = await import('/src/engine/SetPieces.js');
        const GC = await import('/src/core/GameController.js');
        const { state } = await import('/src/core/GameState.js');
        const { ALLIES, ALLY_TURNS } = await import('/src/config/GameConfig.js');
        D.reset(); R.getActiveAnims().length = 0; SP.clearSetPieces();
        R.endCinematic(); M.closeAllModals();
        const arr = document.getElementById('ally-arrival'); if (arr) arr.style.display = 'none';
        document.getElementById('toast-box')?.replaceChildren();
        state.allyOnMap = null; R.removeAllyMarker();
        state.activeContracts = [];
        ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'].forEach(id => { state.board[id] = { type: 'coin' }; });
        const far = Object.entries(GC.stepsFrom('r1')).filter(([, d]) => d >= 18).map(([id]) => id);
        state.players.forEach((p, i) => {
            p.allies.forEach(a => { if (a.mesh) R.getScene().remove(a.mesh); });
            p.allies = [];
            const s = seats[i];
            p.isBot = false;   // set after the round card, so no bot rolls on its own
            p.pos = s ? s.pos : far[i * 3];
            p.prevPos = null;
            p.mesh.position.copy(R.getPos(p.pos));
        });
        state.players.forEach((p, i) => {
            const s = seats[i]; if (!s) return;
            (s.allies || []).forEach(t => {
                const mesh = R.attachAllyMesh(p, p.allies.length, t);
                p.allies.push({ type: t, turnsRemaining: ALLY_TURNS, shieldCharges: ALLIES[t].shieldCharges || 0, mesh });
            });
        });
        state.activePlayer = mover;
        GC.startPreRoll();
        // startPreRoll raises the round's buddy report; it would hide the board.
        await new Promise(r => setTimeout(r, 300));
        M.closeAllModals();
        const card = document.getElementById('ally-arrival'); if (card) card.style.display = 'none';
        state.players.forEach((p, i) => { p.isBot = !!(seats[i] && seats[i].bot); });
        state.cameraState = 'FOLLOW';
        R.snapCameraToActive();
        return true;
    }, { seats, mover });

    // Followers in the scene: every 0.55-scale character model that is shown.
    const followers = () => page.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const shown = R.getScene().children.filter(o => o.visible && Math.abs(o.scale.x - 0.55) < 0.01 && o.type === 'Group').length;
        const held = state.players.reduce((n, p) => n + p.allies.filter(a => a.mesh).length, 0);
        return { shown, held, total: R.getScene().children.length };
    });

    // Walk `mover` `steps` and watch: the first moment the toast says "stole",
    // what the scene looked like then, and how the walk ended.
    const walk = (mover, steps, shotMid) => page.evaluate(async ({ mover, steps, shotMid }) => {
        const GC = await import('/src/core/GameController.js');
        const R  = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const p = state.players[mover];
        const before = R.getScene().children.length;
        const hidden0 = state.players.map(q => q.allies.map(a => a.mesh && a.mesh.visible));
        GC.moveThroughGraph(p, steps);
        let toast = null, mid = null, modal = false;
        for (let i = 0; i < 160; i++) {
            await new Promise(r => setTimeout(r, 40));
            const m = document.getElementById('ally-steal-modal');
            if (m && getComputedStyle(m).display !== 'none') modal = true;
            const t = [...(document.getElementById('toast-box')?.children || [])].map(e => e.textContent).find(s => /stole/.test(s));
            if (t && !toast) {
                toast = t;
                mid = { at: p.pos, added: R.getScene().children.length - before,
                        victimHidden: state.players.some((q, k) => k !== mover && q.allies.some(a => a.mesh && !a.mesh.visible)),
                        thiefHasYet: p.allies.length };
                mid.names = state.players.map(q => q.name);
                if (shotMid) return { toast, mid, modal, early: true };
            }
            if (toast && state.gameState !== 'MOVING' && p.pos !== mid.at && i > 40) break;
        }
        return { toast, mid, modal, hidden0 };
    }, { mover, steps, shotMid });

    const finish = (mover, target) => page.evaluate(async ({ mover, target }) => {
        const { state } = await import('/src/core/GameState.js');
        const p = state.players[mover];
        for (let i = 0; i < 100; i++) {
            if (p.pos === target && state.gameState !== 'MOVING') break;
            await new Promise(r => setTimeout(r, 100));
        }
        await new Promise(r => setTimeout(r, 1500));   // the victim's old follower floats off
        return { pos: p.pos, gs: state.gameState,
                 allies: state.players.map(q => q.allies.map(a => a.type)),
                 meshes: state.players.map(q => q.allies.every(a => !!a.mesh)),
                 claimed: p.alliesClaimed };
    }, { mover, target });

    // ---------------------------------------------------------------
    // 1. A person walks past a holder.
    // ---------------------------------------------------------------
    await setup({ 0: { pos: 'r1' }, 1: { pos: 'r3', allies: ['banker'] } }, 0);
    await page.waitForTimeout(400);
    const f0 = await followers();
    const w1 = await walk(0, 4, true);
    await page.waitForTimeout(260);
    await page.screenshot({ path: path.join(__dirname, 'shot-buddysteal-mid.png') });
    ok('person: the toast names who stole from whom',
        !!w1.toast && w1.toast.includes(`${w1.mid.names[0]} stole ${w1.mid.names[1]}'s buddy`), JSON.stringify(w1.toast));
    ok('person: it happens on the rival\'s own square, mid-move', w1.mid && w1.mid.at === 'r3', JSON.stringify(w1.mid));
    ok('person: the hop is in flight — a stand-in and a ring are in the scene', w1.mid && w1.mid.added >= 2, JSON.stringify(w1.mid));
    ok('person: the victim\'s own follower is hidden during the hop, never in two places', w1.mid && w1.mid.victimHidden, JSON.stringify(w1.mid));
    ok('person: no offer and no minigame', !w1.modal);
    const r1 = await finish(0, 'r5');
    // The landing card hides the board; put it away for the "after" picture.
    await page.evaluate(async () => {
        (await import('/src/ui/ModalManager.js')).closeAllModals();
        const { state } = await import('/src/core/GameState.js');
        state.cameraState = 'FOLLOW';
        (await import('/src/engine/Renderer.js')).snapCameraToActive();
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(__dirname, 'shot-buddysteal-after.png') });
    ok('person: the buddy moved to the mover', r1.allies[0].join() === 'banker' && r1.allies[1].length === 0, JSON.stringify(r1));
    ok('person: the mover\'s follower model is there', r1.meshes[0], JSON.stringify(r1));
    ok('person: the walk carried on to the end of the roll', r1.pos === 'r5', JSON.stringify(r1));
    const f1 = await followers();
    ok('person: nothing left behind — one shown follower per held buddy, stand-in gone',
        f1.shown === f1.held && f1.held === f0.held, `${JSON.stringify(f0)} → ${JSON.stringify(f1)}`);

    // ---------------------------------------------------------------
    // 2. A bot walks past a holder.
    // ---------------------------------------------------------------
    await setup({ 1: { pos: 'r1', bot: true }, 2: { pos: 'r2', allies: ['vendor'] } }, 1);
    await page.waitForTimeout(400);
    const w2 = await walk(1, 4, false);
    const r2 = await finish(1, 'r5');
    ok('bot: passing a holder takes the buddy too', r2.allies[1].join() === 'vendor' && r2.allies[2].length === 0, JSON.stringify(r2));
    ok('bot: with the same toast', !!w2.toast && w2.toast.includes(`${w2.mid.names[1]} stole ${w2.mid.names[2]}'s buddy`), JSON.stringify(w2.toast));
    ok('bot: on the rival\'s square, and the walk carries on', w2.mid && w2.mid.at === 'r2' && r2.pos === 'r5', JSON.stringify({ mid: w2.mid, pos: r2.pos }));

    // ---------------------------------------------------------------
    // 3. Landing on a holder, hands already full.
    // ---------------------------------------------------------------
    await setup({ 0: { pos: 'r1', allies: ['cabbie', 'vendor'] }, 2: { pos: 'r3', allies: ['banker', 'bodyguard'] } }, 0);
    await page.waitForTimeout(400);
    const claimed0 = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.players[0].alliesClaimed);
    const w3 = await walk(0, 2, false);
    const r3 = await finish(0, 'r3');
    ok('land: landing on a holder takes a buddy', !!w3.toast && r3.allies[2].length === 1, JSON.stringify(r3));
    ok('land: the victim loses the more valuable one (bodyguard over banker)', r3.allies[2].join() === 'banker', JSON.stringify(r3.allies));
    ok('land: full hands keep the stolen buddy and let the oldest go', r3.allies[0].join() === 'vendor,bodyguard', JSON.stringify(r3.allies));
    ok('land: it counts as a buddy gained', r3.claimed === claimed0 + 1, `${claimed0} → ${r3.claimed}`);
    const f3 = await followers();
    ok('land: one shown follower per held buddy', f3.shown === f3.held, JSON.stringify(f3));

    // ---------------------------------------------------------------
    // 4. One per move.
    // ---------------------------------------------------------------
    await setup({ 0: { pos: 'r1' }, 1: { pos: 'r2', allies: ['investor'] }, 2: { pos: 'r4', allies: ['cabbie'] } }, 0);
    await page.waitForTimeout(400);
    await walk(0, 4, false);
    const r4 = await finish(0, 'r5');
    ok('one per move: passing two holders takes only from the first',
        r4.allies[0].join() === 'investor' && r4.allies[1].length === 0 && r4.allies[2].join() === 'cabbie'
        && r4.pos === 'r5' && r4.gs !== 'MOVING', JSON.stringify(r4));

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`BUDDYSTEAL ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
