// ============================================================
// HUD — the in-game player bars, round pill, bounty chip, action column and
// corner buttons, on both boards, at two and four seats, phone and tablet.
//
//   - nothing of the HUD sits over the middle half of the screen (the turn
//     banner is the one thing allowed there), before the roll and mid-move
//   - City's bounties are ONE chip, and it opens the bounty panel; from the
//     chip mid-move the panel is a look only (the match state is untouched)
//   - labels are 12 px+, coins 20 px+, every HUD button 44 px+
//   - the active player's bar (or chip) is marked; the round pill says
//     ROUND N / M (City) or ROUND N (Hundred Block Dash)
//   - portraits, progress readout, item slots; tabletop turns P2's bar, column
//     and the centre pills round without pushing them off centre; Reduce
//     Motion stills the turn pill; a joined phone's HUD (online, solo layout)
//   - no page errors
// usage: node hud.js     (writes qa/shot-hud-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));

const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'];

// Measures everything the HUD puts on screen. Runs in the page.
const MEASURE = async () => {
    const W = innerWidth, H = innerHeight;
    const mid = { l: W * 0.25, r: W * 0.75, t: H * 0.25, b: H * 0.75 };
    const shown = el => {
        if (!el) return false;
        for (let n = el; n && n !== document.body; n = n.parentElement) {
            const cs = getComputedStyle(n);
            if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false;
        }
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    };
    const R = el => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
    const HUD = ['#hud-p1', '#hud-p2', '#hud-rivals', '#round-counter', '#contracts-strip .bounty-chip', '#star-strip',
                 '#p1-actions .btn-action', '#p2-actions .btn-action', '#btn-pause', '#btn-rules', '#shield-marker', '#net-waiting'];
    const parts = [];
    HUD.forEach(sel => document.querySelectorAll(sel).forEach(el => { if (shown(el)) parts.push({ sel, el, rect: R(el) }); }));
    // A tolerance of one pixel either way for subpixel layout.
    const overMiddle = parts.filter(p => p.rect.l < mid.r - 1 && p.rect.r > mid.l + 1 && p.rect.t < mid.b - 1 && p.rect.b > mid.t + 1)
                            .map(p => `${p.sel} ${JSON.stringify(p.rect)}`);
    // Every piece of text the HUD draws, at the size it is drawn.
    const small = [];
    let textCount = 0;
    parts.forEach(p => {
        const walker = document.createTreeWalker(p.el, NodeFilter.SHOW_TEXT);
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
            if (!t.textContent.trim()) continue;
            const host = t.parentElement;
            if (!shown(host)) continue;
            textCount++;
            const px = parseFloat(getComputedStyle(host).fontSize);
            if (px < 12) small.push(`${p.sel} "${t.textContent.trim().slice(0, 18)}" ${px}px`);
        }
    });
    const buttons = parts.filter(p => p.el.matches('button')).map(p => ({ sel: p.sel, w: p.rect.w, h: p.rect.h }));
    const coinEls = ['#p1-coins', '#p2-coins'].map(s => document.querySelector(s)).filter(shown);
    const coinPx = coinEls.map(el => parseFloat(getComputedStyle(el).fontSize));
    const strip = document.getElementById('contracts-strip');
    const { state } = await import('/src/core/GameState.js');
    const rc = document.getElementById('round-counter');
    const bar1 = document.getElementById('hud-p1'), bar2 = document.getElementById('hud-p2');
    return {
        W, H, gs: state.gameState, active: state.activePlayer, mode: document.body.dataset.hudMode,
        overMiddle, small, textCount, buttons, coinPx,
        chips: strip ? strip.querySelectorAll('.bounty-chip').length : 0,
        pills: strip ? strip.querySelectorAll('.contract-pill').length : 0,
        chipShown: shown(strip && strip.querySelector('.bounty-chip')),
        chipText: strip ? strip.innerText.replace(/\s+/g, ' ').trim() : '',
        round: rc ? rc.textContent : '',
        roundShown: shown(rc),
        bar1Active: bar1.classList.contains('active-turn'), bar2Active: bar2.classList.contains('active-turn'),
        bar2Shown: shown(bar2),
        bar1Glow: getComputedStyle(bar1).boxShadow, bar2Glow: getComputedStyle(bar2).boxShadow,
        pill1: shown(bar1.querySelector('.hud-turn-badge')) ? bar1.querySelector('.hud-turn-badge').textContent : '',
        pill2: shown(bar2.querySelector('.hud-turn-badge')) ? bar2.querySelector('.hud-turn-badge').textContent : '',
        rivalUp: [...document.querySelectorAll('#hud-rivals .rival-chip')].map(c => c.classList.contains('rival-up')),
        rivals: document.querySelectorAll('#hud-rivals .rival-chip').length,
        port1: shown(document.getElementById('hud-port-p1')),
        portShot: !!document.querySelector('#hud-port-p1.has-shot img'),
        pos1: (document.getElementById('p1-pos-badge') || {}).textContent || '',
        prog1: bar1.dataset.prog || '',
        fill1: (document.getElementById('p1-prog-fill') || {}).style?.width || '',
        slots1: document.querySelectorAll('#p1-inv .inv-slot').length,
        name1: (document.getElementById('hud-name-p1') || {}).innerText || '',
    };
};

