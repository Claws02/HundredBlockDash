# GAME_BASELINE: HundredBlockDash

Profile: full
Engine/kit: three.js r128 + cannon.js, plain ES modules, Capacitor 8; minigames from claw-core
Audience: general (party game). Online play is peer to peer with no accounts and no data stored; see `privacy.html`. Review COPPA before adding any data collection.
Last audit: 2026-12-15, `game_audit.py --profile full`: 0 FAIL / 2 WARN / 2 ACCEPTED

## Budgets
- Target: 60 fps on iPhone 15 in a 4-player City Circuit match (heaviest board)
- Pixel ratio cap: 2; adaptive resolution steps to 1.5 then 1 after 1.5 s of frames over 33 ms (`Renderer._adaptResolution`); battery saver caps it and drops shadows
- Board load: built behind a cover and warmed (shaders, textures) before the opening flyover (`src/ui/LoadVeil.js`, `Renderer.warmUp`)

## Theme
- Zone palettes have one token shape (`src/config/ThemeTokens.js`, 13 tokens per zone, set on `<html>` as `--theme-*`); the values still sit in `GameConfig.js` biome tables and the Renderer/CityKit read those directly until their switch-over (after Tidal Isles). Other CSS colours are still literals (audit V2). `claw_color.py check` not run.
- CVD screenshot review: not done (needs browser screenshots).

## Automated checks (no browser)
| Command | Covers |
|---|---|
| `npm run check` | Every module parses, no dead references, command bus, scene routing; every board meets the map contract (`scripts/check-maps.mjs`, `qa/mapcheck.mjs`) |
| `npm run turns` | Whole matches, 2 boards x 2-4 seats x one human or bots only: nobody skipped, no stalls |
| `npm run tokens` | Every figure stands on its space on tiles, gates and the Office step |
| `npm run loadveil` | Board load-in cover and GPU warm-up wiring |
| `npm run names` | Names from other phones are cleaned before any screen shows them |
| `npm run awards` / `events` / `houserules` | Bonus awards, board events and House Rules presets, with whole bot matches |

## Manual checks (record evidence: date + device or screenshot path)
The device list in `docs/STORE_RELEASE.md` section 4 covers several of these.
| ID | Result | Evidence / notes |
|---|---|---|
| S4 safe areas | | Notch, Dynamic Island, gesture bar |
| S8 orientation | | Board asks landscape phones to turn upright; side-on minigames need landscape |
| S9 <= 2 taps to play | | |
| C2 pause menu order | | |
| C5 settings persist | | |
| C6 win/fail/restart | | |
| C9 state x input table | partial | Turn engine covered by `npm run turns` |
| I1 touch + keyboard | | |
| I2 target sizes | | |
| V3 flashing <= 3/s | | |
| V5 not color-only | | Player seats have names and figures as well as colours |
| V6 text size | | Text size setting exists |
| A1 audio on iPhone (silent switch on/off, after a phone call) | | |
| A3 visual cues for critical sounds | | |
| P5 60 fps on device | | |
| P7 heap flat after 10 min | | |
| X8 leaderboard validation (if online) | n/a | No leaderboards |
| L1 credits complete | yes | `CREDITS.md`, 2026-12-15 |

## Accepted exceptions
- accept: X3 - the five flagged innerHTML lines are built from fixed in-game text and counts (seat-depth hint, pause menu markup, flip hint, a mirror copy of an already-rendered card). Player names do reach innerHTML in HUD rows and modals, so names from other phones are cleaned where they arrive (`src/net/PlayerName.js`, guarded by `npm run names`, 2026-12-15); local names are fixed seat or bot names
- accept: X6 - the two http:// strings are the SVG namespace URI in createElementNS in an archived minigame, not a network request

## Open
- X4: no Content-Security-Policy. Must allow the WebRTC/Nostr/BitTorrent trackers used by online play; add only with an online test on two phones.
- V2: hard-coded colours; zone palettes now go through ThemeTokens, Renderer/CityKit and the CSS still to switch over.

## Accessibility features (for the game page / App Store labels)
- Reduce motion (follows the OS setting on first run), also shortens the board load fade
- Separate music and sound-effect volume, mute, haptics toggle
- Text size setting; larger UI on tablets
- Battery saver (no shadows, lower resolution)
- Pass-and-play cards can be flipped to face the other side of the table
