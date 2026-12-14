/* ===== 角色性別（玩學島共用）：第一次進任何遊戲選一次，存在 xxcfd-gender，之後可改 ===== */
var XXGender = (function () {
'use strict';
var K = 'xxcfd-gender', G = {};
var NAMES = { boy: '男孩', girl: '女孩', any: '不指定' };
G.NAMES = NAMES;
G.get = function () { try { var v = localStorage.getItem(K); return (v === 'boy' || v === 'girl' || v === 'any') ? v : null; } catch (e) { return null; } };
G.set = function (v) { if (v !== 'boy' && v !== 'girl' && v !== 'any') return; try { localStorage.setItem(K, v); } catch (e) {} };
G.open = function (cb, opt) {
  opt = opt || {}; var old = document.getElementById('xx-gender'); if (old) old.remove();
  var cur = G.get(), box = document.createElement('div'); box.id = 'xx-gender';
  box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(18,52,59,.55);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif';
  var card = document.createElement('div');
  card.style.cssText = 'background:#fffaf0;color:#2d2a1f;border-radius:22px;padding:22px 18px 18px;max-width:420px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.35);text-align:center';
  card.innerHTML = '<div style="font-size:22px;font-weight:800;margin-bottom:6px">你是男孩還是女孩？</div><div style="font-size:14px;line-height:1.6;color:#6b6450;margin-bottom:14px">選一個當你的小店長。髮型和衣服之後都可以自己換，這裡也可以隨時再改。</div>';
  var row = document.createElement('div'); row.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;justify-content:center';
  [['boy', '👦', '男孩'], ['girl', '👧', '女孩'], ['any', '🧒', '不指定']].forEach(function (o) {
    var b = document.createElement('button'); b.type = 'button';
    b.style.cssText = 'flex:1 1 90px;min-height:96px;border-radius:18px;border:3px solid ' + (cur === o[0] ? '#f2b705' : '#e6dcb8') + ';background:' + (cur === o[0] ? '#fff4c7' : '#fff') + ';font:inherit;font-size:17px;font-weight:700;color:#2d2a1f;cursor:pointer;padding:8px';
    b.innerHTML = '<div style="font-size:40px;line-height:1.1">' + o[1] + '</div>' + o[2];
    b.onclick = function () { G.set(o[0]); box.remove(); if (cb) cb(o[0]); };
    row.appendChild(b);
  });
  card.appendChild(row);
  if (!opt.first) { var c = document.createElement('button'); c.type = 'button'; c.textContent = '先不改'; c.style.cssText = 'margin-top:14px;border:0;background:none;font:inherit;font-size:14px;color:#6b6450;text-decoration:underline;cursor:pointer;min-height:36px'; c.onclick = function () { box.remove(); }; card.appendChild(c); }
  box.appendChild(card); document.body.appendChild(box);
};
G.ensure = function (cb) { var g = G.get(); if (g) { if (cb) cb(g); return; } G.open(cb, { first: true }); };
return G;
})();
