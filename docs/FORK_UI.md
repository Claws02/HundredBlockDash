# Fork UI — choosing a road (Dec 21, 2026)

Caleb, over a phone shot of a Tidal Isles fork (a 2x2 grid of road cards, four
floating road labels, a buddy chip across the middle, the tide chip, big
translucent arrows and chevron trails): *"This UI is just egregious, very
difficult for anybody playing to look and say 'yes I'd like to go that way'.
Players should be able to see exactly where they'd land by highlighting the
spot they'd land on. Players screens should also be pretty free from pop ups
as much as possible, take a look at what others have done and take inspiration
to make the UI a lot more clean."*

## What others do (research, Dec 21)

Labels: **[source]** = said by the cited page; **[recall]** = how the game
plays, from general knowledge of it, not from a cited page (no page found that
describes it); **[inference]** = my reading.

1. **Board-party games put the choice on the board, not in a menu.** [recall]
   Mario Party (Superstars, Jamboree) stops the character at a junction with an
   arrow on the ground per road around the character, pointing down each road;
   the player tilts toward one and presses to go, and the dice counter over the
   character's head shows the spaces left. Boards even make junction arrows a
   theme ("Arrowheads" on Mario Party 3's board) — MarioWiki, *Arrowhead*,
   https://mariowiki.com/Arrowhead [source for the arrow theme only].
2. **Select, then confirm.** [recall] In Mario Party the stick only points;
   a button press commits. A touch screen has no hover, so the equivalent is a
   first tap that previews and a deliberate second action that commits.
   [inference]
3. **Standing notices sit at an edge, in order, and leave when done.** [source]
   Jamboree's on-board notices stack in a list and "it all moves to the left"
   when an action finishes — Mario Party Legacy, *Jamboree deep dive: board
   changes, passing events and more*,
   https://mariopartylegacy.com/2024/08/jamboree-deep-dive-board-changes-passing-events-and-more/
4. **Cut the HUD until it hurts.** [source] Rank every HUD element by
   importance, cut low-priority items until removing more measurably affects
   play, make detail opt-in, group elements of similar importance, keep related
   information together — *7 obvious beginner mistakes with your game's HUD*,
   Design Bootcamp (Medium),
   https://medium.com/design-bootcamp/7-obvious-beginner-mistakes-with-your-games-hud-from-a-ui-ux-art-director-d852e255184a
5. **UI never in the way of the game; no clutter, no heavy animation on
   everything; edges and corners are easier to reach.** [source] Unity, *Mobile
   UI design best practices, part 1*,
   https://blog.unity.com/en/games/mobile-ui-design-best-practices-part-1
6. **On mobile the thumbs cover the screen, so the HUD has little room.**
   [source] same Design Bootcamp article (mistake 7).
7. **Touch targets at least 48 dp (about 9 mm).** [source] Google, Android
   Accessibility Help, *Touch target size*,
   https://support.google.com/accessibility/android/answer/7101858
8. Not found: a page describing Pummel Party's, Monopoly GO's, Rento
   Fortune's or Dokapon's path choice (the Pummel Party guide site refused the
   fetch). Fortune Street's MarioWiki page only says a direction is chosen at
   the bank (https://www.mariowiki.com/Fortune_Street). Nothing here relies on
   those games.

## The design (what shipped)

- **One round arrow per road on the board**, just past the fork, in the road's
  colour, white-rimmed, 60 px (≥ 48 px). Its chevrons are the road's pattern
  mark (› ›› ›››, the same count painted on the road's trail), turned down the
  road — colour *and* count, so the roads read without colour. No grid of
  cards. (`src/ui/ForkChoice.js`)
- **Where you land is lit on the board**: a glowing disc filling the tile, a
  bright ring and a soft column of light in the road's colour, plus one small
  chip over it saying what the space does ("›› 💰 +8", a mystery space's icon and "free item",
  "›› 🔀 2 more" when another fork comes first). The opening shot frames the
  fork and every landing. (`src/engine/JunctionTrails.js`,
  `src/ui/JunctionGuide.js`)
- **A light trail** (thin band, small chevrons) leads from the fork to the lit
  landing; the landing is the headline, not the trail.
- **One line at the bottom**: a map icon, "Pick a road · 4 spaces left"; once a
  road is picked it names the landing ("›› 💰 Big Coin +8 · passes ⭐") and a
  GO button appears in the road's colour.
- **Preview, then GO.** The first tap on an arrow, or on a lit landing, picks
  that road: the camera eases to frame its path and landing, the other arrows,
  trails and chips dim. **GO** takes it; so does a second tap on the same arrow
  once 0.45 s have passed. A single tap never commits.
  *Why both:* GO is the clear, thumb-zone confirm that also says what you are
  confirming (finding 2, 5); the second tap is the fast path for players who
  think "point, then press" (finding 1); the 0.45 s guard stops a jittery double
  tap from committing.
- **Shut roads stay visible but closed**: a flooded sandbar's arrow is grey and
  dashed with a 🌊 badge, has no lit landing and no chip, and tapping it says
  "Flooded · this sandbar opens next round" in the line (no toast).
- **The map view** (map icon) keeps the lit landings and their chips; its sheet
  shows one slim chip per road (mark + landing), the drag hint is hidden, and a
  road looked at on the map comes back previewed (never taken).
- **Removed**: the 2x2 road cards, the floating road-name label boxes, the 3D
  translucent arrow shapes on the board, "SCOUT THE MAP" as a text button.

## Declutter (during a choice and in general)

- **During a choice only the choice shows**: the status row (Star, tide, buddy,
  board event, bounties), the toasts, the shield marker, the opponent ticker
  and the board-event banner are hidden while a road is being chosen (the round
  pill and the action buttons already were). The top player HUD (whose turn,
  coins) stays.
- **In general, one status row instead of a stack**: the Star line, the tide
  chip, the buddy chip, the board-event pill and the bounty chip now sit in one
  wrapping row of small chips under the round pill, instead of three or four
  centred lines stacked down into the board. (`#status-row`, `css/forks.css`)
- **The buddy chip is one short line** ("🧑‍💼 Investor · 18 away"); the full
  sentence with where it is is its label and tooltip.
- Toasts already sit at the top edge (`Toasts.js`); they now also keep clear of
  the status row.

## Follow-ups

- A phone check by Caleb on a real fork (City, Tidal Isles boat fork).
- If the second-tap commit ever surprises a tester, drop it and keep GO only.
