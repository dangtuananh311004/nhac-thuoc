// Trình xem dùng three.js cho file FBX / GLB / GLTF / OBJ xuất từ Navisworks.
// Để mượt với mô hình lớn:
//  - Toàn bộ mô hình được gộp vào 1–2 BatchedMesh (vài lệnh vẽ thay vì hàng chục nghìn).
//  - Hình lặp lại (bu lông, mặt bích…) chỉ lưu một lần.
//  - Chỉ vẽ lại khi camera/cảnh thay đổi; khi đang xoay thì hạ độ phân giải và ẩn vật nhỏ nếu máy chậm.
//  - Bản đã gộp ("pack") được lưu lại để lần sau mở ngay, không phải đọc lại FBX.
// Trục đứng (cao độ) của trình xem này là Y.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TrackballControls } from 'three/addons/controls/TrackballControls.js';
import { robustBounds, fitDistance, coplanarFix, structKind, pickRig } from './fit.js?v=20261210c';

const UP = 1;
const HI = new THREE.Vector4(1, 0.42, 0.17, 1);
const GHOST_A = 0.1;

export class ThreeViewer {
  constructor(container) {
    this.kind = 'three';
    this.up = UP;
    this.container = container;
    this.onPick = () => {};
    this.planes = [];
    this.ghost = true;
    this.fade = 0;        // 0..1: độ mờ của các vật khác khi đang chọn SP
    this.sel = null;      // Set chỉ số instance đang chọn
    this.selNodes = [];
    this.pack = null;
    this.batches = [];
    this.dirty = true;

    const rev = !globalThis.__x3dPlainDepth && supportsClipControl();
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: (devicePixelRatio || 1) < 1.5, powerPreference: 'high-performance', reversedDepthBuffer: rev, logarithmicDepthBuffer: !rev && !globalThis.__x3dPlainDepth });
    this.maxDpr = Math.min(devicePixelRatio || 1, 1.75);
    r.setPixelRatio(this.maxDpr);
    r.setClearColor(0xe4e9ef);
    container.appendChild(r.domElement);
    r.domElement.style.display = 'block';
    r.domElement.style.touchAction = 'none';

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
    this.camera.position.set(30, 25, 30);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.14;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;      // phóng to về phía con trỏ, giống Navisworks
    this.controls.rotateSpeed = matchMedia('(pointer: coarse)').matches ? 0.45 : 0.55;   // xoay chậm, dễ chỉnh
    this.nav = 'orbit';
    this.controls.addEventListener('change', () => this.invalidate());
    this.controls.addEventListener('start', () => this._moveStart());
    this.controls.addEventListener('end', () => this._moveEnd());

    // Ánh sáng cân đối: trời sáng dịu + 1 nắng chính chéo + 1 đèn phụ ngược, mặt trên/bên/dưới khác sắc rõ
    r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1.0;
    this.scene.add(new THREE.HemisphereLight(0xf4f7fb, 0x5d6672, 1.55));
    const sun = new THREE.DirectionalLight(0xfff6ea, 2.1); sun.position.set(1.2, 2.2, 0.8); this.scene.add(sun);
    const sun2 = new THREE.DirectionalLight(0xdfe8ff, 0.75); sun2.position.set(-1.4, 0.6, -1.1); this.scene.add(sun2);
    this.colorMode = 'type'; this.colorBands = null;

    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.boxHelper = null;

    this._resize = () => {
      const w = container.clientWidth || 1, h = container.clientHeight || 1;
      r.setSize(w, h, false);
      r.domElement.style.width = w + 'px'; r.domElement.style.height = h + 'px';
      this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
      this.tb?.handleResize();
      this.invalidate();
    };
    new ResizeObserver(this._resize).observe(container);
    this._resize();

    this._setupPick();
    this._tween = null;
    this._moving = false; this._slow = false; this._smallHidden = false;
    let last = performance.now();
    const loop = (t) => {
      requestAnimationFrame(loop);
      if (this._tween) this._stepTween(t);
      if (this.nav === 'free' && this.tb) this.tb.update(); else this.controls.update();
      // camera đứng yên ~180 ms sau khi di chuyển → dò vật che SP đang chọn
      const me = this.camera.matrixWorld.elements;
      if (!this._lastCam || me.some((v, i) => v !== this._lastCam[i])) { this._lastCam = me.slice(); this._camAt = t; }
      else if (this._camAt && t - this._camAt > 180) { this._camAt = 0; if (this.sel) this._updateOccluders(); }
      if (!this.dirty) { last = t; return; }
      this.dirty = false;
      this._fitClip();
      r.render(this.scene, this.camera);
      last = t;
    };
    requestAnimationFrame(loop);
  }

  invalidate() { this.dirty = true; }

  _moveStart() { this._moving = true; clearTimeout(this._idleT); }
  _moveEnd() { clearTimeout(this._idleT); this._idleT = setTimeout(() => { this._moving = false; }, 350); }

  // Đặt mặt phẳng gần/xa vừa khít với mô hình để bộ đệm độ sâu đủ chính xác
  // (near quá nhỏ làm các mặt sát nhau "giành nhau" → nháy khi xoay)
  _fitClip() {
    const b = this._wbox || this.bounds(); if (!b) return;
    const cam = this.camera, p = cam.position;
    let dmin = 0, dmax = 0;
    for (let i = 0; i < 3; i++) {
      const lo = b.min[i] - p.getComponent(i), hi = b.max[i] - p.getComponent(i);
      if (lo > 0) dmin += lo * lo; else if (hi < 0) dmin += hi * hi;
      dmax += Math.max(lo * lo, hi * hi);
    }
    dmin = Math.sqrt(dmin); dmax = Math.sqrt(dmax);
    const diag = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    const tgtD = p.distanceTo(this._tgt());
    const near = Math.max(dmin * 0.9, tgtD * 0.02, diag * 2e-5);
    const far = Math.max(dmax * 1.05, near * 10);
    if (Math.abs(cam.near - near) / near > 0.05 || Math.abs(cam.far - far) / far > 0.05) { cam.near = near; cam.far = far; cam.updateProjectionMatrix(); }
  }
  _hideSmall(on) {
    if (!this.pack) return;
    this._smallHidden = on;
    const small = this.pack.small; // instance nhỏ đã tính sẵn
    if (!this._isSmall) this._isSmall = new Set(small);
    for (const i of small) {
      if (this.sel && this.sel.has(i)) continue;
      const [b, k] = this._loc[i];
      b.setVisibleAt(k, !on);
    }
    this.invalidate();
  }

  // ---------- nạp mô hình ----------
  async loadFile(file, onStep = () => {}, quality = 'vua') {
    const name = file.name.toLowerCase();
    if (/\.nw[dcf]$/.test(name)) throw new Error('File Navisworks (.nwd) không mở trực tiếp được trong trình duyệt. Hãy xuất từ Navisworks ra FBX.');
    onStep('Đang đọc file…');
    const buf = await file.arrayBuffer();
    onStep('Đang dựng mô hình (lần đầu hơi lâu)…');
    await new Promise(r => setTimeout(r, 30));
    let obj;
    if (name.endsWith('.glb') || name.endsWith('.gltf')) {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      obj = (await new Promise((res, rej) => new GLTFLoader().parse(buf, '', res, rej))).scene;
    } else if (name.endsWith('.fbx')) {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      obj = new FBXLoader().parse(buf, '');
    } else if (name.endsWith('.obj')) {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      obj = new OBJLoader().parse(new TextDecoder().decode(buf));
    } else throw new Error('Chưa hỗ trợ định dạng này. Dùng FBX, GLB, GLTF hoặc OBJ.');
    onStep('Đang tối ưu mô hình…');
    await new Promise(r => setTimeout(r, 30));
    const pack = await objectToPack(obj, quality);
    disposeObject(obj);
    this.loadPack(pack);
    return pack;
  }

  async loadDemo() { const g = buildDemo(); const p = await objectToPack(g, 'full'); disposeObject(g); this.loadPack(p); return p; }

  loadPack(pack) {
    recenterPack(pack);
    pack = withCoplanarFix(pack);   // tách nhẹ các mặt trùng nhau → hết sọc màu (không sửa bản pack đã lưu)
    this.fixStats = pack.fix;
    this.clearSelection();
    for (const b of this.batches) { this.root.remove(b); b.dispose(); }
    this.batches = [];
    this.root.rotation.set(0, 0, 0);
    this.pack = pack;
    this._isSmall = null; this._wbox = null; this._cbox = null; this._children = null;
    if (this._hiGeo) { for (const x of this._hiGeo.values()) x.dispose(); this._hiGeo.clear(); }
    const P = pack;
    const nI = P.instGeom.length;
    this._loc = new Array(nI);
    this._cols = computeColors(P, this.colorMode, this.colorBands, this.root);

    // dựng từng nhóm: đục và trong suốt
    const groups = [[], []];
    for (let i = 0; i < nI; i++) groups[P.colors[i * 4 + 3] < 0.99 ? 1 : 0].push(i);
    groups.forEach((ids, gi) => {
      if (!ids.length) return;
      const used = new Map();
      let nv = 0, ni = 0;
      for (const i of ids) { const g = P.instGeom[i]; if (!used.has(g)) { used.set(g, -1); nv += P.geoms[g].pos.length / 3; ni += P.geoms[g].idx.length; } }
      const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, transparent: gi === 1, depthWrite: gi === 0, flatShading: !!P.flat });
      const bm = new THREE.BatchedMesh(ids.length, Math.max(nv, 3), Math.max(ni, 3), mat);
      bm.sortObjects = gi === 1;          // sắp xếp tốn CPU, chỉ cần cho phần trong suốt
      bm.perObjectFrustumCulled = true;
      bm.userData.opaqueMat = mat;
      for (const g of used.keys()) used.set(g, bm.addGeometry(toBufferGeometry(P.geoms[g], P.flat)));
      const m4 = new THREE.Matrix4(), c4 = new THREE.Vector4();
      for (const i of ids) {
        const k = bm.addInstance(used.get(P.instGeom[i]));
        m4.fromArray(P.matrices, i * 16); bm.setMatrixAt(k, m4);
        c4.fromArray(this._cols, i * 4); bm.setColorAt(k, c4);
        this._loc[i] = [bm, k];
      }
      bm.userData.inst = ids;
      this.root.add(bm);
      this.batches.push(bm);
    });
    // ghost material dùng chung
    this._ghostMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, flatShading: !!P.flat });
    if (this._hiMat) { this._hiMat.dispose(); this._hiMat = null; }

    this._subtree = new Map();
    this.applyPlanes(this.planes);
    this.home(true);
    this.invalidate();
  }

  flipUp() {
    this.root.rotation.x = this.root.rotation.x ? 0 : -Math.PI / 2;
    this.root.updateMatrixWorld(true);
    this._wbox = null; this._cbox = null;
    this.home(true);
  }

  // mode: 'type' (theo loại vật), 'floor' (theo sàn, bands=[{bottom,top}] theo trục up), 'orig' (màu gốc đã cân sáng)
  setColorMode(mode, bands) {
    this.colorMode = mode; this.colorBands = bands || null;
    if (!this.pack) return;
    this.root.updateMatrixWorld(true);
    this._cols = computeColors(this.pack, mode, this.colorBands, this.root);
    this._paint(); this.invalidate();
    return this._cols.legend || [];
  }

  // ---------- tên / cây đối tượng ----------
  getNames() {
    const P = this.pack; if (!P) return [];
    const n = P.names.length, path = new Array(n), out = [];
    for (let i = 0; i < n; i++) {
      const p = P.parent[i];
      const pp = p >= 0 ? path[p] : '';
      const nm = P.names[i];
      path[i] = nm ? (pp ? pp + ' › ' + nm : nm) : pp;
      if (nm && p >= 0) out.push({ id: String(i), name: nm, path: pp });
    }
    return out;
  }

  _instancesOf(node) {
    node = +node;
    if (this._subtree.has(node)) return this._subtree.get(node);
    const P = this.pack;
    if (!this._children) {
      this._children = Array.from({ length: P.names.length }, () => []);
      P.parent.forEach((p, i) => { if (p >= 0) this._children[p].push(i); });
      this._nodeInst = Array.from({ length: P.names.length }, () => []);
      P.instNode.forEach((nd, i) => this._nodeInst[nd].push(i));
    }
    const out = []; const st = [node];
    while (st.length) { const x = st.pop(); for (const i of this._nodeInst[x]) out.push(i); for (const c of this._children[x]) st.push(c); }
    if (this._subtree.size > 2000) this._subtree.clear();
    this._subtree.set(node, out);
    return out;
  }

  // ---------- hình học ----------
  _instBox(i, target) {
    const P = this.pack, g = P.geoms[P.instGeom[i]];
    target.min.fromArray(g.bmin); target.max.fromArray(g.bmax);
    const m = new THREE.Matrix4().fromArray(P.matrices, i * 16).premultiply(this.root.matrixWorld);
    return target.applyMatrix4(m);
  }

  bounds() {
    if (!this.pack) return null;
    this.root.updateMatrixWorld(true);
    if (!this._wbox) {
      const b = new THREE.Box3(), t = new THREE.Box3();
      for (let i = 0; i < this.pack.instGeom.length; i++) b.union(this._instBox(i, t));
      if (b.isEmpty()) return null;
      this._wbox = { min: b.min.toArray(), max: b.max.toArray() };
    }
    return this._wbox;
  }

  boxOf(ids) {
    this.root.updateMatrixWorld(true);
    const b = new THREE.Box3(), t = new THREE.Box3();
    for (const id of ids) for (const i of this._instancesOf(id)) b.union(this._instBox(i, t));
    return b.isEmpty() ? null : { min: b.min.toArray(), max: b.max.toArray() };
  }

  // planes: [{n:[x,y,z], d}] — GIỮ phần có n·p + d >= 0
  applyPlanes(planes) {
    this.planes = planes;
    this.renderer.clippingPlanes = planes.map(p => new THREE.Plane(new THREE.Vector3(...p.n), p.d));
    this.invalidate();
  }
  _visibleByPlanes(pt) { return this.planes.every(p => p.n[0] * pt.x + p.n[1] * pt.y + p.n[2] * pt.z + p.d >= -1e-6); }

  // ---------- camera ----------
  // hộp bao bỏ vật lạc xa — dùng cho toàn cảnh, mặt bằng, chỉ đường
  coreBounds() {
    if (!this.pack) return null;
    if (this._cbox) return this._cbox;
    this.root.updateMatrixWorld(true);
    const t = new THREE.Box3();
    this._cbox = robustBounds(this.pack.instGeom.length, (i, o) => { this._instBox(i, t); o[0] = t.min.x; o[1] = t.min.y; o[2] = t.min.z; o[3] = t.max.x; o[4] = t.max.y; o[5] = t.max.z; }) || this.bounds();
    return this._cbox;
  }

  home(instant) { const b = this.coreBounds(); if (b) this.flyToBox(b, new THREE.Vector3(1, 0.75, 1), instant); }

  flyToBox(b, dir, instant, fill) {
    const min = new THREE.Vector3(...b.min), max = new THREE.Vector3(...b.max);
    const c = min.clone().add(max).multiplyScalar(0.5);
    let d = dir ? dir.clone() : this.camera.position.clone().sub(this._tgt());
    if (d.lengthSq() < 1e-9) d.set(1, 1, 1);
    d.normalize();
    // khoảng cách để hộp chiếm ~80% khung hình (tính theo 8 góc hộp, không theo mặt cầu bao)
    const dist = fitDistance(b, d.toArray(), [0, 1, 0], this.camera.fov * Math.PI / 180, this.camera.aspect, fill);
    const pos = c.clone().add(d.multiplyScalar(dist));
    const all = this.bounds();
    const diag = all ? new THREE.Vector3(...all.max).distanceTo(new THREE.Vector3(...all.min)) : dist;
    this.flyTo(pos, c, instant);
  }

  flyTo(pos, target, instant) {
    if (instant) { this.camera.position.copy(pos); this._tgt().copy(target); this.invalidate(); return; }
    this._moveStart();
    this._tween = { t0: performance.now(), p0: this.camera.position.clone(), q0: this._tgt().clone(), p1: pos, q1: target, dur: 700 };
  }

  _stepTween(now) {
    const tw = this._tween;
    const k = Math.min(1, (now - tw.t0) / tw.dur);
    const e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    this.camera.position.lerpVectors(tw.p0, tw.p1, e);
    this._tgt().lerpVectors(tw.q0, tw.q1, e);
    if (this.nav === 'free') this.camera.lookAt(this._tgt());
    this.invalidate();
    if (k >= 1) { this._tween = null; this._moveEnd(); }
  }

  viewFrom(kind, box, R, U) {
    const b = box || this.bounds(); if (!b) return;
    if (kind === 'top' && R) return this.planView(b, R, U);
    const dirs = { top: new THREE.Vector3(0.0001, 1, 0.0001), iso: new THREE.Vector3(1, 0.75, 1), front: new THREE.Vector3(0, 0.15, 1), side: new THREE.Vector3(1, 0.15, 0) };
    this.flyToBox(b, dirs[kind] || dirs.iso);
  }

  // Mặt bằng: nhìn thẳng xuống, trục R nằm ngang sang phải, U hướng lên màn hình, vừa khít hộp
  planView(b, R, U, instant) {
    const min = new THREE.Vector3(...b.min), max = new THREE.Vector3(...b.max);
    const c = min.clone().add(max).multiplyScalar(0.5), e = max.clone().sub(min);
    const r = new THREE.Vector3(...R), u = new THREE.Vector3(...U);
    const w = Math.abs(e.dot(r)), h = Math.abs(e.dot(u));
    const t = Math.tan(this.camera.fov * Math.PI / 360);
    const dist = Math.max(h / 2 / t, w / 2 / (t * this.camera.aspect)) * 1.12 + e.y / 2;
    // lệch rất nhỏ về phía −U để Orbit giữ đúng hướng xoay của mặt bằng
    const pos = c.clone().add(new THREE.Vector3(0, dist, 0)).addScaledVector(u, -dist * 1e-4);
    this.flyTo(pos, c, instant);
  }

  // ---------- chọn / làm nổi ----------
  _paint() {
    const P = this.pack, c = new THREE.Vector4();
    const ghosting = this.fade > 0.001 && this.sel, hideAll = ghosting && this.fade >= 0.995;
    const A = Math.max(0.02, 1 - this.fade);
    if (this._ghostMat) this._ghostMat.opacity = 1;
    for (const bm of this.batches) {
      bm.material = ghosting && bm.userData.opaqueMat.transparent === false ? this._ghostMat : bm.userData.opaqueMat;
      bm.sortObjects = bm.material === bm.userData.opaqueMat && bm.material.transparent;
      for (const i of bm.userData.inst) {
        const k = this._loc[i][1];
        const isSel = !!(this.sel && this.sel.has(i));
        // SP đang chọn được vẽ riêng bằng khối cam đục ở dưới, nên ẩn bản trong batch
        const isOcc = !!(this._occl && this._occl.has(i));
        bm.setVisibleAt(k, !isSel && !isOcc && !hideAll && !(this._keep && !this._keep.has(i)) && !(this._smallHidden && this._isSmall?.has(i)));
        c.fromArray(this._cols, i * 4); if (ghosting) c.w = Math.min(c.w, A);
        bm.setColorAt(k, c);
      }
    }
    // khối làm nổi
    if (this._hiGroup) { this.root.remove(this._hiGroup); this._hiGroup = null; }
    // vật che: vẽ lại trong suốt, giữ nguyên màu
    if (this._occGroup) { this.root.remove(this._occGroup); this._occGroup.traverse(o => { if (o.material && o.material !== this._hiMat) o.material.dispose(); }); this._occGroup = null; }
    if (this.sel && this._occl?.size && !hideAll) {
      if (!this._hiGeo) this._hiGeo = new Map();
      const og = new THREE.Group(), cc = new THREE.Vector4();
      for (const i of this._occl) {
        const gi = P.instGeom[i];
        if (!this._hiGeo.has(gi)) this._hiGeo.set(gi, toBufferGeometry(P.geoms[gi], P.flat));
        cc.fromArray(this._cols, i * 4);
        const m = new THREE.Mesh(this._hiGeo.get(gi), new THREE.MeshLambertMaterial({ color: new THREE.Color(cc.x, cc.y, cc.z), transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide, flatShading: !!P.flat }));
        m.matrixAutoUpdate = false; m.matrix.fromArray(P.matrices, i * 16); m.renderOrder = 4; m.userData.occInst = i;
        og.add(m);
      }
      this._occGroup = og; this.root.add(og);
    }
    if (this.sel) {
      if (!this._hiMat) this._hiMat = new THREE.MeshLambertMaterial({ color: 0xff6a2b, emissive: 0x6a1a00, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, transparent: true, opacity: 1, flatShading: !!P.flat });
      if (!this._hiGeo) this._hiGeo = new Map();
      const g = new THREE.Group(); let n = 0;
      for (const i of this.sel) {
        if (n++ > 4000) break;
        const gi = P.instGeom[i];
        if (!this._hiGeo.has(gi)) this._hiGeo.set(gi, toBufferGeometry(P.geoms[gi], P.flat));
        const m = new THREE.Mesh(this._hiGeo.get(gi), this._hiMat);
        m.matrixAutoUpdate = false; m.matrix.fromArray(P.matrices, i * 16); m.renderOrder = 5;
        g.add(m);
      }
      this._hiGroup = g; this.root.add(g);
    } else if (this._hiGeo && this._hiGeo.size > 200) { for (const x of this._hiGeo.values()) x.dispose(); this._hiGeo.clear(); }
    this.invalidate();
  }

  focus(ids) {
    this.clearSelection(true);
    const inst = new Set();
    for (const id of ids) for (const i of this._instancesOf(id)) inst.add(i);
    if (!inst.size) { this._paint(); return; }
    this.sel = inst; this.selNodes = ids; this._occl = null;
    this._paint();
    const b = this.boxOf(ids);
    if (b) {
      const box = new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max));
      this.boxHelper = new THREE.Box3Helper(box, 0xff4a10);
      this.boxHelper.material.depthTest = false;
      this.boxHelper.renderOrder = 10;
      this.scene.add(this.boxHelper);
      // SP chiếm phần lớn khung hình, chừa một chút xung quanh để thấy chỗ lắp
      const pad = Math.max(...b.max.map((v, i) => v - b.min[i])) * 0.2;
      this.flyToBox({ min: b.min.map(v => v - pad), max: b.max.map(v => v + pad) }, null, false, 0.9);
    }
  }

  setGhost(on) { this.ghost = on; if (this.sel) this._paint(); }
  // Vật nằm giữa camera và SP đang chọn: bắn tia từ camera tới các điểm trên hộp SP
  // Vật che: bắn tia từ mắt qua lưới 7×7 điểm phủ hình chiếu của SP trên màn hình.
  // Chỉ tính vật mà tia chạm TRƯỚC khi tia đi vào hộp bao SP (tức là nằm giữa mắt và SP).
  // Vật đã làm mờ vẫn được dò (qua nhóm vẽ mờ), nên còn che thì vẫn mờ, hết che thì hiện lại.
  _updateOccluders() {
    const P = this.pack; if (!P || !this.sel || this.fade >= 0.995) { this._setOccl(new Set()); return; }
    this.root.updateMatrixWorld(true); this.camera.updateMatrixWorld();
    const b = new THREE.Box3(), t = new THREE.Box3();
    let n = 0; for (const i of this.sel) { b.union(this._instBox(i, t)); if (++n > 3000) break; }
    if (b.isEmpty()) return;
    // khung hình chiếu của hộp SP (NDC)
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1; const v = new THREE.Vector3();
    for (let k = 0; k < 8; k++) {
      v.set(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).project(this.camera);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    x0 = Math.max(-1, x0); x1 = Math.min(1, x1); y0 = Math.max(-1, y0); y1 = Math.min(1, y1);
    if (x0 > x1 || y0 > y1) { this._setOccl(new Set()); return; }
    const rc = new THREE.Raycaster(), occ = new Set(), q = new THREE.Vector2(), hitBox = new THREE.Vector3();
    const targets = this.batches.filter(x => x.visible);
    if (this._occGroup) targets.push(...this._occGroup.children);
    const N = 7;
    for (let a = 0; a < N; a++) for (let c = 0; c < N; c++) {
      q.set(x0 + (x1 - x0) * (a + 0.5) / N, y0 + (y1 - y0) * (c + 0.5) / N);
      rc.setFromCamera(q, this.camera);
      if (!rc.ray.intersectBox(b, hitBox)) continue;            // tia không đi qua SP
      const far = rc.ray.origin.distanceTo(hitBox); if (far < 1e-6) continue;
      rc.near = 0; rc.far = far * 0.999;
      for (const h of rc.intersectObjects(targets, false)) {
        const inst = h.object.userData.occInst ?? h.object.userData.inst?.[h.batchId];
        if (inst == null || this.sel.has(inst) || !this._visibleByPlanes(h.point)) continue;
        occ.add(inst);
      }
      if (occ.size > 400) break;
    }
    this._setOccl(occ);
  }
  _setOccl(occ) {
    const old = this._occl || new Set();
    if (old.size === occ.size && [...occ].every(i => old.has(i))) return;
    this._occl = occ; this._paint(); this.invalidate();
  }

  setFade(f) { this.fade = Math.min(1, Math.max(0, f)); if (this.sel) { this._paint(); this.invalidate(); this._updateOccluders(); } }

  clearSelection(noPaint) {
    const had = !!this.sel;
    this.sel = null; this.selNodes = []; this._occl = null;
    if (this.boxHelper) { this.scene.remove(this.boxHelper); this.boxHelper.dispose?.(); this.boxHelper = null; }
    if (had && !noPaint) this._paint();
    this.invalidate();
  }

  // ---------- Điều hướng kiểu Navisworks ----------
  _tgt() { return this.nav === 'free' && this.tb ? this.tb.target : this.controls.target; }

  // 'orbit': xoay quanh tâm, giữ trục đứng (Orbit của Navisworks)
  // 'free' : xoay tự do mọi hướng (Free Orbit)
  // 'pan'  : một ngón/chuột trái để kéo mô hình
  setNavMode(m) {
    const prevT = this._tgt().clone();
    this.nav = m;
    if (m === 'free') {
      if (!this.tb) {
        this.tb = new TrackballControls(this.camera, this.renderer.domElement);
        this.tb.rotateSpeed = 2.6; this.tb.zoomSpeed = 1.1; this.tb.panSpeed = 0.9;
        this.tb.staticMoving = false; this.tb.dynamicDampingFactor = 0.18;
        this.tb.addEventListener('change', () => this.invalidate());
        this.tb.addEventListener('start', () => this._moveStart());
        this.tb.addEventListener('end', () => this._moveEnd());
      }
      this.tb.target.copy(prevT); this.tb.handleResize();
      this.controls.enabled = false; this.tb.enabled = true;
    } else {
      if (this.tb) this.tb.enabled = false;
      // trở lại Orbit: dựng thẳng camera như Navisworks
      this.camera.up.set(0, 1, 0);
      this.controls.target.copy(prevT);
      this.controls.enabled = true;
      const pan = m === 'pan';
      this.controls.mouseButtons.LEFT = pan ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
      this.controls.mouseButtons.RIGHT = pan ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
      this.controls.touches.ONE = pan ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
      this.camera.lookAt(this.controls.target);
    }
    this.invalidate();
  }

  armPivot() { this._armPivot = true; }
  // chạm kế tiếp trên mô hình → cb([x,y,z]) (dùng cho chỉ đường)
  armPoint(cb) { this._armPoint = cb; }

  // ---------- Chỉ đường ----------
  // pts: [[x,y,z]...] theo toạ độ thế giới; vẽ ống + mũi tên + điểm đầu/cuối, luôn nổi trên mô hình
  drawRoute(pts) {
    this.clearRoute();
    if (!pts || pts.length < 2) return;
    const b = this.bounds();
    const diag = b ? Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) : 50;
    const r = Math.max(diag * 0.0022, 0.02);
    const g = new THREE.Group(); g.renderOrder = 30;
    const mat = new THREE.MeshBasicMaterial({ color: 0x1e88e5, depthTest: false, transparent: true, opacity: .92 });
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true });
    const up = new THREE.Vector3(0, 1, 0);
    const P = pts.map(a => new THREE.Vector3(...a));
    let total = 0; for (let i = 1; i < P.length; i++) total += P[i].distanceTo(P[i - 1]);
    const step = Math.max(total / 14, r * 18);
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], c = P[i], d = c.clone().sub(a), L = d.length();
      if (L < 1e-6) continue;
      const dir = d.clone().normalize();
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 10, 1), mat);
      cyl.position.copy(a).addScaledVector(d, .5);
      cyl.quaternion.setFromUnitVectors(up, dir); cyl.renderOrder = 30; g.add(cyl);
      const j = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mat); j.position.copy(c); j.renderOrder = 30; g.add(j);
      for (let t = step / 2; t < L; t += step) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(r * 2.4, r * 5, 12), arrowMat);
        cone.position.copy(a).addScaledVector(dir, t); cone.quaternion.setFromUnitVectors(up, dir); cone.renderOrder = 31; g.add(cone);
      }
    }
    const st = new THREE.Mesh(new THREE.SphereGeometry(r * 4, 20, 14), new THREE.MeshBasicMaterial({ color: 0x1e88e5, depthTest: false }));
    st.position.copy(P[0]); st.renderOrder = 32; g.add(st);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 6.5, r * 1.1, 8, 32), new THREE.MeshBasicMaterial({ color: 0x1e88e5, depthTest: false, transparent: true, opacity: .5 }));
    ring.position.copy(P[0]); ring.rotation.x = Math.PI / 2; ring.renderOrder = 32; g.add(ring);
    const pin = new THREE.Mesh(new THREE.ConeGeometry(r * 4, r * 10, 16), new THREE.MeshBasicMaterial({ color: 0xff6a2b, depthTest: false }));
    pin.position.copy(P[P.length - 1]).add(new THREE.Vector3(0, r * 9, 0)); pin.rotation.x = Math.PI; pin.renderOrder = 32; g.add(pin);
    this._route = g; this.scene.add(g); this.invalidate();
  }
  clearRoute() {
    if (!this._route) return;
    this.scene.remove(this._route);
    this._route.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); });
    this._route = null; this.invalidate();
  }
  // chiếu điểm 3D ra toạ độ màn hình (px trong khung xem)
  project(p) {
    const v = new THREE.Vector3(...p).project(this.camera);
    const el = this.renderer.domElement, w = el.clientWidth, h = el.clientHeight;
    return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, front: v.z < 1 && v.z > -1, w, h };
  }
  // Kết cấu của giàn chứa SP (id = nút SP); không có id → kết cấu cả mô hình
  rigStructure(id) {
    const P = this.pack; if (!P) return null;
    this._instancesOf(0);
    const chain = []; let x = id != null ? +id : 0;
    while (x >= 0) { chain.unshift(x); x = P.parent[x]; }
    const rig = chain.length > 1 ? pickRig(chain, (nd) => this._instancesOf(nd).length) : chain[0];
    const memo = new Map();
    const kindOf = (nd) => {
      if (memo.has(nd)) return memo.get(nd);
      let y = nd, d = 0, r = null;
      while (y >= 0 && d < 7 && !r) { if (P.names[y]) r = structKind(P.names[y]); if (y === rig) break; y = P.parent[y]; d++; }
      memo.set(nd, r); return r;
    };
    const keep = new Set();
    for (const i of this._instancesOf(rig)) if (kindOf(P.instNode[i]) !== 'other') keep.add(i);
    if (keep.size < 10) for (const i of this._instancesOf(rig)) keep.add(i);
    const list = [...keep], t = new THREE.Box3();
    const box = robustBounds(list.length, (k, o) => { this._instBox(list[k], t); o[0] = t.min.x; o[1] = t.min.y; o[2] = t.min.z; o[3] = t.max.x; o[4] = t.max.y; o[5] = t.max.z; });
    return { keep, box: box ? { min: box.min, max: box.max } : null };
  }
  showOnly(keep) { this._keep = keep || null; this._paint(); this.invalidate(); }
  getCam() { return { pos: this.camera.position.toArray(), target: this._tgt().toArray() }; }
  restoreCam(c) { if (c) this.flyTo(new THREE.Vector3(...c.pos), new THREE.Vector3(...c.target)); }
  setCamera(pos, target) {
    this._tween = null;
    if (this.nav === 'free') this.setNavMode('orbit');
    this.camera.position.set(...pos); this._tgt().set(...target);
    this.invalidate();
  }
  // tên trục ngang để đọc hướng đi (FBX Navisworks: X→x, Y→ -z)
  axisInfo(i) { return i === 0 ? { name: 'X', flip: 1 } : i === 2 ? { name: 'Y', flip: -1 } : { name: 'Z', flip: 1 }; }

  _pivotMarker() {
    if (!this._pm) {
      const g = new THREE.SphereGeometry(1, 16, 12);
      this._pm = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x1fb85a, depthTest: false, transparent: true, opacity: .9 }));
      this._pm.renderOrder = 20; this._pm.visible = false;
      this.scene.add(this._pm);
    }
    return this._pm;
  }
  _showPivot(ms = 900) {
    const pm = this._pivotMarker();
    const t = this._tgt();
    pm.position.copy(t);
    pm.scale.setScalar(this.camera.position.distanceTo(t) * 0.012);
    pm.visible = true; this.invalidate();
    clearTimeout(this._pmT); this._pmT = setTimeout(() => { pm.visible = false; this.invalidate(); }, ms);
  }

  _raycast(cx, cy, all) {
    const el = this.renderer.domElement, rect = el.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    const ghosting = this.fade > 0.001 && this.sel && !all;
    const targets = ghosting ? [] : [...this.batches];
    if (this._hiGroup) targets.push(this._hiGroup);
    return rc.intersectObjects(targets, true).filter(h => this._visibleByPlanes(h.point));
  }

  // Đặt tâm xoay tại điểm chạm, camera giữ nguyên (giống Navisworks)
  setPivotAt(cx, cy) {
    const h = this._raycast(cx, cy, true)[0];
    if (!h) return false;
    this._tween = null;
    this._tgt().copy(h.point);
    if (this.nav === 'free') this.camera.lookAt(h.point);
    this._showPivot(1400);
    this.onPivot?.();
    return true;
  }

  _setupPick() {
    const el = this.renderer.domElement;
    let down = null, lastTap = null, pickT = null;
    el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    el.addEventListener('pointermove', e => { if (down && this.nav !== 'pan' && !this._pm?.visible && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) this._showPivot(100000); });
    el.addEventListener('pointerup', () => { if (this._pm?.visible) this._showPivot(500); });
    el.addEventListener('pointerup', e => {
      if (!down || !this.pack) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const dt = performance.now() - down.t;
      down = null;
      if (moved > 6 || dt > 500) return;
      const now = performance.now();
      // chạm hai lần (hoặc đã bấm "Đặt tâm xoay") → đặt tâm xoay
      if (this._armPoint) {
        const cb = this._armPoint; this._armPoint = null; clearTimeout(pickT); lastTap = null;
        const h = this._raycast(e.clientX, e.clientY, true)[0];
        cb(h ? h.point.toArray() : null);
        return;
      }
      if (this._armPivot || (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30)) {
        clearTimeout(pickT); lastTap = null;
        const armed = this._armPivot; this._armPivot = false;
        if (!this.setPivotAt(e.clientX, e.clientY) && armed) this.onPivot?.(false);
        return;
      }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      const cx = e.clientX, cy = e.clientY;
      clearTimeout(pickT);
      pickT = setTimeout(() => this._pick(cx, cy), 300);
    });
  }

  _pick(cx, cy) {
    const hits = this._raycast(cx, cy);
    if (!hits.length) { this.onPick(null); return; }
    if (!hits[0].object.isBatchedMesh) return; // chạm lại SP đang chọn: giữ nguyên
    const inst = hits[0].object.userData.inst[hits[0].batchId];
    // chọn nút có tên gần nhất (thường là đối tượng trong Navisworks)
    let nd = this.pack.instNode[inst];
    while (nd >= 0 && !this.pack.names[nd]) nd = this.pack.parent[nd];
    this.onPick(nd > 0 ? String(nd) : null);
  }
}

