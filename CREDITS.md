# Credits

Everything in HundredBlockDash that was not written for it, and its licence.
Keep this list complete: the store listings and the in-game credits come from it.

## Code

| What | Where | Licence |
|---|---|---|
| three.js r128 | `vendor/three.min.js` | MIT, Copyright 2010-2021 Three.js Authors (header in the file) |
| cannon.js | `vendor/cannon.min.js` | MIT, Copyright 2015 cannon.js Authors (header in the file) |
| Trystero (Nostr and BitTorrent strategies) | `vendor/trystero-*.min.js` | MIT, Copyright 2021 Dan Motzenbecker (`vendor/TRYSTERO-LICENSE`) |
| Capacitor 8 and plugins (App, Haptics, SplashScreen, StatusBar) | npm, native builds only | MIT |
| claw-core (minigames, audio, shared engine) | `src/claw-core` submodule | CLAW Engineering, own work |

## Fonts

| Font | Where | Licence |
|---|---|---|
| Nunito | `assets/fonts/` | SIL Open Font License 1.1 (`assets/fonts/OFL-Nunito.txt`) |
| Bebas Neue | `assets/fonts/` | SIL Open Font License 1.1 (`assets/fonts/OFL-BebasNeue.txt`) |

## Art, sound and models

- Every sound is synthesised at run time (`src/claw-core/engine/AudioManager.js`); there are no audio files.
- Characters, boards and props are built in code from three.js shapes; there are no model files.
- The minigame clips on the intro card (`assets/clips/`) are recordings of the game itself, bots playing claw-core's minigames, captured by the CLAWGames arcade's `scripts/capture-clips.js`. Own work.
- The app icon and splash (`resources/icon.png`, `resources/splash.png`) are rendered from `resources/art.html` by `npm run art`.

## AI assistance

Much of the code and the procedural art was written with an AI coding assistant. No image, sound or model files from an AI generator are included; the minigame clips are screen recordings of the game.
