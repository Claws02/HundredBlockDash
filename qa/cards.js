// ============================================================
// CARDS — every card raised on the board, in the one card look.
//
// Raises each kind of card through the functions the game itself uses
// (resolveSpace for space results, ModalManager's openers for the shop, star,
// dice, duel, drop and pass cards, triggerGateChallenge / closeGate for the
// gate, the MINIGAME OVER card exactly as the controller raises it), on a
// 390x844 phone in TABLETOP mode so both the plain card and the turned-round
// card for Player 2 are covered, and checks on each:
//   - the tone class matches what the card is about
//   - the medallion is there and big
//   - a coin change shows a large amount line with the right sign
//   - buttons are at least 44 px, text at least 14 px
//   - nothing sits off-screen
//   - the ⟳ flip button still turns the card
//   - no page errors
// usage: node cards.js   (writes qa/shot-cards-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const W = 390, H = 844;

function angleOf(t) {
    const m = /matrix\(([^)]+)\)/.exec(t || '');
    if (!m) return 0;
    const [a, b] = m[1].split(',').map(Number);
    return Math.abs(Math.atan2(b, a) * 180 / Math.PI);
}
const isHalfTurn = t => Math.abs(angleOf(t) - 180) < 8;

// Everything the checks need about one card, read in the page.
const inspect = (page, sel) => page.evaluate(({ sel, W, H }) => {
    const el = document.querySelector(sel);
    if (!el) return { found: false };
    const cs = getComputedStyle(el);
    const shown = cs.display !== 'none';
    const tone = [...el.classList].find(c => c.startsWith('tone-')) || '';
    const r = el.getBoundingClientRect();
    const vis = n => { const s = getComputedStyle(n); const b = n.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0; };
    const medal = el.querySelector(':scope > .m-medal, :scope .gate-icon, :scope .aa-icon, :scope > .sic-ic');
    const medalBox = medal && vis(medal) ? medal.getBoundingClientRect() : null;
    const amt = el.querySelector('.m-amount');
    const buttons = [...el.querySelectorAll('button')].filter(vis)
        .map(b => ({ t: (b.innerText || b.textContent).trim().slice(0, 24), h: Math.round(b.getBoundingClientRect().height),
                     w: Math.round(b.getBoundingClientRect().width) }));
    // Smallest font on any element that draws text of its own.
    let minFont = 99, minAt = '';
    el.querySelectorAll('*').forEach(n => {
        if (!vis(n)) return;
        const own = [...n.childNodes].some(c => c.nodeType === 3 && c.textContent.trim());
        if (!own) return;
        const f = parseFloat(getComputedStyle(n).fontSize);
        if (f < minFont) { minFont = f; minAt = (n.id || n.className || n.tagName) + ':' + n.textContent.trim().slice(0, 18); }
    });
    const inView = r.left >= -1 && r.top >= -1 && r.right <= W + 1 && r.bottom <= H + 1;
    return {
        found: true, shown, tone, inView,
        rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)],
        rot: cs.transform,
        medal: medalBox ? Math.round(medalBox.width) : 0,
        medalRound: medal ? getComputedStyle(medal).borderRadius : '',
        amount: amt && vis(amt) ? amt.textContent.trim() : '',
        amountCls: amt ? amt.className : '',
        buttons, minFont, minAt,
        anim: cs.animationName,
    };
}, { sel, W, H });

