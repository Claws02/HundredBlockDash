// ============================================================
// BRANCH GAGS — the welcome on the road into each district.
//
// Boots a match on the given map, then for every road that leads off the ring
// into a named district plays that district's gag (SetPieces.branchGag) and
// photographs it three times from the play camera: as it starts, at its peak,
// and as the token would be walking through. Also checks that every district
// on the map has a gag, that reduce motion plays nothing, and that a gag leaves
// nothing behind in the scene.
//
// usage: node qa/branchgag.js [city_circuit|star_territory]
//        writes qa/shot-branchgag-<map>.png (one row per district)
// ============================================================
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const AGENT = fs.readFileSync(path.join(__dirname, 'agent.js'), 'utf8');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8129/index.html';
const GL = ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
            '--enable-unsafe-swiftshader', '--mute-audio'];
const MAP = process.argv[2] || 'city_circuit';
const pass = [], fail = [];
const ok = (n, c, d) => (c ? pass : fail).push(`${n}${d ? ` — ${d}` : ''}`);

async function boot(page) {
    await page.addInitScript(() => {
        try { localStorage.clear(); localStorage.setItem('hbd_seen_howto', 'true'); localStorage.setItem('hbd_seen_city_briefing', 'true'); } catch (e) {}
    });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: AGENT });
    await page.waitForFunction(() => !!window.__QA, null, { timeout: 20000 });
    await page.waitForFunction(() => !!window.CITY_GRAPH_REF, null, { timeout: 30000 });
    await page.evaluate(() => window.__QA.bind());
    await page.evaluate(m => window.__QA.startRun({ mode: 'pass', map: m, rounds: 6 }), MAP);
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
        await page.evaluate(() => {
            const go = document.getElementById('btn-cb-start');
            const ov = document.getElementById('city-briefing');
            if (go && ov && getComputedStyle(ov).display !== 'none' && !go.disabled) go.click();
        }).catch(() => {});
        const gs = await page.evaluate(() => window.__QA.snapshot().gameState);
        if (gs && gs !== 'INIT') break;
        await page.waitForTimeout(1000);
    }
    const followBy = Date.now() + 60000;
    while (Date.now() < followBy) {
        const cs = await page.evaluate(async () => (await import('/src/core/GameState.js')).state.cameraState);
        if (cs === 'FOLLOW') break;
        await page.waitForTimeout(1000);
    }
    await page.waitForTimeout(1500);
    await page.evaluate(async () => {
        ['ui-layer', 'turn-banner', 'net-waiting', 'toast-box', 'roll-callout', 'hud', 'top-bar']
            .forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
        const S = (await import('/src/core/GameState.js')).state;
        S.cameraState = 'MINIGAME';
        window.__QA.unbind && window.__QA.unbind();
    });
}

