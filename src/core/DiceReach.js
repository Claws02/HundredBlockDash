// ============================================================
// DICE REACH — every space a chosen number can land on
// ============================================================
// Custom Dice used to ask for a number. Caleb's ask: let the player pick the
// SPACE instead, from the map, with every option lit. This works out what the
// options are, by the same rules the walk uses, so the space the player taps
// is exactly the space the token stops on:
//
//   City Circuit / Star Territory: forward along next[0]; at a junction EVERY
//   road is followed, so one number can reach two spaces on different roads.
//   A gate that is still shut is a stop — the walk parks the token on it and
//   raises the challenge — so the gate tile is an option at its exact count
//   and nothing behind it is.
//
//   Hundred Block Dash: pos + n, clamped at the Crown; a shut Rift stops a
//   forward move the same way, so it is an option at its exact count only (an
//   overshoot would bank steps and land somewhere the picker cannot promise).
//
// Each option carries `route`: the junction choices along the way, in order.
// The walk consumes them instead of asking, so no junction prompt appears
// mid-move. Pure: reads the board and the map, changes nothing.

import { state } from './GameState.js';
import * as Tide from './Tide.js';
import * as ActiveMap from '../config/ActiveMap.js';
import { HBD_DEFAULT_CONFIG, ITEMS } from '../config/GameConfig.js';

/** The item's own range, so the copy and the picker cannot drift. */
export function range() {
    const it = ITEMS.custom_dice || {};
    return { min: it.min ?? 1, max: it.max ?? 6 };
}

/**
 * Every space `p` could land on with a number from min to max.
 * Returns [{ to, steps, route: [{ j, to }] }], one per space, fewest steps first.
 */
export function options(p, min = range().min, max = range().max) {
    if (!p) return [];
    const out = ActiveMap.isLinear() ? _linear(p.pos, min, max) : _graph(p.pos, min, max);
    // One entry per space. Two numbers reaching the same space (the Crown) keep
    // the smaller: it is the same landing for less walking.
    const seen = new Map();
    out.forEach(o => { const k = String(o.to); if (!seen.has(k) || seen.get(k).steps > o.steps) seen.set(k, o); });
    return [...seen.values()].sort((a, b) => a.steps - b.steps);
}

/** The option for this space and count, or null. The host checks a pick against this. */
export function find(p, to, steps) {
    return options(p).find(o => String(o.to) === String(to) && (steps === undefined || o.steps === steps)) || null;
}

function _linear(pos, min, max) {
    const cfg = state.hbd || HBD_DEFAULT_CONFIG;
    const out = [];
    for (let n = min; n <= max; n++) {
        const raw = pos + n;
        if (!state.gateOpen && pos < cfg.gatePos && raw >= cfg.gatePos) {
            if (raw === cfg.gatePos) out.push({ to: cfg.gatePos, steps: n, route: [] });
            continue;
        }
        if (raw > cfg.finish) { if (pos < cfg.finish) out.push({ to: cfg.finish, steps: cfg.finish - pos, route: [] }); continue; }
        out.push({ to: raw, steps: n, route: [] });
    }
    return out.filter(o => o.steps >= min);
}

function _graph(pos, min, max) {
    const g = ActiveMap.graph();
    const gateNode = ActiveMap.has('gate') ? ActiveMap.gateNode() : null;
    const out = [];
    // Depth-first over (node, steps used, route). At most two roads per fork and
    // six steps, so this is a handful of nodes.
    const walk = (cur, used, route) => {
        if (used >= min) out.push({ to: cur, steps: used, route });
        if (used >= max) return;
        const nextId = g[cur]?.next?.[0];
        if (!nextId) return;
        if (!ActiveMap.isJunction(nextId)) { walk(nextId, used + 1, route); return; }
        // A flooded sandbar is not a road this turn (Tide.js).
        const roads = (ActiveMap.branches()?.[nextId] || []).filter(o => !Tide.isClosed(o)).map(o => o.nodeId);
        (roads.length ? roads : (g[nextId]?.next || [])).forEach(road => {
            const r = route.concat([{ j: nextId, to: road }]);
            if (gateNode && road === gateNode && !state.gateOpen) {
                // The walk stops here and raises the challenge.
                if (used + 1 >= min) out.push({ to: road, steps: used + 1, route: r, gate: true });
                return;
            }
            walk(road, used + 1, r);
        });
    };
    walk(pos, 0, []);
    return out.filter(o => o.steps >= min);
}
