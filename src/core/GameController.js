import { state, resetPlayers, setPlayerCount, playerCount } from './GameState.js';
import * as Targeting from './Targeting.js';
import * as Commands from './Commands.js';
import * as Scenes from '../ui/Scenes.js';
import {
    GATE_NUM_DICE, FINE_AMOUNT, BIG_FINE_AMOUNT, TRAP_AMOUNT, DUEL_STAKE,
    MAX_INV, MAX_ALLIES, ALLY_TURNS, BANKER_PER, ALLY_SPAWN_DELAY_TURNS, BUDDY_MAP_ROUNDS,
    BUDDY_NEAR_STEPS, BUDDY_MAX_STEPS,
    turnsPerRound, ITEMS, SPACE_META, SPACE_DESCS,
    DISTRICT_HQ_FIRST_BONUS, DISTRICT_HQ_REVISIT_BONUS,
    FULL_CIRCUIT_BONUSES,
    ALLIES, BA_DISCOUNT, GRAND_MALL_DISCOUNT,
    ALL_CHAR_TYPES, playableChar, HQ_META, CHAR_ICONS, CHAR_NAMES, DISTRICT_BIOMES,
    CITY_LENGTHS, CITY_DEFAULT_ROUNDS, HBD_LENGTHS,
    PLAYER_SLOTS, MIN_PLAYERS, MAX_PLAYERS, botName,
    buildHbdConfig, setHbdRealmCount, HBD_DEFAULT_CONFIG, HBD_FINISH_BONUS,
    hbdSpaceLabel, hbdShopKey, getRealmForSpace,
} from '../config/GameConfig.js';
import { MAP_REGISTRY } from '../config/MapRegistry.js';
import * as Bot from './Bot.js';
import { initCityBoard, generateBoard } from './BoardSetup.js';
import * as Stars from './Stars.js';
import * as Tide from './Tide.js';
import * as Landmarks from './Landmarks.js';
import { calculateWinner } from './WinScreen.js';
import * as Biz from '../ui/Biz.js';
import { initContracts, checkContract as _checkContract } from './Contracts.js';
import { earnCoins, loseCoins } from './Economy.js';
import * as Storage from './Storage.js';
import * as Director from './Director.js';
import * as Rounds from './Rounds.js';
import { SCENE, BOT_THINK } from '../config/SceneTiming.js';
import { sfx, haptic, setMusicMood } from '../claw-core/engine/AudioManager.js';
import * as Renderer from '../engine/Renderer.js';
import * as SetPieces from '../engine/SetPieces.js';
import * as Settings from './Settings.js';
import * as Fx from '../engine/Fx.js';
import * as PassHold from './PassHold.js';
import * as MapTour from '../engine/MapTour.js';
import * as Physics from '../engine/Physics.js';
import * as UIManager from '../ui/UIManager.js';
import * as LoadVeil from '../ui/LoadVeil.js';
import * as ModalManager from '../ui/ModalManager.js';
import * as MinigameManager from '../claw-core/minigames/MinigameManager.js';
import { trimBag as _trimMgBag } from '../config/MinigameRoster.js';
import * as MinigameLayout from '../claw-core/config/MinigameLayout.js';
import * as ActiveMap from '../config/ActiveMap.js';
import * as PauseMenu from '../ui/PauseMenu.js';
import * as MatchSave from './MatchSave.js';
import * as DoubleCoins from './DoubleCoins.js';
import * as DoubleCoinsUI from '../ui/DoubleCoinsUI.js';
import * as DiceReach from './DiceReach.js';
import * as DicePicker from '../ui/DicePicker.js';
import { setMinigameRewardScale } from '../AppHost.js';
import * as ThemeTokens from '../config/ThemeTokens.js';
import * as Awards from './Awards.js';
import * as BoardEvents from './BoardEvents.js';
import * as BoardEventsUI from '../ui/BoardEventsUI.js';
import * as HouseRules from '../config/HouseRules.js';
import * as HouseRulesUI from '../ui/HouseRulesUI.js';

// "1 coins" was on screen in every match (RELEASE_AUDIT UX-07).
const _coins = n => `${n} coin${n === 1 ? '' : 's'}`;

window.SPACE_META_REF  = SPACE_META;
window.CITY_GRAPH_REF  = ActiveMap.graph();

let _passThroughResumeHop = null;
let _branchChoiceCallback = null;
let _branchOptions = null;   // the options last offered at a fork (flooded ones marked)
// A Custom Dice pick walks a route chosen on the map: the junction choices it
// needs, in order ([{ j, to }], from DiceReach). The walk takes them from here
// instead of asking. Cleared by every ordinary roll.
let _forcedRoute = null;
// Where the Custom Dice sat in the bag, so BACK can put it back there.
let _customDiceSlot = -1;
let _allyMgCallback       = null;
let _duelMgCallback       = null;
let _pendingStepsAfterGate = 0;
// One buddy steal per move. Set by _stealBuddy(), cleared when a move starts,
// so walking past two rivals who are both holding one takes only the first.
let _buddyStolenThisMove = false;
// True when the gate challenge was raised at the START of a turn (the player was
// already parked on it) rather than mid-move. It decides whether opening the
// gate should end the turn or hand the player their roll — see closeGate().
let _gateFromTurnStart = false;
let _rollAgainActive = false;
// Forced moves (shortcut, launch, pull-back, anchor) taken since this turn
// began. A forced move lands on a space that resolves normally, and that
// space can be another forced move: on the Hundred Block board a LAUNCH ten
// spaces before a PULLED BACK bounced a token between the two forever, so
// the match never moved on. One forced move per roll; a second one shows its
// card but leaves the token where it is.
let _forcedMovesThisTurn = 0;
let _skipStory = false;   // rematch fast-path skips the HBD story intro

// ============================================================
// FLOW ENTRY POINTS
// ============================================================

export function selectMode(m) {
    state.playStyle = m;
    // Every local mode is two seats. Online sets its own count from the lobby
    // (selectPlayerCount), so it is deliberately not touched here.
    if (m !== 'online') setPlayerCount(2);
}

// How many seats this match is played with. Online lobbies call this once the
// room roster is settled; local modes never do.
export function selectPlayerCount(n) { return setPlayerCount(n); }

export function selectDifficulty(level) {
    if (['easy', 'medium', 'hard'].includes(level)) state.botDifficulty = level;
}

// Paint the real 3D piece into every card, in the colour the player about to
// choose will actually be. Nine emoji told you nothing about what you were
// picking; these are the same meshes the board will draw.
function _paintCharPortraits(playerIdx) {
    const cards = [...document.querySelectorAll('#char-select [data-char]')];
    if (!cards.length) return;
    const types = cards.map(c => c.dataset.char);
    const shots = Renderer.renderCharacterPortraits(types, state.players[playerIdx].color);
    cards.forEach(c => {
        // Names come from CHAR_NAMES so the picker, the board and the docs can
        // never drift apart the way the hardcoded markup did.
        const nameEl = c.querySelector('.char-name');
        if (nameEl && CHAR_NAMES[c.dataset.char]) nameEl.textContent = CHAR_NAMES[c.dataset.char];
        const url = shots[c.dataset.char];
        // No WebGL, or a context we could not get: the emoji stays. A picker
        // that renders nothing is worse than one that renders the old thing.
        if (!url) return;
        let img = c.querySelector('.char-shot');
        if (!img) {
            img = document.createElement('img');
            img.className = 'char-shot';
            img.alt = '';
            c.insertBefore(img, c.firstChild);
        }
        img.src = url;
        c.classList.add('has-shot');
    });
}

export function goToCharSelect() {
    if (!state.playStyle) { UIManager.toast('Please select a game mode first!', '#ef4444'); return; }
    document.getElementById('splash').style.display = 'none';
    document.getElementById('char-select').style.display = 'flex';

    // WHO IS HOLDING THE DEVICE, AND WHO IS THE COMPUTER.
    //
    // This was one line — `players[1].isBot = (playStyle === '1p')` — and that
    // line is why a solo player could never have more than one opponent. It
    // named seat 1 specifically, so the seat picker could hand the match three
    // more seats and there was nothing to put in them.
    //
    // Seat 0 is always the person who pressed the button. Everything after it
    // is a bot in 1P and a human everywhere else, and any of those human seats
    // can be handed to a bot on its own step (seatAsBot).
    state.players.forEach((p, i) => {
        p.isBot = i > 0 && state.playStyle === '1p';
        p.name  = p.isBot ? botName(i) : PLAYER_SLOTS[i].name;
    });
    state.charSelectStep = 1;
    _paintCharSelectStep(0);
}

// Dress the character screen for seat `idx`: whose turn it is to pick, in their
// colour, with everything already claimed marked as taken. Was two hard-coded
// blocks that named Player 1 and Player 2 by hand.
function _paintCharSelectStep(idx) {
    const slot = PLAYER_SLOTS[idx] || PLAYER_SLOTS[0];
    const t = document.getElementById('cs-title');
    // "PLAYER 2 OF 4". At two seats the picker was a two-step sequence everybody
    // could hold in their head; at four, a screen that only says whose turn it
    // is does not say how many are left, and handing the phone on is the one
    // thing this screen is for.
    //
    // The instruction drops to a second line rather than joining the first.
    // "PLAYER 2 OF 4: CHOOSE CHARACTER" is three wrapped lines of 32px type on
    // a 390px phone, which pushed the buttons under it off the bottom.
    const total = playerCount();
    const who   = total > 2 ? `${slot.name.toUpperCase()} OF ${total}` : slot.name.toUpperCase();
    t.innerHTML = `${who}<span class="cs-sub">CHOOSE CHARACTER</span>`;
    t.style.color  = slot.hex;

    // Any seat but the first can be given to the computer. In 1P they already
    // are, so those steps never come up and the button would be offering
    // something that has happened.
    const botBtn = document.getElementById('btn-seat-bot');
    if (botBtn) {
        const offer = idx > 0 && state.playStyle !== '1p' && state.playStyle !== 'online';
        botBtn.style.display = offer ? '' : 'none';
        botBtn.textContent = `🤖 LET A BOT PLAY ${slot.name.toUpperCase()}`;
    }
    _paintCharPortraits(idx);
    // Tabletop: the phone lies flat between two people facing each other, so
    // Player 2's pick is turned a half turn to face them, as their board turns do.
    document.getElementById('char-select').classList.toggle('cs-flipped', state.playStyle === 'tabletop' && idx === 1);
    const taken = new Set(state.charSelections.slice(0, idx));
    document.querySelectorAll('#char-select [data-char]').forEach(c => {
        c.classList.toggle('taken', taken.has(c.dataset.char));
    });
}

// First character not already spoken for, so seat N never opens on a taken pick.
function _firstFreeChar(taken) {
    return ALL_CHAR_TYPES.find(t => !taken.includes(t)) || ALL_CHAR_TYPES[0];
}

export function selectChar(type) {
    state.charSelections[state.charSelectStep - 1] = type;
}

export function confirmCharSelect() {
    const idx = state.charSelectStep - 1;
    state.players[idx].charType = state.charSelections[idx];
    _advanceCharSelect(idx);
}

/**
 * Hand this seat to the computer and move on.
 *
 * The seat picker says how many are PLAYING; this says how many of them are
 * people. Without it the only mixed table available was one human and one bot,
 * because 1P meant "two seats, the second is the bot" rather than "one human".
 * Three friends and a bot to round out the table is a real thing to want.
 */
export function seatAsBot() {
    const idx = state.charSelectStep - 1;
    // Seat 0 is whoever pressed the button. A match with nobody in it is the
    // arcade, not a match.
    if (idx <= 0 || idx >= playerCount()) return false;
    const p = state.players[idx];
    p.isBot = true;
    p.name  = botName(idx);
    p.charType = _firstFreeChar(state.charSelections.slice(0, idx));
    state.charSelections[idx] = p.charType;
    _advanceCharSelect(idx);
    return true;
}

// Walk to the next seat that needs a person, choosing for every bot on the way.
// Extracted so CONFIRM and "let a bot play it" cannot drift apart — they are the
// same step with a different answer.
function _advanceCharSelect(idx) {
    let next = idx + 1;
    while (next < playerCount() && state.players[next].isBot) {
        const types = ALL_CHAR_TYPES.filter(t => !state.charSelections.includes(t));
        state.players[next].charType = types[Math.floor(Math.random() * types.length)] || 'slime';
        state.charSelections[next] = state.players[next].charType;
        next++;
    }
    if (next >= playerCount()) { goToMapSelect(); return; }

    state.charSelectStep = next + 1;
    state.charSelections[next] = _firstFreeChar(state.charSelections.slice(0, next));
    _paintCharSelectStep(next);
    // The card for the pre-selected character has to light up too, or the
    // CONFIRM button commits a choice nothing on screen is showing.
    document.querySelectorAll('#char-select [data-char]').forEach(c => {
        c.classList.toggle('sel', c.dataset.char === state.charSelections[next]);
    });
}

// ============================================================
// MAP SELECT
// ============================================================

export function goToMapSelect() {
    document.getElementById('char-select').style.display = 'none';
    document.getElementById('char-select').classList.remove('cs-flipped');
    document.getElementById('map-select').style.display  = 'flex';
    _populateMapSelectScreen();
}

function _populateMapSelectScreen() {
    const grid = document.getElementById('map-select-grid');
    if (!grid) return;
    grid.innerHTML = '';
    MAP_REGISTRY.filter(m => !m.archived).forEach(map => {
        const card = document.createElement('div');
        card.className = `map-card bfont${!map.available ? ' map-card-locked' : ''}`;
        card.dataset.mapId = map.id;
        if (!map.available) card.setAttribute('aria-disabled', 'true');
        card.style.setProperty('--map-color', map.color || '#60a5fa');
        card.innerHTML =
            `<span class="map-card-icon">${map.icon}</span>` +
            `<span class="map-card-name">${map.name}</span>` +
            `<span class="map-card-desc">${map.desc}</span>` +
            (!map.available ? '<span class="map-card-soon">COMING SOON</span>' : '');
        if (map.available) {
            card.addEventListener('click', () => selectMap(map.id));
        }
        grid.appendChild(card);
    });

    // Pre-select first available map
    const first = MAP_REGISTRY.find(m => m.available && !m.archived);
    if (first) selectMap(first.id);
}

export function selectMap(mapId) {
    state.selectedMap = mapId;
    // Update card selection
    document.querySelectorAll('.map-card').forEach(c => c.classList.toggle('sel', c.dataset.mapId === mapId));

    // Update preview panel
    const map = MAP_REGISTRY.find(m => m.id === mapId);
    if (!map) return;
    const preview = document.getElementById('map-preview-panel');
    if (preview) {
        preview.innerHTML =
            `<div class="map-preview-icon">${map.icon}</div>` +
            `<div class="map-preview-name bfont">${map.name}</div>` +
            `<div class="map-preview-desc">${map.longDesc}</div>` +
            `<div class="map-preview-tags">${map.tags.map(t => `<span class="map-tag">${t}</span>`).join('')}</div>`;
    }

    const confirmBtn = document.getElementById('btn-map-confirm');
    if (confirmBtn) confirmBtn.disabled = false;

    // Each map names its own length picker on its registry card, so showing the
    // right one is a lookup rather than one `if` per map. This was the last
    // place in src/ that compared against a map id to decide behaviour.
    const pickers = new Set(MAP_REGISTRY.map(m => m.lengthPicker).filter(Boolean));
    for (const id of pickers) {
        const el = document.getElementById(id);
        if (el) el.style.display = (id === map.lengthPicker) ? 'block' : 'none';
    }
    _renderHouseRules();
}

// House Rules: the row of presets on this same screen. A preset the new board
// can't use (Bounty Focus on the Dash) falls back to Standard.
function _renderHouseRules() {
    const feats = ActiveMap.def(state.selectedMap).features || {};
    const shown = HouseRulesUI.render({
        has: f => !!feats[f],
        selected: state.houseRule || HouseRules.DEFAULT_HOUSE_RULE,
        onPick: selectHouseRule,
    });
    if (typeof shown === 'string') state.houseRule = shown;
}

export function selectHouseRule(id) {
    state.houseRule = HouseRules.houseRule(id).id;
    _renderHouseRules();
}

export function selectHbdLength(len) {
    if (HBD_LENGTHS.includes(len)) state.hbdLength = len;
}

export function selectCityRounds(rounds) {
    if (CITY_LENGTHS.includes(rounds)) state.cityRounds = rounds;
}

// Total rounds for the running City Circuit game.
function _cityRounds() {
    return CITY_LENGTHS.includes(state.cityRounds) ? state.cityRounds : CITY_DEFAULT_ROUNDS;
}

export function confirmMapSelect() {
    if (!state.selectedMap) { UIManager.toast('Pick a map first!', '#ef4444'); return; }
    document.getElementById('map-select').style.display = 'none';
    startGame();
}

// Remember this game's setup so REMATCH can skip the menus.
//
// Online matches are deliberately NOT remembered. REMATCH reloads the page, and
// a saved online setup would come back up with playStyle 'online' and no room
// behind it — a hot-seat match wearing the online HUD, with three seats nobody
// is holding. Coming back to online means going through the lobby again, which
// is correct: the room has to be re-made anyway.
function _savePrefs() {
    if (state.playStyle === 'online') { Storage.remove('prefs'); return; }
    Storage.save('prefs', {
        mode:       state.playStyle,
        difficulty: state.botDifficulty,
        map:        state.selectedMap,
        hbdLength:  state.hbdLength,
        cityRounds: state.cityRounds,
        houseRule:  state.houseRule || HouseRules.DEFAULT_HOUSE_RULE,
        players:    playerCount(),
        chars:      state.players.map(p => p.charType),
        // Which seats the computer was playing. Without this a rematch of a
        // one-human-three-bots match came back as four humans, and the board
        // sat waiting for three people who were never there.
        bots:       state.players.map(p => !!p.isBot),
    });
}

// Re-launch straight into a game with a saved setup (used by REMATCH).
export function quickStart(prefs) {
    if (!prefs || !prefs.mode) return false;
    if (prefs.mode === 'online') return false;   // see _savePrefs
    state.playStyle     = prefs.mode;
    state.botDifficulty = prefs.difficulty || 'medium';
    state.selectedMap   = prefs.map || 'city_circuit';
    state.hbdLength     = prefs.hbdLength || 100;
    state.cityRounds    = prefs.cityRounds || CITY_DEFAULT_ROUNDS;
    state.houseRule     = HouseRules.houseRule(prefs.houseRule).id;
    // `chars` replaced charP1/charP2 when seats became variable; a prefs blob
    // saved by the two-player build still has the old keys, so read both.
    const savedChars = Array.isArray(prefs.chars)
        ? prefs.chars
        : [prefs.charP1 || 'slime', prefs.charP2 || 'boxy'];
    setPlayerCount(prefs.players || savedChars.length || 2);
    // Seat 0 is whoever pressed REMATCH. Everything else is what it was last
    // time — read from `bots` where the blob has it, and falling back to the
    // old rule (1P means seat 1 is the computer) for a blob saved before seats
    // could be mixed.
    const savedBots = Array.isArray(prefs.bots)
        ? prefs.bots
        : state.players.map((_, i) => i === 1 && prefs.mode === '1p');
    state.players.forEach((p, i) => {
        p.charType = playableChar(savedChars[i], PLAYER_SLOTS[i].charType);
        p.isBot    = i > 0 && !!savedBots[i];
        p.name     = p.isBot ? botName(i) : PLAYER_SLOTS[i].name;
        state.charSelections[i] = p.charType;
    });
    document.getElementById('splash').style.display = 'none';
    _skipStory = true;   // rematch jumps straight back into the action
    startGame();
    return true;
}

// Is the screen this table is sharing big enough for a playfield each?
//
// Not a guess about phone-versus-tablet from a user agent — the actual
// question is whether four private playfields clear the 300x300 floor on THIS
// viewport, and MinigameLayout answers exactly that. A 412x892 phone gives
// 206x400 and fails; an 820x1180 tablet gives 410x544 and passes. Measured, so
// a big phone in landscape or a small tablet gets the right answer rather than
// the answer its name implies.
function _measureShareDevice() {
    const w = Math.max(window.innerWidth  || 0, 320);
    const h = Math.max(window.innerHeight || 0, 480);
    const seats = Math.max(2, playerCount());
    state.mgDevice = MinigameLayout.frameFor(
        MinigameLayout.SHAPES.SPLIT, seats, w, h).ok ? 'tablet' : 'phone';
}

