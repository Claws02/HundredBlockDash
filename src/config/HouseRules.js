// ============================================================
// HOUSE RULES — one-tap presets on the map-select screen
// ============================================================
// Each preset is a handful of flags on the match. They are set on `state` when
// the match starts (apply()), so MatchSave keeps them and a resume plays by the
// same rules; online the host's choice goes out with the match setup.
//
//   eventEvery    board event every N rounds (0 = none)   src/core/BoardEvents.js
//   eventsAtOnce  how many events a round can carry
//   awards        draw the 2 bonus awards at the end      src/core/Awards.js
//   bountyMult    Bounty rewards x this (rounded)          src/core/Contracts.js
//   needs         a board feature the preset only makes sense with
//
// None of them adds an item, a screen, or a catch-up rule.
// Imports only GameConfig, so the Node checks can load it.
// ============================================================

import { BOARD_EVENT_EVERY_ROUNDS, BOARD_EVENTS_AT_ONCE } from './GameConfig.js';

export const HOUSE_RULES = [
    { id: 'standard',     name: 'Standard',     icon: '⭐',
      desc: 'Board events every 3 rounds and 2 bonus awards at the end.',
      eventEvery: BOARD_EVENT_EVERY_ROUNDS, eventsAtOnce: BOARD_EVENTS_AT_ONCE, awards: true, bountyMult: 1 },
    { id: 'classic',      name: 'Classic',      icon: '🎲',
      desc: 'No board events and no bonus awards: just the board and the minigames.',
      eventEvery: 0, eventsAtOnce: 0, awards: false, bountyMult: 1 },
    { id: 'chaos',        name: 'Chaos',        icon: '🌪️',
      desc: 'Two board events at once, every 2 rounds, and 2 bonus awards.',
      eventEvery: 2, eventsAtOnce: 2, awards: true, bountyMult: 1 },
    { id: 'bounty_focus', name: 'Bounty Focus', icon: '🎯', needs: 'bounties',
      desc: 'Board events every 3 rounds, bonus awards, and Bounties pay 25% more.',
      eventEvery: BOARD_EVENT_EVERY_ROUNDS, eventsAtOnce: BOARD_EVENTS_AT_ONCE, awards: true, bountyMult: 1.25 },
];

export const DEFAULT_HOUSE_RULE = 'standard';

export function houseRule(id) { return HOUSE_RULES.find(r => r.id === id) || HOUSE_RULES.find(r => r.id === DEFAULT_HOUSE_RULE); }

/** Presets that fit a board, given its feature test `has(feature)`. */
export function rulesFor(has) { return HOUSE_RULES.filter(r => !r.needs || has(r.needs)); }

/** Put a preset's flags on the match state. Returns the preset applied. */
export function apply(state, id) {
    const r = houseRule(id);
    state.houseRule         = r.id;
    state.boardEventEvery   = r.eventEvery;
    state.boardEventsAtOnce = r.eventsAtOnce;
    state.bonusAwardsOn     = r.awards;
    state.bountyRewardMult  = r.bountyMult;
    return r;
}
