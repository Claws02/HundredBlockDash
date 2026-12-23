# Tidal Isles — the fourth board

**Date:** 2026-12-21
**Asked for (Caleb, Dec 21):** a new map "more like City Circuit than Hundred
Block Dash", with different ways to travel, round-based, very different from
City Circuit but simple to understand, graphics that look amazing at a small
file size, and a map that feels alive and plays well over and over.
**Picked:** Tidal Isles, from three ideas (Tidal Isles, Clockwork Carnival,
Seasons Valley).

---

## 1. The one-sentence rule

> Four islands round a lagoon. **Every round the tide turns**: at low tide the
> sandbars rise out of the lagoon and you can walk out to the lighthouse; at high
> tide they flood and the only way round is the island road.

Everything else is City Circuit's game (coins are the score, bounties, buddies,
duels, minigames, shops, a round limit). A player who knows City needs to learn
one thing: look at the tide.

## 2. Why it plays differently from City Circuit

| | City Circuit | Tidal Isles |
|---|---|---|
| Shape | a ring road with four districts bowing off it: every fork is "ring or district", a parallel route to the same place | a ring of islands with **four sandbars into the middle**: every fork is "stay on the island road or wade out to the lighthouse" |
| The middle | a fountain you never stand on | **Lantern Rock**, the board's heart: the lighthouse bonus, and the boat that drops you at **any** island |
| Board over time | the same every round | **changes every round**: the tide opens and closes the sandbars, a treasure chest washes up on a new sandbar each low tide |
| What a fork asks | "which road is richer?" | "is the tide out, and where do I want the boat to take me?" |
| Clock | rounds only | rounds **and** the sun: the match runs from sunrise to a starry final round, so you can see how far through it is |

