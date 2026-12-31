/* ===== 玩學島：自動化測試專用接口（第二版，隔離存檔）=====
   只有網址帶 ?testMode=true 才會被載入；各頁面開頭的一小段開關程式在沒帶時完全不載入這個檔案，也不建立任何全域變數。
   載入後（必須比遊戲程式更早執行，所以是同步載入）：
   1. 儲存隔離：把正式存檔（localStorage）複製一份放在記憶體，所有讀寫都只碰這份「測試用存檔」（另存在本分頁的 sessionStorage 專用鍵 __xxcfd_test_sandbox__）。
      真正的 localStorage 一個字都不會被寫入，離開測試模式、用一般網址重新整理，正式進度、今日遊玩分鐘、成就完全不變。
   2. 雲端隔離：任何送到 Supabase 的寫入（POST/PUT/PATCH/DELETE、sendBeacon）一律擋下，並把雲端寫入函式換成空殼 → 不會上傳排行榜、不會同步存檔。
   3. 角標：畫面一角顯示「測試模式」（不攔截點擊）。
   4. window.__PLAY_LEARN_STATE__：唯讀快照（凍結的複本，改它不影響遊戲）。
   5. 指令：__TEST_SET_PLAYTIME__、__TEST_FAST_FORWARD_DAY__、__TEST_RESET_STATE__、__TEST_SET_SEED__。
   家長 PIN 完全不進入狀態，任何指令都不會繞過 PIN；鎖定／家長解鎖畫面照遊戲原本的流程出現。 */
