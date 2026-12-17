// Tokens stand ON their space, never in it, and never inside each other.
//
// No browser: loads the vendored three.js and the real character models, and
// checks src/engine/TokenRest.js (the one place every move, jump, swap and
// snap gets a token's position from) against the real geometry of every
// figure. Then it scans the code for the old ways a token got buried: a
// token set to y = 0, or snapped to the bare centre of its node.
//
//   node --no-warnings qa/tokens.mjs        (npm run tokens)
//
// What it can't see: the picture. Whether a figure LOOKS grounded under the
// game's lighting is a phone check.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
globalThis.window = globalThis; globalThis.self = globalThis;
globalThis.document = { createElementNS: () => ({ style: {} }), createElement: () => ({ getContext: () => null, style: {} }) };
vm.runInThisContext(readFileSync(path.join(root, 'vendor/three.min.js'), 'utf8'));

const T = await import(path.join(root, 'src/engine/TokenRest.js'));
const { createCharacterMesh } = await import(path.join(root, 'src/claw-core/engine/CharacterModels.js'));

const problems = [];
const fail = (m) => problems.push(m);

// Every figure the game can put on the board, read from the models file.
const src = readFileSync(path.join(root, 'src/claw-core/engine/CharacterModels.js'), 'utf8');
const types = [...new Set([...src.matchAll(/type === '([a-z_]+)'/g)].map(m => m[1]))];
if (types.length < 10) fail(`only found ${types.length} character types; the scan of CharacterModels.js broke`);

const figs = types.map(t => {
    const g = createCharacterMesh(t, 0x3b82f6);
    g.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(g);
    return { t, feet: b.min.y, front: b.max.z, width: b.max.x - b.min.x };
});
const narrowest = Math.min(...figs.map(f => f.width));
const deepest   = Math.max(...figs.map(f => f.front));

// The surfaces, from the same constants the renderer builds them with.
const SURF = {
    tile:   T.TILE_TOP,
    gate:   T.TILE_TOP,
    plinth: T.PLINTH_STEP_TOP,
};
const HEX_CORNER = 1.6;             // drawTiles' hex radius
const BAR_HALF   = 0.11;            // gate bars are 0.22 deep, on the gate's centre line
const center = new THREE.Vector3(5, 0, -7);
const fwd    = new THREE.Vector3(0.6, 0, -0.8);

let checks = 0;
for (const surface of Object.keys(SURF)) {
    for (let n = 1; n <= 4; n++) {
        const pts = [];
        for (let seat = 0; seat < n; seat++) {
            const p = T.restPoint(center, fwd, seat, n, surface);
            pts.push(p);
            for (const f of figs) {
                checks++;
                const lowest = p.y + f.feet;
                if (lowest < SURF[surface] - 1e-6)
                    fail(`${surface} ${n}p seat ${seat}: ${f.t} feet ${(SURF[surface] - lowest).toFixed(3)} below the surface`);
                if (lowest > SURF[surface] + 0.06)
                    fail(`${surface} ${n}p seat ${seat}: ${f.t} floats ${(lowest - SURF[surface]).toFixed(3)} above the surface`);
            }
            const d = Math.hypot(p.x - center.x, p.z - center.z);
            if (surface === 'tile' && d > HEX_CORNER - 0.6)
                fail(`tile ${n}p seat ${seat}: stands ${d.toFixed(2)} from the centre, off its tile`);
            if (surface === 'gate') {
                const along = (p.x - center.x) * fwd.x / fwd.length() + (p.z - center.z) * fwd.z / fwd.length();
                if (along > -(deepest + BAR_HALF))
                    fail(`gate ${n}p seat ${seat}: the widest figure reaches into the bars (${along.toFixed(2)})`);
                if (d > HEX_CORNER + 0.2) fail(`gate ${n}p seat ${seat}: ${d.toFixed(2)} from the centre, off its tile`);
            }
            if (surface === 'plinth') {
                if (d < T.PLINTH_COLUMN_R + 0.8) fail(`plinth ${n}p seat ${seat}: ${d.toFixed(2)} from the centre, inside the column`);
                if (d > 2.3) fail(`plinth ${n}p seat ${seat}: ${d.toFixed(2)} from the centre, off the step`);
            }
        }
        // Two seats on one space never share a spot.
        // At a gate three or four queue in a zigzag; 1.1 keeps them from standing in each other.
        const minGap = surface === 'tile' ? Math.min(1.2, narrowest) : surface === 'gate' ? 1.1 : 0.9;
        for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
            const g = Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z);
            if (g < minGap) fail(`${surface} ${n}p: seats ${i} and ${j} are ${g.toFixed(2)} apart`);
        }
    }
}

// The renderer's tile and plinth step must be built from these numbers.
const R = readFileSync(path.join(root, 'src/engine/Renderer.js'), 'utf8');
if (!/new THREE\.CylinderGeometry\(1\.6, 1\.6, TILE_HEIGHT, 6\)/.test(R)) fail('Renderer builds the tile hex without TILE_HEIGHT');
if (!/CylinderGeometry\(2\.3, 2\.6, PLINTH_STEP_HEIGHT, 12\)/.test(R)) fail('Renderer builds the plinth step without PLINTH_STEP_HEIGHT');

// Every hop lands where tokenRestPos says.
const hop = R.slice(R.indexOf('export function animatePlayerHop'), R.indexOf('export function animatePlayerHop') + 900);
if (!/tokenRestPos\(player, targetNodeId/.test(hop)) fail('animatePlayerHop no longer takes its landing spot from tokenRestPos');

// The old ways a token got buried or stacked.
const scan = [
    ['src/engine/Renderer.js', R],
    ['src/core/GameController.js', readFileSync(path.join(root, 'src/core/GameController.js'), 'utf8')],
    ['src/net/NetSync.js', readFileSync(path.join(root, 'src/net/NetSync.js'), 'utf8')],
];
const bad = [
    [/\b(?:p|player|playerA|playerB|opp|mover)\.mesh\.position\.(?:set\([^,]+,\s*0\s*,|y\s*=\s*0\s*;)/, 'sets a token to y = 0 (inside its tile)'],
    [/\.mesh\.position\.copy\(\s*(?:Renderer\.)?getPos\(/, 'snaps a token to the bare node centre (no seat, y = 0)'],
];
for (const [file, text] of scan) {
    text.split('\n').forEach((line, i) => {
        for (const [re, why] of bad) if (re.test(line)) fail(`${file}:${i + 1} ${why}`);
    });
}

if (problems.length) {
    console.log(`FAIL  ${problems.length} problem(s) in ${checks} placements`);
    problems.slice(0, 40).forEach(p => console.log('  - ' + p));
    process.exit(1);
}
console.log(`PASS  ${figs.length} figures × 3 surfaces × 1-4 seats (${checks} placements), seats apart, no buried or centre snaps in the code`);
