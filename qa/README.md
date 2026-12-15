# The probes

Each file here drives the real game in a real browser and asserts something a
person would otherwise have to check by hand. They are not unit tests: there are
no mocks, and a probe that passes means the game did the thing.

Run one with `node qa/<name>.js`. They expect a static server on
`http://127.0.0.1:8129` serving the repo root (`QA_BASE` overrides it).

The minigames are the `src/claw-core` submodule (github.com/Claws02/claw-core,
shared with CLAWGames). A fresh clone needs `git submodule update --init`
before anything here will load a minigame. A change to a game is a commit in
that repo first, then a bump of the submodule pointer here — and since
CLAWGames runs the same files, run both apps' probes before moving either
pointer.

`node --no-warnings qa/turnsim.mjs [matches]` (or `npm run turns`) needs no
browser and no server. It plays whole matches through the real turn engine
(`src/core`) on a virtual clock, with the renderer, UI, physics and minigames
stubbed out (`qa/sim/`), on both maps at 2, 3 and 4 seats, with one human and
with bots only. It fails on any skipped or doubled turn, uneven turns in a
round, a roll by the wrong seat, a stall or a turn that never ends. Each match
runs in its own process, so module state can't leak between them. Twelve
setups of 8 matches take about 20 seconds. `SIM_SEED=n` replays a run,
`SIM_ONLY=hundred_block_dash:3:0` runs one setup (last field: humans, 0 or 1),
`SIM_TRACE=1` prints every state change. It checks turn order and timing only,
not what anything looks like.

`node --no-warnings qa/tokens.mjs` (or `npm run tokens`), also no browser,
checks where tokens stand: every figure in the cast, on a tile, a gate and a
City Office, at 1 to 4 seats, has its feet on the surface (not in it, not
floating), stays on its space and doesn't share a spot with another seat. It
also fails if any code sets a token to y = 0 or snaps it to a bare node centre
again. Positions come from `src/engine/TokenRest.js`; the picture itself is a
phone check.

`node --no-warnings qa/loadveil.mjs` (or `npm run loadveil`), no browser,
checks the board load-in: the cover that hides the board while it is built
(fade, callbacks, reduce motion, re-show) against a small fake DOM, and that
`startGame` puts it up before the menus go, warms the GPU before the flyover
and never leaves it over an error or a quit.

`node --no-warnings qa/names.mjs` (or `npm run names`) checks that player names
from other phones are cleaned of markup where they arrive
(`src/net/PlayerName.js`), since several HUD rows are built with innerHTML.
The release-bar record is `GAME_BASELINE.md` at the repo root.

`node --no-warnings qa/shadowfit.mjs` (or `npm run shadowfit`), no browser,
checks the math that aims the City sun's shadow map at what the camera is
looking at (`src/engine/ShadowFit.js`): sharper in the play camera, the whole
board in overviews, no jumps, and the screen always covered. To see the result,
run the Screenshots workflow (`.github/workflows/shots.yml`, also on any push
to a `claude/visual-*` branch); it prints small copies of every shot into the
job log between `@@SHOT-BEGIN` and `@@SHOT-END` lines.

`bash qa/parsecheck.sh` is the fast one — no browser, four static gates: every
module parses, no dead local references, the command bus agrees with itself, and
every mirrored scene is classified.

---

## Two traps that have cost real time

### `pgrep -f` and `pkill -f` match the process doing the matching

A shell running `while pgrep -f "solopics.js"; do sleep 10; done` has
`solopics.js` in its own command line, so `pgrep` finds *itself*, the condition
is never false, and the loop runs until something kills it. The same applies to
`pkill -f "http-server"` inside a wrapper whose command line contains
`http-server` — that one kills its own shell.

This has happened four separate times in this repo. The loop looks like it is
waiting for a long-running probe; it is waiting for itself, and the probe it was
supposed to wait for never started. **Load average near zero while something is
"still running" is the giveaway.**

