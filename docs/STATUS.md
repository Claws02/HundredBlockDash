# Status: HundredBlockDash

**Updated:** 2026-12-17 · **State:** Active
**One line:** A 2 to 4 player party board game for phones (city board, dice, contracts, Stars) with minigames from claw-core.

This is the hand-off. Read it first; update it in the same PR as the work (see `CLAUDE.md`, Session protocol). History goes in [`LOG.md`](LOG.md).

## In flight

Map polish push (Dec 16-17, 2026), one PR per fix, Caleb merges. Paused at a stopping point on Dec 17.

**Ready to merge, in this order** (each later one is stacked on the one before; CI green, phone check in each PR):
1. #132 Props cleared off the City Circuit road.
2. #133 Players waiting at a closed gate queue behind the bars (independent of the others).
3. #134 Buildings no longer stand in each other; alley neon signs on posts.
4. #135 Street props square to the kerb.
5. #136 A gag at the start of every district road.
6. #137 Hundred Block Dash: ground that doesn't fold on bends, landmarks on land.

**Built, not ready** (branches only, no PR):
- `claude/mg-final-score` (claw-core `claude/final-score-screen` c3dfebb): FINAL SCORE screen, then the coins screen, after every minigame. Local play: every game that finishes shows the exact score and margin, then coins (sweep, Dec 16). Blocker: the pointer bump also brings in 21 newer claw-core commits that make Speed Boat and others playable across phones, and in the two-phone test a Speed Boat round never reports its scores to the host (no winner, empty table). Fix that, or bump to claw-core main first and test it alone.
- `claude/mg-load-cover` (claw-core `claude/mg-load-cover` dd75cb7, on top of the above): the game is fetched during the intro card and a cover hides the build after GO!. No game left the cover up. CLAWGames on this claw-core: 41 games pass, 4 time out (memorymatch, minigolf, bowling, yatzy); a baseline of CLAWGames on its own claw-core was running when the push paused (`claude/mg-netbase`, a test-only branch, not for merge).
- `claude/visual-shop-stall`: shop spaces drawn as a market stall. The City pictures still show the pink table on legs (a layout prop, not the shop mesh), so this did not change what players see; re-check what to replace.
- `claude/visual-city-ground`: one street ribbon per district and a redrawn city-block ground texture. The raised view still reads as a grid of tiles; not good enough yet.
- `claude/net-online-check` (online play test, `qa/netmatch.js`, `.github/workflows/online.yml`): a whole match on two phones runs; the duel's wager card never reaches the phone whose duel it is, and the match is left stuck afterwards. Real bug, not fixed yet.

**Still to do, ranked:**
1. Online play: the duel wager card on the right phone (found by `qa/netduel.js`), then Speed Boat scores across phones, then the final-score PRs.
2. Shop items: check each item's price against what it does and rebalance for play (Caleb's ask, Dec 16; not started).
3. City ground that reads as a real city, not tiles; Back Alley thinned out; the shop stall where players actually see it.
4. Hundred Block Dash: soft realm seams (b49, b73), a wider crystal spur, the Crown's light pillar at b94-b99.
5. Phone checks for every merged PR; `qa/districts.js`'s two old failures.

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
