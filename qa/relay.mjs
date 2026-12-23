// RELAY: src/net/Relay.js against a fake Cloudflare Worker (no network).
// The relay credentials a room gets from the shared CLAW Worker: on, cached,
// refreshed before they lapse, cap reached, Worker down, slow Worker, and
// rooms still joining with STUN only when there is no relay.
// usage: node qa/relay.mjs
import * as Relay from '../src/net/Relay.js';
import { RELEASE } from '../src/config/Release.js';

let pass = 0, fail = 0;
const ok = (c, m) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${m}`); c ? pass++ : fail++; };
const URL_ = 'https://claw-turn.example.workers.dev/ice';
const worker = (body, opts = {}) => { const f = async (u, o) => { f.calls++; f.last = u; if (opts.throws) throw new Error('down'); if (opts.hang) await new Promise((r, j) => o.signal.addEventListener('abort', () => j(new Error('aborted')))); return { json: async () => body }; }; f.calls = 0; return f; };
const TURN = { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' };

ok(/^https:\/\/claw-turn\.[a-z0-9-]+\.workers\.dev\/ice\?game=hundred-block-dash$/.test(RELEASE.turnCredentialsUrl), `the app points at the shared Worker, counted as HundredBlockDash: ${RELEASE.turnCredentialsUrl}`);

Relay.resetForTests();
let f = worker({ relay: 'on', iceServers: [TURN], expiresAt: Date.now() + 6 * 3600e3 });
let o = await Relay.connectOpts(f, URL_);
const servers = o.rtcConfig && o.rtcConfig.iceServers || [];
ok(Relay.state() === 'on' && f.last === URL_, 'relay on: credentials fetched from the Worker');
ok(servers.length === 2 && servers[0].urls.some(u => u.startsWith('stun:')), 'public STUN kept first, then the relay');
ok(servers[1].urls.length === 2 && !servers[1].urls.some(u => /:53\?/.test(u)), 'port-53 relay address dropped');
await Relay.connectOpts(f, URL_);
ok(f.calls === 1, 'second join reuses the credentials (one fetch)');

Relay.resetForTests();
f = worker({ relay: 'on', iceServers: [TURN], expiresAt: Date.now() + 5 * 60e3 });
await Relay.connectOpts(f, URL_); await Relay.connectOpts(f, URL_);
ok(f.calls === 2, 'credentials about to lapse are fetched again');

Relay.resetForTests();
o = await Relay.connectOpts(worker({ relay: 'cap', iceServers: [] }), URL_);
ok(Relay.state() === 'cap' && !o.rtcConfig, 'monthly cap reached: no relay, room still forms directly');

Relay.resetForTests();
f = worker(null, { throws: true });
o = await Relay.connectOpts(f, URL_);
ok(Relay.state() === 'error' && !o.rtcConfig, 'Worker down: no relay, no throw');
await Relay.connectOpts(f, URL_);
ok(f.calls === 1, 'after a failure, the next join within a minute does not wait on the Worker again');

Relay.resetForTests();
const t0 = Date.now();
o = await Relay.connectOpts(worker(null, { hang: true }), URL_);
ok(Date.now() - t0 < 6000 && Relay.state() === 'error', `slow Worker gives up in ${Date.now() - t0} ms`);

Relay.resetForTests();
o = await Relay.connectOpts(worker({}), '');
ok(Relay.state() === 'off' && !o.rtcConfig, 'no Worker address: relay off');

console.log(`\nrelay: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
