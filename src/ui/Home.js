// ============================================================
// HOME — which panel of the splash is showing.
// ============================================================
//
// The splash used to put every choice on one screen: four mode buttons, two
// rows of chips, RESUME, NEXT, the arcade, HOW TO PLAY and SETTINGS. It is now
// three doors (PLAY, PLAY WITH FRIENDS, MINIGAMES) and a sheet behind the first
// two. This module only moves between them; picking a mode, a seat count or a
// difficulty is still main.js's [data-mode] / [data-players] / [data-diff]
// wiring, unchanged, so anything that taps those directly (the QA agent does)
// still sets the game up the same way from any panel.
//
//   #splash[data-panel] = home | play | friends     (CSS shows the panel)
//   #splash[data-mode]  = the friends' mode picked   (NEXT shows once there is one)
// ============================================================

import * as HomeHero from './HomeHero.js';
import { MG_TYPES } from '../claw-core/config/MinigameRegistry.js';

const $ = id => document.getElementById(id);
const TITLES = { play: 'PLAY vs BOTS', friends: 'PLAY WITH FRIENDS' };
const NOTES = { '1p': 'you + bots', pass: 'on this phone' };
let _wired = false;

export function init() {
    if (_wired) return;
    const splash = $('splash');
    if (!splash) return;
    _wired = true;

    // PLAY *is* the 1P mode button, so main.js has already selected the mode
    // (and shown the seat and difficulty pickers) by the time this runs.
    $('btn-play')?.addEventListener('click', () => show('play'));
    $('btn-friends')?.addEventListener('click', () => show('friends'));
    $('btn-home-back')?.addEventListener('click', () => back());
    document.querySelectorAll('#home-friends [data-mode]').forEach(b =>
        b.addEventListener('click', () => _pickFriendsMode(b.dataset.mode)));

    // The lobby's ← BACK hid the lobby and nothing else, which left an empty
    // gradient behind it. It comes back to the panel it was opened from.
    $('btn-lobby-back')?.addEventListener('click', () => {
        splash.style.display = '';
        show('friends');
    });

    // Escape on a keyboard is the BACK button. (Android's hardware Back asks
    // back() through PauseMenu.)
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && back()) e.preventDefault();
    });

    syncResume();
    // The fact chip says how many games the arcade really has.
    const mg = $('home-mg-count');
    if (mg && MG_TYPES.length) mg.textContent = String(MG_TYPES.length);
    // The live board behind the front screen. It watches #splash itself, so
    // every way of leaving (a match, the arcade, the lobby) stops it.
    HomeHero.init();
}

/** RESUME, when there is a match to resume, is the primary button. */
export function syncResume() {
    const btn = $('btn-resume');
    const splash = $('splash');
    if (!btn || !splash) return;
    splash.classList.toggle('has-resume', btn.style.display !== 'none');
}

/** Show one panel: 'home', 'play' or 'friends'. */
export function show(panel) {
    const splash = $('splash');
    if (!splash) return;
    if (!TITLES[panel]) panel = 'home';
    splash.dataset.panel = panel;
    if (panel !== 'play') {
        // Leaving PLAY, or arriving at FRIENDS: nothing is picked yet, so the
        // seat chips and NEXT wait for SAME PHONE / TABLETOP.
        delete splash.dataset.mode;
        document.querySelectorAll('#home-friends [data-mode]').forEach(b => b.classList.remove('sel'));
        for (const id of ['players-select', 'difficulty-select']) { const el = $(id); if (el) el.style.display = 'none'; }
    }
    if (panel !== 'home') {
        $('home-setup-title').textContent = TITLES[panel];
        _note(panel === 'play' ? '1p' : '');
    }
    splash.scrollTop = 0;
    // Keyboard users land on the first thing in the new panel. Touch users see
    // no ring (CSS draws one for :focus-visible only).
    const first = panel === 'home' ? ($('btn-resume')?.style.display !== 'none' ? $('btn-resume') : $('btn-play'))
                : panel === 'play' ? $('btn-next') : document.querySelector('#home-friends [data-mode]');
    try { first?.focus({ preventScroll: true }); } catch (e) {}
}

/** Go one panel back. False when already on the front (or not on the splash). */
export function back() {
    const splash = $('splash');
    if (!splash || splash.style.display === 'none' || splash.dataset.panel === 'home') return false;
    show('home');
    return true;
}

function _pickFriendsMode(mode) {
    const splash = $('splash');
    splash.dataset.mode = mode;
    _note(mode);
}

function _note(mode) {
    const el = $('players-note');
    if (el) el.textContent = NOTES[mode] ? `(${NOTES[mode]})` : '';
}
