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
// THE VALUES STILL LIVE IN GameConfig.js (DISTRICT_BIOMES, HBD_BIOMES). That is
// on purpose for now: the claw-core stage sets and the Renderer read those
// tables directly, and the Tidal Isles map adds its own entries there. Moving
// the literals here comes with the Renderer/CityKit switch-over, which reads
// tokens through this module and must keep every board looking exactly as it
// does (docs/STATUS.md, "Next up"). Until then this is the single way IN for
// anything new: the CSS variables below and scripts/check-maps.js.
//
// Pure data and two DOM helpers. Imports only GameConfig, so the Node checks
// can load it.
// ============================================================

import { DISTRICT_BIOMES, HBD_BIOMES } from './GameConfig.js';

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

/** Tokens for one zone key; falls back to the City Ring Road, as the renderer does. */
export function theme(key) {
    if (key in DISTRICT_BIOMES) return tokensOf(DISTRICT_BIOMES[key], key);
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
export function applyTheme(el, key) {
    if (!el || !el.style || typeof el.style.setProperty !== 'function') return;
    if (key === _applied && el.dataset?.theme === key) return;
    const vars = cssVars(theme(key));
    for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
    if (el.dataset) el.dataset.theme = key;
    _applied = key;
}
