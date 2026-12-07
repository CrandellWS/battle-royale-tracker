// Headless check: loads each overlay with the sample CSVs, fails on any console error,
// saves screenshots to docs/. Usage: PW=/path/to/playwright-core node test/shoot.cjs [baseURL]
const { chromium } = require(process.env.PW || 'playwright-core');
const base = process.argv[2] || 'http://127.0.0.1:8742/';
const data = 'battles=sheet/battles.csv&settings=sheet/settings.csv&responses=sheet/responses.csv&refresh=5';
const shots = [
  ['board', 'board.html?' + data, 1280, 440, 2500],
  ['board-knockout', 'board.html?' + data + '&theme=knockout', 1280, 440, 2500],
  ['ticker', 'ticker.html?' + data, 1280, 96, 2500],
  ['rules', 'rules.html?' + data + '&rotate=4', 560, 300, 2500],
  ['rules-split', 'rules.html?' + data + '&rotate=4', 560, 300, 18500],
  ['winner', 'winner.html?' + data + '&preview=1', 1920, 1080, 1600],
  ['share', 'share.html?' + data, 1640, 1000, 3000],
  ['review', 'review.html?' + data, 680, 760, 2500],
  ['setup', 'index.html?sheet=https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit', 800, 1080, 1500],
  ['learn', 'learn.html', 900, 1300, 1200],
  ['stalled', 'board.html?battles=sheet/missing.csv&refresh=5', 1280, 440, 2500],
];
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true });
  let bad = 0;
  for (const [name, path, w, h, wait] of shots) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    const errs = [];
    page.on('console', m => { if (m.type() === 'error' && !(name === 'stalled' && /404/.test(m.text()))) errs.push(m.text()); });
    page.on('pageerror', e => errs.push(String(e)));
    await page.goto(base + path, { waitUntil: 'load' });
    await page.waitForTimeout(wait);
    await page.screenshot({ path: `docs/${name}.png`, omitBackground: !/share|review|setup|learn/.test(name) });
    console.log((errs.length ? 'FAIL ' : 'ok   ') + name + (errs.length ? '  ' + errs.join(' | ') : ''));
    bad += errs.length; await page.close();
  }
  // Markup in the sheet (or a ?currency= param) must render as text, never run.
  const evil = 'battles=test/fixtures/evil-battles.csv&settings=test/fixtures/evil-settings.csv&responses=test/fixtures/evil-responses.csv&refresh=5';
  for (const path of ['board.html?' + evil, 'rules.html?' + evil + '&rotate=1', 'winner.html?' + evil + '&preview=1', 'review.html?' + evil,
      'ticker.html?' + evil, 'share.html?' + evil, 'board.html?battles=sheet/battles.csv&currency=' + encodeURIComponent('<img src=x onerror="window.__pwned=1">')]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(base + path, { waitUntil: 'load' }); await page.waitForTimeout(path.startsWith('rules') ? 6500 : 2000);
    const r = await page.evaluate(() => ({ pwned: !!window.__pwned, tags: document.querySelectorAll('body img, body svg, body iframe').length + [...document.scripts].filter(x => x.textContent.includes('__pwned')).length }));
    const fail = r.pwned || r.tags > 0;
    console.log((fail ? 'FAIL ' : 'ok   ') + 'inert markup ' + path.split('?')[0] + (path.includes('currency=') ? ' (currency param)' : '') + JSON.stringify(r));
    bad += fail ? 1 : 0; await page.close();
  }
  // Links outside Google Sheets / Apps Script / same origin are refused and never fetched.
  for (const p of ['battles=https://example.com/s.csv', 'battles=sheet/battles.csv&settings=http://127.0.0.1:9/s.csv', 'api=https://evil.example/exec', 'battles=//example.com/x.csv']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 440 } });
    const hits = []; page.on('request', q => { if (!q.url().startsWith(base) && !/fonts\.(googleapis|gstatic)\.com/.test(q.url())) hits.push(q.url()); });
    await page.goto(base + 'board.html?' + p, { waitUntil: 'load' }); await page.waitForTimeout(1500);
    const txt = await page.textContent('#board');
    const fail = hits.length > 0 || !/Link refused/.test(txt);
    console.log((fail ? 'FAIL ' : 'ok   ') + 'refused ' + p + (hits.length ? ' fetched ' + hits.join(',') : ''));
    bad += fail ? 1 : 0; await page.close();
  }
  // stall test: load good data, then break the sheet and confirm the board keeps it
  const page = await browser.newPage({ viewport: { width: 1280, height: 440 } });
  await page.goto(base + 'board.html?' + data, { waitUntil: 'load' }); await page.waitForTimeout(1500);
  const clipped = await page.evaluate(() => [...document.querySelectorAll('.door .w, .who')]
    .filter(e => e.scrollWidth > e.clientWidth + 1 || (e.classList.contains('w') && e.scrollHeight > e.clientHeight + 2)).map(e => e.textContent));
  console.log((clipped.length ? 'FAIL ' : 'ok   ') + 'no clipped names' + (clipped.length ? ': ' + clipped.join(', ') : ''));
  bad += clipped.length;
  await page.route('**/sheet/battles.csv*', r => r.fulfill({ status: 500, body: 'stalled' }));
  await page.waitForTimeout(17000);
  const txt = await page.textContent('#board'); const state = await page.getAttribute('.br-sync', 'data-state');
  console.log((/BlitzenBets/.test(txt) ? 'ok   ' : 'FAIL ') + 'stall keeps last good data, dot=' + state);
  await page.screenshot({ path: 'docs/board-stalled-sheet.png', omitBackground: true });
  await browser.close(); process.exit(bad ? 1 : 0);
})();
