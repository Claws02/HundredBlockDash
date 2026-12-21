// Board load-in check: `npm run loadveil`. Needs only Node, no browser.
//
// Starting a match used to show the game container at once, build the scene
// in one blocking go, and start the flyover on the next frame, so a phone
// showed empty background, then the board in one jump, then a stuttering
// first second while every material compiled. The fix puts a cover
// (src/ui/LoadVeil.js) up before the menus go, warms the GPU behind it
// (Renderer.warmUp) and fades it as the flyover starts. This file checks:
//   1. the veil itself, against a small fake DOM: one element, title shown,
//      fade then hide, callback once, reduce-motion fade, re-show cancels a
//      fade, hide with nothing up still calls back;
//   2. the wiring in GameController.startGame and Renderer.warmUp, by reading
//      the source (the same way qa/tokens.mjs scans for centre snaps).
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = p => readFileSync(join(ROOT, p), 'utf8');
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- 1. The veil against a fake DOM --------------------------------------
function fakeEl(tag) {
    const cls = new Set();
    const style = { display: '', props: {}, setProperty(k, v) { this.props[k] = v; } };
    const el = {
        tag, id: '', attrs: {}, style, children: [], _html: '',
        classList: {
            add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c),
            toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); },
        },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        set innerHTML(h) { this._html = h; this._title = { textContent: '' }; },
        get innerHTML() { return this._html; },
        querySelector(sel) { return sel === '.lv-title' ? this._title : null; },
    };
    return el;
}
const body = fakeEl('body');
body.appendChild = el => { body.children.push(el); return el; };
globalThis.document = { body, createElement: fakeEl };
globalThis.__lvSettings = { reduce: false, get(k) { return k === 'reduceMotion' ? this.reduce : undefined; } };

const veilSrc = src('src/ui/LoadVeil.js').replace(
    /import \* as Settings from '\.\.\/core\/Settings\.js';/,
    'const Settings = globalThis.__lvSettings;');
check(veilSrc.includes('globalThis.__lvSettings'), 'LoadVeil.js no longer imports Settings the way this test expects');
const tmp = mkdtempSync(join(tmpdir(), 'loadveil-'));
writeFileSync(join(tmp, 'LoadVeil.mjs'), veilSrc);
const Veil = await import(pathToFileURL(join(tmp, 'LoadVeil.mjs')).href);

check(!Veil.isUp(), 'veil reports up before it was ever shown');
let early = 0; Veil.hide(() => early++);
check(early === 1, 'hide() with nothing up did not call back at once');

Veil.show('CITY');
const el = body.children[0];
check(body.children.length === 1 && el && el.id === 'load-veil', 'show() did not add one #load-veil element');
check(el && el.attrs.role === 'status', 'veil is not announced to screen readers (role=status)');
check(el && el._title.textContent === 'CITY', 'veil does not show the board name');
check(el && el.style.display === 'flex' && Veil.isUp(), 'veil not visible after show()');
Veil.show('HUNDRED BLOCK DASH');
check(body.children.length === 1, 'a second show() added a second veil');
check(el._title.textContent === 'HUNDRED BLOCK DASH', 'a second show() did not update the title');

let gone = 0, t0 = Date.now(), tGone = 0;
Veil.hide(() => { gone++; tGone = Date.now() - t0; });
check(el.classList.contains('lv-out') && !Veil.isUp(), 'hide() did not start the fade');
check(el.style.props['--lv-fade'] === '450ms', `fade length ${el.style.props['--lv-fade']} (want 450ms)`);
check(gone === 0, 'hide() called back before the fade finished');
await sleep(600);
check(gone === 1 && el.style.display === 'none', 'veil not gone (or callback not once) after the fade');
check(tGone >= 400, `callback came ${tGone} ms in, before the fade ended`);

// Show again mid-fade: the pending hide must not take the new veil down.
Veil.show('CITY'); Veil.hide(); Veil.show('CITY');
await sleep(600);
check(el.style.display === 'flex' && Veil.isUp(), 'a show() during a fade was taken down by the old fade');