The earlier third-map brief (`docs/THIRD_MAP_DESIGN.md` §8 C) rejected an
archipelago of one-way ferries because a closed route can strand a player.
Tidal Isles keeps nobody stuck: the island road never closes, the boat from
Lantern Rock always runs, and **when the tide comes in, anyone out on a
sandbar is washed back to the island space before its fork** (Caleb, Dec 21:
otherwise the rising water doesn't matter). Lantern Rock itself stays dry.

## 3. The board

```
                 Smoke Peak (NW)              Palm Cove (NE)
                       ╲   bridge (3)   ╱
                        ╲ ─ ─ ─ ─ ─ ─ ─╱
              bridge     ╲  sandbar  ╱     bridge
               (3)        ╲   (3)   ╱       (3)
                           ⛯ LANTERN ROCK
                          ╱   boat   ╲
                         ╱  to any    ╲
             Shipwreck  ╱   island     ╲  Coral Reef (SE)
              Bay (SW)     bridge (3)
```

- **The island road** (the hub, `coast`): 36 spaces, clockwise. Each island
  carries 6 spaces; between islands a rope bridge or boardwalk carries 3.
- **Four forks**, one on each island at its point nearest the lagoon. Each
  offers: *stay on the island road* (1 space on) or *the sandbar* (3 spaces of
  sand, then Lantern Rock).
- **Lantern Rock** (1 space): the lighthouse. Landing or passing it pays the
  lighthouse bonus. From it, a fork with **four boat rides**: one to the dock on
  each island (the space just past that island's fork). Choosing the boat is one
  step, whatever the distance, so the rock is a real shortcut: up to 18 spaces of
  island road for 5 steps.
- **49 spaces you can stand on** (36 + 12 + 1), plus 5 forks nobody stands on.
  City has 60. Smaller is deliberate: the board should fit on one phone screen
  from the map view, and a lap should feel quick.

Distances (island road only): one island to the next, 9 spaces; a full lap, 36.
Fork to the opposite island by the lagoon: 3 + 1 + 1 = 5 steps.

### Regions

| key | name | where | feel |
|---|---|---|---|
| `coast` | the Island Road | bridges and the ring | steady coins, the road everyone shares |
| `palm` | Palm Cove | NE | sunny beach, the beach-hut shop, coins |
| `reef` | Coral Reef | SE | colourful, mystery and magnets |
| `wreck` | Shipwreck Bay | SW | pirates: duels and traps |
| `peak` | Smoke Peak | NW | a small volcano: the richest island, and the reds |
| `lagoon` | the Sandbars | the four sandbars and Lantern Rock | shells (big coins) and the treasure chest |

Each island has a **landmark** on its fifth space (Beach Hut, Reef Arch, The
Wreck, Volcano). They replace the Harbours / District HQs, which didn't fit a
beach map. Rules (numbers in `LANDMARKS`, `tidal_isles.js`; Caleb, Dec 23):

- **Buy:** passing or landing on an unowned landmark offers it for 10. Buy it
  and your flag goes up.
- **Toll or buyout:** passing a rival's, pay them 3 (landing: 6), or buy them
  out for MORE than they paid, at a price you pick on the card (− / +, from one
  over their price up to every coin you hold). They get the whole price.
- **Bots** buy an unowned one, or bid up to 3 over a rival's price, when they'd
  keep 5+ coins; otherwise they pay the toll.
- **Rent:** at the end of each round every owner gets 2 per landmark.
- Every purchase and toll holds the token on the space with a callout (3.4 s,
  `PASS_LANDMARK`). Bots value landmarks at forks.
- The HQ and circuit bounties drop out automatically (hqBonus/circuitBonus off).

## 4. The tide

- **Round 1 is low tide (Caleb, Dec 23: start at low tide).** The tide then alternates every round: low, high,
  low, high. It is a timetable, not a dice roll, so a player can plan ("the
  sandbars open next round, I'll be at Palm Cove's fork").
- **The HUD shows it** as a chip under the round counter: `🌊 HIGH TIDE · low
  next round`.
- **The turn of the tide is a set piece** at the start of the round: the water
  rises or falls, the sandbar tiles sink under or rise out of it, foam runs along
  the new shoreline, and a banner says what changed. Reduce Motion cuts to the
  new level.
- **At a fork, a flooded sandbar is shown, not hidden**: its arrow reads
  `FLOODED · open next round` and can't be chosen. The bot never picks it.
- **The treasure chest:** each low tide, a chest washes up on one sandbar space
  (a different one each time, never under a token). The first player to land
  on it takes 10 coins. The next high tide washes an unclaimed chest away.
- **Lantern Rock** pays 10 coins for landing on it or passing it.

## 5. The look, and how it stays small

The current maps are built entirely in code (no model, texture or sound files),
and so is this one. The water, the sky and the life are where the effort goes,
because they are what makes a map feel alive and they are cheap on the GPU.

| What | How | Cost |
|---|---|---|
| The lagoon | one plane with a small custom shader: gentle waves in the vertex shader, colour by depth (turquoise shallows over the sand, deep blue outside the reef), a foam line where water meets land, moving sparkle | one draw call, no texture |
| The tide | the water plane's height animates between two levels; sandbar ground and tiles sit between them, so they really go under | a number |
| Islands | low-poly mounds with vertex colours (sand, grass, rock), one merged mesh per island | ~4 draw calls |
| Palms, rocks, shells, coral | `InstancedMesh`, each a few dozen triangles, swaying in the vertex shader | one draw call per kind |
| Life | gulls circling (instanced), a sailing boat on a lap of the outer sea, fish jumping, crabs on the sandbars at low tide, smoke from Smoke Peak, the lighthouse beam at dusk and night | pooled, no per-frame allocation |
| The day | the sun crosses the sky over the match: sunrise in round 1, gold light in the middle rounds, sunset, and the final round at night under stars with lanterns lit | colour and light values only |
| Battery saver / Reduce Motion | the water holds still, the life stops, the sky stays at midday | — |

Target: under 60 KB of new code, no new files in `assets/`.

## 6. Build plan

1. `src/config/maps/tidal_isles.js`: graph, regions, pools, branches (sandbar
   options marked `tidal`, boat options marked `ride: 'boat'`), positions as a
   `points` layout, bot bias, features.
2. `src/core/Tide.js`: the tide state, the timetable, closed-branch checks, the
   treasure chest; saved with the match.
3. GameController and Bot: a flooded option can't be chosen; the boat ride; the
   tide turning at the round start; the lighthouse bonus.
4. `src/engine/IslesScene.js`: the water, islands, life and day, built when the
   board is Tidal Isles; Renderer hands over to it.
5. HUD tide chip, junction labels, the map tour's captions.
6. `qa/isles.js`: the graph, the tide timetable, flooded forks refused, the
   boat ride, a full bot match on the board, pictures.

## 7. Open, decided by default

- **Score:** coins, as on City (Caleb can ask for another goal).
- **No Gate** on this board: the tide is its one special rule.
- **Match length:** 6 / 12 / 20 rounds, City's chips.
