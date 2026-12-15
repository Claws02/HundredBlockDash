// Where a player's token stands on a space. One answer, used by every move,
// jump, swap and snap, so no path can put a token somewhere the others don't.
//
// Why this exists: every space is a hex TILE_HEIGHT tall, centred on its node,
// so its top is TILE_TOP above the node. Tokens were set down at y = 0, which
// buried the bottom of every figure in its tile, and a dozen places snapped a
// token to the bare node centre, which dropped two players on one tile inside
// each other and put a token inside the stone column of a City Office.
// THREE is the vendored global.

export const TILE_HEIGHT = 0.4;                 // drawTiles' hex
export const TILE_TOP    = TILE_HEIGHT / 2;
// A token's lowest point sits this far above whatever it stands on. Every
// figure's feet are within 3 cm of its origin, and the shared depth-step rule
// (GROUND_STEP in Renderer.js) is 3 cm, so 2 cm keeps the feet visibly on the
// surface without a gap anyone can see.
export const CLEARANCE   = 0.02;
export const TOKEN_Y     = TILE_TOP + CLEARANCE;

// A City Office (plinth): a stone step with a column in the middle. Tokens
// stand on the step, around the column, never inside it.
export const PLINTH_STEP_Y      = 0.22;          // centre of the step
export const PLINTH_STEP_HEIGHT = 0.45;
export const PLINTH_STEP_TOP    = PLINTH_STEP_Y + PLINTH_STEP_HEIGHT / 2;
export const PLINTH_COLUMN_R    = 1.25;          // widest part of the column
export const PLINTH_STAND_R     = 2.1;           // column 1.25 + a figure's 0.85; step edge is 2.3

// A gate has a row of bars across the middle of its tile. Tokens wait in
// front of the bars instead of standing in them.
export const GATE_STAND_BACK = 1.0;          // widest figure reaches 0.86 ahead of its feet; bars are 0.11 deep
export const GATE_ROW_GAP    = 0.95;        // pillars stand at +/-2.2

// "One token to the side". The hop has always used 0.7 on both maps; the
// first placement on City Circuit used 1.2, so tokens shuffled inward on
// their first move. One value now.
export const SEAT_UNIT = 0.7;

// Seat offset from the centre of a space, in road terms. Two seats keep the
// left/right offsets the game shipped with (qa/ camera probes are framed on
// them); three and four spread around a small ring.
export function seatOffset(seatId, n, unit = SEAT_UNIT) {
    if (n <= 2) return { lat: seatId === 0 ? -unit : unit, fwd: 0 };
    const r = unit * 1.35;
    const a = (Math.PI * 2 * seatId) / n - Math.PI / 2;
    return { lat: Math.cos(a) * r, fwd: Math.sin(a) * r };
}

// The point a seat's token stands on.
//   center  node position (y ignored), fwd  unit road direction (flat),
//   surface 'tile' | 'plinth' | 'gate'
export function restPoint(center, fwd, seatId, n, surface = 'tile') {
    const f = new THREE.Vector3(fwd.x, 0, fwd.z);
    if (f.lengthSq() < 1e-9) f.set(0, 0, -1);
    f.normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(f).normalize();
    const off = seatOffset(seatId, n);
    const p = new THREE.Vector3(center.x, 0, center.z)
        .addScaledVector(right, off.lat)
        .addScaledVector(f, off.fwd);
    if (surface === 'plinth') {
        // Same direction from the column as the seat would have been, pushed
        // out onto the step. A seat straight on the centre goes to the front.
        const d = new THREE.Vector3(p.x - center.x, 0, p.z - center.z);
        if (d.lengthSq() < 1e-6) d.copy(f).negate();
        d.normalize().multiplyScalar(PLINTH_STAND_R);
        p.set(center.x + d.x, PLINTH_STEP_TOP + CLEARANCE, center.z + d.z);
        return p;
    }
    if (surface === 'gate') {
        // In a row across the road, in front of the bars: the ring layout
        // would put the back seats on the far side of them.
        const lat = n <= 2 ? off.lat : (seatId - (n - 1) / 2) * GATE_ROW_GAP;
        p.set(center.x, 0, center.z).addScaledVector(right, lat).addScaledVector(f, -GATE_STAND_BACK);
    }
    p.y = TOKEN_Y;
    return p;
}
