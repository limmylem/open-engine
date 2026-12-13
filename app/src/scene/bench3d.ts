// The 3D view: renderer, workshop, parts, camera, picking and the hand tool.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { KernelClient } from '../kernel/client';
import type { Bench } from '../kernel/protocol';
import type { PartSpec, Units } from '../parts/catalog';
import { CadCamera, type CamState } from './camera';
import { partMesh } from './parts';
import { buildGrid, buildWorkshop } from './workshop';

export interface ViewCallbacks {
  select(uid: number | null): void;
}

interface PartView {
  uid: number;
  kid: number;
  spec: PartSpec;
  mesh: THREE.Mesh;
}

interface Pending {
  view: PartView;
  local: THREE.Vector3;
  hit: THREE.Vector3;
  x: number;
  y: number;
}

export const DEFAULT_CAM: CamState = { target: [0.05, 0.9, -0.05], r: 1.5, theta: 0.38, phi: 0.62 };

export class Bench3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly cad: CadCamera;
  readonly bench: Bench;
  private kernel: KernelClient;
  private cb: ViewCallbacks;
  private host: HTMLElement;
  private views = new Map<number, PartView>(); // by uid
  private byKid = new Map<number, PartView>();
  private grid: THREE.Group | null = null;
  private gridOn = true;
  private units: Units = 'mm';
  private selected: PartView | null = null;
  private hovered: PartView | null = null;
  private ray = new THREE.Raycaster();
  private pointers = new Map<number, { x: number; y: number }>();
  private mode: 'none' | 'orbit' | 'pan' | 'grab' | 'pending' = 'none';
  private pending: Pending | null = null;
  private grab: { view: PartView; local: THREE.Vector3; height: number; vertical: boolean; target: THREE.Vector3 } | null = null;
  private pinch = 0;
  private downAt = { x: 0, y: 0, moved: false };
  private grabLine: THREE.Line;
  private grabDot: THREE.Mesh;
  private grabMark: THREE.Mesh;
  private last = performance.now();
  private raf = 0;
  tagEl: HTMLElement | null = null;
  private disposed = false;

  constructor(host: HTMLElement, kernel: KernelClient, bench: Bench, cb: ViewCallbacks, cam?: CamState) {
    this.host = host;
    this.kernel = kernel;
    this.bench = bench;
    this.cb = cb;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    el.tabIndex = 0;
    el.setAttribute('aria-label', 'Workbench 3D view');
    host.appendChild(el);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.01, 30);
    this.cad = new CadCamera(this.camera, bench.topY, cam ?? DEFAULT_CAM);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    this.scene.background = new THREE.Color('#1c1915');

    const ws = buildWorkshop(bench);
    this.scene.add(ws.group);
    this.setGrid(true, 'mm');

    const accent = new THREE.Color('#e0442f');
    this.grabLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: accent, depthTest: false, transparent: true }));
    this.grabDot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 16, 12), new THREE.MeshBasicMaterial({ color: accent, depthTest: false, transparent: true }));
    this.grabMark = new THREE.Mesh(new THREE.RingGeometry(0.008, 0.012, 32), new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.8, depthWrite: false }));
    this.grabMark.rotation.x = -Math.PI / 2;
    for (const o of [this.grabLine, this.grabDot, this.grabMark]) {
      o.visible = false;
      o.renderOrder = 10;
      this.scene.add(o);
    }

    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---------- parts ----------

  addPart(uid: number, kid: number, spec: PartSpec) {
    const mesh = partMesh(spec);
    mesh.userData.uid = uid;
    const s = this.kernel.snap.bodies.get(kid);
    if (s) {
      mesh.position.set(...s.p);
      mesh.quaternion.set(...s.q);
    }
    const v: PartView = { uid, kid, spec, mesh };
    this.views.set(uid, v);
    this.byKid.set(kid, v);
    this.scene.add(mesh);
  }

  setPose(uid: number, p: [number, number, number], q: [number, number, number, number]) {
    const v = this.views.get(uid);
    if (v) {
      v.mesh.position.set(...p);
      v.mesh.quaternion.set(...q);
    }
  }

  removePart(uid: number) {
    const v = this.views.get(uid);
    if (!v) return;
    if (this.grab?.view === v) this.endGrab();
    if (this.selected === v) this.selected = null;
    if (this.hovered === v) this.hovered = null;
    this.scene.remove(v.mesh);
    v.mesh.geometry.dispose();
    (v.mesh.material as THREE.Material).dispose();
    this.views.delete(uid);
    this.byKid.delete(v.kid);
  }

  setSelected(uid: number | null) {
    this.selected = uid == null ? null : this.views.get(uid) ?? null;
    this.refreshHighlights();
  }

  private refreshHighlights() {
    for (const v of this.views.values()) {
      const m = v.mesh.material as THREE.MeshStandardMaterial;
      const sel = v === this.selected;
      const hov = v === this.hovered;
      m.emissive.set(sel ? '#c4361f' : hov ? '#6b5a48' : '#000000');
      m.emissiveIntensity = sel ? 0.28 : hov ? 0.22 : 0;
    }
  }

  setGrid(on: boolean, units: Units) {
    if (this.grid && (units !== this.units || !on)) {
      this.scene.remove(this.grid);
      this.grid.traverse((o) => (o as THREE.LineSegments).geometry?.dispose());
      this.grid = null;
    }
    this.gridOn = on;
    this.units = units;
    if (on && !this.grid) {
      this.grid = buildGrid(this.bench, units);
      this.scene.add(this.grid);
    }
  }

  get gridVisible() {
    return this.gridOn;
  }

  // ---------- camera helpers ----------

  view(name: 'fit' | 'top' | 'front' | 'side' | 'iso') {
    const t: [number, number, number] = [0, this.bench.topY, 0];
    const aspect = this.camera.aspect;
    const fitR = aspect < 1 ? 2.6 / Math.max(aspect, 0.45) : 2.35;
    switch (name) {
      case 'fit': this.cad.set({ ...DEFAULT_CAM, r: aspect < 1 ? fitR * 0.7 : DEFAULT_CAM.r }); break;
      case 'top': this.cad.set({ target: t, r: fitR * 0.95, theta: 0, phi: Math.PI / 2 - 0.001 }); break;
      case 'front': this.cad.set({ target: [0, this.bench.topY + 0.06, 0], r: fitR, theta: 0, phi: 0.06 }); break;
      case 'side': this.cad.set({ target: [0, this.bench.topY + 0.06, 0], r: fitR * 0.85, theta: Math.PI / 2, phi: 0.12 }); break;
      case 'iso': this.cad.set({ target: t, r: fitR, theta: Math.PI / 4, phi: 0.62 }); break;
    }
  }

  focus(uid: number | null, size: number) {
    const v = uid == null ? null : this.views.get(uid);
    if (!v) return this.view('fit');
    const p = v.mesh.position;
    this.cad.set({ target: [p.x, Math.max(p.y, this.bench.topY), p.z], r: Math.max(size * 3.2, 0.18) });
  }

  /** Bench point under the centre of the view, kept on the work surface. */
  dropPoint(): THREE.Vector3 {
    const t = this.cad.goal.target;
    const hx = this.bench.length / 2 - 0.12, hz = this.bench.depth / 2 - 0.1;
    return new THREE.Vector3(THREE.MathUtils.clamp(t[0], -hx, hx), this.bench.topY, THREE.MathUtils.clamp(t[2], -hz, hz));
  }

  // ---------- frame ----------

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    for (const [kid, s] of this.kernel.snap.bodies) {
      const v = this.byKid.get(kid);
      if (!v) continue;
      v.mesh.position.set(s.p[0], s.p[1], s.p[2]);
      v.mesh.quaternion.set(s.q[0], s.q[1], s.q[2], s.q[3]);
    }
    this.cad.update(dt);
    this.updateGrabVisual();
    this.renderer.render(this.scene, this.camera);
    this.updateTag();
  };

  private updateTag() {
    const el = this.tagEl;
    if (!el) return;
    const v = this.selected;
    if (!v) {
      el.style.visibility = 'hidden';
      return;
    }
    const box = new THREE.Box3().setFromObject(v.mesh);
    const p = new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.01, (box.min.z + box.max.z) / 2).project(this.camera);
    if (p.z > 1) {
      el.style.visibility = 'hidden';
      return;
    }
    const w = this.host.clientWidth, h = this.host.clientHeight;
    el.style.visibility = 'visible';
    el.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h}px) translate(-50%, calc(-100% - 10px))`;
  }

  // ---------- picking ----------

  private ndc(e: { clientX: number; clientY: number }) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private pickPart(e: { clientX: number; clientY: number }) {
    this.ray.setFromCamera(this.ndc(e), this.camera);
    const hits = this.ray.intersectObjects([...this.views.values()].map((v) => v.mesh), false);
    if (!hits.length) return null;
    const v = this.views.get(hits[0].object.userData.uid as number)!;
    return { view: v, point: hits[0].point };
  }

  private pickBenchOrPart(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
    const hit = this.pickPart(e);
    if (hit) return hit.point;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.bench.topY);
    return this.ray.ray.intersectPlane(plane, new THREE.Vector3());
  }

  // ---------- pointer handling ----------

  private onDown = (e: PointerEvent) => {
    const el = this.renderer.domElement;
    el.focus({ preventScroll: true });
    el.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.downAt = { x: e.clientX, y: e.clientY, moved: false };
    if (this.pointers.size === 2) {
      // Second finger: switch to pinch/pan, dropping any grab in progress.
      if (this.mode === 'grab') this.endGrab();
      this.pending = null;
      this.mode = 'pan';
      this.pinch = this.pinchDist();
      return;
    }
    if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey && !this.pickPart(e))) {
      this.mode = e.button === 2 && !e.shiftKey ? 'orbit' : 'pan';
      return;
    }
    const hit = this.pickPart(e);
    if (hit) {
      const local = hit.view.mesh.worldToLocal(hit.point.clone());
      this.pending = { view: hit.view, local, hit: hit.point.clone(), x: e.clientX, y: e.clientY };
      this.mode = 'pending';
    } else {
      this.mode = 'orbit';
    }
  };

  private pinchDist() {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private onMove = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) {
      if (e.pointerType === 'mouse') this.hover(e);
      return;
    }
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 4) this.downAt.moved = true;
    if (this.pointers.size === 2) {
      const before = [...this.pointers.values()];
      const cx0 = (before[0].x + before[1].x) / 2, cy0 = (before[0].y + before[1].y) / 2;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = [...this.pointers.values()];
      const cx1 = (after[0].x + after[1].x) / 2, cy1 = (after[0].y + after[1].y) / 2;
      const d = this.pinchDist();
      if (this.pinch > 0 && d > 0) this.cad.zoom(this.pinch / d);
      this.pinch = d;
      this.cad.pan(cx1 - cx0, cy1 - cy0, this.host.clientHeight);
      return;
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    switch (this.mode) {
      case 'orbit': this.cad.orbit(dx, dy); break;
      case 'pan': this.cad.pan(dx, dy, this.host.clientHeight); break;
      case 'pending':
        if (this.pending && Math.hypot(e.clientX - this.pending.x, e.clientY - this.pending.y) > 5) this.beginGrab(this.pending);
        break;
      case 'grab':
        if (this.grab) {
          this.grab.vertical = e.shiftKey;
          this.moveGrab(e);
        }
        break;
    }
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.mode === 'pending' && this.pending) {
      this.cb.select(this.pending.view.uid);
    } else if (this.mode === 'grab') {
      this.endGrab();
    } else if (this.mode === 'orbit' && !this.downAt.moved && e.button === 0) {
      this.cb.select(null);
    }
    this.pending = null;
    if (this.pointers.size === 0) this.mode = 'none';
    else if (this.pointers.size === 1) this.mode = 'orbit';
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const step = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY) / 100, 3);
    if (this.mode === 'grab' && this.grab) {
      // While holding a part, the wheel raises or lowers your hand by 1 cm a notch.
      this.grab.height = THREE.MathUtils.clamp(this.grab.height - step * 0.01, this.bench.topY - 0.2, 1.9);
      this.grab.target.y = this.grab.height;
      this.kernel.target([this.grab.target.x, this.grab.target.y, this.grab.target.z]);
      return;
    }
    const toward = this.pickBenchOrPart(e) ?? undefined;
    this.cad.zoom(Math.pow(1.12, step), toward);
  };

  private hover(e: PointerEvent) {
    const hit = this.pickPart(e);
    const v = hit?.view ?? null;
    if (v !== this.hovered) {
      this.hovered = v;
      this.refreshHighlights();
    }
    this.renderer.domElement.style.cursor = v ? 'grab' : 'default';
  }

  private beginGrab(p: Pending) {
    this.mode = 'grab';
    const height = Math.max(p.hit.y, this.bench.topY) + 0.03;
    const target = new THREE.Vector3(p.hit.x, height, p.hit.z);
    this.grab = { view: p.view, local: p.local, height, vertical: false, target };
    this.pending = null;
    this.kernel.grab(p.view.kid, [p.local.x, p.local.y, p.local.z], [target.x, target.y, target.z]);
    this.cb.select(p.view.uid);
    this.renderer.domElement.style.cursor = 'grabbing';
  }

  private moveGrab(e: PointerEvent) {
    const g = this.grab!;
    this.ray.setFromCamera(this.ndc(e), this.camera);
    let plane: THREE.Plane;
    if (g.vertical) {
      const n = new THREE.Vector3().subVectors(this.camera.position, g.target).setY(0).normalize();
      plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, g.target);
    } else {
      plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -g.height);
    }
    const p = this.ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (!p) return;
    p.x = THREE.MathUtils.clamp(p.x, -2.9, 3.3);
    p.z = THREE.MathUtils.clamp(p.z, this.bench.wallZ + 0.03, 3);
    p.y = THREE.MathUtils.clamp(p.y, 0.02, 1.9);
    if (g.vertical) g.height = p.y;
    g.target.copy(p);
    this.kernel.target([p.x, p.y, p.z]);
  }

  private endGrab() {
    this.grab = null;
    this.kernel.release();
    this.renderer.domElement.style.cursor = 'default';
  }

  private updateGrabVisual() {
    const g = this.grab;
    const on = !!g && this.views.has(g.view.uid);
    this.grabLine.visible = this.grabDot.visible = this.grabMark.visible = on;
    if (!on || !g) return;
    const a = g.view.mesh.localToWorld(g.local.clone());
    const pos = this.grabLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, a.x, a.y, a.z);
    pos.setXYZ(1, g.target.x, g.target.y, g.target.z);
    pos.needsUpdate = true;
    this.grabDot.position.copy(g.target);
    this.grabMark.position.set(g.target.x, this.bench.topY + 0.001, g.target.z);
  }
}