(function () {
  'use strict';
  if (window.__PLAY_LEARN_TESTMODE__) return;
  if (!/[?&]testMode=true(?:&|#|$)/.test(location.search || '')) return;
  window.__PLAY_LEARN_TESTMODE__ = true;

  var SCHEMA = 2, SBK = '__xxcfd_test_sandbox__', TK = 'xxcfd-play', PK = 'xxcfd-parent';
  var PATH = location.pathname, PAGE = /\/lemonade\//.test(PATH) ? 'lemonade' : /\/money-island\//.test(PATH) ? 'island' : 'lobby';
  var GAMEID = { lobby: 'platform-lobby', island: 'money-island', lemonade: 'lemonade-3d' }[PAGE];
  var WX = ['下雨', '涼爽', '多雲', '晴天', '炎熱'], ING = { lemon: '檸檬', orange: '柳橙', berry: '莓果', mint: '薄荷', sugar: '糖', honey: '蜂蜜', water: '水', ice: '冰塊', soda: '氣泡水', passion: '百香果', peach: '水蜜桃' };
  var $ = function (s) { return document.querySelector(s); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var r2 = function (x) { return Math.round(x * 100) / 100; };
  function clone(o) { try { return o === undefined ? null : JSON.parse(JSON.stringify(o)); } catch (e) { return null; } }
  function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach(function (k) { deepFreeze(o[k]); }); } return o; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  /* ================= 1. 儲存隔離 ================= */
  var SP = Storage.prototype, oGet = SP.getItem, oSet = SP.setItem, oRem = SP.removeItem, oClr = SP.clear, oKey = SP.key;
  var lenDesc = Object.getOwnPropertyDescriptor(SP, 'length');
  var realLS = null; try { realLS = window.localStorage; } catch (e) {}
  var sb = { d: {}, off: 0, seed: null }, realWriteBlocked = 0, sbSave = null;
  (function load() {
    var raw = null; try { raw = oGet.call(window.sessionStorage, SBK); } catch (e) {}
    var p = null; try { p = raw ? JSON.parse(raw) : null; } catch (e) {}
    if (p && p.d && typeof p.d === 'object') { sb = p; return; }
    var d = {}; try { for (var i = 0; realLS && i < oLen(); i++) { var k = oKey.call(realLS, i); d[k] = oGet.call(realLS, k); } } catch (e) {}
    sb = { d: d, off: 0, seed: null };
  })();
  function oLen() { return lenDesc.get.call(realLS); }
  function persist() {
    if (sbSave) return; sbSave = setTimeout(function () { sbSave = null; try { oSet.call(window.sessionStorage, SBK, JSON.stringify(sb)); } catch (e) {} }, 80);
  }
  function persistNow() { try { oSet.call(window.sessionStorage, SBK, JSON.stringify(sb)); } catch (e) {} }
  var isReal = function (t) { return realLS && t === realLS; };
  SP.getItem = function (k) { if (isReal(this)) { k = String(k); return Object.prototype.hasOwnProperty.call(sb.d, k) ? sb.d[k] : null; } return oGet.apply(this, arguments); };
  SP.setItem = function (k, v) { if (isReal(this)) { sb.d[String(k)] = String(v); persist(); return; } return oSet.apply(this, arguments); };
  SP.removeItem = function (k) { if (isReal(this)) { delete sb.d[String(k)]; persist(); return; } return oRem.apply(this, arguments); };
  SP.clear = function () { if (isReal(this)) { sb.d = {}; persist(); return; } return oClr.apply(this, arguments); };
  SP.key = function (i) { if (isReal(this)) { var ks = Object.keys(sb.d); return i >= 0 && i < ks.length ? ks[i] : null; } return oKey.apply(this, arguments); };
  Object.defineProperty(SP, 'length', { configurable: true, enumerable: lenDesc.enumerable, get: function () { return isReal(this) ? Object.keys(sb.d).length : lenDesc.get.call(this); } });
  function rd(k) { try { var v = sb.d[k]; return v == null ? null : JSON.parse(v); } catch (e) { return null; } }
  var realFreeze = function () { /* 保留：給驗證用，真正的 localStorage 從未被寫入 */ };

  /* ================= 2. 雲端隔離（只擋寫入；讀取照常） ================= */
  var netBlocked = [];
  function isCloud(u) { try { return /supabase\.(co|in)|\/functions\/v1\//i.test(String(u && u.url || u)); } catch (e) { return false; } }
  function logBlock(m, u) { try { var x = new URL(String(u && u.url || u), location.href); netBlocked.push({ method: m, host: x.host, path: x.pathname }); if (netBlocked.length > 50) netBlocked.shift(); } catch (e) { netBlocked.push({ method: m }); } }
  var oFetch = window.fetch;
  if (oFetch) window.fetch = function (u, o) {
    var m = String((o && o.method) || (u && u.method) || 'GET').toUpperCase();
    if (isCloud(u) && m !== 'GET' && m !== 'HEAD') { logBlock(m, u); return Promise.resolve(new Response(JSON.stringify({ error: 'test_mode_blocked', message: '測試模式不會寫到雲端' }), { status: 503, headers: { 'Content-Type': 'application/json' } })); }
    return oFetch.apply(this, arguments);
  };
  var oOpen = XMLHttpRequest.prototype.open, oSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__tmBlock = isCloud(u) && !/^(GET|HEAD)$/i.test(m) ? [String(m).toUpperCase(), u] : null; return oOpen.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (this.__tmBlock) { logBlock(this.__tmBlock[0], this.__tmBlock[1]); var x = this; setTimeout(function () { try { x.dispatchEvent(new Event('error')); } catch (e) {} }, 0); return; } return oSend.apply(this, arguments); };
  if (navigator.sendBeacon) { var oBeacon = navigator.sendBeacon; navigator.sendBeacon = function (u) { if (isCloud(u)) { logBlock('BEACON', u); return false; } return oBeacon.apply(navigator, arguments); }; }
  var tampered = false;
  function recSub(kind, info) { sb.sub = sb.sub || []; var r = { kind: kind, at: new Date().toISOString(), test: true, tamperedByTestCommand: tampered }; for (var k in info) r[k] = info[k]; sb.sub.push(r); if (sb.sub.length > 30) sb.sub.shift(); persist(); return r; }
  function stubCloud() {
    if (typeof Cloud === 'undefined' || Cloud.__tmStub) return; Cloud.__tmStub = true;
    ['pushSave', 'pushPlay', 'saveSettings'].forEach(function (k) { if (typeof Cloud[k] === 'function') Cloud[k] = function () { netBlocked.push({ method: 'STUB', path: k }); return Promise.resolve({ ok: false, code: 'test_mode', msg: '測試模式不會寫到雲端', why: '測試模式不會寫到雲端' }); }; });
    /* 成績送出：不呼叫伺服器，改成「模擬成功」並記在測試存檔裡（可用 __TEST_CLEAR_SUBMISSIONS__ 或 __TEST_RESET_STATE__ 清掉） */
    if (typeof Cloud.submitRun === 'function') Cloud.submitRun = function (S, ch) { netBlocked.push({ method: 'STUB', path: 'submitRun' }); var net = null; try { net = Math.round(GAME.netWorth()); } catch (e) {} var r = recSub('island-run', { ver: S && S.ver, seed: S && S.seed, logLength: S && S.log ? S.log.length : null, chapter: ch || 1, netWorth: net }); return Promise.resolve({ ok: true, simulated: true, rank: 1, stars: null, net: net, grade: 'TEST', record: r }); };
    if (typeof Cloud.lemonSubmit === 'function') Cloud.lemonSubmit = function (game, log) { netBlocked.push({ method: 'STUB', path: 'lemonSubmit' }); var r = recSub('lemonade-run', { tier: game && game.tier, seed: game && game.seed, logLength: log ? log.length : null }); return Promise.resolve({ ok: true, simulated: true, rank: 1, record: r }); };
  }

  /* ================= 3. 角標 ================= */
  function badge() {
    if (document.getElementById('__test_badge__')) return;
    var b = document.createElement('div'); b.id = '__test_badge__'; b.textContent = '測試模式'; b.setAttribute('aria-hidden', 'true');
    b.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top,0px) + 2px);left:2px;z-index:2147483647;padding:1px 7px;font:700 11px/16px system-ui,sans-serif;color:#fff;background:rgba(214,40,57,.88);border-radius:8px;pointer-events:none;letter-spacing:.5px';
    (document.body || document.documentElement).appendChild(b);
  }
  if (document.body) badge(); else document.addEventListener('DOMContentLoaded', badge);
  document.documentElement.setAttribute('data-test-mode', '1');

  /* ================= 4. 亂數種子 ================= */
  var oRand = Math.random, seeded = false, gR = null, cR = null, inAct = false, curSeed = null;
  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function hash(s) { s = String(s); var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function applySeed(seed) { curSeed = seed; var n = typeof seed === 'number' && isFinite(seed) ? (seed >>> 0) : hash(seed); gR = mulberry(n); cR = mulberry(n ^ 0x9e3779b9); seeded = true; return n; }
  /* 玩家點擊／按鍵那一刻用「遊戲流」（決定天氣、顧客、事件的種子），其餘（畫面動畫）用「裝飾流」，所以動畫幀數不會打亂可重現性。 */
  Math.random = function () { return seeded ? (inAct ? gR() : cR()) : oRand(); };
  ['click', 'pointerdown', 'keydown', 'change', 'input'].forEach(function (ev) { document.addEventListener(ev, function () { inAct = true; Promise.resolve().then(function () { inAct = false; }); }, true); });
  if (sb.seed != null) applySeed(sb.seed);

  /* ================= 5. 遊玩時間（只動測試存檔／測試期間的 Guard） ================= */
  var offset = +sb.off || 0, simLogin = false;
  function hookGuard() {
    if (typeof Guard === 'undefined' || Guard.__tmHook) return; Guard.__tmHook = true;
    var orig = Guard.usedSec; Guard.__origUsed = orig;
    Guard.usedSec = function () { return Math.max(0, orig.call(Guard) + offset); };
  }
  function baseUsed() { if (typeof Guard !== 'undefined' && Guard.__origUsed) return Guard.__origUsed.call(Guard); var t = rd(TK); return (t && t.days && t.days[today()]) || 0; }
  function parentSettings() { var s = rd(PK) || {}; return { limit: s.limit || 40, bedStart: s.bedStart != null ? s.bedStart : 1260, bedEnd: s.bedEnd != null ? s.bedEnd : 360, extraMin: s.extra && s.extra.day === today() ? (+s.extra.min || 0) : 0 }; }
  function inBed(s) { var d = new Date(), m = d.getHours() * 60 + d.getMinutes(); return s.bedStart > s.bedEnd ? (m >= s.bedStart || m < s.bedEnd) : (m >= s.bedStart && m < s.bedEnd); }
  function popup() {
    var g = $('#gov'), cs = g && getComputedStyle(g), shown = !!g && !g.hidden && g.innerHTML.length > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && (g.getBoundingClientRect().width > 0);
    if (!shown) return { visible: false, kind: '', parentUnlock: false };
    var t = g.innerText || '', kind = /睡覺|該睡/.test(t) ? 'bed' : /營業時間結束|今天玩夠了|打烊/.test(t) ? 'limit' : /休息一下/.test(t) ? 'break' : 'other';
    return { visible: true, kind: kind, parentUnlock: !!g.querySelector('#gpin, input') || /家長密碼|家長解鎖/.test(t), pinInputShown: !!g.querySelector('#gpin, input'), noPinNotice: !!g.querySelector('#gnopin') };
  }
  function health() {
    var s = parentSettings(), used = (typeof Guard !== 'undefined' && Guard.usedSec) ? Guard.usedSec() : Math.max(0, baseUsed() + offset), lim = (s.limit + s.extraMin) * 60;
    var st = typeof Guard !== 'undefined' && Guard.status ? Guard.status() : (inBed(s) ? 'bed' : used >= lim ? 'limit' : ''), p = popup();
    return { playedMinutesToday: r2(used / 60), dailyLimitMinutes: s.limit + s.extraMin, remainingSeconds: Math.max(0, lim - used), timeLimitTriggered: st === 'limit' || used >= lim, bedtimeLockTriggered: st === 'bed', guardStatus: st, lockPopup: { visible: p.visible, kind: p.kind, parentUnlockScreen: p.parentUnlock, pinInputShown: !!p.pinInputShown, noPinNotice: !!p.noPinNotice } };
  }
  function account() {
    var li = typeof Cloud !== 'undefined' && Cloud.loggedIn && Cloud.loggedIn();
    return { mode: li ? 'nickname' : 'guest', nickname: li ? String(Cloud.nick) : null, simulated: simLogin };
  }

  /* ================= 6. 各遊戲核心數值 ================= */
  function scalars(o) { var r = {}; if (o && typeof o === 'object') Object.keys(o).forEach(function (k) { var v = o[k]; if (v == null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') r[k] = v; }); return r; }
  function islandGame() {
    if (typeof GAME === 'undefined') return null; var S = GAME.state(); if (!S) return { inGame: false };
    var last = (S.led && S.led.length) ? S.led[S.led.length - 1] : null, rate = S.mods && S.mods.rate != null ? S.mods.rate : 0.003, F = S.farm || null;
    return { inGame: !document.querySelector('#title.on'), month: S.m + 1, level: GAME.level(), actionPoints: S.ap, cash: r2(S.cash), deposit: r2(S.bank), principal: r2(S.bank), monthlyRate: rate,
      interest: { monthlyRate: rate, principal: r2(S.bank), nextMonthInterest: r2(S.bank * rate), lastSettled: last ? { base: last.bank0 != null ? last.bank0 : null, interest: last.int != null ? last.int : null } : null, totalEarned: r2((S.st && S.st.interest) || 0) },
      reserveFund: r2(S.cash + S.bank), reserveFundNote: '預備金＝現金＋存款', netWorth: Math.round(GAME.netWorth()), loan: r2(S.loan || 0), investValue: GAME.investValue ? Math.round(GAME.investValue()) : null,
      shops: Object.keys(S.shops || {}).filter(function (k) { return S.shops[k] && S.shops[k].lv; }).map(function (k) { return { id: k, lv: S.shops[k].lv }; }),
      farm: F ? { open: true, level: F.lv, plots: clone(F.plots), cows: F.cows, hasHand: !!F.hand, stock: clone(F.stock), sold: clone(F.sold), spent: F.spent, made: F.made, used: F.used, care: clone(F.care) } : { open: false },
      lastSettlement: last ? scalars(last) : null, lastSettlementFarm: last && last.farm ? clone(last.farm) : null,
      score: { basis: 'netWorth', value: Math.round(GAME.netWorth()), gameOver: !!S.over }, over: !!S.over };
  }
  function lemonGame() {
    var U = window.LemonUI; if (!U) return null;
    if (!U.S) return { inRun: false, meta: clone(U.meta) };
    var S = U.S, rec = S.rec || {}, keys = Object.keys(rec).filter(function (k) { return rec[k] > 0; }), wxi = S.wx ? S.wx[Math.min(S.day, S.wx.length - 1)] : null, dayLast = S.days && S.days.length ? S.days[S.days.length - 1] : null;
    return { inRun: true, ranked: !!S.tier, seed: S.seed, day: S.day + 1, phase: S.ph, wave: S.w, weatherIndex: wxi, weather: wxi != null ? WX[wxi] : null, cash: S.cash, price: (/^[cbrp]$/.test(S.ph) && U.price != null) ? U.price : S.price, enginePrice: S.price, draftPrice: (/^[cbrp]$/.test(S.ph) && U.price != null) ? U.price : null,
      stock: clone(S.stock), stockNamed: Object.keys(S.stock || {}).filter(function (k) { return S.stock[k] > 0; }).map(function (k) { return (ING[k] || k) + ' ' + S.stock[k]; }),
      recipe: clone(S.rec), recipeRatio: keys.length ? keys.map(function (k) { return rec[k]; }).join(':') : null, recipeRatioNames: keys.map(function (k) { return ING[k] || k; }),
      cupsSoldToday: S.dayst ? S.dayst.sold : 0, revenueToday: S.led ? S.led.rev : 0, costToday: S.led ? ((S.led.buy || 0) + (S.led.rent || 0)) : 0, ledgerToday: clone(S.led),
      fame: S.rep, hygiene: S.hyg, totalCupsSold: S.st ? S.st.sold : 0, totalRevenue: S.st ? S.st.rev : 0, lastDay: clone(dayLast), meta: clone(U.meta) };
  }
  function lobbyGame() {
    var list = (typeof GAMES !== 'undefined' && GAMES.map) ? GAMES.map(function (g) { return { id: g.id, name: g.name, status: g.status, url: g.url, category: g.cat }; }) : [];
    var t = rd(TK); var m = t && t.days ? (t.days[today()] || 0) / 60 : 0;
    return { games: list, todayProgress: { playedMinutes: r2(m) }, saves: { island: sb.d['xxcfd-save-v1'] != null, lemonade: sb.d['xxcfd-lemon-meta'] != null } };
  }
  function achievements() {
    var o = { islandBadges: null, lemonadeMeta: null };
    try { var S = typeof GAME !== 'undefined' && GAME.state(); if (S) o.islandBadges = Object.keys(S.badges || {}); else { var sv = rd('xxcfd-save-v1'); if (sv && sv.badges) o.islandBadges = Object.keys(sv.badges); } } catch (e) {}
    try { var m = (window.LemonUI && window.LemonUI.meta) || rd('xxcfd-lemon-meta'); if (m) o.lemonadeMeta = { fame: m.fame, shopLevel: m.shop, upgrades: Object.keys(m.up || {}).filter(function (k) { return m.up[k]; }), runs: m.runs, days: m.days, bestProfit: m.best }; } catch (e) {}
    return o;
  }
  function sceneName() {
    if (PAGE === 'lobby') return 'lobby';
    if (PAGE === 'island') {
      var p = popup(); if (p.visible) return 'guard-lock:' + p.kind; if ($('#title.on')) return 'title';
      var sh = $('#sheet'), v = $('#veil'); if (v && v.classList.contains('on')) { var h = sh && sh.querySelector('h1,h2,h3'); return 'sheet' + (h ? ':' + (h.textContent || '').trim().slice(0, 20) : ''); }
      return 'island-main';
    }
    var U = window.LemonUI; if (!U || !U.S) return 'lemonade-start'; var N = { c: 'choose-weather', b: 'buy', r: 'recipe', p: 'price', s: 'serve', k: 'count-cash', e: 'end-of-day', done: 'finished' };
    return 'lemonade:' + (N[U.S.ph] || U.S.ph);
  }
  var gl = null;
  function hasWebGL() {
    adoptHandles();
    if (cap.camera) return true;
    try { if (PAGE === 'island' && typeof World !== 'undefined') return !!World.ok; if (PAGE === 'lemonade' && typeof Scene3D !== 'undefined' && Scene3D.ok) return !!Scene3D.ok(); } catch (e) {}
    if (gl == null) { try { var c = document.createElement('canvas'); gl = !!(c.getContext('webgl') || c.getContext('experimental-webgl')); } catch (e) { gl = false; } } return gl;
  }

  /* ================= 7. 場景診斷（只讀；用截圖比對標記位置） ================= */
  var cap = { scene: null, camera: null, dom: null, seen: false };
  /* 為什麼以前抓不到：three.js r128 的 WebGLRenderer 把 render 寫在建構子裡（this.render = function…），不在 prototype，
     所以改 prototype.render 永遠不會被呼叫。現在：(1) 包裝 THREE.WebGLRenderer 建構子，在每個新實例上包 render；
     (2) 另外直接讀遊戲自己公開的 diagHandles()（相機、場景、畫布），兩條路任何一條成功就有診斷。 */
  function wrapInstance(r) { if (!r || r.__tmWrapped) return r; r.__tmWrapped = true; var o = r.render; if (typeof o === 'function') r.render = function (scene, camera) { cap.scene = scene; cap.camera = camera; cap.dom = this.domElement || r.domElement; cap.seen = true; cap.via = 'render-hook'; return o.apply(this, arguments); }; return r; }
  function patchThree() {
    var T = window.THREE; if (!T || !T.WebGLRenderer) return false; if (T.WebGLRenderer.__tmCtor) return true;
    var Orig = T.WebGLRenderer, P = Orig.prototype;
    if (typeof P.render === 'function' && !P.__tmPatched) { var po = P.render; P.__tmPatched = true; P.render = function (scene, camera) { cap.scene = scene; cap.camera = camera; cap.dom = this.domElement; cap.seen = true; cap.via = 'proto-hook'; return po.apply(this, arguments); }; }
    function W() { var r = new (Function.prototype.bind.apply(Orig, [null].concat([].slice.call(arguments))))(); return wrapInstance(r); }
    W.prototype = Orig.prototype; W.__tmCtor = true; for (var k in Orig) { try { W[k] = Orig[k]; } catch (e) {} }
    try { T.WebGLRenderer = W; } catch (e) { try { Object.defineProperty(T, 'WebGLRenderer', { value: W, configurable: true, writable: true }); } catch (e2) {} }
    return true;
  }
  function handles() { try { if (PAGE === 'island' && typeof World !== 'undefined' && World.diagHandles) return World.diagHandles(); if (PAGE === 'lemonade' && typeof Scene3D !== 'undefined' && Scene3D.diagHandles) return Scene3D.diagHandles(); } catch (e) {} return null; }
  function adoptHandles() { var H = handles(); if (H && H.camera && H.scene) { cap.camera = H.camera; cap.scene = H.scene; cap.dom = H.dom || cap.dom || (typeof document !== 'undefined' ? document.querySelector('canvas') : null); cap.seen = true; cap.via = cap.via === 'render-hook' ? 'render-hook' : 'diagHandles'; } return !!cap.camera; }
  function chainVisible(o) { for (var p = o; p; p = p.parent) if (p.visible === false) return false; return true; }
  function evalPoint(id, v3, extra, obj) {
    var T = window.THREE, cam = cap.camera, r = { id: id };
    for (var k in (extra || {})) r[k] = extra[k];
    try {
      var cv = cap.dom || $('canvas'), rc = cv ? cv.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
      var p = v3.clone().project(cam), dist = v3.distanceTo(cam.position);
      r.world = [r2(v3.x), r2(v3.y), r2(v3.z)]; r.distance = r2(dist); r.inFrontOfCamera = p.z < 1;
      r.screen = { x: Math.round(rc.left + (p.x * 0.5 + 0.5) * rc.width), y: Math.round(rc.top + (-p.y * 0.5 + 0.5) * rc.height) };
      r.offScreen = !(p.z < 1 && p.x >= -1 && p.x <= 1 && p.y >= -1 && p.y <= 1);
      r.visible = obj ? chainVisible(obj) : true; if (obj && obj.userData && obj.userData.px) r.spritePx = obj.userData.px;
      if (obj && obj.isSprite && cam.fov) {   /* 精靈：用公式直接算「實際畫在螢幕上的方框」，跟視覺一致（不用 3D 包圍盒，避免被高估） */
        var wsv = obj.getWorldScale ? obj.getWorldScale(new T.Vector3()) : obj.scale, tnf = Math.tan(cam.fov * Math.PI / 360), fx0 = obj.material && obj.material.sizeAttenuation === false;
        var hpx = fx0 ? wsv.y * rc.height / (2 * tnf) : wsv.y * rc.height / (2 * Math.max(0.1, dist) * tnf), wpx = hpx * (wsv.x / Math.max(1e-6, wsv.y));
        r.displaySize = { w: Math.round(wpx), h: Math.round(hpx) }; r.sizeBy = '公式（精靈畫面方框）';
      } else if (obj && T.Box3) {
        var bb = new T.Box3().setFromObject(obj); if (!bb.isEmpty()) {
          var xs = [], ys = [], mn = bb.min, mx = bb.max;
          [mn.x, mx.x].forEach(function (x) { [mn.y, mx.y].forEach(function (y) { [mn.z, mx.z].forEach(function (z) { var q = new T.Vector3(x, y, z).project(cam); xs.push(q.x); ys.push(q.y); }); }); });
          r.displaySize = { w: Math.round((Math.max.apply(0, xs) - Math.min.apply(0, xs)) * 0.5 * rc.width), h: Math.round((Math.max.apply(0, ys) - Math.min.apply(0, ys)) * 0.5 * rc.height) };
        }
      }
      if (r.visible && !r.offScreen && cap.scene && T.Raycaster) {
        var dir = v3.clone().sub(cam.position).normalize(), rcz = new T.Raycaster(cam.position.clone(), dir, 0.1, dist); rcz.camera = cam;
        var hits = rcz.intersectObjects(cap.scene.children, true), occ = null;
        for (var i = 0; i < hits.length; i++) { var h = hits[i], o2 = h.object, mine = false; if (!o2.visible || !chainVisible(o2) || h.distance > dist - 0.4 || o2.isSprite || (o2.material && o2.material.transparent && o2.material.opacity < 0.6)) continue; for (var q2 = o2; q2; q2 = q2.parent) if (q2 === obj) { mine = true; break; } if (mine) continue; occ = o2.userData && (o2.userData.ground ? 'ground' : o2.type) || o2.type; break; }
        r.occluded = !!occ; r.occludedBy = occ;
      } else r.occluded = null;
    } catch (e) { r.error = String(e && e.message || e); }
    return r;
  }
  /* 標記有沒有被別的東西蓋住：(1) 其他精靈（圖示、文字牌）在畫面上的矩形跟這個標記重疊，而且渲染順序不比它低；(2) 這個點上最上層的網頁元素不是 3D 畫布（例如面板、選單蓋住） */
  function spriteRect(sp, rc) {
    var cam = cap.camera, T = window.THREE, w = new T.Vector3(); sp.getWorldPosition(w); var p = w.clone().project(cam); if (!(p.z < 1)) return null;
    var cx = rc.left + (p.x * 0.5 + 0.5) * rc.width, cy = rc.top + (-p.y * 0.5 + 0.5) * rc.height, H = rc.height, tn = Math.tan(cam.fov * Math.PI / 360), sc = sp.scale, fixed = sp.material && sp.material.sizeAttenuation === false, pw, ph;
    if (fixed) { ph = sc.y * H / (2 * tn); pw = sc.x * H / (2 * tn); } else { var d = w.distanceTo(cam.position); ph = sc.y * H / (2 * d * tn); pw = sc.x * H / (2 * d * tn); }
    return { l: cx - pw / 2, r: cx + pw / 2, t: cy - ph / 2, b: cy + ph / 2 };
  }
  function coveredBy(m, r) {
    try {
      var cv = cap.dom || $('canvas'), rc = cv.getBoundingClientRect(), mine = spriteRect(m, rc); if (!mine) return null;
      var hits = []; cap.scene.traverse(function (o) { if (o === m || !o.isSprite || !chainVisible(o) || (o.material && o.material.opacity === 0)) return; if ((o.renderOrder || 0) < (m.renderOrder || 0)) return; var q = spriteRect(o, rc); if (!q) return; var ox = Math.min(mine.r, q.r) - Math.max(mine.l, q.l), oy = Math.min(mine.b, q.b) - Math.max(mine.t, q.t); if (ox > 4 && oy > 4 && ox * oy > 0.25 * (mine.r - mine.l) * (mine.b - mine.t)) hits.push((o.userData.kind || o.userData.fx || 'sprite') + (o.userData.ci != null ? ':customer-' + o.userData.ci : '')); });
      if (hits.length) return '精靈 ' + hits.slice(0, 3).join(',');
      var el = document.elementFromPoint(r.screen.x, r.screen.y); if (el && el !== cv && !el.closest('#__tm_panel__') && el.id !== 'vig' && el.tagName !== 'HTML' && el.tagName !== 'BODY') return '網頁元素 ' + (el.id ? '#' + el.id : el.tagName.toLowerCase());
      if (el && el.closest && el.closest('#__tm_panel__')) return '測試面板';
    } catch (e) { return null; }
    return null;
  }
  var diagCache = null, diagAt = 0;
  function sceneDiag() {
    adoptHandles(); try { if (cap.scene && cap.scene.updateMatrixWorld) cap.scene.updateMatrixWorld(true); if (cap.camera && cap.camera.updateMatrixWorld) cap.camera.updateMatrixWorld(true); } catch (e0) { }   /* 診斷用的是「現在這一幀」的相機與物件矩陣，才會跟畫面上的位置一致 */
    var T = window.THREE, o = { webgl: hasWebGL(), rendererCaptured: !!cap.camera, via: cap.via || null, camera: null, objects: [], markers: [], note: cap.camera ? '' : (!handles() && PAGE !== 'island' && PAGE !== 'lemonade' ? '這個頁面沒有 3D 場景（正常，不是錯誤）' : hasWebGL() ? '⚠ 3D 已開啟但診斷沒有取得相機（請回報）' : '這個瀏覽器沒有 WebGL：只提供 DOM 標記，3D 物件為空') };
    try {
      if (cap.camera && T) {
        var c = cap.camera, d = new T.Vector3(); c.getWorldDirection(d);
        o.camera = { position: [r2(c.position.x), r2(c.position.y), r2(c.position.z)], direction: [r2(d.x), r2(d.y), r2(d.z)], fov: c.fov || null, aspect: c.aspect ? r2(c.aspect) : null };
      }
      if (cap.camera && T) {
        if (PAGE === 'island' && typeof World !== 'undefined' && World.POS) {
          Object.keys(World.POS).forEach(function (k) { var p = World.POS[k]; if (p && p.length >= 2) o.objects.push(evalPoint('anchor:' + k, new T.Vector3(p[0], 4.2, p[1]), { kind: 'building-anchor' }, null)); });
          if (World.diagHandles) { var HI = World.diagHandles(); Object.keys(HI.named).forEach(function (k) { var ob = HI.named[k]; if (ob) { var w = new T.Vector3(); ob.getWorldPosition(w); o.objects.push(evalPoint(k, w, { kind: 'key-object' }, ob)); } });
            HI.clouds.forEach(function (ob, i) { var w = new T.Vector3(); ob.getWorldPosition(w); o.objects.push(evalPoint('cloud:' + i, w, { kind: 'cloud', opacity: ob.userData.o != null ? r2(ob.userData.o) : null }, ob)); });
            HI.rocks.slice(0, 12).forEach(function (ob, i) { var w = new T.Vector3(); ob.getWorldPosition(w); o.objects.push(evalPoint('rock:' + i, w, { kind: 'rock' }, ob)); }); }
        } else if (PAGE === 'lemonade' && typeof Scene3D !== 'undefined' && Scene3D.diagHandles) {
          var H = Scene3D.diagHandles();
          Object.keys(H.named || {}).forEach(function (k) { var ob = H.named[k]; if (ob) { var w = new T.Vector3(); ob.getWorldPosition(w); o.objects.push(evalPoint(k, w, { kind: 'key-object' }, ob)); } });
          o.floatText = { count: (H.fx || []).length, note: '漂浮字／反應圖示（客人反應只換臉，不再生成；每波開始與結算畫面第一幀應為 0；攤位上的現金標籤與衛生臉是固定物件，不算浮字）' }; (H.fx || []).forEach(function (sp, i) { var w = new T.Vector3(); sp.getWorldPosition(w); o.markers.push(evalPoint('fx:' + (sp.userData.fx || 'sprite') + ':' + i, w, { kind: 'floating-icon', customer: sp.userData.ci != null ? sp.userData.ci : null }, sp)); });
          (function () { var fm = o.markers.filter(function (m) { return /^fx:/.test(m.id); }); o.floatText.total = fm.length; o.floatText.count = fm.filter(function (m) { return m.visible && !m.offScreen; }).length; o.floatText.note += '；count＝畫面上看得到的浮字，total＝場景裡所有浮字物件（摘要與清單同源）'; })();
          (H.customers || []).forEach(function (g, i) { var st0 = g.userData.state, liveC = (st0 === 'wait' || st0 === 'arrive'), ci = (g.userData.ci != null ? g.userData.ci : i), cid = liveC ? String(ci) : ci + '·離場(' + st0 + ')', w = new T.Vector3(); g.getWorldPosition(w); var hd = g.userData.hd || { x: w.x, y: w.y + 1.75, z: w.z }, hw = new T.Vector3(hd.x, hd.y, hd.z);
            if (liveC) o.objects.push(evalPoint('head:customer-' + ci, hw, { kind: 'customer-head' }, null)); o.objects.push(evalPoint('customer:' + cid, w, { kind: 'customer', state: st0 || null, inView: g.userData.inView !== false }, g));
            if (!liveC) return;
            ['num', 'dot', 'rl'].forEach(function (key) { var m = g.userData[key], idp = (key === 'num' ? 'number' : key === 'dot' ? 'emotion' : 'ratio') + ':customer-' + ci;
              if (!m) { o.markers.push({ id: idp, kind: 'customer-marker', marker: key, customer: ci, visible: false, present: false, hiddenReason: '這位客人沒有' + (key === 'rl' ? '比率需求（一般局沒有比率客人）' : '這個標記') }); return; }
              var w2 = new T.Vector3(); m.getWorldPosition(w2); var r = evalPoint(idp, w2, { kind: 'customer-marker', marker: key, customer: ci, present: true }, m); r.spritePx = m.userData.px || null; r.spriteW = m.userData.pxW || null;
              r.headDelta = r.screen && o.objects.length ? null : null; if (!r.visible && g.userData.inView === false) r.hiddenReason = '不在畫面內（隊伍還在走進來／靠邊緣）'; else if (!r.visible) r.hiddenReason = '標記被隱藏'; if (r.visible && !r.offScreen) { var cv0 = coveredBy(m, r); if (cv0 === '測試面板') { r.covered = false; r.underTestPanel = true; } else if (cv0) { r.covered = true; r.coveredBy = cv0; } else r.covered = false; } o.markers.push(r); }); });
        }
      }
      if (PAGE === 'island') document.querySelectorAll('.pin[data-k]').forEach(function (e) {
        var rc = e.getBoundingClientRect(), cs = getComputedStyle(e), vis = cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.01 && rc.width > 0;
        o.markers.push({ id: 'pin:' + e.getAttribute('data-k'), kind: 'dom-pin', text: (e.textContent || '').trim().slice(0, 12), visible: vis, screen: { x: Math.round(rc.left + rc.width / 2), y: Math.round(rc.top + rc.height / 2) }, displaySize: { w: Math.round(rc.width), h: Math.round(rc.height) }, offScreen: rc.right < 0 || rc.bottom < 0 || rc.left > innerWidth || rc.top > innerHeight });
      });
    } catch (e) { o.error = String(e && e.message || e); }
    /* 摘要（面板頂部固定顯示）：浮字數、身體被遮數、標記被蓋數、本波人數 */
    try {
      var cov = 0, pnl = 0; (o.markers || []).concat(o.objects || []).forEach(function (m) { if (m.covered) cov++; if (m.underTestPanel) pnl++; });
      var sm = { floatText: o.floatText ? o.floatText.count : null, markerCovered: cov, underTestPanel: pnl, bodyOccluded: null, boardHidden: null, wave: null };
      if (PAGE === 'lemonade' && typeof Scene3D !== 'undefined' && Scene3D.diagHandles && window.THREE) { var oc = bodyOcc(Scene3D.diagHandles()); sm.bodyOccluded = oc.body; sm.boardHidden = oc.board; sm.boardBlockedPoints = oc.boardPoints; sm.bodyOverlap = oc.overlap; sm.bodyUnderPanel = oc.underPanel; sm.panelRect = oc.panelRect; sm.wave = oc.n; sm.bodyList = oc.list; }
      o.summary = sm;
    } catch (e2) { o.summaryError = String(e2 && e2.message || e2); }
    return o;
  }
  /* 身體／價目牌被遮檢查（不靠畫面像素，直接用相機到取樣點的視線，對攤位、前景物件、其他客人的包圍盒做線段相交；客人身體 3 個取樣點中 ≥2 個被擋才算被遮；價目牌取 27 點，任一被客人擋住就算被遮） */
  /* 遲滯：一個項目要連續 2 次診斷都成立才算「被遮」，要連續 2 次都不成立才解除，避免待機晃動讓摘要在 0 和 1 之間跳 */
  var Hy = {}, HyE = 0;
  function hyst(key, raw) { var st = Hy[key] || (Hy[key] = { c: 0, f: false, e: 0 }); st.e = HyE; if (raw) st.c = Math.min(2, st.c + 1); else st.c = Math.max(-2, st.c - 1); if (!st.f && st.c >= 2) st.f = true; if (st.f && st.c <= -2) st.f = false; return st.f; }
  function hystSweep() { Object.keys(Hy).forEach(function (k) { var st = Hy[k]; if (st.e !== HyE) { st.c = Math.max(-2, st.c - 1); if (st.c <= -2 || !st.f) delete Hy[k]; } }); }
  function bodyOcc(H) {
    HyE++;
    var T = window.THREE, cam = H.camera, cp = [cam.position.x, cam.position.y, cam.position.z];
    function seg(a, b, mn, mx) { var t0 = 0, t1 = 1; for (var k = 0; k < 3; k++) { var d = b[k] - a[k]; if (Math.abs(d) < 1e-9) { if (a[k] < mn[k] || a[k] > mx[k]) return false; } else { var u = (mn[k] - a[k]) / d, v = (mx[k] - a[k]) / d; if (u > v) { var x = u; u = v; v = x; } t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t0 > t1) return false; } } return true; }
    var bm = H.named && H.named['price-board'], boxes = [];
    function inBoard(o) { while (o) { if (o === bm) return true; o = o.parent; } return false; }
    function addMesh(root, tag) { if (!root) return; root.traverse(function (o) { if (!o.isMesh || !o.visible || inBoard(o)) return; var v = o.parent, ok = true; while (v) { if (v.visible === false) { ok = false; break; } v = v.parent; } if (!ok) return; var bb = new T.Box3().setFromObject(o), sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z; if (sx > 0.12 && sy > 0.12 && sz > 0.05 && sx < 6) boxes.push({ tag: tag, mn: [bb.min.x, bb.min.y, bb.min.z], mx: [bb.max.x, bb.max.y, bb.max.z] }); }); }
    addMesh(H.named && H.named['stand'], '攤位'); (H.edge || []).forEach(function (o) { if (o.visible) addMesh(o, '前景物件'); });
    var cs = (H.customers || []).filter(function (g) { return g.userData.state === 'wait'; }), cyl = cs.map(function (g) { var tp = (g.userData.top || 1.75) * (g.userData.baseS || 1); return { g: g, mn: [g.position.x - 0.27, 0, g.position.z - 0.27], mx: [g.position.x + 0.27, tp, g.position.z + 0.27] }; });
    var boardHid = 0; if (bm) { var bw = bm.getWorldPosition(new T.Vector3()); for (var ix = -4; ix <= 4; ix++) for (var iy = -1; iy <= 1; iy++) { var p = [bw.x + ix * 0.25, bw.y + iy * 0.18, bw.z + 0.05]; for (var c = 0; c < cyl.length; c++) if (seg(cp, p, cyl[c].mn, cyl[c].mx)) { boardHid++; break; } } }
    var list = [], body = 0; cyl.forEach(function (c) { var hid = 0, src = []; [0.15, 0.5, 0.85].forEach(function (f) { var p = [c.g.position.x, c.mx[1] * f, c.g.position.z], h = null; for (var i = 0; i < boxes.length; i++) if (seg(cp, p, boxes[i].mn, boxes[i].mx)) { h = boxes[i].tag; break; } if (!h) for (var j = 0; j < cyl.length; j++) if (cyl[j] !== c && seg(cp, p, cyl[j].mn, cyl[j].mx)) { h = '其他客人'; break; } if (h) { hid++; src.push(h); } }); if (hyst('b' + c.g.userData.ci, hid >= 2)) { body++; list.push('customer-' + c.g.userData.ci + '被' + (src[0] || '遮蔽物')); } });
    /* 走動中的人與測試面板：用畫面上的矩形（跟眼睛看到的一致），重疊超過 40% 或被面板蓋住超過 20% 都算 */
    var rc0 = (cap.dom || $('canvas')).getBoundingClientRect(), live = (H.customers || []).filter(function (g) { var st = g.userData.state; return (st === 'wait' || st === 'arrive') && chainVisible(g); }), pr = null, pe = document.getElementById('__tm_panel__');
    if (pe && pe.children[1] && pe.children[1].style.display !== 'none') { var pq = pe.getBoundingClientRect(); if (pq.height > 60 && pq.width > 60) pr = pq; }
    var rcs = live.map(function (g) { var tp = (g.userData.top || 1.75) * (g.userData.baseS || 1), a = new T.Vector3(g.position.x, 0, g.position.z).project(cam), b = new T.Vector3(g.position.x, tp, g.position.z).project(cam); if (!(a.z < 1 && b.z < 1)) return null; var ay = rc0.top + (-a.y * 0.5 + 0.5) * rc0.height, by = rc0.top + (-b.y * 0.5 + 0.5) * rc0.height, cx = rc0.left + (a.x * 0.5 + 0.5) * rc0.width, hw = Math.abs(ay - by) * 0.17; if (cx < rc0.left || cx > rc0.right || Math.max(ay, by) < rc0.top || Math.min(ay, by) > rc0.bottom) return null; return { g: g, l: cx - hw, r: cx + hw, t: Math.min(ay, by), b: Math.max(ay, by) }; }), ovl = 0, underP = 0, seen = {};
    for (var i1 = 0; i1 < rcs.length; i1++) { var A = rcs[i1]; if (!A) continue;
      if (pr) { var ox = Math.min(A.r, pr.right) - Math.max(A.l, pr.left), oy = Math.min(A.b, pr.bottom) - Math.max(A.t, pr.top); if (hyst('p' + A.g.userData.ci, ox > 0 && oy > 0 && ox * oy > 0.2 * (A.r - A.l) * (A.b - A.t))) { underP++; list.push('customer-' + A.g.userData.ci + '在測試面板底下'); } }
      for (var i2 = i1 + 1; i2 < rcs.length; i2++) { var B = rcs[i2]; if (!B) continue; var ox2 = Math.min(A.r, B.r) - Math.max(A.l, B.l), oy2 = Math.min(A.b, B.b) - Math.max(A.t, B.t); var kk = A.g.userData.ci + '-' + B.g.userData.ci; if (hyst('o' + kk, ox2 > 0 && oy2 > 0 && ox2 * oy2 > 0.4 * Math.min((A.r - A.l) * (A.b - A.t), (B.r - B.l) * (B.b - B.t)))) { if (!seen[kk]) { seen[kk] = 1; ovl++; list.push('customer-' + A.g.userData.ci + '與' + B.g.userData.ci + '畫面重疊'); } } } }
    hystSweep(); var bdF = hyst('board', boardHid >= 7); return { panelRect: pr ? [Math.round(pr.left), Math.round(pr.top), Math.round(pr.right), Math.round(pr.bottom)] : null, body: body + ovl + underP, board: bdF ? boardHid : 0, boardPoints: boardHid, overlap: ovl, underPanel: underP, n: cs.length, list: list };
  }

  /* ================= 8. 狀態鏡像 ================= */
  var snapN = 0, cur = null, curAt = 0;
  function build() {
    var o = { schemaVersion: SCHEMA, buildVersion: null, testMode: true, seq: ++snapN, updatedAt: new Date().toISOString(),
      page: { path: PATH, gameId: GAMEID, scene: sceneName(), window: { width: innerWidth, height: innerHeight, devicePixelRatio: window.devicePixelRatio || 1 }, webglEnabled: hasWebGL() },
      health: health(), account: account(), progress: achievements(), game: null, sceneDiagnostics: null,
      test: { sandboxedStorage: true, officialStorageWritesBlocked: realWriteBlocked, cloudWritesBlocked: netBlocked.length, cloudBlockLog: netBlocked.slice(-10), seed: curSeed, playtimeOffsetSeconds: offset, simulatedLogin: simLogin, progressEditedByTestCommand: tampered, simulatedSubmissions: { count: (sb.sub || []).length, last: (sb.sub || []).slice(-3) } } };
    try { o.buildVersion = PAGE === 'island' ? { engine: typeof GAME !== 'undefined' ? GAME.VER : null } : PAGE === 'lemonade' ? { engine: window.LemonUI && window.LemonUI.S ? window.LemonUI.S.v : null } : { platform: 'lobby' }; } catch (e) {}
    try { o.game = PAGE === 'island' ? islandGame() : PAGE === 'lemonade' ? lemonGame() : lobbyGame(); } catch (e) { o.gameError = String(e && e.message || e); }
    if (performance.now() - diagAt > 400) { try { diagCache = sceneDiag(); } catch (e) { diagCache = { error: String(e) }; } diagAt = performance.now(); }
    o.sceneDiagnostics = diagCache;
    return deepFreeze(clone(o));
  }
  function refresh() { try { cur = build(); curAt = performance.now(); } catch (e) { /* 鏡像失敗不影響遊戲 */ } }
  Object.defineProperty(window, '__PLAY_LEARN_STATE__', { configurable: false, enumerable: true, get: function () { if (!cur || performance.now() - curAt > 250) refresh(); return cur; }, set: function () { /* 唯讀 */ } });

  /* ================= 9. 測試指令 ================= */
  window.__TEST_SET_PLAYTIME__ = function (minutes) {
    var m = Number(minutes); if (!isFinite(m) || m < 0 || m > 24 * 60) return { ok: false, reason: 'bad_minutes' };
    hookGuard(); if (typeof Guard === 'undefined') { /* 首頁沒有 Guard：直接把「測試沙盒」裡的今日遊玩時間設成這個數字（正式存檔不動），首頁的提醒會讀到 */ var tt = rd(TK) || { days: {} }; tt.days = tt.days || {}; tt.days[today()] = Math.round(m * 60); window.localStorage.setItem(TK, JSON.stringify(tt)); offset = 0; sb.off = 0; try { window.dispatchEvent(new Event('xxcfd-play-changed')); } catch (e) { } } else { offset = Math.round(m * 60) - baseUsed(); sb.off = offset; } persistNow(); curAt = 0; refresh();
    return { ok: true, playedMinutesToday: cur.health.playedMinutesToday, dailyLimitMinutes: cur.health.dailyLimitMinutes, guardStatus: cur.health.guardStatus, note: '只改測試用存檔；正式今日遊玩時間不受影響。鎖定畫面由遊戲的計時器在 1 秒內依原邏輯彈出。' };
  };
  async function ffIsland() {
    if (typeof GAME === 'undefined' || !GAME.state() || $('#title.on')) return { ok: false, reason: 'not_in_game' };
    var v = $('#veil'); if (v && v.classList.contains('on')) return { ok: false, reason: 'sheet_open' };
    if (popup().visible) return { ok: false, reason: 'locked_popup' };
    var b = document.querySelector('#dock [data-a="end"]'); if (!b || b.disabled) return { ok: false, reason: 'end_month_unavailable' };
    var before = islandGame(); b.click(); await sleep(300);
    var c = [].slice.call(document.querySelectorAll('#sheet button')).filter(function (x) { return /結算/.test(x.textContent) && !x.disabled; })[0]; if (c) c.click();
    await sleep(900); curAt = 0; refresh(); var after = islandGame();
    return { ok: true, kind: 'island_month', before: before, after: after, note: '走遊戲原本的「結束這個月」與月結算流程，包含田園谷結算；結果只存在測試用存檔。' };
  }
  async function ffLemon() {
    var U = window.LemonUI; if (!U || !U.S) return { ok: false, reason: 'no_run' };
    if (popup().visible) return { ok: false, reason: 'locked_popup' };
    var before = lemonGame(), d0 = U.S.day, click = function (sel) { var e = $(sel); if (e && !e.disabled) { e.click(); return true; } return false; };
    for (var i = 0; i < 500; i++) {
      var S = U.S; if (!S) break; if (S.ph === 'done' || S.day !== d0) break; var ph = S.ph;
      if (ph === 'c') click('[data-c="0"]');
      else if (ph === 'b') { ['lemon', 'sugar', 'ice'].forEach(function (k) { click('[data-bq="' + k + '"][data-v="1"]'); click('[data-bq="' + k + '"][data-v="1"]'); }); click('#buy'); }
      else if (ph === 'r') { click('[data-m2="on"]'); if (!click('#rec')) return { ok: false, reason: 'recipe_not_ready', phase: ph, before: before }; }
      else if (ph === 'p') click('#pr'); else if (ph === 's') click('#serve');
      else if (ph === 'k') { var c = S.days[S.day] && S.days[S.day].cash; var kv = $('#kv'); if (kv) { kv.value = String(c); click('#kb'); } }
      else if (ph === 'e') click('#next');
      await sleep(60);
    }
    curAt = 0; refresh(); return { ok: true, kind: 'lemonade_day', before: before, after: lemonGame(), note: '走遊戲原本的選天氣→進貨→配方→定價→營業→點錢→結算流程。' };
  }
  window.__TEST_FAST_FORWARD_DAY__ = function () {
    if (PAGE === 'island') return ffIsland(); if (PAGE === 'lemonade') return ffLemon();
    return Promise.resolve({ ok: false, reason: 'not_a_game_page' });
  };

  var LVK = [0, 3, 7, 12, 20, 32, 48, 68, 95, 130, 175];
  /* 設定隔離測試進度：{level, cash, simulateLogin}。只改記憶體中的遊戲狀態（存到測試存檔），不寫正式存檔；用它改過後的成績不會被真的伺服器接受（本來就不送）。 */
  window.__TEST_SET_PROGRESS__ = function (o) {
    o = o || {}; var res = { ok: true, applied: {} };
    if (PAGE === 'island') {
      if (typeof GAME === 'undefined' || !GAME.state() || $('#title.on')) return { ok: false, reason: 'not_in_game' };
      var S = GAME.state();
      if (o.level != null) { var L = Math.max(1, Math.min(LVK.length, Math.floor(+o.level))); S.k = Math.max(S.k, LVK[L - 1]); res.applied.level = GAME.level(); }
      if (o.cash != null && isFinite(+o.cash)) { S.cash = Math.max(0, Math.round(+o.cash * 100) / 100); res.applied.cash = S.cash; }
      tampered = true; if (window.__tmRefresh) window.__tmRefresh();
      var b = document.querySelector('#dock [data-a="bank"]'); if (b) { b.click(); setTimeout(function () { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }, 120); }
    } else if (PAGE === 'lemonade') { return { ok: false, reason: 'lemonade_use_ui' }; }
    if (o.simulateLogin && typeof Cloud !== 'undefined') { simLogin = true; Cloud.loggedIn = function () { return true; }; Cloud.nick = '測試帳號'; res.applied.simulateLogin = true; }
    curAt = 0; setTimeout(function () { refresh(); }, 400); return res;
  };
  window.__TEST_SUBMIT_RUN__ = function () {
    if (typeof Cloud === 'undefined' || typeof GAME === 'undefined' || !GAME.state()) return Promise.resolve({ ok: false, reason: 'not_in_game' });
    stubCloud(); return Cloud.submitRun(GAME.state(), 5).then(function (r) { curAt = 0; refresh(); return r; });
  };
  window.__TEST_CLEAR_SUBMISSIONS__ = function () { var n = (sb.sub || []).length; sb.sub = []; persistNow(); curAt = 0; refresh(); return { ok: true, cleared: n }; };
  window.__TEST_RESET_STATE__ = function () {
    try { oRem.call(window.sessionStorage, SBK); } catch (e) {}
    sb = { d: {}, off: 0, seed: null, sub: [] }; offset = 0; seeded = false; curSeed = null; if (sbSave) clearTimeout(sbSave);
    setTimeout(function () { location.reload(); }, 60);
    return { ok: true, reloading: true, note: '已清掉測試用存檔，頁面即將重新載入並從正式存檔重新複製一份（正式存檔從頭到尾沒被寫入）。' };
  };
  window.__TEST_SET_SEED__ = function (seed) {
    if (seed == null || seed === '' || (typeof seed === 'number' && !isFinite(seed))) return { ok: false, reason: 'bad_seed' };
    var n = applySeed(seed); sb.seed = seed; persistNow(); curAt = 0; refresh();
    return { ok: true, seed: seed, seedUint32: n, note: '玩家操作那一刻的亂數（天氣、顧客、事件、小島開局種子）可重現；畫面動畫另用裝飾流，不影響。' };
  };


  /* 大波次壓力測試：一鍵排 n 位客人（預設 16），不需要主控台；只在測試模式、營業波次可用 */
  window.__TEST_BIG_WAVE__ = function (n) {
    n = Math.max(1, Math.min(16, +n || 16));
    if (PAGE !== 'lemonade' || typeof Scene3D === 'undefined' || !Scene3D._testSpawn) return { ok: false, reason: '只有檸檬水攤的營業畫面可用' };
    var S = window.LemonUI && window.LemonUI.S; if (!S || S.ph !== 's') return { ok: false, reason: '請先進入「營業」波次（開始服務之後、客人出現的畫面）再按' };
    var w = [], k = 0; while (w.length < n && k < 40) { (window.Lemon.genWave(S, S.day, k % 4) || []).forEach(function (c) { if (w.length < n) w.push(c); }); k++; }
    Scene3D._testSpawn(w); return { ok: true, spawned: w.length, note: '16 位會依序入場、站定；按「讓他們離場」看離場。這只是畫面測試，不影響營業結果。' };
  };
  /* 正式存檔指紋：直接讀「真正的」localStorage（不經過測試用的隔離層），測試前後各算一次，兩次一樣就代表正式進度沒被動到。一般模式的分頁用 testmode-guide.md 裡那段短程式算出的結果會和這個一樣。 */
  window.__TEST_OFFICIAL_SNAPSHOT__ = function () {
    var ks = [], s = ''; try { for (var i = 0; i < oLen(); i++) ks.push(oKey.call(realLS, i)); } catch (e) {} ks.sort(); ks.forEach(function (k) { s += k + '=' + oGet.call(realLS, k) + '\n'; });
    var h = 0; for (var j = 0; j < s.length; j++) h = (h * 31 + s.charCodeAt(j)) | 0; return { keys: ks.length, hash: h, bytes: s.length };
  };
  window.__TEST_BIG_WAVE_LEAVE__ = function () { if (PAGE !== 'lemonade' || typeof Scene3D === 'undefined' || !Scene3D._testResolve) return { ok: false }; Scene3D._testResolve(); return { ok: true }; };

  /* ================= 11. 可點擊測試面板（只在 testMode；收合後只留小按鈕） ================= */
  function panel() {
    if (document.getElementById('__tm_panel__')) return;
    var box = document.createElement('div'); box.id = '__tm_panel__';
    box.style.cssText = 'position:fixed;right:4px;top:calc(env(safe-area-inset-top,0px) + 24px);z-index:2147483646;font:12px/1.35 system-ui,sans-serif;color:#222;max-width:min(94vw,330px)';
    var open = false; try { open = oGet.call(window.sessionStorage, '__tm_open__') === '1'; } catch (e) {}
    var tog = document.createElement('button'); tog.type = 'button'; tog.textContent = open ? '✕ 測試面板' : '🧪'; tog.style.cssText = 'display:block;margin-left:auto;padding:3px 8px;border:0;border-radius:12px;background:rgba(214,40,57,.9);color:#fff;font:700 12px system-ui;cursor:pointer';
    var body = document.createElement('div'); body.style.cssText = 'display:' + (open ? 'block' : 'none') + ';margin-top:4px;background:rgba(255,255,255,.96);border:1px solid #c33;border-radius:10px;padding:6px;max-height:min(62vh,520px);overflow:auto;box-shadow:0 4px 18px rgba(0,0,0,.3)';
    var bt = document.createElement('div'); bt.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px';
    var seed = document.createElement('input'); seed.placeholder = '種子'; seed.style.cssText = 'width:64px;font:12px system-ui;padding:2px 4px'; seed.setAttribute('inputmode', 'numeric');
    var out = document.createElement('pre'); out.style.cssText = 'margin:6px 0 0;padding:4px;background:#f3f3f3;white-space:pre-wrap;word-break:break-all;max-height:130px;overflow:auto;font:11px/1.3 ui-monospace,monospace';
    var st = document.createElement('pre'); st.style.cssText = 'margin:6px 0 0;padding:4px;background:#eef6ff;white-space:pre-wrap;word-break:break-all;font:11px/1.3 ui-monospace,monospace';
    var dg = document.createElement('pre'); dg.style.cssText = 'margin:6px 0 0;padding:4px;background:#fff8e6;white-space:pre;overflow-x:auto;max-height:200px;overflow-y:auto;font:10.5px/1.3 ui-monospace,monospace';
    function show(r) { var s; try { s = JSON.stringify(r, null, 1); } catch (e) { s = String(r); } out.textContent = (s || '').slice(0, 1800); }
    function run(fn) { try { var r = fn(); if (r && r.then) r.then(show, function (e) { show({ error: String(e && e.message || e) }); }); else show(r); } catch (e) { show({ error: String(e && e.message || e) }); } setTimeout(upd, 300); }
    function mk(label, fn) { var b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.style.cssText = 'padding:3px 7px;border:1px solid #999;border-radius:8px;background:#fff;font:12px system-ui;cursor:pointer'; b.onclick = function () { run(fn); }; bt.appendChild(b); }
    mk('遊玩 39 分', function () { return window.__TEST_SET_PLAYTIME__(39); }); mk('遊玩 40 分', function () { return window.__TEST_SET_PLAYTIME__(40); });
    mk('快速結算一天', function () { return window.__TEST_FAST_FORWARD_DAY__(); }); mk('重置測試狀態', function () { return window.__TEST_RESET_STATE__(); });
    mk('Lv4＋$800＋模擬登入', function () { return window.__TEST_SET_PROGRESS__({ level: 4, cash: 800, simulateLogin: true }); });
    if (PAGE === 'lemonade') { mk('大波次 16 人', function () { return window.__TEST_BIG_WAVE__(16); }); mk('讓他們離場', function () { return window.__TEST_BIG_WAVE_LEAVE__(); }); }
    mk('正式存檔指紋', function () { return window.__TEST_OFFICIAL_SNAPSHOT__(); }); mk('模擬送出成績', function () { return window.__TEST_SUBMIT_RUN__(); }); mk('清除模擬紀錄', function () { return window.__TEST_CLEAR_SUBMISSIONS__(); });
    var sb2 = document.createElement('span'); sb2.style.cssText = 'display:inline-flex;gap:3px;align-items:center'; sb2.appendChild(seed); var sa = document.createElement('button'); sa.type = 'button'; sa.textContent = '套用種子'; sa.style.cssText = 'padding:3px 7px;border:1px solid #999;border-radius:8px;background:#fff;font:12px system-ui;cursor:pointer'; sa.onclick = function () { var v = seed.value.trim(); run(function () { return window.__TEST_SET_SEED__(/^-?\d+$/.test(v) ? +v : v); }); }; sb2.appendChild(sa); bt.appendChild(sb2);
    var cap = document.createElement('div'); cap.style.cssText = 'font-weight:700;margin-top:6px'; cap.textContent = '最近一次回傳';
    var cap2 = document.createElement('div'); cap2.style.cssText = 'font-weight:700;margin-top:6px'; cap2.textContent = '即時狀態';
    var cap3 = document.createElement('div'); cap3.style.cssText = 'font-weight:700;margin-top:6px'; cap3.textContent = '標記／物件診斷（螢幕座標 x,y・顯示高度 px・狀態）';
    var sum = document.createElement('div'); sum.id = '__tm_summary__'; sum.style.cssText = 'position:sticky;top:-6px;z-index:2;margin:-6px -6px 6px;padding:5px 6px;background:#222;color:#fff;font:700 12px/1.35 ui-monospace,monospace;border-radius:10px 10px 0 0'; sum.textContent = '摘要：（載入中）'; body.appendChild(sum);
    body.appendChild(bt); body.appendChild(cap); body.appendChild(out); body.appendChild(cap2); body.appendChild(st); body.appendChild(cap3); body.appendChild(dg);
    function place() {   /* 收合按鈕永遠固定在「看得到的畫面」右上角（頁面縮放、捲動、視窗被切時也一樣），滑鼠一定點得到 */
      try {
        var vv = window.visualViewport, top = (vv ? vv.offsetTop : 0) + 24, right = 4, visB = vv ? vv.offsetTop + vv.height : innerHeight, dw = document.documentElement.clientWidth || innerWidth;
        if (vv) right = Math.max(4, dw - (vv.offsetLeft + vv.width) + 4);
        top = Math.max(2, Math.min(top, visB - 40)); box.style.top = top + 'px'; box.style.right = right + 'px';
        var r = tog.getBoundingClientRect(); if (r.bottom > visB - 2 || r.top < 0) box.style.top = Math.max(2, (vv ? vv.offsetTop : 0) + 2) + 'px';
      } catch (e) { }
    }
    function upd() { place();
      if (body.style.display === 'none') return; var s = window.__PLAY_LEARN_STATE__; if (!s) return; var g = s.game || {}, h = s.health, L = [];
      L.push('場景 ' + s.page.scene + '｜' + s.page.window.width + '×' + s.page.window.height + '｜' + (PAGE === 'lobby' ? '本頁沒有 3D 場景' : 'WebGL ' + (s.page.webglEnabled ? '開' : '關')));
      L.push('遊玩 ' + h.playedMinutesToday + '/' + h.dailyLimitMinutes + ' 分｜上限觸發 ' + h.timeLimitTriggered + '｜就寢 ' + h.bedtimeLockTriggered + '｜彈窗 ' + (h.lockPopup.visible ? h.lockPopup.kind + (h.lockPopup.parentUnlockScreen ? '（家長解鎖）' : '') : '無'));
      L.push('帳號 ' + s.account.mode + (s.account.nickname ? '：' + s.account.nickname : '') + (s.account.simulated ? '（模擬）' : ''));
      if (PAGE === 'island' && g.month != null) L.push('月 ' + g.month + '｜Lv' + g.level + '｜AP ' + g.actionPoints + '｜現金 ' + g.cash + '｜存款 ' + g.deposit + '｜利率 ' + g.monthlyRate + '｜利息 ' + (g.interest && g.interest.nextMonthInterest) + '｜總資產 ' + g.netWorth + '｜田園谷 ' + (g.farm && g.farm.open ? '已開' : '未開'));
      else if (PAGE === 'lemonade' && g.inRun) L.push('第 ' + g.day + ' 天｜' + g.phase + '｜波 ' + g.wave + '｜' + g.weather + '｜現金 ' + g.cash + '｜價 ' + g.price + '｜杯 ' + g.cupsSoldToday + '｜營業額 ' + g.revenueToday + '｜成本 ' + g.costToday + '｜名氣 ' + g.fame + '｜配方 ' + g.recipeRatio);
      else if (PAGE === 'lobby') L.push('遊戲 ' + (g.games || []).length + ' 款｜今日 ' + (g.todayProgress && g.todayProgress.playedMinutes) + ' 分');
      L.push('測試：種子 ' + s.test.seed + '｜時間偏移 ' + s.test.playtimeOffsetSeconds + 's｜擋雲端寫入 ' + s.test.cloudWritesBlocked + '｜模擬送出 ' + s.test.simulatedSubmissions.count);
      var stT = L.join('\n'); if (st.textContent !== stT) st.textContent = stT;
      var d = s.sceneDiagnostics || {}, D = ['WebGL ' + (d.webgl ? '開' : '關') + '｜取得來源 ' + (d.via || '無') + '｜鏡頭 ' + (d.camera ? JSON.stringify(d.camera.position) + ' 朝 ' + JSON.stringify(d.camera.direction) : (d.note || '（沒有）'))];
      (d.markers || []).concat(d.objects || []).slice(0, 60).forEach(function (m) { D.push((m.id + '          ').slice(0, 22) + ' (' + (m.screen ? m.screen.x + ',' + m.screen.y : '-') + ') ' + (m.spritePx != null ? m.spritePx + 'px' : m.displaySize ? m.displaySize.h + 'px' : '') + ' ' + (m.visible === false ? '隱藏' + (m.hiddenReason ? '(' + m.hiddenReason + ')' : '') + ' ' : (m.visible === true ? '可見 ' : '')) + (m.offScreen ? '螢幕外 ' : '') + (m.covered ? '⚠被蓋住:' + m.coveredBy : (m.underTestPanel ? '（在測試面板底下，不算被蓋住）' : (m.occluded ? '被遮:' + m.occludedBy : '')))); });
      var dT = D.join('\n'); if (dg.textContent !== dT) { var sTop = dg.scrollTop, sLeft = dg.scrollLeft; dg.textContent = dT; dg.scrollTop = sTop; dg.scrollLeft = sLeft; }
      var sy = d.summary; if (sy) sum.textContent = '浮字 ' + (sy.floatText == null ? '-' : sy.floatText) + '｜身體被遮 ' + (sy.bodyOccluded == null ? '-' : sy.bodyOccluded) + '｜標記被蓋 ' + sy.markerCovered + '｜本波 ' + (sy.wave == null ? '-' : sy.wave) + ' 人' + (sy.underTestPanel ? '｜（' + sy.underTestPanel + ' 個在面板底下，不算被蓋）' : '') + (sy.boardHidden ? '｜⚠價目牌被擋 ' + sy.boardHidden + ' 點' : '') + (sy.bodyList && sy.bodyList.length ? '\n' + sy.bodyList.slice(0, 3).join('、') : '');
    }
    tog.onclick = function () { var o = body.style.display === 'none'; body.style.display = o ? 'block' : 'none'; tog.textContent = o ? '✕ 測試面板' : '🧪'; try { oSet.call(window.sessionStorage, '__tm_open__', o ? '1' : '0'); } catch (e) {} upd(); try { window.dispatchEvent(new Event('resize')); } catch (e) { } };
    box.appendChild(tog); box.appendChild(body); (document.body || document.documentElement).appendChild(box); try { if (window.visualViewport) { window.visualViewport.addEventListener('resize', place); window.visualViewport.addEventListener('scroll', place); } window.addEventListener('scroll', place, true); window.addEventListener('resize', place); } catch (e) { } setInterval(upd, 700); upd(); if (open) setTimeout(function () { try { window.dispatchEvent(new Event('resize')); } catch (e) { } }, 400);
  }
  if (document.body) panel(); else document.addEventListener('DOMContentLoaded', panel);

  /* ================= 10. 啟動掛勾 ================= */
  patchThree();
  var tries = 0, tm = setInterval(function () {
    tries++; patchThree();
    var ready = PAGE === 'lobby' || (typeof Guard !== 'undefined' && (PAGE === 'island' ? typeof GAME !== 'undefined' : typeof LemonUI !== 'undefined'));
    if (typeof Guard !== 'undefined') hookGuard(); stubCloud();
    if (ready && (tries > 30 || window.THREE)) { clearInterval(tm); refresh(); }
    if (tries > 200) clearInterval(tm);
  }, 100);
  setInterval(refresh, 500);
  ['click', 'keyup', 'visibilitychange'].forEach(function (ev) { document.addEventListener(ev, function () { setTimeout(refresh, 60); }, true); });
  window.addEventListener('pagehide', persistNow);
  /* 測試模式：所有「回首頁／進遊戲」的站內連結都自動帶 ?testMode=true（鎖定畫面的回首頁也包含在內）；只在測試模式載入，正常網址不會有這段 */
  (function () {
    function fix(a) { try { var h = a && a.getAttribute && a.getAttribute('href'); if (!h || /^(#|mailto:|tel:|javascript:)/i.test(h)) return; var u = new URL(h, location.href); if (u.origin !== location.origin) return; if (!(/\/$/.test(u.pathname) || /\.html$/.test(u.pathname))) return; if (u.searchParams.get('testMode') === 'true') return; u.searchParams.set('testMode', 'true'); a.setAttribute('href', u.pathname + u.search + u.hash); } catch (e) { } }
    function all() { document.querySelectorAll('a[href]').forEach(fix); }
    all(); try { new MutationObserver(all).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) { }
    ['pointerdown', 'click', 'keydown', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, function (e) { var a = e.target && e.target.closest && e.target.closest('a[href]'); if (a) fix(a); }, true); });
  })();
})();
