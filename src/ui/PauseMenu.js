// ============================================================
// PAUSE MENU — the match stops, and the player can leave it properly.
// ============================================================
//
// There was no way to stop a match. Settings lived only on the splash, there was
// no quit short of closing the app, and when the app went to the background the
// turn engine carried on: bot turns played themselves out unseen. On Android the
// hardware Back button would have closed the app mid-match (RELEASE_AUDIT RA-04).
//
// Opening this menu stops the match clock (Director.pause — every scheduled beat
// comes off the clock) and freezes the board (Renderer.setGamePaused — hops,
// dice, camera and set pieces stand still while the scene keeps drawing).
// It opens by itself when the page is hidden, and on Back.
//
// Online matches are not paused: one phone cannot stop everybody else's clock,
// and a local pause there would only desync this replica. The button is hidden.
// ============================================================

import { state } from '../core/GameState.js';
import * as Director from '../core/Director.js';
import * as Renderer from '../engine/Renderer.js';
import * as Onboarding from './Onboarding.js';
import * as Home from './Home.js';
import { sfx } from '../claw-core/engine/AudioManager.js';

let _open = false;
let _onQuit = null;

function _online() { return typeof state.localSeat === 'number' || !!state.netReplica; }

// A minigame is on screen: its intro card, the ready board, the round itself
// or its result. state.mgActive alone is true only while a round is being
// played, so the menu used to open over the intro card and the result card
// too. That was the frozen pause after leaving the app: the minigame layer
// cancels every touchstart on the page while gameState is MINIGAME or
// MINIGAME_INTRO (it stops the browser scrolling and zooming mid-game), and a
// phone makes no click from a touch whose touchstart was cancelled. The menu
// showed, and none of its buttons could be pressed.
function _inMinigame() {
    return !!state.mgActive || state.gameState === 'MINIGAME' || state.gameState === 'MINIGAME_INTRO';
}

// A match is on the board: not the menus, not the win screen, not a minigame
// (a minigame has its own clock and its own "paused by browser" notice).
function _inMatch() {
    return !!state.gameStarted && !_inMinigame() &&
        !['INIT', 'WIN', 'GAME_OVER'].includes(state.gameState) &&
        getComputedStyle(document.getElementById('win-screen')).display === 'none';
}

export function isOpen() { return _open; }

export function init({ onQuit }) {
    _onQuit = onQuit;
    const btn = document.getElementById('btn-pause');
    if (btn) btn.addEventListener('click', () => open());

    const ov = document.getElementById('pause-overlay');
    ov.innerHTML = `
        <div class="ob-panel pause-panel" role="dialog" aria-modal="true" aria-labelledby="pause-title">
            <div class="ob-title bfont" id="pause-title">⏸ PAUSED</div>
            <div class="pause-sub">The match is on hold. Nothing moves until you come back.</div>
            <button class="ob-btn ob-btn-primary pause-btn" id="pause-resume">▶ RESUME</button>
            <button class="ob-btn pause-btn" id="pause-rules">❓ RULES &amp; SPACES</button>
            <button class="ob-btn pause-btn" id="pause-howto">📖 HOW TO PLAY</button>
            <button class="ob-btn pause-btn" id="pause-settings">⚙️ SETTINGS</button>
            <button class="ob-btn ob-btn-ghost pause-btn" id="pause-quit">🏠 QUIT TO MENU</button>
            <div class="pause-confirm" id="pause-confirm" style="display:none;">
                <div>Leave this match? It can't be picked up again later.</div>
                <div class="pause-row">
                    <button class="ob-btn ob-btn-ghost pause-btn" id="pause-quit-no">STAY</button>
                    <button class="ob-btn ob-btn-danger pause-btn" id="pause-quit-yes">LEAVE</button>
                </div>
            </div>
        </div>`;
    document.getElementById('pause-resume').addEventListener('click', close);
    document.getElementById('pause-rules').addEventListener('click', () => Onboarding.openRules());
    document.getElementById('pause-howto').addEventListener('click', () => Onboarding.openHowToPlay());
    document.getElementById('pause-settings').addEventListener('click', () => Onboarding.openSettings());
    document.getElementById('pause-quit').addEventListener('click', () => {
        document.getElementById('pause-confirm').style.display = '';
    });
    document.getElementById('pause-quit-no').addEventListener('click', () => {
        document.getElementById('pause-confirm').style.display = 'none';
    });
    document.getElementById('pause-quit-yes').addEventListener('click', () => { _onQuit && _onQuit(); });
    // A touch on the menu is the menu's alone. Anything listening on the whole
    // page that cancels touchstart (the minigame layer's gesture block is one)
    // would otherwise stop the phone making a click from it, and every button
    // here would go dead while still showing.
    ov.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });

    // The app went to the background: stop the match where it stands.
    // pagehide as well: a page put in the back/forward cache may not get a
    // visibilitychange first.
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) open({ quiet: true }); else _settle();
    });
    window.addEventListener('pagehide', () => open({ quiet: true }));
    window.addEventListener('pageshow', _settle);
    window.addEventListener('focus', _settle);
    // Back (Android hardware Back in a wrapper, the browser's Back on the web)
    // opens the pause menu instead of leaving; Back again while it is open
    // resumes. A history entry is kept under the match for that to work.
    // Over a minigame Back does nothing, and the entry is put back.
    window.addEventListener('popstate', () => {
        if (_open) close();
        else if (_inMatch()) open();
        else if (!(state.gameStarted && _inMinigame())) return;
        _guardHistory();
    });
    _wireNative();
}

