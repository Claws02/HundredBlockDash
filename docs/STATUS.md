# Status: HundredBlockDash

**Updated:** 2027-01-01 · **State:** Active
**One line:** A 2 to 4 player party board game for phones (city board, dice, contracts, Stars) with minigames from claw-core.

This is the hand-off. Read it first; update it in the same PR as the work (see `CLAUDE.md`, Session protocol). History goes in [`LOG.md`](LOG.md).

## In flight

**Who is who (Jan 1, branch `claude/who-is-who`):** names over the pieces on the board, and an online room that says which piece and colour is yours. **Merge order:** claw-core's `claude/who-is-who` first, then this. Next: two real phones. Possible follow-up: pick your colour too, as CLAWGames' rooms do (here the seat decides it, and the boards' seat colours go with it).

**Ready for the business side (Dec 31, branch `claude/business-ready`):** one address setting (`src/site.js`), a link preview, `?play=<minigame>` opens the arcade on that game, SHARE on the win screen and after an arcade game, private player counts, saves that can move house, the Host Pass in the lobby. Payments, ads and the save hand-off ship off; players are counted since branch `claude/business-counting` (Dec 31) put the counting server's address in `src/site.js`; the server and its private numbers page live in CLAWGames, `cloudflare/count-worker`. The shared code (`src/biz`, `qa/biz`) is CLAWGames' word for word: change it there. How to go live, what breaks in a spike and the Host Pass: `docs/GO_LIVE.md`, `SPIKE_RUNBOOK.md`, `HOST_PASS.md` in CLAWGames.

**Cloudflare relay for online rooms (`claude/cloudflare-relay`, Dec 23):** rooms get relay credentials from the Worker shared with CLAWGames, so a phone on mobile data can join one on Wi-Fi (`src/net/Relay.js`, `config/Release.js`). Waits on CI, Caleb's merge, and a Wi-Fi plus cellular phone test.

**Market stall as one CityKit model (`claude/stall-kit`, Dec 22):** `src/engine/StallKit.js`; 1 draw call a stall instead of 29. Waits on CI and a phone look at a shop space. First piece of model batch 2 (`docs/MODEL_UPGRADE.md`).

**Three fast minigames (Dec 21, branch `claude/fast-minigames`):** Caleb asked for faster-paced minigames in both apps. Sweeper (tap to jump a crane arm), Coin Rush (20 s coin scramble with dash-shoves, a coin game) and Sky Fall (dodge the meteors) are in claw-core (#50, merged Dec 23), live at 2-4 seats, and HBD deals them in matches with no other change (they're not in `MinigameRoster.EXCLUDED`). This PR moves `src/claw-core` to its commit (fca518a, on claw-core main), adds their intro-card rules, their probes (`qa/sweeper.js`, `qa/coinrush.js`, `qa/skyfall.js`), their four-seat checks in `qa/fourstage.js` and their `qa/surfaces.js` rows, and sets `qa/SWEEP_GAMES` to them. claw-core #50 also put #47/#48's commits on claw-core main, so this pointer no longer depends on a branch. Local only: not in online rounds.

**Combined PR #171 (Dec 21, merged):** Caleb asked for one PR to merge instead of six, so #165, #166, #168, #169, #167 and #170 are folded into it as merges (each branch's commits kept). The six originals stay open with a comment pointing to the combined PR; Caleb closes them.
1. Map pipeline (#165): `src/config/MapSchema.md`, `MapDefaults.js`, `ThemeTokens.js`, `scripts/check-maps.mjs` in `npm run check`, Gate hints from the board.
2. Match-end bonus awards (#166): `src/config/BonusAwards.js`, `src/core/Awards.js`, `src/core/MatchRng.js`, `src/ui/AwardReveal.js`.
3. Board events every 3 rounds (#168): `src/config/BoardEvents.js`, `src/core/BoardEvents.js`, `src/ui/BoardEventsUI.js`.
4. House Rules presets on the map-select screen (#169): `src/config/HouseRules.js`, `src/ui/HouseRulesUI.js`; plus `docs/POST_LAUNCH_BACKLOG.md`.
5. Matches deal only the faster minigames (#167): no Bowling, Brainrot Tower or Mini Golf in a match; the arcade keeps them.
6. Tidal Isles, the fourth board (#170): tide turns each round, sandbars, Lantern Rock boat, chest; `docs/TIDAL_ISLES.md`. It passes the map contract from #165 (check-maps: 4 boards).

**Owed before or after merging:** phone checks listed in each LOG entry below (House Rules row on a short phone, board-event banner and pill, award reveal, Tidal Isles frame rate on an iPhone, a few matches without the three trimmed games).

**Theme tokens in the renderer (`claude/theme-tokens-wiring`):** the Renderer's sky, fog and horizon now come from `ThemeTokens.theme()`, the same object as the `--theme-*` CSS variables, with no change on screen. CityKit has no zone colours to switch. Next: move HUD and map-select CSS literals to `--theme-*`.

Release push (Dec 2026), one PR per fix, Caleb merges. The Dec 17 combined PR #147 (reviewed PRs #132 to #146) is merged. What it held:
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
