// ============================================================
// MODAL MANAGER — shop, inventory, messages, pass prompts, duel
// All modal HTML is in index.html; this file wires it up.
// ============================================================

import { state } from '../core/GameState.js';
import * as Scenes from './Scenes.js';
import * as Commands from '../core/Commands.js';
import { ITEMS, MAX_INV, DISTRICT_SHOPS, BA_DISCOUNT, GRAND_MALL_DISCOUNT, DUEL_BET_OPTIONS,
         PLAYER_SLOTS, CHAR_ICONS, SPACE_META } from '../config/GameConfig.js';
import { toneFor, applyTone, amountText } from './CardTone.js';
import * as DualRead from './DualRead.js';
import * as ActiveMap from '../config/ActiveMap.js';
import * as Stars from '../core/Stars.js';
import * as Landmarks from '../core/Landmarks.js';

let _controller    = null;
let _wired         = false;
let _duelBetCb     = null;

export function init(controller) {
    _controller = controller;
    if (!_wired) { _wireStaticButtons(); _wired = true; }
}

// ---- Low-level helpers ----

export function showModal(id) {
    // The one place every modal goes up, and therefore the one place worth
    // announcing from. Openers that carry content a client cannot rebuild
    // announce themselves instead (Scenes.SELF_ANNOUNCING).
    if (!Scenes.SELF_ANNOUNCING.has(id)) Scenes.emit('modal', { id, seat: state.activePlayer });
    document.querySelectorAll('.modal-box').forEach(b => b.style.display = 'none');
    const box = document.getElementById(id);
    box.style.display = 'block';
    document.getElementById('modal-overlay').classList.add('act');
    // Toasts are pinned dead centre, which is exactly where a card sits — they
    // were landing on top of the text. Move them off the card while one is up.
    document.body.classList.add('modal-open');
    // Every modal gets the ⟳ flip button, in every play mode. msg-modal is the
    // exception: showMessage() presents it itself because it is the one that
    // carries a tier.
    if (id !== 'msg-modal') DualRead.present(box, { tier: 'owner' });
}

export function closeAllModals() {
    Scenes.emit('closeAll', {});
    _landing = null;
    document.getElementById('modal-overlay').classList.remove('act');
    document.querySelectorAll('.modal-box').forEach(b => b.style.display = 'none');
    document.body.classList.remove('modal-open');
    DualRead.clearAll();
}

// ---- Message modal ----
//
// `opts.tier` decides who this card is for (see DualRead):
//   'shared' — both players need it now (minigame outcome, gate result, the
//              crown). In tabletop the card is drawn twice, facing both ways.
//   'owner'  — the turn-taker's business (space result, item pickup). They get
//              the card; the opponent gets a headline strip on their own edge.
// Default is 'owner', which is what the great majority of these are.
// The coins a player had the moment they landed, so the result card can show
// what the space did to them as one big signed number. Taken by the next card
// raised for that seat; dropped with the modals, so it can never leak into an
// unrelated card later.
let _landing = null;
export function markLanding(seat, coins, kind) {
    _landing = { seat, coins, kind, at: Date.now() };
}