// Toạ độ đỉnh của từng lưới được dời về quanh tâm của chính nó, phần dời cộng vào ma trận instance.
// Tránh mất độ chính xác float32 trên GPU khi mô hình nằm ở toạ độ lớn (nguyên nhân hay gặp gây nháy).
// Dò mặt trùng giữa các vật và dời vật nhỏ hơn vài mm (xem coplanarFix trong fit.js)
function withCoplanarFix(P) {
  const n = P.instGeom.length; if (!n || globalThis.__x3dNoFix) return P;
  const m = new THREE.Matrix4(), t = new THREE.Box3();
  const boxAt = (i, o) => {
    const g = P.geoms[P.instGeom[i]];
    t.min.fromArray(g.bmin); t.max.fromArray(g.bmax); t.applyMatrix4(m.fromArray(P.matrices, i * 16));
    o[0] = t.min.x; o[1] = t.min.y; o[2] = t.min.z; o[3] = t.max.x; o[4] = t.max.y; o[5] = t.max.z;
  };
  // đơn vị: mô hình rất lớn thường là mm
  const all = new THREE.Box3(); const o = new Float64Array(6);
  for (let i = 0; i < n; i += Math.max(1, (n / 5000) | 0)) { boxAt(i, o); all.expandByPoint(new THREE.Vector3(o[0], o[1], o[2])); all.expandByPoint(new THREE.Vector3(o[3], o[4], o[5])); }
  const unit = all.max.distanceTo(all.min) > 3000 ? 0.001 : 1;
  const r = coplanarFix(n, boxAt, { unit, up: UP });
  if (!r.moved) return { ...P, fix: r };
  const M = Float32Array.from(P.matrices);
  for (let i = 0; i < n; i++) { M[i * 16 + 12] += r.off[i * 3]; M[i * 16 + 13] += r.off[i * 3 + 1]; M[i * 16 + 14] += r.off[i * 3 + 2]; }
  return { ...P, matrices: M, fix: { moved: r.moved, pairs: r.pairs, dups: r.dups } };
}