export function startGame(resume = null) {
    if (state.gameStarted) return;
    if (!resume) Biz.mark('first');
    _measureShareDevice();
    Director.reset();          // no beat from a previous match may fire into this one
    Renderer.setFollowSeat(null);   // a tide drag cut short must not keep the camera on its seat
    _gateFromTurnStart = false;
    _pendingStepsAfterGate = 0;
    _forcedRoute = null;
    DicePicker.close({ silent: true });
    _buddyRemindedRound = -1;
    _finalRoundAnnounced = false;
    _stretchAnnounced = false;
    if (resume) {
        const m = resume.extra || {};
        _gateFromTurnStart    = !!m.gateFromTurnStart;
        _pendingStepsAfterGate = m.pendingStepsAfterGate || 0;
        _buddyRemindedRound   = m.buddyRemindedRound ?? -1;
        _finalRoundAnnounced  = !!m.finalRoundAnnounced;
        _stretchAnnounced     = !!m.stretchAnnounced;
    } else {
        MatchSave.clear();     // a new match: the old save is no longer the game in hand
        // The House Rule's flags go on the match (a resume already has them).
        HouseRules.apply(state, state.houseRule || HouseRules.DEFAULT_HOUSE_RULE);
    }
    state.gameStarted = true;
    window.CITY_GRAPH_REF = ActiveMap.graph();   // the QA harness boots off this
    _savePrefs();
    if (state.playStyle === 'tabletop') document.body.classList.add('tabletop-mode');
    // Cover first, then take the menus down: nothing half-built is ever on
    // screen (src/ui/LoadVeil.js).
    LoadVeil.show(ActiveMap.id().replace(/_/g, ' ').toUpperCase());
    document.getElementById('splash').style.display      = 'none';
    document.getElementById('char-select').style.display  = 'none';
    document.getElementById('map-select').style.display   = 'none';
    document.getElementById('game-container').style.display = 'block';
    document.body.classList.add('board-on');   // the rotate-upright card only applies from here
    setMusicMood('board');
    setTimeout(() => {
        if (!state.gameStarted) { LoadVeil.hide(); return; }
        UIManager.setPlayerNames();
        UIManager.resetTurnAnnouncer();   // a new match announces its first turn
        if (resume) {
            // Everything is already in `state`; only the linear board's realm
            // count lives outside it.
            if (ActiveMap.isLinear() && state.hbd) setHbdRealmCount(state.hbd.realmCount);
        } else if (ActiveMap.isLinear()) {
            state.activePlayer = Math.floor(Math.random() * playerCount());
            resetPlayers();
            state.hbd = buildHbdConfig(state.hbdLength);
            setHbdRealmCount(state.hbd.realmCount);
            generateBoard();
        } else {
            state.activePlayer = Math.floor(Math.random() * playerCount());
            resetPlayers();
            initCityBoard();
            // One Star is live from the first frame. Placing it here rather than
            // on the first turn means the briefing, the map view and the HUD all
            // have somewhere to point before anybody rolls — rule 1 is that its
            // location is never hidden, and "not yet decided" is hidden.
            Stars.initStars();
        }
        // A board that fails to build must not leave the veil over the error.
        try { Renderer.init(document.getElementById('game-container')); }
        catch (e) { LoadVeil.hide(); throw e; }
        UIManager.initCoinDisplays();
        UIManager.updateUI();
        if (resume) {
            // Straight back to the turn that was about to start: no flyover, no
            // briefing, no fresh buddy or bounties — they are all in the save.
            document.getElementById('ui-layer').style.display = 'block';
            // The 3D figures that are not in the save: buddies walking with
            // their players, and a buddy waiting on the board.
            state.players.forEach(p => (p.allies || []).forEach((a, i) => { a.mesh = Renderer.attachAllyMesh(p, i, a.type); }));
            if (state.allyOnMap) Renderer.placeAllyMarker(state.allyOnMap.nodeId, state.allyOnMap.allyType);
            // Tidal Isles: the scene builds at high tide and sunrise; put back
            // the tide, the sun and the chest the save was played under.
            if (Tide.active() && state.tideShown >= 0) {
                Fx.play('isles', { tide: Tide.level(), day: Tide.dayFor(state.currentRound || 0, _cityRounds()),
                                   treasure: state.tideTreasure || null, animate: false });
                UIManager.updateTideChip();
            }
            state.gameState = 'INIT';
            state.cameraState = 'FOLLOW';
            Renderer.snapCameraToActive();
            Renderer.warmUp(() => LoadVeil.hide(() => {
                if (!state.gameStarted) return;
                PauseMenu.armBackButton();
                UIManager.toast(`Welcome back — ${state.players[state.activePlayer].name} to play.`, PLAYER_SLOTS[state.activePlayer].hex);
                Director.wait(600, proceedTurn);
            }), { keepCamera: true });
            return;
        }
        // The opening is a tour of THIS board (MapTour.js): start, Star or gold,
        // shop, junction, moving space, hazard, gate, finish, each captioned. A
        // tap moves on a stop; SKIP goes straight to the first turn. Every new
        // match — a resume returned above. Online the host names the stops and
        // each phone plays (and may skip) its own copy.
        if (state.netReplica) MapTour.expectHost();
        MapTour.placeStart();
        Renderer.warmUp(() => {
            if (!state.gameStarted) { LoadVeil.hide(); return; }
            // The tour starts as the veil starts to fade, so the board is
            // revealed already on its first shot.
            LoadVeil.hide();
            const afterTour = (skipped) => {
                // SKIP means the first turn, so it passes the story card and
                // the briefing too — offline only: online the briefing is a
                // vote the whole table has to cast.
                if (skipped && state.playStyle !== 'online') _skipStory = true;
                document.getElementById('ui-layer').style.display = 'block';
                state.cameraState = 'FOLLOW';
                const begin = () => {
                    PauseMenu.armBackButton();
                    UIManager.toast(`${state.players[state.activePlayer].name} goes first!`,
                        PLAYER_SLOTS[state.activePlayer].hex);
                    // A networked client is a replica: it draws the match but never
                    // advances it. This is the ONE place the turn engine is
                    // entered, so not entering it here is what keeps a client's
                    // copy of GameController inert for the whole match — no bot
                    // timers, no dice, no turn hand-over, nothing to fight the
                    // snapshots with.
                    if (state.netReplica) { UIManager.updateUI(); return; }
                    proceedTurn();
                };
                if (ActiveMap.isGraph()) {
                    if (ActiveMap.has('buddies'))  _scheduleAllySpawn(1);
                    if (ActiveMap.has('bounties')) initContracts();
                    // City Circuit is the only board where the player routes
                    // themselves. Show them the shape of it — and offer the map —
                    // before the first junction springs the decision on them.
                    // A rematch has already seen it.
                    if (_skipStory) { _skipStory = false; begin(); }
                    else {
                        document.getElementById('ui-layer').style.display = 'none';
                        state.cameraState = 'INIT';
                        UIManager.showCityBriefing(() => {
                            document.getElementById('ui-layer').style.display = 'block';
                            state.cameraState = 'FOLLOW';
                            Renderer.snapCameraToActive();
                            begin();
                        });
                    }
                } else if (_skipStory) {
                    _skipStory = false;
                    begin();
                } else {
                    // Story intro sets the scene before the first roll.
                    UIManager.showHbdStory(begin);
                }
            };
            if (state.netReplica) MapTour.awaitHost(afterTour);
            else Fx.play('mapTour', { stops: MapTour.buildStops() }, afterTour);
        }, { keepCamera: true });
    }, 100);
}

// Board generation lives in BoardSetup.js (initCityBoard / generateBoard).

// ============================================================
// TURN FLOW
// ============================================================

export function isMyTurn(pIdx) {
    if (state.gameState !== 'PRE_ROLL') return false;
    if (state.activePlayer !== pIdx) return false;
    if (state.players[pIdx].isBot) return false;
    // Online: the controls only answer to the phone that seat belongs to. The
    // HUD already only paints one seat's row, but the check has to be here too
    // — the row is the same DOM on every device and a stale dataset would
    // otherwise let the wrong phone roll.
    if (typeof state.localSeat === 'number' && state.localSeat !== pIdx) return false;
    return true;
}

// Is this player standing in front of a gate that is still shut? Both maps have
// one; they just express it differently — HBD by track index, City by node id.
function _atClosedGate(p) {
    if (state.gateOpen) return false;
    return ActiveMap.isLinear()
        ? p.pos === (state.hbd || HBD_DEFAULT_CONFIG).gatePos
        : p.pos === ActiveMap.gateNode();
}

export function startPreRoll() {
    _forcedMovesThisTurn = 0;
    // SAFETY NETS FIRST, before either of the two branches below can return.
    //
    // Every full-screen scene parks the camera in its own mode and is
    // responsible for handing it back — and the ally minigame did not, so a
    // single encounter left cameraState stuck on 'FLYOVER' and the follow camera
    // never ran again for the rest of the match. The same argument covers the
    // HUD and the roll callout.
    //
    // These used to sit further down, after the gate and buddy checks. Moving
    // the buddy report in above them meant a round that opened with a report
    // returned early and skipped the restore — qa/city.js caught it as a camera
    // left dead on FLYOVER. Nothing may start a turn OR raise a turn-opening
    // scene in a camera mode that is not following anybody.
    if (state.cameraState !== 'FOLLOW' && state.cameraState !== 'CINEMATIC') {
        state.cameraState = 'FOLLOW';
        Renderer.snapCameraToActive();
    }
    {
        const uiL = document.getElementById('ui-layer');
        if (uiL && uiL.style.display === 'none') uiL.style.display = 'block';
    }
    UIManager.hideRollCallout();
    UIManager.hideFinalRoundBanner();
    // No move is in progress at the top of a turn, so no continuation from one
    // may still be parked — closeShopModal() reads this slot to decide whether
    // the turn is over, and a stale one would resume a walk that ended turns ago.
    _clearPassThroughResume();

    // A player parked at a shut gate does not get an ordinary turn — they get
    // the gate. This lived in proceedTurn() and covered ONLY Hundred Block Dash,
    // so in City a failed gate roll left the player with a normal roll the next
    // turn and the gate simply forgotten. It also sat BEFORE the pass-the-device
    // prompt, which meant in pass-and-play the gate scene was raised for the
    // player who hadn't picked the phone up yet. Here it is after the handoff
    // and on both maps.
    {
        const gp = state.players[state.activePlayer];
        if (gp && _atClosedGate(gp)) {
            _gateFromTurnStart = true;
            triggerGateChallenge(gp);
            return;
        }
    }
    // Tidal Isles: the tide turns at the start of every round (Tide.js). The
    // first round's tide is simply set; every later turn is a set piece with a
    // banner, and it holds the beat like the round banners below.
    if (Tide.turnDue()) {
        const t = Tide.turn();
        const day = Tide.dayFor(state.currentRound || 0, _cityRounds());
        UIManager.updateTideChip();
        if (t.first) {
            Fx.play('isles', { tide: t.level, day, treasure: t.treasure, animate: false });
        } else {
            state.gameState = 'ACKNOWLEDGE';
            Fx.play('isles', { tide: t.level, day, treasure: t.treasure, animate: true });
            // High tide: anyone out on a sandbar is carried back to the island
            // space before its fork (Tide.washBack). The water rises first,
            // then the tokens are dragged back one at a time.
            const washed = Tide.washBack();
            UIManager.showTideBanner(t.level, !!t.treasure, washed.length);
            sfx(t.level === 'low' ? 'coin_gain' : 'land_bad');
            if (!washed.length) { Director.hold('TIDE_TURN', startPreRoll); return; }
            // Each drag is WATCHED: the camera goes to the player being washed
            // back (who need not be the one whose turn is next), settles on
            // them, follows the drag, holds on where they ended up, and only
            // then moves on. It used to stay on the active player while the
            // other token was dragged somewhere off screen.
            const carry = (i) => {
                if (!state.gameStarted) return;
                if (i >= washed.length) {
                    Fx.play('follow', { seat: null });     // back to whoever's turn it is, eased
                    UIManager.updateUI(); Director.hold('TIDE_TURN', startPreRoll); return;
                }
                const w = washed[i], wp = state.players[w.seat];
                UIManager.toast(`🌊 The tide washed ${wp.name} back to the island.`, '#22d3ee', { urgent: true });
                // The camera glides to them; once it is there, a beat, then the drag.
                Fx.play('follow', { seat: w.seat }, () => Director.hold('PASS_RESUME', () => {
                    if (!state.gameStarted) return;
                    // The water breaks over them where they stood, then drags them.
                    Fx.play('isles', { splash: wp.pos });
                    wp.pos = w.to;
                    wp._lastDistrictEntered = null;
                    Fx.play('forcedTravel', { seat: w.seat, to: w.to, path: w.path, style: 'drag' },
                        () => Director.hold('PASS_RESUME', () => carry(i + 1)));
                }));
            };
            Director.wait(900, () => carry(0));
            return;
        }
    }
    // The last round announces itself, once, before anything else about the
    // round. It does not wait for a press — it owns the screen for its floor and
    // then the turn begins — but it does hold the beat, because a three-second
    // banner nobody has time to read is not an announcement.
    if (_finalRoundDue()) {
        _finalRoundAnnounced = true;
        _stretchAnnounced = true;    // the last call supersedes the heads-up
        // ...and takes over its beat. A stretch hold still on the clock would
        // re-enter the turn start under the final banner and take it down.
        Director.cancel(_stretchHold); _stretchHold = null;
        state.gameState = 'ACKNOWLEDGE';
        UIManager.showFinalRoundBanner(_cityRounds());
        sfx('land_bad');
        Director.hold('FINAL_ROUND', startPreRoll);
        return;
    }
    // The start of the last stretch — "LAST 5 ROUNDS" in City, "FINAL STRETCH"
    // when the Dash leader is about five rolls from the Crown. Once a match,
    // and it holds the beat the same way the final round does.
    if (_stretchDue()) {
        _stretchAnnounced = true;
        state.gameState = 'ACKNOWLEDGE';
        UIManager.showStretchBanner();
        sfx('land_bad');
        _stretchHold = Director.hold('FINAL_ROUND', () => { _stretchHold = null; startPreRoll(); });
        return;
    }
    // The round's buddy news, before anybody rolls — and before PRE_ROLL is
    // entered, so no roll control can appear behind the card. It takes the
    // screen and hands control back through its own callback, which calls this
    // function again with the round already marked as reported.
    if (_buddyReportDue()) {
        state.gameState = 'ACKNOWLEDGE';
        _showBuddyReportThen(startPreRoll);
        return;
    }
    state.gameState = 'PRE_ROLL';
    // The camera can legitimately be CINEMATIC on the way back from the buddy
    // report — its own resume hands it back. By the time play actually begins it
    // must be following somebody.
    if (state.cameraState !== 'FOLLOW') {
        state.cameraState = 'FOLLOW';
        Renderer.snapCameraToActive();
    }
    UIManager.applyOrientation();
    // Say whose turn it is. Whose it was had only ever been implied — by which
    // HUD bar lit up and which edge the buttons appeared on — and that is easy
    // to miss coming back from a minigame. Only fires when the turn actually
    // changed hands, so a BOOST re-roll does not re-announce the same player.
    UIManager.announceTurnIfChanged(state.activePlayer);
    UIManager.flushToasts();     // nothing queued mid-move may be stranded
    state.rollAgainPending = false;
    state.rollAgainSamePlayer = false;
    UIManager.updateUI();
    Physics.clearDice(Renderer.getDiceGroup());
    const p = state.players[state.activePlayer];
    if (p.isBot) {
        Director.wait(BOT_THINK.PRE_ROLL, () => {
            if (state.gameState !== 'PRE_ROLL') return;
            // Bot ally activation (Cabbie)
            if (Bot.shouldUseCabbie(p)) activateCabbie_bot(p);
            const useId = Bot.preRollItem(p);
            if (useId !== null) {
                const idx = p.inv.indexOf(useId);
                if (idx >= 0) {
                    p.inv.splice(idx, 1);
                    UIManager.toast(`${p.name} used ${ITEMS[useId].name}!`, '#f5c842');
                    _applyItemEffect(p, useId, true);
                    if (useId === 'rocket' || useId === 'custom_dice') return;
                }
            }
            if (state.gameState === 'PRE_ROLL') executeRoll(0.8 + Math.random() * 1.5);
        });
    } else {
        UIManager.showSwipeZone();
    }
}

export function executeRoll(flickVelocity) {
    const p = state.players[state.activePlayer];
    _forcedRoute = null;
    state.gameState = 'ROLLING';
    UIManager.hideSwipeZone();
    UIManager.hideActionRows();
    Physics.clearDice(Renderer.getDiceGroup());
    UIManager.hideSpaceInfoCard();

    let numDice = 1;
    if (state.cursedTarget[state.activePlayer]) {
        state.cursedTarget[state.activePlayer] = false;
        state.currentRollMode = 'cursed_forced';
        // Also urgent: it explains the roll that is about to happen, so it is
        // worthless once the roll has happened.
        UIManager.toast('💀 Cursed Die forces a bad roll!', '#ef4444', { urgent: true });
    } else {
        state.currentRollMode = 'normal';
    }

    const strength = Math.max(0.4, Math.min(flickVelocity, 3.5));
    const camera   = Renderer.getCamera();
    const pm       = p.mesh;
    Physics.positionWalls(pm.position.x, 0, pm.position.z, 8);
    let flickDir = pm.position.clone().sub(camera.position);
    flickDir.y = 0;
    if (flickDir.lengthSq() < 0.001) flickDir.set(0, 0, -1); else flickDir.normalize();
    const diceGrp = Renderer.getDiceGroup();

    for (let i = 0; i < numDice; i++) {
        const d = Physics.spawnDie(diceGrp);
        const offset = numDice > 1 ? (i === 0 ? -1.2 : 1.2) : 0;
        const right  = new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0), flickDir).normalize();
        const sp = 8 + strength * 10, up = 10 + strength * 7, spin = 10 + strength * 12;
        d.body.position.x = pm.position.x + flickDir.x * 1.5 + right.x * offset;
        d.body.position.y = pm.position.y + 2.5;
        d.body.position.z = pm.position.z + flickDir.z * 1.5 + right.z * offset;
        const sc = (Math.random()-0.5)*2;
        d.body.velocity.x = flickDir.x*sp + right.x*sc; d.body.velocity.y = up; d.body.velocity.z = flickDir.z*sp + right.z*sc;
        d.body.angularVelocity.x = (Math.random()-0.5)*spin*2; d.body.angularVelocity.y = (Math.random()-0.5)*spin*2; d.body.angularVelocity.z = (Math.random()-0.5)*spin*2;
    }
    sfx('dice_throw');

    Physics.onSettle(state.currentRollMode, (result) => {
        sfx('dice_land'); haptic([10]);
        // Tailwind adds a space to every normal roll this round (BoardEvents).
        let finalResult = BoardEvents.rollDistance(result);
        // URGENT: the number you rolled is the one notification that must be
        // read BEFORE the token moves, not after it stops. The queue that keeps
        // mid-move chatter off the board swallowed this one — gameState is
        // 'ROLLING' when the dice settle — so the result appeared once the
        // player had already arrived somewhere, which is exactly backwards.
        // The number owns the screen for a beat before the token sets off —
        // on every device, not just the one that threw the dice.
        Scenes.emit('rollCallout', { n: finalResult });
        UIManager.showRollCallout(finalResult);
        // Beat: the number owns the screen, at size, and comes down the moment
        // the token sets off. It used to be a toast — urgent, so it at least got
        // through, but the same size and the same place as every other line of
        // chatter, for a beat in which nothing else was happening.
        const mover = ActiveMap.isLinear() ? _movePlayerHBD : moveThroughGraph;
        Director.hold('DICE_READ', () => {
            UIManager.hideRollCallout();
            mover(state.players[state.activePlayer], finalResult);
        });
    });
}

// ============================================================
// GRAPH-BASED MOVEMENT
// ============================================================

// A move waits for the pop-ups on screen to go (their timer, or a tap) before
// the token sets off (Caleb, Dec 19). MOVING is set at once, so nothing can be
// rolled in the wait and new lines queue for the landing.
export function moveThroughGraph(player, stepsTotal) {
    state.gameState = 'MOVING';
    UIManager.whenToastsClear(() => { if (state.gameStarted) _moveThroughGraphNow(player, stepsTotal); });
}
function _moveThroughGraphNow(player, stepsTotal) {
    state.gameState = 'MOVING';
    _buddyStolenThisMove = false;
    let stepsLeft = stepsTotal;

    function advance() {
        if (stepsLeft <= 0) {
            _onLand(player);
            return;
        }
        const graphNode = ActiveMap.graph()[player.pos];
        if (!graphNode) { _onLand(player); return; }
        const nextId = graphNode.next[0];

        // About to step into a junction?
        if (ActiveMap.isJunction(nextId)) {
            // stepsLeft counts the step INTO the fork, so it is exactly how many
            // more tiles this roll covers once the road is chosen.
            _offerBranchChoice(nextId, (chosenId) => {
                _noteDistrictEntry(player, chosenId);
                // Turning down a road that starts at a gate which is still
                // shut. This used to name City's `ind_0` three times over, so
                // the second graph board's rockslide would have been walked
                // straight past — the check is about THE MAP'S gate node now.
                if (ActiveMap.has('gate') && chosenId === ActiveMap.gateNode() && !state.gateOpen) {
                    const gateNode = ActiveMap.gateNode();
                    _pendingStepsAfterGate = stepsLeft - 1;
                    player.pos = gateNode;      // position them at the gate
                    Awards.bump(player, 'spacesMoved');
                    Renderer.animatePlayerHop(player, gateNode, () => {
                        triggerGateChallenge(player);
                    });
                    return;
                }
                // Normal advance onto the chosen road.
                //
                // This used to be one 0.35 s hop straight from the node before
                // the fork to the first node of the chosen road — skipping the
                // fork itself and covering up to 26 units (against ~10 for an
                // ordinary step) in the same time. Combined with the camera
                // still travelling down from the junction's overhead shot, the
                // player was somewhere else before the view caught up, and the
                // space they landed on resolved before they saw it.
                //
                // Now: the camera turns to face the chosen road and eases back
                // onto the player FIRST, then the token walks to the fork, then
                // down the road. Two legs, one board step.
                stepsLeft--;
                _branchGag(nextId, chosenId);
                _walkThroughJunction(player, nextId, chosenId, () => {
                    player.pos = chosenId;
                    Awards.bump(player, 'spacesMoved');
                    _checkPassThroughShop(player, chosenId, stepsLeft, advance);
                });
            }, stepsLeft);
            return;
        }

        // Regular single-path step
        stepsLeft--;
        Renderer.animatePlayerHop(player, nextId, () => {
            player.pos = nextId;
            Awards.bump(player, 'spacesMoved');
            _checkPassThroughShop(player, nextId, stepsLeft, advance);
        });
    }

    advance();
}

// Walk a token from wherever it is, through the invisible fork node, and out
// onto the first node of the chosen road — with the camera arriving first.
//
// The fork is a real position on the ring even though nobody can stand on it,
// so travelling through it is what makes a route choice look like a turn rather
// than a cut. `player.pos` is deliberately NOT parked on the fork: no board tile
// exists there, and anything that read the position mid-animation would find a
// space that cannot resolve.
// The district's welcome gag on the road in (SetPieces.branchGag). Only when
// the road leads off the ring into a named district: going back to the loop,
// or along a fork that stays inside a district, gets nothing.
function _branchGag(junctionId, chosenId) {
    const dist = ActiveMap.graph()[chosenId]?.district;
    if (!dist || ActiveMap.isHub(dist)) return;
    if (ActiveMap.graph()[junctionId]?.district === dist) return;
    let reduceMotion = false;
    try { reduceMotion = !!Settings.get('reduceMotion'); } catch (e) { /* settings unreadable: play it */ }
    SetPieces.branchGag(dist, junctionId, chosenId, { reduceMotion });
}

function _walkThroughJunction(player, junctionId, chosenId, onDone) {
    // Tidal Isles: the lighthouse boat carries the token from Lantern Rock to
    // the dock it chose. One step, whatever the distance.
    const opt = (ActiveMap.branches()[junctionId] || []).find(o => o.nodeId === chosenId);
    if (opt && opt.ride === 'boat') {
        // The camera comes down from the fork's shot onto the token at the
        // rock FIRST, then the boat leaves (it used to leave at once, with the
        // camera still up over the fork and the token gone out of frame).
        let gone = false;
        const ride = () => { if (gone) return; gone = true; Fx.play('boatRide', { seat: player.id, to: chosenId }, onDone); };
        Director.begin('JUNCTION_COMMIT');
        Renderer.glideToFollow(() => Director.after('JUNCTION_COMMIT', ride));
        return;
    }
    // Turn the camera down the chosen road and hand it back to FOLLOW. It eases
    // from the junction's overhead shot to the walking shot during this beat.
    // The token sets off once the camera is down on it (a glide that reports
    // its arrival) AND the beat's floor has passed: on a slow phone the fixed
    // beat alone let the token walk away while the shot was still coming down
    // from the fork (qa/flowholds.js measured the aim 25 units off).
    Renderer.aimAlongRoad(junctionId, chosenId);
    Director.begin('JUNCTION_COMMIT');
    Renderer.glideToFollow(() => Director.after('JUNCTION_COMMIT', () => {
        Renderer.animatePlayerHop(player, junctionId, () => {
            Renderer.animatePlayerHop(player, chosenId, onDone, { faceToward: chosenId });
        }, { faceToward: chosenId });
    }), { keepHeading: true });
}

// Fires the `enter_district` contract event the first time a player steps off
// the Ring Road into a named district on this trip. Without this, contracts
// c09–c12 ("Enter the ... District") could never be claimed.
function _noteDistrictEntry(player, nodeId) {
    const dist = ActiveMap.graph()[nodeId]?.district;
    if (!dist) return;
    // Back on the Ring Road: clear the latch so the next entry counts again
    // (a contract for this district may not have been dealt yet).
    if (ActiveMap.isHub(dist)) { player._lastDistrictEntered = null; return; }
    if (player._lastDistrictEntered === dist) return;
    player._lastDistrictEntered = dist;
    // WHERE THERE IS NO HQ, ENTERING IS THE VISIT.
    //
    // districtsVisited is incremented at the HQ on City Circuit, and Star
    // Territory has no HQs — the Offices replaced them. Without this the
    // territory tally stayed at four zeroes all match, which the win card's
    // chips and two of the bounties both read.
    if (!ActiveMap.has('hqBonus') && ActiveMap.regionKeys().includes(dist)) {
        player.districtsVisited[dist] = (player.districtsVisited[dist] || 0) + 1;
    }
    _checkContract(player, 'enter_district', dist);
    // Say where you have arrived. Turning off the ring into a district is the
    // one deliberate journey a player makes on this board, and it used to
    // happen in silence — the sky changed colour and that was the whole
    // announcement. Hundred Block Dash has announced its realms since the
    // story pass; this is the same banner, reused.
    UIManager.showRealmBanner(DISTRICT_BIOMES[dist]);
}

