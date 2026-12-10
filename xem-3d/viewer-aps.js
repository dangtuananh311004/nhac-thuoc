import { robustBounds, fitDistance, coplanarFix, structKind, pickRig } from './fit.js?v=20261210c';
// Trình xem Autodesk (APS Viewer): mở thẳng file Navisworks .nwd giống viewer.autodesk.com.
// Đăng nhập bằng tài khoản Autodesk (PKCE chỉ cần Client ID) hoặc bằng Client ID + Client Secret.
// Trục đứng (cao độ) của mô hình Navisworks là Z.

const API = 'https://developer.api.autodesk.com';
const VIEWER_JS = 'https://developer.api.autodesk.com/modelderivative/v2/viewers/7.*/viewer3D.min.js';
const VIEWER_CSS = 'https://developer.api.autodesk.com/modelderivative/v2/viewers/7.*/style.min.css';
const SCOPES = 'data:read data:write data:create bucket:create bucket:read viewables:read';
const TK = 'x3d.aps.token';

export const redirectUri = () => location.origin + location.pathname;

// ---------- Đăng nhập ----------
// Hai cách:
//  1) App loại "Desktop, Mobile, Single-Page App": chỉ cần Client ID, đăng nhập qua trang Autodesk (PKCE).
//  2) App loại "Traditional Web App" / "Server-to-Server": nhập thêm Client Secret, không cần chuyển trang.
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rnd = (n) => { const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; const a = crypto.getRandomValues(new Uint8Array(n)); return [...a].map(x => c[x % c.length]).join(''); };
const PK = 'x3d.pkce';

export async function startLogin(clientId, secret) {
  const verifier = rnd(64);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = rnd(16);
  localStorage.setItem(PK, JSON.stringify({ verifier, state, clientId, secret: secret || '' }));
  const u = new URL(API + '/authentication/v2/authorize');
  u.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri(), scope: SCOPES, nonce: rnd(16), code_challenge: challenge, code_challenge_method: 'S256', state }).toString();
  location.href = u.toString();
}

// Gọi khi trang mở lại sau trang đăng nhập Autodesk (?code=... hoặc ?error=...)
export async function finishLoginIfNeeded() {
  const q = new URLSearchParams(location.search);
  const code = q.get('code'), err = q.get('error');
  if (!code && !err) return false;
  history.replaceState(null, '', redirectUri());
  const saved = JSON.parse(localStorage.getItem(PK) || 'null');
  localStorage.removeItem(PK);
  if (err) throw explain(err + ': ' + (q.get('error_description') || ''));
  if (!saved || (q.get('state') && saved.state !== q.get('state'))) throw new Error('Phiên đăng nhập không khớp (có thể do mở ở tab khác). Bấm Đăng nhập Autodesk lần nữa.');
  const tok = await tokenRequest({ grant_type: 'authorization_code', code, code_verifier: saved.verifier, redirect_uri: redirectUri() }, saved.clientId, saved.secret);
  saveToken(tok, saved.clientId, saved.secret);
  return true;
}

// Đăng nhập không cần chuyển trang (cần Client Secret)
export async function loginWithSecret(clientId, secret) {
  const tok = await tokenRequest({ grant_type: 'client_credentials', scope: SCOPES }, clientId, secret);
  saveToken(tok, clientId, secret, true);
}

// Đổi lỗi kỹ thuật của Autodesk sang lời giải thích dễ hiểu
function explain(raw) {
  const t = String(raw || '').toLowerCase();
  let hint = '';
  if (t.includes('redirect') || t.includes('callback')) hint = 'Callback URL trong app APS chưa khớp. Hãy dán đúng: ' + redirectUri();
  else if (t.includes('invalid_client') || t.includes('client authentication') || t.includes('unauthorized_client') || t.includes('client_secret')) hint = 'App APS của bạn là loại cần Client Secret. Hãy dán Client Secret vào ô bên dưới Client ID rồi thử lại.';
  else if (t.includes('scope')) hint = 'App APS chưa bật đủ API. Bật Data Management và Model Derivative cho app.';
  else if (t.includes('access_denied')) hint = 'Bạn đã bấm từ chối ở trang Autodesk. Thử lại và bấm Allow.';
  else if (t.includes('failed to fetch') || t.includes('networkerror') || t.includes('load failed')) hint = 'Không kết nối được tới Autodesk (mạng chặn hoặc trình duyệt chặn). Thử mạng khác hoặc trình duyệt khác.';
  else if (t.includes('pkce') || t.includes('code_verifier') || t.includes('code_challenge')) hint = 'App APS không phải loại Single-Page App. Tạo app loại "Desktop, Mobile, Single-Page App", hoặc dán Client Secret.';
  const e = new Error(hint || 'Đăng nhập Autodesk lỗi.');
  e.detail = String(raw || '').slice(0, 400);
  return e;
}

