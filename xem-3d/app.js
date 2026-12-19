import { ThreeViewer } from './viewer-three.js?v=20261219a';
import * as APS from './viewer-aps.js?v=20261219a';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ================= Lưu trữ =================
const SK = 'x3d.settings';
const S = Object.assign({
  mode: 'three', quality: 'vua', apsClient: '', apsSecret: '', apsUrn: '', ghost: true, fade: 0, flip: false, color: 'type',
  floors: [{ code: 'SCD' }, { code: 'CD' }, { code: 'WSP' }, { code: 'MD' }],
  modelKey: '',
}, JSON.parse(localStorage.getItem(SK) || '{}'));
const save = () => localStorage.setItem(SK, JSON.stringify(S));

const db = new Promise((res, rej) => {
  const r = indexedDB.open('xem3d', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('pdfs', { keyPath: 'id' }); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function tx(store, mode, fn) {
  const d = await db;
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode); const st = t.objectStore(store);
    const out = fn(st); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error);
  });
}
const kvGet = (k) => tx('kv', 'readonly', s => s.get(k));
const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
const pdfAll = () => tx('pdfs', 'readonly', s => s.getAll());
const pdfPut = (p) => tx('pdfs', 'readwrite', s => s.put(p));
const pdfDel = (id) => tx('pdfs', 'readwrite', s => s.delete(id));

// ================= Chuẩn hoá chữ để tìm =================
export function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
}
// Câu nói tiếng Việt → mã: "pê một không một a" → "p101a"
const SPOKEN = {
  'a': 'a', 'bê': 'b', 'bờ': 'b', 'xê': 'c', 'cê': 'c', 'đê': 'd', 'dê': 'd', 'ép': 'f', 'phờ': 'f', 'giê': 'g', 'gờ': 'g', 'hát': 'h', 'hắt': 'h', 'hờ': 'h',
  'ca': 'k', 'ka': 'k', 'cờ': 'k', 'lờ': 'l', 'en lờ': 'l', 'e lờ': 'l', 'mờ': 'm', 'em mờ': 'm', 'nờ': 'n', 'en nờ': 'n', 'pê': 'p', 'pờ': 'p', 'quy': 'q', 'cu': 'q',
  'rờ': 'r', 'e rờ': 'r', 'ét': 's', 'ét xì': 's', 'tê': 't', 'tờ': 't', 'vê': 'v', 'vờ': 'v', 'ích': 'x', 'ích xì': 'x', 'i dài': 'y', 'i cờ rét': 'y', 'dét': 'z', 'zét': 'z', 'đáp liu': 'w', 'vê kép': 'w',
  'không': '0', 'một': '1', 'mốt': '1', 'hai': '2', 'ba': '3', 'bốn': '4', 'tư': '4', 'năm': '5', 'lăm': '5', 'sáu': '6', 'bảy': '7', 'bẩy': '7', 'tám': '8', 'chín': '9', 'linh': '0', 'lẻ': '0',
  'gạch ngang': '-', 'gạch nối': '-', 'gạch': '-', 'ngang': '-', 'chấm': '.', 'xuyệt': '/', 'trừ': '-',
};
export function spokenToCode(text) {
  let t = ' ' + text.toLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const keys = Object.keys(SPOKEN).sort((a, b) => b.length - a.length);
  // chỉ đổi khi câu có vẻ là đánh vần (nhiều từ ngắn); giữ nguyên chữ/số đã nhận đúng
  for (const k of keys) t = t.split(' ' + k + ' ').join(' ' + SPOKEN[k] + ' ').split(' ' + k + ' ').join(' ' + SPOKEN[k] + ' ');
  return t.trim();
}

function lev(a, b) {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i), cur = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

// ================= Trạng thái =================
let openSearch = () => {};
// Tên gọn cho SP: tên Navisworks thường rất dài ("GENSEC 17 of SBFRAMEWORK 3 of … /EPV-7520K…")
function shortName(n) {
  n = String(n || '').trim();
  const m = n.match(/\/([^/]+)$/); if (m && m[1].trim().length >= 3) n = m[1].trim();
  return n.length > 30 ? n.slice(0, 29) + '…' : n;
}
const CB = () => (V.coreBounds ? V.coreBounds() : null) || V.bounds();
let V = null;        // trình xem hiện tại
let names = [];      // [{id,name,path,n}]
let current = null;  // {id,name,path}
let activeFloor = -1;
let pdfs = [];
const cut = { flip: false };

const toast = (() => { let t; return (msg, ms = 3200) => { const el = $('#toast'); el.textContent = msg; el.classList.remove('hidden'); clearTimeout(t); t = setTimeout(() => el.classList.add('hidden'), ms); }; })();
function busy(text, pct) {
  if (text === false) { $('#busy').classList.add('hidden'); return; }
  $('#busy').classList.remove('hidden'); $('#busyText').textContent = text;
  $('#busyBar').style.width = (pct ?? 0) + '%'; $('#busyBar').parentElement.classList.toggle('hidden', pct == null);
}

// ================= Mở mô hình =================
let threeV = null;
function useThree() {
  $('#stage').classList.remove('hidden'); $('#apsStage').classList.add('hidden');
  if (!threeV) { threeV = new ThreeViewer($('#stage')); threeV.onPick = onPick; }
  V = threeV; V.ghost = S.ghost; V.setFade?.((S.fade || 0) / 100); hookViewer();
  return V;
}
let apsV = null;
async function useAps() {
  $('#stage').classList.add('hidden'); $('#apsStage').classList.remove('hidden');
  if (!apsV) { apsV = new APS.ApsViewer($('#apsStage')); await apsV.init(); apsV.onPick = onPick; }
  V = apsV; V.ghost = S.ghost; V.setFade?.((S.fade || 0) / 100); hookViewer();
  return V;
}

function afterLoad(label) {
  stairCache = null; route = null; V.clearRoute?.(); renderRoute();
  $('#tViews').classList.toggle('hidden', !(V.getViews && V.getViews().length));
  names = V.getNames().map(e => ({ ...e, n: norm(e.name) }));
  $('#curModel').textContent = label;
  clearCurrent();
  activeFloor = -1;
  applyAllPlanes();
  renderFloors();
  setupSectionRanges();
  updateElRange();
  if (S.floors.some(f => f.bottom == null)) autoFloors(true);
  applyColor();
}

async function openThreeFile(file) {
  busy('Đang mở ' + file.name + '…');
  try {
    useThree();
    await new Promise(r => setTimeout(r, 30));
    // đã mở file này trước đó → dùng bản đã tối ưu, khỏi đọc lại
    const key = file.name + '|' + file.size + '|' + S.quality;
    const cached = await kvGet('pack').catch(() => null);
    let pack;
    if (cached && cached.key === key && cached.pack?.v === 2) { V.loadPack(cached.pack); pack = cached.pack; }
    else {
      pack = await V.loadFile(file, (t) => busy(t), S.quality);
      busy('Đang lưu bản tối ưu cho lần sau…');
      await kvSet('pack', { key, name: file.name, pack }).catch(e => console.warn('Không lưu được bản tối ưu', e));
      kvSet('model', null).catch(() => {});
    }
    afterThreeLoad(file.name, pack);
  } catch (e) { toast(e.message, 6000); console.error(e); }
  busy(false);
}

async function openSavedPack() {
  const c = await kvGet('pack').catch(() => null);
  if (!c?.pack || c.pack.v !== 2) return false;
  busy('Đang mở ' + c.name + '…');
  await new Promise(r => setTimeout(r, 30));
  try { useThree(); V.loadPack(c.pack); afterThreeLoad(c.name, c.pack); }
  catch (e) { toast(e.message, 6000); console.error(e); busy(false); return false; }
  busy(false);
  return true;
}

function afterThreeLoad(name, pack) {
  if (S.flip !== !!V.root.rotation.x) V.flipUp();
  S.mode = 'three'; S.modelKey = name; save();
  afterLoad(name);
  const st = pack.stats || {};
  const k = (x) => x >= 1e6 ? (x / 1e6).toFixed(1).replace('.', ',') + ' triệu' : x >= 1000 ? Math.round(x / 1000).toLocaleString('vi-VN') + ' nghìn' : String(Math.round(x));
  const red = st.trisIn > st.tris * 1.05 ? ` · giảm ${k(st.trisIn)} → ${k(st.tris)} tam giác` : (st.tris >= 1000 ? ` · ${k(st.tris)} tam giác` : '');
  toast(`Đã mở ${name} · ${names.length.toLocaleString('vi-VN')} đối tượng${red}`, 5000);
  $('#curModel').textContent = name + (pack.quality ? ' (' + ({ full: 'đầy đủ', vua: 'vừa', nhe: 'nhẹ' }[pack.quality] || '') + ')' : '');
}