globalThis.__lvSettings.reduce = true;
Veil.show('CITY');
check(el.classList.contains('lv-still'), 'reduce motion does not stop the pulsing dots');
Veil.hide();
check(el.style.props['--lv-fade'] === '150ms', 'reduce motion does not shorten the fade');
await sleep(250);
check(el.style.display === 'none', 'reduce-motion fade did not finish');

// ---- 2. Wiring ------------------------------------------------------------
const gc = src('src/core/GameController.js');
const start = gc.indexOf('export function startGame(');
const end = gc.indexOf('\nexport function', start + 10);
const sg = start >= 0 ? gc.slice(start, end < 0 ? undefined : end) : '';
check(sg, 'could not find startGame in GameController.js');
const at = s => sg.indexOf(s);
check(at('LoadVeil.show(') >= 0, 'startGame never puts the veil up');
check(at('LoadVeil.show(') < at("getElementById('splash').style.display"), 'menus are hidden before the veil is up');
check(at('LoadVeil.show(') < at("getElementById('game-container').style.display"), 'board container shown before the veil is up');
check(/try\s*\{\s*Renderer\.init\([^)]*\)[^}]*\}\s*catch\s*\([^)]*\)\s*\{\s*LoadVeil\.hide\(\)/.test(sg), 'a failed board build would leave the veil over the error');
// The opening is the map tour now (MapTour.js, played as Fx 'mapTour'); the
// old Renderer.startFlyover call it replaced counts too.
const flys = [...sg.matchAll(/Renderer\.startFlyover\(|Fx\.play\('mapTour'/g)].map(m => m.index);
const warms = [...sg.matchAll(/Renderer\.warmUp\(/g)].map(m => m.index);
check(flys.length >= 1, 'startGame no longer starts the flyover');
check(flys.every(f => warms.some(w => w < f)), 'the flyover can start before the GPU warm-up');
check(warms.length >= 2, 'resumed matches skip the warm-up');
check(/Renderer\.warmUp\([\s\S]*?\{\s*keepCamera:\s*true\s*\}\)/.test(sg), 'resume warm-up would move the camera off the active player');
check((sg.match(/if \(!state\.gameStarted\) \{ LoadVeil\.hide\(\); return; \}/g) || []).length >= 2, 'quitting while the board loads can leave the veil up');

const r = src('src/engine/Renderer.js');
const ws = r.indexOf('export function warmUp(');
const wu = ws >= 0 ? r.slice(ws, r.indexOf('\n}\n', ws)) : '';
check(wu, 'Renderer.warmUp is missing');
check(wu.includes('renderer.compile(scene, camera)'), 'warmUp does not precompile the shaders');
check(wu.includes('renderer.initTexture('), 'warmUp does not upload the textures');
check(/requestAnimationFrame\(tick\)/.test(wu) && /setTimeout\(done,\s*\d+\)/.test(wu), 'warmUp lacks the two-frame wait or its timeout (a hidden tab would hang the load)');
check(/_quality\.since\s*=\s*-WARM_GRACE/.test(wu) && /const WARM_GRACE\s*=\s*[1-9]/.test(r), 'warmUp does not give the adaptive resolution a grace period (it would drop resolution for load spikes)');
check(/if \(called\) return;/.test(wu), 'warmUp could call back twice');

const css = src('css/styles.css');
const z = (sel) => { const m = css.match(new RegExp(sel + '\\s*\\{[^}]*z-index:\\s*(\\d+)')); return m ? +m[1] : null; };
check(z('#load-veil') > (z('#splash') || 0), 'veil does not sit above the splash');
check(/prefers-reduced-motion[^{]*\{[^}]*#load-veil/.test(css), 'no OS reduce-motion rule for the veil');

if (problems.length) {
    console.log('FAIL load veil\n  - ' + problems.join('\n  - '));
    process.exit(1);
}
console.log('PASS load veil: fake-DOM behaviour (fade, callbacks, reduce motion, re-show) and startGame/warmUp wiring');