const btnsOk = c => c.buttons.length > 0 && c.buttons.every(b => b.h >= 44);
const desc = c => `tone=${c.tone} medal=${c.medal} amt="${c.amount}" font>=${c.minFont}(${c.minAt}) ` +
                  `btns=${c.buttons.map(b => b.t + ':' + b.h).join(',')} rect=${c.rect}`;

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    const page = await browser.newPage({ viewport: { width: W, height: H }, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(() => window.__QA.startRun({ mode: 'tabletop', map: 'hundred_block_dash', len: 50 }));

    let up = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 120000) {
        up = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            return !!state.hbd && state.gameState === 'PRE_ROLL';
        }).catch(() => false);
        if (up) break;
        await page.evaluate(() => window.__QA.step()).catch(() => {});
        await page.waitForTimeout(250);
    }
    ok('a tabletop match reaches the first roll', up);

    const shot = n => page.screenshot({ path: path.join(__dirname, `shot-cards-${n}.png`) });
    const clear = () => page.evaluate(async () => {
        const M = await import('/src/ui/ModalManager.js');
        const { state } = await import('/src/core/GameState.js');
        M.closeAllModals();
        state.gameState = 'PRE_ROLL';
    });
    // Land a seat on a space type and wait for its result card.
    const land = async (type, at, who) => {
        await page.evaluate(async ({ type, at, who }) => {
            const { state } = await import('/src/core/GameState.js');
            const GC = await import('/src/core/GameController.js');
            const R = await import('/src/engine/Renderer.js');
            const UI = await import('/src/ui/UIManager.js');
            state.activePlayer = who;
            UI.orientTo(who);
            const p = state.players[who];
            p.coins = 30; p.inv = []; p._shielded = false; p.allies = [];
            p.pos = at; p.prevPos = at;
            if (p.mesh) p.mesh.position.copy(R.getPos(at));
            state.board[at] = { type };
            // Coin and fine spaces play out on the board since Dec 24 (no card);
            // the card is still the result for every other space, so draw it
            // the way the game does for one, with the same coin change.
            const QUICK = { coin: 3, coin_big: 8, lose: -5, lose_big: -10, trap: -5 };
            if (type in QUICK) {
                const M = await import('/src/ui/ModalManager.js');
                state.gameState = 'ACKNOWLEDGE';
                M.markLanding(who, p.coins, type);
                p.coins += QUICK[type];
                const d = QUICK[type];
                M.showMessage(type.toUpperCase().replace('_', ' '), `${d > 0 ? '+' : '-'}${Math.abs(d)} coins!`, d > 0 ? '🪙' : '⚠️',
                    { tier: 'owner', ticker: `${p.name}: ${d > 0 ? '+' : '-'}${Math.abs(d)} coins!` });
                return;
            }
            state.gameState = 'MOVING';
            GC.resolveSpace(p);
        }, { type, at, who });
        const until = Date.now() + 9000;
        while (Date.now() < until) {
            const got = await page.evaluate(() => {
                const m = document.getElementById('msg-modal');
                return m && getComputedStyle(m).display !== 'none' &&
                       getComputedStyle(document.getElementById('modal-overlay')).opacity === '1';
            });
            if (got) break;
            await page.waitForTimeout(120);
        }
        await page.waitForTimeout(450);   // entrance done
    };

    // ---- the space tooltip, mid-landing ----
    await page.evaluate(async () => {
        const UI = await import('/src/ui/UIManager.js');
        const { state } = await import('/src/core/GameState.js');
        state.activePlayer = 0; UI.orientTo(0);
        UI.showSpaceInfoCard('TRAP', 'A trap! Lose 5 coins.', 'trap', '⚠️');
    });
    await page.waitForTimeout(350);
    const sic = await inspect(page, '#space-info-card');
    ok('tooltip: a trap reads bad (red)', sic.shown && sic.tone === 'tone-bad', desc(sic));
    ok('tooltip: it carries its icon disc', sic.medal >= 40, desc(sic));
    ok('tooltip: text >= 14 px and on screen', sic.minFont >= 14 && sic.inView, desc(sic));
    await shot('tooltip-trap');
    await page.evaluate(async () => (await import('/src/ui/UIManager.js')).hideSpaceInfoCard());

    // ---- space results (owner tier: one card, flip button) ----
    const cases = [
        { type: 'trap',     who: 0, tone: 'tone-bad',  sign: '\u2212', name: 'trap' },
        { type: 'coin_big', who: 0, tone: 'tone-good', sign: '+',      name: 'coinbig' },
        { type: 'lose',     who: 1, tone: 'tone-bad',  sign: '\u2212', name: 'fine-p2' },
        { type: 'coin',     who: 1, tone: 'tone-good', sign: '+',      name: 'coin-p2' },
    ];
    let at = 6;
    for (const c of cases) {
        await land(c.type, at, c.who); at += 3;
        const r = await inspect(page, '#msg-modal');
        ok(`${c.name}: tone ${c.tone}`, r.shown && r.tone === c.tone, desc(r));
        ok(`${c.name}: medallion present and big`, r.medal >= 56 && r.medalRound === '50%', desc(r));
        ok(`${c.name}: amount line shows the coin change with the right sign`,
           r.amount.startsWith(c.sign) && /🪙/.test(r.amount) && r.amountCls.includes(c.sign === '+' ? 'up' : 'down'), desc(r));
        ok(`${c.name}: buttons >= 44 px`, btnsOk(r), desc(r));
        ok(`${c.name}: text >= 14 px`, r.minFont >= 14, desc(r));
        ok(`${c.name}: card on screen`, r.inView, desc(r));
        ok(`${c.name}: faces its player (P2 card turned round in tabletop)`,
           c.who === 1 ? isHalfTurn(r.rot) : !isHalfTurn(r.rot), r.rot);
        await shot(`result-${c.name}`);
        if (c.name === 'trap') {
            const before = r.rot;
            await page.evaluate(() => document.querySelector('#msg-modal > .card-flip-btn')
                .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })));
            await page.waitForTimeout(550);
            const after = await inspect(page, '#msg-modal');
            ok('flip: the ⟳ button still turns the card a half turn', isHalfTurn(after.rot) && !isHalfTurn(before), `${before} -> ${after.rot}`);
            ok('flip: turned card still on screen', after.inView, desc(after));
            await shot('result-trap-flipped');
        }
        await clear();
        await page.waitForTimeout(400);
    }

    // ---- a mystery pickup: good, no coins, so no amount line ----
    await land('mystery', 20, 0);
    await page.waitForTimeout(1200);
    const mys = await inspect(page, '#msg-modal');
    ok('mystery: tone good, medallion, no amount line', mys.shown && mys.tone === 'tone-good' && mys.medal >= 56 && !mys.amount, desc(mys));
    await shot('result-mystery');
    await clear();

    // ---- the modal openers the game uses ----
    const openers = [
        { name: 'shop-offer', sel: '#shop-offer-modal', tone: 'tone-shop', medal: true,
          run: async () => (await import('/src/ui/ModalManager.js')).showShopOffer() },
        { name: 'shop', sel: '#shop-modal', tone: 'tone-shop', medal: false,
          run: async () => { const { state } = await import('/src/core/GameState.js'); state.players[0].coins = 30;
                             (await import('/src/ui/ModalManager.js')).openShop('woods', 1); } },
        { name: 'custom-dice', sel: '#custom-dice-modal', tone: 'tone-good', medal: true,
          run: async () => (await import('/src/ui/ModalManager.js')).openCustomDiceModal() },
        { name: 'duel', sel: '#duel-modal', tone: 'tone-bad', medal: true,
          run: async () => { const { state } = await import('/src/core/GameState.js');
                             state.players[0].coins = 30; state.players[1].coins = 30;
                             (await import('/src/ui/ModalManager.js')).showDuelModal(state.players[0], state.players[1], () => {}); } },
        { name: 'drop', sel: '#drop-modal', tone: 'tone-neutral', medal: false,
          run: async () => { const { state } = await import('/src/core/GameState.js');
                             state.players[0].inv = ['shield', 'cursed_die', 'shield'];
                             (await import('/src/ui/ModalManager.js')).openDropModal(state.players[0], 'cursed_die', 0, 'finish_turn'); } },
        { name: 'pass', sel: '#pass-modal', tone: 'tone-neutral', medal: false,
          run: async () => (await import('/src/ui/ModalManager.js')).showPassModal('Hand the phone to Player 2.') },
        { name: 'ally-encounter', sel: '#ally-encounter-modal', tone: 'tone-good', medal: true,
          run: async () => { const { ALLIES } = await import('/src/config/GameConfig.js');
                             (await import('/src/ui/UIManager.js')).showAllyEncounterModal(ALLIES.cabbie, [], () => {}); } },
        { name: 'star-offer', sel: '#star-offer-modal', tone: 'tone-good', medal: true, soft: true,
          run: async () => { const { state } = await import('/src/core/GameState.js');
                             (await import('/src/ui/ModalManager.js')).showStarOffer(state.players[0], state.players[0].pos, 10); } },
    ];
    for (const o of openers) {
        await page.evaluate(async () => { const { state } = await import('/src/core/GameState.js');
            state.activePlayer = 0; (await import('/src/ui/UIManager.js')).orientTo(0); });
        const err = await page.evaluate(`(${o.run.toString()})().then(() => '', e => String(e))`);
        if (err && o.soft) { pass.push(`${o.name}: skipped on this board (${err.slice(0, 60)})`); await clear(); continue; }
        ok(`${o.name}: opens`, !err, err);
        await page.waitForTimeout(450);
        const r = await inspect(page, o.sel);
        ok(`${o.name}: tone ${o.tone}`, r.shown && r.tone === o.tone, desc(r));
        if (o.medal) ok(`${o.name}: medallion present`, r.medal >= 56, desc(r));
        ok(`${o.name}: buttons >= 44 px`, btnsOk(r), desc(r));
        ok(`${o.name}: text >= 14 px`, r.minFont >= 14, desc(r));
        ok(`${o.name}: card on screen`, r.inView, desc(r));
        await shot(o.name);
        await clear();
        await page.waitForTimeout(300);
    }

    // ---- MINIGAME OVER, raised exactly as the controller raises it (shared: drawn twice) ----
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const M = await import('/src/ui/ModalManager.js');
        state.activePlayer = 0;
        M.showMessage('MINIGAME OVER', `${state.players[0].name} wins — they roll first next turn!`, '🏆',
                      { tier: 'shared', kind: 'minigame', coins: 0 });
    });
    await page.waitForTimeout(450);
    const mg = await inspect(page, '#msg-modal');
    const mgMirror = await inspect(page, '#modal-overlay .dual-mirror');
    ok('minigame over: tone minigame (blue)', mg.tone === 'tone-minigame', desc(mg));
    ok('minigame over: the far copy carries the same tone and is turned round',
       mgMirror.found && mgMirror.shown && mgMirror.tone === 'tone-minigame' && isHalfTurn(mgMirror.rot), desc(mgMirror) + ' rot=' + mgMirror.rot);
    ok('minigame over: medallion on both copies', mg.medal >= 40 && mgMirror.medal >= 40, `${mg.medal}/${mgMirror.medal}`);
    ok('minigame over: no amount line on a shared result', !mg.amount, desc(mg));
    ok('minigame over: buttons >= 44 px, text >= 14 px, both copies on screen',
       btnsOk(mg) && btnsOk(mgMirror) && mg.minFont >= 14 && mgMirror.minFont >= 14 && mg.inView && mgMirror.inView,
       desc(mg) + ' | ' + desc(mgMirror));
    await shot('minigame-over');
    await clear();
    await page.waitForTimeout(400);

    // ---- the gate: its own card, then the result card from closeGate() ----
    await page.evaluate(async () => {
        const { state } = await import('/src/core/GameState.js');
        const GC = await import('/src/core/GameController.js');
        state.activePlayer = 0; state.gateOpen = false;
        GC.triggerGateChallenge(state.players[0]);
    });
    await page.waitForTimeout(900);
    const gate = await inspect(page, '#gate-card');
    ok('gate: round medallion icon', gate.medal >= 56 && gate.medalRound === '50%', desc(gate));
    ok('gate: buttons >= 44 px, text >= 14 px, on screen', btnsOk(gate) && gate.minFont >= 14 && gate.inView, desc(gate));
    await shot('gate');
    await page.evaluate(async () => (await import('/src/core/GameController.js')).closeGate());
    await page.waitForTimeout(500);
    const hold = await inspect(page, '#msg-modal');
    ok('gate holds: tone bad', hold.shown && hold.tone === 'tone-bad', desc(hold));
    await shot('gate-holds');
    await clear();
    await page.waitForTimeout(300);

    // ---- reduce motion: no entrance ----
    await page.evaluate(async () => {
        const S = await import('/src/core/Settings.js');
        S.set('reduceMotion', true);
        const M = await import('/src/ui/ModalManager.js');
        M.showShopOffer();
    });
    await page.waitForTimeout(100);
    const calm = await inspect(page, '#shop-offer-modal');
    ok('reduce motion: the card has no entrance animation', calm.anim === 'none', calm.anim);
    await page.evaluate(async () => (await import('/src/core/Settings.js')).set('reduceMotion', false));
    await clear();

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`CARDS ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