function recenterPack(P) {
  if (P.centered) return;
  const cs = P.geoms.map(g => {
    const c = [(g.bmin[0] + g.bmax[0]) / 2, (g.bmin[1] + g.bmax[1]) / 2, (g.bmin[2] + g.bmax[2]) / 2];
    const n = g.pos.length / 3;
    for (let i = 0; i < n; i++) { g.pos[i * 3] -= c[0]; g.pos[i * 3 + 1] -= c[1]; g.pos[i * 3 + 2] -= c[2]; }
    for (let k = 0; k < 3; k++) { g.bmin[k] -= c[k]; g.bmax[k] -= c[k]; }
    return c;
  });
  const M = P.matrices;
  for (let i = 0; i < P.instGeom.length; i++) {
    const c = cs[P.instGeom[i]], o = i * 16;
    // ma trận cột: t' = R·c + t
    M[o + 12] += M[o] * c[0] + M[o + 4] * c[1] + M[o + 8] * c[2];
    M[o + 13] += M[o + 1] * c[0] + M[o + 5] * c[1] + M[o + 9] * c[2];
    M[o + 14] += M[o + 2] * c[0] + M[o + 6] * c[1] + M[o + 10] * c[2];
  }
  P.centered = true;
}

function supportsClipControl() {
  try { const c = document.createElement('canvas'); const gl = c.getContext('webgl2'); const ok = !!gl?.getExtension('EXT_clip_control'); gl?.getExtension('WEBGL_lose_context')?.loseContext(); return ok; }
  catch (e) { return false; }
}

