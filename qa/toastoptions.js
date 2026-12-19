// ============================================================
// TOASTOPTIONS — pictures of four candidate looks for the pop-ups, for Caleb
// to choose from (Dec 19 2026). Not a check: it draws each look with the
// same lines in the place the real rail sits, on the race board and on City,
// and writes qa/shot-toastoptions-<look>-<map>.png. "now" is the live look.
// usage: node qa/toastoptions.js
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');
const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const shot = (page, name) => page.screenshot({ path: path.join(__dirname, `shot-toastoptions-${name}.png`) });

// What each look draws, per line: the kind, the full line, and for look D a
// short headline (what the line is about) and the rest.
const LINES = {
    race: [
        { kind: 'coins', text: 'Player 1 claims contract: +5 coins!', head: '+5 COINS', sub: 'Player 1 claimed a contract' },
        { kind: 'buddy', text: 'Player 1 gained Bodyguard!', head: 'NEW BUDDY', sub: 'Player 1 gained Bodyguard' },
    ],
    city: [
        { kind: 'star', text: 'Bolt the Bot takes a Star Shard — 2/4', head: 'STAR SHARD 2/4', sub: 'Bolt the Bot took a shard' },
        { kind: 'warn', text: 'Cabbie already used this round!', head: 'NOT THIS ROUND', sub: 'Cabbie was already used' },
    ],
};
const SEAT = { race: '#ff3b3b', city: '#3b9bff' };

