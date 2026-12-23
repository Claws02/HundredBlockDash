// ============================================================
// SET PIECES — the moments the camera stops following and watches.
//
// Everything in here is a short scripted animation played on the live board.
// They live outside Renderer.js because they are content, not engine: each one
// is a storyboard for one space, and adding another should not mean touching
// the render loop.
//
// The contract, from docs/TURN_FLOW.md §6:
//
//   1. take the camera by parking state.cameraState on a mode the render loop
//      does NOT drive, so the set piece owns it outright;
//   2. block input by keeping state.gameState out of PRE_ROLL;
//   3. on completion put the board back into a consistent state WHATEVER
//      happened, hand the camera back, and only then let a card be raised;
//   4. expose a teardown any interruption can call.
//
// `clearSetPieces()` is (4) for everything below.
//
// Frequency sets the budget. A tile you land on once a match can afford six
// seconds; one you land on every third turn cannot afford one:
//
//   once/twice a match  (Gate, HQ first visit)   up to 6 s
//   a few times a match (Duel, Mystery, Magnet)  1.2 – 2 s
//   constantly          (Coin, Fine, Truce)      under 0.6 s, never gates a turn
// ============================================================

import { state } from '../core/GameState.js';
import { getScene, getCamera, getActiveAnims, getPos, _mkSheriffStar, tokenRestPos, attachAllyMesh } from './Renderer.js';
import { MAX_ALLIES } from '../config/GameConfig.js';
import { sfx } from '../claw-core/engine/AudioManager.js';
import * as Settings from '../core/Settings.js';
import { TILE_TOP } from './TokenRest.js';

// Everything this module adds to the scene, so an interruption can clear it.
const _props = new Set();

function _add(obj) { const s = getScene(); if (s) { s.add(obj); _props.add(obj); } return obj; }

function _drop(obj) {
    if (!obj) return;
    const s = getScene();
    if (s) s.remove(obj);
    _props.delete(obj);
    // A pooled rig (the moving-space pieces below) is built once and reused on
    // every landing: it leaves the scene here but keeps its GPU buffers.
    if (obj.userData && obj.userData.pooled) return;
    obj.traverse && obj.traverse(n => {
        if (n.geometry && n.geometry.dispose) n.geometry.dispose();
        const ms = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
        ms.forEach(m => m.dispose && m.dispose());
    });
    _props.delete(obj);
}

// Push an animation onto the renderer's own list, so it is stepped with the
// same dt cap as everything else and cancelled by the same reset.
function _anim(obj, from, to, dur, onUpdate, onComplete) {
    getActiveAnims().push({ obj, start: from, to, dur, onUpdate, onComplete });
}

// A plain timeline step with no object to interpolate.
function _beat(dur, onUpdate, onComplete) {
    _anim({ v: 0 }, { v: 0 }, { v: 1 }, dur, onUpdate, onComplete);
}

// Restore the board from a half-finished set piece. Safe to call any time.
export function clearSetPieces() {
    // A token in mid-flight is put down on the space it was travelling to:
    // the rules already sent it there, so that is the consistent board.
    [..._flights].forEach(f => f.settle());
    [..._props].forEach(_drop);
    _props.clear();
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

const _coinGeo = () => new THREE.CylinderGeometry(0.34, 0.34, 0.09, 14);
const _coinMat = () => new THREE.MeshStandardMaterial({
    color: 0xfbbf24, emissive: 0xb45309, emissiveIntensity: 0.65,
    metalness: 0.6, roughness: 0.3,
});

// A spray of coins out of `from`, arcing to `to`. `to` null means "up and gone",
// which is what a plain coin tile does. Returns the group so a caller can drop it.
function _coinArc(from, to, count, dur, onDone) {
    const grp = _add(new THREE.Group());
    const geo = _coinGeo(), mat = _coinMat();
    const coins = [];
    for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = Math.PI / 2;
        grp.add(m);
        const spread = (Math.random() - 0.5) * 3.2;
        const spread2 = (Math.random() - 0.5) * 3.2;
        coins.push({
            m,
            a: from.clone(),
            b: to ? to.clone() : from.clone().add(new THREE.Vector3(spread, 9, spread2)),
            lift: 3 + Math.random() * 3,
            delay: i * 0.045,
            spin: 6 + Math.random() * 8,
        });
    }
    _beat(dur, (pr) => {
        coins.forEach(c => {
            const t = Math.max(0, Math.min(1, (pr - c.delay) / Math.max(0.05, 1 - c.delay)));
            c.m.visible = t > 0;
            c.m.position.lerpVectors(c.a, c.b, t);
            c.m.position.y += Math.sin(t * Math.PI) * c.lift;
            c.m.rotation.z += c.spin * 0.02;
            c.m.material.opacity = 1;
        });
    }, () => { _drop(grp); if (onDone) onDone(); });
    return grp;
}

// ---------------------------------------------------------------------------
// 🪙 COIN / 💰 BIG COIN — coins pop out of the tile          ~0.55 s, non-blocking
// ---------------------------------------------------------------------------
export function coinPop(worldPos, big) {
    _coinArc(worldPos.clone().setY(1.1), null, big ? 8 : 4, 0.55);
}

// ---------------------------------------------------------------------------
// 🪙➡ COIN TRANSFER — coins arc from one point to another, then a spark where
//    they land                                          ~0.9 s, non-blocking
// ---------------------------------------------------------------------------
// For money that changes hands on the board without taking the camera: a toll
// paid to a landmark's flag, a takeover price, rent dropping from a flag. The
// hold that is on screen (PassHold) owns the camera; this only adds the coins.
// Before: the coins leave the payer. During: they arc. After: a short gold
// spark where they arrive, so the money is seen to land rather than vanish.
export function coinTransfer(from, to, coins, dur = 0.9, onDone) {
    const done = () => { if (onDone) onDone(); };
    if (!getScene() || !from || !to) { done(); return; }
    const n = Math.min(8, Math.max(2, coins | 0));
    _coinArc(from.clone(), to.clone(), n, dur, () => {
        const spark = _add(new THREE.Mesh(new THREE.RingGeometry(0.2, 0.55, 18), _additive(0xfde047, 0.95)));
        spark.position.copy(to);
        spark.lookAt(spark.position.clone().add(new THREE.Vector3(0, 1, 0)));
        _beat(0.35, (pr) => { spark.scale.setScalar(1 + pr * 2.6); spark.material.opacity = 0.95 * (1 - pr); }, () => { _drop(spark); done(); });
    });
}

// ---------------------------------------------------------------------------
// 💸 FINE — a red seal stamps the tile and coins sink through it   ~0.6 s
// ---------------------------------------------------------------------------
export function finePop(worldPos, big, lostCoins = true) {
    const seal = _add(new THREE.Mesh(
        new THREE.CircleGeometry(1.5, 22),
        new THREE.MeshBasicMaterial({ color: big ? 0xdc2626 : 0xef4444, transparent: true,
                                      opacity: 0, side: THREE.DoubleSide, depthWrite: false })));
    seal.rotation.x = -Math.PI / 2;
    seal.position.copy(worldPos).setY(0.09);
    _beat(0.6, (pr) => {
        // Slams down, then fades.
        const s = pr < 0.25 ? 2.4 - pr * 5.6 : 1;
        seal.scale.setScalar(Math.max(0.4, s));
        seal.material.opacity = pr < 0.25 ? pr * 2.6 : 0.65 * (1 - (pr - 0.25) / 0.75);
    }, () => _drop(seal));

    // Coins falling THROUGH the ground rather than up: money leaving. A shield
    // that absorbed the hit still gets the seal — but nothing falls out of it,
    // because nothing was actually taken.
    if (!lostCoins) return;
    const grp = _add(new THREE.Group());
    const geo = _coinGeo(), mat = _coinMat();
    const coins = [];
    for (let i = 0; i < (big ? 6 : 3); i++) {
        const m = new THREE.Mesh(geo, mat);
        m.rotation.x = Math.PI / 2;
        grp.add(m);
        coins.push({ m, x: (Math.random() - 0.5) * 2, z: (Math.random() - 0.5) * 2, d: i * 0.06 });
    }
    _beat(0.6, (pr) => {
        coins.forEach(c => {
            const t = Math.max(0, Math.min(1, (pr - c.d) / 0.7));
            c.m.position.set(worldPos.x + c.x, 1.6 - t * 3.4, worldPos.z + c.z);
            c.m.rotation.z += 0.3;
            c.m.visible = t > 0 && t < 1;
        });
    }, () => _drop(grp));
}

// ---------------------------------------------------------------------------
// 🕊️ TRUCE — a dove crosses between the two tokens                 ~1.0 s
// ---------------------------------------------------------------------------
export function trucePop(aPos, bPos) {
    const dove = _add(new THREE.Group());
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x9ec6ff, emissiveIntensity: 0.5 }));
    body.scale.set(1.4, 0.85, 0.9);
    dove.add(body);
    const wingGeo = new THREE.PlaneGeometry(1.5, 0.7);
    const wingMat = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide,
                                                     emissive: 0xbcd8ff, emissiveIntensity: 0.4 });
    const wings = [-1, 1].map(sgn => {
        const w = new THREE.Mesh(wingGeo, wingMat);
        w.position.set(0, 0.15, sgn * 0.5);
        dove.add(w);
        return { w, sgn };
    });
    const a = aPos.clone().setY(2.6), b = bPos.clone().setY(2.6);
    _beat(1.0, (pr) => {
        dove.position.lerpVectors(a, b, pr);
        dove.position.y = 2.6 + Math.sin(pr * Math.PI) * 3.2;
        dove.lookAt(b.x, dove.position.y, b.z);
        const flap = Math.sin(pr * Math.PI * 12) * 0.7;
        wings.forEach(({ w, sgn }) => { w.rotation.x = sgn * flap; });
    }, () => _drop(dove));
}