(async () => {
    const browser = await chromium.launch({
        executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: GL });
    const ctx = await browser.newContext({ viewport: { width: 450, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'warning' && /\[gag\]/.test(m.text())) errors.push(m.text()); });
    try {
        // A map shelved for this release has no card on the map screen, so a
        // match can't be started on it: say so and stop, rather than failing.
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        const shelf = await page.evaluate(async m => {
            const R = await import('/src/config/MapRegistry.js');
            const list = Object.values(R).find(v => Array.isArray(v) && v.some(x => x && x.id)) || [];
            const d = list.find(x => x.id === m);
            return d ? !!d.archived : null;
        }, MAP);
        if (shelf) {
            console.log(`=== BRANCH GAGS · ${MAP} ===\n  SKIP  ${MAP} is shelved for this release (no map card)`);
            await browser.close();
            process.exit(0);
        }
        await boot(page);
        // Every road off the hub into a district, one per district.
        const roads = await page.evaluate(async () => {
            const A = await import('/src/config/ActiveMap.js');
            const R = await import('/src/engine/Renderer.js');
            const g = A.graph(), out = {};
            Object.entries(A.branches() || {}).forEach(([j, opts]) => opts.forEach(o => {
                const d = g[o.nodeId] && g[o.nodeId].district;
                if (!d || A.isHub(d) || out[d] || (g[j] && g[j].district === d)) return;
                const a = R.getPos(j), b = R.getPos(o.nodeId);
                out[d] = { j, c: o.nodeId, a: [a.x, a.y, a.z], b: [b.x, b.y, b.z] };
            }));
            return out;
        });
        const dists = Object.keys(roads);
        const known = await page.evaluate(async () => (await import('/src/engine/SetPieces.js')).BRANCH_GAG_DISTRICTS);
        ok(`every district on ${MAP} has a gag`, dists.length > 0 && dists.every(d => known.includes(d)),
            `districts ${dists.join(',')}; gags ${known.join(',')}`);

        const still = await page.evaluate(async r => {
            const P = await import('/src/engine/SetPieces.js');
            return P.branchGag(Object.keys(r)[0], r[Object.keys(r)[0]].j, r[Object.keys(r)[0]].c, { reduceMotion: true });
        }, roads);
        ok('reduce motion plays nothing', still === false, `returned ${still}`);

        const rows = [];
        for (const d of dists) {
            const r = roads[d];
            let dx = r.b[0] - r.a[0], dz = r.b[2] - r.a[2]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
            const before = await page.evaluate(async ({ r, dx, dz }) => {
                const R = await import('/src/engine/Renderer.js');
                const cam = R.getCamera();
                // The play camera behind the fork, looking down the new road.
                cam.position.set(r.a[0] - dx * 12, 15, r.a[2] - dz * 12);
                cam.lookAt(r.a[0] + dx * 9, 0.8, r.a[2] + dz * 9);
                return R.getScene().children.length;
            }, { r, dx, dz });
            await page.waitForTimeout(400);
            const played = await page.evaluate(async ({ d, r }) =>
                (await import('/src/engine/SetPieces.js')).branchGag(d, r.j, r.c), { d, r });
            ok(`${d}: the gag plays`, played === true);
            const shots = [];
            for (const [k, at] of [[0, 250], [1, 750], [2, 1300]]) {
                const wait = at - (k ? [0, 250, 750][k] : 0);
                await page.waitForTimeout(wait);
                const f = path.join(__dirname, `gag-${d}-${k}.png`);
                await page.screenshot({ path: f });
                shots.push(f);
            }
            await page.waitForTimeout(1300);
            const after = await page.evaluate(async () => (await import('/src/engine/Renderer.js')).getScene().children.length);
            ok(`${d}: nothing left behind`, after === before, `${before} → ${after}`);
            rows.push([d, shots]);
        }

        const { execFileSync } = require('child_process');
        const py = `
import sys, json, os
from PIL import Image, ImageDraw
rows = json.loads(sys.argv[1]); out = sys.argv[2]
W, H = 300, 533
sheet = Image.new('RGB', (W * 3, H * max(1, len(rows))), (0, 0, 0))
d = ImageDraw.Draw(sheet)
for y, (name, files) in enumerate(rows):
    for x, f in enumerate(files):
        sheet.paste(Image.open(f).convert('RGB').resize((W, H)), (x * W, y * H))
        os.remove(f)
    d.rectangle([0, y * H, 8 * len(name) + 10, y * H + 18], fill=(0, 0, 0))
    d.text((5, y * H + 3), name, fill=(255, 255, 0))
sheet.save(out)
`;
        execFileSync('python3', ['-c', py, JSON.stringify(rows), path.join(__dirname, `shot-branchgag-${MAP}.png`)], { stdio: 'inherit' });
    } catch (e) {
        fail.push('HARNESS: ' + (e && e.message));
    }
    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await browser.close();
    console.log(`\n=== BRANCH GAGS · ${MAP} ===`);
    pass.forEach(p => console.log('  PASS  ' + p));
    fail.forEach(f => console.log('  FAIL  ' + f));
    console.log(`\n${pass.length} passed, ${fail.length} failed`);
    process.exit(fail.length ? 1 : 0);
})();
