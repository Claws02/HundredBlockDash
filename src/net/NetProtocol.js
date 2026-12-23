// ============================================================
// NET PROTOCOL — what goes on the wire, and what a snapshot is
// ============================================================
// Two directions and one shape.
//
//   client → host   INTENT   "I pressed ROLL"
//   host   → client SNAP     "here is the game"
//
// Plus the lobby handshake either side of a match. Everything carries `v`, and
// a peer on a different `v` is refused at the door rather than allowed to
// desync in some subtler way ten minutes later.
//
// WHY A SNAPSHOT AND NOT A LIST OF EVENTS. An event log has to be replayed
// perfectly by every client or the divergence compounds, and this game's state
// is touched from about forty places across the turn flow — the first missed
// emit would be a silent desync. A snapshot cannot drift: it is the host's
// state, and applying it makes the client's state that. The cost is bandwidth,
// and at ~4 KB a few times a second between four phones on one WiFi that is not
// a cost worth optimising before it is measured.

export const PROTOCOL_VERSION = 1;

export const MSG = {
    HELLO:  'hello',    // client → host: I am here, this is my name
    LOBBY:  'lobby',    // host → all:   the roster as it stands
    PICK:   'pick',     // client → host: my character
    NAME:   'name',     // client → host: what to call me
    READY:  'ready',    // client → host: I am ready / not ready
    START:  'start',    // host → all:   the match is beginning, with this setup
    SNAP:   'snap',     // host → all:   the game
    SCENE:  'scene',    // host → all or one: a full-screen beat to replay
    INTENT: 'intent',   // client → host: a named command from Commands.js
    KICK:   'kick',     // host → one:   you cannot join (version, room full)
    BYE:    'bye',      // either:       leaving cleanly
};

export const KICK_REASON = {
    VERSION: 'version',
    FULL:    'full',
    STARTED: 'started',
};

// ── Snapshot ────────────────────────────────────────────────────────────────
//
// Everything a client needs to DRAW the game and decide what its own player is
// allowed to press. Explicitly not the whole `state` object: that carries three
// kinds of thing that must never cross the wire —
//
//   • live references — `mesh` is a THREE.Object3D, `contractPool` holds the
//     objects `activeContracts` points at, timers are numbers that mean
//     something only in the process that set them;
//   • `Set`s, which JSON silently turns into `{}`;
//   • the host's private turn-flow bookkeeping (pendingReturnState and the
//     rest), which describes a continuation that lives in the host's closures
//     and would be meaningless — or actively misleading — on a client.
//
// So the snapshot is a hand-written list. That is on purpose: a field only
// reaches a client because somebody decided it should.

export function snapshot(state) {
    return {
        v: PROTOCOL_VERSION,
        // Flow
        gs:    state.gameState,
        // The camera MODE, not its position. A set piece parks the camera on
        // 'CINEMATIC' — a mode the render loop deliberately does not drive —
        // and hands it back through a continuation that belongs to the host. A
        // client replaying that set piece has no such continuation, so its
        // camera stayed parked and the board froze while the game carried on.
        // Sending the mode makes the host's camera authoritative and the
        // client self-corrects on the very next snapshot.
        cam:   state.cameraState,
        // Which full-screen beats are on the host's screen right now.
        //
        // Every mirrored beat has a way IN — a scene that raises it — and every
        // one also needs a way out. Chasing those one at a time has now missed
        // four of them, each ending the same way: a client staring at a card
        // the rest of the table has moved past, with a button that sends its
        // press to a host which has already gone on. So the way out stops being
        // per-beat and becomes a fact about the host's screen, re-asserted
        // continuously. Clients only ever CLOSE from this list, never open —
        // opening needs content, which is what the scene mirror is for.
        ov:    _overlaysOf(),
        ap:    state.activePlayer,
        turns: state.totalTurns,
        round: state.currentRound,
        started: state.gameStarted,
        // Setup (a client that joined late still needs to build the same board)
        map:   state.selectedMap,
        hbdLen: state.hbdLength,
        rounds: state.cityRounds,
        hr:    state.houseRule || null,
        // Board
        gate:  state.gateOpen,
        board: _boardOf(state),
        buddy: state.allyOnMap ? { ...state.allyOnMap } : null,
        // Bounties: the card ids and per-seat progress, not the whole pool.
        bounties: (state.activeContracts || []).map(c => ({ id: c.id, prog: (c._prog || []).slice() })),
        // Players
        p: state.players.map(_playerOf),
        // The end-of-match chart is drawn from this, so it has to arrive before
        // the win screen does.
        hist: (state.history || []).slice(-120),
        // Which Office holds the live Star. The comet is mirrored as an effect,
        // but the effect is a one-off: a client that joined late, or replayed a
        // dropped frame, needs the standing fact as well.
        starNode: state.starNode || null,
        // Tidal Isles. Whose flag is on each landmark, where the chest is, and
        // which round's tide has been shown. The flags and the chest are also
        // played as effects, but an effect is a one-off: a phone that joined
        // late, rejoined or missed a frame needs the standing facts to draw the
        // board, to price a fork (a rival's landmark costs a toll) and to know
        // the chest is there at all.
        lm: state.landmarks ? { ...state.landmarks } : null,
        lp: state.landmarkPrice ? { ...state.landmarkPrice } : null,
        tt: state.tideTreasure || null,
        ts: typeof state.tideShown === 'number' ? state.tideShown : -1,
        // Bonus awards (src/core/Awards.js): drawn and paid on the host, so
        // every phone reveals the same two with the same winners.
        // The board event in play this round (src/core/BoardEvents.js), picked
        // on the host. Its hooks read state, so a client's own numbers match.
        ev: state.boardEvent ? { ...state.boardEvent, ids: state.boardEvent.ids.slice() } : null,
        awards: Array.isArray(state.bonusAwards) ? state.bonusAwards.map(a => ({ ...a, winners: a.winners.slice() })) : null,
    };
}

