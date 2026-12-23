// ============================================================
// FX — the effects, described as data so another phone can play them
// ============================================================
// A snapshot says what the game IS. `Scenes` says which card is on screen.
// Neither says that five coins just flew out of Ana's pocket, that the saucer
// is overhead, or that the gate has shattered — and those are most of what a
// turn actually looks like.
//
// Reported from two devices: the host phone showed every animation, the
// computer that joined showed nothing but the pop-ups. The board was correct on
// both — the client's token really does walk, and its camera really does follow
// (qa/netfx.js measures both, and they match the host's). What was missing was
// everything AROUND the token, which is what made a live board look dead.
//
// So: one call that plays an effect here AND tells everybody else to play it.
//
// THE RULE THAT MAKES THIS WORK: an effect is named by DATA a client can
// resolve on its own — a node id, a seat number, a count. Never a world
// vector, never a mesh, never a player object. `Renderer.getPos('r14')` gives
// the same point on every device; a `THREE.Vector3` sent over the wire is three
// numbers that were true on one phone's board at one instant.
//
// The `onDone` continuations stay local and are the host's alone. They advance
// the turn, and a client must never advance anything — its copy runs for the
// look of the thing and hands back to nobody.

import * as SetPieces from './SetPieces.js';
import * as Renderer from './Renderer.js';
import * as Scenes from '../ui/Scenes.js';
import * as BotDuelCard from '../ui/BotDuelCard.js';
import * as MapTour from './MapTour.js';
import * as PassMoment from './PassMoment.js';
import { state } from '../core/GameState.js';
import { ALLIES } from '../config/GameConfig.js';
import * as UIManager from '../ui/UIManager.js';
import * as BuddyChip from '../ui/BuddyChip.js';
import * as BuddyWonCard from '../ui/BuddyWonCard.js';
import * as BuddyPower from '../ui/BuddyPower.js';

const _seat = id => state.players[id];
// The token the effect is about reacts too, when the effect names a seat.
const _react = (a, kind) => { if (typeof a.seat === 'number') Renderer.tokenReact(_seat(a.seat), kind); };
// And the rest of the table reacts to it: a rival's big win gets a slump, a
// rival's big loss gets a cheer. Inside the effect itself, so a replay on
// another phone plays the same crowd from the same data.
const _crowd = (seat, kind) => { if (typeof seat === 'number') Renderer.crowdReact(seat, kind); };

/**
 * Where an effect happens.
 *
 * A tile id resolves to the tile's centre, which is right for anything that
 * belongs to the SQUARE — a shop's glow, the gate shattering. But a burst of
 * coins belongs to the PLAYER, and above two seats the tokens stand offset
 * around the tile rather than on it, so a tile-centre pop would detach from
 * the piece it is about. Naming a seat uses that token's own position, which
 * is identical on every device (qa/netfx.js measures exactly this: the
 * client's token positions match the host's).
 */
function _pos(a) {
    if (typeof a.seat === 'number') {
        const p = state.players[a.seat];
        if (p && p.mesh) return p.mesh.position.clone();
    }
    return Renderer.getPos(a.node);
}

