// ============================================================
// BUDDY BEACON — the buddy on the board, findable from anywhere
// ============================================================
// Players said they "never really know where the buddy is". The figure beside
// its tile is small from the follow camera and a dot from the map view, so the
// buddy's space now also carries:
//   - a tall pillar of light on the tile, seen over buildings from across the
//     board,
//   - the buddy's own icon floating on top of it (drawn bigger in the map view,
//     where everything else is tiny),
//   - a ring that ripples out on the ground every couple of seconds.
//
// Cheap on purpose: one geometry and one material each, built once and shared
// by every buddy for the whole session; the icon textures are cached per buddy
// type. Nothing is allocated per frame. The ripple and the icon's bob stand
// still while the match is paused, under Battery saver and under Reduce
// Motion (the pillar and icon stay, they just do not move).
//
// It rides inside the ally marker group (Renderer.placeAllyMarker), which is
// what a phone that joined online draws from the snapshot too, so every phone
// shows the same beacon with no extra message.

import { ALLIES } from '../config/GameConfig.js';

const H = 18;            // pillar height in world units
const ICON_Y = H + 1.6;  // the icon floats just above it
const ICON_S = 3.4;      // icon size in the follow view
const ICON_S_MAP = 14;   // and in the map view, where the board is small

let _geo = null;         // { pillar, core, ripple }
let _mat = null;         // { pillar, core, ripple }
const _icons = new Map(); // ally type -> SpriteMaterial
let _cur = null;         // { root, sprite, ripple } of the beacon on the board

function _fadeTexture() {
    // Bright low down, fading to nothing at the top and to nothing right at
    // the ground, so it reads as light rising off the tile rather than a tube.
    const c = document.createElement('canvas');
    c.width = 4; c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.9, 'rgba(255,255,255,1)');
    grad.addColorStop(1, 'rgba(255,255,255,0.25)');
    g.fillStyle = grad; g.fillRect(0, 0, 4, 64);
    const t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearFilter;
    return t;
}

function _shared() {
    if (_geo) return;
    const fade = _fadeTexture();
    _geo = {
        pillar: new THREE.CylinderGeometry(0.75, 1.15, H, 18, 1, true).translate(0, H / 2, 0),
        core:   new THREE.CylinderGeometry(0.22, 0.32, H, 10, 1, true).translate(0, H / 2, 0),
        ripple: new THREE.RingGeometry(1.0, 1.4, 36).rotateX(-Math.PI / 2),
    };
    _mat = {
        pillar: new THREE.MeshBasicMaterial({ color: 0xfbbf24, map: fade, transparent: true, opacity: 0.42,
                                              side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
        core:   new THREE.MeshBasicMaterial({ color: 0xfff3c4, map: fade, transparent: true, opacity: 0.8,
                                              depthWrite: false, blending: THREE.AdditiveBlending }),
        ripple: new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0,
                                              side: THREE.DoubleSide, depthWrite: false }),
    };
}

function _iconMat(type) {
    if (_icons.has(type)) return _icons.get(type);
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    // A gold disc behind the emoji, so it reads against sky, sea or rooftops.
    g.fillStyle = 'rgba(28,18,2,0.88)';
    g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill();
    g.lineWidth = 7; g.strokeStyle = '#fbbf24'; g.stroke();
    g.font = '68px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(ALLIES[type]?.icon || '🤝', 64, 70);
    const t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearFilter;
    const m = new THREE.SpriteMaterial({ map: t, depthTest: false, depthWrite: false, transparent: true });
    _icons.set(type, m);
    return m;
}

/** Add the beacon to a buddy marker group (its origin is the buddy's tile). */
export function attach(group, allyType, tileTop) {
    detach();
    _shared();
    const root = new THREE.Group();
    root.name = 'buddyBeacon';
    const pillar = new THREE.Mesh(_geo.pillar, _mat.pillar);
    const core = new THREE.Mesh(_geo.core, _mat.core);
    pillar.position.y = core.position.y = tileTop || 0;
    pillar.renderOrder = core.renderOrder = 4;
    const ripple = new THREE.Mesh(_geo.ripple, _mat.ripple);
    ripple.position.y = (tileTop || 0) + 0.03;
    ripple.renderOrder = 3;
    const sprite = new THREE.Sprite(_iconMat(allyType));
    sprite.position.y = ICON_Y;
    sprite.scale.setScalar(ICON_S);
    sprite.renderOrder = 12;
    [pillar, core, ripple, sprite].forEach(m => { m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false; root.add(m); });
    group.add(root);
    _cur = { root, sprite, ripple, t: 0, mapView: false };
    return root;
}

/**
 * Take the beacon out of its group BEFORE the group is disposed: its geometry,
 * materials and textures are shared and must outlive any one buddy.
 */
export function detach() {
    if (!_cur) return;
    if (_cur.root.parent) _cur.root.parent.remove(_cur.root);
    _cur = null;
}

export function active() { return !!_cur; }

/** World position of the icon, for the probe (null when there is no beacon). */
export function iconWorld(out) {
    if (!_cur) return null;
    return _cur.sprite.getWorldPosition(out || new THREE.Vector3());
}

/**
 * Once a frame. `dt` is 0 while the match is paused; `live` is false under
 * Battery saver and Reduce Motion, and then nothing moves.
 */
export function tick(dt, live, mapView) {
    const c = _cur;
    if (!c) return;
    if (mapView !== c.mapView) {
        c.mapView = mapView;
        c.sprite.scale.setScalar(mapView ? ICON_S_MAP : ICON_S);
        c.sprite.position.y = ICON_Y + (mapView ? 3 : 0);
    }
    if (!live) {
        // Still: the ring held where it reads best, the icon at rest.
        _mat.ripple.opacity = 0.55;
        c.ripple.scale.setScalar(1.8);
        return;
    }
    if (dt <= 0) return;
    c.t += dt;
    const k = (c.t % 2.2) / 2.2;              // one ripple every 2.2 s
    c.ripple.scale.setScalar(1 + k * 2.6);
    _mat.ripple.opacity = 0.8 * (1 - k);
    c.sprite.position.y = ICON_Y + (c.mapView ? 3 : 0) + Math.sin(c.t * 2.0) * 0.35;
}
