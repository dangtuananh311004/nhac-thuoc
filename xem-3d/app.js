import { ThreeViewer } from './viewer-three.js?v=20261208c';
import * as APS from './viewer-aps.js?v=20261208c';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ================= Lưu trữ =================
const SK = 'x3d.settings';
const S = Object.assign({
  mode: 'three', quality: 'vua', apsClient: '', apsSecret: '', apsUrn: '', ghost: true, flip: false,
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
  V = threeV; V.ghost = S.ghost; hookViewer();
  return V;
}
let apsV = null;
async function useAps() {
  $('#stage').classList.add('hidden'); $('#apsStage').classList.remove('hidden');
  if (!apsV) { apsV = new APS.ApsViewer($('#apsStage')); await apsV.init(); apsV.onPick = onPick; }
  V = apsV; V.ghost = S.ghost; hookViewer();
  return V;
}

function afterLoad(label) {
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
  const k = (x) => x >= 1e6 ? (x / 1e6).toFixed(1).replace('.', ',') + ' triệu' : Math.round(x / 1000).toLocaleString('vi-VN') + ' nghìn';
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
    toast(`Đã mở mô hình · ${names.length.toLocaleString('vi-VN')} đối tượng`);
  } catch (e) { busy(false); apsError(e); openSheet('model'); return; }
  busy(false);
}

async function uploadNwd(file) {
  S.apsClient = $('#apsClient').value.trim() || S.apsClient; save();
  if (!S.apsClient) { openSheet('model'); apsError(new Error('Nhập Client ID trước, rồi chọn lại file .nwd.')); return; }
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
  if (list.length === 1 && !fuzzy) { box.classList.add('hidden'); return; }
  box.innerHTML = `<div class="hd"><span>${fuzzy ? 'Có phải bạn tìm' : 'Kết quả'}</span><span>${fuzzy ? '' : (total > list.length ? list.length + '/' + total : list.length)}</span></div>` +
    list.map((e, i) => `<button class="r${autoFocus && !fuzzy && i === 0 ? ' cur' : ''}" data-id="${esc(e.id)}"><b>${hl(e.name, q)}</b><small>${esc(e.path || '—')}</small></button>`).join('');
  box.classList.remove('hidden');
}

function focusEntry(e) {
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
}

function cutPlanesHide(b) {
  const c = b.min.map((v, i) => (v + b.max[i]) / 2);
  return sectionPlanes().some(p => p.n[0] * c[0] + p.n[1] * c[1] + p.n[2] * c[2] + p.d < 0);
}

function onPick(id) {
  if (id == null) return;
  const e = names.find(x => x.id === id);
  if (!e) return;
  current = { id: e.id, name: e.name, path: e.path };
  V.focus([e.id]);
  showCurrent();
}

function showCurrent() {
  $('#selName').textContent = current ? current.name : 'Chưa chọn SP';
  $('#selPath').textContent = current ? (current.path || '—') : 'Tìm ở ô trên, hoặc chạm vào một vật trong 3D.';
  $('#btnSelFit').disabled = $('#btnSelClear').disabled = !current;
  $('#dock').classList.toggle('sel', !!current);
  updateDrawBox();
}
function clearCurrent() { current = null; V?.clearSelection(); showCurrent(); $('#drawSheet').classList.add('hidden'); }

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

function floorPlanes() {
  const f = S.floors[activeFloor];
  if (!f || f.bottom == null || f.top == null) return [];
  return [{ n: axisVec(V.up, 1), d: -(+f.bottom) + 1e-4 }, { n: axisVec(V.up, -1), d: +f.top - 1e-3 }];
}
function sliderVal(id, axis) {
  const b = V.bounds(); if (!b) return 0;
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
function applyAllPlanes() { if (V && V.bounds()) V.applyPlanes([...floorPlanes(), ...sectionPlanes()]); updateCutLabels(); }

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
  const b = V.bounds(); if (!b) return null;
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
  V.viewFrom(topView ? 'top' : 'iso', floorBox(S.floors[activeFloor]));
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
  $('#apsState').textContent = ok ? 'Đã đăng nhập' : 'Chưa đăng nhập';
  $('#apsState').classList.toggle('ok', ok);
  $('#btnApsLogin').textContent = ok ? 'Đăng xuất' : 'Đăng nhập Autodesk';
}

