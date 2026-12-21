// ============================================================
// MINIGAME ROSTER — which claw-core minigames a Hundred Block Dash match deals
// ============================================================
// Caleb, 2026-12-21: "all hundred block dash minigames shall be the faster
// games. No bowling, no brainrot tower, keep 4 in a row, no minigolf."
//
// The games live in claw-core, which this app may not change, so the cut is
// made here, on the deal. claw-core's nextMgType() pops from `state.mgBag` and
// only refills it (from its own eligibleTypes()) when it is empty. trimBag()
// runs just before every board deal: it drops the cut games from the bag and,
// when that leaves nothing, refills it itself from the same surface-filtered
// pool minus the cut games, so claw-core never refills with them. The
// no-back-to-back-repeat rule is kept the same way claw-core keeps it.
//
// Online rounds are picked by the host in NetMinigame.pickGame(), which reads
// dealtParallel() below. The minigame arcade ("play any minigame") is not a
// match and still lists every game.
import { state } from '../core/GameState.js';
import { eligibleTypes } from '../claw-core/minigames/MinigameManager.js';
import { MG_PARALLEL } from '../claw-core/config/MinigameRegistry.js';

// claw-core registry ids. 'brainrot' is BRAINROT TOWER.
export const EXCLUDED = new Set(['bowling', 'brainrot', 'minigolf']);

export const isDealt = type => !EXCLUDED.has(type);

/** The games this match's table may be dealt: claw-core's surface pool, minus the cut. */
export function matchPool() {
    const all = eligibleTypes();
    const kept = all.filter(isDealt);
    // Never hand back nothing: a surface whose whole pool was cut keeps its pool.
    return kept.length ? kept : all;
}

/** The across-phones games a match may be dealt, in registry order. */
export function dealtParallel() {
    const kept = MG_PARALLEL.filter(isDealt);
    return kept.length ? kept : MG_PARALLEL.slice();
}

/** Ready `state.mgBag` for claw-core's nextMgType(): no cut games, never empty. */
export function trimBag() {
    const bag = Array.isArray(state.mgBag) ? state.mgBag.filter(isDealt) : [];
    if (bag.length === 0) {
        const pool = matchPool();
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        bag.push(...pool);
    }
    // nextMgType() pops the end. Keep the last game dealt off the top.
    const last = bag.length - 1;
    if (last > 0 && bag[last] === state.mgLastType) {
        const swap = Math.floor(Math.random() * last);
        [bag[last], bag[swap]] = [bag[swap], bag[last]];
    }
    state.mgBag = bag;
}
