// The Safari copy of the extension's content.js in WebKit (Safari's engine), the extension API stood in for by a small shim.
// Run: NODE_PATH=<where playwright is> node .github/scripts/safari-webkit.js
const { webkit } = require('playwright'); const fs = require('fs');
const SRC = (() => { const d = require('path').join(__dirname, '../../browser-extention'); return fs.readFileSync(`${d}/${fs.readdirSync(d).filter((x) => /-safari$/.test(x)).sort().pop()}/content.js`, 'utf8'); })();
const SHIM = (st) => { const L = [], M = []; window.__sent = [];
  const area = (n) => ({ get(k, cb) { const r = {}; for (const x of [].concat(k)) if (x in st[n]) r[x] = st[n][x]; if (cb) return void setTimeout(() => cb(r)); return Promise.resolve(r); },
    set(o) { const c = {}; for (const k in o) { c[k] = { oldValue: st[n][k], newValue: o[k] }; st[n][k] = o[k]; } L.forEach((f) => f(c, n)); return Promise.resolve(); }, remove() { return Promise.resolve(); } });
  window.browser = { storage: { local: area('local'), sync: area('sync'), onChanged: { addListener: (f) => L.push(f) } },
    runtime: { onMessage: { addListener: (f) => M.push(f) }, sendMessage: (m) => { window.__sent.push(m); return Promise.resolve(); }, getURL: (x) => x } };
  window.__msg = (m) => M.forEach((f) => f(m, {}, () => {})); };
const HTML = `<!doctype html><meta charset=utf-8><body style="font-size:22px"><div id=e1>evaṁ me sutaṁ</div><table cellpadding=0 cellspacing=0><tr><td id=c1>kamma</td><td id=c2>dukkha</td></tr></table><div id=l1>samudaya<br><span id=l2>nirodha</span></div><textarea id=t>magga</textarea><p id=ed contenteditable>phala</p><a id=a href="#x">vedanā</a></body>`;
let bad = 0; const check = (n, ok, x) => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : JSON.stringify(x)); };
(async () => {
  const b = await webkit.launch();
  for (const [label, vp] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
    const open = async (st) => { const c = await b.newContext({ viewport: vp }); const p = await c.newPage(); p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message));
      await c.route('**/*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: r.request().url().includes('test.local') ? HTML : '<p>dict</p>' }));
      await p.goto('https://test.local/'); await p.evaluate(SHIM, st); await p.addScriptTag({ content: SRC }); await p.waitForTimeout(400); return p; };
    const S = (p) => p.evaluate(() => { const e = document.querySelector('.popupExt'); const f = document.querySelector('.dg-ext-iframe'); const q = f && f.src ? new URL(f.src).searchParams.get('q') : null; return { shown: !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0, q, sent: window.__sent }; });
    const word = async (p, id) => { const r = await p.evaluate((i) => { const n = document.getElementById(i).firstChild, g = document.createRange(); g.setStart(n, 0); g.setEnd(n, 3); const q = g.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; }, id); await p.mouse.click(...r); await p.waitForTimeout(400); return S(p); };
    const POP = 'https://dict.dhamma.gift/?silent&q=';
    let p = await open({ local: {}, sync: { dictUrl: POP } }), s = await word(p, 'e1');
    check(label + ' off after the install: a click opens nothing', !s.shown && !s.sent.length, s);
    await p.evaluate(() => browser.storage.local.set({ isEnabled: true })); s = await word(p, 'e1');
    check(label + ' turned on: the popup with the word', s.shown && s.q === 'evaṁ', s); 
    await p.keyboard.press('Escape'); await p.waitForTimeout(700); s = await S(p); check(label + ' Esc closes and it stays closed', !s.shown, s);
    s = await word(p, 'c2'); check(label + ' neighbouring cells not glued', s.shown && s.q === 'dukkha', s);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    s = await word(p, 'l2'); check(label + ' lines not glued', s.shown && s.q === 'nirodha', s);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    for (const i of ['ed', 'a']) { s = await word(p, i); check(label + ' the page keeps its click: ' + i, !s.shown, s); }
    await p.click('#t'); await p.waitForTimeout(300); s = await S(p); check(label + ' the page keeps its click: field', !s.shown, s);
    await p.evaluate(() => window.__msg({ action: 'translate_from_context_menu', text: 'samādhi' })); await p.waitForTimeout(300); s = await S(p); check(label + ' the right-click menu', s.shown && s.q === 'samādhi', s);
    await p.keyboard.press('Escape'); await p.evaluate(() => browser.storage.local.set({ isEnabled: false })); s = await word(p, 'e1'); check(label + ' turned off again', !s.shown, s);
    check(label + ' no script errors', !p.errs.length, p.errs); await p.context().close();
    p = await open({ local: { isEnabled: true }, sync: {} }); let w = null; p.context().on('page', (x) => { w = x; }); s = await word(p, 'e1'); await p.waitForTimeout(500);
    const u = w ? w.url() : (s.sent[0] || {}).url || ''; check(label + ' default mode: a window with the word', !s.shown && decodeURIComponent(u).endsWith('q=evaṁ'), [u, s]); await p.context().close();
  }
  await b.close(); console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
})();
