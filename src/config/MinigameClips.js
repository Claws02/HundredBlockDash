// ============================================================
// MINIGAME CLIPS — which minigames have a gameplay clip for the intro card
// (assets/clips/<type>.mp4, a silent 3.6 s square loop, and <type>.jpg, its
// first frame). Caleb, Dec 19 2026: a demo of the game playing when it is
// time for a minigame.
//
// The clips come from the CLAWGames arcade (scripts/capture-clips.js there:
// bots on both seats playing the same claw-core games), copied as they are.
// When a minigame changes enough that its clip looks wrong, capture it again
// in CLAWGames and copy the two files over.
// ============================================================
export const HAVE = new Set(['balloonpump', 'balloontoss', 'barrage', 'blockparty', 'bombpass', 'bowling', 'brainrot', 'bumpercars', 'clearout', 'express', 'fourinarow', 'gridrecall', 'highnoon', 'kartgp', 'lightcycles', 'lilypad', 'lootcatch', 'memorymatch', 'minecart', 'minigolf', 'musicalchairs', 'oddoneout', 'orbdeflect', 'pancakes', 'penalty', 'puck', 'redlight', 'rhythmforge', 'riftdive', 'rooftop', 'sackrace', 'shellgame', 'snapstrike', 'snowball', 'sortrush', 'speedboat', 'steadyhand', 'sumospheres', 'tag', 'tankclash', 'treeclimb', 'turfwar', 'vaultheist']);
export const clipFor = type => (HAVE.has(type) ? { video: `assets/clips/${type}.mp4`, poster: `assets/clips/${type}.jpg` } : null);
