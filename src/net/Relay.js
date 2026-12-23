// ============================================================
// RELAY — TURN credentials for rooms, from CLAW's Cloudflare Worker.
// Same module as CLAWGames' src/net/Relay.js; both games share one Worker
// (CLAWGames repo, cloudflare/turn-worker/). Keep the two copies in step.
//
// Phones try to link directly first (public STUN). Phones on mobile data or a
// guest WiFi often can't, and a TURN relay carries their traffic instead. The
// relay's key is a secret, so it lives in a Cloudflare Worker
// (CLAWGames repo, cloudflare/turn-worker/), which hands each phone short-lived credentials and
// stops handing them out once the month's relay use reaches its cap. Then rooms
// still form directly (same WiFi, most home networks); only phones that need
// the relay can't get in, and the room screen says why.
//
// Worker answer: { relay: 'on', iceServers: [...], expiresAt }  or
//                { relay: 'cap' | 'off' | 'error', iceServers: [] }
//
// QA only (127.0.0.1 / localhost pages): ?turn=turn:HOST:PORT[&ice=relay]
// points rooms at a local TURN server, and ice=relay forbids direct links, so
// CI proves a match over the relay alone. Ignored on any other host.
// ============================================================
import { RELEASE } from '../config/Release.js';

const PUBLIC_STUN = { urls: ['stun:stun.l.google.com:19302', 'stun:global.stun.twilio.com:3478'] };
const FETCH_MS = 4000;          // a slow Worker costs a join this much at most
const REFRESH_EARLY_MS = 10 * 60 * 1000;   // fetch fresh credentials 10 min before they lapse
const RETRY_MS = 60 * 1000;     // after a failed fetch, try again on a join a minute later

let _cache = null;              // { rtcConfig, expiresAt }
let _state = RELEASE.turnCredentialsUrl ? 'unknown' : 'off';
let _failedAt = 0;

/** 'on' (relay credentials in hand), 'cap' (month's relay use is spent), 'off' (no relay set up),
 *  'error' (the Worker couldn't be reached or said no), 'unknown' (not asked yet). */
export const state = () => _state;

function _qaConfig() {
    try {
        if (!/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return null;
        const q = new URLSearchParams(location.search), turn = q.get('turn');
        if (!turn || !/^turns?:/.test(turn)) return null;
        return {
            iceServers: [{ urls: [turn], username: q.get('turnuser') || 'claw', credential: q.get('turnpass') || 'claw' }],
            ...(q.get('ice') === 'relay' ? { iceTransportPolicy: 'relay' } : {}),
        };
    } catch (e) { return null; }
}

// Keep only well-formed servers, and drop port-53 TURN URLs (some browsers
// refuse that port and a refused URL only slows the link down).
function _clean(list) {
    return (Array.isArray(list) ? list : []).map(s => {
        if (!s || !s.urls) return null;
        const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter(u => typeof u === 'string' && /^(stun|turns?):/.test(u) && !/:53(\?|$)/.test(u));
        return urls.length ? { ...s, urls } : null;
    }).filter(Boolean);
}

/**
 * The options claw-core's NetTransport.connect should get: an rtcConfig with
 * public STUN plus the relay when there is one, or {} to keep its default.
 */
export async function connectOpts(fetchFn = globalThis.fetch, url = RELEASE.turnCredentialsUrl) {
    const qa = _qaConfig();
    if (qa) { _state = 'on'; return { rtcConfig: qa }; }
    if (!url || typeof fetchFn !== 'function') { _state = 'off'; return {}; }
    const now = Date.now();
    if (_cache && _cache.expiresAt - REFRESH_EARLY_MS > now) return { rtcConfig: _cache.rtcConfig };
    if (_failedAt && now - _failedAt < RETRY_MS) return {};
    try {
        const ctl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = setTimeout(() => ctl && ctl.abort(), FETCH_MS);
        let body;
        try {
            const r = await fetchFn(url, { signal: ctl ? ctl.signal : undefined, cache: 'no-store' });
            body = await r.json();
        } finally { clearTimeout(timer); }
        const servers = _clean(body && body.iceServers);
        if (body && body.relay === 'on' && servers.length) {
            _state = 'on'; _failedAt = 0;
            const expiresAt = Number(body.expiresAt) || now + 60 * 60 * 1000;
            _cache = { rtcConfig: { iceServers: [PUBLIC_STUN, ...servers] }, expiresAt };
            return { rtcConfig: _cache.rtcConfig };
        }
        _state = body && body.relay === 'cap' ? 'cap' : 'error';
        _failedAt = now; _cache = null;
        return {};
    } catch (e) {
        console.warn('[relay] credentials unavailable:', e && e.message);
        _state = 'error'; _failedAt = now; _cache = null;
        return {};
    }
}

/** For tests: forget everything fetched. */
export function resetForTests() { _cache = null; _failedAt = 0; _state = RELEASE.turnCredentialsUrl ? 'unknown' : 'off'; }