async function boot(browser, cfg, errors) {
    const page = await browser.newPage({ viewport: cfg.vp, hasTouch: true });
    page.on('pageerror', e => errors.push(`${cfg.tag}: ${e.message}`));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(o => window.__QA.startRun(o), cfg.run);
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 180000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return window.__QA.snapshot().gameState;
        }).catch(() => '');
        if (st === 'PRE_ROLL') break;
        await page.waitForTimeout(600);
    }
    // The first turn can be a bot's: play on until a human is at the roll.
    for (let i = 0; i < 300 && st === 'PRE_ROLL'; i++) {
        const human = await page.evaluate(async () => {
            const { state } = await import('/src/core/GameState.js');
            return state.gameState === 'PRE_ROLL' && !state.players[state.activePlayer].isBot;
        });
        if (human) break;
        await page.evaluate(() => window.__QA.step());
        await page.waitForTimeout(150);
    }
    // Let the turn banner go and the portraits render.
    await page.waitForTimeout(2600);
    st = await page.evaluate(() => window.__QA.snapshot().gameState);
    return { page, st };
}

// Roll for the human at the roll and measure the HUD the moment a token is
// moving — in the page, polled every 30 ms, so a short hop on City (which can
// land and open a shop or a card within a beat) is not missed between round
// trips. Returns the measurement plus the states seen on the way.
async function measureMoving(page) {
    return page.evaluate(async (src) => {
        const measure = eval('(' + src + ')');
        const U = await import('/src/ui/UIManager.js');
        U.hideTurnBanner && U.hideTurnBanner();
        const { state } = await import('/src/core/GameState.js');
        const b = document.querySelector(`[data-roll="${state.activePlayer}"]`);
        if (b) b.click();
        const seen = [];
        for (let i = 0; i < 300; i++) {
            if (seen[seen.length - 1] !== state.gameState) seen.push(state.gameState);
            if (state.gameState === 'MOVING') {
                await new Promise(r => requestAnimationFrame(() => r()));
                const m = await measure();
                m.seen = seen;
                return m;
            }
            await new Promise(r => setTimeout(r, 30));
        }
        const m = await measure();
        m.seen = seen;
        return m;
    }, MEASURE.toString());
}

