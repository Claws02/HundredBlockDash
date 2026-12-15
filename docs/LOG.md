# Work log: HundredBlockDash

Newest first. One entry per piece of work, written in the same PR as the work:
what was done, how it was checked, and what's left. Plans live in [`STATUS.md`](STATUS.md).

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
