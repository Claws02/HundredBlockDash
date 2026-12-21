// ============================================================
// BONUS AWARDS — two coin prizes revealed before the winner
// ============================================================
// At the end of a match the game draws AWARDS_PER_MATCH awards from this pool,
// only from the ones at least one player qualifies for, and pays each to the
// player with the highest count (all of them on a tie, labelled TIE). Coins are
// paid before the final score is counted, so an award can change who wins.
//
// Every award rewards something a player DID. None of them looks at who is
// leading or trailing, by design: no catch-up or leader-penalty prizes
// (Caleb's spec, Dec 21).
//
// `metricKey` names a per-player count. Five already existed for the win
// screen and bounties (contractsClaimed, mgWins, duelsWon, alliesClaimed);
// hazardsHit, spacesMoved and coinsSpent are counted by src/core/Awards.js into
// `p.awardStats`. Adding an award is one row here; if it needs a new count,
// one Awards.bump() call where it happens.
//
// Pure data: no imports, safe for the Node checks.
// ============================================================

export const AWARDS_PER_MATCH = 2;
export const AWARD_COINS      = 10;

// `qualifies(stats, playerId)`: stats is { [playerId]: { [metricKey]: n } }.
const atLeastOne = key => (stats, id) => (stats[id]?.[key] || 0) >= 1;

export const BONUS_AWARDS = [
    { id: 'bounty_hunter',   title: 'Bounty Hunter',   icon: '🎯', metricKey: 'contractsClaimed', selector: 'highest', coins: AWARD_COINS,
      description: 'Most Bounties claimed',              needs: 'bounties', qualifies: atLeastOne('contractsClaimed') },
    { id: 'danger_magnet',   title: 'Danger Magnet',   icon: '🧨', metricKey: 'hazardsHit',       selector: 'highest', coins: AWARD_COINS,
      description: 'Landed on the most fines and traps', qualifies: atLeastOne('hazardsHit') },
    { id: 'minigame_menace', title: 'Minigame Menace', icon: '🏆', metricKey: 'mgWins',           selector: 'highest', coins: AWARD_COINS,
      description: 'Most minigames won',                 qualifies: atLeastOne('mgWins') },
    { id: 'duelist',         title: 'Duelist',         icon: '⚔️', metricKey: 'duelsWon',         selector: 'highest', coins: AWARD_COINS,
      description: 'Most duels won',                     needs: 'duels', qualifies: atLeastOne('duelsWon') },
    { id: 'road_warrior',    title: 'Road Warrior',    icon: '🛣️', metricKey: 'spacesMoved',      selector: 'highest', coins: AWARD_COINS,
      description: 'Travelled the most spaces',          qualifies: atLeastOne('spacesMoved') },
    { id: 'big_spender',     title: 'Big Spender',     icon: '🛍️', metricKey: 'coinsSpent',       selector: 'highest', coins: AWARD_COINS,
      description: 'Spent the most coins in shops',      qualifies: atLeastOne('coinsSpent') },
    { id: 'buddy_magnet',    title: 'Buddy Magnet',    icon: '🤝', metricKey: 'alliesClaimed',    selector: 'highest', coins: AWARD_COINS,
      description: 'Claimed or stole the most Buddies',  needs: 'buddies', qualifies: atLeastOne('alliesClaimed') },
];

export function awardById(id) { return BONUS_AWARDS.find(a => a.id === id) || null; }
