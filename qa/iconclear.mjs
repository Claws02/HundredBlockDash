// A space's floating icon rises clear of whoever stands on it.
//
// No browser: checks src/engine/IconClear.js against the real figure heights
// (from the character models) and every space icon's real geometry, then
// scans Renderer.js to make sure space icons use it every frame.
//
//   node --no-warnings qa/iconclear.mjs        (npm run iconclear)
//
// What it can't see: the picture. Whether the rise looks natural is a phone check.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.window = globalThis; globalThis.self = globalThis;
globalThis.document = { createElementNS: () => ({ style: {} }), createElement: () => ({ getContext: () => null, style: {} }) };
vm.runInThisContext(readFileSync(path.join(root, 'vendor/three.min.js'), 'utf8'));
const THREE = globalThis.THREE;

const C = await import(path.join(root, 'src/engine/IconClear.js'));
const T = await import(path.join(root, 'src/engine/TokenRest.js'));
const { createCharacterMesh } = await import(path.join(root, 'src/claw-core/engine/CharacterModels.js'));

const problems = [];
const fail = (m) => problems.push(m);
let checks = 0;

// Real figure heights.
const src = readFileSync(path.join(root, 'src/claw-core/engine/CharacterModels.js'), 'utf8');
const types = [...new Set([...src.matchAll(/type === '([a-z_]+)'/g)].map(m => m[1]))];
const figs = [];
for (const t of types) {
    const m = createCharacterMesh(t, 0xff4444);
    m.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m);
    // Stood on a tile, the feet (box.min.y) rest on the tile top.
    figs.push({ t, h: box.max.y, y: (T.TILE_TOP) - box.min.y });
}
const heights = figs.map(f => f.h);
if (heights.length < 6) fail(`only ${heights.length} figures measured`);
const tallest = Math.max(...heights);

// The icon geometries the board floats over spaces (same shapes as Renderer GEOS).
const geos = {
    torus: new THREE.TorusGeometry(0.6, 0.2, 8, 16), tetra: new THREE.TetrahedronGeometry(0.8),
    icosa: new THREE.IcosahedronGeometry(0.8), box: new THREE.BoxGeometry(1, 1, 1),
    cone: new THREE.ConeGeometry(0.6, 1.5, 8), knot: new THREE.TorusKnotGeometry(0.5, 0.15, 32, 8),
    crystal: new THREE.OctahedronGeometry(0.8).applyMatrix4(new THREE.Matrix4().makeScale(1, 2, 1)),
};
const BASE = 2.0;                                     // Renderer _buildFloatingIcon baseY

// 1. Before: an occupied space's icon really did cut into the token (the bug is real).
{
    const half = 0.8 * 2;                             // crystal
    const hit = figs.filter(f => BASE - C.ICON_BOB - half < f.y + f.h).length;
    if (!hit) fail('the old icon height did not overlap any token; the fix is not needed?');
    checks++;
}

// 2. With the lift, no icon at any point of its bob touches any figure on its space,
//    for any seat (1-4 players) and any icon shape.
for (const [name, g] of Object.entries(geos)) {
    g.computeBoundingBox();
    const half = (g.boundingBox.max.y - g.boundingBox.min.y) / 2;
    for (const f of figs) for (let n = 1; n <= 4; n++) for (let s = 0; s < n; s++) {
        const off = T.seatOffset(s, n);
        const occ = [{ x: off.x || 0, y: f.y, z: off.z || 0, h: f.h }];
        const lift = C.iconLift({ x: 0, z: 0 }, occ, BASE, half);
        const bottom = BASE + lift - C.ICON_BOB - half;
        if (bottom < f.y + f.h + C.ICON_GAP - 1e-6) fail(`${name} icon still cuts ${f.t} (seat ${s}/${n})`);
        checks++;
    }
}

// 3. Empty spaces and tokens on the next space don't move the icon.
if (C.iconLift({ x: 0, z: 0 }, [], BASE, 1) !== 0) fail('empty space lifts its icon');
if (C.iconLift({ x: 0, z: 0 }, [{ x: 5, y: 0.5, z: 0, h: tallest }], BASE, 1) !== 0) fail('a token on the next space lifts this icon');
checks += 2;

// 4. Easing settles, never overshoots.
{
    let cur = 0; for (let i = 0; i < 120; i++) { const n = C.easeLift(cur, 2, 1 / 60); if (n > 2 + 1e-9 || n < cur) fail('ease overshoots or goes backwards'); cur = n; }
    if (Math.abs(cur - 2) > 0.01) fail(`ease did not reach the lift: ${cur}`);
    for (let i = 0; i < 240; i++) cur = C.easeLift(cur, 0, 1 / 60);
    if (cur > 0.01) fail(`ease did not settle back: ${cur}`);
    checks += 2;
}

// 5. Wiring: space icons carry their spot, and the loop lifts them.
const R = readFileSync(path.join(root, 'src/engine/Renderer.js'), 'utf8');
const build = R.slice(R.indexOf('function _buildFloatingIcon('), R.indexOf('function _buildFloatingIcon(') + 900);
if (!/spot\s*:/.test(build)) fail('space icons do not record which space they float over');
const loop = R.slice(R.indexOf('function _loop('), R.indexOf('function _loop(') + 3000);
if (!/iconLift\(/.test(loop) || !/easeLift\(/.test(loop)) fail('the render loop does not lift space icons');
checks += 2;

if (problems.length) {
    console.log(`FAIL  ${problems.length} problem(s) in ${checks} checks`);
    problems.slice(0, 40).forEach(p => console.log('  - ' + p));
    process.exit(1);
}
console.log(`PASS  ${checks} checks: ${heights.length} figures (tallest ${tallest.toFixed(2)}) x 7 icon shapes x every seat, icons clear heads, empty spaces untouched, easing settles, wired into the loop`);
