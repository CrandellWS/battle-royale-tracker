/* Battle Royale Giveaway Tracker - shared data layer. MIT License.
 *
 * Hello! This is the file every overlay shares. It does four jobs, top to bottom:
 *   1. Settings: reads the overlay's link (the bits after the ?) to learn where your sheet is.
 *   2. Reading:  fetches your sheet as plain text (CSV) and turns it into rows.
 *   3. Maths:    works out the pool, the cut, the payouts, who won, who is still in.
 *   4. Polling:  does it all again every few seconds, and if the sheet stalls, keeps
 *                the last good copy on screen so the overlay never goes blank.
 * Each page (board.html, ticker.html...) only decides how to DRAW the result.
 *
 * Words you will see:
 *   function  a named recipe: num(x) means "run the num recipe on x".
 *   var       a named box that holds a value.
 *   Promise   "an answer that arrives later", used for anything that waits on the internet.
 *   regex     the /.../ patterns: a compact way to say "text that looks like this".
 *
 * The whole file is wrapped in (function () { ... })(); so its names do not clash with
 * anything else on the page. Only window.BR at the very bottom is shared with the pages.
 */
(function () {
  'use strict'; // makes the browser stricter about typos, which catches mistakes early

  // P holds the overlay link's settings, e.g. ?theme=knockout&refresh=20 -> P.get('theme') is 'knockout'.
  var P = new URLSearchParams(location.search);
  // num() turns sheet text like "$1,250.50" into the number 1250.5. If it is not a number, it returns d (the default).
  // Why so forgiving? Sheets often have $ signs and commas, and an overlay should not break over formatting.
  function num(v, d) { var n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : d; }

  // cfg ("configuration") collects everything the link says, with safe limits:
  // refresh can't go below 5 seconds (be kind to Google) or above 10 minutes.
  var cfg = {
    battles: P.get('battles') || P.get('csv') || '',
    settings: P.get('settings') || '',
    responses: P.get('responses') || '',
    api: P.get('api') || '',
    refresh: Math.min(600, Math.max(5, num(P.get('refresh'), 20))),
    theme: P.get('theme') || 'december',
    preview: P.get('preview') === '1',
    scale: Math.min(3, Math.max(0.25, num(P.get('scale'), 1))),
    dot: P.get('dot') !== '0'
  };
  // ?sheet=<normal Google Sheets share link or ID>: read tabs by name through the gviz CSV
  // export. Needs Share > General access > Anyone with the link (Viewer). Fresher than Publish to web.
  cfg.sheetId = sheetId(P.get('sheet') || '');
  if (cfg.sheetId) {
    cfg.battles = cfg.battles || gviz(cfg.sheetId, P.get('tab_battles') || 'Battles');
    cfg.settings = cfg.settings || gviz(cfg.sheetId, P.get('tab_settings') || 'Settings');
    if (P.get('responses') !== '0') cfg.responses = cfg.responses || gviz(cfg.sheetId, P.get('tab_responses') || 'Responses');
  }
  if (P.get('responses') === '0') cfg.responses = '';
  function sheetId(v) {
    v = String(v).trim(); if (!v || /\/d\/e\//.test(v)) return '';
    var m = v.match(/\/d\/([a-zA-Z0-9_-]{20,})/); if (m) return m[1];
    return /^[a-zA-Z0-9_-]{20,}$/.test(v) ? v : '';
  }
  function gviz(id, tab) { return 'https://docs.google.com/spreadsheets/d/' + id + '/gviz/tq?tqx=out:csv&headers=1&sheet=' + encodeURIComponent(tab); }
  document.documentElement.dataset.theme = cfg.theme;
  if (cfg.scale !== 1) document.documentElement.style.setProperty('--scale', cfg.scale);

  // DEFAULTS are used when your Settings tab leaves something out, so a brand new sheet still works.
  var DEFAULTS = {
    title: 'December Battle Royale',
    subtitle: '',
    budget: 250,
    battles_per_player: 5,
    house_cut_pct: 20,
    split_winner_pct: 70,
    split_runner_pct: 30,
    keyword: 'keyword',   // deliberately obvious: every streamer sets their own in the Settings tab
    keyword_prefix: '',   // optional, e.g. ! so viewers must type !br instead of br
    currency: '$',
    total_days: 13,
    auto_entry: '',
    how_to_enter: '',
    rule_extra: '',
    percent_tolerance_pct: 1
  };
  // URL params override sheet settings (handy for a quick test without a Settings tab).
  var URL_OVERRIDES = ['title', 'subtitle', 'budget', 'house_cut_pct', 'split_winner_pct', 'split_runner_pct', 'keyword', 'keyword_prefix', 'currency', 'total_days'];

  /* ---------- CSV ----------
   * CSV is a spreadsheet as plain text: one row per line, commas between cells. A cell that
   * itself contains a comma is wrapped in "quotes", and a quote inside quotes is written twice ("").
   * parseCSV walks the text one character at a time and follows exactly those rules.
   * It gives back a list of rows, each row a list of cells. */
  function parseCSV(text) {
    var rows = [], row = [], field = '', q = false, i = 0, c;
    text = String(text).replace(/^﻿/, '');
    for (; i < text.length; i++) {
      c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ''; }); });
  }
  // key() makes column names forgiving: "Player A", "player_a" and "PLAYER-A" all become player_a.
  function key(s) { return String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
  // toObjects() uses the first row as the names, so each later row becomes { day: '1', player_a: 'Name', ... }.
  function toObjects(rows) {
    if (!rows.length) return [];
    var head = rows[0].map(key);
    return rows.slice(1).map(function (r) {
      var o = {}; head.forEach(function (h, i) { o[h] = (r[i] == null ? '' : String(r[i]).trim()); }); return o;
    });
  }
  function settingsFromRows(rows) {
    var s = {};
    // Accept key,value rows (with or without a header row).
    rows.forEach(function (r) { if (r.length >= 2 && key(r[0]) && key(r[0]) !== 'key') s[key(r[0])] = String(r[1]).trim(); });
    return s;
  }

  /* ---------- fetch ----------
   * Only three kinds of source are ever read: a Google Sheet, an Apps Script web app, or a file
   * next to this page. Anything else is refused, so a doctored overlay link cannot point OBS
   * at someone else's server. */
  function allowedUrl(u) {
    var url; try { url = new URL(u, location.href); } catch (e) { return null; }
    var same = url.origin === location.origin && url.protocol !== 'file:' ? true : (location.protocol === 'file:' && url.protocol === 'file:');
    var google = url.protocol === 'https:' && (
      (url.hostname === 'docs.google.com' && url.pathname.indexOf('/spreadsheets/') === 0) ||
      (url.hostname === 'script.google.com' && url.pathname.indexOf('/macros/') === 0) ||
      url.hostname === 'script.googleusercontent.com');
    return same || google ? url.href : null;
  }
  function blocked(u) { return new Error('Link refused: ' + String(u).slice(0, 60) + '. Only Google Sheets, Apps Script, or files next to this page can be read.'); }
  // bust() adds ?_cb=<time> to the link. Browsers and Google like to hand back a saved (cached) copy;
  // a link that is different every time forces a fresh one. "cb" is short for cache-buster.
  function bust(url) { return url + (url.indexOf('?') >= 0 ? '&' : '?') + '_cb=' + Date.now(); }
  // get() fetches one link and gives back its text (or JSON). It gives up after 12 seconds so a stuck
  // request can never freeze the overlay. 'credentials: omit' means no cookies or logins are ever sent.
  function get(url, as) {
    var href = allowedUrl(url); if (!href) return Promise.reject(blocked(url));
    var ctl = new AbortController(); var t = setTimeout(function () { ctl.abort(); }, 12000);
    // The timer covers the whole read, body included, so a half-sent reply cannot hang a poll.
    return fetch(bust(href), { cache: 'no-store', signal: ctl.signal, redirect: 'follow', credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' from sheet');
      return as === 'json' ? r.json() : r.text();
    }).then(function (body) { clearTimeout(t); return body; }, function (e) { clearTimeout(t); throw e.name === 'AbortError' ? new Error('Sheet took over 12s to answer') : e; });
  }

  // loadRaw() decides WHERE to read from: the Apps Script link if you gave one, otherwise the
  // Battles, Settings and Responses tabs. It fetches them at the same time (Promise.all) and hands
  // back the raw rows. No maths happens here; that is compute()'s job.
  function loadRaw() {
    if (cfg.api) {
      if (!allowedUrl(cfg.api)) return Promise.reject(blocked(cfg.api));
      return get(cfg.api, 'json').then(function (j) {
        if (!j || !Array.isArray(j.battles)) throw new Error('Apps Script reply has no battles list');
        return { settings: j.settings || {}, review: j.review || null, responses: [], battles: j.battles.map(function (b) { var o = {}; Object.keys(b).forEach(function (k) { o[key(k)] = b[k] == null ? '' : String(b[k]); }); return o; }) };
      });
    }
    if (!cfg.battles) return Promise.reject(new Error('No sheet linked. Build this link on the index page from your Google Sheet link.'));
    var bad = [cfg.battles, cfg.settings, cfg.responses].filter(function (u) { return u && !allowedUrl(u); })[0];
    if (bad) return Promise.reject(blocked(bad));
    return Promise.all([
      get(cfg.battles, 'text'),
      cfg.settings ? get(cfg.settings, 'text') : Promise.resolve(''),
      // The Form tab is optional and must never take the overlay down with it.
      cfg.responses ? get(cfg.responses, 'text').catch(function () { return ''; }) : Promise.resolve('')
    ]).then(function (t) {
      var rows = parseCSV(t[0]);
      if (!rows.length || rows[0].map(key).indexOf('player_a') < 0) throw new Error('The Battles tab needs a header row with player_a and player_b');
      var battles = toObjects(rows); // a header-only tab is fine: the event has not been filled in yet
      // gviz hands back the first tab when a tab name is missing, so check each tab is what we asked for.
      var setRows = t[1] ? parseCSV(t[1]) : [];
      if (setRows.length && key(setRows[0][0]) === 'day') setRows = [];
      var resp = t[2] ? toObjects(parseCSV(t[2])) : [];
      if (resp.length && !Object.keys(resp[0]).some(function (k) { return /^battle_?\d/.test(k); })) resp = [];
      return { settings: settingsFromRows(setRows), battles: battles, responses: resp };
    });
  }

  /* ---------- model ----------
   * "Model" is programmer talk for "the facts, worked out". The pages never do maths themselves:
   * they ask compute() and draw whatever it says. That way the board, the ticker and the X picture
   * can never disagree about the pool. */
  // normStatus() accepts the many ways people type a status (Done, finished, complete...) and
  // turns them into one of four: done, live, next, scheduled.
  function normStatus(s, a, b) {
    s = key(s);
    if (/^(done|complete|completed|finished|final)$/.test(s)) return 'done';
    if (/^(live|now|playing|in_progress|rolling)$/.test(s)) return 'live';
    if (/^(next|up_next)$/.test(s)) return 'next';
    if (!s && a != null && b != null) return 'done';
    return 'scheduled';
  }
  function isTBD(n) { return !n || /^(tbd|\?+|-+)$/i.test(n); }

  /* ---------- Google Form intake ----------
   * One Form response = one player's day: up to 5 battle costs and the total they won.
   * Headers are matched loosely so the Form's question titles can be worded freely:
   *   day | player (or "kick name") | battle 1..battle 5 | result (or "total won") | mode | notes
   * Valid rows fill empty A/B results on the Battles tab. Bad rows go to a review list. */
  function pick(o, re) { for (var k in o) if (re.test(k)) return o[k]; return ''; }
  function validateResponses(responses, battles, s) {
    var review = [], latest = {};
    (responses || []).forEach(function (r, i) {
      var rowNo = i + 2, problems = [], notes = [];
      var day = num(pick(r, /^day/), NaN);
      var player = String(pick(r, /^(player|kick|name|your)/)).trim();
      var costs = [];
      Object.keys(r).filter(function (k) { return /^battle_?\d/.test(k); }).sort().forEach(function (k) { if (String(r[k]).trim() !== '') costs.push(num(r[k], NaN)); });
      var resultRaw = String(pick(r, /^(result|total_won|won|payout)/)).trim();
      var result = resultRaw === '' ? null : num(resultRaw, NaN);
      var percent = /percent|%/i.test(pick(r, /^mode/));
      var total = costs.reduce(function (t, c) { return t + (isFinite(c) ? c : 0); }, 0);
      var row = battles.filter(function (b) { return b.day === day; })[0];
      if (!isFinite(day) || day < 1 || day > Math.max(s.total_days, battles.length)) problems.push('Day is missing or out of range');
      if (!player) problems.push('No player name');
      // Only the two players typed on the Battles tab can submit; a Form entry never fills a TBD slot.
      if (row && (isTBD(row.a) || isTBD(row.b))) problems.push('Day ' + day + ' players are not drawn yet');
      else if (row && player && player.toLowerCase() !== row.a.toLowerCase() && player.toLowerCase() !== row.b.toLowerCase()) problems.push(player + ' is not drawn for day ' + day);
      if (costs.some(function (c) { return !isFinite(c) || c <= 0; })) problems.push('A battle cost is not a number');
      if (costs.length === 0) problems.push('No battles entered');
      if (costs.length > s.battles_per_player) problems.push(costs.length + ' battles, max is ' + s.battles_per_player);
      var off = Math.abs(total - s.budget);
      if (costs.length && off > 0.009) {
        var tol = s.budget * s.percent_tolerance_pct / 100;
        if (percent && off <= tol) notes.push('Percent mode: totals ' + money(total, s, true) + ', within ' + s.percent_tolerance_pct + '%');
        else problems.push('Battles total ' + money(total, s, true) + ', must be ' + money(s.budget, s) + (percent ? ' (percent mode allows ' + s.percent_tolerance_pct + '%)' : ''));
      }
      if (result !== null && (!isFinite(result) || result < 0)) problems.push('Result is not a number');
      var item = { row: rowNo, day: isFinite(day) ? day : '', player: player, total: total, result: result, notes: notes, problems: problems, ts: pick(r, /^timestamp/) };
      if (problems.length) review.push(item);
      else latest[day + '|' + player.toLowerCase()] = item; // a later resubmission replaces the earlier one
    });
    var merged = [];
    Object.keys(latest).forEach(function (k) {
      var it = latest[k], b = battles.filter(function (x) { return x.day === it.day; })[0];
      if (!b || it.result === null) return;
      var side = it.player.toLowerCase() === b.a.toLowerCase() ? 'a' : it.player.toLowerCase() === b.b.toLowerCase() ? 'b' : '';
      if (!side) return;
      if (b[side + 'r'] == null) { b[side + 'r'] = it.result; merged.push(it); }
      if (it.notes.length) b.note = (b.note ? b.note + '. ' : '') + it.notes.join('. ');
    });
    return { review: review, merged: merged };
  }

  // compute() is the heart of the tracker. In order, it:
  //   1. merges defaults, your Settings tab and any link overrides (link wins, then sheet, then default)
  //   2. keeps numbers sensible (a 120% cut or a negative payout would make nonsense on stream)
  //   3. reads each Battles row into a tidy day object
  //   4. folds in good Form entries
  //   5. works out each day's winner, the pool, the cut, the payouts and who is still in
  function compute(raw) {
    var s = {}; Object.keys(DEFAULTS).forEach(function (k) { s[k] = DEFAULTS[k]; });
    Object.keys(raw.settings || {}).forEach(function (k) { if (raw.settings[k] !== '') s[key(k)] = raw.settings[k]; });
    URL_OVERRIDES.forEach(function (k) { if (P.get(k)) s[k] = P.get(k); });
    ['budget', 'battles_per_player', 'house_cut_pct', 'split_winner_pct', 'split_runner_pct', 'total_days', 'percent_tolerance_pct'].forEach(function (k) { s[k] = num(s[k], DEFAULTS[k]); });
    if (!P.get('split_runner_pct') && (!raw.settings || raw.settings.split_runner_pct == null || raw.settings.split_runner_pct === '')) s.split_runner_pct = 100 - s.split_winner_pct;
    function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
    s.house_cut_pct = clamp(s.house_cut_pct, 0, 100);
    s.split_winner_pct = clamp(s.split_winner_pct, 0, 100);
    s.split_runner_pct = clamp(s.split_runner_pct, 0, 100);
    s.budget = Math.max(0, s.budget); s.battles_per_player = clamp(Math.round(s.battles_per_player), 1, 50);
    s.total_days = clamp(Math.round(s.total_days), 1, 62); s.percent_tolerance_pct = clamp(s.percent_tolerance_pct, 0, 25);
    // currency is a symbol, never markup: keep at most 4 plain characters
    s.currency = String(s.currency || '$').replace(/[<>&"'`\\/=]/g, '').trim().slice(0, 4) || '$';
    // The entry word is prefix + keyword, e.g. "" + "BR" = "BR", or "!" + "br" = "!br".
    // A viewer enters only when their whole message equals it (ignoring upper/lower case and spaces around it).
    s.keyword = String(s.keyword == null ? '' : s.keyword).trim().slice(0, 40) || DEFAULTS.keyword;
    s.keyword_prefix = String(s.keyword_prefix == null ? '' : s.keyword_prefix).trim().slice(0, 5);
    s.entry_word = s.keyword_prefix + s.keyword;
    var warnings = [];
    if (Math.abs(s.split_winner_pct + s.split_runner_pct - 100) > 0.01) warnings.push('Splits add up to ' + (s.split_winner_pct + s.split_runner_pct) + '%, not 100%');
    s.auto_entry_list = String(s.auto_entry || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);

    var battles = (raw.battles || []).map(function (r, i) {
      var a = r.a_result === '' || r.a_result == null ? null : num(r.a_result, null);
      var b = r.b_result === '' || r.b_result == null ? null : num(r.b_result, null);
      if (a != null && a < 0) a = 0; // a payout cannot be negative; never let a typo shrink the pool
      if (b != null && b < 0) b = 0;
      var st = normStatus(r.status, a, b);
      var w = (r.winner || '').trim(), loser = '';
      var rd = String(r.round || '').trim();
      return {
        rawStatus: r.status || '', winnerTyped: w,
        day: num(r.day, i + 1), date: r.date || '', round: rd, isFinal: /^(grand[ _-]?)?final$/i.test(rd),
        a: r.player_a || 'TBD', b: r.player_b || 'TBD', ar: a, br: b,
        total: (a || 0) + (b || 0), winner: w, loser: loser, status: st, note: r.note || ''
      };
    }).filter(function (b) { return b.day > 0; }).sort(function (x, y) { return x.day - y.day; });

    var intake = validateResponses(raw.responses, battles, s);
    if (raw.review) intake.review = raw.review; // Apps Script already validated
    battles.forEach(function (b) { // derive status, totals and winners after Form results were merged in
      b.total = (b.ar || 0) + (b.br || 0);
      b.status = normStatus(b.rawStatus, b.ar, b.br);
      var w = b.winnerTyped.toLowerCase();
      // A typed winner is matched to a player name ignoring case and spaces, then shown as written in the player column.
      var norm = function (n) { return String(n).toLowerCase().replace(/\s+/g, ''); };
      if (w && norm(w) === norm(b.a)) b.winner = b.a;
      else if (w && norm(w) === norm(b.b)) b.winner = b.b;
      else if (w) { b.winner = ''; warnings.push('Day ' + b.day + ': winner "' + b.winnerTyped + '" is not one of the two players'); }
      else b.winner = '';
      if (!b.winner && b.status === 'done' && b.ar != null && b.br != null && b.ar !== b.br) b.winner = b.ar > b.br ? b.a : b.b;
      b.loser = b.winner ? (b.winner === b.a ? b.b : b.a) : '';
    });

    var counted = battles.filter(function (b) { return b.status === 'done' || b.status === 'live'; });
    var pool = counted.reduce(function (t, b) { return t + b.total; }, 0);
    var banked = battles.filter(function (b) { return b.status === 'done'; }).reduce(function (t, b) { return t + b.total; }, 0);
    var cut = pool * s.house_cut_pct / 100, after = pool - cut;
    var today = battles.filter(function (b) { return b.status === 'live'; })[0] ||
      battles.filter(function (b) { return b.status === 'next'; })[0] ||
      battles.filter(function (b) { return b.status !== 'done'; })[0] || battles[battles.length - 1] || null;
    var done = battles.filter(function (b) { return b.status === 'done'; });
    var last = done[done.length - 1] || null;
    var fin = battles.filter(function (b) { return b.isFinal; })[0] || null;
    var champion = fin && fin.status === 'done' && fin.winner ? { name: fin.winner, runner: fin.loser } : null;
    var still = {}; // who is still alive: winners not yet beaten later, plus auto entries not yet played
    battles.forEach(function (b) { if (b.status === 'done') { if (b.winner) still[b.winner] = true; if (b.loser) delete still[b.loser]; } });
    s.auto_entry_list.forEach(function (n) { if (!done.some(function (b) { return b.loser === n; })) still[n] = true; });
    var biggest = done.reduce(function (m, b) { var hi = Math.max(b.ar || 0, b.br || 0); return hi > (m ? m.amount : -1) ? { name: (b.ar || 0) >= (b.br || 0) ? b.a : b.b, amount: hi, day: b.day } : m; }, null);
    var budgetPerDay = s.budget * 2;
    return {
      settings: s, battles: battles, today: today, review: intake.review, merged: intake.merged, warnings: warnings, last: last, champion: champion, biggest: biggest,
      alive: Object.keys(still),
      pool: pool, banked: banked, cut: cut, after: after,
      // Payouts are rounded once, so 1st + 2nd always equals the pool shown when the splits add to 100.
      first: Math.round(after * s.split_winner_pct / 100),
      second: Math.abs(s.split_winner_pct + s.split_runner_pct - 100) < 0.01 ? Math.round(after) - Math.round(after * s.split_winner_pct / 100) : Math.round(after * s.split_runner_pct / 100),
      daysDone: done.length, totalDays: Math.max(s.total_days, battles.length),
      projectedPool: done.length ? (banked / done.length) * Math.max(s.total_days, battles.length) * (1 - s.house_cut_pct / 100) : budgetPerDay * s.total_days * (1 - s.house_cut_pct / 100),
      updated: Date.now()
    };
  }

  /* ---------- formatting ----------
   * money() writes 1250.5 as "$1,251" (or "$1,250.50" with cents). It returns plain text.
   * esc() makes text safe to put inside HTML: < becomes &lt; and so on. Why? A name like
   * <img onerror=...> must show up as those characters, never run as code. Every sheet or chat
   * value goes through esc() (or textContent, which does the same job) before it reaches the page. */
  function money(n, s, cents) {
    var cur = (s && s.currency) || '$';
    var v = Math.abs(n || 0).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
    return (n < 0 ? '-' : '') + cur + v;
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ago(ms) { var s = Math.round((Date.now() - ms) / 1000); return s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + 'm' : Math.round(s / 3600) + 'h'; }

  /* ---------- text fitting ----------
   * Shrinks an element's font until its text fits in its box (on up to `lines` lines),
   * so a 25 character Kick name never gets cut. */
  function fit(el, max, min, lines) {
    if (!el) return;
    lines = lines || 1; var size = max;
    if (lines === 1) el.style.whiteSpace = 'nowrap';
    function over() {
      if (lines === 1) return el.scrollWidth > el.clientWidth + 1;
      var lh = parseFloat(getComputedStyle(el).lineHeight) || size;
      return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > lh * lines + 2;
    }
    el.style.fontSize = size + 'px';
    while (size > min && over()) { size -= 0.5; el.style.fontSize = size + 'px'; }
  }
  function fitAll(root, sel, max, min, lines) {
    var run = function () { (root || document).querySelectorAll(sel).forEach(function (el) { fit(el, max, min, lines); }); };
    run(); if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);
  }

  /* ---------- sync dot ----------
   * The tiny dot in the corner: amber while reading, green blink when a read worked, red with a short
   * note when the sheet has not answered three times in a row. It is how you see a stall at a glance. */
  var dot;
  function syncDot(state, title) {
    if (!dot) {
      dot = document.createElement('div'); dot.className = 'br-sync'; dot.setAttribute('aria-hidden', 'true');
      dot.innerHTML = '<i></i><span></span>'; document.body.appendChild(dot);
    }
    dot.dataset.state = state;
    dot.querySelector('span').textContent = title || '';
  }

  /* ---------- poll loop ----------
   * "Polling" means asking again on a timer. start(render) is what every page calls. It:
   *   - draws the last saved copy straight away (from localStorage, the browser's small notebook),
   *     so a restarted OBS shows the board instantly instead of a blank box
   *   - reads the sheet, and only redraws if something actually changed
   *   - if a read fails, keeps the old picture and updates the dot
   *   - always schedules the next read, even if something went wrong (that is what the try/catch
   *     in safe() is for: one odd row must never stop the overlay for the rest of the stream) */
  var cacheKey = 'brt:' + (cfg.api || cfg.battles) + '|' + cfg.settings;
  function readCache() { try { var j = JSON.parse(localStorage.getItem(cacheKey) || 'null'); return j && j.raw ? j : null; } catch (e) { return null; } }
  function writeCache(raw) { try { localStorage.setItem(cacheKey, JSON.stringify({ raw: raw, at: Date.now() })); } catch (e) { /* private mode: fine */ } }

  function start(render) {
    var lastGoodAt = 0, fails = 0, lastSig = '';
    // A render that throws on odd data must never stop the polling or blank the screen.
    function safe(raw, info) {
      try { render(compute(raw), info); return true; }
      catch (e) { if (window.console) console.warn('[tracker] could not draw this data: ' + e.message); return false; }
    }
    var cached = readCache();
    if (cached && safe(cached.raw, { fromCache: true, first: true })) lastGoodAt = cached.at;
    function tick(first) {
      if (cfg.dot) syncDot('syncing');
      loadRaw().then(function (raw) {
        var sig = JSON.stringify(raw);
        if (sig === lastSig && !first) { fails = 0; lastGoodAt = Date.now(); return 'ok'; }
        if (!safe(raw, { first: !!first && !cached })) throw new Error('The sheet has data this overlay cannot draw');
        fails = 0; lastGoodAt = Date.now(); lastSig = sig; writeCache(raw); return 'ok';
      }).then(function () { if (cfg.dot) syncDot('ok'); }, function (err) {
        fails++;
        if (!lastGoodAt) {
          safe({ settings: {}, battles: [] }, { empty: true, error: err.message, first: !!first });
          syncDot('stale', err.message); // shown even with ?dot=0: there is nothing else on screen to explain
        } else if (cfg.dot) {
          syncDot(fails > 2 ? 'stale' : 'syncing', 'Sheet not answering. Showing data from ' + ago(lastGoodAt) + ' ago.');
        }
        if (window.console && fails === 1) console.warn('[tracker] ' + err.message);
      }).then(null, function () {}).then(function () { setTimeout(tick, cfg.refresh * 1000); });
    }
    tick(true);
  }

  // The only thing this file shares with the pages. In a page, BR.start(...) and BR.money(...) come from here.
  window.BR = { allowedUrl: allowedUrl, cfg: cfg, start: start, fit: fit, fitAll: fitAll, compute: compute, parseCSV: parseCSV, money: money, esc: esc, ago: ago, isTBD: isTBD, loadRaw: loadRaw };
})();