async function openDemo() {
  useThree(); await V.loadDemo();
  if (S.flip) { S.flip = false; save(); }
  S.mode = 'three'; S.modelKey = 'demo'; save();
  S.floors = [{ code: 'SCD' }, { code: 'CD' }, { code: 'WSP' }, { code: 'MD' }]; save();
  afterLoad('Mô hình mẫu');
  toast('Mô hình mẫu: thử tìm “WSP-T-104” hoặc bấm SCD, CD, WSP, MD');
}

// Lỗi Autodesk: hiện rõ trong bảng (không chỉ thông báo nháy)
function apsError(e) {
  console.error(e);
  const box = $('#apsErr');
  box.innerHTML = `<b>${esc(e.message)}</b>` + (e.detail ? `<small>Chi tiết: ${esc(e.detail)}</small>` : '');
  box.classList.remove('hidden');
  toast(e.message, 7000);
}
function apsErrClear() { $('#apsErr').classList.add('hidden'); }

async function apsLogin() {
  S.apsClient = $('#apsClient').value.trim(); S.apsSecret = $('#apsSecret').value.trim(); save();
  if (!S.apsClient) { apsError(new Error('Nhập Client ID trước.')); return false; }
  apsErrClear();
  if (S.apsSecret) {
    busy('Đang đăng nhập Autodesk…');
    try { await APS.loginWithSecret(S.apsClient, S.apsSecret); busy(false); refreshApsState(); toast('Đã đăng nhập Autodesk.'); return true; }
    catch (e) { busy(false); apsError(e); return false; }
  }
  await APS.startLogin(S.apsClient); // chuyển sang trang Autodesk
  return false;
}

async function openUrn(urn) {
  busy('Đang mở mô hình Autodesk…');
  try {
    await useAps();
    await V.loadUrn(urn);
    S.mode = 'aps'; S.apsUrn = urn; save();
    $('#apsUrn').value = urn;
    afterLoad('Autodesk: ' + (names[0]?.name || urn.slice(0, 16) + '…'));
    setTimeout(() => V.home(), 300);
    toast(`Đã mở mô hình · ${names.length.toLocaleString('vi-VN')} đối tượng`);
    V.onFixed = (fx) => { if (fx?.moved) toast(`Đã tách ${fx.moved.toLocaleString('vi-VN')} mặt trùng để hết sọc màu`, 3000); };
  } catch (e) { busy(false); apsError(e); openSheet('model'); return; }
  busy(false);
}

async function uploadNwd(file) {
  S.apsClient = $('#apsClient').value.trim() || S.apsClient; save();
  if (!S.apsClient) { openSheet('model'); $('#apsCfg').open = true; $('#apsClient').focus(); apsError(new Error('Chưa có Client ID của app Autodesk. Nhập Client ID (mục mở bên dưới) rồi chọn lại file.')); return; }
  if (!APS.isLoggedIn()) {
    // giữ file lại, đăng nhập xong sẽ tự tải lên
    await kvSet('pendingNwd', { name: file.name, blob: file }).catch(() => {});
    toast('Cần đăng nhập Autodesk trước, đang chuyển…');
    if (!(await apsLogin())) return;
  }
  closeSheet();
  try {
    const urn = await APS.uploadAndTranslate(file, (t, p) => busy(t, p));
    kvSet('pendingNwd', null).catch(() => {});
    busy(false);
    await openUrn(urn);
  } catch (e) { busy(false); openSheet('model'); apsError(e); }
}

// ================= Tìm SP =================
function searchNames(q) {
  const nq = norm(q);
  if (!nq) return { list: [], fuzzy: false };
  const hits = [];
  for (const e of names) {
    const i = e.n.indexOf(nq);
    if (i < 0) continue;
    const score = (e.n === nq ? 0 : i === 0 ? 1 : 2) * 1000 + (e.n.length - nq.length);
    hits.push({ e, score });
  }
  hits.sort((a, b) => a.score - b.score);
  // bỏ các con trùng tên nằm ngay dưới cha cùng tên (cấu trúc Navisworks hay lặp tên)
  const seen = new Set(); const list = [];
  for (const h of hits) {
    const key = h.e.n + '|' + norm(h.e.path).replace(h.e.n, '');
    if (seen.has(key)) continue; seen.add(key);
    list.push(h.e); if (list.length >= 60) break;
  }
  if (list.length) return { list, fuzzy: false, total: hits.length };
  // không có: gợi ý gần đúng
  const fz = [];
  for (const e of names) {
    if (Math.abs(e.n.length - nq.length) > 3) continue;
    const d = lev(e.n, nq);
    if (d <= Math.max(1, Math.floor(nq.length / 3))) fz.push({ e, d });
  }
  fz.sort((a, b) => a.d - b.d);
  const uniq = []; const s2 = new Set();
  for (const f of fz) { if (s2.has(f.e.n)) continue; s2.add(f.e.n); uniq.push(f.e); if (uniq.length >= 8) break; }
  return { list: uniq, fuzzy: true };
}

function hl(name, q) {
  const nq = norm(q); if (!nq) return esc(name);
  // tìm khoảng trong tên gốc tương ứng với chuỗi chuẩn hoá
  const map = []; let n = '';
  [...name].forEach((ch, i) => { const c = norm(ch); for (const x of c) { n += x; map.push(i); } });
  const k = n.indexOf(nq); if (k < 0) return esc(name);
  const a = map[k], b = map[k + nq.length - 1] + 1;
  return esc(name.slice(0, a)) + '<mark>' + esc(name.slice(a, b)) + '</mark>' + esc(name.slice(b));
}

function doSearch(q, autoFocus = true) {
  const box = $('#results');
  if (!V || !names.length) { toast('Chưa mở mô hình. Bấm ☰ để mở.'); openSheet('model'); return; }
  const { list, fuzzy, total } = searchNames(q);
  if (!list.length) { box.innerHTML = `<div class="none">Không thấy SP nào khớp “${esc(q)}”.</div>`; box.classList.remove('hidden'); return; }
  if (autoFocus && !fuzzy) focusEntry(list[0]);
  if (list.length === 1 && !fuzzy) { box.classList.add('hidden'); openSearch(false); return; }
  box.innerHTML = `<div class="hd"><span>${fuzzy ? 'Có phải bạn tìm' : 'Kết quả'}</span><span>${fuzzy ? '' : (total > list.length ? list.length + '/' + total : list.length)}</span></div>` +
    list.map((e, i) => `<button class="r${autoFocus && !fuzzy && i === 0 ? ' cur' : ''}" data-id="${esc(e.id)}"><b>${hl(e.name, q)}</b><small>${esc(e.path || '—')}</small></button>`).join('');
  box.classList.remove('hidden');
}

function focusEntry(e) {
  exitTop();
  current = { id: e.id, name: e.name, path: e.path };
  // chọn đúng sàn chứa SP để không bị mặt cắt che
  const b = V.boxOf([e.id]);
  if (b) {
    const up = V.up, c = (b.min[up] + b.max[up]) / 2;
    const fi = S.floors.findIndex(f => f.bottom != null && f.top != null && c >= f.bottom && c < f.top);
    if (activeFloor !== -1 && fi !== activeFloor) { activeFloor = fi; renderFloors(); applyAllPlanes(); }
    if (cutPlanesHide(b)) { resetCuts(); }
  }
  V.focus([e.id]);
  showCurrent();
  if (secBox) applyAllPlanes();
}

function cutPlanesHide(b) {
  const c = b.min.map((v, i) => (v + b.max[i]) / 2);
  return sectionPlanes().some(p => p.n[0] * c[0] + p.n[1] * c[1] + p.n[2] * c[2] + p.d < 0);
}

function onPick(id) {
  if (id == null) return;
  const e = names.find(x => x.id === id);
  if (!e) return;
  exitTop();
  current = { id: e.id, name: e.name, path: e.path };
  V.focus([e.id]);
  showCurrent();
}

function showCurrent() {
  $('#selName').textContent = current ? current.name : 'Chưa chọn SP';
  $('#selPath').textContent = current ? (current.path || '—') : 'Tìm ở ô trên, hoặc chạm vào một vật trong 3D.';
  $('#btnSelFit').disabled = $('#btnSelClear').disabled = !current;
  $('#dock').classList.toggle('sel', !!current);
  $('#fabFade').classList.toggle('hidden', !current);
  $('#fabBox').classList.toggle('hidden', !current);
  curBox = current && V ? V.boxOf([current.id]) : null;
  if (route && (!current || route.target !== current.id)) clearRoute();
  updateDrawBox();
}
function exitTop() {
  if (!topSaved) return;
  topSaved = null; $('#fabTop').classList.remove('on');
  V?.showOnly?.(null); applyAllPlanes();
}
function clearCurrent() { exitTop(); if (secBox) { secBox = 0; showBox(); } current = null; applyAllPlanes(); V?.clearSelection(); showCurrent(); $('#drawSheet').classList.add('hidden'); }

