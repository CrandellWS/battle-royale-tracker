/** @OnlyCurrentDoc */

/**
 * Battle Royale Giveaway Tracker - optional Apps Script for the Google Sheet. MIT License.
 *
 * What it does
 *   - Adds a "Battle Royale" menu: set up tabs, check & compute, roll in Form responses.
 *   - Checks every Battles row and colours bad cells (with a note saying why).
 *   - Fills the winner column when a day is marked done.
 *   - Validates Google Form entries (budget total, max battles, drawn player) and copies good
 *     results into Battles. Bad entries go to a "Needs review" tab.
 *   - Serves everything as JSON (doGet) so overlays can read the sheet without the
 *     5 minute "Publish to web" cache.
 *
 * Install: Extensions > Apps Script, paste this file, Save, reload the sheet.
 * Web app: Deploy > New deployment > Web app > Execute as: Me, Who has access: Anyone.
 * Form trigger (optional): Triggers > Add trigger > onFormSubmit > From spreadsheet > On form submit.
 */

var TABS = { settings: 'Settings', battles: 'Battles', responses: 'Responses', review: 'Needs review' };
var BATTLE_HEADERS = ['day', 'date', 'round', 'player_a', 'player_b', 'a_result', 'b_result', 'winner', 'status', 'note'];
var DEFAULTS = { title: 'December Battle Royale', budget: 250, battles_per_player: 5, house_cut_pct: 20,
  split_winner_pct: 70, split_runner_pct: 30, keyword: 'keyword', keyword_prefix: '', currency: '$', total_days: 13, percent_tolerance_pct: 1 };
var BAD = '#f4c7c3', OK = null;

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Battle Royale')
    .addItem('Check and compute', 'checkAndCompute')
    .addItem('Roll in Form responses', 'rollInResponses')
    .addSeparator()
    .addItem('Set up tabs', 'setupTabs')
    .addToUi();
}

function onFormSubmit() { rollInResponses(); }

