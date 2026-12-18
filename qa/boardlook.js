// ============================================================
// BOARDLOOK — the board's light, colour and contact shadows (BoardLook.js).
//
//   Set:     the board renderer writes sRGB and tone maps with ACES, there is
//            a hemisphere light, and the ?lookoff build has none of it.
//   Shadows: one blob under every tile (one draw call) and one under every
//            token, right under its feet, still there under Battery saver
//            (where the shadow map is off).
//   Cost:    the same play-camera views drawn with ?lookoff (before) and
//            without (after), on two pages side by side: draw calls,
//            triangles, and the time to draw a frame, alternating between
//            the two pages so drift hits both. Budget: +10 draw calls and
//            +10% frame time.
//   Clean:   no page errors and no shader errors on either map.
//   Pictures: each realm of Hundred Block Dash and three spots on City
//            Circuit from the play camera, HUD shown and hidden, before and
//            after, and side-by-side review sheets (qa/shot-boardlook-*.png).
//
// usage: node qa/boardlook.js
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'];
const W = 390, H = 844;
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(n + (d ? ` — ${d}` : ''));
const HIDE = ['ui-layer', 'turn-banner', 'net-waiting', 'toast-box', 'roll-callout', 'hud', 'top-bar'];

async function boot(page, map, query) {
    await page.addInitScript(() => {
        try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {}
    });
    await page.goto(BASE + query, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.__QA, null, { timeout: 20000 });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(map => window.__QA.startRun({ mode: 'pass', map, rounds: 6, len: 100, players: 3 }), map);
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
        await page.evaluate(async () => {
            (await import('/src/engine/Renderer.js')).skipFlyover();
            for (const id of ['btn-msg-continue', 'btn-cb-start', 'btn-hbd-story-begin']) {
                const b = document.getElementById(id); if (b && b.offsetParent) b.click();
            }
        }).catch(() => {});
        const gs = await page.evaluate(() => window.__QA.snapshot().gameState).catch(() => '');
        if (gs && gs !== 'INIT') break;
        await page.waitForTimeout(1000);
    }
    const followBy = Date.now() + 60000;
    while (Date.now() < followBy) {
        const cs = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.cameraState);
        if (cs === 'FOLLOW') break;
        await page.waitForTimeout(1000);
    }
    await page.evaluate(() => window.__QA.unbind && window.__QA.unbind());
    await page.waitForTimeout(2500);
}
const hideHud = page => page.evaluate(ids => ids.forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; }), HIDE);
const showHud = page => page.evaluate(ids => ids.forEach(id => { const el = document.getElementById(id); if (el) el.style.display = ''; }), HIDE);

// The spots to look from: each realm's middle block on Hundred Block Dash,
// the start and three spaces round the ring on City Circuit.
async function spots(page, map) {
    return page.evaluate(async map => {
        const R = await import('/src/engine/Renderer.js');
        const S = (await import('/src/core/GameState.js')).state;
        const out = [];
        if (map === 'hundred_block_dash') {
            const ref = R.qaHbdRef(), last = S.hbd.length - 1;
            out.push({ name: 'start', node: 0 });
            for (const key of ['woods', 'ember', 'fae', 'void']) {
                const idx = []; for (let i = 2; i < last; i++) if (ref.realms[i] === key) idx.push(i);
                if (idx.length) out.push({ name: key, node: idx[Math.floor(idx.length / 2)] });
            }
        } else {
            const A = await import('/src/config/ActiveMap.js');
            const ord = A.ordered().filter(id => !A.isJunction(id));
            out.push({ name: 'start', node: S.players[S.activePlayer].pos || ord[0] });
            [0.3, 0.55, 0.8].forEach((f, k) => out.push({ name: 'spot' + (k + 1), node: ord[Math.floor(ord.length * f)] }));
        }
        return out;
    }, map);
}

// Move the active token to a space and put the play camera on it; returns the
// fixed view used for the numbers (the play camera's own pose).
async function goTo(page, node) {
    return page.evaluate(async node => {
        const R = await import('/src/engine/Renderer.js');
        const S = (await import('/src/core/GameState.js')).state;
        S.cameraState = 'FOLLOW';
        const p = S.players[S.activePlayer];
        const from = R.getPos(p.pos ?? 0);
        const lift = p.mesh.position.y - from.y;
        const to = R.getPos(node);
        p.pos = node;
        p.mesh.position.set(to.x + 0.7, to.y + lift, to.z);
        R.snapCameraToActive();
        const c = R.getCamera();
        const d = new window.THREE.Vector3(); c.getWorldDirection(d);
        return { pos: [c.position.x, c.position.y, c.position.z], look: [c.position.x + d.x * 20, c.position.y + d.y * 20, c.position.z + d.z * 20] };
    }, node);
}

