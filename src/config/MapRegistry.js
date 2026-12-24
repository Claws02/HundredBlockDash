// ============================================================
// MAP REGISTRY — add new maps here; the UI auto-generates cards
//
// Each entry:
//   id         — unique string key, used by GameController
//   name       — display name shown on card
//   icon       — emoji shown large on card
//   desc       — one-line teaser
//   longDesc   — shown in the preview panel when card is selected
//   tags       — short info chips (spaces, rounds, theme, etc.)
//   color      — accent color for the card border / highlight
//   available  — false shows a "COMING SOON" badge and disables selection
//   lengthPicker — id of the match-length chip row to reveal for this map
//   archived   — true hides the card from map select entirely. The module in
//                maps/ stays registered, so a saved match still resumes and the
//                QA probes can still load it; flip it back to bring the map in.
// ============================================================

export const MAP_REGISTRY = [
    {
        id:        'hundred_block_dash',
        name:      'Hundred Block Dash',
        icon:      '👑',
        desc:      'Dash through living realms to seize the Crown!',
        longDesc:  'Race through four realms to the Crown. Roll 20+ on five dice to break The Rift into the last one. Most coins wins, and the first to the Crown banks +50.',
        tags:      ['50 / 75 / 100', 'Themed Realms', 'The Rift', '+50 Finish Bonus'],
        color:     '#f59e0b',
        lengthPicker: 'hbd-length-select',
        available: true,
    },
    {
        id:        'city_circuit',
        name:      'City Circuit',
        icon:      '🏙️',
        desc:      'Navigate 4 city districts in a circular board.',
        longDesc:  'Four districts round a ring road. Pass a District HQ for coins, win buddies and duels, finish contracts. Most coins after the last round wins.',
        tags:      ['4 Districts', '~64 Spaces', '6 / 12 / 20 Rounds', 'Buddies & Duels'],
        color:     '#60a5fa',
        lengthPicker: 'city-length-select',
        available: true,
    },

    {
        id:        'tidal_isles',
        name:      'Tidal Isles',
        icon:      '\uD83C\uDFDD\uFE0F',
        desc:      'Four islands, one lagoon, and a tide that turns every round.',
        longDesc:  'Four islands and a tide that turns each round. Low tide raises sandbars out to Lantern Rock and its boat. Buy landmarks and rivals pay you to pass. Most coins wins.',
        tags:      ['4 Islands', 'The Tide Turns', '6 / 12 / 20 Rounds', 'Lighthouse Boat'],
        color:     '#22d3ee',
        lengthPicker: 'city-length-select',
        available: true,
    },

    // ─── Add future maps below this line ───────────────────────
    {
        id:        'star_territory',
        name:      'Star Territory',
        icon:      '🤠',
        desc:      'Ride four territories and pin on the most Stars.',
        longDesc:  'The Territory has no law and four days before the circuit judge arrives. Ride out from 🤠 Perdition through the 🚂 Ironwood Railyard, the ⛏️ Cinder Mine, the 🐎 Longhorn Ranch and the 🏜️ Boot Hill Badlands. Post a bond at a Territory Office to pin on a Sheriff\'s Star — and the next one is dispatched to the Office farthest from you. Coins are what you spend; Stars are what you score.',
        tags:      ['4 Territories', 'The Sheriff\'s Star', '6 / 12 / 20 Rounds', 'Stars Win, Not Coins'],
        color:     '#d97706',
        lengthPicker: 'city-length-select',
        available: true,
        archived:  true,   // shelved for v1 — the store build ships City Circuit and Hundred Block Dash
    },
];
