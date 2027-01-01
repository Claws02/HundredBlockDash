// ============================================================
// RENDERER — Three.js scene, city circuit + hundred block dash
// ============================================================

import { state } from '../core/GameState.js';
import * as Tempo from '../core/Tempo.js';
import { SPACE_META, DISTRICT_BIOMES, getBiomeForDistrict, HBD_BIOMES, getBiomeForSpace, ALLIES, CHAR_ICONS, HBD_DEFAULT_CONFIG } from '../config/GameConfig.js';
import { SCENE } from '../config/SceneTiming.js';
import * as Physics from './Physics.js';
import { sfx } from '../claw-core/engine/AudioManager.js';   // set pieces cue their own sound
import * as ActiveMap from '../config/ActiveMap.js';
import * as ThemeTokens from '../config/ThemeTokens.js';
import * as Stars from '../core/Stars.js';
import * as Settings from '../core/Settings.js';
import * as CityKit from './CityKit.js';
import { marketStall } from './StallKit.js';
import { buildRealmLife } from './RealmLife.js';
import * as ShadowFit from './ShadowFit.js';
import { createCharacterMesh, _tint, _roundedBox, _eyeball, _mkMat } from '../claw-core/engine/CharacterModels.js';
import { TILE_HEIGHT, TILE_TOP, CLEARANCE, PLINTH_STEP_Y, PLINTH_STEP_HEIGHT, restPoint, seatOffset as _seatOffset } from './TokenRest.js';
import * as Look from './BoardLook.js';
import { iconLift, easeLift } from './IconClear.js';
export { createCharacterMesh };
import { layoutFor } from '../config/layouts/index.js';
import { settleScenery } from './SceneryClear.js';
import * as JunctionTrails from './JunctionTrails.js';
import * as IslesScene from './IslesScene.js';
import * as LandmarkFlags from './LandmarkFlags.js';
import * as BuddyBeacon from './BuddyBeacon.js';
import * as NameTags from './NameTags.js';

let scene, camera, renderer, clock;
let boardGrp, diceGrp;
let _prevActivePlayer = -1;
const activeAnims   = [];
const floatingIcons = [];
const tileMeshes    = [];
const textureCache  = {};
const _camHelper    = new THREE.PerspectiveCamera();

// Node position map: nodeId → THREE.Vector3 (City Circuit)
const nodePositions = new Map();
// HBD linear path positions: index 0..(length-1) → THREE.Vector3
const hbdPositions  = [];
let _hbdMax = 99;             // highest valid HBD index (length - 1); set in buildHBDPositions
export let boardCurve = null; // HBD CatmullRom curve, null for City Circuit
// Ally mesh markers on map: nodeId → mesh
const allyMarkers   = new Map();

export function getActiveAnims() { return activeAnims; }
// The render loop animates everything in `floatingIcons` every frame, forever.
// A row that outlives the mesh it points at is invisible in every screenshot and
// in the scene-graph census — the only way to see it is to count the rows. The
// ally marker leaked one per spawn until 2026-08.
export function getFloatingIconCount() { return floatingIcons.length; }

// Shared geometries
const GEOS = {
    torus:        new THREE.TorusGeometry(0.6, 0.2, 8, 16),
    double_torus: new THREE.TorusGeometry(0.8, 0.3, 10, 20),
    tetra:        new THREE.TetrahedronGeometry(0.8),
    icosa:        new THREE.IcosahedronGeometry(0.8),
    box:          new THREE.BoxGeometry(1, 1, 1),
    cone_up:      new THREE.ConeGeometry(0.6, 1.5, 8),
    cone_down:    new THREE.ConeGeometry(0.6, 1.5, 8),
    knot:         new THREE.TorusKnotGeometry(0.5, 0.15, 32, 8),
    crystal:      new THREE.OctahedronGeometry(0.8),
};
GEOS.cone_down.rotateX(Math.PI);
GEOS.crystal.applyMatrix4(new THREE.Matrix4().makeScale(1, 2, 1));

// A bevelled hex with darker sides (BoardLook.js); the plain cylinder under ?lookoff.
const _hexGeo = Look.LOOK ? Look.bevelHex(1.6, TILE_HEIGHT) : new THREE.CylinderGeometry(1.6, 1.6, TILE_HEIGHT, 6);
if (!Look.LOOK) _hexGeo.rotateY(Math.PI / 6);
// Tiles a little bigger with the board look, easier to read from the follow
// camera. Hundred Block Dash's blocks are 5+ units apart; City Circuit's spaces
// are further apart than two of its bigger tiles (qa/boardlook.js checks).
const HBD_TILE_SCALE = Look.LOOK ? 1.15 : 1;
const CITY_TILE_SCALE = Look.LOOK ? 1.12 : 1;
// The tile's surface. With the board look a standard material: the bevel
// carries the shine the clearcoat did, for a cheaper pixel.
function _tileMat(map, emColor) {
    return Look.LOOK
        ? new THREE.MeshStandardMaterial({ map, roughness: 0.3, metalness: 0.14, emissive: emColor, emissiveIntensity: TILE_GLOW, vertexColors: true })
        : new THREE.MeshPhysicalMaterial({ map, roughness: 0.22, metalness: 0.18, clearcoat: 0.45, clearcoatRoughness: 0.2, emissive: emColor, emissiveIntensity: TILE_GLOW });
}

// Geometries and textures owned by the module and reused across every redraw.
// A tile teardown must never dispose these — only the per-tile materials it
// created. (textureCache entries are shared the same way and are only released
// by cleanup().)
const _SHARED_GEOS = new Set([...Object.values(GEOS), _hexGeo]);

// Floating icons created *by drawTiles* — bobbing gems, shop signs, HQ stars and
// space icons. Tracked separately from the permanent scenery icons built during
// init() so a redraw can tear down exactly its own meshes. Before this existed,
// drawTiles() cleared the `floatingIcons` tracking array without removing the
// meshes from the scene, so every updateSingleTile() left a full set of frozen
// duplicate icons behind and stopped the ambient scenery animating.
const _tileIcons = [];

// Register a drawTiles-owned floating icon.
function _pushTileIcon(entry) {
    _tileIcons.push(entry);
    floatingIcons.push(entry);
    return entry;
}

// Remove and release everything drawTiles() added last time round.
function _clearTileObjects() {
    tileMeshes.forEach(m => {
        boardGrp.remove(m);
        _disposeTree(m);
    });
    tileMeshes.length = 0;

    _tileIcons.forEach(entry => {
        const idx = floatingIcons.indexOf(entry);
        if (idx >= 0) floatingIcons.splice(idx, 1);
        // Group-owned icons are children of a tileMesh group already disposed above.
        if (!entry.group && entry.mesh) {
            boardGrp.remove(entry.mesh);
            _disposeTree(entry.mesh);
        }
    });
    _tileIcons.length = 0;
}

// Dispose an object's own GPU resources, skipping anything shared module-wide.
function _disposeTree(root) {
    if (!root || !root.traverse) return;
    root.traverse(n => {
        if (n.geometry && !_SHARED_GEOS.has(n.geometry)) {
            try { n.geometry.dispose(); } catch (e) {}
        }
        const mats = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
        mats.forEach(m => { try { m.dispose(); } catch (e) {} });   // .map is cached; left alone
    });
}

// ---- Position computation ----
// Arc points on a circle: count points exclusive of start/end
function _arcPts(startDeg, endDeg, count, radius) {
    const pts = [];
    for (let i = 1; i <= count; i++) {
        const t = i / (count + 1);
        const deg = startDeg + (endDeg - startDeg) * t;
        const rad = deg * Math.PI / 180;
        pts.push(new THREE.Vector3(radius * Math.cos(rad), 0, -radius * Math.sin(rad)));
    }
    return pts;
}

// Board layout is DATA now, declared by the map module and laid out here.
// This function used to write City's ring (R=32) and district arcs (R=58)
// straight into the module-level map, which meant the renderer knew one graph
// board's geometry by heart and a second one had nowhere to go.
// Exported so the layout can be built and inspected WITHOUT standing up a whole
// scene. It is a pure function of the map module's layout table, and
// qa/mapmodules.js compares its output against the geometry that used to be
// hardcoded here — which it can only do if it can run it on its own.
export function buildLayout() { buildNodePositions(); return nodePositions; }

// One point on a district's lobe. `t` runs 0 at the leaving junction to 1 at
// the arriving one, so t=0 and t=1 are the tucked-in ends and t=0.5 is the far
// point of the bow. The nodes sit strictly between the ends; the ground builder
// samples the whole span including them, which is why this takes a raw `t`
// rather than a node index.
function _lobePoint(run, t, pow) {
    const [a, b] = run.deg;
    const rad = (a + (b - a) * t) * Math.PI / 180;
    const [near, far] = run.lobe;
    const r = near + (far - near) * Math.pow(Math.sin(Math.PI * t), pow);
    return new THREE.Vector3(r * Math.cos(rad), 0, -r * Math.sin(rad));
}

/**
 * A district lobe, sampled end to end.
 *
 * The road under a district has to be the same curve the tiles sit on, or the
 * board looks like squares scattered near a road rather than a street with
 * buildings along it. The old ground was a RingGeometry that happened to be
 * wide enough to cover four quadrants of tiles; nothing tied the two together.
 * Exported so _buildCityGround draws from the same source the layout does.
 */
export function lobeSamples(run, n = 40) {
    const L = ActiveMap.layout() || {};
    const pow = L.lobePow || 1.3;
    // A district whose spaces a layout has moved: its road runs through where
    // the spaces now are, from the lobe's own ends, on the curve the map
    // editor previews (CityKit.roadCurve).
    if (run.ids.some(id => _movedSpaces.has(id))) {
        const at = v => [v.x, v.z];
        return CityKit.roadCurve([at(_lobePoint(run, 0, pow)), ...run.ids.map(id => at(getPos(id))),
                                  at(_lobePoint(run, 1, pow))], n);
    }
    const out = [];
    for (let i = 0; i <= n; i++) out.push(_lobePoint(run, i / n, pow));
    return out;
}

/** The district runs of the active map, or [] on a board that has none. */
export function districtRuns() {
    const L = ActiveMap.layout();
    return (L && L.kind === 'city_arcs' && Array.isArray(L.arcs)) ? L.arcs : [];
}

// ---- The Clover (Star Territory) ----------------------------------------
//
// A hub ring with four circular lobes hanging off it, each tangent-ish to the
// ring at its junction's angle. City's lobes are ARCS bowing off a band; these
// are whole CIRCLES the road runs all the way around, which is what makes a
// territory a detour you come back out of rather than a parallel route.
//
// The spec (§2) explains why they are circles: the first draft drew teardrops,
// and the two sides of a teardrop run 2–6 units apart at every parameter tried
// — against a 16×13 tile, the roads overlap. A circle has no such neck and its
// node spacing is uniform by construction.
function _deg(d) { return d * Math.PI / 180; }

function _onCircle(cx, cz, r, deg) {
    const a = _deg(deg);
    return new THREE.Vector3(cx + r * Math.cos(a), 0, cz - r * Math.sin(a));
}

/** Where a lobe's centre sits: straight out along its junction's angle. */
function _lobeCentre(L, jnDeg) {
    const a = _deg(jnDeg);
    return { x: L.LOBE_C * Math.cos(a), z: -L.LOBE_C * Math.sin(a) };
}

/**
 * One point on a lobe, by node index — including fractional indices, which is
 * how the ground ribbon samples the road between the tiles.
 */
export function cloverLobePoint(L, jnDeg, i) {
    const c = _lobeCentre(L, jnDeg);
    return _onCircle(c.x, c.z, L.LOBE_R, jnDeg + L.lobeStartDeg + i * L.lobeStepDeg);
}

/** The lobe runs of a clover board, or [] on any other. */
export function cloverLobes() {
    const L = ActiveMap.layout();
    return (L && L.kind === 'clover' && Array.isArray(L.lobes)) ? L.lobes : [];
}

function _buildCloverPositions(L) {
    // The hub ring: twelve nodes at a constant radius, h1 at the top.
    (L.hub.ids || []).forEach((id, i) => {
        nodePositions.set(id, _onCircle(0, 0, L.HUB_R, L.hub.startDeg + i * L.hub.stepDeg));
    });
    // The junctions sit ON the hub ring, halfway between the two hub nodes they
    // separate. Nobody ever stands on one, but the token WALKS THROUGH it on a
    // route choice, so its position has to be a real point on the road.
    for (const [id, deg] of Object.entries(L.junctions || {})) {
        nodePositions.set(id, _onCircle(0, 0, L.HUB_R, deg));
    }
    for (const lobe of (L.lobes || [])) {
        const jnDeg = L.junctions[lobe.jn];
        lobe.ids.forEach((id, i) => nodePositions.set(id, cloverLobePoint(L, jnDeg, i)));
    }
}

function buildNodePositions() {
    nodePositions.clear();
    _movedSpaces.clear();
    const L = ActiveMap.layout();
    if (L && L.kind === 'clover') { _buildCloverPositions(L); return; }
    // A board whose module says where every node stands (Tidal Isles).
    if (L && L.kind === 'points') {
        for (const [id, xz] of Object.entries(L.points || {})) nodePositions.set(id, new THREE.Vector3(xz[0], 0, xz[1]));
        return;
    }
    if (!L || L.kind !== 'city_arcs') return;
    const radius = { R: L.R, DR: L.DR };
    const pow = L.lobePow || 1.3;

    for (const [id, [rx, rz]] of Object.entries(L.junctions || {})) {
        nodePositions.set(id, new THREE.Vector3(rx * L.R, 0, rz * L.R));
    }
    // The ring is a plain arc at a constant radius — it is the one part of the
    // board that is still a circle, and it is the centre road.
    for (const run of (L.ring || [])) {
        const [startDeg, endDeg, count, radiusKey, ...ids] = run;
        const pts = _arcPts(startDeg, endDeg, count, radius[radiusKey]);
        ids.forEach((id, i) => nodePositions.set(id, pts[i]));
    }
    // The districts bow away from it. `count` is not carried in the data: the
    // id list IS the count, and two places to say the same number is two places
    // for them to disagree.
    for (const run of (L.arcs || [])) {
        const n = run.ids.length;
        run.ids.forEach((id, i) => nodePositions.set(id, _lobePoint(run, (i + 1) / (n + 1), pow)));
    }
    // Spaces a hand-made layout has moved (src/config/layouts). Only real
    // spaces: the junctions are where roads meet, not somewhere to stand.
    const moved = layoutFor(ActiveMap.id())?.spaces;
    if (moved) for (const [id, xz] of Object.entries(moved)) {
        if (!nodePositions.has(id) || ActiveMap.isJunction(id) || !Array.isArray(xz)) continue;
        nodePositions.set(id, new THREE.Vector3(xz[0], 0, xz[1]));
        _movedSpaces.add(id);
    }
}
// Which spaces stand where a layout put them rather than where the map's
// geometry would (roads through them are laid along the new positions).
const _movedSpaces = new Set();

export function getPos(nodeId) {
    if (typeof nodeId === 'number') return hbdPositions[Math.max(0, Math.min(nodeId, _hbdMax))] || new THREE.Vector3();
    return nodePositions.get(nodeId) || new THREE.Vector3(0, 0, 0);
}

// Camera reference curve — loop following ActiveMap.ordered() for smooth interpolation
let _camCurve;
let _camCurveLen;

function buildCamCurve() {
    const pts = ActiveMap.ordered().map(id => getPos(id).clone().setY(0));
    pts.push(pts[0].clone()); // close the loop
    _camCurve = new THREE.CatmullRomCurve3(pts, true);
    _camCurveLen = ActiveMap.ordered().length;
}

export function getNodeT(nodeId) {
    if (typeof nodeId === 'number') return nodeId / _hbdMax;
    const idx = ActiveMap.ordered().indexOf(nodeId);
    if (idx < 0) return 0;
    return idx / _camCurveLen;
}

// ---- HBD board ----

function buildHBDPositions() {
    // A layout may lay the path itself (the map editor's waypoints, [x, z]).
    const laid = layoutFor(ActiveMap.id())?.path;
    const waypoints = laid ? laid.map(([x, z]) => new THREE.Vector3(x, 0, z)) : [
        new THREE.Vector3(0, 0, 0),     new THREE.Vector3(0, 0, -30),
        new THREE.Vector3(40, 0, -60),  new THREE.Vector3(60, 0, -100),
        new THREE.Vector3(20, 0, -140), new THREE.Vector3(-40, 0, -160),
        new THREE.Vector3(-60, 0, -200),new THREE.Vector3(-20, 0, -240),
        new THREE.Vector3(30, 0, -280), new THREE.Vector3(40, 0, -320),
        new THREE.Vector3(0, 0, -360),  new THREE.Vector3(-40, 0, -400),
    ];
    boardCurve = new THREE.CatmullRomCurve3(waypoints);
    const len = (state.hbd || HBD_DEFAULT_CONFIG).length;
    _hbdMax = len - 1;
    const pts = boardCurve.getSpacedPoints(_hbdMax);
    hbdPositions.length = 0;
    pts.forEach(p => hbdPositions.push(p.clone()));
}

function _buildHBDPath() {
    if (Look.LOOK) {
        // A walkway with a curb, in the realm's own stone (BoardLook.js).
        boardGrp.add(Look.buildPath({ curve: boardCurve, last: _hbdMax, keyOf: i => getBiomeForSpace(i).key, baseY: HBD_PATH_Y }));
        return;
    }
    const tubeGeo = new THREE.TubeGeometry(boardCurve, 200, 1.5, 8, false);
    const tubeMat = new THREE.MeshStandardMaterial({
        color: 0x6366f1, emissive: 0x6366f1, transparent: true, opacity: 0.15, roughness: 0.8,
    });
    const mesh = new THREE.Mesh(tubeGeo, tubeMat);
    mesh.position.y = -0.5;
    boardGrp.add(mesh);
}

// ============================================================
// HUNDRED BLOCK DASH SCENE ENVIRONMENT — a themed world per realm:
// a tinted ground ribbon that follows the path, plus realm-specific
// scenery (forest / volcano / fae glade / void) lining both sides.
// ============================================================

const GROUND_Y = -1.1;
// The walkway's base: above every realm's ground strip (the last sits at
// GROUND_Y + 3 * GROUND_STEP), so they never fight for the same pixels.
const HBD_PATH_Y = GROUND_Y + 0.16;

// The smallest height two overlapping flat surfaces may sit apart. The depth
// buffer cannot order two surfaces closer than it can resolve, and what it can
// resolve shrinks with distance: they then take turns winning pixel by pixel
// and the ground shimmers as the camera moves. With the near plane _fitNear()
// keeps, 3 cm is ten times what a 24-bit buffer resolves at 150 units.
const GROUND_STEP = 0.03;

// City Circuit's ground is a stack of flat layers. They were 5-10 mm apart,
// and several different materials shared one height exactly, which is the
// flicker on the roads and pavements. One rung per layer, bottom to top; a
// layer may only overlap layers on other rungs.
const CITY_GROUND = {
    base:    -0.62,                        // the ground disc under the city
    walk:    -0.62 + GROUND_STEP,          // sidewalks: park ring, spur and avenue bands, the park
    pave:    -0.62 + GROUND_STEP * 2,      // district pavement, tinted per district
    road:    -0.62 + GROUND_STEP * 3,      // asphalt: ring road, spurs, avenues, turning pads
    surface: -0.62 + GROUND_STEP * 4,      // district slabs under the tiles; lane dashes
    seam:    -0.62 + GROUND_STEP * 5,      // seams laid on the slabs
    puddle:  -0.62 + GROUND_STEP * 6,      // Back Alley puddles
};

// Per-realm palette (ground, accent, glow) keyed by biome.key
const HBD_REALM_STYLE = {
    woods: { ground: 0x1f5c1f, ground2: 0x14431a, accent: 0x4ade80 },
    ember: { ground: 0x4a160c, ground2: 0x2c0d08, accent: 0xf97316 },
    fae:   { ground: 0x3a1448, ground2: 0x230d30, accent: 0xd946ef },
    void:  { ground: 0x0c0c22, ground2: 0x060614, accent: 0x60a5fa },
};

// Stable pseudo-random from an integer seed (no flicker frame-to-frame).
function _sr(n) { const x = Math.sin(n * 127.1 + 0.7) * 43758.5453; return x - Math.floor(x); }

// Perpendicular (in XZ) to the path at t = block / _hbdMax. The blocks are
// spaced evenly by distance along the curve (getSpacedPoints), so the
// direction is read by distance too (getTangentAt). getTangent(t) reads the
// curve's own parameter, which runs at another rate: on the bends it pointed
// up to 45 degrees off the path, which skewed the realm ground until it folded
// back over itself, and turned the camera, the tokens, the Gate and the shops
// the same amount.
function _pathNormal(t) {
    const tan = boardCurve.getTangentAt(Math.max(0.001, Math.min(t, 0.999))).setY(0).normalize();
    return new THREE.Vector3(0, 1, 0).cross(tan).normalize();
}

// The scenery a layout places for this run length, if it has any. The realms
// split the path by length (two realms on a 50-block run, four on 100), so a
// layout keeps one set of scenery per length.
function _hbdLaid(cfg) {
    const items = layoutFor(ActiveMap.id())?.runs?.[cfg.length];
    return Array.isArray(items) ? items : null;
}

function _buildHBDScene() {
    _trackClearLog.length = 0; _kerbLog.length = 0;
    _hbdGround.length = 0;
    _hbdCapCache.clear();
    for (const k in _hbdRealmY) delete _hbdRealmY[k];
    const cfg     = state.hbd || HBD_DEFAULT_CONFIG;
    const laid    = _hbdLaid(cfg);
    const realmGroups = {};   // key → list of block indices
    for (let i = 0; i <= cfg.finish; i++) {
        const key = getBiomeForSpace(i).key;
        (realmGroups[key] ||= []).push(i);
    }

    // 1) Dark base ground far under everything, and the island's rock sides.
    _buildHBDBase();
    _buildHBDSkirt(cfg.finish);

    // 2) Per-realm layers: ground ribbon, ambient motes, accent light, landmark.
    const realmOrder = Object.keys(realmGroups);
    Object.entries(realmGroups).forEach(([key, idxs], order) => {
        const ext = [idxs[0] - 1, ...idxs, idxs[idxs.length - 1] + 1].filter(i => i >= 0 && i <= cfg.finish);
        // The ground runs on past the start and past the Crown and rounds
        // off, so neither end tile sits on a ruler-straight cliff edge.
        if (ext[0] === 0) for (const o of _hbdPadSteps()) ext.unshift(-o);
        if (ext[ext.length - 1] === cfg.finish) for (const o of _hbdPadSteps()) ext.push(cfg.finish + o);
        _buildHBDRibbon(ext, key, order, cfg.finish, order > 0 ? realmOrder[order - 1] : null);
        _hbdRealmY[key] = GROUND_Y + order * GROUND_STEP;
        _buildRealmParticles(idxs, key);
        _buildRealmAccentLight(idxs, key);
        if (!laid) _buildRealmLandmark(idxs, key);
    });

    // 3) Glowing walking path on top of the ground.
    _buildHBDPath();

    // 4) Scenery lining both sides of every block: the layout's, or automatic.
    if (laid) _placeItems(laid, boardGrp, GROUND_Y, { float: _float, clear: 'path', island: true });
    else for (let i = 1; i < cfg.finish; i++) {
        const key = getBiomeForSpace(i).key;
        const t   = i / _hbdMax;
        const nrm = _pathNormal(t);
        const base = getPos(i).clone(); base.y = GROUND_Y;
        // Place decor on each side at a varied distance.
        [-1, 1].forEach(side => {
            if (_sr(i * 2 + (side > 0 ? 1 : 0)) > 0.82) return; // leave some gaps
            const dist = 9 + _sr(i * 7 + side) * 10;
            const pos  = base.clone().addScaledVector(nrm, side * dist);
            const deco = CityKit.realmDecor(key, i * 13 + side, { float: _float });
            if (deco) { deco.position.copy(pos); boardGrp.add(deco); }
        });
    }

    // 5) Dense low-cost ground scatter (grass / embers / sparkles) near the path.
    if (!laid) _buildGroundScatter(cfg);

    // 6) The Crown beacon at the finish.
    _buildCrownBeacon(getPos(cfg.finish).clone());

    // 7) The realms' wildlife and ambient motion (RealmLife.js).
    _buildRealmLife(cfg, realmGroups);
}

// ---- Realm life ----
//
// Birds, deer and rabbits in the woods, bubbling lava and embers in the Ember
// Wastes, fireflies and glowing mushrooms in the Fae Glade, drifting shards and
// a comet in the Void. Seven draw calls in all, animated on the GPU from one
// clock (see RealmLife.js); this hands it the board it has to keep clear of.
let _realmLife = null;
function _buildRealmLife(cfg, realmGroups) {
    if (_realmLife) { _realmLife.dispose(); _realmLife = null; }
    boardGrp.updateMatrixWorld(true);
    const obstacles = [], landmarks = [], pools = [];
    const box = new THREE.Box3(), c = new THREE.Vector3(), w = new THREE.Vector3();
    boardGrp.children.forEach(g => {
        const model = g.userData?.kit?.model;
        const cat = model && CityKit.MODELS[model]?.cat;
        if (!cat || cat === 'scatter') return;
        box.setFromObject(g);
        if (box.isEmpty()) return;
        box.getCenter(c);
        const r = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
        if (cat === 'landmark') landmarks.push({ key: model.replace(/^lm-/, ''), x: g.position.x, z: g.position.z, top: box.max.y, r });
        // Pieces that hover (the Void's shards, the planet) leave the ground free.
        if (box.min.y < GROUND_Y + 0.5) obstacles.push({ x: c.x, z: c.z, r });
        if (model === 'decor-ember') g.traverse(o => {
            if (!o.isMesh || o.geometry?.type !== 'CircleGeometry') return;
            o.getWorldPosition(w);
            pools.push({ x: w.x, y: w.y, z: w.z, r: o.geometry.parameters.radius * g.scale.x });
        });
    });
    _realmLife = buildRealmLife({
        realms: Object.entries(realmGroups).map(([key, idxs]) => ({ key, idxs })),
        pos: i => getPos(i),
        normal: i => _pathNormal(i / _hbdMax),
        half: (i, side) => _hbdHalf(i, side),
        groundAt: _hbdGroundAt,
        keyOf: i => getBiomeForSpace(i).key,
        last: cfg.finish,
        obstacles, landmarks, pools,
        dot: _dotTexture(),
    });
    boardGrp.add(_realmLife.group);
}
/** QA: the realms' life (qa/realms.js), or null off Hundred Block Dash. */
export function qaRealmLife() { return _realmLife; }

// Bounding box (XZ) of the whole path, with padding.
function _hbdBounds(pad = 0) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    hbdPositions.forEach(p => {
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
    });
    return { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad,
             cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, w: (maxX - minX) + pad * 2, h: (maxZ - minZ) + pad * 2 };
}

function _buildHBDBase() {
    const b = _hbdBounds(70);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.h),
        new THREE.MeshStandardMaterial({ color: 0x05060f, roughness: 1.0, metalness: 0.0 }));
    plane.rotation.x = -Math.PI / 2;
    // Well below the island, so its rock sides (_buildHBDSkirt) show and the
    // realm reads as land floating in the sky rather than a painted sheet.
    // At 0.9 under the ground it cut the sides off and caught stray shadows
    // just past the start tile.
    plane.position.set(b.cx, GROUND_Y - 18, b.cz);
    plane.receiveShadow = true;
    boardGrp.add(plane);
}

// Soft round sprite texture for particle motes (shared).
let _dotTex = null;
function _dotTexture() {
    if (_dotTex) return _dotTex;
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.7)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    _dotTex = new THREE.CanvasTexture(c);
    return _dotTex;
}

// Drifting motes filling a realm's region (pollen / embers / sparks / stars).
function _buildRealmParticles(idxs, key) {
    const st = HBD_REALM_STYLE[key] || HBD_REALM_STYLE.woods;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const c = new THREE.Vector3();
    idxs.forEach(i => { const p = getPos(i); c.add(p);
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z; });
    c.multiplyScalar(1 / idxs.length);
    const N   = Math.min(80, idxs.length * 4);
    const arr = new Float32Array(N * 3);
    const spanX = (maxX - minX) + 30, spanZ = (maxZ - minZ) + 30;
    for (let i = 0; i < N; i++) {
        arr[i * 3]     = (minX - 15 + _sr(i * 1.3 + key.length) * spanX) - c.x;
        arr[i * 3 + 1] = 1.5 + _sr(i * 2.1) * 13;
        arr[i * 3 + 2] = (minZ - 15 + _sr(i * 3.7 + key.length * 2) * spanZ) - c.z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const m = new THREE.PointsMaterial({
        color: st.accent, size: key === 'void' ? 1.0 : 0.7, map: _dotTexture(),
        transparent: true, opacity: 0.85, depthWrite: false,
        blending: THREE.AdditiveBlending, sizeAttenuation: true,
    });
    const pts = new THREE.Points(g, m);
    pts.position.copy(c);
    boardGrp.add(pts);
    floatingIcons.push({ mesh: pts, baseY: c.y, speed: 0.22, phase: _sr(key.length) * 6 });
}

function _buildRealmAccentLight(idxs, key) {
    // With the board look the realm's colour comes from the hemisphere light
    // (tinted per realm, BoardLook.js): four point lights lit every pixel of
    // the board four more times, for a glow the hemisphere gives for one.
    if (Look.LOOK) return;
    const st = HBD_REALM_STYLE[key] || HBD_REALM_STYLE.woods;
    const c = new THREE.Vector3();
    idxs.forEach(i => c.add(getPos(i))); c.multiplyScalar(1 / idxs.length);
    const inten = key === 'ember' ? 1.4 : key === 'woods' ? 0.5 : 0.95;
    const light = new THREE.PointLight(st.accent, inten, 90, 2);
    light.position.set(c.x, 11, c.z);
    boardGrp.add(light);
}

// ---- Big realm landmarks ----

function _buildRealmLandmark(idxs, key) {
    const mid = idxs[Math.floor(idxs.length / 2)];
    const nrm = _pathNormal(mid / _hbdMax);
    const side = _sr(mid) > 0.5 ? 1 : -1;
    const pos  = getPos(mid).clone().addScaledVector(nrm, side * 36); pos.y = GROUND_Y;
    const lm = CityKit.realmLandmark(key, { float: _float });
    if (lm) { lm.position.copy(pos); boardGrp.add(lm); }
}

// Scenery that bobs (the Void's planet and shards) hands its animation here.
const _float = e => floatingIcons.push(e);

// ---- Dense, cheap ground scatter ----

function _buildGroundScatter(cfg) {
    for (let i = 1; i < cfg.finish; i++) {
        const key = getBiomeForSpace(i).key;
        const t   = i / _hbdMax;
        const nrm = _pathNormal(t);
        const tan = boardCurve.getTangentAt(Math.max(0.001, Math.min(t, 0.999))).setY(0).normalize();
        const base = getPos(i).clone(); base.y = GROUND_Y;
        for (let k = 0; k < 2; k++) {
            if (_sr(i * 31 + k * 7) > 0.62) continue;     // ~40% fill per slot
            const side  = _sr(i * 9 + k) > 0.5 ? 1 : -1;
            const dist  = 4.2 + _sr(i * 11 + k) * 3.2;
            const along = (_sr(i * 13 + k) - 0.5) * 2.4;
            const pos   = base.clone().addScaledVector(nrm, side * dist).addScaledVector(tan, along);
            const prop  = CityKit.scatter(key, i * 17 + k);
            if (prop) { prop.position.copy(pos); boardGrp.add(prop); }
        }
    }
}

// THE REALM GROUND. Each realm's strip is padded one block into its
// neighbours so there is no seam, which puts two differently tinted strips
// over the same two blocks. At the same height they fought for those pixels
// and flickered as the camera moved (qa/zfight.js); each realm now sits one
// GROUND_STEP above the last.
//
// It used to be one flat colour, two vertices wide, ending in a straight cut
// right at the start tile: from the play camera a sheet of green paper with
// the first space on its edge. Now the edges wander a little (_hbdHalf), the
// ends run on past the start and the Crown and round off (_hbdRow), the
// colour drifts gently across the ground, and _buildHBDSkirt gives the land
// rock sides. The tint is the realm's own colour on average, so the realms
// look like themselves, only less flat.
const HBD_HALF = 26;          // half-width of the realm ground
const HBD_END_PAD = 4;        // blocks of ground past the start and the Crown
const HBD_COLS = Look.LOOK ? 12 : 6;   // strips across, for the colour drift
// Rows past each end, half a block apart so the rounded tip is smooth.
function _hbdPadSteps() { const o = []; for (let k = 1; k <= HBD_END_PAD * 2; k++) o.push(k / 2); return o; }

// Centre, sideways direction and end taper for row i of the ground. Rows
// before 0 or after the Crown run straight on along the path's end direction.
function _hbdRow(i, last) {
    if (i >= 0 && i <= last) return { p: getPos(i).clone(), n: _pathNormal(i / _hbdMax), taper: 1 };
    const end  = i < 0 ? 0 : last;
    const tan  = boardCurve.getTangentAt(Math.max(0.001, Math.min(end / _hbdMax, 0.999))).setY(0).normalize();
    const over = i < 0 ? -i : i - last;
    const step = getPos(0).distanceTo(getPos(1)) || 4;
    const p = getPos(end).clone().addScaledVector(tan, (i < 0 ? -1 : 1) * over * step);
    const n = new THREE.Vector3(0, 1, 0).cross(tan).normalize();
    const taper = Math.sqrt(Math.max(0, 1 - Math.pow(over / (HBD_END_PAD + 0.03), 2)));
    return { p, n, taper };
}
// Half-width on one side of row i: two slow waves, so the edge wanders rather
// than zig-zagging. side is +1 or -1.
// On the inside of a bend the ground is also kept inside the bend's radius:
// wider than that and the next row's edge lands behind this one's, so the
// ground folds back over itself (two surfaces at one height, flickering, with
// a hole beside them) and one realm's ground sweeps over its neighbour's in a
// hard-edged slab. The limit eases off with distance from the bend, so the
// inside of a tight bend is a rounded cove in the island's edge rather than a
// crack. qa/hbdaudit.js counts folds.
function _hbdHalf(i, side) {
    const h = HBD_HALF * (1 + 0.08 * Math.sin(i * 0.37 + side * 1.3) + 0.05 * Math.sin(i * 0.91 + side * 2.1));
    if (!(i >= 0 && i <= _hbdMax) || i !== Math.floor(i)) return h;
    return Math.min(h, _hbdBendCap(i, side));
}
const HBD_BEND_FILL  = 0.85;  // share of a bend's radius the inside ground may reach
const HBD_BEND_EASE  = 1.0;   // how fast the limit eases off away from the bend
const HBD_BEND_REACH = 36;    // how far along the path a bend's limit is felt
const _hbdCapCache = new Map();
function _hbdBendCap(i, side) {
    const key = i * 2 + (side > 0 ? 1 : 0);
    let c = _hbdCapCache.get(key);
    if (c !== undefined) return c;
    const step = getPos(0).distanceTo(getPos(1)) || 4;
    const K = Math.ceil(HBD_BEND_REACH / step);
    c = Infinity;
    for (let j = i - K; j <= i + K; j++) {
        const r = Math.min(_hbdInnerRadius(j - 1, side), _hbdInnerRadius(j, side));
        if (r < Infinity) c = Math.min(c, Math.hypot(HBD_BEND_FILL * r, HBD_BEND_EASE * Math.abs(i - j) * step));
    }
    _hbdCapCache.set(key, c);
    return c;
}
// Radius of the turn from block j to j + 1, if `side` is its inside; else Infinity.
function _hbdInnerRadius(j, side) {
    if (j < 0 || j + 1 > _hbdMax) return Infinity;
    const ta = boardCurve.getTangentAt(Math.max(0.001, j / _hbdMax)).setY(0).normalize();
    const tb = boardCurve.getTangentAt(Math.min(0.999, (j + 1) / _hbdMax)).setY(0).normalize();
    const turn = _pathNormal(j / _hbdMax).dot(tb.clone().sub(ta));
    if (Math.sign(turn) !== side) return Infinity;
    const ang = Math.acos(Math.min(1, ta.dot(tb)));
    return ang < 1e-4 ? Infinity : getPos(j).distanceTo(getPos(j + 1)) / ang;
}
// Gentle light-and-dark drift over the ground, from world position, so two
// realms' strips agree where they overlap.
function _hbdShade(x, z, u) {
    const wave = Math.sin(x * 0.21 + z * 0.13) * Math.sin(z * 0.17 - x * 0.09);
    return (0.88 + 0.26 * (0.5 + 0.5 * wave)) * (1 - 0.14 * u * u);
}

function _buildHBDRibbon(indices, key, order = 0, last = _hbdMax, prevKey = null) {
    const st = HBD_REALM_STYLE[key] || HBD_REALM_STYLE.woods;
    const y = GROUND_Y + order * GROUND_STEP;
    const base = new THREE.Color(st.ground);
    // A SEAM, NOT A RULER LINE. Each realm's ground starts one block early,
    // lying over the end of the realm before it, and that first row used to be
    // a straight edge in a different colour: from a slant near b49 and b73 the
    // next realm read as a hard-edged slab dropped on the island. The first
    // row now starts in the PREVIOUS realm's colour, so the change is a
    // gradient across a block, and each of its points is pulled a varying way
    // toward the next row, so the edge is ragged like a meadow running into
    // ash rather than a cut.
    const from = prevKey && indices[0] > 0 ? new THREE.Color((HBD_REALM_STYLE[prevKey] || st).ground) : null;
    const verts = [], cols = [], idx = [], uvs = [];
    const W = HBD_COLS + 1;
    const dark = new THREE.Color(st.ground2), paint = [0, 0, 0], pc = [0, 0, 0], pd = [dark.r, dark.g, dark.b];
    const rowPts = (blockI) => {
        const r = _hbdRow(blockI, last);
        const hl = _hbdHalf(blockI, 1) * r.taper, hr = _hbdHalf(blockI, -1) * r.taper;
        const pts = [];
        for (let c = 0; c <= HBD_COLS; c++) {
            const u = -1 + 2 * c / HBD_COLS;                     // -1 left .. +1 right
            const off = u < 0 ? -u * hl : -u * hr;               // +n is the left side
            pts.push([r.p.x + r.n.x * off, r.p.z + r.n.z * off, u]);
        }
        return pts;
    };
    indices.forEach((blockI, k) => {
        const pts = rowPts(blockI);
        const lead = from && k === 0 && indices.length > 1 ? rowPts(indices[1]) : null;
        for (let c = 0; c <= HBD_COLS; c++) {
            let [x, z, u] = pts[c];
            let col = base;
            if (lead) {
                // Pulled 10% to 70% of the way to the next row; the two outer
                // points stay put so the island's outline is unchanged.
                const edge = c === 0 || c === HBD_COLS;
                const pull = edge ? 0 : 0.1 + 0.6 * _sr(blockI * 53 + c * 11);
                x += (lead[c][0] - x) * pull; z += (lead[c][1] - z) * pull;
                col = from.clone().lerp(base, 0.12);
            }
            verts.push(x, y, z);
            if (Look.LOOK) {
                // Meadows, darker patches and a darker rim, painted in (BoardLook.js).
                pc[0] = col.r; pc[1] = col.g; pc[2] = col.b;
                Look.paintGround(pc, pd, x, z, u, paint);
                cols.push(paint[0], paint[1], paint[2]);
                uvs.push(x / 46, z / 46);
                continue;
            }
            const f = _hbdShade(x, z, u);
            cols.push(col.r * f, col.g * f, col.b * f);
        }
        if (k > 0) {
            const a0 = (k - 1) * W, b0 = k * W;
            for (let c = 0; c < HBD_COLS; c++) idx.push(a0 + c, a0 + c + 1, b0 + c, a0 + c + 1, b0 + c + 1, b0 + c);
        }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    if (uvs.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95, metalness: 0.0,
        emissive: st.ground2, emissiveIntensity: Look.LOOK ? 0.1 : 0.25, side: THREE.DoubleSide,
        map: Look.LOOK ? Look.groundNoise() : null });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    boardGrp.add(mesh);
    _hbdGround.push(mesh);
}
const _hbdGround = [];        // the realm ground meshes, for standing scenery on
const _hbdRealmY = {};        // each realm's ground height

// THE ISLAND'S SIDES. One rock wall all the way round the realm ground, from
// its edge down a few units and slightly inward, dark at the top and fading
// toward the void at the bottom, so the board reads as solid land floating in
// the sky. One mesh for the whole run: per-realm walls would overlap on the
// padded blocks and flicker, the same way the ground strips did.
function _buildHBDSkirt(last) {
    const rows = [];
    const pad = _hbdPadSteps();
    for (let k = pad.length - 1; k >= 0; k--) rows.push(-pad[k]);
    for (let i = 0; i <= last; i++) rows.push(i);
    for (const o of pad) rows.push(last + o);
    const top = GROUND_Y - 0.02, verts = [], cols = [], idx = [];
    const tint = (i) => {
        const key = getBiomeForSpace(Math.max(0, Math.min(i, last))).key;
        const st = HBD_REALM_STYLE[key] || HBD_REALM_STYLE.woods;
        return new THREE.Color(st.ground2);
    };
    // Per row: left-top, left-bottom, right-top, right-bottom.
    rows.forEach((i, k) => {
        const r = _hbdRow(i, last);
        const c = tint(i);
        [1, -1].forEach(side => {
            const h = _hbdHalf(i, side) * r.taper;
            const depth = 4.5 + 2.5 * (0.5 + 0.5 * Math.sin(i * 1.07 + side * 0.8));
            const inset = Math.min(h, 1.8);
            const tx = r.p.x + r.n.x * side * h, tz = r.p.z + r.n.z * side * h;
            const bx = r.p.x + r.n.x * side * (h - inset), bz = r.p.z + r.n.z * side * (h - inset);
            verts.push(tx, top, tz, bx, top - depth, bz);
            cols.push(c.r * 1.6, c.g * 1.6, c.b * 1.6, c.r * 0.35, c.g * 0.35, c.b * 0.35);
        });
        if (k > 0) {
            const a = (k - 1) * 4, b = k * 4;
            idx.push(a, a + 1, b, a + 1, b + 1, b);                  // left wall
            idx.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3);      // right wall
        }
    });
    const n = rows.length * 4;
    idx.push(0, 2, 1, 1, 2, 3);                                      // start cap
    idx.push(n - 4, n - 3, n - 2, n - 3, n - 1, n - 2);              // end cap
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    boardGrp.add(mesh);
}

const CROWN_FADE = [18, 42];
function _buildCrownBeacon(pos) {
    const grp = new THREE.Group();
    grp.position.set(pos.x, 0, pos.z);
    // Light pillar
    const pillarMat = new THREE.MeshBasicMaterial({ color: 0xfff0a0, transparent: true, opacity: 0.16,
        side: THREE.DoubleSide, depthWrite: false });
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.2, 24, 16, 1, true), pillarMat);
    pillar.position.y = 11; grp.add(pillar);
    // A BEACON FROM AFAR, NOT A WALL UP CLOSE. From the map view and from
    // most of the path the pillar is what tells you where the finish is. From
    // the last few spaces (b94 to b99) the play camera is inside or right
    // beside it, and a pale cylinder filled the whole view. So it fades with
    // the camera's distance: gone inside CROWN_FADE[0], full past [1]. The
    // ring stays, so the goal is still marked when you are standing at it.
    const at = new THREE.Vector3();
    pillar.onBeforeRender = (_r, _s, cam) => {
        pillar.getWorldPosition(at);
        const d = Math.hypot(cam.position.x - at.x, cam.position.z - at.z);
        const k = Math.max(0, Math.min(1, (d - CROWN_FADE[0]) / (CROWN_FADE[1] - CROWN_FADE[0])));
        pillarMat.opacity = 0.16 * k;
    };
    // Floating gold ring
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.0, 0.18, 10, 28),
        new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.2, metalness: 0.9, roughness: 0.2 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 3.0;
    grp.add(ring);
    floatingIcons.push({ mesh: ring, baseY: 3.0, speed: 0.7, phase: 0 });
    boardGrp.add(grp);
}

// ---- Scene init ----

// The board look's light rig (BoardLook.js): ambient and hemisphere fill,
// the sun, and the tone-mapping exposure, per map.
const HBD_LIGHTS  = { ambient: 0.2, hemi: 0.85, sun: 1.25 };
const CITY_LIGHTS = { ambient: 0.2, hemi: 0.55, sun: 1.8 };
// Dec 24 look pass: the race board read dark on a phone, so it opens up a
// little; City keeps 1.0 (its daylight is already bright).
const HBD_EXPOSURE = 1.12, CITY_EXPOSURE = 1.0;
let _hemi = null;
let _sunLight = null;   // the board's sun, for a scene that moves it (IslesScene)

export function init(container) {
    container.innerHTML = '';
    const isHBD = ActiveMap.isLinear();

    if (_realmLife) { _realmLife.dispose(); _realmLife = null; }
    if (isHBD) {
        buildHBDPositions();
        boardCurve = boardCurve; // already set
    } else {
        buildNodePositions();
    }
    _measureBoardExtent();
    resetCameraSmoothing();
    // A new match builds a new scene, so anything cached against the old one has
    // to go — the saucer's `parent` would still point at the discarded scene and
    // it would never be re-added.
    _swapUfo = null;

    scene = new THREE.Scene();
    // City fog is LINEAR, not exponential, and the difference is the whole point.
    //
    // 0.003 exponential barely touched the far skyline — the towers at the rim
    // came back as saturated as the ones you are standing next to, so the city
    // read as a flat sticker rather than as somewhere with distance in it. But
    // winding the density up to fix that fogged the middle of the board as
    // well, and the map view and the opening flyover both look at the board
    // from 170+ units out: the whole city came back as milk.
    //
    // Exponential fog cannot separate those two cases, because it starts at the
    // camera. Linear fog can: nothing inside 150 units is touched at all, which
    // covers the follow camera and everything near it, and the fade runs out to
    // 460 where the rim of the ground disc dissolves into the horizon.
    //
    // The range is deliberately wide. A first pass at 110–330 looked right from
    // the street and turned the MAP view — the shot a player uses to decide
    // which district to run — into milk, because that camera sits 200+ units up
    // and fog is measured from the camera, not from the ground. The skyline's
    // sense of distance is carried by its muted colours instead (see
    // _buildBackgroundSkyline); fog only has to supply the air between.
    //
    // HBD keeps the exponential haze its realms were tuned against.
    scene.fog = isHBD
        ? new THREE.FogExp2(0x0f380f, 0.005)
        : new THREE.Fog(0xbfe0f5, 150, 460);

    const W = Math.max(window.innerWidth  || 300, 300);
    const H = Math.max(window.innerHeight || 500, 500);
    camera = new THREE.PerspectiveCamera(_fovFor(W / H), W / H, NEAR_MIN, 1000);
    camera.position.set(0, isHBD ? 30 : 50, isHBD ? 40 : 60);
    camera.lookAt(0, 0, 0);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(W, H);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    _quality.ratio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.shadowMap.enabled = true;
    Look.setupRenderer(renderer, isHBD ? HBD_EXPOSURE : CITY_EXPOSURE);
    container.appendChild(renderer.domElement);
    _watchContext(renderer.domElement);

    // 3-light rig
    // City ambient was 1.2 — so high that every surface came back the same flat
    // value and the four districts differed only in the colour of the sky. The
    // per-district light rigs (_buildDistrictLights) supply the local colour;
    // the global fill only has to keep shadows from going black.
    // With the board look on, part of the flat ambient becomes a hemisphere
    // light (sky from above, the realm's ground from below), so a surface's
    // facing reads as shade (BoardLook.js).
    const L = Look.LOOK ? (isHBD ? HBD_LIGHTS : CITY_LIGHTS) : null;
    scene.add(new THREE.AmbientLight(isHBD ? 0x9977bb : 0xdfe6f0, L ? L.ambient : (isHBD ? 0.52 : 0.75)));
    _hemi = Look.LOOK ? Look.makeHemi(isHBD) : null;
    if (_hemi) { _hemi.intensity = L.hemi; scene.add(_hemi); }
    // A warm key and a cool rim (Dec 24 look pass): the sun is a touch golden
    // and the rim a clearer blue, so a token or a building has a warm side and
    // a cool side instead of one flat value.
    const sun = new THREE.DirectionalLight(isHBD ? 0xffe6b8 : 0xffeccc, L ? L.sun : (isHBD ? 1.05 : 1.55));
    sun.position.set(isHBD ? 20 : 60, 60, isHBD ? 30 : -30); sun.castShadow = true;
    sun.shadow.camera.left = sun.shadow.camera.bottom = isHBD ? -30 : -100;
    sun.shadow.camera.right = sun.shadow.camera.top = isHBD ? 30 : 100;
    sun.shadow.mapSize.width = sun.shadow.mapSize.height = 2048;
    // Without a bias every lit surface shadows itself in stripes ("shadow
    // acne"), which crawl as the adaptive resolution steps down. The minigame
    // stage has always set one; the board never did.
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.04;
    scene.add(sun);
    _sunLight = sun;
    // City: the shadow window follows the camera (ShadowFit.js), so the map is
    // spent on what is on screen rather than on the whole city at once. HBD
    // keeps the fixed window its realms were lit against.
    if (isHBD) ShadowFit.detach(); else ShadowFit.attach(sun);
    const rimLight = new THREE.DirectionalLight(isHBD ? 0x5a7cff : 0x8ec2ff, isHBD ? 0.5 : 0.65);
    rimLight.position.set(-25, 15, -35);
    scene.add(rimLight);

    boardGrp = new THREE.Group();
    diceGrp  = new THREE.Group();
    scene.add(boardGrp, diceGrp);

    if (!isHBD) {
        buildCamCurve();
        _buildPathTubes();
        _buildCityScene();
    }

    // THE SKY IS THE BIOME'S, FROM THE FIRST FRAME.
    //
    // `#bg-gradient` is what you actually see behind the board — the canvas is
    // rendered with `alpha: true` and has no background of its own — and it was
    // left on the SPLASH SCREEN's purple until the first turn began, because
    // nothing called updateBiomeVisuals until startPreRoll. So the map select,
    // the whole opening flyover and the city briefing — a player's first sight
    // of City Circuit — showed a bright midday city standing in a nightclub
    // void, with the scene's pale blue fog fading the far towers toward a
    // colour that was nowhere on the screen.
    updateBiomeVisuals(isHBD ? 0 : 'ring');

    Physics.init();
    drawTiles();
    // HBD scenery is built after drawTiles() because drawTiles() resets the
    // floatingIcons list — building afterwards keeps the bobbing void shards
    // and the Crown beacon ring animating.
    if (isHBD) _buildHBDScene();
    buildPlayerMeshes();
    _pruneShadowCasters(scene);
    Look.linTree(scene);
    // Tidal Isles merges its own static scenery (IslesScene.js); its animated
    // and shader parts must not be merged or have their materials swapped.
    if (_cityEnvGroup && !_isIsles() && !/[?&]noopt\b/.test(location.search)) _lastOptimise = _optimiseStatic(_cityEnvGroup);
    Settings.onChange(_applyBatterySaver);

    clock = new THREE.Clock();
    startLoop();
}

// ---- Path tube rendering ----

const _pathTubes = [];

function _buildPathTubes() {
    _pathTubes.forEach(m => boardGrp.remove(m));
    _pathTubes.length = 0;

    // One smoothed tube per ROAD, coloured by the region it belongs to. The runs
    // used to be this function's own hardcoded list of City node ids, so a
    // second graph board would have drawn City's roads on top of its own tiles.
    // They are declared on the map module now (`LAYOUT.roads`).
    //
    // Not on City Circuit. There each tube lay half sunk in the district's own
    // surface at 14% opacity, so the road showed as a pale see-through band
    // across the tiles, and at every junction two of them crossed at an angle
    // (Caleb's screenshots, Dec 18). The district strips, the ring road and the
    // spurs already draw where the roads go, solid.
    if (!_isClover()) return _buildJunctionMarkers();
    ActiveMap.roads().forEach(({ nodes, district }) => {
        const pts = nodes.map(id => getPos(id).clone().setY(-0.3));
        if (pts.length < 2) return;
        const curve = new THREE.CatmullRomCurve3(pts);
        const tint  = (DISTRICT_BIOMES[district] || DISTRICT_BIOMES.ring).pathTint;
        const geo   = new THREE.TubeGeometry(curve, pts.length * 3, 1.2, 6, false);
        // Fainter with the board look: the pale band over the asphalt washed the road out.
        const mat   = new THREE.MeshStandardMaterial({
            color: tint, emissive: tint, transparent: true, opacity: Look.LOOK ? 0.08 : 0.14, roughness: 0.9,
        });
        const mesh  = new THREE.Mesh(geo, mat);
        boardGrp.add(mesh);
        _pathTubes.push(mesh);
    });
    _buildJunctionMarkers();
}

function _buildJunctionMarkers() {
    // Junction markers — every fork this board has, not City's four. These
    // were 1.8-unit glowing gold spheres sitting on the road; from the follow
    // camera the nearest one filled the bottom of the screen as a featureless
    // blown-out blob and read as a rendering fault (RELEASE_AUDIT C-02). A fork
    // is now marked ON the road: a glowing ring with a soft disc inside it.
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
    const discMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.28, depthWrite: false });
    [...ActiveMap.junctions()].forEach(id => {
        const pos = getPos(id);
        const ring = new THREE.Mesh(new THREE.RingGeometry(1.35, 1.7, 40), ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, 0.07, pos.z);
        const disc = new THREE.Mesh(new THREE.CircleGeometry(1.35, 40), discMat);
        disc.rotation.x = -Math.PI / 2;
        disc.position.set(pos.x, 0.06, pos.z);
        boardGrp.add(ring, disc);
    });
}

// ---- Tile texture ----

function _drawRichTile(tcx, colorHex, borderHex, icon, label) {
    const W = 256, H = 256;
    const r = (colorHex >> 16) & 0xff, g = (colorHex >> 8) & 0xff, b = colorHex & 0xff;
    const lr = Math.min(255, r + 48), lg = Math.min(255, g + 48), lb = Math.min(255, b + 48);
    // Radial gradient: lighter center fading to base color
    const grad = tcx.createRadialGradient(W * 0.5, H * 0.38, 0, W * 0.5, H * 0.5, W * 0.78);
    grad.addColorStop(0, `rgb(${lr},${lg},${lb})`);
    grad.addColorStop(1, `#${colorHex.toString(16).padStart(6, '0')}`);
    tcx.fillStyle = grad; tcx.fillRect(0, 0, W, H);
    // Vignette at corners
    const vig = tcx.createRadialGradient(W/2, H/2, W * 0.28, W/2, H/2, W * 0.84);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,0.42)');
    tcx.fillStyle = vig; tcx.fillRect(0, 0, W, H);
    // Top specular highlight
    const topG = tcx.createLinearGradient(0, 0, 0, 58);
    topG.addColorStop(0, 'rgba(255,255,255,0.14)'); topG.addColorStop(1, 'rgba(255,255,255,0)');
    tcx.fillStyle = topG; tcx.fillRect(0, 0, W, 58);
    // Outer border
    tcx.strokeStyle = '#' + borderHex.toString(16).padStart(6, '0');
    tcx.lineWidth = 11; tcx.strokeRect(6, 6, 244, 244);
    // Inner white highlight border
    tcx.strokeStyle = 'rgba(255,255,255,0.22)'; tcx.lineWidth = 2; tcx.strokeRect(14, 14, 228, 228);
    // Icon with drop shadow
    tcx.save();
    tcx.textAlign = 'center'; tcx.textBaseline = 'middle';
    tcx.shadowColor = 'rgba(0,0,0,0.88)'; tcx.shadowBlur = 18; tcx.shadowOffsetY = 5; tcx.shadowOffsetX = 2;
    tcx.font = '90px serif'; tcx.fillText(icon, W / 2, 95);
    tcx.restore();
    // Label with drop shadow
    tcx.save();
    tcx.textAlign = 'center'; tcx.textBaseline = 'middle';
    tcx.fillStyle = '#fff';
    tcx.shadowColor = 'rgba(0,0,0,0.95)'; tcx.shadowBlur = 10; tcx.shadowOffsetY = 3;
    tcx.font = 'bold 27px "Bebas Neue",sans-serif';
    const words = label.split(' ');
    if (words.length > 1) { tcx.fillText(words[0], W/2, 168); tcx.fillText(words.slice(1).join(' '), W/2, 200); }
    else tcx.fillText(label, W / 2, 186);
    tcx.restore();
}

function _getCachedTileTexture(spc, bInfo, overrideLabel, b) {
    const label = overrideLabel || spc.n;
    const key   = `rich2_${spc.e}_${bInfo.floorEdge}_${spc.ic}_${label}_${b?.owner ?? ''}`;
    if (textureCache[key]) return textureCache[key];
    const tcx = document.createElement('canvas').getContext('2d');
    tcx.canvas.width = tcx.canvas.height = 256;
    _drawRichTile(tcx, spc.e, bInfo.floorEdge, spc.ic, label);
    const tex = new THREE.CanvasTexture(tcx.canvas);
    textureCache[key] = tex;
    return tex;
}

// ---- Draw tiles ----

export function drawTiles() {
    _clearTileObjects();

    if (Array.isArray(state.board)) {
        // ---- HBD: integer-indexed array ----
        const _gatePos = (state.hbd || HBD_DEFAULT_CONFIG).gatePos;
        state.board.forEach((b, i) => {
            const isGate = (i === _gatePos);
            const spc    = SPACE_META[b.type] || SPACE_META.coin;
            const bInfo  = getBiomeForSpace(i);
            const label  = b.type === 'player_trap' ? 'TOLL' : (isGate && state.gateOpen ? 'OPEN' : null);
            const key    = `rich2_hbd_${spc.e}_${bInfo.floorEdge}_${spc.ic}_${label}_${b.owner ?? ''}`;
            if (!textureCache[key]) {
                const tcx = document.createElement('canvas').getContext('2d');
                tcx.canvas.width = tcx.canvas.height = 256;
                _drawRichTile(tcx, spc.e, bInfo.floorEdge, spc.ic, label || spc.n);
                textureCache[key] = new THREE.CanvasTexture(tcx.canvas);
            }
            let emColor = isGate ? (state.gateOpen ? 0x22c55e : 0xb45309) : spc.e;
            if (b.type === 'player_trap') emColor = state.players[b.owner]?.color ?? 0xf97316;
            const baseMat  = _tileMat(textureCache[key], emColor);
            const baseMesh = new THREE.Mesh(_hexGeo, baseMat);
            baseMesh.receiveShadow = true; baseMesh.castShadow = true;
            const pos = getPos(i).clone();
            baseMesh.position.copy(pos);
            baseMesh.scale.set(HBD_TILE_SCALE, 1, HBD_TILE_SCALE);
            if (i < _hbdMax) baseMesh.lookAt(getPos(i + 1).clone().setY(0));
            baseMesh.userData = { idx: i };
            tileMeshes.push(baseMesh);
            boardGrp.add(baseMesh);
            if (isGate) _buildHBDGateMesh(i, pos);
            else if (b.type === 'shop') _buildHBDShopMesh(i, pos);
            else if (spc.geo && GEOS[spc.geo]) _buildFloatingIcon(pos, spc, b);
        });
        _buildTileShadows();
        return;
    }

    // ---- City Circuit: string-keyed object ----
    Object.entries(state.board).forEach(([nodeId, b]) => {
        if (ActiveMap.isJunction(nodeId)) return;
        const graphNode = ActiveMap.graph()[nodeId];
        const isGate    = b.type === 'gate';
        const spc       = SPACE_META[b.type] || SPACE_META.coin;
        const bInfo     = DISTRICT_BIOMES[graphNode?.district || 'ring'];
        const label     = b.type === 'player_trap' ? 'TOLL' : (isGate && state.gateOpen ? 'OPEN' : null);
        const tex       = _getCachedTileTexture(spc, bInfo, label, b);

        let emColor = spc.e;
        if (isGate) emColor = state.gateOpen ? 0x22c55e : 0xb45309;
        if (b.type === 'player_trap') emColor = state.players[b.owner]?.color ?? 0xf97316;
        if (b.type === 'hq') emColor = 0xa37810;
        // A LIT OFFICE MEANS THE STAR IS HERE. The Offices are identical
        // furniture and only one of them matters at a time, so the empty three
        // are deliberately dull and the live one burns — it is the cheapest
        // version of "its location is never hidden" and it works from the
        // flyover, where no HUD is on screen.
        if (b.type === 'plinth') emColor = Stars.isLiveOffice(nodeId) ? 0xb45309 : 0x33302a;

        const baseMat  = _tileMat(tex, emColor);
        const baseMesh = new THREE.Mesh(_hexGeo, baseMat);
        baseMesh.receiveShadow = true; baseMesh.castShadow = true;
        const pos = _tileAt(nodeId);
        baseMesh.position.copy(pos);
        baseMesh.scale.set(CITY_TILE_SCALE, 1, CITY_TILE_SCALE);
        // Orient tile to face next node
        const nextId = ActiveMap.nextNode(nodeId);
        if (nextId) baseMesh.lookAt(getPos(nextId).clone().setY(0));
        baseMesh.userData = { nodeId };
        tileMeshes.push(baseMesh);
        boardGrp.add(baseMesh);

        if (isGate) _buildGateMesh(nodeId, pos);
        else if (b.type === 'plinth') _buildPlinthMesh(nodeId, pos, graphNode?.district);
        else if (b.type === 'shop') _buildShopMesh(nodeId, pos, graphNode?.district);
        else if (b.type === 'hq') _buildHQMesh(nodeId, pos, graphNode?.district);
        else if (spc.geo && GEOS[spc.geo]) _buildFloatingIcon(pos, spc, b);
    });
    if (scene) _pruneShadowCasters(boardGrp);
    _buildTileShadows();
}

// A tile's own colour glowing through it. Less of it with the board look, so
// the bevel and the light read and the icon keeps its contrast.
const TILE_GLOW = Look.LOOK ? 0.45 : 0.55;

// A soft contact shadow under every tile, all of them one draw call
// (BoardLook.js). The tiles never move, so it is built once per board.
let _tileShadowMesh = null;
function _buildTileShadows() {
    if (!Look.LOOK || !boardGrp || (_tileShadowMesh && _tileShadowMesh.parent === boardGrp)) return;
    const pts = [];
    if (Array.isArray(state.board)) {
        // On the walkway, under the floating tile.
        const y = HBD_PATH_Y + Look.PATH_TOP + 0.025;
        state.board.forEach((_, i) => { const p = getPos(i); pts.push([p.x, y, p.z]); });
        _tileShadowMesh = Look.tileShadows(pts, 3.2 * HBD_TILE_SCALE * 1.5);
    } else {
        const y = CITY_GROUND.puddle + 0.04;
        Object.keys(state.board).forEach(id => { if (ActiveMap.isJunction(id)) return; const p = getPos(id); pts.push([p.x, y + _nodeY(id), p.z]); });
        _tileShadowMesh = Look.tileShadows(pts, 3.2 * CITY_TILE_SCALE * 1.6);
    }
    boardGrp.add(_tileShadowMesh);
}

/** QA (qa/boardlook.js): the board look as it stands. */
export function qaBoardLook() {
    if (!renderer) return null;
    return { look: Look.LOOK, encoding: renderer.outputEncoding, toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure,
             hemi: !!(_hemi && _hemi.parent), tileRadius: 1.6 * (ActiveMap.isLinear() ? HBD_TILE_SCALE : CITY_TILE_SCALE),
             pointLights: (() => { let n = 0; scene && scene.traverse(o => { if (o.isPointLight) n++; }); return n; })(),
             tileShadows: _tileShadowMesh && _tileShadowMesh.parent ? _tileShadowMesh.count : 0,
             tiles: tileMeshes.filter(m => m.isMesh && m.geometry === _hexGeo).length,
             tokens: Look.tokenShadowReport(state.players), shadowMap: renderer.shadowMap.enabled };
}

export function updateSingleTile() { drawTiles(); }
export function getTileMeshes()    { return tileMeshes; }

// ---- HBD-specific tile decorations ----

function _buildHBDGateMesh(idx, pos) {
    const gateOpen  = state.gateOpen;
    const gateColor = gateOpen ? 0x4ade80 : 0xfbbf24;
    const gateEmit  = gateOpen ? 0x22c55e : 0xb45309;
    const gateMat   = new THREE.MeshPhysicalMaterial({ color: gateColor, emissive: gateEmit, emissiveIntensity: 1.2, metalness: 0.95, roughness: 0.05 });
    const gateGrp   = new THREE.Group();
    gateGrp.position.copy(pos);
    const t = Math.max(0.001, Math.min(idx / _hbdMax, 0.999));
    const tangent = boardCurve.getTangentAt(t).normalize();
    gateGrp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
    const pillarGeo = new THREE.BoxGeometry(0.55, 7, 0.55);
    [-2.2, 2.2].forEach(x => {
        const p = new THREE.Mesh(pillarGeo, gateMat); p.position.set(x, 3.5, 0); p.castShadow = true; gateGrp.add(p);
    });
    const cross = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.6, 0.55), gateMat); cross.position.set(0, 7.2, 0); cross.castShadow = true; gateGrp.add(cross);
    const barMat = new THREE.MeshPhysicalMaterial({ color: gateOpen ? 0x86efac : 0xfcd34d, emissive: gateEmit, emissiveIntensity: 0.6, metalness: 0.8, roughness: 0.15, transparent: gateOpen, opacity: gateOpen ? 0.35 : 1.0 });
    const barGeo = new THREE.BoxGeometry(0.22, 4.2, 0.22);
    for (let b = -2; b <= 2; b++) { const bar = new THREE.Mesh(barGeo, barMat); bar.position.set(b * 0.88, 3.1, 0); gateGrp.add(bar); }
    const gemMat = new THREE.MeshPhysicalMaterial({ color: gateOpen ? 0xffffff : 0xfef08a, emissive: gateOpen ? 0x4ade80 : 0xfbbf24, emissiveIntensity: 2.0, transparent: true, opacity: 0.9 });
    [-2.2, 2.2].forEach(x => {
        const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.45), gemMat);
        gem.position.set(x, 7.6, 0);
        gateGrp.add(gem);
        _pushTileIcon({ mesh: gem, baseY: 7.6, speed: 1.1, phase: x > 0 ? Math.PI : 0, group: gateGrp });
    });
    boardGrp.add(gateGrp); tileMeshes.push(gateGrp);
}

// A market stall, shared by every board's shop spaces; the caller adds the sign.
// `seed` varies the fruit from one stall to the next. The model is one CityKit
// mesh (src/engine/StallKit.js): one draw call where the old one was 29.
function _addMarketStall(shopGrp, awningColor, seed) {
    shopGrp.add(marketStall(awningColor, seed));
}

function _buildHBDShopMesh(idx, pos) {
    const shopGrp = new THREE.Group();
    const t = Math.max(0.001, Math.min(idx / _hbdMax, 0.999));
    const tangent = boardCurve.getTangentAt(t).normalize();
    const right   = new THREE.Vector3(0, 1, 0).cross(tangent).normalize();
    shopGrp.position.copy(pos).addScaledVector(right, SHOP_STALL_OFF); shopGrp.position.y = 0;
    shopGrp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
    _addMarketStall(shopGrp, 0xa855f7, idx);
    const signMat = new THREE.MeshPhysicalMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.5 });
    // The gold sign is a board on the tall back posts, above the awning, tipped
    // back so it faces both the road and the play camera looking down. (It
    // used to stand across the stall at the awning's height and cut through
    // the stripes; stood upright, the steep play camera saw only its edge.)
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.65, 1.9), signMat);
    sign.position.set(0.5, 3.0, 0); sign.rotation.z = -0.8; shopGrp.add(sign);
    shopGrp.userData = { idx, type: '_shop' };
    boardGrp.add(shopGrp); tileMeshes.push(shopGrp);
}

function _buildGateMesh(nodeId, pos) {
    const gateOpen = state.gateOpen;
    const gateColor = gateOpen ? 0x4ade80 : 0xfbbf24;
    const gateEmit  = gateOpen ? 0x22c55e : 0xb45309;
    const gateMat   = new THREE.MeshPhysicalMaterial({ color: gateColor, emissive: gateEmit, emissiveIntensity: 1.2, metalness: 0.95, roughness: 0.05 });
    const gateGrp   = new THREE.Group();
    gateGrp.position.copy(pos);

    const nextId  = ActiveMap.graph()[nodeId]?.next?.[0];
    const nextPos = nextId ? getPos(nextId) : pos.clone().add(new THREE.Vector3(1, 0, 0));
    const tangent = new THREE.Vector3().subVectors(nextPos, pos).normalize();
    gateGrp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);

    const pillarGeo = new THREE.BoxGeometry(0.55, 7, 0.55);
    [-2.2, 2.2].forEach(x => {
        const p = new THREE.Mesh(pillarGeo, gateMat); p.position.set(x, 3.5, 0); p.castShadow = true; gateGrp.add(p);
    });
    const cross = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.6, 0.55), gateMat); cross.position.set(0, 7.2, 0); cross.castShadow = true; gateGrp.add(cross);
    const arch  = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.28, 8, 20, Math.PI), gateMat); arch.position.set(0, 7.2, 0); arch.rotation.z = Math.PI; arch.castShadow = true; gateGrp.add(arch);

    const barMat = new THREE.MeshPhysicalMaterial({ color: gateOpen ? 0x86efac : 0xfcd34d, emissive: gateEmit, emissiveIntensity: 0.6, metalness: 0.8, roughness: 0.15, transparent: gateOpen, opacity: gateOpen ? 0.35 : 1.0 });
    const barGeo = new THREE.BoxGeometry(0.22, 4.2, 0.22);
    for (let b = -2; b <= 2; b++) { const bar = new THREE.Mesh(barGeo, barMat); bar.position.set(b * 0.88, 3.1, 0); gateGrp.add(bar); }

    const gemMat = new THREE.MeshPhysicalMaterial({ color: gateOpen ? 0xffffff : 0xfef08a, emissive: gateOpen ? 0x4ade80 : 0xfbbf24, emissiveIntensity: 2.0, transparent: true, opacity: 0.9 });
    [-2.2, 2.2].forEach(x => {
        const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.45), gemMat);
        gem.position.set(x, 7.6, 0);
        gateGrp.add(gem);
        _pushTileIcon({ mesh: gem, baseY: 7.6, speed: 1.1, phase: x > 0 ? Math.PI : 0, group: gateGrp });
    });
    gateGrp.userData = { nodeId, type: '_gate' };
    boardGrp.add(gateGrp); tileMeshes.push(gateGrp);
}

/**
 * A TERRITORY OFFICE — the plinth, its case, and the Star if it is here.
 *
 * Deliberately NOT a variant of the HQ mesh. An HQ is a building that pays you
 * for walking past it and looks the same every lap; a plinth is a pedestal that
 * is either holding the only thing worth points on this board or standing
 * empty, and those two states have to be tellable apart across a whole board.
 * So: stone base and a glass case always, and the Star only when it is here.
 */
function _buildPlinthMesh(nodeId, pos, district) {
    const grp = new THREE.Group();
    grp.position.copy(pos); grp.position.y = 0;
    const live = Stars.isLiveOffice(nodeId);

    const stone = new THREE.MeshStandardMaterial({ color: 0xbdae92, roughness: 0.82 });
    const step  = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.6, PLINTH_STEP_HEIGHT, 12), stone);
    step.position.y = PLINTH_STEP_Y; step.receiveShadow = true; grp.add(step);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.25, 2.4, 12), stone);
    column.position.y = 1.6; column.castShadow = true; grp.add(column);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.1, 0.35, 12), stone);
    cap.position.y = 2.95; grp.add(cap);

    // The case. Glass either way — an empty case is what tells you the Star has
    // been and gone rather than that there was never one here.
    const glass = new THREE.Mesh(
        new THREE.CylinderGeometry(1.05, 1.05, 2.2, 12, 1, true),
        new THREE.MeshPhysicalMaterial({
            color: live ? 0xfff0c2 : 0xaab2bd, transparent: true,
            opacity: live ? 0.24 : 0.13, roughness: 0.05, metalness: 0.2,
            side: THREE.DoubleSide, depthWrite: false }));
    glass.position.y = 4.2; grp.add(glass);
    const brass = new THREE.MeshStandardMaterial({
        color: live ? 0xd6a441 : 0x6b6558, roughness: 0.35, metalness: 0.8 });
    [3.1, 5.3].forEach(y => {
        const hoop = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.07, 6, 16), brass);
        hoop.rotation.x = Math.PI / 2; hoop.position.y = y; grp.add(hoop);
    });

    if (live) {
        const star = _mkSheriffStar(1.0);
        star.position.y = 4.2;
        grp.add(star);
        _pushTileIcon({ mesh: star, baseY: 4.2, speed: 1.0, phase: 0, group: grp });
        // A shaft up out of the case, so the live Office is findable from the
        // far side of the board without opening the map.
        const shaft = new THREE.Mesh(
            new THREE.CylinderGeometry(1.0, 0.5, 11, 14, 1, true),
            new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.1,
                side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
        shaft.position.y = 9.5; grp.add(shaft);
    }

    grp.userData = { nodeId, type: '_plinth' };
    boardGrp.add(grp); tileMeshes.push(grp);
}

/**
 * A five-pointed sheriff's star, built as a proper star rather than as two
 * crossed boxes — this is the object the board is named after and the one thing
 * every set piece on it moves, so it is worth ten vertices of its own.
 */
export function _mkSheriffStar(scale = 1) {
    const shape = new THREE.Shape();
    const R = 1.15 * scale, r = 0.48 * scale;
    for (let i = 0; i < 10; i++) {
        const rad = (i % 2 ? r : R);
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
        if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.16 * scale, bevelEnabled: true,
        bevelThickness: 0.05 * scale, bevelSize: 0.06 * scale, bevelSegments: 2 });
    geo.center();
    const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({
        color: 0xfde68a, emissive: 0xf59e0b, emissiveIntensity: 1.5,
        metalness: 0.85, roughness: 0.18, clearcoat: 0.6 }));
    mesh.castShadow = true;
    // The balls on the points — the detail that makes it a SHERIFF'S star and
    // not a gold star sticker.
    const ballMat = new THREE.MeshPhysicalMaterial({
        color: 0xfff3c4, emissive: 0xfbbf24, emissiveIntensity: 1.2, metalness: 0.9, roughness: 0.1 });
    for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + i * 2 * Math.PI / 5;
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.13 * scale, 8, 6), ballMat);
        b.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
        mesh.add(b);
    }
    return mesh;
}

// How far a shop space's stall stands to the right of its space. At 3.2 the
// awning's road edge was 2.3 from the centre, over the hex's rim and the seats
// round it; at 3.5 it stands clear of the tile and of a token on it.
const SHOP_STALL_OFF = 3.5;
// The stall's centre and reach, for the scenery to keep out of (SceneryClear).
function _shopStallSpot(nodeId) {
    const pos = getPos(nodeId), nextId = ActiveMap.graph()[nodeId]?.next?.[0];
    const t = nextId ? new THREE.Vector3().subVectors(getPos(nextId), pos).setY(0).normalize() : new THREE.Vector3(1, 0, 0);
    // right = up x tangent
    return { x: pos.x + t.z * SHOP_STALL_OFF, z: pos.z - t.x * SHOP_STALL_OFF, r: 2.0 };
}

function _buildShopMesh(nodeId, pos, district) {
    const shopGrp = new THREE.Group();
    const nextId  = ActiveMap.graph()[nodeId]?.next?.[0];
    const nextPos = nextId ? getPos(nextId) : pos.clone().add(new THREE.Vector3(1, 0, 0));
    const tangent = new THREE.Vector3().subVectors(nextPos, pos).normalize();
    const right   = new THREE.Vector3(0, 1, 0).cross(tangent).normalize();
    shopGrp.position.copy(pos).addScaledVector(right, SHOP_STALL_OFF); shopGrp.position.y = 0;
    shopGrp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);

    const colors = { fin: 0x3b82f6, ba: 0xef4444, shop: 0xec4899, ind: 0xeab308, ring: 0xa855f7,
                     hub: 0xb45309, rail: 0x60a5fa, mine: 0xf97316, ranch: 0x84cc16, bad: 0xfbbf24 };
    const awningColor = colors[district] || 0xa855f7;

    // The same market stall as Hundred Block Dash's, in the district's colour.
    // It used to be a counter on four legs across the road's line with a flat
    // slab above, which read as a pink table from the play camera.
    _addMarketStall(shopGrp, awningColor, [...String(nodeId)].reduce((h, c) => h + c.charCodeAt(0), 0));
    const signMat = new THREE.MeshPhysicalMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.8, metalness: 0.9, roughness: 0.05 });
    const sign = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.1, 12), signMat); sign.position.set(0.1, 3.7, 0); sign.rotation.x = Math.PI / 2; shopGrp.add(sign);
    _pushTileIcon({ mesh: sign, baseY: 3.7, speed: 1.6, phase: Math.random() * Math.PI * 2, group: shopGrp });
    shopGrp.userData = { nodeId, type: '_shop' };
    boardGrp.add(shopGrp); tileMeshes.push(shopGrp);
}

function _buildHQMesh(nodeId, pos, district) {
    const hqGrp = new THREE.Group();
    hqGrp.position.copy(pos); hqGrp.position.y = 0;
    const colors = { fin: 0x3b82f6, ba: 0xef4444, shop: 0xec4899, ind: 0xeab308 };
    const col    = colors[district] || 0xfbbf24;
    const mat    = new THREE.MeshPhysicalMaterial({ color: col, emissive: col, emissiveIntensity: 1.0, metalness: 0.8, roughness: 0.1 });
    // Crown pillars
    [[-1.5,0,0],[1.5,0,0],[0,0,-1.5],[0,0,1.5]].forEach(([x,,z]) => {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 4, 8), mat); p.position.set(x, 2, z); hqGrp.add(p);
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1.8, 12, 8, 0, Math.PI*2, 0, Math.PI/2), mat); dome.position.set(0, 4, 0); hqGrp.add(dome);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.6), new THREE.MeshPhysicalMaterial({ color: 0xfbbf24, emissive: 0xfbbf24, emissiveIntensity: 3.0 }));
    star.position.set(0, 5.8, 0);
    hqGrp.add(star);
    _pushTileIcon({ mesh: star, baseY: 5.8, speed: 1.2, phase: Math.random() * Math.PI * 2, group: hqGrp });
    hqGrp.userData = { nodeId, type: '_hq' };
    boardGrp.add(hqGrp); tileMeshes.push(hqGrp);
}

function _buildFloatingIcon(pos, spc, b) {
    let iconCol = 0xffffff;
    if (b.type === 'player_trap') iconCol = state.players[b.owner]?.color ?? 0xffffff;
    const iconMat  = new THREE.MeshPhysicalMaterial({ color: iconCol, emissive: spc.c, emissiveIntensity: 0.8, metalness: 0.8, roughness: 0.2 });
    const iconMesh = new THREE.Mesh(GEOS[spc.geo], iconMat);
    iconMesh.position.copy(pos); iconMesh.position.y += 2.0;
    iconMesh.castShadow = true;
    boardGrp.add(iconMesh);
    // spot + half: the loop lifts the icon clear of anyone standing here (IconClear.js).
    const g = GEOS[spc.geo];
    if (!g.boundingBox) g.computeBoundingBox();
    _pushTileIcon({ mesh: iconMesh, baseY: 2.0, speed: 1.4 + Math.random() * 0.6, phase: Math.random() * Math.PI * 2,
                    spot: { x: pos.x, z: pos.z }, half: (g.boundingBox.max.y - g.boundingBox.min.y) / 2, lift: 0 });
}

// Character meshes live in claw-core/engine/CharacterModels.js (shared with CLAWGames).

// Where a seat's token stands is TokenRest.js. Kept as an export for callers
// that still ask the renderer.
export function seatOffset(seatId, unit) { return _seatOffset(seatId, state.players.length, unit); }

function _surfaceAt(node) {
    if (typeof node === 'number') {
        return node === (state.hbd || HBD_DEFAULT_CONFIG).gatePos ? 'gate' : 'tile';
    }
    const t = state.board && !Array.isArray(state.board) && state.board[node]?.type;
    return t === 'plinth' ? 'plinth' : t === 'gate' ? 'gate' : 'tile';
}

// The road direction at a node, flat. City Circuit looks down the road the
// token will take (`faceToward`, or the node's own next), skipping a fork.
function _roadDir(node, faceToward) {
    if (typeof node === 'number') {
        if (!boardCurve) return new THREE.Vector3(0, 0, -1);
        const t = Math.max(0.001, Math.min(node / _hbdMax, 0.999));
        return boardCurve.getTangentAt(t).setY(0).normalize();
    }
    let nextId = faceToward || ActiveMap.nextNode(node);
    if (nextId && ActiveMap.isJunction(nextId)) nextId = ActiveMap.nextNode(nextId);
    const f = nextId ? new THREE.Vector3().subVectors(getPos(nextId), getPos(node)).setY(0) : new THREE.Vector3();
    return f.lengthSq() > 1e-6 ? f.normalize() : new THREE.Vector3(0, 0, -1);
}

// Where `player`'s token stands on `node`: its own seat on that space, on top
// of the surface. Every placement goes through here.
export function tokenRestPos(player, node, faceToward) {
    const fwd = _roadDir(node, faceToward);
    const pos = restPoint(getPos(node), fwd, player.id, state.players.length, _surfaceAt(node));
    pos.y += _nodeY(node);
    return { pos, fwd };
}

// A space's height off the board's plane. Zero everywhere but Tidal Isles,
// where the sandbar spaces sit low enough for the tide to cover them.
function _nodeY(node) { return typeof node === 'string' && _isIsles() ? IslesScene.nodeY(node) : 0; }
function _tileAt(node) { return getPos(node).clone().setY(_nodeY(node)); }

// Snap a token to its seat on a space (its current one by default).
export function placeToken(player, node = player?.pos) {
    if (!player?.mesh || node === undefined || node === null) return;
    player.mesh.position.copy(tokenRestPos(player, node).pos);
}

function buildPlayerMeshes() {
    state.players.forEach(p => {
        p.mesh = createCharacterMesh(p.charType, p.color);
        const node = ActiveMap.isLinear() ? (typeof p.pos === 'number' ? p.pos : 0) : (p.pos || 'r1');
        placeToken(p, node);
        scene.add(p.mesh);
    });
    NameTags.build(scene, state.players);
}

// ---- Ally markers on map ----

// An ally waiting on the board used to be an anonymous gold octahedron. Deciding
// whether to detour for it — and whether to spend a minigame on it — depends
// entirely on WHICH ally it is: the Bodyguard soaks two hits, the Cabbie
// teleports you, the Banker pays interest. The marker is now the ally's own
// character model, standing on the tile under a floating gold ring so it still
// reads as something to go and get.
export function placeAllyMarker(nodeId, allyType) {
    removeAllyMarker();
    const ally = ALLIES[allyType];
    if (!ally || !nodeId) return;

    const grp = new THREE.Group();
    const tile = getPos(nodeId).clone().setY(0);
    grp.position.copy(tile);

    // The buddy stands BESIDE the tile, not on it. Standing on it meant the
    // model sat in the same place a player token lands, so on arrival the two
    // occupied one square and the buddy read as scenery rather than as somebody
    // waiting by the road. Offset outward, away from the middle of the board,
    // which is the open side on a ring map.
    const side = _outwardDir(tile);
    const model = createCharacterMesh(allyType, 0xfbbf24);
    model.scale.setScalar(0.85);
    model.position.copy(side).multiplyScalar(BUDDY_STAND_OFF);
    // Face the road they are waiting beside.
    model.rotation.y = Math.atan2(-side.x, -side.z);
    grp.add(model);

    // A halo above the head: the "there is something here" signal the octahedron
    // used to carry on its own.
    const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.09, 8, 20),
        new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.6 }));
    ring.position.copy(model.position).setY(2.5);
    ring.rotation.x = Math.PI / 2;
    grp.add(ring);

    // The BUDDY SPACE itself. The tile the buddy is standing next to is marked
    // for as long as they are there: a bright ring on the tile, a soft fill, and
    // a link from the tile to the figure so it is unambiguous WHICH space the
    // buddy belongs to.
    const padMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24, transparent: true, opacity: 0.3,
        side: THREE.DoubleSide, depthWrite: false });
    const pad = new THREE.Mesh(new THREE.CircleGeometry(1.9, 24), padMat);
    pad.rotation.x = -Math.PI / 2; pad.position.y = TILE_TOP + 0.01; pad.renderOrder = 2;
    grp.add(pad);

    const rim = new THREE.Mesh(
        new THREE.RingGeometry(1.9, 2.25, 28),
        new THREE.MeshBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.85,
                                      side: THREE.DoubleSide, depthWrite: false }));
    rim.rotation.x = -Math.PI / 2; rim.position.y = TILE_TOP + 0.015; rim.renderOrder = 3;
    grp.add(rim);

    // A short walkway from the marked tile to the figure standing off it.
    const link = new THREE.Mesh(
        new THREE.PlaneGeometry(0.5, BUDDY_STAND_OFF),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.22,
                                      side: THREE.DoubleSide, depthWrite: false }));
    link.rotation.x = -Math.PI / 2;
    link.rotation.z = -Math.atan2(side.z, side.x) + Math.PI / 2;
    link.position.copy(side).multiplyScalar(BUDDY_STAND_OFF / 2).setY(TILE_TOP + 0.012);
    link.renderOrder = 2;
    grp.add(link);

    // A pillar of light and the buddy's icon over the space, so the buddy can
    // be found from anywhere on the board (BuddyBeacon.js).
    BuddyBeacon.attach(grp, allyType, TILE_TOP);

    scene.add(grp);
    allyMarkers.set('current', grp);
    // Bob the ring, not the whole group — a hovering character reads as a ghost.
    floatingIcons.push({ mesh: ring, group: grp, baseY: 2.5, speed: 2.0, phase: 0 });
    // Pulse the tile marking so a BUDDY SPACE reads as live rather than painted.
    _buddyPulse = { pad: padMat, rim: rim.material, t: 0 };
}

// How far off the tile the figure stands. Far enough to read as "beside the
// road" and not far enough to look like it belongs to the next tile along.
const BUDDY_STAND_OFF = 2.6;
let _buddyPulse = null;

export function removeAllyMarker() {
    const m = allyMarkers.get('current');
    if (!m) return;
    // The old order deleted the map entry FIRST and then looked the mesh up
    // again to find its floatingIcons row — which by then returned undefined, so
    // the row was never removed. Every ally spawn leaked one animated entry
    // pointing at a mesh no longer in the scene. Drop the row first.
    for (let i = floatingIcons.length - 1; i >= 0; i--) {
        const f = floatingIcons[i];
        if (f.group === m || f.mesh === m) floatingIcons.splice(i, 1);
    }
    BuddyBeacon.detach();          // shared geometry: out before the dispose
    scene.remove(m);
    _disposeTree(m);
    allyMarkers.delete('current');
    _buddyPulse = null;
}

// ---- Character portraits -------------------------------------------------
//
// The character picker was nine emoji. An emoji says nothing about what the
// piece you will spend a whole match looking at actually is — the Vendor's chef
// hat, the Banker's top hat and briefcase, the Bunny's ears are all invisible
// until the board loads. These are the real meshes, rendered offscreen once.
//
// A throwaway WebGL context is created, used and released inside this call, so
// it never competes with the board renderer (which does not exist yet at char
// select) and cannot leak a context if the player backs out.
export function renderCharacterPortraits(types, colorCode, size = 176) {
    const out = {};
    if (typeof THREE === 'undefined' || !types || !types.length) return out;
    let gl = null;
    try {
        gl = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        gl.setSize(size, size, false);
        gl.setClearColor(0x000000, 0);

        const s = new THREE.Scene();
        s.add(new THREE.AmbientLight(0xffffff, 0.95));
        const key = new THREE.DirectionalLight(0xffffff, 1.2); key.position.set(2.5, 4, 3.5); s.add(key);
        const rim = new THREE.DirectionalLight(0xbcd8ff, 0.55); rim.position.set(-3, 2, -2); s.add(rim);
        const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 60);

        types.forEach(t => {
            const grp = createCharacterMesh(t, colorCode);
            s.add(grp);
            // Frame from the bounding SPHERE, not a fixed multiple of height —
            // a fixed pull-back crops the tall ones (the bunny loses its ears,
            // the cabbie half its cap) and leaves the squat ones tiny.
            const sph = new THREE.Box3().setFromObject(grp).getBoundingSphere(new THREE.Sphere());
            const dist = (sph.radius * 1.12) / Math.sin((cam.fov * Math.PI / 180) / 2);
            cam.position.set(sph.center.x + dist * 0.20, sph.center.y + dist * 0.13, sph.center.z + dist);
            cam.lookAt(sph.center);
            gl.render(s, cam);
            out[t] = gl.domElement.toDataURL('image/png');
            s.remove(grp);
            _disposeTree(grp);
        });
    } catch (e) {
        console.warn('[Renderer] character portraits unavailable:', e);
    } finally {
        // Browsers cap live WebGL contexts hard; forcing the loss frees this one
        // immediately rather than whenever GC gets round to it.
        if (gl) {
            try { gl.forceContextLoss(); } catch (e) {}
            try { gl.dispose(); } catch (e) {}
        }
    }
    return out;
}

// ---- Ally follower meshes ----

export function attachAllyMesh(player, allySlotIdx, allyType) {
    const ally = ALLIES[allyType];
    if (!ally) return null;
    const allyColor = 0xffd700;
    const mesh = createCharacterMesh(allyType, allyColor);
    mesh.scale.setScalar(0.55);
    const pos = player.mesh.position.clone();
    pos.x += (allySlotIdx === 0 ? -1.8 : 1.8);
    mesh.position.copy(pos);
    scene.add(mesh);
    return mesh;
}

export function detachAllyMesh(mesh, onDone) {
    if (!mesh) { if (onDone) onDone(); return; }
    const start = mesh.position.clone();
    activeAnims.push({
        obj: { t: 0 }, start: { t: 0 }, to: { t: 1 }, dur: 0.8,
        onUpdate: (p) => {
            mesh.position.y = start.y + p * 5;
            mesh.material && (mesh.material.opacity = 1 - p);
        },
        onComplete: () => { scene.remove(mesh); if (onDone) onDone(); },
    });
}

export function updateAllyPositions(player) {
    if (!player.mesh) return;
    const pPos = player.mesh.position;
    const prevPos = getPos(player.prevPos || player.pos);
    const fwd = new THREE.Vector3().subVectors(pPos, prevPos).normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(fwd).normalize();
    if (right.lengthSq() < 0.001) right.set(1, 0, 0);

    player.allies.forEach((ally, i) => {
        if (!ally.mesh) return;
        const side  = i === 0 ? -1 : 1;
        const target = pPos.clone()
            .addScaledVector(fwd, -1.5)
            .addScaledVector(right, side * 1.8);
        ally.mesh.position.lerp(target, 0.12);
        ally.mesh.position.y = pPos.y;   // on the same surface as the player
    });
}

// ---- Biome visuals ----

export function updateBiomeVisuals(districtOrIdx) {
    // Tidal Isles' sky is the time of day, not the district (IslesScene.js).
    if (scene && _isIsles()) { IslesScene.applySky(); return; }
    // The sky, fog and horizon come from the zone's theme tokens
    // (src/config/ThemeTokens.js), the same object the --theme-* CSS
    // variables are set from; layout looks are already applied there.
    let tk;
    if (typeof districtOrIdx === 'number') {
        const b = getBiomeForSpace(districtOrIdx);
        tk = ThemeTokens.tokensOf(b, b.key);
        if (scene && scene.fog) scene.fog.color.set(tk.fog);
        Look.tintHemi(_hemi, b.key);
    } else {
        const key = districtOrIdx || 'ring';
        tk = ThemeTokens.theme(key, ActiveMap.id());   // unknown keys fall back to the Ring Road
        if (scene && scene.fog) scene.fog.color.set(tk.fog);
        Look.tintHemi(_hemi, 'city', tk.fog);
    }
    // Three stops, not two. The bottom one is the biome's FOG colour, which is
    // by definition what distance fades to — so the horizon the board's rim
    // dissolves into is the same colour as the sky directly above it, and the
    // board stops reading as a disc cut out and pasted on. With two stops the
    // fog faded towers toward a colour the sky never reached.
    document.getElementById('bg-gradient').style.background =
        `linear-gradient(to bottom, ${tk.skyTop} 0%, ${tk.skyBottom} 58%, ${tk.fog} 100%)`;
    // The starfield behind the sky was invisible for the same reason the sky
    // was, and now that it is not, it has to know what time of day it is: sixty
    // white dots over the Ring Road's midday blue is not a starfield, it is
    // dust on the lens. It comes out with the light.
    const bgc = document.getElementById('bg-canvas');
    if (bgc) bgc.style.opacity = _skyStars(tk.skyTop).toFixed(2);
}

// How much starfield a sky can carry, from the luminance of its top colour.
// Full at the Back Alley's near-black, nothing by the time it is daylight.
function _skyStars(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length !== 6) return 0;
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), bl = parseInt(h.slice(4, 6), 16);
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255;
    return Math.max(0, Math.min(1, 1 - lum / 0.42));
}

// ---- Player hop animation ----

// `opts.faceToward` overrides where the token turns to look on arrival, and
// `opts.dur` overrides the hop length. Both exist for the junction walk: a
// token stepping onto the fork is heading down whichever road was chosen, not
// down `next[0]`, and the fork-to-district leg covers 26 units where an
// ordinary hop covers about 10 — at a fixed 0.35 s that read as a teleport.
export function animatePlayerHop(player, targetNodeId, onComplete, opts = {}) {
    // Facing is eased over the start of the hop rather than snapped: lookAt()
    // turned the token to its new heading in one frame, a visible twitch at
    // every corner. Capture where it faces now, let the code below aim it as
    // before, then hand the turn to the animation.
    const faceFrom = player.mesh.quaternion.clone();
    const { pos: dest, fwd } = tokenRestPos(player, targetNodeId, opts.faceToward);
    player.mesh.lookAt(dest.clone().add(fwd));
    player.prevPos = player.pos;
    // Keep the token's ground speed roughly constant. Every hop used to take
    // 0.35 s regardless of distance, so the long fork-to-district leg travelled
    // three times faster than a normal step and read as a jump cut.
    let dur = opts.dur;
    if (dur === undefined) {
        const d = player.mesh.position.distanceTo(dest);
        dur = Math.max(0.28, Math.min(0.9, 0.28 + (d - 10) * 0.022));
    }
    const faceTo = player.mesh.quaternion.clone();
    player.mesh.quaternion.copy(faceFrom);
    const turns = faceFrom.angleTo(faceTo) > 1e-3;
    activeAnims.push({
        obj: player.mesh.position, start: player.mesh.position.clone(), to: dest,
        dur, isHop: true, hopH: opts.hopH, onComplete,
        onUpdate: turns ? p => {
            const k = Math.min(1, p / HOP_TURN);
            player.mesh.quaternion.slerpQuaternions(faceFrom, faceTo, k * k * (3 - 2 * k));
        } : null,
    });
}

// The share of a hop spent turning to the new heading.
const HOP_TURN = 0.45;

// How far along the ground a hop is at progress p. It was an ease-out cubic,
// which leaves at three times the hop's average speed and arrives at a dead
// stop, so a six-space move was six surges, and the follow camera, chasing
// the token, surged with it. Half linear, half smoothstep leaves and arrives
// at half the average speed: consecutive hops meet at the same speed and a
// move reads as a steady run of hops. The height arc is unchanged.
function _hopEase(p) {
    return p * 0.5 + p * p * (3 - 2 * p) * 0.5;
}

// ============================================================
// SWAP SPACE — the abduction
// ============================================================
//
// A Swap used to be instantaneous: two `mesh.position.copy()` calls and a
// toast. Both tokens simply appeared somewhere else, which is the single most
// dramatic thing that can happen on the board delivered as a rendering glitch.
//
// It is now a set piece the camera actually watches. The shape is a round trip:
//
//   1. a saucer drops out of the sky over whoever landed on the tile
//   2. it beams them up — they rise into the light and vanish
//   3. it flies to the opponent, the camera travelling with it
//   4. it sets the first player down there
//   5. it beams the opponent up
//   6. it flies back, again with the camera
//   7. it sets them down on the tile the first player came from
//
// The camera rides the saucer rather than either player, because the saucer is
// the thing that is moving. cameraState is parked on 'CINEMATIC', which the
// render loop deliberately does not drive — this function owns the camera for
// its duration and hands it back at the end.

// Seven legs, ~5.9 s all told. It is a set piece and it should feel like one,
// but it also fires on a tile you can land on more than once in a match, so it
// is paced to be watched twice rather than admired once.
const SWAP = {
    DESCEND: 0.70,   // saucer drops out of the sky
    BEAM:    0.65,   // player rises into the light
    TRAVEL:  1.15,   // saucer crosses the board
    DROP:    0.55,   // player is set down
    LIFT:    0.45,   // saucer pulls back up at the end
};

function _buildUfo() {
    const g = new THREE.Group();
    // Bright and only lightly metallic: there is no environment map in this
    // scene, so a shiny metal saucer renders as a black disc.
    const hull = new THREE.Mesh(
        new THREE.SphereGeometry(2.6, 22, 12),
        new THREE.MeshStandardMaterial({ color: 0x8f9ab5, metalness: 0.5, roughness: 0.35,
                                         emissive: 0x141a2a, emissiveIntensity: 0.5 }));
    hull.scale.set(1, 0.26, 1);
    g.add(hull);
    const dome = new THREE.Mesh(
        new THREE.SphereGeometry(1.15, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshPhysicalMaterial({ color: 0x7ee7ff, transparent: true, opacity: 0.55,
                                         emissive: 0x1a6b7d, emissiveIntensity: 0.7, roughness: 0.1 }));
    dome.position.y = 0.35;
    g.add(dome);
    // Running lights around the rim.
    const lampGeo = new THREE.SphereGeometry(0.2, 8, 6);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0x9df7ff });
    const lamps = [];
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const l = new THREE.Mesh(lampGeo, lampMat.clone());
        l.position.set(Math.cos(a) * 2.35, -0.15, Math.sin(a) * 2.35);
        g.add(l); lamps.push(l);
    }
    // The tractor beam: a cone from the saucer to the ground, scaled in and out.
    // Apex at the ship, base on the ground, and wider than the hull so it is
    // not hidden inside the saucer's own silhouette from every angle.
    const beam = new THREE.Mesh(
        new THREE.ConeGeometry(3.4, 1, 24, 1, true),
        new THREE.MeshBasicMaterial({ color: 0x8ef0ff, transparent: true, opacity: 0.0,
                                      side: THREE.DoubleSide, depthWrite: false,
                                      blending: THREE.AdditiveBlending }));
    beam.position.y = -0.5;
    g.add(beam);
    g.userData.beam  = beam;
    g.userData.lamps = lamps;
    return g;
}

let _swapUfo = null;

export function playSwapCinematic(playerA, playerB, onDone) {
    const done = () => { try { onDone && onDone(); } catch (e) { console.error(e); } };
    if (!scene || !camera || !playerA?.mesh || !playerB?.mesh) { done(); return; }

    const aStart = playerA.mesh.position.clone().setY(0);
    const bStart = playerB.mesh.position.clone().setY(0);
    // Where each lands. The rules have already swapped p.pos, so each token's
    // own seat on its new space; setting them down on the other's old spot at
    // y 0 left both sunk into their tiles.
    const aLand = tokenRestPos(playerA, playerA.pos).pos;
    const bLand = tokenRestPos(playerB, playerB.pos).pos;
    // Standing on the same tile: there is nothing to watch, so don't.
    if (aStart.distanceTo(bStart) < 0.8) { done(); return; }

    // Reduce Motion: no saucer and no travelling camera. Both tokens fade out
    // where they stand, trade places and fade back in, with the camera still
    // (RELEASE_AUDIT A-01).
    if (_reduceMotion()) {
        const ms = [playerA.mesh, playerB.mesh];
        const grow = (v) => ms.forEach(m => m.scale.setScalar(Math.max(0.02, v)));
        sfx('swap');
        activeAnims.push({ obj: { v: 0 }, start: { v: 0 }, to: { v: 1 }, dur: 0.3,
            onUpdate: (pr) => grow(1 - pr),
            onComplete: () => {
                playerA.mesh.position.copy(aLand);
                playerB.mesh.position.copy(bLand);
                activeAnims.push({ obj: { v: 0 }, start: { v: 0 }, to: { v: 1 }, dur: 0.3,
                    onUpdate: (pr) => grow(pr),
                    onComplete: () => { grow(1); endSwapCinematic(); done(); } });
            } });
        return;
    }

    const HOVER = 9;
    const ufo = _swapUfo || (_swapUfo = _buildUfo());
    if (!ufo.parent) scene.add(ufo);
    ufo.visible = true;
    ufo.position.copy(aStart).setY(HOVER + 26);      // drops in from above
    const beam = ufo.userData.beam;
    const setBeam = (v) => {
        beam.material.opacity = 0.26 * v;   // additive over a daylit city: less is more
        // x/z only — scale.y is the beam's reach and is set by stretchBeam().
        beam.scale.x = beam.scale.z = 0.45 + v * 0.75;
    };
    setBeam(0);

    state.cameraState = 'CINEMATIC';

    // Ride alongside the saucer, aimed at the ground beneath it. Two things had
    // to be got right here:
    //
    //   * Looking DOWN at the saucer hides the beam inside the hull's own
    //     silhouette and hides whoever is being lifted. The shot is side-on.
    //   * A fixed world-space offset (`+z`) puts the camera inside a building
    //     on whichever part of the board happens to have one there. The offset
    //     is instead perpendicular to the saucer's flight path, on the side
    //     facing the middle of the board — which on a ring map is the open
    //     plaza, and on a linear one is the inside of the curve.
    const travel = bStart.clone().sub(aStart).setY(0).normalize();
    const side   = new THREE.Vector3(0, 1, 0).cross(travel).normalize();
    const centre = new THREE.Vector3(_panBounds.cx, 0, _panBounds.cz);
    if (side.dot(centre.clone().sub(aStart).setY(0)) < 0) side.negate();
    const shot = (at, ease = 1) => {
        if (state.cameraState !== 'CINEMATIC') return;   // handed back early: stop steering (see _flyoverOwns)
        const want = at.clone().addScaledVector(side, 21);
        want.y = at.y + 5.5;
        camera.position.lerp(want, ease);
        camera.lookAt(at.x, at.y - 6.5, at.z);
    };
    // Height of the beam cone so it always reaches the ground.
    const stretchBeam = () => { beam.scale.y = Math.max(0.1, ufo.position.y); beam.position.y = -ufo.position.y / 2; };

    // Reduce Motion: the same seven legs at under a third of the length.
    const k = _reduceMotion() ? 0.3 : 1;
    const step = (o, from, to, dur, onUpdate, then) => {
        activeAnims.push({
            obj: o, start: from, to, dur: dur * k,
            onUpdate: (t) => { onUpdate && onUpdate(t); },
            onComplete: then,
        });
    };

    // Carried token: hidden inside the saucer between legs.
    const carry = (mesh, visible) => { mesh.visible = visible; };

    const t = { v: 0 };

    // 1 — descend over A
    step(ufo.position, ufo.position.clone(), aStart.clone().setY(HOVER), SWAP.DESCEND,
        () => { stretchBeam(); shot(ufo.position, 0.22); }, () => {
        sfx('swap');
        // 2 — beam A up
        const aFrom = playerA.mesh.position.clone();
        step(t, { v: 0 }, { v: 1 }, SWAP.BEAM, (pr) => {
            setBeam(Math.sin(pr * Math.PI) * 1.0 + 0.25);
            stretchBeam();
            playerA.mesh.position.set(aFrom.x, aFrom.y + pr * (HOVER - 1.2), aFrom.z);
            playerA.mesh.rotation.y += 0.22;
            playerA.mesh.scale.setScalar(Math.max(0.02, 1 - pr));
            shot(ufo.position, 0.18);
        }, () => {
            carry(playerA.mesh, false);
            playerA.mesh.scale.setScalar(1);
            setBeam(0);
            // 3 — fly to B, camera along for the ride
            step(ufo.position, ufo.position.clone(), bStart.clone().setY(HOVER), SWAP.TRAVEL,
                () => { stretchBeam(); shot(ufo.position, 0.14); }, () => {
                // 4 — set A down where B was standing
                carry(playerA.mesh, true);
                playerA.mesh.position.set(aLand.x, HOVER - 1.2, aLand.z);
                playerA.mesh.scale.setScalar(0.02);
                step(t, { v: 0 }, { v: 1 }, SWAP.DROP, (pr) => {
                    setBeam(Math.sin(pr * Math.PI));
                    stretchBeam();
                    playerA.mesh.position.y = aLand.y + (HOVER - 1.2 - aLand.y) * (1 - pr);
                    playerA.mesh.scale.setScalar(Math.max(0.02, pr));
                    shot(ufo.position, 0.18);
                }, () => {
                    playerA.mesh.position.copy(aLand);
                    playerA.mesh.scale.setScalar(1);
                    sfx('swap');
                    // 5 — beam B up
                    const bFrom = playerB.mesh.position.clone();
                    step(t, { v: 0 }, { v: 1 }, SWAP.BEAM, (pr) => {
                        setBeam(Math.sin(pr * Math.PI) * 1.0 + 0.25);
                        stretchBeam();
                        playerB.mesh.position.set(bFrom.x, bFrom.y + pr * (HOVER - 1.2), bFrom.z);
                        playerB.mesh.rotation.y += 0.22;
                        playerB.mesh.scale.setScalar(Math.max(0.02, 1 - pr));
                        shot(ufo.position, 0.18);
                    }, () => {
                        carry(playerB.mesh, false);
                        playerB.mesh.scale.setScalar(1);
                        setBeam(0);
                        // 6 — fly back
                        step(ufo.position, ufo.position.clone(), aStart.clone().setY(HOVER), SWAP.TRAVEL,
                            () => { stretchBeam(); shot(ufo.position, 0.14); }, () => {
                            // 7 — set B down where A came from
                            carry(playerB.mesh, true);
                            playerB.mesh.position.set(bLand.x, HOVER - 1.2, bLand.z);
                            playerB.mesh.scale.setScalar(0.02);
                            step(t, { v: 0 }, { v: 1 }, SWAP.DROP, (pr) => {
                                setBeam(Math.sin(pr * Math.PI));
                                stretchBeam();
                                playerB.mesh.position.y = bLand.y + (HOVER - 1.2 - bLand.y) * (1 - pr);
                                playerB.mesh.scale.setScalar(Math.max(0.02, pr));
                                shot(ufo.position, 0.18);
                            }, () => {
                                playerB.mesh.position.copy(bLand);
                                playerB.mesh.scale.setScalar(1);
                                setBeam(0);
                                // 8 — the saucer leaves
                                step(ufo.position, ufo.position.clone(),
                                     ufo.position.clone().setY(HOVER + 30), SWAP.LIFT,
                                    () => { stretchBeam(); shot(ufo.position, 0.10); }, () => {
                                    ufo.visible = false;
                                    endSwapCinematic();
                                    done();
                                });
                            });
                        });
                    });
                });
            });
        });
    });
}

// Put everything back the way a cinematic found it. Called on completion and,
// defensively, by anything that interrupts one — a half-finished abduction must
// never leave a token invisible or scaled to nothing.
export function endSwapCinematic() {
    if (_swapUfo) {
        _swapUfo.visible = false;
        if (_swapUfo.userData.beam) _swapUfo.userData.beam.material.opacity = 0;
    }
    state.players.forEach(p => {
        if (!p.mesh) return;
        p.mesh.visible = true;
        p.mesh.scale.setScalar(1);
        placeToken(p);
    });
    // The saucer finishes over the square the mover LEFT, which can be the far
    // side of the board from where the mover now stands. The follow camera
    // carries the view there in its lifted transit rather than cutting to it.
    easeBackToFollow();
}

// ============================================================
// CAMERA WATCHDOG — the last line, when everything else has failed
// ============================================================
// 'CINEMATIC' is a mode the render loop does not drive, on purpose: whatever
// set piece took the camera owns it, and hands it back when it finishes. That
// is a contract, and a contract has a way of not being kept — a continuation
// that never fires, an animation interrupted by a force-end, a client
// replaying a set piece whose exit path belonged to somebody else. When it is
// broken the symptom is total: the camera stops moving for the rest of the
// match and the board looks frozen even though the game is fine.
//
// The longest set piece in the game is the Swap, at ~5.9 s. Anything still
// holding the camera at three times that is not holding it, it has dropped it.
//
// Nothing should ever reach this. It is here because something did, and
// because "the scene forgot to hand back" is invisible until somebody is
// staring at a dead screen wondering whether the game crashed.
const CINEMATIC_MAX_S = 18;
let _cinematicHeld = 0;

function _cameraWatchdog(dt) {
    if (state.cameraState !== 'CINEMATIC') { _cinematicHeld = 0; return; }
    _cinematicHeld += dt;
    if (_cinematicHeld < CINEMATIC_MAX_S) return;
    console.warn(`[renderer] camera held on CINEMATIC for ${_cinematicHeld.toFixed(1)}s — taking it back`);
    _cinematicHeld = 0;
    state.cameraState = 'FOLLOW';
    resetCameraSmoothing();
    snapCameraToActive();
}

// Hand the camera back after any set piece that parked it on 'CINEMATIC'.
// Snapping rather than easing: the shot could be anywhere on the board, and
// easing back across it is a long drift with nothing happening in it.
export function endCinematic() {
    if (state.cameraState !== 'CINEMATIC') return;
    state.cameraState = 'FOLLOW';
    resetCameraSmoothing();
    snapCameraToActive();
}

// Hand the camera back WITHOUT a cut, for a set piece that ends while play is
// still going on around the token (the HQ crane mid-walk, the Star's comet, a
// landing's set piece under its card). The follow camera picks up from wherever
// the shot left it: an ordinary ease when it is close, its lifted transit when
// it is far (CAM_CUT). Caleb, Dec 21: "the game should never have random cuts
// to new areas, it should all flow together."
export function easeBackToFollow(onArrive) {
    if (state.cameraState !== 'CINEMATIC') { if (onArrive) onArrive(); return; }
    glideToFollow(onArrive);
}

// Take the camera from wherever it is to the follow shot in one eased move:
// position and aim travel together (the follow lerp moves them at different
// rates, and on a slow phone a crane coming down swung the aim 30 units off
// the token on the way). Lifted over the city when it is far (CAM_CUT), flat
// when it is near. The transit re-aims at the token every frame, so the token
// may already be moving. `onArrive` runs once the camera is there (or after
// 2.5 s at the most, so nothing can wait on a glide that was cut short).
// `keepHeading`: the heading was just set on purpose (aimAlongRoad at a fork).
export function glideToFollow(onArrive, { keepHeading = false } = {}) {
    if (!camera) { if (onArrive) onArrive(); return; }
    _arrived();                     // a glide still under way hands over its wait
    state.cameraState = 'FOLLOW';
    _catchUp = 0;
    if (!keepHeading) _camFwdInit = false;
    const p = _followed();
    let far = false;
    if (p && p.mesh) {
        const raw = keepHeading ? null : _rawHeading(p);
        if (raw) { _camFwd.copy(raw); _camFwdInit = true; }
        const { pos } = _followPose(p);
        far = !isNaN(pos.x) && camera.position.distanceTo(pos) > CAM_CUT;
    }
    const rm = _reduceMotion();
    _camTransit = { t: 0, dur: rm ? (far ? 0.22 : 0.3) : (far ? 0.6 : 0.7), lift: rm || !far ? 0 : 12,
                    fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone() };
    if (onArrive) {
        let called = false;
        const once = () => { if (called) return; called = true; clearTimeout(timer); onArrive(); };
        const timer = setTimeout(once, 2500);
        _camTransit.onArrive = once;
    }
}
// Run (once) whatever is waiting on the current transit.
function _arrived() {
    const cb = _camTransit && _camTransit.onArrive;
    if (_camTransit) _camTransit.onArrive = null;
    if (cb) cb();
}

// Who the follow camera follows. Normally the player whose turn it is; the
// tide washing ANOTHER player back off a sandbar at the start of a round points
// it at them for their drag, then hands it back (Fx 'forcedTravel' with
// follow). Null is the active player.
let _followSeat = null;
export function setFollowSeat(seat) {
    _followSeat = (typeof seat === 'number' && state.players[seat]) ? seat : null;
    _catchUp = 0;
}
export function followSeat() { return _followSeat; }
function _followed() { return state.players[_followSeat != null ? _followSeat : state.activePlayer]; }

// Total run time, so the caller can size its beat from the animation rather
// than guessing a number that then drifts out of sync with it.
export function swapCinematicMs() {
    if (_reduceMotion()) return 600;          // the cross-fade: 0.3 s out, 0.3 s in
    return Math.round((SWAP.DESCEND + SWAP.BEAM * 2 + SWAP.TRAVEL * 2 + SWAP.DROP * 2 + SWAP.LIFT) * 1000);
}

// ---- Flyover (game start) ----

// Reduce Motion reaches the camera, not just CSS (RELEASE_AUDIT A-01): the
// opening flyover is cut to a moment, and long camera travels become short
// moves without the lift.
function _reduceMotion() { try { return !!Settings.get('reduceMotion'); } catch (e) { return false; } }

// The opening map tour (MapTour.js) registers how to end it while it plays, so
// everything that skips the opening — a tap, the probes — skips the tour too.
let _introHook = null;
export function setIntroHook(fn) { _introHook = fn || null; }

/** Jump the opening flyover to its last frame. A tap during it calls this. */
export function skipFlyover() {
    if (_introHook) return _introHook();
    const a = activeAnims.find(x => x.isFlyover);
    if (a) a.t = a.dur;
    return !!a;
}

// A flyover writes the camera every frame for its whole length, but play can
// take the camera back before it ends (a continue tapped during the sweep, a
// set piece). It then kept writing, and it and the follow camera took turns
// setting the camera one frame each: a 30-90 unit jump every few frames until
// the sweep ran out (qa/boardmotion.js). A flyover now owns the camera only
// while cameraState is still the mode it started in.
function _flyoverOwns(mode) { return state.cameraState === mode; }

export function startFlyover(onComplete) {
    const mode = state.cameraState;
    if (ActiveMap.isLinear()) {
        // Linear flyover: sweep along boardCurve
        const flyObj = { p: 0 };
        activeAnims.push({
            obj: flyObj, start: { p: 0 }, to: { p: 1.0 }, dur: (_reduceMotion() ? 0.35 : SCENE.FLYOVER_HBD / 1000), isFlyover: true,
            onUpdate: () => {
                if (!_flyoverOwns(mode)) return;
                const safeT   = Math.max(0.001, Math.min(flyObj.p, 0.999));
                const pt      = boardCurve.getPoint(safeT);
                const tangent = boardCurve.getTangent(safeT).normalize();
                if (pt && !isNaN(pt.x)) {
                    camera.position.copy(pt).add(new THREE.Vector3(0, 65, 0));
                    camera.lookAt(pt.clone().add(tangent.clone().multiplyScalar(40)).setY(0));
                }
            },
            onComplete,
        });
    } else {
        // City Circuit: circular flyover
        // It ends high enough to look over the civic halls round the lawn:
        // at 28 up and 55 out its last frame, which stays on screen through
        // the city briefing, sat behind the hall nearest the lens.
        const flyObj = { angle: 0, height: 90, dist: 110 };
        activeAnims.push({
            obj: flyObj, start: { angle: 0, height: 90, dist: 110 }, to: { angle: Math.PI * 1.5, height: 40, dist: 58 },
            dur: (_reduceMotion() ? 0.35 : SCENE.FLYOVER_CITY / 1000), isFlyover: true,
            onUpdate: () => {
                if (!_flyoverOwns(mode)) return;
                camera.position.set(
                    Math.cos(flyObj.angle) * flyObj.dist,
                    flyObj.height,
                    Math.sin(flyObj.angle) * flyObj.dist
                );
                camera.lookAt(0, 0, 0);
            },
            onComplete,
        });
    }
}

// Where the opening flyover's first frame puts the camera. startFlyover's
// two sweeps start exactly here.
function _placeFlyoverStart() {
    if (ActiveMap.isLinear()) {
        if (!boardCurve) return;
        const pt = boardCurve.getPoint(0.001);
        const tangent = boardCurve.getTangent(0.001).normalize();
        camera.position.copy(pt).add(new THREE.Vector3(0, 65, 0));
        camera.lookAt(pt.clone().add(tangent.multiplyScalar(40)).setY(0));
    } else {
        camera.position.set(110, 90, 0);
        camera.lookAt(0, 0, 0);
    }
}

// Extra seconds, on top of its own 1.5 s, before the adaptive resolution may
// judge a new board's frame rate.
const WARM_GRACE = 1.0;

/**
 * Warm a freshly built board before anyone sees it: compile every material's
 * shader and upload every texture now, put the camera on the first frame of
 * the opening shot (unless `keepCamera`), and let two frames draw. Then
 * `onReady`.
 *
 * Without this the GPU did that work lazily, the first time the flyover's
 * camera saw each thing: the stutter at the start of every match, and things
 * popping in as the sweep reached them. Those slow first frames also tripped
 * the adaptive resolution, which never steps back up, so a match could stay
 * soft for its whole length on a phone that runs it fine.
 */
export function warmUp(onReady, { keepCamera = false } = {}) {
    let called = false;
    const done = () => {
        if (called) return; called = true;
        _quality.ema = 1 / 60; _quality.since = -WARM_GRACE;
        _lastFrameTs = 0;
        if (onReady) onReady();
    };
    if (!renderer || !scene || !camera) { done(); return; }
    try {
        if (!keepCamera) _placeFlyoverStart();
        renderer.compile(scene, camera);
        if (renderer.initTexture) {
            const seen = new Set();
            scene.traverse(o => {
                const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
                mats.forEach(m => {
                    for (const k in m) {
                        const t = m[k];
                        if (t && t.isTexture && !seen.has(t)) { seen.add(t); renderer.initTexture(t); }
                    }
                });
            });
        }
    } catch (e) { console.warn('[Renderer] warm-up skipped:', e); }
    // Two drawn frames, so the first frame anyone sees is not the first frame
    // the GPU draws. A hidden tab never draws: don't wait on it forever.
    let frames = 0;
    const tick = () => { if (++frames >= 2) done(); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    setTimeout(done, 1500);
}

// ---- Post-minigame flyover (HBD: sweep from near end back to rearmost player) ----

export function startPostMinigameFlyover(onComplete) {
    if (!ActiveMap.isLinear() || !boardCurve) {
        // City has no reverse sweep, so hand the camera straight back — but put
        // it where it belongs first. Returning it in FOLLOW while it is still
        // parked at whatever the minigame left behind meant a long swooping
        // drift across the city on every single minigame result.
        if (onComplete) { snapCameraToActive(); onComplete(); }
        return;
    }
    const rearPos = Math.min(...state.players
        .filter(p => typeof p.pos === 'number')
        .map(p => p.pos));
    const rearT = Math.max(0.001, Math.min(rearPos / _hbdMax, 0.999));
    const flyObj = { p: 0.985 };
    const mode = state.cameraState;
    activeAnims.push({
        obj: flyObj, start: { p: 0.985 }, to: { p: rearT }, dur: 3.5,
        onUpdate: () => {
            if (!_flyoverOwns(mode)) return;
            const safeT   = Math.max(0.001, Math.min(flyObj.p, 0.999));
            const pt      = boardCurve.getPoint(safeT);
            const tangent = boardCurve.getTangent(safeT).normalize();
            if (pt && !isNaN(pt.x)) {
                camera.position.copy(pt).add(new THREE.Vector3(0, 55, 0));
                // Look backward (direction of travel during this reverse sweep)
                camera.lookAt(pt.clone().addScaledVector(tangent, -40).setY(0));
            }
        },
        // Hands the camera back only if nobody has taken it in the meantime:
        // forcing FOLLOW over a set piece's CINEMATIC broke that shot.
        onComplete: () => { if (_flyoverOwns(mode) && onComplete) onComplete(); },
    });
}

// ============================================================
// CAMERA
// ============================================================
//
// Every camera lerp in here used to be a fixed per-frame fraction — position at
// 0.055, rotation at 0.07, map at 0.10. A per-frame fraction makes the camera's
// speed a function of the display's refresh rate: on the 120 Hz phones this is
// actually played on it converged twice as fast as it did in testing, and on a
// dropped frame it lurched. _damp() restates the same numbers as a half-life the
// frame rate cannot change, so the feel is identical at 30, 60 and 144 Hz.
function _damp(perFrameAt60, dt) {
    return 1 - Math.pow(1 - perFrameAt60, Math.min(dt, 0.1) * 60);
}

// City Circuit framing. Sits further back and higher than the old 14/22 so a
// whole corner of the ring is in shot — the closer the camera, the more a small
// change of heading swings the view.
const CAM = {
    city: { back: 19, up: 26, lead: 7 },
    hbd:  { back: 14, up: 22, lead: 10 },
};

// Beyond this much ground to make up in one frame, the follow camera cuts
// rather than eases. One hop moves the target ~10 units; only a teleport or a
// change of turn across the board exceeds this.
const CAM_CUT = 40;
let _camTransit = null;   // { t, dur, lift, fromPos, fromQuat } while crossing the city
const _tmpNdc = new THREE.Vector3();
let _catchUp = 0;         // 0..1: how hard the follow camera is pulling to get the token back in frame

// The camera's own heading, smoothed. This is the single biggest cause of the
// touchiness: the old code recomputed the heading every frame as
// (mesh position − previous NODE position). While a token is mid-hop the mesh is
// moving, so that vector swung through the whole arc of every jump and the
// camera swung with it. Worse, adjacent nodes on a 32-unit ring are ~18° apart
// and district entries much more, so each landing snapped the view to a new
// bearing. The heading now comes off the board graph — constant for a whole hop
// — and is itself eased, so a corner is turned through rather than cut to.
const _camFwd     = new THREE.Vector3(0, 0, -1);
let   _camFwdInit = false;
const _tmpGround  = new THREE.Vector3();
const _tmpHead    = new THREE.Vector3();

export function resetCameraSmoothing() { _arrived(); _camFwdInit = false; _camTransit = null; _catchUp = 0; }

// Which way is this player facing, per the board itself?
function _rawHeading(p) {
    if (ActiveMap.isLinear() && boardCurve && typeof p.pos === 'number') {
        const t = Math.max(0.001, Math.min(p.pos / _hbdMax, 0.999));
        return _tmpHead.copy(boardCurve.getTangentAt(t)).setY(0).normalize();
    }
    // The lighthouse boat steers the camera along its own run (boatRide).
    if (_rideHead && p === _rideHead.p) return _tmpHead.copy(_rideHead.dir);
    // City: ask the graph where this node points. Resolve through the invisible
    // junction nodes so the heading never aims at a node nobody can stand on.
    const nid = ActiveMap.nextNode(p.pos);
    if (!nid) return null;
    _tmpHead.copy(getPos(nid)).sub(getPos(p.pos)).setY(0);
    return _tmpHead.lengthSq() > 1e-6 ? _tmpHead.normalize() : null;
}

// Where the follow camera wants to be, and what it wants to look at, for the
// heading currently held in _camFwd. Both the per-frame follow and the hard snap
// go through this, so resuming play after a full-screen scene lands on exactly
// the pose the loop would have eased to — no jump on the first frame back.
function _followPose(p) {
    const isHBD = ActiveMap.isLinear();
    const f = isHBD ? CAM.hbd : CAM.city;
    // Flattened: the hop animation bobs the token 2.5 units into the air, and
    // reading its live y made the camera bob with it on every single move.
    const ground = _tmpGround.set(p.mesh.position.x, 0, p.mesh.position.z);
    const pos  = ground.clone().addScaledVector(_camFwd, -f.back);
    pos.y = f.up;
    const look = ground.clone().addScaledVector(_camFwd, f.lead);
    look.y = 1.2;
    return { pos, look };
}

// ---- Gate camera ----
//
// The gate scene used to be a full-screen black panel, so where the camera was
// pointing did not matter. Now that the card is transparent, it does: this
// frames the player and the gate they are standing at, low enough that the
// structure itself fills the shot rather than being a tile seen from above.
const gateCam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), active: false };

export function focusOnGate(player) {
    if (!player || !player.mesh || !camera) return;
    const at = player.mesh.position.clone().setY(0);
    // Look at it from the side the player came from, so their token is in shot.
    const back = _rawHeading(player);
    const dir = back && back.lengthSq() > 0.1 ? back.clone() : new THREE.Vector3(0, 0, -1);
    gateCam.look.copy(at).setY(2.2);
    gateCam.pos.copy(at).addScaledVector(dir, -15).setY(11);
    gateCam.active = true;
    state.cameraState = 'GATE';
}

export function clearGateFocus() {
    gateCam.active = false;
    if (state.cameraState === 'GATE') state.cameraState = 'FOLLOW';
}

// ---- Junction camera ----
//
// A junction used to be presented as a full-screen card, which meant the one
// moment in the match where the board's shape actually matters was the one
// moment you couldn't see it. The choice now happens over the board, so the
// camera has to put both roads on screen: it lifts to 44 units and pulls back
// along the road the player arrived on, centred on the fork itself.
const junctionCam = {
    pos:    new THREE.Vector3(),
    look:   new THREE.Vector3(),
    active: false,
};

export function focusJunction(junctionId, fromNodeId, anchorIds = []) {
    const j    = getPos(junctionId).clone().setY(0);
    const from = getPos(fromNodeId).clone().setY(0);
    const fwd  = j.clone().sub(from);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1); else fwd.normalize();
    // Frame the junction and a few nodes of every road, from behind the
    // player, high enough that both roads read, and aimed so the picture sits
    // in the top of the screen: the choice dock covers the bottom third.
    const pts = [j, ...anchorIds.map(id => getPos(id)).filter(Boolean).map(p => p.clone().setY(0))];
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
    const r = Math.max(8, ...pts.map(p => p.distanceTo(c)));
    junctionCam.look.copy(c).addScaledVector(fwd, -r * 0.35);
    junctionCam.pos.copy(c).addScaledVector(fwd, -(r * 1.05 + 12));
    junctionCam.pos.y = r * 2.1 + 18;
    _fitJunction(pts);
    junctionCam.active = true;
}

// Pull the fork shot back until every point it frames is on the visible board
// (a phone held upright sees little across; the fork's lit landings must all
// be in shot, under the top HUD and over the fork's one line). Done once per
// shot with a scratch camera, never per frame.
let _fitCam = null;
function _fitJunction(pts) {
    if (!camera || !pts.length) return;
    if (!_fitCam) _fitCam = new THREE.PerspectiveCamera();
    _fitCam.fov = camera.fov; _fitCam.aspect = camera.aspect; _fitCam.near = 0.5; _fitCam.far = 5000;
    _fitCam.updateProjectionMatrix();
    const off = junctionCam.pos.clone().sub(junctionCam.look);
    for (let k = 0; k < 10; k++) {
        _fitCam.position.copy(junctionCam.look).add(off);
        _fitCam.lookAt(junctionCam.look);
        _fitCam.updateMatrixWorld();
        let worst = 0;
        for (const p of pts) {
            _tmpNdc.copy(p).project(_fitCam);
            worst = Math.max(worst, Math.abs(_tmpNdc.x) / 0.82, _tmpNdc.y > 0 ? _tmpNdc.y / 0.6 : -_tmpNdc.y / 0.55);
        }
        if (worst <= 1) break;
        off.multiplyScalar(Math.min(1.6, 1.05 + (worst - 1) * 0.8));
    }
    junctionCam.pos.copy(junctionCam.look).add(off);
}

// ---- Fork markers -------------------------------------------------------------
// A glowing arrow painted on each road leaving a junction, in the colour of
// the card that names it, so "which card is which road" never has to be
// worked out. They can be tapped (junctionMarkerScreens gives their screen
// points).
let _jMarkers = [];
export function showJunctionMarkers(junctionId, roads) {
    clearJunctionMarkers();
    if (!scene) return;
    const j = getPos(junctionId);
    if (!j) return;
    const shape = new THREE.Shape();
    shape.moveTo(0, 1.6); shape.lineTo(1.3, -0.2); shape.lineTo(0.5, -0.2); shape.lineTo(0.5, -1.4);
    shape.lineTo(-0.5, -1.4); shape.lineTo(-0.5, -0.2); shape.lineTo(-1.3, -0.2); shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    roads.forEach(({ nodeId, anchorId, color }) => {
        // Part-way to the road's anchor (a few nodes in), where the two roads
        // have separated: at the fork itself the arrows sat on the token.
        const target = getPos(anchorId || nodeId) || getPos(nodeId);
        if (!target) return;
        const dir = target.clone().sub(j).setY(0);
        const len = dir.length();
        if (len < 1e-3) return;
        dir.normalize();
        const at = j.clone().addScaledVector(dir, Math.max(6, len * 0.42)).setY(0.6);
        const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
        const m = new THREE.Mesh(geo, mat);
        m.rotation.set(-Math.PI / 2, 0, Math.atan2(-dir.x, -dir.z));   // the tip (+y in the shape) down the road
        m.scale.setScalar(2.8);
        m.position.copy(at);
        m.renderOrder = 5;
        m.userData = { nodeId, base: 2.8 };
        scene.add(m);
        _jMarkers.push(m);
    });
}
// The roads themselves, painted for several spaces past the fork (see
// JunctionTrails.js). `roads`: [{ nodeId, color, nodes: [junctionId, ...ids], landId }].
export function showJunctionTrails(roads) {
    JunctionTrails.show(scene, (roads || []).map(r => ({
        nodeId: r.nodeId, color: r.color,
        points: (r.nodes || []).map(id => getPos(id)),
        landAt: r.landId != null ? getPos(r.landId) : null,
        ghosts: (r.ghostIds || []).map(id => getPos(id)).filter(Boolean),
    })));
}
export function junctionTrailInfo() { return JunctionTrails.describe(); }
/** One road previewed at the fork: it stays bright, the others dim (null: none). */
export function junctionTrailFocus(nodeId) { JunctionTrails.focus(nodeId); }
/** [{ nodeId, x, y }] — each road's landing pin on screen (map-view taps). */
export function junctionLandingScreens() {
    return JunctionTrails.landings().map(l => {
        const p = worldToScreen(new THREE.Vector3(l.x, 0.5, l.z));
        return p ? { nodeId: l.nodeId, x: p.x, y: p.y } : null;
    }).filter(Boolean);
}
export function clearJunctionMarkers() {
    JunctionTrails.clear();
    _jMarkers.forEach(m => { scene && scene.remove(m); m.material.dispose(); });
    if (_jMarkers[0]) _jMarkers[0].geometry.dispose();
    _jMarkers = [];
}
/** [{ nodeId, x, y }] — each marker's centre on screen, for tap-to-pick. */
export function junctionMarkerScreens() {
    return _jMarkers.map(m => { const p = worldToScreen(m.position); return p ? { nodeId: m.userData.nodeId, x: p.x, y: p.y } : null; }).filter(Boolean);
}
function _tickJunctionMarkers(time) {
    for (const m of _jMarkers) {
        const k = 0.5 + 0.5 * Math.sin(time * 4);
        m.material.opacity = 0.65 + 0.35 * k;
        m.scale.setScalar(m.userData.base * (1 + 0.08 * k));
    }
}

export function clearJunctionFocus() { junctionCam.active = false; clearJunctionMarkers(); }

// Point the follow camera down a specific road before the token starts walking
// it. Without this the camera keeps whatever heading the previous node had and
// only turns as the token moves — so the player set off down a road they could
// not yet see, and the camera arrived after they had already landed.
export function aimAlongRoad(fromNodeId, toNodeId) {
    const a = getPos(fromNodeId).clone().setY(0);
    const b = getPos(toNodeId).clone().setY(0);
    const d = b.sub(a);
    if (d.lengthSq() < 1e-6) return;
    _camFwd.copy(d.normalize());
    _camFwdInit = true;
}

// True once the follow camera has essentially arrived at where it wants to be,
// so a caller can wait for the shot to settle instead of guessing a delay.
export function followCameraSettled(tolerance = 3.5) {
    const p = state.players[state.activePlayer];
    if (!p || !p.mesh || !camera) return true;
    const { pos } = _followPose(p);
    return camera.position.distanceTo(pos) <= tolerance;
}

// ---- Map camera ----

const mapCam = {
    targetPos:  new THREE.Vector3(),
    targetLook: new THREE.Vector3(),
    dragging:   false,
    dragStart:  { x: 0, y: 0 },
    dragCamStart:  new THREE.Vector3(),
    dragLookStart: new THREE.Vector3(),
};
export const mapCamera = mapCam;

// How far off the board the map view may be dragged. Measured from the real
// layout rather than hardcoded, because HBD is a long ribbon and City is a disc.
// Without this the map could be flung into empty ground with the board nowhere
// on screen and no way back but the slider — which read as the drag being broken.
let _panBounds = { cx: 0, cz: 0, r: 120 };

function _measureBoardExtent() {
    const pts = ActiveMap.isLinear()
        ? hbdPositions
        : [...nodePositions.values()];
    if (!pts.length) { _panBounds = { cx: 0, cz: 0, r: 120 }; return; }
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    pts.forEach(p => {
        if (!p) return;
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    });
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const r  = Math.max(maxX - minX, maxZ - minZ) / 2 + 26;  // a little slack past the edge
    _panBounds = { cx, cz, r };
}

// HOW FAR IN AND OUT THE MAP ZOOMS (pinch, wheel). Nearest: a few spaces
// across the screen. Farthest: the whole board with room round it, and never
// nearer than wherever the map itself last framed (the overview on a tall
// phone sits well back), so a pinch out can always get back to it.
const MAP_MIN_DIST = 24;
let _mapFar = 0;
let _panFor = '';
const _mOff = new THREE.Vector3();
function _noteMapFrame() {
    _mapFar = Math.max(_mapFar, mapCam.targetPos.distanceTo(mapCam.targetLook));
}
function _mapMaxDist() {
    if (_panFor !== ActiveMap.id()) { _measureBoardExtent(); _panFor = ActiveMap.id(); }
    const vHalf = ((camera ? camera.fov : 50) * Math.PI / 180) / 2;
    const t = Math.tan(vHalf) * Math.min(1, camera ? camera.aspect : 1);
    return Math.max(_mapFar, (_panBounds.r / t) * 1.1, MAP_MIN_DIST * 2);
}
/** How far the map camera sits from the point it looks at. */
export function mapViewDistance() { return mapCam.targetPos.distanceTo(mapCam.targetLook); }
/** [nearest, farthest] the map may zoom to. */
export function mapZoomRange() { return [MAP_MIN_DIST, _mapMaxDist()]; }
/** Move the map camera in or out along its own line of sight, within bounds. */
export function setMapDistance(d) {
    _mOff.subVectors(mapCam.targetPos, mapCam.targetLook);
    const cur = _mOff.length();
    if (!(cur > 0) || !Number.isFinite(d)) return cur;
    const nd = Math.min(_mapMaxDist(), Math.max(MAP_MIN_DIST, d));
    mapCam.targetPos.copy(mapCam.targetLook).addScaledVector(_mOff, nd / cur);
    return nd;
}

// Pull the map target back inside the board's own footprint.
export function clampMapTarget() {
    const dx = mapCam.targetLook.x - _panBounds.cx;
    const dz = mapCam.targetLook.z - _panBounds.cz;
    const d  = Math.hypot(dx, dz);
    if (d <= _panBounds.r || d === 0) return;
    const pull = 1 - _panBounds.r / d;
    const ox = dx * pull, oz = dz * pull;
    mapCam.targetLook.x -= ox; mapCam.targetLook.z -= oz;
    mapCam.targetPos.x  -= ox; mapCam.targetPos.z  -= oz;
}

// The whole circuit from above, fitted to the screen (RELEASE_AUDIT C-05). The
// map used to open as a low shot near the player under a half-screen sheet, so
// "scout the map" never showed where the roads go. Nearly straight down, north
// up; `sheetFrac` is how much of the bottom of the screen the map sheet covers,
// so the board is fitted into the part left visible.
export function setMapOverview(sheetFrac = 0.28) {
    _measureBoardExtent();
    const { cx, cz, r } = _panBounds;
    const R = Math.max(10, r - 20);
    const vHalf = (camera.fov * Math.PI / 180) / 2;
    const tV = Math.tan(vHalf) * (1 - sheetFrac), tH = Math.tan(vHalf) * camera.aspect;
    const h = (R / Math.min(tV, tH)) * 1.06;
    // Shift the aim down the screen so the board sits in the visible top part.
    const lookZ = cz + Math.tan(vHalf) * h * sheetFrac * 0.9;
    mapCam.targetPos.set(cx, h, lookZ + h * 0.08);
    mapCam.targetLook.set(cx, 0, lookZ);
    mapCam.dragCamStart.copy(mapCam.targetPos);
    mapCam.dragLookStart.copy(mapCam.targetLook);
    _noteMapFrame();
}

// Fit a set of spaces (a fork, its trails and the player) into the part of the
// screen the map sheet leaves visible, looking nearly straight down. The map's
// recentre button uses it at a fork, so "where am I and which road is which"
// is one tap away however far the map was dragged.
export function setMapFrame(ids, sheetFrac = 0.28) {
    const pts = (ids || []).map(id => getPos(id)).filter(Boolean);
    if (!pts.length || !camera) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    pts.forEach(p => { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); });
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const R = Math.max(14, (maxX - minX) / 2 + 6, (maxZ - minZ) / 2 + 6);
    const vHalf = (camera.fov * Math.PI / 180) / 2;
    const tV = Math.tan(vHalf) * (1 - sheetFrac), tH = Math.tan(vHalf) * camera.aspect;
    const h = (R / Math.min(tV, tH)) * 1.1;
    const lookZ = cz + Math.tan(vHalf) * h * sheetFrac * 0.9;
    mapCam.targetPos.set(cx, h, lookZ + h * 0.08);
    mapCam.targetLook.set(cx, 0, lookZ);
    mapCam.dragCamStart.copy(mapCam.targetPos);
    mapCam.dragLookStart.copy(mapCam.targetLook);
    _noteMapFrame();
}

export function setMapCameraTarget(nodeId, offsetY = 50, offsetZ = 30) {
    // getPos() already resolves both address spaces: a string is a City node id,
    // a number is a Hundred Block Dash board index. The old numeric branch went
    // through ActiveMap.ordered() (City-only), so on HBD it aimed the map camera at
    // an unrelated city node — which is why the map view was disabled there.
    const pt = getPos(nodeId);
    mapCam.targetPos.copy(pt).add(new THREE.Vector3(0, offsetY, offsetZ));
    mapCam.targetLook.copy(pt);
    mapCam.dragCamStart.copy(mapCam.targetPos);
    mapCam.dragLookStart.copy(mapCam.targetLook);
    _noteMapFrame();
}

// Put the follow camera exactly where it belongs for the active player, with no
// lerp. Play resuming after a full-screen scene (the gate, a minigame) used to
// start with the camera still parked where that scene left it, so the token
// walked off-screen while the camera crawled after it at 0.055/frame.
export function snapCameraToActive() {
    const p = state.players[state.activePlayer];
    if (!p || !p.mesh || !camera) return;
    const raw = _rawHeading(p);
    if (raw) { _camFwd.copy(raw); _camFwdInit = true; }
    const { pos, look } = _followPose(p);
    if (isNaN(pos.x)) return;
    camera.position.copy(pos);
    camera.lookAt(look);
}

// Project a world point to viewport pixels. Returns null when the point is
// behind the camera. Used to hang the junction arrows over the board itself.
export function worldToScreen(worldPos) {
    if (!camera) return null;
    const v = worldPos.clone().project(camera);
    if (v.z > 1) return null;
    const W = window.innerWidth || 300, H = window.innerHeight || 500;
    return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H };
}

export function getDiceGroup() { return diceGrp; }
export function getCamera()    { return camera;  }
// The camera is deliberately NOT a child of the scene, so walking up from it to
// find a root finds only the camera. Every scene-graph census in the QA harness
// did exactly that and had been counting zero meshes for months while reporting
// "no leak". Hand out the scene itself.
export function getScene()     { return scene;   }

export function onResize() {
    if (!camera || !renderer) return;
    const W = Math.max(window.innerWidth || 300, 300);
    const H = Math.max(window.innerHeight || 500, 500);
    camera.aspect = W / H; camera.fov = _fovFor(W / H); camera.updateProjectionMatrix();
    renderer.setSize(W, H);
}

// A fixed 50° VERTICAL field of view left a tall phone about 24° wide — a
// narrow slice in which a junction's side road fell off screen — and a
// landscape phone about 90° (RELEASE_AUDIT CAM-02). Keep at least 30° across,
// and never more than 62° up and down.
function _fovFor(aspect) {
    const minH = 30 * Math.PI / 180;
    const v = 2 * Math.atan(Math.tan(minH / 2) / Math.max(0.1, aspect)) * 180 / Math.PI;
    return Math.min(62, Math.max(50, v));
}

// ---- Main render loop ----

function startLoop() { requestAnimationFrame(_loop); }

// A 3D minigame covers the whole screen with its own WebGL scene. Drawing the
// board underneath it as well is two full scenes a frame on a phone, for a
// picture nobody can see. Stage.js pauses the board while it is up.
let _boardPaused = false;
export function setBoardPaused(on) {
    _boardPaused = !!on;
    if (!_boardPaused) _lastFrameTs = 0;   // no dt jump on the way back
}
export function isBoardPaused() { return _boardPaused; }

// The MATCH paused (pause menu, app in the background). Unlike _boardPaused the
// scene still draws — the pause menu sits over a visible board — but no
// animation, hop, dice or camera move advances (RELEASE_AUDIT RA-04).
let _gamePaused = false;
export function setGamePaused(on) { _gamePaused = !!on; }
export function isGamePaused() { return _gamePaused; }

// ADAPTIVE RESOLUTION — the same ladder the minigame stage uses. The board was
// created at devicePixelRatio 2 and never adapted, which on a phone that cannot
// hold ~3,000 draw calls a frame meant a hot, stuttering board for the whole
// match (RELEASE_AUDIT RA-03). When frames run past 33 ms for a second and a
// half, step down; never back up — flicker between two resolutions reads
// worse than either. The board stops at 1: below it the tiles' icons blur.
const _quality = { ratio: 2, ema: 1 / 60, since: 0, drops: 0 };
function _adaptResolution(rawDt) {
    if (!renderer || _gamePaused) return;
    const q = _quality, d = Math.min(rawDt, 0.5);
    q.ema += (d - q.ema) * 0.08;
    q.since += d;
    if (q.since < 1.5 || q.ema < 1 / 30) return;
    const next = [1.5, 1].find(v => v < q.ratio - 0.01);
    if (next === undefined) return;
    q.ratio = next; q.since = 0; q.drops++;
    renderer.setPixelRatio(next);
    renderer.setSize(Math.max(window.innerWidth || 300, 300), Math.max(window.innerHeight || 500, 500));
}
export function getQuality() { return { ..._quality }; }

// Shadows only where they read. 1,007 meshes cast into the sun's shadow map,
// most of them props smaller than a token — bollards, lamps, crates, signs —
// each drawn a second time every frame for a shadow nobody can see at this
// camera height. Anything short and small stops casting; the tokens (tagged
// charType) and the dice keep theirs.
function _pruneShadowCasters(root) {
    if (!root) return;
    const box = new THREE.Box3(), size = new THREE.Vector3();
    root.traverse(o => {
        if (!o.isMesh || !o.castShadow) return;
        for (let q = o; q; q = q.parent) if (q.userData && q.userData.charType || q === diceGrp) return;
        box.setFromObject(o); box.getSize(size);
        if (size.y < 1.6 && Math.max(size.x, size.z) < 3.5) o.castShadow = false;
    });
}

// WEBGL CONTEXT LOSS. iOS drops a backgrounded page's WebGL context under
// memory pressure; the board then came back black or frozen for good, because
// only the minigame stage listened for it (RELEASE_AUDIT RA-04). There is no
// saved match to restore into yet, so be honest: say what happened, and let a
// tap bring the game back.
function _watchContext(canvas) {
    canvas.addEventListener('webglcontextlost', e => {
        e.preventDefault();
        if (document.getElementById('ctx-lost')) return;
        const el = document.createElement('div');
        el.id = 'ctx-lost';
        el.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;align-items:center;' +
            'justify-content:center;gap:14px;background:rgba(8,6,20,.94);color:#fff;text-align:center;padding:32px;' +
            "font-family:'Nunito',system-ui,sans-serif;";
        el.innerHTML = '<div style="font-size:48px">📺</div><div style="font-size:22px;font-weight:900">The display was reset</div>' +
            '<div style="font-size:15px;opacity:.8;max-width:320px;line-height:1.5">Your phone reclaimed the graphics while the game was in the background.</div>' +
            '<button style="margin-top:8px;min-height:48px;padding:12px 28px;border:none;border-radius:12px;background:#f59e0b;color:#1a1a2e;font-weight:900;font-size:16px">TAP TO CONTINUE</button>';
        el.querySelector('button').addEventListener('click', () => window.location.reload());
        document.body.appendChild(el);
    });
    // Often the phone hands the context back when the app comes to the front.
    // three.js rebuilds its GPU state on its own then, so the board draws again
    // and the match carries on from the pause menu: take the notice down. The
    // reload stays the way out for a context that never comes back (the match
    // is saved at the top of every turn, and the home screen offers it).
    canvas.addEventListener('webglcontextrestored', () => {
        const el = document.getElementById('ctx-lost');
        if (el) el.remove();
    });
}

// Frame time comes from requestAnimationFrame's own timestamp, the moment the
// display will show this frame, not from reading the clock whenever the
// callback happens to run. The clock picked up however late the browser was in
// calling back, so evenly spaced frames got unevenly sized steps: a token or
// camera moving at constant speed judders by exactly that jitter, which is
// most visible on 120 Hz iPhones.
let _lastFrameTs = 0, _elapsed = 0;

// Where every token stands and how tall it is, for the space icons to clear.
// A figure's height is measured once and kept on its mesh.
const _occBox = new THREE.Box3();
const _occList = [];
function _iconOccupants() {
    _occList.length = 0;
    state.players.forEach(p => {
        const m = p && p.mesh;
        if (!m || !m.visible) return;
        // Measured at full size only: a token popping in (scaled up from
        // nothing) would otherwise be remembered as a few centimetres tall.
        if (m.userData._iconH === undefined && Math.abs(m.scale.y - 1) < 0.01) {
            _occBox.setFromObject(m);
            if (isFinite(_occBox.max.y)) m.userData._iconH = Math.max(0.5, _occBox.max.y - m.position.y);
        }
        _occList.push({ x: m.position.x, y: m.position.y, z: m.position.z, h: m.userData._iconH ?? 2.5 });
    });
    return _occList;
}

function _loop(ts) {
    requestAnimationFrame(_loop);
    if (!clock || _boardPaused) { _lastFrameTs = 0; return; }
    const raw  = _lastFrameTs && ts > _lastFrameTs ? (ts - _lastFrameTs) / 1000 : 1 / 60;
    _lastFrameTs = ts || 0;
    _adaptResolution(raw);
    const dt   = _gamePaused ? 0 : Math.min(raw, 0.1);
    _elapsed  += raw;
    const time = _elapsed;

    const occupants = _iconOccupants();
    floatingIcons.forEach(f => {
        const grp = f.group || null;
        const ref = grp ? grp.position : f.mesh.position;
        f.mesh.position.y = (grp ? f.baseY : f.mesh.position.y = f.baseY) + Math.sin(time * f.speed + (f.phase || 0)) * 0.35;
        if (!grp) f.mesh.position.y = f.baseY + Math.sin(time * f.speed + (f.phase || 0)) * 0.35;
        if (f.spot) {
            f.lift = easeLift(f.lift || 0, iconLift(f.spot, occupants, f.baseY, f.half || 0.8), dt);
            f.mesh.position.y += f.lift;
        }
        f.mesh.rotation.y += 1.4 * dt * f.speed;
    });

    if (_cityLive.length) _animateCityLife(time, dt);
    if (_isIsles()) { IslesScene.update(time, dt); LandmarkFlags.tick(dt, !_batteryOn && !_reduceMotion()); }
    // Realm life stands still while the match is paused (dt is 0) and under
    // Battery saver, like the city's traffic.
    if (_realmLife) _realmLife.tick(_batteryOn ? 0 : dt, _reduceMotion(), camera && camera.position);
    _fadeOccluders(dt);

    // A BUDDY SPACE breathes, so it reads as live rather than painted on.
    if (_buddyPulse) {
        const b = (Math.sin(time * 2.2) + 1) * 0.5;
        _buddyPulse.pad.opacity = 0.20 + b * 0.16;
        _buddyPulse.rim.opacity = 0.62 + b * 0.32;
        BuddyBeacon.tick(dt, !_batteryOn && !_reduceMotion(), state.cameraState === 'MAP');
    }

    // The saucer keeps turning and its rim lights chase while it is on screen.
    if (_swapUfo && _swapUfo.visible) {
        _swapUfo.rotation.y += dt * 1.5;
        const lamps = _swapUfo.userData.lamps || [];
        lamps.forEach((l, i) => {
            const on = (Math.sin(time * 6 - i * 0.8) + 1) * 0.5;
            l.material.color.setRGB(0.35 + on * 0.3, 0.85 + on * 0.15, 1);
        });
    }

    Physics.step(dt);

    // A bot turn played fast (core/Tempo.js) moves the board's animations at
    // the same rate as its beats; the map tour and the opening flyover never.
    const tempo = Tempo.rate();
    for (let i = activeAnims.length - 1; i >= 0; i--) {
        const a = activeAnims[i];
        a.t = (a.t || 0) + (a.isTour || a.isTourHold || a.isFlyover ? dt : dt * tempo);
        const p    = a.dur > 0 ? Math.min(a.t / a.dur, 1) : 1;
        const ease = a.isHop ? _hopEase(p) : 1 - Math.pow(1 - p, 3);
        if (a.obj && a.to) {
            if (a.obj.isVector3) {
                a.obj.lerpVectors(a.start, a.to, ease);
                if (a.isHop) a.obj.y = a.to.y + Math.sin(p * Math.PI) * (a.hopH || 2.5);
            } else {
                for (const k in a.to) a.obj[k] = a.start[k] + (a.to[k] - a.start[k]) * ease;
            }
        }
        if (a.onUpdate) a.onUpdate(p);
        if (p >= 1) { activeAnims.splice(i, 1); if (a.onComplete) a.onComplete(); }
    }

    // Update ally follower positions
    state.players.forEach(p => { if (p.mesh) updateAllyPositions(p); });

    // Active player emissive glow — traverse only on turn change
    if (state.activePlayer !== _prevActivePlayer) {
        _prevActivePlayer = state.activePlayer;
        state.players.forEach((p, i) => {
            if (!p.mesh) return;
            const isActive = i === state.activePlayer;
            p.mesh.traverse(o => {
                if (o.isMesh && o.material && !o.material.isMeshBasicMaterial) {
                    o.material.emissive = new THREE.Color(isActive ? p.color : 0x000000);
                    o.material.emissiveIntensity = isActive ? 0.38 : 0;
                }
            });
        });
    }

    _tickReactions(dt, time);
    if (_jMarkers.length) _tickJunctionMarkers(time);
    if (JunctionTrails.active()) JunctionTrails.tick(dt, time, dt > 0 && !_batteryOn && !_reduceMotion(), state.cameraState === 'MAP');
    _cameraWatchdog(dt);

    const cs = state.cameraState;
    if (cs === 'FOLLOW') {
        const p = _followed();
        if (p?.mesh?.position && camera) {
            const raw = _rawHeading(p);
            if (raw) {
                if (!_camFwdInit) { _camFwd.copy(raw); _camFwdInit = true; }
                else { _camFwd.lerp(raw, _damp(0.055, dt)); if (_camFwd.lengthSq() > 1e-6) _camFwd.normalize(); }
            }
            const { pos, look } = _followPose(p);
            if (!isNaN(pos.x)) {
                // Tokens do not only hop. A Swap space, a Rocket, an Anchor, the
                // Cabbie and a change of turn can all put the target on the far
                // side of the city in one frame, and easing across that is a long
                // disorienting drift whose first frames lurch. Past a distance no
                // ordinary hop can produce, cut instead — including the heading,
                // so the camera arrives already facing the right way.
                // It used to CUT here: up to 60 units and 160° in one frame,
                // about eight times a match (RELEASE_AUDIT CAM-01). Now a short
                // eased transit — a pan that lifts over the city — carries the
                // camera there, re-aimed every frame in case the token is still
                // moving. Reduce Motion gets a quicker, flatter move.
                if (!_camTransit && camera.position.distanceTo(pos) > CAM_CUT) {
                    if (raw) _camFwd.copy(raw);
                    const rm = _reduceMotion();
                    _camTransit = { t: 0, dur: rm ? 0.22 : 0.6, lift: rm ? 0 : 12,
                                    fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone() };
                }
            }
            if (_camTransit) {
                const tr = _camTransit;
                tr.t += dt;
                const k = Math.min(1, tr.t / tr.dur);
                const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
                const to = _followPose(p);
                camera.position.lerpVectors(tr.fromPos, to.pos, e);
                camera.position.y += Math.sin(k * Math.PI) * tr.lift;
                _camHelper.position.copy(to.pos);
                _camHelper.lookAt(to.look);
                camera.quaternion.slerpQuaternions(tr.fromQuat, _camHelper.quaternion, e);
                if (k >= 1) { _arrived(); _camTransit = null; }
            } else {
                // The token must be in the shot. A landing once framed a bare
                // ground plane and a tower with nobody in it (RELEASE_AUDIT
                // C-06). The fix was a short eased transit to fetch it, but a
                // transit starts from rest: the camera, already moving, stopped
                // dead and then swung, the intermittent "lurch" qa/README.md
                // describes. Instead the follow stiffens smoothly while the
                // token is off-centre and relaxes once it is back, so the
                // camera speeds up without ever changing speed in one frame.
                _tmpNdc.copy(p.mesh.position).project(camera);
                const outside = Math.abs(_tmpNdc.x) > 0.8 || _tmpNdc.y < -0.8 || _tmpNdc.y > 0.8 || _tmpNdc.z > 1;
                _catchUp = Math.max(0, Math.min(1, _catchUp + (outside ? dt / 0.35 : -dt / 0.6)));
                const c = _catchUp * _catchUp * (3 - 2 * _catchUp);
                if (!isNaN(pos.x)) camera.position.lerp(pos, _damp(0.07 + 0.13 * c, dt));
                _camHelper.position.copy(camera.position);
                _camHelper.lookAt(look);
                camera.quaternion.slerp(_camHelper.quaternion, _damp(0.09 + 0.16 * c, dt));
            }
        }
    } else if (cs === 'MAP') {
        // Under a finger the board follows it closely; let go and it eases.
        // (A recentre or a road chip flies a little quicker than it used to:
        // the board now pans at the finger's own scale, so it is further off.)
        const k = _damp(mapCam.dragging ? 0.4 : 0.14, dt);
        camera.position.lerp(mapCam.targetPos, k);
        _camHelper.position.copy(camera.position);
        _camHelper.lookAt(mapCam.targetLook);
        camera.quaternion.slerp(_camHelper.quaternion, k);
    } else if (cs === 'GATE' && gateCam.active) {
        const k = _damp(0.075, dt);
        camera.position.lerp(gateCam.pos, k);
        _camHelper.position.copy(camera.position);
        _camHelper.lookAt(gateCam.look);
        camera.quaternion.slerp(_camHelper.quaternion, k);
    } else if (cs === 'JUNCTION' && junctionCam.active) {
        const k = _damp(0.085, dt);
        camera.position.lerp(junctionCam.pos, k);
        _camHelper.position.copy(camera.position);
        _camHelper.lookAt(junctionCam.look);
        camera.quaternion.slerp(_camHelper.quaternion, k);
    }

    Look.tickTokenShadows(state.players, scene, CLEARANCE);
    _fitNear();
    if (renderer && renderer.shadowMap.enabled) ShadowFit.fit(camera);
    if (camera) { camera.updateMatrixWorld(); NameTags.tick(camera, state.cameraState, state.activePlayer, state.localSeat, Math.max(window.innerHeight || 500, 500)); }
    if (renderer && scene && camera) renderer.render(scene, camera);
}

// THE NEAR PLANE. Depth precision is spent almost entirely near the camera: a
// 24-bit buffer with near = 0.1 can only tell apart surfaces about 1 cm apart
// at 120 units, and the board is looked at from 30 to 500 units away. That was
// the other half of the flickering ground. Nothing on the board is ever within
// a few percent of the camera's height of the lens (the follow camera rides 22+
// units up, set pieces keep 5+ units clear), so the near plane is pushed out to
// 4% of that height: 0.9 in the follow shot, the 4-unit cap over the map. The
// minigame stage has small sets and keeps its own 0.1.
const NEAR_MIN = 0.5, NEAR_MAX = 4, NEAR_PER_HEIGHT = 0.04;
function _fitNear() {
    if (!camera) return;
    const want = Math.max(NEAR_MIN, Math.min(NEAR_MAX, camera.position.y * NEAR_PER_HEIGHT));
    // Only touch the projection when it moves by more than a few percent.
    if (Math.abs(want - camera.near) / camera.near < 0.04) return;
    camera.near = want;
    camera.updateProjectionMatrix();
}

// ============================================================
// STATIC SCENERY — fewer draw calls (RELEASE_AUDIT RA-03)
// ============================================================
//
// The city was 2,189 separate meshes and 1,277 materials: every lamp, bollard,
// crate and window its own draw call, and most props building a fresh material
// of a colour a hundred other props already had. On a phone WebView that is
// ~3,000 calls a frame once shadows are counted. This runs once, after the city
// is built:
//
//   1. identical materials (same type, colours, surface, map) become one;
//   2. meshes that now share a material, in the same 48-unit cell of the city,
//      become one merged mesh — so the renderer still culls by neighbourhood.
//
// Left alone, because they have to stay separate objects: anything that moves
// (_cityLive puffs, bars, fans, parts; floatingIcons), anything transparent, and
// any building that fades when it hides the token (_canOcclude) — those are
// merged only inside themselves, keeping their own faded materials.
let _lastOptimise = null;
const OPT_CELL = 48;   // world units per merge cell: big enough to batch a block, small enough to cull by street
export function getOptimiseStats() { return _lastOptimise; }
/** QA: draw calls and triangles for one render from a fixed viewpoint, so two
 *  builds can be compared on the same view. Does not touch the game camera. */
export function qaRenderFrom(pos, look) {
    if (!renderer || !scene || !camera) return null;
    const cam = camera.clone();
    cam.position.set(pos[0], pos[1], pos[2]); cam.lookAt(look[0], look[1], look[2]);
    cam.updateMatrixWorld(true);
    renderer.render(scene, cam);
    return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
}
/** Last frame's draw calls and triangles, for QA and the diagnostics log. */
/**
 * A straight-down orthographic render of the board, `half` world units either
 * side of the origin, for the map editor's floor (the editor repo's
 * scripts/export-reference.js). `hide`
 * decides which top-level scene objects to leave out. Returns a JPEG data URL.
 */
export function qaRenderTopDown(half, hide = () => false, cx = 0, cz = 0) {
    if (!renderer || !scene) return null;
    const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 2000);
    cam.position.set(cx, 1000, cz); cam.up.set(0, 0, -1); cam.lookAt(cx, 0, cz);
    const hidden = [];
    scene.traverse(o => { if (o !== scene && o.visible && hide(o)) { o.visible = false; hidden.push(o); } });
    const fog = scene.fog; scene.fog = null;
    renderer.render(scene, cam);
    const url = renderer.domElement.toDataURL('image/jpeg', 0.85);
    scene.fog = fog; hidden.forEach(o => { o.visible = true; });
    return url;
}

/**
 * Hundred Block Dash as the map editor needs it: the path's waypoints, the
 * run length, the realm of every block, each realm's ground colours, and
 * the scenery standing on the board now (with ?nolayout, the automatic one).
 */
export function qaHbdRef() {
    if (!ActiveMap.isLinear()) return null;
    const r3 = n => Math.round(n * 1000) / 1000, hex = c => '#' + c.toString(16).padStart(6, '0');
    const cfg = state.hbd || HBD_DEFAULT_CONFIG;
    const items = [];
    boardGrp.children.forEach(o => {
        const k = o.userData.kit;
        if (!k) return;
        items.push({ model: k.model, seed: k.seed, hq: !!k.hq, x: r3(o.position.x), z: r3(o.position.z), rotY: r3(o.rotation.y), scale: r3(o.scale.x) });
    });
    const style = {};
    for (const [key, st] of Object.entries(HBD_REALM_STYLE)) style[key] = { ground: hex(st.ground), ground2: hex(st.ground2), accent: hex(st.accent) };
    return {
        length: cfg.length,
        waypoints: boardCurve.points.map(p => [r3(p.x), r3(p.z)]),
        realms: hbdPositions.map((_, i) => getBiomeForSpace(i).key),
        style, ribbonHalf: 26, groundY: GROUND_Y, items,
    };
}

/**
 * The board as the map editor needs it (its export-reference script): every
 * node with its district, the roads as node lists, and each district's run
 * with the ends of its lobe and its pavement's width and colour, so the
 * editor can lay the same road through spaces it moves (CityKit.roadCurve).
 */
export function qaBoardRef() {
    const L = ActiveMap.layout() || {}, pow = L.lobePow || 1.3, r3 = n => Math.round(n * 1000) / 1000;
    const g = ActiveMap.graph();
    const nodes = [...nodePositions.keys()].map(id => {
        const v = nodePositions.get(id);
        return { id, x: r3(v.x), z: r3(v.z), district: g[id]?.district || ActiveMap.hubKey(), junction: ActiveMap.isJunction(id) };
    });
    const roads = ActiveMap.roads().map(r => ({ district: r.district, ids: r.nodes.slice() }));
    const runs = districtRuns().map(run => {
        const a = _lobePoint(run, 0, pow), b = _lobePoint(run, 1, pow);
        const key = run.ids[0].split('_')[0];
        const mat = (_DISTRICT_GROUND[key] || {}).pave || (_CM && _CM.sidewalk);
        return { district: key, ids: run.ids.slice(), end0: [r3(a.x), r3(a.z)], end1: [r3(b.x), r3(b.z)],
                 width: 23, color: mat && mat.color ? '#' + Look.authoredHex(mat).toString(16).padStart(6, '0') : '#b0a898',
                 // The lobe itself, for drawing the pavement exactly while no space in it has moved.
                 samples: lobeSamples(run, 56).map(v => [r3(v.x), r3(v.z)]) };
    });
    // Each district's look as the game has it now (built-in, or a layout's
    // overrides): the editor's starting values and what its Reset returns to.
    const hex = c => '#' + new THREE.Color(c).getHexString();
    const looks = {};
    [...(ActiveMap.regionKeys() || []), ActiveMap.hubKey()].filter(Boolean).forEach(key => {
        const b = _look(key); if (!b) return;
        const surf = _SURF[b.surface] || {}, lk = _lookOf(key) || {};
        const pave = (_DISTRICT_GROUND[key] || {}).pave;
        looks[key] = {
            name: b.name, bgTop: b.bgTop, bgBot: b.bgBot, fog: b.fog,
            pave: pave ? hex(pave.color) : null,
            slab: surf.col !== undefined ? hex(lk.slab ?? surf.col) : null, seam: surf.seam !== undefined ? hex(lk.seam ?? surf.seam) : null,
            light: b.light ? { color: hex(b.light.color), intensity: b.light.intensity, bounce: b.light.bounce !== undefined ? hex(b.light.bounce) : null, bounceI: b.light.bounceI ?? 0,
                               height: b.light.height, radius: b.light.radius } : null,
            motes: b.motes ? { color: hex(b.motes.color), count: b.motes.count, rise: b.motes.rise, size: b.motes.size } : null,
        };
    });
    return { nodes, roads, runs, hub: ActiveMap.hubKey(), looks };
}

/** One plot building on its own, for qa/modelsheet.js. Not added to the scene. */
export function qaPlotBuilding(district, isHQ, x, z) {
    const make = _PLOT_BUILDER[district];
    return make ? make(new THREE.Vector3(x, 0, z), isHQ, 0) : null;
}
export function getRenderInfo() { return renderer ? { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, shadows: renderer.shadowMap.enabled, pixelRatio: renderer.getPixelRatio() } : null; }

function _optimiseStatic(root) {
    const CELL = +(new URLSearchParams(location.search).get('optcell')) || OPT_CELL;
    const before = { meshes: 0, materials: new Set() };
    root.traverse(o => { if (o.isMesh) { before.meshes++; before.materials.add(o.material); } });

    // Everything that animates as an object.
    // Entries hold objects directly, in arrays, or in small wrappers ({m, base,
    // phase} for motes), so walk a couple of levels. Whatever moves, and the
    // material of whatever moves, is left exactly as built.
    const moving = new Set();
    // Materials something animates: never swapped for a lookalike.
    const liveMats = new Set();
    const addMat = m => { if (m && m.isMaterial) liveMats.add(m); else if (Array.isArray(m)) m.forEach(addMat); };
    const walk = (v, depth) => {
        if (!v || typeof v !== 'object' || depth > 3) return;
        if (v.isObject3D) { moving.add(v); addMat(v.material); return; }
        if (v.isMaterial) { liveMats.add(v); return; }
        if (Array.isArray(v)) { v.forEach(x => walk(x, depth + 1)); return; }
        if (Object.getPrototypeOf(v) === Object.prototype) Object.values(v).forEach(x => walk(x, depth + 1));
    };
    _cityLive.forEach(e => walk(e, 0));
    floatingIcons.forEach(f => walk(f, 0));

    const isMoving = o => { for (let q = o; q && q !== root; q = q.parent) if (moving.has(q)) return true; return false; };
    const occluderOf = o => { for (let q = o.parent; q && q !== root; q = q.parent) if (q.userData && q.userData.occludes) return q; return null; };

    // 1. One material per look (outside occluders, which own their clones).
    const canon = new Map();
    const keyOf = m => [m.type, m.color && m.color.getHex(), m.emissive && m.emissive.getHex(), m.emissiveIntensity,
        m.roughness, m.metalness, m.opacity, m.transparent, m.side, m.map && m.map.uuid, m.flatShading, m.vertexColors,
        m.depthWrite, m.alphaTest, m.clearcoat, m.transmission].join('|');
    root.traverse(o => {
        if (!o.isMesh || Array.isArray(o.material) || liveMats.has(o.material) || isMoving(o) || occluderOf(o)) return;
        const k = keyOf(o.material);
        const c = canon.get(k);
        if (!c) canon.set(k, o.material);
        else if (c !== o.material) o.material = c;
    });

    // 2. Merge by material and cell, within `root` and within each occluder.
    root.updateMatrixWorld(true);
    const scopes = new Map();   // scope object → Map(key → [meshes])
    root.traverse(o => {
        if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material)) return;
        if (isMoving(o) || o.material.transparent || !o.geometry || !o.geometry.isBufferGeometry) return;
        if (!o.geometry.attributes.position) return;
        const scope = occluderOf(o) || root;
        const wp = o.getWorldPosition(new THREE.Vector3());
        const cell = scope === root ? `${Math.floor(wp.x / CELL)},${Math.floor(wp.z / CELL)}` : '';
        const key = `${o.material.uuid}|${o.castShadow ? 1 : 0}${o.receiveShadow ? 1 : 0}|${cell}`;
        if (!scopes.has(scope)) scopes.set(scope, new Map());
        const m = scopes.get(scope);
        if (!m.has(key)) m.set(key, []);
        m.get(key).push(o);
    });
    let merged = 0, removed = 0;
    const inv = new THREE.Matrix4(), mtx = new THREE.Matrix4(), nmat = new THREE.Matrix3();
    scopes.forEach((groups, scope) => {
        scope.updateMatrixWorld(true);
        inv.copy(scope.matrixWorld).invert();
        groups.forEach(list => {
            if (list.length < 2) return;
            const mat = list[0].material;
            const needUv = !!(mat.map || mat.normalMap || mat.emissiveMap || mat.roughnessMap);
            const needCol = !!mat.vertexColors;
            const parts = [];
            for (const o of list) {
                let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
                if (!g.attributes.normal) g.computeVertexNormals();
                if (needUv && !g.attributes.uv) { g.dispose(); return; }        // cannot merge this group safely
                if (needCol && !g.attributes.color) { g.dispose(); return; }
                mtx.multiplyMatrices(inv, o.matrixWorld);
                g.applyMatrix4(mtx);
                parts.push(g);
            }
            const count = parts.reduce((a, g) => a + g.attributes.position.count, 0);
            const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
            const uv = needUv ? new Float32Array(count * 2) : null, col = needCol ? new Float32Array(count * 3) : null;
            let off = 0;
            parts.forEach(g => {
                const n = g.attributes.position.count;
                pos.set(g.attributes.position.array.subarray(0, n * 3), off * 3);
                nor.set(g.attributes.normal.array.subarray(0, n * 3), off * 3);
                if (uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), off * 2);
                if (col) col.set(g.attributes.color.array.subarray(0, n * 3), off * 3);
                off += n;
                g.dispose();
            });
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
            if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
            if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
            geo.computeBoundingSphere();
            const mesh = new THREE.Mesh(geo, mat);
            mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow;
            mesh.userData.merged = list.length;
            scope.add(mesh);
            list.forEach(o => {
                o.parent && o.parent.remove(o);
                if (!_SHARED_GEOS.has(o.geometry)) { try { o.geometry.dispose(); } catch (e) {} }
                removed++;
            });
            merged++;
        });
    });
    // Groups left empty by the merge are dead weight in every traversal.
    const empties = [];
    root.traverse(o => { if (o !== root && o.isGroup && !o.children.length && !moving.has(o) && !(o.userData && o.userData.occludes)) empties.push(o); });
    empties.forEach(o => o.parent && o.parent.remove(o));

    const after = { meshes: 0, materials: new Set() };
    root.traverse(o => { if (o.isMesh) { after.meshes++; after.materials.add(o.material); } });
    return { meshesBefore: before.meshes, meshesAfter: after.meshes, materialsBefore: before.materials.size,
             materialsAfter: after.materials.size, mergedGroups: merged, removed };
}

// BATTERY SAVER: no shadow map (every caster is drawn twice without it) and
// the board held at 1× resolution. Toggling shadows needs every material's
// shader rebuilt once, which is a single hitch when the setting changes.
let _batteryOn = null, _batteryWasOn = false;
function _applyBatterySaver(s) {
    if (!renderer) return;
    const on = !!s.batterySaver;
    if (on === _batteryOn) return;
    _batteryOn = on;
    renderer.shadowMap.enabled = !on;
    if (scene) scene.traverse(o => {
        if (!o.material) return;
        (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m.needsUpdate = true; });
    });
    // On: 1×. Off again: back to the device's own ratio, and the adaptive
    // ladder takes it down from there if the frame rate asks.
    const want = on ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    if (_quality.ratio !== want && (on || _batteryWasOn)) {
        _quality.ratio = want; _quality.drops = 0; _quality.since = 0;
        renderer.setPixelRatio(want);
        renderer.setSize(Math.max(window.innerWidth || 300, 300), Math.max(window.innerHeight || 500, 500));
    }
    _batteryWasOn = on;
}

// ============================================================
// CITY CIRCUIT SCENE ENVIRONMENT
// ============================================================

let _cityEnvGroup = null;
let _CM = null; // city materials

function _initCityMaterials() {
    return {
        // With the board look's linear lighting, plain 0x282828 went to tar;
        // a cool slate asphalt and a warmer kerb stone keep the streets apart.
        asphalt:    new THREE.MeshStandardMaterial({ color: Look.LOOK ? 0x30333b : 0x282828, roughness: 0.95, metalness: 0.0 }),
        // What the city is BUILT ON, as opposed to what it is paved with. When
        // the districts were one solid band this was never visible and could
        // safely be asphalt too; now that there is ground between them, a road
        // the same colour as the gaps between roads is no road at all.
        ground:     new THREE.MeshStandardMaterial({ color: 0x232833, roughness: 0.98 }),
        concrete:   new THREE.MeshStandardMaterial({ color: 0x8a8680, roughness: 0.85 }),
        sidewalk:   new THREE.MeshStandardMaterial({ color: Look.LOOK ? 0xc4b9a4 : 0xb0a898, roughness: 0.80 }),
        grass:      new THREE.MeshStandardMaterial({ color: 0x3d8a28, roughness: 0.95 }),
        water:      new THREE.MeshPhysicalMaterial({ color: 0x3399cc, transparent: true, opacity: 0.72, roughness: 0.08, metalness: 0.2 }),
        treeTrunk:  new THREE.MeshStandardMaterial({ color: 0x5a3010, roughness: 0.9 }),
        treeLeaf:   new THREE.MeshStandardMaterial({ color: 0x2a7a18, roughness: 0.9 }),
        bench:      new THREE.MeshStandardMaterial({ color: 0x8a6030, roughness: 0.8 }),
        benchMetal: new THREE.MeshStandardMaterial({ color: 0x555555, metalness: 0.7, roughness: 0.4 }),
        lampPole:   new THREE.MeshStandardMaterial({ color: 0x888888, metalness: 0.8, roughness: 0.3 }),
        lampGlow:   new THREE.MeshStandardMaterial({ color: 0xffffcc, emissive: 0xffff44, emissiveIntensity: 1.0 }),
        // The plot buildings' own colours live in CityKit.js, in their vertices.
    };
}

// Direction from origin outward through pos (XZ plane)
function _outwardDir(pos) {
    const d = new THREE.Vector3(pos.x, 0, pos.z);
    if (d.lengthSq() < 0.001) d.set(1, 0, 0);
    return d.normalize();
}

// Rotation so a building's +Z face points toward origin
function _facingAngle(pos) {
    return Math.atan2(-pos.x, -pos.z);
}

// ---- Ground ----

// Pavement tints, so the four districts differ in what they are MADE of and
// not only in what has been built on them. Deliberately close in value — the
// districts are told apart by shape first; this is the second signal, not the
// first.
let _DISTRICT_GROUND = {};

function _buildDistrictGroundMaterials() {
    const pave = (c, key) => new THREE.MeshStandardMaterial({ color: _lookOf(key)?.pave ?? c, roughness: 0.9 });
    _DISTRICT_GROUND = {
        // Darker than they look written down. The city's key light is strong
        // and these are large flat areas facing straight up at it, so a stone
        // that reads as mid-grey on paper renders as white and swallows the
        // buildings standing on it.
        fin:  { pave: pave(0x5c6470, 'fin') },   // clean grey stone
        ba:   { pave: pave(0x463c33, 'ba') },   // stained brick dust
        shop: { pave: pave(0x6b5563, 'shop') },   // promenade paving, faintly pink
        ind:  { pave: pave(0x565139, 'ind') },   // dirty concrete
    };
}

/**
 * A flat road surface that follows a curve.
 *
 * Given the centre line and a width, this walks the points, works out which way
 * is sideways at each one, and emits a strip. It is the only way to get a road
 * that actually sits under the tiles: a RingGeometry can only ever be a circle,
 * which is precisely why the old ground forced every district to be one.
 *
 * Corners on a tight curve overlap slightly on the inside. At these widths and
 * radii that is invisible and cheaper than mitring every joint.
 */
function _ribbon(points, width, material, y) {
    const half = width / 2;
    const pos = [], idx = [];
    for (let i = 0; i < points.length; i++) {
        // The tangent, from whichever neighbours exist.
        const a = points[Math.max(0, i - 1)];
        const b = points[Math.min(points.length - 1, i + 1)];
        const tx = b.x - a.x, tz = b.z - a.z;
        const len = Math.hypot(tx, tz) || 1;
        // Sideways is the tangent turned a quarter turn in the XZ plane.
        const nx = -tz / len * half, nz = tx / len * half;
        let lx = points[i].x + nx, lz = points[i].z + nz, rx = points[i].x - nx, rz = points[i].z - nz;
        // On a bend tighter than the half-width the inside edge would step
        // BACKWARDS and fold the strip over itself (a face-down quad: a hole).
        // Hold that edge where it was instead; the quad just narrows.
        if (i > 0) {
            const k = pos.length - 6;
            if ((lx - pos[k]) * tx + (lz - pos[k + 2]) * tz < 0) { lx = pos[k]; lz = pos[k + 2]; }
            if ((rx - pos[k + 3]) * tx + (rz - pos[k + 5]) * tz < 0) { rx = pos[k + 3]; rz = pos[k + 5]; }
        }
        pos.push(lx, y, lz);
        pos.push(rx, y, rz);
        if (i < points.length - 1) {
            const k = i * 2;
            idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    return mesh;
}

/** Where a district's lobe meets the city — end 0 is its start, end 1 its finish. */
function _lobeEnd(run, end) {
    return lobeSamples(run, 1)[end ? 1 : 0];
}

// Lane markings along a road, spaced by arc length so the dashes stay evenly
// spread whether the curve is bowing out or tucking in.
function _dashesAlong(points) {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.12 });
    const STEP = 5.5;
    let carried = 0;
    for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const seg = Math.hypot(b.x - a.x, b.z - a.z);
        carried += seg;
        if (carried < STEP || seg < 0.001) continue;
        carried = 0;
        const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 2.2), mat);
        dash.rotation.x = -Math.PI / 2;
        dash.rotation.z = -Math.atan2(b.z - a.z, b.x - a.x) + Math.PI / 2;
        dash.position.set((a.x + b.x) / 2, CITY_GROUND.surface, (a.z + b.z) / 2);
        _cityEnvGroup.add(dash);
    }
}

// City blocks, seen from above, drawn once and tiled across the ground.
//
// The disc the city stands on was one flat colour, and most of it is visible:
// the four district arcs and the ring road cover maybe a third of the board and
// everything between them was an empty slab. From the map view — which is the
// shot a player uses to decide where to go — the board read as four islands on
// a plate rather than as a city with roads through it.
let _blockTex = null;
function _cityBlockTexture() {
    if (_blockTex || typeof document === 'undefined') return _blockTex;
    // THE GROUND BETWEEN THE DISTRICTS IS THE REST OF THE CITY.
    //
    // It used to be four flat squares on a flat field, a few percent apart in
    // tone. From the street that is fine — you are looking at buildings — but
    // from the map view, which is where anybody actually reads the board, the
    // whole area between the four districts was a grey disc with a suggestion
    // of a grid on it, and the city stopped existing anywhere the tiles did
    // not go.
    //
    // Same idea, drawn properly: a street grid with centre lines, blocks in a
    // spread of tones rather than two, and the occasional park and reservoir
    // so the eye has something to land on. Still one 256px canvas, still
    // multiplied by nothing, still costs one texture.
    const S = 256;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');

    // Asphalt underneath — everything else is a block sitting on it.
    g.fillStyle = '#2a2f3d'; g.fillRect(0, 0, S, S);

    // Six blocks per tile rather than four, and the texture repeated four
    // times rather than six: the same block size on the ground, but the
    // REPEAT is much less frequent, which is what stops a lattice appearing.
    const N = 6, CELL = S / N;
    for (let bx = 0; bx < N; bx++) {
        for (let by = 0; by < N; by++) {
            const n = _sr(bx * 31 + by * 17);
            const pad = 5 + n * 4;
            const x = bx * CELL + pad, y = by * CELL + pad;
            const w = CELL - pad * 2, h = CELL - pad * 2;
            // The first draft of this made one block in six a park and one in
            // eight a reservoir, at full saturation. Tiled six times across the
            // disc that is thirty-six bright green squares in a regular lattice
            // — the ground stopped reading as a city and started reading as a
            // quilt, and at street level the parks sat in the roadway like
            // pasted-on lawn. They are BACKGROUND. One of each per texture at
            // most, and close enough in tone to the blocks that they read as
            // variation rather than as decoration.
            if (n > 0.955) {
                // A reservoir — the only cool note down there.
                g.fillStyle = '#2c3a4a'; g.fillRect(x, y, w, h);
                g.fillStyle = 'rgba(150,190,225,.10)';
                for (let k = 0; k < 3; k++) g.fillRect(x + 3, y + 5 + k * 7, w - 6, 1.5);
            } else if (n > 0.90) {
                // A park.
                g.fillStyle = '#36423a'; g.fillRect(x, y, w, h);
                g.fillStyle = 'rgba(120,160,110,.16)';
                for (let k = 0; k < 4; k++) {
                    const tx = x + 4 + _sr(bx * 7 + by * 13 + k) * (w - 8);
                    const ty = y + 4 + _sr(bx * 11 + by * 5 + k) * (h - 8);
                    g.beginPath(); g.arc(tx, ty, 2.2, 0, Math.PI * 2); g.fill();
                }
            } else {
                // An ordinary block. Four tones rather than two, and a couple
                // of rooftop marks so it is not a plain rectangle from above.
                const tone = ['#333a4d', '#2f3646', '#39415670', '#353d51'][Math.floor(n * 4) % 4];
                g.fillStyle = tone; g.fillRect(x, y, w, h);
                g.fillStyle = 'rgba(255,255,255,.045)';
                g.fillRect(x + 2, y + 2, w - 4, 3);
                if (n > 0.45) g.fillRect(x + w * 0.55, y + 6, w * 0.3, h * 0.35);
            }
        }
    }

    // Street centre lines, down the middle of every road the blocks left. This
    // is the detail that makes it read as STREETS rather than as gaps.
    g.strokeStyle = 'rgba(214,224,240,.20)';
    g.lineWidth = 1;
    g.setLineDash([6, 7]);
    for (let i = 0; i < N; i++) {
        const at = i * CELL;
        g.beginPath(); g.moveTo(at, 0); g.lineTo(at, S); g.stroke();
        g.beginPath(); g.moveTo(0, at); g.lineTo(S, at); g.stroke();
    }
    g.setLineDash([]);

    _blockTex = new THREE.CanvasTexture(c);
    _blockTex.wrapS = _blockTex.wrapT = THREE.RepeatWrapping;
    // Fewer repeats than the old 9×: at 9 the grid was finer than the roads
    // the board itself is made of, which made it read as wallpaper; at 6 the
    // tile itself became legible and read as a quilt. Four, with more blocks
    // inside each tile, is the size where it is a city.
    _blockTex.repeat.set(4, 4);
    _blockTex.anisotropy = 4;
    return _blockTex;
}

function _buildCityGround() {
    _buildDistrictGroundMaterials();
    // The ground the whole city stands on.
    const groundTex = _cityBlockTexture();
    if (groundTex && !_CM.ground.map) {
        _CM.ground.map = groundTex;
        // A map is MULTIPLIED by the material's colour, and this material's is
        // 0x232833. Times a texture that is itself dark, the blocks came out
        // black on black and the ground looked exactly as flat as before. The
        // texture carries the colour now; the material gets out of its way.
        _CM.ground.color.set(0xffffff);
        _CM.ground.needsUpdate = true;
    }
    const base = new THREE.Mesh(new THREE.CircleGeometry(130, 64), _CM.ground);
    base.rotation.x = -Math.PI / 2;
    base.position.y = CITY_GROUND.base;
    base.receiveShadow = true;
    _cityEnvGroup.add(base);

    // Center park (grass)
    const park = new THREE.Mesh(new THREE.CircleGeometry(20, 32), _CM.grass);
    park.rotation.x = -Math.PI / 2;
    park.position.y = CITY_GROUND.walk;
    _cityEnvGroup.add(park);

    // Sidewalk ring around park
    const sw1 = new THREE.Mesh(new THREE.RingGeometry(20, 24, 64), _CM.sidewalk);
    sw1.rotation.x = -Math.PI / 2; sw1.position.y = CITY_GROUND.walk;
    _cityEnvGroup.add(sw1);

    // Road ring (ring road band)
    const road1 = new THREE.Mesh(new THREE.RingGeometry(24, 42, 64), _CM.asphalt);
    road1.rotation.x = -Math.PI / 2; road1.position.y = CITY_GROUND.road;
    _cityEnvGroup.add(road1);

    // ---- The districts -------------------------------------------------
    //
    // This used to be three concentric rings: a sidewalk band, one wide road
    // band, an outer sidewalk. Four districts sat on the same band and were
    // told apart only by the colour of the buildings standing on them, which is
    // why the board read as a bullseye rather than as a city.
    //
    // Now each district gets its own road, drawn along the lobe its tiles
    // actually sit on, with its own pavement either side. The gaps between
    // them are real gaps — you can see the ground between the Financial
    // District and the Back Alley — and the ring road in the middle is the one
    // thing that touches all four.
    districtRuns().forEach(run => {
        const pts = lobeSamples(run, 56);
        const tint = _DISTRICT_GROUND[run.ids[0].split('_')[0]] || {};
        const pave = _ribbon(pts, 23, tint.pave || _CM.sidewalk, CITY_GROUND.pave);
        pave.userData.followsSpaces = true;         // the map editor draws this itself
        _cityEnvGroup.add(pave);
        // No asphalt or lane markings under a district: _buildDistrictSurfaces
        // lays a slab per tile on top of this, and a road nobody can see is
        // just triangles. The pavement is the part that shows, and its job is
        // to draw the district's outline on the ground.
    });

    // Ring spaces a layout moved off the ring's band get asphalt under them:
    // the ring road is a fixed circle, so a stretch through moved spaces is
    // laid along them.
    ActiveMap.roads().filter(r => r.district === ActiveMap.hubKey() && r.nodes.some(id => _movedSpaces.has(id)))
        .forEach(r => {
            const pts = CityKit.roadCurve(r.nodes.map(id => { const v = getPos(id); return [v.x, v.z]; }), r.nodes.length * 8);
            const strip = _ribbon(pts, 10, _CM.asphalt, CITY_GROUND.road);
            strip.userData.followsSpaces = true;
            _cityEnvGroup.add(strip);
        });

    // ---- The spurs -------------------------------------------------------
    //
    // Four short roads from the ring out to where each district begins. The
    // junctions were always there in the graph — turning off the ring into a
    // district is the whole decision the board is built around — but on a solid
    // band there was nothing to see, so the choice had no place attached to it.
    districtRuns().forEach(run => {
        [0, 1].forEach(end => {
            const outer = _lobeEnd(run, end);
            const inner = outer.clone().normalize().multiplyScalar(34);
            _cityEnvGroup.add(_ribbon([inner, outer], 11, _CM.sidewalk, CITY_GROUND.walk));
            _cityEnvGroup.add(_ribbon([inner, outer], 6, _CM.asphalt, CITY_GROUND.road));
        });
    });

    // Road markings on ring road — dashed center line (white segments)
    const dashMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.15 });
    const dashCount = 32;
    for (let i = 0; i < dashCount; i++) {
        const angle = (i / dashCount) * Math.PI * 2;
        const dashGeo = new THREE.PlaneGeometry(0.25, 2.5);
        const dash = new THREE.Mesh(dashGeo, dashMat);
        dash.rotation.x = -Math.PI / 2;
        dash.rotation.z = -angle;
        dash.position.set(Math.cos(angle) * 33, CITY_GROUND.surface, Math.sin(angle) * 33);
        _cityEnvGroup.add(dash);
    }
}

// ---- Center plaza (fountain + park) ----

function _buildCityCenter() {
    // The fountain, eight park trees and four benches facing the fountain
    // (CityKit.js). A full layout places these itself.
    if (_fullLayout()) return;
    _cityEnvGroup.add(CityKit.fountainPiece());
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        _cityEnvGroup.add(CityKit.tree(new THREE.Vector3(Math.cos(a) * 14, 0, Math.sin(a) * 14)));
    }
    for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const b = CityKit.benchPiece();
        b.position.set(Math.cos(a) * 10, 0, Math.sin(a) * 10);
        b.rotation.y = a + Math.PI;
        _cityEnvGroup.add(b);
    }
}

// DISTRICT LOOKS. A hand-made layout may override a district's sky, haze,
// pavement, paving slabs, light and particles (`looks`, src/config/layouts);
// the board reads its looks through these, merged over DISTRICT_BIOMES. The
// minigame sets keep the built-in biomes.
function _lookOf(key) { return layoutFor(ActiveMap.id())?.looks?.[key] || null; }
function _look(key) {
    const base = DISTRICT_BIOMES[key], o = _lookOf(key);
    if (!base || !o) return base;
    const sky = {};
    for (const k of ['bgTop', 'bgBot', 'fog']) if (o[k]) sky[k] = o[k];
    return { ...base, ...sky,
             light: base.light && o.light ? { ...base.light, ...o.light } : base.light,
             motes: base.motes && o.motes ? { ...base.motes, ...o.motes } : base.motes };
}

// A layout that places everything (version 2: buildings, landmarks and the
// street pieces), in which case the automatic dressing passes stand aside.
function _fullLayout() {
    const l = layoutFor(ActiveMap.id());
    return l && l.version >= 2 ? l : null;
}

// ---- Street lamps ----

function _buildStreetLamps() {
    // The hub's own nodes, whatever this board calls them. This used to be
    // City's twenty ring-road ids written out, which is a list that cannot be
    // right on two boards at once.
    const hubNodes = _districtNodes(ActiveMap.hubKey());
    if (!hubNodes.length) return;
    // A city has electric lamps; Perdition has lantern posts, and a shorter
    // hub ring means every node gets one rather than every other.
    if (_fullLayout()) return;
    const post = _isClover() ? _mkLanternPost : () => CityKit.lampPiece();
    const every = hubNodes.length > 14 ? 2 : 1;
    const reach = _isClover() ? 5 : 6;
    hubNodes.forEach((id, idx) => {
        if (idx % every !== 0) return;
        const pos = getPos(id).clone();
        const out = _outwardDir(pos);
        [reach, -reach].forEach(d => {
            const at = pos.clone().addScaledVector(out, d);
            at.y = 0;
            const lp = post(at);
            if (!_isClover()) lp.position.copy(at);
            _cityEnvGroup.add(lp);
        });
    });
}

// ---- Small helpers ----




// ---- District buildings ----

// The five plot buildings are modelled in CityKit.js: bevelled, vertex-
// coloured, three draw calls each however much detail they carry.
const _kitLive = e => _cityLive.push(e);

// ============================================================
// NOTHING STANDS BETWEEN YOU AND YOUR PIECE
// ============================================================
// The city is built close to the road on purpose — a board you look down at
// from orbit is a diagram, not a place — but "close" and "in the way" are one
// bad camera angle apart. On the ring road especially the follow camera sits
// outside the circle looking in, so the block on the near side of the street is
// squarely between the lens and the token, and the player is steering something
// they cannot see.
//
// Moving the buildings back is the wrong fix twice over: far enough to never
// occlude is far enough to look like a ring road through a car park, and it
// cannot work anyway because the camera swings. So the buildings stay where
// they are and GET OUT OF THE WAY instead — anything between the camera and the
// active token fades to a ghost and comes back the moment the shot clears.
//
// A cylinder rather than a ray: a token is not a point, and a corner clipping
// the edge of the frame is as bad as a wall across it.
const OCCLUDE_R    = 4.2;    // world units either side of the camera→token line
const OCCLUDE_MIN  = 0.20;   // how solid a faded prop stays — never invisible,
                             // because a building that vanishes reads as a bug
const OCCLUDE_RATE = 5.5;    // how fast it fades, per second

const _occTmpA = new THREE.Vector3();

function _fadeOccluders(dt) {
    if (!_cityEnvGroup || !camera) return;
    const p = state.players[state.activePlayer];
    const token = p && p.mesh ? p.mesh.position : null;
    const k = Math.min(1, OCCLUDE_RATE * dt);

    _cityEnvGroup.children.forEach(m => {
        if (!m.userData || !m.userData.occludes) return;
        let want = 1;
        if (token) {
            // Only things actually BETWEEN the two — a building behind the
            // token is part of the backdrop and must not flicker. Measured on
            // the ground plan, against the sight line's height there: a tower
            // is a column, and measuring from its foot let a 34 m tower the
            // camera stood inside stay solid because its foot was far below.
            const c = camera.position, r = m.userData.occR || 0;
            const ax = token.x - c.x, az = token.z - c.z;
            const len = Math.sqrt(ax * ax + az * az) || 1e-6;
            const along = ((m.position.x - c.x) * ax + (m.position.z - c.z) * az) / len;
            if (along < len && along > -r) {
                const t = Math.max(0, Math.min(1, along / len));
                const dx = c.x + ax * t - m.position.x, dz = c.z + az * t - m.position.z;
                const lineY = c.y + (token.y - c.y) * t;
                if (dx * dx + dz * dz < (OCCLUDE_R + r) * (OCCLUDE_R + r) &&
                    lineY < m.position.y + (m.userData.occH === undefined ? 1e9 : m.userData.occH)) {
                    want = OCCLUDE_MIN;
                }
            }
        }
        const cur = m.userData.occNow === undefined ? 1 : m.userData.occNow;
        const next = cur + (want - cur) * k;
        if (Math.abs(next - cur) < 0.002 && (next > 0.995 || next < OCCLUDE_MIN + 0.005)) {
            m.userData.occNow = next;
            return;                                  // settled; nothing to write
        }
        m.userData.occNow = next;
        // The materials this building OWNS. A building is a Group — it has no
        // `.material` of its own, which is what the first version of this
        // reached for, so it wrote opacity onto `undefined` and nothing ever
        // faded. And its meshes share the district materials with every other
        // building on the street, so writing to those would have ghosted the
        // whole district at once. _canOcclude clones them per building; this
        // walks that list.
        const mats = m.userData.occMats;
        if (!mats) return;
        // Only pay for transparency while it is actually being used: a
        // transparent material is sorted every frame and the city has
        // hundreds of them.
        const solid = next > 0.995;
        for (let i = 0; i < mats.length; i++) {
            const mat = mats[i];
            if (mat.transparent === solid) { mat.transparent = !solid; mat.needsUpdate = true; }
            mat.opacity = next;
            mat.depthWrite = solid;
        }
    });
}

/**
 * Mark a prop as something the camera may need to see past, and say how wide it
 * is so the test can account for its footprint rather than its centre.
 */
function _canOcclude(mesh, radius) {
    if (!mesh) return mesh;
    mesh.userData = mesh.userData || {};
    mesh.userData.occludes = true;
    mesh.userData.occR = radius || 0;
    mesh.userData.occNow = 1;
    // How tall it stands, so the fade can tell a sight line passing over it
    // from one passing through it. Once, at build; never per frame.
    mesh.updateWorldMatrix(true, true);
    const bb = new THREE.Box3().setFromObject(mesh);
    mesh.userData.occH = bb.isEmpty() ? 0 : bb.max.y - mesh.getWorldPosition(_occTmpA).y;

    // GIVE IT ITS OWN MATERIALS. The district materials in _CM are shared by
    // every building on the street — the whole point of them — so fading "this
    // building" through a shared material would fade the entire district. One
    // clone per unique material per building, collected once here so the
    // per-frame path is a flat array walk rather than a traverse.
    const owned = [];
    const seen = new Map();
    mesh.traverse(n => {
        if (!n.material) return;
        const list = Array.isArray(n.material) ? n.material : [n.material];
        const next = list.map(mat => {
            if (!mat) return mat;
            if (!seen.has(mat)) {
                const c = mat.clone();
                seen.set(mat, c);
                owned.push(c);
                _occOwned.push(c);
            }
            return seen.get(mat);
        });
        n.material = Array.isArray(n.material) ? next : next[0];
    });
    mesh.userData.occMats = owned;
    // Anything that animates one of those materials (a blinking beacon, a
    // neon tube) must animate the clone the mesh now draws with. It used to
    // keep the original, so the skyscrapers' aircraft lights never blinked.
    if (seen.size) _cityLive.forEach(e => {
        if (e.mat && seen.has(e.mat)) e.mat = seen.get(e.mat);
        if (Array.isArray(e.parts)) e.parts = e.parts.map(x => (x && x.isMaterial && seen.has(x)) ? seen.get(x) : x);
    });
    return mesh;
}

// Every material cloned for a fadeable prop, so a map rebuild can hand them
// back rather than leaving one set per City Circuit match on the GPU.
const _occOwned = [];
function _disposeOccluderMaterials() {
    _occOwned.forEach(m => { try { m.dispose(); } catch (e) {} });
    _occOwned.length = 0;
}

// ---- Background skyline ----

// A window grid, drawn once and shared by every tower on the horizon.
//
// The skyline was thirty untextured boxes, and at any camera angle that put the
// horizon in shot they read as coloured cardboard standing on end — the one
// part of the city with no detail at all, in the part of the frame that has the
// most sky behind it. One 32×64 canvas fixes all thirty for the cost of a
// single texture: lit and unlit windows, tiled up each face.
let _skylineTex = null;
function _skylineTexture() {
    if (_skylineTex || typeof document === 'undefined') return _skylineTex;
    const c = document.createElement('canvas');
    c.width = 32; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 32, 64);
    // Four windows across, sixteen up. About a third are lit, which is what a
    // city looks like and also what stops the grid reading as a regular
    // pattern — a fully lit tower is a chequerboard.
    for (let row = 0; row < 16; row++) {
        for (let col = 0; col < 4; col++) {
            const lit = _sr(row * 41 + col * 7 + 3) < 0.34;
            g.fillStyle = lit ? '#fff3c4' : '#6f7c93';
            g.fillRect(col * 8 + 2, row * 4 + 1, 4, 2);
        }
    }
    _skylineTex = new THREE.CanvasTexture(c);
    _skylineTex.wrapS = _skylineTex.wrapT = THREE.RepeatWrapping;
    _skylineTex.magFilter = THREE.NearestFilter;
    return _skylineTex;
}

function _buildBackgroundSkyline() {
    const count = 34;
    const tex = _skylineTexture();
    // The horizon is not four districts, it is the rest of the city. Its
    // colours are muted versions of theirs — a tower two hundred units away
    // that is as saturated as the one you are standing next to is the single
    // strongest cue that a scene has no depth in it, and no amount of fog
    // rescues a full-strength magenta slab.
    const tints = [0x6f8199, 0x7d6f86, 0x8a7f74, 0x6b7d8a, 0x84758c];
    const mats = tints.map(c => new THREE.MeshStandardMaterial({
        color: c, roughness: 0.85, metalness: 0.05,
        map: tex || null, emissive: 0xffe6a8, emissiveIntensity: 0.30,
        emissiveMap: tex || null,
    }));
    for (let i = 0; i < count; i++) {
        // Jitter, so it is a skyline and not a picket fence. The old ring put a
        // tower at every exact 12° and cycled four radii and ten heights in
        // lockstep, which from a low camera is a fence with a sawtooth top.
        const angle = (i / count) * Math.PI * 2 + (_sr(i * 3 + 1) - 0.5) * 0.16;
        const r = 96 + _sr(i * 5 + 2) * 34;
        const pos = new THREE.Vector3(Math.cos(angle) * r, 0, Math.sin(angle) * r);
        // Mostly mid-rise with a few real towers, rather than an even spread.
        const tall = _sr(i * 7 + 4) > 0.78;
        const h = tall ? 34 + _sr(i * 11 + 5) * 26 : 11 + _sr(i * 13 + 6) * 18;
        const w = 5 + _sr(i * 17 + 7) * 5;
        const d = 5 + _sr(i * 19 + 8) * 4;
        const mat = mats[i % mats.length].clone();
        // One texture, many towers: the repeat is per-material so a tall tower
        // gets more rows of windows rather than four stretched ones.
        if (tex) {
            mat.map = tex.clone(); mat.map.needsUpdate = true;
            mat.map.repeat.set(Math.max(1, Math.round(w / 5)), Math.max(2, Math.round(h / 6)));
            mat.emissiveMap = mat.map;
        }
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        mesh.position.copy(pos); mesh.position.y = h / 2;
        // SQUARE TO THE CITY, NOT TO NOTHING.
        //
        // The yaw used to be `_sr(...) * 0.5` — up to 29° of free rotation on
        // every tower, independently. From the street that reads as jitter and
        // is fine; from above, which is how anybody reading the board sees it,
        // thirty-four boxes at thirty-four unrelated angles read as debris
        // orbiting the map rather than as a city around it. Towers face the
        // centre now, with a couple of degrees of slop so it is still a skyline
        // and not a paling fence.
        mesh.rotation.y = -angle + (_sr(i * 23 + 9) - 0.5) * 0.14;
        _cityEnvGroup.add(mesh);
    }
}

// ---- Per-node building placement ----

/**
 * Half the width of what each district puts on a plot, so the setback can be
 * measured to the building's FACE rather than to its origin. Deliberately a
 * table rather than a bounding-box measurement: the meshes are built after the
 * position is chosen, and a generous constant costs a metre of pavement while
 * measuring costs a build-then-move-then-rebuild.
 */
const _FOOTPRINT = {
    ind: 6.5, fin: 5.0, ba: 5.5, shop: 5.0,
    // Star Territory. A false-front store is narrow, a barn is not, and nothing
    // in the Badlands is a building at all — it is a rock, and rocks are wide.
    hub: 4.8, rail: 6.0, mine: 5.5, ranch: 6.5, bad: 5.5,
};

function _footprintHalf(district, isHQ) {
    const base = _FOOTPRINT[district] ?? 4.5;           // ring / civic
    return isHQ ? base * 1.35 : base;
}

// What each region builds on its plots. A missing entry means the region puts
// nothing beside the road, which is a legitimate answer and used to be an
// unreachable `default: return`.
const _PLOT_BUILDER = {
    fin:  (pos, isHQ) => CityKit.tower(pos, isHQ, { live: _kitLive }),
    ba:   (pos, isHQ) => CityKit.walkup(pos, isHQ),
    shop: (pos, isHQ) => CityKit.shopfront(pos, undefined, isHQ),
    ind:  (pos, isHQ) => CityKit.works(pos, isHQ),
    ring: (pos)       => CityKit.civic(pos) || CityKit.tree(pos),   // one plot in four is a tree
    // ---- Star Territory ----
    hub:   (pos, _h, seed) => _mkFalseFront(pos, seed),
    rail:  (pos, _h, seed) => _mkRailShed(pos, seed),
    mine:  (pos, _h, seed) => _mkMineWorks(pos, seed),
    ranch: (pos, _h, seed) => _mkRanchBuilding(pos, seed),
    bad:   (pos, _h, seed) => _mkBadlandsRock(pos, seed),
};

// A hand-made layout (the map editor's) places every building and landmark
// itself; see src/config/layouts.
function _placeLayout(layout) { _settleLog.length = 0; _placeItems(layout.items, _cityEnvGroup, 0, { live: _kitLive, clear: 'graph' }); }

function _placeItems(items, parent, y, opts) {
    const segs = opts.clear ? _trackSegments(opts.clear === 'path' ? hbdPositions : null) : null;
    const placed = [];
    items.forEach(it => {
        const M = CityKit.MODELS[it.model];
        const g = CityKit.buildModel(it, opts);
        if (!M || !g) return;
        const scale = it.scale || 1;
        g.position.set(it.x, y, it.z);
        g.rotation.y = it.rotY || 0;
        g.scale.setScalar(scale);
        // Plot buildings get out of the camera's way like the automatic ones;
        // landmarks stand far enough back that they never did.
        if (M.occlude) _canOcclude(g, M.half * (it.hq ? 1.35 : 1) * scale);
        parent.add(g);
        if (opts.island) _keepOnIsland(g, parent, segs);
        if (segs) { _kerbAlign(g, parent, segs); _clearOfTrack(g, parent, segs); }
        if (g.parent) placed.push(g);
    });
    if (opts.island) _clearLandmarkPlots(placed, parent);
    if (opts.clear) _separateScenery(placed, parent, segs);
    // The last word, on the pieces as they are drawn (SceneryClear.js): spans
    // across the road clear of the tiles, everything else off the road, the
    // tiles and the spans.
    if (opts.clear === 'graph') _settleLog.push(...settleScenery(placed, parent, {
        roads: ActiveMap.roads().map(r => ({ district: r.district, pts: r.nodes.map(id => getPos(id)) })),
        tiles: Object.keys(ActiveMap.graph()).filter(id => !ActiveMap.isJunction(id) && nodePositions.has(id)).map(id => getPos(id)),
        // The pieces a space stands beside it: a shop's stall.
        pieces: Object.values(ActiveMap.graph()).filter(n => n.type === 'shop' && nodePositions.has(n.id)).map(n => _shopStallSpot(n.id)),
    }));
}
const _settleLog = [];
/** What SceneryClear moved, turned or took out on the board now standing (QA). */
export function settleReport() { return _settleLog.slice(); }

// ---- Track clearance ----
//
// The layouts come out of the map editor, and the editor lets a prop sit
// wherever it was dropped. Seventeen of them ended up on the road itself: a
// kiosk, a stack of crates, cones and bollards standing where a token walks, a
// market table a token stood inside. The audit (qa/cityaudit.js) found them;
// this keeps them out for every layout, including the next one somebody draws.
//
// The road is a corridor: CLEAR_RAD either side of every edge of the board
// graph (a tile is 1.6 across, plus the room the seats spread into), from just
// above the tile to CLEAR_HEAD (the tallest token). A piece of scenery with any
// part inside it is slid straight out, away from the nearest edge, until it is
// clear. One that cannot be cleared in a few slides (caught between two roads)
// is taken out rather than left in somebody's way. Spans are left alone: they
// cross the road by design, legs either side and the deck overhead.
const CLEAR_RAD = 2.3, CLEAR_HEAD = 3.2, CLEAR_FOOT = 0.35;
const _trackClearLog = [];
/** What the clearance pass moved or removed on the board now standing (QA). */
export function trackClearReport() { return _trackClearLog.slice(); }

function _trackSegments(points) {
    const segs = [];
    if (points) {
        for (let i = 1; i < points.length; i++) {
            const a = points[i - 1], b = points[i];
            segs.push([a.x, a.y, a.z, b.x, b.y, b.z]);
        }
        return segs;
    }
    const g = ActiveMap.graph() || {};
    Object.values(g).forEach(n => (n.next || []).forEach(m => {
        if (!nodePositions.has(n.id) || !nodePositions.has(m)) return;
        const a = getPos(n.id), b = getPos(m);
        segs.push([a.x, a.y, a.z, b.x, b.y, b.z]);
    }));
    return segs;
}

// Nearest point of the road to (x, z), and the road's height there.
function _nearTrack(x, z, segs) {
    let best = null;
    for (let k = 0; k < segs.length; k++) {
        const s = segs[k];
        const dx = s[3] - s[0], dz = s[5] - s[2];
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (z - s[2]) * dz) / L2));
        const px = s[0] + dx * t, pz = s[2] + dz * t;
        const d = Math.hypot(x - px, z - pz);
        if (!best || d < best.d) best = { d, px, pz, py: s[1] + (s[4] - s[1]) * t, ux: dx / Math.sqrt(L2), uz: dz / Math.sqrt(L2), k, t };
    }
    return best;
}

const _ctV = new THREE.Vector3(), _ctInv = new THREE.Matrix4(), _ctM = new THREE.Matrix4(),
      _ctI = new THREE.Matrix4(), _ctBox = new THREE.Box3(), _ctC = new THREE.Vector3();

// How far the item reaches into the corridor, and which way is out.
function _trackIntrusion(g, parent, segs) {
    parent.updateMatrixWorld(true);
    _ctInv.copy(parent.matrixWorld).invert();
    let worst = 0, ox = 0, oz = 0;
    const test = () => {
        _ctV.applyMatrix4(_ctInv);
        const n = _nearTrack(_ctV.x, _ctV.z, segs);
        if (!n || n.d >= CLEAR_RAD) return;
        if (_ctV.y < n.py + CLEAR_FOOT || _ctV.y > n.py + CLEAR_HEAD) return;
        const depth = CLEAR_RAD - n.d;
        if (depth <= worst) return;
        worst = depth;
        // Straight away from the road. A point right on the centre line has
        // no "away": use the side the item's own origin is on.
        let ax = _ctV.x - n.px, az = _ctV.z - n.pz;
        if (Math.hypot(ax, az) < 1e-3) { ax = g.position.x - n.px; az = g.position.z - n.pz; }
        if (Math.hypot(ax, az) < 1e-3) { ax = g.position.x; az = g.position.z; }
        const L = Math.hypot(ax, az) || 1;
        ox = ax / L; oz = az / L;
    };
    g.traverse(o => {
        if (!o.isMesh || !o.visible || !o.geometry?.attributes?.position) return;
        const pos = o.geometry.attributes.position;
        const step = Math.max(1, Math.floor(pos.count / 240));
        const count = o.isInstancedMesh ? Math.min(o.count, 64) : 1;
        for (let k = 0; k < count; k++) {
            if (o.isInstancedMesh) { o.getMatrixAt(k, _ctI); _ctM.multiplyMatrices(o.matrixWorld, _ctI); }
            else _ctM.copy(o.matrixWorld);
            for (let i = 0; i < pos.count; i += step) {
                _ctV.fromBufferAttribute(pos, i).applyMatrix4(_ctM);
                test();
            }
        }
    });
    return worst > 0 ? { depth: worst, ox, oz } : null;
}

function _clearOfTrack(g, parent, segs) {
    const model = g.userData.kit?.model || '';
    if (model.startsWith('span-')) return;
    g.updateMatrixWorld(true);
    // Cheap first: an item whose whole box is well off the road needs nothing.
    _ctBox.setFromObject(g);
    if (_ctBox.isEmpty()) return;
    _ctBox.getCenter(_ctC);
    const reach = Math.hypot(_ctBox.max.x - _ctBox.min.x, _ctBox.max.z - _ctBox.min.z) / 2;
    _ctC.applyMatrix4(_ctInv.copy(parent.matrixWorld).invert());
    const n0 = _nearTrack(_ctC.x, _ctC.z, segs);
    if (!n0 || n0.d > CLEAR_RAD + reach) return;

    const from = [g.position.x, g.position.z];
    for (let pass = 0; pass < 5; pass++) {
        const hit = _trackIntrusion(g, parent, segs);
        if (!hit) {
            if (pass) _trackClearLog.push({ model, from, to: [g.position.x, g.position.z] });
            return;
        }
        g.position.x += hit.ox * (hit.depth + 0.15);
        g.position.z += hit.oz * (hit.depth + 0.15);
        g.updateMatrixWorld(true);
    }
    if (!_trackIntrusion(g, parent, segs)) {
        _trackClearLog.push({ model, from, to: [g.position.x, g.position.z] });
        return;
    }
    _trackClearLog.push({ model, from, removed: true });
    parent.remove(g);
}

// ---- Scenery that stands inside other scenery ----
//
// The same editor let buildings be dropped into each other: on City Circuit two
// Promenade shops shared a wall's worth of floor and one of them ran into the
// arcade landmark, two Back Alley blocks did the same, and a market stall and a
// kiosk stood half inside a shop. From the street that reads as a building with
// a second one growing out of it, which is the "incomplete structure" look.
//
// Each solid item gets its true footprint (an oriented rectangle, not the box a
// rotated building throws), and any two that overlap are pushed apart along the
// shortest way out. The less important one moves: a prop before a building, a
// building before an HQ, nothing moves a landmark. A moved item is then held to
// the road again, so separating two shops never pushes one into the track.
const _SOLID_SKIP = /lamp|tree|bench|span-|sign|car|ring|decor-|scatter-|fountain/;
const _sepLog = [];
/** What the separation pass moved on the board now standing (QA). */
export function separationReport() { return _sepLog.slice(); }
const _fpV = new THREE.Vector3(), _fpM = new THREE.Matrix4(), _fpInv = new THREE.Matrix4();

function _rank(model, hq) {
    if (model.startsWith('lm-')) return 3;
    if (hq) return 2;
    return model.startsWith('prop-') ? 0 : 1;
}

// The item's footprint in its own unrotated frame, in parent units.
function _footprint(g, parent) {
    parent.updateMatrixWorld(true);
    _fpInv.copy(parent.matrixWorld).invert();
    const r = g.rotation.y, c = Math.cos(r), sn = Math.sin(r);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    g.traverse(o => {
        if (!o.isMesh || !o.geometry) return;
        const m = o.material;
        if (m && m.transparent && m.depthWrite === false) return;   // steam, glow
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox;
        _fpM.multiplyMatrices(_fpInv, o.matrixWorld);
        for (let k = 0; k < 8; k++) {
            _fpV.set(k & 1 ? bb.max.x : bb.min.x, k & 2 ? bb.max.y : bb.min.y, k & 4 ? bb.max.z : bb.min.z).applyMatrix4(_fpM);
            const dx = _fpV.x - g.position.x, dz = _fpV.z - g.position.z;
            const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
            if (lx < x0) x0 = lx; if (lx > x1) x1 = lx;
            if (lz < z0) z0 = lz; if (lz > z1) z1 = lz;
        }
    });
    if (!isFinite(x0)) return null;
    // Centre in the parent frame, axes, and half sizes.
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    return {
        cx: g.position.x + mx * c + mz * sn, cz: g.position.z - mx * sn + mz * c,
        ax: [c, -sn], az: [sn, c], hx: (x1 - x0) / 2, hz: (z1 - z0) / 2,
    };
}

// ---- Kerbside tidy ----
//
// The editor dropped street props at whatever angle and distance the mouse let
// go: dumpsters askew in the middle of a plaza, a kiosk side-on to the road, a
// container ten metres out on its own. From the play camera that reads as
// clutter, not a street. Furniture that belongs to the street (KERB_MODELS)
// and stands within KERB_REACH of the road is turned square to it, long side
// along the kerb and its face to the road, and set on one kerb line just
// outside the clearance corridor. Round things (cones, bollards, steam, lamps)
// have no "square" and are left where they are; so is anything further back,
// which is backdrop. The clearance and separation passes still run after this.
const KERB_MODELS = /^prop-(alley-(dumpster|crates)|market-(kiosk|stall|sandwich)|works-(containers|pipes)|finance-(planter|ticker)|civic-(car|benchbin|hedge))$/;
const KERB_REACH = 9, KERB_GAP = 0.7;
const _kerbLog = [];
/** What the kerbside tidy turned and moved on the board now standing (QA). */
export function kerbReport() { return _kerbLog.slice(); }

function _kerbAlign(g, parent, segs) {
    const model = g.userData.kit?.model || '';
    if (!KERB_MODELS.test(model)) return;
    const n = _nearTrack(g.position.x, g.position.z, segs);
    if (!n || n.d > KERB_REACH || n.d < 1e-3) return;
    const fp = _footprint(g, parent);
    if (!fp) return;
    const from = [g.position.x, g.position.z, g.rotation.y];
    // Toward the road, from the item.
    const tx = (n.px - g.position.x) / n.d, tz = (n.pz - g.position.z) / n.d;
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    let r, depth;
    if (fp.hx >= fp.hz) {
        // Long side is local x: lay it along the road, local +z (its front) to the road.
        r = Math.atan2(-n.uz, n.ux);
        if (Math.sin(r) * tx + Math.cos(r) * tz < 0) r += Math.PI;
        depth = fp.hz;
    } else {
        // Long side is local z (a car): along the road, whichever way is nearer its old heading.
        r = Math.atan2(n.ux, n.uz);
        if (Math.abs(wrap(r + Math.PI - g.rotation.y)) < Math.abs(wrap(r - g.rotation.y))) r += Math.PI;
        depth = fp.hx;
    }
    g.rotation.y = wrap(r);
    // One kerb line: just outside the corridor, whatever the item's depth.
    const want = CLEAR_RAD + depth + KERB_GAP;
    g.position.x = n.px - tx * want;
    g.position.z = n.pz - tz * want;
    g.updateMatrixWorld(true);
    _kerbLog.push({ model, from: from.map(v => +v.toFixed(2)), to: [g.position.x, g.position.z, g.rotation.y].map(v => +v.toFixed(2)) });
}

// Separating-axis test for two footprints: null if they are apart, otherwise the
// shortest push (unit axis, depth) that moves b off a.
function _fpOverlap(a, b) {
    let best = null;
    const dx = b.cx - a.cx, dz = b.cz - a.cz;
    for (const ax of [a.ax, a.az, b.ax, b.az]) {
        const ra = a.hx * Math.abs(ax[0] * a.ax[0] + ax[1] * a.ax[1]) + a.hz * Math.abs(ax[0] * a.az[0] + ax[1] * a.az[1]);
        const rb = b.hx * Math.abs(ax[0] * b.ax[0] + ax[1] * b.ax[1]) + b.hz * Math.abs(ax[0] * b.az[0] + ax[1] * b.az[1]);
        const d = dx * ax[0] + dz * ax[1];
        const depth = ra + rb - Math.abs(d);
        if (depth <= 0) return null;
        if (!best || depth < best.depth) best = { depth, nx: ax[0] * Math.sign(d || 1), nz: ax[1] * Math.sign(d || 1) };
    }
    return best;
}

/**
 * QA: every pair of solid scenery items on the City board whose true footprints
 * still overlap, with how deep. Uses the same footprints as the pass above.
 */
export function sceneryOverlaps() {
    const parent = _cityEnvGroup;
    if (!parent) return [];
    const solid = parent.children.filter(g => g.userData && g.userData.kit && !_SOLID_SKIP.test(g.userData.kit.model || ''))
        .map(g => ({ g, model: g.userData.kit.model, fp: _footprint(g, parent) })).filter(e => e.fp);
    const out = [];
    for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
        const hit = _fpOverlap(solid[i].fp, solid[j].fp);
        if (hit && hit.depth >= 0.05) out.push({
            a: `${solid[i].model}@${solid[i].g.position.x.toFixed(1)},${solid[i].g.position.z.toFixed(1)}`,
            b: `${solid[j].model}@${solid[j].g.position.x.toFixed(1)},${solid[j].g.position.z.toFixed(1)}`,
            depth: +hit.depth.toFixed(2) });
    }
    return out;
}

function _separateScenery(placed, parent, segs) {
    _sepLog.length = 0;
    const solid = placed.filter(g => g.parent === parent).map(g => {
        const k = g.userData.kit || {};
        return { g, model: k.model || '', rank: _rank(k.model || '', k.hq) };
    }).filter(e => e.model && !_SOLID_SKIP.test(e.model));
    solid.forEach(e => { e.fp = _footprint(e.g, parent); });
    for (let round = 0; round < 4; round++) {
        let moved = 0;
        for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
            const A = solid[i], B = solid[j];
            if (!A.fp || !B.fp || A.g.parent !== parent || B.g.parent !== parent) continue;
            const hit = _fpOverlap(A.fp, B.fp);
            if (!hit || hit.depth < 0.05) continue;
            // The less important one moves; on a tie, the smaller.
            const bMoves = B.rank < A.rank || (B.rank === A.rank && B.fp.hx * B.fp.hz <= A.fp.hx * A.fp.hz);
            const mover = bMoves ? B : A, sign = bMoves ? 1 : -1;
            if (mover.rank >= 3) continue;
            const from = mover.from || [mover.g.position.x, mover.g.position.z];
            mover.g.position.x += sign * hit.nx * (hit.depth + 0.25);
            mover.g.position.z += sign * hit.nz * (hit.depth + 0.25);
            mover.g.updateMatrixWorld(true);
            if (segs) _clearOfTrack(mover.g, parent, segs);
            mover.fp = mover.g.parent === parent ? _footprint(mover.g, parent) : null;
            mover.from = from;
            moved++;
        }
        if (!moved) break;
    }
    solid.filter(e => e.from).forEach(e => _sepLog.push({
        model: e.model, from: e.from.map(v => +v.toFixed(1)),
        to: e.g.parent === parent ? [+e.g.position.x.toFixed(1), +e.g.position.z.toFixed(1)] : null }));
}

// ---- Hundred Block Dash: scenery stands on the island ----
//
// The Hundred Block Dash layout is an export of the old automatic scenery,
// which stood each realm's landmark 36 from the path. The realm ground is about
// 26 wide each side, so the giant tree, the volcano and the crystals stood in
// the sky past the island's edge, the tree's trunk ending in mid-air. And every
// piece stood at one height while each realm's ground sits a step above the
// last, so a lava pool could lie exactly level with the next realm's ground.
// Now a landmark gets a spur of ground of its own (_landmarkPlot; pulled in to
// the island it was 9 from the path, a volcano 26 across hid the path), other
// pieces that reach past the edge slide in toward the path until they are on
// the ground, every piece stands on the ground actually under it, and a
// landmark clears its plot of smaller scenery. Pieces that hover by design
// (the Void's planet and shards) are left where they are.
const ISLAND_EDGE = 1.2;      // how far inside the ground's edge a piece keeps

// Height of the topmost realm ground at (x, z), or null past the edge.
const _isRay = new THREE.Raycaster(), _isDown = new THREE.Vector3(0, -1, 0), _isFrom = new THREE.Vector3();
function _hbdGroundAt(x, z) {
    _isRay.set(_isFrom.set(x, 60, z), _isDown);
    const hit = _isRay.intersectObjects(_hbdGround, false)[0];
    return hit ? hit.point.y : null;
}

// How far the piece reaches past the ground's edge, and which way is back.
function _islandOverreach(g, parent, segs) {
    _ctInv.copy(parent.matrixWorld).invert();
    let worst = 0, ox = 0, oz = 0;
    g.traverse(o => {
        if (!o.isMesh || !o.visible || !o.geometry?.attributes?.position) return;
        const pos = o.geometry.attributes.position;
        const step = Math.max(1, Math.floor(pos.count / 240));
        _ctM.copy(o.matrixWorld);
        for (let i = 0; i < pos.count; i += step) {
            _ctV.fromBufferAttribute(pos, i).applyMatrix4(_ctM).applyMatrix4(_ctInv);
            const n = _nearTrack(_ctV.x, _ctV.z, segs);
            // Past either end the ground runs on and rounds off: no edge to keep.
            if (!n || (n.k === 0 && n.t <= 0) || (n.k === segs.length - 1 && n.t >= 1)) continue;
            const block = n.t < 0.5 ? n.k : n.k + 1;
            const nrm = _pathNormal(block / _hbdMax);
            const side = (_ctV.x - n.px) * nrm.x + (_ctV.z - n.pz) * nrm.z >= 0 ? 1 : -1;
            const over = n.d - (_hbdHalf(block, side) - ISLAND_EDGE);
            if (over > worst) { worst = over; ox = (n.px - _ctV.x) / (n.d || 1); oz = (n.pz - _ctV.z) / (n.d || 1); }
        }
    });
    return worst > 0 ? { over: worst, ox, oz } : null;
}

function _keepOnIsland(g, parent, segs) {
    parent.updateMatrixWorld(true);
    g.updateMatrixWorld(true);
    _ctBox.setFromObject(g);
    if (_ctBox.isEmpty()) return;
    const model = g.userData.kit?.model || '';
    const hovers = _ctBox.min.y > GROUND_Y + 0.5;
    // Cheap first: a piece well inside the narrowest ground needs nothing.
    _ctBox.getCenter(_ctC);
    const n0 = _nearTrack(_ctC.x, _ctC.z, segs);
    const near = n0 && n0.d + Math.hypot(_ctBox.max.x - _ctBox.min.x, _ctBox.max.z - _ctBox.min.z) / 2 < 12;
    const isLandmark = CityKit.MODELS[model]?.cat === 'landmark';
    if (isLandmark && !hovers) _landmarkPlot(g, parent, segs);
    else if (!hovers && !near) {
        const from = [g.position.x, g.position.z];
        let moved = false;
        for (let pass = 0; pass < 4; pass++) {
            const out = _islandOverreach(g, parent, segs);
            if (!out) break;
            g.position.x += out.ox * (out.over + 0.1);
            g.position.z += out.oz * (out.over + 0.1);
            g.updateMatrixWorld(true);
            moved = true;
        }
        if (moved) _trackClearLog.push({ model, from, to: [g.position.x, g.position.z], why: 'island' });
    }
    // Stand it on the ground under it (each realm's ground is a step above the last).
    const gy = _hbdGroundAt(g.position.x, g.position.z);
    if (gy !== null) { g.position.y = gy; g.updateMatrixWorld(true); }
}

// A landmark stands well out from the path, as the scenery was drawn, on a
// spur of its own realm's ground that juts out past the island's edge: a disc
// a little wider than the landmark, with the island's rock sides under it. It
// sits half a ground step under its realm's ground, so where the two overlap
// the island's ground is drawn and they never fight for the same depth. A
// landmark so far out that its spur would only just touch the island, or not
// at all, is first moved in until the spur runs PLOT_JOIN onto it.
const PLOT_PAD = 3, PLOT_JOIN = 3;
function _landmarkPlot(g, parent, segs) {
    const model = g.userData.kit.model, key = model.replace(/^lm-/, '');
    const st = HBD_REALM_STYLE[key];
    if (!st || _hbdRealmY[key] === undefined) return;
    // How far the landmark reaches from its centre, seen from above.
    let reach = 0;
    g.traverse(o => {
        if (!o.isMesh || !o.geometry?.attributes?.position) return;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            _ctV.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            reach = Math.max(reach, Math.hypot(_ctV.x - g.position.x, _ctV.z - g.position.z));
        }
    });
    const r = reach + PLOT_PAD;
    // Its spur has to reach well onto the island: step it in toward the path
    // until the ground is under the spur's near side.
    const n = _nearTrack(g.position.x, g.position.z, segs);
    if (n && n.d > 1e-3) {
        const dx = (n.px - g.position.x) / n.d, dz = (n.pz - g.position.z) / n.d;
        const from = [g.position.x, g.position.z];
        let moved = 0;
        // A JOIN, NOT A TOUCH. Testing one point on the near side stopped the
        // plot the moment its rim crossed the island's edge, so the crystal
        // spur met the island across a sliver and read as a separate rock
        // floating beside it. The near point and two flank points (40° either
        // side, three quarters of the way out) all have to be over ground, so
        // the plot overlaps the island across a real width. It still never
        // comes closer to the path than the road corridor plus a margin.
        const fl = 40 * Math.PI / 180, cs = Math.cos(fl), sn = Math.sin(fl);
        const joined = () => {
            const x = g.position.x, z = g.position.z, f = r * 0.75;
            return _hbdGroundAt(x + dx * (r - PLOT_JOIN), z + dz * (r - PLOT_JOIN)) !== null
                && _hbdGroundAt(x + (dx * cs - dz * sn) * f, z + (dz * cs + dx * sn) * f) !== null
                && _hbdGroundAt(x + (dx * cs + dz * sn) * f, z + (dz * cs - dx * sn) * f) !== null;
        };
        while (moved < 30 && !joined() && (n.d - moved) - reach > CLEAR_RAD + 1.5) {
            g.position.x += dx * 0.5; g.position.z += dz * 0.5; moved += 0.5;
        }
        if (moved) {
            g.updateMatrixWorld(true);
            _trackClearLog.push({ model, from, to: [g.position.x, g.position.z], why: 'island' });
        }
    }
    const y = _hbdRealmY[key] - GROUND_STEP / 2, cx = g.position.x, cz = g.position.z;
    _plotDisc(parent, st, y, cx, cz, r);
    // A NECK, SO IT READS AS PART OF THE ISLAND. Where the plot still meets
    // the island across a narrow waist (the crystal spur did, even after the
    // join test above), a second, smaller disc halfway toward the path fills
    // the waist. It sits at the plot's height, so wherever it lies over the
    // island the island's ground is drawn, and it shows only in the gap. Its
    // rim stays the road corridor plus a margin away from the path, and it is
    // never laid over a lower realm's ground, which it would cover.
    const n2 = _nearTrack(cx, cz, segs);
    if (n2 && n2.d > 1e-3) {
        const ux = (n2.px - cx) / n2.d, uz = (n2.pz - cz) / n2.d;
        const off = r * 0.8, nx = cx + ux * off, nz = cz + uz * off;
        const low = rad => {
            for (let k = 0; k <= 12; k++) {
                const a = k / 12 * Math.PI * 2, f = k === 12 ? 0 : rad;
                const gy = _hbdGroundAt(nx + Math.cos(a) * f, nz + Math.sin(a) * f);
                if (gy !== null && gy < y) return true;
            }
            return false;
        };
        let nr = Math.min(r * 0.85, (n2.d - off) - CLEAR_RAD - 1);
        while (nr > 1.5 && low(nr)) nr -= 0.5;
        if (nr > 1.5) _plotDisc(parent, st, y - 0.03, nx, nz, nr);
    }
}

// One disc of a landmark's plot: a fan top tinted like the island's edge and
// the rock under it, as _buildHBDSkirt draws the island's.
function _plotDisc(parent, st, y, cx, cz, r) {
    const N = 40, ring = [];
    for (let k = 0; k < N; k++) {
        const a = k / N * Math.PI * 2;
        const rk = r * (1 + 0.06 * Math.sin(a * 3 + cx) + 0.04 * Math.sin(a * 5 + cz));
        ring.push([cx + Math.cos(a) * rk, cz + Math.sin(a) * rk, rk]);
    }
    // The top: a fan, tinted like the island's edge.
    const base = new THREE.Color(st.ground);
    const verts = [cx, y, cz], cols = [], idx = [];
    const tint = (x, z) => { const f = _hbdShade(x, z, 1); cols.push(base.r * f, base.g * f, base.b * f); };
    tint(cx, cz);
    ring.forEach(([x, z]) => { verts.push(x, y, z); tint(x, z); });
    for (let k = 0; k < N; k++) idx.push(0, 1 + (k + 1) % N, 1 + k);
    const top = new THREE.BufferGeometry();
    top.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    top.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    top.setIndex(idx);
    top.computeVertexNormals();
    const disc = new THREE.Mesh(top, new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95, metalness: 0.0,
        emissive: st.ground2, emissiveIntensity: 0.25, side: THREE.DoubleSide }));
    disc.receiveShadow = true;
    parent.add(disc);
    _hbdGround.push(disc);
    // The rock under it, as _buildHBDSkirt draws the island's.
    const c2 = new THREE.Color(st.ground2), sv = [], sc = [], si = [];
    ring.forEach(([x, z, rk], k) => {
        const depth = 5 + 2 * Math.sin(k * 1.3);
        const ix = cx + (x - cx) * 0.6, iz = cz + (z - cz) * 0.6;
        sv.push(x, y - 0.02, z, ix, y - depth, iz);
        sc.push(c2.r * 1.6, c2.g * 1.6, c2.b * 1.6, c2.r * 0.35, c2.g * 0.35, c2.b * 0.35);
        const a = k * 2, b = ((k + 1) % N) * 2;
        si.push(a, a + 1, b, a + 1, b + 1, b);
    });
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sv, 3));
    sg.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
    sg.setIndex(si);
    sg.computeVertexNormals();
    parent.add(new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
}

// A landmark's plot: the smaller scenery whose footprint runs into the
// landmark's own base (the trunk, the volcano's cone, the crystals) is taken
// out, rather than left standing inside it.
function _clearLandmarkPlots(placed, parent) {
    const box = new THREE.Box3();
    placed.filter(g => g.parent && CityKit.MODELS[g.userData.kit?.model]?.cat === 'landmark').forEach(lm => {
        box.setFromObject(lm);
        if (box.min.y > GROUND_Y + 0.5) return;               // hovers: no plot
        const foot = box.min.y + 1;
        let r = 0;
        lm.traverse(o => {
            if (!o.isMesh || !o.geometry?.attributes?.position) return;
            const pos = o.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                _ctV.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
                if (_ctV.y < foot) r = Math.max(r, Math.hypot(_ctV.x - lm.position.x, _ctV.z - lm.position.z));
            }
        });
        placed.forEach(g => {
            if (g === lm || !g.parent || CityKit.MODELS[g.userData.kit?.model]?.cat === 'landmark') return;
            box.setFromObject(g);
            if (box.isEmpty()) return;
            box.getCenter(_ctC);
            const gr = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
            if (Math.hypot(_ctC.x - lm.position.x, _ctC.z - lm.position.z) < r + gr) {
                _trackClearLog.push({ model: g.userData.kit.model, from: [g.position.x, g.position.z], removed: true, why: 'plot' });
                parent.remove(g);
            }
        });
    });
}

function _buildAllDistrictBuildings() {
    const layout = layoutFor(ActiveMap.id());
    if (layout) {
        _placeLayout(layout);
        if (_isClover()) _buildMesaHorizon();
        else             _buildBackgroundSkyline();
        return;
    }
    const boardData = state.board;
    let plotSeed = 0;
    Object.keys(ActiveMap.graph()).forEach(nodeId => {
        if (ActiveMap.isJunction(nodeId)) return;
        const graphNode = ActiveMap.graph()[nodeId];
        const district  = graphNode?.district || 'ring';
        const spaceType = boardData[nodeId]?.type;
        const isHQ      = spaceType === 'hq';
        const pos       = getPos(nodeId).clone();

        const outDir = _outwardDir(pos);
        // THE PAVEMENT IS NOT NEGOTIABLE.
        //
        // The offset used to be a flat -10 inward on the ring and +12 outward
        // in the districts, measured from the node to the building's ORIGIN —
        // which says nothing about where its wall ends up. A factory is a good
        // deal wider than a shopfront, so the same number put one politely back
        // from the kerb and drove the other through it. The setback is measured
        // to the FACE now: a fixed pavement, plus however much the building
        // itself takes up.
        const half   = _footprintHalf(district, isHQ);
        const pave   = district === 'ring' ? 7.5 : 8.5;
        const offset = (district === 'ring' ? -1 : 1) * (pave + half);
        const bPos = pos.clone().addScaledVector(outDir, offset);
        bPos.y = 0;

        const make = _PLOT_BUILDER[district];
        if (!make) return;
        const building = make(bPos, isHQ, plotSeed++);

        if (building) {
            building.rotation.y = _facingAngle(pos);
            // Every block is something the camera may have to see past.
            _canOcclude(building, half);
            _cityEnvGroup.add(building);
        }
    });

    // What stands on the horizon behind the board: the rest of the city, or the
    // mesas the Territory is cut out of.
    if (_isClover()) _buildMesaHorizon();
    else             _buildBackgroundSkyline();
}

// ---- Main entry ----

function _buildCityScene() {
    _trackClearLog.length = 0; _kerbLog.length = 0;
    if (_cityEnvGroup) { scene.remove(_cityEnvGroup); _cityEnvGroup = null; }
    // The per-building material clones belong to the city that is going away.
    _disposeOccluderMaterials();
    // Every animated prop holds a material reference. Rebuilding without
    // clearing these would keep ticking materials belonging to a disposed
    // scene — the same class of leak removeAllyMarker() once had.
    _cityLive.length = 0;
    _CM = _initCityMaterials();
    _cityEnvGroup = new THREE.Group();
    // Named so a probe can tell the CITY from the BOARD: tiles, tile icons and
    // player tokens all legitimately stand on a node, and the dressing must not.
    _cityEnvGroup.name = 'cityEnv';
    scene.add(_cityEnvGroup);

    // WHAT THE BOARD IS MADE OF IS THE MAP'S BUSINESS; HOW IT IS DRESSED IS NOT.
    //
    // Six of these eight passes are already data-driven: they iterate
    // DISTRICT_BIOMES and ask _districtNodes(key) which nodes on the CURRENT
    // board belong to each key, so a region that is not on this map contributes
    // nothing and costs nothing. Only the ground and the centrepiece are
    // genuinely per-board geometry — a city has a ring road and a fountain, a
    // territory has a hub ring and a town square — so only those two branch.
    // TIDAL ISLES IS NOT A CITY. Its sea, islands, life and sky are its own
    // (IslesScene.js); none of the city's dressing passes run on it.
    if (_isIsles()) {
        IslesScene.build(_cityEnvGroup, {
            THREE, scene, getPos, graph: ActiveMap.graph(), layout: ActiveMap.layout(),
            hemi: _hemi, sun: _sunLight,
            reduceMotion: () => { try { return !!Settings.get('reduceMotion'); } catch (e) { return false; } },
            batterySaver: () => { try { return !!Settings.get('batterySaver'); } catch (e) { return false; } },
        });
        // The landmarks' flags, drawn from state (so a resumed match comes
        // back with its flags up).
        LandmarkFlags.sync(_cityEnvGroup, id => ({ pos: getPos(id) }),
            () => { try { return !!Settings.get('reduceMotion') || !!Settings.get('batterySaver'); } catch (e) { return false; } });
        return;
    }
    if (_isClover()) { _buildTerritoryGround(); _buildTerritoryCentre(); }
    else             { _buildCityGround();      _buildCityCenter(); }
    _buildAllDistrictBuildings();
    _buildStreetLamps();
    _buildDistrictSurfaces();
    _buildBoardTrail();
    _buildDistrictDressing();
    _buildDistrictLandmarks();
    _buildDistrictLights();
    _buildOverheads();
    _buildDistrictMotes();
    _buildTraffic();
    if (!_isClover()) _buildCityInfill();
}

// ---- The rest of the city ----
//
// From the map view the ground between the districts was a field of flat
// squares: a street grid painted on a disc, blocks drawn as tiles, nothing
// standing on most of them. Painting it better (three attempts) never fixed
// that, because a flat block reads as a tile however it is drawn. A city has
// buildings on its blocks.
//
// So every free block of the ground texture gets one or two low buildings,
// sitting exactly on the block the texture draws (the texture's lattice is
// worked out below), axis-aligned with the street grid, below the height that
// could get between the play camera and a token. The parks and reservoirs the
// texture draws stay open. Anything already standing (district buildings,
// landmarks, lamps, the skyline), the board's road corridor, the ring road,
// the spurs and the avenues keep their ground.
//
// All of it is ONE mesh: positions, normals, colours and window UVs merged
// into a single geometry, one material, one draw call. UVs are in world units,
// so a wider building gets more windows rather than stretched ones, and roofs
// sample a plain texel so they read as roofs.
const INFILL = {
    lattice: 260 / 24,          // the texture's block pitch on the ground (CircleGeometry r130, 6 blocks a tile, 4 tiles)
    pxToWorld: 65 / 256,        // one texture pixel on the ground
    rMin: 47, rMax: 124,        // outside the ring road; inside the disc's edge
    trackClear: 13.5,           // board road + the district pavement either side
    roadClear: 5.6,             // avenues and spurs, from their centre line
    gap: 1.1,                   // from anything already standing
    hMin: 2.6, hMax: 8.5,
};
const _infillLog = [];
/** How many infill buildings the city now standing has, and why blocks were left open (QA). */
export function cityInfillReport() { return _infillLog.slice(); }

function _buildCityInfill() {
    _infillLog.length = 0;
    const runs = districtRuns();
    if (!runs.length || !_cityEnvGroup) return;
    const segs = _trackSegments(null);

    // Straight roads on the ground, as [x0, z0, x1, z1].
    const roads = [];
    _avenues(runs).forEach(av => {
        const p0 = av.dir.clone().multiplyScalar(TRAFFIC.r0 - 6), p1 = av.dir.clone().multiplyScalar(TRAFFIC.r1 + 8);
        roads.push([p0.x, p0.z, p1.x, p1.z]);
    });
    runs.forEach(run => [0, 1].forEach(end => {
        const outer = _lobeEnd(run, end);
        const inner = outer.clone().normalize().multiplyScalar(30);
        roads.push([inner.x, inner.z, outer.x, outer.z]);
    }));
    const segDist = (x, z, r) => {
        const dx = r[2] - r[0], dz = r[3] - r[1];
        const t = Math.max(0, Math.min(1, ((x - r[0]) * dx + (z - r[1]) * dz) / (dx * dx + dz * dz || 1)));
        return Math.hypot(x - (r[0] + dx * t), z - (r[1] + dz * t));
    };

    // Footprints of everything already standing, in world space.
    const taken = [];
    _cityEnvGroup.updateMatrixWorld(true);
    const bb = new THREE.Box3();
    _cityEnvGroup.traverse(o => {
        if (!o.isMesh || o.isInstancedMesh || !o.geometry) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        if (bb.max.y - bb.min.y < 0.4) return;                         // ground, ribbons, decals
        if (bb.max.x - bb.min.x > 40 || bb.max.z - bb.min.z > 40) return;
        taken.push([bb.min.x, bb.min.z, bb.max.x, bb.max.z]);
    });
    const overlaps = (x0, z0, x1, z1) => taken.some(t =>
        x0 < t[2] + INFILL.gap && x1 > t[0] - INFILL.gap && z0 < t[3] + INFILL.gap && z1 > t[1] - INFILL.gap);

    const P = INFILL.lattice, boxes = [];
    let open = { road: 0, standing: 0, park: 0 };
    for (let kx = 0; kx < 24; kx++) {
        for (let kz = 0; kz < 24; kz++) {
            const cx = -130 + P * (kx + 0.5), cz = -130 + P * (kz + 0.5);
            const r = Math.hypot(cx, cz);
            if (r < INFILL.rMin || r > INFILL.rMax) continue;
            // The texture's own block at this spot: its inset, and whether it
            // is one of the parks or reservoirs (n > 0.90 in _cityBlockTexture).
            const bx = kx % 6, by = kz % 6;
            const n = _sr(bx * 31 + by * 17);
            if (n > 0.90) { open.park++; continue; }
            const half = P / 2 - (5 + n * 4) * INFILL.pxToWorld - 0.35;  // a strip of pavement inside the block's edge
            const near = _nearTrack(cx, cz, segs);
            if (near && near.d < INFILL.trackClear + half) { open.road++; continue; }
            if (roads.some(rd => segDist(cx, cz, rd) < INFILL.roadClear + half)) { open.road++; continue; }

            // One building, or two sharing the block along its longer cut.
            const seed = kx * 131 + kz * 37 + 11;
            const pair = _sr(seed) > 0.62;
            const parts = [];
            if (!pair) {
                const w = half * (1.35 + _sr(seed + 1) * 0.55), d = half * (1.35 + _sr(seed + 2) * 0.55);
                parts.push([cx, cz, w, d]);
            } else {
                const alongX = _sr(seed + 3) > 0.5, g = 0.5;
                const a = (2 * half - g) / 2;
                const o = (a + g) / 2;
                const w = alongX ? a : 2 * half * 0.92, d = alongX ? 2 * half * 0.92 : a;
                parts.push(alongX ? [cx - o, cz, w, d] : [cx, cz - o, w, d]);
                parts.push(alongX ? [cx + o, cz, w, d] : [cx, cz + o, w, d]);
            }
            parts.forEach(([x, z, w, d], pi) => {
                if (overlaps(x - w / 2, z - d / 2, x + w / 2, z + d / 2)) { open.standing++; return; }
                // Taller further out, so the city rises toward the skyline
                // rather than standing as a uniform carpet.
                const out = (r - INFILL.rMin) / (INFILL.rMax - INFILL.rMin);
                const h = INFILL.hMin + (INFILL.hMax - INFILL.hMin) * (0.25 + 0.75 * out) * (0.45 + _sr(seed + 7 + pi) * 0.55);
                boxes.push({ x, z, w, d, h, tone: _sr(seed + 13 + pi * 5) });
                // A roof unit on some.
                if (_sr(seed + 17 + pi) > 0.55 && w > 2.2 && d > 2.2) {
                    boxes.push({ x: x + (_sr(seed + 19) - 0.5) * w * 0.3, z: z + (_sr(seed + 23) - 0.5) * d * 0.3,
                                 w: Math.min(1.6, w * 0.35), d: Math.min(1.3, d * 0.3), h: 0.7, base: h, tone: -1 });
                }
            });
        }
    }
    _infillLog.push({ buildings: boxes.filter(b => b.tone >= 0).length, ...open });
    if (!boxes.length) return;

    // Muted versions of the skyline's tints: background, not decoration.
    const TONES = [[0.62, 0.66, 0.74], [0.70, 0.64, 0.66], [0.72, 0.68, 0.60], [0.58, 0.64, 0.68], [0.66, 0.62, 0.70], [0.76, 0.74, 0.70]];
    const ROOF_UV = [0.5 / 32, 1 - 0.5 / 64];      // a plain texel of the window texture
    const pos = [], nor = [], col = [], uv = [];
    const quad = (a, b, c, d, nx, ny, nz, rgb, uvs) => {
        [a, b, c, a, c, d].forEach((p, i) => {
            pos.push(p[0], p[1], p[2]); nor.push(nx, ny, nz); col.push(rgb[0], rgb[1], rgb[2]);
            const k = [0, 1, 2, 0, 2, 3][i]; uv.push(uvs[k][0], uvs[k][1]);
        });
    };
    const y0 = CITY_GROUND.walk;
    boxes.forEach(b => {
        const base = y0 + (b.base || 0), top = base + b.h;
        const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
        const rgb = b.tone < 0 ? [0.55, 0.57, 0.6] : TONES[Math.floor(b.tone * TONES.length) % TONES.length];
        const roof = rgb.map(c => c * 0.72);
        const plain = [ROOF_UV, ROOF_UV, ROOF_UV, ROOF_UV];
        // Windows: a column every 1.5 units, a floor every 1.25.
        const side = len => b.tone < 0 ? plain
            : [[0, (base - y0) / 20], [len / 6, (base - y0) / 20], [len / 6, (top - y0) / 20], [0, (top - y0) / 20]];
        quad([x0, base, z1], [x1, base, z1], [x1, top, z1], [x0, top, z1], 0, 0, 1, rgb, side(b.w));     // +z
        quad([x1, base, z0], [x0, base, z0], [x0, top, z0], [x1, top, z0], 0, 0, -1, rgb, side(b.w));    // -z
        quad([x1, base, z1], [x1, base, z0], [x1, top, z0], [x1, top, z1], 1, 0, 0, rgb, side(b.d));     // +x
        quad([x0, base, z0], [x0, base, z1], [x0, top, z1], [x0, top, z0], -1, 0, 0, rgb, side(b.d));    // -x
        quad([x0, top, z1], [x1, top, z1], [x1, top, z0], [x0, top, z0], 0, 1, 0, roof, plain);          // roof
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.computeBoundingSphere();
    const tex = _skylineTexture();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.02, map: tex || null });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'cityInfill';
    mesh.receiveShadow = true;
    mesh.castShadow = false;       // a few hundred boxes in the shadow pass is the phone's whole budget
    _cityEnvGroup.add(mesh);
}

/** Is the active board the Clover (Star Territory)? */
function _isClover() { return ActiveMap.layout()?.kind === 'clover'; }
function _isIsles()  { return ActiveMap.layout()?.scene === 'isles'; }
/** The Tidal Isles scene, for the game side (tide, day, treasure). */
export function isles() { return _isIsles() ? IslesScene : null; }
// A landmark changes hands (Fx 'landmarkFlag'): lower the old flag, raise the new.
export function landmarkFlag(id, seat, animate = true) { if (_isIsles()) LandmarkFlags.set(id, seat, animate); }
export function landmarkFlags() { return _isIsles() ? LandmarkFlags : null; }
// Where a landmark's flag flies (world space), for coins paid to it; null off Tidal Isles.
export function landmarkFlagTop(id) { if (!_isIsles()) return null; const v = new THREE.Vector3(); return LandmarkFlags.flagTop(id, v) ? v : null; }
export function landmarkPulse(id) { if (_isIsles()) LandmarkFlags.pulse(id); }

// THE LIGHTHOUSE BOAT. From Lantern Rock the token steps into the island's
// boat, rides it across the lagoon between two sandbars to the island's
// jetty, and hops up onto the dock space. ~2.2 s; Reduce Motion: 1.2 s, no
// bob. Played through Fx 'boatRide' so every phone sees it; `onDone` (the
// host's) runs with the token standing on the dock space.
let _rideHead = null;   // { p, dir }: the follow camera looks along the run
export function boatRide(player, toNodeId, onDone) {
    let called = false;
    const done = () => { if (called) return; called = true; _rideHead = null; try { onDone && onDone(); } catch (e) { console.error(e); } };
    const m = player && player.mesh;
    const boat = m && _isIsles() ? IslesScene.rideBegin(toNodeId) : null;
    if (!boat) { if (m) placeToken(player, toNodeId); done(); return; }
    const rm = _reduceMotion(), dur = rm ? 1.2 : 2.2, IN = 0.16, OUT = 0.8;
    const from = m.position.clone(), seat = new THREE.Vector3(), end = new THREE.Vector3(), aim = new THREE.Vector3();
    const { pos: dest, fwd } = tokenRestPos(player, toNodeId);
    IslesScene.rideAt(boat, 1, false, end);
    IslesScene.rideAt(boat, 0, false, seat);
    const start = seat.clone();
    _rideHead = { p: player, dir: end.clone().sub(start).setY(0).normalize() };
    const hop = (a, b, k, h) => { m.position.lerpVectors(a, b, _hopEase(k)); m.position.y += Math.sin(k * Math.PI) * h; aim.copy(b).sub(a).setY(0); if (aim.lengthSq() > 1e-4) m.lookAt(aim.add(m.position)); };
    activeAnims.push({ dur, onUpdate: p => {
        if (p < IN) { hop(from, start, p / IN, 1.4); return; }
        if (p < OUT) {
            const u = (p - IN) / (OUT - IN);
            IslesScene.rideAt(boat, u * u * (3 - 2 * u), !rm, seat);
            m.position.copy(seat);
            aim.set(Math.sin(boat.rotation.y), 0, Math.cos(boat.rotation.y)).add(seat);
            m.lookAt(aim);
            return;
        }
        IslesScene.rideAt(boat, 1, !rm, null);
        hop(end, dest, (p - OUT) / (1 - OUT), 1.6);
    }, onComplete: () => {
        m.position.copy(dest);
        m.lookAt(aim.copy(dest).add(fwd));
        IslesScene.rideEnd(boat);
        done();
    } });
}

// ---- 4. Light ----
//
// The single biggest reason the districts read as one road: there was one light
// rig for the whole city, ambient turned up to 1.2, and every surface came back
// the same flat value. Colour lived only in the sky gradient, which you cannot
// see from a follow camera aimed at the ground.
//
// Each district now has its own lamp hung over the middle of its arc, in its own
// colour, plus an optional warm bounce at street height — the Exchange's tickers,
// the alley's neon, the furnace glow. Four point lights and four bounces is
// nothing next to the shadow-casting sun that was already there.
function _buildDistrictLights() {
    Object.keys(DISTRICT_BIOMES).forEach(key => {
        const cfg = _look(key).light;
        if (!cfg || !cfg.intensity) return;
        const nodes = _districtNodes(key);
        if (!nodes.length) return;
        // Two lamps for a long district, one for a short one, so the far end of
        // the Back Alley is not left in the dark.
        const picks = nodes.length >= 9
            ? [nodes[Math.floor(nodes.length * 0.28)], nodes[Math.floor(nodes.length * 0.72)]]
            : [nodes[Math.floor(nodes.length / 2)]];
        picks.forEach(id => {
            const at = getPos(id).clone().setY(0);
            const lamp = new THREE.PointLight(cfg.color, cfg.intensity / picks.length,
                                              cfg.radius, 1.8);
            lamp.position.set(at.x, cfg.height, at.z);
            _cityEnvGroup.add(lamp);
            if (cfg.bounce) {
                const b = new THREE.PointLight(cfg.bounce, cfg.bounceI / picks.length,
                                               cfg.radius * 0.55, 2.0);
                b.position.set(at.x, 2.4, at.z);
                _cityEnvGroup.add(b);
            }
        });
    });
}

// ---- 5. Overhead structures ----
//
// The one element that makes a road feel like a PLACE rather than a surface:
// something you pass underneath. Every district gets a span across its road at
// two points along its length, and each span is the district's own story told in
// one object — a stock board, a washing line under dead neon, a bunting arch, a
// pipe bridge.
function _buildOverheads() {
    const kitSpan = key => i => CityKit.span(key, i, { live: e => _cityLive.push(e) });
    const full = _fullLayout();
    const SPAN = { fin: kitSpan('fin'), ba: kitSpan('ba'), shop: kitSpan('shop'),
                   ind: kitSpan('ind'), ring: kitSpan('ring'),
                   hub: _spanGallowsSign, rail: _spanSignalGantry, mine: _spanShoring,
                   ranch: _spanLogGate, bad: _spanDeadCottonwood };
    Object.keys(SPAN).forEach(key => {
        if (full && ['fin', 'ba', 'shop', 'ind', 'ring'].includes(key)) return;
        const nodes = _districtNodes(key);
        if (nodes.length < 3) return;
        // The hub carries its spans further apart, because everybody crosses it
        // every lap and two arches four nodes apart would read as a tunnel.
        const at = ActiveMap.isHub(key)
            ? [nodes[Math.min(3, nodes.length - 1)], nodes[Math.min(nodes.length - 1, Math.floor(nodes.length * 0.75))]]
            : [nodes[1], nodes[Math.max(2, nodes.length - 2)]];
        at.forEach((id, i) => {
            if (!id) return;
            const pos = getPos(id).clone().setY(0);
            const g = SPAN[key](i);
            if (!g) return;
            g.position.copy(pos);
            // +PI/2 against the building convention. _facingAngle() rotates so
            // local +Z points at the city centre, which is what a BUILDING wants
            // — it faces the road. A SPAN has to straddle the road, so its legs
            // belong on the inward/outward axis: without the quarter turn the
            // legs stood on the tiles ahead of and behind the node and the deck
            // ran along the road instead of over it. The quarter turn also puts
            // every sign face down the road, where an approaching player sees it.
            g.rotation.y = _facingAngle(pos) + Math.PI / 2;
            g.traverse(o => { if (o.isMesh) o.castShadow = true; });
            // A span is exactly the thing the follow camera looks THROUGH: the
            // Back Alley's washing lines and the Promenade's bunting filled two
            // thirds of the frame at landings (RELEASE_AUDIT C-03). It fades
            // like a building when it is between the camera and the token.
            _canOcclude(g, SPAN_HALF * 0.6);
            _cityEnvGroup.add(g);
        });
    });
}

// The span pieces (City's five spans, and the legs every span stands on)
// live in CityKit.js; Star Territory's spans below use the same legs.
const SPAN_HALF = CityKit.SPAN_HALF;
const _spanLegs = CityKit.spanLegs;

// ---- 6. Ambient particles ----
//
// Gold motes over the Exchange, embers off the alley's barrel fires, confetti
// falling on the Promenade, sparks rising from the Works. Twenty-odd sprites per
// district, drifting on a seeded loop — the layer that stops a district reading
// as a still life.
function _buildDistrictMotes() {
    Object.keys(DISTRICT_BIOMES).forEach(key => {
        const cfg = _look(key).motes;
        if (!cfg) return;
        const nodes = _districtNodes(key);
        if (!nodes.length) return;
        const centre = nodes.reduce((a, id) => a.add(getPos(id)), new THREE.Vector3())
            .divideScalar(nodes.length).setY(0);
        const mat = new THREE.MeshBasicMaterial({
            color: cfg.color, transparent: true, opacity: 0.75, depthWrite: false });
        const geo = new THREE.PlaneGeometry(cfg.size, cfg.size);
        const parts = [];
        for (let i = 0; i < cfg.count; i++) {
            const m = new THREE.Mesh(geo, mat.clone());
            m.position.set(
                centre.x + (_seeded(i * 3 + key.length) - 0.5) * cfg.spread * 2,
                1 + _seeded(i * 7) * 10,
                centre.z + (_seeded(i * 11 + 2) - 0.5) * cfg.spread * 2);
            _cityEnvGroup.add(m);
            parts.push({ m, base: m.position.clone(), phase: _seeded(i * 13) });
        }
        _cityLive.push({ kind: 'motes', parts, rise: cfg.rise, seed: key.length });
    });
}

// ============================================================
// DISTRICT DRESSING — four places, not one road under four skies
// ============================================================
//
// Each district had exactly one thing of its own: a building type set back
// twelve units from the road. Everything at street level — the ground, the
// lamps, the props — was identical everywhere, so the districts differed only
// in the colour of the sky and the shape of a distant silhouette. Choosing a
// road was choosing a tint.
//
// Three layers go on top, all inside _cityEnvGroup so cleanup() still frees
// them in one go:
//
//   1. SURFACES  — the ground under each district arc is that district's own
//                  material: polished granite, wet cracked asphalt, patterned
//                  paving, hazard-striped concrete.
//   2. DRESSING  — roadside props, two per node, drawn from a per-district set
//                  and placed on alternating sides with a deterministic seed so
//                  a district looks the same every match but not repetitive.
//   3. LANDMARKS — one big silhouette per district, at its midpoint, readable
//                  from the map view and from the opening flyover.
//
// Budget: props are boxes and cylinders at 6–8 segments. The dressing adds
// roughly 350 meshes across 60 nodes, against ~750 already in the scene.

// Deterministic pseudo-random, so a district is identical every match.
function _seeded(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

// Nodes of a district, in lap order.
function _districtNodes(key) {
    return ActiveMap.ordered().filter(id => ActiveMap.graph()[id]?.district === key);
}

function _dressMat(color, opts = {}) {
    return new THREE.MeshStandardMaterial({
        color, roughness: opts.rough ?? 0.85, metalness: opts.metal ?? 0,
        emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.ei ?? 0,
        transparent: !!opts.opacity, opacity: opts.opacity ?? 1,
    });
}

// ---- 1. Ground under each district ----
//
// A flat patch per node, laid just above the base disc, oriented along the
// road. Cheaper and far more controllable than re-texturing the ring bands,
// and it means the surface follows the road rather than a perfect annulus.
const _SURF = {
    granite:  { col: 0x3c4250, rough: 0.35, metal: 0.25, seam: 0xa9b6c8 },
    wet:      { col: 0x22252b, rough: 0.28, metal: 0.15, seam: 0x4d5460 },
    paving:   { col: 0x6f5f88, rough: 0.8,  metal: 0,    seam: 0xd8c4ea },
    concrete: { col: 0x6f6a5e, rough: 0.92, metal: 0,    seam: 0xd9b23a },
    // ---- Star Territory. Nothing out here is paved, so the "seam" is a
    // wagon rut, a rail, an ore-cart track or a crack in the hardpan.
    dirt:      { col: 0x6b4f33, rough: 0.98, metal: 0, seam: 0x8a6a45 },  // rutted township dirt
    ballast:   { col: 0x4a4a4e, rough: 0.95, metal: 0, seam: 0x8a7a5c },  // stone chip and sleepers
    wetrock:   { col: 0x2b2420, rough: 0.55, metal: 0.1, seam: 0x6a5a48 },// wet rock, cart rails
    grassdirt: { col: 0x4d5a2c, rough: 0.96, metal: 0, seam: 0x7a6b3a },  // packed earth through grass
    hardpan:   { col: 0xa08f6c, rough: 0.99, metal: 0, seam: 0xc9b68c },  // cracked salt flat
};

// ---- THE BOARD TRAIL ------------------------------------------------------
// Dec 24 review: on City Circuit the spaces read as hexes scattered on a wide
// grey road. Hundred Block Dash has a path you can follow with your eye from
// one space to the next; the city had nothing between its tiles, so at the
// play camera you could not tell where a road went. This lays a cream lane
// with a dark edge along every link of the board (space to space, through the
// junctions), with a small gold chevron halfway along each pointing the way
// the board runs. Two meshes in all (the lane and the chevrons), under the
// tiles and over the road and the district slabs.
const TRAIL = { w: 2.7, edge: 0.45, chev: 1.0, maxLen: 34 };
let _trailLog = null;
/** QA: what the board trail was built from. */
export function boardTrailReport() { return _trailLog ? { ..._trailLog } : null; }

function _buildBoardTrail() {
    const g = ActiveMap.graph();
    const segs = [];
    const seen = new Set();
    Object.keys(g).forEach(id => {
        (g[id].next || []).forEach(n => {
            const k = id + '>' + n;
            if (seen.has(k) || !g[n]) return;
            seen.add(k);
            const a = getPos(id), b = getPos(n);
            if (!a || !b) return;
            const len = Math.hypot(b.x - a.x, b.z - a.z);
            if (len < 0.5 || len > TRAIL.maxLen) return;     // a boat crossing or a jump is not a lane
            segs.push([a, b, len]);
        });
    });
    const lane = [], laneIdx = [], edge = [], edgeIdx = [], chev = [], chevIdx = [];
    const quad = (pos, idx, a, b, half, y) => {
        const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
        const nx = -dz / L * half, nz = dx / L * half;
        const k = pos.length / 3;
        pos.push(a.x + nx, y, a.z + nz, a.x - nx, y, a.z - nz, b.x + nx, y, b.z + nz, b.x - nx, y, b.z - nz);
        idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    };
    const y0 = CITY_GROUND.seam + 0.02;
    segs.forEach(([a, b, len]) => {
        // A little past each centre, so the joins under a tile have no gap.
        quad(edge, edgeIdx, a, b, TRAIL.w / 2 + TRAIL.edge, y0);
        quad(lane, laneIdx, a, b, TRAIL.w / 2, y0 + 0.012);
        if (len < 7) return;
        const dx = (b.x - a.x) / len, dz = (b.z - a.z) / len;
        const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, c = TRAIL.chev, y = y0 + 0.024;
        const k = chev.length / 3;
        // A flat arrowhead: tip ahead, two wings behind.
        chev.push(mx + dx * c, y, mz + dz * c,
                  mx - dx * c * 0.4 - dz * c, y, mz - dz * c * 0.4 + dx * c,
                  mx - dx * c * 0.1, y, mz - dz * c * 0.1,
                  mx - dx * c * 0.4 + dz * c, y, mz - dz * c * 0.4 - dx * c);
        chevIdx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    });
    const mk = (pos, idx, mat) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, mat);
        m.receiveShadow = true;
        m.userData.followsSpaces = true;
        m.name = 'boardTrail';
        _cityEnvGroup.add(m);
        return m;
    };
    const clover = _isClover();
    mk(edge, edgeIdx, new THREE.MeshStandardMaterial({ color: clover ? 0x5a3418 : 0x2b2545, roughness: 0.9 }));
    mk(lane, laneIdx, new THREE.MeshStandardMaterial({ color: clover ? 0xf2d9a6 : 0xe9dab4, roughness: 0.85,
        emissive: 0xfff2cc, emissiveIntensity: 0.06 }));
    if (chev.length) mk(chev, chevIdx, new THREE.MeshStandardMaterial({ color: 0xf5b52e, roughness: 0.6,
        emissive: 0xf5b52e, emissiveIntensity: 0.25, side: THREE.DoubleSide }));
    _trailLog = { segments: segs.length, chevrons: chev.length / 12, meshes: chev.length ? 3 : 2 };
}

function _buildDistrictSurfaces() {
    // Every region on THIS board that names a surface — it used to be City's
    // four district keys written out, which is the one line in the dressing
    // passes that a second graph board could not reach.
    const runs = _isClover() ? [] : districtRuns();
    [...ActiveMap.regionKeys(), ActiveMap.hubKey()].filter(Boolean).forEach(key => {
        const base = _SURF[DISTRICT_BIOMES[key]?.surface];
        if (!base) return;
        const lk = _lookOf(key);
        const cfg = { ...base, col: lk?.slab ?? base.col, seam: lk?.seam ?? base.seam };
        const mat = _dressMat(cfg.col, { rough: cfg.rough, metal: cfg.metal });
        const run = runs.find(r => (r.ids || []).some(id => ActiveMap.graph()[id]?.district === key));
        if (run) { _districtStrip(run, key, cfg, mat); return; }
        const seamMat = _dressMat(cfg.seam, { rough: 0.6, opacity: 0.5 });
        _districtNodes(key).forEach((id, i) => {
            const pos = getPos(id).clone().setY(0);
            const ang = _facingAngle(pos);
            const slab = new THREE.Mesh(new THREE.PlaneGeometry(16, 13), mat);
            slab.rotation.x = -Math.PI / 2;
            slab.rotation.z = -ang;
            slab.position.set(pos.x, CITY_GROUND.surface, pos.z);
            slab.receiveShadow = true;
            slab.userData.followsSpaces = true; _cityEnvGroup.add(slab);
            // One seam line per slab, so the surface reads as laid rather than
            // painted. Hazard chevrons in Industrial, joints everywhere else.
            const seams = (key === 'ind' || key === 'mine') ? 3 : 1;
            for (let s = 0; s < seams; s++) {
                const line = new THREE.Mesh(
                    new THREE.PlaneGeometry((key === 'ind' || key === 'mine') ? 1.1 : 0.35, 12),
                    seamMat);
                line.rotation.x = -Math.PI / 2;
                line.rotation.z = -ang;
                const off = new THREE.Vector3(Math.cos(ang), 0, -Math.sin(ang))
                    .multiplyScalar((s - (seams - 1) / 2) * 3.4);
                line.position.set(pos.x + off.x, CITY_GROUND.seam, pos.z + off.z);
                line.userData.followsSpaces = true; _cityEnvGroup.add(line);
            }
            // Back Alley puddles: dark glossy discs that catch the key light.
            if (key === 'ba' && _seeded(i * 7 + 3) > 0.45) {
                const puddle = new THREE.Mesh(
                    new THREE.CircleGeometry(1.1 + _seeded(i * 11) * 1.3, 14),
                    new THREE.MeshPhysicalMaterial({ color: 0x141a22, roughness: 0.05,
                        metalness: 0.5, transparent: true, opacity: 0.85 }));
                puddle.rotation.x = -Math.PI / 2;
                const out = _outwardDir(pos).multiplyScalar(2.4 + _seeded(i * 5) * 2.6);
                puddle.position.set(pos.x + out.x, CITY_GROUND.puddle, pos.z + out.z);
                puddle.userData.followsSpaces = true; _cityEnvGroup.add(puddle);
            }
        });
    });
}

// ONE SURFACE PER DISTRICT, laid along its road.
//
// City's district ground was a 16×13 slab per tile, each turned to face the
// centre of the city. The lobes do not run round the centre, so every slab sat
// at its own angle to the road and to its neighbours: the district read as a
// stack of overlapping patches with a sawtooth edge over its pavement, and the
// joint and hazard stripes (half-transparent, one per slab) crossed each other
// at the bends (Caleb's screenshots, Dec 18). Now the surface is one strip
// along the same curve the tiles and the pavement follow, from just before the
// first space to just after the last; the stripes are opaque and square to
// the road at each space; the puddles are opaque and share one material.
const STRIP_W = 13;           // the slabs' width across the road
const STRIP_RUN_ON = 7;       // units of strip past the first and last space
function _districtStrip(run, key, cfg, mat) {
    const all = lobeSamples(run, 120);
    const nodes = run.ids.map(id => getPos(id)).filter(Boolean);
    if (all.length < 2 || !nodes.length) return;
    const nearest = v => {
        let bi = 0, bd = Infinity;
        for (let i = 0; i < all.length; i++) {
            const d = (all[i].x - v.x) ** 2 + (all[i].z - v.z) ** 2;
            if (d < bd) { bd = d; bi = i; }
        }
        return bi;
    };
    const runOn = (i, dir) => {
        let sum = 0;
        while (i + dir >= 0 && i + dir < all.length && sum < STRIP_RUN_ON) { sum += all[i].distanceTo(all[i + dir]); i += dir; }
        return i;
    };
    let i0 = nearest(nodes[0]), i1 = nearest(nodes[nodes.length - 1]);
    if (i0 > i1) [i0, i1] = [i1, i0];
    const strip = _ribbon(all.slice(runOn(i0, -1), runOn(i1, 1) + 1), STRIP_W, mat, CITY_GROUND.surface);
    strip.userData.followsSpaces = true;
    strip.userData.districtSurface = key;
    _cityEnvGroup.add(strip);

    // The stripes, drawn solid and soft: the half-transparent ones they
    // replace came out a little lighter than the surface, not white. Joints
    // go BETWEEN the spaces, where one slab used to meet the next; the
    // Industrial hazard bands stay three to a space.
    const hazard = key === 'ind' || key === 'mine';
    const seamCol = new THREE.Color(cfg.col).lerp(new THREE.Color(cfg.seam), hazard ? 0.45 : 0.3);
    const seamMat = _dressMat(seamCol.getHex(), { rough: cfg.rough, metal: cfg.metal });
    const seamGeo = new THREE.PlaneGeometry(hazard ? 1.1 : 0.3, STRIP_W - 2);
    const puddleMat = key === 'ba' ? new THREE.MeshStandardMaterial({ color: 0x161b23, roughness: 0.05, metalness: 0.5 }) : null;
    const T = new THREE.Vector3(), N = new THREE.Vector3(), at = new THREE.Vector3();
    const across = p => {
        const k = nearest(p);
        T.copy(all[Math.min(all.length - 1, k + 1)]).sub(all[Math.max(0, k - 1)]).setY(0).normalize();
        N.set(-T.z, 0, T.x);                          // across the road
        if (N.x * p.x + N.z * p.z < 0) N.negate();    // pointing away from the centre
        // PlaneGeometry's long side is its local y; turned flat with
        // rotation.z = θ it lies along (-sin θ, 0, -cos θ).
        return Math.atan2(-N.x, -N.z);
    };
    const stripe = (p, theta, along) => {
        const line = new THREE.Mesh(seamGeo, seamMat);
        line.rotation.x = -Math.PI / 2;
        line.rotation.z = theta;
        line.position.set(p.x + T.x * along, CITY_GROUND.seam, p.z + T.z * along);
        line.userData.followsSpaces = true; _cityEnvGroup.add(line);
    };
    if (!hazard) {
        for (let n = 1; n < nodes.length; n++) {
            at.copy(nodes[n - 1]).add(nodes[n]).multiplyScalar(0.5);
            const k = nearest(at);
            stripe(all[k], across(all[k]), 0);
        }
    }
    nodes.forEach((pos, n) => {
        const theta = across(pos);
        if (hazard) for (let s = 0; s < 3; s++) stripe(pos, theta, (s - 1) * 3.4);
        // Back Alley puddles: dark glossy discs that catch the key light, to
        // the outside of the road.
        if (puddleMat && _seeded(n * 7 + 3) > 0.45) {
            const puddle = new THREE.Mesh(new THREE.CircleGeometry(1.1 + _seeded(n * 11) * 1.3, 14), puddleMat);
            puddle.rotation.x = -Math.PI / 2;
            const out = 2.4 + _seeded(n * 5) * 2.6;
            puddle.position.set(pos.x + N.x * out, CITY_GROUND.puddle, pos.z + N.z * out);
            puddle.userData.followsSpaces = true; _cityEnvGroup.add(puddle);
        }
    });
}

// ---- 2. Roadside props ----

function _buildDistrictDressing() {
    const kitProp = set => (r, seed) => CityKit.prop(set, r, seed, { live: e => _cityLive.push(e) });
    const full = _fullLayout();
    const MAKER = { finance: kitProp('finance'), alley: kitProp('alley'), market: kitProp('market'),
                    works: kitProp('works'), civic: kitProp('civic'),
                    township: _propTownship, railyard: _propRailyard, mine: _propMine,
                    ranch: _propRanch, badlands: _propBadlands };
    Object.keys(DISTRICT_BIOMES).forEach(key => {
        const make = MAKER[DISTRICT_BIOMES[key].props];
        if (!make) return;
        if (full && ['finance', 'alley', 'market', 'works', 'civic'].includes(DISTRICT_BIOMES[key].props)) return;
        _districtNodes(key).forEach((id, i) => {
            const pos = getPos(id).clone().setY(0);
            const out = _outwardDir(pos);
            const ang = _facingAngle(pos);
            // Two props per node, one each side of the road. The ring already
            // carries lamps on both sides, so it gets one and further out.
            const sides = ActiveMap.isHub(key) ? [1] : [1, -1];
            sides.forEach((s, k) => {
                const r = _seeded(i * 31 + k * 7 + key.length * 13);
                if (r > 0.86) return;                       // gaps, so it is not a fence
                const dist = (ActiveMap.isHub(key) ? 9 : 6.2) + _seeded(i * 17 + k) * 1.6;
                const p = pos.clone().addScaledVector(out, s * dist);
                const g = make(r, i * 3 + k);
                if (!g) return;
                g.position.copy(p).setY(0);
                g.rotation.y = ang + (s < 0 ? Math.PI : 0) + (_seeded(i + k) - 0.5) * 0.5;
                g.traverse(o => { if (o.isMesh) o.castShadow = true; });
                _cityEnvGroup.add(g);
            });
        });
    });
}

// Financial: planters, bollard rows, and a live stock ticker.

// ---- 3. One landmark per district ----
//
// Placed at the district's midpoint and set well back, so it reads as the thing
// the district is named after from the flyover and from the map view.
function _buildDistrictLandmarks() {
    // City's four landmarks live in CityKit.js (the map editor builds them too).
    const kitLm = key => () => CityKit.landmark(key, { live: e => _cityLive.push(e) });
    const BUILD = { fin: kitLm('fin'), ba: kitLm('ba'), shop: kitLm('shop'), ind: kitLm('ind'),
                    rail: _lmWaterTower, mine: _lmHeadframe, ranch: _lmGreatBarn, bad: _lmMesa };
    // A layout places City's landmarks with everything else.
    const laid = layoutFor(ActiveMap.id());
    Object.keys(BUILD).forEach(key => {
        if (laid && laid.items.some(it => it.model === 'lm-' + key)) return;
        const nodes = _districtNodes(key);
        if (!nodes.length) return;
        const mid = getPos(nodes[Math.floor(nodes.length / 2)]).clone().setY(0);
        const g = BUILD[key]();
        if (!g) return;
        g.position.copy(mid).addScaledVector(_outwardDir(mid), 30).setY(0);
        g.rotation.y = _facingAngle(mid);
        g.traverse(o => { if (o.isMesh) o.castShadow = true; });
        _cityEnvGroup.add(g);
    });
}

// ---- Token reactions (RELEASE_AUDIT M-01) ----
//
// Board tokens only ever hopped. Now a token jumps for joy on a coin gain,
// winces on a fine, and the one whose roll it is breathes while it waits, so
// the board reacts to what just happened to whom. Reactions stand aside the
// moment anything else animates the same token (a hop, a set piece).
const _reacts = new Map();          // mesh → { kind, t }
let _breathing = null;

export function tokenReact(player, kind, delay = 0, amp = 1) {
    if (!player || !player.mesh || !['cheer', 'flinch', 'slump'].includes(kind)) return;
    _reacts.set(player.mesh, { kind, t: -delay, amp });
}

/**
 * Everybody ELSE at the table reacts to what just happened to `seat`: they
 * slump when a rival scores big and cheer when a rival takes a hit. Staggered
 * a beat apart so it reads as a crowd, not a single twitch. Pure scale and
 * position on meshes that already exist, so it costs nothing to draw.
 */
export function crowdReact(seat, kind, delay = 0.25) {
    let i = 0;
    state.players.forEach(p => {
        if (!p || p.id === seat || !p.mesh) return;
        tokenReact(p, kind, delay + 0.12 * i++, kind === 'cheer' ? 0.7 : 1);
    });
}

function _meshBusy(m) {
    return state.cameraState === 'CINEMATIC' || activeAnims.some(a => a.obj === m || a.obj === m.position || a.obj === m.scale);
}
// Back to where the reaction found it. This used to set y = 0, which is
// inside the tile: a cheer left the token sunk to its ankles.
function _settleToken(m, y) {
    if (y !== undefined) m.position.y = y;
    m.scale.setScalar(1); m.rotation.z = 0;
}

function _tickReactions(dt, time) {
    const calm = _reduceMotion() ? 0.35 : 1;
    _reacts.forEach((r, m) => {
        if (!m.parent) { _reacts.delete(m); return; }
        if (_meshBusy(m)) {
            // A reaction that has not started yet waits out the set piece or
            // the hop in its way (up to a few seconds), so a crowd reacting to
            // a cinematic reacts when the camera comes back, not never.
            if (r.baseY === undefined && (r.wait = (r.wait || 0) + dt) < 6) return;
            // Cut short: hand the shape back, leave the position to whatever
            // is moving the token now.
            if (r.baseY !== undefined) { m.scale.setScalar(1); m.rotation.z = 0; }
            _reacts.delete(m); return;
        }
        r.t += dt;
        if (r.t < 0) return;
        const D = r.kind === 'cheer' ? 0.62 : r.kind === 'slump' ? 1.1 : 0.5;
        const p = Math.min(1, r.t / D), arc = Math.sin(p * Math.PI);
        if (r.baseY === undefined) r.baseY = m.position.y;
        const amp = r.amp || 1;
        if (r.kind === 'cheer') {
            m.position.y = r.baseY + arc * 1.7 * calm * amp;
            m.scale.set(1 - arc * 0.06, 1 + arc * 0.12, 1 - arc * 0.06);
        } else if (r.kind === 'slump') {
            // Sag and hold, then straighten: down fast, a slow sigh of a sway
            // while it hangs there, back up at the end.
            const hold = p < 0.2 ? p / 0.2 : p > 0.8 ? (1 - p) / 0.2 : 1;
            m.position.y = r.baseY - hold * 0.18;
            m.scale.set(1 + hold * 0.08, 1 - hold * 0.2, 1 + hold * 0.08);
            m.rotation.z = Math.sin(p * Math.PI * 2) * 0.12 * hold * calm;
        } else {
            m.scale.set(1 + arc * 0.16, 1 - arc * 0.22, 1 + arc * 0.16);
            m.rotation.z = Math.sin(p * Math.PI * 6) * 0.14 * (1 - p) * calm;
        }
        if (p >= 1) { _settleToken(m, r.baseY); _reacts.delete(m); }
    });

    // The waiting token breathes: a slow 3 % swell, nothing that moves it.
    const p = state.players[state.activePlayer];
    const m = p && p.mesh;
    const want = m && state.gameState === 'PRE_ROLL' && !_reacts.has(m) && !_meshBusy(m) && !_gamePaused ? m : null;
    if (_breathing && _breathing !== want) { _breathing.scale.setScalar(1); _breathing = null; }
    if (want) {
        _breathing = want;
        const b = Math.sin(time * 2.4) * 0.03 * calm;
        want.scale.set(1 - b * 0.4, 1 + b, 1 - b * 0.4);
    }
}

// ---- Traffic and people (RELEASE_AUDIT C-01) ----
//
// The city was a still diorama: parked cars, nobody walking. The player roads
// are the ring and the lobes, and nothing may drive on those — a car crossing
// a token's hop reads as a bug, not as life. So the traffic runs on four
// avenues out through the gaps between districts, each a closed out-and-back
// loop so no car ever pops in or out; and people pace the inner pavement of
// each district, past the props, clear of the lobe ends where the spurs join.
//
// One InstancedMesh for every car and two for the people (bodies, heads): three
// draw calls however many there are. They stand still while the match is paused
// and under Battery saver.
const TRAFFIC = { perAvenue: 3, r0: 66, r1: 124, lane: 1.7, walkersPerDistrict: 7 };

function _mergeColoured(parts) {
    let count = 0;
    const geos = parts.map(({ geo, m, c }) => {
        const g = (geo.index ? geo.toNonIndexed() : geo.clone());
        g.applyMatrix4(m);
        count += g.attributes.position.count;
        return { g, c };
    });
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
    let off = 0;
    geos.forEach(({ g, c }) => {
        const n = g.attributes.position.count;
        pos.set(g.attributes.position.array.subarray(0, n * 3), off * 3);
        nor.set(g.attributes.normal.array.subarray(0, n * 3), off * 3);
        for (let i = 0; i < n; i++) col.set(c, (off + i) * 3);
        off += n;
        g.dispose();
    });
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
}

/** The avenues: one down the middle of each gap between two districts. */
function _avenues(runs) {
    return runs.map((run, i) => {
        const next = runs[(i + 1) % runs.length];
        let d = next.deg[0] - run.deg[1];
        while (d > 180) d -= 360;
        while (d < -180) d += 360;
        const a = (run.deg[1] + d / 2) * Math.PI / 180;
        return { dir: new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), side: new THREE.Vector3(Math.sin(a), 0, Math.cos(a)) };
    });
}

function _buildTraffic() {
    if (_isClover()) return;
    const runs = districtRuns();
    if (!runs.length) return;

    // ---- Avenues: the middle of each gap between two districts. ----
    const avenues = _avenues(runs);
    avenues.forEach(av => {
        const p0 = av.dir.clone().multiplyScalar(TRAFFIC.r0 - 3), p1 = av.dir.clone().multiplyScalar(TRAFFIC.r1 + 3);
        _cityEnvGroup.add(_ribbon([p0, p1], 9.5, _CM.sidewalk, CITY_GROUND.walk));
        _cityEnvGroup.add(_ribbon([p0, p1], 7, _CM.asphalt, CITY_GROUND.road));
        // A turning circle at the inner end, so the U-turn has somewhere to be.
        const pad = new THREE.Mesh(new THREE.CircleGeometry(4.2, 20), _CM.asphalt);
        pad.rotation.x = -Math.PI / 2; pad.position.copy(av.dir).multiplyScalar(TRAFFIC.r0).setY(CITY_GROUND.road);
        pad.receiveShadow = true;
        _cityEnvGroup.add(pad);
    });

    // ---- Cars: one merged, vertex-coloured shape; the instance colour paints
    // the body and tints the glass and tyres a little, which reads fine. ----
    const M = (x, y, z, rx = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), new THREE.Vector3(1, 1, 1));
    const wheel = new THREE.CylinderGeometry(0.38, 0.38, 0.3, 8);
    const carGeo = _mergeColoured([
        { geo: _roundedBox(3.9, 1.0, 1.7, 0.32, 3), m: M(0, 0.78, 0), c: [1, 1, 1] },
        { geo: _roundedBox(2.0, 0.8, 1.5, 0.3, 3), m: M(-0.25, 1.5, 0), c: [0.32, 0.4, 0.52] },
        ...[[-1.3, 0.65], [1.3, 0.65], [-1.3, -0.65], [1.3, -0.65]].map(([x, z]) =>
            ({ geo: wheel, m: M(x, 0.38, z, Math.PI / 2), c: [0.12, 0.12, 0.12] })),
    ]);
    wheel.dispose();
    const nCars = avenues.length * TRAFFIC.perAvenue;
    const cars = new THREE.InstancedMesh(carGeo,
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.3 }), nCars);
    cars.castShadow = true;
    cars.frustumCulled = false;       // instances roam far beyond the base shape's bounds
    const paints = [0xdc2626, 0x2563eb, 0xf8fafc, 0x111827, 0x16a34a, 0xf59e0b, 0x7c3aed, 0x0ea5e9];
    const straight = TRAFFIC.r1 - TRAFFIC.r0, turn = Math.PI * TRAFFIC.lane;
    const loop = 2 * straight + 2 * turn;
    const carState = [];
    for (let i = 0; i < nCars; i++) {
        cars.setColorAt(i, new THREE.Color(paints[Math.floor(_seeded(i * 7 + 3) * paints.length)]));
        carState.push({ av: avenues[i % avenues.length], d: (Math.floor(i / avenues.length) / TRAFFIC.perAvenue + _seeded(i * 13) * 0.2) * loop,
                        speed: 7 + _seeded(i * 5 + 1) * 4 });
    }
    _cityEnvGroup.add(cars);

    // ---- People ----
    const body = new THREE.CylinderGeometry(0.3, 0.36, 1.15, 8);
    body.translate(0, 0.62, 0);
    const head = new THREE.SphereGeometry(0.27, 10, 8);
    head.translate(0, 1.47, 0);
    const walkers = [];
    runs.forEach((run, ri) => {
        const curve = new THREE.CatmullRomCurve3(lobeSamples(run, 40));
        for (let k = 0; k < TRAFFIC.walkersPerDistrict; k++) {
            const seed = ri * 41 + k * 7;
            // The middle of the pavement's inner side: the district's slabs
            // and the token path are inside 8, the pavement ends at 11.5.
            walkers.push({ curve, len: curve.getLength(), seed,
                           off: WALK_OFF[0] + _seeded(seed) * (WALK_OFF[1] - WALK_OFF[0]), phase: _seeded(seed + 1) * 2,
                           speed: 1.1 + _seeded(seed + 2) * 0.6 });
        }
    });
    const bodies = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.8 }), walkers.length);
    const heads = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ roughness: 0.7 }), walkers.length);
    const coats = [0xef4444, 0x3b82f6, 0x22c55e, 0xeab308, 0xa855f7, 0xf97316, 0x14b8a6, 0xe5e7eb, 0x334155];
    const skins = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac];
    walkers.forEach((w, i) => {
        bodies.setColorAt(i, new THREE.Color(coats[Math.floor(_seeded(w.seed + 3) * coats.length)]));
        heads.setColorAt(i, new THREE.Color(skins[Math.floor(_seeded(w.seed + 4) * skins.length)]));
    });
    [bodies, heads].forEach(m => { m.castShadow = false; m.frustumCulled = false; m.userData.walkers = true; _cityEnvGroup.add(m); });
    cars.userData.moving = true;

    const entry = { kind: 'traffic', cars, carState, bodies, heads, walkers, loop, straight, turn, t: 0 };
    _walkersNow = walkers;
    _cityLive.push(entry);
    _tickTraffic(entry, 0.001, true); // place everything before the first frame, saver or not
}

const _tfM = new THREE.Matrix4(), _tfQ = new THREE.Quaternion(), _tfP = new THREE.Vector3(),
      _tfS = new THREE.Vector3(1, 1, 1), _tfUp = new THREE.Vector3(0, 1, 0), _tfT = new THREE.Vector3();

// How far out from the district's centre line people walk, on its inner side.
// They walked 9.6-11, out to the pavement's very edge where it meets the
// street, and the u range took them into the corners where the spurs join;
// 9.6-10.4 and 0.16-0.84 keep them on the middle of the pavement.
const WALK_OFF = [9.6, 10.4], WALK_U = [0.16, 0.84];
let _walkersNow = null;

// Where walker `w` is at phase p (0-2: out and back); the road's tangent there
// is left in _tfT.
function _walkerAt(w, p, out) {
    const u = WALK_U[0] + (WALK_U[1] - WALK_U[0]) * (p < 1 ? p : 2 - p);
    const at = w.curve.getPointAt(u);
    w.curve.getTangentAt(u, _tfT);
    let nx = -_tfT.z, nz = _tfT.x;                             // a quarter turn in XZ
    if (nx * at.x + nz * at.z > 0) { nx = -nx; nz = -nz; }     // the inner side
    return out.set(at.x + nx * w.off, 0, at.z + nz * w.off);
}

/** QA: every walker's whole beat, `n` points each, as [x, z]. */
export function qaWalkerPaths(n = 32) {
    if (!_walkersNow) return [];
    const v = new THREE.Vector3();
    return _walkersNow.map(w => Array.from({ length: n + 1 }, (_, k) => { _walkerAt(w, k / n, v); return [v.x, v.z]; }));
}

function _tickTraffic(e, dt, force = false) {
    if (!force && (!dt || _batteryOn)) return;
    e.t += dt;
    const { r0, lane } = TRAFFIC;
    // Cars: out along the right-hand lane, round the far end, back along the
    // other, round the turning circle.
    e.carState.forEach((c, i) => {
        c.d = (c.d + c.speed * dt) % e.loop;
        const { dir, side } = c.av;
        let d = c.d, x, z, hx, hz;
        if (d < e.straight) {                                     // outbound
            const r = r0 + d;
            x = dir.x * r + side.x * lane; z = dir.z * r + side.z * lane; hx = dir.x; hz = dir.z;
        } else if ((d -= e.straight) < e.turn) {                  // far U-turn
            const a = d / lane;                                   // 0..π
            const cx = dir.x * TRAFFIC.r1, cz = dir.z * TRAFFIC.r1;
            x = cx + side.x * lane * Math.cos(a) + dir.x * lane * Math.sin(a);
            z = cz + side.z * lane * Math.cos(a) + dir.z * lane * Math.sin(a);
            hx = -side.x * Math.sin(a) + dir.x * Math.cos(a); hz = -side.z * Math.sin(a) + dir.z * Math.cos(a);
        } else if ((d -= e.turn) < e.straight) {                  // inbound
            const r = TRAFFIC.r1 - d;
            x = dir.x * r - side.x * lane; z = dir.z * r - side.z * lane; hx = -dir.x; hz = -dir.z;
        } else {                                                  // turning circle
            const a = (d - e.straight) / lane;
            const cx = dir.x * r0, cz = dir.z * r0;
            x = cx - side.x * lane * Math.cos(a) - dir.x * lane * Math.sin(a);
            z = cz - side.z * lane * Math.cos(a) - dir.z * lane * Math.sin(a);
            hx = side.x * Math.sin(a) - dir.x * Math.cos(a); hz = side.z * Math.sin(a) - dir.z * Math.cos(a);
        }
        _tfQ.setFromAxisAngle(_tfUp, Math.atan2(-hz, hx));
        _tfM.compose(_tfP.set(x, 0, z), _tfQ, _tfS);
        e.cars.setMatrixAt(i, _tfM);
    });
    e.cars.instanceMatrix.needsUpdate = true;

    // People: pace the inner pavement end to end and back, with a little bob.
    e.walkers.forEach((w, i) => {
        const p = (w.phase + e.t * w.speed / w.len) % 2;
        _walkerAt(w, p, _tfP);
        const fwd = p < 1 ? 1 : -1;
        const bob = Math.abs(Math.sin(e.t * 7 + w.seed)) * 0.08;
        _tfQ.setFromAxisAngle(_tfUp, Math.atan2(-_tfT.z * fwd, _tfT.x * fwd));
        _tfM.compose(_tfP.setY(bob), _tfQ, _tfS);
        e.bodies.setMatrixAt(i, _tfM);
        e.heads.setMatrixAt(i, _tfM);
    });
    e.bodies.instanceMatrix.needsUpdate = true;
    e.heads.instanceMatrix.needsUpdate = true;
}

// ---- Motion ----
//
// Four cheap systems, all driven from _loop(). A city that never moves reads as
// a diorama; these are what make it read as a place with something going on.
const _cityLive = [];

function _animateCityLife(time, dt) {
    for (let i = 0; i < _cityLive.length; i++) {
        const e = _cityLive[i];
        if (e.kind === 'traffic') { _tickTraffic(e, dt); continue; }
        if (e.kind === 'steam') {
            // Puffs march up on staggered phases, fading as they rise.
            const base = e.base ?? 0.3;
            e.puffs.forEach((p, k) => {
                const t = ((time * 0.32 + k / e.puffs.length + _seeded(e.seed + k)) % 1);
                p.position.y = base + t * e.rise;
                p.position.x = (e.x ?? 0) + Math.sin(t * 3 + k) * e.spread * t;
                p.position.z = (e.z ?? 0) + Math.cos(t * 2.2 + k) * e.spread * t;
                p.scale.setScalar(0.5 + t * 1.4);
                p.material.opacity = Math.sin(t * Math.PI) * 0.34;
            });
        } else if (e.kind === 'neon') {
            // Dead tubes: mostly lit, with an occasional stutter.
            const n = _seeded(Math.floor(time * 9) + e.seed);
            const on = n > 0.12 ? 1 : 0.15;
            e.parts.forEach(m => { m.opacity = on; m.transparent = on < 1; });
        } else if (e.kind === 'ticker') {
            // Bars step every ~0.9 s, so the board is always saying something.
            const step = Math.floor(time / 0.9);
            e.bars.forEach((bar, k) => {
                const v = _seeded(step + e.seed * 3 + k * 11);
                bar.scale.y = 0.4 + v * 1.3;
                bar.material.color.setHex(v > 0.45 ? 0x22c55e : 0xef4444);
            });
        } else if (e.kind === 'motes') {
            // Drift on a loop, always facing the camera so a flat plane reads as
            // a speck of light from any angle.
            e.parts.forEach((p, k) => {
                const t = (time * 0.09 * (e.rise >= 0 ? 1 : -1) + p.phase) % 1;
                const u = t < 0 ? t + 1 : t;
                p.m.position.y = p.base.y + (u - 0.5) * Math.abs(e.rise) * 12;
                p.m.position.x = p.base.x + Math.sin(time * 0.3 + k) * 1.6;
                p.m.position.z = p.base.z + Math.cos(time * 0.24 + k * 1.3) * 1.6;
                p.m.material.opacity = 0.15 + Math.sin(u * Math.PI) * 0.6;
                if (camera) p.m.quaternion.copy(camera.quaternion);
            });
        } else if (e.kind === 'beacon') {
            const b = (Math.sin(time * 2.4) + 1) * 0.5;
            e.mat.color.setRGB(1, 0.15 + b * 0.1, 0.1 + b * 0.08);
        } else if (e.kind === 'windmill') {
            // The one thing on the Ranch that moves, and the reason golden hour
            // out there does not read as a photograph. Seeded speed so a row of
            // pumps does not turn in lockstep.
            e.fan.rotation.z = time * (0.7 + _seeded(e.seed) * 0.6);
        } else if (e.kind === 'devil') {
            // A dust devil: spheres spiralling up a cone, widening and fading.
            // It walks a little, because a stationary one reads as a smoke
            // machine rather than as weather.
            const drift = Math.sin(time * 0.22 + e.seed) * 3.2;
            e.parts.forEach((p, k) => {
                const t = ((time * 0.35 + k / e.parts.length) % 1);
                const spin = t * 9 + e.seed;
                const r = 0.4 + t * 1.9;
                p.position.set(drift + Math.cos(spin) * r, 0.4 + t * 6.5,
                               Math.sin(spin) * r);
                p.material.opacity = Math.sin(t * Math.PI) * 0.22;
                p.scale.setScalar(0.6 + t * 1.1);
            });
        }
    }
}


// ============================================================
// STAR TERRITORY — the Clover, dressed
// ============================================================
//
// Five places, five times of day, and the rule docs/DISTRICTS.md established:
// a region is told apart by its SHAPE first, its LIGHT second and its props
// third. A follow camera nineteen units back and twenty-six up cannot see the
// sky gradient at all, so everything below is aimed at what is actually in
// frame — the ground under the tiles and the six metres either side of the
// road.
//
// Nothing here is new architecture. The six data-driven dressing passes above
// (surfaces, props, landmarks, lights, spans, motes) reach these builders by
// name off DISTRICT_BIOMES, exactly as they already did for City's four. Only
// the ground and the centrepiece are per-board geometry, because a city has a
// ring road and a fountain and a territory has a hub ring and a town square.

// ---- The ground the Territory stands on --------------------------------
//
// City's base disc carries a block texture — roads and rooftops seen from
// above, which is what the gaps between its districts should look like. Out
// here the gaps are scrub and dry grass, and the single strongest cue that this
// is not the city is that the ground between the roads has nothing on it.
let _prairieTex = null;
function _prairieTexture() {
    if (_prairieTex || typeof document === 'undefined') return _prairieTex;
    const S = 256;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#8a7048'; g.fillRect(0, 0, S, S);
    // Big soft blotches rather than per-pixel noise: noise at this scale reads
    // as static from the map view and as nothing at all from the follow camera.
    const tints = ['#7d6a44', '#95805a', '#6f5e3c', '#a08b62'];
    for (let i = 0; i < 90; i++) {
        const x = _sr(i * 3 + 1) * S, y = _sr(i * 5 + 2) * S;
        const r = 10 + _sr(i * 7 + 3) * 26;
        g.globalAlpha = 0.35 + _sr(i * 11) * 0.3;
        g.fillStyle = tints[Math.floor(_sr(i * 13) * tints.length)];
        g.beginPath();
        g.ellipse(x, y, r, r * (0.5 + _sr(i * 17) * 0.7), _sr(i * 19) * 3.14, 0, 6.29);
        g.fill();
    }
    // Sage clumps: sparse dark-green specks, enough to read as plants.
    g.globalAlpha = 0.5;
    for (let i = 0; i < 220; i++) {
        g.fillStyle = _sr(i * 23) > 0.5 ? '#5f6b36' : '#4d5a2c';
        const x = _sr(i * 29 + 4) * S, y = _sr(i * 31 + 5) * S;
        g.beginPath(); g.arc(x, y, 1.2 + _sr(i * 37) * 2.2, 0, 6.29); g.fill();
    }
    g.globalAlpha = 1;
    _prairieTex = new THREE.CanvasTexture(c);
    _prairieTex.wrapS = _prairieTex.wrapT = THREE.RepeatWrapping;
    _prairieTex.repeat.set(6, 6);
    return _prairieTex;
}

// Per-territory ground tints — the second signal after shape. Deliberately
// close in value for the same reason City's are: the light out here is strong
// and these are large flat areas facing straight up at it, so a colour that
// reads as mid-tone written down renders as glare.
const _TERR_GROUND = {
    rail:  0x4f4a44,   // oiled ballast
    mine:  0x2e2723,   // wet rock and spoil
    ranch: 0x55602f,   // grazed grass over packed earth
    bad:   0x9e8d6a,   // salt hardpan
};

function _buildTerritoryGround() {
    const L = ActiveMap.layout();
    if (!L) return;

    // The plain everything stands on.
    const tex = _prairieTexture();
    // WIDE ENOUGH TO PUT THE HORIZON ON. The first pass made this 150 and then
    // moved the mesas out to 155–210 to stop them crowding the lobes, which
    // left every one of them standing on nothing — photographed at
    // qa/shot-map-star_territory-top.png as a visible disc edge with rock
    // floating past it.
    const base = new THREE.Mesh(
        new THREE.CircleGeometry(260, 72),
        new THREE.MeshStandardMaterial({
            color: tex ? 0xffffff : 0x8a7048, roughness: 0.98, map: tex || null }));
    base.rotation.x = -Math.PI / 2;
    base.position.y = -0.62;
    base.receiveShadow = true;
    _cityEnvGroup.add(base);

    // ---- Perdition: the hub ring road ----------------------------------
    // A plain band, and deliberately the only plain circle on the board — the
    // lobes hang off it and the town square sits inside it.
    const road = new THREE.Mesh(
        new THREE.RingGeometry(L.HUB_R - 7, L.HUB_R + 7, 64),
        new THREE.MeshStandardMaterial({ color: 0x6b4f33, roughness: 0.98 }));
    road.rotation.x = -Math.PI / 2; road.position.y = -0.61;
    road.receiveShadow = true;
    _cityEnvGroup.add(road);

    // Wagon ruts, not a painted centre line: out here the road is not marked,
    // it is worn. Two continuous tracks either side of the crown of the road.
    const rutMat = new THREE.MeshStandardMaterial({ color: 0x53402a, roughness: 1 });
    [L.HUB_R - 2.4, L.HUB_R + 2.4].forEach(r => {
        const rut = new THREE.Mesh(new THREE.RingGeometry(r - 0.28, r + 0.28, 64), rutMat);
        rut.rotation.x = -Math.PI / 2; rut.position.y = -0.595;
        _cityEnvGroup.add(rut);
    });

    // ---- The four lobes ------------------------------------------------
    //
    // A lobe's road is a FULL CIRCLE: its twelve nodes run from +165 degrees
    // round to -165 about the lobe centre, which is 330 degrees of it, and the
    // missing 30 is where the junction and the rejoin node sit on the hub ring.
    // So the band is a plain ring rather than a sampled ribbon — the one place
    // the Clover's geometry is simpler than City's rather than harder.
    cloverLobes().forEach(lobe => {
        const a  = (L.junctions[lobe.jn] || 0) * Math.PI / 180;
        const cx = L.LOBE_C * Math.cos(a), cz = -L.LOBE_C * Math.sin(a);
        const col = _TERR_GROUND[lobe.key] ?? 0x6b4f33;

        const band = new THREE.Mesh(
            new THREE.RingGeometry(L.LOBE_R - 8, L.LOBE_R + 8, 56),
            new THREE.MeshStandardMaterial({ color: col, roughness: 0.97 }));
        band.rotation.x = -Math.PI / 2;
        band.position.set(cx, -0.605, cz);
        band.receiveShadow = true;
        _cityEnvGroup.add(band);

        // The corral in the middle — the hole a ring leaves. A shade darker, so
        // the lobe reads as an enclosure you ride around rather than as a road
        // that happens to curve.
        const inner = new THREE.Mesh(
            new THREE.CircleGeometry(L.LOBE_R - 8, 40),
            new THREE.MeshStandardMaterial({ color: _tint(col, 0.74), roughness: 0.99 }));
        inner.rotation.x = -Math.PI / 2;
        inner.position.set(cx, -0.615, cz);
        _cityEnvGroup.add(inner);
    });
}

// ---- Perdition's town square -------------------------------------------
//
// City's centrepiece is a fountain in a park, and you see it over the top of
// the ring road on every lap. Perdition's is the courthouse and the gallows
// frame — the two things the Territory has instead of law, standing in the one
// part of the board nobody can walk on.
function _buildTerritoryCentre() {
    const wood  = _dressMat(0x6b4a2c, { rough: 0.9 });
    const dark  = _dressMat(0x4a3320, { rough: 0.92 });
    const stone = _dressMat(0xbdae92, { rough: 0.85 });

    // Packed square inside the ring.
    const sq = new THREE.Mesh(new THREE.CircleGeometry(13, 40),
        new THREE.MeshStandardMaterial({ color: 0x7d6444, roughness: 0.98 }));
    sq.rotation.x = -Math.PI / 2; sq.position.y = -0.585;
    _cityEnvGroup.add(sq);

    // Courthouse: a squat stone block with a clock tower. The clock is what
    // makes it read as a courthouse from the flyover rather than as a shed.
    const court = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(11, 6, 8), stone);
    body.position.y = 3; court.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(12, 0.5, 9), dark);
    roof.position.y = 6.3; court.add(roof);
    const tower = new THREE.Mesh(new THREE.BoxGeometry(3.6, 7, 3.6), stone);
    tower.position.y = 9.5; court.add(tower);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(3.0, 3.0, 4), dark);
    cap.position.y = 14.4; cap.rotation.y = Math.PI / 4; court.add(cap);
    // Stuck at ten to four, which is the hour the whole board is lit for.
    [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach(rot => {
        const face = new THREE.Mesh(new THREE.CircleGeometry(1.35, 20),
            new THREE.MeshStandardMaterial({ color: 0xf6ecd2, emissive: 0xf0d9a0, emissiveIntensity: 0.35 }));
        face.position.set(Math.sin(rot) * 1.85, 10.2, Math.cos(rot) * 1.85);
        face.rotation.y = rot;
        court.add(face);
        const hands = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, 0.06), dark);
        hands.position.set(Math.sin(rot) * 1.92, 10.2, Math.cos(rot) * 1.92);
        hands.rotation.y = rot; hands.rotation.z = 0.5;
        court.add(hands);
    });
    court.position.set(0, 0, -3.5);
    court.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    _cityEnvGroup.add(court);

    // The gallows frame, empty. Two posts and a beam — the silhouette does the
    // work and nothing hangs from it.
    const gal = new THREE.Group();
    [-2.2, 2.2].forEach(x => {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6.4, 0.5), wood);
        post.position.set(x, 3.2, 0); gal.add(post);
    });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.5, 0.5), wood);
    beam.position.y = 6.5; gal.add(beam);
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.8, 6),
        _dressMat(0xbba475, { rough: 1 }));
    rope.position.set(1.2, 5.4, 0); gal.add(rope);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.4, 3.2), dark);
    deck.position.y = 0.2; gal.add(deck);
    gal.position.set(7.5, 0, 6.0); gal.rotation.y = -0.5;
    gal.traverse(o => { if (o.isMesh) o.castShadow = true; });
    _cityEnvGroup.add(gal);

    // A well, so the square is a place people use rather than a stage set.
    const well = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.6, 1.2, 14), stone);
    ring.position.y = 0.6; well.add(ring);
    [-1.4, 1.4].forEach(x => {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.26, 2.6, 0.26), wood);
        p.position.set(x, 1.3, 0); well.add(p);
    });
    const wroof = new THREE.Mesh(new THREE.ConeGeometry(2.1, 1.1, 4), dark);
    wroof.position.y = 3.0; wroof.rotation.y = Math.PI / 4; well.add(wroof);
    well.position.set(-7.5, 0, 5.5);
    well.traverse(o => { if (o.isMesh) o.castShadow = true; });
    _cityEnvGroup.add(well);
}

// A lantern on a post — Perdition's street lighting. Shorter and warmer than
// City's electric lamp, and the glass is the only thing on it that glows.
function _mkLanternPost(pos) {
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 4.2, 7),
        _dressMat(0x5a4029, { rough: 0.92 }));
    post.position.y = 2.1; g.add(post);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.9),
        _dressMat(0x3a3a3a, { rough: 0.6, metal: 0.5 }));
    arm.position.set(0, 4.1, 0.45); g.add(arm);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.7),
        new THREE.MeshStandardMaterial({ color: 0xffe4a8, emissive: 0xffb03a, emissiveIntensity: 1.1 }));
    glass.position.set(0, 3.75, 0.9); g.add(glass);
    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.42, 4),
        _dressMat(0x2f2f2f, { rough: 0.6, metal: 0.4 }));
    hood.position.set(0, 4.35, 0.9); hood.rotation.y = Math.PI / 4; g.add(hood);
    g.position.copy(pos);
    g.traverse(o => { if (o.isMesh) o.castShadow = true; });
    return g;
}

// ---- What stands on each territory's plots -----------------------------

const _WOOD = [0x8a6239, 0x6f4c2b, 0x9a7548, 0x5d4126];

/** Perdition: a false-front store with a boardwalk. */
function _mkFalseFront(pos, seed) {
    const g = new THREE.Group();
    const wood = _dressMat(_WOOD[Math.floor(_seeded(seed * 5 + 1) * _WOOD.length)], { rough: 0.9 });
    const h = 4.6 + _seeded(seed * 7) * 2.2;
    const w = 6.5 + _seeded(seed * 11) * 2.0;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, 6), wood);
    body.position.y = h / 2; g.add(body);
    // THE FALSE FRONT IS THE WHOLE POINT. A western storefront is a one-storey
    // shed with a flat parapet nailed to the front so it looks like two — it is
    // the single silhouette that says "frontier town", and nothing else does.
    const front = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, h * 0.55, 0.4),
        _dressMat(0xa5804f, { rough: 0.88 }));
    front.position.set(0, h + h * 0.26, 3.1); g.add(front);
    // Boardwalk, awning and its posts.
    const walk = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.3, 2.2),
        _dressMat(0x7a5a36, { rough: 0.95 }));
    walk.position.set(0, 0.15, 4.2); g.add(walk);
    const awn = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.22, 2.6),
        _dressMat(0x513824, { rough: 0.9 }));
    awn.position.set(0, 3.1, 4.3); g.add(awn);
    [-(w / 2) + 0.3, (w / 2) - 0.3].forEach(x => {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.0, 0.24), _dressMat(0x513824, { rough: 0.9 }));
        p.position.set(x, 1.5, 5.3); g.add(p);
    });
    // Door and two windows, warm inside.
    const lit = new THREE.MeshStandardMaterial({ color: 0xffe0a0, emissive: 0xffb545, emissiveIntensity: 0.6 });
    [-1.9, 1.9].forEach(x => {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.3), lit);
        win.position.set(x, 2.1, 3.02); g.add(win);
    });
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.3, 0.14), _dressMat(0x3e2c1b, { rough: 0.9 }));
    door.position.set(0, 1.15, 3.05); g.add(door);
    g.position.copy(pos);
    return g;
}

/** Ironwood Railyard: long timber sheds with corrugated roofs. */
function _mkRailShed(pos, seed) {
    const g = new THREE.Group();
    const plank = _dressMat(0x5d4c3a, { rough: 0.93 });
    const iron  = _dressMat(0x6a6f74, { rough: 0.55, metal: 0.6 });
    const h = 4.0 + _seeded(seed * 3) * 1.6;
    const body = new THREE.Mesh(new THREE.BoxGeometry(9, h, 6.5), plank);
    body.position.y = h / 2; g.add(body);
    // A BARREL VAULT, sunk into the body so only the crown shows.
    //
    // The first pass used a half-cylinder standing on the wall plate at full
    // radius, and after the quarter turn that puts its axis along the building
    // its open face pointed sideways — so every shed in the yard rendered as an
    // oil drum lying on its side. Photographed at qa/shot-map-star_territory-*
    // before the fix. A full cylinder pushed down into the walls gives the
    // corrugated crown a goods shed actually has, and the buried half costs
    // nothing because nothing can see it.
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 9.3, 14), iron);
    roof.rotation.z = Math.PI / 2;
    // Sunk most of the way into the walls. At radius 3.3 sitting 1.5 down it
    // was still wider than the 6.5-deep body and read as a drum lying on the
    // shed from directly above; this leaves a crown rather than a barrel.
    roof.position.y = h - 1.7; g.add(roof);
    // An eave lip either side, so the roof meets a wall instead of floating.
    [-3.1, 3.1].forEach(z => {
        const eave = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.22, 0.5), iron);
        eave.position.set(0, h - 0.1, z); g.add(eave);
    });
    // Sliding door on a rail.
    const door = new THREE.Mesh(new THREE.BoxGeometry(3.2, h * 0.75, 0.2), _dressMat(0x46382b, { rough: 0.9 }));
    door.position.set(-1.4, h * 0.375, 3.3); g.add(door);
    const railBar = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.16, 0.16), iron);
    railBar.position.set(0, h * 0.78, 3.35); g.add(railBar);
    // Stacked sleepers against the wall.
    for (let i = 0; i < 4; i++) {
        const s = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.4, 0.6), _dressMat(0x3f3128, { rough: 0.97 }));
        s.position.set(3.2, 0.2 + i * 0.42, 3.9 - (i % 2) * 0.3);
        s.rotation.y = (i % 2) * 0.08;
        g.add(s);
    }
    g.position.copy(pos);
    return g;
}

/** Cinder Mine: a rock face with timber shoring and an adit mouth. */
function _mkMineWorks(pos, seed) {
    const g = new THREE.Group();
    const rock   = _dressMat(0x3a322c, { rough: 0.98 });
    const timber = _dressMat(0x5b452e, { rough: 0.94 });
    // THE ROCK FACE IS A BACKDROP, NOT A WALL.
    //
    // The first pass built three boxes up to 7 wide and 9.5 tall at every node,
    // set 14 units back — from the street camera they closed the road off
    // completely and read as grey crates rather than as rock
    // (qa/shot-map-star_territory-street.png). They are also registered with
    // the occluder fader at the region's footprint half of 5.5, which an
    // 11-unit spread badly underestimates, so the fade could not rescue them.
    //
    // Now: tapered, few-sided prisms — the same shape language as the buttes in
    // Boot Hill and the mesas on the horizon — kept inside the footprint they
    // declare, and low enough to see the board over.
    // Varied hard, and near-plumb. The first fix made them the right SIZE and
    // left them identical: the same 62%-taper hexagon twenty-four times over,
    // in one grey, reads as a row of chess pawns. Three tones, a wide height
    // spread, and walls that stand almost vertical — rock is cut back at the
    // top by weather, not moulded.
    const tones = [0x3a322c, 0x2f2823, 0x453b33];
    for (let i = 0; i < 3; i++) {
        const r = 1.4 + _seeded(seed * 5 + i) * 2.4;
        const h = 2.2 + _seeded(seed * 7 + i) * 5.2;
        const slab = new THREE.Mesh(
            new THREE.CylinderGeometry(r * 0.84, r, h, 5 + Math.floor(_seeded(seed * 9 + i) * 3)),
            _dressMat(tones[Math.floor(_seeded(seed * 11 + i) * tones.length)], { rough: 0.99 }));
        slab.position.set((i - 1) * 3.0, h / 2, -0.6 - _seeded(seed + i) * 1.4);
        slab.rotation.y = _seeded(seed * 3 + i) * 1.4;
        slab.scale.z = 0.7 + _seeded(seed * 13 + i) * 0.7;
        g.add(slab);
    }
    // The adit: a timber frame round a black hole, which is the one shape that
    // says "you are underground" to a camera that cannot see a ceiling.
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 3.0),
        new THREE.MeshBasicMaterial({ color: 0x08060a }));
    mouth.position.set(0, 1.5, 2.35); g.add(mouth);
    [-1.5, 1.5].forEach(x => {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.4, 0.42), timber);
        p.position.set(x, 1.7, 2.4); g.add(p);
    });
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.45, 0.45), timber);
    lintel.position.set(0, 3.55, 2.4); g.add(lintel);
    // One lantern on the frame. The Mine's only light is the one somebody hung.
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.6, 0.5),
        new THREE.MeshStandardMaterial({ color: 0xffd08a, emissive: 0xff8a2a, emissiveIntensity: 1.4 }));
    lamp.position.set(1.5, 3.1, 2.7); g.add(lamp);
    g.position.copy(pos);
    return g;
}

/** Longhorn Ranch: barns and sheds under a gambrel roof. */
function _mkRanchBuilding(pos, seed) {
    const g = new THREE.Group();
    const red  = _dressMat(_seeded(seed * 3) > 0.45 ? 0x8e3a26 : 0x7d5232, { rough: 0.92 });
    const dark = _dressMat(0x46362a, { rough: 0.9 });
    const h = 4.4 + _seeded(seed * 5) * 2.2;
    const body = new THREE.Mesh(new THREE.BoxGeometry(9.5, h, 7), red);
    body.position.y = h / 2; g.add(body);
    // A GAMBREL ROOF, not a gable — two pitches a side. It is the barn
    // silhouette; a plain triangle reads as a house instead.
    [[-1, 0.9, 3.0, 0.85], [1, 0.9, 3.0, 0.85], [-1, 2.5, 1.0, 0.42], [1, 2.5, 1.0, 0.42]]
        .forEach(([sx, dy, dz, rot]) => {
            const p = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.35, dz === 3.0 ? 3.0 : 2.6), dark);
            p.position.set(0, h + dy, sx * dz);
            p.rotation.x = sx * rot;
            g.add(p);
        });
    // Big double doors with an X brace, white-painted.
    const white = _dressMat(0xe4d9c2, { rough: 0.85 });
    [-1.3, 1.3].forEach(x => {
        const d = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.4, 0.18), white);
        d.position.set(x, 1.7, 3.55); g.add(d);
        const br = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.2, 0.06), dark);
        br.position.set(x, 1.7, 3.66); br.rotation.z = x > 0 ? 0.9 : -0.9; g.add(br);
    });
    // The loft door, up in the gable.
    const loft = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 0.16), dark);
    loft.position.set(0, h + 0.4, 3.55); g.add(loft);
    g.position.copy(pos);
    return g;
}

/** Boot Hill: nothing is built out here. What stands beside the road is rock. */
function _mkBadlandsRock(pos, seed) {
    const g = new THREE.Group();
    const strata = [0xb09774, 0x967c58, 0xc2ad89, 0x7f6848];
    // ONE butte per plot, occasionally two. The first pass built two or three
    // small ones at every node and the whole territory read as gravel — twelve
    // nodes times two sides times three columns is seventy-odd rocks, which is
    // scree, not landscape.
    const n = _seeded(seed * 19) > 0.72 ? 2 : 1;
    for (let i = 0; i < n; i++) {
        // A butte is flat-topped and layered, which is what tells it apart from
        // a boulder — so these are stacked slabs of decreasing width, not a
        // sphere with noise on it.
        const h = 5.0 + _seeded(seed * 5 + i) * 8.0;
        const layers = 3 + Math.floor(_seeded(seed * 7 + i) * 3);
        const col = new THREE.Group();
        let y = 0;
        for (let k = 0; k < layers; k++) {
            const r = (5.2 - k * 0.6) * (0.75 + _seeded(seed + i * 3 + k) * 0.45);
            const lh = h / layers;
            const slab = new THREE.Mesh(
                new THREE.CylinderGeometry(r * 0.94, r, lh, 5 + (k % 3)),
                _dressMat(strata[(k + i) % strata.length], { rough: 0.99 }));
            slab.position.y = y + lh / 2;
            slab.rotation.y = _seeded(seed * 11 + k) * 1.2;
            col.add(slab);
            y += lh;
        }
        col.position.set((i - (n - 1) / 2) * 6.5, 0, (_seeded(seed * 13 + i) - 0.5) * 3);
        g.add(col);
    }
    // A leaning grave marker, because the road is called Boot Hill.
    if (_seeded(seed * 17) > 0.55) {
        const cross = new THREE.Group();
        const wood = _dressMat(0x6f5b3f, { rough: 0.97 });
        const up = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.0, 0.18), wood);
        up.position.y = 1.0; cross.add(up);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.2, 0.16), wood);
        arm.position.y = 1.45; cross.add(arm);
        cross.position.set(4.6, 0, 3.4);
        cross.rotation.z = 0.18;
        g.add(cross);
    }
    g.position.copy(pos);
    return g;
}

// ---- The horizon --------------------------------------------------------
//
// City's is thirty-four towers facing the centre. The Territory's is the rock
// the whole board was cut out of: mesas and buttes, low and wide, in a much
// tighter colour range — a saturated silhouette two hundred units out is the
// strongest cue that a scene has no depth in it, and no amount of fog rescues
// it.
function _buildMesaHorizon() {
    const tints = [0x8d7554, 0x7a6349, 0x9c8462, 0x6d5a45, 0xa08a66];
    const mats = tints.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.98 }));
    const count = 24;
    for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + (_sr(i * 3 + 1) - 0.5) * 0.2;
        // FAR ENOUGH TO BE HORIZON. The first pass put these at 118–158 against
        // a board of radius 72, and they crowded the lobes — from above they
        // read as beige boxes stacked round the tiles rather than as distance.
        // The board is bigger than City's, so its horizon has to be further out
        // than City's, not the same.
        const r = 155 + _sr(i * 5 + 2) * 55;
        // Mesas are WIDE and FLAT-TOPPED. The height range is deliberately
        // narrow and the width range is not: a horizon of tall thin shapes is a
        // skyline, and this one must not read as one.
        // WIDE AND LOW. At 30–50 units tall against a 22–56 width these still
        // read as slabs on end from the street camera — which is the one thing
        // a mesa horizon must not do, because a slab on end is a tower. The
        // height band is cut hard and the width band is not: the silhouette has
        // to be wider than it is tall, always.
        const tall = _sr(i * 7 + 4) > 0.8;
        const h = tall ? 17 + _sr(i * 11 + 5) * 10 : 8 + _sr(i * 13 + 6) * 7;
        const w = 40 + _sr(i * 17 + 7) * 50;
        // A TAPERED, FEW-SIDED PRISM, not a box. Cutting the top back and giving
        // it six faces is what makes a shape read as weathered rock; a box at
        // this distance reads as a building no matter what colour it is.
        // NEAR-VERTICAL WALLS. The taper was 0.34 top against 0.5 bottom — a 68%
        // ratio, which is a cooling tower, and photographing the street camera
        // showed a horizon of them. Real strata are cut back by weather at the
        // top and stand almost plumb below it, so the top is barely narrower
        // than the base and the flat cap does the talking.
        const mesa = new THREE.Mesh(
            new THREE.CylinderGeometry(w * 0.45, w * 0.5, h, 6, 1),
            mats[i % mats.length]);
        mesa.position.set(Math.cos(angle) * r, h / 2 - 1, Math.sin(angle) * r);
        mesa.rotation.y = _sr(i * 23 + 9) * 1.2;
        mesa.scale.z = 0.7 + _sr(i * 31) * 0.8;          // not one of them circular
        _cityEnvGroup.add(mesa);
        // A talus skirt at the foot, so the mesa grows out of the plain rather
        // than being set down on it.
        const skirt = new THREE.Mesh(
            new THREE.CylinderGeometry(w * 0.52, w * 0.78, h * 0.2, 6),
            mats[(i + 2) % mats.length]);
        skirt.position.set(mesa.position.x, h * 0.1 - 1, mesa.position.z);
        skirt.rotation.y = _sr(i * 29) * 1.0;
        skirt.scale.z = mesa.scale.z;
        _cityEnvGroup.add(skirt);
    }
}

// ---- Roadside props, one set per territory -----------------------------
//
// Two per node, one each side of the road, with gaps so it is not a fence.
// `r` is the seeded roll that chose this prop; `seed` varies everything else.

/** Perdition: hitching rails, troughs, barrels, a buckboard, boardwalk posts. */
function _propTownship(r, seed) {
    const g = new THREE.Group();
    const wood = _dressMat(0x6f5335, { rough: 0.94 });
    if (r < 0.26) {                                     // hitching rail
        [-1.5, 1.5].forEach(x => {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.5, 0.22), wood);
            p.position.set(x, 0.75, 0); g.add(p);
        });
        const bar = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.18, 0.18), wood);
        bar.position.y = 1.35; g.add(bar);
    } else if (r < 0.46) {                              // water trough
        const t = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.8, 1.0), wood);
        t.position.y = 0.4; g.add(t);
        const water = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.78),
            new THREE.MeshPhysicalMaterial({ color: 0x4b6a63, roughness: 0.12, metalness: 0.2 }));
        water.rotation.x = -Math.PI / 2; water.position.y = 0.76; g.add(water);
    } else if (r < 0.62) {                              // stacked barrels
        const nb = 2 + Math.floor(_seeded(seed * 3) * 2);
        for (let i = 0; i < nb; i++) {
            const b = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 1.15, 10),
                _dressMat(0x7d4e2a, { rough: 0.9 }));
            b.position.set((i - (nb - 1) / 2) * 1.0, 0.58, _seeded(seed + i) * 0.4);
            g.add(b);
            const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.05, 5, 12),
                _dressMat(0x4a4a4a, { rough: 0.5, metal: 0.6 }));
            hoop.rotation.x = Math.PI / 2; hoop.position.copy(b.position); g.add(hoop);
        }
    } else if (r < 0.76) {                              // buckboard wagon
        const bed = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.5, 1.6), wood);
        bed.position.y = 1.0; g.add(bed);
        const seat = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.7, 1.5), _dressMat(0x54402a, { rough: 0.9 }));
        seat.position.set(-1.1, 1.6, 0); g.add(seat);
        [[-1.1, 0.85], [-1.1, -0.85], [1.2, 0.85], [1.2, -0.85]].forEach(([x, z], i) => {
            const rw = i < 2 ? 0.55 : 0.8;
            const wheel = new THREE.Mesh(new THREE.TorusGeometry(rw, 0.09, 6, 14),
                _dressMat(0x4a3520, { rough: 0.92 }));
            wheel.position.set(x, rw, z); g.add(wheel);
        });
    } else {                                            // boardwalk post + sign
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.6, 0.24), wood);
        p.position.y = 1.3; g.add(p);
        const sign = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 0.1),
            _dressMat(0xd8c49a, { rough: 0.85 }));
        sign.position.set(0.5, 2.2, 0); sign.rotation.z = -0.06; g.add(sign);
    }
    return g;
}

/** Ironwood Railyard: rail stacks, signal posts, a steaming stack, coal, handcars. */
function _propRailyard(r, seed) {
    const g = new THREE.Group();
    const iron = _dressMat(0x6a6f74, { rough: 0.5, metal: 0.65 });
    const tie  = _dressMat(0x3f3128, { rough: 0.97 });
    if (r < 0.24) {                                     // stacked rails
        for (let i = 0; i < 5; i++) {
            const bar = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.22, 0.22), iron);
            bar.position.set(0, 0.12 + Math.floor(i / 2) * 0.26, (i % 2) * 0.32);
            g.add(bar);
        }
    } else if (r < 0.42) {                              // signal post with a lamp
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 4.0, 8), iron);
        p.position.y = 2.0; g.add(p);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.22, 0.12),
            _dressMat(0xc2452c, { rough: 0.7 }));
        arm.position.set(0.7, 3.4, 0.14); g.add(arm);
        const lensMat = new THREE.MeshStandardMaterial({
            color: 0x3ddc6a, emissive: 0x22c55e, emissiveIntensity: 1.5 });
        const lens = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), lensMat);
        lens.position.set(0, 3.85, 0.22); g.add(lens);
        _cityLive.push({ kind: 'beacon', mat: lensMat, seed: seed * 2 + 5 });
    } else if (r < 0.60) {                              // a stack, steaming
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.0, 1.2, 10), tie);
        base.position.y = 0.6; g.add(base);
        const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, 3.2, 10), iron);
        stack.position.y = 2.6; g.add(stack);
        const puffs = [];
        for (let i = 0; i < 5; i++) {
            const puff = new THREE.Mesh(new THREE.SphereGeometry(0.62, 8, 6),
                new THREE.MeshBasicMaterial({ color: 0xe6e9ee, transparent: true, opacity: 0, depthWrite: false }));
            g.add(puff); puffs.push(puff);
        }
        _cityLive.push({ kind: 'steam', puffs, seed, rise: 7.5, base: 4.2, spread: 0.9 });
    } else if (r < 0.78) {                              // coal heap
        const heap = new THREE.Mesh(new THREE.ConeGeometry(1.5, 1.4, 9),
            _dressMat(0x1d1b1a, { rough: 0.98 }));
        heap.position.y = 0.7; g.add(heap);
        for (let i = 0; i < 5; i++) {
            const lump = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22 + _seeded(seed + i) * 0.2),
                _dressMat(0x262322, { rough: 0.95 }));
            lump.position.set((_seeded(seed * 3 + i) - 0.5) * 3.2, 0.2, (_seeded(seed * 5 + i) - 0.5) * 2.2);
            g.add(lump);
        }
    } else {                                            // handcar on a short rail
        [-0.6, 0.6].forEach(z => {
            const rail = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.12, 0.14), iron);
            rail.position.set(0, 0.06, z); g.add(rail);
        });
        for (let i = 0; i < 4; i++) {
            const t = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 1.9), tie);
            t.position.set(-1.4 + i * 0.95, 0.02, 0); g.add(t);
        }
        const bed = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.24, 1.4), _dressMat(0x6b5136, { rough: 0.9 }));
        bed.position.y = 0.5; g.add(bed);
        const lever = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.3, 0.14), iron);
        lever.position.set(0, 1.1, 0); lever.rotation.z = 0.35; g.add(lever);
    }
    return g;
}

/** Cinder Mine: ore carts, timber props, lantern hooks, spoil heaps, a winch. */
function _propMine(r, seed) {
    const g = new THREE.Group();
    const timber = _dressMat(0x5b452e, { rough: 0.94 });
    const iron   = _dressMat(0x4d4a46, { rough: 0.55, metal: 0.6 });
    if (r < 0.26) {                                     // ore cart
        const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 1.2), iron);
        body.position.y = 0.85; g.add(body);
        const ore = new THREE.Mesh(new THREE.ConeGeometry(0.6, 0.5, 7),
            _dressMat(0x6b4a30, { rough: 0.95 }));
        ore.position.y = 1.5; g.add(ore);
        [[-0.55, 0.5], [-0.55, -0.5], [0.55, 0.5], [0.55, -0.5]].forEach(([x, z]) => {
            const w = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.12, 10), iron);
            w.rotation.z = Math.PI / 2; w.position.set(x, 0.3, z); g.add(w);
        });
    } else if (r < 0.46) {                              // timber prop set
        [-0.8, 0.8].forEach(x => {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.34, 2.8, 0.34), timber);
            p.position.set(x, 1.4, 0); p.rotation.z = -x * 0.07; g.add(p);
        });
        const cap = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.34, 0.34), timber);
        cap.position.y = 2.9; g.add(cap);
    } else if (r < 0.66) {                              // lantern on a hook
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.4, 0.22), timber);
        p.position.y = 1.2; g.add(p);
        const hook = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.7), iron);
        hook.position.set(0, 2.3, 0.35); g.add(hook);
        const lampMat = new THREE.MeshStandardMaterial({
            color: 0xffd8a0, emissive: 0xff8f2a, emissiveIntensity: 1.6 });
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.6, 0.42), lampMat);
        lamp.position.set(0, 1.95, 0.6); g.add(lamp);
        // The Mine's light is a flicker, not a glow — the 'neon' rig repurposed,
        // which is exactly what the spec asked for (lantern, not signage).
        _cityLive.push({ kind: 'neon', parts: [lampMat], seed: seed + 3 });
    } else if (r < 0.84) {                              // spoil heap
        const heap = new THREE.Mesh(new THREE.ConeGeometry(1.7, 1.3, 8),
            _dressMat(0x453a31, { rough: 0.99 }));
        heap.position.y = 0.65; g.add(heap);
        for (let i = 0; i < 4; i++) {
            const r2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3 + _seeded(seed + i) * 0.25),
                _dressMat(0x3b332c, { rough: 0.98 }));
            r2.position.set((_seeded(seed * 3 + i) - 0.5) * 3, 0.25, (_seeded(seed * 7 + i) - 0.5) * 2);
            g.add(r2);
        }
    } else {                                            // hand winch over a shaft
        const hole = new THREE.Mesh(new THREE.CircleGeometry(0.9, 14),
            new THREE.MeshBasicMaterial({ color: 0x07060a }));
        hole.rotation.x = -Math.PI / 2; hole.position.y = 0.02; g.add(hole);
        [-1.1, 1.1].forEach(x => {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.26, 2.2, 0.26), timber);
            p.position.set(x, 1.1, 0); g.add(p);
        });
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.9, 10), timber);
        drum.rotation.z = Math.PI / 2; drum.position.y = 2.1; g.add(drum);
        const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.9, 6),
            _dressMat(0xbba475, { rough: 1 }));
        rope.position.y = 1.15; g.add(rope);
    }
    return g;
}

/** Longhorn Ranch: fence runs, hay bales, windmill pumps, troughs, feed sacks. */
function _propRanch(r, seed) {
    const g = new THREE.Group();
    const rail = _dressMat(0x8a6f4a, { rough: 0.94 });
    if (r < 0.30) {                                     // split-rail fence run
        for (let i = 0; i < 3; i++) {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.5, 0.22), rail);
            p.position.set((i - 1) * 2.2, 0.75, 0); g.add(p);
        }
        [0.7, 1.25].forEach(y => {
            const bar = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.14, 0.14), rail);
            bar.position.y = y; g.add(bar);
        });
    } else if (r < 0.52) {                              // hay bales
        const nb = 2 + Math.floor(_seeded(seed * 3) * 2);
        for (let i = 0; i < nb; i++) {
            const b = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.2, 12),
                _dressMat(0xc9a44e, { rough: 0.98 }));
            b.rotation.z = Math.PI / 2;
            b.position.set((i - (nb - 1) / 2) * 1.5, 0.75, _seeded(seed + i) * 0.5);
            g.add(b);
        }
    } else if (r < 0.70) {                              // windmill pump
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([x, z]) => {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 5.0, 0.12),
                _dressMat(0x8a8f95, { rough: 0.55, metal: 0.5 }));
            leg.position.set(x * 0.55, 2.5, z * 0.55);
            leg.rotation.x = z * 0.07; leg.rotation.z = -x * 0.07;
            g.add(leg);
        });
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.3, 10),
            _dressMat(0x6f7378, { rough: 0.5, metal: 0.6 }));
        hub.rotation.x = Math.PI / 2; hub.position.set(0, 5.3, 0.3); g.add(hub);
        const fan = new THREE.Group();
        for (let i = 0; i < 10; i++) {
            const blade = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 1.5),
                new THREE.MeshStandardMaterial({ color: 0xcfd4da, roughness: 0.6, side: THREE.DoubleSide }));
            blade.position.set(Math.cos(i / 10 * 6.283) * 0.85, Math.sin(i / 10 * 6.283) * 0.85, 0);
            blade.rotation.z = i / 10 * 6.283;
            fan.add(blade);
        }
        fan.position.set(0, 5.3, 0.45); g.add(fan);
        const vane = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.7),
            new THREE.MeshStandardMaterial({ color: 0xb0453a, roughness: 0.8, side: THREE.DoubleSide }));
        vane.position.set(0, 5.3, -1.4); g.add(vane);
        _cityLive.push({ kind: 'windmill', fan, seed });
    } else if (r < 0.86) {                              // cattle trough
        const t = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.7, 1.1),
            _dressMat(0x77603f, { rough: 0.94 }));
        t.position.y = 0.35; g.add(t);
        const water = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 0.9),
            new THREE.MeshPhysicalMaterial({ color: 0x53756b, roughness: 0.1, metalness: 0.2 }));
        water.rotation.x = -Math.PI / 2; water.position.y = 0.67; g.add(water);
    } else {                                            // feed sacks
        for (let i = 0; i < 3; i++) {
            const sack = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.7),
                _dressMat(0xd8c9a6, { rough: 0.97 }));
            sack.position.set((_seeded(seed + i) - 0.5) * 1.2, 0.28 + i * 0.5, (_seeded(seed * 3 + i) - 0.5) * 0.6);
            sack.rotation.y = _seeded(seed * 5 + i) * 0.6;
            g.add(sack);
        }
    }
    return g;
}

/** Boot Hill: cactus, steer skulls, boulders, dust devils, grave markers. */
function _propBadlands(r, seed) {
    const g = new THREE.Group();
    if (r < 0.26) {                                     // saguaro
        const green = _dressMat(0x4f7042, { rough: 0.95 });
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 3.4, 9), green);
        trunk.position.y = 1.7; g.add(trunk);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.42, 9, 7), green);
        cap.position.y = 3.4; g.add(cap);
        [[-1, 0.35], [1, -0.15]].forEach(([sx, dy], i) => {
            if (_seeded(seed * 7 + i) < 0.35) return;
            const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 1.3, 8), green);
            arm.position.set(sx * 0.72, 1.9 + dy, 0); arm.rotation.z = -sx * 1.15; g.add(arm);
            const up = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 1.1, 8), green);
            up.position.set(sx * 1.28, 2.5 + dy, 0); g.add(up);
            const tip = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), green);
            tip.position.set(sx * 1.28, 3.05 + dy, 0); g.add(tip);
        });
    } else if (r < 0.44) {                              // steer skull on the ground
        const bone = _dressMat(0xe4dcc4, { rough: 0.9 });
        const skull = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), bone);
        skull.scale.set(1, 0.7, 1.25); skull.position.y = 0.35; g.add(skull);
        const snout = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.32, 0.6), bone);
        snout.position.set(0, 0.3, 0.75); g.add(snout);
        [-1, 1].forEach(sx => {
            const horn = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.09, 5, 10, Math.PI * 0.8), bone);
            horn.position.set(sx * 0.45, 0.55, -0.1);
            horn.rotation.set(Math.PI / 2, 0, sx * 0.6);
            g.add(horn);
        });
    } else if (r < 0.62) {                              // boulder cluster
        for (let i = 0; i < 3; i++) {
            const s = 0.5 + _seeded(seed * 3 + i) * 1.1;
            const b = new THREE.Mesh(new THREE.DodecahedronGeometry(s),
                _dressMat([0x9c8462, 0x7f6848, 0xb09774][i % 3], { rough: 0.99 }));
            b.position.set((_seeded(seed * 5 + i) - 0.5) * 3.2, s * 0.7, (_seeded(seed * 7 + i) - 0.5) * 2.4);
            b.rotation.set(_seeded(seed + i) * 3, _seeded(seed * 2 + i) * 3, _seeded(seed * 4 + i) * 3);
            g.add(b);
        }
    } else if (r < 0.78) {                              // dust devil
        const parts = [];
        for (let i = 0; i < 6; i++) {
            const d = new THREE.Mesh(new THREE.SphereGeometry(0.45 + i * 0.12, 8, 6),
                new THREE.MeshBasicMaterial({ color: 0xd9c9a4, transparent: true, opacity: 0.16, depthWrite: false }));
            g.add(d); parts.push(d);
        }
        _cityLive.push({ kind: 'devil', parts, seed });
    } else {                                            // leaning grave marker
        const wood = _dressMat(0x6f5b3f, { rough: 0.97 });
        const up = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.1, 0.2), wood);
        up.position.y = 1.05; g.add(up);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.22, 0.18), wood);
        arm.position.y = 1.55; g.add(arm);
        const mound = new THREE.Mesh(new THREE.SphereGeometry(1.0, 10, 6),
            _dressMat(0x8d7a58, { rough: 0.99 }));
        mound.scale.set(1.3, 0.28, 0.9); mound.position.set(0, 0.1, 0.8); g.add(mound);
        g.rotation.z = (_seeded(seed * 11) - 0.5) * 0.36;
    }
    return g;
}

// ---- One landmark per territory ----------------------------------------
//
// Set well back from the road at the region's midpoint, so it reads as the
// thing the territory is named after from the flyover and from the map view.

/** Ironwood: the water tower, with a locomotive standing under the spout. */
function _lmWaterTower() {
    const g = new THREE.Group();
    const timber = _dressMat(0x6b4f33, { rough: 0.93 });
    const iron   = _dressMat(0x54595e, { rough: 0.5, metal: 0.65 });
    // Tank on four braced legs.
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([x, z]) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.7, 15, 0.7), timber);
        leg.position.set(x * 3.4, 7.5, z * 3.4);
        leg.rotation.x = z * 0.05; leg.rotation.z = -x * 0.05;
        g.add(leg);
    });
    [5, 10].forEach(y => {
        [[1, 0], [0, 1]].forEach(([ax, az]) => {
            const br = new THREE.Mesh(new THREE.BoxGeometry(ax ? 7.4 : 0.3, 0.3, az ? 7.4 : 0.3), timber);
            br.position.set(0, y, 0); g.add(br);
        });
    });
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(5.0, 5.0, 8.0, 16), timber);
    tank.position.y = 19; g.add(tank);
    const lid = new THREE.Mesh(new THREE.ConeGeometry(5.4, 2.4, 16), iron);
    lid.position.y = 24.2; g.add(lid);
    [16.2, 21.8].forEach(y => {
        const hoop = new THREE.Mesh(new THREE.TorusGeometry(5.05, 0.16, 6, 20), iron);
        hoop.rotation.x = Math.PI / 2; hoop.position.y = y; g.add(hoop);
    });
    // The spout, swung out over where the tender would stand.
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 6.0, 8), iron);
    spout.position.set(6.5, 15.5, 0); spout.rotation.z = -0.9; g.add(spout);

    // A locomotive: boiler, cab, stack, wheels. Small beside the tower, which
    // is the right relationship — the tower is the landmark.
    const loco = new THREE.Group();
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 8, 14),
        _dressMat(0x23262a, { rough: 0.6, metal: 0.4 }));
    boiler.rotation.z = Math.PI / 2; boiler.position.set(1.5, 2.2, 0); loco.add(boiler);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 3.6, 3.4), _dressMat(0x5a2a22, { rough: 0.8 }));
    cab.position.set(-3.4, 3.0, 0); loco.add(cab);
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.55, 2.6, 10),
        _dressMat(0x1d2024, { rough: 0.7 }));
    stack.position.set(4.4, 4.4, 0); loco.add(stack);
    const headlamp = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.0, 0.9),
        new THREE.MeshStandardMaterial({ color: 0xffe2a8, emissive: 0xffbe55, emissiveIntensity: 1.3 }));
    headlamp.position.set(5.6, 3.6, 0); loco.add(headlamp);
    for (let i = 0; i < 4; i++) {
        [-1.7, 1.7].forEach(z => {
            const r = i < 2 ? 1.1 : 0.8;
            const w = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.3, 12),
                _dressMat(0x2e3237, { rough: 0.6, metal: 0.5 }));
            w.rotation.x = Math.PI / 2; w.position.set(-3.8 + i * 2.6, r, z); loco.add(w);
        });
    }
    const puffs = [];
    for (let i = 0; i < 6; i++) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(1.0, 8, 6),
            new THREE.MeshBasicMaterial({ color: 0xe8ecf1, transparent: true, opacity: 0, depthWrite: false }));
        loco.add(puff); puffs.push(puff);
    }
    _cityLive.push({ kind: 'steam', puffs, seed: 61, rise: 12, base: 5.8, spread: 1.4, x: 4.4 });
    loco.position.set(-2, 0, 11);
    loco.rotation.y = 0.2;
    g.add(loco);
    return g;
}

/** Cinder Mine: the headframe over the shaft, and the tailings below it. */
function _lmHeadframe() {
    const g = new THREE.Group();
    const timber = _dressMat(0x5b452e, { rough: 0.95 });
    const iron   = _dressMat(0x4a4e52, { rough: 0.5, metal: 0.6 });
    // The A-frame: four legs raking in to a head. That is the silhouette.
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([x, z]) => {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.75, 20, 0.75), timber);
        leg.position.set(x * 3.0, 10, z * 3.0);
        leg.rotation.x = z * 0.13; leg.rotation.z = -x * 0.13;
        g.add(leg);
    });
    [6, 12, 17].forEach(y => {
        [[1, 0], [0, 1]].forEach(([ax, az]) => {
            const br = new THREE.Mesh(new THREE.BoxGeometry(ax ? 6.6 : 0.35, 0.35, az ? 6.6 : 0.35), timber);
            br.position.y = y; g.add(br);
        });
    });
    const head = new THREE.Mesh(new THREE.BoxGeometry(5.0, 1.0, 5.0), timber);
    head.position.y = 20.2; g.add(head);
    // The sheave wheel — the one part everybody recognises.
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(3.0, 0.45, 8, 22), iron);
    wheel.position.set(0, 22.6, 0); g.add(wheel);
    for (let i = 0; i < 6; i++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.22, 0.22), iron);
        spoke.position.set(0, 22.6, 0); spoke.rotation.z = i * Math.PI / 6; g.add(spoke);
    }
    // The hoist cable running down the frame into the dark.
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 21, 6), iron);
    cable.position.set(0, 11, 0); g.add(cable);
    // Headhouse, with the furnace visible through the doorway.
    const shed = new THREE.Mesh(new THREE.BoxGeometry(7, 5, 6), _dressMat(0x4b3d2d, { rough: 0.94 }));
    shed.position.set(-7.5, 2.5, 0); g.add(shed);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.4, 6.6), iron);
    roof.position.set(-7.5, 5.2, 0); g.add(roof);
    const glowMat = new THREE.MeshStandardMaterial({
        color: 0xff9a3c, emissive: 0xff6a12, emissiveIntensity: 1.8 });
    const furnace = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.0), glowMat);
    furnace.position.set(-4.0, 1.6, 0); furnace.rotation.y = Math.PI / 2; g.add(furnace);
    _cityLive.push({ kind: 'beacon', mat: glowMat, seed: 12 });
    const tailings = new THREE.Mesh(new THREE.ConeGeometry(9, 5.5, 12),
        _dressMat(0x453a31, { rough: 0.99 }));
    tailings.position.set(9, 2.4, 4); g.add(tailings);
    return g;
}

/** Longhorn Ranch: the great barn, with the corral fence running off it. */
function _lmGreatBarn() {
    const g = new THREE.Group();
    const red   = _dressMat(0x93402a, { rough: 0.92 });
    const dark  = _dressMat(0x3f3228, { rough: 0.9 });
    const white = _dressMat(0xe8ddc6, { rough: 0.85 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(22, 12, 15), red);
    body.position.y = 6; g.add(body);
    // Gambrel roof — four slabs, two pitches a side.
    [[-1, 2.0, 5.2, 0.85], [1, 2.0, 5.2, 0.85], [-1, 5.0, 2.2, 0.40], [1, 5.0, 2.2, 0.40]]
        .forEach(([sx, dy, dz, rot]) => {
            const p = new THREE.Mesh(new THREE.BoxGeometry(22.6, 0.5, dz === 5.2 ? 6.4 : 5.2), dark);
            p.position.set(0, 12 + dy, sx * dz);
            p.rotation.x = sx * rot;
            g.add(p);
        });
    // Big doors with the X brace, and a hay hood over the loft.
    [-2.9, 2.9].forEach(x => {
        const d = new THREE.Mesh(new THREE.BoxGeometry(5.4, 8, 0.3), white);
        d.position.set(x, 4, 7.6); g.add(d);
        const br = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.35, 0.1), dark);
        br.position.set(x, 4, 7.8); br.rotation.z = x > 0 ? 0.97 : -0.97; g.add(br);
    });
    const hood = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.4, 2.4), dark);
    hood.position.set(0, 15.6, 8.4); hood.rotation.x = 0.35; g.add(hood);
    const loft = new THREE.Mesh(new THREE.BoxGeometry(3.0, 3.0, 0.3), dark);
    loft.position.set(0, 13.4, 7.6); g.add(loft);
    // Cupola and weather vane on the ridge.
    const cup = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), white);
    cup.position.y = 18.3; g.add(cup);
    const cupRoof = new THREE.Mesh(new THREE.ConeGeometry(1.9, 1.6, 4), dark);
    cupRoof.position.y = 20.2; cupRoof.rotation.y = Math.PI / 4; g.add(cupRoof);
    const vane = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.14, 0.1), dark);
    vane.position.y = 21.4; g.add(vane);
    // The corral: a fence run off the side of the barn.
    const post = _dressMat(0x8a6f4a, { rough: 0.94 });
    for (let i = 0; i < 7; i++) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.8, 0.3), post);
        p.position.set(-13 - i * 0.2, 0.9, -7 + i * 2.6); g.add(p);
        if (i > 0) {
            [0.85, 1.5].forEach(y => {
                const bar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 2.6), post);
                bar.position.set(-13 - i * 0.2, y, -8.3 + i * 2.6); g.add(bar);
            });
        }
    }
    return g;
}

/** Boot Hill: the mesa, with the graves at its foot. */
function _lmMesa() {
    const g = new THREE.Group();
    const strata = [0xb09774, 0x967c58, 0xc2ad89, 0x7f6848, 0xa58c68];
    // Layered, flat-topped and WIDE. The layers make it a mesa rather than a
    // hill, and the flat top is what makes it Western.
    // THREE UNEQUAL BANDS, NOT SIX EVEN ONES.
    //
    // The first pass stepped six equal layers in by a constant each time, and it
    // rendered as a wedding cake — the regularity is the tell. Real strata are a
    // thick soft base, a thin hard ledge and a broad cap, and the cap being the
    // WIDEST thing above the ledge is what makes the silhouette a mesa.
    const bands = [
        { r0: 17.5, r1: 14.5, h: 7.0 },   // talus-buried base, tapering hard
        { r0: 14.5, r1: 13.6, h: 1.6 },   // the hard ledge that holds the rest up
        { r0: 13.4, r1: 12.4, h: 5.2 },   // the wall
    ];
    let y = 0;
    bands.forEach((b, k) => {
        const slab = new THREE.Mesh(new THREE.CylinderGeometry(b.r1, b.r0, b.h, 7),
            _dressMat(strata[k % strata.length], { rough: 0.99 }));
        slab.position.y = y + b.h / 2;
        slab.rotation.y = k * 0.3;
        slab.scale.z = 0.82;
        g.add(slab);
        y += b.h;
    });
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(12.8, 13.0, 1.8, 7),
        _dressMat(0x8a7252, { rough: 0.99 }));
    cap.position.y = y + 0.9; cap.scale.z = 0.82; g.add(cap);
    // Boot Hill itself: a row of leaning crosses on the near slope.
    const wood = _dressMat(0x6f5b3f, { rough: 0.97 });
    for (let i = 0; i < 6; i++) {
        const cross = new THREE.Group();
        const up = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.4, 0.24), wood);
        up.position.y = 1.2; cross.add(up);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.26, 0.2), wood);
        arm.position.y = 1.75; cross.add(arm);
        cross.position.set(-9 + i * 3.6, 0, 17 + _sr(i * 7) * 3.5);
        cross.rotation.z = (_sr(i * 11) - 0.5) * 0.5;
        cross.rotation.y = (_sr(i * 13) - 0.5) * 0.8;
        g.add(cross);
    }
    // A dead cottonwood on the flat, because the mesa on its own is geology.
    const bone = _dressMat(0x8c7a5e, { rough: 0.98 });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.9, 7, 8), bone);
    trunk.position.set(13, 3.5, 14); g.add(trunk);
    [[-1, 0.9], [1, 1.2], [-0.6, -0.8]].forEach(([sx, sz], i) => {
        const br = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.3, 3.6, 6), bone);
        br.position.set(13 + sx * 1.2, 6.4 + i * 0.5, 14 + sz * 1.0);
        br.rotation.set(sz * 0.7, 0, -sx * 0.8);
        g.add(br);
    });
    return g;
}

// ---- One span across each territory's road ------------------------------
//
// The element that makes a road feel like a PLACE rather than a surface:
// something you pass underneath. Each is the region's story in one object.

/** Perdition: the gallows-frame street sign over the road. */
function _spanGallowsSign(i) {
    const g = new THREE.Group();
    const wood = _dressMat(0x6b4a2c, { rough: 0.92 });
    _spanLegs(g, wood, 6.8, 0.5);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(SPAN_HALF * 2 + 1.2, 0.5, 0.5), wood);
    beam.position.y = 6.8; g.add(beam);
    // The board hangs from the beam on two chains, which is what makes it read
    // as a gallows frame rather than as a gateway.
    const board = new THREE.Mesh(new THREE.BoxGeometry(6.0, 1.8, 0.2),
        _dressMat(0xd6c19a, { rough: 0.88 }));
    board.position.set(0, 4.9, 0); g.add(board);
    [-2.2, 2.2].forEach(x => {
        const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.0, 6),
            _dressMat(0x3f3f3f, { rough: 0.5, metal: 0.7 }));
        ch.position.set(x, 5.3, 0); g.add(ch);
    });
    const word = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.42),
        new THREE.MeshBasicMaterial({ color: 0x3a2a18 }));
    word.position.set(0, 5.0, 0.12); g.add(word);
    const under = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.3),
        new THREE.MeshBasicMaterial({ color: 0x3a2a18 }));
    under.position.set(0, 4.4, 0.12); g.add(under);
    // A lantern on one leg, lit as the afternoon goes.
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.8, 0.6),
        new THREE.MeshStandardMaterial({ color: 0xffe0a8, emissive: 0xffa93a, emissiveIntensity: 1.2 }));
    lamp.position.set(i ? SPAN_HALF : -SPAN_HALF, 5.6, 0.6); g.add(lamp);
    return g;
}

/** Ironwood: the signal gantry, arms out over the road. */
function _spanSignalGantry(i) {
    const g = new THREE.Group();
    const iron = _dressMat(0x6a6f74, { rough: 0.45, metal: 0.7 });
    _spanLegs(g, iron, 7.4, 0.42);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(SPAN_HALF * 2 + 1.0, 0.3, 0.9), iron);
    deck.position.y = 7.4; g.add(deck);
    // A lattice under the deck — a plain bar reads as scaffolding, a zigzag
    // reads as a railway structure.
    for (let k = -4; k <= 4; k++) {
        const br = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.5, 0.18), iron);
        br.position.set(k * 1.6, 6.7, 0); br.rotation.z = (k % 2 ? 1 : -1) * 0.6; g.add(br);
    }
    const rail = new THREE.Mesh(new THREE.BoxGeometry(SPAN_HALF * 2 + 1.0, 0.14, 0.14), iron);
    rail.position.set(0, 8.3, 0.4); g.add(rail);
    // Two semaphore arms and their lamps, one stop, one clear.
    [[-3.2, 0xd63b22, 0xef4444], [3.2, 0x3ddc6a, 0x22c55e]].forEach(([x, col, em], k) => {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.28, 0.12),
            _dressMat(col, { rough: 0.7 }));
        arm.position.set(x + 0.9, 6.2, 0.5); arm.rotation.z = k ? 0 : -0.55; g.add(arm);
        const lensMat = new THREE.MeshStandardMaterial({
            color: col, emissive: em, emissiveIntensity: 1.6 });
        const lens = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), lensMat);
        lens.position.set(x, 5.6, 0.55); g.add(lens);
        if (k === (i % 2)) _cityLive.push({ kind: 'beacon', mat: lensMat, seed: 40 + k });
    });
    return g;
}

/** Cinder Mine: timber shoring over the road, and it is holding something up. */
function _spanShoring(i) {
    const g = new THREE.Group();
    const timber = _dressMat(0x5b452e, { rough: 0.95 });
    _spanLegs(g, timber, 5.6, 0.75);
    // A capping beam and a run of close-set planks — the shoring reads as
    // LOAD-BEARING, which is the whole feeling of being underground.
    const cap = new THREE.Mesh(new THREE.BoxGeometry(SPAN_HALF * 2 + 1.6, 0.7, 0.9), timber);
    cap.position.y = 5.9; g.add(cap);
    for (let k = -5; k <= 5; k++) {
        const plank = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.35, 2.6),
            _dressMat(0x4a3826, { rough: 0.96 }));
        plank.position.set(k * 1.32, 6.4, 0);
        plank.rotation.x = (_seeded(k * 3 + i) - 0.5) * 0.1;
        g.add(plank);
    }
    // Angle braces into the walls.
    [-1, 1].forEach(sx => {
        const br = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.2, 0.5), timber);
        br.position.set(sx * (SPAN_HALF - 1.1), 4.2, 0);
        br.rotation.z = sx * 0.55;
        g.add(br);
    });
    // Two lanterns hung off the cap. The road below them is the only lit part.
    [-3.4, 3.4].forEach((x, k) => {
        const lampMat = new THREE.MeshStandardMaterial({
            color: 0xffd08a, emissive: 0xff8f2a, emissiveIntensity: 1.5 });
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.5), lampMat);
        lamp.position.set(x, 5.0, 0.5); g.add(lamp);
        _cityLive.push({ kind: 'neon', parts: [lampMat], seed: 70 + k + i * 2 });
    });
    return g;
}

/** Longhorn Ranch: the log gateway arch, with the brand hung under it. */
function _spanLogGate(i) {
    const g = new THREE.Group();
    const log = _dressMat(0x7d6142, { rough: 0.95 });
    // Round posts, not square — these are logs, and a box reads as milled.
    [-SPAN_HALF, SPAN_HALF].forEach(x => {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 6.4, 9), log);
        p.position.set(x, 3.2, 0); g.add(p);
        const stone = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 1.0, 8),
            _dressMat(0x8a8474, { rough: 0.97 }));
        stone.position.set(x, 0.5, 0); g.add(stone);
    });
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, SPAN_HALF * 2 + 1.0, 9), log);
    top.rotation.z = Math.PI / 2; top.position.y = 6.4; g.add(top);
    // The brand: a ring with a horn through it, hung on two chains.
    const brandMat = _dressMat(0x2f2a24, { rough: 0.6, metal: 0.4 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.16, 7, 18), brandMat);
    ring.position.set(0, 4.6, 0); g.add(ring);
    const horn = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.13, 6, 14, Math.PI), brandMat);
    horn.position.set(0, 4.8, 0.02); g.add(horn);
    [-1.0, 1.0].forEach(x => {
        const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6),
            _dressMat(0x3f3f3f, { rough: 0.5, metal: 0.7 }));
        ch.position.set(x, 5.7, 0); g.add(ch);
    });
    // A rail fence running away from the gate on one side.
    if (i === 0) {
        for (let k = 1; k <= 3; k++) {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.26, 1.6, 0.26),
                _dressMat(0x8a6f4a, { rough: 0.94 }));
            p.position.set(SPAN_HALF + k * 2.2, 0.8, 0); g.add(p);
        }
    }
    return g;
}

/** Boot Hill: a dead cottonwood arched over the road, and one vulture on it. */
function _spanDeadCottonwood(i) {
    const g = new THREE.Group();
    const bone = _dressMat(0x9c8a6c, { rough: 0.98 });
    // Two trunks leaning in until their branches meet over the road. A dead
    // tree that has grown into an arch reads as a place nobody tends.
    [-1, 1].forEach(sx => {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.85, 7.2, 8), bone);
        trunk.position.set(sx * (SPAN_HALF - 0.4), 3.4, 0);
        trunk.rotation.z = -sx * 0.22;
        g.add(trunk);
        for (let k = 0; k < 3; k++) {
            const br = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.3, 3.6 + k * 0.9, 6), bone);
            br.position.set(sx * (SPAN_HALF - 1.6 - k * 0.8), 5.6 + k * 1.0, (_seeded(k * 3 + i) - 0.5) * 1.6);
            br.rotation.set((_seeded(k * 5 + i) - 0.5) * 0.5, 0, -sx * (0.85 + k * 0.16));
            g.add(br);
        }
    });
    // The two longest branches actually touch, which is what makes it a span.
    const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, SPAN_HALF * 1.5, 6), bone);
    cross.rotation.z = Math.PI / 2; cross.position.set(0, 8.2, 0.3); g.add(cross);
    // One vulture, hunched.
    const dark = _dressMat(0x2c2822, { rough: 0.9 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 9, 7), dark);
    body.scale.set(1, 1.2, 0.8); body.position.set(1.4, 8.8, 0.3); g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6),
        _dressMat(0x8a5a4a, { rough: 0.9 }));
    head.position.set(1.4, 9.5, 0.45); g.add(head);
    return g;
}

export function cleanup() {
    if (_cityEnvGroup) { scene?.remove(_cityEnvGroup); _cityEnvGroup = null; }
    _cityLive.length = 0;
    if (_realmLife) { _realmLife.dispose(); _realmLife = null; }
    if (_CM) { Object.values(_CM).forEach(m => { try { m.dispose?.(); } catch(e){} }); _CM = null; }
    Object.values(textureCache).forEach(t => t.dispose());
    Object.keys(textureCache).forEach(k => delete textureCache[k]);
    tileMeshes.forEach(m => _disposeTree(m));
    tileMeshes.length = 0;
    _tileIcons.forEach(e => { if (!e.group) _disposeTree(e.mesh); });
    _tileIcons.length = 0;
    floatingIcons.length = 0;
    activeAnims.length = 0;
    _followSeat = null;
    if (renderer) { renderer.dispose(); renderer = null; }
}

// ---- Set dressing, lent to minigame stages ------------------------------
//
// StageSets builds a minigame's scenery from the same pieces the board's
// territories are dressed with, so High Noon's street is Perdition's street and
// not a lookalike. Every builder makes fresh geometry and materials, so a stage
// can dispose what it was given without touching the board.
export const PROP_KIT = {
    falseFront:  (pos, seed) => _mkFalseFront(pos, seed),
    lanternPost: pos => _mkLanternPost(pos),
    township:    (r, seed) => _propTownship(r, seed),
    badlandsRock: (pos, seed) => _mkBadlandsRock(pos, seed),
    // r in [0.62, 0.78) is the dust devil, which registers itself in the
    // board's own animation list — a stage must never ask for that one.
    badlands:    (r, seed) => _propBadlands(r >= 0.62 && r < 0.78 ? 0.9 : r, seed),
    // r in [0.24, 0.60) is the signal lamp and the steaming stack, which both
    // register in the board's animation list; a stage gets rails, coal or the
    // handcar.
    railyard:    (r, seed) => _propRailyard(r >= 0.24 && r < 0.6 ? 0.7 : r, seed),
    railShed:    (pos, seed) => _mkRailShed(pos, seed),
    // r in [0.46, 0.66) is the hanging lantern, which registers itself.
    mine:        (r, seed) => _propMine(r >= 0.46 && r < 0.66 ? 0.8 : r, seed),
    // r >= 0.78 is the smoking stack, which registers itself.
    works:       (r, seed) => CityKit.prop('works', r >= 0.78 ? 0.5 : r, seed),
    market:      (r, seed) => CityKit.prop('market', r, seed),
    // r >= 0.55 is the steam vent and the neon, which register themselves.
    alley:       (r, seed) => CityKit.prop('alley', r >= 0.55 ? 0.4 : r, seed),
    faeDecor:    seed => CityKit.realmDecor('fae', seed),
    // The floating shard (r < 0.55) registers itself; a stage gets the spire.
    voidSpire:   seed => { let s = seed; while (_sr(s) < 0.55) s += 0.37; return CityKit.realmDecor('void', s); },
    shopFront:   (pos, colorIdx) => CityKit.shopfront(pos, colorIdx, false),
};
