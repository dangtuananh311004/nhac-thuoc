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

// ---------------------------------------------------------------------------------------------
// Chống "sọc màu" (z-fighting): hai vật có mặt nằm cùng (hoặc gần như cùng) một mặt phẳng và chồng lên
// nhau — ví dụ tấm sàn hồng và tấm panel xanh cùng cao độ mặt trên — thì card đồ hoạ không biết mặt nào ở
// trước, mỗi điểm ảnh chọn một kiểu → sọc nhấp nháy khi xoay (rõ nhất trên điện thoại).
// Cách xử lý giống "polygon offset" nhưng làm trên vật: dò mọi cặp mặt song song trùng nhau theo 3 trục,
// dời vật NHỎ HƠN ra ngoài vài mm (mắt thường không thấy) để mặt của nó luôn nằm trước.
// Vật trùng hệt nhau (bản sao) thì dời chéo theo cả 3 trục.
//   n: số vật; boxAt(i, out6) → [minx,miny,minz,maxx,maxy,maxz]
//   opt.unit: số mét của 1 đơn vị mô hình; opt.up: trục đứng (0/1/2); opt.delta: khoảng dời (đơn vị mô hình)
// Trả về { off: Float64Array(n*3), moved, pairs, dups }
export function coplanarFix(n, boxAt, opt = {}) {
  const unit = opt.unit || 1, up = opt.up ?? 2;
  const eps = 0.002 / unit;                       // coi là cùng mặt phẳng nếu lệch ≤ 2 mm
  const delta = opt.delta || 0.008 / unit;        // dời 8 mm
  const minA = (opt.minAreaM2 || 0.0004) / (unit * unit);   // bỏ qua mặt quá nhỏ (bu lông…)
  const B = new Float64Array(n * 6), ok = new Uint8Array(n), o = new Float64Array(6);
  for (let i = 0; i < n; i++) {
    boxAt(i, o);
    if (isFinite(o[0]) && isFinite(o[3]) && o[3] >= o[0] && o[4] >= o[1] && o[5] >= o[2] && !opt.skip?.(i)) { B.set(o, i * 6); ok[i] = 1; }
  }
  const off = new Float64Array(n * 3);
  let pairs = 0, dups = 0;
  // 1) bản sao: hộp trùng nhau cả 6 mặt
  const isDup = new Uint8Array(n), dupOf = new Int32Array(n).fill(-1);
  {
    const q = (v) => Math.round(v / (eps * 2));
    const seen = new Map();
    for (let i = 0; i < n; i++) {
      if (!ok[i]) continue;
      const b = i * 6, key = q(B[b]) + ',' + q(B[b + 1]) + ',' + q(B[b + 2]) + ',' + q(B[b + 3]) + ',' + q(B[b + 4]) + ',' + q(B[b + 5]);
      const c = seen.get(key);
      if (c == null) seen.set(key, [i, 1]);
      else { isDup[i] = 1; dupOf[i] = c[0]; c[1]++; const r = Math.min(c[1] - 1, 6); off[i * 3] += delta * r; off[i * 3 + 1] += delta * r; off[i * 3 + 2] += delta * r; dups++; }
    }
  }
  // 2) mặt trùng nhau giữa các vật khác nhau, theo từng trục, mặt trên (max) trước rồi mặt dưới (min)
  const done = new Set();
  const order = opt.upOnly ? [up] : [up, ...[0, 1, 2].filter(k => k !== up)];
  const idx = new Uint32Array(n);
  for (const k of order) {
    const a1 = (k + 1) % 3, a2 = (k + 2) % 3;
    for (const side of [1, 0]) {
      let m = 0;
      for (let i = 0; i < n; i++) {
        if (!ok[i] || isDup[i]) continue;
        const b = i * 6;
        if ((B[b + a1 + 3] - B[b + a1]) * (B[b + a2 + 3] - B[b + a2]) < minA) continue;
        idx[m++] = i;
      }
      const v = (i) => B[i * 6 + k + (side ? 3 : 0)];
      const list = Array.from(idx.subarray(0, m)).sort((x, y) => v(x) - v(y));
      const rank = new Map();
      for (let s = 0; s < list.length;) {
        let e = s + 1;
        while (e < list.length && v(list[e]) - v(list[s]) <= eps) e++;
        if (e - s > 1) {
          // trong nhóm cùng mặt phẳng: quét theo trục a1 để tìm cặp chồng lên nhau
          const g = list.slice(s, e).sort((x, y) => B[x * 6 + a1] - B[y * 6 + a1]);
          const act = [];
          for (const i of g) {
            const bi = i * 6;
            for (let t = act.length - 1; t >= 0; t--) if (B[act[t] * 6 + a1 + 3] <= B[bi + a1]) act.splice(t, 1);
            if (pairs > 400000) break;
            for (const j of act) {
              const bj = j * 6;
              const w1 = Math.min(B[bi + a1 + 3], B[bj + a1 + 3]) - Math.max(B[bi + a1], B[bj + a1]);
              const w2 = Math.min(B[bi + a2 + 3], B[bj + a2 + 3]) - Math.max(B[bi + a2], B[bj + a2]);
              if (w1 <= 0 || w2 <= 0) continue;
              const ai = (B[bi + a1 + 3] - B[bi + a1]) * (B[bi + a2 + 3] - B[bi + a2]);
              const aj = (B[bj + a1 + 3] - B[bj + a1]) * (B[bj + a2 + 3] - B[bj + a2]);
              if (w1 * w2 < 0.15 * Math.min(ai, aj) || w1 * w2 < minA) continue;
              const key = (i < j ? i + ':' + j : j + ':' + i) + ':' + k;
              if (done.has(key)) continue;
              done.add(key); pairs++;
              const small = ai < aj || (ai === aj && i > j) ? i : j;
              rank.set(small, (rank.get(small) || 0) + 1);
            }
            act.push(i);
          }
        }
        s = e;
      }
      const sg = side ? 1 : -1;
      for (const [i, r] of rank) off[i * 3 + k] += sg * delta * Math.min(r, 6);
    }
  }
  // bản sao đi theo vật gốc rồi dời chéo thêm
  for (let i = 0; i < n; i++) if (dupOf[i] >= 0) for (let k = 0; k < 3; k++) off[i * 3 + k] += off[dupOf[i] * 3 + k];
  let moved = 0;
  for (let i = 0; i < n; i++) if (off[i * 3] || off[i * 3 + 1] || off[i * 3 + 2]) moved++;
  // giới hạn số vật bị dời (mỗi vật dời tốn thêm một lệnh vẽ trong Autodesk Viewer): ưu tiên mặt lớn – chỗ sọc dễ thấy
  if (opt.max && moved > opt.max) {
    const ids = [], area = (i) => { const b = i * 6, e = [B[b + 3] - B[b], B[b + 4] - B[b + 1], B[b + 5] - B[b + 2]].sort((x, y) => y - x); return e[0] * e[1]; };
    for (let i = 0; i < n; i++) if (off[i * 3] || off[i * 3 + 1] || off[i * 3 + 2]) ids.push(i);
    ids.sort((x, y) => area(y) - area(x));
    for (const i of ids.slice(opt.max)) off[i * 3] = off[i * 3 + 1] = off[i * 3 + 2] = 0;
    moved = opt.max;
  }
  return { off, moved, pairs, dups };
}