// Everything that can interrupt a single STEP of a move, run one at a time.
//
// Reported: "there was a glitch when a player hit the store, the game glitched
// and went to the end of their turn and skipped over an ally."
//
// This used to be three nested branches, each capturing the next as a closure —
// steal wrapped buddy wrapped shop — with the shop leg parking its continuation
// in a module-level slot (`_passThroughResumeHop`) and the turn's end reachable
// from closeShopModal() whenever one string flag failed to match. Two globals
// and three closures deciding between "carry on walking" and "end the turn" is
// exactly how a shop swallows a buddy and finishes the turn early.
//
// Now: build the list of interruptions this square owes, in a fixed order, and
// walk it with an index. One continuation, one place that decides the turn is
// over, and each step gets the whole screen until it hands back.
const PASS_STEPS = ['plinth', 'hq', 'light', 'mark', 'steal', 'buddy', 'shop'];

function _checkPassThroughShop(player, nodeId, stepsLeft, continueMove) {
    _noteLap(player, nodeId);
    const b   = state.board[nodeId];
    // Whoever else is standing on this square with a buddy to lose. At two
    // seats this is the other player; at four it is the one you actually
    // brushed past, which is the rule the effect always meant.
    const mark = Targeting.stealableRivalOn(player, nodeId);
    const hasBuddies = ActiveMap.has('buddies');

    // Which of them actually apply here. Decided ONCE, up front, from the board
    // as it is at this instant — so a buddy claimed by the steal step cannot
    // also fire the buddy step, and nothing re-reads state a later step changed.
    const due = PASS_STEPS.filter(k => {
        if (stepsLeft <= 0) return false;
        // PASSING THE OFFICE IS ENOUGH (spec §4.2.2). It copies the HQ rule,
        // which pays on pass-through and is the most satisfying moment on City
        // Circuit — and it removes "I rolled a 5 instead of a 4 and lost the
        // match", which on a board scored in Stars would be the whole match.
        if (k === 'plinth') return Stars.isLiveOffice(nodeId);
        if (k === 'hq')    return b?.type === 'hq' && !!ActiveMap.regionOf(nodeId);
        if (k === 'light') return b?.type === 'lighthouse';
        // Tidal Isles: an unowned landmark is offered for its price in passing;
        // a rival's charges its toll or is bought out. Your own holds nothing.
        if (k === 'mark') { const lk = Landmarks.kindFor(player, nodeId); return lk === 'toll' || (lk === 'buy' && Landmarks.canBuy(player, nodeId)); }
        if (k === 'steal') return hasBuddies && !!mark && !_buddyStolenThisMove;
        if (k === 'buddy') return hasBuddies && state.allyOnMap && state.allyOnMap.nodeId === nodeId;
        if (k === 'shop')  return b?.type === 'shop';
        return false;
    });

    let idx = 0;
    // The ONE continuation. Every step calls this and only this; nothing else in
    // here may resume the move or end the turn.
    const next = () => {
        if (idx >= due.length) { state.gameState = 'MOVING'; continueMove(); return; }
        const step = due[idx++];
        state.gameState = 'MOVING';

        if (step === 'plinth') {
            _offerStar(player, nodeId, next);
            return;
        }

        if (step === 'hq') {
            // District HQ pays for PASSING it, not just for stopping on it.
            // Landing exactly on one of four HQs on a 60-node ring was a coin
            // flip you had no control over; now the reward is for choosing the
            // route that goes through the district.
            //
            // The token STOPS here while it pays (PassHold): it used to toast
            // and walk straight on, and on a first visit the crane shot kept
            // the camera at the HQ while the token walked out of it.
            const dist   = ActiveMap.regionOf(nodeId);
            const before = player.districtsVisited[dist] || 0;
            const coins0 = player.coins;
            _onDistrictHQReached(player, dist, { passing: true });
            const info  = HQ_META[dist] || { name: 'HQ', icon: '🏛️' };
            UIManager.animateCoinDisplay(player.id, player.coins);
            UIManager.updateUI();
            PassHold.hold(player, { kind: 'hq', amount: player.coins - coins0, crane: before === 0,
                icon: info.icon, title: info.name.toUpperCase(),
                line: before === 0 ? 'First visit: the big payout.' : 'Passing pays every time.', color: '#fbbf24' }, next);
            return;
        }

        if (step === 'light') {
            // Tidal Isles: Lantern Rock pays for passing it, like a Harbour.
            // The token stops on the rock while it pays (PassHold).
            const coins0 = player.coins;
            earnCoins(player, Tide.lighthouseCoins());
            UIManager.animateCoinDisplay(player.id, player.coins);
            UIManager.updateUI();
            PassHold.hold(player, { kind: 'light', amount: player.coins - coins0, icon: '🗼', title: 'LANTERN ROCK',
                line: 'Passing the lighthouse pays.', color: '#22d3ee' }, next);
            return;
        }

        if (step === 'mark') {
            // Tidal Isles' landmarks (core/Landmarks.js). An unowned one can be
            // bought; a rival's is paid for in passing or bought out at a price
            // the buyer picks. The token stands on it while that plays out.
            const k = Landmarks.kindFor(player, nodeId);
            const hand = {
                buy: r => { _landmarkBought(player, nodeId, r); PassHold.hold(player, _landmarkCallout(player, nodeId, r), next); },
                toll: k === 'toll' ? () => _landmarkToll(player, nodeId, false, next) : null,
                skip: next,
            };
            if (player.isBot) {
                const bid = Landmarks.botBid(player, nodeId);
                const r = bid !== null ? Landmarks.buy(player, nodeId, bid) : null;
                if (r) hand.buy(r); else if (hand.toll) hand.toll(); else next();
                return;
            }
            if (Landmarks.canBuy(player, nodeId)) { _offerLandmark(player, nodeId, 'pass', hand); return; }
            if (hand.toll) hand.toll(); else next();
            return;
        }

        if (step === 'steal') {
            // Brushing past a rival who has a buddy TAKES it. No offer, no
            // minigame (Caleb: "they should just steal the buddy"). It used to
            // need an exact landing, then an offer and a Buddy Draw; now the
            // walk itself is the steal, for bots and people alike.
            // The token stays on the square until the buddy has hopped over
            // and the moment has been up for its beat (PASS_ACTION).
            Director.begin('PASS_ACTION');
            _stealBuddy(player, mark, () => Director.after('PASS_ACTION', next));
            return;
        }

        if (step === 'buddy') {
            // Same rule for the buddy waiting on the board: walking past the
            // BUDDY SPACE is enough to challenge for them.
            if (!state.allyOnMap || state.allyOnMap.nodeId !== nodeId) { next(); return; }
            state.gameState = 'ACKNOWLEDGE';
            // Back from the encounter (a card, a minigame): the board is
            // shown again with the token on the buddy's space, and it stands
            // there while the camera settles before the walk goes on, rather
            // than already being on its way as the board comes back.
            const t0 = performance.now();
            _offerAllyEncounter(player, () => {
                if (performance.now() - t0 < 400) { next(); return; }   // a bot passed it by: nothing was shown
                if (state.cameraState === 'CINEMATIC') Renderer.easeBackToFollow();
                Director.hold('PASS_RESUME', next);
            });
            return;
        }

        // shop
        if (player.isBot) {
            if (!Bot.shopPassThrough()) { Director.hold('PASSTHROUGH', next); return; }
            state.gameState = 'SHOP';
            _noteShopVisit(player);
            Director.hold('PASSTHROUGH', () => {
                if (state.gameState !== 'SHOP') { next(); return; }
                // Buy only. This used to call _botShop(), the LANDING shop, which
                // also ends the turn: its finishTurn() and this `next` were both
                // queued for the same moment, so the turn passed to the next seat
                // and then the rest of this bot's walk carried on under them —
                // landing, resolving and ending the turn a second time. One seat
                // lost its turn every time a bot walked past a City shop.
                // The bot stands at the shop while what it bought is on screen
                // (PassHold); its line used to wait for the landing.
                const pick = _botBuy(player, { quiet: true });
                PassHold.hold(player, { kind: 'shop', icon: '🛍️', title: 'ITEM SHOP',
                    line: pick ? `${player.name} bought ${ITEMS[pick].name}.` : `${player.name} looked, and bought nothing.`,
                    color: '#a855f7' }, next);
            });
            return;
        }
        // The offer names WHICH shop it is. It used to leave
        // pendingShopDistrict alone, so entering picked up whatever district the
        // last shop visit had left behind — the Back Alley's discount on the
        // Promenade's stock, and vice versa.
        state.pendingShopDistrict = ActiveMap.graph()[nodeId]?.shopDistrict
            || ActiveMap.regionOf(nodeId) || 'ring';
        state.pendingShopDiscount = state.pendingShopDistrict === 'ba' ? BA_DISCOUNT : 1.0;
        _passThroughResumeHop = next;
        state.gameState = 'SHOP';
        ModalManager.showModal('shop-offer-modal');
    };

    next();
}

// A LAP IS PASSING START, ON A BOARD THAT DOES NOT COUNT HQs.
//
// City Circuit counts a circuit when you have collected all four District HQs,
// which is the right rule there because the HQs are what a circuit is FOR. Star
// Territory has no HQs, and its lap is the plain thing: back past the Marshal's
// Office. It is the second tiebreak on that board (§4.4), so it has to be
// counted somewhere, and passing START is the only definition that does not
// need a system the board no longer runs.
function _noteLap(player, nodeId) {
    if (!ActiveMap.isGraph() || ActiveMap.has('circuitBonus')) return;
    if (nodeId !== ActiveMap.startPos()) return;
    player.fullCircuitsCompleted = (player.fullCircuitsCompleted || 0) + 1;
}

function _onLand(player) {
    // Landing on a rival who holds a buddy takes it, before the space resolves —
    // the same rule as passing them, and it counts toward the one per move.
    const mark = ActiveMap.has('buddies') && !_buddyStolenThisMove
        ? Targeting.stealableRivalOn(player, player.pos) : null;
    const afterSteal = () => {
        // Tidal Isles: the chest washed up on this sandbar.
        const chest = Tide.claimTreasure(player.pos);
        if (chest) {
            earnCoins(player, chest);
            Fx.play('isles', { treasure: null, treasureHow: 'claim' });
            Fx.play('coinPop', { node: player.pos, seat: player.id, big: true });
            UIManager.toast(`🪙 ${player.name} found the treasure chest: +${chest} coins!`, '#fbbf24', { urgent: true });
            UIManager.animateCoinDisplay(player.id, player.coins);
            sfx('coin_gain');
        }
        // Check for a buddy waiting on this node
        if (state.allyOnMap && state.allyOnMap.nodeId === player.pos) {
            _offerAllyEncounter(player, () => resolveSpace(player));
            return;
        }
        resolveSpace(player);
    };
    if (mark) { _stealBuddy(player, mark, afterSteal); return; }
    afterSteal();
}

// ============================================================
// BRANCH CHOICE
// ============================================================

function _offerBranchChoice(junctionId, onChosen, stepsLeft) {
    // A space picked on the map already chose this road.
    if (_forcedRoute) {
        const step = _forcedRoute[0];
        if (step && step.j === junctionId) {
            _forcedRoute.shift();
            if (!_forcedRoute.length) _forcedRoute = null;
            onChosen(step.to);
            return;
        }
        _forcedRoute = null;   // off the planned route: never steer a walk it was not planned for
    }
    const options = ActiveMap.branches()[junctionId];
    if (!options) { onChosen(ActiveMap.graph()[junctionId].next[0]); return; }

    // Check if Industrial path is locked
    const displayOptions = options.map(opt => {
        if (opt.nodeId === 'ind_0' && !state.gateOpen) {
            return { ...opt, label: 'Industrial Zone', desc: 'Locked by The Gate 🔒' };
        }
        // Tidal Isles: a flooded sandbar is shown, and can't be chosen.
        if (Tide.isClosed(opt)) return { ...opt, closed: true, desc: 'Flooded · open next round' };
        return opt;
    });
    _branchOptions = displayOptions;

    const p = state.players[state.activePlayer];
    if (p.isBot) {
        const pick = Bot.branch(p, displayOptions);
        Director.wait(BOT_THINK.BRANCH, () => onChosen(pick));
        return;
    }

    _branchChoiceCallback = onChosen;
    // Arrows over the board, not a card on top of it — the player is choosing a
    // direction, so let them see the directions.
    UIManager.showJunctionArrows(junctionId, p.pos, displayOptions, stepsLeft);
}

export function onBranchChosen(nodeId) {
    // A flooded road can't be taken, from any phone: take the first open one.
    // (The arrows refuse it already; this covers a command from elsewhere.)
    if (_branchOptions && _branchOptions.some(o => o.nodeId === nodeId && o.closed)) {
        const open = _branchOptions.find(o => !o.closed);
        if (open) nodeId = open.nodeId;
    }
    _branchOptions = null;
    UIManager.hideBranchChoice();
    UIManager.hideJunctionArrows();
    // hideJunctionArrows drops the junction focus, so the camera must be handed
    // back to a mode that actually drives it, or it freezes mid-fork.
    state.cameraState = 'FOLLOW';
    if (_branchChoiceCallback) { const cb = _branchChoiceCallback; _branchChoiceCallback = null; cb(nodeId); }
}

// ============================================================
// HBD LINEAR MOVEMENT
// ============================================================

function _movePlayerHBD(p, steps, isForced = false) {
    state.gameState = 'MOVING';
    UIManager.whenToastsClear(() => { if (state.gameStarted) _movePlayerHBDNow(p, steps, isForced); });
}
function _movePlayerHBDNow(p, steps, isForced = false) {
    state.gameState = 'MOVING';
    const cfg      = state.hbd || HBD_DEFAULT_CONFIG;
    const startPos = p.pos;
    const stepDir  = Math.sign(steps);
    let curr   = p.pos;
    let target = Math.max(0, Math.min(cfg.finish, curr + steps));
    const realmBefore = getRealmForSpace(startPos).key;

    if (stepDir === 0) { _resolveHBDSpace(p); return; }
    // Gate blocks forward movement past the Rift until it's open. Bank the steps
    // it eats so a successful Rift roll spends them (City Circuit already did
    // this; HBD used to silently swallow the rest of the roll).
    _pendingStepsAfterGate = 0;
    if (!state.gateOpen && stepDir > 0 && startPos < cfg.gatePos && target >= cfg.gatePos) {
        _pendingStepsAfterGate = target - cfg.gatePos;
        target = cfg.gatePos;
    }

    function hopNext() {
        if (curr === target) { p.pos = target; _announceRealmChange(p, realmBefore); _resolveHBDSpace(p); return; }
        curr += stepDir;
        Awards.bump(p, 'spacesMoved');
        // Offer shop pass-through on intermediate shop spaces
        if (curr !== target && cfg.shopSpaces.has(curr) && stepDir > 0) {
            Renderer.animatePlayerHop(p, curr, () => {
                if (p.isBot) {
                    // Inline buy — must NOT call openShop/finishTurn mid-movement.
                    // A buy holds the token at the shop with what it bought on
                    // screen (PassHold); walking past without one is a short beat.
                    const pick = Bot.shopPassThrough() ? _botPassThroughBuy(p, { quiet: true }) : null;
                    if (pick) PassHold.hold(p, { kind: 'shop', icon: '🛍️', title: 'SHOP', line: `${p.name} grabbed ${ITEMS[pick].name}.`, color: '#a855f7' }, hopNext);
                    else Director.wait(300, hopNext);   // Director, so pause and reset cover it
                } else {
                    _passThroughResumeHop = hopNext;
                    state.pendingShopDistrict = hbdShopKey(curr);
                    state.pendingShopDiscount = 1.0;
                    state.gameState = 'SHOP';
                    ModalManager.showModal('shop-offer-modal');
                }
            });
            return;
        }
        Renderer.animatePlayerHop(p, curr, hopNext);
    }
    hopNext();
}

function _resolveHBDSpace(p) {
    const cfg = state.hbd || HBD_DEFAULT_CONFIG;
    // Win condition: reach the Crown
    if (p.pos >= cfg.finish) {
        sfx('win'); haptic([100, 50, 100, 50, 200]);
        state.gameState = 'GAME_OVER';
        ModalManager.showMessage(`👑 ${p.name} REACHED THE CROWN!`, `+${HBD_FINISH_BONUS} finish bonus — but the most coins still wins!`, '👑', { tier: 'shared', kind: 'finish', coins: HBD_FINISH_BONUS });
        Director.hold('WIN_SCREEN', calculateWinner);
        return;
    }
    // Gate check
    if (!state.gateOpen && p.pos === cfg.gatePos) {
        _gateFromTurnStart = false;
        triggerGateChallenge(p); return;
    }
    resolveSpace(p);
}

// Cinematic banner when a player crosses into a new realm (HBD only).
function _announceRealmChange(p, prevKey) {
    if (!ActiveMap.has('realms')) return;
    const realm = getRealmForSpace(p.pos);
    if (!realm || realm.key === prevKey) return;
    UIManager.showRealmBanner(realm);
}

// Dispatcher: call the right movement function based on selected map
function _doMove(p, steps) {
    if (ActiveMap.isLinear()) _movePlayerHBD(p, steps, true);
    else moveThroughGraph(p, steps);
}

// ============================================================
// SPACE RESOLUTION
// ============================================================

export function resolveSpace(p) {
    state.msgModalResolving = false;
    const space = state.board[p.pos];
    if (!space) { finishTurn(); return; }

    state.gameState = 'ACKNOWLEDGE';

    // Landing is three beats, in this order, and the order is the whole point:
    //
    //   ARRIVE  — the token is down and the camera is on it. The tile names
    //             itself. NOTHING has happened to the player yet.
    //   RESOLVE — the effect fires: coins move, items are granted, the result
    //             card appears.
    //   RESULT  — the card owns the screen for its floor.
    //
    // resolveSpaceEffect() used to be called at the top of this function,
    // before any of that: the coin counter moved, the HUD updated and the item
    // landed in the bag while the token was still mid-hop and, after a junction,
    // while the camera was still travelling. You were told what happened before
    // you could see where you were.
    const spc = SPACE_META[space.type] || SPACE_META.coin;
    const lbl = ActiveMap.has('realms') ? hbdSpaceLabel(p.pos, space.type) : null;
    const tileName = lbl ? lbl.name : (spc.n || space.type.toUpperCase());
    const tileDesc = lbl ? lbl.desc : (SPACE_DESCS[space.type] || '');
    if (ActiveMap.has('realms')) Renderer.updateBiomeVisuals(typeof p.pos === 'number' ? p.pos : 0);
    else Renderer.updateBiomeVisuals(ActiveMap.graph()[p.pos]?.district || 'ring');
    _applyZoneTheme(p);

    // ARRIVE — name the tile you are standing on, and release anything that was
    // held back while the board was moving. Passing an HQ, claiming a bounty and
    // gaining an ally all fire mid-walk; they now arrive here, where the player
    // is looking, instead of over the top of the token they were watching.
    UIManager.flushToasts();
    UIManager.showSpaceInfoCard(tileName, tileDesc, space.type, lbl ? lbl.icon : spc.ic);
    Director.hold('LAND_ARRIVE', () => {
        if (state.gameState !== 'ACKNOWLEDGE') return;

        // RESOLVE — now do the thing. The coins are marked first so the
        // result card can show what the space did as one signed number.
        ModalManager.markLanding(p.id, p.coins, space.type);
        const coinsBefore = p.coins;
        const msg = resolveSpaceEffect(p, space.type, space);
        UIManager.updateUI();
        // null means the effect took the screen for itself (shop, duel, a
        // cinematic) and will drive the rest of the turn.
        if (msg === null) return;

        const goodTypes = ['coin','coin_big','shortcut','cfwd','mystery','truce','gate_open','hq','finish'];
        const badTypes  = ['lose','lose_big','trap','cbwd','magnet','player_trap','anchor_trap','duel'];
        if (goodTypes.includes(space.type))  sfx('land_good');
        else if (badTypes.includes(space.type)) sfx('land_bad');

        // An item pickup renames the card after itself, so this has to be read
        // after the effect has run.
        const ovr       = state.pendingResultOverride; state.pendingResultOverride = null;
        const titleName = ovr ? ovr.title : tileName;
        const iconChar  = ovr ? ovr.icon : (lbl ? lbl.icon : spc.ic);

        // A mystery crate lands and cracks open before the item names itself.
        // The item is already in the bag by now — this is the reveal, not the
        // grant, so an interrupted animation cannot cost anybody anything.
        const unboxAt = state.pendingUnbox; state.pendingUnbox = null;
        const boostAt = state.pendingBoostBurst && space.type === 'boost'; state.pendingBoostBurst = false;
        const thenShow = () => Director.hold('LAND_SETTLE', () => {
            if (state.gameState !== 'ACKNOWLEDGE') return;
            // A full bag: the discard picker is the result card for this space.
            const pick = state.pendingDropPick; state.pendingDropPick = null;
            if (pick) {
                ModalManager.openDropModal(p, pick, 0, 'finish_turn');
                Director.begin('LAND_RESULT');
                return;
            }
            // A plain coin or fine space plays out on the board: the token
            // stands on it, the coins burst (already fired by the effect), the
            // amount shows over it and the HUD counts, then the turn goes on.
            // No card and no tap: the result card used to own the screen for
            // every landing (3 s and a tap on yours, 4 s on each bot's), which
            // made the plainest space in the game the slowest moment of a turn.
            if (QUICK_LANDINGS.has(space.type) && !ovr && !state.pendingForcedMove && !_landmarkOffer) {
                const delta = p.coins - coinsBefore;
                const good = delta > 0;
                UIManager.animateCoinDisplay(p.id, p.coins);
                UIManager.hideSpaceInfoCard();           // the callout names the space itself
                ModalManager.markLanding(-1, 0, null);   // no card will read it
                PassHold.hold(p, {
                    kind: 'land', amount: delta, icon: iconChar, title: titleName,
                    line: delta === 0 && !good && /Shield/.test(msg || '') ? 'Your Shield blocked it.' : '',
                    color: good ? '#fbbf24' : '#f87171', beat: 'LAND_QUICK',
                }, () => {
                    if (!state.gameStarted || state.gameState === 'GAME_OVER') return;
                    resolveMsgModal();
                });
                return;
            }
            // Owner tier: the card is this player's, the opponent gets the
            // headline on their own edge — first line only, so it stays one
            // glanceable strip.
            ModalManager.showMessage(titleName, msg || 'Nothing happens.', iconChar, {
                tier:   'owner',
                ticker: `${p.name}: ${(msg || titleName).split('\n')[0]}`,
            });
            Director.begin('LAND_RESULT');
            if (p.isBot) {
                // No tap is coming, so this floor is the whole readable window.
                Director.hold(space.type === 'boost' ? 'BOOST_RESULT' : 'BOT_RESULT', () => {
                    if (state.gameState === 'ACKNOWLEDGE') resolveMsgModal();
                });
            }
        });
        if (unboxAt) Fx.play('mysteryUnbox', { node: p.pos, seat: p.id }, () => { Renderer.easeBackToFollow(); thenShow(); });
        // The Boost's speed burst is on the board, and the card's backdrop
        // would hide it: the card comes up once its dash is done.
        else if (boostAt) Fx.play('boostBurst', { seat: p.id, node: p.pos }, thenShow);
        else thenShow();
    });
}

// Landings that resolve on the board with no result card (see the landing beat above).
const QUICK_LANDINGS = new Set(['coin', 'coin_big', 'lose', 'lose_big', 'trap']);