// ---------------------------------------------------------------------------
// 🏪 SHOP — the shopfront lights up before the modal                ~0.5 s
// ---------------------------------------------------------------------------
export function shopGlow(worldPos) {
    const glow = _add(new THREE.Mesh(
        new THREE.CylinderGeometry(1.7, 1.7, 6, 20, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0,
                                      side: THREE.DoubleSide, depthWrite: false,
                                      blending: THREE.AdditiveBlending })));
    glow.position.copy(worldPos).setY(3);
    _beat(0.5, (pr) => {
        glow.material.opacity = Math.sin(pr * Math.PI) * 0.35;
        glow.scale.setScalar(1 + pr * 0.3);
    }, () => _drop(glow));
}

// ---------------------------------------------------------------------------
// 🧲 MAGNET — coins visibly leave THEIR counter and fly to yours    ~1.6 s
// ---------------------------------------------------------------------------
export function magnetPull(thief, victim, coins, onDone) {
    const done = () => { clearSetPieces(); if (onDone) onDone(); };
    if (!thief?.mesh || !victim?.mesh || coins <= 0) { done(); return; }

    const from = victim.mesh.position.clone().setY(1.2);
    const to   = thief.mesh.position.clone().setY(1.2);

    // A field between them, so it reads as a pull rather than coins deciding to
    // move on their own.
    const field = _add(new THREE.Mesh(
        new THREE.TorusGeometry(1.4, 0.16, 8, 20),
        new THREE.MeshStandardMaterial({ color: 0x06b6d4, emissive: 0x06b6d4,
                                         emissiveIntensity: 1.6, transparent: true, opacity: 0.9 })));
    field.position.copy(to);
    field.rotation.x = Math.PI / 2;

    _takeCamera(_midShot(from, to), 1.6);
    sfx('swap');
    _beat(1.6, (pr) => {
        field.scale.setScalar(1 + Math.sin(pr * Math.PI * 3) * 0.35);
        field.material.opacity = 0.9 * (1 - pr * 0.4);
    }, () => _drop(field));
    _coinArc(from, to, Math.min(8, Math.max(3, coins)), 1.6, done);
}

// ---------------------------------------------------------------------------
// 🥷 BUDDY STEAL — the buddy hops off the rival and onto the thief  ~0.9 s
// ---------------------------------------------------------------------------
// Reported: "When a player passes someone else that has a buddy, they should
// just steal the buddy." No prompt, no minigame — so the only way anybody
// learns it happened is by watching it, which is what this is for.
//
// Named by seats and a buddy type, so a phone that joined plays the same hop.
// The jumper is a stand-in built for the hop and thrown away at the end: the
// real follower models belong to whoever owns the rules on each device (the
// host commits the steal when this finishes; a client's snapshot catches up a
// beat later), so moving one of THEM would race that sync. The victim's real
// model is hidden for the hop, so the buddy is never in two places at once.
//
// No camera: it fires mid-walk, the follow camera is already on the thief, and
// the thief is standing on the victim's square. Reduce motion: a short, low
// slide instead of the arc.
export function buddySteal(thief, victim, type, onDone) {
    const done = () => { if (onDone) onDone(); };
    if (!thief?.mesh || !victim?.mesh || !getScene()) { done(); return; }
    const own = (victim.allies || []).find(a => a.type === type && a.mesh);
    const from = own ? own.mesh.position.clone() : victim.mesh.position.clone();
    if (own) own.mesh.visible = false;

    // Where the thief's own follower will appear: attachAllyMesh puts slot 0 on
    // the left and slot 1 on the right, and a full pair drops its oldest.
    const slot = Math.min((thief.allies || []).length, MAX_ALLIES - 1);
    const to = thief.mesh.position.clone();
    to.x += slot === 0 ? -1.8 : 1.8;

    const jumper = attachAllyMesh(victim, 0, type);
    if (!jumper) { done(); return; }
    _props.add(jumper);
    jumper.position.copy(from);
    const base = jumper.scale.x;

    // A flat ring at the thief's feet that snaps out as the buddy lands.
    const ring = _add(new THREE.Mesh(
        new THREE.RingGeometry(0.7, 1.05, 24),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0,
                                      side: THREE.DoubleSide, depthWrite: false })));
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(to).setY(to.y + 0.08);

    const calm = _calm();
    const lift = calm ? 0.6 : 3.4;
    sfx('swap');
    _beat(calm ? 0.35 : 0.9, (pr) => {
        jumper.position.lerpVectors(from, to, pr);
        jumper.position.y += Math.sin(pr * Math.PI) * lift;
        if (!calm) {
            jumper.rotation.y = pr * Math.PI * 2;
            jumper.scale.setScalar(base * (1 + Math.sin(pr * Math.PI) * 0.3));
        }
        const land = Math.max(0, (pr - 0.7) / 0.3);
        ring.scale.setScalar(1 + land * 1.4);
        ring.material.opacity = land > 0 ? 0.85 * (1 - land * 0.7) : 0;
    }, () => { _drop(jumper); _drop(ring); done(); });
}

// ---------------------------------------------------------------------------
// 🏛️ DISTRICT HQ — the biggest coin event in the game               ~1.9 s
// ---------------------------------------------------------------------------
export function hqPayout(player, amount, onDone) {
    const done = () => { clearSetPieces(); if (onDone) onDone(); };
    if (!player?.mesh) { done(); return; }
    const at = player.mesh.position.clone().setY(0);

    // A shaft of light up out of the HQ, and coins spiralling down out of it.
    const shaft = _add(new THREE.Mesh(
        new THREE.CylinderGeometry(2.2, 1.2, 16, 22, 1, true),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0,
                                      side: THREE.DoubleSide, depthWrite: false,
                                      blending: THREE.AdditiveBlending })));
    shaft.position.copy(at).setY(8);

    // Crane up: the HQ is a building, and you should see it as one. It rises
    // and pulls back on the side the camera already is (behind the token), so
    // the shot never swings round the token and the hand back to the follow
    // camera afterwards is a short move, not a half orbit.
    const cam = getCamera();
    const side = new THREE.Vector3(cam.position.x - at.x, 0, cam.position.z - at.z);
    if (side.lengthSq() < 1) side.set(0, 0, 1);
    side.normalize();
    const startPose = { pos: cam.position.clone(), look: at.clone().setY(2) };
    const endPose   = { pos: at.clone().addScaledVector(side, 24).setY(20), look: at.clone().setY(6) };
    _takeCameraPath(startPose, endPose, 1.9);

    sfx('coin_gain');
    _beat(1.9, (pr) => {
        shaft.material.opacity = Math.sin(Math.min(1, pr * 1.4) * Math.PI) * 0.32;
        shaft.rotation.y = pr * 3;
    }, () => _drop(shaft));

    const top = at.clone().setY(15);
    _coinArc(top, at.clone().setY(1.2), Math.min(10, Math.max(5, Math.round(amount / 2))), 1.9, done);
}


// ---------------------------------------------------------------------------
// 🪙 PASS PAYOUT — coins rain onto a token that stopped mid-walk     ~1.5 s
// ---------------------------------------------------------------------------
// An HQ revisit, a Harbour, Lantern Rock: the token stands on the space for a
// beat (core/PassHold.js) and this plays on it — a short shaft of light in the
// space's colour and coins dropping into the token. No camera: the follow
// camera is already on the token, which is the point (nothing cuts away while
// the walk is paused). Reduce motion: the coins without the shaft.
export function passPayout(player, amount, color) {
    if (!player?.mesh || !getScene()) return;
    const at = player.mesh.position.clone().setY(0);
    const dur = 1.5;
    if (!_calm()) {
        const shaft = _add(new THREE.Mesh(
            new THREE.CylinderGeometry(1.6, 1.0, 12, 18, 1, true),
            new THREE.MeshBasicMaterial({ color: color || 0xfbbf24, transparent: true, opacity: 0,
                                          side: THREE.DoubleSide, depthWrite: false,
                                          blending: THREE.AdditiveBlending })));
        shaft.position.copy(at).setY(6);
        _beat(dur, (pr) => {
            shaft.material.opacity = Math.sin(Math.min(1, pr * 1.3) * Math.PI) * 0.3;
            shaft.rotation.y = pr * 3;
        }, () => _drop(shaft));
    }
    sfx('coin_gain');
    _coinArc(at.clone().setY(11), at.clone().setY(1.2), Math.min(9, Math.max(4, Math.round((amount || 5) / 2))), dur * 0.85, null);
}

