// ============================================================
// BUDDYREVEAL — what Caleb asked for on Dec 21:
//   "after a buddy is won, show their 3d model with a screen that tells you
//    what exactly the buddy does" and "optimize this to make people want
//    buddies". So:
//   a. a buddy claimed from the board raises the BUDDY WON card: the buddy's
//      real figure on a live 3D canvas (non-blank pixels), its name, the plain
//      description, "5 of your turns". A person's card waits for the tap and
//      play goes on after it; a bot's card goes by itself after >= 3 s.
//      The encounter modal says the same things before the fight.
//   b. every power shows a callout when it pays: Vendor +2 on a coin space,
//      Banker +4 on 23 coins at round end, Bodyguard blocked (2 left), Investor
//      x2 bounty, Cabbie ride. Amounts checked against the coins moved.
//   c. ALLY_TURNS is 5 and a buddy goes after 5 of its holder's turns (the turn
//      it was won on does not count).
//   d. the card on Tidal Isles too, and no page errors.
// usage: node buddyreveal.js     (writes qa/shot-buddyreveal-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-buddyreveal-${name}.png`) });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function boot(browser, map, errors) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    page.on('pageerror', e => errors.push(`[${map}] ` + e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(m => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, players: 4, rounds: 12 }), map);
    let st = '';
    for (let i = 0; i < 400; i++) {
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
    return { page, ready: st === 'READY' };
}

// Clean slate: nothing queued, no modal, no card, no buddies anywhere.
const reset = page => page.evaluate(async () => {
    const M  = await import('/src/ui/ModalManager.js');
    const D  = await import('/src/core/Director.js');
    const R  = await import('/src/engine/Renderer.js');
    const SP = await import('/src/engine/SetPieces.js');
    const BW = await import('/src/ui/BuddyWonCard.js');
    const { state } = await import('/src/core/GameState.js');
    D.reset(); R.getActiveAnims().length = 0; SP.clearSetPieces();
    R.endCinematic(); M.closeAllModals(); BW.hideNow();
    const arr = document.getElementById('ally-arrival'); if (arr) arr.style.display = 'none';
    state.allyOnMap = null; R.removeAllyMarker();
    state.players.forEach(p => { p.allies.forEach(a => a.mesh && R.getScene().remove(a.mesh)); p.allies = []; });
    state.activeContracts = [];
    state.boardEvent = null;
    state.mgContext = null;
});

// Put the buddy on `node`, the mover one step before it, everyone else far off,
// and walk one step. Returns once the walk has started.
const stepOnto = (page, seat, from, node, type) => page.evaluate(async ({ seat, from, node, type }) => {
    const { state } = await import('/src/core/GameState.js');
    const GC = await import('/src/core/GameController.js');
    const R  = await import('/src/engine/Renderer.js');
    state.board[from] = { type: 'coin' };
    state.board[node] = { type: 'coin' };
    const far = Object.entries(GC.stepsFrom(from)).filter(([, d]) => d >= 18).map(([id]) => id);
    state.players.forEach((p, i) => {
        if (i === seat) return;
        p.pos = far[i * 3] || far[0]; p.prevPos = null; R.placeToken(p, p.pos);
    });
    const p = state.players[seat];
    p.pos = from; p.prevPos = null; R.placeToken(p, from);
    state.allyOnMap = { nodeId: node, allyType: type, roundsLeft: 3 };
    R.placeAllyMarker(node, type);
    state.activePlayer = seat;
    state.totalTurns = 1;      // mid-round: finishing this turn starts no round minigame
    state.cameraState = 'FOLLOW'; R.snapCameraToActive();
    state.gameState = 'MOVING';
    GC.moveThroughGraph(p, 1);
}, { seat, from, node, type });