// ================= Giọng nói =================
let rec = null;
function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Trình duyệt này không nhận giọng nói. Trên iPhone hãy mở bằng Safari, hoặc bấm vào ô tìm rồi dùng micro của bàn phím.', 6000); $('#q').focus(); return; }
  if (rec) { rec.stop(); return; }
  rec = new SR();
  rec.lang = 'vi-VN'; rec.interimResults = true; rec.maxAlternatives = 3; rec.continuous = false;
  $('#btnMic').classList.add('on'); $('#listen').classList.remove('hidden'); $('#listenText').textContent = 'Đang nghe… hãy đọc mã SP';
  let final = '';
  rec.onresult = (ev) => {
    let txt = '';
    for (const r of ev.results) txt += r[0].transcript;
    $('#listenText').textContent = '“' + txt + '”';
    if (ev.results[ev.results.length - 1].isFinal) {
      // chọn phương án nghe có kết quả tìm được
      const alts = [...ev.results[ev.results.length - 1]].map(a => a.transcript);
      final = alts.find(a => searchNames(spokenToCode(a)).list.length && !searchNames(spokenToCode(a)).fuzzy) || alts[0];
    }
  };
  rec.onerror = (ev) => { if (ev.error === 'not-allowed') toast('Hãy cho phép dùng micro cho trang này.'); else if (ev.error !== 'aborted' && ev.error !== 'no-speech') toast('Lỗi nhận giọng nói: ' + ev.error); };
  rec.onend = () => {
    rec = null; $('#btnMic').classList.remove('on'); $('#listen').classList.add('hidden');
    if (final) { const code = spokenToCode(final); $('#q').value = code; doSearch(code); }
  };
  try { rec.start(); } catch (e) { rec = null; toast('Không bật được micro.'); }
}

// ================= Sàn & mặt cắt =================
const axisVec = (i, s = 1) => [0, 1, 2].map(k => (k === i ? s : 0));
const horizAxes = () => [0, 1, 2].filter(i => i !== V.up);

// Hướng mặt bằng: cạnh dài của giàn nằm ngang màn hình. R = sang phải, U = lên trên (đều trong mặt ngang)
function planAxes(b = CB()) { const [a1, a2] = horizAxes();
  const ax = (b.max[a1] - b.min[a1]) >= (b.max[a2] - b.min[a2]) ? a1 : a2;
  const R = axisVec(ax, V.axisInfo(ax).flip), W = axisVec(V.up, 1);
  const U = [W[1] * R[2] - W[2] * R[1], W[2] * R[0] - W[0] * R[2], W[0] * R[1] - W[1] * R[0]];
  return { R, U };
}
let routeTop = null;   // mặt cắt tạm khi chỉ đường mà chưa có sàn
function floorPlanes() {
  if (activeFloor === -1 && routeTop != null) return [{ n: axisVec(V.up, -1), d: routeTop }];
  const f = S.floors[activeFloor];
  if (!f || f.bottom == null || f.top == null) return [];
  return [{ n: axisVec(V.up, 1), d: -(+f.bottom) + 1e-4 }, { n: axisVec(V.up, -1), d: +f.top - 1e-3 }];
}
function sliderVal(id, axis) {
  const b = CB(); if (!b) return 0;
  return b.min[axis] + (b.max[axis] - b.min[axis]) * (+$(id).value / 1000);
}
function sectionPlanes() {
  if (!V || !V.bounds()) return [];
  const out = []; const s = cut.flip ? -1 : 1; const [a1, a2] = horizAxes();
  if ($('#cutH').checked) out.push({ n: axisVec(V.up, -s), d: s * sliderVal('#cutHv', V.up) });
  if ($('#cutA').checked) out.push({ n: axisVec(a1, -s), d: s * sliderVal('#cutAv', a1) });
  if ($('#cutB').checked) out.push({ n: axisVec(a2, -s), d: s * sliderVal('#cutBv', a2) });
  return out;
}
// Hộp cắt quanh SP đang chọn: giữ lại phần bên trong hộp = hộp SP nới ra mỗi phía SEC_M mét
const SEC_M = [0, 0.25, 0.5, 1];
let secBox = 0, topSaved = null;
function boxPlanes() {
  if (!secBox || !current || !V) return [];
  const b = V.boxOf([current.id]); if (!b) return [];
  const m = SEC_M[secBox] / unitF(), out = [];
  for (let ax = 0; ax < 3; ax++) {
    out.push({ n: axisVec(ax, 1), d: -(b.min[ax] - m) });
    out.push({ n: axisVec(ax, -1), d: b.max[ax] + m });
  }
  return out;
}
function showBox() {
  const t = SEC_M[secBox];
  $('#boxBadge').textContent = t ? String(t).replace('.', ',') : ''; $('#boxBadge').classList.toggle('hidden', !t);
  $('#fabBox').classList.toggle('on', !!t);
  $('#fabBox').setAttribute('aria-label', 'Hộp cắt quanh SP: ' + (t ? '±' + t + ' m' : 'tắt'));
}
function applyAllPlanes() { if (V && V.bounds()) V.applyPlanes([...(secBox && current ? [] : floorPlanes()), ...sectionPlanes(), ...boxPlanes()]); updateCutLabels(); }

function setupSectionRanges() { updateCutLabels(); }
const fmt = (v) => (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(2)).replace('.', ',');
function updateCutLabels() {
  if (!V || !V.bounds()) return;
  const [a1, a2] = horizAxes();
  $('#cutHo').textContent = fmt(sliderVal('#cutHv', V.up));
  $('#cutAo').textContent = fmt(sliderVal('#cutAv', a1));
  $('#cutBo').textContent = fmt(sliderVal('#cutBv', a2));
}
function resetCuts() { for (const id of ['#cutH', '#cutA', '#cutB']) $(id).checked = false; applyAllPlanes(); }

function renderFloors() {
  const el = $('#floors');
  el.innerHTML = `<button class="all${activeFloor === -1 ? ' on' : ''}" data-f="-1">Tất cả</button>` +
    S.floors.map((f, i) => `<button class="${activeFloor === i ? 'on' : ''}" data-f="${i}">${esc(f.code)}</button>`).join('');
}

function floorBox(f) {
  const b = CB(); if (!b) return null;
  const min = [...b.min], max = [...b.max];
  min[V.up] = +f.bottom; max[V.up] = +f.top;
  return { min, max };
}

function selectFloor(i) {
  if (!V || !V.bounds()) { toast('Chưa mở mô hình.'); return; }
  if (i >= 0 && (S.floors[i].bottom == null || S.floors[i].top == null)) {
    autoFloors(true);
    if (S.floors[i].bottom == null) { toast(`Chưa có cao độ sàn ${S.floors[i].code}. Vào ☰ › Sàn để đặt.`); openSheet('floor'); return; }
  }
  activeFloor = activeFloor === i ? -1 : i;
  if (current && activeFloor >= 0) {
    const bx = V.boxOf([current.id]), f = S.floors[activeFloor];
    const c = bx ? (bx.min[V.up] + bx.max[V.up]) / 2 : NaN;
    if (!(c >= f.bottom && c < f.top)) clearCurrent();
  }
  renderFloors(); applyAllPlanes();
  if (activeFloor === -1) { V.home(); return; }
  // có viewpoint Navisworks trùng tên sàn → dùng viewpoint đó
  const vi = floorViewIndex(S.floors[activeFloor].code);
  if (!topView && vi >= 0 && V.applyView(vi)) { setTimeout(applyAllPlanes, 50); return; }
  const { R, U } = planAxes();
  V.viewFrom(topView ? 'top' : 'iso', floorBox(S.floors[activeFloor]), R, U);
}
function floorViewIndex(code) {
  const views = V.getViews ? V.getViews() : [];
  const c = norm(code); if (!c) return -1;
  const v = views.find(x => norm(x.name) === c) || views.find(x => x.name.split(/[^a-z0-9]+/i).some(t => norm(t) === c));
  return v ? v.i : -1;
}
function openViews() {
  const views = V?.getViews ? V.getViews() : [];
  if (!views.length) { toast('Mô hình này không có viewpoint lưu sẵn (chỉ có khi mở file .nwd qua Autodesk).'); return; }
  $('#dsTitle').textContent = 'Viewpoint Navisworks';
  $('#dsList').innerHTML = views.map(v => `<button class="d" data-view="${v.i}"><svg class="i"><use href="#i-cam"/></svg><span>${esc(v.name)}</span></button>`).join('');
  $('#dsAdd').parentElement.classList.add('hidden');
  $('#drawSheet').classList.remove('hidden');
}
let topView = false;

