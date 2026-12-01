/* ===== 防沉溺：每日時間上限、就寢時段、休息提醒、家長密碼（資料只存在本機，登入後會同步設定） ===== */
var Guard = (function () {
'use strict';
var PK = 'xxcfd-parent', TK = 'xxcfd-play';
var DEF = { limit: 40, bedStart: 21 * 60, bedEnd: 6 * 60, breakEvery: 20, pin: '', salt: '', extra: { day: '', min: 0 } };
var G = { onEvent: null }, P = null, T = null, cont = 0, lastAct = Date.now(), warned = '', since = 0, locked = '';
function rd(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
function wr(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
G.today = function (d) { d = d || new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); };
G.settings = function () { if (!P) { P = Object.assign({}, DEF, rd(PK) || {}); P.extra = P.extra || { day: '', min: 0 }; } return P; };
G.update = function (patch) { P = Object.assign(G.settings(), patch); wr(PK, P); return P; };
G.exportSettings = function () { var s = G.settings(); return { limit: s.limit, bedStart: s.bedStart, bedEnd: s.bedEnd, breakEvery: s.breakEvery, pin: s.pin, salt: s.salt }; };
G.importSettings = function (o) { if (o && typeof o === 'object' && o.pin) G.update({ limit: o.limit || DEF.limit, bedStart: o.bedStart != null ? o.bedStart : DEF.bedStart, bedEnd: o.bedEnd != null ? o.bedEnd : DEF.bedEnd, breakEvery: o.breakEvery || DEF.breakEvery, pin: o.pin, salt: o.salt }); };
G.hasPin = function () { return !!G.settings().pin; };
async function hash(pin, salt) { var b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + '|' + pin)); return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
G.setPin = async function (pin) { var salt = Math.random().toString(36).slice(2, 10); G.update({ pin: await hash(pin, salt), salt: salt }); };
G.checkPin = async function (pin) { var s = G.settings(); return !!s.pin && (await hash(pin, s.salt)) === s.pin; };

function days() { if (!T) { T = rd(TK) || { days: {} }; T.days = T.days || {}; } return T.days; }
function save() { var d = days(), keys = Object.keys(d).sort(); while (keys.length > 14) delete d[keys.shift()]; wr(TK, T); }
G.usedSec = function () { return days()[G.today()] || 0; };
G.mergeUsed = function (sec) { var d = days(), t = G.today(); if (sec > (d[t] || 0)) { d[t] = sec; save(); } };
G.limitSec = function () { var s = G.settings(), ex = s.extra && s.extra.day === G.today() ? s.extra.min : 0; return (s.limit + ex) * 60; };
G.remainingSec = function () { return Math.max(0, G.limitSec() - G.usedSec()); };
G.extend = function (min) { var s = G.settings(), t = G.today(); G.update({ extra: { day: t, min: (s.extra && s.extra.day === t ? s.extra.min : 0) + min } }); locked = ''; warned = ''; };
G.inBed = function (d) {
  d = d || new Date(); var s = G.settings(), m = d.getHours() * 60 + d.getMinutes();
  return s.bedStart > s.bedEnd ? (m >= s.bedStart || m < s.bedEnd) : (m >= s.bedStart && m < s.bedEnd);
};
G.bedOverride = 0;
G.status = function () {
  if (G.inBed() && Date.now() > G.bedOverride) return 'bed';
  if (G.remainingSec() <= 0) return 'limit';
  return '';
};
G.week = function () { var out = [], d = days(); for (var i = 6; i >= 0; i--) { var dt = new Date(); dt.setDate(dt.getDate() - i); var k = G.today(dt); out.push({ day: k, label: ('0' + (dt.getMonth() + 1)).slice(-2) + '/' + ('0' + dt.getDate()).slice(-2), sec: d[k] || 0 }); } return out; };
G.touch = function () { lastAct = Date.now(); };
['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) { document.addEventListener(ev, G.touch, { passive: true }); });

G.running = false;
G.start = function () {
  if (G.running) return; G.running = true; since = Date.now();
  setInterval(function () {
    var now = Date.now(), visible = !document.hidden, active = visible && now - lastAct < 60000 && G.paused !== true;
    if (!G.active || !G.active()) return;
    if (active) {
      var d = days(), t = G.today(); d[t] = (d[t] || 0) + 1; cont++;
      if (d[t] % 10 === 0) save();
    }
    var st = G.status();
    if (st && st !== locked) { locked = st; save(); G.onEvent && G.onEvent(st); return; }
    if (!st) locked = '';
    var rem = G.remainingSec();
    if (active && rem > 0 && rem <= 300 && warned !== G.today()) { warned = G.today(); G.onEvent && G.onEvent('warn'); }
    if (active && cont >= G.settings().breakEvery * 60) { cont = 0; G.onEvent && G.onEvent('break'); }
    if (active && d0() % 60 === 0) G.onEvent && G.onEvent('minute');
  }, 1000);
  function d0() { return days()[G.today()] || 0; }
};
G.resetCont = function () { cont = 0; };
G.active = function () { return true; };
return G;
})();