// Drive the buddy fight with the harness and hand the win to `seat`.
// Stops the moment the BUDDY WON card is up.
async function fightUntilCard(page, seat, budgetMs = 150000) {
    await page.evaluate(() => window.__QA.bind());
    const t0 = Date.now();
    let roster = null, forced = false, card = false;
    while (Date.now() - t0 < budgetMs) {
        const r = await page.evaluate(async seat => {
            const vis = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== 'none'; };
            const { state } = await import('/src/core/GameState.js');
            const M = await import('/src/claw-core/minigames/MinigameManager.js');
            // Checked AFTER the awaits, right before anything is pressed: the
            // card can come up while a module import yields, and the harness's
            // step() would otherwise tap a person's card away unseen.
            if (vis('buddy-won')) return { card: true };
            const ro = M.roster();
            let forced = false;
            if (state.mgActive && state.mgContext === 'ally_claim') {
                const slot = ro.indexOf(seat);
                if (slot >= 0) { M.winMinigame(slot); forced = true; }
            } else {
                window.__QA.step();
            }
            return { card: false, roster: ro.length ? ro : null, forced, ctx: state.mgContext, gs: state.gameState };
        }, seat).catch(e => ({ err: String(e) }));
        if (r.roster && !roster) {
            roster = r.roster;
            await page.evaluate(() => { if (window.__rnd) { Math.random = window.__rnd; window.__rnd = null; } });
        }
        if (r.forced) forced = true;
        if (r.card) { card = true; break; }
        await sleep(r.forced ? 400 : 250);
    }
    await page.evaluate(() => { window.__QA.unbind && window.__QA.unbind(); if (window.__rnd) { Math.random = window.__rnd; window.__rnd = null; } });
    return { card, roster, forced, ms: Date.now() - t0 };
}

