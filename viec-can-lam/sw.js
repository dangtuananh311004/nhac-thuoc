/* Service worker: chạy offline và xử lý nút "Đã xong" / "Nhắc lại sau 10 phút" trên thông báo. */
importScripts('./core.js');
const CACHE = 'vcl-v1';
const SHELL = ['./', './index.html', './core.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Mạng trước để luôn có bản mới; mất mạng thì dùng bản đã lưu.
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

async function tell(msg) {
  const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  cs.forEach(c => c.postMessage(msg));
  return cs;
}

self.addEventListener('notificationclick', e => {
  const n = e.notification, id = n.data && n.data.id;
  n.close();
  e.waitUntil((async () => {
    if (id && (e.action === 'done' || e.action === 'snooze')) {
      const t = await VCL.getTask(id);
      if (t && !t.done) await VCL.putTasks(e.action === 'done' ? VCL.complete(t) : [VCL.snooze(t)]);
      await tell({ type: 'changed', action: e.action, id });
      return;
    }
    // Bấm vào thân thông báo: mở app và hiện việc đó.
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (cs.length) { await cs[0].focus(); cs[0].postMessage({ type: 'open', id }); }
    else await self.clients.openWindow('./' + (id ? '?open=' + encodeURIComponent(id) : ''));
  })());
});