// ================= Chuyển cảnh three.js → "pack" gọn =================
export const QUALITY = {
  full: { flat: false, err: 0, label: 'Đầy đủ' },
  vua: { flat: true, err: 0.0004, label: 'Vừa' },
  nhe: { flat: true, err: 0.0015, drop: true, label: 'Nhẹ' },
};
let MS = null;
async function loadSimplifier() {
  if (MS) return MS;
  try { const m = await import('meshoptimizer/meshopt_simplifier.js'); await m.MeshoptSimplifier.ready; MS = m.MeshoptSimplifier; }
  catch (e) { console.warn('Không tải được bộ giản lược lưới', e); }
  return MS;
}

async function objectToPack(root, qName = 'vua') {
  const qq = QUALITY[qName] || QUALITY.vua;
  if (qq.err) await loadSimplifier();
  root.updateMatrixWorld(true);
  const mb = new THREE.Box3().setFromObject(root);
  const mdiag = mb.isEmpty() ? 1 : mb.max.distanceTo(mb.min);
  const q = { ...qq, err: qq.err * mdiag };
  const S = { trisIn: 0, trisOut: 0, dropped: 0 };
  const _sc = new THREE.Vector3();
  const names = [], parent = [];
  const geoms = [], gkey = new Map();
  const instGeom = [], instNode = [], mats = [], cols = [];
  const col = new THREE.Color();

  const addGeom = (geo, group, scale) => {
    const key = geo.uuid + (group ? ':' + group.start : '');
    if (gkey.has(key)) return gkey.get(key);
    const g = extractGeom(geo, group, q, scale, S);
    if (!g) { gkey.set(key, -1); return -1; }
    geoms.push(g); gkey.set(key, geoms.length - 1);
    return geoms.length - 1;
  };

  const walk = (o, p) => {
    const id = names.length;
    names.push((o.name || '').trim()); parent.push(p);
    if (o.isMesh && o.geometry && o.visible !== false) {
      const geo = o.geometry;
      const matArr = Array.isArray(o.material) ? o.material : [o.material];
      const parts = Array.isArray(o.material) && geo.groups.length ? geo.groups.map(g => [g, matArr[g.materialIndex] || matArr[0]]) : [[null, matArr[0]]];
      for (const [group, m] of parts) {
        const gi = addGeom(geo, group, _sc.setFromMatrixScale(o.matrixWorld).x || 1);
        if (gi < 0) continue;
        instGeom.push(gi); instNode.push(id);
        mats.push(...o.matrixWorld.elements);
        if (m && m.color) col.copy(m.color); else col.set(0xb8bec6);
        const op = m && m.transparent ? Math.max(0.15, m.opacity ?? 1) : 1;
        cols.push(col.r, col.g, col.b, op);
      }
    }
    for (const c of o.children) walk(c, id);
  };
  walk(root, -1);

  // Dời gốc toạ độ theo phương ngang về giữa mô hình (toạ độ Navisworks thường rất lớn → rung hình)
  const matrices = new Float64Array(mats);
  recenterPack({ geoms, instGeom, matrices });   // làm trên số double trước khi đổi sang float32
  const b = new THREE.Box3(), t = new THREE.Box3(), m4 = new THREE.Matrix4();
  for (let i = 0; i < instGeom.length; i++) {
    const g = geoms[instGeom[i]];
    t.min.fromArray(g.bmin); t.max.fromArray(g.bmax);
    b.union(t.applyMatrix4(m4.fromArray(matrices, i * 16)));
  }
  const off = b.isEmpty() ? [0, 0, 0] : [(b.min.x + b.max.x) / 2, 0, (b.min.z + b.max.z) / 2];
  for (let i = 0; i < instGeom.length; i++) { matrices[i * 16 + 12] -= off[0]; matrices[i * 16 + 14] -= off[2]; }

  // vật nhỏ (để ẩn tạm khi xoay trên máy yếu): bán kính < 0.6% kích thước mô hình
  const diag = b.isEmpty() ? 1 : b.max.distanceTo(b.min);
  const small = [];
  const s = new THREE.Vector3();
  for (let i = 0; i < instGeom.length; i++) {
    const g = geoms[instGeom[i]];
    m4.fromArray(matrices, i * 16);
    const sc = s.setFromMatrixScale(m4).x || 1;
    const r = Math.hypot(g.bmax[0] - g.bmin[0], g.bmax[1] - g.bmin[1], g.bmax[2] - g.bmin[2]) / 2 * Math.abs(sc);
    if (r < diag * 0.006) small.push(i);
  }

  return {
    v: 2, centered: true, flat: !!q.flat, quality: qName, names, parent: Int32Array.from(parent), geoms,
    instGeom: Uint32Array.from(instGeom), instNode: Uint32Array.from(instNode),
    matrices: Float32Array.from(matrices), colors: Float32Array.from(cols), offset: off,
    small: Uint32Array.from(small),
    stats: { instances: instGeom.length, geoms: geoms.length, tris: geoms.reduce((a, g) => a + g.idx.length / 3, 0), trisIn: S.trisIn, trisOut: S.trisOut, dropped: S.dropped },
  };
}