const CSS = `
#qa-rail { position: fixed; z-index: 400; display: flex; flex-direction: column; align-items: center; gap: 10px; pointer-events: none; transform: translateX(-50%); }
#qa-rail .c { box-sizing: border-box; max-width: 100%; display: flex; align-items: center; gap: 12px; font-family: 'Nunito', system-ui, sans-serif; }
#qa-rail svg { display: block; }
.k-coins { --tone: #fbbf24; --tone2: #fde68a; --deep: #b45309; }
.k-buddy { --tone: #38bdf8; --tone2: #bae6fd; --deep: #0369a1; }
.k-star  { --tone: #e879f9; --tone2: #f5d0fe; --deep: #a21caf; }
.k-warn  { --tone: #f87171; --tone2: #fecaca; --deep: #b91c1c; }

/* A — GLOW: a dark card tinted with the kind's colour, a lit medallion and a
   soft halo in that colour; the seat colour is the left edge. */
.look-a .c { min-height: 54px; padding: 8px 16px 8px 10px; border-radius: 18px; color: #fff;
  background: linear-gradient(120deg, color-mix(in srgb, var(--tone) 42%, #140f2a) 0%, #140f2a 62%);
  border: 1.5px solid color-mix(in srgb, var(--tone) 75%, transparent);
  box-shadow: inset 5px 0 0 var(--seat), 0 0 22px color-mix(in srgb, var(--tone) 50%, transparent), 0 12px 26px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.22);
  font-size: 17px; font-weight: 900; line-height: 1.2; position: relative; overflow: hidden; }
.look-a .c::after { content: ''; position: absolute; top: -40%; left: 55%; width: 26%; height: 180%; transform: rotate(22deg);
  background: linear-gradient(90deg, transparent, rgba(255,255,255,.10), transparent); }
.look-a .ic { flex: 0 0 auto; width: 38px; height: 38px; margin-left: 4px; border-radius: 50%; display: grid; place-items: center; color: #1a1030;
  background: radial-gradient(circle at 35% 30%, var(--tone2), var(--tone) 55%, var(--deep));
  box-shadow: 0 0 14px var(--tone), inset 0 -2px 0 rgba(0,0,0,.25); }
.look-a .ic svg { width: 22px; height: 22px; }

/* B — CANDY: the same chunky 3D style as the ROLL button: a bright card in
   the kind's colour, a white rim, a darker lip under it, dark bold text. */
.look-b .c { min-height: 54px; padding: 8px 18px 8px 8px; border-radius: 20px; color: #1b1033;
  background: linear-gradient(180deg, var(--tone2) 0%, var(--tone) 60%);
  border: 3px solid #fff;
  box-shadow: 0 6px 0 var(--deep), 0 14px 22px rgba(0,0,0,.45);
  font-size: 17px; font-weight: 900; line-height: 1.2; }
.look-b .k-warn { color: #fff; background: linear-gradient(180deg, #fb7185 0%, #e11d48 65%); text-shadow: 0 1px 0 rgba(0,0,0,.3); }
.look-b .ic { flex: 0 0 auto; width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center;
  background: #fff; color: var(--deep); box-shadow: 0 0 0 3px var(--seat), 0 2px 0 rgba(0,0,0,.2); }
.look-b .ic svg { width: 22px; height: 22px; }

/* C — GLASS: a frosted, see-through pill with a coloured top edge and a
   bright round icon; the board shows softly through it. */
.look-c .c { min-height: 52px; padding: 7px 18px 7px 8px; border-radius: 26px; color: #fff;
  background: linear-gradient(180deg, rgba(40,32,80,.55), rgba(16,12,36,.62));
  -webkit-backdrop-filter: blur(14px) saturate(1.5); backdrop-filter: blur(14px) saturate(1.5);
  border: 1px solid rgba(255,255,255,.35);
  box-shadow: inset 0 2px 0 color-mix(in srgb, var(--tone) 85%, transparent), 0 10px 28px rgba(0,0,0,.45);
  font-size: 17px; font-weight: 800; line-height: 1.2; text-shadow: 0 1px 2px rgba(0,0,0,.5); }
.look-c .ic { flex: 0 0 auto; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; color: #fff;
  background: linear-gradient(160deg, var(--tone2), var(--tone) 45%, var(--deep)); box-shadow: 0 0 0 2px var(--seat), 0 4px 10px rgba(0,0,0,.35); }
.look-c .ic svg { width: 21px; height: 21px; }

/* D — HEADLINE: a bigger card that leads with what happened in the game's
   title font, in the kind's colour, and the detail under it. */
.look-d .c { min-height: 64px; padding: 9px 18px 9px 9px; border-radius: 16px; color: #fff; width: 100%;
  background: linear-gradient(180deg, #221a44, #120e26);
  border: 1.5px solid rgba(255,255,255,.16);
  box-shadow: inset 0 3px 0 var(--tone), inset 5px 0 0 var(--seat), 0 12px 26px rgba(0,0,0,.55); }
.look-d .ic { flex: 0 0 auto; width: 46px; height: 46px; border-radius: 12px; display: grid; place-items: center; color: #1a1030;
  background: radial-gradient(circle at 35% 30%, var(--tone2), var(--tone) 60%, var(--deep)); box-shadow: 0 0 16px color-mix(in srgb, var(--tone) 60%, transparent); margin-left: 4px; }
.look-d .ic svg { width: 26px; height: 26px; }
.look-d .h { font-family: 'Bebas Neue', Impact, sans-serif; font-size: 28px; line-height: 1; letter-spacing: 1px; color: var(--tone); text-shadow: 0 0 12px color-mix(in srgb, var(--tone) 45%, transparent); }
.look-d .s { font-size: 16px; font-weight: 700; line-height: 1.2; color: rgba(255,255,255,.88); margin-top: 2px; }
`;

const GLYPH = {
    coins: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 7.5v9M9.6 9.6h3.6a1.6 1.6 0 0 1 0 3.2h-2.4a1.6 1.6 0 0 0 0 3.2h3.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    buddy: '<circle cx="9" cy="9" r="3" fill="currentColor"/><circle cx="16.5" cy="10" r="2.4" fill="currentColor"/><path d="M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5zM14.6 19c-.2-1.7-.8-3-1.7-4 .9-.6 2-.9 3.1-.9 2.2 0 3.9 1.4 4.4 4.9z" fill="currentColor"/>',
    star: '<path d="M12 3.6l2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.5l-5.1 2.8 1.1-5.7-4.3-4 5.8-.7z" fill="currentColor"/>',
    warn: '<path d="M12 4 21 19.5H3z" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/><path d="M12 10v4.2" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17" r="1.3" fill="currentColor"/>',
};

