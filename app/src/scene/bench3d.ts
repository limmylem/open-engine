// The 3D view: renderer, workshop, parts, camera, picking and the hand tool.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { KernelClient } from '../kernel/client';
import type { Bench } from '../kernel/protocol';
import { decodeState, kindOf, MOVING, SLOT, partCode, type EngineInfo } from '../engine/kit';
import { fmtLen, type PartSpec, type Units } from '../parts/catalog';
import { CadCamera, type CamState } from './camera';
import { CUTAWAY_KINDS, cutZ, standMark } from './engine';
import { disposeObject, materialsOf, partMesh } from './parts';
import { originAt, originMarker, type JointOrigin } from './snaps';
import { buildGrid, buildWorkshop, type Workshop } from './workshop';

/** Where a held part would go if let go now. */
export interface SnapHint {
  p: [number, number, number];
  q: [number, number, number, number];
}

export interface ViewCallbacks {
  select(uid: number | null): void;
  /** While a part is held: its socket on the engine if it is close enough to fit there. */
  snap?(uid: number, hand: THREE.Vector3, aim: THREE.Ray | null): SnapHint | null;
  /** The part was let go over its socket. */
  fit?(uid: number): void;
  /** A loose part the hand can turn with the ring (not fitted to the engine). */
  turnable?(uid: number): boolean;
  /** With the joint tool: a joint origin was clicked on a part (uid) or on the bench (null). */
  jointPick?(o: JointOrigin, uid: number | null): void;
  /** A part the joint tool can join (loose, not an engine kit part). */
  jointable?(uid: number): boolean;
}

/** What a left-drag on the bench does: the hand picks parts up; the tape measures; the joint
 *  tool picks joint origins. */
export type Tool = 'hand' | 'measure' | 'joint';

/** Snap steps: a grid square (10 mm or 1/4 in) and 15°. */
const snapStep = (u: Units) => (u === 'mm' ? 0.01 : 0.0254 / 4);
const SNAP_TURN = Math.PI / 12;

/** The heading of a body about the vertical: where its own x axis (or z, standing up) points. */
function heading(q: THREE.Quaternion): number {
  const v = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  if (Math.hypot(v.x, v.z) < 0.3) v.set(0, 0, 1).applyQuaternion(q);
  return Math.atan2(-v.z, v.x);
}

interface PartView {
  uid: number;
  kid: number;
  spec: PartSpec;
  mesh: THREE.Object3D;
  /** Bolted to the engine: it cannot be picked up. */
  fixed: boolean;
}

interface Pending {
  view: PartView;
  local: THREE.Vector3;
  hit: THREE.Vector3;
  x: number;
  y: number;
}

/** Looking over the engine stand and the kit laid out in front of it. */
export const DEFAULT_CAM: CamState = { target: [0.02, 0.95, 0.1], r: 1.3, theta: 0.32, phi: 0.66 };

/** The kit view for a viewport of this shape and a kit this wide (half its width, m): on
 *  narrow screens, swing round to face the kit square on and step back until its whole width
 *  fits. */
