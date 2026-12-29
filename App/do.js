const noi = s => webkit.messageHandlers.ghi.postMessage(s);
addEventListener('error', e => noi('LOI ' + e.message));
const u = Uint8Array.from(atob(d), c => c.charCodeAt(0)), rec = { id: 't1', name: 'h.pdf', size: u.length, added: Date.now(), edits: newEdits() };
library.push(rec); try { await DB.putBlob('t1', new Blob([u])); } catch (e) { noi('db ' + e.message); }
openReader(rec);
for (let i = 0; i < 100 && !(pdf && document.querySelector('canvas.pdf')); i++) await new Promise(r => setTimeout(r, 300));
let g = null, n = 0;
const at = (x, y) => { const el = els[0], r = el.getBoundingClientRect(); return { fx: (x - r.left) / r.width, fy: (y - r.top) / r.height }; };
const lech = () => { const r = els[0].getBoundingClientRect(), q = g.last || [g.x, g.y]; return Math.hypot(r.left + g.a.fx * r.width - q[0], r.top + g.a.fy * r.height - q[1]); };
const mid = t => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
const xong = () => { const h = g; if (!h) return; g.done = true; const kq = [];
  setTimeout(() => { if (g === h) kq.push(lech()); }, 60); setTimeout(() => { if (g === h) kq.push(lech()); }, 180);
  setTimeout(() => { noi(`chum ${h.n}: lech luc chum ${h.max.toFixed(1)} px (cuon troi ${h.sm.toFixed(0)}, cancelable ${h.can}); NHAY khi nhac ${kq.map(v => v.toFixed(1)).join(' / ')} px; zoom ${zoom.toFixed(2)}; ket ${pinch ? 1 : 0}`); }, 200); };
addEventListener('touchstart', e => { if (e.touches.length === 2 && (!g || g.done)) { const [x, y] = mid(e.touches); g = { n: ++n, x, y, a: at(x, y), max: 0, sm: 0, sx: viewer.scrollLeft, sy: viewer.scrollTop, can: 1, t: performance.now() }; const h = g; (function f() { if (h.done) return; requestAnimationFrame(() => { const m = [h.x, h.y]; setTimeout(() => { if (h.done || g !== h) return; const r = els[0].getBoundingClientRect(); h.last = [r.left + h.a.fx * r.width, r.top + h.a.fy * r.height]; h.max = Math.max(h.max, Math.hypot(r.left + h.a.fx * r.width - m[0], r.top + h.a.fy * r.height - m[1])); h.sm = Math.max(h.sm, Math.hypot(viewer.scrollLeft - h.sx, viewer.scrollTop - h.sy)); if (performance.now() - h.t > 400) xong(); else f(); }, 0); }); })(); } }, { capture: true, passive: true });
addEventListener('touchmove', e => { if (g && !g.done && e.touches.length === 2) { [g.x, g.y] = mid(e.touches); g.t = performance.now(); if (!e.cancelable) g.can = 0; } }, { capture: true, passive: true });
addEventListener('touchend', e => { if (g && !g.done && e.touches.length < 2) xong(); }, { capture: true, passive: true });
window.datZoom = z => setZoom(z, 215, 450, false);
noi('SANSANG ' + innerWidth + 'x' + innerHeight + ' ' + navigator.userAgent);
for (;;) { await new Promise(r => setTimeout(r, 200)); if (g && g.done && performance.now() - g.t > 2500) { g = null; setZoom(3, 215, 450, false); noi('--- ve 300%'); } }