// ---------- tô màu ----------
// Loại vật nhận theo tên (và tên các nhóm cha) — tiếng Anh lẫn tiếng Việt không dấu.
const CATS = [
  ['valve',  0xd2463c, /\b(valve|van|damper)\b/],
  ['rail',   0xe8c547, /(handrail|hand rail|guardrail|guard rail|railing|lan can|tay vin|toe ?plate|kickplate)/],
  ['stair',  0xc0783e, /(stair|cau thang|thang bo|thang day|thang leo|ladder|step|bac thang)/],
  ['tray',   0xe49b2d, /(cable|tray|trunking|conduit|electric|\bcap\b|mang cap|thang cap|busbar|\bdien\b)/],
  ['duct',   0x7fb2df, /(duct|hvac|ong gio|\bair\b|\bfan\b|louver)/],
  ['pipe',   0x2f9c8b, /(pipe|piping|\bong\b|elbow|flange|\btee\b|reducer|nozzle|coupling|spool|\bline\b)/],
  ['equip',  0x2c62b8, /(equip|thiet bi|machine|\bmay\b|pump|\bbom\b|motor|tank|\bbon\b|vessel|silo|hopper|conveyor|bang tai|mixer|filter|cyclone|boiler|compressor|skid|\bsp\b|panel|tu dien)/],
  ['steel',  0x63809c, /(beam|column|\bcot\b|\bdam\b|brace|bracing|truss|girder|purlin|xa go|rafter|strut|frame|khung|angle|channel|\b(hea|heb|hem|ipe|ub|uc|upn|upe|chs|shs|rhs|pfc)\s?\d|\b[hlwci]\s?\d{2,3}\s?x)/],
  ['grate',  0xb9b2a5, /(grating|grate|deck|floor|slab|\bsan\b|plate|checker|platform|walkway|san thao tac)/],
  ['conc',   0xa7a39d, /(concrete|be tong|wall|tuong|foundation|\bmong\b|pedestal|footing|\bpile\b|plinth)/],
  ['steel',  0x63809c, /(steel|thep|structur|ket cau|\bkc\b)/],
];
// bảng màu dịu cho nhóm không đoán được loại (khác nhau theo nhóm cha)
const CAT_VI = { valve: 'Van', rail: 'Lan can', stair: 'Cầu thang', tray: 'Máng cáp/điện', duct: 'Ống gió', pipe: 'Ống', equip: 'Thiết bị', steel: 'Kết cấu thép', grate: 'Sàn/grating', conc: 'Bê tông/tường' };
const SOFT = [0x8ea4b8, 0xa9b48f, 0xb79f8a, 0x9a93b8, 0x86aeab, 0xc1a37a, 0x9db0c9, 0xb39aa8, 0x92a88f, 0xa7a7b4];
const FLOOR_COL = [0x5b86b4, 0xe0955a, 0x63a86b, 0xa586bf, 0xcfae4a, 0x55adb9];
const plain = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[_\-./]+/g, ' ');
const hashStr = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return h >>> 0; };