// ---------------------------------------------------------------------------
// ⭐ THE SHERIFF'S STAR — claimed, then dispatched                     ~4.4 s
// ---------------------------------------------------------------------------
//
// The biggest event on Star Territory, in the top budget tier with the Gate and
// the Swap abduction. Five beats (spec §4.6):
//
//   1. the Office lights, the Star lifts out of its case          0.8 s
//   2. it settles over the buyer's token, the counter ticks       0.9 s
//   3. hold — the board, the token, the new count                 0.5 s
//   4. the Star STREAKS across the board to its new Office,
//      the camera travelling beside it                            1.6 s
//   5. the new Office lights as it lands                          0.6 s
//
// BEAT 4 IS DOING THE REAL WORK. It is how every player at the table learns
// where the next Star is without reading a HUD, and it is why the camera rides
// BESIDE the flight path rather than above it — the Swap cinematic's rule. An
// overhead shot of a dot crossing a board tells you a dot crossed a board; a
// travelling shot tells you how far away it has gone, which is the whole
// decision the next three turns are about.
//
// State has already been applied by the time this runs (TURN_FLOW.md §7), so an
// interruption costs the animation and never the Star.
export function starClaim(player, fromNode, toNode, onDone) {
    const done = () => { clearSetPieces(); if (onDone) onDone(); };
    const from = getPos(fromNode).clone().setY(0);
    const to   = toNode ? getPos(toNode).clone().setY(0) : null;
    const at   = player?.mesh ? player.mesh.position.clone().setY(0) : from.clone();

    const star = _add(_mkSheriffStar(1.3));
    star.position.copy(from).setY(4.2);

    // A ring of light on the Office it is leaving.
    const halo = _add(new THREE.Mesh(
        new THREE.RingGeometry(1.6, 3.4, 26),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0,
                                      side: THREE.DoubleSide, depthWrite: false,
                                      blending: THREE.AdditiveBlending })));
    halo.rotation.x = -Math.PI / 2;
    halo.position.copy(from).setY(0.15);

    const cam = getCamera();
    sfx('coin_gain');

    // ---- 1: the Office lights and the Star lifts out --------------------
    _takeCameraPath(
        { pos: cam ? cam.position.clone() : from.clone().add(new THREE.Vector3(0, 18, 20)),
          look: from.clone().setY(3) },
        { pos: from.clone().add(new THREE.Vector3(0, 11, 15)), look: from.clone().setY(5) },
        0.8);
    _beat(0.8, (pr) => {
        halo.material.opacity = pr * 0.55;
        star.position.y = 4.2 + pr * 3.4;
        star.rotation.y = pr * 5;
        star.scale.setScalar(1 + pr * 0.25);
    }, () => {
        // ---- 2: it settles over the token, and the count ticks ----------
        const lift = star.position.clone();
        const land = at.clone().setY(5.2);
        _takeCameraPath(
            { pos: from.clone().add(new THREE.Vector3(0, 11, 15)), look: lift.clone() },
            { pos: at.clone().add(new THREE.Vector3(0, 9, 13)),    look: land.clone() },
            0.9);
        _beat(0.9, (pr) => {
            const e = 1 - Math.pow(1 - pr, 3);
            star.position.lerpVectors(lift, land, e);
            star.rotation.y = 4 + e * 6;
            star.scale.setScalar(1.25 - e * 0.35);
            halo.material.opacity = 0.55 * (1 - pr);
        }, () => {
            _drop(halo);
            sfx('land_good');
            // ---- 3: hold. The board, the token, the new count -----------
            _beat(0.5, (pr) => {
                star.position.y = 5.2 + Math.sin(pr * Math.PI) * 0.5;
                star.rotation.y = 10 + pr * 1.5;
            }, () => {
                if (!to) { done(); return; }
                _starFlight(star, star.position.clone(), to, done);
            });
        });
    });
}

// Beat 4 and 5: the comet, and the Office it lands on.
function _starFlight(star, from, to, done) {
    const dest = to.clone().setY(4.2);
    // A trail of sparks left along the path, so the flight reads as a line
    // across the board and not as a thing that vanished and reappeared.
    const trail = _add(new THREE.Group());
    const sparkMat = new THREE.MeshBasicMaterial({
        color: 0xfde68a, transparent: true, opacity: 0.9, depthWrite: false,
        blending: THREE.AdditiveBlending });
    const sparks = [];
    for (let i = 0; i < 16; i++) {
        const sp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 6, 5), sparkMat.clone());
        sp.visible = false; trail.add(sp); sparks.push(sp);
    }

    // The arc: up and over, so the flight has a shape from the side. A straight
    // line between two points on a flat board is invisible from a low camera.
    const arcH = 9 + from.distanceTo(dest) * 0.16;
    const path = (t) => {
        const p = new THREE.Vector3().lerpVectors(from, dest, t);
        p.y = from.y + (dest.y - from.y) * t + Math.sin(t * Math.PI) * arcH;
        return p;
    };

    // THE CAMERA RIDES BESIDE THE PATH, NOT ABOVE IT — the Swap cinematic's
    // rule. `side` is the flight direction turned a quarter turn in the plane,
    // so the shot tracks the Star across the board with the board behind it.
    const dir = dest.clone().sub(from).setY(0).normalize();
    const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(26);
    _takeCameraPath(
        { pos: from.clone().add(side).setY(from.y + 12), look: from.clone() },
        { pos: dest.clone().add(side).setY(dest.y + 12), look: dest.clone() },
        1.6);

    sfx('star_fly');
    _beat(1.6, (pr) => {
        const e = pr * pr * (3 - 2 * pr);           // ease in and out of the flight
        star.position.copy(path(e));
        star.rotation.y = 12 + e * 22;
        // The trail lags behind the head by a few frames' worth of path.
        sparks.forEach((sp, i) => {
            const t = e - (i + 1) * 0.022;
            if (t <= 0) { sp.visible = false; return; }
            sp.visible = true;
            sp.position.copy(path(t));
            sp.material.opacity = 0.75 * (1 - i / sparks.length) * (1 - pr * 0.4);
            sp.scale.setScalar(1 - i / sparks.length * 0.7);
        });
    }, () => {
        _drop(trail);
        // ---- 5: the new Office lights as it lands -----------------------
        const halo = _add(new THREE.Mesh(
            new THREE.RingGeometry(1.4, 3.6, 26),
            new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0,
                                          side: THREE.DoubleSide, depthWrite: false,
                                          blending: THREE.AdditiveBlending })));
        halo.rotation.x = -Math.PI / 2;
        halo.position.copy(dest).setY(0.15);
        sfx('land_good');
        _beat(0.6, (pr) => {
            star.position.y = dest.y - Math.sin(pr * Math.PI) * 0.9;
            star.rotation.y = 34 + pr * 2;
            halo.material.opacity = Math.sin(pr * Math.PI) * 0.7;
            halo.scale.setScalar(0.6 + pr * 0.9);
        }, done);
    });
}

// ---------------------------------------------------------------------------
// ✨ FOUR SHARDS FUSE                                                  ~1.8 s
// ---------------------------------------------------------------------------
//
// The middle tier, not the top one: the Shard lane is the SECONDARY way to a
// Star and fires two or three times a match, so it gets a short piece rather
// than the comet. It spirals the four shards in over the player's token and
// fuses them, and it stays on the follow camera — taking the camera for this
// would put it on a par with the claim, which it is not.
export function shardFuse(player, onDone) {
    const done = () => { clearSetPieces(); if (onDone) onDone(); };
    if (!player?.mesh) { done(); return; }
    const at = player.mesh.position.clone().setY(4.6);

    const shardMat = new THREE.MeshPhysicalMaterial({
        color: 0xe9d5ff, emissive: 0xa855f7, emissiveIntensity: 1.6,
        metalness: 0.5, roughness: 0.2, transparent: true, opacity: 0.95 });
    const shards = [];
    const grp = _add(new THREE.Group());
    for (let i = 0; i < 4; i++) {
        const sh = new THREE.Mesh(new THREE.TetrahedronGeometry(0.62), shardMat.clone());
        grp.add(sh); shards.push(sh);
    }
    const star = _add(_mkSheriffStar(1.1));
    star.position.copy(at);
    star.scale.setScalar(0.01);
    star.visible = false;

    sfx('coin_gain');
    _beat(1.2, (pr) => {
        const e = pr * pr;
        shards.forEach((sh, i) => {
            const a = i * Math.PI / 2 + pr * 7;
            const r = 6.5 * (1 - e);
            sh.position.set(at.x + Math.cos(a) * r, at.y + (1 - e) * 4 + i * 0.25, at.z + Math.sin(a) * r);
            sh.rotation.set(pr * 6, pr * 8, 0);
            sh.material.opacity = 0.95 - e * 0.35;
            sh.scale.setScalar(1 - e * 0.4);
        });
    }, () => {
        _drop(grp);
        star.visible = true;
        sfx('land_good');
        const flash = _add(new THREE.Mesh(
            new THREE.SphereGeometry(1.2, 14, 10),
            new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.9,
                                          depthWrite: false, blending: THREE.AdditiveBlending })));
        flash.position.copy(at);
        _beat(0.6, (pr) => {
            const e = 1 - Math.pow(1 - pr, 3);
            star.scale.setScalar(0.2 + e * 1.0);
            star.rotation.y = e * 7;
            star.position.y = at.y + e * 1.2;
            flash.scale.setScalar(1 + e * 4.5);
            flash.material.opacity = 0.9 * (1 - e);
        }, done);
    });
}

// ---------------------------------------------------------------------------
// 🎁 MYSTERY — a crate lands and cracks open                        ~1.5 s
// ---------------------------------------------------------------------------
export function mysteryUnbox(worldPos, onDone) {
    const done = () => { clearSetPieces(); if (onDone) onDone(); };
    const at = worldPos.clone().setY(0);

    const crate = _add(new THREE.Group());
    const mat = new THREE.MeshStandardMaterial({ color: 0xa855f7, metalness: 0.2, roughness: 0.6,
                                                 emissive: 0x3b0764, emissiveIntensity: 0.5 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 1.5, 2), mat);
    box.position.y = 0.75;
    crate.add(box);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.35, 2.2), mat);
    lid.position.y = 1.65;
    crate.add(lid);
    // A ribbon, so it reads as a present rather than a packing case.
    const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 0.8 });
    [[2.15, 0.28, 0.4], [0.4, 0.28, 2.15]].forEach(d => {
        const r = new THREE.Mesh(new THREE.BoxGeometry(d[0], d[1], d[2]), ribbonMat);
        r.position.y = 1.66;
        crate.add(r);
    });
    crate.position.copy(at);

    const burst = _add(new THREE.Mesh(
        new THREE.SphereGeometry(1, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xe9d5ff, transparent: true, opacity: 0,
                                      depthWrite: false, blending: THREE.AdditiveBlending })));
    burst.position.copy(at).setY(1.8);

    _takeCamera({ pos: at.clone().add(new THREE.Vector3(0, 7, 13)), look: at.clone().setY(1.6) }, 1.5);

    _beat(1.5, (pr) => {
        if (pr < 0.35) {
            // Drops in.
            crate.position.y = (1 - pr / 0.35) * 16;
            crate.rotation.y = pr * 5;
        } else {
            crate.position.y = 0;
            // Lid pops and the box shakes apart.
            const t = (pr - 0.35) / 0.65;
            lid.position.y = 1.65 + t * 5;
            lid.rotation.z = t * 2.2;
            lid.rotation.x = t * 1.4;
            box.scale.setScalar(Math.max(0.01, 1 - t * 0.9));
            burst.material.opacity = Math.sin(t * Math.PI) * 0.85;
            burst.scale.setScalar(0.6 + t * 3.4);
        }
    }, () => { sfx('land_good'); _drop(crate); _drop(burst); done(); });
    // The thud, when it lands.
    _beat(0.36, null, () => sfx('dice_land'));
}