// Draw calls and triangles from a view, the board loop held so only this draw counts.
const countFrom = (page, v) => page.evaluate(async v => {
    const R = await import('/src/engine/Renderer.js');
    R.setBoardPaused(true);
    const r = R.qaRenderFrom(v.pos, v.look);
    return r;
}, v);
// Milliseconds a frame from a view: four draws, each finished by a one-pixel read.
const timeFrom = (page, v) => page.evaluate(async v => {
    const R = await import('/src/engine/Renderer.js');
    const cv = [...document.querySelectorAll('canvas')].map(c => ({ c, gl: c.getContext('webgl2') || c.getContext('webgl') })).find(x => x.gl && x.c.offsetParent);
    const gl = cv.gl, px = new Uint8Array(4);
    R.qaRenderFrom(v.pos, v.look); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t0 = performance.now();
    for (let k = 0; k < 4; k++) { R.qaRenderFrom(v.pos, v.look); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    return (performance.now() - t0) / 4;
}, v);
const median = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

const shots = [];
async function snap(page, name) {
    const f = path.join(__dirname, `shot-boardlook-${name}.png`);
    await page.screenshot({ path: f });
    shots.push([name, f]);
}

async function runMap(browser, map, tag, errors, shaderErrors) {
    const pages = {};
    for (const which of ['before', 'after']) {
        const page = await browser.newPage({ viewport: { width: W, height: H } });
        page.on('pageerror', e => errors.push(`${tag} ${which}: ${e.message}`));
        page.on('console', m => { if (m.type() === 'error' && /WebGLProgram|Shader Error|ERROR: 0:/.test(m.text())) shaderErrors.push(`${tag} ${which}: ` + m.text().slice(0, 300)); });
        await boot(page, map, which === 'before' ? '?lookoff' : '');
        pages[which] = page;
    }
    const { before, after } = pages;

    // ---- Set ----
    const state = {};
    for (const which of ['before', 'after']) state[which] = await pages[which].evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        return R.qaBoardLook();
    });
    const T = await after.evaluate(() => ({ srgb: THREE.sRGBEncoding, lin: THREE.LinearEncoding, aces: THREE.ACESFilmicToneMapping, none: THREE.NoToneMapping }));
    const a = state.after, b = state.before;
    ok(`${tag}: sRGB output and ACES tone mapping`, a && a.look && a.encoding === T.srgb && a.toneMapping === T.aces && a.exposure > 0.5 && a.exposure < 2,
        JSON.stringify(a && { encoding: a.encoding, toneMapping: a.toneMapping, exposure: a.exposure }));
    ok(`${tag}: a hemisphere light`, a && a.hemi);
    ok(`${tag}: ?lookoff is the old look (linear, no tone mapping, no blobs)`, b && !b.look && b.encoding === T.lin && b.toneMapping === T.none && b.tileShadows === 0 && !b.hemi,
        JSON.stringify(b && { encoding: b.encoding, toneMapping: b.toneMapping, tileShadows: b.tileShadows }));
    ok(`${tag}: a blob shadow under every tile, in one draw`, a && a.tiles > 0 && a.tileShadows === a.tiles, `tiles ${a && a.tiles}, shadows ${a && a.tileShadows}`);
    const gap = await after.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        const A = await import('/src/config/ActiveMap.js');
        const S = (await import('/src/core/GameState.js')).state;
        const ids = Array.isArray(S.board) ? S.board.map((_, i) => i) : Object.keys(S.board).filter(id => !A.isJunction(id));
        const P = ids.map(id => R.getPos(id));
        let min = Infinity, pair = null;
        for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
            const d = Math.hypot(P[i].x - P[j].x, P[i].z - P[j].z);
            if (d < min) { min = d; pair = [ids[i], ids[j]]; }
        }
        return { min: +min.toFixed(2), pair };
    });
    ok(`${tag}: the bigger tiles never touch`, a && gap.min > 2 * a.tileRadius + 0.2, `closest spaces ${gap.min} apart (${gap.pair}), tile radius ${a && a.tileRadius.toFixed(2)}`);
    console.log(`LIGHTS ${tag} point lights before ${b && b.pointLights}, after ${a && a.pointLights}`);
    const tokOk = t => t.shadow && t.visible && Math.abs(t.dx) < 0.05 && Math.abs(t.dz) < 0.05 && t.below > -0.001 && t.below < 0.3;
    ok(`${tag}: a blob shadow under every token`, a && a.tokens.length >= 2 && a.tokens.every(tokOk), JSON.stringify(a && a.tokens));

    // ---- Pictures and numbers per spot ----
    const list = await spots(after, map);
    const rows = [];
    for (const which of ['before', 'after']) {
        await pages[which].evaluate(async () => (await import('/src/engine/Renderer.js')).setBoardPaused(false));
        await snap(pages[which], `${tag}-${which}-hud`);
        await hideHud(pages[which]);
    }
    for (const s of list) {
        const views = {};
        for (const which of ['before', 'after']) {
            const page = pages[which];
            await page.evaluate(async () => (await import('/src/engine/Renderer.js')).setBoardPaused(false));
            views[which] = await goTo(page, s.node);
            await page.waitForTimeout(1300);
            await snap(page, `${tag}-${which}-${s.name}`);
        }
        // The after page's token shadows, at this spot.
        const tok = await after.evaluate(async () => (await import('/src/engine/Renderer.js')).qaBoardLook().tokens);
        if (!tok.every(tokOk)) ok(`${tag}: token shadows under the tokens at ${s.name}`, false, JSON.stringify(tok));
        // Same view on both pages: the after page's camera pose.
        const v = views.after;
        const cb = await countFrom(before, v), ca = await countFrom(after, v);
        const tb = [], ta = [];
        for (let k = 0; k < 5; k++) { tb.push(await timeFrom(before, v)); ta.push(await timeFrom(after, v)); }
        rows.push({ spot: s.name, callsBefore: cb.calls, callsAfter: ca.calls, trisBefore: cb.triangles, trisAfter: ca.triangles,
                    msBefore: +median(tb).toFixed(1), msAfter: +median(ta).toFixed(1) });
    }
    console.log(`COST ${tag} ` + JSON.stringify(rows));
    const dCalls = Math.max(...rows.map(r => r.callsAfter - r.callsBefore));
    ok(`${tag}: at most +10 draw calls in any view`, dCalls <= 10,
        rows.map(r => `${r.spot} ${r.callsBefore}→${r.callsAfter} calls, ${r.trisBefore}→${r.trisAfter} tris`).join('; '));
    const ratio = rows.reduce((t, r) => t + r.msAfter, 0) / Math.max(1e-6, rows.reduce((t, r) => t + r.msBefore, 0));
    ok(`${tag}: frame time within +10% (summed over the views)`, ratio <= 1.10,
        `x${ratio.toFixed(3)}; ` + rows.map(r => `${r.spot} ${r.msBefore}→${r.msAfter} ms`).join('; '));

    // ---- Battery saver: shadow map off, blobs still on, still drawing ----
    const saver = await after.evaluate(async () => {
        const R = await import('/src/engine/Renderer.js');
        (await import('/src/core/Settings.js')).set('batterySaver', true);
        R.setBoardPaused(false);
        await new Promise(r => setTimeout(r, 900));
        const L = R.qaBoardLook();
        return { shadowMap: L.shadowMap, tileShadows: L.tileShadows, tokens: L.tokens, calls: R.getRenderInfo().calls };
    });
    await snap(after, `${tag}-after-saver`);
    await after.evaluate(async () => (await import('/src/core/Settings.js')).set('batterySaver', false));
    ok(`${tag}: Battery saver turns the shadow map off and keeps the blobs`, !saver.shadowMap && saver.tileShadows > 0 && saver.tokens.every(tokOk) && saver.calls > 0,
        JSON.stringify({ shadowMap: saver.shadowMap, tileShadows: saver.tileShadows, calls: saver.calls }));

    await before.close(); await after.close();
    return { tag, rows, spots: list.map(s => s.name) };
}