function updateElRange() {
  const b = V?.bounds(); if (!b) return;
  $('#elRange').textContent = fmt(b.min[V.up]) + ' đến ' + fmt(b.max[V.up]);
}

// Tự dò sàn theo tên nhóm/đối tượng trong mô hình
function autoFloors(silent) {
  if (!V || !names.length) return;
  const up = V.up; const b = V.bounds();
  const found = [];
  S.floors.forEach((f, i) => {
    const code = norm(f.code); if (!code) return;
    let ids = names.filter(e => e.n === code).map(e => e.id);
    if (!ids.length) ids = names.filter(e => { const t = e.name.toLowerCase().split(/[^a-z0-9]+/i).filter(Boolean); return t[0] && norm(t[0]) === code; }).map(e => e.id);
    if (!ids.length) ids = names.filter(e => e.name.split(/[^a-z0-9]+/i).some(t => norm(t) === code)).map(e => e.id);
    if (!ids.length) return;
    const bx = V.boxOf(ids.slice(0, 3000)); if (!bx) return;
    found.push({ i, bottom: bx.min[up], topRaw: bx.max[up] });
  });
  if (!found.length) { if (!silent) toast('Không thấy tên SCD/CD/WSP/MD trong mô hình. Hãy chia đều hoặc nhập tay.'); return; }
  found.sort((a, b2) => a.bottom - b2.bottom);
  found.forEach((x, k) => {
    const f = S.floors[x.i];
    f.bottom = round(x.bottom);
    f.top = round(k + 1 < found.length ? found[k + 1].bottom : Math.max(x.topRaw, b.max[up]));
  });
  save(); renderFloorRows();
  if (!silent) toast(`Đã dò được ${found.length}/${S.floors.length} sàn theo tên.`);
}
const round = (v) => Math.round(v * 1000) / 1000;

function splitFloors() {
  const b = V?.bounds(); if (!b) return;
  const lo = b.min[V.up], hi = b.max[V.up], n = S.floors.length, h = (hi - lo) / n;
  S.floors.forEach((f, i) => { f.bottom = round(lo + h * i); f.top = round(lo + h * (i + 1)); });
  save(); renderFloorRows(); applyAllPlanes();
}

function renderFloorRows() {
  const el = $('#floorRows');
  el.innerHTML = S.floors.map((f, i) => `
    <div class="frow" data-i="${i}">
      <label class="code">Tên sàn<input data-k="code" value="${esc(f.code)}"></label>
      <label>Đáy<input data-k="bottom" inputmode="decimal" value="${f.bottom ?? ''}"></label>
      <label>Đỉnh<input data-k="top" inputmode="decimal" value="${f.top ?? ''}"></label>
      <button class="del" data-act="del" aria-label="Xoá sàn"><svg class="i"><use href="#i-trash"/></svg></button>
      <div class="acts"><button class="btn" data-act="bot">Đáy = vật chọn</button><button class="btn" data-act="top">Đỉnh = vật chọn</button></div>
    </div>`).join('');
  renderFloors();
  if (S.color === 'floor' && V?.pack) applyColor();
}

// ================= Bản vẽ PDF =================
async function loadPdfs() { pdfs = (await pdfAll()).sort((a, b) => a.name.localeCompare(b.name)); renderPdfList(); updateDrawBox(); }
function pdfsFor(name) {
  const n = norm(name); if (!n) return [];
  return pdfs.filter(p => {
    if ((p.links || []).some(l => norm(l) === n)) return true;
    const fn = norm(p.name.replace(/\.pdf$/i, ''));
    return n.length >= 3 && (fn.includes(n) || (fn.length >= 3 && n.includes(fn)));
  });
}
async function addPdfs(files, linkTo) {
  for (const f of files) {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    await pdfPut({ id, name: f.name, blob: f, links: linkTo ? [linkTo] : [], added: Date.now() });
  }
  await loadPdfs();
  toast(`Đã thêm ${files.length} bản vẽ${linkTo ? ' cho ' + linkTo : ''}.`);
}
function renderPdfList() {
  const el = $('#pdfList');
  if (!pdfs.length) { el.innerHTML = '<div class="empty">Chưa có bản vẽ nào.</div>'; return; }
  el.innerHTML = pdfs.map(p => `
    <div class="pi" data-id="${p.id}">
      <div class="pt"><b>${esc(p.name)}</b><button class="open" data-act="open">Xem</button><button data-act="del" aria-label="Xoá"><svg class="i"><use href="#i-trash"/></svg></button></div>
      <div class="lab">Gắn với SP (cách nhau bằng dấu phẩy)</div>
      <input data-act="links" value="${esc((p.links || []).join(', '))}" placeholder="VD: P-101A, P-101B">
    </div>`).join('');
}
function updateDrawBox() {
  const list = current ? pdfsFor(current.name) : [];
  $('#dockTitle').textContent = current ? current.name : 'Công cụ';
  $('#drawSub').textContent = current ? (list.length ? list.length + ' bản vẽ · chạm để xem' : 'Chưa có bản vẽ') : 'Sàn, góc nhìn, mặt cắt, bản vẽ';
  $('#drawCount').textContent = list.length;
  $('#drawCount').classList.toggle('hidden', !list.length);
  $('#drawBox').classList.toggle('has', list.length > 0);
  $('#drawBtnTx').textContent = list.length ? `Bản vẽ (${list.length})` : (current ? 'Thêm bản vẽ' : 'Bản vẽ');
}
function openDrawSheet() {
  const list = current ? pdfsFor(current.name) : pdfs;
  if (current && list.length === 1) { openPdf(list[0]); return; }
  $('#dsTitle').textContent = current ? 'Bản vẽ · ' + current.name : 'Tất cả bản vẽ';
  $('#dsList').innerHTML = list.length ? list.map(p => `<button class="d" data-id="${p.id}"><svg class="i"><use href="#i-doc"/></svg><span>${esc(p.name)}</span></button>`).join('')
    : `<div class="empty">${current ? 'SP này chưa có bản vẽ.' : 'Chưa có bản vẽ. Chọn một SP rồi thêm PDF.'}</div>`;
  $('#dsAdd').parentElement.classList.remove('hidden');
  $('#dsAddTx').textContent = current ? 'Thêm PDF cho ' + current.name : 'Thêm PDF';
  $('#drawSheet').classList.toggle('hidden');
}

// --- trình xem PDF (pdf.js) ---
let pv = { doc: null, zoom: 1, url: null, rendered: new Map(), obs: null };
async function openPdf(p) {
  $('#drawSheet').classList.add('hidden');
  if (!window.pdfjsLib) { toast('Đang tải trình đọc PDF, thử lại sau giây lát.'); return; }
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  $('#pdfView').classList.remove('hidden'); $('#pvName').textContent = p.name;
  if (pv.url) URL.revokeObjectURL(pv.url);
  pv.url = URL.createObjectURL(p.blob);
  $('#pvBody').innerHTML = '<div class="empty" style="color:#cbd5df">Đang mở…</div>';
  try {
    pv.doc = await pdfjsLib.getDocument({ data: await p.blob.arrayBuffer() }).promise;
    pv.zoom = 1; layoutPdf();
  } catch (e) { $('#pvBody').innerHTML = '<div class="empty" style="color:#cbd5df">Không mở được file PDF.</div>'; }
}
async function layoutPdf() {
  const body = $('#pvBody'); body.innerHTML = '';
  pv.rendered = new Map(); pv.obs?.disconnect();
  const w = Math.min(body.clientWidth - 16, 1100) * pv.zoom;
  $('#pvZoom').textContent = Math.round(pv.zoom * 100) + '%';
  pv.obs = new IntersectionObserver((ents) => { for (const en of ents) if (en.isIntersecting) renderPage(en.target); }, { root: body, rootMargin: '600px 0px' });
  for (let i = 1; i <= pv.doc.numPages; i++) {
    const page = await pv.doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const d = document.createElement('div'); d.className = 'pg'; d.dataset.p = i;
    d.style.width = w + 'px'; d.style.height = (w * vp.height / vp.width) + 'px';
    body.appendChild(d); pv.obs.observe(d);
  }
}
async function renderPage(div) {
  const i = +div.dataset.p; if (pv.rendered.has(i)) return; pv.rendered.set(i, true);
  const page = await pv.doc.getPage(i);
  const w = div.clientWidth; const dpr = Math.min(devicePixelRatio || 1, 2.5);
  const vp = page.getViewport({ scale: (w / page.getViewport({ scale: 1 }).width) * dpr });
  const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  div.appendChild(c);
  await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
}
function zoomPdf(f) {
  if (!pv.doc) return;
  const body = $('#pvBody'); const ry = body.scrollTop / Math.max(1, body.scrollHeight);
  pv.zoom = Math.max(0.5, Math.min(5, pv.zoom * f)); layoutPdf().then(() => { body.scrollTop = ry * body.scrollHeight; });
}