export function computeColors(P, mode, bands, root) {
  const n = P.instGeom.length, out = new Float32Array(n * 4), c = new THREE.Color();
  // màu gốc đã cân: giữ sắc, kéo độ sáng về khoảng dễ nhìn (trắng loá / đen đặc đều khó nhìn)
  const balanced = (i) => {
    c.setRGB(P.colors[i * 4], P.colors[i * 4 + 1], P.colors[i * 4 + 2]);
    const hsl = {}; c.getHSL(hsl);
    c.setHSL(hsl.h, Math.min(hsl.s, 0.75), Math.min(0.72, Math.max(0.3, hsl.l)));
  };
  if (mode === 'floor' && bands && bands.length) {
    const t = new THREE.Box3(), m = new THREE.Matrix4(), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const g = P.geoms[P.instGeom[i]];
      t.min.fromArray(g.bmin); t.max.fromArray(g.bmax);
      t.applyMatrix4(m.fromArray(P.matrices, i * 16).premultiply(root.matrixWorld)); t.getCenter(v);
      const band = (y) => bands.findIndex(b => b && b.bottom != null && b.top != null && y >= b.bottom && y < b.top);
      const lo = t.min.getComponent(UP), hi = t.max.getComponent(UP), e = (hi - lo) * 0.1;
      const fi = band(v.getComponent(UP));
      // vật xuyên nhiều sàn (cột, ống đứng) để xám trung tính cho khỏi lẫn
      if (fi >= 0 && band(lo + e) !== band(hi - e)) c.setHex(0xa3aab3);
      else if (fi >= 0) c.setHex(FLOOR_COL[fi % FLOOR_COL.length]); else c.setHex(0xa3aab3);
      out.set([c.r, c.g, c.b, P.colors[i * 4 + 3]], i * 4);
    }
    out.legend = bands.map((b, i) => ({ label: b.code || ('Sàn ' + (i + 1)), hex: FLOOR_COL[i % FLOOR_COL.length] }));
    return out;
  }
  if (mode !== 'type') { for (let i = 0; i < n; i++) { balanced(i); out.set([c.r, c.g, c.b, P.colors[i * 4 + 3]], i * 4); } return out; }
  // theo loại: đi từ nút lên tối đa 5 cấp cha, nút gần nhất có tên khớp sẽ quyết định
  const memo = new Map();
  const catOf = (nd) => {
    if (memo.has(nd)) return memo.get(nd);
    let x = nd, depth = 0, res = null;
    while (x >= 0 && depth < 6 && !res) {
      const nm = P.names[x];
      if (nm) { const t = ' ' + plain(nm) + ' '; for (const k of CATS) if (k[2].test(t)) { res = k; break; } }
      x = P.parent[x]; depth++;
    }
    memo.set(nd, res);
    return res;
  };
  const groupKey = (nd) => {   // nhóm cha cấp 2 dưới gốc — thường là layer / hệ thống trong Navisworks
    const chain = []; let x = nd;
    while (x >= 0) { chain.push(x); x = P.parent[x]; }
    const pick = chain[Math.max(0, chain.length - 3)];
    return P.names[pick] || '';
  };
  const used = new Map();
  for (let i = 0; i < n; i++) {
    const nd = P.instNode[i], k = catOf(nd);
    if (k) used.set(k[0], (used.get(k[0]) || 0) + 1);
    if (k) c.setHex(k[1]);
    else {
      // không đoán được: giữ màu gốc nếu có sắc rõ, còn xám/trắng thì tô dịu theo nhóm
      balanced(i); const hsl = {}; c.getHSL(hsl);
      if (hsl.s < 0.18) c.setHex(SOFT[hashStr(groupKey(nd)) % SOFT.length]);
    }
    out.set([c.r, c.g, c.b, P.colors[i * 4 + 3]], i * 4);
  }
  out.legend = [...used.entries()].sort((a, b) => b[1] - a[1])
    .map(([k]) => ({ label: CAT_VI[k], hex: CATS.find(x => x[0] === k)[1] }));
  return out;
}

