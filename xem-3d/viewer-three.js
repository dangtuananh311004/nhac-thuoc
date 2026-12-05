// Trình xem dùng three.js: mở file FBX / GLB / GLTF / OBJ xuất từ Navisworks, hoặc mô hình mẫu.
// Trục đứng (cao độ) của trình xem này luôn là Y.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

const UP = 1; // chỉ số trục đứng: 0=x 1=y 2=z

export class ThreeViewer {
  constructor(container) {
    this.kind = 'three';
    this.up = UP;
    this.container = container;
    this.onPick = () => {};
    this.planes = [];
    this.ghost = true;
    this.selected = [];
    this.index = []; // {id, name, path, obj}

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.localClippingEnabled = false;
    r.setClearColor(0xe9edf1);
    container.appendChild(r.domElement);
    r.domElement.style.display = 'block';
    r.domElement.style.touchAction = 'none';

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 5000);
    this.camera.position.set(30, 25, 30);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(1, 2, 1.5);
    this.scene.add(sun);
    const sun2 = new THREE.DirectionalLight(0xffffff, 0.6);
    sun2.position.set(-1.5, 0.5, -1);
    this.scene.add(sun2);

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.hiMat = new THREE.MeshStandardMaterial({ color: 0xff6a2b, emissive: 0xff4a10, emissiveIntensity: 0.35, roughness: 0.5, side: THREE.DoubleSide });
    this.ghostMat = new THREE.MeshStandardMaterial({ color: 0xa7b0bb, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide });
    this.boxHelper = null;

    this._resize = () => {
      const w = container.clientWidth || 1, h = container.clientHeight || 1;
      r.setSize(w, h, false);
      r.domElement.style.width = w + 'px'; r.domElement.style.height = h + 'px';
      this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    };
    new ResizeObserver(this._resize).observe(container);
    this._resize();