export function resolveSpaceEffect(p, spaceType, space) {
    // "The opponent" at two seats. At three or four, each hostile space names
    // the rule it wants (Targeting.js) — this stays only as the fallback for
    // effects that genuinely do not care which rival they mention.
    const opp = Targeting.anyRival(p) || p;
    switch (spaceType) {
        case 'start':      return ActiveMap.isLinear() ? 'Back at the start!' : 'Back at the city start!';
        // Landing here is handled by the win check in _resolveHBDSpace before the
        // space ever resolves; this only fires if something reaches it another way.
        case 'finish':     return 'The Crown!';
        case 'coin': {
            const bonus = _allyPassive(p, 'coin_bonus');
            const pay = BoardEvents.coinPay(3 + bonus);   // Coin Rush doubles it
            earnCoins(p, pay);
            Fx.play('coinPop', { node: p.pos, seat: p.id, big: false });
            if (bonus) Fx.play('buddyPower', { seat: p.id, type: 'vendor', kind: 'coins', amount: bonus });
            _checkContract(p, 'land_coin'); _checkContract(p, 'land_type', 'coin');
            return `+${pay} coins!${bonus ? ' (Vendor +'+bonus+')' : ''}`;
        }
        case 'coin_big': {
            const bonus = _allyPassive(p, 'coin_bonus');
            const pay = BoardEvents.coinPay(8 + bonus);
            earnCoins(p, pay);
            Fx.play('coinPop', { node: p.pos, seat: p.id, big: true });
            if (bonus) Fx.play('buddyPower', { seat: p.id, type: 'vendor', kind: 'coins', amount: bonus });
            _checkContract(p, 'land_coin_big'); _checkContract(p, 'land_type', 'coin_big');
            return `+${pay} coins!${bonus ? ' (Vendor +'+bonus+')' : ''}`;
        }
        // A shield turning a fine into nothing is a good moment too; the seal
        // still stamps, but no coins fall out of it.
        case 'lose':     { Awards.bump(p, 'hazardsHit'); const l = loseCoins(p, BoardEvents.penalty(FINE_AMOUNT));     Fx.play('finePop', { node: p.pos, seat: p.id, big: false, lost: l > 0 }); return l === 0 ? '🛡️ Shielded!' : `-${l} coins!`; }
        case 'lose_big': { Awards.bump(p, 'hazardsHit'); const l = loseCoins(p, BoardEvents.penalty(BIG_FINE_AMOUNT)); Fx.play('finePop', { node: p.pos, seat: p.id, big: true, lost: l > 0 }); return l === 0 ? '🛡️ Shielded!' : `-${l} coins!`; }
        case 'trap':     { Awards.bump(p, 'hazardsHit'); const l = loseCoins(p, BoardEvents.penalty(TRAP_AMOUNT));     Fx.play('finePop', { node: p.pos, seat: p.id, big: false, lost: l > 0 }); return l === 0 ? '🛡️ Shielded!' : `-${l} coins!`; }
        case 'mystery': {
            const ids  = Object.keys(ITEMS);
            const pick = ids[Math.floor(Math.random() * ids.length)];
            const it   = ITEMS[pick];
            const took = tryGrantItem(p, pick);
            _checkContract(p, 'land_type', 'mystery');
            state.pendingUnbox = Renderer.getPos(p.pos).clone();
            // Receiving an item is its own moment — show what it is and what it
            // does, under the item's own name, and make the player confirm it.
            state.pendingResultOverride = { title: `YOU GOT: ${it.name.toUpperCase()}`, icon: it.icon };
            // A full bag hands this beat to the discard picker, which names and
            // describes the item itself — so the card would be a duplicate.
            if (state.pendingDropPick) return '';
            if (!took) return `${it.name} — ${it.desc}\n\nYour bag was full, so it was left behind.`;
            return `${it.name} — ${it.desc}\n\nIt's in your bag. Open 🎒 ITEMS on your turn to use it.`;
        }
        case 'boost': {
            state.rollAgainPending = true; sfx('boost'); haptic([30,50,30]);
            // A speed burst before the re-roll: resolveSpace plays it and
            // raises the card once its dash is done (it fades out under it).
            state.pendingBoostBurst = true;
            _checkContract(p, 'land_type', 'boost');
            return `⚡ BOOST! ${p.name} rolls again!`;
        }
        case 'shortcut': {
            _checkContract(p, 'land_type', 'shortcut');
            if (!_canForceMove()) return _FORCE_SPENT;
            const skip = 3 + Math.floor(Math.random() * 6);
            state.pendingForcedMove = skip;
            state.pendingForcedStyle = 'chute';
            return `🌀 A shortcut! Skipping ahead ${skip} spaces.`;
        }
        // These two used to return null, which meant no notification at all —
        // you were silently moved 10 spaces and only saw wherever you ended up.
        case 'cfwd': {
            if (!_canForceMove()) return _FORCE_SPENT;
            state.pendingForcedMove = 10;
            state.pendingForcedStyle = 'launch';
            return '🚀 LAUNCH! Blasted 10 spaces forward.';
        }
        case 'cbwd': {
            if (!_canForceMove()) return _FORCE_SPENT;
            state.pendingForcedMove = -10;
            state.pendingForcedStyle = 'yank';
            return '🌑 PULLED BACK! Dragged 10 spaces backward.';
        }
        case 'swap_space': {
            // The single most dramatic thing on the board used to be delivered
            // as two `position.copy()` calls and a toast: both tokens simply
            // appeared somewhere else, which reads as a rendering glitch rather
            // than an event. The state swaps here (so the rules stay consistent
            // from this instant) but the MESHES are left where they are and
            // handed to the cinematic, which flies them across itself.
            // Trades places with whoever is winning, not with whoever happens
            // to sit next in the array — see Targeting.js. At two seats these
            // are the same player.
            const mark = Targeting.leadingRival(p) || opp;
            const tmp = p.pos; p.pos = mark.pos; mark.pos = tmp;
            _checkContract(p, 'land_type', 'swap_space');
            haptic([50, 30, 50]);
            _playSwap(p, mark, `🛸 Abducted and re-filed — ${p.name} and ${mark.name} have traded places.`);
            return null;   // the cinematic owns the screen and raises its own card
        }
        case 'anchor_trap': {
            const owner = space?.owner !== undefined ? state.players[space.owner] : null;
            if (owner && owner.id !== p.id) {
                // The Bodyguard says it blocks hits. It used to live entirely
                // inside loseCoins(), so it stopped every fine and did nothing
                // about the one board effect people most expect a bodyguard to
                // handle: being dragged backwards. Spending a charge here is
                // what makes the card honest.
                if (_spendBodyguard(p, 'Anchor')) return `🦺 Bodyguard holds you steady — the Anchor slides off.`;
                if (!_canForceMove()) return _FORCE_SPENT;
                state.pendingForcedMove = -ITEMS.anchor.amount;
                state.pendingForcedStyle = 'drag';
                // Springing it BEFORE the drag is the point: without this the
                // token simply appears five spaces earlier and it is genuinely
                // hard to tell why you moved backwards.
                _playSetPiece(done => Fx.play('anchorSpring', { node: p.pos, seat: p.id }, done),
                              '⚓ ANCHOR', `${owner.name}'s Anchor caught you — dragged back ${ITEMS.anchor.amount} spaces.`, p, 'owner');
                return null;
            }
            return 'Your own Anchor.';
        }
        case 'magnet': {
            // Reaches into the fullest pocket in the game, which at two seats
            // is the only other pocket.
            const mark   = Targeting.richestRival(p) || opp;
            const stolen = Math.min(5, mark.coins);
            loseCoins(mark, stolen); earnCoins(p, stolen);
            _checkContract(p, 'land_type', 'magnet');
            // The satisfying half of a magnet is watching the OTHER number go
            // down, so the coins have to be seen leaving them.
            if (stolen > 0) {
                _playSetPiece(done => Fx.play('magnetPull', { thief: p.id, victim: mark.id, coins: stolen }, done),
                              'MAGNET', `🧲 Pulled ${_coins(stolen)} straight out of ${mark.name}'s pocket.`, p, 'owner');
                return null;
            }
            return `${mark.name} had nothing left to take.`;
        }
        case 'truce': {
            // A truce is a truce with the whole table, not with seat 1.
            state.players.forEach(q => earnCoins(q, 5));
            // The pop is drawn between the two players furthest apart, so the
            // effect still reads as a handshake across the board rather than
            // three overlapping bursts on one tile.
            const near = Targeting.nearestRival(p) || p;
            Fx.play('trucePop', { a: p.pos, b: near.pos });
            _checkContract(p, 'land_type', 'truce');
            return playerCount() > 2 ? 'Everyone gains 5 coins!' : 'Both players gain 5 coins!';
        }
        case 'player_trap': {
            if (space?.owner !== undefined && space.owner !== p.id) {
                const owner = state.players[space.owner];
                const fee   = loseCoins(p, 5);
                if (fee > 0) earnCoins(owner, fee);
                return fee === 0 ? '🛡️ Shielded from Tollbooth!' : `Paid ${fee} coins to ${owner.name}!`;
            }
            return 'Your own Tollbooth.';
        }
        // Landing on an already-broken gate is a non-event, but it still needs
        // real copy — returning '' fell through to the generic "Nothing happens."
        case 'gate': case 'gate_open':
            return ActiveMap.isLinear()
                ? 'The Rift hangs open — you pass straight through.'
                : 'The Gate stands open — you pass straight through.';
        case 'shop': {
            _noteShopVisit(p);
            if (ActiveMap.has('realms')) {
                Fx.play('shopGlow', { node: p.pos });
            Director.hold('SHOP_OPEN', () => openShop(hbdShopKey(p.pos), 1.0)); return null;
            }
            const gNode   = ActiveMap.graph()[p.pos];
            const distKey = gNode?.shopDistrict || 'ring';
            const disc    = distKey === 'ba' ? BA_DISCOUNT : 1.0;
            Fx.play('shopGlow', { node: p.pos });
            Director.hold('SHOP_OPEN', () => openShop(distKey, disc)); return null;
        }
        case 'plinth': {
            // Landing exactly on it. The pass-through step above only fires
            // while there are steps LEFT, so the one case it cannot cover is
            // stopping dead on the Office — which, on a board scored in Stars,
            // is the last place the offer may go missing.
            const region = ActiveMap.regionName(ActiveMap.regionOf(p.pos));
            if (!Stars.isLiveOffice(p.pos)) {
                _checkContract(p, 'visit_plinth');
                return `⭐ The ${region} Office, standing empty.\n${Stars.statusLine()}.`;
            }
            _checkContract(p, 'visit_plinth');
            // Rule 6 has to be SAID, and on a landing it is said with a card
            // rather than a toast — walking all the way here and being told
            // nothing is the one moment on the board that would read as a bug.
            const price = Stars.priceFor(p);
            if (p.coins < price) {
                return `⭐ The Star is here — and the bond is ${price}.\n` +
                       `You are carrying ${p.coins}. The trip was the gamble.`;
            }
            _offerStar(p, p.pos, () => Director.hold('POST_RESULT', finishTurn));
            return null;
        }
        case 'hq': {
            const gNode  = ActiveMap.graph()[p.pos];
            const dist   = gNode?.district;
            const isGM   = gNode?.isGrandMall;
            _onDistrictHQReached(p, dist);
            if (isGM) { _noteShopVisit(p); Director.hold('SHOP_OPEN', () => openShop('shop', GRAND_MALL_DISCOUNT)); }
            const hqInfo = HQ_META[dist] || { name: 'HQ', icon: '🏛️' };
            const visits = p.districtsVisited[dist] || 1;
            const bonus  = visits <= 1 ? DISTRICT_HQ_FIRST_BONUS : DISTRICT_HQ_REVISIT_BONUS;
            return `${hqInfo.icon} ${hqInfo.name}! +${bonus} coins${isGM ? ' · Grand Mall opens!' : ''}`;
        }
        case 'lighthouse': {
            const n = Tide.lighthouseCoins();
            earnCoins(p, n);
            Fx.play('coinPop', { node: p.pos, seat: p.id, big: true });
            return `🗼 Lantern Rock! +${n} coins. The boat can take you to any island.`;
        }
        case 'landmark': {
            // Tidal Isles (core/Landmarks.js): buy it, or pay a rival's toll or
            // buy them out. A person chooses on the card after this one; a bot
            // decides here.
            const I = Landmarks.info(p.pos), k = Landmarks.kindFor(p, p.pos);
            if (k === 'own') return `${I.icon} ${Landmarks.describe(p.pos, p)}`;
            if (p.isBot) {
                const bid = Landmarks.botBid(p, p.pos);
                const r = bid !== null ? Landmarks.buy(p, p.pos, bid) : null;
                if (r) {
                    _landmarkBought(p, p.pos, r);
                    return `${I.icon} ${p.name} bought the ${I.name}${r.from !== null ? ` from ${state.players[r.from].name}` : ''} for ${r.price}.`;
                }
                if (k === 'toll') { const t = _payLandmarkToll(p, p.pos, true); return `${I.icon} ${t.line}`; }
                return `${I.icon} ${Landmarks.describe(p.pos, p)}`;
            }
            if (Landmarks.canBuy(p, p.pos)) { _landmarkOffer = p.pos; return `${I.icon} ${Landmarks.describe(p.pos, p)}`; }
            if (k === 'toll') { const t = _payLandmarkToll(p, p.pos, true); return `${I.icon} ${t.line}`; }
            return `${I.icon} ${Landmarks.describe(p.pos, p)} You need ${Landmarks.minPrice(p.pos)} coins to buy it.`;
        }
        case 'duel': {
            _checkContract(p, 'land_type', 'duel');
            // Stepping into the ring pays a stake FIRST. A player on zero coins
            // used to meet a bet screen with every option disabled and no close
            // button — a hard lock, and the one place on the board where being
            // broke stopped the game rather than just costing you.
            earnCoins(p, DUEL_STAKE);
            Fx.play('coinPop', { node: p.pos, seat: p.id, big: false });
            UIManager.updateUI();
            UIManager.toast(`⚔️ Ante up! +${DUEL_STAKE} coins to bet with.`, '#fbbf24', { urgent: true });
            // Stage it. The bet picker used to appear with no lead-in at all,
            // which made the biggest voluntary risk on the board feel like a
            // form. This costs nothing: the minigame follows either way.
            // The challenger is picked ONCE, here, and remembered on state.
            // The bet screen, the face-off and the payout all read that one
            // field — recomputing "the opponent" in each of them was safe at
            // two seats and would let a duel pay out against a different
            // player than the one it staged at four.
            const foe = Targeting.nearestRival(p) || opp;
            state.pendingDuelTarget = foe.id;
            // Two bots: nobody needs to watch it. No face-off camera, no
            // minigame — the bot-duel card tells it (_startDuel → _botDuel).
            if (_botOnlyDuel(p, foe)) { _startDuel(p, Bot.duelBet(p, foe)); return null; }
            Fx.play('duelFaceoff', { a: p.id, b: foe.id }, () => {
                Renderer.easeBackToFollow();
                if (state.gameState !== 'ACKNOWLEDGE') return;
                if (p.isBot) _startDuel(p, Bot.duelBet(p, foe));
                else Director.hold('DUEL_OPEN', () => _openDuelModal(p));
            });
            return null;
        }
        default: return '';
    }
}

// Play a set piece that OWNS the screen, then raise its card. The caller has
// already applied the effect to the game state, so the rules are consistent from
// the moment the animation starts — the animation is a retelling, never the
// source of truth. Whatever happens, the camera comes back and the turn carries
// on from the card.
//
// `run(done)` is the animation; `done` must be called exactly once.
function _playSetPiece(run, title, message, p, tier) {
    let finished = false;
    const finish = () => {
        if (finished) return;
        finished = true;
        SetPieces.clearSetPieces();
        Renderer.easeBackToFollow();
        UIManager.updateUI();
        if (state.gameState !== 'ACKNOWLEDGE') return;
        ModalManager.showMessage(title, message, '', { tier: tier || 'owner',
            ticker: `${p.name}: ${message.split('\n')[0]}` });
        Director.begin('LAND_RESULT');
        if (p.isBot) {
            Director.hold('BOT_RESULT', () => {
                if (state.gameState === 'ACKNOWLEDGE') resolveMsgModal();
            });
        }
    };
    try { run(finish); } catch (e) { console.error('[SetPiece] failed:', e); finish(); }
}

// Run the abduction and raise the card when the saucer has gone. Shared by the
// SWAP ZONE space and the Swap item, because they are the same event and should
// not look like two different ones.
//
// It is a SHARED-tier card: a swap happens TO both players, so both need to
// read the outcome, not just whoever triggered it.
function _playSwap(p, opp, message) {
    Fx.play('swap', { a: p.id, b: opp.id }, () => {
        // Belt and braces: whatever the animation did, the tokens end on their
        // own seats on their new spaces. An interrupted cinematic must not
        // leave the board lying. (This used to copy the bare node centre:
        // both tokens at y 0, inside the tile, and on top of anyone else there.)
        Renderer.placeToken(p, p.pos);
        Renderer.placeToken(opp, opp.pos);
        // No snap: the follow camera eases from the saucer's last shot to the
        // mover's new space (endSwapCinematic handed it back).
        Renderer.easeBackToFollow();
        UIManager.updateUI();
        if (state.gameState !== 'ACKNOWLEDGE') return;
        ModalManager.showMessage('SWAP ZONE', message, '🛸', { tier: 'shared', kind: 'swap_space', coins: 0 });
        Director.begin('LAND_RESULT');
        if (p.isBot) {
            Director.hold('BOT_RESULT', () => {
                if (state.gameState === 'ACKNOWLEDGE') resolveMsgModal();
            });
        }
    });
}

// ---- Forced movement helpers (graph-aware) ----

const _FORCE_SPENT = '💫 Still spinning from the last jump, so this space has no pull on you this time.';
function _canForceMove() { return _forcedMovesThisTurn < 1; }

// Where a forced move ends, and every space it passes on the way (start and
// end included, so another phone can draw the same road). The rules are the
// ones the walk and the teleport used before the move was animated:
//
//   Hundred Block Dash: clamped to the board; a forward move stops at a Rift
//   that is still shut and banks the steps it ate, exactly as _movePlayerHBD.
//   City Circuit: forward follows next[0] and steps over junction nodes;
//   backward counts back along the ordered ring.
//
// One change from the walk: a token flying past an Item Shop on Hundred Block
// Dash is not offered a pass-through stop (City Circuit never offered one on a
// forced move). It is a launch, not a stroll.
function _forcedPlan(p, steps) {
    const path = [p.pos];
    if (ActiveMap.isLinear()) {
        const cfg = state.hbd || HBD_DEFAULT_CONFIG;
        let target = Math.max(0, Math.min(cfg.finish, p.pos + steps));
        let gateSteps = 0;
        if (!state.gateOpen && steps > 0 && p.pos < cfg.gatePos && target >= cfg.gatePos) {
            gateSteps = target - cfg.gatePos;
            target = cfg.gatePos;
        }
        const dir = Math.sign(target - p.pos);
        for (let i = p.pos + dir; dir && i !== target + dir; i += dir) path.push(i);
        return { to: target, path, gateSteps };
    }
    let cur = p.pos;
    if (steps >= 0) {
        for (let left = steps; left > 0; left--) {
            const gn = ActiveMap.graph()[cur];
            if (!gn) break;
            const nextId = gn.next[0];
            cur = ActiveMap.isJunction(nextId) ? ActiveMap.graph()[nextId].next[0] : nextId;
            path.push(cur);
        }
    } else {
        const ring = ActiveMap.ordered();
        let idx = ring.indexOf(p.pos);
        if (idx < 0) idx = 0;
        for (let left = -steps; left > 0; left--) {
            idx = (idx - 1 + ring.length) % ring.length;
            path.push(ring[idx]);
        }
        cur = ring[idx];
    }
    return { to: cur, path, gateSteps: 0 };
}

// Play the space's set piece, THEN move the rules and resolve where it landed.
// p.pos changes only when the token is down, so a snapshot taken mid-flight
// still says where it took off from. `land` runs exactly once.
function _forcedTravel(p, steps, style) {
    const plan = _forcedPlan(p, steps);
    const from = p.pos;
    const realmBefore = ActiveMap.isLinear() ? getRealmForSpace(from).key : null;
    let landed = false;
    const land = () => {
        if (landed) return;
        landed = true;
        p.prevPos = plan.path.length > 1 ? plan.path[plan.path.length - 2] : from;   // as a walk leaves it
        p.pos = plan.to;
        Renderer.placeToken(p, plan.to);
        UIManager.updateUI();
        if (ActiveMap.isLinear()) {
            _pendingStepsAfterGate = plan.gateSteps;
            _announceRealmChange(p, realmBefore);
            _resolveHBDSpace(p);
        } else {
            resolveSpace(p);
        }
    };
    if (plan.to === from) { land(); return; }
    state.gameState = 'MOVING';
    UIManager.whenToastsClear(() => {
        try { Fx.play('forcedTravel', { seat: p.id, to: plan.to, path: plan.path, style: style || 'drag' }, land); }
        catch (e) { console.error('[forcedTravel] failed:', e); SetPieces.clearSetPieces(); land(); }
    });
}


// Coin gains/losses live in Economy.js (earnCoins / loseCoins).

// ============================================================
// TURN COMPLETION
// ============================================================

export function resolveMsgModal() {
    if (state.msgModalResolving) return;
    state.msgModalResolving = true;
    // A human tapping CONTINUE has read it — compress what's left of the floor
    // rather than ignoring it, so the next scene still can't render underneath.
    Director.ack();
    ModalManager.closeAllModals();
    UIManager.hideSpaceInfoCard();
    if (state.gameState === 'GAME_OVER') return;
    if (state.gameState === 'MINIGAME_ACK') {
        Director.hold('POST_MINIGAME', () => {
            state.activePlayer = state.lastMinigameWinner >= 0 ? state.lastMinigameWinner : (state.activePlayer+1)%playerCount();
            state.lastMinigameWinner = -1;
            state.lastMinigameTied   = false;
            proceedTurn();
        });
        return;
    }
    state.gameState = 'ACKNOWLEDGE';
    // A forced move waited for this acknowledgement — now do the moving, and
    // let the space it lands on resolve normally.
    if (state.pendingForcedMove) {
        const steps = state.pendingForcedMove;
        const style = state.pendingForcedStyle;
        state.pendingForcedMove = 0;
        state.pendingForcedStyle = '';
        const mover = state.players[state.activePlayer];
        _forcedMovesThisTurn++;
        Director.hold('POST_RESULT', () => {
            state.msgModalResolving = false;
            _forcedTravel(mover, steps, style);
        });
        return;
    }
    // Tidal Isles: landed on a rival's landmark with the price in hand.
    if (_landmarkOffer) {
        const id = _landmarkOffer; _landmarkOffer = null;
        state.msgModalResolving = false;
        const p = state.players[state.activePlayer];
        const end = () => { state.gameState = 'ACKNOWLEDGE'; Director.hold('POST_RESULT', finishTurn); };
        _offerLandmark(p, id, 'land', {
            buy: r => {
                _landmarkBought(p, id, r);
                const I = Landmarks.info(id);
                UIManager.toast(`\uD83D\uDEA9 ${p.name} bought the ${I.name}${r.from !== null ? ` from ${state.players[r.from].name}` : ''} for ${r.price}.`, Landmarks.hexOf(p.id));
                end();
            },
            toll: Landmarks.kindFor(p, id) === 'toll' ? () => {
                const t = _payLandmarkToll(p, id, true);
                UIManager.toast(`${Landmarks.info(id).icon} ${t.line}`, Landmarks.hexOf(t.owner));
                end();
            } : null,
            skip: end,
        });
        return;
    }
    // Beat: the board on its own for a moment before the turn moves on.
    Director.hold('POST_RESULT', finishTurn);
}

// ---- Tidal Isles' landmarks: the card and its answers --------------------------
let _landmarkOffer = null;      // a landing's node, waiting for the landing card's CONTINUE
let _lmPending = null;          // { node, seat, hand: { buy(r), toll()|null, skip() } }

// The buy card: the least price (the price, or one over the last price paid),
// up to every coin they hold. A rival's landmark also offers PAY TOLL.
function _offerLandmark(player, id, when, hand) {
    const c = Landmarks.cfg();
    const toll = hand.toll ? (when === 'land' ? c.landToll : c.passToll) : 0;
    _lmPending = { node: id, seat: player.id, hand };
    state.gameState = 'ACKNOWLEDGE';
    ModalManager.showLandmarkOffer(player, id, { min: Landmarks.minPrice(id), max: player.coins, toll, when });
}

