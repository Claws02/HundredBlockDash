// ============================================================
// A SPACE'S FLOATING ICON MAKES ROOM FOR WHOEVER STANDS ON IT
//
// Every space has a bobbing icon (gem, ring, cone...) whose centre sits at a
// fixed 2 units over the board. Tokens stand 1.2 to 2.2 units tall on top of
// the tile, so the icon floated straight through the head of anyone standing
// there: the active player's own space, every turn. The icon now rises clear
// of the tallest token on its space, and settles back once they leave.
//
// Pure math, no three.js, so qa/iconclear.mjs can check it without a browser.
// ============================================================

export const ICON_REACH = 2.2;   // how far from the space centre a token counts as on it
export const ICON_GAP = 0.35;    // clearance over the token's head, at the bottom of the bob
export const ICON_BOB = 0.35;    // the bob's amplitude (Renderer's loop)

// spot: {x, z} of the space. occupants: [{x, y, z, h}] (token position and
// height above it). baseY: the icon's resting centre. half: half the icon's
// height. Returns how far to lift the icon (0 when the space is empty).
export function iconLift(spot, occupants, baseY, half) {
    let top = -Infinity;
    for (const o of occupants) {
        const dx = o.x - spot.x, dz = o.z - spot.z;
        if (dx * dx + dz * dz > ICON_REACH * ICON_REACH) continue;
        top = Math.max(top, o.y + o.h);
    }
    if (top === -Infinity) return 0;
    const lowest = baseY - ICON_BOB - half;             // icon's bottom at the low point of the bob
    return Math.max(0, top + ICON_GAP - lowest);
}

// Ease a current lift toward the wanted one; quick to rise, gentle to settle.
export function easeLift(cur, want, dt) {
    const rate = want > cur ? 9 : 3;
    return cur + (want - cur) * Math.min(1, rate * dt);
}