// ---------------------------------------------------------------------------
// ⚓ ANCHOR — the trap springs and drags you back                    ~1.4 s
//     Runs BEFORE the move, so the player sees why they are about to travel
//     backwards. The move itself still happens through the normal path.
// ---------------------------------------------------------------------------
export function anchorSpring(worldPos, onDone) {
    const done = () => { clearSetPieces(); if (onDone) onDone(); };
    const at = worldPos.clone().setY(0);

    const anchor = _add(new THREE.Group());
    const mat = new THREE.MeshStandardMaterial({ color: 0xf97316, metalness: 0.75, roughness: 0.35,
                                                 emissive: 0x431407, emissiveIntensity: 0.6 });
    const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 3.2, 10), mat);
    shank.position.y = 1.8;
    anchor.add(shank);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.28, 0.28), mat);
    stock.position.y = 3.0;
    anchor.add(stock);
    const fluke = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.22, 8, 16, Math.PI), mat);
    fluke.position.y = 0.5;
    fluke.rotation.x = Math.PI / 2;
    fluke.rotation.z = Math.PI;
    anchor.add(fluke);
    anchor.position.copy(at);

    const dust = _add(new THREE.Mesh(
        new THREE.RingGeometry(0.4, 2.6, 24),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0,
                                      side: THREE.DoubleSide, depthWrite: false })));
    dust.rotation.x = -Math.PI / 2;
    dust.position.copy(at).setY(0.1);

    _takeCamera({ pos: at.clone().add(new THREE.Vector3(0, 6, 14)), look: at.clone().setY(2) }, 1.4);

    let thudded = false;
    _beat(1.4, (pr) => {
        if (pr < 0.32) {
            anchor.position.y = (1 - pr / 0.32) * 26;   // falls out of the sky
        } else {
            anchor.position.y = 0;
            if (!thudded) { thudded = true; sfx('land_bad'); }
            const t = (pr - 0.32) / 0.68;
            dust.material.opacity = Math.sin(t * Math.PI) * 0.7;
            dust.scale.setScalar(1 + t * 2.2);
            anchor.position.y = -t * 1.2;                // digs in and drags
        }
    }, () => { _drop(anchor); _drop(dust); done(); });
}

// ---------------------------------------------------------------------------
// ⚔️ DUEL — the face-off, before the bet                            ~1.4 s
// ---------------------------------------------------------------------------
export function duelFaceoff(a, b, onDone) {
    const done = () => { clearSetPieces(); if (onDone) onDone(); };
    if (!a?.mesh || !b?.mesh) { done(); return; }
    const pa = a.mesh.position.clone().setY(0);
    const pb = b.mesh.position.clone().setY(0);
    const mid = pa.clone().add(pb).multiplyScalar(0.5);

    // Crossed sparks over the midpoint: the stake, before there is one.
    const clash = _add(new THREE.Group());
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xff6b35, transparent: true, opacity: 0,
                                                   depthWrite: false, blending: THREE.AdditiveBlending });
    [0, 1].forEach(i => {
        const s = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.5), sparkMat);
        s.rotation.z = i ? 0.7 : -0.7;
        clash.add(s);
    });
    clash.position.copy(mid).setY(3);

    _takeCamera({ pos: mid.clone().add(new THREE.Vector3(0, 4.5, 17)), look: mid.clone().setY(2) }, 1.4);
    sfx('land_bad');
    _beat(1.4, (pr) => {
        clash.children.forEach(c => { c.material.opacity = Math.sin(pr * Math.PI) * 0.9; });
        clash.scale.setScalar(0.4 + pr * 1.3);
        clash.lookAt(getCamera().position);
    }, () => { _drop(clash); done(); });
}

// ---------------------------------------------------------------------------
// 🔒 THE GATE — the breach                                          ~2.2 s
//     The only permanent change to the board in a match. It gets to be seen.
// ---------------------------------------------------------------------------
export function gateBreach(worldPos, onDone) {
    const done = () => { clearSetPieces(); if (onDone) onDone(); };
    const at = worldPos.clone().setY(0);

    const shards = _add(new THREE.Group());
    const mat = new THREE.MeshStandardMaterial({ color: 0xb45309, metalness: 0.6, roughness: 0.4,
                                                 emissive: 0x7c2d12, emissiveIntensity: 0.7 });
    const bits = [];
    for (let i = 0; i < 14; i++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.5 + Math.random() * 0.8, 0.5 + Math.random(), 0.3), mat);
        shards.add(m);
        bits.push({
            m,
            from: new THREE.Vector3((Math.random() - 0.5) * 3, 0.6 + Math.random() * 4, (Math.random() - 0.5) * 1.2),
            vel:  new THREE.Vector3((Math.random() - 0.5) * 14, 5 + Math.random() * 9, (Math.random() - 0.5) * 14),
            spin: new THREE.Vector3(Math.random() * 9, Math.random() * 9, Math.random() * 9),
        });
    }
    shards.position.copy(at);

    const flash = _add(new THREE.Mesh(
        new THREE.SphereGeometry(1, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0,
                                      depthWrite: false, blending: THREE.AdditiveBlending })));
    flash.position.copy(at).setY(2.5);

    // Push in on the gate, then pass through it.
    const near = at.clone().add(new THREE.Vector3(0, 5, 15));
    const thru = at.clone().add(new THREE.Vector3(0, 4, -8));
    _takeCameraPath({ pos: near, look: at.clone().setY(3) },
                    { pos: thru, look: at.clone().setY(2) }, 2.2);
    sfx('gate_open');

    _beat(2.2, (pr) => {
        const t = Math.max(0, (pr - 0.18) / 0.82);
        flash.material.opacity = pr < 0.3 ? Math.sin((pr / 0.3) * Math.PI) * 0.9 : 0;
        flash.scale.setScalar(1 + pr * 7);
        bits.forEach(bt => {
            bt.m.position.set(
                bt.from.x + bt.vel.x * t,
                Math.max(0.1, bt.from.y + bt.vel.y * t - 16 * t * t),
                bt.from.z + bt.vel.z * t);
            bt.m.rotation.set(bt.spin.x * t, bt.spin.y * t, bt.spin.z * t);
            bt.m.material.opacity = 1;
            bt.m.visible = t < 0.95;
        });
    }, () => { _drop(shards); _drop(flash); done(); });
}

// ---------------------------------------------------------------------------
// 🤝 ALLY ARRIVAL — show the player WHERE it landed                 ~1.3 s
//     Runs under the arrival card, which then waits for a press. Announcing an
//     ally as text alone was useless: the minigame takes the screen 1.1 s later,
//     so there was no way to go and look at the board.
// ---------------------------------------------------------------------------
export function allyArrival(worldPos, onDone) {
    const at = worldPos.clone().setY(0);

    // A widening ring on the ground under it, so the eye goes to the right tile.
    const ping = _add(new THREE.Mesh(
        new THREE.RingGeometry(0.6, 3.4, 28),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0,
                                      side: THREE.DoubleSide, depthWrite: false })));
    ping.rotation.x = -Math.PI / 2;
    ping.position.copy(at).setY(0.12);

    // Close enough to read which ally it is — that is the whole decision. The
    // look point is BELOW the ally rather than on it: everything in shot then
    // sits above the frame's centre, clear of the arrival card that is about to
    // appear on the player's edge. Aiming above the ally does the opposite.
    _takeCamera({ pos: at.clone().add(new THREE.Vector3(0, 12, 21)), look: at.clone().setY(-4) }, 1.3);
    sfx('land_good');
    _beat(1.3, (pr) => {
        // Two pulses, so it reads as a beacon rather than a one-off flash.
        const w = Math.sin(pr * Math.PI * 2);
        ping.material.opacity = Math.max(0, w) * 0.75;
        ping.scale.setScalar(0.6 + (pr % 0.5) * 2.2);
    }, () => { _drop(ping); if (onDone) onDone(); });
}

// ---------------------------------------------------------------------------
// Camera helpers
// ---------------------------------------------------------------------------
//
// A set piece owns the camera for its duration. 'CINEMATIC' is deliberately a
// mode the render loop does not drive, so nothing fights these for control; the
// caller is responsible for handing it back (see restoreCamera).

function _midShot(a, b) {
    const mid = a.clone().add(b).multiplyScalar(0.5);
    return { pos: mid.clone().add(new THREE.Vector3(0, 12, 20)), look: mid.clone().setY(1) };
}