    this._setupPick();
    this._tween = null;
    const loop = (t) => {
      requestAnimationFrame(loop);
      if (this._tween) this._stepTween(t);
      this.controls.update();
      r.render(this.scene, this.camera);
    };
    requestAnimationFrame(loop);
  }

  // ---------- nạp mô hình ----------
  async loadFile(file) {
    const name = file.name.toLowerCase();
    const buf = await file.arrayBuffer();
    let obj;
    if (name.endsWith('.glb') || name.endsWith('.gltf')) {
      const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf, '', res, rej));
      obj = gltf.scene;
    } else if (name.endsWith('.fbx')) {
      obj = new FBXLoader().parse(buf, '');
    } else if (name.endsWith('.obj')) {
      obj = new OBJLoader().parse(new TextDecoder().decode(buf));
    } else if (name.endsWith('.nwd') || name.endsWith('.nwc') || name.endsWith('.nwf')) {
      throw new Error('File Navisworks (.nwd) không mở trực tiếp được trong trình duyệt. Hãy dùng chế độ Autodesk, hoặc xuất từ Navisworks ra FBX.');
    } else {
      throw new Error('Chưa hỗ trợ định dạng này. Dùng FBX, GLB, GLTF hoặc OBJ.');
    }
    this._setModel(obj);
  }

  loadDemo() { this._setModel(buildDemo()); }

  _setModel(obj) {
    this.clearSelection();
    for (const c of [...this.root.children]) { this.root.remove(c); disposeDeep(c); }
    this.root.rotation.set(0, 0, 0);
    this.root.add(obj);
    this.model = obj;
    obj.traverse(o => {
      if (o.isMesh) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) { if (m) { m.side = THREE.DoubleSide; } }
        o.userData.mat = o.material;
      }
    });
    this._buildIndex();
    this.applyPlanes(this.planes);
    this.home();
  }

  // Xoay mô hình 90° khi trục đứng bị sai (Z-up ↔ Y-up)
  flipUp() {
    this.root.rotation.x = this.root.rotation.x ? 0 : -Math.PI / 2;
    this.root.updateMatrixWorld(true);
    this.home();
  }

  _buildIndex() {
    const idx = [];
    const walk = (o, path) => {
      const nm = (o.name || '').trim();
      const p = nm ? (path ? path + ' › ' + nm : nm) : path;
      if (nm && o !== this.model) idx.push({ id: o.uuid, name: nm, path, obj: o });
      for (const c of o.children) walk(c, p);
    };
    walk(this.model, '');
    this.index = idx;
  }

  getNames() { return this.index.map(e => ({ id: e.id, name: e.name, path: e.path })); }

  // ---------- hình học ----------
  bounds() {
    const b = new THREE.Box3().setFromObject(this.root);
    if (b.isEmpty()) return null;
    return { min: b.min.toArray(), max: b.max.toArray() };
  }

  boxOf(ids) {
    const b = new THREE.Box3();
    for (const id of ids) {
      const e = this.index.find(x => x.id === id);
      if (e) b.union(new THREE.Box3().setFromObject(e.obj));
    }
    return b.isEmpty() ? null : { min: b.min.toArray(), max: b.max.toArray() };
  }

  // planes: [{n:[x,y,z], d}] — GIỮ phần có n·p + d >= 0
  applyPlanes(planes) {
    this.planes = planes;
    this.renderer.clippingPlanes = planes.map(p => new THREE.Plane(new THREE.Vector3(...p.n), p.d));
  }

  _visibleByPlanes(pt) {
    return this.planes.every(p => p.n[0] * pt.x + p.n[1] * pt.y + p.n[2] * pt.z + p.d >= -1e-6);
  }

  // ---------- camera ----------
  home() {
    const b = this.bounds();
    if (!b) return;
    this.flyToBox(b, new THREE.Vector3(1, 0.75, 1));
  }

  // dir: hướng từ tâm hộp tới camera
  flyToBox(b, dir, instant) {
    const min = new THREE.Vector3(...b.min), max = new THREE.Vector3(...b.max);
    const c = min.clone().add(max).multiplyScalar(0.5);
    const radius = Math.max(max.distanceTo(min) / 2, 0.3);
    const fov = this.camera.fov * Math.PI / 180;
    const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * this.camera.aspect));
    const dist = radius / Math.sin(fit / 2) * 1.05;
    let d = dir ? dir.clone() : this.camera.position.clone().sub(this.controls.target);
    if (d.lengthSq() < 1e-9) d.set(1, 1, 1);
    d.normalize();
    const pos = c.clone().add(d.multiplyScalar(dist));
    this.camera.near = Math.max(dist / 2000, 0.01);
    this.camera.far = dist * 50 + radius * 10;
    this.camera.updateProjectionMatrix();
    this.flyTo(pos, c, instant);
  }

  flyTo(pos, target, instant) {
    if (instant) { this.camera.position.copy(pos); this.controls.target.copy(target); return; }
    this._tween = { t0: performance.now(), p0: this.camera.position.clone(), q0: this.controls.target.clone(), p1: pos, q1: target, dur: 700 };
  }

  _stepTween(now) {
    const tw = this._tween;
    let k = Math.min(1, (now - tw.t0) / tw.dur);
    const e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    this.camera.position.lerpVectors(tw.p0, tw.p1, e);
    this.controls.target.lerpVectors(tw.q0, tw.q1, e);
    if (k >= 1) this._tween = null;
  }

  viewFrom(kind, box) {
    const b = box || this.bounds();
    if (!b) return;
    const dirs = { top: new THREE.Vector3(0.0001, 1, 0.0001), iso: new THREE.Vector3(1, 0.75, 1), front: new THREE.Vector3(0, 0.15, 1), side: new THREE.Vector3(1, 0.15, 0) };
    this.flyToBox(b, dirs[kind] || dirs.iso);
  }

  // ---------- chọn / làm nổi ----------
  focus(ids) {
    this.clearSelection();
    const objs = ids.map(id => this.index.find(e => e.id === id)?.obj).filter(Boolean);
    if (!objs.length) return;
    this.selected = objs;
    const hiMeshes = new Set();
    for (const o of objs) o.traverse(m => { if (m.isMesh) hiMeshes.add(m); });
    this.model.traverse(m => {
      if (!m.isMesh) return;
      if (hiMeshes.has(m)) m.material = this.hiMat;
      else if (this.ghost) m.material = this.ghostMat;
    });
    const b = this.boxOf(ids);
    if (b) {
      const box = new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max));
      this.boxHelper = new THREE.Box3Helper(box, 0xff4a10);
      this.boxHelper.material.depthTest = false;
      this.boxHelper.renderOrder = 10;
      this.scene.add(this.boxHelper);
      // mở rộng một chút để thấy xung quanh
      const pad = Math.max(...b.max.map((v, i) => v - b.min[i])) * 0.8 + 0.5;
      this.flyToBox({ min: b.min.map(v => v - pad), max: b.max.map(v => v + pad) });
    }
  }

  setGhost(on) { this.ghost = on; if (this.selected.length) this.focus(this.selected.map(o => o.uuid)); }

  clearSelection() {
    if (this.model) this.model.traverse(m => { if (m.isMesh && m.userData.mat) m.material = m.userData.mat; });
    if (this.boxHelper) { this.scene.remove(this.boxHelper); this.boxHelper.dispose?.(); this.boxHelper = null; }
    this.selected = [];
  }

  _setupPick() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    el.addEventListener('pointerup', e => {
      if (!down || !this.model) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const dt = performance.now() - down.t;
      down = null;
      if (moved > 6 || dt > 500) return;
      const rect = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      const rc = new THREE.Raycaster();
      rc.setFromCamera(ndc, this.camera);
      const hits = rc.intersectObject(this.model, true).filter(h => h.object.isMesh && h.object.material !== this.ghostMat && this._visibleByPlanes(h.point));
      if (!hits.length) { this.onPick(null); return; }
      let o = hits[0].object;
      while (o && !(o.name || '').trim() && o.parent && o !== this.model) o = o.parent;
      this.onPick(o && o !== this.model ? o.uuid : null);
    });
  }
}

