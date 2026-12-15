// The City's sun shadows are aimed where the camera looks.
//
// No browser: checks src/engine/ShadowFit.js, the math that places the sun's
// shadow box each frame, against the real follow-camera numbers and a sweep
// of camera poses over the board. It checks that the box:
//   - is tighter (sharper) in the play camera than the old whole-board box,
//   - always covers the spot the camera looks at and the ground just below
//     the bottom of the screen,
//   - goes back to the whole board, centred, for the overview shots,
//   - changes smoothly (no jumps bigger than a step) as the camera moves,
//   - sits on whole shadow texels, so edges don't crawl.
// Then it scans Renderer.js to make sure the box is actually refitted every
// frame and the soft shadow filter is on.
//
//   node --no-warnings qa/shadowfit.mjs        (npm run shadowfit)
//
// What it can't see: the picture. Whether shadows LOOK sharper, and whether
// any go missing at the far edge of the screen, is a screenshot and phone check.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = await import(path.join(root, 'src/engine/ShadowFit.js'));

const problems = [];
const fail = (m) => problems.push(m);
const toLight = { x: 60, y: 60, z: -30 };          // the City sun's direction (Renderer init)
const unit = (v) => { const l = Math.hypot(v.x, v.y, v.z); return { x: v.x / l, y: v.y / l, z: v.z / l }; };

// Follow camera, from Renderer CAM.city: 19 back, 26 up, looking 7 ahead at y 1.2.
function followPose(gx, gz, hx, hz) {
    const pos = { x: gx - hx * 19, y: 26, z: gz - hz * 19 };
    const look = { x: gx + hx * 7, y: 1.2, z: gz + hz * 7 };
    return { pos, dir: unit({ x: look.x - pos.x, y: look.y - pos.y, z: look.z - pos.z }), look };
}

// 1. Sharper in the play camera.
const f0 = followPose(10, -20, 0, 1);
const b0 = S.fitShadowBox(f0.pos, f0.dir, toLight);
if (!(b0.half < S.SHADOW_WIDE * 0.7)) fail(`follow camera box is not tighter: half ${b0.half} (whole board ${S.SHADOW_WIDE})`);
const gain = (S.SHADOW_WIDE / b0.half).toFixed(2);

// 2. Covers the look point and the ground under the bottom of the screen, everywhere on the board.
let checks = 0;
for (let gx = -90; gx <= 90; gx += 15) for (let gz = -90; gz <= 90; gz += 15) for (let a = 0; a < 360; a += 45) {
    const hx = Math.sin(a * Math.PI / 180), hz = Math.cos(a * Math.PI / 180);
    const f = followPose(gx, gz, hx, hz);
    const b = S.fitShadowBox(f.pos, f.dir, toLight);
    const L = S.lightBasis(toLight);
    const inBox = (p) => {
        const d = { x: p.x - b.x, y: p.y - b.y, z: p.z - b.z };
        const u = d.x * L.x.x + d.y * L.x.y + d.z * L.x.z, v = d.x * L.y.x + d.y * L.y.y + d.z * L.y.z;
        return Math.abs(u) <= b.half && Math.abs(v) <= b.half;
    };
    const token = { x: gx, y: 0, z: gz };
    const nearEdge = { x: gx - hx * 8, y: 0, z: gz - hz * 8 };  // bottom of a portrait screen
    const far = { x: gx + hx * 45, y: 0, z: gz + hz * 45 };      // well up the screen
    if (!inBox(f.look)) fail(`look point outside the box at (${gx},${gz}) heading ${a}`);
    if (!inBox(token)) fail(`token outside the box at (${gx},${gz}) heading ${a}`);
    if (!inBox(nearEdge)) fail(`ground below the screen outside the box at (${gx},${gz}) heading ${a}`);
    if (!inBox(far)) fail(`ground 45 ahead outside the box at (${gx},${gz}) heading ${a}`);
    checks += 4;
}

