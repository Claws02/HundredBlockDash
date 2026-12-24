// ============================================================
// PASS HOLD — the walk stops for what happens on the way
// ============================================================
// Caleb, Dec 21: "when I got the district hq my character kept moving but the
// camera was not following. Any action that happens during a move needs to
// have the character stay at that action until it is done, the game should
// never have random cuts to new areas, it should all flow together."
//
// What happened: passing an HQ paid out by toasting and calling the next step
// at once. On a first visit the payout also played the HQ's crane shot, which
// parks the camera on 'CINEMATIC' (SetPieces._takeCameraPath) for 1.9 s — so
// the token walked on, out of a shot that stayed at the HQ, and the follow
// camera only came back (with a cut, endCinematic snaps) once the crane ran
// out. Lantern Rock and the Harbours had the other half of it: their toast was
// queued behind the walk and showed up after the token had landed elsewhere.
//
// Now every such step goes through hold(): the token stands on the space, the
// 'passHold' effect plays on it (engine/PassMoment.js — on every phone), the
// callout names the place and the amount, and the walk goes on only when BOTH
// the beat's floor (SCENE.PASS_ACTION) has passed and the effect has handed
// the camera back. If it took the camera, the camera eases back to the token
// (SCENE.PASS_RESUME) before the next step. A human whose token it is can tap
// through the floor once it has been up TAP_MIN_MS; nobody can tap through the
// camera's return.
//
// The Director owns the clock, so a paused match holds here and a rematch's
// Director.reset() drops a hold that was in flight.

import { state } from './GameState.js';
import * as Director from './Director.js';
import * as Fx from '../engine/Fx.js';
import * as PassCallout from '../ui/PassCallout.js';

const TAP_MIN_MS = 600;
let _live = null;
let _last = null;    // { kind, start, end } of the latest hold (performance.now ms), for the probe
const _recent = [];  // the last few, oldest first (a walk's pass hold, then its landing's)

function _off(run) {
    if (run.onTap) document.removeEventListener('pointerdown', run.onTap, true);
    run.onTap = null;
}

// Only the phone of the player who is walking may hurry it on.
function _canTap(player) {
    if (!player || player.isBot) return false;
    return typeof state.localSeat !== 'number' || state.localSeat === player.id;
}

/**
 * Stop `player` where it stands and play `args` ({ kind, amount, icon, title,
 * line, color, crane }) on it; `cont()` runs once the moment is over.
 */
export function hold(player, args, cont) {
    if (_live) { _off(_live); _live = null; }
    const run = { floor: false, fx: false, took: false, done: false, h: null, onTap: null };
    _live = run;
    _last = { kind: args.kind, start: performance.now(), end: 0 };
    _recent.push(_last); if (_recent.length > 8) _recent.shift();
    const mark = _last;
    const go = () => {
        if (run.done || !run.floor || !run.fx) return;
        run.done = true;
        mark.end = performance.now();
        if (_live === run) _live = null;
        _off(run);
        PassCallout.hide();
        if (!state.gameStarted) return;
        if (run.took) Director.hold('PASS_RESUME', cont);
        else cont();
    };
    state.gameState = 'MOVING';
    Fx.play('passHold', { ...args, seat: player.id }, (took) => { run.fx = true; run.took = !!took; go(); });
    run.h = Director.hold(args.beat || 'PASS_ACTION', () => { run.floor = true; go(); });
    if (_canTap(player)) {
        const t0 = performance.now();
        run.onTap = (e) => {
            // A tap on a control (the map, pause, an item) is for that control.
            if (e && e.target && e.target.closest && e.target.closest('button, a, input, [role="button"]')) return;
            if (_live !== run || run.floor || Director.isPaused() || performance.now() - t0 < TAP_MIN_MS) return;
            Director.cancel(run.h);
            run.floor = true;
            go();
        };
        document.addEventListener('pointerdown', run.onTap, true);
    }
}

/** Is a pass hold on screen now (for the probe). */
export function active() { return !!_live; }

/** The latest hold: { kind, start, end } in performance.now ms; end 0 while it runs (for the probe). */
export function lastHold() { return _last ? { ..._last } : null; }

/** The last few holds, oldest first: [{ kind, start, end }] (for the probe). */
export function recentHolds() { return _recent.map(h => ({ ...h })); }
