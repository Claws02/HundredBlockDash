// ============================================================
// PASS MOMENT — the look of a token stopping mid-walk for something
// ============================================================
// The 'passHold' effect (Fx.js). The host's core/PassHold.js decides that the
// walk stops and for how long; this is what that stop looks like, on every
// phone, from data alone: { seat, kind, amount, icon, title, line, color,
// crane }.
//
//   kind 'hq'     an HQ / Harbour paying out. `crane` (a first visit, the
//                 biggest coin event in the game) plays the crane shot over
//                 the token; a revisit rains coins onto it with the camera
//                 still following.
//   kind 'light'  Lantern Rock: the same rain, in the tide's cyan.
//   kind 'shop'   a bot buying at a shop it walks past: the shop's glow.
//   anything else just the callout (a Star the bond can't cover, a steal).
//
// `done(tookCamera)` runs when the moment no longer needs the screen: at once
// when the camera never left the token, after the crane and the glide back to
// the follow camera (never a cut) when it did.

import * as Renderer from './Renderer.js';
import * as SetPieces from './SetPieces.js';
import * as PassCallout from '../ui/PassCallout.js';
import { state } from '../core/GameState.js';
import { SCENE } from '../config/SceneTiming.js';

export function play(a, done) {
    const fin = (took) => { if (done) done(!!took); };
    const p = state.players[a.seat];
    // The host takes the callout down when its hold ends (PassHold); the long
    // timer is only a backstop. A phone that is only watching has nobody to
    // tell it, so it times the hold itself: the crane runs ~1.9 s and the
    // camera glides back after it.
    PassCallout.show(a, state.netReplica ? (SCENE[a.beat] || SCENE.PASS_ACTION) + (a.crane ? 2600 : 0) : 10000);
    if (!p || !p.mesh) { fin(false); return; }
    const coins = (a.kind === 'hq' || a.kind === 'light') && a.amount > 0;
    if (coins) {
        Renderer.tokenReact(p, 'cheer');
        if (a.amount >= 10) Renderer.crowdReact(p.id, 'slump');
    }
    if (a.kind === 'hq' && a.crane) {
        // Done once the camera is back on the token (glided, never cut).
        SetPieces.hqPayout(p, a.amount, () => Renderer.easeBackToFollow(() => fin(true)));
        return;
    }
    if (coins) SetPieces.passPayout(p, a.amount, a.kind === 'light' ? 0x22d3ee : 0xfbbf24);
    else if (a.kind === 'shop') { SetPieces.shopGlow(p.mesh.position.clone()); Renderer.tokenReact(p, 'cheer'); }
    fin(false);
}
