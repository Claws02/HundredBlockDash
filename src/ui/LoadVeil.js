// The cover over a board while it is being built.
//
// Starting a match used to hide the menus and show the game container at
// once, then build the whole 3D scene in one blocking go and start the
// opening flyover on the next frame. On a phone that meant a beat of empty
// background, the board appearing in one jump, and the first seconds of the
// flyover stuttering while the GPU compiled every material the first time
// the camera saw it. The veil goes up before anything is hidden, stays while
// the scene is built and warmed (Renderer.warmUp), and fades out as the
// flyover starts moving, so the first thing anyone sees of a board is a
// finished, moving board.
import * as Settings from '../core/Settings.js';

let _el = null;
let _hideTimer = null;

function _reduceMotion() { try { return !!Settings.get('reduceMotion'); } catch (e) { return false; } }

/** Put the veil up. `title` is the board's name. Safe to call twice. */
export function show(title) {
    clearTimeout(_hideTimer);
    if (!_el) {
        _el = document.createElement('div');
        _el.id = 'load-veil';
        _el.setAttribute('role', 'status');
        _el.setAttribute('aria-live', 'polite');
        _el.innerHTML = '<div class="lv-title bfont"></div>'
            + '<div class="lv-dots" aria-hidden="true"><i></i><i></i><i></i></div>'
            + '<div class="lv-sub">Setting up the board</div>';
        document.body.appendChild(_el);
    }
    _el.querySelector('.lv-title').textContent = title || '';
    _el.classList.toggle('lv-still', _reduceMotion());
    _el.classList.remove('lv-out');
    _el.style.display = 'flex';
}

/** Fade the veil out. Calls `onGone` when it is fully off the screen. */
export function hide(onGone) {
    if (!_el || _el.style.display === 'none') { if (onGone) onGone(); return; }
    const ms = _reduceMotion() ? 150 : 450;
    _el.style.setProperty('--lv-fade', ms + 'ms');
    _el.classList.add('lv-out');
    clearTimeout(_hideTimer);
    _hideTimer = setTimeout(() => {
        if (_el) _el.style.display = 'none';
        if (onGone) onGone();
    }, ms);
}

export function isUp() { return !!_el && _el.style.display !== 'none' && !_el.classList.contains('lv-out'); }
