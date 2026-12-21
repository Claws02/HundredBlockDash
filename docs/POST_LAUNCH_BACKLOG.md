# Post-launch backlog

Specs ready to build after the store release. **None of this is in the game code yet**, on purpose (Caleb, Dec 21). Each one names its data, where it plugs in, and what "done" means. All three are local only: no accounts, no server, no cloud saves, no new build step.

---

## 1. Shareable match receipt

A picture of the match result a player can drop in a group chat.

**What it shows.** Map and length, the podium (rank, name, seat colour, character face, final score), the two bonus awards and who took them, and three highlights: the biggest single coin swing, most minigames won, and the Gate breaker (if any). A small "Hundred Block Dash" mark. No player data beyond the names on the table.

**Data model.** Built from what the win screen already has:
```js
receipt = {
  map, length,                        // state.selectedMap, state.cityRounds | state.hbdLength
  podium: [{ seat, name, char, color, score }],   // WinScreen's ranked list + scoreOf()
  awards: state.bonusAwards,           // [{ id, winners, value, tie }] (src/core/Awards.js)
  highlights: { swing: {seat, coins, round}, mgChamp: {seat, wins}, gateBy: seat|null },  // from state.history
  date,                                // local date only
}
```

**Entry points.**
- New `src/ui/MatchReceipt.js`: `build(receipt)` draws a 1080×1350 canvas (2D context, the game's fonts, portrait faces from `WinScreen._paintPortraits`' cache), `toBlob()` → PNG.
- A SHARE button on the win screen next to REMATCH. On a phone it calls `navigator.share({ files: [png] })` where supported (Capacitor's WebView on iOS/Android) and otherwise downloads the PNG.
- Player names go through `cleanName()` before they are drawn (as on every other screen).

**Acceptance.**
- The PNG matches the win screen: same ranks, scores, awards, tie wording.
- Works offline, in pass-and-play and on an online client (which draws the host's numbers it already has).
- Under 400 KB; drawn in under 500 ms on an iPhone 12.
- A probe renders a fixed receipt and compares a few pixel regions (rank colours, award icons) so it can't silently go blank.

---

## 2. Daily seeded solo challenge

One solo run a day, the same for everyone who plays it that day, against the three named bots.

**Rules.** Solo, 4 seats: you plus `Bolt the Bot`, `Nadia the Nav` and `Klaus the Cog` (`BOT_NAMES`, GameConfig.js). The date picks the board, the length, and **one modifier** (one board event that is on for the whole match, from `src/config/BoardEvents.js`, e.g. "Coin Rush all match"). Finish in the top spot to complete the day.

**Data model.**
```js
daily = { date: '2027-03-14', seed: hash(date), map, length, modifier: eventId }
// stored: Storage 'daily' (hbd_daily) = { lastDate, streak, best: { [date]: { rank, score } } }
```
- The seed feeds `state.matchSeed` (src/core/MatchRng.js), so the board deal, the board events, the bonus awards and the bots' dice all come from it. Anything still on `Math.random` during a match must move to `MatchRng` streams first (shop mystery items, bot choices, the minigame bag).
- The date is the phone's local date; a run started before midnight finishes as that day's run.

**Entry points.**
- New `src/core/Daily.js`: `today()` → the `daily` record; `start()` sets up the seats, map, length and `state.dailyModifier`, then `GameController.startGame()`.
- `src/core/BoardEvents.js`: when `state.dailyModifier` is set, `active()` returns that event every round (and the normal cadence is off).
- Home screen: one DAILY CHALLENGE card with the day's map, modifier and your streak. Win screen: "Daily complete" line and the streak.

**Acceptance.**
- Two phones on the same date get the same board deal, events and bot dice for the same choices.
- A resumed daily run continues the same day's run (MatchSave already keeps `state`).
- No network call of any kind.
- A probe plays a dated run twice with bots and gets identical histories; a different date gives a different deal.

---

## 3. Cosmetic unlocks from local milestones

Skins, hats, dice trails and banners earned by playing, stored on the phone.

**Rules.** Cosmetic only: nothing changes a number in a match. Unlocks come from milestones counted in `src/core/Stats.js`, which today keeps the vs-bot record under `hbd_stats` (`games, wins, losses, ties, streak, bestStreak`).

**Data model.**
```js
// Stats gains counters (same key, hbd_stats, merged with defaults so old saves load):
{ ..., matches, minigameWins, bountiesClaimed, gatesBroken, awardsWon, dailyStreakBest }
// New key hbd_cosmetics:
{ owned: ['hat_party', 'trail_sparks', ...], equipped: { hat, trail, banner, skin } }
// New src/config/Cosmetics.js:
{ id, kind: 'hat'|'trail'|'banner'|'skin', name, icon, milestone: { stat: 'minigameWins', atLeast: 25 } }
```

**Entry points.**
- `src/core/Stats.js`: `recordMatch(summary)` at the end of every local match (WinScreen, after the awards), adding the counters; returns newly reached milestones.
- New `src/core/Cosmetics.js`: `unlocked()` from Stats; `equip(kind, id)`.
- Character select: a small row of the player's unlocked items under the character grid (no new screen). Renderer: hat and trail meshes attached to the token from the equipped set; the win screen shows "New: Party Hat" when one unlocks.
- Online: each phone sends its own equipped cosmetics in the lobby row (names-only today), cleaned like names; a missing or unknown id shows nothing.

**Acceptance.**
- Storage keys stay `hbd_`-prefixed; an old save with no new counters loads with zeros.
- Nothing in a match reads cosmetics except the renderer and the win screen.
- Unlocks are earned only from matches played on this phone (no purchase, no account).
- Reduce Motion and Battery saver turn trails off.
- A probe plays bot matches until a milestone is reached and checks the unlock, the equip, and that match results are identical with and without cosmetics equipped.