// After a purchase: the coins go to the flag (and to the owner bought out),
// the flag changes, the purses update.
function _landmarkBought(player, id, r) {
    Fx.play('landmarkCoins', { node: id, seat: player.id, owner: r.from, amount: r.price });
    Fx.play('landmarkFlag', { node: id, seat: player.id });
    UIManager.animateCoinDisplay(player.id, player.coins);
    if (r.from !== null && state.players[r.from]) UIManager.animateCoinDisplay(r.from, state.players[r.from].coins);
    UIManager.updateUI();
}
function _landmarkCallout(player, id, r) {
    const I = Landmarks.info(id), from = r.from !== null ? state.players[r.from] : null;
    return { kind: 'landmark', amount: -r.price, icon: I.icon, title: I.name.toUpperCase(), beat: 'PASS_LANDMARK',
             line: from ? `${player.name} bought it from ${from.name}.` : `${player.name}\u2019s flag goes up.`, color: Landmarks.hexOf(player.id) };
}
// A toll paid: the coins go to the flag; returns { owner, paid, line }.
function _payLandmarkToll(player, id, landed) {
    const r = Landmarks.payToll(player, id, landed);
    if (r.paid > 0) Fx.play('landmarkCoins', { node: id, seat: player.id, owner: r.owner, amount: r.paid });
    const owner = state.players[r.owner];
    UIManager.animateCoinDisplay(player.id, player.coins);
    if (owner) UIManager.animateCoinDisplay(owner.id, owner.coins);
    UIManager.updateUI();
    const I = Landmarks.info(id);
    const line = r.blocked ? `${owner ? owner.name + '\u2019s' : 'The'} ${I.name}: toll blocked!`
        : `${owner ? owner.name + '\u2019s' : 'The'} ${I.name}: -${r.paid} toll to ${owner ? owner.name : 'its owner'}.`;
    return { owner: r.owner, paid: r.paid, blocked: r.blocked, line };
}
// The same, in passing: the token stands on it while it pays.
function _landmarkToll(player, id, landed, cont) {
    const t = _payLandmarkToll(player, id, landed), I = Landmarks.info(id);
    PassHold.hold(player, { kind: 'toll', amount: -t.paid, icon: I.icon, title: I.name.toUpperCase(), beat: 'PASS_LANDMARK',
        line: t.blocked ? 'Toll blocked.' : `Toll to ${state.players[t.owner] ? state.players[t.owner].name : 'its owner'}.`,
        color: Landmarks.hexOf(t.owner) }, cont);
}

/** BUY on the landmark card, at the price picked there (checked again here). */
export function landmarkOfferBuy(price) {
    const pend = _lmPending; _lmPending = null;
    ModalManager.closeAllModals();
    if (!pend) return;
    const p = state.players[pend.seat];
    const r = p ? Landmarks.buy(p, pend.node, price) : null;
    if (r) pend.hand.buy(r);
    else if (pend.hand.toll) pend.hand.toll();
    else pend.hand.skip();
}
/** NOT NOW (an unowned one) or PAY TOLL (a rival's). */
export function landmarkOfferSkip() {
    const pend = _lmPending; _lmPending = null;
    ModalManager.closeAllModals();
    if (!pend) return;
    if (pend.hand.toll) pend.hand.toll(); else pend.hand.skip();
}

// Board progress as 0..1, so one chart shape works for both maps.
function _progressOf(p) {
    if (ActiveMap.isLinear()) {
        const fin = (state.hbd || HBD_DEFAULT_CONFIG).finish || 99;
        return typeof p.pos === 'number' ? Math.max(0, Math.min(1, p.pos / fin)) : 0;
    }
    const i = ActiveMap.ordered().indexOf(p.pos);
    const lapProgress = i < 0 ? 0 : i / (ActiveMap.ordered().length - 1);
    // City Circuit loops, so add completed laps to keep the line monotonic.
    return p.fullCircuitsCompleted + lapProgress;
}

function _recordTurn() {
    state.history.push({
        turn:  state.totalTurns,
        // The round this turn belonged to. City Circuit is scored on coins and
        // played in rounds, so its end-of-match chart plots the coin totals at
        // each round boundary — board position on a lap map says very little
        // about who is winning.
        round: state.currentRound || 0,
        prog:  state.players.map(_progressOf),
        coins: state.players.map(p => p.coins),
    });
    // A long City Circuit match could otherwise grow this unbounded.
    if (state.history.length > 400) state.history.shift();
}

export function finishTurn() {
    if (!_rollAgainActive) {
        state.totalTurns++;
        _tickAllyTurns(state.activePlayer);
        _recordTurn();
    }
    _rollAgainActive = false;

    if (state.rollAgainPending) {
        state.rollAgainPending = false;
        state.rollAgainSamePlayer = true;
        _rollAgainActive = true; // next finishTurn skips totalTurns++ so minigame count isn't skewed
        proceedTurn(); // let the player re-roll; minigame check fires after that turn completes
        return;
    }
    state.rollAgainSamePlayer = false;
    state.activePlayer = (state.activePlayer + 1) % playerCount();
    maybeTriggerMinigame();
}

export function maybeTriggerMinigame() {
    if (state.totalTurns > 0 && state.totalTurns % turnsPerRound(playerCount()) === 0) {
        if (ActiveMap.has('roundLimit')) {
            state.currentRound++;
            _onRoundEnd();
            if (state.currentRound >= _cityRounds()) {
                // Last round: an ally that just landed can never be claimed, so
                // do not stop the match to announce it.
                state.pendingAllyReveal = null;
                Renderer.removeAllyMarker();
                state.allyOnMap = null;
                // Beat: the board is allowed to breathe before the minigame
                // takes the screen. Without this the payoff for the turn that
                // just happened is cut off mid-read.
                Director.hold('PRE_MINIGAME', () => _runRoundContest(winnerId => {
                    _resolveMinigameResult(winnerId);
                    // The match is over from here. Left in MINIGAME_ACK (or,
                    // online, whatever the round left it in), a CONTINUE on the
                    // result card in the beat before the win screen started a
                    // new turn behind it: next player up, roll controls live,
                    // a match save written for a match that had ended.
                    state.gameState = 'GAME_OVER';
                    Director.hold('WIN_SCREEN', calculateWinner);
                }));
                return;
            }
        }
        // The buddy report used to be raised HERE, holding the minigame back at
        // the close of the round. It now waits for the start of the next round —
        // the minigame is the round's payoff and should not be queued behind
        // news about the round that has not started yet, and a card read four
        // turns before anybody can act on it is a card people forget.
        // Decide the pair BEFORE the banner so it can name them, and hand the
        // same pair to the contest — deriving it twice would risk the banner
        // and the game disagreeing about who is playing.
        // Offline this names the two who are about to play. Online everybody
        // plays, so the banner names the table.
        // EVERYBODY IS IN THE ROUND.
        //
        // This used to pick two of the table by rotation and leave the rest
        // watching, because every game was built for two. The round is now one
        // LIVE game with every seat in it at the same time, so the roster is
        // simply the table.
        const pair = state.players.map((_, i) => i);
        // Decided here, before the banner, so the banner can say so; the
        // contest asks again and gets the same answer (DoubleCoins.decide).
        UIManager.announceMinigameIncoming(pair, DoubleCoins.decide());
        Director.hold('PRE_MINIGAME', () =>
            _runRoundContest(winnerId => _resolveMinigameResult(winnerId), pair));
    } else {
        Director.hold('TURN_HANDOFF', proceedTurn);
    }
}

// The buddy report. Once per round, before the minigame takes the screen, say
// what the buddy situation is and WAIT for a press.
//
// This started as an arrival-only card: it fired on the one round a buddy
// spawned and never again, so a buddy could sit on the board for the rest of
// the match with nobody reminded it was there, and a buddy at your side could
// expire without warning. Now it reports every round there is anything to
// report — who is on the board, where, how many rounds before they leave, and
// what each player is holding with the turns left on it. Both players are about
// to race for the same buddy, so it is a shared card.
// The round's contest between two players.
//
// OFFLINE this is the minigame, exactly as it always was.
//
// ONLINE it is not — yet. All 22 minigames are 1v1 split-screen games that
// read local touches and simulate locally; making them play across devices is
// Phase C (docs/MULTIPLAYER_PLAN.md), and it is a bigger job than the whole
// board was. Launching one anyway would put a playable game on the host's
// phone and a frozen board on everybody else's, which is worse than not
// launching it: a client would hang at every round end with nothing to press.
//
// So online, the round is decided by a draw between the two players whose turn
// it is in the rotation, announced as exactly that. The board match is whole
// and playable end to end; the round's payoff is honest about being a
// placeholder rather than pretending to be a contest of skill.
function _runRoundContest(done, pair) {
    // ACROSS PHONES, EVERYBODY PLAYS.
    //
    // Offline the round is a duel between two of the seats, picked by rotation,
    // because the game is one screen two people share and a third person has
    // nowhere to put their hands. A parallel game has no such limit: four
    // solitaires run as happily as two, so the reason for the pairing is gone
    // and sitting two of four players out of every round would be a rule kept
    // only out of habit.
    const seats = pair || state.players.map((_, i) => i);
    // DOUBLE COINS. Only the round's own minigame is ever rolled — a duel and a
    // buddy fight settle their own stakes. Online this runs on the host alone:
    // a client never reaches the round contest, it is told.
    const double = DoubleCoins.decide();
    _contest(seats, winner => {
        _lastRoundDoubled = double;
        DoubleCoins.finish();
        done(winner);
    }, {
        title: '🎲 ROUND DRAW',
        award: true,
        double,
    });
}

// Whether the round game that just finished paid double, for its result card.
let _lastRoundDoubled = false;

/** Exported for the probe, which runs a round's minigame without playing a round. */
export function runRoundContest(done, pair) { _runRoundContest(done, pair); }

// The HUD after a top-up: the wallets moved outside the usual paths.
function _refreshWallets() {
    state.players.forEach((p, i) => UIManager.animateCoinDisplay(i, p.coins));
    UIManager.updateUI();
}

// EVERY route into a minigame goes through here.
//
// There are three — the round-end contest, a Duel space, and a fight over a
// Buddy — and online mode has to intercept all three, not one. Handling only
// the round-end one is what left a networked match frozen on MINIGAME_INTRO
// the first time anybody landed on a Duel tile: the host launched a real 1v1
// split-screen game, every phone showed the intro card, and nothing could
// finish it. qa/net.js caught it as a stall.
//
// `opts.award` pays the standard minigame reward, which the round-end contest
// does and the other two do not — a duel settles its own wager and a buddy
// fight hands over the buddy.
// How a networked round is actually played, registered by src/net at startup.
//
// Deliberately a hook rather than an import. Everything under src/net knows
// about src/core; nothing under src/core knows about src/net, which is what
// lets the whole board be played, tested and reasoned about offline. A direct
// import here would invert that for one function.
//
// It is handed the seats, and calls back with the winning seat.
let _onlineContest = null;
export function setOnlineContest(fn) { _onlineContest = fn; }

// Who actually played the last contest.
//
// Offline this is MinigameManager's roster, because the manager ran the game
// and knows. Online it did not: the round is run by src/net and the manager's
// roster is still whatever it was left at — which is [0, 1], so a four-player
// online round would have broken the streaks of two players who had just won
// it and left the other two untouched.
let _lastContestSeats = null;

function _contest(pair, done, opts = {}) {
    _lastContestSeats = pair.slice();
    if (state.playStyle !== 'online') {
        _trimMgBag();   // HBD's cut (no Bowling, Brainrot Tower, Mini Golf): config/MinigameRoster.js
        // ONE GAME, EVERY SEAT IN IT, EVERYBODY PLAYING AT ONCE.
        //
        // This used to branch at three seats into RoundFormat — a bracket of
        // 1v1 legs, or a relay of solo turns. Both were answers to "everybody
        // plays" and both got "nobody waits" wrong: a bracket has two people
        // watching for two thirds of the round and a relay has three.
        //
        // There is no branch now. The draw bag above two seats holds only LIVE
        // games (MG_PROFILE.live — games whose code actually has N slots), so
        // the round is simply that game with every seat in it. A duel or a
        // buddy fight still passes an explicit pair and still gets a two-slot
        // game, which is right: those ARE between two people.
        if (!opts.double) {
            DoubleCoinsUI.setIntroBadge(false);
            MinigameManager.trigger(done, pair);
            return;
        }
        // A doubled game: the badge on the card, the win toast's figure
        // doubled, and the top-up paid the moment the scoreboard goes up so
        // its cards can show the sum. Settled again at the end in case the
        // scoreboard never appeared.
        DoubleCoins.armOffline(pair);
        DoubleCoinsUI.setIntroBadge(true);
        setMinigameRewardScale(DoubleCoins.DOUBLE_MULT);
        DoubleCoinsUI.watchScoreboard(() => {
            const paid = DoubleCoins.topUpOffline();
            if (paid) _refreshWallets();
            return paid;
        }, slot => MinigameManager.seatFor(slot));
        MinigameManager.trigger(winner => {
            DoubleCoinsUI.unwatch();
            DoubleCoinsUI.setIntroBadge(false);
            setMinigameRewardScale(1);
            if (DoubleCoins.disarmOffline()) _refreshWallets();
            done(winner);
        }, pair);
        return;
    }

    // A game the whole table can actually play. The parallel games never let
    // one player's half touch another's, so every phone runs the same challenge
    // from the same seed and the scores are compared — which is both playable
    // across devices and the only version that works at four seats.
    if (_onlineContest) {
        const started = _onlineContest(pair, (winner, table) => {
            if (opts.award) {
                state.players[winner].mgWins++;
                // PAID BY PLACE, the same ladder the shared-screen rounds use.
                // The online round has a real table of scores, so the ranking
                // is the honest one rather than "winner and everybody else".
                const seats = Array.isArray(table) && table.length
                    ? table.map(t => t.seat) : pair.slice();
                const scores = Array.isArray(table) && table.length
                    ? table.map(t => Number(t.score) || 0)
                    : pair.map(id => (id === winner ? 1 : 0));
                const coins = MinigameManager.placeCoins(scores);
                // A double coins game pays the ladder twice. The host decided
                // it and told every phone in the round's announcement.
                const m = opts.double ? DoubleCoins.DOUBLE_MULT : 1;
                seats.forEach((seat, i) => {
                    if (coins[i] > 0 && state.players[seat]) earnCoins(state.players[seat], coins[i] * m);
                });
            }
            UIManager.updateUI();
            // The same hand-back the shared-screen round makes
            // (MinigameManager's endMinigame): the result card's CONTINUE reads
            // MINIGAME_ACK as "the winner goes first, no turn is spent". Without
            // it every online round fell through to finishTurn — a turn counted
            // that nobody played, and the next seat up instead of the winner the
            // card had just named.
            state.gameState = 'MINIGAME_ACK';
            state.lastMinigameWinner = winner;
            done(winner);
        }, opts);
        if (started) return;
    }

    // No networked game available — the old draw, kept as the fallback so a
    // registry change can never leave a networked round with no way to finish.
    // Names everybody in it, not the first two: online rounds are the whole
    // table now, and a card reading "Ana vs Mo" in a four-player match would be
    // wrong about who just lost.
    const who = pair.map(id => state.players[id].name).join(' · ');
    const winner = pair[Math.floor(Math.random() * pair.length)];
    ModalManager.showMessage(
        opts.title || '🎲 DRAW',
        `${who} — ${state.players[winner].name} takes it.${opts.double ? ' 🪙 Double coins — every payout ×2!' : ''}`,
        '🎲', { tier: 'shared', kind: 'minigame', coins: 0 });
    if (opts.award) {
        state.players[winner].mgWins++;
        // No game was played, so there is no ranking to pay from — the winner
        // takes first place and the rest share what is left, which is what the
        // ladder does with a result it cannot rank.
        const coins = MinigameManager.placeCoins(pair.map(id => (id === winner ? 1 : 0)));
        const m = opts.double ? DoubleCoins.DOUBLE_MULT : 1;
        pair.forEach((seat, i) => {
            if (coins[i] > 0 && state.players[seat]) earnCoins(state.players[seat], coins[i] * m);
        });
    }
    UIManager.updateUI();
    Director.hold('POST_RESULT', () => {
        ModalManager.closeAllModals();
        state.gameState = 'MINIGAME_ACK';          // as above: no turn spent
        state.lastMinigameWinner = winner;
        done(winner);
    });
}

function _afterAllyReveal(then) {
    const reveal = state.pendingAllyReveal; state.pendingAllyReveal = null;
    const rep    = buddyReport();
    state.pendingBuddyDeparture = null;
    const anythingToSay = rep.onMap || rep.departed || rep.held.some(h => h.buddies.length);
    if (!anythingToSay) { then(); return; }

    const resume = () => {
        SetPieces.clearSetPieces();
        Renderer.endCinematic();
        then();
    };
    // The camera swoops to the tile under the card, so "near the Back Alley" is
    // backed by actually seeing it. Only for a NEW arrival — flying to the same
    // tile every round for a buddy nobody has claimed is noise.
    // A NEW buddy gets its own beat first: the camera holds on them under a
    // banner that names them and where they are, long enough to read, and only
    // then does the report card come up and ask for a press.
    if (reveal && state.allyOnMap && state.allyOnMap.nodeId === reveal.nodeId) {
        Fx.play('buddyAppear', { node: reveal.nodeId, type: reveal.allyType }, () => {});
        Director.hold('BUDDY_ARRIVAL', () => UIManager.showBuddyReport(rep, true, resume));
        return;
    }
    UIManager.showBuddyReport(rep, !!reveal, resume);
}

function _resolveMinigameResult(winnerId) {
    state.mgContext = null;
    let msg, icon;
    // Read BEFORE the branch below clears it: the Shard grant further down asks
    // the same question, and by then the flag has already been reset.
    const tied = state.lastMinigameTied;
    if (state.lastMinigameTied) {
        state.lastMinigameTied = false;
        msg = playerCount() > 2
            ? `It's a tie! Everyone got coins — ${state.players[winnerId].name} goes first!`
            : `It's a tie! Both players got coins — ${state.players[winnerId].name} goes first!`;
        icon = '🪙';
    } else {
        msg = `${state.players[winnerId].name} wins — they roll first next turn!`;
        icon = '🏆';
    }
    if (_lastRoundDoubled) msg += ' 🪙 Double coins round — every payout ×2.';
    _lastRoundDoubled = false;
    // Track consecutive wins for contracts. Only the two who actually played
    // move: in a three- or four-player match the spectators neither won nor
    // lost, and breaking their streak for a game they were not in is wrong.
    const played = _lastContestSeats && state.playStyle === 'online'
        ? _lastContestSeats : MinigameManager.roster();
    played.forEach(seat => {
        const q = state.players[seat];
        if (!q) return;
        if (seat === winnerId) q.consecutiveMgWins++;
        else q.consecutiveMgWins = 0;
    });
    if (ActiveMap.has('bounties')) {
        _checkContract(state.players[winnerId], 'win_minigame');
        _checkContract(state.players[winnerId], 'win_minigames', null, state.players[winnerId].consecutiveMgWins);
    }
    // The Shard is granted BEFORE the card goes up, so the card's own toast
    // queue carries "took a Shard" in the same beat as "wins the round" rather
    // than a beat behind it. A redemption raises its own set piece, which sits
    // behind the result card and plays as it is dismissed.
    if (Stars.enabled() && !tied) _awardShard(state.players[winnerId], 'minigame');
    ModalManager.showMessage('MINIGAME OVER', msg, icon, { tier: 'shared', kind: 'minigame', coins: 0 });
    Fx.play('mgResult', { seat: winnerId, played: played.filter(s => state.players[s]), tied: !!tied });
    Renderer.startPostMinigameFlyover(() => { state.cameraState = 'FOLLOW'; });
    if (ActiveMap.has('roundLimit')) UIManager.updateRoundCounter(state.currentRound, _cityRounds());
    // Nobody is going to press CONTINUE for a bot, so the card dismisses
    // itself in any match where no human is watching for it.
    if (state.players.every(pl => pl.isBot) || (playerCount() === 2 && state.players[1].isBot)) {
        Director.hold('BOT_RESULT', () => { if (state.gameState === 'MINIGAME_ACK') resolveMsgModal(); });
    }
    // Reset per-round state
    state.investorUsedThisRound = state.players.map(() => false);
    state.players.forEach(p => { p.coinsEarnedThisRound = 0; p.shopsVisitedThisLap = 0; p.cabbieUsedThisRound = false; });
}

// Exported because it is a real lifecycle step — round-end interest, the buddy
// expiry clock and the next spawn all hang off it — and the buddy probe needs to
// advance rounds without playing four minigames to get there.
export function onRoundEnd() { _onRoundEnd(); }

function _onRoundEnd() {
    // Round-total contract (c25) — checked before _resolveMinigameResult clears
    // the per-round tally.
    state.players.forEach(p => _checkContract(p, 'earn_coins_round', null, p.coinsEarnedThisRound));
    // Tidal Isles: every landmark pays its owner (core/Landmarks.js). One line
    // for the round, not a pop-up per player.
    {
        const rent = Landmarks.payRent();
        if (rent.length) {
            const by = {};
            rent.forEach(r => { by[r.seat] = (by[r.seat] || 0) + r.amount; Fx.play('landmarkCoins', { node: r.node, seat: null, owner: r.seat, amount: r.amount }); });
            UIManager.toast('\uD83D\uDEA9 Landmark rent: ' + Object.entries(by).map(([s, n]) => `${state.players[s].name} +${n}`).join(', '), '#fbbf24');
            UIManager.updateUI();
        }
    }
    // Banker ally: interest on coins
    state.players.forEach(p => {
        const bankerIdx = p.allies.findIndex(a => a.type === 'banker');
        if (bankerIdx >= 0) {
            const interest = Math.floor(p.coins / BANKER_PER);
            if (interest > 0) {
                earnCoins(p, interest);
                UIManager.toast(`💼 Banker: +${_coins(interest)} interest!`, '#fbbf24');
                Fx.play('buddyPower', { seat: p.id, type: 'banker', kind: 'interest', amount: interest });
            }
        }
    });
    // A buddy left waiting on the board runs out of patience. Without this the
    // board buddy was permanent — nothing ever cleared an unclaimed one — so
    // "how long until it leaves" had no answer and ignoring it cost nothing.
    if (state.allyOnMap) {
        state.allyOnMap.roundsLeft = (state.allyOnMap.roundsLeft ?? BUDDY_MAP_ROUNDS) - 1;
        if (state.allyOnMap.roundsLeft <= 0) {
            const gone = ALLIES[state.allyOnMap.allyType];
            Renderer.removeAllyMarker();
            state.allyOnMap = null;
            state.pendingAllyReveal = null;
            state.pendingBuddyDeparture = gone ? `${gone.icon} ${gone.name}` : null;
            _scheduleAllySpawn(ALLY_SPAWN_DELAY_TURNS);
        }
    }

    // Maybe spawn ally
    if (state.allySpawnCountdown > 0) {
        state.allySpawnCountdown--;
        if (state.allySpawnCountdown === 0 && !state.allyOnMap) spawnAlly();
    } else if (!state.allyOnMap) {
        spawnAlly();
    }
}

// The buddy report opens the round it belongs to.
//
// It used to be raised at the CLOSE of a round, in the same breath as the
// minigame — which meant the news about a buddy arrived four board turns before
// anybody could act on it, queued in front of the round's own payoff, and was
// long forgotten by the time the next player actually rolled. It is now the
// first thing a new round does: the board is up, the camera is free to swoop to
// the tile, and the very next thing that happens is somebody taking a turn.
//
// Returns true when it took the screen, in which case startPreRoll() steps back
// and lets the card's own callback restart it.
// currentRound counts rounds COMPLETED, so the last round being PLAYED is the
// one where that count is one short of the total.
let _finalRoundAnnounced = false;
function _finalRoundDue() {
    if (state.selectedMap === 'hundred_block_dash') return false;
    if (_finalRoundAnnounced) return false;
    const total = _cityRounds();
    return total > 1 && state.currentRound === total - 1;
}

