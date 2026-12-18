/* ===== 玩學島：自動化測試專用接口 =====
   只有網址帶 ?testMode=true 時才會被載入（各頁面的開頭有一小段開關程式，沒帶就完全不載入這個檔案）。
   - window.__PLAY_LEARN_STATE__：唯讀鏡像（複製出來的資料，改它不會影響遊戲）
   - window.__TEST_SET_PLAYTIME__(minutes)：讓「今日已玩分鐘數」變成指定值（不改遊戲本身的存檔）
   - window.__TEST_FAST_FORWARD_DAY__()：快速結算一天（檸檬水攤）或一個月（小小財富島），走遊戲本來的按鈕流程
   測試模式下預設不會把任何東西送到雲端（排行榜、存檔、遊玩時間），避免污染真實資料；若真的要測雲端，網址再加 &testCloud=true。 */
(function () {
  'use strict';
  if (window.__PLAY_LEARN_TESTMODE__) return;
  var Q = location.search || '';
  if (!/[?&]testMode=true(?:&|#|$)/.test(Q)) return;
  window.__PLAY_LEARN_TESTMODE__ = true;
  var ALLOW_CLOUD = /[?&]testCloud=true(?:&|#|$)/.test(Q);
  try { document.documentElement.setAttribute('data-test-mode', '1'); } catch (e) {}

  var PATH = location.pathname, PAGE = /\/lemonade\//.test(PATH) ? 'lemonade' : /\/money-island\//.test(PATH) ? 'island' : 'lobby';
  var OFFK = 'xxcfd-test-playoffset', TK = 'xxcfd-play', PK = 'xxcfd-parent';
  var WX = ['下雨', '涼爽', '多雲', '晴天', '炎熱'], ING = { lemon: '檸檬', orange: '柳橙', berry: '莓果', mint: '薄荷', sugar: '糖', honey: '蜂蜜', water: '水', ice: '冰塊', soda: '氣泡水', passion: '百香果', peach: '水蜜桃' };
  var $ = function (s) { return document.querySelector(s); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function rd(store, k) { try { return JSON.parse(store.getItem(k)); } catch (e) { return null; } }
  function clone(o) { try { return JSON.parse(JSON.stringify(o)); } catch (e) { return null; } }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach(function (k) { deepFreeze(o[k]); }); } return o; }
  function r2(x) { return Math.round(x * 100) / 100; }

  /* ---- 遊玩時間：覆寫 Guard.usedSec（只在測試模式），其餘邏輯照原本的計時、上限、鎖定流程跑 ---- */
  var realUsed = function () { var t = rd(localStorage, TK); return (t && t.days && t.days[today()]) || 0; };
  var offset = (function () { var o = rd(sessionStorage, OFFK); return o && o.day === today() ? +o.sec || 0 : 0; })();
  function hookGuard() {
    if (typeof Guard === 'undefined' || Guard.__testHooked) return;
    var orig = Guard.usedSec; Guard.__testHooked = true;
    realUsed = function () { return orig.call(Guard); };
    Guard.usedSec = function () { return Math.max(0, orig.call(Guard) + offset); };
  }
  function parentSettings() { var s = rd(localStorage, PK) || {}; return { limit: s.limit || 40, bedStart: s.bedStart != null ? s.bedStart : 1260, bedEnd: s.bedEnd != null ? s.bedEnd : 360, breakEvery: s.breakEvery || 20, hasPin: !!s.pin, extraMin: s.extra && s.extra.day === today() ? s.extra.min : 0 }; }
  function inBed(s) { var d = new Date(), m = d.getHours() * 60 + d.getMinutes(); return s.bedStart > s.bedEnd ? (m >= s.bedStart || m < s.bedEnd) : (m >= s.bedStart && m < s.bedEnd); }
  function popup() {
    var g = $('#gov'), shown = g && !g.hidden && (g.className === 'on' || g.className.indexOf('on') >= 0 || !g.hasAttribute('hidden')) && g.innerHTML.length > 0 && getComputedStyle(g).display !== 'none';
    if (!shown) return { visible: false, kind: '', pinPrompt: false };
    var t = g.innerText || '', kind = /睡覺|該睡/.test(t) ? 'bed' : /營業時間結束|今天玩夠了|打烊/.test(t) ? 'limit' : /休息一下/.test(t) ? 'break' : 'other';
    return { visible: true, kind: kind, pinPrompt: !!g.querySelector('#gpin') };
  }
  function health() {
    var s = parentSettings(), used = (typeof Guard !== 'undefined' ? Guard.usedSec() : Math.max(0, realUsed() + offset)), lim = (s.limit + s.extraMin) * 60, bed = inBed(s) && !(typeof Guard !== 'undefined' && Date.now() <= Guard.bedOverride);
    var st = typeof Guard !== 'undefined' ? Guard.status() : (bed ? 'bed' : used >= lim ? 'limit' : ''), p = popup();
    return { usedSeconds: used, usedMinutes: r2(used / 60), limitMinutes: s.limit + s.extraMin, remainingSeconds: Math.max(0, lim - used), status: st, limitReached: used >= lim, bedtimeLocked: !!bed, lockPopupVisible: p.visible && (p.kind === 'bed' || p.kind === 'limit'), popupKind: p.kind, parentPinPrompt: p.pinPrompt, settings: { dailyLimitMin: s.limit, extraTodayMin: s.extraMin, bedStartMin: s.bedStart, bedEndMin: s.bedEnd, breakEveryMin: s.breakEvery, parentPinSet: s.hasPin }, testOffsetSeconds: offset };
  }
  function account() {
    var li = typeof Cloud !== 'undefined' && Cloud.loggedIn && Cloud.loggedIn();
    return { status: li ? 'nickname' : 'guest', nickname: li ? String(Cloud.nick) : null, cloudEnabled: typeof Cloud !== 'undefined' && Cloud.enabled ? !!Cloud.enabled() : false };
  }

  /* ---- 遊戲核心數值（只讀、複製） ---- */
  function islandGame() {
    if (typeof GAME === 'undefined') return null; var S = GAME.state(); if (!S) return null;
    var last = (S.led && S.led.length) ? S.led[S.led.length - 1] : null, rate = S.mods && S.mods.rate != null ? S.mods.rate : 0.003;
    return { inGame: !document.querySelector('#title.on'), month: S.m + 1, season: GAME.seasonIdx ? GAME.seasonIdx(S.m) : null, level: GAME.level(), actionPoints: S.ap, cash: r2(S.cash), principal: r2(S.bank), monthlyRate: rate, nextMonthInterest: r2(S.bank * rate), lastSettledInterest: last ? last.int : null, lastSettledBase: last ? last.bank0 : null, totalInterest: r2((S.st && S.st.interest) || 0), loan: r2(S.loan || 0), reserveFund: r2(S.cash + S.bank), reserveFundNote: '預備金＝現金＋存款（遊戲裡「錢包快空了」提醒也用這個算法）', netWorth: Math.round(GAME.netWorth()), shops: Object.keys(S.shops || {}).filter(function (k) { return S.shops[k].lv; }).map(function (k) { return { id: k, lv: S.shops[k].lv }; }), farm: S.farm ? { lv: S.farm.lv, stock: clone(S.farm.stock) } : null, over: !!S.over };
  }
  function lemonGame() {
    if (typeof LemonUI === 'undefined' || !LemonUI.S) return { inRun: false, meta: LemonUI && LemonUI.meta ? clone(LemonUI.meta) : null };
    var S = LemonUI.S, rec = S.rec || {}, keys = Object.keys(rec).filter(function (k) { return rec[k] > 0; }), wx = S.wx ? S.wx[Math.min(S.day, S.wx.length - 1)] : null, dayLast = S.days && S.days.length ? S.days[S.days.length - 1] : null;
    return { inRun: true, ranked: !!S.tier, day: S.day + 1, phase: S.ph, wave: S.w, weatherIndex: wx, weather: wx != null ? WX[wx] : null, stock: clone(S.stock), stockNamed: Object.keys(S.stock || {}).filter(function (k) { return S.stock[k] > 0; }).map(function (k) { return ING[k] + ' ' + S.stock[k]; }), recipe: clone(S.rec), ratio: keys.length ? keys.map(function (k) { return rec[k]; }).join(':') : null, ratioNames: keys.map(function (k) { return ING[k] || k; }), price: S.price, cash: S.cash, reputation: S.rep, hygiene: S.hyg, todayLedger: clone(S.led), todaySold: S.dayst ? S.dayst.sold : 0, revenueToday: S.led ? S.led.rev : 0, totalRevenue: S.st ? S.st.rev : 0, lastDay: clone(dayLast), meta: clone(LemonUI.meta) };
  }
  function achievements() {
    if (PAGE === 'island' && typeof GAME !== 'undefined' && GAME.state()) { var S = GAME.state(); return { badges: Object.keys(S.badges || {}), month: S.m + 1 }; }
    if (PAGE === 'lemonade' && typeof LemonUI !== 'undefined' && LemonUI.meta) { var m = LemonUI.meta; return { fame: m.fame, shopLevel: m.shop, upgrades: Object.keys(m.up || {}).filter(function (k) { return m.up[k]; }), runs: m.runs, days: m.days, bestProfit: m.best }; }
    return { local: { island: !!localStorage.getItem('xxcfd-save-v1'), lemonade: !!localStorage.getItem('xxcfd-lemon-meta') } };
  }
  var snapN = 0;
  function build() {
    var o = { schema: 1, testMode: true, page: PAGE, path: PATH, updatedAt: new Date().toISOString(), seq: ++snapN, cloudWritesBlocked: !ALLOW_CLOUD, health: health(), account: account(), progress: achievements(), game: null };
    try { o.game = PAGE === 'island' ? islandGame() : PAGE === 'lemonade' ? lemonGame() : null; } catch (e) { o.gameError = String(e && e.message || e); }
    return deepFreeze(clone(o));
  }
  var cur = null;
  function refresh() { try { cur = build(); } catch (e) { /* 鏡像失敗不影響遊戲 */ } }
  Object.defineProperty(window, '__PLAY_LEARN_STATE__', { configurable: false, enumerable: true, get: function () { if (!cur) refresh(); return cur; }, set: function () { /* 唯讀 */ } });

  /* ---- 測試捷徑 ---- */
  window.__TEST_SET_PLAYTIME__ = function (minutes) {
    var m = Number(minutes); if (!isFinite(m) || m < 0 || m > 24 * 60) return { ok: false, reason: 'bad_minutes' };
    hookGuard(); offset = Math.round(m * 60) - realUsed();
    try { sessionStorage.setItem(OFFK, JSON.stringify({ day: today(), sec: offset })); } catch (e) {}
    refresh(); return { ok: true, usedMinutes: cur.health.usedMinutes, limitMinutes: cur.health.limitMinutes, status: cur.health.status };
  };
  async function ffIsland() {
    if (typeof GAME === 'undefined' || !GAME.state() || $('#title.on')) return { ok: false, reason: 'not_in_game' };
    var veil = $('#veil'); if (veil && veil.classList.contains('on')) return { ok: false, reason: 'sheet_open' };
    var g = $('#gov'); if (g && g.className.indexOf('on') >= 0) return { ok: false, reason: 'locked_popup' };
    var b = document.querySelector('#dock [data-a="end"]'); if (!b || b.disabled) return { ok: false, reason: 'end_month_unavailable' };
    var before = islandGame(); b.click(); await sleep(300);
    var c = [].slice.call(document.querySelectorAll('#sheet button')).filter(function (x) { return /結算/.test(x.textContent) && !x.disabled; })[0]; if (c) c.click();
    await sleep(900); refresh();
    var after = islandGame(); return { ok: true, kind: 'island_month', before: before && { cash: before.cash, principal: before.principal, netWorth: before.netWorth, month: before.month }, after: after && { cash: after.cash, principal: after.principal, netWorth: after.netWorth, month: after.month, lastSettledInterest: after.lastSettledInterest, lastSettledBase: after.lastSettledBase }, note: '結算窗仍開著，請用「下個月」按鈕繼續；事件或劇情彈窗要自己處理。' };
  }
  async function ffLemon() {
    var U = window.LemonUI; if (!U || !U.S) return { ok: false, reason: 'no_run' };
    var g = $('#gov'); if (g && !g.hidden) return { ok: false, reason: 'locked_popup' };
    var d0 = U.S.day, click = function (sel) { var e = $(sel); if (e && !e.disabled) { e.click(); return true; } return false; };
    for (var i = 0; i < 500; i++) {
      var S = U.S; if (!S) break; if (S.ph === 'done' || S.day !== d0) break;
      var ph = S.ph;
      if (ph === 'c') click('[data-c="0"]');
      else if (ph === 'b') { ['lemon', 'sugar', 'ice'].forEach(function (k) { click('[data-bq="' + k + '"][data-v="1"]'); click('[data-bq="' + k + '"][data-v="1"]'); }); click('#buy'); }
      else if (ph === 'r') { click('[data-m2="on"]'); if (!click('#rec')) return { ok: false, reason: 'recipe_not_ready', phase: ph }; }
      else if (ph === 'p') click('#pr');
      else if (ph === 's') click('#serve');
      else if (ph === 'k') { var c = S.days[S.day] && S.days[S.day].cash; var kv = $('#kv'); if (kv) { kv.value = String(c); click('#kb'); } }
      else if (ph === 'e') click('#next');
      await sleep(60);
    }
    refresh(); var S2 = U.S; return { ok: true, kind: 'lemonade_day', reachedDay: S2 ? S2.day + 1 : null, phase: S2 ? S2.ph : null, finished: !S2 || S2.ph === 'done', cash: S2 ? S2.cash : null, lastDay: S2 && S2.days && S2.days.length ? clone(S2.days[S2.days.length - 1]) : null, note: '自動用預設配方（檸檬／糖／冰）與預設定價跑完一天。' };
  }
  window.__TEST_FAST_FORWARD_DAY__ = function () {
    if (PAGE === 'island') return ffIsland(); if (PAGE === 'lemonade') return ffLemon();
    return Promise.resolve({ ok: false, reason: 'not_a_game_page' });
  };

  /* ---- 啟動：等遊戲載入完（最多 10 秒），再掛勾 ---- */
  function blockCloud() {
    if (ALLOW_CLOUD || typeof Cloud === 'undefined' || Cloud.__testBlocked) return; Cloud.__testBlocked = true;
    ['submitRun', 'lemonSubmit', 'pushSave', 'pushPlay', 'saveSettings'].forEach(function (k) { if (typeof Cloud[k] === 'function') Cloud[k] = function () { return Promise.resolve({ ok: false, code: 'test_mode', why: '測試模式不會寫到雲端' }); }; });
  }
  var tries = 0, t0 = setInterval(function () {
    tries++; var ready = PAGE === 'lobby' || (typeof Guard !== 'undefined' && (PAGE === 'island' ? typeof GAME !== 'undefined' : typeof LemonUI !== 'undefined'));
    if (ready || tries > 100) { clearInterval(t0); if (typeof Guard !== 'undefined') hookGuard(); blockCloud(); refresh(); }
  }, 100);
  setInterval(refresh, 500);
  ['click', 'keyup', 'visibilitychange'].forEach(function (ev) { document.addEventListener(ev, function () { setTimeout(refresh, 60); }, true); });
})();