// ================= Ngăn kéo =================
function openSheet(tab) {
  $('#sheet').classList.remove('hidden'); $('#sheetBg').classList.remove('hidden');
  if (tab) switchTab(tab);
}
function closeSheet() { $('#sheet').classList.add('hidden'); $('#sheetBg').classList.add('hidden'); }
function switchTab(t) {
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('[data-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== t));
  if (t === 'floor') { renderFloorRows(); updateElRange(); }
}
function refreshApsState() {
  const ok = APS.isLoggedIn();
  if (!S.apsClient) $('#apsCfg').open = true;
  $('#apsState').textContent = ok ? 'Đã đăng nhập' : 'Chưa đăng nhập';
  $('#apsState').classList.toggle('ok', ok);
  $('#btnApsLogin').textContent = ok ? 'Đăng xuất' : 'Đăng nhập Autodesk';
}

// ================= Chỉ đường đến SP =================
let route = null;   // { start, pts, steps, total, target }
let curBox = null;
let stairCache = null;

function unitF() { const b = V && CB(); if (!b) return 1; const d = Math.hypot(...b.max.map((v, i) => v - b.min[i])); return d > 3000 ? 0.001 : 1; }
const fmtM = (v) => { const m = v * unitF(); return (m < 10 ? m.toFixed(1) : Math.round(m).toString()).replace('.', ',') + ' m'; };
const floorAt = (el) => { const f = S.floors.find(f => f.bottom != null && f.top != null && el >= f.bottom - 0.5 / unitF() && el < f.top); return f ? f.code : null; };

function findStairs() {
  if (stairCache) return stairCache;
  const uf = unitF(), out = [];
  const re = /(^|[^a-z])(stair|stairs|ladder|cau thang|thang day|thang leo|cau thang|escalier)([^a-z]|$)/;
  for (const e of names) {
    const t = e.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
    if (!re.test(' ' + t + ' ') || /rail|lan can|tay vin/.test(t)) continue;
    const b = V.boxOf([e.id]); if (!b) continue;
    if (b.max[V.up] - b.min[V.up] < 1.5 / uf) continue;
    out.push({ id: e.id, name: e.name, b });
    if (out.length > 400) break;
  }
  return (stairCache = out);
}

function buildRoute(start) {
  if (!current || !V) return;
  const b = V.boxOf([current.id]); if (!b) return;
  const up = V.up, [a1, a2] = horizAxes(), uf = unitF();
  const all = V.bounds(); const diag = Math.hypot(...all.max.map((v, i) => v - all.min[i]));
  const lift = diag * 0.003;
  const sE = start[up], tE = b.min[up];
  const tc = [0, 1, 2].map(i => (b.min[i] + b.max[i]) / 2);
  const at = (p, el) => { const q = [...p]; q[up] = el; return q; };
  const clampTo = (p) => { const q = [...p]; for (const a of [a1, a2]) q[a] = Math.min(Math.max(q[a], b.min[a]), b.max[a]); return q; };
  // đường chữ L theo hai trục ngang, đi trục dài trước
  const L = (p, q, el) => {
    const d1 = Math.abs(q[a1] - p[a1]), d2 = Math.abs(q[a2] - p[a2]);
    const c = [...p]; if (d1 >= d2) c[a1] = q[a1]; else c[a2] = q[a2];
    return [at(p, el), at(c, el), at(q, el)];
  };
  // điểm cuối: mép SP gần nhất theo hướng tới
  const toTarget = (p, el) => {
    const l = L(p, tc, el); l[2] = at(clampTo(l[1]), el);
    // nếu góc rẽ đã nằm trong SP thì bỏ đoạn cuối
    return l;
  };
  let pts = []; const stairs = [];
  const same = Math.abs(tE - sE) < 1.2 / uf;
  if (same) pts = toTarget(start, sE);
  else {
    // đi qua một hoặc nhiều cầu thang cho tới cao độ của SP
    const tol = 1 / uf, hd = (p, q) => Math.hypot(p[a1] - q[a1], p[a2] - q[a2]);
    let cur = start, el = sE; const used = [];
    for (let hop = 0; hop < 8 && Math.abs(el - tE) > tol; hop++) {
      const goUp = tE > el; let best = null;
      for (const st of findStairs()) {
        if (used.includes(st.id)) continue;
        if (st.b.min[up] > el + tol || st.b.max[up] < el - tol) continue;
        const reach = goUp ? Math.min(st.b.max[up], tE) : Math.max(st.b.min[up], tE);
        const gain = goUp ? reach - el : el - reach;
        if (gain < tol) continue;
        const c = [0, 1, 2].map(i => (st.b.min[i] + st.b.max[i]) / 2);
        const sc = -gain * 3 + hd(cur, c) + hd(c, tc);
        if (!best || sc < best.sc) best = { ...st, c, sc, reach };
      }
      if (!best) break;
      used.push(best.id); stairs.push(best);
      pts.push(...L(cur, best.c, el), at(best.c, best.reach));
      cur = best.c; el = best.reach;
    }
    if (Math.abs(el - tE) <= tol) pts.push(...toTarget(cur, tE));
    else { const l = toTarget(cur, el); pts.push(...l, at(l[2], tE)); }
  }
  pts = pts.map(p => { const q = [...p]; q[up] += lift; return q; });
  // bỏ điểm trùng
  const P = [pts[0]];
  for (const p of pts.slice(1)) { const l = P[P.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1], p[2] - l[2]) > 1e-3 * diag) P.push(p); }

  // hướng dẫn từng bước
  const steps = []; let total = 0, vert = 0, vi = 0;
  for (let i = 1; i < P.length; i++) {
    const d = P[i].map((v, k) => v - P[i - 1][k]);
    const hl = Math.hypot(d[a1], d[a2]), vl = Math.abs(d[up]);
    total += Math.hypot(hl, vl);
    if (Math.hypot(hl, vl) < 0.5 / uf) continue;
    if (vl > hl) {
      vert += vl;
      const f = floorAt(P[i][up] - lift);
      const st = stairs[vi++];
      steps.push(`${d[up] > 0 ? 'Lên' : 'Xuống'} ${fmtM(vl)}${st ? ' bằng ' + st.name : ''}${f ? ' tới sàn ' + f : ''}`);
    } else {
      const ax = Math.abs(d[a1]) >= Math.abs(d[a2]) ? a1 : a2;
      const info = V.axisInfo(ax); const sg = Math.sign(d[ax]) * info.flip;
      steps.push(`Đi theo hướng ${info.name}${sg > 0 ? '+' : '−'} ${fmtM(hl)}`);
    }
  }
  steps.push(`Tới SP (chấm cam)`);
  // các chặng dài ≥ 0,5 m, đánh số khớp với danh sách bước
  const legs = []; let li = 0;
  for (let i = 1; i < P.length; i++) {
    const d = P[i].map((v, k) => v - P[i - 1][k]); const hl = Math.hypot(d[a1], d[a2]), vl = Math.abs(d[up]);
    if (Math.hypot(hl, vl) < 0.5 / uf) continue;
    legs.push({ a: P[i - 1], b: P[i], n: ++li, txt: vl > hl ? (d[up] > 0 ? '↑ ' : '↓ ') + fmtM(vl) : fmtM(hl) });
  }
  const fs = floorAt(sE), ft = floorAt(tE);
  route = { start, pts: P, legs, steps, total, target: current.id, stair: stairs.length > 0, from: fs, to: ft, multi: !same };
  if (!same && activeFloor !== -1) { activeFloor = -1; renderFloors(); applyAllPlanes(); }
  V.clearRoute?.(); routeKey = '';
  renderRoute();
}

function renderRoute() {
  const box = $('#route');
  if (!route) { box.classList.add('hidden'); return; }
  $('#rTitle').textContent = 'Đến ' + shortName(current.name);
  const floorTxt = route.multi ? ` · ${route.from || '?'} → ${route.to || '?'}` : (route.to ? ' · sàn ' + route.to : '');
  $('#rSub').textContent = fmtM(route.total) + floorTxt + (route.multi && !route.stair ? ' · chưa thấy cầu thang trong mô hình' : '');
  $('#rSteps').innerHTML = route.steps.map((t, i) => i < route.steps.length - 1 ? `<li><b>${i + 1}.</b> ${esc(t)}</li>` : `<li>${esc(t)}</li>`).join('');
  box.classList.remove('hidden');
}