(async () => {
    const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const errors = [], shaderErrors = [];
    const res = [];
    try {
        res.push(await runMap(browser, 'hundred_block_dash', 'hbd', errors, shaderErrors));
        res.push(await runMap(browser, 'city_circuit', 'city', errors, shaderErrors));
    } catch (e) { ok('probe ran to the end', false, e.message); }
    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    ok('no shader errors', shaderErrors.length === 0, shaderErrors.slice(0, 2).join(' | '));
    await browser.close();

    // Review sheets: before | after, one row per spot, HUD shown on the first row.
    const { execFileSync } = require('child_process');
    const py = `
import sys, json, os
from PIL import Image, ImageDraw
res = json.loads(sys.argv[1]); out = sys.argv[2]
W, H = ${W}, ${H}
s = 0.6
w, h = int(W * s), int(H * s)
for r in res:
    tag = r['tag']; names = ['hud'] + r['spots']
    pairs = [n for n in names if os.path.exists(os.path.join(out, 'shot-boardlook-%s-before-%s.png' % (tag, n)))]
    cols = 4
    rowsn = (len(pairs) + 1) // 2
    sheet = Image.new('RGB', (w * cols + 30, h * rowsn + 30 * rowsn), (18, 18, 28))
    d = ImageDraw.Draw(sheet)
    for k, n in enumerate(pairs):
        x0 = (k % 2) * (w * 2 + 30); y0 = (k // 2) * (h + 30)
        for j, which in enumerate(['before', 'after']):
            im = Image.open(os.path.join(out, 'shot-boardlook-%s-%s-%s.png' % (tag, which, n))).convert('RGB').resize((w, h))
            sheet.paste(im, (x0 + j * w, y0 + 30))
            d.text((x0 + j * w + 6, y0 + 8), '%s %s: %s' % (tag, n, which.upper()), fill=(255, 220, 90) if which == 'after' else (200, 200, 200))
    sheet.save(os.path.join(out, 'shot-boardlook-review-%s.png' % tag))
`;
    try { execFileSync('python3', ['-c', py, JSON.stringify(res), __dirname], { stdio: 'inherit' }); }
    catch (e) { console.log('review sheets failed:', e.message); }

    console.log(pass.map(p => 'PASS ' + p).join('\n'));
    console.log(fail.map(p => 'FAIL ' + p).join('\n'));
    console.log(`BOARDLOOK ${pass.length}/${pass.length + fail.length}`);
    process.exit(fail.length ? 1 : 0);
})();