function disposeDeep(o) {
  o.traverse(m => {
    if (m.geometry) m.geometry.dispose();
    const mats = m.userData?.mat ? (Array.isArray(m.userData.mat) ? m.userData.mat : [m.userData.mat]) : [];
    for (const mt of mats) mt?.dispose?.();
  });
}

// ---------- Mô hình mẫu: giàn 4 sàn SCD / CD / WSP / MD ----------
function buildDemo() {
  const g = new THREE.Group(); g.name = 'Mô hình mẫu';
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ad, roughness: .8 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x5f6b78, roughness: .6, metalness: .3 });
  const palette = [0x2f80ed, 0x27ae60, 0xf2c94c, 0xeb5757, 0x9b51e0, 0x00a3a3];
  const levels = [['SCD', 0], ['CD', 7], ['WSP', 14], ['MD', 21]];
  // chân giàn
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
      const col = palette[(i + k) % palette.length];
      const mat = new THREE.MeshStandardMaterial({ color: col, roughness: .55 });
      let m;
      if (i % 3 === 0) m = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 3.2, 20), mat);
      else if (i % 3 === 1) { m = new THREE.Mesh(new THREE.CapsuleGeometry(.9, 3, 6, 16), mat); m.rotation.z = Math.PI / 2; }
      else m = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 1.8), mat);
      const x = -10 + (i % 3) * 10, z = i < 3 ? -5 : 5;
      m.position.set(x, y + 1.9, z); m.name = tag; lv.add(m);
    }
    // ống nối
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, 20, 10), new THREE.MeshStandardMaterial({ color: 0xd38b2c }));
    pipe.rotation.z = Math.PI / 2; pipe.position.set(0, y + 4.5, 0); pipe.name = `${code}-PIPE-200-HC`; lv.add(pipe);
    g.add(lv); k++;
  }
  return g;
}