export function showMessage(title, desc, icon, opts = {}) {
    // What the card is about decides its colour (CardTone). `kind` and `coins`
    // can be passed; a landing result reads them from the mark instead.
    let kind  = opts.kind || null;
    let coins = opts.coins;
    const mark = _landing;
    if (mark && mark.seat === state.activePlayer && Date.now() - mark.at < 30000) {
        _landing = null;
        if (!kind) kind = mark.kind;
        const p = state.players[mark.seat];
        if (coins == null && p) coins = p.coins - mark.coins;
    }
    coins = +coins || 0;
    // A set piece raises its card with no icon of its own; the tile's is it.
    if (!icon && kind && SPACE_META[kind]) icon = SPACE_META[kind].ic;
    const tone = toneFor(kind, coins);

    // `seat` matters as much as the text. An owner-tier card is routed to ONE
    // phone, and a card with no seat on it has nowhere to go — it was being
    // dropped rather than delivered. That is the RESULT CARD, the most common
    // beat in the game, so a client's turn reached "what happened to you" and
    // simply stopped: nothing to press, no way to end the turn.
    Scenes.emit('message', {
        title, desc, icon, ticker: opts.ticker,
        tier: opts.tier || 'owner',
        seat: state.activePlayer,
        kind, coins,
    });
    state.msgModalResolving = false;
    const iconEl = document.getElementById('msg-icon');
    iconEl.textContent   = icon || '';
    iconEl.style.display = icon ? '' : 'none';
    document.getElementById('msg-title').textContent = title;
    const descEl = document.getElementById('msg-desc');
    descEl.textContent = desc;
    // "-8 coins!" under a big "−8 🪙" says the same thing twice; the amount
    // line is the readable one, so the echo steps aside.
    descEl.style.display = coins && /^[-+\u2212]?\s*\d+\s*coins?!?$/i.test(String(desc || '').trim()) ? 'none' : '';
    const amt = document.getElementById('msg-amount');
    if (amt) {
        // The number and the coin as two pieces, so the coin can sit smaller
        // than the figure it is counting.
        const [num, coin] = amountText(coins).split(' ');
        amt.textContent = num || '';
        if (coin) { const c = document.createElement('span'); c.className = 'm-coin'; c.textContent = coin; amt.appendChild(c); }
        amt.classList.toggle('up', coins > 0);
        amt.classList.toggle('down', coins < 0);
        amt.style.display = coins ? '' : 'none';
    }
    // Before showModal/present, so the mirrored copy is snapshotted in tone.
    applyTone(document.getElementById('msg-modal'), tone);
    showModal('msg-modal');
    const tier = opts.tier || 'owner';
    const mirrored = DualRead.present(document.getElementById('msg-modal'), { tier });
    // A mirrored card is already in front of both people; a strip on top of it
    // would just be a third copy of the same sentence.
    if (mirrored) DualRead.hideTicker();
    else          { DualRead.ticker(icon, opts.ticker || title);
                    applyTone(document.getElementById('opp-ticker'), tone); }
}

// ---- Shop ----

export function openShop(district, discount) {
    Scenes.emit('shop', { district, discount, seat: state.activePlayer });
    const p           = state.players[state.activePlayer];
    const distKey     = district || 'ring';
    const disc        = discount || 1.0;
    const isFull      = p.inv.length >= MAX_INV;
    const isGrandMall = distKey === 'shop' && disc <= GRAND_MALL_DISCOUNT + 0.01;

    // District title
    const distTitles = {
        ring: '🏪 ITEM SHOP',
        fin:  '💹 WALL STREET EXCHANGE',
        ba:   '🏚️ UNDERGROUND MARKET',
        shop: isGrandMall ? '🛍️ GRAND MALL' : '🏪 SHOPPING PROMENADE',
        ind:  '⚙️ POWER PLANT SUPPLY',
        // Hundred Block Dash realm shops
        woods: '🌲 FOREST CACHE',
        ember: '🌋 MAGMA FORGE',
        fae:   '✨ FAE BAZAAR',
        void:  '🌌 VOID EXCHANGE',
    };
    const titleEl = document.getElementById('shop-modal-title');
    if (titleEl) titleEl.textContent = distTitles[distKey] || '🏪 ITEM SHOP';

    document.getElementById('shop-player-label').textContent = `${p.name} — ${p.coins} coins available`;
    const fullNote = document.getElementById('inv-full-note');
    fullNote.textContent = `🎒 Bag full — buy anyway and you'll pick one of the ${MAX_INV + 1} to drop.`;
    fullNote.style.display = isFull ? 'block' : 'none';

    // Build item list for this district
    const allowedKeys = DISTRICT_SHOPS[distKey] || Object.keys(ITEMS);
    const listEl = document.getElementById('shop-items-list');
    if (listEl) {
        listEl.innerHTML = allowedKeys.map(id => {
            const item = ITEMS[id];
            if (!item) return '';
            const rawPrice  = item.price;
            const price     = disc < 1.0 ? Math.ceil(rawPrice * disc) : rawPrice;
            // A full bag no longer blocks the purchase. You buy, and the
            // discard picker opens with all four items so you choose what to
            // drop — which is the whole point of having built the picker. The
            // old behaviour greyed out the entire shop and left you to work out
            // that you had to leave, use something, and walk back.
            const canBuy    = p.coins >= price;
            const discLabel = disc < 1.0 ? ` <span class="shop-discount">(${Math.round((1 - disc) * 100)}% off)</span>` : '';
            return `<div class="m-row">
                <div class="m-row-info">
                    <b>${item.icon} ${item.name}${discLabel}</b>
                    <small>${item.desc}</small>
                </div>
                <button class="btn-buy" id="buy-${id}" data-item="${id}" data-cost="${price}"${canBuy ? '' : ' disabled'}>${price}💰</button>
            </div>`;
        }).join('');
    }

    if (disc < 1.0) {
        const pct = Math.round((1 - disc) * 100);
        const noteEl = document.getElementById('inv-full-note');
        if (noteEl && !isFull) {
            // show discount banner above full note area
            const discBanner = document.getElementById('shop-discount-banner');
            if (discBanner) { discBanner.style.display = 'block'; discBanner.textContent = `✨ ${pct}% discount applied!`; }
        }
    } else {
        const discBanner = document.getElementById('shop-discount-banner');
        if (discBanner) discBanner.style.display = 'none';
    }

    showModal('shop-modal');
}