// Every effect, and how to play one from its data. Anything not in here is not
// mirrored — the same safe default as SCENE_TIER.
const FX = {
    coinPop:      (a, done) => { SetPieces.coinPop(_pos(a), !!a.big); _react(a, 'cheer'); if (a.big) _crowd(a.seat, 'slump'); done && done(); },
    finePop:      (a, done) => { SetPieces.finePop(_pos(a), !!a.big, a.lost !== false); if (a.lost !== false) { _react(a, 'flinch'); if (a.big) _crowd(a.seat, 'cheer'); } done && done(); },
    trucePop:     (a, done) => { SetPieces.trucePop(Renderer.getPos(a.a), Renderer.getPos(a.b)); done && done(); },
    shopGlow:     (a, done) => { SetPieces.shopGlow(_pos(a)); done && done(); },
    mysteryUnbox: (a, done) => SetPieces.mysteryUnbox(_pos(a), done || (() => {})),
    anchorSpring: (a, done) => SetPieces.anchorSpring(_pos(a), done || (() => {})),
    gateBreach:   (a, done) => SetPieces.gateBreach(_pos(a), done || (() => {})),
    allyArrival:  (a, done) => SetPieces.allyArrival(_pos(a), done || (() => {})),
    // A new buddy on the board: the camera goes to them and a banner names them,
    // where they are and how far the player to move is from them. Named by a
    // node id and a buddy type. The host's Director holds SCENE.BUDDY_ARRIVAL
    // before the buddy report goes up; `done` is just the camera's arrival.
    buddyAppear:  (a, done) => { BuddyChip.showArrival(a.node, a.type); BuddyChip.update(); SetPieces.allyArrival(Renderer.getPos(a.node), done || (() => {})); },
    magnetPull:   (a, done) => { Renderer.tokenReact(_seat(a.thief), 'cheer', 0.2); Renderer.tokenReact(_seat(a.victim), 'slump', 0.2); SetPieces.magnetPull(_seat(a.thief), _seat(a.victim), a.coins, done || (() => {})); },
    // A buddy changes hands by walking past its holder. The line rides in the
    // effect so every phone reads it as it happens — a toast is not mirrored on
    // its own, and this one is the only notice the steal gets.
    buddySteal:   (a, done) => {
        const thief = _seat(a.thief), victim = _seat(a.victim);
        Renderer.tokenReact(thief, 'cheer', 0.2); Renderer.tokenReact(victim, 'slump', 0.2);
        if (thief && victim) UIManager.toast(`${ALLIES[a.type]?.icon || '🤝'} ${thief.name} stole ${victim.name}'s buddy!`, '#f97316', { urgent: true });
        SetPieces.buddySteal(thief, victim, a.type, done || (() => {}));
    },
    // A buddy won (or taken by passing): the card with the buddy's figure and
    // what it does. Named by a seat and a buddy type. `done` is the host's
    // continuation and runs when the card comes down; phase 'close' is the host
    // telling every other phone that it has.
    buddyWon:     (a, done) => {
        if (a.phase === 'close') { BuddyWonCard.hideNow(); done && done(); return; }
        _react(a, 'cheer');
        BuddyWonCard.show(a, done);
    },
    // A buddy's power paying out: "🌮 Vendor +2" over the holder's token.
    // { seat, type, kind: coins|interest|blocked|double|ride, amount?, left? }
    buddyPower:   (a, done) => { BuddyPower.show(a); done && done(); },
    hqPayout:     (a, done) => { _crowd(a.seat, 'slump'); SetPieces.hqPayout(_seat(a.seat), a.amount, done || (() => {})); },
    // A token stopped mid-walk for something (core/PassHold.js): the payout or
    // glow on it, and the callout naming it and the amount. Named by seat and
    // plain values; `done(tookCamera)` is the host's.
    passHold:     (a, done) => PassMoment.play(a, done),
    duelFaceoff:  (a, done) => SetPieces.duelFaceoff(_seat(a.a), _seat(a.b), done || (() => {})),
    swap:         (a, done) => Renderer.playSwapCinematic(_seat(a.a), _seat(a.b), done || (() => {})),
    // Moving spaces. Named by seat and node ids, so a phone that joined flies
    // the same token down the same road to the same space. The host moves the
    // rules (p.pos) only when its own copy lands; a client's copy is the look.
    boostBurst:   (a, done) => SetPieces.boostBurst(_seat(a.seat), done || (() => {})),
    forcedTravel: (a, done) => SetPieces.forcedTravel(_seat(a.seat), a.to, a.path, a.style, done || (() => {})),
    // Point the follow camera at a seat that is not the one whose turn it is
    // (the tide washing someone back off a sandbar), or back ({ seat: null }).
    // `done` once the camera has glided there.
    follow:       (a, done) => { Renderer.setFollowSeat(a.seat); Renderer.glideToFollow(done || null); },
    // Star Territory. Both are named entirely by DATA a client can resolve on
    // its own — a seat, two node ids — so the comet crosses every device's
    // board, which is the whole point of beat 4: it is how the OTHER player
    // learns where the next Star went without reading a HUD.
    starClaim:    (a, done) => { _react(a, 'cheer'); _crowd(a.seat, 'slump'); SetPieces.starClaim(_seat(a.seat), a.node, a.to, done || (() => {})); },
    shardFuse:    (a, done) => { _crowd(a.seat, 'slump'); SetPieces.shardFuse(_seat(a.seat), done || (() => {})); },
    // The minigame's result on the board: the winner cheers, everyone who
    // played and lost slumps, and a tie has every player cheering.
    // The opening map tour. The host names the stops (node ids and space
    // types); each phone flies its own camera and can skip it on its own.
    mapTour:      (a, done) => MapTour.fromFx(a.stops, done),
    // Tidal Isles. The boat from Lantern Rock to a dock (seat, node id), and
    // the board's state as a set piece: { tide: 'low'|'high', day: 0..1,
    // treasure: node id or null, animate }. Any key left out is left alone.
    boatRide:     (a, done) => Renderer.boatRide(_seat(a.seat), a.to, done || (() => {})),
    // A landmark changes hands: { node, seat (or null), animate }.
    // Money and a landmark: { node, seat (who pays; null for rent), owner, amount }.
    // A toll or a takeover: coins arc from the payer's token up to the flag,
    // which flashes as they land. Rent: coins rise off the flag for its owner.
    landmarkCoins: (a, done) => {
        const top = Renderer.landmarkFlagTop(a.node);
        const payer = typeof a.seat === 'number' ? _seat(a.seat) : null;
        if (!top) { done && done(); return; }
        if (payer && payer.mesh) {
            Renderer.tokenReact(payer, 'flinch', 0.2);
            SetPieces.coinTransfer(payer.mesh.position.clone().setY(1.4), top, a.amount || 3, 0.85, () => {
                Renderer.landmarkPulse(a.node);
                if (typeof a.owner === 'number') Renderer.tokenReact(_seat(a.owner), 'cheer', 0.2);
            });
        } else {
            Renderer.landmarkPulse(a.node);
            SetPieces.coinTransfer(top.clone(), top.clone().add(new THREE.Vector3(0, 3.2, 0)), a.amount || 2, 0.7);
        }
        done && done();
    },
    landmarkFlag: (a, done) => { Renderer.landmarkFlag(a.node, typeof a.seat === 'number' ? a.seat : null, a.animate !== false); done && done(); },
    isles:        (a, done) => {
        const I = Renderer.isles();
        if (I) {
            const anim = a.animate !== false;
            if (a.tide) I.setTide(a.tide, anim);
            if (typeof a.day === 'number') I.setDayPhase(a.day, anim);
            if (a.splash) I.splash(a.splash);
            if ('treasure' in a) I.showTreasure(a.treasure || null, anim ? (a.treasureHow || (a.treasure ? 'rise' : 'sink')) : 'snap');
        }
        done && done();
    },
    mgResult:     (a, done) => {
        (a.played || []).forEach(s => Renderer.tokenReact(_seat(s), a.tied || s === a.seat ? 'cheer' : 'slump', 0.4));
        done && done();
    },
    // A duel between two bots, told on a card instead of played (BotDuelCard.js).
    // Named by seats and a coin count; the beats are timed by the host's
    // Director, so a client only draws what it is told: face, result, clear.
    // The result beat also has the two tokens react, like a minigame result.
    botDuel:      (a, done) => {
        if (a.phase === 'face') BotDuelCard.showFace(a);
        else if (a.phase === 'result') {
            BotDuelCard.showResult(a);
            [a.a, a.b].forEach(s => { if (_seat(s)) Renderer.tokenReact(_seat(s), s === a.winner ? 'cheer' : 'slump', 0.4); });
        } else BotDuelCard.hide();
        done && done();
    },
};

