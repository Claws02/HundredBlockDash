// ============================================================
// WHERE THE SUN'S SHADOW MAP IS SPENT
//
// The City's shadow map covered the whole board, 200 units across, at 2048
// texels: about a tenth of a unit per texel. A token is about 1.7 units tall,
// so its shadow was a jagged blob, and walls cast saw-toothed edges right
// where the play camera looks. The same map aimed at the part of the city the
// camera is looking at is two to three times sharper there, and falls back to
// the whole board for the overview shots.
//
// Pure math, no three.js, so qa/shadowfit.mjs can check it without a browser.
// ============================================================

export const SHADOW_WIDE = 100;   // half-width: the whole City board, as before
export const SHADOW_TIGHT = 40;   // half-width in the close play camera
const AHEAD = 0.35;               // share of the box pushed ahead of the look point
const STEP = 2;                   // half-width moves in steps, so texels hold still

function norm(v) {
    const l = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / l, y: v.y / l, z: v.z / l };
}
function cross(a, b) {
    return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

// The axes three.js gives a camera that looks along -toLight with up = +Y,
// which is how the shadow camera is aimed. Snapping the box centre to whole
// texels along these axes stops shadow edges crawling as the camera moves.
export function lightBasis(toLight) {
    const z = norm(toLight);
    const x = norm(cross({ x: 0, y: 1, z: 0 }, z));
    const y = cross(z, x);
    return { x, y, z };
}

// camPos, camDir: the play camera (camDir is a unit vector).
// toLight: direction from the ground toward the sun.
// Returns the box centre on the ground and its half-width.
export function fitShadowBox(camPos, camDir, toLight, opts = {}) {
    const wide = opts.wide ?? SHADOW_WIDE, tight = opts.tight ?? SHADOW_TIGHT;
    const mapSize = opts.mapSize ?? 2048;
    let cx = 0, cz = 0, half = wide;
    if (camDir.y < -0.05) {
        const d = -camPos.y / camDir.y;              // distance to the ground along the view
        half = Math.min(wide, Math.max(tight, d * 1.6));
        cx = camPos.x + camDir.x * d;
        cz = camPos.z + camDir.z * d;
        const g = Math.hypot(camDir.x, camDir.z);
        const t = (half - tight) / Math.max(1e-6, wide - tight);
        if (g > 1e-4) {
            const push = half * AHEAD * (1 - t);     // none once the box is the whole board
            cx += camDir.x / g * push;
            cz += camDir.z / g * push;
        }
    }
    half = Math.min(wide, Math.ceil(half / STEP) * STEP);
    const B = lightBasis(toLight);
    const texel = (2 * half) / mapSize;
    const p = { x: cx, y: 0, z: cz };
    const a = Math.round(dot(p, B.x) / texel) * texel;
    const b = Math.round(dot(p, B.y) / texel) * texel;
    const c = dot(p, B.z);
    return {
        x: B.x.x * a + B.y.x * b + B.z.x * c,
        y: B.x.y * a + B.y.y * b + B.z.y * c,
        z: B.x.z * a + B.y.z * b + B.z.z * c,
        half,
    };
}