// A camera move keeps running for its whole duration, but the camera may be
// handed back before it ends: a short set piece calls endCinematic() while its
// last move is still easing, and the next set piece can take the camera over
// from the one before. The move used to keep writing regardless, so it and
// the follow camera (or the next shot) took turns setting the camera, one
// frame each: jumps of 16 to 90 units in one frame (qa/boardmotion.js).
// Each move now owns the camera by number and stops writing the moment it is
// no longer the latest owner, or the camera has left CINEMATIC.
let _camOwner = 0;
function _ownsCamera(id) { return id === _camOwner && state.cameraState === 'CINEMATIC'; }

function _takeCamera(pose, dur) {
    const cam = getCamera();
    if (!cam) return;
    state.cameraState = 'CINEMATIC';
    const id = ++_camOwner;
    const from = cam.position.clone();
    _beat(dur, (pr) => {
        if (!_ownsCamera(id)) return;
        const e = 1 - Math.pow(1 - pr, 3);
        cam.position.lerpVectors(from, pose.pos, e);
        cam.lookAt(pose.look);
    });
}

function _takeCameraPath(a, b, dur) {
    const cam = getCamera();
    if (!cam) return;
    state.cameraState = 'CINEMATIC';
    const id = ++_camOwner;
    const look = a.look.clone();
    _beat(dur, (pr) => {
        if (!_ownsCamera(id)) return;
        const e = 1 - Math.pow(1 - pr, 3);
        cam.position.lerpVectors(a.pos, b.pos, e);
        look.lerpVectors(a.look, b.look, e);
        cam.lookAt(look);
    });
}

// ---------------------------------------------------------------------------
// 🚪 BRANCH GAGS — turning off the ring into a district        ~1.8 s, non-blocking
// ---------------------------------------------------------------------------
// Turning off the loop is the one deliberate journey a player makes on the
// board, and the road in used to look exactly like the road they left. Each
// district now greets whoever turns in with a short gag on the first stretch of
// its road, played while the token walks through it:
//
//   Financial   a red carpet rolls out ahead, then gold coins pop
//   Back Alley  a manhole cover blows off on a puff of steam, flips, clanks back
//   Promenade   a balloon arch over the road, popping left to right as you pass
//   Industrial  a striped boom barrier swings up, amber beacon turning
//   Star Territory: the rail crossing lifts its arm, the mine throws up
//   nuggets, and a tumbleweed rolls across the ranch and badlands roads.
//
// It never holds the turn: the walk does not wait for it and nothing waits for
// the walk to wait. Reduce motion drops it entirely; the realm banner still says
// where you are. Everything it adds goes through _add, so clearSetPieces()
// takes a half-played gag off the board like any other set piece.

const _GAG_MS = 1.8;
// The standing gags are drawn a third larger than life so they read from the
// play camera, which sits a dozen units behind the fork.
const GAG_SCALE = 1.3;

function _gagFrame(junctionId, chosenId) {
    const J = getPos(junctionId), C = getPos(chosenId);
    const dir = new THREE.Vector3(C.x - J.x, 0, C.z - J.z);
    const len = dir.length() || 1;
    dir.divideScalar(len);
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    // The gag stands a little past the fork, where the camera is looking as the
    // token turns down the road and before the first space of the district.
    // Close to the fork rather than halfway down a long road: the play camera
    // sits behind the fork, so a gag at the far end read as a speck.
    const t = Math.min(0.55, 5 / len);
    const at = J.clone().lerp(C, t);
    at.y = J.y + (C.y - J.y) * t;             // road level; tiles stand TILE_TOP above it
    return { J, C, dir, side, len, at, yaw: Math.atan2(dir.x, dir.z) };
}

function _basic(color, opts = {}) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: opts.depthWrite !== false });
}
function _lit(color, opts = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: opts.rough ?? 0.55, metalness: opts.metal ?? 0.1,
        emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.glow ?? 0, transparent: true, opacity: 1 });
}
function _fadeAll(grp, a) {
    grp.traverse(n => {
        const ms = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
        ms.forEach(m => { m.opacity = a * (m.userData.base ?? 1); });
    });
}

// A burst of little paper squares, flying out and fluttering down.
function _confetti(origin, colors, count, dur, up = 4.5) {
    const grp = _add(new THREE.Group());
    const geo = new THREE.PlaneGeometry(0.22, 0.14);
    const bits = [];
    for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
            color: colors[i % colors.length], side: THREE.DoubleSide, transparent: true }));
        m.position.copy(origin);
        grp.add(m);
        const a = Math.random() * Math.PI * 2, r = 1 + Math.random() * 2.2;
        bits.push({ m, vx: Math.cos(a) * r, vz: Math.sin(a) * r, vy: up * (0.6 + Math.random() * 0.6),
                    sx: Math.random() * 9, sz: Math.random() * 9 });
    }
    _beat(dur, pr => {
        const t = pr * dur;
        bits.forEach(b => {
            b.m.position.set(origin.x + b.vx * t, origin.y + b.vy * t - 4.2 * t * t, origin.z + b.vz * t);
            b.m.rotation.set(b.sx * t, b.sz * t, 0);
            b.m.material.opacity = pr < 0.7 ? 1 : 1 - (pr - 0.7) / 0.3;
        });
    }, () => _drop(grp));
}

function _gagCarpet(f) {
    const grp = _add(new THREE.Group());
    // Laid over the tops of the spaces, so the fork and the first space don't
    // poke up through it.
    grp.position.set(f.J.x, f.at.y + TILE_TOP + 0.03, f.J.z);
    grp.rotation.y = f.yaw;
    const L = Math.max(4, f.len * 0.95);
    // The carpet grows from the fork toward the district; a rolled cylinder
    // rides its leading edge so it reads as unrolling, not stretching.
    const carpet = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1), _lit(0xb3122e, { rough: 0.9 }));
    carpet.rotation.x = -Math.PI / 2;
    const trimMat = _lit(0xf5c842, { metal: 0.6, rough: 0.35 });
    const trimL = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 1), trimMat);
    const trimR = trimL.clone();
    [trimL, trimR].forEach((t, i) => { t.rotation.x = -Math.PI / 2; t.position.set(i ? 1.36 : -1.36, 0.005, 0); });
    const body = new THREE.Group(); body.add(carpet, trimL, trimR); grp.add(body);
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 2.9, 14), _lit(0x8f0e24, { rough: 0.9 }));
    roll.rotation.z = Math.PI / 2; roll.position.y = 0.22; grp.add(roll);
    // The road's glow tube (radius 1.2, see-through) runs right over the
    // carpet and writes depth, so drawn after it the carpet vanished and only
    // the gold trims outside the tube showed. Drawn first, it shows through.
    grp.traverse(n => { if (n.isMesh) n.renderOrder = -1; });
    let popped = false;
    _beat(_GAG_MS, pr => {
        const u = Math.min(1, pr / 0.38), e = 1 - Math.pow(1 - u, 3);
        const l = Math.max(0.01, L * e);
        body.scale.set(1, 1, l); body.position.z = l / 2;
        roll.position.z = l; roll.rotation.x = -l / 0.22;
        const rs = 1 - e * 0.85; roll.scale.set(1, Math.max(0.15, rs), Math.max(0.15, rs));
        roll.visible = u < 1;
        if (!popped && pr > 0.4) {
            popped = true;
            _coinArc(f.at.clone().setY(f.at.y + 0.6), null, 10, 0.9);
            sfx('coin_gain');
        }
        _fadeAll(grp, pr < 0.8 ? 1 : 1 - (pr - 0.8) / 0.2);
    }, () => _drop(grp));
}

function _gagManhole(f) {
    const grp = _add(new THREE.Group());
    grp.position.copy(f.at).setY(f.at.y + 0.04);
    grp.scale.setScalar(GAG_SCALE);
    const rim = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.98, 24), _basic(0x1c1f24));
    rim.rotation.x = -Math.PI / 2; grp.add(rim);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.78, 24), _basic(0x050607));
    hole.rotation.x = -Math.PI / 2; hole.position.y = 0.002; grp.add(hole);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.1, 24), _lit(0x4b5058, { metal: 0.7, rough: 0.45 }));
    lid.position.y = 0.05; grp.add(lid);
    const puffs = [];
    for (let i = 0; i < 6; i++) {
        const m = _basic(0xdfe4ea, { depthWrite: false }); m.userData.base = 0.75;
        const p = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), m);
        p.visible = false; grp.add(p);
        puffs.push({ p, dx: (Math.random() - 0.5) * 0.8, dz: (Math.random() - 0.5) * 0.8, d: i * 0.05 });
    }
    let clank = false;
    _beat(_GAG_MS, pr => {
        // Up on the steam, a flip at the top, down and a little bounce.
        const t = Math.min(1, pr / 0.62);
        const h = t < 1 ? Math.sin(t * Math.PI) * 3.2 : 0;
        const bounce = pr > 0.62 && pr < 0.75 ? Math.sin((pr - 0.62) / 0.13 * Math.PI) * 0.25 : 0;
        lid.position.y = 0.05 + h + bounce;
        lid.rotation.x = t * Math.PI * 2;
        if (!clank && pr >= 0.62) { clank = true; sfx('land_bad'); }
        puffs.forEach(q => {
            const s = Math.max(0, Math.min(1, (pr - q.d) / 0.55));
            q.p.visible = s > 0 && s < 1;
            q.p.position.set(q.dx * s * 2, 0.3 + s * 3.4, q.dz * s * 2);
            q.p.scale.setScalar(0.5 + s * 1.3);
            q.p.material.opacity = 0.75 * (1 - s);
        });
        rim.material.opacity = hole.material.opacity = lid.material.opacity = pr < 0.85 ? 1 : 1 - (pr - 0.85) / 0.15;
    }, () => _drop(grp));
    sfx('boost');
}