// Lấy lưới của một mesh: gộp đỉnh trùng, (tuỳ chất lượng) bỏ normal và giản lược.
// q: { flat, err } — err là sai số giản lược tuyệt đối (đơn vị mô hình) hoặc 0 để giữ nguyên.
function extractGeom(geo, group, q, scale, S) {
  const pa = geo.attributes.position;
  if (!pa || pa.count < 3) return null;
  if (geo.drawMode !== undefined && geo.drawMode !== 0) return null;
  let idx;
  if (geo.index) idx = geo.index.array;
  else { idx = new Uint32Array(pa.count); for (let i = 0; i < pa.count; i++) idx[i] = i; }
  if (group) idx = idx.subarray(group.start, group.start + group.count);
  const nTri = Math.floor(idx.length / 3) * 3;
  if (nTri < 3) return null;
  S.trisIn += nTri / 3;

  // đọc toạ độ (và normal nếu giữ) ra mảng thường
  const n0 = pa.count;
  const P = new Float32Array(n0 * 3);
  for (let v = 0; v < n0; v++) { P[v * 3] = pa.getX(v); P[v * 3 + 1] = pa.getY(v); P[v * 3 + 2] = pa.getZ(v); }
  const na = !q.flat && geo.attributes.normal;
  let N = null;
  if (na) { N = new Int8Array(n0 * 3); for (let v = 0; v < n0; v++) { N[v * 3] = Math.round(na.getX(v) * 127); N[v * 3 + 1] = Math.round(na.getY(v) * 127); N[v * 3 + 2] = Math.round(na.getZ(v) * 127); } }

  // gộp đỉnh trùng hệt nhau (FBX từ Navisworks lặp đỉnh cho từng tam giác)
  const PU = new Uint32Array(P.buffer);
  let cap = 1; while (cap < n0 * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const remap = new Int32Array(n0).fill(-1);
  const keep = [];
  const used = new Uint8Array(n0);
  for (let i = 0; i < nTri; i++) used[idx[i]] = 1;
  for (let v = 0; v < n0; v++) {
    if (!used[v]) continue;
    let h = (Math.imul(PU[v * 3], 73856093) ^ Math.imul(PU[v * 3 + 1], 19349663) ^ Math.imul(PU[v * 3 + 2], 83492791));
    if (N) h ^= Math.imul((N[v * 3] & 255) | ((N[v * 3 + 1] & 255) << 8) | ((N[v * 3 + 2] & 255) << 16), 2654435761);
    let slot = (h >>> 0) & (cap - 1);
    for (;;) {
      const u = table[slot];
      if (u < 0) { table[slot] = v; remap[v] = keep.length; keep.push(v); break; }
      if (PU[u * 3] === PU[v * 3] && PU[u * 3 + 1] === PU[v * 3 + 1] && PU[u * 3 + 2] === PU[v * 3 + 2] &&
          (!N || (N[u * 3] === N[v * 3] && N[u * 3 + 1] === N[v * 3 + 1] && N[u * 3 + 2] === N[v * 3 + 2]))) { remap[v] = remap[u]; break; }
      slot = (slot + 1) & (cap - 1);
    }
  }
  const n = keep.length;
  if (n < 3) return null;
  let pos = new Float32Array(n * 3);
  let nor = N ? new Int8Array(n * 3) : null;
  for (let j = 0; j < n; j++) {
    const v = keep[j];
    pos[j * 3] = P[v * 3]; pos[j * 3 + 1] = P[v * 3 + 1]; pos[j * 3 + 2] = P[v * 3 + 2];
    if (nor) { nor[j * 3] = N[v * 3]; nor[j * 3 + 1] = N[v * 3 + 1]; nor[j * 3 + 2] = N[v * 3 + 2]; }
  }
  // bỏ tam giác suy biến sau khi gộp
  let tri = new Uint32Array(nTri); let t = 0;
  for (let i = 0; i < nTri; i += 3) {
    const a = remap[idx[i]], b = remap[idx[i + 1]], c = remap[idx[i + 2]];
    if (a === b || b === c || a === c) continue;
    tri[t++] = a; tri[t++] = b; tri[t++] = c;
  }
  tri = tri.subarray(0, t);
  if (!t) return null;

  // giản lược lưới
  if (q.err > 0 && MS && t > 36) {
    const err = q.err / Math.max(scale, 1e-6);
    const [out] = MS.simplify(tri, pos, 3, 0, err, q.drop ? ['ErrorAbsolute', 'Prune'] : ['ErrorAbsolute']);
    if (out.length >= 3) tri = out;
    else if (q.drop) { S.dropped++; return null; }
  }
  // nén lại các đỉnh còn dùng
  const rm = new Int32Array(n).fill(-1); let m = 0;
  for (let i = 0; i < tri.length; i++) if (rm[tri[i]] < 0) rm[tri[i]] = m++;
  const pos2 = new Float32Array(m * 3); const nor2 = nor ? new Int8Array(m * 3) : null;
  const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < n; v++) {
    const j = rm[v]; if (j < 0) continue;
    for (let k = 0; k < 3; k++) {
      const x = pos[v * 3 + k]; pos2[j * 3 + k] = x;
      if (x < bmin[k]) bmin[k] = x; if (x > bmax[k]) bmax[k] = x;
      if (nor2) nor2[j * 3 + k] = nor[v * 3 + k];
    }
  }
  const idxOut = m > 65535 ? new Uint32Array(tri.length) : new Uint16Array(tri.length);
  for (let i = 0; i < tri.length; i++) idxOut[i] = rm[tri[i]];
  S.trisOut += tri.length / 3;
  const g = { pos: pos2, nor: nor2, idx: idxOut, bmin, bmax };
  if (!q.flat && !nor2) computeNormalsInto(g);
  return g;
}

