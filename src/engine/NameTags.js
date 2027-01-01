// ============================================================
// NAME TAGS — who is who on the board, at a glance
// ============================================================
// Up to four small figures share a board, often one space. Each now carries its
// player's name on a block of that seat's colour, the same colour as its HUD
// bar, in the follow view and on the map. They keep one size on the screen from
// any distance, stay readable over buildings, and when several stand together
// the names stack instead of covering each other. The seat this phone plays
// says YOU when the match is online, and the one whose turn it is wears gold.
//
// Cheap on purpose: one sprite and one small texture a player, painted again
// only when a name or the turn changes. Nothing is allocated per frame.

import { PLAYER_SLOTS } from '../config/GameConfig.js';
import { inkOn } from '../claw-core/engine/Ink.js';

// Where the board is being played. Cinematics, the flyover and minigames have none.
const SHOWN = new Set(['FOLLOW', 'MAP', 'JUNCTION', 'GATE']);
const HEAD = 2.7;            // above the feet, in world units: clear of the tallest in the cast
const TALL = 64, PAD = 20;   // the texture, in its own pixels
const MAX = 12;

let _tags = [];              // { p, sprite, mat, key, ratio, x, y, w }
let _root = null;
const _v = new THREE.Vector3();

function _paint(tag, text, hex, up) {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    const font = `900 ${TALL * 0.56}px 'Nunito', system-ui, sans-serif`;
    g.font = font;
    c.width = Math.ceil(g.measureText(text).width) + PAD * 2; c.height = TALL;
    const r = 18, w = c.width - 6, h = TALL - 6;
    g.beginPath(); g.moveTo(3 + r, 3); g.arcTo(3 + w, 3, 3 + w, 3 + h, r); g.arcTo(3 + w, 3 + h, 3, 3 + h, r); g.arcTo(3, 3 + h, 3, 3, r); g.arcTo(3, 3, 3 + w, 3, r); g.closePath();
    g.fillStyle = hex; g.fill();
    g.lineWidth = 6; g.strokeStyle = up ? '#ffe27a' : 'rgba(8,10,20,.85)'; g.stroke();
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = inkOn(hex);
    g.fillText(text, c.width / 2, TALL / 2 + 2);
    const t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    t.encoding = THREE.sRGBEncoding;                                       // the seat's own colour, as on its bar
    if (tag.mat.map) tag.mat.map.dispose();
    tag.mat.map = t; tag.mat.needsUpdate = true; tag.ratio = c.width / c.height;
}

/** One tag per player, in the board's scene. Called once the tokens stand on it. */
export function build(scene, players) {
    clear();
    _root = new THREE.Group(); _root.name = 'nameTags';
    _tags = players.map(p => {
        const mat = new THREE.SpriteMaterial({ depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false, toneMapped: false, fog: false });
        const sprite = new THREE.Sprite(mat);
        sprite.renderOrder = 20; sprite.frustumCulled = false; sprite.visible = false;
        _root.add(sprite);
        return { p, sprite, mat, key: '', ratio: 1, x: 0, y: 0, w: 0 };
    });
    scene.add(_root);
}

export function clear() {
    _tags.forEach(t => { if (t.mat.map) t.mat.map.dispose(); t.mat.dispose(); });
    if (_root && _root.parent) _root.parent.remove(_root);
    _tags = []; _root = null;
}

/** Once a frame, after the camera has moved. `mine`: the seat this phone plays, online only. */
export function tick(camera, mode, active, mine, viewH) {
    if (!_root) return;
    const on = SHOWN.has(mode);
    _root.visible = on;
    if (!on) return;
    const px = mode === 'MAP' ? 25 : 27;                                   // tall, on the screen
    const unit = 2 * Math.tan(camera.fov * Math.PI / 360) / viewH;         // one CSS pixel, for a sprite that keeps its size
    const H = 2 * px / viewH;
    const shown = [];
    for (const t of _tags) {
        const m = t.p.mesh, s = t.sprite;
        s.visible = !!(m && m.visible && m.parent && m.scale.y > 0.2);
        if (!s.visible) continue;
        const you = mine === t.p.id, up = t.p.id === active, name = String(t.p.name || PLAYER_SLOTS[t.p.id].name).slice(0, MAX);
        const key = `${name}|${you ? 1 : 0}|${up ? 1 : 0}`;
        if (key !== t.key) { t.key = key; _paint(t, you ? `${name} · YOU` : name, PLAYER_SLOTS[t.p.id].hex, up); }
        s.position.copy(m.position); s.position.y += HEAD;
        _v.copy(s.position).project(camera);
        if (_v.z > 1) { s.visible = false; continue; }
        s.scale.set(px * t.ratio * unit, px * unit, 1);
        t.x = _v.x; t.y = _v.y; t.w = H * t.ratio / camera.aspect;
        shown.push(t);
    }
    // Lowest first; each next one sits on top of whatever it would cover.
    shown.sort((a, b) => a.y - b.y);
    for (let i = 0; i < shown.length; i++) {
        const a = shown[i]; let y = a.y;
        for (let k = 0; k < i; k++) { const b = shown[k]; if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 && y < b.top && y + H > b.bot) y = b.top; }
        a.bot = y; a.top = y + H * 1.08;
        a.sprite.center.set(0.5, -(y - a.y) / H);
    }
}

/** For the probe: what each tag says and where it is, in NDC. */
export function debug() { return _tags.filter(t => t.sprite.visible).map(t => ({ text: t.key, x: t.x, bot: t.bot, top: t.top, w: t.w })); }
