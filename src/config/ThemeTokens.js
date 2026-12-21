// ============================================================
// THEME TOKENS — one shape for every zone's palette
// ============================================================
// A zone (City district, Dash realm, Star territory, Tidal island) used to be
// read field by field from whichever table held it: `bgTop` here, `floorEdge`
// there, a light colour as a number in one place and a fog colour as a string
// in another. This module turns each of those entries into the same token
// object, so the CSS, the renderer and a new map's author all read one shape:
//
//   ground       surface key the renderer builds the floor from ('asphalt', 'sand', ...)
//   road         path tint, '#rrggbb'
//   accent       the zone's edge / highlight colour, '#rrggbb'
//   uiPrimary    colour for HUD chips and banners in this zone (the accent)
//   uiMuted      the accent pulled halfway toward the sky's lower colour
//   fog          what distance fades to
//   skyTop, skyBottom
//   ambientLight hemisphere tint, or null (renderer default)
//   sunLight     the zone's key light colour, or null (daylight only)
//   bounceLight  second light colour, or null
//   moteColor    drifting particle colour, or null
//   timeOfDay    'midday' | 'morning' | 'afternoon' | 'dusk' | 'night' | 'day'
//
// THE VALUES LIVE IN GameConfig.js (DISTRICT_BIOMES, HBD_BIOMES), next to each
// zone's name, lore and props, and a map module adds its own zones there with
// Object.assign (Tidal Isles). This module is the one way to READ a palette:
// the Renderer's sky and fog (updateBiomeVisuals), the `--theme-*` CSS
// variables and scripts/check-maps.js all go through theme(). The claw-core
// stage sets still read the tables through AppHost; CityKit has no zone
// colours (it builds models from colours its callers pass). Tidal Isles' sky
// follows its time of day in IslesScene.js, not a zone.
//
// Pure data and two DOM helpers. Imports only GameConfig and the layouts, so
// the Node checks can load it.
//
// A board's layout can repaint a zone's sky for that board only
// (`layouts/<map>.js` `looks[key]`: bgTop, bgBot, fog); theme(key, mapId)
// applies that the way the Renderer's _look() does, so the tokens are what
// is actually drawn.
// ============================================================

import { DISTRICT_BIOMES, HBD_BIOMES } from './GameConfig.js';
import { layoutFor } from './layouts/index.js';

export const TOKEN_KEYS = [
    'ground', 'road', 'accent', 'uiPrimary', 'uiMuted', 'fog', 'skyTop', 'skyBottom',
    'ambientLight', 'sunLight', 'bounceLight', 'moteColor', 'timeOfDay',
];

// The time of day each existing zone is lit for. These were comments beside
// the colours in GameConfig ("Night. The only district lit by its own
// signage"); a biome may set `timeOfDay` itself and that wins.
const TIME_OF_DAY = {
    ring: 'midday', fin: 'morning', ba: 'night', shop: 'afternoon', ind: 'dusk',
    woods: 'dusk', ember: 'night', fae: 'night', void: 'night',
};

function _hex(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return '#' + (v >>> 0).toString(16).padStart(6, '0').slice(-6);
    const s = String(v).trim();
    return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : s;
}

function _mix(a, b, t) {
    if (!a || !b || a[0] !== '#' || b[0] !== '#') return a || b || null;
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = sh => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
    return '#' + ((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0');
}

/** The token object for one biome entry (a DISTRICT_BIOMES value or an HBD_BIOMES row). */
export function tokensOf(biome, key = biome?.key) {
    if (!biome) return null;
    const accent = _hex(biome.floorEdge);
    const skyBottom = _hex(biome.bgBot);
    return {
        key,
        name:         biome.name || key,
        ground:       biome.surface || null,
        road:         _hex(biome.pathTint),
        accent,
        uiPrimary:    accent,
        uiMuted:      _mix(accent, skyBottom, 0.5),
        fog:          _hex(biome.fog),
        skyTop:       _hex(biome.bgTop),
        skyBottom,
        ambientLight: _hex(biome.ambient ?? null),
        sunLight:     _hex(biome.light && biome.light.intensity > 0 ? biome.light.color : null),
        bounceLight:  _hex(biome.light?.bounce ?? null),
        moteColor:    _hex(biome.motes?.color ?? null),
        timeOfDay:    biome.timeOfDay || TIME_OF_DAY[key] || 'day',
    };
}

/**
 * Every zone that has a palette, by key. Read live, so entries a map module
 * adds to DISTRICT_BIOMES with Object.assign (Star Territory, Tidal Isles) are
 * included without an edit here.
 */
export function themes() {
    const out = {};
    for (const [k, b] of Object.entries(DISTRICT_BIOMES)) out[k] = tokensOf(b, k);
    for (const b of HBD_BIOMES) if (b && b.key) out[b.key] = tokensOf(b, b.key);
    return out;
}

export function hasTheme(key) { return !!key && (key in DISTRICT_BIOMES || HBD_BIOMES.some(b => b?.key === key)); }

/** Tokens for one zone key on one board; falls back to the City Ring Road, as the renderer does. */
export function theme(key, mapId = null) {
    if (key in DISTRICT_BIOMES) {
        const look = mapId ? layoutFor(mapId)?.looks?.[key] : null;
        if (!look) return tokensOf(DISTRICT_BIOMES[key], key);
        const sky = {};
        for (const k of ['bgTop', 'bgBot', 'fog']) if (look[k]) sky[k] = look[k];
        return tokensOf({ ...DISTRICT_BIOMES[key], ...sky }, key);
    }
    const realm = HBD_BIOMES.find(b => b?.key === key);
    return tokensOf(realm || DISTRICT_BIOMES.ring, realm ? key : 'ring');
}

/** `{ '--theme-sky-top': '#..', ... }` for one token object. Null tokens are left out. */
export function cssVars(tokens) {
    const out = {};
    if (!tokens) return out;
    for (const k of TOKEN_KEYS) {
        const v = tokens[k];
        if (v === null || v === undefined) continue;
        out['--theme-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())] = String(v);
    }
    return out;
}

let _applied = '';
/**
 * Put one zone's tokens on an element as `--theme-*` custom properties (the
 * game sets them on <html> whenever the camera's zone changes). Nothing in the
 * shipped CSS reads them yet, so this changes no pixels; new HUD and map-select
 * styles use `var(--theme-accent)` instead of a literal.
 */
export function applyTheme(el, key, mapId = null) {
    if (!el || !el.style || typeof el.style.setProperty !== 'function') return;
    const tag = `${mapId || ''}:${key}`;
    if (tag === _applied && el.dataset?.theme === key) return;
    const vars = cssVars(theme(key, mapId));
    for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
    if (el.dataset) el.dataset.theme = key;
    _applied = tag;
}
