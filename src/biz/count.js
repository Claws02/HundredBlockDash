// ============================================================
// COUNT: how many people play, without knowing who.
//
// What is sent, at most twice a visit: which game this is, that there was a visit,
// whether a first game was started, how many were finished, whether a room was
// opened, a friend joined, something was shared, whether this device also played
// yesterday (yes or no, worked out here), and a word for the link that brought it.
// Never sent: a name, an id, a score, a code, anything typed. Nothing that could
// tell two people apart, or show that two visits were the same person.
//
// On the device: the day of the last visit, so "came back" can be answered here.
//
// Off when SITE.on.counts is off, when SITE.counts has no address, in the apps,
// anywhere but the game's own addresses, and for a browser that asks not to be
// tracked. Nothing here can reach a game: every way in swallows its own errors,
// nothing waits for an answer, and a failure ends counting for the day.
//
//   start(search)  once, after the game is on screen; `search` is the address's ?… as it was when the page opened
//   mark(what)   'first' | 'finish' | 'room' | 'join' | 'share'
//
// Shared by every CLAW game: same file, letter for letter (qa/biz/copies.mjs).
// ============================================================
import { SITE } from '../site.js';
import { at, native } from './address.js';

export const EVENTS = ['first', 'finish', 'room', 'join', 'share'];
const MOST = 2;                         // messages a visit
const WAIT = 30000;                     // ms before the first one, unless a game starts sooner
const SOON = 4000;                      // ms after the first game starts
const REST = 30 * 60 * 1000;            // a page opened again within half an hour is the same visit
const KEY = () => `${SITE.save}biz.count`;

let _on = false, _sent = 0, _told = false, _timer = 0, _new = {}, _visit = 0, _back = 0, _from = 'direct';

const _today = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const _load = () => { try { return JSON.parse(localStorage.getItem(KEY())) || {}; } catch (e) { return {}; } };
const _save = s => { try { localStorage.setItem(KEY(), JSON.stringify(s)); } catch (e) { /* no storage: "came back" is never said */ } };
const _asked = () => { try { return navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || globalThis.doNotTrack === '1'; } catch (e) { return false; } };

/** Which link: our own word for it (?from=qr), else the kind of site it was on. Never the address itself. */
export function source(search = location.search, referrer = document.referrer, here = location.hostname) {
    const said = new URLSearchParams(search).get('from');
    if (said) return /^[a-z0-9-]{1,20}$/.test(said) ? said : 'other';
    if (/[?&](join|duel|cup|c)=/.test(search)) return 'invite';
    let host = ''; try { host = new URL(referrer).hostname; } catch (e) { return 'direct'; }
    if (host === here) return 'direct';
    const names = { google: 'search', bing: 'search', duckduckgo: 'search', reddit: 'reddit', youtube: 'youtube', tiktok: 'tiktok', instagram: 'instagram', facebook: 'facebook', discord: 'discord', itch: 'itch', twitter: 'x', 't.co': 'x', x: 'x' };
    const word = host === 't.co' ? 't.co' : host.split('.').slice(-2)[0];
    return names[word] || 'other';
}

export const allowed = () => !!(SITE.on.counts && SITE.counts && !native() && at() && !_asked());

export function start(search) {
    try {
        if (_on || !allowed()) return false;
        const s = _load(), now = Date.now(), day = _today(now);
        if (s.stop === day) return false;                       // told to stop, or it failed, earlier today
        _visit = s.t && now - s.t < REST && now >= s.t ? 0 : 1;
        _back = _visit && s.day === _today(now - 864e5) ? 1 : 0; // yesterday, and not said already today
        _from = source(search);
        _save({ ...s, day, t: now });
        _on = true;
        _timer = setTimeout(_send, WAIT);
        document.addEventListener('visibilitychange', () => { if (document.hidden) _send(true); });
        addEventListener('pagehide', () => _send(true));
        return true;
    } catch (e) { return false; }
}

export function mark(what) {
    try {
        if (!_on || !EVENTS.includes(what)) return;
        if (what === 'finish') _new.finish = Math.min(99, (_new.finish || 0) + 1);
        else { if (_told && _told[what]) return; _new[what] = 1; }
        if (what === 'first' && !_sent) { clearTimeout(_timer); _timer = setTimeout(_send, SOON); }
    } catch (e) { /* never a game's problem */ }
}

function _stop() { _on = false; clearTimeout(_timer); _save({ ..._load(), stop: _today() }); }

function _send(leaving = false) {
    try {
        if (!_on || _sent >= MOST) return;
        const first = !_sent;
        if (!first && !(leaving === true && Object.keys(_new).length)) return;   // the second only on the way out, and only with news
        if (first && !_visit && !Object.keys(_new).length) return;               // a reload with nothing new is not news
        clearTimeout(_timer);
        const body = JSON.stringify({ v: 1, g: SITE.game, from: _from, visit: first ? _visit : 0, back: first ? _back : 0, ..._new });
        _told = { ...(_told || {}), ..._new }; _new = {}; _sent++;
        // Plain text, so the browser asks nothing first: one message is one request.
        fetch(`${SITE.counts}/c`, { method: 'POST', body, keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'text/plain' } })
            .then(r => (r.ok ? r.json() : { stop: 1 })).then(a => { if (a && a.stop) _stop(); }).catch(_stop);
    } catch (e) { _on = false; }
}

/** For tests. */
export const _state = () => ({ on: _on, sent: _sent, from: _from, visit: _visit, back: _back });