function _gagBalloons(f) {
    const grp = _add(new THREE.Group());
    grp.position.copy(f.at);
    grp.scale.setScalar(GAG_SCALE);
    grp.rotation.y = f.yaw;
    const cols = [0xff6b9d, 0xffd45f, 0x6ba7ff, 0x5fd68a, 0xc084fc];
    const N = 15, span = 2.7, rise = 3.6;
    const balloons = [];
    const geo = new THREE.SphereGeometry(0.36, 14, 10);
    for (let i = 0; i < N; i++) {
        const a = Math.PI * (i / (N - 1));
        const m = new THREE.Mesh(geo, _lit(cols[i % cols.length], { rough: 0.25, emissive: cols[i % cols.length], glow: 0.15 }));
        m.position.set(-Math.cos(a) * span, Math.sin(a) * rise + 0.25, 0);
        m.scale.set(0.001, 0.001, 0.001);
        grp.add(m);
        balloons.push({ m, x: m.position.x, y: m.position.y, popAt: 0.52 + (i / (N - 1)) * 0.3, gone: false, col: cols[i % cols.length] });
    }
    _beat(_GAG_MS, pr => {
        balloons.forEach((b, i) => {
            if (b.gone) return;
            const grow = Math.min(1, pr / 0.25 + i * 0.02);
            const wob = 1 + Math.sin(pr * 30 + i) * 0.03;
            b.m.scale.set(grow * wob, grow * 1.12 * wob, grow * wob);
            b.m.position.y = b.y + Math.sin(pr * 9 + i) * 0.06;
            if (pr >= b.popAt) {
                b.gone = true; b.m.visible = false;
                const w = new THREE.Vector3(b.x, b.y, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), f.yaw).add(f.at);
                _confetti(w, [b.col, 0xffffff], 6, 0.8, 2.5);
                if (i % 3 === 0) sfx('land_good');
            }
        });
    }, () => _drop(grp));
}

function _gagBarrier(f, opts) {
    const grp = _add(new THREE.Group());
    // The post stands on the right of the road as you drive in.
    grp.position.copy(f.at).addScaledVector(f.side, 2.9);
    grp.scale.setScalar(GAG_SCALE);
    grp.rotation.y = f.yaw;
    const postMat = _lit(0x3a3f47, { metal: 0.5 });
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.4, 0.4), postMat);
    post.position.y = 0.7; grp.add(post);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8),
        _lit(opts.light, { emissive: opts.light, glow: 0.2 }));
    beacon.position.y = 1.55; grp.add(beacon);
    const pivot = new THREE.Group(); pivot.position.set(0, 1.15, 0); grp.add(pivot);
    // Striped arm across the road: alternating blocks, not a texture.
    // Long enough, once scaled, to reach the far kerb (as far left as the post is right).
    const L = 5.8 / GAG_SCALE, n = 8;
    for (let i = 0; i < n; i++) {
        const seg = new THREE.Mesh(new THREE.BoxGeometry(L / n, 0.16, 0.12),
            _lit(i % 2 ? 0xffffff : opts.stripe, { rough: 0.5 }));
        seg.position.x = (i + 0.5) * (L / n);    // local +x points back across the road
        pivot.add(seg);
    }
    _beat(_GAG_MS, pr => {
        // Up by 0.4, held while the token walks under, back down from 0.8.
        const up = pr < 0.12 ? 0 : pr < 0.4 ? (pr - 0.12) / 0.28 : pr < 0.8 ? 1 : 1 - (pr - 0.8) / 0.2;
        const e = up * up * (3 - 2 * up);
        pivot.rotation.z = e * Math.PI * 0.47;
        // The beacon pulses twice a second, well under the flash limit.
        beacon.material.emissiveIntensity = 0.3 + 0.9 * (0.5 + 0.5 * Math.sin(pr * _GAG_MS * Math.PI * 4));
        _fadeAll(grp, pr < 0.9 ? 1 : 1 - (pr - 0.9) / 0.1);
    }, () => _drop(grp));
    sfx('gate_roll');
}

function _gagNuggets(f) {
    _coinArc(f.at.clone().setY(f.at.y + 0.4), null, 9, 1.0);
    _confetti(f.at.clone().setY(f.at.y + 0.2), [0x8b6b4a, 0xa98463, 0x6b5139], 14, 1.2, 3);
    sfx('coin_gain');
}

function _gagTumbleweed(f) {
    const grp = _add(new THREE.Group());
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 1),
        new THREE.MeshStandardMaterial({ color: 0xb08a55, wireframe: true, transparent: true }));
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), _lit(0x8f6b3e, { rough: 1 }));
    core.material.userData.base = 0.55;
    grp.add(ball, core);
    const from = f.at.clone().addScaledVector(f.side, -7), to = f.at.clone().addScaledVector(f.side, 7);
    _beat(_GAG_MS, pr => {
        grp.position.lerpVectors(from, to, pr);
        grp.position.y = f.at.y + 0.75 + Math.abs(Math.sin(pr * Math.PI * 4)) * 0.7;
        grp.rotation.z = -pr * 14; grp.rotation.x = pr * 3;
        _fadeAll(grp, pr < 0.12 ? pr / 0.12 : pr > 0.88 ? (1 - pr) / 0.12 : 1);
    }, () => _drop(grp));
}

const _GAGS = {
    fin: _gagCarpet,
    ba: _gagManhole,
    shop: _gagBalloons,
    ind: f => _gagBarrier(f, { stripe: 0xf59e0b, light: 0xffb020 }),
    rail: f => _gagBarrier(f, { stripe: 0xdc2626, light: 0xff3030 }),
    mine: _gagNuggets,
    ranch: _gagTumbleweed,
    bad: _gagTumbleweed,
};

/** Which districts have a gag (QA). */
export const BRANCH_GAG_DISTRICTS = Object.keys(_GAGS);

/**
 * Play the district's gag on the road from `junctionId` to `chosenId`.
 * Returns true if one played. Never blocks; safe to call with any ids.
 */
export function branchGag(district, junctionId, chosenId, { reduceMotion = false } = {}) {
    const play = _GAGS[district];
    if (!play || reduceMotion || !getScene()) return false;
    try { play(_gagFrame(junctionId, chosenId)); return true; }
    catch (e) { console.warn('[gag]', e && e.message); return false; }
}

// ===========================================================================
// MOVING SPACES — Boost, Shortcut, Launch, Pulled Back and the Anchor's drag
// ===========================================================================
// "All moving spaces should have animations." Before this, a Launch walked ten
// ordinary hops on Hundred Block Dash and on City Circuit the token simply
// appeared five or ten spaces away; a Boost was a beep and a card.
//
//   ⚡ BOOST        a yellow shock ring, the token lunges, afterimages streak
//                   off behind it                      ~0.9 s, never gates a turn
//   🚀 LAUNCH       a spring pad winds up under the token and fires it over the
//                   road in a flipping arc trailing sparks              ~1.5 s
//   🌀 SHORTCUT     a glass chute grows along the road and the token whooshes
//                   down it, space by space                              ~1.3 s
//   🌑 PULLED BACK  a hook on a tether shoots out of the space behind, latches
//                   on and reels the token back                          ~1.3 s
//   ⚓ ANCHOR       the drag that follows the anchor's spring: the token is
//                   hauled backwards along the ground, kicking up dust   ~1.0 s
//
// The tiles never move. Only the token and the rig around it do.
//
// The camera stays on FOLLOW throughout: the follow camera chases the active
// token's mesh, so a token in flight is already in shot, and nothing here has
// to hand a camera back. Input is held because the game is in MOVING (forced
// travel) or ACKNOWLEDGE (boost) for the whole thing.
//
// Cost: every rig is built ONCE, on first use, and reused on every landing —
// the pieces leave the scene at the end (see `pooled` in _drop) but keep their
// buffers. The one exception is the chute's tube, whose shape is the road it
// follows; it is built per play and disposed when it is dropped. Nothing is
// allocated per frame. Reduce Motion gets a shorter, flatter version with no
// flip and no trail; Battery saver drops the trail and the dust.

const _flights = new Set();
const _Y = new THREE.Vector3(0, 1, 0);
const _tA = new THREE.Vector3(), _tB = new THREE.Vector3(), _tC = new THREE.Vector3();
const _qFlip = new THREE.Quaternion();
const _runs = {};
const _ran = name => { _runs[name] = (_runs[name] || 0) + 1; };

function _calm() { try { return !!Settings.get('reduceMotion'); } catch (e) { return false; } }
function _lean() { try { return !!Settings.get('batterySaver'); } catch (e) { return false; } }

/** What the moving-space pieces have done, and what is still out (QA). */
export function movingStats() {
    let onBoard = 0;
    const s = getScene();
    if (s) s.children.forEach(o => { if (o.userData && o.userData.sp) onBoard++; });
    return { runs: { ..._runs }, flights: _flights.size, props: _props.size, onBoard };
}

// A rig: a group kept for the life of the page, tagged so QA can count it.
function _rig(name, build) {
    const g = new THREE.Group();
    g.userData.pooled = true;
    g.userData.sp = name;
    build(g);
    return g;
}
function _additive(color, opacity) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false,
                                         side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
}

// Orient a unit-length Y cylinder so it runs from a to b.
function _span(mesh, a, b) {
    _tC.subVectors(b, a);
    const len = Math.max(0.001, _tC.length());
    mesh.position.copy(a).addScaledVector(_tC, 0.5);
    mesh.quaternion.setFromUnitVectors(_Y, _tC.divideScalar(len));
    mesh.scale.set(1, len, 1);
}

