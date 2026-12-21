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
        longDesc:  'A breakneck run across living realms — the 🌲 Whispering Woods, 🌋 Ember Wastes, ✨ Fae Glade, and the 🌌 Void where the Crown waits. Each realm has its own dangers, its own shop, and far more fortune than ruin. The Rift seals the final realm until someone rolls 20+ on 5 dice. Pick your length — 50, 75 or 100 blocks. Most coins wins, and reaching the Crown first banks a big +50 bonus!',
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
        longDesc:  'Explore the Financial District, Back Alley, Shopping Promenade, and Industrial Zone. Earn coins through District HQ bonuses, City Contracts, Buddy powers, and Duels. Pick your match length — 6, 12 or 20 rounds. The player with the most coins when the clock runs out wins the city.',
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
        longDesc:  'Hop the island road round \uD83C\uDF34 Palm Cove, \uD83E\uDEB8 Coral Reef, \uD83C\uDFF4\u200D\u2620\uFE0F Shipwreck Bay and \uD83C\uDF0B Smoke Peak. Every round the tide turns: at low tide the sandbars rise out of the lagoon and you can wade out to the lighthouse on Lantern Rock, where the keeper\'s boat drops you at any island. At high tide they flood. Most coins when the sun goes down wins.',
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