async function tokenRequest(params, clientId, secret) {
  const tries = [];
  const body = new URLSearchParams(params);
  if (secret) {
    // cách 1: Basic auth; cách 2: gửi secret trong body
    tries.push({ headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + btoa(clientId + ':' + secret) }, body: body.toString() });
    const b2 = new URLSearchParams(params); b2.set('client_id', clientId); b2.set('client_secret', secret);
    tries.push({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: b2.toString() });
  } else {
    body.set('client_id', clientId);
    tries.push({ headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
  }
  let last;
  for (const t of tries) {
    try {
      const r = await fetch(API + '/authentication/v2/token', { method: 'POST', ...t });
      const txt = await r.text();
      if (r.ok) return JSON.parse(txt);
      let j = {}; try { j = JSON.parse(txt); } catch (e) {}
      last = explain((j.error || r.status) + ': ' + (j.error_description || j.developerMessage || txt));
    } catch (e) { last = explain(e.message); }
  }
  if (secret && /invalid_client|client authentication/i.test(last.detail || '')) last.message = 'Client ID hoặc Client Secret chưa đúng. Chép lại cả hai từ trang app APS (không thừa dấu cách).';
  throw last;
}

function saveToken(t, clientId, secret, twoLegged) {
  localStorage.setItem(TK, JSON.stringify({ access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in - 60) * 1000, clientId, secret: secret || '', twoLegged: !!twoLegged }));
}

export function isLoggedIn() { return !!localStorage.getItem(TK); }
export function logout() { localStorage.removeItem(TK); }

export async function getToken() {
  const t = JSON.parse(localStorage.getItem(TK) || 'null');
  if (!t) throw new Error('Chưa đăng nhập Autodesk.');
  if (Date.now() < t.exp) return t;
  try {
    if (t.twoLegged) await loginWithSecret(t.clientId, t.secret);
    else if (t.refresh) saveToken(await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, scope: SCOPES }, t.clientId, t.secret), t.clientId, t.secret);
    else throw new Error();
    return JSON.parse(localStorage.getItem(TK));
  } catch (e) { logout(); throw new Error('Phiên Autodesk đã hết hạn, hãy đăng nhập lại.'); }
}

async function api(path, opt = {}) {
  const t = await getToken();
  let r;
  try { r = await fetch(API + path, { ...opt, headers: { Authorization: 'Bearer ' + t.access, ...(opt.headers || {}) } }); }
  catch (e) { const x = new Error('Không gọi được Autodesk ở bước ' + path.split('?')[0].split('/').slice(1, 3).join('/') + ' (trình duyệt chặn hoặc mạng lỗi).'); x.detail = e.message; throw x; }
  if (!r.ok && !(opt.ok409 && r.status === 409)) {
    const txt = await r.text().catch(() => '');
    const e = new Error(r.status === 401 || r.status === 403
      ? `Autodesk từ chối (${r.status}). Kiểm tra app APS đã bật Data Management và Model Derivative.`
      : `Autodesk báo lỗi ${r.status}.`);
    e.detail = path.split('?')[0] + ' → ' + txt.slice(0, 300);
    throw e;
  }
  return r;
}

