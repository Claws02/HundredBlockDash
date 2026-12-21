// ============================================================
// BOARD EVENTS — a one-round twist every few rounds
// ============================================================
// Every BOARD_EVENT_EVERY_ROUNDS rounds (GameConfig.js; House Rules can change
// it) the round opens with an event that changes how the board pays for that
// round only. Every event is the same for every player: none of them looks at
// who is leading.
//
// Each row says what it changes through `hooks`, and the turn engine asks
// src/core/BoardEvents.js for the combined effect, never for an event by id:
//
//   coinMult     coin and big-coin spaces pay this many times over
//   rollBonus    spaces added to every normal dice roll
//   shopRate     shop prices multiplied by this (stacks with Back Alley's and
//                the Grand Mall's discounts; a price never goes below 1 coin)
//   penaltyMult  fines, big fines and traps cost this many times over (rounded up)
//   bountyBonus  extra coins on the first Bounty claimed this round
//
// `validOn(mapId, map)`: whether the event can come up on that board.
// Pure data: no imports.
// ============================================================

export const BOARD_EVENTS = [
    { id: 'coin_rush',    name: 'Coin Rush',    icon: '🪙', durationRounds: 1,
      shortDesc: 'Coin spaces pay double this round.',
      validOn: () => true, hooks: { coinMult: 2 } },
    { id: 'tailwind',     name: 'Tailwind',     icon: '🌬️', durationRounds: 1,
      shortDesc: '+1 space on every dice roll this round.',
      validOn: () => true, hooks: { rollBonus: 1 } },
    { id: 'flash_sale',   name: 'Flash Sale',   icon: '🏷️', durationRounds: 1,
      shortDesc: 'Every shop is 25% off this round.',
      validOn: () => true, hooks: { shopRate: 0.75 } },
    { id: 'double_dues',  name: 'Double Dues',  icon: '💸', durationRounds: 1,
      shortDesc: 'Fines and traps cost double this round.',
      validOn: () => true, hooks: { penaltyMult: 2 } },
    { id: 'bounty_surge', name: 'Bounty Surge', icon: '🎯', durationRounds: 1,
      shortDesc: 'The next Bounty claimed this round pays +5 coins.',
      validOn: (mapId, map) => !!map?.features?.bounties, hooks: { bountyBonus: 5 } },
];

export function eventById(id) { return BOARD_EVENTS.find(e => e.id === id) || null; }
