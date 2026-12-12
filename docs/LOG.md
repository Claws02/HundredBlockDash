# Work log: HundredBlockDash

Newest first. One entry per piece of work, written in the same PR as the work:
what was done, how it was checked, and what's left. Plans live in [`STATUS.md`](STATUS.md).

## 2026-12-12 · Adopt the CLAW repo standard

- **Did:** Added `docs/STATUS.md` (this repo's hand-off), `docs/LOG.md`, the session protocol in `CLAUDE.md` and the `.claude/hooks/docs-check.sh` Stop hook, which stops a session once if it changed files but not these two docs. Added a README. Moved the dated reports (BOARD_SMOOTHNESS_2026-09, MINIGAME_AUDIT_2026-09, RELEASE_AUDIT_2026-09, QA_REPORT, CITY_CIRCUIT_AUDIT) to `docs/archive/` and fixed the links to them.
- **Verified:** The hook was run against a scratch repo: clean tree passes, a code change without docs is stopped with the message, the second stop is let through, work plus docs passes. Links in moved files were checked with grep. `qa/parsecheck.sh src` run after the moves.
- **Left:** See STATUS Next up.

## Before this log

Last code change: Oct 17, 2026 (claw-core bump, Mini Golf cup). Earlier history is in git log and PR descriptions.
