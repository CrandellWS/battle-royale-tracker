/* Battle Royale Giveaway Tracker - shared data layer. MIT License.
 * Reads a published Google Sheet CSV (or an Apps Script JSON endpoint),
 * computes the pool and standings, and keeps the last good data on screen
 * when the sheet stalls. No server, no build step. */
(function () {
  'use strict';

  var P = new URLSearchParams(location.search);
  function num(v, d) { var n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : d; }

  var cfg = {
    battles: P.get('battles') || P.get('csv') || '',
    settings: P.get('settings') || '',
    responses: P.get('responses') || '',
    api: P.get('api') || '',
    refresh: Math.min(600, Math.max(5, num(P.get('refresh'), 20))),
    theme: P.get('theme') || 'december',
    preview: P.get('preview') === '1',
    scale: num(P.get('scale'), 1)
  };
  document.documentElement.dataset.theme = cfg.theme;
  if (cfg.scale !== 1) document.documentElement.style.setProperty('--scale', cfg.scale);

  var DEFAULTS = {
    title: 'December Battle Royale',
    subtitle: '',
    budget: 250,
    battles_per_player: 5,
    house_cut_pct: 20,
    split_winner_pct: 70,
    split_runner_pct: 30,
    keyword: '!br',
    currency: '$',
    total_days: 13,
    auto_entry: '',
    how_to_enter: '',
    rule_extra: '',
    percent_tolerance_pct: 1
  };
  // URL params override sheet settings (handy for a quick test without a Settings tab).
  var URL_OVERRIDES = ['title', 'subtitle', 'budget', 'house_cut_pct', 'split_winner_pct', 'split_runner_pct', 'keyword', 'currency', 'total_days'];

  /* ---------- CSV ---------- */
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
  function key(s) { return String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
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

  /* ---------- fetch ---------- */
  function bust(url) { return url + (url.indexOf('?') >= 0 ? '&' : '?') + '_cb=' + Date.now(); }
  function get(url, as) {
    var ctl = new AbortController(); var t = setTimeout(function () { ctl.abort(); }, 12000);
    return fetch(bust(url), { cache: 'no-store', signal: ctl.signal, redirect: 'follow' }).then(function (r) {
      clearTimeout(t);
      if (!r.ok) throw new Error('HTTP ' + r.status + ' from sheet');
      return as === 'json' ? r.json() : r.text();
    });
  }

  function loadRaw() {
    if (cfg.api) {
      return get(cfg.api, 'json').then(function (j) {
        if (!j || !Array.isArray(j.battles)) throw new Error('Apps Script reply has no battles list');
        return { settings: j.settings || {}, review: j.review || null, responses: [], battles: j.battles.map(function (b) { var o = {}; Object.keys(b).forEach(function (k) { o[key(k)] = b[k] == null ? '' : String(b[k]); }); return o; }) };
      });
    }
    if (!cfg.battles) return Promise.reject(new Error('No sheet linked. Add ?battles=<published CSV URL> to this overlay URL.'));
    return Promise.all([
      get(cfg.battles, 'text'),
      cfg.settings ? get(cfg.settings, 'text') : Promise.resolve(''),
      // The Form tab is optional and must never take the overlay down with it.
      cfg.responses ? get(cfg.responses, 'text').catch(function () { return ''; }) : Promise.resolve('')
    ]).then(function (t) {
      var battles = toObjects(parseCSV(t[0]));
      if (!battles.length || !('player_a' in battles[0])) throw new Error('Battles CSV needs a header row with player_a and player_b');
      return { settings: t[1] ? settingsFromRows(parseCSV(t[1])) : {}, battles: battles, responses: t[2] ? toObjects(parseCSV(t[2])) : [] };
    });
  }

  /* ---------- model ---------- */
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
      if (row && player && !isTBD(row.a) && !isTBD(row.b) && player.toLowerCase() !== row.a.toLowerCase() && player.toLowerCase() !== row.b.toLowerCase()) problems.push(player + ' is not drawn for day ' + day);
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
      if (isTBD(b.a) && it.player.toLowerCase() !== b.b.toLowerCase()) b.a = it.player;
      else if (isTBD(b.b) && it.player.toLowerCase() !== b.a.toLowerCase()) b.b = it.player;
      var side = it.player.toLowerCase() === b.a.toLowerCase() ? 'a' : it.player.toLowerCase() === b.b.toLowerCase() ? 'b' : '';
      if (!side) return;
      if (b[side + 'r'] == null) { b[side + 'r'] = it.result; merged.push(it); }
      if (it.notes.length) b.note = (b.note ? b.note + '. ' : '') + it.notes.join('. ');
    });
    return { review: review, merged: merged };
  }

  function compute(raw) {
    var s = {}; Object.keys(DEFAULTS).forEach(function (k) { s[k] = DEFAULTS[k]; });
    Object.keys(raw.settings || {}).forEach(function (k) { if (raw.settings[k] !== '') s[key(k)] = raw.settings[k]; });
    URL_OVERRIDES.forEach(function (k) { if (P.get(k)) s[k] = P.get(k); });
    ['budget', 'battles_per_player', 'house_cut_pct', 'split_winner_pct', 'split_runner_pct', 'total_days', 'percent_tolerance_pct'].forEach(function (k) { s[k] = num(s[k], DEFAULTS[k]); });
    if (!P.get('split_runner_pct') && (!raw.settings || raw.settings.split_runner_pct == null || raw.settings.split_runner_pct === '')) s.split_runner_pct = 100 - s.split_winner_pct;
    s.auto_entry_list = String(s.auto_entry || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);

    var battles = (raw.battles || []).map(function (r, i) {
      var a = r.a_result === '' || r.a_result == null ? null : num(r.a_result, null);
      var b = r.b_result === '' || r.b_result == null ? null : num(r.b_result, null);
      var st = normStatus(r.status, a, b);
      var w = (r.winner || '').trim(), loser = '';
      if (!w && st === 'done' && a != null && b != null && a !== b) w = a > b ? r.player_a : r.player_b;
      if (w) loser = w === r.player_a ? r.player_b : r.player_a;
      var rd = String(r.round || '').trim();
      return {
        day: num(r.day, i + 1), date: r.date || '', round: rd, isFinal: /final/i.test(rd) && !/semi/i.test(rd),
        a: r.player_a || 'TBD', b: r.player_b || 'TBD', ar: a, br: b,
        total: (a || 0) + (b || 0), winner: w, loser: loser, status: st, note: r.note || ''
      };
    }).filter(function (b) { return b.day > 0; }).sort(function (x, y) { return x.day - y.day; });

    var intake = validateResponses(raw.responses, battles, s);
    if (raw.review) intake.review = raw.review; // Apps Script already validated
    battles.forEach(function (b) { // re-derive totals and winners after Form results were merged in
      b.total = (b.ar || 0) + (b.br || 0);
      if (!b.winner && b.status === 'done' && b.ar != null && b.br != null && b.ar !== b.br) { b.winner = b.ar > b.br ? b.a : b.b; }
      if (b.winner && !b.loser) b.loser = b.winner === b.a ? b.b : b.a;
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
      settings: s, battles: battles, today: today, review: intake.review, merged: intake.merged, last: last, champion: champion, biggest: biggest,
      alive: Object.keys(still),
      pool: pool, banked: banked, cut: cut, after: after,
      first: after * s.split_winner_pct / 100, second: after * s.split_runner_pct / 100,
      daysDone: done.length, totalDays: Math.max(s.total_days, battles.length),
      projectedPool: done.length ? (banked / done.length) * Math.max(s.total_days, battles.length) * (1 - s.house_cut_pct / 100) : budgetPerDay * s.total_days * (1 - s.house_cut_pct / 100),
      updated: Date.now()
    };
  }

  /* ---------- formatting ---------- */
  function money(n, s, cents) {
    var cur = (s && s.currency) || '$';
    var v = Math.abs(n || 0).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
    return (n < 0 ? '-' : '') + cur + v;
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ago(ms) { var s = Math.round((Date.now() - ms) / 1000); return s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + 'm' : Math.round(s / 3600) + 'h'; }

  /* ---------- sync dot ---------- */
  var dot;
  function syncDot(state, title) {
    if (!dot) {
      dot = document.createElement('div'); dot.className = 'br-sync'; dot.setAttribute('aria-hidden', 'true');
      dot.innerHTML = '<i></i><span></span>'; document.body.appendChild(dot);
    }
    dot.dataset.state = state;
    dot.querySelector('span').textContent = title || '';
  }

  /* ---------- poll loop ---------- */
  var cacheKey = 'brt:' + (cfg.api || cfg.battles) + '|' + cfg.settings;
  function readCache() { try { var j = JSON.parse(localStorage.getItem(cacheKey) || 'null'); return j && j.raw ? j : null; } catch (e) { return null; } }
  function writeCache(raw) { try { localStorage.setItem(cacheKey, JSON.stringify({ raw: raw, at: Date.now() })); } catch (e) { /* private mode: fine */ } }

  function start(render) {
    var lastGoodAt = 0, fails = 0, lastSig = '';
    var cached = readCache();
    if (cached) { lastGoodAt = cached.at; render(compute(cached.raw), { fromCache: true, first: true }); }
    function tick(first) {
      syncDot('syncing');
      loadRaw().then(function (raw) {
        fails = 0; lastGoodAt = Date.now(); writeCache(raw);
        var sig = JSON.stringify(raw);
        if (sig !== lastSig || first) { lastSig = sig; render(compute(raw), { first: !!first && !cached }); }
        syncDot('ok');
      }).catch(function (err) {
        fails++;
        if (!lastGoodAt) {
          render(compute({ settings: {}, battles: [] }), { empty: true, error: err.message, first: !!first });
          syncDot('stale', err.message);
        } else {
          syncDot(fails > 2 ? 'stale' : 'syncing', 'Sheet not answering. Showing data from ' + ago(lastGoodAt) + ' ago.');
        }
        if (window.console && fails === 1) console.warn('[tracker] ' + err.message);
      }).then(function () { setTimeout(tick, cfg.refresh * 1000); });
    }
    tick(true);
  }

  window.BR = { cfg: cfg, start: start, compute: compute, parseCSV: parseCSV, money: money, esc: esc, ago: ago, isTBD: isTBD, loadRaw: loadRaw };
})();