async function boot(browser, map) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 });
    await page.addInitScript(() => { try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {} });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.addScriptTag({ content: AGENT });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(m => window.__QA.startRun({ mode: '1p', difficulty: 'medium', map: m, players: 4, rounds: 6 }), map);
    const t0 = Date.now();
    while (Date.now() - t0 < 240000) {
        const st = await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) { const b = document.getElementById(id); if (b && b.offsetParent) b.click(); }
            return window.__QA.snapshot().gameState;
        }).catch(() => '');
        if (st === 'PRE_ROLL') break;
        await page.waitForTimeout(700);
    }
    await page.evaluate(async () => {
        (await import('/src/core/Director.js')).pause();
        const UI = await import('/src/ui/UIManager.js');
        UI.hideTurnBanner();
        UI.clearToastQueue();
        const a = document.getElementById('p1-actions');
        if (a) a.style.display = 'flex';
    });
    await page.waitForTimeout(2600);
    await page.addStyleTag({ content: CSS });
    return page;
}

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
    });
    for (const [map, key] of [['hundred_block_dash', 'race'], ['city_circuit', 'city']]) {
        let page;
        try { page = await boot(browser, map); } catch (e) { console.log(`TOASTOPTIONS ${key} boot failed: ${e.message}`); continue; }
        // The live look first, with the same two lines, and the rail's place.
        const rail = await page.evaluate(async lines => {
            const UI = await import('/src/ui/UIManager.js');
            lines.forEach(l => UI.toast(l.text, '#fbbf24', { urgent: true, kind: l.kind }));
            await new Promise(r => setTimeout(r, 1500));
            const b = document.getElementById('toast-box');
            return { top: b.style.top || getComputedStyle(b).top, width: b.style.width || (b.offsetWidth + 'px') };
        }, LINES[key]);
        await page.waitForTimeout(600);
        await shot(page, `now-${key}`);
        await page.evaluate(async () => (await import('/src/ui/UIManager.js')).clearToastQueue());
        await page.waitForTimeout(600);
        for (const look of ['a', 'b', 'c', 'd']) {
            await page.evaluate(({ look, lines, rail, seat, GLYPH }) => {
                document.getElementById('qa-rail')?.remove();
                const r = document.createElement('div');
                r.id = 'qa-rail';
                r.className = 'look-' + look;
                r.style.left = '50%';
                r.style.top = rail.top;
                r.style.width = rail.width;
                lines.forEach(l => {
                    const c = document.createElement('div');
                    c.className = 'c k-' + l.kind;
                    c.style.setProperty('--seat', seat);
                    const ic = `<span class="ic"><svg viewBox="0 0 24 24">${GLYPH[l.kind]}</svg></span>`;
                    c.innerHTML = look === 'd'
                        ? `${ic}<span><div class="h"></div><div class="s"></div></span>`
                        : `${ic}<span class="t"></span>`;
                    if (look === 'd') { c.querySelector('.h').textContent = l.head; c.querySelector('.s').textContent = l.sub; }
                    else c.querySelector('.t').textContent = l.text;
                    r.appendChild(c);
                });
                document.body.appendChild(r);
            }, { look, lines: LINES[key], rail, seat: SEAT[key], GLYPH });
            await page.waitForTimeout(500);
            await shot(page, `${look}-${key}`);
        }
        console.log(`TOASTOPTIONS ${key} done, rail top ${rail.top}`);
        await page.close();
    }
    await browser.close();
})();
