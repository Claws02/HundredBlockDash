# Status: HundredBlockDash

**Updated:** 2026-12-16 · **State:** Active
**One line:** A 2 to 4 player party board game for phones (city board, dice, contracts, Stars) with minigames from claw-core.

This is the hand-off. Read it first; update it in the same PR as the work (see `CLAUDE.md`, Session protocol). History goes in [`LOG.md`](LOG.md).

## In flight

Map polish push (Dec 16, 2026), one PR per fix, Caleb merges. Ranked from the City Circuit audit (`qa/cityaudit.js`):
1. Props in the road: cleared in `claude/visual-track-clear`.
2. Final score screen, then coins, after every minigame: claw-core `claude/final-score-screen`, pointer bump in `claude/mg-final-score`.
3. Hundred Block Dash ground folds and landmarks over the sky: fixed in `claude/visual-hbd-audit` (`qa/hbdaudit.js`); soft realm seams and the Crown pillar in the last views are next for that map.
4. Next: building overlaps (6) and floating neon (2), clutter beside the road and low gantries, real city ground in place of slabs, a gag at each branch entry, gate crowding, minigame load cover, an online play test.

## Next up (ranked)

1. Fill the minigame gaps in `docs/MINIGAME_BACKLOG.md` (Still open): no asymmetric game above two players, no team format, only two coin games.
2. Shared-chute versions of Loot Catch and Odd One Out (the backlog's better long-term answer, unbuilt).
3. Upgrade roadmap Tier 1 (`docs/UPGRADE_ROADMAP.md`): progression spine, daily challenge with a fixed seed, a match summary that tells a story.
4. Online minigames, Phase C tranche 1 (`docs/MULTIPLAYER_PLAN.md`).
5. Minigame quality batches run from claw-core (`minigames/PLAN.md` there); bump the submodule after each batch.

## Later / ideas

- Third map (`docs/THIRD_MAP_DESIGN.md`). Store release steps in `docs/STORE_RELEASE.md`.

## Waiting on Caleb

- Which unmerged branches to keep (listed in the repo-standard PR).

## Known issues

- `qa/districts.js` has two failing checks (dressing at token height, landmark at midpoint) that predate the Dec 2026 push.
- The repo had no README until this PR.

## Read more

- `CLAUDE.md` has the run/verify commands, the map and which doc to read per task.
