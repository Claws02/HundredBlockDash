// Remote player names: `npm run names`. Needs only Node.
//
// Names typed on another phone are shown in HUD rows and modals that are built
// with innerHTML, so they are cleaned where they arrive (src/net/PlayerName.js).
// This checks the cleaner, and that every place in src/net that sets a
// player's or seat's name goes through it.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanName, NAME_MAX } from '../src/net/PlayerName.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const eq = (got, want, what) => { if (got !== want) problems.push(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };

eq(cleanName('Dad'), 'Dad', 'plain name');
eq(cleanName('  Dad  '), 'Dad', 'trimmed');
eq(cleanName('<b>Dad</b>'), 'bDad/b', 'markup characters removed');
eq(cleanName('<img src=x onerror=alert(1)>'), 'img src=x oner', 'script attempt defused and cut');
eq(cleanName('Tom & "Jerry"'), 'Tom Jerry', 'ampersand and quotes removed');
eq(cleanName('a\u0000b\nc\td'), 'abcd', 'control characters removed');
eq(cleanName('x'.repeat(40)).length, NAME_MAX, 'long name cut');
eq(cleanName(''), 'Player', 'empty falls back');
eq(cleanName(null, 'P2'), 'P2', 'missing falls back to the seat name');
eq(cleanName('<<<>>>', 'P3'), 'P3', 'all-markup falls back');
eq(cleanName({ toString() { return 'Obj'; } }), 'Obj', 'non-string coerced');
eq(cleanName('Zoë 🎲'), 'Zoë 🎲', 'letters and emoji kept');

const netDir = join(ROOT, 'src/net');
for (const f of readdirSync(netDir).filter(f => f.endsWith('.js') && f !== 'PlayerName.js')) {
    readFileSync(join(netDir, f), 'utf8').split('\n').forEach((line, i) => {
        if (/\.name\s*=[^=]/.test(line) && !/cleanName\(/.test(line))
            problems.push(`src/net/${f}:${i + 1} sets a name without cleanName: ${line.trim()}`);
    });
}

if (problems.length) { console.log('FAIL names\n  - ' + problems.join('\n  - ')); process.exit(1); }
console.log('PASS names: remote names cleaned (12 cases) and every name set in src/net goes through cleanName');
