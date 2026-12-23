# Map contract

Every board is three things keyed by one id: a **module** in `maps/<id>.js`
(the board itself), a **card** in `MapRegistry.js` (the map-select screen), and
a **palette** per zone in `GameConfig.js` `DISTRICT_BIOMES` (read through
`ThemeTokens.js`). `npm run check` runs `scripts/check-maps.mjs`, which holds
every board to this page.

## Adding a board

1. Copy the blueprint below into `src/config/maps/<id>.js`, wrapped in
   `defineMap()` from `MapDefaults.js`, which fills every field you leave out.
2. Add it to `MAPS` in `maps/index.js`.
3. Add a card with `registryEntry()` in `MapRegistry.js`.
4. Add one `DISTRICT_BIOMES` entry per zone (copy a City district; the token
   names are in `ThemeTokens.js`).
5. `npm run check`. It names every missing piece. The board is playable at
   this point with generic dressing; bespoke 3D comes after (see `layout.scene`).

```js
import { defineMap } from '../MapDefaults.js';
export default defineMap({
    id: 'my_board',
    topology: 'graph',           // 'graph' (forks, laps) | 'linear' (numbered run to a finish)
    winCondition: 'rounds',      // 'rounds' (most coins after N rounds) | 'finish'
    start: 'loop_0',
    graph: G,                    // { nodeId: { id, type, district, next: [...], isJunction?, isHQ?, shopDistrict? } }
    pools: POOLS,                // { zoneKey: [spaceType, ...] }, one entry per `type: null` node in that zone
    hub: 'loop',                 // the road you keep coming back to
    regionKeys: ['north', 'south'],   // derived from the graph if left out
    regionNames: { north: 'North Shore', south: 'South Docks', loop: 'the Loop' },
    branches: { fk_a: [{ nodeId: 'loop_1', label: 'Loop', short: 'LOOP', desc: '...', icon: '🛣️', district: 'loop', spaces: 5 }, ...] },
    features: { bounties: true, duels: true, buddies: false, gate: false, hqBonus: true },
    gateNode: null, gateThreshold: null,   // set both when features.gate is on
    bountyTags: null,            // optional; derived from features (see below)
    layout: { kind: 'points', points: { loop_0: [x, z], ... } },   // no `scene`: generic dressing
});
```

## Fields

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Unique key. Same in `MAPS`, the registry and `state.selectedMap`. Never rename a shipped one: saves store it. |
| `kind` / `topology` | yes | `'graph'` or `'linear'`. Consumers ask `ActiveMap.isGraph()` / `isLinear()`. |
| `winCondition` | no | `'rounds'` or `'finish'`. Sets `features.roundLimit`. |
| `archived` (registry) | no | `true` hides the card; the module stays so saves resume and probes load it. |
| `lengthPicker` (registry) | no | Which chip row picks the match length: `'city-length-select'` (6 / 12 / 20 rounds) or `'hbd-length-select'` (50 / 75 / 100 blocks). |
| `start` | yes | Graph: a node id. Linear: `0`. |
| `graph` | graph | Every node lists `next`. A fork (`isJunction: true`) has 2+ ways and nobody stands on it. |
| `junctions` | no | Set of fork ids; derived from the graph. |
| `branches` | no | Button copy for each fork. Every `nodeId` must be one of that fork's `next`. |
| `ordered` | no | Node ids in road order, for the overview and tour. |
| `pools` | graph | Space types dealt onto the `type: null` nodes of each zone, shuffled per match. Sizes must match (check-maps). |
| `hub` | graph | Zone key of the main road. |
| `regionKeys`, `regionNames` | no | The zones a lap goes through, and their display names. |
| zones / `hq` | — | A node with `isHQ: true` is its zone's HQ. With `features.hqBonus` every region needs one. |
| `landmarks` | landmarks | With `features.landmarks`: `{ claim, passToll, landToll, takeover, botKeep, rent, nodes: { <nodeId>: { name, icon, isle } } }`. Every listed node is a `'landmark'` space (check-maps). Rules: `src/core/Landmarks.js`. |
| `shopProfile` | — | A shop node's `shopDistrict` (or its zone) picks a rack in `DISTRICT_SHOPS`: an item list, or `null`/absent for the full rack. |
| `gate` | gate | `features.gate`, `gateNode` (a `'gate'` space; linear boards compute it) and `gateThreshold`, rolled on `GATE_NUM_DICE` dice. Copy never types the number: bounty hints say `{gate}` and the Gate screen reads the map. |
| `bountyTags` | no | What the board offers the bounty deck. A card with `needs: ['duel']` deals only where the tags include `'duel'`. Left out, tags come from features: `coins shop minigame item` always, plus `duel` `buddy` `gate` `hq` `circuit` `stars`, and `region:<key>` per region. A card with `maps: [...]` is pinned to those boards. |
| `layout` | yes | How nodes are placed: `'city_arcs'`, `'clover'`, `'points'` (explicit x/z per node), or `'hbd_curve'` for linear. |
| `layout.scene` | no | **The renderer hook.** Names a scene module the renderer runs for this board (Tidal Isles: `'isles'` → `src/engine/IslesScene.js`, with `build`/`update`). Without one the board gets the generic dressing in `MapDefaults.GENERIC_SCENE`: the standard tiles and paths, the zone palettes, civic props. |
| `features` | yes | Flags read through `ActiveMap.has()`. Every key is listed with its default in `MapDefaults.FEATURE_DEFAULTS`; an unknown key fails the check. |
| `score(p)` | yes | `{ value, tiebreak: [...] }` for the win screen. |
| `stars`, `tide`, `landmarks`, ... | no | A board's own rule block, read through one `ActiveMap` accessor (`stars()`, `tide()`, `landmarks()`). Rules never import a map file. |

## Zone palettes (theme tokens)

Each zone key a player can stand in (`regionKeys`, `hub`, and every node's
`district`) needs a `DISTRICT_BIOMES` entry. `ThemeTokens.theme(key)` turns it
into:

`ground road accent uiPrimary uiMuted fog skyTop skyBottom ambientLight sunLight bounceLight moteColor timeOfDay`

and the game puts them on `<html>` as `--theme-ground`, `--theme-sky-top`, ...
when the zone changes. New CSS uses `var(--theme-accent)` rather than a
literal colour.

## What check-maps proves

Unique ids and a module per card; topology and flags; every `next` exists;
forks have 2+ ways and their buttons point at real ways out; every space is
reachable from the start, and on a round-count board leads back round; the
Gate can be rolled and sits on a gate space (or before the finish); at least
one shop and only real items on a rack; an HQ per region with `hqBonus`; a
`'landmark'` space for every node `landmarks.nodes` lists; pools
sized to their slots; a palette per zone; at least `CONTRACT_COUNT x 2` valid
bounties, none naming a region or HQ the board lacks, and no hint with an
unreplaced `{token}`.

`qa/mapcheck.mjs` breaks a copy of City Circuit thirteen ways and fails if any
one of them gets through.
