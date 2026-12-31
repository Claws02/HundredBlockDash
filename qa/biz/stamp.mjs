// Writes what src/site.js says into the pages, because the machines that make link previews don't run scripts.
//   node qa/biz/stamp.mjs           stamps every page (scripts of the game's own, like the play/ pages, are made too: SITE_PAGES below)
//   node qa/biz/stamp.mjs --check   changes nothing; fails if a page doesn't say what src/site.js says, or a picture is missing or the wrong size
//
// In a page:   <!-- site:tags --> … <!-- /site:tags -->      the preview tags, for this page (data in site.pages.mjs)
//              <!-- if:counts --> … <!-- /if:counts -->       kept as it is, but shown only while that switch is on (the policies): the
//              <!-- if:!counts --> … <!-- /if:!counts -->     hidden one is wrapped as a comment, so the page never says what isn't so
// A page's Content-Security-Policy gets the counting and pass servers' addresses when they are used, and loses them when not.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), CHECK = process.argv.includes('--check'), at = p => path.join(ROOT, p), bad = [];
const { SITE } = await import(at('src/site.js')), { PAGES, made = () => ({}) } = await import(at('scripts/site.pages.mjs'));
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
if (!/^https:\/\/[^?#]+\/$/.test(SITE.home)) bad.push('SITE.home must start with https:// and end with a slash');
export const live = { counts: !!(SITE.on.counts && SITE.counts), pass: !!SITE.on.pass, ads: !!SITE.on.ads, move: !!SITE.on.move };

/** Width and height of a JPEG or PNG. */
function size(file) {
    const b = fs.readFileSync(file); if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
    for (let i = 2; i < b.length;) { if (b[i] !== 0xff) return null; const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } return null;
}
export function tags({ url = '', title, say, picture, alt }) {
    const link = SITE.home + url, img = SITE.home + picture, f = at(picture), s = fs.existsSync(f) ? size(f) : null;
    if (!s) bad.push(`${picture} is missing`); else if (s[0] !== 1200 || s[1] !== 630) bad.push(`${picture} is ${s.join('x')}, not 1200x630`); else if (fs.statSync(f).size > 300 * 1024) bad.push(`${picture} is over 300 KB: some apps won't show it`);
    return [`<meta name="description" content="${esc(say)}">`, `<link rel="canonical" href="${esc(link)}">`, ...Object.entries({ type: 'website', site_name: SITE.name, title, description: say, url: link, image: img, 'image:width': 1200, 'image:height': 630, 'image:alt': alt }).map(([k, v]) => `<meta property="og:${k}" content="${esc(v)}">`), ...Object.entries({ card: 'summary_large_image', title, description: say, image: img, 'image:alt': alt }).map(([k, v]) => `<meta name="twitter:${k}" content="${esc(v)}">`)].join('\n    ');
}
export function stamp(html, page) {
    if (page.title) { if (!/<!-- site:tags -->[\s\S]*?<!-- \/site:tags -->/.test(html)) bad.push(`${page.file} has no place for its tags`); html = html.replace(/<!-- site:tags -->[\s\S]*?<!-- \/site:tags -->/, () => `<!-- site:tags -->\n    ${tags(page)}\n    <!-- /site:tags -->`); }
    html = html.replace(/<!-- if:(!?)(\w+) -->(?:\n<!--off)?([\s\S]*?)(?:off-->\n)?<!-- \/if:\1\2 -->/g, (_, no, k, inner) => { if (!(k in live)) { bad.push(`${page.file}: no switch called ${k}`); return _; } return `<!-- if:${no}${k} -->${(no ? !live[k] : live[k]) ? inner : `\n<!--off${inner}off-->\n`}<!-- /if:${no}${k} -->`; });
    const also = [live.counts && SITE.counts, live.pass && SITE.pass?.url].filter(Boolean);
    return html.replace(/(Content-Security-Policy" content="[^"]*?)(?:; connect-src 'self'[^;"]*)?(; object-src)/, (_, a, b) => `${a}${also.length ? `; connect-src 'self' ${also.join(' ')}` : ''}${b}`);
}
const out = {};
for (const p of PAGES) out[p.file] = stamp(fs.readFileSync(at(p.file), 'utf8'), p);
Object.assign(out, await made({ SITE, tags, esc }));
let n = 0; for (const [f, text] of Object.entries(out)) { const was = fs.existsSync(at(f)) ? fs.readFileSync(at(f), 'utf8') : null; if (was === text) continue; n++; if (CHECK) bad.push(`${f} doesn't say what src/site.js says`); else { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), text); } }
if (fs.existsSync(at('play'))) for (const d of fs.readdirSync(at('play'))) if (!out[`play/${d}/index.html`]) { if (CHECK) bad.push(`play/${d} is for a game that isn't there any more`); else fs.rmSync(at(`play/${d}`), { recursive: true }); }
if (bad.length) { console.error(`FAIL pages:\n  ${bad.slice(0, 20).join('\n  ')}${CHECK ? '\n  Run: node qa/biz/stamp.mjs' : ''}`); process.exitCode = 1; } else console.log(`ok   ${Object.keys(out).length} pages say ${SITE.home}${CHECK ? '' : `, ${n} changed`}`);
