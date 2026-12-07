// Headless check: loads each overlay with the sample CSVs, fails on any console error,
// saves screenshots to docs/. Usage: PW=/path/to/playwright-core node test/shoot.cjs [baseURL]
const { chromium } = require(process.env.PW || 'playwright-core');
const base = process.argv[2] || 'http://127.0.0.1:8742/';
const data = 'battles=sheet/battles.csv&settings=sheet/settings.csv&responses=sheet/responses.csv&refresh=5';
const shots = [
  ['board', 'board.html?' + data, 1280, 400, 2500],
  ['board-knockout', 'board.html?' + data + '&theme=knockout', 1280, 400, 2500],
  ['ticker', 'ticker.html?' + data, 1280, 96, 2500],
  ['rules', 'rules.html?' + data + '&rotate=4', 560, 300, 2500],
  ['rules-split', 'rules.html?' + data + '&rotate=4', 560, 300, 18500],
  ['winner', 'winner.html?' + data + '&preview=1', 1920, 1080, 1600],
  ['share', 'share.html?' + data, 1640, 1000, 3000],
  ['review', 'review.html?' + data, 680, 760, 2500],
  ['setup', 'index.html', 800, 1000, 1500],
  ['stalled', 'board.html?battles=sheet/missing.csv&refresh=5', 1280, 400, 2500],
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
    await page.screenshot({ path: `docs/${name}.png`, omitBackground: !/share|review|setup/.test(name) });
    console.log((errs.length ? 'FAIL ' : 'ok   ') + name + (errs.length ? '  ' + errs.join(' | ') : ''));
    bad += errs.length; await page.close();
  }
  // stall test: load good data, then break the sheet and confirm the board keeps it
  const page = await browser.newPage({ viewport: { width: 1280, height: 400 } });
  await page.goto(base + 'board.html?' + data, { waitUntil: 'load' }); await page.waitForTimeout(1500);
  await page.route('**/sheet/battles.csv*', r => r.fulfill({ status: 500, body: 'stalled' }));
  await page.waitForTimeout(17000);
  const txt = await page.textContent('#board'); const state = await page.getAttribute('.br-sync', 'data-state');
  console.log((/BlitzenBets/.test(txt) ? 'ok   ' : 'FAIL ') + 'stall keeps last good data, dot=' + state);
  await page.screenshot({ path: 'docs/board-stalled-sheet.png', omitBackground: true });
  await browser.close(); process.exit(bad ? 1 : 0);
})();