// ---------------------------------------------------------------------------
// Shared bits: a ground ring, a puff of dust, a spark trail
// ---------------------------------------------------------------------------
let _fx = null;
function _fxKit() {
    if (_fx) return _fx;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 1.5, 28), _additive(0xffffff, 0));
    ring.rotation.x = -Math.PI / 2;
    const puffGeo = new THREE.SphereGeometry(0.55, 8, 6);
    const puffMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc4, roughness: 1, transparent: true, opacity: 0.7, depthWrite: false });
    const puffs = [];
    for (let i = 0; i < 6; i++) puffs.push(new THREE.Mesh(puffGeo, puffMat));
    const sparkGeo = new THREE.OctahedronGeometry(0.3, 0);
    const sparkMat = _additive(0xfb923c, 0.95);
    const sparks = [];
    for (let i = 0; i < 12; i++) sparks.push(new THREE.Mesh(sparkGeo, sparkMat));
    _fx = {
        ring:   _rig('ring', g => g.add(ring)), ringMesh: ring,
        dust:   _rig('dust', g => puffs.forEach(m => g.add(m))), puffs,
        trail:  _rig('trail', g => sparks.forEach(m => g.add(m))), sparks, sparkMat,
    };
    return _fx;
}

// A ring that flashes out across the ground at `at`.
function _ringAt(at, color, k, maxScale) {
    const f = _fxKit();
    if (k <= 0 || k >= 1) { f.ring.visible = false; return; }
    f.ring.visible = true;
    f.ring.position.set(at.x, at.y + 0.08, at.z);
    f.ringMesh.material.color.setHex(color);
    f.ringMesh.material.opacity = Math.sin(k * Math.PI) * 0.85;
    f.ring.scale.setScalar(0.6 + k * (maxScale - 0.6));
}

// Six puffs thrown out of `at` and fading, k from 0 to 1.
function _dustAt(at, k, spread) {
    const f = _fxKit();
    f.dust.visible = k > 0 && k < 1;
    if (!f.dust.visible) return;
    f.dust.position.copy(at);
    f.puffs.forEach((m, i) => {
        const a = i / f.puffs.length * Math.PI * 2;
        const r = 0.4 + k * spread;
        m.position.set(Math.cos(a) * r, 0.4 + k * 0.9, Math.sin(a) * r);
        m.scale.setScalar(Math.max(0.01, (0.5 + k) * (1 - k)));
    });
}

function _show(rig) { rig.visible = true; _add(rig); return rig; }

// ---------------------------------------------------------------------------
// ⚡ BOOST — a speed burst and an afterimage trail before the re-roll  ~0.9 s
// ---------------------------------------------------------------------------
let _boostRig = null;
function _boostKit() {
    if (_boostRig) return _boostRig;
    const ghostGeo = new THREE.CylinderGeometry(0.55, 0.75, 2.3, 12);
    const ghosts = [0.42, 0.3, 0.2, 0.12].map(o => new THREE.Mesh(ghostGeo, _additive(0xffffff, o)));
    const streakGeo = new THREE.BoxGeometry(0.09, 0.09, 2.8);
    const streakMat = _additive(0xfde047, 0.9);
    const streaks = [];
    for (let i = 0; i < 6; i++) streaks.push(new THREE.Mesh(streakGeo, streakMat));
    const g = _rig('boost', r => { ghosts.forEach(m => r.add(m)); streaks.forEach(m => r.add(m)); });
    _boostRig = { g, ghosts, streaks };
    return _boostRig;
}

// `onDash` fires once the dash is done (60 % in, on the game clock), which is
// when the result card may cover the board; the afterimages fade under it.
// It fires exactly once whatever happens, so a card is never lost.
const _BOOST_S = 0.9, _BOOST_CALM_S = 0.5, _BOOST_LEAD = 0.6;

export function boostBurst(player, onDash) {
    let dashed = false;
    const dash = () => { if (dashed) return; dashed = true; if (onDash) onDash(); };
    const m = player && player.mesh;
    if (!m || !getScene()) { dash(); return; }
    _ran('boost');
    const calm = _calm();
    const dur = calm ? _BOOST_CALM_S : _BOOST_S;
    const kit = _boostKit();
    const base = m.position.clone();
    const { fwd } = tokenRestPos(player, player.pos);
    const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
    kit.ghosts.forEach(gh => gh.material.color.setHex(player.color || 0xfde047));
    _show(kit.g);
    _show(_fxKit().ring); _ringAt(base, 0xfde047, 0, 1);
    const lunge = calm ? 0 : 2.4;
    // Owns the token's position for its length, so a cheer or the waiting
    // breath stands aside (Renderer._meshBusy), then puts it back exactly.
    // If anything else starts moving the token meanwhile (a hop), the lunge
    // lets go of it at once and never puts it back.
    const anims = getActiveAnims();
    const self = { obj: m.position, dur };
    const moved = () => anims.some(a => a !== self && (a.obj === m.position || a.obj === m));
    let free = false;
    self.onUpdate = (pr) => {
        if (pr >= _BOOST_LEAD) dash();
        if (free || (free = moved())) { _drop(kit.g); _drop(_fxKit().ring); dash(); return; }
        const out = Math.sin(Math.min(1, pr / 0.7) * Math.PI);
        m.position.copy(base).addScaledVector(fwd, out * lunge);
        _ringAt(base, 0xfde047, pr / 0.75, calm ? 2.2 : 3.4);
        // The afterimages hang back along the road and fade as it settles.
        const spread = Math.min(1, pr / 0.3) * (1 - Math.max(0, (pr - 0.55) / 0.45));
        kit.ghosts.forEach((gh, i) => {
            gh.visible = !calm || i < 2;
            gh.position.copy(m.position).addScaledVector(fwd, -(i + 1) * 0.95 * spread).setY(base.y + 1.15);
            gh.scale.setScalar(Math.max(0.01, spread));
        });
        // Speed lines rushing past, front to back.
        kit.streaks.forEach((st, i) => {
            const lane = (i % 3) - 1, high = i < 3 ? 0.8 : 2.1;
            const t = (pr * 2.2 + i * 0.17) % 1;
            st.visible = !calm && pr < 0.8;
            st.position.copy(m.position).addScaledVector(fwd, 2.4 - t * 5).addScaledVector(side, lane * 1.1).setY(base.y + high);
            st.lookAt(_tA.copy(st.position).add(fwd));
            st.scale.set(1, 1, Math.max(0.01, Math.sin(t * Math.PI)));
        });
    };
    self.onComplete = () => {
        dash();
        if (!free && !moved()) m.position.copy(base);
        _drop(kit.g);
        _drop(_fxKit().ring);
    };
    anims.push(self);
}

// ---------------------------------------------------------------------------
// The rigs for forced travel
// ---------------------------------------------------------------------------
let _padRig = null;
function _padKit() {
    if (_padRig) return _padRig;
    const steel = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7, roughness: 0.35, emissive: 0x1e293b, emissiveIntensity: 0.4 });
    const red = new THREE.MeshStandardMaterial({ color: 0xef4444, metalness: 0.3, roughness: 0.5, emissive: 0x7f1d1d, emissiveIntensity: 0.5 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 0.3, 18), red);
    base.position.y = 0.15;
    const coilGeo = new THREE.TorusGeometry(0.75, 0.11, 6, 18);
    const coils = [0, 1, 2].map(() => { const c = new THREE.Mesh(coilGeo, steel); c.rotation.x = Math.PI / 2; return c; });
    const top = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.16, 18), red);
    const g = _rig('pad', r => { r.add(base); coils.forEach(c => r.add(c)); r.add(top); });
    _padRig = { g, coils, top };
    return _padRig;
}
// The coil, compressed (0) to sprung (1). Returns the height of the plate the
// token stands on, so the token can ride it down and be fired off it.
function _padSet(kit, open) {
    const gap = 0.06 + open * 0.22;
    kit.coils.forEach((c, i) => { c.position.y = 0.36 + i * gap; });
    kit.top.position.y = 0.36 + 3 * gap;
    return kit.top.position.y + 0.08;
}
const _PAD_SHUT = 0.05;

let _hookRig = null;
function _hookKit() {
    if (_hookRig) return _hookRig;
    const mat = new THREE.MeshStandardMaterial({ color: 0xc084fc, metalness: 0.6, roughness: 0.3, emissive: 0x6b21a8, emissiveIntensity: 0.9 });
    const tether = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1, 6), mat);
    const head = new THREE.Group();
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.12, 6, 14, Math.PI * 1.3), mat);
    hook.rotation.z = -Math.PI * 0.15;
    head.add(hook);
    const g = _rig('hook', r => { r.add(tether); r.add(head); });
    _hookRig = { g, tether, head, mat };
    return _hookRig;
}

let _chuteMat = null;
// The tube runs a body's height above the road, so the token rides inside it.
function _chute(curve, segs) {
    const raised = new THREE.CatmullRomCurve3(curve.points.map(p => p.clone().setY(p.y + 1.05)));
    if (!_chuteMat) _chuteMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.32,
        depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    _chuteMat.opacity = 0.32;
    const tube = new THREE.Mesh(new THREE.TubeGeometry(raised, segs, 1.25, 10, false), _chuteMat);
    tube.userData.sp = 'chute';
    return tube;
}
function _dropChute(tube) {
    if (!tube) return;
    const s = getScene();
    if (s) s.remove(tube);
    _props.delete(tube);
    tube.geometry.dispose();
}

// ---------------------------------------------------------------------------
// 🚀 🌀 🌑 ⚓ — forced travel
//
// `path` is every space the token passes, start and end included, named by id
// so another phone resolves the same road. The token is left on `toNode`'s
// own seat, facing down the road, whatever happens — including an interrupted
// play, which puts it there at once (clearSetPieces → settle).
// ---------------------------------------------------------------------------
const TRAVEL = {
    launch: { dur: 1.55, calm: 0.75, wind: 0.28, land: 0.22 },
    chute:  { dur: 1.3,  calm: 0.7,  wind: 0.22, land: 0.18 },
    yank:   { dur: 1.3,  calm: 0.7,  wind: 0.3,  land: 0.2  },
    drag:   { dur: 1.0,  calm: 0.6,  wind: 0.1,  land: 0.2  },
};
export const TRAVEL_STYLES = Object.keys(TRAVEL);

