# Work log: HundredBlockDash

Newest first. One entry per piece of work, written in the same PR as the work:
what was done, how it was checked, and what's left. Plans live in [`STATUS.md`](STATUS.md).

## 2026-12-15 · Release-bar record, credits, clean remote names

- **Did:** Ran the CLAW release-bar audit (`game_audit.py --profile full`): 0 must-fix failures, 6 warnings. Added `GAME_BASELINE.md` (budgets, automated checks, the manual device checks still to do, accepted exceptions with reasons, accessibility features) and `CREDITS.md` (three.js, cannon.js, Trystero, Capacitor, the two OFL fonts; no outside art, sound or model files). The audit had passed credits only because an `assets/` folder exists. Checking its innerHTML warning turned up a real gap: a name typed on another phone went straight into HUD rows and modals built with innerHTML, so `<b>Dad` would restyle them and a crafted name could run script. New `src/net/PlayerName.js` cleans names where they arrive (lobby, match start, snapshots). Added `qa/names.mjs` and `npm run names`. Added `package-lock.json` (Caleb's OK, 2026-12-15; made with `npm install --package-lock-only --ignore-scripts`, so no install scripts ran). Store picks written in (Caleb, 2026-12-15): app ID `com.clawengineering.hundredblockdash`, a new `support.html` (shipped in the web build, linked from the privacy page) as the support page, iPad on, no relay at launch.
- **Verified:** Audit now 0 FAIL, 2 WARN, 2 ACCEPTED. `qa/names.mjs` passes; `qa/parsecheck.sh src`, `qa/turnsim.mjs 8`, `qa/tokens.mjs`, `qa/loadveil.mjs` pass. Not run: online play between two phones.
- **Left:** The support email on `support.html`. Content-Security-Policy (needs an online test), colours to tokens, the manual device rows in `GAME_BASELINE.md`. Apostrophes are dropped from online names (O'Brien shows as OBrien).

## 2026-12-15 · Boards load behind a cover

- **Did:** Starting a match hid the menus and showed the board container at once, then built the whole scene in one blocking go and started the flyover on the next frame. On a phone that was a beat of empty background, the board appearing in one jump, then a stuttering first second of flyover while the GPU compiled each material the first time the camera saw it. Now a cover with the board's name (`src/ui/LoadVeil.js`) goes up before the menus go and stays while the scene is built. `Renderer.warmUp()` then puts the camera on the flyover's first frame, precompiles every shader, uploads every texture and waits two drawn frames; the cover fades as the flyover starts moving, so the board is first seen finished and in motion. A resumed match warms up the same way without moving the camera. The warm-up also gives the adaptive resolution a short grace, so load spikes no longer make it drop to a lower resolution for the whole match. If the board fails to build, or the match is quit while loading, the cover comes down. Added `qa/loadveil.mjs` and `npm run loadveil`.
- **Verified:** `qa/loadveil.mjs` passes (cover behaviour against a fake DOM, and the startGame / warmUp wiring). `qa/parsecheck.sh src` clean, `qa/tokens.mjs` and `qa/turnsim.mjs 8` pass. Not run: anything in a browser (no Chromium here), so how smooth it looks is unchecked until a phone check.
- **Left:** Phone check: the cover, the fade into the moving flyover, no stutter in its first second. Minigame loads are not covered by this.

## 2026-12-15 · Tokens stand on their spaces

- **Did:** Every tile is a hex 0.4 tall centred on its node, so its top is 0.2 up, but tokens were set down at y = 0: the bottom of every figure was always inside its tile. On top of that, swaps, forced moves on City Circuit and the Cabbie snapped tokens to the bare node centre, so two players on one space stood inside each other, and a token on a City Office stood inside its stone column. New `src/engine/TokenRest.js` is now the one answer for where a token stands (its seat, on top of the tile, the Office step, or in front of a gate's bars); `Renderer.tokenRestPos()`/`placeToken()` use it, and the hop, first placement, swap cinematic, reactions and every controller snap go through them. City first placement used a 1.2 seat spacing and the hop 0.7, so tokens shuffled on their first move; 0.7 everywhere now. The buddy-space fill and rim sat below the tile top, now on it. Added `qa/tokens.mjs` and `npm run tokens`.
- **Verified:** `qa/tokens.mjs`: 17 figures × 3 surfaces × 1-4 seats, 510 placements, all with feet on the surface; seats apart; the code scan finds none of the 16 old y = 0 / centre snaps. `qa/parsecheck.sh src` clean, `qa/turnsim.mjs 8` all pass. Not run: browser probes (no Chromium here).
- **Left:** Phone check. With 3 or 4 players waiting at a closed gate, the outer two stand at the edge of the tile. A long tail (dino) can still brush the Office column.

## 2026-12-15 · Bots no longer skip turns

- **Did:** Three causes, each fixed where it starts. (1) City Circuit: a bot walking *past* a shop used the landing-shop routine, which also ends the turn, so the next seat's turn started and then the bot's walk carried on and ended that turn too. Pass-through now only buys (`_botBuy`). (2) Hundred Block: forced moves chain, and a LAUNCH ten spaces before a PULLED BACK bounced a token between them forever, so the match never moved on. Now one forced move per roll (`_forcedMovesThisTurn`). (3) Three players: a round was a flat four turns, so one seat got two turns and the next round began with someone else; now `turnsPerRound()` gives one turn each at 3 and 4 seats and keeps four at 2. Also moved the Hundred Block bot shop hop from a bare `setTimeout` to `Director.wait` so pause and reset cover it. Added `qa/turnsim.mjs` + `qa/sim/` and `npm run turns`. CI pinned to `ubuntu-24.04`: `ubuntu-latest` became 26.04, where Playwright 1.56 cannot install Chromium, so CI had been red on every push since 2026-12-12, main included.
- **Verified:** `qa/turnsim.mjs 40`: all 12 setups (2 maps × 2/3/4 seats × one human or bots only) pass, 23,040 turns. The same test on the old code fails all 12. `qa/parsecheck.sh src` clean. Not run: the browser probes (no Chromium in this session).
- **Left:** A phone check of a 3- and 4-bot match. Three-player City matches are now shorter per round (3 turns, not 4).

## 2026-12-12 · Adopt the CLAW repo standard

- **Did:** Added `docs/STATUS.md` (this repo's hand-off), `docs/LOG.md`, the session protocol in `CLAUDE.md` and the `.claude/hooks/docs-check.sh` Stop hook, which stops a session once if it changed files but not these two docs. Added a README. Moved the dated reports (BOARD_SMOOTHNESS_2026-09, MINIGAME_AUDIT_2026-09, RELEASE_AUDIT_2026-09, QA_REPORT, CITY_CIRCUIT_AUDIT) to `docs/archive/` and fixed the links to them.
- **Verified:** The hook was run against a scratch repo: clean tree passes, a code change without docs is stopped with the message, the second stop is let through, work plus docs passes. Links in moved files were checked with grep. `qa/parsecheck.sh src` run after the moves.
- **Left:** See STATUS Next up.

## Before this log

Last code change: Oct 17, 2026 (claw-core bump, Mini Golf cup). Earlier history is in git log and PR descriptions.
