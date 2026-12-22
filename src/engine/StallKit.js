// ============================================================
// STALL KIT — the market stall on every board's shop spaces
// ============================================================
//
// The stall used to be 29 plain meshes (a box counter, flat stripes, square
// valance tabs, round fruit on flat crates), so 29 draw calls a stall and six
// stalls on City Circuit. It is now one CityKit model: one vertex-coloured
// mesh, so one draw call, with the detail paid for in triangles instead
// (docs/MODEL_UPGRADE.md, "the draw-call rule").
//
// The design was drafted and checked in Sculta (a headless modeller) and then
// built here from CityKit pieces, so there is no model file and no loader.
//
// Same footprint and frame as before: local -x faces the road and the shopper,
// the counter runs along local z, the road-side posts are the short ones so
// the awning tips toward the shopper. The caller still adds the board's own
// sign on top.
// ============================================================

import { Kit, at } from './CityKit.js';

const WOOD   = 0x8a5a2b;
const DARK   = 0x5a3a1c;
const TOP    = 0xd9b382;
const POST   = 0x3b3f46;
const WHITE  = 0xf8fafc;
const GOODS  = [0xef4444, 0xf59e0b, 0x22c55e, 0xa855f7];

const AWNING_TILT = Math.atan2(0.4, 1.3);
const AWNING_AT   = at(-0.05, 2.42, 0, 0, 0, AWNING_TILT);
const LEN = 3.2, BANDS = 6, SCALLOPS = 8;

// A small seeded jitter, so each crate's heap differs but a board looks the
// same every time it is built.
function _jit(n) { const x = Math.sin(n * 91.7 + 13.3) * 43758.5453; return x - Math.floor(x); }

/** The stall as one kit model: `awningColor` for the panel and stripes, `seed` picks the fruit. */
export function marketStall(awningColor, seed = 0) {
    const k = new Kit();
    const s = Math.abs(Math.round(seed)) || 0;

    // Counter: bevelled body, a dark frame round a recessed panel in the
    // district's colour on the shopper side, and a top with a chamfered lip.
    k.box('body', 1.1, 1.0, 2.8, at(0, 0.5, 0), WOOD, { ch: 0.05 });
    for (const y of [0.22, 0.88]) k.box('body', 0.08, 0.06, 2.56, at(-0.57, y, 0), DARK, { ch: 0.015 });
    for (const z of [-1.25, 1.25]) k.box('body', 0.08, 0.72, 0.06, at(-0.57, 0.55, z), DARK, { ch: 0.015 });
    k.box('body', 0.04, 0.6, 2.44, at(-0.56, 0.55, 0), awningColor);
    for (const y of [0.12, 0.92]) k.box('body', 0.03, 0.025, 2.7, at(0.56, y, 0), DARK);   // plank lines on the back
    k.box('body', 1.35, 0.1, 3.0, at(-0.08, 1.05, 0), TOP, { ch: 0.035, skipBottom: false });

    // Posts on round feet; the road-side pair is shorter.
    for (const [x, z] of [[-0.62, -1.42], [-0.62, 1.42], [0.55, -1.42], [0.55, 1.42]]) {
        const h = x < 0 ? 2.2 : 2.6;
        k.cyl('body', 0.06, 0.06, h, 8, at(x, h / 2, z), POST);
        k.cyl('body', 0.1, 0.1, 0.06, 8, at(x, 0.03, z), POST);
    }

    // Awning: six bands, a rolled edge on the road side, and a scalloped
    // valance of half-discs under it, all tipped by the awning's tilt.
    const bw = LEN / BANDS;
    for (let i = 0; i < BANDS; i++) {
        const z = -LEN / 2 + (i + 0.5) * bw, col = i % 2 ? WHITE : awningColor;
        k.box('body', 1.75, 0.06, bw - 0.01, AWNING_AT.clone().multiply(at(0, 0, z)), col, { ch: 0.02, skipBottom: false });
        k.cyl('body', 0.06, 0.06, bw - 0.01, 8, AWNING_AT.clone().multiply(at(-0.87, 0, z, Math.PI / 2, 0, 0)), col);
    }
    const sw = LEN / SCALLOPS;
    for (let i = 0; i < SCALLOPS; i++) {
        const z = -LEN / 2 + (i + 0.5) * sw;
        // A half-disc hanging under the rolled edge, facing the road: the
        // half-cylinder's axis turned from y to x puts its round side down.
        const half = new THREE.CylinderGeometry(sw / 2 - 0.01, sw / 2 - 0.01, 0.03, 12, 1, false, 0, Math.PI);
        k.geo('body', half, AWNING_AT.clone().multiply(at(-0.9, -0.05, z, 0, 0, -Math.PI / 2)), i % 2 ? WHITE : awningColor);
    }

    // Goods: four open crates, each heaped with fruit of one colour.
    for (let i = 0; i < 4; i++) {
        const z = -1.05 + i * 0.7, cx = -0.15, cy = 1.1;
        k.box('body', 0.5, 0.03, 0.55, at(cx, cy + 0.015, z), WOOD);
        for (const dz of [-0.26, 0.26]) k.box('body', 0.5, 0.2, 0.03, at(cx, cy + 0.1, z + dz), WOOD, { ch: 0.01 });
        for (const dx of [-0.235, 0.235]) k.box('body', 0.03, 0.2, 0.49, at(cx + dx, cy + 0.1, z), WOOD, { ch: 0.01 });
        const col = GOODS[(i + (s % 4)) % 4];
        for (let j = 0; j < 5; j++) {
            const n = s * 31 + i * 7 + j;
            const fx = cx + (_jit(n) - 0.5) * 0.24, fz = z + (_jit(n + 0.5) - 0.5) * 0.28, fy = cy + 0.16 + _jit(n + 0.25) * 0.06;
            k.geo('body', new THREE.SphereGeometry(0.11, 7, 4), at(fx, fy, fz), col);
        }
    }

    const grp = k.build();
    grp.userData.kit = { model: 'stall', seed: s, hq: false };
    return grp;
}
