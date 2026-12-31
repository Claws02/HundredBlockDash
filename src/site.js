// ============================================================
// SITE: where this game lives, and which business features are on.
//
// MOVING THE GAME: change `home` and nothing else (the old address stays in
// `old`), then run  node qa/biz/stamp.mjs  so the page's preview tags say the same
// (GitHub does it for you on a branch: .github/workflows/address.yml).
// The servers' ALLOWED_ORIGINS must hold the new address too: docs/GO_LIVE.md in
// the CLAWGames repo. The app's bundle ID and saved matches don't depend on this.
//
// Everything here is public. No secrets.
// ============================================================
export const SITE = {
    game: 'hundred-block-dash',            // its name to our own servers: never change it
    name: 'Hundred Block Dash',
    save: 'hbd_',                          // what this game's saves start with (core/Storage.js)
    home: 'https://claws02.github.io/HundredBlockDash/',
    old: ['https://claws02.github.io/HundredBlockDash/'],
    art: 'assets/share/home.jpg',          // the picture on a shared result

    // Each feature's own switch. Payments, ads and moving saves stay off until Caleb says so.
    on: { links: true, share: true, counts: true, move: false, pass: false, ads: false },

    // The counting server (cloudflare/count-worker in CLAWGames). Empty: nothing is counted, sent or kept.
    counts: 'https://claw-count.calebtlawson.workers.dev',

    // The Host Pass (cloudflare/pass-worker and docs/HOST_PASS.md in CLAWGames). `key` is the public half: it can check a pass, not make one.
    pass: { url: '', key: null, price: '$4.99', paddle: { env: 'sandbox', token: '', price: '' } },

    // Moving saves: is the copy arriving from the old address later than the one here? Everything already here stays.
    newer: () => false,
};