// Back in front: the menu and the clock must agree. If the menu is up, the
// match clock and the board stay stopped and the menu is showing; if a
// minigame took the screen while the menu was up, the menu steps aside
// (quietly, without the resume sound) rather than sit on top of it.
function _settle() {
    if (!_open) return;
    if (!_inMatch()) { _close(true); return; }
    Director.pause();
    Renderer.setGamePaused(true);
    document.getElementById('pause-overlay').style.display = 'flex';
}

// In the Capacitor build: Android's hardware Back and the OS telling us the app
// went to the background come from the App plugin, not the web page — without
// these, Back closed the app mid-match. Absent on the web; nothing happens.
function _wireNative() {
    const App = window.Capacitor?.Plugins?.App;
    if (!App || !App.addListener) return;
    App.addListener('backButton', () => {
        if (_open) { close(); return; }
        if (_inMatch()) { open(); return; }
        // Mid-minigame Back must not close the app on the players.
        if (state.gameStarted && _inMinigame()) return;
        // On the home screen's PLAY / FRIENDS sheet, Back is the sheet's ← BACK.
        if (Home.back()) return;
        // Anywhere else — the menus — Back leaves, as Android users expect.
        try { App.exitApp(); } catch (e) {}
    });
    App.addListener('appStateChange', ({ isActive }) => { if (!isActive) open({ quiet: true }); else _settle(); });
}

// Call when a match begins, so Back has something to pop.
export function armBackButton() { _guardHistory(); _syncButton(); }

function _guardHistory() {
    try { history.pushState({ hbd: 'match' }, ''); } catch (e) {}
}

function _syncButton() {
    const btn = document.getElementById('btn-pause');
    if (btn) btn.style.display = _online() ? 'none' : '';
}

export function open(opts = {}) {
    if (_open || _online() || !_inMatch()) return false;
    _open = true;
    Director.pause();
    Renderer.setGamePaused(true);
    document.getElementById('pause-confirm').style.display = 'none';
    document.getElementById('pause-overlay').style.display = 'flex';
    if (!opts.quiet) sfx('countdown');
    return true;
}

export function close() { _close(false); }

function _close(quiet) {
    if (!_open) return;
    _open = false;
    document.getElementById('pause-overlay').style.display = 'none';
    Renderer.setGamePaused(false);
    Director.resume();
    if (!quiet) sfx('go');
}