function _playerOf(p) {
    return {
        id: p.id, name: p.name, char: p.charType, bot: !!p.isBot,
        coins: p.coins, earned: p.coinsEarned, mgWins: p.mgWins,
        pos: p.pos, prev: p.prevPos,
        inv: p.inv.slice(),
        // The mesh belongs to the client's own renderer and must not be sent;
        // the client re-attaches its own when a buddy appears.
        allies: p.allies.map(a => ({ type: a.type, turnsRemaining: a.turnsRemaining, shieldCharges: a.shieldCharges })),
        shield: !!p._shielded,
        districts: { ...p.districtsVisited },
        laps: p.fullCircuitsCompleted,
        claimed: p.contractsClaimed,
        buddies: p.alliesClaimed,
        duels: p.duelsWon,
        bought: p.itemsBought,
        streak: p.consecutiveMgWins,
        cab: !!p.cabbieUsedThisRound,
        // Star Territory. Stars ARE the score on that board, so a client whose
        // snapshot did not carry them would paint every HUD and the whole win
        // screen at zero while the host played a real match.
        stars: p.stars || 0,
        shards: p.shards || 0,
        starsBought: p.starsBought || 0,
        shardStars: p.shardStars || 0,
        aw: p.awardStats ? { ...p.awardStats } : null,
    };
}

// The full-screen beats worth reconciling. Deliberately not everything with a
// `display` property:
//
//   • The map and the bounty sheet are LOCAL views. Scouting the board on
//     somebody else's turn is a legitimate thing to be doing and no other
//     device gets a say in it.
//   • A beat only belongs here if the host raises it for the whole table or
//     mirrors it to one player — which means the host has its own copy open,
//     which means its absence from this list genuinely means "it is over".
//   • A parallel minigame round (#solo-layer) is deliberately NOT here, and the
//     reason has changed. It used to be that each player dismissed their own
//     card when they started playing, so the devices were MEANT to be out of
//     step. They are not any more: READY is a vote, the host holds a gate, and
//     every card comes down together on `soloGo`. But the take-down is still
//     explicit rather than driven by this list, because the host's own card is
//     down for the whole round while it plays — under this list that absence
//     would read as "the round is over" and close the scoreboard on everybody
//     the moment the host started. `soloClose` says it once, honestly.
export const BEAT_OVERLAYS = [
    'ally-arrival',      // the buddy report — the one that stranded a client
    'gate-overlay',
    'minigame-layer',
    'mg-intro-overlay',
    'city-briefing',
    'modal-overlay',     // the shared container for every card
    'win-screen',
];

function _overlaysOf() {
    if (typeof document === 'undefined') return [];
    return BEAT_OVERLAYS.filter(id => {
        const el = document.getElementById(id);
        return !!el && getComputedStyle(el).display !== 'none';
    });
}

// Only the squares whose type or owner can change during a match — traps,
// bought tiles, the gate. Sending all 100 every snapshot is affordable but
// pointless; sending the ones that move is both.
function _boardOf(state) {
    const out = {};
    for (const id in state.board) {
        const b = state.board[id];
        if (!b) continue;
        out[id] = b.owner === undefined ? b.type : [b.type, b.owner];
    }
    return out;
}

// A cheap change detector. The host polls rather than emitting from forty call
// sites (see NetSync), so it needs to know whether anything actually moved
// without diffing two object graphs.
export function signature(snap) {
    return JSON.stringify([
        snap.gs, snap.cam, snap.ap, snap.turns, snap.round, snap.gate,
        snap.p.map(p => [p.pos, p.coins, p.inv.length, p.allies.length, p.shield, p.mgWins, p.cab]),
        snap.buddy && [snap.buddy.nodeId, snap.buddy.roundsLeft],
        snap.bounties.map(b => [b.id, b.prog.join('/')]),
        snap.ov.join('|'),
        snap.lm ? Object.entries(snap.lm).sort().join(';') : '', snap.lp ? Object.entries(snap.lp).sort().join(';') : '', snap.tt || '', snap.ts,
    ]);
}