function kitView(aspect: number, fovDeg: number, span = 0.42): CamState {
  const wider = Math.max(1, span / 0.42);
  if (aspect >= 1.2) return { ...structuredClone(DEFAULT_CAM), r: DEFAULT_CAM.r * wider };
  const halfW = span / (Math.tan(THREE.MathUtils.degToRad(fovDeg / 2)) * aspect);
  const turn = THREE.MathUtils.clamp((aspect - 0.5) / 0.6, 0, 1);
  return { target: [0.02 * turn, 0.95, 0.12], r: Math.max(DEFAULT_CAM.r * wider, halfW), theta: DEFAULT_CAM.theta * turn, phi: DEFAULT_CAM.phi + 0.12 * (1 - turn) };
}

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
  private mode: 'none' | 'orbit' | 'pan' | 'grab' | 'pending' | 'turn' = 'none';
  private pending: Pending | null = null;
  private grab: { view: PartView; local: THREE.Vector3; height: number; vertical: boolean; target: THREE.Vector3; turn: THREE.Plane | null; aim: THREE.Ray | null } | null = null;
  private pinch = 0;
  private downAt = { x: 0, y: 0, moved: false };
  private fixedDown: number | null = null;
  private grabLine: THREE.Line;
  private grabDot: THREE.Mesh;
  private grabMark: THREE.Mesh;
  private last = performance.now();
  private raf = 0;
  tagEl: HTMLElement | null = null;
  private disposed = false;
  private ghost: { uid: number; obj: THREE.Object3D } | null = null;
  private snapping = false;
  private ghostMat = new THREE.MeshBasicMaterial({ color: '#4fd18b', transparent: true, opacity: 0.35, depthWrite: false });
  /** The cutaway's planes by part code (each casting is cut down its own cylinder's middle). */
  private cutPlanes = new Map<number, THREE.Plane>();
  private cut = true;
  private engineInfo: EngineInfo | null = null;
  private stand: THREE.Group | null = null;
  /** Half the width of the kit laid out on the bench, for framing it. */
  private kitSpan = 0.42;
  private ws: Workshop;
  private tool: Tool = 'hand';
  private snapOn = false;
  /** The tape: two ends on the bench or a part, the line between them and its label. */
  private tape: { a: THREE.Vector3 | null; b: THREE.Vector3 | null; live: boolean; line: THREE.Line; ends: THREE.Mesh[]; el: HTMLDivElement };
  private measureDown = false;
  /** The turning ring round a selected loose part, and a turn in progress. */
  private ring: THREE.Mesh;
  private turning: { view: PartView; p: THREE.Vector3; q: THREE.Quaternion; from: number; y: number } | null = null;
  private squaring: { kid: number; until: number; first: boolean } | null = null;
  /** Joint tool: the origin under the mouse, the origins already picked, and a part held where a joint will put it. */
  private jointHover: THREE.Object3D | null = null;
  private jointMarks: THREE.Object3D[] = [];
  private jointDown = false;
  private held: { kid: number; p: [number, number, number]; q: [number, number, number, number] } | null = null;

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
    this.renderer.localClippingEnabled = true;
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
    this.ws = ws;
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

    // The tape measure.
    const tapeMat = new THREE.LineBasicMaterial({ color: '#d9a400', depthTest: false, transparent: true });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), tapeMat);
    const endMat = new THREE.MeshBasicMaterial({ color: '#d9a400', depthTest: false, transparent: true });
    const ends = [0, 1].map(() => new THREE.Mesh(new THREE.SphereGeometry(0.004, 16, 12), endMat));
    const tag = document.createElement('div');
    tag.className = 'tag tape';
    tag.setAttribute('role', 'status');
    host.appendChild(tag);
    for (const o of [line, ...ends]) {
      o.visible = false;
      o.renderOrder = 11;
      this.scene.add(o);
    }
    this.tape = { a: null, b: null, live: false, line, ends, el: tag };
    // The ring you drag to turn a loose part about the vertical.
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 8, 96), new THREE.MeshBasicMaterial({ color: '#2f72c4', depthTest: false, transparent: true, opacity: 0.85 }));
    this.ring.rotation.x = Math.PI / 2;
    this.ring.visible = false;
    this.ring.renderOrder = 12;
    this.scene.add(this.ring);

    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    if (!cam) {
      // A first visit: frame the kit for this screen, without a fly-in.
      this.cad.set(kitView(this.camera.aspect, this.camera.fov, this.kitSpan));
      this.cad.cur = structuredClone(this.cad.goal);
    }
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
    const v: PartView = { uid, kid, spec, mesh, fixed: false };
    this.views.set(uid, v);
    this.byKid.set(kid, v);
    this.scene.add(mesh);
  }

  /** The part is now the kernel body `kid` (fitted to or taken off the engine). */
  rebind(uid: number, kid: number, fixed: boolean, fitted: boolean) {
    const v = this.views.get(uid);
    if (!v) return;
    this.byKid.delete(v.kid);
    v.kid = kid;
    v.fixed = fixed;
    this.byKid.set(kid, v);
    if (this.grab?.view === v) this.endGrab();
    const plane = v.spec.kit != null ? this.cutPlanes.get(v.spec.kit) : undefined;
    const cut = fitted && !!plane && this.cut;
    materialsOf(v.mesh).forEach((m) => (m.clippingPlanes = cut && plane ? [plane] : []));
  }

  /** Slice the engine's castings open down the middle, to see the crank train inside. */
  setCutaway(on: boolean) {
    this.cut = on;
    for (const v of this.views.values()) {
      const plane = v.spec.kit != null ? this.cutPlanes.get(v.spec.kit) : undefined;
      if (!plane) continue;
      const fitted = !!this.engineInfo && decodeState(this.kernel.snap.asm)?.bodies[v.spec.kit!] === v.kid;
      materialsOf(v.mesh).forEach((m) => (m.clippingPlanes = on && fitted ? [plane] : []));
    }
  }

  /** Take on the engine stand's design: mark where it stands on the bench, and where its
   *  castings are cut open. */
  setEngine(info: EngineInfo) {
    this.engineInfo = info;
    this.cutPlanes.clear();
    for (const code of info.codes) {
      if (CUTAWAY_KINDS.includes(kindOf(code))) this.cutPlanes.set(code, new THREE.Plane(new THREE.Vector3(0, 0, -1), info.center[2] + cutZ(code, info)));
    }
    if (this.stand) {
      this.scene.remove(this.stand);
      disposeObject(this.stand);
    }
    this.stand = standMark(info, this.bench.topY);
    this.scene.add(this.stand);
  }

  // ---------- the lamp, tools and snapping ----------

  setLamp(on: boolean, power: number) {
    this.ws.setLamp(on, power);
  }

  /** Point the bench lamp at a spot on the bench: the engine stand, or where you are looking. */
  aimLamp(at: 'engine' | 'view') {
    const c = this.engineInfo?.center;
    const t = this.cad.goal.target;
    const p = at === 'engine' && c ? new THREE.Vector3(c[0], this.bench.topY + 0.08, c[2]) : new THREE.Vector3(t[0], this.bench.topY, t[2]);
    p.x = THREE.MathUtils.clamp(p.x, -1.1, 1.1);
    p.z = THREE.MathUtils.clamp(p.z, -0.5, 0.55);
    this.ws.aimLamp(p);
  }

  setTool(t: Tool) {
    this.tool = t;
    if (t !== 'measure') this.clearTape();
    this.renderer.domElement.style.cursor = t === 'measure' || t === 'joint' ? 'crosshair' : 'default';
    if (t !== 'joint') this.showJointHover(null);
  }

  // ---------- joints ----------

  /** The joint origin under the pointer: on a joinable part, or on the bench top. */
  private originUnder(e: { clientX: number; clientY: number }): { o: JointOrigin; uid: number | null } | null {
    this.ray.setFromCamera(this.ndc(e), this.camera);
    const hits = this.ray.intersectObjects([...this.views.values()].map((v) => v.mesh), true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && o.userData.uid == null) o = o.parent;
      const v = o ? this.views.get(o.userData.uid as number) : undefined;
      if (!v) continue;
      if (v.fixed || !(this.cb.jointable?.(v.uid) ?? true) || !(h.object instanceof THREE.Mesh) || h.faceIndex == null) return null;
      const origin = originAt(h.object, h.faceIndex, h.point);
      return origin ? { o: origin, uid: v.uid } : null;
    }
    const top = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.bench.topY);
    const p = this.ray.ray.intersectPlane(top, new THREE.Vector3());
    if (!p || Math.abs(p.x) > this.bench.length / 2 || Math.abs(p.z) > this.bench.depth / 2) return null;
    if (this.snapOn) {
      const g = snapStep(this.units);
      p.x = Math.round(p.x / g) * g;
      p.z = Math.round(p.z / g) * g;
    }
    return { o: { p, axis: new THREE.Vector3(0, 1, 0), kind: 'bench' }, uid: null };
  }

  private showJointHover(o: JointOrigin | null) {
    if (this.jointHover) {
      this.scene.remove(this.jointHover);
      disposeObject(this.jointHover);
      this.jointHover = null;
    }
    if (o) {
      this.jointHover = originMarker(o, 0x8a94a3);
      this.scene.add(this.jointHover);
    }
  }

  /** Show the picked joint origins (blue for the part that stays, orange for the one that moves). */
  setJointMarks(list: JointOrigin[]) {
    for (const m of this.jointMarks) {
      this.scene.remove(m);
      disposeObject(m);
    }
    this.jointMarks = list.map((o, i) => originMarker(o, i === 0 ? 0x2f72c4 : 0xe07a1f));
    this.jointMarks.forEach((m) => this.scene.add(m));
  }

  /** Hold a body at a pose (a joint being previewed), or let it go. */
  hold(kid: number | null, pose?: { p: [number, number, number]; q: [number, number, number, number] }) {
    this.held = kid != null && pose ? { kid, p: pose.p, q: pose.q } : null;
    if (this.held) this.kernel.setState(this.held.kid, { p: this.held.p, q: this.held.q });
  }

  /** A world point and axis as seen in a part's body frame now. */
  bodyFrame(kid: number): { p: THREE.Vector3; q: THREE.Quaternion } | null {
    const s = this.kernel.snap.bodies.get(kid);
    return s ? { p: new THREE.Vector3(...s.p), q: new THREE.Quaternion(...s.q) } : null;
  }

  setSnap(on: boolean) {
    this.snapOn = on;
  }

  clearTape() {
    this.tape.a = this.tape.b = null;
    this.tape.live = false;
  }

  /** The tape's length and its run along each axis, m (null until both ends are down). */
  get tapeReading(): { d: number; dx: number; dy: number; dz: number } | null {
    const { a, b, live } = this.tape;
    if (!a || !b || live) return null;
    return { d: a.distanceTo(b), dx: Math.abs(b.x - a.x), dy: Math.abs(b.y - a.y), dz: Math.abs(b.z - a.z) };
  }

  /** Put down an end of the tape (a third click starts a new measurement). */
  private tapePoint(e: { clientX: number; clientY: number }, live: boolean) {
    const hit = this.pickPart(e);
    let p = hit?.point ?? null;
    if (!hit) {
      p = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.bench.topY), new THREE.Vector3());
      if (p && this.snapOn) {
        const st = snapStep(this.units);
        p.x = Math.round(p.x / st) * st;
        p.z = Math.round(p.z / st) * st;
      }
    }
    if (!p) return;
    const t = this.tape;
    if (live) {
      if (t.a && (!t.b || t.live)) {
        t.b = p;
        t.live = true;
      }
      return;
    }
    if (!t.a || (t.b && !t.live)) {
      t.a = p;
      t.b = null;
    } else {
      t.b = p;
    }
    t.live = false;
  }

  private updateTape() {
    const t = this.tape;
    const show = this.tool === 'measure' && !!t.a;
    t.ends[0].visible = show;
    t.line.visible = t.ends[1].visible = show && !!t.b;
    if (!show) {
      t.el.style.visibility = 'hidden';
      return;
    }
    t.ends[0].position.copy(t.a!);
    if (!t.b) {
      t.el.style.visibility = 'hidden';
      return;
    }
    t.ends[1].position.copy(t.b);
    const pos = t.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, t.a!.x, t.a!.y, t.a!.z);
    pos.setXYZ(1, t.b.x, t.b.y, t.b.z);
    pos.needsUpdate = true;
    t.line.geometry.computeBoundingSphere();
    const m = t.a!.clone().lerp(t.b, 0.5).project(this.camera);
    if (m.z > 1) {
      t.el.style.visibility = 'hidden';
      return;
    }
    const u = this.units, d = u === 'in' ? 3 : 1;
    const dx = Math.abs(t.b.x - t.a!.x), dy = Math.abs(t.b.y - t.a!.y), dz = Math.abs(t.b.z - t.a!.z);
    t.el.innerHTML = `<b>${fmtLen(t.a!.distanceTo(t.b), u, d)}</b><span>across ${fmtLen(dx, u, d)} · up ${fmtLen(dy, u, d)} · deep ${fmtLen(dz, u, d)}</span>`;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    t.el.style.visibility = 'visible';
    t.el.style.transform = `translate(${((m.x + 1) / 2) * w}px, ${((1 - m.y) / 2) * h}px) translate(-50%, calc(-100% - 8px))`;
  }

  /** Show the turning ring round the selected part when the hand can turn it. */
  private updateRing() {
    const v = this.turning?.view ?? this.selected;
    const on = this.tool === 'hand' && !!v && !this.grab && !v.fixed && (this.cb.turnable?.(v.uid) ?? true);
    this.ring.visible = on;
    if (!on || !v) return;
    const box = new THREE.Box3().setFromObject(v.mesh);
    const size = box.getSize(new THREE.Vector3());
    const r = Math.max(0.035, 0.5 * Math.hypot(size.x, size.z) + 0.02);
    this.ring.position.set(v.mesh.position.x, Math.max(box.min.y + 0.004, this.bench.topY + 0.003), v.mesh.position.z);
    this.ring.scale.setScalar(r);
  }

  /** Turn the selected loose part about the vertical by a step (radians), where it lies. */
  turnSelected(by: number) {
    const v = this.selected;
    if (!v || v.fixed || !(this.cb.turnable?.(v.uid) ?? true)) return;
    const s = this.kernel.snap.bodies.get(v.kid);
    if (!s) return;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), by).multiply(new THREE.Quaternion(...s.q));
    this.kernel.setState(v.kid, { p: [s.p[0], s.p[1] + 0.001, s.p[2]], q: [q.x, q.y, q.z, q.w] });
  }

  /** Tip the selected loose part over a quarter turn, about the horizontal axis across the view. */
  tipSelected() {
    const v = this.selected;
    if (!v || v.fixed || !(this.cb.turnable?.(v.uid) ?? true)) return;
    const s = this.kernel.snap.bodies.get(v.kid);
    if (!s) return;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
    const q = new THREE.Quaternion().setFromAxisAngle(right, Math.PI / 2).multiply(new THREE.Quaternion(...s.q));
    const lift = new THREE.Box3().setFromObject(v.mesh).getSize(new THREE.Vector3()).length() / 2;
    this.kernel.setState(v.kid, { p: [s.p[0], Math.max(s.p[1], this.bench.topY + lift + 0.005), s.p[2]], q: [q.x, q.y, q.z, q.w] });
  }

  /** How wide the kit laid out on the bench is (half its width, m), for the bench view. */
  setKitSpan(half: number) {
    this.kitSpan = Math.max(0.42, half);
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
    disposeObject(v.mesh);
    this.views.delete(uid);
    this.byKid.delete(v.kid);
    if (this.ghost?.uid === uid) this.clearGhost();
  }

  setSelected(uid: number | null) {
    this.selected = uid == null ? null : this.views.get(uid) ?? null;
    this.refreshHighlights();
  }

  private refreshHighlights() {
    for (const v of this.views.values()) {
      const sel = v === this.selected;
      const hov = v === this.hovered;
      for (const m of materialsOf(v.mesh)) {
        m.emissive.set(sel ? '#c4361f' : hov ? '#6b5a48' : '#000000');
        m.emissiveIntensity = sel ? 0.28 : hov ? 0.22 : 0;
      }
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
      case 'fit': this.cad.set(this.frameBench(kitView(aspect, this.camera.fov, this.kitSpan))); break;
      case 'top': this.cad.set({ target: t, r: fitR * 0.95, theta: 0, phi: Math.PI / 2 - 0.001 }); break;
      case 'front': this.cad.set({ target: [0, this.bench.topY + 0.06, 0], r: fitR, theta: 0, phi: 0.06 }); break;
      case 'side': this.cad.set({ target: [0, this.bench.topY + 0.06, 0], r: fitR * 0.85, theta: Math.PI / 2, phi: 0.12 }); break;
      case 'iso': this.cad.set({ target: t, r: fitR, theta: Math.PI / 4, phi: 0.62 }); break;
    }
  }

  /** The bench view, moved and backed off (or closed in) so every part on the bench and the
   *  engine stand are in the picture, seen from the same direction. */
  private frameBench(s: CamState): CamState {
    const top = this.bench.topY;
    const pts: THREE.Vector3[] = [];
    const box = new THREE.Box3();
    const add = (b: THREE.Box3) => {
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) pts.push(new THREE.Vector3(x, y, z));
    };
    for (const v of this.views.values()) {
      const p = v.mesh.position;
      if (p.y < top - 0.05 || p.y > top + 0.5 || Math.abs(p.x) > this.bench.length / 2 || Math.abs(p.z) > this.bench.depth / 2) continue;
      add(box.setFromObject(v.mesh));
    }
    const c = this.engineInfo?.center;
    if (c) add(box.set(new THREE.Vector3(c[0] - 0.14, top, c[2] - 0.12), new THREE.Vector3(c[0] + 0.14, top + 0.02, c[2] + 0.12)));
    if (pts.length < 16) return s;
    const cam = new THREE.PerspectiveCamera(this.camera.fov, this.camera.aspect, 0.01, 50);
    const tanY = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)), tanX = tanY * cam.aspect;
    const t = new THREE.Vector3(...s.target);
    const right = new THREE.Vector3(), up = new THREE.Vector3(), q = new THREE.Vector3();
    let r = s.r;
    for (let i = 0; i < 10; i++) {
      const cp = Math.cos(s.phi);
      cam.position.set(t.x + r * cp * Math.sin(s.theta), t.y + r * Math.sin(s.phi), t.z + r * cp * Math.cos(s.theta));
      cam.lookAt(t);
      cam.updateMatrixWorld();
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of pts) {
        q.copy(p).project(cam);
        x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
      }
      // Centre what is seen (at the target's distance), then size it to the frame, clear of
      // the view buttons along the top and the readout along the bottom.
      right.setFromMatrixColumn(cam.matrixWorld, 0);
      up.setFromMatrixColumn(cam.matrixWorld, 1);
      t.addScaledVector(right, ((x0 + x1) / 2) * r * tanX).addScaledVector(up, ((y0 + y1) / 2) * r * tanY);
      r *= Math.max((x1 - x0) / 2 / 0.92, (y1 - y0) / 2 / 0.72);
    }
    return { target: [t.x, t.y, t.z], r: THREE.MathUtils.clamp(r, 0.6, 5), theta: s.theta, phi: s.phi };
  }

  /** Close in on the engine stand. */
  lookAtEngine() {
    const c = this.engineInfo?.center;
    if (!c) return;
    // Frame where the kit's parts sit, so a big single or a boxer fits as the bench single does.
    const box = new THREE.Box3();
    for (const code of this.engineInfo!.codes) box.expandByPoint(new THREE.Vector3(...this.engineInfo!.slots[code].at));
    box.expandByPoint(new THREE.Vector3(0, this.engineInfo!.base, 0));
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    // The bench single is tall: the view has room to spare across it, so width counts less.
    const grow = Math.max(1, (size.x + 0.1) / 0.5, (size.y + 0.08) / 0.427);
    const narrow = this.camera.aspect < 1;
    this.cad.set({ target: [c[0] + mid.x - 0.01, c[1] + mid.y - 0.03, c[2] + mid.z], r: (narrow ? 1.0 : 0.7) * grow, theta: 0.42, phi: 0.32 });
  }

  focus(uid: number | null, size: number) {
    const v = uid == null ? null : this.views.get(uid);
    if (!v) return this.view('fit');
    const p = v.mesh.position;
    this.cad.set({ target: [p.x, Math.max(p.y, this.bench.topY), p.z], r: Math.max(size * 3.2, 0.18) });
  }

  /** Bench point under the centre of the view, kept on the work surface. */
  /** Where a new part drops: on the bench where you are looking, at the nearest spot clear of
   *  the other parts and the engine stand. */
  dropPoint(room = 0.11): THREE.Vector3 {
    const t = this.cad.goal.target;
    const extra = Math.max(0, room - 0.11);
    const hx = this.bench.length / 2 - 0.12 - extra, hz = this.bench.depth / 2 - 0.1 - extra;
    const inside = (x: number, z: number) => Math.abs(x) <= hx && Math.abs(z) <= hz;
    const taken: [number, number, number][] = [];
    for (const s of this.kernel.snap.bodies.values()) if (s.p[1] < this.bench.topY + 0.4) taken.push([s.p[0], s.p[2], 0.11]);
    if (this.engineInfo) taken.push([this.engineInfo.center[0], this.engineInfo.center[2], 0.2]);
    const clear = (x: number, z: number) => inside(x, z) && taken.every(([px, pz, r]) => Math.hypot(x - px, z - pz) > r + extra);
    const x0 = THREE.MathUtils.clamp(t[0], -hx, hx), z0 = THREE.MathUtils.clamp(t[2], -hz, hz);
    for (let r = 0; r <= 0.9; r += 0.05) {
      const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 0.05);
      for (let i = 0; i < n; i++) {
        // Try toward the viewer first, so the part lands in sight.
        const a = Math.PI / 2 + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2 * Math.PI) / n;
        const x = x0 + r * Math.cos(a), z = z0 + r * Math.sin(a);
        if (clear(x, z)) return new THREE.Vector3(x, this.bench.topY, z);
      }
    }
    return new THREE.Vector3(x0, this.bench.topY, z0);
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
    if (this.held) this.kernel.setState(this.held.kid, { p: this.held.p, q: this.held.q });
    this.cad.update(dt);
    this.animateEngine();
    this.updateGrabVisual();
    this.updateSnap();
    this.updateRing();
    this.square();
    this.renderer.render(this.scene, this.camera);
    this.updateTag();
    this.updateTape();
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
    const hits = this.ray.intersectObjects([...this.views.values()].map((v) => v.mesh), true);
    for (const h of hits) {
      // A cutaway hides half of a casting: ignore hits on the part that is cut away.
      if (h.object instanceof THREE.Mesh) {
        const m = h.object.material as THREE.Material;
        if (m.clippingPlanes?.length && m.clippingPlanes[0].distanceToPoint(h.point) < 0) continue;
      }
      let o: THREE.Object3D | null = h.object;
      while (o && o.userData.uid == null) o = o.parent;
      const v = o ? this.views.get(o.userData.uid as number) : undefined;
      if (v) return { view: v, point: h.point };
    }
    return null;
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
    if (this.tool === 'measure' || this.tool === 'joint') {
      // A click puts down an end of the tape (or picks a joint origin); a drag still turns the view.
      this.mode = 'orbit';
      if (this.tool === 'measure') this.measureDown = true;
      else this.jointDown = true;
      return;
    }
    if (this.ring.visible && this.selected) {
      this.ray.setFromCamera(this.ndc(e), this.camera);
      if (this.ray.intersectObject(this.ring, false).length) {
        const v = this.selected;
        const s = this.kernel.snap.bodies.get(v.kid);
        const y = this.ring.position.y;
        const at = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
        if (s && at) {
          this.turning = { view: v, p: new THREE.Vector3(...s.p), q: new THREE.Quaternion(...s.q), from: Math.atan2(-(at.z - s.p[2]), at.x - s.p[0]), y };
          this.mode = 'turn';
          this.renderer.domElement.style.cursor = 'grabbing';
          return;
        }
      }
    }
    const hit = this.pickPart(e);
    if (hit && hit.view.fixed) {
      // A bolted part: clicking selects it, dragging turns the view.
      this.pending = null;
      this.mode = 'orbit';
      this.downAt = { x: e.clientX, y: e.clientY, moved: false };
      this.fixedDown = hit.view.uid;
      return;
    }
    this.fixedDown = null;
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
      if (this.tool === 'measure') {
        if (this.tape.a && (!this.tape.b || this.tape.live)) this.tapePoint(e, true);
      } else if (this.tool === 'joint') {
        this.showJointHover(this.originUnder(e)?.o ?? null);
      } else if (e.pointerType === 'mouse') this.hover(e);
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
      case 'turn': {
        const t = this.turning;
        if (!t) break;
        this.ray.setFromCamera(this.ndc(e), this.camera);
        const at = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -t.y), new THREE.Vector3());
        if (!at) break;
        let by = Math.atan2(-(at.z - t.p.z), at.x - t.p.x) - t.from;
        if (this.snapOn) {
          // Square up to the nearest 15° heading, not 15° from wherever it lay.
          const h = heading(t.q) + by;
          by += Math.round(h / SNAP_TURN) * SNAP_TURN - h;
        }
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), by).multiply(t.q);
        this.kernel.setState(t.view.kid, { p: [t.p.x, t.p.y + 0.0005, t.p.z], q: [q.x, q.y, q.z, q.w] });
        break;
      }
    }
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.measureDown && !this.downAt.moved && e.button === 0) {
      this.ray.setFromCamera(this.ndc(e), this.camera);
      this.tapePoint(e, false);
    }
    this.measureDown = false;
    if (this.jointDown && !this.downAt.moved && e.button === 0) {
      const r = this.originUnder(e);
      if (r) this.cb.jointPick?.(r.o, r.uid);
    }
    this.jointDown = false;
    if (this.mode === 'turn') {
      this.turning = null;
      this.renderer.domElement.style.cursor = 'default';
    }
    if (this.mode === 'pending' && this.pending) {
      this.cb.select(this.pending.view.uid);
    } else if (this.mode === 'grab') {
      this.endGrab();
    } else if (this.mode === 'orbit' && !this.downAt.moved && e.button === 0 && this.tool === 'hand') {
      this.cb.select(this.fixedDown);
    }
    this.fixedDown = null;
    this.pending = null;
    if (this.pointers.size === 0) this.mode = 'none';
    else if (this.pointers.size === 1) this.mode = 'orbit';
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const step = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY) / 100, 3);
    if (this.mode === 'grab' && this.grab && !this.grab.turn) {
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

  /** The plane a fitted moving part is dragged in, or null for a loose part. Falls back to a
   *  camera-facing plane when the crank axis points across the view (the plane would be edge-on). */
  private turnPlane(v: PartView, hit: THREE.Vector3): THREE.Plane | null {
    if (v.spec.kit == null || !this.engineInfo || !MOVING.includes(kindOf(v.spec.kit))) return null;
    if (decodeState(this.kernel.snap.asm)?.bodies[v.spec.kit] !== v.kid) return null;
    const axis = new THREE.Vector3(0, 0, 1);
    const look = new THREE.Vector3().subVectors(this.camera.position, hit).normalize();
    if (Math.abs(look.dot(axis)) < 0.35) axis.copy(look);
    return new THREE.Plane().setFromNormalAndCoplanarPoint(axis, hit);
  }

  private beginGrab(p: Pending) {
    this.mode = 'grab';
    // A part that turns or slides on the engine (crank, flywheel, rod, piston) is dragged in
    // the plane it moves in, across the crank axis, so dragging round the flywheel turns it.
    // Loose parts are lifted a little and carried across the bench.
    const turn = this.turnPlane(p.view, p.hit);
    const height = turn ? p.hit.y : Math.max(p.hit.y, this.bench.topY) + 0.03;
    const target = new THREE.Vector3(p.hit.x, height, p.hit.z);
    this.grab = { view: p.view, local: p.local, height, vertical: false, target, turn, aim: null };
    this.pending = null;
    this.kernel.grab(p.view.kid, [p.local.x, p.local.y, p.local.z], [target.x, target.y, target.z]);
    this.cb.select(p.view.uid);
    this.renderer.domElement.style.cursor = 'grabbing';
  }

  private moveGrab(e: PointerEvent) {
    const g = this.grab!;
    this.ray.setFromCamera(this.ndc(e), this.camera);
    let plane: THREE.Plane;
    if (g.turn) {
      plane = g.turn;
    } else if (g.vertical) {
      const n = new THREE.Vector3().subVectors(this.camera.position, g.target).setY(0).normalize();
      plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, g.target);
    } else {
      plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -g.height);
    }
    g.aim = this.ray.ray.clone();
    const p = this.ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (!p) return;
    p.x = THREE.MathUtils.clamp(p.x, -2.9, 3.3);
    p.z = THREE.MathUtils.clamp(p.z, this.bench.wallZ + 0.03, 3);
    p.y = THREE.MathUtils.clamp(p.y, 0.02, 1.9);
    if (g.vertical) g.height = p.y;
    else if (this.snapOn && !g.turn) {
      // The hand moves a grid square at a time.
      const st = snapStep(this.units);
      p.x = Math.round(p.x / st) * st;
      p.z = Math.round(p.z / st) * st;
    }
    g.target.copy(p);
    this.kernel.target([p.x, p.y, p.z]);
  }

  private endGrab() {
    const g = this.grab;
    this.grab = null;
    this.kernel.release();
    this.renderer.domElement.style.cursor = 'default';
    if (g && this.snapping && this.ghost?.uid === g.view.uid) this.cb.fit?.(g.view.uid);
    else if (g && this.snapOn && !g.turn) this.place(g.view);
    this.clearGhost();
  }

  /** Let go with snapping on: the part is levelled (the axis of its own nearest to vertical
   *  made vertical, so it lies on a face), set down over the nearest grid point at the nearest
   *  15°, and squared up again once it has come to rest. */
  private place(v: PartView) {
    const s = this.kernel.snap.bodies.get(v.kid);
    if (!s) return;
    const q0 = new THREE.Quaternion(...s.q);
    const up = new THREE.Vector3(0, 1, 0);
    let best = new THREE.Vector3(0, 1, 0), dot = -1;
    for (const a of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)]) {
      const w = a.applyQuaternion(q0);
      if (Math.abs(w.y) > dot) {
        dot = Math.abs(w.y);
        best = w.y < 0 ? w.negate() : w;
      }
    }
    const level = new THREE.Quaternion().setFromUnitVectors(best, up).multiply(q0);
    // Lower it to just above the bench, unless it is over another part.
    const box = new THREE.Box3().setFromObject(v.mesh);
    const over = [...this.views.values()].some((o) => o !== v && new THREE.Box3().setFromObject(o.mesh).intersectsBox(box.clone().expandByVector(new THREE.Vector3(0, 0.3, 0))));
    const y = over ? s.p[1] : s.p[1] - (box.min.y - this.bench.topY) + 0.002;
    this.kernel.setState(v.kid, { p: [s.p[0], y, s.p[2]], q: [level.x, level.y, level.z, level.w] });
    this.squaring = { kid: v.kid, until: performance.now() + 5000, first: true };
  }

  /** Square a placed part up on the grid once it lies still (a pure slide and turn on the bench). */
  private square() {
    const t = this.squaring;
    if (!t) return;
    const s = this.kernel.snap.bodies.get(t.kid);
    if (!s || performance.now() > t.until) {
      this.squaring = null;
      return;
    }
    const still = Math.hypot(...s.v) < 0.002 && Math.hypot(...s.w) < 0.05;
    if (!still) return;
    const st = snapStep(this.units);
    const q0 = new THREE.Quaternion(...s.q);
    const h = heading(q0);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.round(h / SNAP_TURN) * SNAP_TURN - h).multiply(q0);
    this.kernel.setState(t.kid, { p: [Math.round(s.p[0] / st) * st, s.p[1] + 0.0002, Math.round(s.p[2] / st) * st], q: [q.x, q.y, q.z, q.w] });
    // Once more after that has settled, then done.
    this.squaring = t.first ? { ...t, first: false, until: Math.min(t.until, performance.now() + 1500) } : null;
  }

  private clearGhost() {
    if (this.ghost) {
      this.scene.remove(this.ghost.obj);
      this.ghost = null;
    }
    this.snapping = false;
  }

  /** While a kit part is held near its socket, show where it will go. */
  private updateSnap() {
    const g = this.grab;
    if (!g || g.view.spec.kit == null || !this.cb.snap) {
      if (this.ghost) this.clearGhost();
      return;
    }
    const hint = this.cb.snap(g.view.uid, g.target, g.aim);
    if (!hint) {
      if (this.ghost) this.ghost.obj.visible = false;
      this.snapping = false;
      return;
    }
    if (!this.ghost || this.ghost.uid !== g.view.uid) {
      this.clearGhost();
      const obj = g.view.mesh.clone(true);
      obj.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          (c as THREE.Mesh).material = this.ghostMat;
          c.castShadow = false;
        }
      });
      obj.renderOrder = 5;
      this.scene.add(obj);
      this.ghost = { uid: g.view.uid, obj };
    }
    this.ghost.obj.visible = true;
    this.ghost.obj.position.set(...hint.p);
    this.ghost.obj.quaternion.set(...hint.q);
    this.snapping = true;
  }

  /** Valves on the cam, the throttle and choke levers, and the fuel gauge. */
  private animateEngine() {
    if (!this.engineInfo) return;
    const st = decodeState(this.kernel.snap.asm);
    if (!st) return;
    for (let c = 0; c < st.cylinders; c++) {
      const gas = st.cyl[c];
      const head = this.views.get(this.uidOfSlot(st, partCode(SLOT.head, c)) ?? -1)?.mesh;
      if (head) {
        const h = this.engineInfo.head;
        const vin = head.getObjectByName('valve-in'), vex = head.getObjectByName('valve-ex');
        if (vin) vin.position.y = h - (gas?.liftIn ?? 0);
        if (vex) vex.position.y = h - (gas?.liftEx ?? 0);
      }
      const carb = this.views.get(this.uidOfSlot(st, partCode(SLOT.carb, c)) ?? -1)?.mesh;
      if (carb) {
        const t = carb.getObjectByName('throttle');
        // The plate, wherever the governor has put it.
        if (t) t.rotation.z = -(gas?.plate ?? st.throttle) * 1.2;
        const ch = carb.getObjectByName('choke');
        if (ch) ch.rotation.y = st.choke ? -1.2 : 0;
      }
    }
    const tank = this.views.get(this.uidOfSlot(st, SLOT.tank) ?? -1)?.mesh;
    if (tank) {
      const l = tank.getObjectByName('fuel-level');
      if (l) l.scale.y = Math.max(0.001, Math.min(1, st.fuel / this.engineInfo.tankKg));
    }
  }

  private uidOfSlot(st: { bodies: number[] }, slot: number): number | undefined {
    const kid = st.bodies[slot];
    return kid ? this.byKid.get(kid)?.uid : undefined;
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