// 3. Overview shots get the old whole-board box, centred.
for (const v of [{ pos: { x: 0, y: 235, z: 0.1 }, look: { x: 0, y: 0, z: 0 } },
                 { pos: { x: 0, y: 120, z: 130 }, look: { x: 0, y: 0, z: 0 } }]) {
    const dir = unit({ x: v.look.x - v.pos.x, y: v.look.y - v.pos.y, z: v.look.z - v.pos.z });
    const b = S.fitShadowBox(v.pos, dir, toLight);
    if (b.half !== S.SHADOW_WIDE) fail(`overview box is ${b.half}, not the whole board`);
    if (Math.hypot(b.x, b.z) > 1) fail(`overview box is off centre by ${Math.hypot(b.x, b.z).toFixed(2)}`);
    checks += 2;
}
// Looking level or up (a flyover frame) also falls back to the whole board.
{
    const b = S.fitShadowBox({ x: 0, y: 20, z: 50 }, unit({ x: 0, y: 0.1, z: -1 }), toLight);
    if (b.half !== S.SHADOW_WIDE) fail(`level camera box is ${b.half}, not the whole board`);
    checks++;
}

// 4. Smooth: a camera rising from the follow height to the overview never jumps.
{
    let prev = null;
    for (let k = 0; k <= 200; k++) {
        const t = k / 200;
        const pos = { x: 0, y: 26 + t * 200, z: -19 + t * 140 };
        const look = { x: 0, y: 1.2, z: 7 * (1 - t) };
        const dir = unit({ x: look.x - pos.x, y: look.y - pos.y, z: look.z - pos.z });
        const b = S.fitShadowBox(pos, dir, toLight);
        if (prev) {
            if (Math.abs(b.half - prev.half) > 2.01) fail(`box size jumps ${prev.half} -> ${b.half} at step ${k}`);
            if (Math.hypot(b.x - prev.x, b.z - prev.z) > 6) fail(`box centre jumps ${Math.hypot(b.x - prev.x, b.z - prev.z).toFixed(1)} at step ${k}`);
        }
        prev = b; checks++;
    }
}

// 5. Snapped to whole texels.
{
    const L = S.lightBasis(toLight);
    const f = followPose(13.37, -41.2, 0.6, 0.8);
    const b = S.fitShadowBox(f.pos, f.dir, toLight);
    const texel = 2 * b.half / 2048;
    const u = (b.x * L.x.x + b.y * L.x.y + b.z * L.x.z) / texel, v = (b.x * L.y.x + b.y * L.y.y + b.z * L.y.z) / texel;
    if (Math.abs(u - Math.round(u)) > 1e-6 || Math.abs(v - Math.round(v)) > 1e-6) fail('box centre is not on a whole texel');
    checks++;
}

// 6. Wiring: the Renderer refits every frame, before drawing, and uses soft shadows.
const R = readFileSync(path.join(root, 'src/engine/Renderer.js'), 'utf8');
if (!/shadowMap\.type\s*=\s*THREE\.PCFSoftShadowMap/.test(R)) fail('Renderer does not turn on the soft shadow filter');
if (!/import\s*\{[^}]*fitShadowBox[^}]*\}\s*from\s*'\.\/ShadowFit\.js'/.test(R)) fail('Renderer does not import fitShadowBox');
const loop = R.slice(R.indexOf('function _loop('), R.indexOf('// THE NEAR PLANE'));
const fitAt = loop.indexOf('_fitShadow()'), drawAt = loop.lastIndexOf('renderer.render(scene, camera)');
if (fitAt < 0 || drawAt < 0 || fitAt > drawAt) fail('the render loop does not refit the shadow box before it draws');
checks += 3;

if (problems.length) {
    console.log(`FAIL  ${problems.length} problem(s) in ${checks} checks`);
    problems.slice(0, 40).forEach(p => console.log('  - ' + p));
    process.exit(1);
}
console.log(`PASS  ${checks} checks: play-camera shadows ${gain}x sharper, look point and screen covered across the board, whole board in overviews, no jumps, texel-snapped, wired into the loop`);