// The last stretch. City: the first round of the last five (the last three in
// a 6-round match), but never the final round itself, which has its own banner.
// Hundred Block Dash has no fixed end, so it is the leader's distance to the
// Crown: within about five average d6 rolls.
let _stretchAnnounced = false;
let _stretchHold = null;
function _stretchDue() {
    if (_stretchAnnounced) return false;
    if (state.selectedMap === 'hundred_block_dash') {
        const gap = Rounds.hbdLeaderGap();
        return gap > 0 && gap <= Rounds.HBD_STRETCH_BLOCKS;
    }
    if (!ActiveMap.has('roundLimit')) return false;
    const total = _cityRounds();
    const n = Rounds.cityStretchLen(total);
    return total > 2 && state.currentRound >= total - n && state.currentRound < total - 1;
}

let _buddyRemindedRound = -1;
function _buddyReportDue() {
    if (!ActiveMap.has('buddies')) return false;
    if (_buddyRemindedRound === state.currentRound) return false;
    const rep = buddyReport();
    return !!(rep.onMap || rep.departed || rep.held.some(h => h.buddies.length));
}
function _showBuddyReportThen(then) {
    _buddyRemindedRound = state.currentRound;
    _afterAllyReveal(then);
}

// Everything the round report needs to say, gathered in one place so the card
// and the QA probes read the same numbers.
export function buddyReport() {
    const onMap = state.allyOnMap ? {
        type:       state.allyOnMap.allyType,
        nodeId:     state.allyOnMap.nodeId,
        roundsLeft: state.allyOnMap.roundsLeft ?? BUDDY_MAP_ROUNDS,
        where:      ActiveMap.regionName(ActiveMap.graph()[state.allyOnMap.nodeId]?.district) || 'the city',
        isNew:      !!state.pendingAllyReveal,
    } : null;
    return {
        onMap,
        departed: state.pendingBuddyDeparture || null,
        held: state.players.map(p => ({
            name: p.name,
            buddies: p.allies.map(a => ({
                type: a.type,
                turnsLeft: a.turnsRemaining,
                charges: ALLIES[a.type]?.shieldCharges ? a.shieldCharges : null,
            })),
        })),
    };
}

// What the controller itself remembers between turns, beyond `state`. Saved
// with the match so a resumed game announces, gates and reminds exactly as the
// uninterrupted one would have.
function _turnMemory() {
    return { gateFromTurnStart: _gateFromTurnStart, pendingStepsAfterGate: _pendingStepsAfterGate,
             finalRoundAnnounced: _finalRoundAnnounced, stretchAnnounced: _stretchAnnounced,
             buddyRemindedRound: _buddyRemindedRound };
}

export function proceedTurn() {
    // The top of a turn is the one moment the whole match is plain data: save it
    // here, so closing the app loses at most the turn in progress (RA-04).
    // A new round may open with a board event (src/core/BoardEvents.js), set
    // before the save so a resume is in the same event; announced once, and
    // the HUD pill shows whatever is in play.
    const startedEvent = BoardEvents.syncRound();
    if (!state.netReplica) MatchSave.save(_turnMemory());
    if (startedEvent) BoardEventsUI.announce(BoardEvents.active());
    BoardEventsUI.render(BoardEvents.active());
    UIManager.hideActionRows();
    UIManager.applyOrientation();
    const p = state.players[state.activePlayer];

    // The gate check used to live here, ahead of the pass prompt and on the HBD
    // branch only. It is now the first thing startPreRoll() does, for both maps
    // and after the device has changed hands.
    if (ActiveMap.has('realms')) Renderer.updateBiomeVisuals(typeof p.pos === 'number' ? p.pos : 0);
    else Renderer.updateBiomeVisuals(ActiveMap.graph()[p.pos]?.district || 'ring');
    _applyZoneTheme(p);
    if (state.playStyle === 'pass' && state.totalTurns > 0 && !state.rollAgainSamePlayer) {
        state.gameState = 'PASS_PROMPT';
        ModalManager.showPassModal(`Pass the device to ${p.name}.`, false);
    } else {
        state.rollAgainSamePlayer = false;
        startPreRoll();
    }
}

export function resolvePassModal() {
    ModalManager.closeAllModals();
    Director.hold('TURN_HANDOFF', startPreRoll);
}

// ============================================================
// GATE CHALLENGE
// ============================================================

export function triggerGateChallenge(p) {
    Scenes.emit('gate', { seat: p.id });
    state.msgModalResolving = false;
    state.gameState = 'GATE'; state.gateRolling = false;
    // The gate is a full-screen scene that never called updateUI(), so in
    // tabletop mode it inherited whatever rotation was last applied and could
    // show Player 1 their own roll upside-down. Orient to the roller explicitly.
    UIManager.orientTo(p.id);
    Physics.clearDice(Renderer.getDiceGroup());
    // #ui-layer stays hidden for the whole gate scene. That is what makes items,
    // the map and the ordinary roll unavailable here: the only control on screen
    // is the gate's own button, and the gate is a straight test of the dice.
    document.getElementById('ui-layer').style.display = 'none';
    // Put the camera on the gate. The overlay used to be an opaque black panel
    // over the entire screen, so the player rolled to break through a gate they
    // could not see; the card is now transparent and this is what makes that
    // worth doing.
    Renderer.focusOnGate(p);
    const isHBD = ActiveMap.isLinear();
    const gateTitleEl = document.getElementById('gate-title');
    if (gateTitleEl) gateTitleEl.textContent = isHBD ? 'THE RIFT' : 'THE GATE';
    const gateMsg = isHBD
        ? `Roll ${GATE_NUM_DICE} dice. Score ${ActiveMap.gateThreshold()}+ to tear through The Rift into the Void!`
        : `Roll ${GATE_NUM_DICE} dice. Score ${ActiveMap.gateThreshold()}+ to break through the Industrial Zone!`;
    document.getElementById('gate-sub').textContent = gateMsg;
    document.getElementById('gate-result').textContent = '';
    document.getElementById('gate-sum').textContent = '';
    document.getElementById('gate-open-banner').style.display = 'none';
    document.getElementById('gate-roll-btn').style.display = 'block';
    document.getElementById('gate-roll-btn').disabled = false;
    document.getElementById('gate-continue-btn').style.display = 'none';
    const overlay = document.getElementById('gate-overlay');
    overlay.style.display = 'flex';
    overlay.dataset.pid = p.id;
    // The gate card lives on the same edge as the toast rail; this moves the
    // rail to the opposite (empty) edge for the duration.
    document.body.classList.add('gate-scene');
    if (p.isBot) Director.wait(BOT_THINK.GATE_ROLL, () => { if (state.gameState === 'GATE') rollGate(); });
}

export function rollGate() {
    if (state.gateRolling) return;
    state.gateRolling = true;
    sfx('gate_roll');
    document.getElementById('gate-overlay').style.display = 'none';
    Physics.clearDice(Renderer.getDiceGroup());
    const p  = state.players[parseInt(document.getElementById('gate-overlay').dataset.pid)];
    const pm = p.mesh;
    Physics.positionWalls(pm.position.x, 0, pm.position.z, 12);
    const camera = Renderer.getCamera();
    const pPos   = pm.position.clone();
    let dir = pPos.clone().sub(camera.position); dir.y = 0;
    if (dir.lengthSq() < 0.001) dir.set(0,0,-1); else dir.normalize();
    const diceGrp = Renderer.getDiceGroup();
    for (let i = 0; i < GATE_NUM_DICE; i++) {
        const d = Physics.spawnDie(diceGrp);
        const offset = (i-(GATE_NUM_DICE-1)/2)*2.5;
        const right  = new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0), dir).normalize();
        d.body.position.set(pPos.x+dir.x*1.5+right.x*offset, pPos.y+3, pPos.z+dir.z*1.5+right.z*offset);
        const sp = 14+Math.random()*8;
        d.body.velocity.set(dir.x*sp+(Math.random()-0.5)*5, 16+Math.random()*8, dir.z*sp+(Math.random()-0.5)*5);
        d.body.angularVelocity.set((Math.random()-0.5)*30,(Math.random()-0.5)*30,(Math.random()-0.5)*30);
    }
    Physics.onSettle('gate', () => { sfx('dice_land'); haptic([10]); setTimeout(resolveGateRoll, 100); });
}

export function resolveGateRoll() {
    const activeDice = Physics.getActiveDice();
    activeDice.forEach(d => d.body.angularVelocity.set(0,0,0));
    setTimeout(() => {
        const faceValues = activeDice.map(d => Physics.readTopFace(d));
        const total = faceValues.reduce((s,v) => s+v, 0);
        const pid   = parseInt(document.getElementById('gate-overlay').dataset.pid);
        const p     = state.players[pid];
        const succeeded = total >= ActiveMap.gateThreshold();
        const overlay = document.getElementById('gate-overlay');
        overlay.style.display = 'flex';
        document.getElementById('gate-roll-btn').style.display = 'none';
        document.getElementById('gate-open-banner').style.display = 'none';
        document.getElementById('gate-result').textContent = '';
        document.getElementById('gate-sum').textContent = '';
        let dieStr = '';
        faceValues.forEach((val,i) => { setTimeout(() => { dieStr += (i>0?' + ':'')+val; document.getElementById('gate-sum').textContent = `🎲 ${dieStr}`; }, i*500); });
        setTimeout(() => { document.getElementById('gate-sum').textContent = `Total: ${total}  (need ≥ ${ActiveMap.gateThreshold()})`; }, faceValues.length*500+300);
        setTimeout(() => {
            if (succeeded) {
                state.gateOpen = true;
                // The breach. This is the only permanent change to the board in
                // a whole match, and it used to be a line of text on a card. The
                // gate shatters and the camera passes through the gap it leaves.
                Fx.play('gateBreach', { node: p.pos }, () => {
                    Renderer.updateSingleTile();
                    if (state.gameState === 'GATE') Renderer.focusOnGate(p);
                });
                // A FOURTH DESTINATION, NOT JUST A DISTRICT.
                //
                // On City Circuit the Gate guards a district that pays coins.
                // Here it also guards one of the four Offices, so breaking it
                // puts a fourth place the Star can be sent into rotation for the
                // rest of the match — this Gate is worth SCORE. Saying so is the
                // difference between a reward and a door.
                const opened = Stars.officesOpenedByGate();
                if (opened.length) {
                    const where = opened.map(id => ActiveMap.regionName(ActiveMap.regionOf(id))).join(' · ');
                    UIManager.toast(`⭐ The ${where} Office joins the rotation!`, '#fbbf24', { urgent: true });
                }
                document.getElementById('gate-result').textContent = Stars.enabled()
                    ? '🔓 THE ROCKSLIDE BREAKS!'
                    : '🔓 INDUSTRIAL ZONE OPEN!';
                document.getElementById('gate-result').style.color = '#4ade80';
                document.getElementById('gate-open-banner').style.display = 'block';
                document.getElementById('gate-continue-btn').textContent = 'ENTER ZONE';
                UIManager.toast(`${p.name} BREAKS THROUGH! Score: ${total}`, '#4ade80', { urgent: true });
                _checkContract(p, 'open_gate');
            } else {
                document.getElementById('gate-result').textContent = `❌ FAILED (${total})`;
                document.getElementById('gate-result').style.color = '#ef4444';
                document.getElementById('gate-continue-btn').textContent = 'WAIT FOR NEXT TURN';
                UIManager.toast(`${p.name} scored ${total} — gate holds!`, '#ef4444');
            }
            document.getElementById('gate-continue-btn').style.display = 'block';
            state.gameState = 'GATE'; state.gateRolling = false;
            if (p.isBot) Director.wait(BOT_THINK.GATE_CLOSE, () => { if (state.gameState === 'GATE') closeGate(); });
        }, faceValues.length*500+1000);
    }, 100);
}

export function closeGate() {
    Scenes.emit('gateEnd', {});
    document.getElementById('gate-overlay').style.display = 'none';
    document.body.classList.remove('gate-scene');
    document.getElementById('ui-layer').style.display = 'block';
    Physics.clearDice(Renderer.getDiceGroup());
    SetPieces.clearSetPieces();
    Renderer.clearGateFocus();
    state.cameraState = 'FOLLOW';
    const pid = parseInt(document.getElementById('gate-overlay').dataset.pid);
    const p   = state.players[pid];
    // The gate overlay owned the whole screen; put the camera back on the player
    // before anything moves, or the token walks off-frame while the follow
    // camera lerps after it at 0.055/frame. Eased, not cut (Dec 21): the gate
    // shot is beside the token, and every way on from here holds a beat
    // (GATE_RESUME, or the card) in which the camera arrives.
    Renderer.resetCameraSmoothing();
    UIManager.orientTo(p.id);
    state.gameState = 'ACKNOWLEDGE';

    const fromTurnStart = _gateFromTurnStart;
    _gateFromTurnStart = false;

    if (state.gateOpen) {
        const openMsg = ActiveMap.isLinear()
            ? 'The Gate is open! Both players may now pass through.'
            : 'The Industrial Zone is accessible! Both players may now enter.';
        ModalManager.showMessage('🔓 GATE OPEN!', openMsg, '🔓', { tier: 'shared', kind: 'gate_open', coins: 0 });
        if (_pendingStepsAfterGate > 0) {
            const steps = _pendingStepsAfterGate; _pendingStepsAfterGate = 0;
            Director.hold('GATE_RESUME', () => {
                ModalManager.closeAllModals();
                Renderer.snapCameraToActive();
                _doMove(p, steps);
            });
            return;
        }
        if (fromTurnStart) {
            // The challenge was raised at the start of this player's turn, so
            // they have not rolled yet. Ending the turn here silently skipped
            // them: they spent a turn opening the gate and then the turn passed
            // to their opponent. Hand them their roll instead.
            Director.hold('GATE_RESUME', () => {
                ModalManager.closeAllModals();
                Renderer.snapCameraToActive();
                state.gameState = 'PRE_ROLL';
                UIManager.toast('🔓 Gate open — take your roll!', '#4ade80');
                startPreRoll();
            });
            return;
        }
    } else {
        // Failed the roll — the banked steps are forfeit either way, and the
        // player stays where they are: at the door.
        //
        // City used to teleport them to 'bp_d' here. bp_d is a JUNCTION — a fork
        // with no board tile, which nothing else in the game ever parks a token
        // on (see _walkThroughJunction). Two things went wrong from there. The
        // card said "try again next turn", but the player was no longer at the
        // gate and startPreRoll had no City gate check, so next turn was an
        // ordinary roll. And moveThroughGraph only offers a branch choice when
        // the NEXT node is a junction, so standing ON one meant taking next[0]
        // — the ring — with no choice offered at all. That is the reported
        // "stuck at the gate, then next round I was at the junction and could
        // just roll and move along."
        _pendingStepsAfterGate = 0;
        ModalManager.showMessage('🔒 GATE HOLDS',
            `${p.name} couldn't break through. You hold your ground at the gate — roll again next turn.`,
            '🔒', { tier: 'shared', kind: 'gate_hold', coins: 0 });
    }
    if (p.isBot) Director.hold('BOT_RESULT', () => { if (state.gameState === 'ACKNOWLEDGE') resolveMsgModal(); });
}

// ============================================================
// ITEM SHOP
// ============================================================

// Returns true if the item went straight into the bag. A full bag does NOT open
// the picker here: the result card for this space lands a beat later and would
// paint straight over it. resolveSpace reads `pendingDropPick` and gives the
// picker that beat instead.
export function tryGrantItem(p, itemId) {
    if (p.inv.length < MAX_INV) {
        p.inv.push(itemId); UIManager.updateUI();
        return true;
    }
    if (p.isBot) {
        // Bots used to lose the item silently while the card still claimed it
        // was "in your bag". They now make the same call a player does.
        const idx = Bot.dropChoice(p, itemId);
        if (idx >= 0) {
            const dropped = p.inv.splice(idx, 1)[0];
            p.inv.push(itemId);
            UIManager.toast(`${p.name} dropped ${ITEMS[dropped]?.name || dropped} for ${ITEMS[itemId]?.name || itemId}!`, '#f97316');
        }
        UIManager.updateUI();
        return idx >= 0;
    }
    // Found, not bought — nothing is owed when the picker resolves.
    state.pendingShopAfterDrop = false;
    state.pendingBuyCost       = null;
    state.pendingDropPick      = itemId;
    return false;
}

export function openShop(district, discount) {
    const p = state.players[state.activePlayer];
    state.gameState = 'SHOP';
    state.pendingShopDistrict = district || 'ring';
    state.pendingShopDiscount = discount || 1.0;
    if (p.isBot) { _botShop(p); return; }
    // The board's own discount stays in pendingShopDiscount (this is re-run
    // after every purchase); a Flash Sale goes on top here, each time.
    ModalManager.openShop(district, BoardEvents.shopRate(discount || 1.0));
}

// Counts one shop *entry* and fires the `visit_shops` contract event (c23).
// `shopsVisitedThisLap` was previously reset each round but never incremented,
// so that contract was unclaimable.
//
// Must be called only from a genuine entry point — openShop() is re-invoked to
// re-render the modal after every purchase and after the inventory-full drop
// flow, so counting there would let a single shop satisfy a two-shop contract.
function _noteShopVisit(p) {
    p.shopsVisitedThisLap = (p.shopsVisitedThisLap || 0) + 1;
    _checkContract(p, 'visit_shops', null, p.shopsVisitedThisLap);
}

// A bot's purchase at the shop it is standing in. Buys at most one item and
// touches nothing else: no state change, no turn end. Shared by the landing
// shop (which then ends the turn) and the pass-through shop (which walks on).
// Returns what it bought (or null). `quiet`: the caller shows it instead.
function _botBuy(p, { quiet = false } = {}) {
    const distKey = state.pendingShopDistrict || 'ring';
    const disc    = BoardEvents.shopRate(state.pendingShopDiscount || 1.0);
    const pick    = Bot.shopBuy(p, distKey, disc);
    if (pick) {
        const cost = BoardEvents.priceAt(ITEMS[pick].price, disc);
        p.coins -= cost;
        Awards.bump(p, 'coinsSpent', cost);
        p.inv.push(pick);
        if (!quiet) UIManager.toast(`${p.name} bought ${ITEMS[pick].name}!`, '#a855f7');
        UIManager.updateUI();
    }
    return pick || null;
}

// A bot LANDED on a shop: buy, then the turn is over.
function _botShop(p) {
    _botBuy(p);
    state.gameState = 'ACKNOWLEDGE';
    Director.wait(BOT_THINK.SHOP, () => { if (state.gameState === 'ACKNOWLEDGE') finishTurn(); });
}

// Used only for HBD bot pass-through shops — does NOT call finishTurn
function _botPassThroughBuy(p, { quiet = false } = {}) {
    const pick = Bot.passThroughBuy(p);
    if (!pick) return null;
    const cost = BoardEvents.priceAt(ITEMS[pick].price, BoardEvents.shopRate(1));
    p.coins -= cost;
    Awards.bump(p, 'coinsSpent', cost);
    p.inv.push(pick);
    if (!quiet) UIManager.toast(`${p.name} grabbed ${ITEMS[pick].name}!`, '#a855f7');
    UIManager.updateUI();
    return pick;
}

export function buyItem(itemId, cost) {
    const p = state.players[state.activePlayer];
    if (p.coins < cost) return;
    if (p.inv.length >= MAX_INV) {
        state.pendingBuyCost = cost; state.pendingShopAfterDrop = true;
        ModalManager.closeAllModals();
        // A pass-through shop is entered mid-move; forcing the return state to
        // 'shop' here dropped that fact, and closing the shop afterwards ended
        // the turn instead of resuming the rest of the hop.
        const ret = state.pendingReturnState === 'pass_through_done' ? 'pass_through_done' : 'shop';
        ModalManager.openDropModal(p, itemId, cost, ret);
        return;
    }
    p.coins -= cost; p.inv.push(itemId);
    Awards.bump(p, 'coinsSpent', cost);
    p.itemsBought = (p.itemsBought || 0) + 1;
    _checkContract(p, 'buy_item', null, p.itemsBought);
    sfx('buy'); UIManager.toast(`Bought ${ITEMS[itemId].name}!`, '#a855f7');
    UIManager.updateUI(); openShop(state.pendingShopDistrict, state.pendingShopDiscount);
}

export function closeShopModal() {
    state.pendingReturnState = null;
    ModalManager.closeAllModals();
    // A MOVE STILL OWED OUTRANKS EVERYTHING. This used to decide between
    // "carry on walking" and "end the turn" by comparing one string flag
    // (`pendingReturnState === 'pass_through_done'`), and any path that opened a
    // shop without setting it — or that cleared it in between — closed the shop
    // straight into finishTurn(), ending the turn with steps still on the clock
    // and every later interruption on the square skipped. That is the reported
    // "hit the store, the game went to the end of their turn and skipped an
    // ally". The pending continuation is now the authority: if one exists, the
    // move is not finished, whatever any flag says.
    if (_passThroughResumeHop) { _afterPassThroughShop(); return; }
    if (state.gameState === 'SHOP') { state.gameState = 'ACKNOWLEDGE'; Director.hold('POST_RESULT', finishTurn); }
}

export function shopOfferEnter() {
    ModalManager.closeAllModals();
    _noteShopVisit(state.players[state.activePlayer]);
    state.pendingReturnState = 'pass_through_done';
    openShop(state.pendingShopDistrict, state.pendingShopDiscount);
}

export function shopOfferSkip() { ModalManager.closeAllModals(); _afterPassThroughShop(); }

// ============================================================
// THE STAR — buying, dispatch, Shards
// ============================================================
//
// The rules live in core/Stars.js. This is the turn flow around them: who gets
// asked, what they are told, which beat each answer costs, and the set pieces.
//
// Deliberately the shop's shape (`_checkPassThroughShop` -> modal -> command ->
// `_afterPassThroughShop`), because the shop's shape is already the answer to
// "interrupt a move, take the screen, and give the walk back afterwards". A
// second mechanism for the same job is a second place for the walk to be lost.

// Which Office the open offer belongs to. Read by the BUY command, cleared on
// either answer — an offer left set would let the NEXT press buy a Star from an
// Office the player is nowhere near.
let _pendingStarNode = null;

function _offerStar(player, nodeId, cont) {
    const price = Stars.priceFor(player);

    // Rule 6: can't afford it, nothing happens, nothing is refunded. The trip
    // was the gamble, and a consolation payout was considered and cut — it
    // softens the only moment on the board with real teeth. It is still SAID,
    // because walking past a Star in silence reads as a bug.
    if (player.coins < price) {
        // The token stands at the Office while it is said (PassHold).
        PassHold.hold(player, { kind: 'star', icon: '⭐', title: 'THE STAR',
            line: `The bond is ${price} — ${player.name} has ${player.coins}.`, color: '#f59e0b' }, cont);
        return;
    }

    if (player.isBot) {
        if (!Bot.starBuy(player, price)) { Director.hold('PASSTHROUGH', cont); return; }
        Director.hold('PASSTHROUGH', () => _buyStar(player, nodeId, cont));
        return;
    }

    state.gameState = 'ACKNOWLEDGE';
    _pendingStarNode = nodeId;
    _passThroughResumeHop = cont;
    ModalManager.showStarOffer(player, nodeId, price);
}

export function starOfferBuy() {
    ModalManager.closeAllModals();
    const player = state.players[state.activePlayer];
    const nodeId = _pendingStarNode;
    _pendingStarNode = null;
    // The offer can only be answered for the Office it was raised at, and only
    // while the Star is still standing there.
    if (!nodeId || !Stars.isLiveOffice(nodeId) || Stars.priceFor(player) > player.coins) {
        _afterPassThroughShop();
        return;
    }
    const resume = _passThroughResumeHop; _passThroughResumeHop = null;
    _buyStar(player, nodeId, () => {
        state.pendingReturnState = null;
        state.gameState = 'MOVING';
        if (resume) UIManager.whenToastsClear(() => Director.hold('PASSTHROUGH', resume));
    });
}

