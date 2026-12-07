/* Battle Royale Giveaway Tracker - read-only Kick chat. MIT License.
 *
 * Reads the streamer's public Kick chat straight from this page: chatroom id -> Kick's public
 * Pusher feed (wss://ws-<cluster>.pusher.com/app/<key>) -> subscribe chatrooms.<id>.v2.
 * It sends only pusher:subscribe, pusher:ping and pusher:pong. No login, no token, and it never
 * posts anything in chat.
 *
 * Key hand-off: Kick rotates its public key now and then (close code 4001). The current key is
 * read from kick-key.json next to this page on every connect and again on 4001; the key below is
 * only the fallback. kick-key.json can carry "disabled": true to switch chat reading off.
 *
 * Everything from chat is untrusted: names are cleaned, messages are only matched against a few
 * fixed commands, and nothing from chat is ever put into the page as HTML.
 *
 * URL: ?kick=<channel name>  and/or  ?kickroom=<chatroom id> (use the id when the lookup is blocked).
 */
/* How Kick chat reaches this page, in plain words:
 *   Kick's website shows chat using a service called Pusher. Pusher keeps a WebSocket open: a phone
 *   line between the page and Pusher that stays connected, so new messages arrive the moment they
 *   are typed instead of the page asking every few seconds. This file opens that same line for
 *   YOUR chatroom and only listens.
 *
 *   What we send down the line, ever: "subscribe" (which chatroom), "ping" and "pong" (are you
 *   still there? yes). Nothing else. There is no code here that could post a message.
 *
 *   The "key" is a public app name Kick gives Pusher, not a password. Kick changes it now and then;
 *   when it does, Pusher closes the line with code 4001, and we read the new key from
 *   kick-key.json and reconnect. So a key change is a one-line file edit, not a code change.
 */