// ---- Duel Modal ----

// A duel is a wager, and a wager needs both sides to have something to put up.
// This screen had no close button and disabled any bet neither player could
// cover — so a player on zero coins met a wall of dead buttons with no way out.
// Landing on the tile now pays a stake, which guarantees the LANDER can always
// afford the smallest bet; this handles the other half, where the OPPONENT is
// the one who is broke and no stake to the lander can fix it.
// ============================================================
// CHOOSE YOUR RIVAL
// ============================================================
// The beat before the wager. A duel tile used to pick your opponent for you —
// `nearestRival` — which at three and four seats quietly removed the only
// interesting decision on the square from the person who had just landed on it.
//
// The cards carry the two numbers the choice actually turns on (how far ahead
// or behind they are, and what they are carrying) plus a tag naming why that
// rival stands out, because "pick one of three names" is a coin flip with extra
// steps. A rival with nothing to stake is shown greyed with the reason, rather
// than being hidden — knowing they are broke is worth seeing.
let _duelPickCb = null;

/**
 * `rivals` is [{ id, name, coins, tag, hot }] built by the caller, which is the
 * only place that knows the board. Returns nothing; the choice comes back
 * through the `duelPick` command so a client's press takes the same route as
 * every other decision.
 */
export function showDuelPicker(p, rivals, callback) {
    Scenes.emit('duelPick', { seat: p.id, rivals });
    _duelPickCb = callback;

    const info = document.getElementById('duel-pick-info');
    if (info) info.textContent = `${p.name} — who are you taking on?`;

    const list = document.getElementById('duel-pick-list');
    if (list) {
        list.innerHTML = rivals.map(r => {
            const slot = PLAYER_SLOTS[r.id] || PLAYER_SLOTS[0];
            const face = CHAR_ICONS[state.players[r.id]?.charType] || slot.icon || '🙂';
            return `<button class="duel-pick${r.hot ? ' is-hot' : ''}" data-rival="${r.id}" style="--dp:${slot.hex}">` +
                   `<span class="dp-face">${face}</span>` +
                   `<span><span class="dp-name">${_esc(r.name)}</span>` +
                   `<span class="dp-tag">${_esc(r.tag)}</span></span>` +
                   `<span class="dp-coins">${r.coins} 🪙</span></button>`;
        }).join('');
        list.querySelectorAll('.duel-pick').forEach(btn => {
            btn.addEventListener('click', () => Commands.run('duelPick', +btn.dataset.rival));
        });
    }
    showModal('duel-pick-modal');

    // A bot chooses too, and its choice is shown landing on the card before the
    // screen moves on — a jump cut would read as the game deciding for it.
    if (p.isBot) {
        const want = rivals.find(r => r.hot) || rivals[0];
        setTimeout(() => {
            const el = document.querySelector(`.duel-pick[data-rival="${want.id}"]`);
            if (el) el.classList.add('is-chosen');
            setTimeout(() => Commands.run('duelPick', want.id), 620);
        }, 700);
    }
}

// The choice, as a command, so a client's press is forwarded and the host runs
// the duel — the same route the wager takes.
Commands.define({
    duelPick: rivalId => {
        closeAllModals();
        const cb = _duelPickCb; _duelPickCb = null;
        if (cb) cb(rivalId);
    },
});

