const noi = s => webkit.messageHandlers.lam.postMessage(s), lam = s => noi('@' + s), nghi = t => new Promise(r => setTimeout(r, t));
addEventListener('error', e => noi('LOI ' + e.message)); addEventListener('unhandledrejection', e => noi('LOI HUA ' + (e.reason && e.reason.message)));
const ok = (n, c, x = '') => noi((c ? 'DAT ' : 'HONG ') + n + ' ' + (typeof x === 'string' ? x : JSON.stringify(x)));
const R = s => (typeof s === 'string' ? document.querySelector(s) : s).getBoundingClientRect();
const cham = async s => { const r = R(s); await lam(`CHAM ${r.left + r.width / 2} ${r.top + r.height / 2}`); await nghi(900); };
const chup = async n => { await nghi(400); await lam('CHUP ' + n); };
const hang = () => { const t = R('.topline'), f = R('#fbar'), o = document.querySelector('.fchip.on'), q = o && R(o); return { nut: t.bottom, hang: f.top, on: q && [q.left, q.right], W: innerWidth, H: innerHeight, sat: getComputedStyle(document.querySelector('.hero')).paddingTop }; };
const thay = () => { const b = R('#fbar').bottom; return Sky.peek().stars.filter(s => s.f === Folders.sel).every(s => s.X > 0 && s.X < innerWidth && s.Y > b && s.Y < innerHeight); };
const hangOk = async n => { const h = hang(); await ok(n, h.hang >= h.nut + 6 && h.on && h.on[0] >= 0 && h.on[1] <= h.W && visualViewport.scale < 1.01, h); };
if (phan === 'gieo') {
  await noi('MAY ' + navigator.userAgent + ' ' + innerWidth + 'x' + innerHeight);
  const u = Uint8Array.from(atob(d), c => c.charCodeAt(0));
  for (const r of library.slice()) await DB.del(r.id); library.length = 0;
  const tl = Folders.ensure('KMDD/Trayladder'), eq = Folders.ensure('KMDD/Equipment'); Folders.ensure('KMDD/Cable'); const ta = Folders.ensure('Tiếng Anh'); let i = 0;
  const add = async (name, f) => { const r = { id: 't' + ++i, name, size: u.length, added: Date.now() - 1e6 + i * 1000, edits: newEdits(), folder: f.id }; await DB.putBlob(r.id, new Blob([u])); await persist(r); library.push(r); };
  for (const n of ['Instrument', 'Fire and Gas', 'Power', 'Lighting', 'Telecom']) await add(n, eq);
  for (let j = 1; j < 10; j++) await add('Tray ' + j, tl); await add('Bài 1', ta);
  Folders.setSel(eq.id); renderLibrary(); await nghi(1500); return;
}
await nghi(500);
const do_ = () => { const c = Sky.peek().clusters.find(c => c.id === Folders.sel), m = id => { const e = document.getElementById(id), r = e.getBoundingClientRect(); return +((e.height / r.height) / (e.width / r.width)).toFixed(2); }; return { lechX: Math.round(c.X - innerWidth / 2), y: Math.round(c.Y), R: Math.round(c.R), meoSao: m('sky'), meoNen: m('snow'), W: innerWidth, H: innerHeight }; };
const kt = async n => { const k = do_(); await ok(ban + ' ' + n, Math.abs(k.lechX) < 3 && k.meoSao === 1 && k.meoNen === 1 && thay(), k); };
await kt('mo'); let lan = 0;
for (const fx of ['meteor', 'comet', 'dust']) {
  if (lan) await cham('.brand .logo'); lan++;
  await lam('KEO 230 640 150 680'); await nghi(400);
  await lam('XOAY N'); await nghi(2200); await kt(fx + ' ngang'); await chup(fx + '-n');
  await lam('XOAY D'); await nghi(2200); await kt(fx + ' doc'); await chup(fx + '-d');
}
openReader(library.find(r => r.name === 'Power')); await nghi(5000); await lam('XOAY N'); await nghi(1800); await cham('#backBtn'); await nghi(1500); await kt('doc file, xoay ngang, ve'); await lam('XOAY D'); await nghi(2000); await kt('xoay doc lai');