(function () {
  'use strict';
  var P = new URLSearchParams(location.search);
  var KICK_API = 'https://kick.com/api/v2/channels/';
  var FALLBACK = { key: '34bf7a0ff419a2a775b9', cluster: 'us2' }; // kick.com's own web client key (2026-12-06)
  var KEY_RE = /^[a-f0-9]{16,32}$/i, CL_RE = /^[a-z0-9]{2,8}$/;
  function wsUrl(k, c) { return 'wss://ws-' + c + '.pusher.com/app/' + encodeURIComponent(k) + '?protocol=7&client=js&version=8.4.0-rc2&flash=false'; }

  var slug = String(P.get('kick') || '').toLowerCase().replace(/^.*kick\.com\//, '').replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  var room = /^\d{1,12}$/.test(P.get('kickroom') || '') ? P.get('kickroom') : '';
  var enabled = !!(slug || room);

  var ws = null, want = false, tries = 0, retryT = null, watchT = null, pingT = null, att = 0, keyTried = {}, msgs = 0, opens = 0;
  var key = FALLBACK.key, cluster = FALLBACK.cluster, keySrc = 'built-in';
  var listeners = [], stateListeners = [], state = { s: enabled ? 'idle' : 'off', text: enabled ? '' : 'No Kick channel in the link' };

  function setState(s, text) { state = { s: s, text: text }; stateListeners.forEach(function (f) { try { f(state); } catch (e) { /* listener bug: ignore */ } }); }

  function fetchKey() {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 4000);
    return fetch('kick-key.json?t=' + Date.now(), { cache: 'no-store', credentials: 'omit', signal: ctl.signal })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || typeof j !== 'object') return null;
        return { key: KEY_RE.test(j.key) ? j.key : null, cluster: CL_RE.test(j.cluster) ? j.cluster : null, disabled: j.disabled === true, note: typeof j.note === 'string' ? j.note.slice(0, 120) : '' };
      })
      .catch(function () { return null; })
      .then(function (v) { clearTimeout(t); return v; });
  }

  function lookup(s) {
    // Kick's channel lookup is often blocked for pages that are not kick.com; ?kickroom= skips it.
    return fetch(KICK_API + encodeURIComponent(s), { credentials: 'omit', cache: 'no-store' }).then(function (r) {
      if (r.status === 404) throw new Error('not found');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (j && j.chatroom && /^\d{1,12}$/.test(String(j.chatroom.id))) return String(j.chatroom.id);
      throw new Error('no chatroom in reply');
    });
  }

  function drop() {
    clearTimeout(watchT); clearTimeout(pingT);
    if (ws) { var w = ws; ws = null; w.onopen = w.onclose = w.onmessage = w.onerror = null; try { w.close(); } catch (e) { /* already closed */ } }
  }
  // schedule() waits a bit and reconnects: 1s, 2s, 4s... up to 30s. Waiting longer each time
  // ("backoff") means a Kick outage is not hammered by thousands of overlays at once.
  function schedule(why) {
    if (!want) return; drop();
    var d = Math.min(30000, 1000 * Math.pow(2, Math.min(tries++, 5)));
    setState('wait', why + ', reconnecting in ' + Math.round(d / 1000) + 's');
    clearTimeout(retryT); retryT = setTimeout(open, d);
  }
  function stop(text) { want = false; clearTimeout(retryT); drop(); setState('bad', text); }

  function open() {
    if (!want) return;
    var my = ++att; clearTimeout(retryT); drop();
    function live() { return want && my === att; }
    setState('wait', 'Connecting to Kick chat...');
    fetchKey().then(function (j) {
      if (!live()) return;
      if (j && j.disabled) return stop('Kick chat reading is switched off for now' + (j.note ? ' (' + j.note + ')' : ''));
      if (j && j.key) { key = j.key; if (j.cluster) cluster = j.cluster; keySrc = 'kick-key.json'; }
      var getRoom = room ? Promise.resolve(room) : lookup(slug);
      return getRoom.then(function (id) {
        if (!live()) return;
        room = id; connect(my);
      }, function (e) {
        if (!live()) return;
        if (e.message === 'not found') return stop('Kick channel "' + slug + '" was not found. Check the spelling.');
        stop('Kick would not tell this page the chatroom ID for "' + slug + '" (' + e.message + '). Type your chatroom ID in the link as kickroom=<number>.');
      });
    });
  }

  // connect() opens the WebSocket. bump() is a watchdog: every message resets a timer, and if the
  // line goes quiet for too long we ping, and if nobody answers we reconnect. Lines can die silently
  // (Wi-Fi blips, laptop sleep), and this is how we notice.
  function connect(my) {
    var w; try { w = new WebSocket(wsUrl(key, cluster)); } catch (e) { return schedule('socket error'); }
    ws = w; opens++;
    var wd = 20000, usedKey = key;
    function bump() {
      clearTimeout(watchT); clearTimeout(pingT);
      watchT = setTimeout(function () { if (ws === w) schedule('connection went silent'); }, wd);
      if (wd > 20000) pingT = setTimeout(function () {
        try { if (ws === w && w.readyState === 1) { w.send(JSON.stringify({ event: 'pusher:ping', data: {} })); clearTimeout(watchT); watchT = setTimeout(function () { if (ws === w) schedule('connection went silent'); }, 20000); } } catch (e) { /* closing */ }
      }, 45000);
    }
    bump();
    w.onopen = function () { if (ws === w) w.send(JSON.stringify({ event: 'pusher:subscribe', data: { auth: '', channel: 'chatrooms.' + room + '.v2' } })); };
    w.onerror = function () {};
    w.onclose = function (e) {
      if (ws !== w) return; ws = null; clearTimeout(watchT); clearTimeout(pingT);
      if (e.code === 4001) return rekey(usedKey);
      if (e.code >= 4000 && e.code < 4100) return stop('Kick refused the chat connection (code ' + e.code + ').');
      schedule(navigator.onLine === false ? 'No internet' : 'Disconnected (code ' + e.code + ')');
    };
    w.onmessage = function (m) {
      if (ws !== w || typeof m.data !== 'string' || m.data.length > 20000) return;
      var f; try { f = JSON.parse(m.data); } catch (e) { return; }
      if (!f || typeof f.event !== 'string') return;
      if (f.event === 'pusher:ping') { bump(); w.send(JSON.stringify({ event: 'pusher:pong', data: {} })); }
      else if (f.event === 'pusher:pong') bump();
      else if (f.event === 'pusher:connection_established') { try { var a = +JSON.parse(f.data).activity_timeout; wd = isFinite(a) && a > 0 && a < 3600 ? (a + 30) * 1000 : 150000; } catch (e) { wd = 150000; } bump(); }
      else if (f.event === 'pusher_internal:subscription_succeeded') { tries = 0; keyTried = {}; bump(); setState('on', 'Reading Kick chat' + (slug ? ' for ' + slug : '') + ' (room ' + room + ')'); }
      else if (f.event === 'pusher:error') { bump(); setState('bad', 'Kick chat error'); }
      else { bump(); handle(f); }
    };
  }

  function rekey(usedKey) {
    keyTried[usedKey] = true;
    setState('wait', 'Kick changed its chat key, fetching the new one...');
    var my = ++att;
    fetchKey().then(function (j) {
      if (!want || my !== att) return;
      if (j && j.disabled) return stop('Kick chat reading is switched off for now');
      if (j && j.key && !keyTried[j.key]) { key = j.key; if (j.cluster) cluster = j.cluster; keySrc = 'kick-key.json'; return open(); }
      setState('wait', 'Kick changed its chat key (4001). Waiting for an updated kick-key.json, checking every minute...');
      clearTimeout(retryT); retryT = setTimeout(function () { rekey(usedKey); }, 60000);
    });
  }

  /* ---------- one chat line ----------
   * Everything in chat is typed by strangers, so we treat it as untrusted:
   *   - cleanName keeps only letters, numbers, _ . - and cuts names at 25 characters
   *   - messages over 500 characters are ignored, emotes are stripped
   *   - nothing here ever goes into the page as HTML; the pages use textContent, which shows
   *     text exactly as typed and never runs it */
  var cleanName = function (n) { return String(n || '').normalize('NFKC').replace(/[^\p{L}\p{N}_.-]/gu, '').trim().slice(0, 25); };
  function handle(env) {
    if (!env || env.event !== 'App\\Events\\ChatMessageEvent') return;
    var d = env.data; if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
    if (!d || typeof d.content !== 'string') return;
    msgs++;
    if (d.content.length > 500) return;
    var text = d.content.replace(/\[emote:\d+:[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
    var s = d.sender || {};
    var user = cleanName(typeof s.username === 'string' ? s.username : typeof s.slug === 'string' ? s.slug : '');
    if (!user || !text) return;
    var line = { user: user, text: text.slice(0, 200), at: Date.now() };
    listeners.forEach(function (f) { try { f(line); } catch (e) { /* listener bug: ignore */ } });
  }

  function start() {
    if (!enabled || want) return;
    want = true; tries = 0; open();
  }
  addEventListener('offline', function () { if (want) { att++; clearTimeout(retryT); drop(); setState('wait', 'No internet. Will reconnect when it is back.'); } });
  addEventListener('online', function () { if (want && !ws) { tries = 0; open(); } });

  window.BRKick = {
    enabled: enabled,
    start: start,
    onLine: function (f) { listeners.push(f); start(); },
    onState: function (f) { stateListeners.push(f); f(state); },
    // Test hook: feed a Pusher frame (or {user, text}) through the same path as real chat.
    inject: function (userOrFrame, text) {
      if (typeof userOrFrame === 'object') return handle(userOrFrame);
      handle({ event: 'App\\Events\\ChatMessageEvent', data: JSON.stringify({ content: String(text), sender: { username: String(userOrFrame) } }) });
    },
    get state() { return { state: state, room: room, slug: slug, msgs: msgs, opens: opens, keySrc: keySrc, open: !!ws }; },
    cleanName: cleanName
  };
})();

/* ---------- shared chat logic: entries and display commands ----------
 * BRKick (above) hears chat lines. BRChat (below) decides what they mean:
 *   - a message that is exactly the entry word (Settings keyword_prefix + keyword, e.g. BR or !br)
 *     adds the name to the entrant list, once per name. "br please" or "I want br" do not count.
 *   - any !word that a page asked for (commandToggle) shows that page for a while
 * The entrant list lives in localStorage, the browser's small notebook, so the entrants overlay
 * and your draw dock see the same list. */
(function () {
  'use strict';
  var P = new URLSearchParams(location.search);
  var K = window.BRKick;

  /* Entrants are shared between the entrants overlay and the draw dock through localStorage
     (OBS browser sources and docks share it when they are on the same site). Each page also reads
     chat itself, so a page that cannot share storage still builds its own list. */
  var roomKey = 'brt:entrants:' + (K.state.slug || K.state.room || 'none');
  function load() {
    try { var j = JSON.parse(localStorage.getItem(roomKey) || 'null'); if (j && Array.isArray(j.list)) return j; } catch (e) { /* bad json */ }
    return { list: [], resetAt: 0, draw: null };
  }
  function save(d) { try { localStorage.setItem(roomKey, JSON.stringify(d)); } catch (e) { /* private mode */ } }

  // The entry word shown on screen keeps its case ("BR"); matching ignores case ("br", "Br" also count).
  // Default is literally "keyword", so a streamer who forgets to set one sees it straight away.
  function wordOf(settings) {
    settings = settings || {};
    if (settings.entry_word) return String(settings.entry_word);
    var kw = String(settings.keyword || P.get('keyword') || 'keyword').trim().slice(0, 40);
    var px = String(settings.keyword_prefix != null ? settings.keyword_prefix : (P.get('keyword_prefix') || '')).trim().slice(0, 5);
    return px + kw;
  }
  function isEntry(text, word) {
    return !!word && String(text).trim().toLowerCase() === String(word).trim().toLowerCase();
  }

  var entryCbs = [], data = load(), keyword = wordOf({});
  function emit() { entryCbs.forEach(function (f) { try { f(data); } catch (e) { /* ignore */ } }); }
  addEventListener('storage', function (e) { if (e.key === roomKey) { data = load(); emit(); } });

  function addEntrant(user) {
    data = load();
    var lc = user.toLowerCase();
    if (data.list.some(function (x) { return x.n.toLowerCase() === lc; })) return false;
    data.list.push({ n: user, t: Date.now() });
    if (data.list.length > 5000) data.list.shift();
    save(data); emit(); return true;
  }

  var cmdCbs = {};
  var cooldown = Math.max(5, parseFloat(P.get('cooldown')) || 60) * 1000, lastCmd = {};
  function onCommand(name, f) { (cmdCbs[name] = cmdCbs[name] || []).push(f); K.start(); }

  if (K.enabled) K.onLine(function (line) {
    if (isEntry(line.text, keyword)) { addEntrant(line.user); return; }
    var m = /^!([a-z0-9]{2,20})\b/i.exec(line.text); // any !word; only words a page asked for do anything
    if (!m) return;
    var c = m[1].toLowerCase(), now = Date.now();
    if (!cmdCbs[c] || (lastCmd[c] && now - lastCmd[c] < cooldown)) return; // per-command cooldown
    lastCmd[c] = now;
    cmdCbs[c].forEach(function (f) { try { f(line); } catch (e) { /* ignore */ } });
  });

  /* The draw. crypto.getRandomValues is the browser's secure random number source, the same kind
     used for passwords, so nobody can predict or nudge it. The "max" line throws away the few
     numbers that would make some names a tiny bit likelier than others (it keeps the draw exactly fair).
     Picked names are removed from the pool, so the two picks are always two different people. */
  function draw(n, exclude) {
    var ex = {}; (exclude || []).forEach(function (x) { ex[String(x).toLowerCase()] = true; });
    var pool = load().list.filter(function (x) { return !ex[x.n.toLowerCase()]; }).map(function (x) { return x.n; });
    var out = [];
    while (out.length < n && pool.length) {
      var max = Math.floor(4294967296 / pool.length) * pool.length, r = new Uint32Array(1);
      do { crypto.getRandomValues(r); } while (r[0] >= max);
      out.push(pool.splice(r[0] % pool.length, 1)[0]);
    }
    data = load(); data.draw = { picks: out, at: Date.now() }; save(data); emit();
    return out;
  }
  function clear() { data = { list: [], resetAt: Date.now(), draw: null }; save(data); emit(); }
  function remove(name) { data = load(); data.list = data.list.filter(function (x) { return x.n !== name; }); save(data); emit(); }

  /* Show an element only for N seconds after its chat command (when ?chatonly=1), else just pulse it. */
  function commandToggle(name, el) {
    if (!K.enabled) return;
    var showFor = Math.max(3, parseFloat(P.get('showfor')) || 15) * 1000, t = null;
    var chatOnly = P.get('chatonly') === '1';
    if (chatOnly) el.classList.add('chat-hidden');
    onCommand(name, function () {
      el.classList.remove('chat-hidden'); el.classList.add('chat-shown');
      clearTimeout(t); t = setTimeout(function () { el.classList.remove('chat-shown'); if (chatOnly) el.classList.add('chat-hidden'); }, showFor);
    });
  }

  window.BRChat = {
    setKeyword: function (settings) { keyword = wordOf(settings); return keyword; },
    get keyword() { return keyword; },
    onEntries: function (f) { entryCbs.push(f); f(data); K.start(); },
    onCommand: onCommand,
    commandToggle: commandToggle,
    draw: draw, clear: clear, remove: remove,
    get entries() { return load(); },
    isEntry: isEntry
  };
})();