function clearRoute() {
  const had = route; route = null; walk = null; V?.clearRoute?.(); renderRoute();
  $('#routeSvg').classList.add('hidden'); $('#routeSvg').innerHTML = ''; routeKey = '';
  $('#fabRoute').classList.remove('on');
  if (had && routeTop != null) { routeTop = null; applyAllPlanes(); }
}

function startRoute() {
  if (!current || !V) { toast('Chọn một SP trước.'); return; }
  if (route) { clearRoute(); return; }       // bấm lần nữa để tắt
  const sb = V.boxOf([current.id]); if (!sb) return;
  toggleDock(false);
  const up = V.up, uf = unitF();
  const ce = (sb.min[up] + sb.max[up]) / 2;
  // sàn chứa SP: cắt bỏ phần phía trên để thấy mặt sàn
  let fi = S.floors.findIndex(f => f.bottom != null && f.top != null && ce >= f.bottom && ce < f.top);
  if (fi < 0 && S.floors.some(f => f.bottom == null)) { autoFloors(true); fi = S.floors.findIndex(f => f.bottom != null && f.top != null && ce >= f.bottom && ce < f.top); }
  let box;
  if (fi >= 0) { activeFloor = fi; routeTop = null; box = floorBox(S.floors[fi]); }
  else { activeFloor = -1; routeTop = sb.max[up] + 2.5 / uf; box = CB(); box = { min: [...box.min], max: [...box.max] }; box.max[up] = routeTop; }
  renderFloors(); applyAllPlanes();
  const { R, U } = planAxes();
  // điểm đầu: mép phải dưới của giàn (theo hướng nhìn mặt bằng), ở cao độ của SP
  const all = CB(), start = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const span = all.max[k] - all.min[k], ins = span * 0.015;
    if (R[k]) start[k] = R[k] > 0 ? all.max[k] - ins : all.min[k] + ins;
    else if (U[k]) start[k] = U[k] > 0 ? all.min[k] + ins : all.max[k] - ins;
  }
  start[up] = sb.min[up];
  buildRoute(start);
  $('#fabRoute').classList.add('on');
  // khung mặt bằng ôm trọn điểm đầu, đường đi và SP, chừa lề để thấy xung quanh
  const fb = { min: [...route.pts[0]], max: [...route.pts[0]] };
  for (const p of [...route.pts, sb.min, sb.max]) for (let k = 0; k < 3; k++) { fb.min[k] = Math.min(fb.min[k], p[k]); fb.max[k] = Math.max(fb.max[k], p[k]); }
  const hs = Math.max(...horizAxes().map(k => fb.max[k] - fb.min[k]), 6 / uf);
  // chừa thêm lề phía trên màn hình (thẻ chỉ đường nằm ở trên) để không che điểm đến
  for (const k of horizAxes()) {
    if (U[k] > 0) { fb.max[k] += hs * 0.42; fb.min[k] -= hs * 0.16; }
    else if (U[k] < 0) { fb.min[k] -= hs * 0.42; fb.max[k] += hs * 0.16; }
    else { fb.min[k] -= hs * 0.16; fb.max[k] += hs * 0.16; }
  }
  fb.min[up] = box.min[up]; fb.max[up] = box.max[up];
  V.viewFrom('top', fb, R, U);
}
function routeBox() {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of route.pts) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
  return { min, max };
}

let walk = null;

// Mũi tên ở mép màn hình chỉ về SP khi SP nằm ngoài khung nhìn
let routeKey = '';
function drawRouteSvg() {
  const svg = $('#routeSvg');
  if (!route || !V?.project || !$('#pdfView').classList.contains('hidden')) { if (!svg.classList.contains('hidden')) svg.classList.add('hidden'); return; }
  const pr = (p) => V.project(p);
  const pts = route.pts.map(pr);
  if (pts.some(q => !q.front)) { svg.classList.add('hidden'); return; }
  const key = pts.map(q => (q.x | 0) + ',' + (q.y | 0)).join(' ') + '|' + pts[0].w + 'x' + pts[0].h;
  svg.classList.remove('hidden');
  if (key === routeKey) return;
  routeKey = key;
  const r = (V.container || $('#stage')).getBoundingClientRect();
  const X = (q) => (q.x + r.left).toFixed(1), Y = (q) => (q.y + r.top).toFixed(1);
  const line = pts.map(q => X(q) + ',' + Y(q)).join(' ');
  let h = `<polyline class="cas" points="${line}"/><polyline class="ln" points="${line}"/>`;
  // mũi tên nhỏ + số chặng và độ dài ở giữa mỗi chặng
  for (const L of route.legs) {
    const a = pr(L.a), b = pr(L.b), dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    const mx = (a.x + b.x) / 2 + r.left, my = (a.y + b.y) / 2 + r.top;
    if (len < 18) continue;
    const ang = Math.atan2(dy, dx) * 180 / Math.PI;
    if (len < 70) { h += `<path class="ar" d="M5 0 L-4 -4.5 L-4 4.5 Z" transform="translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${ang.toFixed(1)})"/>`; continue; }
    // nhãn đặt lệch sang một bên đường để không che nét
    const nx = -dy / len, ny = dx / len, off = 16;
    const tw = 26 + L.txt.length * 7.2;
    // tránh đè lên nhãn tên SP / điểm đầu
    const e1 = pts[pts.length - 1], s1 = pts[0];
    const nm = shortName(current ? current.name : 'SP'), ew = 16 + nm.length * 7.6;
    const eB = !(e1.y < s1.y);   // nhãn SP nằm dưới điểm nếu SP ở dưới điểm đầu (giống phần vẽ nhãn bên dưới)
    const tags = [[e1.x, e1.y + (eB ? 28 : -28), ew], [s1.x, s1.y + (eB ? -28 : 28), 90], [e1.x, e1.y, 40], [s1.x, s1.y, 30]];
    const bad = (cx, cy) => tags.some(([x, y, w]) => Math.abs(cx - r.left - x) < (w + tw) / 2 + 4 && Math.abs(cy - r.top - y) < 27);
    let sg = 1; if (bad(mx + nx * off, my + ny * off)) sg = bad(mx - nx * off, my - ny * off) ? 0 : -1;
    if (!sg) { h += `<path class="ar" d="M5 0 L-4 -4.5 L-4 4.5 Z" transform="translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${ang.toFixed(1)})"/>`; continue; }
    const lx = mx + nx * off * sg, ly = my + ny * off * sg;
    h += `<path class="ar" d="M5 0 L-4 -4.5 L-4 4.5 Z" transform="translate(${mx.toFixed(1)} ${my.toFixed(1)}) rotate(${ang.toFixed(1)})"/>`;
    h += `<g class="pill" transform="translate(${(lx - tw / 2).toFixed(1)} ${(ly - 11).toFixed(1)})"><rect width="${tw.toFixed(0)}" height="22" rx="11"/><circle class="no" cx="11" cy="11" r="8"/><text class="not" x="11" y="15" text-anchor="middle">${L.n}</text><text x="23" y="15.5">${esc(L.txt)}</text></g>`;
  }
  // điểm đầu (xanh lá) và SP (cam), có nhãn chữ
  const s0 = pts[0], e0 = pts[pts.length - 1];
  const tag = (q, cls, label, below) => {
    const w = 16 + label.length * 7.6, x = q.x + r.left - w / 2, y = q.y + r.top + (below ? 16 : -40);
    return `<g class="tag ${cls}"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(0)}" height="24" rx="7"/><text x="${(q.x + r.left).toFixed(1)}" y="${(y + 16.5).toFixed(1)}" text-anchor="middle">${esc(label)}</text></g>`;
  };
  const name = current ? current.name : 'SP';
  const short = shortName(name);
  const endBelow = e0.y < s0.y ? false : true;
  h += `<g class="st"><circle cx="${X(s0)}" cy="${Y(s0)}" r="9"/></g>` + tag(s0, 'st', 'Điểm đầu', !endBelow);
  h += `<g class="en"><circle class="pulse" cx="${X(e0)}" cy="${Y(e0)}" r="17"/><circle cx="${X(e0)}" cy="${Y(e0)}" r="9"/></g>` + tag(e0, 'en', short, endBelow);
  svg.innerHTML = h;
}

