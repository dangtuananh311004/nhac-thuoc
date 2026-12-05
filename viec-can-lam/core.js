/* Phần dùng chung giữa trang và service worker:
   giờ Việt Nam, IndexedDB, tính giờ nhắc, hoàn thành việc lặp. */
(function (g) {
  const OFF = 7 * 3600e3;            // Asia/Ho_Chi_Minh luôn là UTC+7, không có giờ mùa hè
  const DAY = 864e5, MIN = 6e4;

  /* ---------- Giờ Việt Nam ---------- */
  const vn = ms => { const d = new Date(ms + OFF); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), wd: d.getUTCDay() }; };
  const fromVN = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m, d, h, mi) - OFF;
  const dayKey = ms => Math.floor((ms + OFF) / DAY);          // số ngày theo lịch VN
  const startOfDay = ms => dayKey(ms) * DAY - OFF;
  const pad = n => String(n).padStart(2, '0');
  const toInput = ms => { if (ms == null) return ''; const p = vn(ms); return `${p.y}-${pad(p.m + 1)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`; };
  const fromInput = s => { const r = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(s || ''); return r ? fromVN(+r[1], +r[2] - 1, +r[3], +r[4], +r[5]) : null; };

  function addRepeat(ms, rep) {
    if (rep === 'daily') return ms + DAY;
    if (rep === 'weekly') return ms + 7 * DAY;
    if (rep === 'monthly') {
      const p = vn(ms), last = new Date(Date.UTC(p.y, p.m + 2, 0)).getUTCDate();
      return fromVN(p.y, p.m + 1, Math.min(p.d, last), p.h, p.mi);
    }
    return ms;
  }

  /* ---------- Nhắc nhở ---------- */
  const OFFSETS = { due: 0, '15m': 15 * MIN, '1h': 60 * MIN, '1d': DAY };
  function baseRemind(t) {
    if (!t.remind || t.remind === 'none') return null;
    if (t.remind === 'custom') return t.remindAt ?? null;
    return t.due != null ? t.due - OFFSETS[t.remind] : null;
  }
  // Giờ nhắc hiệu lực: giờ "nhắc lại sau" nếu có, ngược lại giờ nhắc gốc.
  const remindTime = t => t.done ? null : (t.snoozeUntil ?? baseRemind(t));

  /* ---------- Hoàn thành ---------- */
  // Trả về danh sách bản ghi cần lưu. Việc lặp: tạo bản "đã xong" và dời việc gốc sang kỳ sau.
  function complete(t, now = Date.now()) {
    if (t.repeat && t.repeat !== 'none' && t.due != null) {
      const doneCopy = { ...t, id: newId(), done: true, doneAt: now, repeat: 'none', remind: 'none', remindAt: null, snoozeUntil: null, fromRepeat: t.id };
      let due = t.due, at = t.remindAt;
      do { const n = addRepeat(due, t.repeat); if (at != null) at += n - due; due = n; } while (due <= now);
      const next = { ...t, due, remindAt: at, snoozeUntil: null, notifiedFor: null, updatedAt: now };
      return [doneCopy, next];
    }
    return [{ ...t, done: true, doneAt: now, snoozeUntil: null, updatedAt: now }];
  }
  const snooze = (t, now = Date.now()) => ({ ...t, snoozeUntil: now + 10 * MIN, updatedAt: now });
  const newId = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* ---------- IndexedDB ---------- */
  let dbp;
  function db() {
    return dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('viec-can-lam', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('tasks', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), s = t.objectStore(store); let out;
      const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
    });
  }
  const allTasks = () => tx('tasks', 'readonly', s => s.getAll());
  const getTask = id => tx('tasks', 'readonly', s => s.get(id));
  const putTasks = list => tx('tasks', 'readwrite', s => { list.forEach(x => s.put(x)); });
  const delTask = id => tx('tasks', 'readwrite', s => s.delete(id));

  g.VCL = { OFF, DAY, MIN, vn, fromVN, dayKey, startOfDay, pad, toInput, fromInput, addRepeat, baseRemind, remindTime, complete, snooze, newId, allTasks, getTask, putTasks, delTask };
})(typeof self !== 'undefined' ? self : this);
