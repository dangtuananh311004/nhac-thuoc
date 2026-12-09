// Tiện ích khung nhìn dùng chung cho cả hai trình xem (không phụ thuộc three.js).

// Hộp bao "lõi" của mô hình: bỏ các vật lạc xa (điểm mốc, mặt biển, lưới trục…)
// làm hộp bao phình to khiến mô hình hiện bé tí khi xem toàn cảnh.
// n: số vật; boxAt(i, out6) ghi [minx,miny,minz,maxx,maxy,maxz] vào out6.
export function robustBounds(n, boxAt) {
  if (!n) return null;
  const step = Math.max(1, Math.floor(n / 150000));
  const cx = [], cy = [], cz = [], o = new Float64Array(6), boxes = [];
  for (let i = 0; i < n; i += step) {
    boxAt(i, o);
    if (!(o[3] >= o[0]) || !isFinite(o[0]) || !isFinite(o[3])) continue;
    cx.push((o[0] + o[3]) / 2); cy.push((o[1] + o[4]) / 2); cz.push((o[2] + o[5]) / 2);
    boxes.push(o.slice());
  }
  if (!boxes.length) return null;
  const pr = (a) => { const s = Float64Array.from(a).sort(); const q = (t) => s[Math.min(s.length - 1, Math.floor(t * (s.length - 1)))]; return [q(0.01), q(0.99)]; };
  const R = [pr(cx), pr(cy), pr(cz)];
  // nới vùng lõi 15% mỗi phía để không cắt mất mép giàn
  const lo = [], hi = [];
  for (let k = 0; k < 3; k++) { const sp = Math.max(R[k][1] - R[k][0], 1e-6); lo[k] = R[k][0] - sp * 0.15; hi[k] = R[k][1] + sp * 0.15; }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    const c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
    if (c[0] < lo[0] || c[0] > hi[0] || c[1] < lo[1] || c[1] > hi[1] || c[2] < lo[2] || c[2] > hi[2]) continue;
    // vật khổng lồ (mặt biển, lưới trục…) to hơn cả vùng lõi thì bỏ qua
    if (b[3] - b[0] > hi[0] - lo[0] || b[4] - b[1] > hi[1] - lo[1] || b[5] - b[2] > hi[2] - lo[2]) continue;
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], Math.max(b[k], lo[k])); max[k] = Math.max(max[k], Math.min(b[k + 3], hi[k])); }
  }
  if (!(max[0] >= min[0])) return null;
  // isOut(box6): vật lạc xa hoặc khổng lồ — để trình xem tắt hẳn đi
  const isOut = (b) => {
    const c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
    for (let k = 0; k < 3; k++) if (c[k] < lo[k] || c[k] > hi[k] || b[k + 3] - b[k] > hi[k] - lo[k]) return true;
    return false;
  };
  return { min, max, isOut };
}

// Khoảng cách camera để hộp b vừa khung (chiếm ~fill phần màn hình), nhìn theo hướng dir (từ tâm ra camera).
export function fitDistance(b, dir, up, vfovRad, aspect, fill = 0.82) {
  const n = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cr = (a, c) => [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
  const dot = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  const f = n([-dir[0], -dir[1], -dir[2]]);
  let r = cr(f, up); if (Math.hypot(...r) < 1e-6) r = cr(f, [1, 0, 0]); r = n(r);
  const u = cr(r, f);
  const c = [0, 1, 2].map(k => (b.min[k] + b.max[k]) / 2);
  const tv = Math.tan(vfovRad / 2) * fill, th = tv * aspect;
  let D = 0;
  for (let i = 0; i < 8; i++) {
    const p = [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]].map((v, k) => v - c[k]);
    const x = Math.abs(dot(p, r)), y = Math.abs(dot(p, u)), z = dot(p, f);
    D = Math.max(D, x / th - z, y / tv - z);
  }
  return Math.max(D, 0.5);
}
