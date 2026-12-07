// Kick chat checks. Subscribes (read-only) to a live public chatroom, then drives entries and
// commands through the BRKick.inject test hook. Never sends a chat message.
// Usage: PW=/path/to/playwright-core node test/chat.cjs [baseURL] [chatroomId] [channel]
const { chromium } = require(process.env.PW || 'playwright-core');
const base = process.argv[2] || 'http://127.0.0.1:8742/';
const room = process.argv[3] || '23605326';
const chan = process.argv[4] || 'forthetwo';
const sheet = 'battles=sheet/battles.csv&settings=sheet/settings.csv';
let bad = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) bad++; };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true });
  const ctx = await browser.newContext();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.replace(/\/$/, '') });
  const errors = [];
  const watch = (page, name) => {
    page.on('console', m => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); });
    page.on('pageerror', e => errors.push(name + ': ' + e));
  };

  // 1. Live, read-only subscription to a public chatroom
  const live = await ctx.newPage(); watch(live, 'live');
  const sent = [];
  live.on('websocket', ws => ws.on('framesent', f => sent.push(String(f.payload))));
  await live.goto(base + `entrants.html?kickroom=${room}&kick=${chan}`, { waitUntil: 'load' });
  const sub = await live.waitForFunction(() => BRKick.state.state.s === 'on' || BRKick.state.state.s === 'bad', null, { timeout: 25000 }).then(() => live.evaluate(() => BRKick.state)).catch(() => null);
  ok(sub && sub.state.s === 'on', 'live subscribe to chatroom ' + room + ': ' + (sub ? sub.state.text + ', key from ' + sub.keySrc : 'timed out'));
  const kinds = sent.map(s => { try { return JSON.parse(s).event; } catch (e) { return '?'; } });
  ok(kinds.length > 0 && kinds.every(k => /^pusher:(subscribe|ping|pong)$/.test(k)), 'only sent ' + [...new Set(kinds)].join(', ') + ' (never a chat message)');
  await live.close();

  // 2. Entries through the test hook, shared between the draw dock and the entrants overlay
  const dock = await ctx.newPage(); watch(dock, 'draw');
  await dock.setViewportSize({ width: 560, height: 900 });
  await dock.goto(base + `draw.html?kickroom=${room}&${sheet}`, { waitUntil: 'load' });
  await dock.waitForTimeout(1500);
  await dock.evaluate(() => BRChat.clear());
  const ov = await ctx.newPage(); watch(ov, 'entrants');
  await ov.setViewportSize({ width: 560, height: 420 });
  await ov.goto(base + `entrants.html?kickroom=${room}&note=followers&${sheet}`, { waitUntil: 'load' });
  await ov.waitForTimeout(1500);
  const kw = await dock.evaluate(() => BRChat.keyword);
  ok(kw === 'BR', 'entry word from the Settings tab: ' + kw);
  await dock.evaluate(() => {
    BRKick.inject('Viewer1', 'BR'); BRKick.inject('viewer1', 'br');            // duplicate, other case
    BRKick.inject('Viewer2', '  br  '); BRKick.inject('Viewer3', 'hello br');  // trimmed counts; a sentence does not
    BRKick.inject('Viewer4', '!br'); BRKick.inject('Viewer6', 'br please');    // no prefix set, so neither counts
    BRKick.inject('<img src=x onerror="window.__pwned=1">', 'BR');             // hostile name
    BRKick.inject('Viewer5', '<img src=x onerror="window.__pwned=1">');        // hostile message
  });
  let n = await dock.evaluate(() => BRChat.entries.list.map(x => x.n));
  ok(n.length === 3 && n.includes('Viewer1') && n.includes('Viewer2') && !n.includes('Viewer3') && !n.includes('Viewer4') && !n.includes('Viewer6'), 'whole-message match only, de-duplicated: ' + JSON.stringify(n));
  await dock.evaluate(() => BRChat.entries.list.filter(x => /pw/.test(x.n)).forEach(x => BRChat.remove(x.n))); // keep the screenshots clean
  const fake = ['FrostyFlakes', 'JingleJax', 'CandyCaneCarl', 'TheGrinchWhoStoleTheSpins', 'SnowdriftSam', 'PeppermintPia', 'YuleLogLou', 'HollyHops', 'BlizzardBea', 'TinselTina', 'NorthStarNico', 'GumdropGus', 'SleighBellSue', 'IcicleIke', 'MittensMo', 'CocoaCrew', 'EggnogEd', 'FirTreeFay', 'GiftWrapGabe', 'StockingStu', 'FrostByte'];
  await dock.evaluate(names => names.forEach((x, i) => BRKick.inject(x, i % 3 ? 'br' : 'BR')), fake);
  await ov.waitForTimeout(800);
  const ovCount = await ov.textContent('#n');
  ok(ovCount === String(2 + fake.length), 'entrants overlay shares the list: ' + ovCount);
  await ov.screenshot({ path: 'docs/entrants.png', omitBackground: true });

  // 3. Draw 2: distinct picks, a CSV row for the next open day, overlay shows the picks
  await dock.click('#go');
  await dock.waitForTimeout(500);
  const csv = await dock.textContent('#csv');
  const parts = csv.split(',');
  ok(parts.length === 10 && parts[0] === '12' && parts[3] && parts[4] && parts[3] !== parts[4], 'draw row for the next open day: ' + csv);
  const inBracket = ['FrostByte', 'GingerSnapz', 'ElfOnTheShelf'];
  const skipped = await dock.evaluate(ex => { for (let i = 0; i < 300; i++) { const p = BRChat.draw(2, ex); if (p.some(x => ex.includes(x))) return false; } return true; }, inBracket);
  ok(!inBracket.includes(parts[3]) && !inBracket.includes(parts[4]) && skipped, 'skips players already in the bracket (300 draws)');
  await dock.click('#go'); await dock.waitForTimeout(300);
  const csv2 = await dock.textContent('#csv');
  const clip = await dock.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  ok(clip === csv2, 'row copied to the clipboard');
  await dock.screenshot({ path: 'docs/draw.png' });
  await ov.waitForTimeout(800);
  ok(await ov.evaluate(() => document.getElementById('drawn').classList.contains('show')), 'entrants overlay shows the drawn pair');
  await ov.screenshot({ path: 'docs/entrants-drawn.png', omitBackground: true });
  for (const [p, name] of [[dock, 'draw'], [ov, 'entrants']]) {
    const r = await p.evaluate(() => ({ pwned: !!window.__pwned, tags: document.querySelectorAll('body img, body iframe').length }));
    ok(!r.pwned && r.tags === 0, name + ': chat markup stays text ' + JSON.stringify(r));
  }
  // Randomness sanity: 3000 draws of 2 from 4, every name picked, none twice in one draw
  const fair = await dock.evaluate(() => {
    BRChat.clear(); ['A1', 'B2', 'C3', 'D4'].forEach(x => BRKick.inject(x, 'BR'));
    const c = {}; let dup = 0;
    for (let i = 0; i < 3000; i++) { const p = BRChat.draw(2); if (p[0] === p[1]) dup++; p.forEach(x => c[x] = (c[x] || 0) + 1); }
    return { c, dup };
  });
  const vals = Object.values(fair.c);
  ok(fair.dup === 0 && vals.length === 4 && Math.min(...vals) > 1300 && Math.max(...vals) < 1700, 'draw is even across entrants ' + JSON.stringify(fair.c));
  await dock.evaluate(() => BRChat.clear());

  // 3b. Default word and the optional prefix
  const d0 = await ctx.newPage(); watch(d0, 'default');
  await d0.goto(base + `entrants.html?kickroom=${room}`, { waitUntil: 'load' }); await d0.waitForTimeout(800);
  const how = await d0.textContent('#how');
  ok((await d0.evaluate(() => BRChat.keyword)) === 'keyword' && /Type keyword to enter/.test(how), 'default entry word is literally "keyword": ' + how);
  await d0.close();
  const d1 = await ctx.newPage(); watch(d1, 'prefix');
  await d1.goto(base + `draw.html?kickroom=${room}&keyword_prefix=!&${sheet}`, { waitUntil: 'load' }); await d1.waitForTimeout(1500);
  const pr = await d1.evaluate(() => { BRChat.clear(); BRKick.inject('P1', '!br'); BRKick.inject('P2', 'br'); BRKick.inject('P3', '! br'); const r = { word: BRChat.keyword, list: BRChat.entries.list.map(x => x.n) }; BRChat.clear(); return r; });
  ok(pr.word === '!BR' && pr.list.length === 1 && pr.list[0] === 'P1', 'keyword_prefix=! needs !br exactly: ' + JSON.stringify(pr));
  await d1.close();

  // 4. Display commands with show time and cooldown
  for (const [page, cmd, sel] of [['board.html', 'bracket', '#board'], ['ticker.html', 'pool', '#tick'], ['rules.html', 'rules', '#card']]) {
    const p = await ctx.newPage(); watch(p, page);
    await p.goto(base + `${page}?kickroom=${room}&chatonly=1&showfor=3&cooldown=30&${sheet}`, { waitUntil: 'load' });
    await p.waitForTimeout(1200);
    const hidden0 = await p.evaluate(s => document.querySelector(s).classList.contains('chat-hidden'), sel);
    await p.evaluate(c => BRKick.inject('Asker', '!' + c), cmd);
    const shown = await p.evaluate(s => document.querySelector(s).classList.contains('chat-shown'), sel);
    await p.waitForTimeout(3600);
    const hiddenAgain = await p.evaluate(s => document.querySelector(s).classList.contains('chat-hidden'), sel);
    await p.evaluate(c => BRKick.inject('Spammer', '!' + c), cmd);
    const cooled = await p.evaluate(s => document.querySelector(s).classList.contains('chat-hidden'), sel);
    ok(hidden0 && shown && hiddenAgain && cooled, `!${cmd}: hidden, shown on command, hidden after 3s, ignored during cooldown`);
    await p.close();
  }

  // 4b. learn.html exercises: a new !word command, a rule_ row in Settings, the --title setting
  const ex = await ctx.newPage(); watch(ex, 'exercises');
  await ex.route('**/sheet/settings.csv*', async r => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()) + 'rule_twice,"Can I enter twice? No, one entry per name."\n' }); });
  await ex.goto(base + `rules.html?kickroom=${room}&chatonly=1&rotate=60&${sheet}`, { waitUntil: 'load' });
  await ex.waitForTimeout(1200);
  await ex.evaluate(() => { const s = document.createElement('script'); s.textContent = "BRChat.commandToggle('split', document.getElementById('card'));"; document.body.appendChild(s); });
  await ex.evaluate(() => BRKick.inject('Asker', '!split'));
  const splitShown = await ex.evaluate(() => document.getElementById('card').classList.contains('chat-shown'));
  ok(splitShown, 'exercise 3: a pasted commandToggle line makes !split work');
  const cards = await ex.evaluate(() => document.querySelectorAll('.dots i').length);
  ok(cards === 7, 'exercise 2: a rule_ row adds a rules card (' + cards + ' cards)');
  const title = await ex.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--title').trim());
  ok(title === '#eef4f0', 'exercise 1: --title setting exists (' + title + ')');
  await ex.close();

  // 5. Channel name only (no chatroom id): Kick's lookup may be blocked; the page must say what to do
  const lk = await ctx.newPage();
  const lkErr = []; lk.on('console', m => { if (m.type() === 'error') lkErr.push(m.text()); });
  await lk.goto(base + `entrants.html?kick=${chan}`, { waitUntil: 'load' });
  const lst = await lk.waitForFunction(() => /on|bad/.test(BRKick.state.state.s), null, { timeout: 25000 }).then(() => lk.evaluate(() => BRKick.state.state)).catch(() => null);
  console.log('info lookup by channel name only: ' + (lst ? lst.s + ', ' + lst.text : 'timed out') + (lkErr.length ? ' (browser logged: ' + lkErr[0].slice(0, 80) + ')' : ''));
  ok(lst && (lst.s === 'on' || /kickroom=/.test(lst.text)), 'lookup either works or tells the streamer to add the chatroom ID');
  await lk.close();

  ok(errors.length === 0, '0 console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  process.exit(bad ? 1 : 0);
})();