// ================= Hộp công cụ & điều hướng =================
function toggleDock(open) {
  const d = $('#dock'); const o = open ?? !d.classList.contains('open');
  d.classList.toggle('open', o);
  $('#dockBody').classList.toggle('hidden', !o);
  $('#dockHead').setAttribute('aria-expanded', String(o));
}
const NAV_LABEL = { orbit: 'Orbit', free: 'Xoay tự do', pan: 'Kéo' };
function setNav(m) {
  S.nav = m; save();
  $$('#navSeg button').forEach(b => { b.classList.toggle('on', b.dataset.nav === m); b.setAttribute('aria-checked', String(b.dataset.nav === m)); });
  $('#navChip').textContent = NAV_LABEL[m];
  V?.setNavMode?.(m);
}
function hookViewer() {
  if (!V) return;
  V.onPivot = (ok) => toast(ok === false ? 'Không chạm trúng vật nào, thử lại.' : 'Đã đặt tâm xoay', 1500);
  V.setNavMode?.(S.nav || 'orbit');
}

// ================= Gắn sự kiện =================
function bind() {
  $('#btnMenu').onclick = () => openSheet();
  $('#sheetClose').onclick = closeSheet; $('#sheetBg').onclick = closeSheet;
  $$('.tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));

  $('#searchForm').onsubmit = (e) => { e.preventDefault(); $('#q').blur(); doSearch($('#q').value); };
  let tmr; $('#q').oninput = () => { clearTimeout(tmr); const v = $('#q').value; if (!v.trim()) { $('#results').classList.add('hidden'); return; } tmr = setTimeout(() => doSearch(v, false), 220); };
  $('#q').onfocus = () => { if ($('#q').value.trim() && names.length) doSearch($('#q').value, false); };
  $('#results').onclick = (e) => {
    const b = e.target.closest('button.r'); if (!b) return;
    const en = names.find(x => x.id === b.dataset.id); if (!en) return;
    $$('#results .r').forEach(x => x.classList.toggle('cur', x === b));
    focusEntry(en);
    if (matchMedia('(max-width: 700px)').matches) $('#results').classList.add('hidden');
  };
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#top')) $('#results').classList.add('hidden'); });
  $('#btnMic').onclick = startVoice; $('#listenStop').onclick = () => rec?.stop();

  $('#btnSelClear').onclick = clearCurrent;
  $('#btnSelFit').onclick = () => current && V.focus([current.id]);

  $('#floors').onclick = (e) => { const b = e.target.closest('button'); if (b) selectFloor(+b.dataset.f); };
  $('#tHome').onclick = () => { activeFloor = -1; renderFloors(); resetCuts(); V?.home(); };
  $('#tTop').onclick = () => { topView = true; $('#tTop').classList.add('on'); $('#tIso').classList.remove('on'); V?.viewFrom('top', activeFloor >= 0 ? floorBox(S.floors[activeFloor]) : null); };
  $('#tIso').onclick = () => { topView = false; $('#tIso').classList.add('on'); $('#tTop').classList.remove('on'); V?.viewFrom('iso', activeFloor >= 0 ? floorBox(S.floors[activeFloor]) : null); };
  $('#tSection').onclick = () => { const o = $('#sectionPanel').classList.toggle('hidden'); $('#tSection').setAttribute('aria-expanded', String(!o)); };
  $('#tGhost').classList.toggle('on', S.ghost); $('#tGhost').setAttribute('aria-checked', String(S.ghost));
  $('#tGhost').onclick = () => { S.ghost = !S.ghost; save(); $('#tGhost').classList.toggle('on', S.ghost); $('#tGhost').setAttribute('aria-checked', String(S.ghost)); V?.setGhost(S.ghost); };
  $('#dockHead').onclick = () => toggleDock();
  $('#navSeg').onclick = (e) => { const b = e.target.closest('button[data-nav]'); if (b) setNav(b.dataset.nav); };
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
  $('#fileNwd').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) uploadNwd(f); };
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
  bind(); renderFloors(); refreshApsState(); loadPdfs(); setNav(S.nav || 'orbit'); showCurrent();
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
window.__x3d = { loadPack: (p, name) => { useThree(); V.loadPack(p); afterThreeLoad(name, p); closeSheet(); }, norm, spokenToCode, searchNames: (q) => searchNames(q), get V() { return V; }, S };