function edgeLoop() {
  requestAnimationFrame(edgeLoop);
  drawRouteSvg();
  const pin = $('#spPin');
  if (topSaved && current && curBox && V?.project) {
    const pr = V.project(curBox.min.map((v, i) => (v + curBox.max[i]) / 2));
    pin.style.transform = `translate(${pr.x - 22}px, ${pr.y - 22}px)`; pin.classList.remove('hidden');
  } else pin.classList.add('hidden');
  const el = $('#edgeArrow');
  if (walk || !current || !curBox || !V?.project || $('#pdfView').classList.contains('hidden') === false) { el.classList.add('hidden'); return; }
  const c = curBox.min.map((v, i) => (v + curBox.max[i]) / 2);
  const pr = V.project(c);
  const m = 46;
  const inside = pr.front && pr.x > m && pr.x < pr.w - m && pr.y > m + 60 && pr.y < pr.h - m - 70;
  if (inside) { el.classList.add('hidden'); return; }
  let dx = pr.x - pr.w / 2, dy = pr.y - pr.h / 2;
  if (!pr.front) { dx = -dx; dy = -dy; }
  if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
  const hw = pr.w / 2 - m, hh = pr.h / 2 - m - 60;
  const k = Math.min(hw / Math.abs(dx || 1e-6), hh / Math.abs(dy || 1e-6));
  const x = pr.w / 2 + dx * k, y = pr.h / 2 + dy * k;
  el.style.transform = `translate(${x - 18}px, ${y - 18}px)`;
  el.querySelector('svg').style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
  el.classList.remove('hidden');
}

// ================= Hộp công cụ & điều hướng =================
function toggleDock(open) {
  const d = $('#dock'); const o = open ?? !d.classList.contains('open');
  d.classList.toggle('open', o);
  $('#dockBody').classList.toggle('hidden', !o);
  $('#dockHead').setAttribute('aria-expanded', String(o));
}
const NAV_LABEL = { orbit: 'Orbit', pan: 'Kéo' };
// Tô màu mô hình: theo loại vật / theo sàn / màu gốc (đã cân sáng)
function applyColor(m) {
  if (m) { S.color = m; save(); }
  m = S.color || 'type';
  $$('#colorSeg button').forEach(b => { b.classList.toggle('on', b.dataset.col === m); b.setAttribute('aria-checked', String(b.dataset.col === m)); });
  const sec = $('#colorSec');
  if (!V?.setColorMode) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  if (m === 'floor' && !S.floors.some(f => f.bottom != null && f.top != null)) toast('Chưa có cao độ sàn. Vào ☰ › Sàn để dò hoặc chia đều.');
  const lg = V.setColorMode(m, S.floors) || [];
  $('#legend').innerHTML = m === 'orig' ? '' : lg.slice(0, 10).map(x => `<span><i style="background:#${x.hex.toString(16).padStart(6, '0')}"></i>${esc(x.label)}</span>`).join('');
}

function setNav(m) {
  if (!NAV_LABEL[m]) m = 'orbit';
  S.nav = m; save();
  $('#fabNavTx').textContent = NAV_LABEL[m];
  $('#fabNav use').setAttribute('href', m === 'pan' ? '#i-pan' : '#i-orbit');
  $('#fabNav').setAttribute('aria-label', m === 'pan' ? 'Kéo (bấm để đổi sang Orbit)' : 'Orbit (bấm để đổi sang Kéo)');
  V?.setNavMode?.(m);
}
function hookViewer() {
  if (!V) return;
  V.onPivot = (ok) => toast(ok === false ? 'Không chạm trúng vật nào, thử lại.' : 'Đã đặt tâm xoay', 1500);
  V.setNavMode?.(NAV_LABEL[S.nav] ? S.nav : 'orbit');
}