const CONFIGS = [
    { tag: 'hbd-2p-pass',  vp: { width: 390, height: 844 },  run: { mode: 'pass', map: 'hundred_block_dash', players: 2 } },
    { tag: 'city-2p-1p',   vp: { width: 390, height: 844 },  run: { mode: '1p', difficulty: 'medium', map: 'city_circuit', players: 2 } },
    { tag: 'city-4p-pass', vp: { width: 390, height: 844 },  run: { mode: 'pass', map: 'city_circuit', players: 4 } },
    { tag: 'hbd-4p-1p',    vp: { width: 820, height: 1180 }, run: { mode: '1p', difficulty: 'medium', map: 'hundred_block_dash', players: 4 } },
    { tag: 'city-tabletop', vp: { width: 390, height: 844 }, run: { mode: 'tabletop', map: 'city_circuit', players: 2 } },
];

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const errors = [];
    for (const cfg of CONFIGS) {
        const T = cfg.tag;
        const city = cfg.run.map === 'city_circuit';
        const seats = cfg.run.players;
        let page, st;
        try { ({ page, st } = await boot(browser, cfg, errors)); }
        catch (e) { ok(`${T}: boots`, false, e.message); continue; }
        ok(`${T}: reaches the first roll`, st === 'PRE_ROLL', st);
        if (st !== 'PRE_ROLL') { await page.close(); continue; }
        await page.evaluate(async () => { const U = await import('/src/ui/UIManager.js'); U.hideTurnBanner && U.hideTurnBanner(); });
        await page.waitForTimeout(400);

        const m = await page.evaluate(MEASURE);
        await page.screenshot({ path: path.join(__dirname, `shot-hud-${T}-preroll.png`) });

        ok(`${T}: no HUD piece over the middle half of the screen (pre-roll)`, m.overMiddle.length === 0, m.overMiddle.join(' | '));
        ok(`${T}: every HUD label is 12 px or larger`, m.textCount > 5 && m.small.length === 0, `${m.textCount} texts; ${m.small.slice(0, 4).join(' | ')}`);
        ok(`${T}: coins are 20 px or larger`, m.coinPx.length >= 1 && m.coinPx.every(px => px >= 20), JSON.stringify(m.coinPx));
        ok(`${T}: every HUD button is at least 44 x 44`, m.buttons.length >= 3 && m.buttons.every(b => b.w >= 44 && b.h >= 44),
            JSON.stringify(m.buttons.filter(b => b.w < 44 || b.h < 44)) + ` of ${m.buttons.length}`);
        ok(`${T}: the round pill says ${city ? 'ROUND N/M' : 'ROUND N'}`,
            m.roundShown && (city ? /^(FINAL )?ROUND \d+\/\d+/.test(m.round) : /^ROUND \d+\b/.test(m.round)), m.round);
        ok(`${T}: the portrait disc is up`, m.port1);
        ok(`${T}: the portrait is the character's 3D shot`, m.portShot);
        ok(`${T}: the bag reads as three slots`, m.slots1 >= 3, String(m.slots1));
        ok(`${T}: the progress readout fits the board`,
            city ? (m.prog1 === 'district' && m.pos1.length > 2) : (m.prog1 === 'race' && /^Block \d+ \/ \d+$/.test(m.pos1) && /%$/.test(m.fill1)),
            `${m.prog1} "${m.pos1}" ${m.fill1}`);
        if (seats === 2) {
            // Seat 0 is the bottom bar, seat 1 the top one; either may start.
            const a1 = m.active === 0;
            const [on, off] = a1 ? [m.bar1Active, m.bar2Active] : [m.bar2Active, m.bar1Active];
            const [gOn, gOff] = a1 ? [m.bar1Glow, m.bar2Glow] : [m.bar2Glow, m.bar1Glow];
            const [pOn, pOff] = a1 ? [m.pill1, m.pill2] : [m.pill2, m.pill1];
            ok(`${T}: the active bar is marked and glows`, on && !off && gOn !== 'none' && gOn !== gOff, `seat ${m.active}: ${on}/${off}`);
            ok(`${T}: the turn pill is on the active bar only`, /YOUR TURN/.test(pOn) && !pOff, `"${pOn}" / "${pOff}"`);
        } else {
            ok(`${T}: four seats: one bar plus a rival strip of three`, m.mode === 'solo' && !m.bar2Shown && m.rivals === seats - 1, `${m.mode} rivals=${m.rivals}`);
            ok(`${T}: the bar in front of the player is the active one, marked`, m.bar1Active && /YOUR TURN/.test(m.pill1), m.pill1);
        }
        if (city) {
            ok(`${T}: the bounties are one chip, not a pill each`, m.chips === 1 && m.pills === 0 && m.chipShown, `${m.chips} chip(s), ${m.pills} pill(s)`);
            ok(`${T}: the chip says how many and what they pay`, /\d+\s*BOUNT(Y|IES)\s*·\s*UP TO\s*\+\d+/i.test(m.chipText), m.chipText);
            // Tap it: on your own roll it is the bounty panel, same as the button.
            // The tap lands on the chip itself (nothing on top of it).
            const hit = await page.evaluate(() => {
                const c = document.querySelector('#contracts-strip .bounty-chip');
                const r = c.getBoundingClientRect();
                const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return !!at && !!at.closest('.bounty-chip');
            });
            ok(`${T}: the chip is on top where it is tapped`, hit);
            const open = await page.evaluate(async () => {
                const { state } = await import('/src/core/GameState.js');
                document.querySelector('#contracts-strip .bounty-chip').click();
                await new Promise(r => setTimeout(r, 250));
                const panel = document.getElementById('bounty-panel');
                const r = { shown: getComputedStyle(panel).display !== 'none', gs: state.gameState,
                            cards: panel.querySelectorAll('.bounty-card').length };
                document.getElementById('btn-close-bounties').click();
                await new Promise(r2 => setTimeout(r2, 250));
                r.closed = getComputedStyle(panel).display === 'none'; r.after = state.gameState;
                return r;
            });
            ok(`${T}: tapping the chip opens the bounty panel`, open.shown && open.cards >= 1 && open.gs === 'BOUNTIES', JSON.stringify(open));
            ok(`${T}: closing it hands the roll back`, open.closed && open.after === 'PRE_ROLL', JSON.stringify(open));
        }

        // ---- a joined phone: online layout, this device is seat 1 ----
        if (cfg.tag === 'city-4p-pass') {
            const on = await page.evaluate(async () => {
                const { state } = await import('/src/core/GameState.js');
                const U = await import('/src/ui/UIManager.js');
                const keep = { playStyle: state.playStyle, localSeat: state.localSeat };
                state.playStyle = 'online'; state.localSeat = 1;
                U.updateUI();
                await new Promise(r => setTimeout(r, 300));
                const name = document.getElementById('hud-name-p1').innerText;
                const pill = document.querySelector('#hud-p1 .hud-turn-badge');
                const r = { name, mode: document.body.dataset.hudMode,
                            rivals: document.querySelectorAll('#hud-rivals .rival-chip').length,
                            up: [...document.querySelectorAll('#hud-rivals .rival-chip')].some(c => c.classList.contains('rival-up')),
                            port: !!document.querySelector('#hud-port-p1') };
                return { r, keep };
            });
            await page.screenshot({ path: path.join(__dirname, `shot-hud-${T}-joined.png`) });
            const jm = await page.evaluate(MEASURE);
            ok(`${T}: a joined phone shows its own bar (YOU) and the other three as chips`,
                on.r.mode === 'solo' && /YOU/.test(on.r.name) && on.r.rivals === 3 && on.r.port, JSON.stringify(on.r));
            ok(`${T}: a joined phone's HUD keeps clear of the middle and readable`,
                jm.overMiddle.length === 0 && jm.small.length === 0, jm.overMiddle.concat(jm.small).join(' | '));
            await page.evaluate(async (keep) => {
                const { state } = await import('/src/core/GameState.js');
                const U = await import('/src/ui/UIManager.js');
                state.playStyle = keep.playStyle; state.localSeat = keep.localSeat; U.updateUI();
            }, on.keep);
        }

        // ---- tabletop: Player 2's turn faces them ----
        if (cfg.run.mode === 'tabletop') {
            const tt = await page.evaluate(async () => {
                const { state } = await import('/src/core/GameState.js');
                const U = await import('/src/ui/UIManager.js');
                const keep = state.activePlayer;
                state.activePlayer = 1;
                U.updateUI(); U.applyOrientation();
                await new Promise(r => setTimeout(r, 300));
                const c = id => { const r = document.getElementById(id).getBoundingClientRect(); return Math.round(r.left + r.width / 2); };
                return { W: innerWidth, flipped: document.body.classList.contains('tabletop-p2-turn'),
                         bar: getComputedStyle(document.getElementById('hud-p2')).transform,
                         round: c('round-counter'), strip: c('contracts-strip'),
                         p2active: document.getElementById('hud-p2').classList.contains('active-turn'),
                         seat: state.activePlayer, keep };
            });
            await page.screenshot({ path: path.join(__dirname, `shot-hud-${T}-p2turn.png`) });
            ok(`${T}: P2's bar is turned to face them and marked on their turn`, tt.flipped && /matrix\(-1/.test(tt.bar) && tt.p2active, JSON.stringify(tt));
            ok(`${T}: the round pill and bounty chip stay centred when turned`,
                Math.abs(tt.round - tt.W / 2) <= 3 && Math.abs(tt.strip - tt.W / 2) <= 3, JSON.stringify(tt));
            // Back to the seat that was really up, so the move below is a real one.
            await page.evaluate(async (keep) => {
                const { state } = await import('/src/core/GameState.js');
                const U = await import('/src/ui/UIManager.js');
                state.activePlayer = keep; U.updateUI(); U.applyOrientation();
            }, tt.keep);
            await page.waitForTimeout(200);
        }

        // ---- mid-move ----
        const mv = await measureMoving(page);
        await page.screenshot({ path: path.join(__dirname, `shot-hud-${T}-moving.png`) });
        ok(`${T}: no HUD piece over the middle half while a token moves`, mv.overMiddle.length === 0 && mv.gs === 'MOVING',
            `${mv.gs} (seen ${mv.seen.join('>')}) ${mv.overMiddle.join(' | ')}`);
        if (city && cfg.tag === 'city-2p-1p') {
            const peek = await page.evaluate(async () => {
                const { state } = await import('/src/core/GameState.js');
                const chip = document.querySelector('#contracts-strip .bounty-chip');
                if (!chip) return { chip: false };
                const before = state.gameState;
                chip.click();
                await new Promise(r => setTimeout(r, 200));
                const panel = document.getElementById('bounty-panel');
                const r = { chip: true, before, shown: getComputedStyle(panel).display !== 'none', during: state.gameState };
                document.getElementById('btn-close-bounties').click();
                await new Promise(r2 => setTimeout(r2, 200));
                r.closed = getComputedStyle(panel).display === 'none';
                r.after = state.gameState;
                return r;
            });
            ok(`${T}: mid-move the chip opens the panel as a look only`,
                peek.chip && peek.shown && peek.closed && peek.during !== 'BOUNTIES' && peek.after !== 'BOUNTIES' && (peek.after !== 'PRE_ROLL' || peek.during === 'PRE_ROLL'),
                JSON.stringify(peek));
        }

        // ---- a bot's turn: THINKING… on its bar ----
        if (cfg.tag === 'city-2p-1p') {
            let seen = null;
            for (let i = 0; i < 160 && !seen; i++) {
                const r = await page.evaluate(() => window.__QA.step());
                if (r === 'WIN_SCREEN') break;
                seen = await page.evaluate(async () => {
                    const { state } = await import('/src/core/GameState.js');
                    if (state.activePlayer !== 1) return null;
                    const b = document.querySelector('#hud-p2 .hud-turn-badge');
                    const r = { gs: state.gameState, pill: b && getComputedStyle(b).display !== 'none' ? b.textContent : '',
                                active: document.getElementById('hud-p2').classList.contains('active-turn') };
                    // The HUD repaints a beat after the seat changes; wait for it.
                    return r.active && r.pill ? r : null;
                });
                if (!seen) await page.waitForTimeout(150);
            }
            await page.waitForTimeout(300);
            await page.screenshot({ path: path.join(__dirname, `shot-hud-${T}-bot.png`) });
            ok(`${T}: on the bot's turn its bar is marked THINKING…`, !!seen && seen.active && /THINKING/.test(seen.pill), JSON.stringify(seen));
        }

        // ---- Reduce Motion: the turn pill does not pop ----
        if (cfg.tag === 'hbd-2p-pass') {
            const rm = await page.evaluate(async () => {
                const S = await import('/src/core/Settings.js');
                S.set('reduceMotion', true);
                await new Promise(r => setTimeout(r, 100));
                const b = document.querySelector('#hud-p1 .hud-turn-badge, #hud-p2 .hud-turn-badge');
                const anims = [...document.querySelectorAll('#ui-layer .hud-turn-badge, #ui-layer .hud-bar')]
                    .map(el => getComputedStyle(el).animationName);
                S.set('reduceMotion', false);
                return { anims, body: document.body.className };
            });
            ok(`${T}: Reduce Motion stills the HUD`, rm.anims.every(a => a === 'none'), JSON.stringify(rm.anims));
        }

        await page.close();
    }

    ok('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`HUD ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
