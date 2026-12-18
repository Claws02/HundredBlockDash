// ============================================================
// TOASTLOOK — the pop-up notifications in a match (src/ui/Toasts.js): how
// they look and where they land.
//   Each kind (coins +/−, item, star, buddy, event, warning) on a 390x844
//   phone, then landscape: the right icon kind, the acting seat's accent,
//   inside the screen, at the top, clear of the HUD bars, the action buttons,
//   the turn banner and the dice callout, clear of each other, text 16 px or
//   more, opaque enough to read over either map's sky.
//   Four fired at once all get seen, two at most on screen, none overlap,
//   and they all go away.
//   A tap clears a toast, and the button under it still gets the tap.
//   The active token is never under one.
//   Reduce Motion: still shown (fade only).
//   A seat's toast goes out to the other phones (a SHARED scene).
//   No page errors.
// usage: node qa/toastlook.js     (writes qa/shot-toastlook-*.png)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-toastlook-${name}.png`) });

// The real lines the game says, one of each kind (GameController, Economy,
// Contracts). Fired through UIManager.toast as the game fires them, marked
// urgent so a bot already mid-roll (the board-busy hold, which is not what
// this probe tests) cannot keep them back.
const KINDS = {
    coinup:  ['Ana claims contract: +5 coins!', '#fbbf24'],
    coindn:  ['🕵️ Lifted 4 coins from Ana.', '#f5c842'],
    duelwin: ['Ana wins the duel! +6 coins!', '#fbbf24'],
    item:    ['Ana used Rocket!', '#f5c842'],
    star:    ['✨ Ana takes a Star Shard — 2/4', '#c084fc'],
    buddy:   ['Ana gained 🦺 Bodyguard!', '#fbbf24'],
    event:   ['⚔️ DUEL! Ana and Bo bet 6 coins!', '#ef4444'],
    warn:    ['Cabbie already used this round!', '#ef4444'],
};

// The lines name 'Ana' and 'Bo'; the match's real seat names go in their
// place so the seat accent can be checked.
const NAMES = (msg, names) => msg.replace(/\bAna\b/g, names[0]).replace(/\bBo\b/g, names[1]);
const EXPECT_KIND = { coinup: 'coins', coindn: 'coins', duelwin: 'coins', item: 'item', star: 'star', buddy: 'buddy', event: 'event', warn: 'warn' };

async function boot(browser, map, vp) {
    const page = await browser.newPage({ viewport: vp, hasTouch: true });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(m => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, players: 4, rounds: 6 }), map);
    const t0 = Date.now();
    let st = '';
    while (Date.now() - t0 < 240000) {
        st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return window.__QA.snapshot().gameState;
        }).catch(() => '');
        if (st === 'PRE_ROLL') break;
        await page.waitForTimeout(700);
    }
    // Hold the match where it is, put whoever is up into the human seat's
    // position on screen, and show the action column, so the checks have the
    // full HUD to collide with.
    await page.evaluate(async () => {
        (await import('/src/core/Director.js')).pause();
        const UI = await import('/src/ui/UIManager.js');
        UI.hideTurnBanner();
        UI.clearToastQueue();
        const a = document.getElementById('p1-actions');
        if (a) a.style.display = 'flex';
    });
    await page.waitForTimeout(2600);
    return { page, errors, st };
}