export const FX_NAMES = Object.keys(FX);

/**
 * Play `name` here, and mirror it to every other device.
 *
 * `done` is the host's continuation and never crosses the wire. A replayed
 * effect gets a no-op, so the animation runs and then stops — which is exactly
 * right, because whatever happens next is the host's decision and arrives as a
 * snapshot.
 */
export function play(name, args, done) {
    const fn = FX[name];
    if (!fn) { console.warn('[fx] unknown effect', name); done && done(); return; }
    Scenes.emit('fx', { fx: name, args: args || {} });
    fn(args || {}, done);
}

/**
 * Replay an effect that arrived from the host.
 *
 * The host's continuation is not ours — it advances the turn — but a replay
 * still needs ONE thing from it: the camera back.
 *
 * Most of these set pieces call `_takeCamera`, which parks `cameraState` on
 * 'CINEMATIC' precisely so the render loop stops driving it. On the host the
 * continuation ends with `endCinematic()`. Passing `null` here meant a client
 * that replayed a buddy arrival parked its camera and never moved it again —
 * reported from two devices as "the joined player's camera got stuck". So the
 * replay's continuation is exactly that one line and nothing else.
 *
 * This is belt; the braces are in NetSync, which mirrors the host's camera mode
 * on every snapshot and would fix a stuck camera even if this were forgotten.
 */
export function replay(name, args) {
    const fn = FX[name];
    if (!fn) return;
    const giveTheCameraBack = () => Renderer.endCinematic();
    // A set piece that throws on a client must not take the render loop with
    // it — nor may it strand the camera on the way out.
    try { fn(args || {}, giveTheCameraBack); }
    catch (e) { console.warn('[fx] replay failed:', name, e); giveTheCameraBack(); }
}