// ---------- Kết cấu giàn ----------
// Tên trong Selection Tree → kết cấu (giữ) / hệ thống khác (ẩn) / không rõ (null)
const _plain = (t) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[_\-./]+/g, ' ');
const STRUCT_RE = /(beam|column|\bcot\b|\bdam\b|brace|bracing|truss|girder|purlin|xa go|rafter|strut|frame|khung|angle|channel|\b(hea|heb|hem|ipe|ub|uc|upn|upe|chs|shs|rhs|pfc)\s?\d|\b[hlwci]\s?\d{2,3}\s?x|steel|thep|structur|ket cau|\bkc\b|grating|grate|deck|floor|slab|\bsan\b|platform|walkway|concrete|be tong|foundation|\bmong\b|pedestal|footing|stair|cau thang|ladder|handrail|railing|lan can|gian|rack)/;
const OTHER_RE = /(\b(valve|van|damper)\b|cable|tray|trunking|conduit|electric|busbar|duct|hvac|ong gio|pipe|piping|\bong\b|elbow|flange|\btee\b|reducer|nozzle|spool|equip|thiet bi|machine|pump|\bbom\b|motor|tank|vessel|silo|hopper|conveyor|bang tai|\bsp\b|support|\bgia do\b|panel|tu dien)/;
export function structKind(name) {
  const t = ' ' + _plain(name) + ' ';
  if (OTHER_RE.test(t) && !/(pipe ?rack|cable ?rack|\bgian\b)/.test(t)) return 'other';
  if (STRUCT_RE.test(t)) return 'struct';
  return null;
}
// Chọn nút "giàn" chứa SP: đi từ gốc xuống theo chuỗi cha của SP, bỏ các nút bọc gần như cả mô hình (>90%)
// chain: [gốc, ..., nút SP]; count(nd) = số vật trong nhánh
export function pickRig(chain, count) {
  const total = count(chain[0]) || 1;
  let rig = chain[0];
  for (let k = 1; k < chain.length - 1; k++) {
    const c = count(chain[k]);
    if (c < total * 0.9) { if (c >= 30) rig = chain[k]; break; }
    rig = chain[k];
  }
  return rig;
}
