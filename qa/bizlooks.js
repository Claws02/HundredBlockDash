// The business side in a real browser, at a phone's, a tablet's and a computer's size (qa/biz/looks.cjs says what is checked).
// usage: (static server on :8140)   node qa/bizlooks.js [name,name]      QA_LOG_PICS=1 prints the pictures into the log
const { looks, ON, imp } = require('./biz/looks.cjs');
const room = `const L = ${imp('ui/Lobby.js')}; L.open(); document.getElementById('btn-lobby-host').click(); for (let i = 0; i < 60 && document.getElementById('lobby').dataset.phase !== 'room'; i++) await new Promise(r => setTimeout(r, 200));`;
looks({
    home: { open: '', see: '#splash' }, badlink: { open: '?play=nope', see: '#splash' }, direct: { open: '?play=bowling', see: '#mg-intro-title' },
    win: { open: '', run: `const B = ${imp('ui/Biz.js')}; document.getElementById('splash').style.display = 'none'; const w = document.getElementById('win-screen'); w.style.display = 'flex'; B.matchWon({ board: 'City Circuit', players: 3, tie: false, score: 'Won with 124 coins' }); await new Promise(r => setTimeout(r, 1200)); w.querySelector('.share-btn').scrollIntoView({ block: 'center' });`, see: '#win-screen .share-btn' },
    strip: { open: '', run: `const B = ${imp('ui/Biz.js')}; document.getElementById('splash').style.display = 'none'; document.getElementById('mg-select-overlay').style.display = 'flex'; B.gamePlayed('bowling', { icon: '🎳', title: 'BOWLING' }, 'Player 2 wins!');`, see: '.result-strip' },
    privacy: { open: 'privacy.html', see: 'h1' }, terms: { open: 'terms.html', see: '.draft' }, refunds: { open: 'refunds.html', see: '.draft' }, 'pass-off': { open: 'pass.html', see: '#pass button' }, 'pass-shop': { open: 'pass.html', site: ON(), see: '#pass .go' },
    'pass-room': { open: '?net=local', site: ON(), run: `${room} for (let i = 0; i < 50 && !document.querySelector('.biz-pass'); i++) await new Promise(r => setTimeout(r, 200)); document.querySelector('.biz-pass').scrollIntoView({ block: 'center' });`, see: '.biz-pass .btn-primary' },
}, '!!window.CITY_GRAPH_REF');
