// ============================================================
// SCENE TIMING — how long each beat of a turn is allowed to hold the screen.
//
// A turn is a short scene with a fixed shape:
//
//   PRE_ROLL → dice fly → dice read → token hops → token lands → result card
//            → board breathes → (minigame | shop | next player)
//
// Every value below is a FLOOR in milliseconds: the minimum time that beat owns
// the screen before the next one is allowed to start. They are floors, not
// fixed waits — if the animation or the player takes longer, the beat lasts
// longer. Nothing here delays a player's own input; the floors govern how fast
// the *game* is allowed to move on.
//
// These were previously ~30 anonymous setTimeout literals scattered through
// GameController, with no rule that two beats couldn't overlap. The result was
// that tapping CONTINUE on "+8 coins" handed the screen to the minigame
// selector 300 ms later, so the payoff was never actually read.
//
// Tuned against measurements from `qa/scenes.js`. Re-run it after changing
// anything here.
//
// 2026-12-21 pacing pass: Caleb found the game "very rushed". The beats that
// carry something a player has to READ (bot result cards, the whose-turn
// banner, round banners, bot duel cards, the minigame hand-off, bot thinking
// before a roll and at a fork) went up by roughly a third to a half; nothing
// that shows information is now under ~2.5 s. Dice, hops and walking are
// unchanged. qa/pacing.js checks the holds.
// ============================================================

