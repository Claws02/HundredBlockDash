// Looks at a game's new buttons and pages in a real browser (Playwright, in GitHub Actions), at a phone's, a tablet's and a computer's
// size: nothing runs off the screen, every new button is big enough to hit, the words are big enough to read, no page has an error,
// and nothing is fetched from anywhere else. One picture of each, printed into the log with QA_LOG_PICS=1.
//   (says: { 'part of an address': what it answers }: a server the game asks, played by the test, so no real one is.)
//   looks({ name: { open: '?play=x', run: 'code in the page', see: '.selector', site: ON(), free: true } }, 'an expression that is true once the game has started')
// `site` hands the page a changed src/site.js, so what ships switched off can be looked at switched on: nothing here reaches Paddle or a server of ours.
const fs = require('fs'), path = require('path'), KEY = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' };
exports.ON = s => `;Object.assign(SITE.on, { pass: true, ads: true }); Object.assign(SITE.pass, { url: 'https://pass.test', key: ${JSON.stringify(KEY)} }); Object.assign(SITE.pass.paddle, { token: 'test_x', price: 'pri_x' });${s || ''}`;
exports.imp = f => `await import(new URL('src/${f}', document.baseURI).href)`;
const SIZES = { phone: [393, 852], tablet: [834, 1194], computer: [1440, 900] };
exports.looks = async (LOOKS, started, { sizes = SIZES, args = [], says = {}, atOnce = 3 } = {}) => {
    const { chromium } = require('playwright'), BASE = process.env.QA_BASE || 'http://127.0.0.1:8140/', OUT = process.env.QA_SHOTS || 'qa-shots', only = (process.argv[2] || '').split(',').filter(Boolean);
    fs.mkdirSync(OUT, { recursive: true }); const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio', ...args] }); let bad = 0, n = 0; const ok = (v, what) => { n++; if (!v) bad++; if (!v) console.log(`FAIL ${what}`); };
    const jobs = Object.entries(LOOKS).filter(([k]) => !only.length || only.includes(k)).flatMap(([name, l]) => Object.entries(sizes).map(([size, wh]) => [name, l, size, wh]));
    const one = async ([name, l, size, [w, h]]) => {
        const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: size !== 'computer', deviceScaleFactor: 1, bypassCSP: true }), p = await ctx.newPage(), errs = [], at = `${name} on a ${size}`; p.on('pageerror', e => errs.push(e.message)); const went = []; p.on('request', r => { if (!r.url().startsWith(BASE) && !/^(data|blob):/.test(r.url()) && !Object.keys(says).some(k => r.url().includes(k))) went.push(r.url()); });
        if (l.site) await p.route('**/src/site.js', async r => { const q = await r.fetch(); await r.fulfill({ response: q, body: (await q.text()) + l.site }); });
        for (const [k, body] of Object.entries(says)) await p.route(u => u.href.includes(k), r => r.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } }));
        await p.route(/^https:\/\/(pass|count)\.test\//, r => r.abort());
        try {
            await p.goto(BASE + l.open); if (!/\.html/.test(l.open)) await p.waitForFunction(started, null, { timeout: 180000 });
            if (l.run) await p.evaluate(`(async () => { ${l.run} })()`); await p.waitForSelector(l.see, { timeout: 40000 }); await p.waitForTimeout(500);
            const r = await p.evaluate(([see, free]) => { const out = [], de = document.scrollingElement; if (de.scrollWidth > innerWidth + 1) out.push(`the page is ${de.scrollWidth} wide`); const all = [...document.querySelectorAll(see), ...document.querySelectorAll('.biz-pass button, #pass button, .biz-ask button, .biz-ad button, .share-btn, .biz-said button')].filter(e => e.offsetParent || getComputedStyle(e).position === 'fixed'); for (const e of new Set(all)) { const q = e.getBoundingClientRect(), f = parseFloat(getComputedStyle(e).fontSize); if (q.left < -1 || q.right > innerWidth + 1) out.push(`"${e.textContent.slice(0, 20)}" runs off the side`); if (e.tagName === 'BUTTON' && q.height < 44) out.push(`"${e.textContent.slice(0, 20)}" is ${Math.round(q.height)} px high`); if (!free && e.tagName === 'BUTTON' && f < 15) out.push(`"${e.textContent.slice(0, 20)}" is in ${f} px letters`); } return out; }, [l.see, !!l.free]);
            ok(!r.length, `${at}: ${r.join('; ')}`); ok(!errs.length, `${at}: ${errs[0]}`); if (!/net=local|play\//.test(l.open)) ok(!went.length, `${at}: asked for ${went[0]}`);
        } catch (e) { ok(false, `${at}: ${e.message.split('\n')[0]} ${errs[0] || ''}`); }
        const f = path.join(OUT, `${name}-${size}.jpg`), pic = await p.screenshot({ path: f, type: 'jpeg', timeout: 150000, quality: size === 'phone' ? 60 : 45 }); ok(await p.evaluate(q => [...document.querySelectorAll(q)].some(e => e.isConnected), l.see).catch(() => false), `${at}: gone again before its picture was taken`); if (process.env.QA_LOG_PICS === '1') console.log(`PIC ${name}-${size} ${pic.toString('base64')}`); await ctx.close();
    };
    await Promise.all([...Array(atOnce).keys()].map(async k => { for (let i = k; i < jobs.length; i += atOnce) await one(jobs[i]); })); await b.close(); console.log(bad ? `FAIL looks: ${bad} of ${n}` : `ok   looks: ${n} checks, ${jobs.length} pictures`); process.exitCode = bad ? 1 : 0;
};
