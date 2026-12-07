/* ===== 雲端模組：暱稱加密碼登入、存檔、排行榜（沒設定時自動停用，遊戲照常以訪客玩） ===== */
var Cloud = (function () {
'use strict';
var cfg = window.GAME_CONFIG || {}, GID = window.GAME_ID || 'money-island', sb = null, C = { user: null, nick: null, settings: null };
var NICK = {"adj": ["勇敢的", "聰明的", "快樂的", "認真的", "溫柔的", "好奇的", "冷靜的", "勤勞的", "機靈的", "善良的", "大方的", "細心的"], "animal": ["小松鼠", "貓頭鷹", "小獅子", "小企鵝", "小海豚", "小狐狸", "小熊貓", "小兔子", "小海龜", "小鯨魚", "小刺蝟", "小水獺"]};
C.NICK = NICK; C.gameId = GID;
C.enabled = function () { return !!(cfg.url && cfg.key && window.supabase && window.supabase.createClient); };
C.loggedIn = function () { return !!(C.user && C.nick); };
C.nickOf = function (a, b, n) { return NICK.adj[a - 1] + NICK.animal[b - 1] + ('00' + n).slice(-3); };
function fail(e, fallback) {
  var m = (e && e.message || '') + '';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return { ok: false, code: 'network', msg: '網路好像不太穩，等一下再試試看。' };
  return { ok: false, code: 'error', msg: fallback || '發生一點小問題，請再試一次。', raw: m };
}
async function emailFor(nick) {
  var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('moneyisland|' + nick));
  var hex = Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  return 'n' + hex.slice(0, 40) + '@players.moneyisland.app';
}
function pwd(pin) { return 'mi-' + pin; }
C.init = async function () {
  if (!C.enabled()) return false;
  try {
    sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true } });
    var r = await sb.auth.getSession();
    if (r.data && r.data.session) { C.user = r.data.session.user; await C.loadProfile(); }
  } catch (e) { return false; }
  return true;
};
C.loadProfile = async function () {
  try {
    var r = await sb.from('profiles').select('nickname,settings').eq('user_id', C.user.id).maybeSingle();
    if (r.data) { C.nick = r.data.nickname; C.settings = r.data.settings || {}; } else { C.nick = null; }
  } catch (e) {}
};
C.signUp = async function (a, b, n, pin) {
  try {
    var nick = C.nickOf(a, b, n), r = await sb.auth.signUp({ email: await emailFor(nick), password: pwd(pin) });
    if (r.error) return /registered|exists|already/i.test(r.error.message) ? { ok: false, code: 'taken', msg: '這個暱稱已經有人用了，換一個數字試試看！' } : fail(r.error);
    if (!r.data.session) return { ok: false, code: 'confirm', msg: '雲端設定還沒完成（需要關閉 Confirm email），請通知家長。' };
    C.user = r.data.user;
    var p = await sb.rpc('create_profile', { adj: a, animal: b, num: n });
    if (p.error) { try { await sb.auth.signOut(); } catch (x) {} C.user = null; return fail(p.error, '建立暱稱失敗，請再試一次。'); }
    C.nick = p.data; C.settings = {};
    return { ok: true, nick: C.nick };
  } catch (e) { return fail(e); }
};
C.signIn = async function (a, b, n, pin) {
  try {
    var nick = C.nickOf(a, b, n), r = await sb.auth.signInWithPassword({ email: await emailFor(nick), password: pwd(pin) });
    if (r.error) return /invalid|credentials/i.test(r.error.message) ? { ok: false, code: 'bad', msg: '暱稱或密碼不對，再檢查一次。' } : fail(r.error);
    C.user = r.data.user; await C.loadProfile();
    if (!C.nick) return { ok: false, code: 'noprofile', msg: '這個帳號還沒完成建立，請重新建立。' };
    return { ok: true, nick: C.nick };
  } catch (e) { return fail(e); }
};
C.signOut = async function () { try { await sb.auth.signOut(); } catch (e) {} C.user = null; C.nick = null; C.settings = null; };
C.pushSave = async function (state) {
  if (!C.loggedIn()) return false;
  try { var r = await sb.from('saves').upsert({ user_id: C.user.id, game_id: GID, data: state, updated_at: new Date().toISOString() }, { onConflict: 'user_id,game_id' }); return !r.error; } catch (e) { return false; }
};
C.pullSave = async function () {
  if (!C.loggedIn()) return null;
  try { var r = await sb.from('saves').select('data,updated_at').eq('user_id', C.user.id).eq('game_id', GID).maybeSingle(); return r.data || null; } catch (e) { return null; }
};
C.submitRun = async function (S, ch) {
  if (!C.loggedIn()) return { ok: false, code: 'guest' };
  try {
    var r = await sb.functions.invoke(GID === 'money-island' ? 'submit-run' : 'submit-' + GID, { body: { ver: S.ver, seed: S.seed, hat: S.hat, log: S.log, chapter: ch || 1 } });
    if (r.error) {
      var ctx = r.error.context && r.error.context.json ? await r.error.context.json().catch(function () { return null; }) : null;
      if (ctx && ctx.error) return { ok: false, code: ctx.error, why: ctx.why };
      return fail(r.error);
    }
    return r.data && r.data.ok ? { ok: true, rank: r.data.rank, stars: r.data.stars, net: r.data.net, grade: r.data.grade } : { ok: false, code: 'bad_response' };
  } catch (e) { return fail(e); }
};
C.lemonSeed = async function (tier) {
  if (!C.loggedIn()) return { ok: false, code: 'guest' };
  try {
    var r = await sb.functions.invoke('submit-lemonade', { body: { action: 'seed', tier: tier } });
    if (r.error || !r.data || !r.data.seed) return fail(r.error, '跟伺服器要題目失敗，請再試一次。');
    return { ok: true, seed: String(r.data.seed), token: r.data.token, tier: r.data.tier, exp: r.data.exp, ver: r.data.ver };
  } catch (e) { return fail(e); }
};
C.lemonSubmit = async function (game, log) {
  if (!C.loggedIn()) return { ok: false, code: 'guest' };
  try {
    var r = await sb.functions.invoke('submit-lemonade', { body: { action: 'submit', tier: game.tier, seed: game.seed, token: game.token, ver: game.ver, log: log } });
    if (r.error) {
      var ctx = r.error.context && r.error.context.json ? await r.error.context.json().catch(function () { return null; }) : null;
      if (ctx && ctx.error) return { ok: false, code: ctx.error, msg: ctx.msg, why: ctx.why };
      return fail(r.error);
    }
    return r.data && r.data.ok ? { ok: true, rank: r.data.rank, stars: r.data.stars, net: r.data.net } : { ok: false, code: 'bad_response' };
  } catch (e) { return fail(e); }
};
C.board = async function (kind, ver, ch) {
  if (!sb) return { ok: false, rows: [] };
  try {
    var q = sb.from('leaderboard').select('nickname,stars,net,grade,created_at').eq('game_id', GID).eq('chapter', ch || 1).eq('ver', ver);
    q = kind === 'net' ? q.order('net', { ascending: false }).order('stars', { ascending: false }) : q.order('stars', { ascending: false }).order('net', { ascending: false });
    var r = await q.limit(20); return r.error ? { ok: false, rows: [] } : { ok: true, rows: r.data || [] };
  } catch (e) { return { ok: false, rows: [] }; }
};
C.saveSettings = async function (obj) {
  C.settings = obj; if (!C.loggedIn()) return false;
  try { var r = await sb.from('profiles').update({ settings: obj }).eq('user_id', C.user.id); return !r.error; } catch (e) { return false; }
};
C.pushPlay = async function (day, seconds) {
  if (!C.loggedIn()) return;
  try { await sb.from('playtime').upsert({ user_id: C.user.id, day: day, seconds: Math.round(seconds) }); } catch (e) {}
};
C.pullPlay = async function (day) {
  if (!C.loggedIn()) return 0;
  try { var r = await sb.from('playtime').select('seconds').eq('user_id', C.user.id).eq('day', day).maybeSingle(); return r.data ? r.data.seconds : 0; } catch (e) { return 0; }
};
return C;
})();