// Everything on screen a toast must never cover.
const MEASURE = () => {
    const vis = el => { if (!el) return false; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const R = el => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
    const keep = [];
    document.querySelectorAll('#ui-layer .btn-action, #btn-pause, #btn-rules, .hud-bar, #hud-rivals .rival-chip, #round-counter, #star-strip, #contracts-strip, .bounty-chip, #turn-banner .tb-card.tb-active, #roll-callout.up .rc-card').forEach(el => {
        if (!vis(el)) return;
        const r = R(el);
        if (r.r - r.l < 4 || r.b - r.t < 4) return;
        keep.push({ id: el.id || el.className.split(' ')[0], ...r });
    });
    const box = document.getElementById('toast-box');
    const toasts = [...(box ? box.children : [])].filter(el => +getComputedStyle(el).opacity > 0.05).map(el => {
        // The smallest text inside the toast, and its background's opacity.
        let minFont = 99;
        const walk = n => { n.childNodes.forEach(c => {
            if (c.nodeType === 3 && c.textContent.trim()) minFont = Math.min(minFont, parseFloat(getComputedStyle(c.parentElement).fontSize));
            else if (c.nodeType === 1) walk(c);
        }); };
        walk(el);
        const bg = getComputedStyle(el).backgroundColor;
        const m = /rgba?\(([^)]+)\)/.exec(bg);
        const parts = m ? m[1].split(',').map(Number) : [0, 0, 0, 0];
        const alpha = parts.length > 3 ? parts[3] : 1;
        return { text: el.textContent.trim(), cls: el.className, seat: el.style.getPropertyValue('--tst-seat').trim(), minFont, alpha, ...R(el) };
    });
    return { keep, toasts, vw: innerWidth, vh: innerHeight };
};
// Wait until a toast has finished coming in (its fade is a CSS transition,
// which under the CI's software GPU only advances as fast as frames do — the
// first second after a board loads can be a frame or two per second). Then a
// beat more, for a second card behind it.
const settle = async page => {
    await page.waitForFunction(() => [...document.querySelectorAll('#toast-box .tst')].some(e => +getComputedStyle(e).opacity > 0.95), null, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(250);
};
const hit = (a, b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;

function checkLayout(tag, m) {
    const bad = [];
    m.toasts.forEach(t => m.keep.forEach(k => { if (hit(t, k)) bad.push(`${t.text.slice(0, 24)} × ${k.id}`); }));
    ok(`${tag}: no toast covers a HUD bar or button`, !bad.length, bad.slice(0, 3).join(' | '));
    const out = m.toasts.filter(t => t.l < 0 || t.t < 0 || t.r > m.vw || t.b > m.vh);
    ok(`${tag}: every toast is inside the screen`, !out.length, out.map(t => t.text.slice(0, 20)).join(' | '));
    const pairs = [];
    for (let i = 0; i < m.toasts.length; i++) for (let j = i + 1; j < m.toasts.length; j++) if (hit(m.toasts[i], m.toasts[j])) pairs.push(i + '/' + j);
    ok(`${tag}: toasts never overlap each other`, !pairs.length, pairs.join(','));
}

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });

    // ── Race board, phone portrait ───────────────────────────────────────────
    const { page, errors, st } = await boot(browser, 'hundred_block_dash', { width: 390, height: 844 });
    ok('a four-seat match reaches the first roll', st === 'PRE_ROLL', st);

    const names = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.players.map(p => p.name));
    const fire = (msg, color, opts) => page.evaluate(async ({ msg, color, opts }) => {
        const UI = await import('/src/ui/UIManager.js');
        UI.toast(msg, color, Object.assign({ urgent: true }, opts || {}));
    }, { msg: NAMES(msg, names), color, opts });
    const clear = () => page.evaluate(async () => (await import('/src/ui/UIManager.js')).clearToastQueue());

    // BEFORE: the old look, rebuilt from the rules this branch removed (a
    // black pill, coloured 15 px text, on a rail just above the bottom bar),
    // with two of the same lines, for the before/after pair.
    await page.evaluate(({ lines }) => {
        const st = document.createElement('style');
        st.id = 'qa-old-toast';
        st.textContent = `#qa-old-box{position:fixed;left:50%;bottom:calc(var(--hud-h) + 10px);transform:translateX(-50%);z-index:300;display:flex;flex-direction:column-reverse;align-items:center;gap:6px;pointer-events:none;max-width:min(92vw,360px)}
          #qa-old-box .o{background:rgba(8,5,18,.96);box-shadow:0 10px 36px rgba(0,0,0,.65);font-size:calc(15px * var(--ts,1));padding:7px 16px;border-radius:40px;border:1.5px solid;text-align:center;line-height:1.25;letter-spacing:.5px}`;
        document.head.appendChild(st);
        const box = document.createElement('div');
        box.id = 'qa-old-box';
        lines.forEach(([m, c]) => { const el = document.createElement('div'); el.className = 'o'; el.textContent = m; el.style.color = c; el.style.borderColor = c; box.appendChild(el); });
        document.body.appendChild(box);
    }, { lines: [[NAMES(KINDS.coinup[0], names), KINDS.coinup[1]], [NAMES(KINDS.buddy[0], names), KINDS.buddy[1]]] });
    await page.waitForTimeout(200);
    await shot(page, 'before');
    await page.evaluate(() => { document.getElementById('qa-old-box').remove(); document.getElementById('qa-old-toast').remove(); });

    // The turn banner, the other notification every turn raises.
    await page.evaluate(async () => (await import('/src/ui/UIManager.js')).showTurnBanner(0));
    await page.waitForTimeout(500);
    await shot(page, 'turnbanner');
    await page.evaluate(async () => (await import('/src/ui/UIManager.js')).hideTurnBanner());

    const fonts = [], alphas = [];
    let topMost = 0;
    for (const [k, [msg, color]] of Object.entries(KINDS)) {
        await clear();
        await page.waitForTimeout(150);
        await fire(msg, color);
        await settle(page);
        const m = await page.evaluate(MEASURE);
        ok(`${k}: shows`, m.toasts.length >= 1, JSON.stringify(m.toasts.map(t => t.text)));
        const t = m.toasts[0] || { cls: '', seat: '', t: 999 };
        ok(`${k}: drawn as a "${EXPECT_KIND[k]}" toast`, t.cls.includes('tst-' + EXPECT_KIND[k]), t.cls);
        if (/\bAna\b/.test(msg)) ok(`${k}: accent is the acting seat's colour`, t.seat.toLowerCase() === '#ff3b3b', t.seat);
        checkLayout(k, m);
        topMost = Math.max(topMost, t.t);
        m.toasts.forEach(x => { fonts.push(x.minFont); alphas.push(x.alpha); });
        await shot(page, k);
    }
    ok('toasts sit in the top part of the screen', topMost < 844 * 0.35, `lowest top ${Math.round(topMost)}`);
    ok('all toast text is 16 px or more', fonts.length && Math.min(...fonts) >= 16, `min ${Math.min(...fonts)}px`);

    // The turn banner and the dice callout are up: a toast stays off both.
    await clear();
    // One evaluate, so the banner's own 1.7 s timer cannot take it down
    // before the measurement.
    const withHud = await page.evaluate(async ({ lines, MEASURE_SRC }) => {
        const MEASURE = eval(MEASURE_SRC);
        const UI = await import('/src/ui/UIManager.js');
        const { state } = await import('/src/core/GameState.js');
        UI.showTurnBanner(state.activePlayer); UI.showRollCallout(5);
        await new Promise(r => setTimeout(r, 300));
        lines.forEach(([m, c]) => UI.toast(m, c, { urgent: true }));
        await new Promise(r => setTimeout(r, 450));
        return MEASURE();
    }, { lines: [KINDS.coinup, KINDS.star].map(([m, c]) => [NAMES(m, names), c]), MEASURE_SRC: MEASURE.toString() });
    ok('turn banner + dice callout up: both are measured', withHud.keep.some(k => /tb-card/.test(k.id)) && withHud.keep.some(k => /rc-card/.test(k.id)), withHud.keep.map(k => k.id).join(','));
    checkLayout('banner+dice', withHud);
    await shot(page, 'bannerdice');
    await page.evaluate(async () => { const UI = await import('/src/ui/UIManager.js'); UI.hideTurnBanner(); UI.hideRollCallout(); });

    // Tap to dismiss — and the button underneath still gets the tap.
    await clear();
    await page.waitForTimeout(300);
    await fire(...KINDS.item);
    await settle(page);
    const spot = await page.evaluate(() => {
        const el = document.querySelector('#toast-box .tst');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const b = document.createElement('button');
        b.id = 'qa-under';
        b.textContent = 'under';
        Object.assign(b.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', zIndex: 250 });
        window.__qaUnder = 0;
        b.addEventListener('click', () => window.__qaUnder++);
        document.body.appendChild(b);
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return { x, y, top: document.elementFromPoint(x, y)?.id || '' };
    });
    ok('a toast never takes the pointer (the button under it is what is hit)', !!spot && spot.top === 'qa-under', JSON.stringify(spot));
    if (spot) await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(450);
    const tap = await page.evaluate(() => ({ clicks: window.__qaUnder, left: [...document.getElementById('toast-box').children].filter(e => !e.classList.contains('tst-out')).length }));
    ok('tap clears the toast', tap.left === 0, JSON.stringify(tap));
    ok('the button under the toast still responds', tap.clicks === 1, JSON.stringify(tap));
    await page.evaluate(() => document.getElementById('qa-under')?.remove());
    ok('toast panels are near-opaque (readable over any sky)', alphas.length && Math.min(...alphas) >= 0.85, `min alpha ${Math.min(...alphas)}`);

    // Four at once: two on screen at most, never overlapping, every one seen,
    // and all gone afterwards.
    await clear();
    await page.waitForTimeout(200);
    const burst = await page.evaluate(async ({ lines, MEASURE_SRC }) => {
        const MEASURE = eval(MEASURE_SRC);
        const UI = await import('/src/ui/UIManager.js');
        lines.forEach(([m, c]) => UI.toast(m, c, { urgent: true }));
        const seen = new Set(); let most = 0; let overlap = 0; let lastAt = 0;
        const t0 = performance.now();
        while (performance.now() - t0 < 14000) {
            const m = MEASURE();
            m.toasts.forEach(t => seen.add(t.text));
            most = Math.max(most, m.toasts.length);
            for (let i = 0; i < m.toasts.length; i++) for (let j = i + 1; j < m.toasts.length; j++) {
                const a = m.toasts[i], b = m.toasts[j];
                if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) overlap++;
            }
            if (m.toasts.length) lastAt = performance.now() - t0;
            // Done when nothing is up AND nothing is waiting (a card handing
            // over to the next leaves a beat with nothing fully visible).
            if (!m.toasts.length && !document.getElementById('toast-box').children.length && performance.now() - t0 > 1500) break;
            await new Promise(r => setTimeout(r, 100));
        }
        return { seen: [...seen], most, overlap, lastAt: Math.round(lastAt), left: document.getElementById('toast-box').children.length };
    }, { lines: [KINDS.coinup, KINDS.item, KINDS.buddy, KINDS.star].map(([m, c]) => [NAMES(m, names), c]), MEASURE_SRC: MEASURE.toString() });
    ok('burst of 4: every one is seen', burst.seen.length >= 4, JSON.stringify(burst.seen));
    ok('burst of 4: two on screen at most', burst.most <= 2, `most ${burst.most}`);
    ok('burst of 4: they never overlap', burst.overlap === 0, `overlapping frames ${burst.overlap}`);
    ok('burst of 4: all gone within 12 s', burst.lastAt < 12000 && burst.left === 0, JSON.stringify(burst));

    // Two up at once, for the picture.
    await clear();
    await fire(...KINDS.coinup); await fire(...KINDS.buddy);
    await settle(page);
    checkLayout('pair', await page.evaluate(MEASURE));
    await shot(page, 'pair');

    // The active token is never under a toast — wherever it is on screen. The
    // probe parks a fake "token" point on the rail's usual spot and checks
    // the rail gets out of its way; then checks the real token.
    await clear();
    const tok = await page.evaluate(async () => {
        const T = await import('/src/ui/Toasts.js').catch(() => null);
        const UI = await import('/src/ui/UIManager.js');
        const R = await import('/src/engine/Renderer.js');
        const { state } = await import('/src/core/GameState.js');
        const out = {};
        const p = state.players[state.activePlayer];
        const real = p && p.mesh ? R.worldToScreen(p.mesh.position) : null;
        out.real = real;
        UI.toast('Ana used Rocket!', '#f5c842', { urgent: true });
        await new Promise(r => setTimeout(r, 450));
        const rects = [...document.getElementById('toast-box').children].map(el => el.getBoundingClientRect());
        out.realCovered = !!real && rects.some(r => real.x > r.left && real.x < r.right && real.y > r.top && real.y < r.bottom);
        UI.clearToastQueue();
        if (T && T.qaAvoidPoint) {
            // A token sitting exactly where the rail would go.
            const at = { x: innerWidth / 2, y: rects.length ? rects[0].top + rects[0].height / 2 : 150 };
            out.at = at;
            T.qaAvoidPoint(at);
            UI.toast('Bo gained 🦺 Bodyguard!', '#fbbf24', { urgent: true });
            await new Promise(r => setTimeout(r, 450));
            const rs = [...document.getElementById('toast-box').children].map(el => el.getBoundingClientRect());
            out.fakeCovered = rs.some(r => at.x > r.left && at.x < r.right && at.y > r.top && at.y < r.bottom);
            out.fakeEdge = document.getElementById('toast-box').dataset.edge || '';
            T.qaAvoidPoint(null);
        } else out.fakeCovered = true;
        return out;
    });
    ok('the real active token is not under a toast', !tok.realCovered, JSON.stringify(tok.real));
    ok('a token on the rail\'s spot moves the rail out of its way', !tok.fakeCovered, JSON.stringify(tok));
    await page.waitForTimeout(400);
    checkLayout('token-dodge', await page.evaluate(MEASURE));
    await shot(page, 'tokendodge');
    await clear();
    await page.evaluate(async () => { const T = await import('/src/ui/Toasts.js').catch(() => null); if (T && T.qaAvoidPoint) T.qaAvoidPoint(null); });

    // Merged, not repeated: the same line twice is one toast.
    await clear();
    await page.waitForTimeout(300);
    await fire(...KINDS.item); await fire(...KINDS.item);
    await page.waitForTimeout(400);
    const dup = await page.evaluate(() => document.getElementById('toast-box').children.length);
    ok('the same line twice shows once', dup === 1, `${dup} on screen`);

    // Online: a seat's toast is a SHARED scene, so every phone shows it.
    await clear();
    const net = await page.evaluate(async (bo) => {
        const Scenes = await import('/src/ui/Scenes.js');
        const UI = await import('/src/ui/UIManager.js');
        const got = [];
        const off = Scenes.onScene((name, p, tier) => got.push({ name, tier, seat: p.seat, kind: p.kind }));
        UI.toast(`${bo} gained 🚕 Cabbie!`, '#fbbf24', { urgent: true });
        UI.toast('Cabbie already used this round!', '#ef4444', { urgent: true });
        off();
        return got;
    }, names[1]);
    const shared = net.find(g => g.name === 'toast');
    ok('a seat\'s toast is mirrored to every phone', !!shared && shared.tier === 'shared', JSON.stringify(net));
    ok('a warning meant for one player is not broadcast to the table', !net.some(g => g.name === 'toast' && g.kind === 'warn' && g.tier === 'shared'), JSON.stringify(net));
    ok('...it goes to that player\'s phone only', net.some(g => g.name === 'toastOwn' && g.tier === 'owner' && typeof g.seat === 'number'), JSON.stringify(net));

    // Reduce Motion: still shown, no movement (fade only).
    await clear();
    await page.waitForTimeout(300);
    const rm = await page.evaluate(async () => {
        const Settings = await import('/src/core/Settings.js');
        Settings.set('reduceMotion', true);
        const UI = await import('/src/ui/UIManager.js');
        UI.toast('✨ A Star Shard — 3/4', '#c084fc', { urgent: true });
        await new Promise(r => setTimeout(r, 600));
        const el = document.getElementById('toast-box').lastElementChild;
        const cs = el ? getComputedStyle(el) : null;
        const res = { op: cs ? +cs.opacity : 0, tf: cs ? cs.transform : '', anim: cs ? cs.animationName : '', scale: cs ? cs.scale : '' };
        Settings.set('reduceMotion', false);
        return res;
    });
    ok('Reduce Motion: the toast is still shown', rm.op > 0.9, JSON.stringify(rm));
    ok('Reduce Motion: fade only (no slide or scale)', (rm.tf === 'none' || rm.tf === '') && (rm.scale === 'none' || rm.scale === '' || rm.scale === '1'), JSON.stringify(rm));

    // ── Landscape ────────────────────────────────────────────────────────────
    await clear();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(1500);
    await fire(...KINDS.coinup); await fire(...KINDS.event);
    await settle(page);
    const land = await page.evaluate(MEASURE);
    ok('landscape: toasts show', land.toasts.length >= 1, String(land.toasts.length));
    checkLayout('landscape', land);
    await shot(page, 'landscape');
    ok('no page errors (race board)', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.close();

    // ── City board's sky ─────────────────────────────────────────────────────
    const city = await boot(browser, 'city_circuit', { width: 390, height: 844 });
    ok('a City match reaches the first roll', city.st === 'PRE_ROLL', city.st);
    await city.page.evaluate(async () => {
        const UI = await import('/src/ui/UIManager.js');
        UI.clearToastQueue();
        const { state } = await import('/src/core/GameState.js');
        const n = state.players[1] ? state.players[1].name : 'Bo';
        // Urgent: a bot may already be rolling, and these must show now.
        UI.toast(`${n} wins the duel! +6 coins!`, '#fbbf24', { urgent: true });
        UI.toast('🔓 Gate open — take your roll!', '#4ade80', { urgent: true });
    });
    await settle(city.page);
    const cm = await city.page.evaluate(MEASURE);
    ok('city: toasts show', cm.toasts.length >= 1, String(cm.toasts.length));
    checkLayout('city', cm);
    await shot(city.page, 'city');
    ok('no page errors (city)', city.errors.length === 0, city.errors.slice(0, 3).join(' | '));

    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`TOASTLOOK ${pass.length}/${pass.length + fail.length}`);
    await browser.close();
    process.exit(fail.length ? 1 : 0);
})();
