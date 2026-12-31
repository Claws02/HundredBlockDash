// The code every CLAW game shares is written once and copied. This fails when a copy differs.
//   node qa/biz/copies.mjs                 every shared file here is the one in the list (qa/biz/SHARED.json)
//   node qa/biz/copies.mjs --others        … and the other games' lists, on GitHub, say the same (CI: on the published branch and daily)
//   node qa/biz/copies.mjs --with DIR …    … and the same files in those folders are the same, byte for byte
//   node qa/biz/copies.mjs --write         after changing shared code: makes the list anew and raises its version. Then copy the files and the list to every game.
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), LIST = 'qa/biz/SHARED.json', FOLDERS = ['src/biz', 'qa/biz'], args = process.argv.slice(2);
const OTHERS = { CLAWGames: 'main', HundredBlockDash: 'main', CLAWRun: 'main', Elemental: 'claude/elemental-game-design-os46tu' };
const sha = b => createHash('sha256').update(String(b).replace(/\r\n/g, '\n')).digest('hex').slice(0, 24), files = root => FOLDERS.flatMap(d => (fs.existsSync(path.join(root, d)) ? fs.readdirSync(path.join(root, d)).sort().map(f => `${d}/${f}`) : [])).filter(f => f !== LIST);
const hashes = root => Object.fromEntries(files(root).map(f => [f, sha(fs.readFileSync(path.join(root, f), 'utf8'))])), bad = [];
const compare = (a, b, who) => { for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[f] !== b[f]) bad.push(`${f} ${!b[f] ? `is missing from ${who}` : !a[f] ? `is only in ${who}` : `differs from ${who}`}`); };
const here = hashes(ROOT), was = fs.existsSync(path.join(ROOT, LIST)) ? JSON.parse(fs.readFileSync(path.join(ROOT, LIST), 'utf8')) : { version: 0, files: {} };
if (args.includes('--write')) { const same = JSON.stringify(here) === JSON.stringify(was.files); fs.writeFileSync(path.join(ROOT, LIST), JSON.stringify({ version: was.version + (same ? 0 : 1), files: here }, null, 1) + '\n'); console.log(`shared code version ${was.version + (same ? 0 : 1)}: ${Object.keys(here).length} files`); process.exit(0); }
compare(here, was.files, 'the list');
for (const d of args.includes('--with') ? args.slice(args.indexOf('--with') + 1) : []) compare(here, hashes(d), d);
if (args.includes('--others')) for (const [repo, branch] of Object.entries(OTHERS)) {
    const r = await fetch(`https://raw.githubusercontent.com/Claws02/${repo}/${branch}/${LIST}`).catch(e => ({ status: e.message }));
    if (r.status === 404) { console.log(`  ${repo}: no shared code there yet`); continue; } if (!r.ok) { console.log(`  ${repo}: couldn't look (${r.status})`); continue; }
    const o = await r.json(); if (o.version !== was.version) bad.push(`${repo} has version ${o.version} of the shared code, this has ${was.version}`); else compare(was.files, o.files, repo);
}
if (bad.length) { console.error(`FAIL shared code:\n  ${bad.join('\n  ')}`); process.exit(1); }
console.log(`ok   shared code version ${was.version}: ${Object.keys(here).length} files, all the same`);