Either bracket a character so the pattern cannot match itself —
`pgrep -f "[s]olopics.js"` — or, better, do not poll at all: start the probe in
the background and let the harness tell you when it exits.

### Probe output looks empty until the probe exits

Node block-buffers stdout when it is redirected to a file, so a probe's output
file reads as empty for its entire run and then appears all at once. An empty
output file means "still running", not "produced nothing" — check whether the
process is alive before concluding anything from it.

### Two of these probes are not reliable pass/fail gates

Measured on 2026-09-20, four runs of `city.js` across two checkouts:

| probe + its agent.js | app served | result |
|---|---|---|
| main | main | 36/36 · camera max **1.99** |
| main | main | 35/36 · camera max **15.45** |
| main | a branch | 35/36 · camera max **16.82** |
| branch | that branch | 35/36 · camera max **10.05** |

**`camera: settled follow frames never lurch` is sampling-dependent.** It fails
whenever the run happens to catch a rare hitch, and the number of settled FOLLOW
frames a run samples varies from 150 to 423 depending on which junction comes up
and how long the drive loop takes. The clean 36/36 above is the run that sampled
fewest. **A single clean run does not mean the camera is smooth, and a single
failure does not mean somebody broke it** — the lurch is real, pre-existing and
intermittent, and it wants a fix rather than a re-run.

**The browser also dies outright on some runs**, as
`Target page, context or browser has been closed` at a different line each time.
Not memory (15 GB free), not disk, not CPU contention, and not the app: a
byte-identical `city.js` crashed twice and then passed against the same server.
Treat a crash as no result and run it again.

The general rule both of these point at: **before blaming a diff for a probe
failure, run the same probe against the pre-change code.** `git worktree add`
plus a second `http-server` port makes that a two-minute experiment, and three
wrong causes were asserted in one session before anybody actually ran it.

---

## What each probe is for