export function starOfferSkip() {
    _pendingStarNode = null;
    ModalManager.closeAllModals();
    _afterPassThroughShop();
}

/**
 * Post the bond, take the Star, send the next one away.
 *
 * STATE FIRST, ANIMATION SECOND — TURN_FLOW.md §7. The set piece runs about
 * four and a half seconds and an interrupted one must never cost anybody a
 * Star, so every number has already moved before the first frame plays.
 */
function _buyStar(player, nodeId, cont) {
    const result = Stars.buy(player, nodeId);
    _checkContract(player, 'buy_star', null, player.starsBought);
    _checkContract(player, 'visit_plinth');
    UIManager.updateUI();
    sfx('coin_gain');
    state.gameState = 'ACKNOWLEDGE';

    const region = ActiveMap.regionName(ActiveMap.regionOf(result.to));
    Fx.play('starClaim', { seat: player.id, node: nodeId, to: result.to, stars: result.stars }, () => {
        // The comet took the camera across the board: ease it back to the
        // buyer (never a cut) and let it arrive before the walk goes on.
        Renderer.easeBackToFollow();
        state.cameraState = 'FOLLOW';
        UIManager.toast(
            `⭐ ${player.name} pins on Star ${result.stars}! −${result.price} coins · the next is at the ${region} Office`,
            '#fbbf24', { urgent: true });
        UIManager.updateUI();
        Renderer.drawTiles();
        Director.hold('PASS_RESUME', cont);
    });
}

/**
 * A Shard, and the free Star four of them turn into.
 *
 * The second lane exists for the player who is behind on coins with no path to
 * an Office (spec §4.3). It is deliberately the SMALLER lane — travel is the
 * primary one, because travel is what the board is for — so a Shard is a toast
 * and only the redemption gets a set piece.
 */
function _awardShard(player, reason, then) {
    const r = Stars.grantShard(player, reason);
    if (!r.granted) { then && then(); return; }
    _checkContract(player, 'hold_shards', null, player.shards);
    UIManager.updateUI();
    if (!r.redeemed) {
        const need = Stars.shardsPerStar();
        UIManager.toast(`✨ ${player.name} takes a Star Shard — ${r.shards}/${need}`, '#c084fc');
        then && then();
        return;
    }
    _checkContract(player, 'buy_star', null, player.starsBought);
    Fx.play('shardFuse', { seat: player.id, stars: r.stars }, () => {
        Renderer.easeBackToFollow();
        state.cameraState = 'FOLLOW';
        UIManager.toast(`⭐ Four Shards fuse — ${player.name} pins on Star ${r.stars}!`, '#fbbf24', { urgent: true });
        UIManager.updateUI();
        then && then();
    });
}

/** Exported for the probe, which needs to award a Shard without playing a round. */
export function awardShard(player, reason, then) { _awardShard(player, reason, then); }

// Drop a continuation that no longer belongs to the move in progress. A slot
// left set from an abandoned move would make the NEXT shop close resume a walk
// that finished several turns ago.
function _clearPassThroughResume() { _passThroughResumeHop = null; }

function _afterPassThroughShop() {
    state.pendingReturnState = null;
    ModalManager.closeAllModals();
    state.gameState = 'MOVING';
    const resume = _passThroughResumeHop; _passThroughResumeHop = null;
    if (resume) UIManager.whenToastsClear(() => Director.hold('PASSTHROUGH', resume));
}

// `dropIdx` of -1 means the player chose to throw away the item they just got
// and keep all three they were carrying. On a shop purchase that also means no
// coins change hands — buying something and immediately binning it is a trap,
// not a decision.
export function confirmDrop(pid, dropIdx, newItemId) {
    const p = state.players[pid];
    // The picker is built from a snapshot of the bag. If anything moved
    // underneath it, back out cleanly rather than splicing a hole in the
    // inventory — this used to throw on ITEMS[undefined].name.
    if (!p || !newItemId || !ITEMS[newItemId] || dropIdx < -1 || dropIdx >= p.inv.length) {
        cancelDrop();
        return;
    }
    if (dropIdx === -1) {
        UIManager.toast(`Left the ${ITEMS[newItemId]?.name || 'item'} behind.`, '#94a3b8');
        state.pendingShopAfterDrop = false; state.pendingBuyCost = null;
        UIManager.updateUI(); ModalManager.closeAllModals();
        _afterDropReturn(p);
        return;
    }
    const dropped = p.inv.splice(dropIdx, 1)[0];
    p.inv.push(newItemId);
    UIManager.toast(`Dropped ${ITEMS[dropped].name}, got ${ITEMS[newItemId].name}!`, '#f97316');
    sfx('buy');
    UIManager.updateUI(); ModalManager.closeAllModals();
    _afterDropReturn(p);
}

export function cancelDrop() {
    state.pendingBuyId = null; state.pendingBuyCost = null; state.pendingShopAfterDrop = false;
    const ret = state.pendingReturnState; state.pendingReturnState = null;
    ModalManager.closeAllModals();
    // CANCEL means "not this item", not "I'm done shopping" — go back to the
    // shop, still mid-move if that's how you got here.
    if (ret === 'shop' || ret === 'pass_through_done') {
        if (ret === 'pass_through_done') state.pendingReturnState = 'pass_through_done';
        openShop(state.pendingShopDistrict, state.pendingShopDiscount); return;
    }
    if (state.gameState === 'SHOP') { state.gameState = 'ACKNOWLEDGE'; Director.hold('POST_RESULT', finishTurn); return; }
    if (state.gameState === 'ACKNOWLEDGE') Director.hold('POST_RESULT', finishTurn);
}

function _afterDropReturn(p) {
    state.pendingBuyId = null;
    const ret = state.pendingReturnState; state.pendingReturnState = null;
    if (state.pendingShopAfterDrop && state.pendingBuyCost !== null) {
        p.coins -= state.pendingBuyCost; Awards.bump(p, 'coinsSpent', state.pendingBuyCost);
        state.pendingBuyCost = null; state.pendingShopAfterDrop = false;
        // A full-bag purchase completes HERE, not in buyItem — the bounty has to
        // be credited on this path too or buying with three items held never counts.
        p.itemsBought = (p.itemsBought || 0) + 1;
        _checkContract(p, 'buy_item', null, p.itemsBought);
        // Going back to the shop must not lose "we are mid-move"; the rest of
        // the hop is resumed when the shop is finally closed.
        if (ret === 'pass_through_done') state.pendingReturnState = 'pass_through_done';
        openShop(state.pendingShopDistrict, state.pendingShopDiscount); return;
    }
    // Backing out of a purchase returns you to the shop you were standing in,
    // rather than throwing you out of it.
    if (ret === 'shop' || ret === 'pass_through_done') {
        if (ret === 'pass_through_done') state.pendingReturnState = 'pass_through_done';
        openShop(state.pendingShopDistrict, state.pendingShopDiscount); return;
    }
    if (state.gameState === 'ACKNOWLEDGE' || state.gameState === 'SHOP') {
        state.gameState = 'ACKNOWLEDGE'; Director.hold('POST_RESULT', finishTurn);
    }
}

export function executeUseItem(pid, itemIdx) {
    if (pid !== state.activePlayer) return;
    // No items at the gate. #ui-layer is hidden for the whole gate scene so the
    // bag is unreachable anyway, but the gate is meant to be a straight test of
    // the dice and that should not depend on a display property.
    if (state.gameState === 'GATE') { UIManager.toast('No items at the gate.', '#ef4444', { urgent: true }); return; }
    const p = state.players[pid];
    const itemId = p.inv[itemIdx]; p.inv.splice(itemIdx, 1);
    UIManager.toast(`Used ${ITEMS[itemId].name}!`, '#f5c842'); sfx('buy');
    // Custom Dice can still be put back from the map (BACK), so it counts as
    // used when the move is confirmed, not here.
    if (itemId === 'custom_dice') _customDiceSlot = itemIdx;
    else _checkContract(p, 'use_item', itemId);
    _applyItemEffect(p, itemId, false);
    if (itemId === 'rocket' || itemId === 'custom_dice') return;
    UIManager.updateUI(); ModalManager.closeAllModals();
}

// Targeted items can be bounced by the opponent's Mirror. Returns true if the
// item was reflected (and thus should NOT be applied). Used by both the human
// use-path and the bot pre-roll path so Mirror works consistently in all modes.


// `override` forces a target; nothing passes it today. Left in the signature
// because the Mirror rework and the online path both need a way to say "this
// item was aimed at THIS player" rather than re-deriving it.
function _applyItemEffect(p, itemId, isBot, override) {
    // Each hostile item names the rule it wants. At two seats every rule below
    // resolves to the only other player, so nothing about a 1v1 match changes.
    const leader  = override || Targeting.leadingRival(p) || p;
    const richest = override || Targeting.richestRival(p) || p;
    const opp     = leader;   // for the shared cinematic/toast copy below

    if (itemId === 'cursed_die')  {
        state.cursedTarget[leader.id] = true;
        UIManager.toast(`💀 Cursed Die on ${leader.name}!`, '#ef4444');
    }
    if (itemId === 'shield')        p._shielded = true;
    if (itemId === 'rocket')      { _doMove(p, ITEMS.rocket.amount); UIManager.updateUI(); ModalManager.closeAllModals(); }
    if (itemId === 'anchor')      {
        // The trap REPLACES the tile, for good. Set straight onto a shop, an HQ,
        // the start or the gate it deleted that space from the board for the
        // rest of the match, so it goes on the first ordinary space from the
        // leader's tile onward instead.
        const at = _anchorSpot(leader.pos);
        if (at !== null) { state.board[at].type = 'anchor_trap'; state.board[at].owner = p.id; Renderer.updateSingleTile(); UIManager.toast(`⚓ Anchor set ${at === leader.pos ? 'under' : 'just ahead of'} ${leader.name}!`, '#f97316'); }
    }
    if (itemId === 'swap')        {
        // The same event as the SWAP ZONE space, so the same set piece — a
        // player should not have to learn two visual languages for one thing.
        // The difference is what happens afterwards: this is used BEFORE the
        // roll, so the turn hands back to PRE_ROLL rather than to a result card.
        const tmp = p.pos; p.pos = opp.pos; opp.pos = tmp;
        haptic([50, 30, 50]);
        const resume = state.gameState;
        state.gameState = 'ACKNOWLEDGE';     // no input while the saucer is up
        UIManager.hideActionRows();
        UIManager.hideSwipeZone();
        ModalManager.closeAllModals();
        Fx.play('swap', { a: p.id, b: opp.id }, () => {
            Renderer.placeToken(p, p.pos);
            Renderer.placeToken(opp, opp.pos);
            Renderer.easeBackToFollow();     // eased to the new space, never a cut
            state.gameState = resume;
            UIManager.updateUI();
            if (resume === 'PRE_ROLL') {
                if (p.isBot) Director.wait(300, () => {
                    if (state.gameState === 'PRE_ROLL') executeRoll(0.8 + Math.random() * 1.5);
                });
                else UIManager.showSwipeZone();
            }
        });
    }
    if (itemId === 'steal')       {
        // Pays out what actually LEFT their pocket. A Shield or a Bodyguard
        // makes loseCoins() return 0, and the thief used to be paid the full
        // ten anyway, out of nowhere.
        const want = Math.min(ITEMS.steal.amount, richest.coins);
        const s    = want > 0 ? loseCoins(richest, want) : 0;
        if (s > 0) { earnCoins(p, s); UIManager.toast(`🕵️ Lifted ${_coins(s)} from ${richest.name}.`, '#f5c842'); }
        else if (want > 0) UIManager.toast(`🛡️ ${richest.name} was covered. Nothing taken.`, '#22c55e');
    }
    if (itemId === 'custom_dice') {
        const reach = DiceReach.options(p);
        if (isBot) {
            // The bot picks a SPACE too, by what is on it, and walks the exact
            // route to it — choosing a number and then a road at random could
            // land somewhere it never weighed.
            const opt = reach.length ? Bot.customDicePick(p, reach) : null;
            const pick = opt ? opt.steps : Bot.customDice(p);
            UIManager.toast(`${p.name} picks ${pick} with Custom Dice!`, '#f5c842'); UIManager.updateUI();
            if (state.gameState === 'PRE_ROLL') setTimeout(() => {
                _forcedRoute = opt && opt.route.length ? opt.route.slice() : null;
                _doMove(p, pick);
            }, 400);
        } else {
            ModalManager.closeAllModals(); UIManager.updateUI();
            if (!reach.length) { ModalManager.openCustomDiceModal(); return; }   // nowhere to show: the number card
            UIManager.hideSwipeZone();
            UIManager.hideSpaceInfoCard();
            // On a phone that is only watching (the host, while a client
            // decides), the picker is shown but cannot be pressed.
            const mine = typeof state.localSeat !== 'number' || state.localSeat === p.id;
            DicePicker.open({ seat: p.id, options: reach, interactive: mine, canCancel: state.gameState === 'PRE_ROLL' });
        }
    }
}

// Tiles an Anchor must never overwrite: each is a place on the board, not an
// effect, and the trap replaces the tile it sits on permanently.
const _ANCHOR_KEEP = new Set(['start', 'finish', 'shop', 'hq', 'plinth', 'gate', 'gate_open']);

// The first space from `pos` onward (the leader's own tile first) that an
// Anchor may take. Null if none turns up within a few steps.
function _anchorSpot(pos) {
    let at = pos;
    for (let i = 0; i < 8 && at !== undefined && at !== null; i++) {
        const tile = state.board[at];
        if (tile && !_ANCHOR_KEEP.has(tile.type)) return at;
        if (ActiveMap.isLinear()) {
            const fin = (state.hbd || HBD_DEFAULT_CONFIG).finish;
            if (at >= fin) return null;
            at = at + 1;
        } else at = ActiveMap.nextNode(at);
    }
    return null;
}

// The space picked on the map. Checked against the reach again here — this is
// where a client's pick lands on the host — so only a space the item can
// really reach is walked to, along the route that reaches it.
export function confirmCustomDicePick(to, steps) {
    if (state.gameState !== 'DICE_PICK') return;
    const p = state.players[state.activePlayer];
    const opt = DiceReach.find(p, to, steps);
    if (!opt) return;
    DicePicker.close();
    _customDiceSlot = -1;
    _checkContract(p, 'use_item', 'custom_dice');
    UIManager.toast(`🎯 Custom Dice: moving ${opt.steps} ${opt.steps === 1 ? 'space' : 'spaces'}!`, '#f5c842');
    sfx('buy'); haptic([30, 50, 30]);
    state.gameState = 'MOVING';      // nothing can be rolled in the beat before the walk
    UIManager.updateUI();
    setTimeout(() => {
        _forcedRoute = opt.route.length ? opt.route.slice() : null;
        _doMove(p, opt.steps);
    }, 300);
}

// BACK from the map: the item goes back in the bag, unused, and the turn is
// where it was before the bag was opened.
export function cancelCustomDicePick() {
    if (state.gameState !== 'DICE_PICK') return;
    const p = state.players[state.activePlayer];
    DicePicker.close();
    const at = _customDiceSlot >= 0 ? Math.min(_customDiceSlot, p.inv.length) : p.inv.length;
    p.inv.splice(at, 0, 'custom_dice');
    _customDiceSlot = -1;
    state.gameState = 'PRE_ROLL';
    state.cameraState = 'FOLLOW';
    UIManager.toast('🎯 Custom Dice kept.', '#94a3b8');
    UIManager.updateUI();
    UIManager.showSwipeZone();
}

export function confirmCustomDice(num) {
    ModalManager.closeAllModals();
    _customDiceSlot = -1;
    _checkContract(state.players[state.activePlayer], 'use_item', 'custom_dice');
    UIManager.toast(`🎯 Custom Dice: moving ${num} spaces!`, '#f5c842');
    sfx('buy'); haptic([30,50,30]);
    setTimeout(() => _doMove(state.players[state.activePlayer], num), 300);
}

// ============================================================
// DISTRICT TRACKING & SCORING
// ============================================================

// `passing`: the walk's pass hold plays the payout (PassHold), so no effect here.
function _onDistrictHQReached(p, district, { passing = false } = {}) {
    if (!district || !ActiveMap.regionKeys().includes(district)) return;
    p.districtsVisited[district] = (p.districtsVisited[district] || 0) + 1;
    const visits = p.districtsVisited[district];
    const bonus  = visits === 1 ? DISTRICT_HQ_FIRST_BONUS : DISTRICT_HQ_REVISIT_BONUS;
    earnCoins(p, bonus);
    // The single biggest coin event in the game. A first visit gets the crane
    // shot; a revisit is worth a third as much and gets a coin spray instead —
    // frequency sets the budget, and you can pass the same HQ every lap.
    if (passing) { /* PassHold plays it, with the token stopped on the HQ */ }
    else if (visits === 1 && p.mesh) Fx.play('hqPayout', { seat: p.id, amount: bonus }, () => Renderer.easeBackToFollow());
    else if (p.mesh) Fx.play('coinPop', { node: p.pos, seat: p.id, big: true });
    p.districtHQsThisLoop.add(district);
    _checkContract(p, 'visit_hq', district);
    // "Reach 2 different District HQs" counts DISTINCT districts, so send the
    // running total of distinct HQs rather than ticking by one — otherwise two
    // trips through the same district would claim it.
    _checkContract(p, 'visit_hq_any', null,
        ActiveMap.regionKeys().filter(d => (p.districtsVisited[d] || 0) > 0).length);
    // Check for full circuit
    if (p.districtHQsThisLoop.size >= 4) {
        const circuitIdx = Math.min(p.fullCircuitsCompleted, FULL_CIRCUIT_BONUSES.length - 1);
        const circBonus  = FULL_CIRCUIT_BONUSES[circuitIdx];
        earnCoins(p, circBonus);
        p.fullCircuitsCompleted++;
        p.districtHQsThisLoop = new Set();
        UIManager.toast(`🔄 Full Circuit! ${p.name} earns +${circBonus} coins!`, '#fbbf24');
        sfx('land_good');
        _checkContract(p, 'complete_circuit');
    }
    UIManager.updateUI();
}

// ============================================================
// ALLY SYSTEM
// ============================================================

function _scheduleAllySpawn(turnsDelay) {
    state.allySpawnCountdown = turnsDelay;
}

// How many board steps forward from `fromId` to every node the player can reach,
// taking BOTH roads at every junction. A lap-order index difference is not this:
// the districts branch, so "twelve places along the flat list" can be a road the
// player would have to choose and then walk, or a road they cannot reach at all
// this lap. Capped, because the far side of the ring is not worth measuring.
export function stepsFrom(fromId, cap = BUDDY_MAX_STEPS) {
    const dist = {};
    const G = ActiveMap.graph();
    if (!G[fromId]) return dist;
    let frontier = [fromId];
    dist[fromId] = 0;
    for (let d = 1; d <= cap && frontier.length; d++) {
        const next = [];
        for (const id of frontier) {
            for (const n of (G[id]?.next || [])) {
                if (dist[n] !== undefined) continue;
                dist[n] = d;
                next.push(n);
            }
        }
        frontier = next;
    }
    return dist;
}

export function spawnAlly() {
    if (state.allyOnMap) return;
    const allyTypes  = Object.keys(ALLIES);
    const allyType   = allyTypes[Math.floor(Math.random() * allyTypes.length)];
    const realNodes  = ActiveMap.ordered();
    // Prefer nodes not occupied by players
    const occupied = new Set(state.players.map(p => p.pos));
    let candidates = realNodes.filter(id => !occupied.has(id) && state.board[id]?.type !== 'gate');

    // A buddy nobody can reach is a buddy nobody plays for. Placed at random on a
    // 60-node lap, most spawns landed most of a circuit away — the report told
    // you where they were, the countdown told you they were leaving in three
    // rounds, and the two facts did not fit together.
    //
    // Two tiers. Preferred: within BUDDY_NEAR_STEPS of somebody, which is a
    // couple of turns of ordinary rolling. Hard limit: BUDDY_MAX_STEPS, six
    // maximum rolls, so a claim is always at least theoretically possible in the
    // rounds the buddy is around for. Junction distances count both roads, so a
    // node "twenty along the flat list" is only twenty if a real route gets there.
    const reach = state.players.map(p => stepsFrom(p.pos));
    const stepsTo = id => Math.min(...reach.map(r => r[id] === undefined ? Infinity : r[id]));
    const near = candidates.filter(id => stepsTo(id) <= BUDDY_NEAR_STEPS);
    const ok   = candidates.filter(id => stepsTo(id) <= BUDDY_MAX_STEPS);
    // Fall back down the tiers rather than off a cliff: on a board where nobody
    // can reach anything (a player parked at a shut gate, say) an unreachable
    // buddy still beats no buddy.
    if (near.length)    candidates = near;
    else if (ok.length) candidates = ok;

    const nodeId = candidates[Math.floor(Math.random() * candidates.length)] || realNodes[0];

    state.allyOnMap = { nodeId, allyType, roundsLeft: BUDDY_MAP_ROUNDS };
    Renderer.placeAllyMarker(nodeId, allyType);

    const ally   = ALLIES[allyType];
    const gNode  = ActiveMap.graph()[nodeId];
    const hint   = gNode ? ActiveMap.regionName(gNode.district) || 'the city' : 'the city';
    // The announcement is NOT a toast. An ally spawns at the end of a round,
    // which is the same moment the minigame takes the screen — a toast here was
    // covered 1.1 s later and the player never saw where the ally landed, with
    // no way to go and look. maybeTriggerMinigame() waits on this.
    state.pendingAllyReveal = { nodeId, allyType, hint };
}

function _offerAllyEncounter(player, onDone) {
    if (!state.allyOnMap) { onDone(); return; }
    const { allyType } = state.allyOnMap;
    const ally = ALLIES[allyType];
    if (!ally) { onDone(); return; }

    if (player.isBot) {
        if (Bot.allyFight(player)) _startAllyMinigame(player, allyType, false, null, onDone);
        else onDone();
        return;
    }

    _allyMgCallback = onDone;
    UIManager.showAllyEncounterModal(ally, player.allies, (fight) => {
        if (fight) _startAllyMinigame(player, allyType, false, null, onDone);
        else onDone();
    });
}

// THE STEAL. Passing or landing on a rival who holds a buddy takes it, no
// questions asked — one per move. Which one, when they hold two: the most
// valuable by the same ranking the bots always used. The thief keeps the
// buddy's clock and any Bodyguard charges it had left; if the thief's hands are
// already full (MAX_ALLIES), _grantAlly lets their OLDEST buddy go, which is
// the rule a claim has always followed.
//
// The rules change when the hop lands, not before: the victim's model is
// hidden for the hop, and the host's snapshot (which carries allies) goes out
// with the buddy already on the thief's side, so a phone that joined sees the
// same order — buddy leaves, hops, lands, follows the thief.
const BUDDY_VALUE = ['bodyguard', 'investor', 'banker', 'vendor', 'cabbie'];   // most → least
function _bestBuddyIdx(p) {
    let best = 0, rank = Infinity;
    p.allies.forEach((a, i) => {
        const r = BUDDY_VALUE.indexOf(a.type);
        const k = r < 0 ? BUDDY_VALUE.length : r;
        if (k < rank) { rank = k; best = i; }
    });
    return best;
}

function _stealBuddy(thief, victim, onDone) {
    const buddy = victim.allies[_bestBuddyIdx(victim)];
    if (!buddy) { onDone(); return; }
    _buddyStolenThisMove = true;
    state.gameState = 'ACKNOWLEDGE';
    let committed = false;
    Fx.play('buddySteal', { thief: thief.id, victim: victim.id, type: buddy.type }, () => {
        if (committed) return;
        committed = true;
        const at = victim.allies.indexOf(buddy);
        if (at >= 0) victim.allies.splice(at, 1);
        if (buddy.mesh) { Renderer.detachAllyMesh(buddy.mesh); buddy.mesh = null; }
        _grantAlly(thief, buddy.type, buddy.turnsRemaining, buddy.shieldCharges, { quiet: true });
        _checkContract(thief, 'steal_ally');
        UIManager.updateUI();
        // What the thief just took, on the smaller card, then the walk goes on.
        _showBuddyWon({ seat: thief.id, type: buddy.type, stolen: true, from: victim.id,
                        turns: buddy.turnsRemaining }, onDone);
    });
}