function _esc(t) {
    return String(t == null ? '' : t)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function showDuelModal(p, opp, callback) {
    Scenes.emit('duelBet', { seat: p.id, foe: opp.id });
    const maxBet = Math.min(p.coins, opp.coins);
    const canWager = maxBet >= Math.min(...DUEL_BET_OPTIONS);
    // STARS ARE NEVER AT RISK; SHARDS ARE. That is the whole point of the Shard
    // (spec §4.2.8) — Stars are the record of what you did, and the Shard is
    // where the risk lives. Both duellists have to hold one, because a duel
    // needs two stakes and there is no honest exchange rate between a Shard and
    // a pile of coins. It is a third BUTTON rather than a replacement, so
    // staking one is a choice and not something the board does to you.
    const canShard = Stars.canStakeShard(p) && Stars.canStakeShard(opp);
    const canAny = canWager || canShard;

    const infoEl = document.getElementById('duel-info');
    if (infoEl) {
        infoEl.textContent = canAny
            ? `${p.name} vs ${opp.name} — ${p.name} sets the bet!`
            : `${opp.name} has nothing left to put up. No wager this time.`;
    }
    const noteEl = document.getElementById('duel-note');
    if (noteEl) {
        noteEl.textContent = !canAny
            ? 'A duel needs two stakes. Play on.'
            : canShard
                ? 'Winner takes the pot — or put a Star Shard up instead.'
                : 'Winner takes the pot — set your bet!';
    }

    const betsEl = document.getElementById('duel-bet-options');
    if (betsEl) {
        betsEl.style.display = canAny ? '' : 'none';
        const coinBtns = !canWager ? '' : DUEL_BET_OPTIONS.map(amount => {
            const valid = amount <= maxBet;
            return `<button class="duel-bet-btn bfont" data-bet="${amount}"${valid ? '' : ' disabled'}>${amount}<br><span style="font-size:14px;font-family:'Nunito'">coins</span></button>`;
        }).join('');
        const shardBtn = !canShard ? ''
            : `<button class="duel-bet-btn duel-bet-shard bfont" data-bet="shard">✨<br>` +
              `<span style="font-size:14px;font-family:'Nunito'">1 shard</span></button>`;
        betsEl.innerHTML = coinBtns + shardBtn;
    }
    // The escape hatch. Present whenever no bet is possible, so this screen can
    // never be a dead end again whatever the coin counts do. Set below, once
    // the Shard stake has had its say.

    _duelBetCb = callback;
    showModal('duel-modal');

    const outEl2 = document.getElementById('btn-duel-skip');
    if (outEl2) outEl2.style.display = canAny ? 'none' : '';

    if (!canAny) {
        // Nothing to bet: let a bot walk out on its own, and give a human a button.
        if (p.isBot) setTimeout(() => resolveDuelSkip(), 1200);
        return;
    }

    // Bot auto-selects highest affordable bet. It prefers the Shard when it
    // cannot raise a coin wager at all — which is the case the Shard lane
    // exists for — and otherwise keeps its Shards, because a Shard is a
    // quarter of a free Star and ten coins is not.
    if (p.isBot) {
        const botBet = !canWager ? 'shard'
            : ([...DUEL_BET_OPTIONS].reverse().find(a => a <= maxBet) || DUEL_BET_OPTIONS[0]);
        setTimeout(() => {
            closeAllModals();
            const cb = _duelBetCb; _duelBetCb = null;
            if (cb) cb(botBet);
        }, 800);
    }
}

// Leave a duel that cannot be wagered. Calls back with 0, which _startDuel
// already treats as "no duel" — it just never had a way to be told so.
// The bet picker's continuation lives in this module, so — like the branch
// choice and the two buddy modals in UIManager — it is registered as a command
// rather than called from the click handler.
Commands.define({
    duelBet: amount => {
        closeAllModals();
        if (_duelBetCb) { const cb = _duelBetCb; _duelBetCb = null; cb(amount); return; }
        if (_controller) _controller.confirmDuelBet(amount);
    },
});

export function resolveDuelSkip() {
    closeAllModals();
    const cb = _duelBetCb; _duelBetCb = null;
    if (cb) cb(0);
}

// ---- Drop modal (bag full) ----
//
// All four items are on screen at once — the three you carry and the one you
// just picked up — because the decision is a comparison and you cannot make it
// against an item you can't see. Tapping only *selects*; a separate DISCARD
// press commits, so a mis-tap never throws away an item you paid for.
//
// Selecting the incoming item is a legal choice: it means "I'd rather keep what
// I have". For a shop purchase that also means you are not charged.

let _dropSel    = null;   // index into inv, or -1 for the incoming item
let _dropPlayer = null;

export function openDropModal(player, newItemId, cost, returnState) {
    Scenes.emit('dropPick', { seat: player.id, newItemId, cost, returnState });
    state.pendingBuyId         = newItemId;
    if (cost !== undefined && cost !== null) state.pendingBuyCost = cost;
    state.pendingReturnState   = returnState || (state.gameState === 'SHOP' ? 'shop' : 'finish_turn');
    // NOTE: `pendingShopAfterDrop` is the caller's to set — buyItem() sets it
    // just before calling here. This used to overwrite it with `false`, so a
    // purchase made with a full bag was never charged for.
    _dropSel    = null;
    _dropPlayer = player;

    const incoming = ITEMS[newItemId] || { icon: '❓', name: newItemId, desc: '' };
    const bought   = state.pendingShopAfterDrop;
    document.getElementById('drop-desc').textContent =
        `${bought ? 'You bought' : 'You found'} ${incoming.name}, but you can only carry ${MAX_INV}. `
        + `Tap one to throw away — picking ${incoming.name} ${bought ? 'cancels the purchase' : 'leaves it behind'}.`;

    const card = (id, idx, isNew) => {
        const it = ITEMS[id] || { icon: '❓', name: id, desc: '' };
        return `<div class="drop-card${isNew ? ' incoming' : ''}" data-drop-pid="${player.id}" data-drop-idx="${idx}">
            ${isNew ? '<span class="dc-tag">NEW</span>' : ''}
            <span class="dc-toss">TOSS</span>
            <div class="dc-ic">${it.icon}</div>
            <div class="dc-name">${it.name}</div>
            <div class="dc-desc">${it.desc || ''}</div>
        </div>`;
    };
    document.getElementById('drop-inv-row').innerHTML =
        player.inv.map((it, idx) => card(it, idx, false)).join('') + card(newItemId, -1, true);

    _paintDropChoice();
    showModal('drop-modal');
}

// Called on every tap so the button always describes what it is about to do.
function _paintDropChoice() {
    const btn = document.getElementById('btn-confirm-drop');
    document.querySelectorAll('#drop-inv-row .drop-card').forEach(el => {
        el.classList.toggle('sel', _dropSel !== null && parseInt(el.dataset.dropIdx) === _dropSel);
    });
    if (_dropSel === null) {
        btn.disabled = true;
        btn.textContent = 'SELECT ONE TO DISCARD';
    } else {
        const p  = _dropPlayer || state.players[state.activePlayer];
        const id = _dropSel === -1 ? state.pendingBuyId : p.inv[_dropSel];
        btn.disabled = !id;
        btn.textContent = id ? `🗑️ DISCARD ${(ITEMS[id]?.name || id).toUpperCase()}`
                             : 'SELECT ONE TO DISCARD';
    }
    // The card changed, so the opponent's copy of it has to change too.
    DualRead.refresh(document.getElementById('drop-modal'));
}

function _selectDrop(idx) { _dropSel = idx; _paintDropChoice(); }

// ---- Use item modal ----

export function openUseModal() {
    Scenes.emit('useItems', { seat: state.activePlayer });
    const p = state.players[state.activePlayer];
    if (p.inv.length === 0) {
        import('./UIManager.js').then(({ toast }) => toast('Inventory empty!', '#fff'));
        return;
    }
    document.getElementById('use-player-label').textContent = `${p.name} — choose an item:`;
    document.getElementById('use-inv-row').innerHTML = p.inv
        .map((it, idx) => `<button class="drop-item-btn" data-use-pid="${p.id}" data-use-idx="${idx}" style="flex-direction:column;align-items:flex-start;"><span>${ITEMS[it]?.icon || '?'} ${ITEMS[it]?.name || it}</span><small class="drop-item-desc">${ITEMS[it]?.desc || ''}</small></button>`)
        .join('');
    showModal('use-modal');
}

// ---- Pass modal ----

export function showPassModal(desc, gateNext = false) {
    state.gameState = 'PASS_PROMPT';
    document.getElementById('pass-desc').textContent = desc;
    document.getElementById('pass-modal').dataset.gateNext = gateNext ? 'true' : 'false';
    showModal('pass-modal');
}

// ---- Custom dice modal ----

export function openCustomDiceModal() {
    showModal('custom-dice-modal');
}

// ---- Shop offer (pass-through) ----

export function showShopOffer() {
    state.gameState = 'SHOP';
    showModal('shop-offer-modal');
}

// ---- Territory Office offer (Star Territory) ----

/**
 * The BUY / RIDE ON card.
 *
 * It names the price, what is left afterwards, and WHERE THE NEXT STAR WILL GO
 * — because the dispatch is the consequence of the decision and a player should
 * be able to weigh it before they press, not learn it from the cinematic.
 */
// Tidal Isles: buy a landmark, or buy a rival out (core/Landmarks.js). Caleb,
// Dec 23: "they just have to pay more than the last person paid (let people
// select how much they'd like to pay for the landmark)". `o`: { min, max, toll,
// when }. The price is picked here, on the buyer's own phone, and sent with BUY;
// the host checks it again.
let _lm = { min: 0, max: 0, price: 0, nodeId: null, seat: null };
export function showLandmarkOffer(player, nodeId, o = {}) {
    state.gameState = 'ACKNOWLEDGE';
    const min = Math.max(1, o.min | 0), max = Math.max(min, o.max | 0), toll = o.toll | 0;
    Scenes.emit('landmarkOffer', { seat: player.id, node: nodeId, min, max, toll, when: o.when || 'land' });
    _lm = { min, max, price: min, nodeId, seat: player.id };
    const I = Landmarks.info(nodeId);
    const ownerSeat = Landmarks.ownerOf(nodeId), owner = ownerSeat === null ? null : state.players[ownerSeat];
    const last = Landmarks.lastPrice(nodeId);
    const set = (id, t) => { const e = document.getElementById(id); if (e) e.textContent = t; };
    set('lm-offer-icon', I.icon);
    set('lm-offer-title', owner ? `BUY OUT ${owner.name.toUpperCase()}?` : `BUY THE ${I.name.toUpperCase()}?`);
    set('lm-offer-desc', owner
        ? `${owner.name} paid ${last} for the ${I.name}. Beat it and it is yours: they get what you pay. Or pay the ${toll} toll and walk on.`
        : `Nobody owns the ${I.name}. Buy it and rivals pay you to pass it, and it pays you every round.`);
    set('lm-range', min === max ? `${min}` : `${min} to ${max}`);
    set('btn-lm-skip', toll ? `PAY ${toll} TOLL` : 'NOT NOW');
    _lmPaint();
    showModal('landmark-offer-modal');
}
function _lmPaint() {
    const set = (id, t) => { const e = document.getElementById(id); if (e) e.textContent = t; };
    set('lm-price', String(_lm.price));
    set('btn-lm-buy', `BUY FOR ${_lm.price}`);
    const minus = document.getElementById('btn-lm-minus'), plus = document.getElementById('btn-lm-plus');
    if (minus) minus.disabled = _lm.price <= _lm.min;
    if (plus) plus.disabled = _lm.price >= _lm.max;
    const bid = document.getElementById('lm-bid');
    if (bid) bid.hidden = _lm.min === _lm.max;
}
function _lmStep(d) { _lm.price = Math.max(_lm.min, Math.min(_lm.max, _lm.price + d)); _lmPaint(); }
/** QA: the card's price picker. */
export function landmarkOfferState() { return { ..._lm }; }

export function showStarOffer(player, nodeId, price) {
    state.gameState = 'ACKNOWLEDGE';
    Scenes.emit('starOffer', { seat: player.id, node: nodeId, price });
    const region = ActiveMap.regionName(ActiveMap.regionOf(nodeId));
    const to = Stars.dispatchTarget(player, nodeId);
    const toName = to ? ActiveMap.regionName(ActiveMap.regionOf(to)) : null;
    const title = document.getElementById('star-offer-title');
    const desc  = document.getElementById('star-offer-desc');
    const note  = document.getElementById('star-offer-note');
    if (title) title.textContent = `${(player.stars || 0) === 0 ? 'THE SHERIFF\u2019S STAR' : `STAR ${(player.stars || 0) + 1}`}`;
    if (desc) desc.innerHTML =
        `The Star is on its plinth at the <b>${region} Office</b>.<br>` +
        `Post a bond of <b>${price}</b> and pin it on — you would have <b>${player.coins - price}</b> left.`;
    if (note) note.innerHTML = toName
        ? `The next Star is dispatched to the <b>${toName} Office</b>.`
        : 'No other Office is open — the Star stays where it is.';
    showModal('star-offer-modal');
}


// ---- Wire static buttons (called once at init) ----

function _wireStaticButtons() {
    // Message continue
    document.getElementById('btn-msg-continue').addEventListener('click', () => Commands.run('msgContinue'));

    // Shop close
    document.getElementById('btn-close-shop').addEventListener('click', () => Commands.run('closeShop'));

    // Shop buy buttons (delegated on shop-modal)
    document.getElementById('shop-modal').addEventListener('click', e => {
        const btn = e.target.closest('[data-item]');
        if (btn && !btn.disabled) Commands.run('buy', btn.dataset.item, parseInt(btn.dataset.cost));
    });

    // Shop offer
    document.getElementById('btn-shop-offer-enter').addEventListener('click', () => Commands.run('shopEnter'));
    document.getElementById('btn-shop-offer-skip').addEventListener('click',  () => Commands.run('shopSkip'));
    document.getElementById('btn-star-buy').addEventListener('click',  () => Commands.run('starBuy'));
    document.getElementById('btn-star-skip').addEventListener('click', () => Commands.run('starSkip'));
    document.getElementById('btn-lm-buy')?.addEventListener('click',  () => Commands.run('landmarkBuy', _lm.price));
    document.getElementById('btn-lm-minus')?.addEventListener('click', () => _lmStep(-1));
    document.getElementById('btn-lm-plus')?.addEventListener('click',  () => _lmStep(1));
    document.getElementById('btn-lm-skip')?.addEventListener('click', () => Commands.run('landmarkSkip'));

    // Custom dice
    document.getElementById('custom-dice-modal').addEventListener('click', e => {
        const btn = e.target.closest('[data-pick]');
        if (btn) Commands.run('customDice', parseInt(btn.dataset.pick));
    });
    document.getElementById('btn-cancel-custom-dice').addEventListener('click', () => closeAllModals());

    // Pass modal
    document.getElementById('btn-resolve-pass').addEventListener('click', () => Commands.run('passContinue'));

    // Duel escape hatch — shown only when the opponent has nothing to stake, so
    // there is no bet to set. Without it the duel modal has no exit at all.
    document.getElementById('btn-duel-skip').addEventListener('click', () => resolveDuelSkip());

    // Drop modal — tapping a card only selects it; DISCARD commits.
    document.getElementById('drop-inv-row').addEventListener('click', e => {
        const card = e.target.closest('[data-drop-pid]');
        if (card) _selectDrop(parseInt(card.dataset.dropIdx));
    });
    document.getElementById('btn-confirm-drop').addEventListener('click', () => {
        if (_dropSel === null) return;
        Commands.run('dropConfirm', (_dropPlayer || state.players[state.activePlayer]).id,
                     _dropSel, state.pendingBuyId);
    });
    document.getElementById('btn-cancel-drop').addEventListener('click', () => Commands.run('dropCancel'));

    // Use modal
    document.getElementById('use-inv-row').addEventListener('click', e => {
        const btn = e.target.closest('[data-use-pid]');
        if (btn) Commands.run('useItem', parseInt(btn.dataset.usePid), parseInt(btn.dataset.useIdx));
    });
    document.getElementById('btn-cancel-use').addEventListener('click', () => closeAllModals());

    // Duel modal — bet buttons (delegated)
    document.getElementById('duel-modal')?.addEventListener('click', e => {
        const btn = e.target.closest('[data-bet]');
        if (!btn || btn.disabled) return;
        // 'shard' is a STAKE, not an amount. parseInt would turn it into NaN
        // and the duel would settle for nothing at all.
        const raw = btn.dataset.bet;
        const amount = raw === 'shard' ? 'shard' : parseInt(raw);
        closeAllModals();
        Commands.run('duelBet', amount);
    });
}
