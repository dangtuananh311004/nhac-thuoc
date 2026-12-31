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
await hangOk('mo app (' + ban + ')');
if (phan === 'mo') { await chup('mo'); return; }
await ok('chom sao trong khung', thay());
await lam('XOAY N'); await nghi(1800); await hangOk('xoay ngang'); await ok('chom sao khi ngang', thay()); await chup('ngang');
await lam('XOAY D'); await nghi(1800); await hangOk('xoay doc'); await ok('chom sao khi doc', thay());
await lam('NEN'); await nghi(1500); await hangOk('ra nen roi vao lai'); await chup('vaolai');
await cham('#searchBtn'); await nghi(3000); await ok('ban phim o tim', document.activeElement.id === 'q'); await lam('GO power'); await nghi(900); await ok('tim thu vien', document.querySelector('#q').value.toLowerCase() === 'power' && R('#searchBox').top >= R('.topline').bottom + 6, { q: document.querySelector('#q').value, vv: [visualViewport.height, visualViewport.offsetTop, scrollY] }); await chup('tim');
document.querySelector('#q').value = ''; setSearch(false); document.querySelector('#q').blur(); renderLibrary(); await nghi(1200); await hangOk('dong o tim');
await ok('trang khong bi truot', scrollY === 0 && visualViewport.offsetTop === 0 && R('#home').top === 0);
await cham('.fchip.on .dots'); await ok('menu thu muc', modal.classList.contains('show')); await chup('menu'); await cham('.xbtn'); await ok('dong menu', !modal.classList.contains('show'));
for (let i = 0; i < 22; i++) Folders.ensure('Khu ' + i); renderLibrary(); Folders.pick(library[0]); await nghi(900);
{ const p = R('#panel'), x = 215, y = p.bottom; await lam(`KEO ${x} ${y - 120} ${x} ${y - 520}`); await nghi(1200); const b = document.querySelector('.sbody'); await ok('danh sach dai cuon duoc', modal.classList.contains('show') && b.scrollTop > 100 && R('.xbtn').top > 50, { sc: b.scrollTop, x: R('.xbtn').top }); await chup('dsdai'); }
await cham('.xbtn');
Sky.selectIn(library.find(r => r.name === 'Tray 1').folder); await nghi(900); await cham(document.querySelectorAll('.card .thumb')[0]); await cham(document.querySelectorAll('.card .thumb')[1]); await ok('chon 2 file', document.querySelector('#selCount').textContent.includes('2')); await chup('chon');
await cham('#selDel'); await ok('nut Xoa bam duoc', modal.classList.contains('show')); await cham('.dbtns .ok'); await nghi(600); await ok('xoa 2 file', library.length === 13, '' + library.length);
Folders.setSel(library.find(r => r.name === 'Power').folder); await nghi(1200);
{ const s = Sky.peek().stars.find(s => s.id === library.find(r => r.name === 'Power').id); await lam(`CHAM ${s.X} ${s.Y}`); }
for (let i = 0; i < 60 && !document.querySelector('canvas.pdf'); i++) await nghi(300); await nghi(1200);
await ok('cham sao mo file', !!document.querySelector('canvas.pdf')); await ok('nut tren khong bi che', R('#backBtn').top >= 50, { t: R('#backBtn').top }); await chup('doc');
await cham('#findBtn'); await nghi(1500); await lam('GO pump'); await nghi(2500);
{ const m = document.querySelector('.fhl i.cur'); await ok('tim trong file khong bi che', m && R(m).top >= R('#findbar').bottom, m ? { m: R(m).top, b: R('#findbar').bottom, n: document.querySelector('#fcount').textContent } : document.querySelector('#fcount').textContent); await chup('timfile'); }
await cham('#fclose'); await nghi(600); await cham('#editBtn'); await lam('KEO 100 350 300 420'); await nghi(700); await ok('ve but', Object.values(cur.edits.ann).flat().length === 1); await chup('ve'); await cham('#undoBtn'); await ok('hoan tac', Object.values(cur.edits.ann).flat().length === 0); await cham('#editBtn');
await cham('#askBtn'); await nghi(600); await chup('hoi'); await cham('#cclose');
await cham('#menuBtn'); await chup('menudoc'); await cham('.xbtn');
await cham('#zoomIn'); await cham('#zoomIn'); await ok('phong to', zoom > 1.3, '' + zoom); await lam('XOAY N'); await nghi(1800); await ok('ngang khi doc', visualViewport.scale < 1.01 && R('#menuBtn').right <= innerWidth, { r: R('#menuBtn').right, W: innerWidth }); await chup('docngang'); await lam('XOAY D'); await nghi(1800);
await cham('#backBtn'); await nghi(1500); await hangOk('ve thu vien'); await chup('ve-thu-vien');