// The BUDDY WON card (ui/BuddyWonCard.js) on every phone, holding `onDone`
// until it comes down: a person's tap, or a bot's (or a steal's) own beat.
function _showBuddyWon(a, onDone) {
    let done = false;
    Fx.play('buddyWon', a, () => {
        if (done) return;
        done = true;
        Fx.play('buddyWon', { phase: 'close' });   // ...and off every other phone
        if (onDone) onDone();
    });
}

function _startAllyMinigame(player, allyType, isSteal, stealCtx, onDone) {
    state.mgContext = isSteal ? 'ally_steal' : 'ally_claim';
    // A steal is against the player being robbed. A claim is a fight for a
    // buddy nobody owns yet, so the challenger takes on whoever is winning —
    // at two seats both rules pick the only other player, as they always did.
    // A steal is between the thief and the player being robbed. A buddy on the
    // board is EVERYONE's to win (Caleb: "everyone should always compete for
    // the buddies"): the whole table plays, so a human seat is never left
    // watching two bots fight over it. Whoever wins keeps the buddy.
    const seats = isSteal && stealCtx?.target
        ? [player.id, stealCtx.target.id]
        : state.players.map(p => p.id);
    _contest(seats, (winnerId) => {
        state.mgContext = null;
        // endMinigame() hands the camera over in 'FLYOVER' and expects whoever
        // asked for the minigame to put it back. The board-minigame handler does
        // that through startPostMinigameFlyover; this one never did, so one ally
        // encounter froze the camera where the minigame left it — it stopped
        // following the players for the rest of the match. The turn carries on
        // from here mid-move, so it has to be restored now, not at the next roll.
        state.cameraState = 'FOLLOW';
        Renderer.snapCameraToActive();
        const winnerP = (!isSteal && winnerId != null && winnerId >= 0) ? state.players[winnerId] : null;
        const won = isSteal ? winnerId === player.id : !!winnerP;
        if (won) {
            if (isSteal && stealCtx) {
                // Steal: inherit clock from target.
                // The victim's 3D marker must always be released — the old check
                // looked at whatever ally shifted into the spliced index, so
                // stealing a player's *last* ally left an orphan model on the board.
                const stolen = stealCtx.target.allies.splice(stealCtx.allyIdx, 1)[0];
                if (!stolen) { UIManager.updateUI(); if (onDone) setTimeout(onDone, 400); return; }
                if (stolen.mesh) {
                    Renderer.detachAllyMesh(stolen.mesh);
                    stolen.mesh = null;
                }
                _grantAlly(player, stolen.type, stolen.turnsRemaining, stolen.shieldCharges);
                _checkContract(player, 'steal_ally');
                UIManager.toast(`${player.name} stole ${ALLIES[allyType]?.icon} ${ALLIES[allyType]?.name}!`, '#ef4444');
                UIManager.updateUI();
                _showBuddyWon({ seat: player.id, type: stolen.type, stolen: true,
                                from: stealCtx.target.id, turns: stolen.turnsRemaining }, onDone);
                return;
            }
            // Claim new ally from map: the minigame's winner takes it,
            // whoever reached it. The card says so (and what it does), so
            // the toast line is not needed on top of it.
            _grantAlly(winnerP, allyType, ALLY_TURNS, undefined, { quiet: true });
            state.allyOnMap = null;
            Renderer.removeAllyMarker();
            _scheduleAllySpawn(ALLY_SPAWN_DELAY_TURNS);
            _checkContract(winnerP, 'claim_ally');
            UIManager.updateUI();
            // Caleb: "after a buddy is won, show their 3d model with a screen
            // that tells you what exactly the buddy does."
            _showBuddyWon({ seat: winnerP.id, type: allyType }, onDone);
            return;
        } else {
            UIManager.toast(isSteal ? `${ALLIES[allyType]?.icon} Steal failed!` : `${ALLIES[allyType]?.icon} They stayed put — Buddy not claimed.`, '#ef4444');
        }
        UIManager.updateUI();
        if (onDone) setTimeout(onDone, 400);
    }, { title: '🤝 BUDDY DRAW' });
}

function _grantAlly(player, allyType, turnsRemaining, shieldCharges, { quiet = false } = {}) {
    if (player.allies.length >= MAX_ALLIES) {
        // Replace oldest ally (first in array)
        const old = player.allies.shift();
        if (old.mesh) Renderer.detachAllyMesh(old.mesh);
    }
    const allyDef  = ALLIES[allyType];
    const charges  = shieldCharges !== undefined ? shieldCharges : (allyDef.shieldCharges || 0);
    const slotIdx  = player.allies.length;
    const mesh     = Renderer.attachAllyMesh(player, slotIdx, allyType);
    // A buddy won during its holder's own turn doesn't spend a turn on the one
    // it arrived in, so "5 of your turns" is five whole turns with it.
    player.allies.push({ type: allyType, turnsRemaining: turnsRemaining || ALLY_TURNS, shieldCharges: charges, mesh,
                         fresh: player.id === state.activePlayer });
    player.alliesClaimed++;
    // A steal announces itself (the buddySteal effect's own line, on every phone).
    if (!quiet) UIManager.toast(`${player.name} gained ${allyDef.icon} ${allyDef.name}!`, '#fbbf24');
    UIManager.updateUI();
}

// Exported for the same reason as onRoundEnd(): it is a real lifecycle step
// (one of the holder's turns ending), and qa/buddyreveal.js counts a buddy's
// five turns down without playing five board turns to do it.
export function tickAllyTurns(playerIdx) { _tickAllyTurns(playerIdx); }

function _tickAllyTurns(playerIdx) {
    if (!ActiveMap.has('buddies')) return;
    const p = state.players[playerIdx];
    for (let i = p.allies.length - 1; i >= 0; i--) {
        if (p.allies[i].fresh) { p.allies[i].fresh = false; continue; }
        p.allies[i].turnsRemaining--;
        if (p.allies[i].turnsRemaining <= 0) expireAlly(p, i);
    }
    UIManager.updateUI();
}

export function expireAlly(player, allyIdx) {
    const ally = player.allies[allyIdx];
    if (!ally) return;
    UIManager.toast(`${ALLIES[ally.type]?.icon} ${ALLIES[ally.type]?.name} has left ${player.name}'s side.`, '#94a3b8');
    if (ally.mesh) Renderer.detachAllyMesh(ally.mesh);
    player.allies.splice(allyIdx, 1);
    UIManager.updateUI();
}

// Cabbie active use
export function activateCabbie(playerIdx) {
    const p = state.players[playerIdx];
    if (p.cabbieUsedThisRound) { UIManager.toast('Cabbie already used this round!', '#ef4444'); return; }
    const cabIdx = p.allies.findIndex(a => a.type === 'cabbie');
    if (cabIdx < 0) return;
    if (p.isBot) { activateCabbie_bot(p); return; }
    UIManager.showCabbieJunctionPicker((junctionId) => {
        p.cabbieUsedThisRound = true;
        // Land on the first real node past the fork, never on the fork itself.
        // This used to set p.pos = junctionId and only correct it in the hop's
        // callback; a junction has no board tile, so anything reading the
        // position during the hop found a space that cannot resolve.
        const firstNode = ActiveMap.graph()[junctionId]?.next?.find(n => !ActiveMap.isJunction(n));
        if (firstNode) {
            Renderer.placeToken(p, junctionId);
            p.pos = firstNode;
            Renderer.animatePlayerHop(p, firstNode, () => UIManager.updateUI());
        }
        UIManager.toast(`🚕 Cabbie: teleported to ${junctionId.replace('bp_','Junction ').toUpperCase()}!`, '#fbbf24');
        Fx.play('buddyPower', { seat: p.id, type: 'cabbie', kind: 'ride' });
        UIManager.updateUI();
    });
}

function activateCabbie_bot(p) {
    const pick = Bot.cabbieJunction(p);
    p.cabbieUsedThisRound = true;
    const firstNode = ActiveMap.graph()[pick]?.next?.find(n => !ActiveMap.isJunction(n));
    if (firstNode) { p.pos = firstNode; Renderer.placeToken(p, firstNode); }
    UIManager.toast(`${p.name}'s Cabbie teleports them!`, '#fbbf24');
    Fx.play('buddyPower', { seat: p.id, type: 'cabbie', kind: 'ride' });
}

// Spend one Bodyguard charge, if there is one, and report whether it fired.
// loseCoins() has its own copy of this for coin damage; this is the hook for
// board effects that never touch a coin counter.
function _spendBodyguard(p, whatFor) {
    const idx = p.allies.findIndex(a => a.type === 'bodyguard' && a.shieldCharges > 0);
    if (idx < 0) return false;
    p.allies[idx].shieldCharges--;
    sfx('shield');
    UIManager.toast(`🦺 Bodyguard blocks the ${whatFor}! (${p.allies[idx].shieldCharges} left)`, '#22c55e');
    Fx.play('buddyPower', { seat: p.id, type: 'bodyguard', kind: 'blocked', left: p.allies[idx].shieldCharges });
    _checkContract(p, 'block_space');
    if (p.allies[idx].shieldCharges <= 0) expireAlly(p, idx);
    UIManager.updateUI();
    return true;
}

// Buddy passive effect checks
function _allyPassive(player, powerType) {
    if (!ActiveMap.has('buddies')) return 0;
    const idx = player.allies.findIndex(a => ALLIES[a.type]?.powerType === powerType);
    if (idx < 0) return 0;
    if (powerType === 'coin_bonus') return 2;
    return 0;
}

// ============================================================
// DUEL SYSTEM
// ============================================================

// Who `p` is duelling. Set when the duel space resolves; falls back to the
// nearest rival so a duel raised by any other route still has a challenger.
function _duelFoe(p) {
    const id = state.pendingDuelTarget;
    if (id !== null && id !== undefined && state.players[id] && id !== p.id) return state.players[id];
    return Targeting.nearestRival(p) || state.players[(p.id + 1) % playerCount()];
}

// WHO DO YOU WANT? The beat before the wager.
//
// At two seats there is exactly one rival and nothing to decide, so the picker
// is skipped entirely and the flow is the one that always shipped. Above two it
// is the whole point of the square: the nearest rival is not always the one
// worth fighting, and the person standing on the tile should be the one to say
// so.
function _openDuelModal(p) {
    const foes = _duelCandidates(p);
    if (foes.length <= 1) {
        state.pendingDuelTarget = foes.length ? foes[0].id : null;
        _openDuelBet(p);
        return;
    }
    ModalManager.showDuelPicker(p, foes.map(f => _rivalCard(p, f)), rivalId => {
        const chosen = state.players[rivalId] ? rivalId : foes[0].id;
        state.pendingDuelTarget = chosen;
        // A short hold so the choice lands before the wager card replaces it —
        // the two screens are different beats and a straight swap reads as one
        // flicker rather than as a decision that was made.
        Director.hold('DUEL_OPEN', () => _openDuelBet(p));
    });
}

function _openDuelBet(p) {
    const opp = _duelFoe(p);
    ModalManager.showDuelModal(p, opp, (betAmount) => {
        _startDuel(p, betAmount);
    });
}

/** Everybody who could actually be fought — a rival with nothing to stake
 *  cannot be duelled, and offering them is offering a dead end. */
function _duelCandidates(p) {
    const able = Targeting.rivals(p).filter(q => q.coins > 0);
    return able.length ? able : Targeting.rivals(p);
}

/**
 * One rival, described for the choice: how far ahead or behind they are, what
 * they are carrying, and the one thing that makes them stand out. `hot` marks
 * the rival a bot takes and the card the eye should land on first.
 */
function _rivalCard(p, q) {
    const lead = Targeting.leadingRival(p);
    const rich = Targeting.richestRival(p);
    const near = Targeting.nearestRival(p);
    const gap  = Math.round((Targeting.progressOf(q) - Targeting.progressOf(p)) * 100);
    let tag;
    if (q.coins <= 0)          tag = 'nothing to stake';
    else if (lead && q.id === lead.id) tag = gap > 0 ? `out in front — ${gap}% ahead` : 'leading the match';
    else if (rich && q.id === rich.id) tag = 'the fattest purse';
    else if (near && q.id === near.id) tag = 'right beside you';
    else tag = gap >= 0 ? `${gap}% ahead of you` : `${-gap}% behind you`;
    return { id: q.id, name: q.name, coins: q.coins, tag, hot: !!(rich && q.id === rich.id) };
}

function _startDuel(p, betAmount) {
    const opp  = _duelFoe(p);
    state.pendingDuelTarget = opp.id;

    // A STAR SHARD INSTEAD OF COINS (spec §4.2.8).
    //
    // Both duellists have to hold one — a duel needs two stakes, and there is
    // no honest exchange rate between a Shard and a pile of coins. Stars
    // themselves are never at risk: they are the record of what you did, and
    // the Shard is the only part of the Star lane that can be taken off you.
    const shardStake = betAmount === 'shard'
        && Stars.canStakeShard(p) && Stars.canStakeShard(opp);
    if (betAmount === 'shard' && !shardStake) {
        // The Shard went somewhere between raising the card and answering it.
        UIManager.toast('No Shard to stake — the duel is off.', '#94a3b8', { urgent: true });
        state.pendingDuelTarget = null;
        Director.hold('POST_RESULT', finishTurn);
        return;
    }
    if (shardStake) { _startShardDuel(p, opp); return; }

    const safe = Math.min(betAmount, Math.min(p.coins, opp.coins), 10);
    if (safe <= 0) {
        // A duel needs two stakes. The lander is handed DUEL_STAKE on arrival so
        // this can only mean the opponent is broke — say so rather than ending
        // the turn in silence right after the faceoff.
        UIManager.toast(`No wager — ${opp.name} has nothing to stake.`, '#94a3b8', { urgent: true });
        state.pendingDuelTarget = null;
        Director.hold('POST_RESULT', finishTurn);
        return;
    }
    state.pendingDuelBet = safe;
    if (_botOnlyDuel(p, opp)) { _botDuel(p, opp, safe); return; }
    state.mgContext = 'duel';
    const duelSeats = [p.id, opp.id];
    UIManager.toast(`⚔️ DUEL! ${p.name} and ${opp.name} bet ${_coins(safe)}!`, '#ef4444');
    _contest(duelSeats, (winnerId) => {
        state.mgContext = null;
        const { winner } = _settleCoinDuel(p, opp, winnerId, true);
        state.gameState = 'ACKNOWLEDGE';
        Renderer.startPostMinigameFlyover(() => { state.cameraState = 'FOLLOW'; });
        // A duel is one of the two things that pays a Star Shard. The other is
        // the round minigame — both are "you beat somebody", which is the lane
        // a player with no coins and no route to an Office still has.
        _awardShard(winner, 'duel', () => Director.hold('POST_RESULT', finishTurn));
    }, { title: '⚔️ DUEL DRAW' });
}

/**
 * Pay out a coin duel: the stake crosses from loser to winner. One body for the
 * played duel and the bot-only one, so the two can never settle differently.
 * A duel is between exactly these two, whoever else is in the match: the loser
 * is the other duellist, not "whoever did not win".
 */
function _settleCoinDuel(p, opp, winnerId, announce) {
    const winner  = state.players[winnerId] === p || state.players[winnerId] === opp
        ? state.players[winnerId] : p;
    const loser   = winner === p ? opp : p;
    const actual  = Math.min(state.pendingDuelBet, loser.coins);
    loseCoins(loser, actual); earnCoins(winner, actual);
    winner.duelsWon++;
    // The played duel says it in a toast; the bot duel's card says it instead.
    if (announce) UIManager.toast(`${winner.name} wins the duel! +${_coins(actual)}!`, '#fbbf24');
    _checkContract(winner, 'duel_win');
    state.pendingDuelBet = 0;
    state.pendingDuelTarget = null;
    return { winner, loser, actual };
}

// BOT VS BOT: NOTHING TO WATCH.
//
// Caleb: "if two bots are dueling, I do not need to watch that. Show their
// choice of who they play against, then show the victor." A duel is a bot-only
// duel when neither seat is a person — offline that is `isBot`; online the
// turn engine runs on the host alone, and there `isBot` is set exactly for the
// seats no phone is playing (NetGame._beginMatch), so the same test holds.
function _botOnlyDuel(p, opp) {
    return !!(p && opp && p !== opp && p.isBot && opp.isBot);
}

/**
 * The duel, told rather than played: the challenge card, then the winner card,
 * then the turn carries on. About three seconds (SCENE.BOT_DUEL_*), on the
 * Director so a paused match holds the card where it is.
 *
 * WHO WINS. Both bots play from the one difficulty profile (Bot.profile() —
 * state.botDifficulty is match-wide), so neither has an edge over the other in
 * any minigame and the fair result is an even draw — the same draw the board
 * already uses when a contest has no game to play (_contest's fallback). The
 * played version was not fairer: a bot-vs-bot minigame drives only slot 1's bot
 * (MinigameManager: `isBot` describes one slot), leaving the other side idle.
 *
 * The stake and the payout are the played duel's own (Bot.duelBet,
 * _settleCoinDuel, the Shard after), so the coins come out the same either way.
 */
function _botDuel(p, opp, stake) {
    Fx.play('botDuel', { phase: 'face', a: p.id, b: opp.id, stake });
    Director.hold('BOT_DUEL_FACE', () => {
        const winnerId = Math.random() < 0.5 ? p.id : opp.id;
        const { winner, actual } = _settleCoinDuel(p, opp, winnerId);
        Fx.play('botDuel', { phase: 'result', a: p.id, b: opp.id, winner: winner.id, coins: actual });
        _refreshWallets();
        Director.hold('BOT_DUEL_RESULT', () => {
            Fx.play('botDuel', { phase: 'clear' });
            state.gameState = 'ACKNOWLEDGE';
            _awardShard(winner, 'duel', () => Director.hold('POST_RESULT', finishTurn));
        });
    });
}

/**
 * The same duel, staked with a Shard.
 *
 * Deliberately its own function rather than a flag threaded through the coin
 * path: the coin duel moves coins and pays the winner a Shard on top, and this
 * one moves a Shard and pays nothing else. Two different settlements sharing
 * one body with a boolean in it is how a duel ends up paying twice.
 */
function _startShardDuel(p, opp) {
    state.pendingDuelBet = 0;
    state.mgContext = 'duel';
    UIManager.toast(`⚔️ DUEL! ${p.name} and ${opp.name} stake a Star Shard!`, '#c084fc');
    _contest([p.id, opp.id], (winnerId) => {
        state.mgContext = null;
        const winner = state.players[winnerId] === p || state.players[winnerId] === opp
            ? state.players[winnerId] : p;
        const loser  = winner === p ? opp : p;
        // The loser's Shard crosses over. takeShard() redeems it on the way in
        // if it completes the winner's set, which is exactly right — a Shard
        // won is a Shard however it arrived.
        Stars.takeShard(loser, winner);
        _checkContract(winner, 'duel_win');
        _checkContract(winner, 'hold_shards', null, winner.shards);
        winner.duelsWon++;
        UIManager.toast(`${winner.name} takes ${loser.name}'s Star Shard!`, '#fbbf24');
        UIManager.updateUI();
        state.pendingDuelTarget = null;
        state.gameState = 'ACKNOWLEDGE';
        Renderer.startPostMinigameFlyover(() => { state.cameraState = 'FOLLOW'; });
        Director.hold('POST_RESULT', finishTurn);
    }, { title: '⚔️ DUEL DRAW' });
}

export function confirmDuelBet(betAmount) {
    ModalManager.closeAllModals();
    _startDuel(state.players[state.activePlayer], betAmount);
}

// Contracts live in Contracts.js (_checkContract is imported as checkContract).

// ============================================================
// WIN SCREEN  (calculateWinner lives in WinScreen.js)
// ============================================================

// Win-screen actions. Rematch flags an intent the next page-load honours
// (main.js → quickStart); both reload to guarantee a clean engine reset.
// A reload flashed white and read as a crash-and-restart inside an app wrapper
// (RELEASE_AUDIT G-05). The engine reset still goes through a reload — it is
// the one reset guaranteed clean — but behind a fade, so it reads as a cut.
function _fadeThenReload() {
    const f = document.createElement('div');
    f.style.cssText = 'position:fixed;inset:0;z-index:200000;background:#0b0918;opacity:0;transition:opacity .22s ease;pointer-events:all;';
    document.body.appendChild(f);
    requestAnimationFrame(() => { f.style.opacity = '1'; });
    setTimeout(() => window.location.reload(), 240);
}
export function rematch()  { Storage.save('intent', 'rematch'); _fadeThenReload(); }
export function mainMenu() { Storage.remove('intent'); _fadeThenReload(); }
/** LEAVE from the pause menu: the match is abandoned, not kept for later. */
export function quitMatch() { MatchSave.clear(); mainMenu(); }

/** Pick up the saved match from the splash. False if there is none. */
export function resumeMatch() {
    const snap = MatchSave.load();
    if (!snap) return false;
    const s = snap.state;
    // Seats first, so the table is the right size before anything reads it.
    setPlayerCount(s.players.length);
    Object.keys(s).forEach(k => {
        if (k === 'players' || k === 'gameStarted') return;
        state[k] = s[k];
    });
    state.players.forEach((p, i) => { Object.assign(p, s.players[i]); p.mesh = null; });
    state.gameStarted = false;
    state.mgActive = false;
    document.getElementById('splash').style.display = 'none';
    startGame(snap);
    return true;
}

// ============================================================
// MAP
// ============================================================

export function openMapView() { UIManager.openMap(); }

// ============================================================
// COMMAND REGISTRATION
// ============================================================
// Every player decision the board understands, named. UI handlers go through
// Commands.run(); online, the net layer intercepts the same names and forwards
// them to the host, which applies them here with Commands.runLocal().
//
// The names are the wire protocol. Renaming one is a breaking change for a
// client on an older build, which is what NetProtocol's version check is for.
// `pathChoice` and `duelBet` are deliberately NOT here. Both have a
// continuation the UI is holding (the Cabbie picker, the bet callback), so
// UIManager and ModalManager register those two themselves. Registering them
// here as well would silently win the race — GameController's body runs after
// theirs — and drop the callback path.
Commands.define({
    roll:          executeRoll,
    useItem:       executeUseItem,
    buy:           buyItem,
    closeShop:     closeShopModal,
    shopEnter:     shopOfferEnter,
    shopSkip:      shopOfferSkip,
    starBuy:       starOfferBuy,
    landmarkBuy:   landmarkOfferBuy,
    landmarkSkip:  landmarkOfferSkip,
    starSkip:      starOfferSkip,
    dropConfirm:   confirmDrop,
    dropCancel:    cancelDrop,
    customDice:    confirmCustomDice,
    customDicePick: confirmCustomDicePick,
    customDiceBack: cancelCustomDicePick,
    msgContinue:   resolveMsgModal,
    passContinue:  resolvePassModal,
    gateRoll:      rollGate,
    gateClose:     closeGate,
    cabbie:        activateCabbie,
});

// The zone's palette as `--theme-*` CSS variables on <html> (src/config/ThemeTokens.js),
// alongside the sky the renderer just set. Changes no pixels on its own.
function _applyZoneTheme(p) {
    if (typeof document === 'undefined') return;
    const key = ActiveMap.has('realms')
        ? getRealmForSpace(typeof p.pos === 'number' ? p.pos : 0)?.key
        : (ActiveMap.graph()[p.pos]?.district || ActiveMap.hubKey() || 'ring');
    ThemeTokens.applyTheme(document.documentElement, key || 'ring', ActiveMap.id());
}