/* ---------- helpers ---------- */
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function key_(s) { return String(s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
function num_(v) { if (typeof v === 'number') return v; var n = parseFloat(String(v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : null; }
function blank_(v) { return v === '' || v === null || v === undefined; }
// Anyone can submit the Form, so text from it is never written as a formula: a leading
// = + - @ (or tab / carriage return) gets an apostrophe in front, which Sheets shows as plain text.
function plain_(v) { v = String(v == null ? '' : v); return /^[=+\-@\t\r]/.test(v) ? "'" + v : v; }
function clamp_(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function isTBD_(n) { return blank_(n) || /^(tbd|\?+|-+)$/i.test(String(n)); }

function readSettings_() {
  var s = {}, sh = ss_().getSheetByName(TABS.settings);
  Object.keys(DEFAULTS).forEach(function (k) { s[k] = DEFAULTS[k]; });
  var runnerSet = false;
  if (sh) sh.getDataRange().getValues().forEach(function (r) { var k = key_(r[0]); if (k && k !== 'key' && !blank_(r[1])) { s[k] = r[1]; if (k === 'split_runner_pct') runnerSet = true; } });
  ['budget', 'battles_per_player', 'house_cut_pct', 'split_winner_pct', 'split_runner_pct', 'total_days', 'percent_tolerance_pct']
    .forEach(function (k) { var n = num_(s[k]); s[k] = n === null ? DEFAULTS[k] : n; });
  // Same rules as the overlay: runner-up defaults to 100 minus the winner, percentages stay in 0..100.
  if (!runnerSet) s.split_runner_pct = 100 - s.split_winner_pct;
  ['house_cut_pct', 'split_winner_pct', 'split_runner_pct'].forEach(function (k) { s[k] = clamp_(s[k], 0, 100); });
  s.percent_tolerance_pct = clamp_(s.percent_tolerance_pct, 0, 25);
  s.currency = String(s.currency).replace(/[<>&"'`\\/=]/g, '').trim().slice(0, 4) || '$';
  return s;
}

function readTable_(name) {
  var sh = ss_().getSheetByName(name); if (!sh || sh.getLastRow() < 2) return { sheet: sh, head: [], rows: [] };
  var v = sh.getDataRange().getValues(), head = v[0].map(key_);
  return { sheet: sh, head: head, rows: v.slice(1).map(function (r, i) { var o = { _row: i + 2 }; head.forEach(function (h, j) { o[h] = r[j]; }); return o; }) };
}

function status_(s, a, b) {
  s = key_(s);
  if (/^(done|complete|completed|finished|final)$/.test(s)) return 'done';
  if (/^(live|now|playing|in_progress|rolling)$/.test(s)) return 'live';
  if (/^(next|up_next)$/.test(s)) return 'next';
  if (!s && a !== null && b !== null) return 'done';
  return 'scheduled';
}

/* ---------- Battles: check, fill winners, compute pool ---------- */
function checkAndCompute() {
  var s = readSettings_(), t = readTable_(TABS.battles), sh = t.sheet;
  if (!sh) throw new Error('No "' + TABS.battles + '" tab. Use Battle Royale > Set up tabs.');
  var col = {}; t.head.forEach(function (h, i) { col[h] = i + 1; });
  var pool = 0, problems = 0;
  t.rows.forEach(function (r) {
    if (blank_(r.day) && blank_(r.player_a)) return;
    var a = blank_(r.a_result) ? null : num_(r.a_result), b = blank_(r.b_result) ? null : num_(r.b_result);
    var st = status_(r.status, a, b), bad = {};
    if (num_(r.day) === null) bad.day = 'Day must be a number';
    if (!blank_(r.a_result) && (a === null || a < 0)) bad.a_result = 'Result must be a number, 0 or more';
    if (!blank_(r.b_result) && (b === null || b < 0)) bad.b_result = 'Result must be a number, 0 or more';
    if (st === 'done' && (a === null || b === null)) bad.status = 'Done needs both results';
    if (st !== 'scheduled' && (isTBD_(r.player_a) || isTBD_(r.player_b))) bad.player_a = 'Both players are needed once the day starts';
    var wn = String(r.winner).toLowerCase().replace(/\s+/g, ''), an = String(r.player_a).toLowerCase().replace(/\s+/g, ''), bn = String(r.player_b).toLowerCase().replace(/\s+/g, '');
    if (!blank_(r.winner) && wn !== an && wn !== bn) bad.winner = 'Winner must be player A or player B';
    if (st === 'done' && blank_(r.winner) && a !== null && b !== null) {
      if (a === b) bad.winner = 'Tie: type the winner by hand';
      else sh.getRange(r._row, col.winner).setValue(plain_(a > b ? r.player_a : r.player_b));
    }
    BATTLE_HEADERS.forEach(function (h) {
      if (!col[h]) return;
      var cell = sh.getRange(r._row, col[h]);
      cell.setBackground(bad[h] ? BAD : OK).setNote(bad[h] || '');
    });
    problems += Object.keys(bad).length;
    if (st === 'done' || st === 'live') pool += Math.max(0, a || 0) + Math.max(0, b || 0);
  });
  var after = pool * (1 - s.house_cut_pct / 100);
  if (Math.abs(s.split_winner_pct + s.split_runner_pct - 100) > 0.01) problems++;
  var out = { pool: round_(pool), pool_after_cut: round_(after), first_payout: round_(after * s.split_winner_pct / 100),
    second_payout: round_(after * s.split_runner_pct / 100), splits_add_to: s.split_winner_pct + s.split_runner_pct, problems: problems };
  writeComputed_(out);
  return out;
}
function round_(n) { return Math.round(n * 100) / 100; }

function writeComputed_(o) {
  var sh = ss_().getSheetByName(TABS.settings); if (!sh) return;
  var v = sh.getDataRange().getValues();
  Object.keys(o).forEach(function (k) {
    var name = 'computed_' + k, at = -1;
    v.forEach(function (r, i) { if (key_(r[0]) === name) at = i; });
    if (at >= 0) sh.getRange(at + 1, 2).setValue(o[k]); else { sh.appendRow([name, o[k]]); v.push([name, o[k]]); }
  });
}

/* ---------- Google Form intake ---------- */
function pick_(o, re) { for (var k in o) if (re.test(k)) return o[k]; return ''; }

function validateResponses_(s, battles, responses) {
  var review = [], latest = {};
  responses.forEach(function (r) {
    var problems = [], notes = [];
    var day = num_(pick_(r, /^day/)), player = String(pick_(r, /^(player|kick|name|your)/)).trim();
    var costs = Object.keys(r).filter(function (k) { return /^battle_?\d/.test(k); }).sort()
      .map(function (k) { return r[k]; }).filter(function (v) { return !blank_(v); }).map(num_);
    var resRaw = pick_(r, /^(result|total_won|won|payout)/), result = blank_(resRaw) ? null : num_(resRaw);
    var percent = /percent|%/i.test(String(pick_(r, /^mode/)));
    var total = costs.reduce(function (t, c) { return t + (c || 0); }, 0);
    var row = battles.filter(function (b) { return num_(b.day) === day; })[0];
    if (day === null || day < 1 || day > Math.max(s.total_days, battles.length)) problems.push('Day is missing or out of range');
    if (!player) problems.push('No player name');
    // Only the two players the streamer typed on Battles can submit; a Form entry never fills a TBD slot.
    if (row && (isTBD_(row.player_a) || isTBD_(row.player_b))) problems.push('Day ' + day + ' players are not drawn yet');
    else if (row && player &&
        player.toLowerCase() !== String(row.player_a).toLowerCase() && player.toLowerCase() !== String(row.player_b).toLowerCase())
      problems.push(player + ' is not drawn for day ' + day);
    if (costs.some(function (c) { return c === null || c <= 0; })) problems.push('A battle cost is not a number');
    if (!costs.length) problems.push('No battles entered');
    if (costs.length > s.battles_per_player) problems.push(costs.length + ' battles, max is ' + s.battles_per_player);
    var off = Math.abs(total - s.budget);
    if (costs.length && off > 0.009) {
      if (percent && off <= s.budget * s.percent_tolerance_pct / 100) notes.push('Percent mode: totals ' + total.toFixed(2) + ', within ' + s.percent_tolerance_pct + '%');
      else problems.push('Battles total ' + total.toFixed(2) + ', must be ' + s.budget + (percent ? ' (percent mode allows ' + s.percent_tolerance_pct + '%)' : ''));
    }
    if (!blank_(resRaw) && (result === null || result < 0)) problems.push('Result is not a number');
    var item = { row: r._row, day: day, player: player, total: round_(total), result: result, notes: notes, problems: problems };
    if (problems.length) review.push(item); else latest[day + '|' + player.toLowerCase()] = item;
  });
  return { review: review, good: Object.keys(latest).map(function (k) { return latest[k]; }) };
}

function rollInResponses() {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var s = readSettings_(), bt = readTable_(TABS.battles), rt = readResponses_();
    var col = {}; bt.head.forEach(function (h, i) { col[h] = i + 1; });
    var v = validateResponses_(s, bt.rows, rt.rows), merged = 0;
    v.good.forEach(function (it) {
      var b = bt.rows.filter(function (x) { return num_(x.day) === it.day; })[0];
      if (!b || it.result === null) return;
      var p = it.player.toLowerCase();
      var side = p === String(b.player_a).toLowerCase() ? 'a_result' : p === String(b.player_b).toLowerCase() ? 'b_result' : '';
      if (side && blank_(b[side])) { bt.sheet.getRange(b._row, col[side]).setValue(it.result); b[side] = it.result; merged++; }
      if (it.notes.length && col.note) bt.sheet.getRange(b._row, col.note).setValue(plain_([b.note, it.notes.join('. ')].filter(String).join('. ')));
    });
    writeReview_(v.review);
    checkAndCompute();
    return { merged: merged, review: v.review.length };
  } finally { lock.releaseLock(); }
}

// Form-linked tabs are named "Form Responses 1" by default; accept that as well as "Responses".
function readResponses_() {
  var rt = readTable_(TABS.responses); if (rt.sheet) return rt;
  var alt = ss_().getSheets().filter(function (x) { return /^form responses/i.test(x.getName()); })[0];
  return alt ? readTable_(alt.getName()) : rt;
}

function writeReview_(list) {
  var sh = ss_().getSheetByName(TABS.review) || ss_().insertSheet(TABS.review);
  sh.clearContents();
  sh.getRange(1, 1, 1, 4).setValues([['responses_row', 'day', 'player', 'problem']]).setFontWeight('bold');
  if (list.length) sh.getRange(2, 1, list.length, 4).setValues(list.map(function (x) { return [x.row, x.day === null ? '' : x.day, plain_(x.player), plain_(x.problems.join('; '))]; }));
}

/* ---------- JSON endpoint for the overlays ---------- */
function doGet() {
  var s = readSettings_(), bt = readTable_(TABS.battles), rt = readResponses_();
  var v = validateResponses_(s, bt.rows, rt.rows);
  var battles = bt.rows.filter(function (r) { return !(blank_(r.day) && blank_(r.player_a)); }).map(function (r) {
    var o = {}; BATTLE_HEADERS.forEach(function (h) { var x = r[h]; o[h] = x instanceof Date ? Utilities.formatDate(x, 'UTC', 'yyyy-MM-dd') : (blank_(x) ? '' : String(x)); }); return o;
  });
  var settings = {}; Object.keys(s).forEach(function (k) { settings[k] = String(s[k]); });
  var body = { ok: true, updated: new Date().toISOString(), settings: settings, battles: battles, review: v.review };
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- first-time setup ---------- */
function setupTabs() {
  var ss = ss_();
  if (!ss.getSheetByName(TABS.settings)) {
    var st = ss.insertSheet(TABS.settings);
    var rows = [['key', 'value']].concat(Object.keys(DEFAULTS).map(function (k) { return [k, DEFAULTS[k]]; }))
      .concat([['subtitle', ''], ['auto_entry', ''], ['how_to_enter', ''], ['rule_extra', '']]);
    st.getRange(1, 1, rows.length, 2).setValues(rows); st.getRange(1, 1, 1, 2).setFontWeight('bold');
  }
  if (!ss.getSheetByName(TABS.battles)) {
    var bt = ss.insertSheet(TABS.battles);
    bt.getRange(1, 1, 1, BATTLE_HEADERS.length).setValues([BATTLE_HEADERS]).setFontWeight('bold');
    var s = readSettings_(), days = [];
    for (var d = 1; d <= s.total_days; d++) days.push([d, '', '', 'TBD', 'TBD', '', '', '', 'scheduled', '']);
    bt.getRange(2, 1, days.length, BATTLE_HEADERS.length).setValues(days);
    bt.getRange(2, 9, days.length, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(['scheduled', 'next', 'live', 'done'], true).build());
    bt.setFrozenRows(1);
  }
  if (!ss.getSheetByName(TABS.review)) writeReview_([]);
}