// ================= Gắn sự kiện =================
function bind() {
  $('#btnMenu').onclick = () => openSheet();
  $('#sheetClose').onclick = closeSheet; $('#sheetBg').onclick = closeSheet;
  $$('.tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));

  openSearch = (o) => {
    $('#top').classList.toggle('open', o); $('#searchForm').classList.toggle('hidden', !o);
    $('#btnSearch').setAttribute('aria-expanded', String(o));
    if (o) setTimeout(() => $('#q').focus(), 30); else { $('#results').classList.add('hidden'); $('#q').blur(); }
  };
  $('#btnSearch').onclick = () => openSearch(true);
  $('#btnSearchClose').onclick = () => { $('#q').value = ''; openSearch(false); };
  $('#searchForm').onsubmit = (e) => { e.preventDefault(); $('#q').blur(); doSearch($('#q').value); };
  let tmr; $('#q').oninput = () => { clearTimeout(tmr); const v = $('#q').value; if (!v.trim()) { $('#results').classList.add('hidden'); return; } tmr = setTimeout(() => doSearch(v, false), 220); };
  $('#q').onfocus = () => { if ($('#q').value.trim() && names.length) doSearch($('#q').value, false); };
  $('#results').onclick = (e) => {
    const b = e.target.closest('button.r'); if (!b) return;
    const en = names.find(x => x.id === b.dataset.id); if (!en) return;
    $$('#results .r').forEach(x => x.classList.toggle('cur', x === b));
    focusEntry(en);
    $('#results').classList.add('hidden'); openSearch(false);
  };
  let mvT;
  const moving = (on) => { clearTimeout(mvT); if (on) document.body.classList.add('moving'); else mvT = setTimeout(() => document.body.classList.remove('moving'), 350); };
  for (const el of [$('#stage'), $('#apsStage')]) {
    el.addEventListener('pointerdown', () => moving(true), true);
    el.addEventListener('wheel', () => { moving(true); moving(false); }, { passive: true, capture: true });
  }
  for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => moving(false), true);
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#top')) $('#results').classList.add('hidden'); });
  $('#btnMic').onclick = startVoice; $('#listenStop').onclick = () => rec?.stop();

  $('#btnSelClear').onclick = clearCurrent;
  $('#btnSelFit').onclick = () => current && V.focus([current.id]);

  $('#floors').onclick = (e) => { const b = e.target.closest('button'); if (b) selectFloor(+b.dataset.f); };
  $('#tHome').onclick = () => { activeFloor = -1; renderFloors(); resetCuts(); V?.home(); };
  $('#tTop').onclick = () => { topView = true; $('#tTop').classList.add('on'); $('#tIso').classList.remove('on'); if (V) { const { R, U } = planAxes(); V.viewFrom('top', activeFloor >= 0 ? floorBox(S.floors[activeFloor]) : null, R, U); } };
  $('#tIso').onclick = () => { topView = false; $('#tIso').classList.add('on'); $('#tTop').classList.remove('on'); V?.viewFrom('iso', activeFloor >= 0 ? floorBox(S.floors[activeFloor]) : null); };
  $('#tSection').onclick = () => { const o = $('#sectionPanel').classList.toggle('hidden'); $('#tSection').setAttribute('aria-expanded', String(!o)); };
  $('#tGhost').classList.toggle('on', S.ghost); $('#tGhost').setAttribute('aria-checked', String(S.ghost));
  $('#tGhost').onclick = () => { S.ghost = !S.ghost; save(); $('#tGhost').classList.toggle('on', S.ghost); $('#tGhost').setAttribute('aria-checked', String(S.ghost)); V?.setGhost(S.ghost); };
  $('#dockHead').onclick = () => toggleDock();
  // làm mờ vật khác: bấm để xoay vòng 0 → 50 → 100%
  const showFade = () => { const v = S.fade || 0; $('#fadeBadge').textContent = v + '%'; $('#fadeBadge').classList.toggle('hidden', !v); $('#fabFade').classList.toggle('on', v > 0); $('#fabFade').setAttribute('aria-label', 'Làm mờ vật khác: ' + v + '%'); };
  if (![0, 100].includes(S.fade)) S.fade = 0;
  showFade(); showBox();
  $('#fabBox').onclick = () => { if (!current) return; secBox = (secBox + 1) % SEC_M.length; showBox(); applyAllPlanes(); toast(secBox ? `Hộp cắt quanh SP: ±${String(SEC_M[secBox]).replace('.', ',')} m` : 'Tắt hộp cắt', 1200); };
  // Toàn cảnh giàn nhìn từ trên: chỉ hiện kết cấu giàn chứa SP, cạnh dài nằm ngang; bấm lại → về góc cũ
  $('#fabTop').onclick = () => {
    if (!V) return;
    if (topSaved) { const c = topSaved; exitTop(); V.restoreCam(c); return; }
    const rs = V.rigStructure?.(current ? current.id : null);
    const box = rs?.box || CB(); if (!box) return;
    topSaved = V.getCam(); $('#fabTop').classList.add('on');
    if (rs) V.showOnly(rs.keep);
    V.applyPlanes([]);                       // bỏ tạm mặt cắt / hộp cắt để thấy cả giàn
    const { R, U } = planAxes(box);
    V.planView(box, R, U);
    toast(current ? 'Toàn cảnh giàn — vòng cam là SP' : 'Toàn cảnh giàn', 1500);
  };
  $('#fabFade').onclick = () => { S.fade = S.fade ? 0 : 100; save(); showFade(); V?.setFade?.(S.fade / 100); toast(S.fade ? `Làm mờ vật khác ${S.fade}%` : 'Hiện bình thường', 1200); };
  $('#rClear').onclick = clearRoute;
  $('#rToggle').onclick = () => { const o = $('#rSteps').classList.toggle('hidden'); $('#rToggle').setAttribute('aria-expanded', String(!o)); };
  $('#edgeArrow').onclick = () => current && V.focus([current.id]);
  $('#colorSeg').onclick = (e) => { const b = e.target.closest('button[data-col]'); if (b) applyColor(b.dataset.col); };
  $('#fabNav').onclick = () => { const m = S.nav === 'pan' ? 'orbit' : 'pan'; setNav(m); toast(m === 'pan' ? 'Kéo: rê để dời khung nhìn' : 'Orbit: rê để xoay quanh tâm', 1500); };
  $('#tPivot').onclick = () => { if (!V?.armPivot) return; V.armPivot(); toggleDock(false); toast('Chạm vào điểm muốn làm tâm xoay', 2500); };
  for (const id of ['#cutH', '#cutA', '#cutB', '#cutHv', '#cutAv', '#cutBv']) $(id).addEventListener('input', () => {
    if (id.endsWith('v')) $(id.slice(0, -1)).checked = true;
    applyAllPlanes();
  });
  $('#cutFlip').onclick = () => { cut.flip = !cut.flip; applyAllPlanes(); };
  $('#cutReset').onclick = resetCuts;

  // mô hình
  $('#fileModel').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; closeSheet(); if (/\.nw[dcf]$/i.test(f.name)) uploadNwd(f); else openThreeFile(f); };
  for (const r of $$('input[name=q]')) { r.checked = r.value === S.quality; r.onchange = () => { S.quality = r.value; save(); toast('Đã đổi. Chọn lại file FBX để áp dụng.'); }; }
  $('#btnDemo').onclick = () => { closeSheet(); openDemo(); };
  $('#btnFlip').onclick = () => { if (V?.kind !== 'three') { toast('Chỉ dùng cho file FBX/GLB/OBJ.'); return; } V.flipUp(); S.flip = !!V.root.rotation.x; save(); updateElRange(); applyAllPlanes(); };
  $('#redir').textContent = APS.redirectUri();
  $('#copyRedir').onclick = () => navigator.clipboard?.writeText(APS.redirectUri()).then(() => toast('Đã sao chép.'));
  $('#apsClient').value = S.apsClient; $('#apsUrn').value = S.apsUrn;
  $('#apsClient').onchange = () => { S.apsClient = $('#apsClient').value.trim(); save(); };
  $('#apsSecret').value = S.apsSecret;
  $('#apsSecret').onchange = () => { S.apsSecret = $('#apsSecret').value.trim(); save(); };
  $('#btnApsLogin').onclick = () => {
    if (APS.isLoggedIn()) { APS.logout(); refreshApsState(); return; }
    apsLogin();
  };
  $('#fileNwd').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; if (/\.(fbx|glb|gltf|obj)$/i.test(f.name)) { closeSheet(); openThreeFile(f); } else uploadNwd(f); };
  $('#btnOpenUrn').onclick = () => { const u = $('#apsUrn').value.trim(); if (u) { closeSheet(); openUrn(u); } };

  // sàn
  $('#btnAutoFloor').onclick = () => { autoFloors(false); applyAllPlanes(); };
  $('#btnSplitFloor').onclick = splitFloors;
  $('#btnAddFloor').onclick = () => { S.floors.push({ code: 'Sàn ' + (S.floors.length + 1) }); save(); renderFloorRows(); };
  $('#floorRows').addEventListener('change', (e) => {
    const inp = e.target.closest('input'); if (!inp) return;
    const f = S.floors[+inp.closest('.frow').dataset.i]; const k = inp.dataset.k;
    if (k === 'code') f.code = inp.value.trim() || f.code;
    else { const v = parseFloat(inp.value.replace(',', '.')); f[k] = isNaN(v) ? null : v; }
    save(); renderFloors(); applyAllPlanes();
    if (S.color === 'floor') applyColor();
  });
  $('#floorRows').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const i = +b.closest('.frow').dataset.i;
    if (b.dataset.act === 'del') { S.floors.splice(i, 1); if (activeFloor >= S.floors.length) activeFloor = -1; save(); renderFloorRows(); applyAllPlanes(); return; }
    if (!current) { toast('Đóng bảng, chạm chọn một vật (ví dụ tấm sàn) trong 3D rồi quay lại.'); return; }
    const bx = V.boxOf([current.id]); if (!bx) return;
    if (b.dataset.act === 'bot') S.floors[i].bottom = round(bx.min[V.up]); else S.floors[i].top = round(bx.max[V.up]);
    save(); renderFloorRows(); applyAllPlanes();
  });

  // pdf
  $('#filePdf').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) addPdfs(fs, null); };
  $('#pdfList').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const p = pdfs.find(x => x.id === b.closest('.pi').dataset.id);
    if (b.dataset.act === 'open') { closeSheet(); openPdf(p); }
    if (b.dataset.act === 'del' && confirm('Xoá bản vẽ ' + p.name + '?')) { await pdfDel(p.id); loadPdfs(); }
  });
  $('#pdfList').addEventListener('change', async (e) => {
    const i = e.target.closest('input[data-act="links"]'); if (!i) return;
    const p = pdfs.find(x => x.id === i.closest('.pi').dataset.id);
    p.links = i.value.split(',').map(s => s.trim()).filter(Boolean); await pdfPut(p); updateDrawBox();
  });
  $('#drawBox').onclick = () => { if (current && !pdfsFor(current.name).length) { $('#dsAdd').click(); return; } openDrawSheet(); };
  $('#dsClose').onclick = () => $('#drawSheet').classList.add('hidden');
  $('#dsList').onclick = (e) => {
    const b = e.target.closest('.d'); if (!b) return;
    if (b.dataset.view != null) { V.applyView(+b.dataset.view); $('#drawSheet').classList.add('hidden'); return; }
    openPdf(pdfs.find(p => p.id === b.dataset.id));
  };
  $('#tViews').onclick = openViews;
  $('#dsAdd').onchange = async (e) => { const fs = [...e.target.files]; e.target.value = ''; if (!fs.length) return; await addPdfs(fs, current?.name || null); $('#drawSheet').classList.add('hidden'); };
  $('#pvClose').onclick = () => { $('#pdfView').classList.add('hidden'); pv.obs?.disconnect(); };
  $('#pvIn').onclick = () => zoomPdf(1.25); $('#pvOut').onclick = () => zoomPdf(0.8);
  $('#pvExt').onclick = () => pv.url && window.open(pv.url, '_blank');
  let lastTap = 0;
  $('#pvBody').addEventListener('pointerup', () => { const t = Date.now(); if (t - lastTap < 300) zoomPdf(pv.zoom > 1.01 ? 1 / pv.zoom : 2); lastTap = t; });
}

// ================= Khởi động =================
async function start() {
  bind(); renderFloors(); refreshApsState(); loadPdfs(); setNav(S.nav || 'orbit'); showCurrent(); edgeLoop();
  try {
    if (await APS.finishLoginIfNeeded()) {
      refreshApsState();
      const p = await kvGet('pendingNwd').catch(() => null);
      if (p?.blob) { toast('Đã đăng nhập Autodesk. Đang tải ' + p.name + ' lên…'); uploadNwd(new File([p.blob], p.name)); return; }
      toast('Đã đăng nhập Autodesk. Giờ chọn file .nwd để tải lên.'); openSheet('model');
    }
  } catch (e) { refreshApsState(); openSheet('model'); apsError(e); }
  if (S.mode === 'aps' && S.apsUrn && APS.isLoggedIn()) { openUrn(S.apsUrn); return; }
  if (S.modelKey === 'demo') { openDemo(); return; }
  if (await openSavedPack()) return;
  const m = await kvGet('model').catch(() => null);
  if (m?.blob) { openThreeFile(new File([m.blob], m.name)); return; }
  useThree();
  openSheet('model');
}
start();

// cho phép kiểm thử
window.__x3d = { buildRoute: (p) => buildRoute(p), get route() { return route; }, loadPack: (p, name) => { useThree(); V.loadPack(p); afterThreeLoad(name, p); closeSheet(); }, norm, spokenToCode, searchNames: (q) => searchNames(q), get V() { return V; }, S };
