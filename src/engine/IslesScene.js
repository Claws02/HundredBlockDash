// ============================================================
// ISLES SCENE — everything you see on Tidal Isles that is not a tile or a
// token: the lagoon, the four islands, the sandbars, the bridges, Lantern
// Rock's lighthouse, the life, and the sky that runs from sunrise to night over
// the match (docs/TIDAL_ISLES.md §5).
//
// Built entirely in code, like the other boards: no model, texture or sound
// files. Renderer._buildCityScene hands the whole scene to build() when the
// map's layout says `scene: 'isles'`, ticks update() every frame, and calls
// setTide() / setDayPhase() / showTreasure() from the game.
//
// API (the game side relies on exactly this):
//   build(group, ctx)            ctx: { THREE, scene, getPos(id), graph, layout,
//                                       sun, hemi, reduceMotion(), batterySaver() }
//   update(time, dt)             per frame; must not allocate
//   setTide(level, animate)      'low' | 'high'; animate=false snaps
//   tideLevelY()                 current water height (for tiles/tokens)
//   setDayPhase(f, animate)      0 = sunrise … 1 = night (round / rounds)
//   showTreasure(nodeId|null)    the chest a low tide washes up
//   dispose()
// ============================================================

let _THREE = null, _group = null, _ctx = null;
let _tide = 'high';

export function build(group, ctx) {
    _THREE = ctx.THREE; _group = group; _ctx = ctx;
    // Placeholder sea so the board stands on something until the full scene
    // lands: a flat blue disc under the whole board.
    const T = _THREE;
    const sea = new T.Mesh(new T.CircleGeometry(160, 48), new T.MeshLambertMaterial({ color: 0x2fa6c9 }));
    sea.rotation.x = -Math.PI / 2; sea.position.y = -0.6; sea.receiveShadow = true;
    sea.name = 'isles-sea';
    group.add(sea);
}
export function update(time, dt) {}
export function setTide(level, animate = true) { _tide = level === 'low' ? 'low' : 'high'; }
export function tideLevel() { return _tide; }
export function tideLevelY() { return _tide === 'low' ? -0.9 : 0.05; }
export function setDayPhase(f, animate = true) {}
export function showTreasure(nodeId) {}
export function dispose() { _group = null; _ctx = null; }
