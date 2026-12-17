// ============================================================
// CARD TONE — what colour a card on the board should be, from what it is about.
//
// One small table, read by the message card (ModalManager.showMessage) and the
// space tooltip (UIManager.showSpaceInfoCard). Five tones, styled in
// css/cards.css as `.tone-<name>`:
//   good     — gold/green glow: coins in, a step forward, a prize
//   bad      — red: coins out, a trap, a step back, a duel
//   shop     — violet: anything you spend at
//   minigame — blue: a contest result
//   neutral  — everything else
//
// `kind` is a space type ('trap', 'coin_big', …) or one of the few message
// kinds the controller passes ('minigame', 'gate_hold', 'item'). A coin change,
// when there is one, decides good vs bad over the kind — a Magnet that pays you
// is good news whatever the tile is called.
// ============================================================

const BY_KIND = {
    coin: 'good', coin_big: 'good', finish: 'good', hq: 'good', gate_open: 'good',
    truce: 'good', shortcut: 'good', cfwd: 'good', boost: 'good', mystery: 'good',
    plinth: 'good', magnet: 'good', start: 'good', item: 'good', ally: 'good',
    lose: 'bad', lose_big: 'bad', trap: 'bad', anchor_trap: 'bad', player_trap: 'bad',
    cbwd: 'bad', gate_hold: 'bad', duel: 'bad',
    shop: 'shop',
    minigame: 'minigame',
};

export const TONES = ['good', 'bad', 'shop', 'minigame', 'neutral'];

export function toneFor(kind, coins) {
    const t = BY_KIND[kind];
    if (t === 'shop' || t === 'minigame') return t;
    if (coins > 0) return 'good';
    if (coins < 0) return 'bad';
    return t || 'neutral';
}

// Put exactly one tone class on an element (the mirror copies classes).
export function applyTone(el, tone) {
    if (!el) return;
    TONES.forEach(t => el.classList.toggle('tone-' + t, t === tone));
}

// "+3 🪙" / "−8 🪙" — a real minus sign, so it reads at a glance.
export function amountText(coins) {
    if (!coins) return '';
    return `${coins > 0 ? '+' : '\u2212'}${Math.abs(coins)} 🪙`;
}