/** How long `style` runs, in ms, at the current Reduce Motion setting. */
export function travelMs(style) {
    const T = TRAVEL[style] || TRAVEL.drag;
    return Math.round((_calm() ? T.calm : T.dur) * 1000);
}

export function forcedTravel(player, toNode, path, style, onDone) {
    let called = false;
    const done = () => { if (called) return; called = true; if (onDone) onDone(); };
    const m = player && player.mesh;
    if (!m || !getScene() || toNode === undefined || toNode === null) { done(); return; }
    const T = TRAVEL[style] ? TRAVEL[style] : TRAVEL.drag;
    style = TRAVEL[style] ? style : 'drag';
    _ran(style);
    const calm = _calm(), lean = _lean();
    const dur = calm ? T.calm : T.dur;
    const wind = calm ? 0 : T.wind / T.dur;        // shares of the run
    const land = (calm ? T.land * 0.6 : T.land) / T.dur;
    const fly0 = wind, fly1 = 1 - land;

    const start = m.position.clone();
    const { pos: dest, fwd: destFwd } = tokenRestPos(player, toNode);
    const q0 = m.quaternion.clone();
    // The facing it lands with: down the road, as a hop leaves it.
    m.lookAt(_tA.copy(dest).add(destFwd));
    const qEnd = m.quaternion.clone();
    m.quaternion.copy(q0);
    const dist = start.distanceTo(dest);

    // Where the token is at flight progress t (0..1).
    let at;
    let curve = null;
    if (style === 'chute' || style === 'drag') {
        const pts = [start];
        (path || []).slice(1, -1).forEach(n => pts.push(tokenRestPos(player, n).pos));
        pts.push(dest.clone());
        curve = new THREE.CatmullRomCurve3(pts.map(p => p.clone()));
        // A chute rider skims a little above the floor of the tube, easing up
        // at the mouth and back down at the end.
        const lift = style === 'chute' ? 0.3 : 0;
        at = (t, out) => {
            const c = Math.min(1, Math.max(0, t));
            curve.getPointAt(c, out);
            out.y += lift * Math.min(1, c * 5) * Math.min(1, (1 - c) * 5);
            return out;
        };
    } else {
        const H = style === 'launch' ? Math.min(9, 3.5 + dist * 0.12) * (calm ? 0.45 : 1)
                                     : Math.min(4, 1.5 + dist * 0.05) * (calm ? 0.5 : 1);
        // A launch leaves from the top of its spring pad, not from the tile.
        const from = style === 'launch' && !calm ? start.clone().setY(start.y + 0.6) : start;
        at = (t, out) => { out.lerpVectors(from, dest, t); out.y += H * 4 * t * (1 - t); return out; };
    }

    const pad = style === 'launch' ? _padKit() : null;
    const hook = style === 'yank' ? _hookKit() : null;
    const fx = _fxKit();
    const sparks = !calm && !lean && (style === 'launch' || style === 'yank');
    const tube = style === 'chute' ? _chute(curve, Math.max(24, (path ? path.length : 4) * 8)) : null;
    const tubeCount = tube ? tube.geometry.index.count : 0;
    if (pad) { pad.g.position.copy(start).setY(start.y - 0.05); pad.g.rotation.y = Math.atan2(destFwd.x, destFwd.z); pad.g.scale.setScalar(0.01); _padSet(pad, 0.6); _show(pad.g); }
    if (hook) { hook.tether.visible = false; hook.head.visible = false; _show(hook.g); }
    if (tube) { tube.geometry.setDrawRange(0, 0); _add(tube); }
    _show(fx.ring); _ringAt(start, 0xffffff, 0, 1);
    if (!lean) { _show(fx.dust); _dustAt(start, 0, 1); }
    if (sparks) {
        fx.sparkMat.color.setHex(style === 'launch' ? 0xfb923c : 0xc084fc);
        fx.sparks.forEach(s => { s.visible = false; s.userData.on = false; });
        _show(fx.trail);
    }
    const anchorPt = dest.clone().setY(dest.y + 1.4);   // where the hook comes from
    const spinAxis = new THREE.Vector3(1, 0, 0);
    let cue = 0;
    m.userData.spFlight = true;

    const flight = {
        dead: false,
        settle() {
            if (flight.dead) return;
            flight.dead = true;
            _flights.delete(flight);
            m.position.copy(dest);
            m.quaternion.copy(qEnd);
            m.scale.setScalar(1);
            m.userData.spFlight = false;
            if (tube) _dropChute(tube);
        },
    };
    _flights.add(flight);

    const sq = (k) => { const s = Math.sin(k * Math.PI); m.scale.set(1 + s * 0.16, 1 - s * 0.26, 1 + s * 0.16); };

    getActiveAnims().push({ obj: m.position, dur, onUpdate: (pr) => {
        if (flight.dead) return;
        // ---- wind-up, on the start space
        if (pr < fly0) {
            const k = pr / fly0;
            if (pad) {
                // The pad rises under the token, then the spring winds down.
                const grow = Math.min(1, k * 2.2);
                pad.g.scale.setScalar(Math.max(0.01, grow));
                const top = _padSet(pad, k < 0.45 ? 0.6 : 0.6 - (k - 0.45) / 0.55 * (0.6 - _PAD_SHUT));
                m.position.copy(start).setY(start.y - 0.05 + top * grow);
                sq(Math.max(0, (k - 0.45) / 0.55) * 0.5);
            }
            if (tube) { tube.geometry.setDrawRange(0, Math.floor(tubeCount * k)); _ringAt(start, 0x38bdf8, k, 2.6); }
            if (hook) {
                hook.tether.visible = hook.head.visible = true;
                _tB.lerpVectors(anchorPt, _tA.copy(start).setY(start.y + 1.2), k);
                _span(hook.tether, anchorPt, _tB);
                hook.head.position.copy(_tB);
                hook.head.lookAt(start);
            }
            if (style === 'drag') sq(k * 0.5);
            return;
        }
        // ---- the move
        if (cue === 0) {
            cue = 1;
            if (style === 'launch') sfx('boom');
            else if (style === 'chute') sfx('swap');
            else if (style === 'yank') sfx('clack');
            else sfx('land_bad');
        }
        if (tube) tube.geometry.setDrawRange(0, tubeCount);
        const k = Math.min(1, (pr - fly0) / Math.max(0.001, fly1 - fly0));
        // Ease: a launch leaves fast, a yank starts slow then snaps, a slide is even.
        const e = style === 'launch' ? 1 - Math.pow(1 - k, 1.6)
                : style === 'yank'   ? k * k * (3 - 2 * k)
                : k;
        at(e, m.position);
        if (k < 1) m.scale.setScalar(1);
        if (pad) {
            _padSet(pad, Math.min(1, k * 4));
            pad.g.scale.setScalar(Math.max(0.01, 1 - Math.max(0, k - 0.5) * 2));
            _ringAt(start, 0xfbbf24, k * 2.2, 3.6);
            if (!lean) _dustAt(start, Math.min(0.999, k * 1.6), 2.2);
        }
        if (style === 'launch' && !calm) {
            // One forward flip over the top of the arc.
            const flip = Math.max(0, Math.min(1, (k - 0.12) / 0.7));
            _qFlip.setFromAxisAngle(spinAxis, flip * Math.PI * 2);
            m.quaternion.copy(q0).multiply(_qFlip);
        } else {
            m.quaternion.slerpQuaternions(q0, qEnd, Math.min(1, k * 1.5));
        }
        if (hook) {
            _tB.copy(m.position).setY(m.position.y + 1.2);
            _span(hook.tether, anchorPt, _tB);
            hook.head.position.copy(_tB);
        }
        if (style === 'drag' && !lean) _dustAt(_tC.copy(m.position), (k * 4) % 1, 1.2);
        if (tube) _ringAt(start, 0x38bdf8, 1, 2.6);
        if (sparks) {
            fx.trail.position.set(0, 0, 0);
            fx.sparks.forEach((s, i) => {
                const born = i / fx.sparks.length * 0.85;
                if (k < born) { s.visible = false; return; }
                if (!s.userData.on) { s.userData.on = true; at(born, s.position); s.position.y += 0.8; }
                const age = (k - born) / 0.3;
                s.visible = age < 1;
                s.scale.setScalar(Math.max(0.01, 1 - age));
                s.rotation.y += 0.2;
            });
        }
        if (k >= 1) {
            // ---- touchdown
            const l = Math.min(1, (pr - fly1) / Math.max(0.001, 1 - fly1));
            if (cue === 1) { cue = 2; sfx(style === 'chute' ? 'land_good' : 'slam'); }
            m.position.copy(dest);
            m.quaternion.copy(qEnd);
            if (!calm) sq(l);
            _ringAt(dest, style === 'launch' ? 0xfbbf24 : style === 'chute' ? 0x38bdf8 : style === 'yank' ? 0xc084fc : 0xf97316, l, 2.8);
            if (!lean && style !== 'chute') _dustAt(dest, Math.min(0.999, l), 1.6);
            if (tube) { _chuteMat.opacity = 0.32 * (1 - l); }
            if (hook) { hook.tether.visible = hook.head.visible = l < 0.5; }
        }
    }, onComplete: () => {
        flight.settle();
        [pad && pad.g, hook && hook.g, fx.ring, fx.dust, fx.trail].forEach(r => { if (r) _drop(r); });
        done();
    } });
}
