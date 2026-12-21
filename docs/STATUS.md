# Status: HundredBlockDash

**Updated:** 2026-12-21 · **State:** Active
**One line:** A 2 to 4 player party board game for phones (city board, dice, contracts, Stars) with minigames from claw-core.

This is the hand-off. Read it first; update it in the same PR as the work (see `CLAUDE.md`, Session protocol). History goes in [`LOG.md`](LOG.md).

## In flight

Standardization spec (Dec 21, Caleb's Phases 1-4), one PR per phase, Caleb merges:
1. Map pipeline (`claude/map-pipeline`): `src/config/MapSchema.md`, `MapDefaults.js`, `ThemeTokens.js`, `scripts/check-maps.mjs` in `npm run check`, Gate hints from the board. The Renderer/CityKit switch to tokens comes after the Tidal Isles PR lands.
2. Match-end bonus awards (`claude/bonus-awards`, on top of 1): `src/config/BonusAwards.js`, `src/core/Awards.js`, `src/core/MatchRng.js`, `src/ui/AwardReveal.js`.
3. Board events every few rounds (`claude/board-events`, on top of 2): `src/config/BoardEvents.js`, `src/core/BoardEvents.js`, `src/ui/BoardEventsUI.js`.
4. House rules presets on the map-select screen (`claude/house-rules`, on top of 3): `src/config/HouseRules.js`, `src/ui/HouseRulesUI.js`; plus `docs/POST_LAUNCH_BACKLOG.md`.
Merge in order 1, 2, 3, 4. After Tidal Isles lands: switch Renderer/CityKit to `ThemeTokens.theme()` and move the zone colour literals into it (no visual change), then CSS literals to `--theme-*`.

Tidal Isles (third map, `claude/tidal-isles-scene`) is being built in parallel; it owns `Renderer.js`, `IslesScene.js`, `Fx.js`, `maps/tidal_isles.js` and its block in `GameConfig.js`.

Release push (Dec 2026), one PR per fix, Caleb merges. On Dec 17 the reviewed PRs #132 to #146 were folded into one combined PR (branch `claude/combined-release`) so they merge in one step; the old PRs are closed and point to it.

**In the combined PR:**
- City Circuit: props off the road (#132), buildings no longer inside each other and alley neon signs on posts (#134), street props square to the kerb (#135), a gag at the start of every district road (#136), low buildings on the empty blocks (#139), Back Alley thinned (#142).
- Hundred Block Dash: ground that doesn't fold on bends and landmarks on land (#137), Crown light fades up close (#140), blended realm seams (#141), the crystal landmark's ground joins the island (#144), shop spaces drawn as market stalls (#145).
- Gate: waiting players queue behind the bars (#133).
- Shop items priced by what they do; Steal into a Shield and Anchor on a protected tile fixed (#138).
- Online play: rounds hand back like one-phone play, whole-match check in `qa/netmatch.js` and `.github/workflows/online.yml` (#143).
- Minigames (`claude/mg-final-score`, #146): FINAL SCORE then coins in every game, a load cover before the first frame, and the Speed Boat river map. The `src/claw-core` pointer is at 6fe45ff, which needs claw-core #46, #47 and #48 merged first. The Minigame sweep plays only the games in `qa/SWEEP_GAMES` (`all` for shared-code changes).

**Still to do, ranked:**
1. Phone checks for each folded change; `qa/districts.js`'s two old failures.
2. City ground that reads as a real city, not tiles (`claude/visual-city-ground` not good enough yet).
3. CLAWGames on the new claw-core: 4 games time out (memorymatch, minigolf, bowling, yatzy); `claude/mg-netbase` is a test-only branch to delete.

## Next up (ranked)

1. Fill the minigame gaps in `docs/MINIGAME_BACKLOG.md` (Still open): no asymmetric game above two players, no team format, only two coin games.
2. Shared-chute versions of Loot Catch and Odd One Out (the backlog's better long-term answer, unbuilt).
3. Upgrade roadmap Tier 1 (`docs/UPGRADE_ROADMAP.md`): progression spine, daily challenge with a fixed seed, a match summary that tells a story.
4. Online minigames, Phase C tranche 1 (`docs/MULTIPLAYER_PLAN.md`).
5. Minigame quality batches run from claw-core (`minigames/PLAN.md` there); bump the submodule after each batch.

## Later / ideas

- Post-launch, specced and not built: shareable match receipt, daily seeded solo challenge, cosmetic unlocks (`docs/POST_LAUNCH_BACKLOG.md`).

- Third map (`docs/THIRD_MAP_DESIGN.md`). Store release steps in `docs/STORE_RELEASE.md`.

## Waiting on Caleb

- Which unmerged branches to keep (listed in the repo-standard PR).

## Known issues

- `qa/districts.js` has two failing checks (dressing at token height, landmark at midpoint) that predate the Dec 2026 push.
- The repo had no README until this PR.

## Read more

- `CLAUDE.md` has the run/verify commands, the map and which doc to read per task.