export const SCENE = {
    // ── Rolling ──────────────────────────────────────────────────────────────
    // Beat between committing to the roll and the dice leaving the hand. Short:
    // the player just acted and wants to see a reaction.
    ROLL_LAUNCH:     220,
    // The dice have settled and the number is legible. Holding here is what
    // makes the roll feel like a result rather than a loading step. 850 ms was
    // not enough to read a number and register it before the token set off;
    // a second and a half is.
    DICE_READ:      1500,

    // ── Moving ───────────────────────────────────────────────────────────────
    // Between the token arriving and the result card appearing. Long enough to
    // register *where* you landed before being told what it means.
    LAND_SETTLE:     420,
    // Pass-through shop prompt gets its own beat so it doesn't collide with the
    // hop that triggered it.
    PASSTHROUGH:     320,
    // A route has been chosen at a fork. The camera turns to face the chosen
    // road and eases down from the junction's overhead shot BEFORE the token
    // starts walking it. Without this the player set off down a road the camera
    // had not reached yet, and landed before the view caught up.
    JUNCTION_COMMIT: 620,
    // The token has arrived and the camera is on it. This is the window in which
    // you see WHERE you are, before anything is done to you.
    LAND_ARRIVE:     500,
    // Something happens to a token MID-WALK (an HQ or Harbour paying out as it
    // is passed, Lantern Rock, a bot buying at a shop it walks past, a buddy
    // taken in passing, a Star the bond cannot cover): the token STOPS on that
    // space, the camera stays on it, and the moment plays with its amount on
    // screen for this long before the walk goes on (src/core/PassHold.js).
    // Caleb, Dec 21: "Any action that happens during a move needs to have the
    // character stay at that action until it is done ... it should all flow
    // together." The payout used to toast and the walk carried straight on, and
    // the HQ's crane shot stayed behind while the token walked out of it. A
    // human can tap through it once it has been up 0.6 s.
    PASS_ACTION:    2000,
    // A landmark bought, bought out or paid on the way past: longer than a plain
    // payout, because it says who paid whom and what the flag now is (Caleb,
    // Dec 23: "When I landed on a landmark, I couldn't really read it fast enough").
    PASS_LANDMARK:  3400,
    // After anything that took the camera off the walking token mid-move (the
    // HQ crane, the Star's comet, a minigame, the tide dragging another player)
    // the camera eases back onto the token for this long before its next step,
    // so the walk never sets off from a shot that is still travelling.
    PASS_RESUME:     700,

    // ── The payoff ───────────────────────────────────────────────────────────
    // THE important one. The result card must own the screen for this long
    // before anything else may start — including the minigame hand-off. On a
    // human turn the card also waits for a tap; this floor is what protects the
    // bot's turns and stops the next scene starting underneath.
    LAND_RESULT:    3000,
    // A plain coin or fine space: no card, the amount over the token while the
    // coins burst and the HUD counts (GameController, QUICK_LANDINGS). The
    // player whose token it is can tap on after 0.6 s.
    LAND_QUICK:     1700,
    // A bot turn has no tap to wait for, so this is the whole readable window.
    // Deliberately equal to LAND_RESULT: you should be able to read what your
    // opponent got just as easily as what you got.
    BOT_RESULT:     4000,
    // Boost re-rolls chain into another roll, so they get a touch more air.
    BOOST_RESULT:   4400,

    // ── Between scenes ───────────────────────────────────────────────────────
    // The board on its own after a result closes. Without this the screen never
    // rests and the whole match reads as one continuous smear.
    POST_RESULT:     850,
    // Beat before the minigame takes over the screen. This is the gap the
    // original flow did not have at all.
    PRE_MINIGAME:   1600,
    // Beat after a minigame result modal closes, before play resumes.
    POST_MINIGAME:  1000,
    // Handing the turn over — long enough to notice the HUD change hands.
    TURN_HANDOFF:    850,

    // ── Opening ──────────────────────────────────────────────────────────────
    // The establishing shot. It is the only chance to see the whole board, so
    // it is paced to be read, not skipped past — the previous 5.5 s / 4.5 s
    // sweeps moved faster than you can take a board in.
    FLYOVER_HBD:    11000,
    FLYOVER_CITY:    9000,

    // ── Set pieces ───────────────────────────────────────────────────────────
    REALM_BANNER:   3000,   // realm-entry cinematic
    GATE_RESULT:    2200,   // gate roll succeeded/failed, before the modal
    GATE_RESUME:    2000,   // gate opened, before banked movement resumes
    SHOP_OPEN:       400,   // landing resolves, then the shop slides in
    DUEL_OPEN:       450,
    // A duel between two bots is not played, it is told (ui/BotDuelCard.js):
    // who picked whom, then who won. About three seconds for the pair.
    BOT_DUEL_FACE:  2500,
    BOT_DUEL_RESULT: 2700,
    WIN_SCREEN:     3400,   // final result modal before the win screen

    // ── UI element lifetimes ─────────────────────────────────────────────────
    SPACE_CARD:     4300,   // the on-board "what this space does" card
    TOAST:          3100,
    // Whose-turn banner. Long enough to read across a table, short enough that
    // it is gone before anyone reaches for the roll button.
    TURN_BANNER:    2600,
    // The last round announces itself for a full three seconds. It is the
    // one moment in a match where the remaining plan changes — nothing left
    // to bank, nothing left to walk to — so it is worth the whole beat.
    FINAL_ROUND:    3800,
    // Tidal Isles: the tide turning at a round's start. The water moves for
    // about two seconds; the banner reads in that time.
    TIDE_TURN:      3600,
    // A new buddy on the board: the camera holds on them under a banner that
    // names them and where they are (Fx 'buddyAppear'), before the buddy report
    // card comes up. The camera takes 1.3 s to get there, so this leaves about
    // two seconds of a still shot to read it in.
    BUDDY_ARRIVAL:  3400,
};

// Bot "thinking" pauses. Separate from the beat floors because these are about
// making the opponent feel like it is deciding, not about readability.
export const BOT_THINK = {
    PRE_ROLL:       1800,
    BRANCH:         1100,
    GATE_ROLL:      1800,
    GATE_CLOSE:     2800,
    SHOP:           1500,
};

// A scene may be skipped to this fraction of its floor when the player has
// already acknowledged it (tapped CONTINUE). Keeps an eager tapper moving
// without letting two scenes render at once.
export const ACK_SKIP = 0.34;