const cardRead = page => page.evaluate(() => {
    const el = document.getElementById('buddy-won');
    const t = id => (document.getElementById(id) || {}).textContent || '';
    const S = window.__buddyWon || {};
    const sample = S.sample ? S.sample() : { pixels: 0 };
    return {
        shown: !!el && getComputedStyle(el).display !== 'none',
        tag: t('bw-tag'), who: t('bw-who'), name: t('bw-name'), does: t('bw-does'), eg: t('bw-eg'), stay: t('bw-stay'),
        bot: !!el && el.classList.contains('bot'),
        btn: !!document.getElementById('btn-buddy-won') && getComputedStyle(document.getElementById('btn-buddy-won')).display !== 'none',
        mode: S.mode, sample, error: S.error,
    };
});

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const errors = [];
    const { page, ready } = await boot(browser, 'city_circuit', errors);
    ok('a four-seat City match reaches P1\'s first roll', ready);

    // ---------------------------------------------------------------
    // c (part). The numbers.
    // ---------------------------------------------------------------
    const cfg = await page.evaluate(async () => {
        const C = await import('/src/config/GameConfig.js');
        return { turns: C.ALLY_TURNS, per: C.BANKER_PER, banker: C.ALLIES.banker.desc,
                 descs: Object.fromEntries(Object.entries(C.ALLIES).map(([k, v]) => [k, v.desc])) };
    });
    ok('ALLY_TURNS is 5', cfg.turns === 5, String(cfg.turns));
    ok('the Banker pays 1 coin per 5 held, and says so', cfg.per === 5 && /every 5 you are holding/.test(cfg.banker), cfg.banker);

    // ---------------------------------------------------------------
    // a1. P1 reaches the buddy: the encounter says what it is, then the card.
    // ---------------------------------------------------------------
    await reset(page);
    await stepOnto(page, 0, 'r7', 'r8', 'vendor');
    let enc = null;
    for (let i = 0; i < 60 && !enc; i++) {
        enc = await page.evaluate(() => {
            const m = document.getElementById('ally-encounter-modal');
            if (!m || getComputedStyle(m).display === 'none') return null;
            return { text: m.innerText.replace(/\s+/g, ' ') };
        });
        if (!enc) await sleep(200);
    }
    ok('encounter: the player reaching the buddy is offered the fight', !!enc);
    await sleep(300);
    await shot(page, 'encounter');
    ok('encounter: it says what the buddy does and how long the winner keeps it',
        !!enc && enc.text.includes(cfg.descs.vendor) && /keeps them for 5 of their turns/.test(enc.text), enc && enc.text);
    await page.evaluate(() => document.getElementById('btn-ally-claim')?.click());
    const fa = await fightUntilCard(page, 0);
    ok('claim: every seat is in the fight', !!fa.roster && [0, 1, 2, 3].every(s => fa.roster.includes(s)), JSON.stringify(fa.roster));
    ok('claim: the win raises the BUDDY WON card', fa.card, JSON.stringify(fa));
    await sleep(900);    // let the figure turn a little for the picture
    const ca = await cardRead(page);
    await shot(page, 'won-city');
    ok('card: the buddy\'s figure is drawn live on its own canvas (non-blank pixels)',
        ca.sample.pixels > 1500 && ca.mode === 'live', JSON.stringify({ sample: ca.sample, mode: ca.mode, err: ca.error }));
    ok('card: the right buddy and what it does, in plain words',
        /STREET VENDOR/.test(ca.name) && ca.does === cfg.descs.vendor && /5 instead of 3/.test(ca.eg), JSON.stringify(ca));
    ok('card: "Stays with you for 5 of your turns"', /Stays with you for 5 of your turns/.test(ca.stay), ca.stay);
    ok('card: it names the winner', /new buddy/.test(ca.who) && ca.tag === 'BUDDY WON', `${ca.tag} / ${ca.who}`);
    ok('card: a person\'s card has a button and no auto timer', ca.btn && !ca.bot, JSON.stringify({ btn: ca.btn, bot: ca.bot }));
    await sleep(4200);
    const still = await page.evaluate(() => getComputedStyle(document.getElementById('buddy-won')).display !== 'none');
    ok('card: a person\'s card waits for the tap (still up after 4 s)', still);
    const before = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        window.__turns0 = state.totalTurns;
        return { turns: state.totalTurns, gs: state.gameState, fresh: state.players[0].allies.map(a => a.fresh) };
    });
    await page.evaluate(() => document.getElementById('btn-buddy-won').click());
    await page.evaluate(() => window.__QA.bind());
    let after = null;
    for (let i = 0; i < 80; i++) {
        after = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            // Whatever the landing shows next (its result card) is pressed through.
            if (state.totalTurns === window.__turns0) window.__QA.step();
            const el = document.getElementById('buddy-won');
            return { card: getComputedStyle(el).display !== 'none', turns: state.totalTurns, gs: state.gameState,
                     active: state.activePlayer, allies: state.players[0].allies.map(a => ({ t: a.type, left: a.turnsRemaining, fresh: a.fresh })) };
        });
        if (after.turns > before.turns) break;
        await sleep(250);
    }
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    ok('tap: the card comes down and play goes on (the turn finishes)', !after.card && after.turns > before.turns, JSON.stringify({ before, after }));
    ok('P1 holds the Vendor', after.allies.length === 1 && after.allies[0].t === 'vendor', JSON.stringify(after.allies));

    // ---------------------------------------------------------------
    // c. Five of the holder's turns. Won on P1's own turn, so that turn did
    // not count: 5 left now. Then each of P1's turns takes one.
    // ---------------------------------------------------------------
    const clock = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        (await import('/src/core/Director.js')).pause();     // hold the bots still
        const p = state.players[0];
        const seen = [p.allies[0] ? p.allies[0].turnsRemaining : null];
        for (let i = 0; i < 5; i++) { GC.tickAllyTurns(0); seen.push(p.allies[0] ? p.allies[0].turnsRemaining : 'gone'); }
        (await import('/src/core/Director.js')).resume();
        return seen;
    });
    ok('clock: 5 turns left once the claim turn ends, one off per holder turn, gone after the 5th',
        JSON.stringify(clock) === JSON.stringify([5, 4, 3, 2, 1, 'gone']), JSON.stringify(clock));

    // ---------------------------------------------------------------
    // a2. A bot wins it: the card goes by itself, after a readable beat.
    // ---------------------------------------------------------------
    await reset(page);
    await page.evaluate(() => { window.__rnd = Math.random; Math.random = () => 0.01; });   // the bot takes the fight
    await stepOnto(page, 1, 'r16', 'r17', 'banker');
    const fb = await fightUntilCard(page, 1);
    ok('bot claim: every seat is in the fight, the player included', !!fb.roster && [0, 1, 2, 3].every(s => fb.roster.includes(s)), JSON.stringify(fb.roster));
    ok('bot claim: the bot\'s win raises the card too', fb.card, JSON.stringify(fb));
    const cb = await cardRead(page);
    const ctx = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.players[1].allies.map(a => ({ t: a.type, fresh: a.fresh })));
    ok('bot card: the Banker, its numbers, and no button', /BANKER/.test(cb.name) && /every 5 you are holding/.test(cb.does) && cb.bot && !cb.btn,
        JSON.stringify({ name: cb.name, does: cb.does, bot: cb.bot, btn: cb.btn }));
    const t0 = Date.now();
    let gone = false;
    for (let i = 0; i < 40 && !gone; i++) {
        gone = await page.evaluate(() => getComputedStyle(document.getElementById('buddy-won')).display === 'none');
        if (!gone) await sleep(200);
    }
    const heldMs = Date.now() - t0 + 0;
    const shownFor = await page.evaluate(() => (window.__buddyWon && window.__buddyWon.heldMs) || -1);
    ok('bot card: closes by itself after a readable beat (>= 3 s)', gone && shownFor >= 3000, `gone=${gone} shown ${shownFor} ms (waited ${heldMs})`);
    ok('bot card: the bot holds the Banker (won on its own turn, so that turn will not count)', ctx.length === 1 && ctx[0].t === 'banker' && ctx[0].fresh === true, JSON.stringify(ctx));

    // ---------------------------------------------------------------
    // b. Every power shows itself when it pays.
    // ---------------------------------------------------------------
    await reset(page);
    await page.evaluate(async () => (await import('/src/core/Director.js')).pause());
    const pw = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const { ALLIES, ALLY_TURNS } = await import('/src/config/GameConfig.js');
        const GC = await import('/src/core/GameController.js');
        const CT = await import('/src/core/Contracts.js');
        const R  = await import('/src/engine/Renderer.js');
        const log = window.__buddyPower;
        const p = state.players[0];
        state.players.forEach(q => { q.isBot = q.id !== 0; });
        const give = t => { p.allies = [{ type: t, turnsRemaining: ALLY_TURNS, shieldCharges: ALLIES[t].shieldCharges || 0, mesh: null }]; };
        const last = () => log[log.length - 1] || {};
        const live = () => document.querySelectorAll('.bp-callout').length;
        const out = {};
        state.activePlayer = 0;
        p.pos = 'r2'; R.placeToken(p, 'r2');
        state.cameraState = 'FOLLOW'; R.snapCameraToActive();
        state.board.r2 = { type: 'coin' };

        // Vendor
        p.allies = []; p.coins = 0; GC.resolveSpaceEffect(p, 'coin', state.board.r2);
        const plain = p.coins;
        give('vendor'); p.coins = 0; const n0 = log.length;
        GC.resolveSpaceEffect(p, 'coin', state.board.r2);
        out.vendor = { plain, withBuddy: p.coins, text: last().text, fired: log.length - n0, live: live() };
        return out;
    });
    await sleep(380);
    await shot(page, 'vendor-callout');
    ok('Vendor: a coin space pays +2 more', pw.vendor.withBuddy === pw.vendor.plain + 2, `${pw.vendor.plain} → ${pw.vendor.withBuddy}`);
    ok('Vendor: and the callout says "🌮 Vendor +2" on the board', pw.vendor.fired === 1 && /🌮 Vendor \+2/.test(pw.vendor.text) && pw.vendor.live >= 1, JSON.stringify(pw.vendor));

    const pw2 = await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const { ALLIES, ALLY_TURNS } = await import('/src/config/GameConfig.js');
        const GC = await import('/src/core/GameController.js');
        const CT = await import('/src/core/Contracts.js');
        const log = window.__buddyPower;
        const p = state.players[0];
        const give = t => { p.allies = [{ type: t, turnsRemaining: ALLY_TURNS, shieldCharges: ALLIES[t].shieldCharges || 0, mesh: null }]; };
        const since = n => log.slice(n).map(e => e.text);
        const out = {};

        // Banker: 23 coins at round end → +4.
        state.players.forEach(q => { q.allies = []; });
        give('banker'); p.coins = 23; state.activeContracts = [];
        let n = log.length;
        GC.onRoundEnd();
        out.banker = { coins: p.coins, texts: since(n) };

        // Bodyguard: a fine is blocked, 2 left.
        give('bodyguard'); p.coins = 20;
        state.board.r2 = { type: 'lose' };
        n = log.length;
        const msg = GC.resolveSpaceEffect(p, 'lose', state.board.r2);
        out.bodyguard = { coins: p.coins, charges: p.allies[0] ? p.allies[0].shieldCharges : 0, texts: since(n), msg };

        // Investor: a Bounty claimed pays double.
        give('investor'); p.coins = 0; state.investorUsedThisRound = state.players.map(() => false);
        state.bountyRewardMult = 1; state.boardEvent = null;
        state.activeContracts = [{ id: 'qa', icon: '🎯', desc: 'QA bounty', reward: 12, type: 'qa_bounty', param: null, _prog: state.players.map(() => 0) }];
        state.contractPool = [];
        n = log.length;
        CT.checkContract(p, 'qa_bounty');
        out.investor = { coins: p.coins, texts: since(n) };

        // Cabbie: the ride (a bot's, which needs no picker).
        state.players[1].allies = [{ type: 'cabbie', turnsRemaining: ALLY_TURNS, shieldCharges: 0, mesh: null }];
        state.players[1].cabbieUsedThisRound = false;
        n = log.length;
        GC.activateCabbie(1);
        out.cabbie = { texts: since(n), used: state.players[1].cabbieUsedThisRound };
        p.allies = []; state.players[1].allies = [];
        return out;
    });
    ok('Banker: 23 coins at round end pays +4', pw2.banker.coins === 27, String(pw2.banker.coins));
    ok('Banker: with a "💼 Banker +4" callout', pw2.banker.texts.some(t => /💼 Banker \+4/.test(t)), JSON.stringify(pw2.banker.texts));
    ok('Bodyguard: a fine costs a block, not coins, 2 left', pw2.bodyguard.coins === 20 && pw2.bodyguard.charges === 2, JSON.stringify(pw2.bodyguard));
    ok('Bodyguard: with a "🦺 Bodyguard blocked · 2 left" callout', pw2.bodyguard.texts.some(t => /🦺 Bodyguard blocked · 2 left/.test(t)), JSON.stringify(pw2.bodyguard.texts));
    ok('Investor: a 12-coin Bounty pays 24', pw2.investor.coins === 24, String(pw2.investor.coins));
    ok('Investor: with a "📈 Investor ×2 bounty" callout', pw2.investor.texts.some(t => /📈 Investor ×2 bounty · \+12/.test(t)), JSON.stringify(pw2.investor.texts));
    ok('Cabbie: the ride shows a callout', pw2.cabbie.used && pw2.cabbie.texts.some(t => /🚕 Cabbie ride/.test(t)), JSON.stringify(pw2.cabbie));
    await sleep(400);
    await shot(page, 'callouts');

    // Mirrored: the callout and the card are Fx effects, so a phone that joined
    // plays the same thing from the same data.
    const mir = await page.evaluate(async () => {
        const Fx = await import('/src/engine/Fx.js');
        return { won: Fx.FX_NAMES.includes('buddyWon'), power: Fx.FX_NAMES.includes('buddyPower') };
    });
    ok('online: the card and the callouts are Fx effects (mirrored to every phone)', mir.won && mir.power, JSON.stringify(mir));

    // Reduce motion: a still frame, no loop.
    const calm = await page.evaluate(async () => {
        const S = await import('/src/core/Settings.js');
        const BW = await import('/src/ui/BuddyWonCard.js');
        const was = S.get('reduceMotion');
        S.set('reduceMotion', true);
        const f0 = window.__buddyWon.frames;
        BW.show({ seat: 0, type: 'investor' }, () => {});
        await new Promise(r => setTimeout(r, 700));
        const res = { mode: window.__buddyWon.mode, frames: window.__buddyWon.frames - f0, px: window.__buddyWon.sample().pixels };
        BW.hideNow();
        S.set('reduceMotion', was);
        return res;
    });
    ok('reduce motion: one still frame of the figure, no animation loop', calm.mode === 'still' && calm.frames <= 2 && calm.px > 1500, JSON.stringify(calm));
    const torn = await page.evaluate(() => ({ open: window.__buddyWon.open, mode: window.__buddyWon.mode }));
    ok('the stage is thrown away when the card closes', !torn.open && torn.mode === 'off', JSON.stringify(torn));
    await page.evaluate(async () => (await import('/src/core/Director.js')).resume());
    await page.close();

    // ---------------------------------------------------------------
    // d. Tidal Isles.
    // ---------------------------------------------------------------
    const isl = await boot(browser, 'tidal_isles', errors);
    ok('a four-seat Tidal Isles match reaches P1\'s first roll', isl.ready);
    await isl.page.evaluate(async () => {
        const Fx = await import('/src/engine/Fx.js');
        window.__isleDone = false;
        Fx.play('buddyWon', { seat: 0, type: 'bodyguard' }, () => { window.__isleDone = true; });
    });
    await sleep(1000);
    const ci = await cardRead(isl.page);
    await shot(isl.page, 'won-isles');
    ok('isles: the card is up with a live figure', ci.shown && ci.sample.pixels > 1500, JSON.stringify({ sample: ci.sample, mode: ci.mode }));
    ok('isles: the Bodyguard, what it does, 5 turns', /BODYGUARD/.test(ci.name) && /Blocks your next 3 hits/.test(ci.does) && /5 of your turns/.test(ci.stay), JSON.stringify(ci));
    await isl.page.evaluate(() => document.getElementById('btn-buddy-won').click());
    await sleep(300);
    const doneI = await isl.page.evaluate(() => window.__isleDone);
    ok('isles: the tap hands back', doneI);

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(`BUDDYREVEAL ${pass.length}/${pass.length + fail.length}`);
    pass.forEach(m => console.log('  PASS ' + m));
    fail.forEach(m => console.log('  FAIL ' + m));
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