// ---------- Tải file NWD lên và chuyển đổi ----------
// onStep(text, percent)
export async function uploadAndTranslate(file, onStep) {
  const t = await getToken();
  const bucket = ('x3d-' + t.clientId.toLowerCase().replace(/[^a-z0-9]/g, '')).slice(0, 60);
  onStep('Tạo kho chứa trên Autodesk…', 2);
  await api('/oss/v2/buckets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bucketKey: bucket, policyKey: 'persistent' }), ok409: true });
  const objectKey = encodeURIComponent(file.name.replace(/[^\w.\-]+/g, '_'));
  const parts = Math.max(1, Math.ceil(file.size / (90 * 1024 * 1024)));
  const s = await (await api(`/oss/v2/buckets/${bucket}/objects/${objectKey}/signeds3upload?parts=${parts}&minutesExpiration=60`)).json();
  const size = Math.ceil(file.size / parts);
  for (let i = 0; i < parts; i++) {
    onStep(`Đang tải file lên (${i + 1}/${parts})…`, 5 + Math.round(40 * i / parts));
    let r;
    try { r = await fetch(s.urls[i], { method: 'PUT', body: file.slice(i * size, (i + 1) * size) }); }
    catch (e) { const x = new Error('Tải file lên kho Autodesk bị chặn (bước S3 upload).'); x.detail = e.message; throw x; }
    if (!r.ok) throw new Error('Tải file lên bị lỗi ' + r.status);
  }
  const fin = await (await api(`/oss/v2/buckets/${bucket}/objects/${objectKey}/signeds3upload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uploadKey: s.uploadKey }) })).json();
  const urn = btoa(fin.objectId).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  onStep('Autodesk đang chuyển đổi mô hình…', 50);
  await api('/modelderivative/v2/designdata/job', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ads-force': 'true' }, body: JSON.stringify({ input: { urn }, output: { formats: [{ type: 'svf2', views: ['2d', '3d'] }] } }) });
  for (;;) {
    await new Promise(r => setTimeout(r, 4000));
    const m = await (await api(`/modelderivative/v2/designdata/${urn}/manifest`)).json();
    const pct = parseInt(m.progress) || 0;
    onStep(`Autodesk đang chuyển đổi mô hình… ${m.progress || ''}`, 50 + Math.round(pct / 2));
    if (m.status === 'success') return urn;
    if (m.status === 'failed' || m.status === 'timeout') throw new Error('Autodesk chuyển đổi thất bại.');
  }
}

// ---------- Trình xem ----------
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Không tải được thư viện Autodesk Viewer.')); document.head.appendChild(s); }); }
function loadCss(href) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); }

export class ApsViewer {
  constructor(container) {
    this.kind = 'aps';
    this.up = 2;
    this.container = container;
    this.onPick = () => {};
    this.ghost = true;
    this.names = [];
  }

  async init() {
    if (!window.Autodesk) { loadCss(VIEWER_CSS); await loadScript(VIEWER_JS); }
    await new Promise(res => Autodesk.Viewing.Initializer({
      env: 'AutodeskProduction2', api: 'streamingV2',
      getAccessToken: (cb) => getToken().then(t => cb(t.access, Math.max(60, (t.exp - Date.now()) / 1000))).catch(() => cb('', 0)),
    }, res));
    this.v = new Autodesk.Viewing.Viewer3D(this.container, { theme: 'light-theme' });
    this.v.start();
    this._bindPivot();
    try { this.v.navigation.setZoomTowardsPivot?.(false); this.v.prefs?.set?.('zoomTowardsPivot', false); } catch (e) {}
    this.v.setGhosting(true);
    // chống nháy khi xoay: không hạ chất lượng/tắt bóng đổ trong lúc điều hướng, vẽ trọn khung hình
    try {
      this.v.setOptimizeNavigation(false);
      this.v.setQualityLevel(false, true);   // tắt bóng môi trường (AO) – thứ hay bật/tắt khi xoay
      this.v.setGroundShadow(false); this.v.setGroundReflection(false);
      this.v.setProgressiveRendering(true);   // vẽ dần như viewer.autodesk.com: mượt với mô hình lớn
    } catch (e) { console.warn(e); }
    this.v.setBackgroundColor(233, 237, 241, 233, 237, 241);
    // camera dừng → dò vật che SP
    this.v.addEventListener(Autodesk.Viewing.CAMERA_CHANGE_EVENT, () => {
      clearTimeout(this._occT); this._occT = setTimeout(() => { try { this._updateOccluders(); } catch (e) { console.warn(e); } }, 200);
    });
    try { this._installOrbitTool(); } catch (e) { console.warn('orbit tool', e); }
    this.v.addEventListener(Autodesk.Viewing.SELECTION_CHANGED_EVENT, (e) => {
      if (this._selecting) return;
      const id = e.dbIdArray?.[0];
      this.onPick(id != null ? String(id) : null);
    });
  }

  loadUrn(urn) {
    return new Promise((res, rej) => {
      Autodesk.Viewing.Document.load('urn:' + urn, (doc) => {
        this.doc = doc;
        const node = doc.getRoot().getDefaultGeometry();
        // các viewpoint đã lưu trong Navisworks
        try { this.views = doc.getRoot().search({ type: 'view', role: '3d' }).filter(v => v.name && v.name()); } catch (e) { this.views = []; }
        this.v.loadDocumentNode(doc, node).then(async (model) => {
          this.model = model;
          await new Promise(r => model.getObjectTree ? model.getObjectTree(r) : r());
          this.v.waitForLoadDone ? await this.v.waitForLoadDone() : null;
          this._buildIndex();
          try { this._hideOutliers(); } catch (e) { console.warn('hideOutliers', e); }
          res();
          // quét mặt trùng sau khi mô hình đã hiện, để không làm đứng màn hình lúc mở
          setTimeout(() => { try { this._fixCoplanar(); this.onFixed?.(this.fixStats); } catch (e) { console.warn('fixCoplanar', e); } }, 1500);
        }, rej);
      }, (code, msg) => rej(new Error('Không mở được mô hình Autodesk (' + code + '): ' + (msg || ''))));
    });
  }

  // Tắt hẳn các vật lạc xa / khổng lồ (điểm mốc, mặt biển…). Chúng làm hộp bao phình to nên Autodesk đặt
  // mặt phẳng gần camera quá sát → bộ đệm độ sâu trên điện thoại không đủ chính xác, mặt sàn bị sọc màu khi xoay.
  _hideOutliers() {
    const cb = this.coreBounds(); if (!cb || !cb.isOut) return;
    const fl = this.model.getFragmentList(), tmp = new THREE.Box3(), o = new Float64Array(6);
    const n = fl.getCount ? fl.getCount() : (fl.fragments?.length || 0);
    const f2d = fl.fragments?.fragId2dbId; if (!f2d) return;
    const tot = new Map(), out = new Map();
    for (let i = 0; i < n; i++) {
      const db = f2d[i]; tot.set(db, (tot.get(db) || 0) + 1);
      fl.getWorldBounds(i, tmp); o[0] = tmp.min.x; o[1] = tmp.min.y; o[2] = tmp.min.z; o[3] = tmp.max.x; o[4] = tmp.max.y; o[5] = tmp.max.z;
      if (cb.isOut(o)) out.set(db, (out.get(db) || 0) + 1);
    }
    const ids = [...out.entries()].filter(([db, k]) => k === tot.get(db)).map(([db]) => db);
    if (!ids.length || ids.length > n * 0.05) return;     // quá nhiều thì không đụng tới cho an toàn
    const vm = this.v.impl.visibilityManager;
    for (const db of ids) { try { vm.setNodeOff(db, true, this.model); } catch (e) { try { vm.setNodeOff(db, true); } catch (e2) {} } }
    this.hiddenOutliers = ids.length;
    this.v.impl.invalidate(true, true, true);
  }

  // Tách nhẹ các mặt trùng nhau (nguyên nhân sọc hồng/xanh khi xoay): dời mảnh nhỏ hơn vài mm bằng
  // "anim transform" của Autodesk Viewer — không đổi file gốc, áp dụng cho mọi file mở sau này.
  _fixCoplanar() {
    const fl = this.model.getFragmentList(), tmp = new THREE.Box3();
    const n = fl.getCount ? fl.getCount() : (fl.fragments?.length || 0); if (!n) return;
    const cb = this.coreBounds();
    let unit = 1; try { unit = this.model.getUnitScale?.() || 1; } catch (e) {}
    const r = coplanarFix(n, (i, o) => {
      fl.getWorldBounds(i, tmp); o[0] = tmp.min.x; o[1] = tmp.min.y; o[2] = tmp.min.z; o[3] = tmp.max.x; o[4] = tmp.max.y; o[5] = tmp.max.z;
    }, { unit, up: 2, max: 1500, upOnly: true, minAreaM2: 0.25, skip: cb?.isOut ? (i) => { fl.getWorldBounds(i, tmp); return cb.isOut([tmp.min.x, tmp.min.y, tmp.min.z, tmp.max.x, tmp.max.y, tmp.max.z]); } : null });
    this.fixStats = { moved: r.moved, pairs: r.pairs, dups: r.dups };
    if (!r.moved) return;
    for (let i = 0; i < n; i++) {
      const dx = r.off[i * 3], dy = r.off[i * 3 + 1], dz = r.off[i * 3 + 2];
      if (!dx && !dy && !dz) continue;
      const fp = this.v.impl.getFragmentProxy(this.model, i);
      fp.getAnimTransform();
      fp.position.x += dx; fp.position.y += dy; fp.position.z += dz;
      fp.updateAnimTransform();
    }
    try { this.v.impl.sceneUpdated(true); } catch (e) {}
    this.v.impl.invalidate(true, true, true);
  }

  _buildIndex() {
    const it = this.model.getInstanceTree();
    const out = [];
    if (!it) { this.names = out; return; }
    const walk = (id, path) => {
      const nm = (it.getNodeName(id) || '').trim();
      const p = nm ? (path ? path + ' › ' + nm : nm) : path;
      if (nm && id !== it.getRootId()) out.push({ id: String(id), name: nm, path });
      it.enumNodeChildren(id, (c) => walk(c, id === it.getRootId() ? '' : p));
    };
    walk(it.getRootId(), '');
    this.names = out;
  }

  getNames() { return this.names; }

  getViews() { return (this.views || []).map((v, i) => ({ i, name: v.name() })); }

  applyView(i) {
    const v = this.views?.[i]; if (!v) return false;
    try { this.v.setView(v, { skipTransition: false }); return true; }
    catch (e) {
      // dự phòng: tự đặt camera từ dữ liệu viewpoint
      const c = v.data?.camera; if (!c || c.length < 9) return false;
      const off = this.model.getData().globalOffset || { x: 0, y: 0, z: 0 };
      const pos = new THREE.Vector3(c[0] - off.x, c[1] - off.y, c[2] - off.z), tgt = new THREE.Vector3(c[3] - off.x, c[4] - off.y, c[5] - off.z);
      this.v.navigation.setRequestTransition(true, pos, tgt, this.v.navigation.getHorizontalFov(), true);
      return true;
    }
  }

  bounds() {
    const b = this.model?.getBoundingBox();
    return b ? { min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] } : null;
  }

  boxOf(ids) {
    const it = this.model.getInstanceTree(), fl = this.model.getFragmentList();
    const box = new THREE.Box3(), tmp = new THREE.Box3();
    for (const id of ids) it.enumNodeFragments(+id, (f) => { fl.getWorldBounds(f, tmp); box.union(tmp); }, true);
    return box.isEmpty() ? null : { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
  }

  // planes: [{n, d}] giữ phần n·p + d >= 0. Autodesk cắt bỏ phía dương nên đổi dấu.
  applyPlanes(planes) {
    this.v.setCutPlanes(planes.map(p => new THREE.Vector4(-p.n[0], -p.n[1], -p.n[2], -p.d)));
  }

  coreBounds() {
    if (!this.model) return null;
    if (this._cbox && this._cboxModel === this.model) return this._cbox;
    const fl = this.model.getFragmentList(), tmp = new THREE.Box3();
    const n = fl.getCount ? fl.getCount() : (fl.fragments?.length || 0);
    this._cbox = robustBounds(n, (i, o) => { fl.getWorldBounds(i, tmp); o[0] = tmp.min.x; o[1] = tmp.min.y; o[2] = tmp.min.z; o[3] = tmp.max.x; o[4] = tmp.max.y; o[5] = tmp.max.z; }) || this.bounds();
    this._cboxModel = this.model;
    return this._cbox;
  }

  home() { const b = this.coreBounds(); if (b) this.flyToBox(b); else this.v.fitToView(); }

  flyToBox(b, dir, fill) {
    const min = new THREE.Vector3(...b.min), max = new THREE.Vector3(...b.max);
    const c = min.clone().add(max).multiplyScalar(0.5);
    const cam = this.v.navigation;
    const fov = (cam.getVerticalFov ? cam.getVerticalFov() : 45) * Math.PI / 180;
    const d = (dir || new THREE.Vector3(1, -1, 0.75)).clone().normalize();
    const asp = (this.container.clientWidth || 1) / (this.container.clientHeight || 1);
    const dist = fitDistance(b, [d.x, d.y, d.z], [0, 0, 1], fov, asp, fill);
    cam.setRequestTransition(true, c.clone().add(d.multiplyScalar(dist)), c, cam.getHorizontalFov ? cam.getHorizontalFov() : fov, true);
    cam.setCameraUpVector?.(new THREE.Vector3(0, 0, 1));
  }

  planView(b, R, U) {
    const min = new THREE.Vector3(...b.min), max = new THREE.Vector3(...b.max);
    const c = min.clone().add(max).multiplyScalar(0.5), e = max.clone().sub(min);
    const w = Math.abs(e.x * R[0] + e.y * R[1] + e.z * R[2]), h = Math.abs(e.x * U[0] + e.y * U[1] + e.z * U[2]);
    const nav = this.v.navigation;
    const fov = (nav.getVerticalFov ? nav.getVerticalFov() : 45) * Math.PI / 360;
    const asp = (this.container.clientWidth || 1) / (this.container.clientHeight || 1);
    const dist = Math.max(h / 2 / Math.tan(fov), w / 2 / (Math.tan(fov) * asp)) * 1.12 + e.z / 2;
    // Nhìn từ trên xuống, nghiêng 8° về phía −U để hướng lên của camera luôn xác định rõ
    // (nhìn thẳng đứng tuyệt đối làm camera Autodesk suy biến, trên iPhone bị lật ngang.)
    const tilt = 8 * Math.PI / 180;
    const eye = new THREE.Vector3(c.x - U[0] * dist * Math.sin(tilt), c.y - U[1] * dist * Math.sin(tilt), c.z + dist * Math.cos(tilt));
    nav.setView(eye, c);
    // hướng lên của camera = trục Z chiếu vuông góc với hướng nhìn (≈ +U trên màn hình)
    const dv = c.clone().sub(eye).normalize(), zu = new THREE.Vector3(0, 0, 1);
    const camUp = zu.clone().sub(dv.clone().multiplyScalar(zu.dot(dv))).normalize();
    try { nav.setCameraUpVector(camUp); } catch (err) {}
    try { nav.setPivotPoint(c); } catch (err) {}
    this.v.impl.invalidate(true, true, true);
  }

  viewFrom(kind, box, R, U) {
    const b = box || this.coreBounds();
    if (!b) return;
    if (kind === 'top' && R) return this.planView(b, R, U);
    const dirs = { top: [0.0001, 0.0001, 1], iso: [1, -1, 0.75], front: [0, -1, 0.15], side: [1, 0, 0.15] };
    this.flyToBox(b, new THREE.Vector3(...(dirs[kind] || dirs.iso)));
  }

  focus(ids) {
    const n = ids.map(Number);
    this._selecting = true;
    this.v.clearSelection();
    this.v.select(n);
    this._selecting = false;
    this._sel = n;
    this._applyFade();
    // bay tới SP theo hướng nhìn hiện tại, SP chiếm phần lớn khung hình (fitToView của Autodesk để quá xa)
    const b = this.boxOf(n.map(String));
    if (!b) { this.v.fitToView(n); return; }
    const pad = Math.max(...b.max.map((v, i) => v - b.min[i])) * 0.2;
    const nav = this.v.navigation, dir = nav.getPosition().clone().sub(nav.getTarget());
    if (dir.lengthSq() < 1e-9) dir.set(1, -1, 0.75);
    dir.normalize(); if (Math.abs(dir.z) > 0.97) { dir.x += 0.2; dir.normalize(); }
    this.flyToBox({ min: b.min.map(v => v - pad), max: b.max.map(v => v + pad) }, dir, 0.9);
    try { nav.setPivotPoint(new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2)); } catch (e) {}
  }
  rigStructure(id) {
    const it = this.model?.getInstanceTree(); if (!it) return null;
    const root = it.getRootId();
    if (!this._leafN) this._leafN = new Map();
    const leafN = (nd) => {
      if (this._leafN.has(nd)) return this._leafN.get(nd);
      let n = 0, kids = 0; it.enumNodeChildren(nd, (c) => { kids++; n += leafN(c); });
      if (!kids) n = 1; this._leafN.set(nd, n); return n;
    };
    const chain = []; let x = id != null ? +id : root;
    while (x != null && x > 0 && chain.length < 64) { chain.unshift(x); if (x === root) break; x = it.getNodeParentId(x); }
    if (chain[0] !== root) chain.unshift(root);
    const rig = chain.length > 1 ? pickRig(chain, leafN) : root;
    const keep = [];
    const walk = (nd, kind) => {
      const k = structKind(it.getNodeName(nd)) || kind;
      if (k === 'other') return;
      let kids = 0; it.enumNodeChildren(nd, (c) => { kids++; walk(c, k); });
      if (!kids) keep.push(nd);
    };
    walk(rig, null);
    if (keep.length < 10) { keep.length = 0; const all = (nd) => { let k = 0; it.enumNodeChildren(nd, (c) => { k++; all(c); }); if (!k) keep.push(nd); }; all(rig); }
    const fl = this.model.getFragmentList(), t = new THREE.Box3(), bx = new THREE.Box3();
    const box = robustBounds(keep.length, (k, o) => {
      bx.makeEmpty(); it.enumNodeFragments(keep[k], (f) => { fl.getWorldBounds(f, t); bx.union(t); }, true);
      if (bx.isEmpty()) { o.fill(0); return; }
      o[0] = bx.min.x; o[1] = bx.min.y; o[2] = bx.min.z; o[3] = bx.max.x; o[4] = bx.max.y; o[5] = bx.max.z;
    });
    return { keep, box: box ? { min: box.min, max: box.max } : null };
  }
  showOnly(keep) {
    this._keep = keep || null;
    if (keep) { this._showOccl(); this.v.setGhosting(false); this.v.isolate([...keep, ...(this._sel || [])]); this.v.impl.invalidate(true, true, true); }
    else this._applyFade();
  }
  getCam() { const n = this.v.navigation; return { pos: n.getPosition().toArray(), target: n.getTarget().toArray(), up: n.getCameraUpVector().toArray() }; }
  restoreCam(c) {
    if (!c) return; const n = this.v.navigation;
    const pos = new THREE.Vector3(...c.pos), tgt = new THREE.Vector3(...c.target), up = new THREE.Vector3(...(c.up || [0, 0, 1])), fov = n.getHorizontalFov ? n.getHorizontalFov() : 45;
    if (n.setRequestTransitionWithUp) n.setRequestTransitionWithUp(true, pos, tgt, fov, up);
    else { n.setView(pos, tgt); n.setCameraUpVector(up); }
  }

  // Làm mờ các vật khác: 0 = bình thường, 0.5 = mờ một nửa (giữ màu gốc), 1 = chỉ còn SP.
  setFade(f) { this.fade = Math.min(1, Math.max(0, f)); this._applyFade(); }
  _applyFade() {
    const f = this.fade || 0, sel = this._sel || [];
    this._setMatOpacity(sel.length && f > 0.001 && f < 0.995 ? Math.max(0.12, 1 - f * 1.1) : 1);
    if (sel.length && f >= 0.995) { this._showOccl(); this.v.setGhosting(false); this.v.isolate(sel); }
    else { this.v.setGhosting(true); this.v.isolate([]); this._updateOccluders(); }
    try { const fm = this.v.impl.fadeMaterial; if (fm) { fm.opacity = 0.12; fm.needsUpdate = true; } } catch (e) {}
    this.v.impl.invalidate(true, true, true);
  }
  // độ đục cho mọi vật liệu của mô hình (giữ màu gốc); SP vẫn nổi nhờ lớp tô sáng của vùng chọn
  _setMatOpacity(op) {
    if (this._matOp === op) return; this._matOp = op;
    let mats = [];
    try {
      const mm = this.v.impl.matman(), r = mm.getModelMaterials ? mm.getModelMaterials(this.model, true) : null;
      const src = (r && (r.mats || r)) || mm._materials || {};
      mats = Object.values(src).filter(m => m && typeof m === 'object' && 'opacity' in m);
    } catch (e) { return; }
    this._matOrig = this._matOrig || new WeakMap();
    for (const m of mats) {
      if (!this._matOrig.has(m)) this._matOrig.set(m, { t: m.transparent, o: m.opacity, d: m.depthWrite });
      const o = this._matOrig.get(m);
      if (op >= 1) { m.transparent = o.t; m.opacity = o.o; m.depthWrite = o.d; }
      else { m.transparent = true; m.opacity = Math.min(o.o, op); m.depthWrite = false; }
      m.needsUpdate = true;
    }
  }

  // Vật che giữa camera và SP: dò bằng hitTest tại các điểm của hộp SP chiếu lên màn hình, rồi cho mờ đi
  _showOccl() { if (this._occ?.length) { try { this.v.show(this._occ); } catch (e) {} } this._occ = []; }
  _updateOccluders() {
    const sel = this._sel || [];
    this._showOccl();
    if (!sel.length || (this.fade || 0) >= 0.995 || !this.model) { this.v.impl.invalidate(true, true, true); return; }
    const bb = this.boxOf(sel.map(String)); if (!bb) return;
    const box = new THREE.Box3(new THREE.Vector3(...bb.min), new THREE.Vector3(...bb.max));
    const set = new Set(sel), occ = new Set();
    const cam = this.v.navigation.getPosition().clone();
    const r = this.container.getBoundingClientRect();
    // khung hình chiếu của hộp SP trên màn hình
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < 8; k++) {
      const c = this.v.worldToClient(new THREE.Vector3(k & 1 ? bb.max[0] : bb.min[0], k & 2 ? bb.max[1] : bb.min[1], k & 4 ? bb.max[2] : bb.min[2]));
      x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y);
    }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(r.width - 1, x1); y1 = Math.min(r.height - 1, y1);
    if (!(x0 <= x1 && y0 <= y1)) { this.v.impl.invalidate(true, true, true); return; }
    const N = 7, ray = new THREE.Ray(), entry = new THREE.Vector3();
    for (let round = 0; round < 3; round++) {          // ẩn lớp che ngoài rồi dò tiếp lớp bên trong
      let found = 0;
      for (let a = 0; a < N; a++) for (let c = 0; c < N; c++) {
        const h = this.v.impl.hitTest(x0 + (x1 - x0) * (a + 0.5) / N, y0 + (y1 - y0) * (c + 0.5) / N, true);
        if (!h || h.dbId == null || set.has(h.dbId) || occ.has(h.dbId) || !h.intersectPoint) continue;
        const ip = h.intersectPoint, dh = ip.distanceTo(cam); if (dh < 1e-6) continue;
        ray.set(cam, ip.clone().sub(cam).normalize());
        if (!ray.intersectBox(box, entry)) continue;   // điểm ảnh này không nhìn vào SP
        if (dh >= cam.distanceTo(entry) * 0.999) continue;   // vật nằm sau mặt trước của SP → không che
        occ.add(h.dbId); found++;
      }
      if (!found || occ.size > 300) break;
      try { this.v.hide([...occ]); } catch (e) { break; }
    }
    this._occ = [...occ];
    if (this._occ.length) try { this.v.hide(this._occ); } catch (e) {}
    this.v.impl.invalidate(true, true, true);
  }

  // Orbit chậm hơn mặc định của Autodesk: tự xử lý kéo 1 ngón / chuột trái khi ở chế độ Orbit
  _installOrbitTool() {
    const self = this, tc = this.v.toolController; if (!tc?.registerTool) return;
    const pt = (e) => {
      if (e.center && e.center.x != null) return { x: e.center.x, y: e.center.y };
      if (e.clientX != null) return { x: e.clientX, y: e.clientY };
      if (e.pointers?.[0]) return { x: e.pointers[0].clientX, y: e.pointers[0].clientY };
      return null;
    };
    const start = (e) => { const q = pt(e); if (!q) return false; self._drag = q; return true; };
    const move = (e) => { if (!self._drag) return false; const q = pt(e); if (!q) return false; self._orbitBy(q.x - self._drag.x, q.y - self._drag.y); self._drag = q; return true; };
    const end = () => { if (!self._drag) return false; self._drag = null; return true; };
    const no = () => false;
    const tool = {
      getNames: () => ['x3dOrbit'], getName: () => 'x3dOrbit', getPriority: () => 60,
      register() {}, deregister() {}, activate() {}, deactivate() {}, isActive: () => true, update: () => false, getCursor: () => null,
      handleButtonDown: (e, btn) => (self.nav === 'orbit' && btn === 0 && !self._armPoint && !self._armPivot) ? start(e) : false,
      handleMouseMove: (e) => move(e),
      handleButtonUp: () => end(),
      handleGesture: (e) => {
        if (self.nav !== 'orbit') return false;
        if (e.type === 'dragstart') return (e.pointers?.length || 1) === 1 ? start(e) : false;
        if (e.type === 'dragmove') return move(e);
        if (e.type === 'dragend') return end();
        if (/^(pinch|rotate)/.test(e.type)) self._drag = null;
        return false;
      },
      handleSingleClick: no, handleDoubleClick: no, handleSingleTap: no, handleDoubleTap: no,
      handleKeyDown: no, handleKeyUp: no, handleWheelInput: no, handleBlur: () => { self._drag = null; return false; }, handleResize: () => {},
    };
    tc.registerTool(tool); tc.activateTool('x3dOrbit');
  }
  _orbitBy(dx, dy) {
    const nav = this.v.navigation, Z = new THREE.Vector3(0, 0, 1);
    const k = Math.PI / Math.max(500, this.container.clientWidth) * 0.85;   // kéo hết bề ngang ≈ 150°
    const pivot = (nav.getPivotPoint && nav.getPivotPoint()) || nav.getTarget();
    const pos = nav.getPosition().clone(), tgt = nav.getTarget().clone();
    const rot = (v, axis, ang) => v.sub(pivot).applyAxisAngle(axis, ang).add(pivot);
    rot(pos, Z, -dx * k); rot(tgt, Z, -dx * k);
    const dir = tgt.clone().sub(pos).normalize();
    const right = dir.clone().cross(Z); if (right.lengthSq() > 1e-8) {
      right.normalize();
      const p2 = rot(pos.clone(), right, -dy * k), t2 = rot(tgt.clone(), right, -dy * k);
      const d2 = t2.clone().sub(p2).normalize();
      if (Math.abs(d2.dot(Z)) < 0.995) { pos.copy(p2); tgt.copy(t2); }
    }
    nav.setView(pos, tgt);
    const d3 = tgt.clone().sub(pos).normalize();
    nav.setCameraUpVector(Z.clone().sub(d3.multiplyScalar(Z.dot(d3))).normalize());
  }

  setGhost(on) { this.ghost = on; const s = this.v.getSelection(); this.v.isolate(on && s.length ? s : []); }

  // ---------- Điều hướng kiểu Navisworks ----------
  setNavMode(m) {
    this.nav = m;
    const tool = { orbit: 'orbit', free: 'freeorbit', pan: 'pan' }[m] || 'orbit';
    try { this.v.setActiveNavigationTool(tool); } catch (e) { console.warn('Không đổi được công cụ', e); }
    if (m === 'orbit') { try { this.v.navigation.setWorldUpVector(new THREE.Vector3(0, 0, 1), true); } catch (e) {} }
    try {
      this.v.setNavigationLockSettings({ orbit: m !== 'pan', pan: true, zoom: true, roll: false, fov: false, gotoview: true, walk: false });
      this.v.setNavigationLock(true);
    } catch (e) {}
  }
  armPivot() { this._armPivot = true; this._bindPivot(); }
  armPoint(cb) { this._armPoint = cb; this._bindPivot(); }

  // ---------- Chỉ đường (vẽ trong overlay của Autodesk Viewer) ----------
  drawRoute(pts) {
    this.clearRoute();
    if (!pts || pts.length < 2) return;
    const impl = this.v.impl;
    if (!impl.overlayScenes?.x3dRoute) impl.createOverlayScene('x3dRoute');
    const b = this.bounds();
    const diag = b ? Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) : 50;
    const r = Math.max(diag * 0.0022, 0.02);
    const mat = new THREE.MeshBasicMaterial({ color: 0x1e88e5, depthTest: false, transparent: true, opacity: .92 });
    const end = new THREE.MeshBasicMaterial({ color: 0xff6a2b, depthTest: false });
    const up = new THREE.Vector3(0, 1, 0);
    const P = pts.map(a => new THREE.Vector3(a[0], a[1], a[2]));
    this._routeObjs = [];
    const add = (m) => { impl.addOverlay('x3dRoute', m); this._routeObjs.push(m); };
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], c = P[i], d = c.clone().sub(a), L = d.length();
      if (L < 1e-6) continue;
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 10, 1), mat);
      cyl.position.copy(a).add(d.clone().multiplyScalar(.5));
      cyl.quaternion.setFromUnitVectors(up, d.clone().normalize()); add(cyl);
      const j = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat); j.position.copy(c); add(j);
    }
    const st = new THREE.Mesh(new THREE.SphereGeometry(r * 4, 20, 14), mat); st.position.copy(P[0]); add(st);
    const pin = new THREE.Mesh(new THREE.SphereGeometry(r * 4, 20, 14), end); pin.position.copy(P[P.length - 1]); add(pin);
    impl.invalidate(false, false, true);
  }
  clearRoute() {
    if (!this._routeObjs) return;
    for (const m of this._routeObjs) this.v.impl.removeOverlay('x3dRoute', m);
    this._routeObjs = null; this.v.impl.invalidate(false, false, true);
  }
  project(p) {
    const c = this.v.worldToClient(new THREE.Vector3(p[0], p[1], p[2]));
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const cam = this.v.navigation.getCamera();
    const front = new THREE.Vector3(p[0], p[1], p[2]).sub(cam.position).dot(cam.getWorldDirection ? cam.getWorldDirection(new THREE.Vector3()) : this.v.navigation.getEyeVector()) > 0;
    return { x: c.x, y: c.y, front, w, h };
  }
  setCamera(pos, target) {
    this.v.navigation.setView(new THREE.Vector3(pos[0], pos[1], pos[2]), new THREE.Vector3(target[0], target[1], target[2]));
    this.v.navigation.setCameraUpVector(new THREE.Vector3(0, 0, 1));
  }
  axisInfo(i) { return { name: ['X', 'Y', 'Z'][i], flip: 1 }; }
  setPivotAt(cx, cy) {
    const r = this.container.getBoundingClientRect();
    const h = this.v.impl.hitTest(cx - r.left, cy - r.top, false);
    if (!h || !h.intersectPoint) return false;
    const nav = this.v.navigation;
    nav.setPivotPoint(h.intersectPoint); nav.setPivotSetFlag(true);
    try { this.v.utilities.pivotActive(true, true); } catch (e) {}
    this.onPivot?.();
    return true;
  }
  _bindPivot() {
    if (this._pivBound) return; this._pivBound = true;
    const el = this.container;
    el.addEventListener('dblclick', (e) => { e.stopPropagation(); this.setPivotAt(e.clientX, e.clientY); }, true);
    let last = 0;
    el.addEventListener('pointerup', (e) => {
      const now = performance.now();
      if (this._armPoint) {
        const cb = this._armPoint; this._armPoint = null;
        const r = this.container.getBoundingClientRect();
        const h = this.v.impl.hitTest(e.clientX - r.left, e.clientY - r.top, false);
        cb(h?.intersectPoint ? [h.intersectPoint.x, h.intersectPoint.y, h.intersectPoint.z] : null);
        return;
      }
      if (this._armPivot) { this._armPivot = false; if (!this.setPivotAt(e.clientX, e.clientY)) this.onPivot?.(false); return; }
      if (e.pointerType === 'touch' && now - last < 320) this.setPivotAt(e.clientX, e.clientY);
      last = now;
    }, true);
  }

  clearSelection() { this._showOccl?.(); this._setMatOpacity?.(1); this._sel = []; this._selecting = true; this.v.clearSelection(); this._selecting = false; this.v.isolate([]); }
}