function computeNormalsInto(g) {
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
  bg.setIndex(new THREE.BufferAttribute(g.idx, 1));
  bg.computeVertexNormals();
  const na = bg.attributes.normal.array;
  g.nor = new Int8Array(na.length);
  for (let i = 0; i < na.length; i++) g.nor[i] = Math.round(na[i] * 127);
  bg.dispose();
}

function toBufferGeometry(g, flat) {
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
  if (!flat && g.nor) bg.setAttribute('normal', new THREE.BufferAttribute(g.nor, 3, true));
  bg.setIndex(new THREE.BufferAttribute(g.idx instanceof Uint32Array ? g.idx : new Uint32Array(g.idx), 1));
  return bg;
}

function disposeObject(o) {
  o.traverse(m => {
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mt of mats) { mt.map?.dispose?.(); mt.dispose?.(); }
  });
}

// ---------- Mô hình mẫu: giàn 4 sàn SCD / CD / WSP / MD ----------
function buildDemo() {
  const g = new THREE.Group(); g.name = 'Mô hình mẫu';
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ad });
  const steel = new THREE.MeshStandardMaterial({ color: 0x5f6b78 });
  const palette = [0x2f80ed, 0x27ae60, 0xf2c94c, 0xeb5757, 0x9b51e0, 0x00a3a3];
  const levels = [['SCD', 0], ['CD', 7], ['WSP', 14], ['MD', 21]];
  const legs = new THREE.Group(); legs.name = 'Chân giàn';
  for (const [x, z] of [[-14, -9], [14, -9], [-14, 9], [14, 9]]) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(.7, .7, 30, 16), steel);
    m.position.set(x, 13, z); m.name = `Leg ${x < 0 ? 'A' : 'B'}${z < 0 ? '1' : '2'}`; legs.add(m);
  }
  g.add(legs);
  let k = 0;
  for (const [code, y] of levels) {
    const lv = new THREE.Group(); lv.name = code;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(32, .4, 22), deckMat);
    slab.position.set(0, y, 0); slab.name = `${code} Deck Plate`; lv.add(slab);
    for (let i = 0; i < 6; i++) {
      const tag = `${code}-${['P', 'V', 'E', 'T', 'K', 'F'][i]}-${100 + i + 1}${i % 2 ? 'A' : ''}`;
      const mat = new THREE.MeshStandardMaterial({ color: palette[(i + k) % palette.length] });
      let m;
      if (i % 3 === 0) m = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 3.2, 20), mat);
      else if (i % 3 === 1) { m = new THREE.Mesh(new THREE.CapsuleGeometry(.9, 3, 6, 16), mat); m.rotation.z = Math.PI / 2; }
      else m = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 1.8), mat);
      m.position.set(-10 + (i % 3) * 10, y + 1.9, i < 3 ? -5 : 5); m.name = tag; lv.add(m);
    }
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, 20, 10), new THREE.MeshStandardMaterial({ color: 0xd38b2c }));
    pipe.rotation.z = Math.PI / 2; pipe.position.set(0, y + 4.5, 0); pipe.name = `${code}-PIPE-200-HC`; lv.add(pipe);
    g.add(lv); k++;
  }
  // cầu thang nối các sàn (để thử chỉ đường)
  const stairMat = new THREE.MeshStandardMaterial({ color: 0x8d6e63 });
  for (let i = 0; i < 3; i++) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(2, 7, 3), stairMat);
    st.position.set(13 - i * 26 * (i % 2), 3.5 + i * 7, -8 + 16 * (i % 2)); st.position.x = i % 2 ? -13 : 13;
    st.name = `Stair ${levels[i][0]}-${levels[i + 1][0]}`; g.add(st);
  }
  return g;
}

// dùng cho kiểm thử hiệu năng
export { objectToPack };