| Probe | Drives |
|---|---|
| `parsecheck.sh` | Static gates. Run this first; it takes a second. |
| `turnsim.mjs` | Turn order with bots: whole matches on a virtual clock, no browser. |
| `tokens.mjs` | Where tokens stand: feet on the surface, own seat, never inside a tile, column or each other. |
| `loadveil.mjs` | Board load-in: the cover goes up before the menus go, the GPU warms before the flyover, nothing half-built shows. |
| `names.mjs` | Names typed on other phones are cleaned of markup before any screen shows them. |
| `shadowfit.mjs` | City shadows are aimed where the camera looks: sharper in play, whole board in overviews, no jumps. |
| `surfaces.js` | The three surfaces derived from four authored properties, held to a hand-written audit. No browser, one second. |
| `rounds.js` | Everybody plays: a whole relay and a whole bracket at four seats, the standings rail, and that a three-leg round still pays one reward. |
| `seats.js` | The front door: that 3 and 4 players can be *asked for*. Every mode's seat picker, bots filling the empty seats, and a lone bot landing in the slot `isBot` describes. |
| `fourlocal.js` | Full 3- and 4-seat hot-seat matches to the win screen. |
| `net.js` | N pages in one browser over the loopback transport — every page agreeing with the host at every turn boundary. |
| `netfx.js` | That a spectator sees the animations, not just the pop-ups. |
| `netmg.js` | A real minigame round across two devices, end to end. |
| `netduel.js` | A duel, landed by either the host or a client (`QA_DUEL_SEAT`). |
| `lobby.js` | The front door and the room: hosting, joining, naming, characters. |
| `soloframe.js` | That every parallel game actually fills the screen and is running. |
| `arcade.js` | Every registered minigame, offline, resolving without errors or mesh leaks. |
| `newgames.js` | Puck, Four in a Row, Light Cycles, Penalty and Grand Prix against a scripted opponent — including that a Grand Prix bot can drive at all. |
| `barrage.js` | Boot Hill Barrage: physics forts that stand still when untouched, a real drag-back that aims and fires from the turned right half, a shot on the solved arc knocking timber loose, a hard bot felling an idle fort, and cleanup. Writes `shot-barrage-*.png`. |
| `vaultheist.js` | Vault Heist in the face-off hold: a drag on the bottom half walking P1, loot pickup and an escape that banks it, a column blocking the torch, a full beam meter catching the thief, the role swap, two bots finishing a match, and cleanup. Writes `shot-vaultheist-*.png`. |
| `express.js` | The 4:15 to Perdition: a real drag walks, a tap shoves the figure in reach, a hold ducks, and the bridge sweeps off the standing figure but passes the ducking one. Writes `shot-express-*.png`. |
| `minecart.js` | Mine Cart Mayhem: a real tap throws the shared switch at P1's next junction, TNT ahead crashes the cart and spills two gems, and a hard bot out-collects an idle player. Writes `shot-minecart-*.png`. |
| `turfwar.js` | Turf War: a real drag runs P1 and paints the yard, the rival's wet paint is slower than bare concrete (measured in game time), a paint bomb splats a patch, and a hard bot out-paints an idle player. Writes `shot-turfwar-*.png`. |
| `lilypad.js` | Lily Pad Leap: a real drag aims and letting go hops, landing on the rival stomps them off their pad, a pad sinks under a figure who stands still, and a hard bot beats an idle player. Writes `shot-lilypad-*.png`. |
| `rooftop.js` | Rooftop Run: a real tap on the top of P1's half jumps and holding goes higher, standing up into a sign stumbles and a real slide passes under it, a slide trips the runner ahead, running off a roof drops to the street and climbs back up, and a hard bot beats an idle player. Writes `shot-rooftop-*.png`. |
| `blockparty.js` | Block Party: the DJ dances the call, real swipes dance up/down/left/right, a real swipe of the called move on a held beat is a hit, exact-beat moves judge PERFECT / GOOD / MISS, no move is a miss, a clean phrase pays the combo, and a hard bot beats an idle player. Writes `shot-blockparty-*.png`. |
| `riftdive.js` | Rift Dive: the dive is split into two views; a real drag on each half steers that diver the way it points on its own turned view; a ring counts and boosts, a shard stuns, side-by-side divers bump apart, and a hard bot beats an idle player. Writes `shot-riftdive-*.png`. |
| `highnoon.js` | The 3D stage: the players' own figures in a turned landscape scene, the board paused underneath, the holster on the right half, a flinch, a win on the bell, the hold card, and nothing leaked on finish or force-end. Writes `shot-highnoon-*.png`. |
| `mapmodules.js` | Map registry parity and the board's geometry as *properties*. |
| `mapshot.js` | Photographs a board from three angles. Not an assertion — a way to look. |
| `modelsheet.js` | Model review: every City plot building rendered alone (variants, HQ, three angles) and each district in play, with meshes, materials, triangles and draw calls. Writes `qa/sheet/<TAG>/`. Run it on two builds to compare; see `docs/MODEL_UPGRADE.md`. |
| `zfight.js` | Board ground flicker: every pair of overlapping flat surfaces with different looks that sit closer than the depth buffer can separate, on City Circuit and Hundred Block Dash, plus the camera's near plane. Fails on any pair. |
| `boardmotion.js` | Board smoothness at the display rate (WebGL draw calls stubbed so the logic runs at 60 fps): token speed surges at hop boundaries and one-frame camera jumps in FOLLOW. Numbers, not pass/fail; compare two builds with `QA_BASE`. `SPIKES=1` prints the frames around each jump. |
| `layout.js` | The layout laws as arithmetic — no browser, one second. That a phone holds at most two private playfields, and that `MG_SHAPE` and `MG_NET` agree. |

## Looking is a test

Three layout faults in one pass were found by screenshotting at 412×892 and
none by any assertion: a mirrored status strip upside-down over the game, a HUD
sitting in the meteors' path, and Tree Climb drawing its entire tree below the
bottom of the screen. All three rendered without a single error.

When a probe passes but something feels wrong, take the picture.
