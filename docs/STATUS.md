# Status: HundredBlockDash

**Updated:** 2026-12-15 · **State:** Active
**One line:** A 2 to 4 player party board game for phones (city board, dice, contracts, Stars) with minigames from claw-core.

This is the hand-off. Read it first; update it in the same PR as the work (see `CLAUDE.md`, Session protocol). History goes in [`LOG.md`](LOG.md).

## In flight

Release push (Dec 2026), one PR per fix, Caleb merges:
1. Bots skipping turns: fixed in `claude/fix-bot-turn-skips`, guarded by `npm run turns`.
2. Characters sinking into the board: fixed in `claude/fix-token-sinking` (stacked on 1), guarded by `npm run tokens`.
3. Map load-in: boards load behind a cover and the GPU warms up before the flyover, in `claude/smooth-map-load` (stacked on 2), guarded by `npm run loadveil`.
4. Release-bar audit done: 0 must-fix. `GAME_BASELINE.md` and `CREDITS.md` added, online names cleaned, in `claude/release-baseline` (stacked on 3).

## Next up (ranked)

1. Fill the minigame gaps in `docs/MINIGAME_BACKLOG.md` (Still open): no asymmetric game above two players, no team format, only two coin games.
2. Shared-chute versions of Loot Catch and Odd One Out (the backlog's better long-term answer, unbuilt).
3. Upgrade roadmap Tier 1 (`docs/UPGRADE_ROADMAP.md`): progression spine, daily challenge with a fixed seed, a match summary that tells a story.
4. Online minigames, Phase C tranche 1 (`docs/MULTIPLAYER_PLAN.md`).
5. Minigame quality batches run from claw-core (`minigames/PLAN.md` there); bump the submodule after each batch.

## Later / ideas

- Third map (`docs/THIRD_MAP_DESIGN.md`). Store release steps in `docs/STORE_RELEASE.md`.

## Waiting on Caleb

- Store choices in `docs/STORE_RELEASE.md`: final app ID, support contact, iPad on or off, a relay server for online play.
- OK to run `npm install` and commit `package-lock.json`.

- Which unmerged branches to keep (listed in the repo-standard PR).

## Known issues

- The repo had no README until this PR.

## Read more

- `CLAUDE.md` has the run/verify commands, the map and which doc to read per task.
