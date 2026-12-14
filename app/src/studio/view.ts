// The Part Studio's 3-D view: the part as built, its sketch planes, and sketching straight onto
// a plane with the mouse (sizes are then typed in the side panel). Units are millimetres.
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Built } from './csg';
import { inside, outline, PLANES, type Plane, type Shape, type ShapeKind, type Sketch, type V2, type V3 } from './model';

export type DrawTool = ShapeKind | 'select';

/** A shape as drawn, before it has an id. */
export type NewShape = Shape extends infer S ? (S extends Shape ? Omit<S, 'id'> : never) : never;

export interface StudioCallbacks {
  add(shape: NewShape): void;
  change(shape: Shape): void;
  select(id: number | null): void;
  pickPlane(plane: Plane): void;
  /** Where the pointer is on the sketch plane (mm), or null. */
  cursor(p: V2 | null, hint: string | null): void;
}

const BLUE = 0x2f72c4;
const ORANGE = 0xe07a1f;
const vec = (v: V3) => new THREE.Vector3(v[0], v[1], v[2]);
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const normalOf = (p: Plane) => cross(p.x, p.y);

/** The sketch plane through a flat face: its origin is the part origin dropped onto the face. */
export function planeOnFace(n: V3, point: V3): Plane {
  const N = vec(n).normalize();
  const d = N.dot(vec(point));
  let x: THREE.Vector3, y: THREE.Vector3;
  if (Math.abs(N.y) > 0.9) {
    x = new THREE.Vector3(1, 0, 0).addScaledVector(N, -N.x).normalize();
    y = new THREE.Vector3().crossVectors(N, x);
  } else {
    y = new THREE.Vector3(0, 1, 0).addScaledVector(N, -N.y).normalize();
    x = new THREE.Vector3().crossVectors(y, N);
  }
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { name: 'Face', o: [r(N.x * d), r(N.y * d), r(N.z * d)], x: [r(x.x), r(x.y), r(x.z)], y: [r(y.x), r(y.y), r(y.z)] };
}

interface Drawing {
  kind: ShapeKind;
  pts: V2[];
  cur: V2;
  dragged: boolean;
  downAt: [number, number];
}

export class StudioView {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 0.5, 200000);
  private host: HTMLElement;
  private cb: StudioCallbacks;
  private ro: ResizeObserver;
  private raf = 0;
  private last = performance.now();

  // Turntable camera around a target, smoothed toward a goal.
  private cam = { t: new THREE.Vector3(0, 20, 0), r: 320, theta: 0.7, phi: 0.45 };
  private goal = { t: new THREE.Vector3(0, 20, 0), r: 320, theta: 0.7, phi: 0.45 };

  private part: THREE.Mesh | null = null;
  private edges: THREE.LineSegments | null = null;
  private faceHi: THREE.Mesh | null = null;
  // CAD shading: the material's colour, lit plainly so dark metals still read.
  private partMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide });
  private built: Built | null = null;
  private triN: Float32Array = new Float32Array();
  private triNb: Map<number, number[]> = new Map();

  private floor = new THREE.Group();
  private planes = new THREE.Group();
  private sketchG = new THREE.Group();
  private gridG = new THREE.Group();
  private triad = new THREE.Group();

  private sketch: Sketch | null = null;
  private plane: Plane | null = null;
  private selShape: number | null = null;
  private axis: 'v' | 'h' | null = null;
  private tool: DrawTool = 'select';
  private picking = false;
  private ghost = false;
  private drawing: Drawing | null = null;
  private moving: { id: number; from: V2; orig: Shape } | null = null;
  private orbiting: { x: number; y: number; pan: boolean; moved: boolean } | null = null;
  private gridStep = 0;
  private raycaster = new THREE.Raycaster();

  constructor(host: HTMLElement, cb: StudioCallbacks) {
    this.host = host;
    this.cb = cb;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.domElement.setAttribute('aria-label', 'Part Studio 3D view');
    this.renderer.domElement.tabIndex = 0;
    host.appendChild(this.renderer.domElement);
    const dark = matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light';
    this.scene.background = new THREE.Color(dark ? 0x1f2226 : 0xe8ebef);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(300, 500, 400);
    const fill = new THREE.DirectionalLight(0xffffff, 0.8);
    fill.position.set(-400, 200, -300);
    this.scene.add(key, fill, this.floor, this.planes, this.triad, this.gridG, this.sketchG);
    this.sketchG.matrixAutoUpdate = false;
    this.gridG.matrixAutoUpdate = false;
    this.makeTriad();
    this.makeFloor();

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointerleave', () => this.cb.cursor(null, null));
    el.addEventListener('dblclick', this.onDbl);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.loop();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.scene.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      const m = (o as THREE.Mesh).material;
      if (m) (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    const k = 1 - Math.exp(-dt * 12);
    const c = this.cam, g = this.goal;
    c.t.lerp(g.t, k);
    c.r += (g.r - c.r) * k;
    c.theta += (g.theta - c.theta) * k;
    c.phi += (g.phi - c.phi) * k;
    const cp = Math.cos(c.phi);
    this.camera.position.set(c.t.x + c.r * cp * Math.sin(c.theta), c.t.y + c.r * Math.sin(c.phi), c.t.z + c.r * cp * Math.cos(c.theta));
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(c.t);
    this.updateGrid();
    this.renderer.render(this.scene, this.camera);
  };

  // ---------- what is shown ----------

  setPart(b: Built | null, color: string) {
    this.built = b;
    // Lift dark materials a little: a CAD view is for reading shape.
    this.partMat.color.set(color).lerp(new THREE.Color(0xb8bcc2), 0.25);
    for (const o of [this.part, this.edges, this.faceHi]) {
      if (!o) continue;
      this.scene.remove(o);
      o.geometry.dispose();
    }
    this.part = this.edges = this.faceHi = null;
    this.floor.position.y = b?.tri.length ? b.min[1] - 0.05 : 0;
    if (!b || !b.tri.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(b.pos, 3));
    g.setIndex(new THREE.BufferAttribute(b.tri, 1));
    const smooth = toCreasedNormals(g, (32 * Math.PI) / 180);
    this.part = new THREE.Mesh(smooth, this.partMat);
    this.part.userData.index = g;
    this.edges = new THREE.LineSegments(new THREE.EdgesGeometry(g, 28), new THREE.LineBasicMaterial({ color: 0x23262b, transparent: true, opacity: 0.55 }));
    this.scene.add(this.part, this.edges);
    this.applyGhost();
    this.indexFaces(b);
  }

  /** Normals and edge neighbours of every triangle, for picking flat faces. */
  private indexFaces(b: Built) {
    const n = b.tri.length / 3;
    this.triN = new Float32Array(n * 4);
    const edge = new Map<string, number>();
    this.triNb = new Map();
    const P = (i: number) => new THREE.Vector3(b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]);
    for (let t = 0; t < n; t++) {
      const [a, bb, c] = [b.tri[t * 3], b.tri[t * 3 + 1], b.tri[t * 3 + 2]];
      const pa = P(a);
      const nn = new THREE.Vector3().crossVectors(P(bb).sub(pa), P(c).sub(pa)).normalize();
      this.triN.set([nn.x, nn.y, nn.z, nn.dot(pa)], t * 4);
      for (const [u, v] of [[a, bb], [bb, c], [c, a]]) {
        const key = u < v ? `${u},${v}` : `${v},${u}`;
        const o = edge.get(key);
        if (o == null) edge.set(key, t);
        else {
          (this.triNb.get(t) ?? this.triNb.set(t, []).get(t)!).push(o);
          (this.triNb.get(o) ?? this.triNb.set(o, []).get(o)!).push(t);
        }
      }
    }
  }

  /** Triangles of the flat face that triangle `t` is on. */
  private faceOf(t: number): number[] {
    const n = this.triN;
    const same = (u: number) =>
      n[u * 4] * n[t * 4] + n[u * 4 + 1] * n[t * 4 + 1] + n[u * 4 + 2] * n[t * 4 + 2] > 0.99999 && Math.abs(n[u * 4 + 3] - n[t * 4 + 3]) < 1e-3;
    const seen = new Set([t]);
    const todo = [t];
    while (todo.length) {
      const u = todo.pop()!;
      for (const v of this.triNb.get(u) ?? []) if (!seen.has(v) && same(v)) (seen.add(v), todo.push(v));
    }
    return [...seen];
  }

  /** Show the sketch being edited (null leaves sketch mode). `axis` draws a revolve's axis. */
  setSketch(sk: Sketch | null, sel: number | null, axis: 'v' | 'h' | null) {
    const planeChanged = JSON.stringify(sk?.plane) !== JSON.stringify(this.plane);
    this.sketch = sk;
    this.plane = sk?.plane ?? null;
    this.selShape = sel;
    this.axis = axis;
    if (!sk) this.drawing = null;
    this.ghost = !!sk;
    this.applyGhost();
    if (planeChanged) this.gridStep = 0;
    this.drawSketch();
  }

  setTool(t: DrawTool) {
    this.tool = t;
    this.drawing = null;
    this.drawSketch();
    this.renderer.domElement.style.cursor = t === 'select' ? 'default' : 'crosshair';
  }

  /** Choosing a sketch plane: the three base planes show, and flat faces light up under the mouse. */
  setPicking(on: boolean) {
    this.picking = on;
    this.planes.clear();
    if (on) this.makePlanes();
    if (!on && this.faceHi) {
      this.scene.remove(this.faceHi);
      this.faceHi.geometry.dispose();
      this.faceHi = null;
    }
  }

  private applyGhost() {
    this.partMat.transparent = this.ghost;
    this.partMat.opacity = this.ghost ? 0.35 : 1;
    this.partMat.depthWrite = !this.ghost;
    this.floor.visible = !this.ghost;
  }

  /** Look straight at a plane (entering a sketch), or back to a three-quarter view. */
  lookAt(p: Plane | null) {
    const size = this.partSize();
    if (p) {
      const n = normalOf(p), y = p.y;
      // Face the plane; looking straight down (or up) at it, turn so its y axis points up the screen.
      let theta = Math.atan2(n[0], n[2]);
      if (n[1] > 0.99) theta = Math.atan2(-y[0], -y[2]);
      else if (n[1] < -0.99) theta = Math.atan2(y[0], y[2]);
      const d = theta - this.cam.theta;
      this.goal.theta = this.cam.theta + Math.atan2(Math.sin(d), Math.cos(d));
      this.goal.phi = Math.asin(THREE.MathUtils.clamp(n[1], -1, 1)) * 0.9999;
      const o = vec(p.o);
      const box = this.built?.tri.length ? new THREE.Box3(vec(this.built.min), vec(this.built.max)) : null;
      const c = box ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3();
      const nn = vec(n);
      this.goal.t.copy(c.addScaledVector(nn, nn.dot(o) - nn.dot(c)));
    } else {
      this.goal.phi = 0.45;
      this.goal.theta = 0.7;
      this.goal.t.copy(this.partCentre());
    }
    this.goal.r = Math.max(120, size * 2.6);
  }

  fit() {
    this.goal.t.copy(this.partCentre());
    this.goal.r = Math.max(120, this.partSize() * 2.6);
  }

  private partSize() {
    if (!this.built?.tri.length) return 100;
    const [a, b] = [this.built.min, this.built.max];
    return Math.max(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }

  private partCentre() {
    if (!this.built?.tri.length) return new THREE.Vector3(0, 20, 0);
    const [a, b] = [this.built.min, this.built.max];
    return new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  }

  // ---------- scenery ----------

  private makeTriad() {
    const axes: [V3, number][] = [[[1, 0, 0], 0xd0402b], [[0, 1, 0], 0x3a9a3a], [[0, 0, 1], 0x2f72c4]];
    for (const [d, col] of axes) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), vec(d).multiplyScalar(30)]);
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, depthTest: false }));
      l.renderOrder = 5;
      this.triad.add(l);
    }
  }

  private makeFloor() {
    const g = new THREE.GridHelper(1000, 100, 0x9aa0a8, 0xc3c8ce);
    (g.material as THREE.Material).transparent = true;
    (g.material as THREE.Material).opacity = 0.5;
    this.floor.add(g);
  }

  private makePlanes() {
    const s = Math.max(60, this.partSize() * 0.75);
    for (const p of Object.values(PLANES)) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(s, s),
        new THREE.MeshBasicMaterial({ color: BLUE, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }),
      );
      m.matrixAutoUpdate = false;
      m.matrix.copy(this.planeMatrix(p));
      m.userData.plane = p;
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.6 }));
      m.add(edge);
      this.planes.add(m);
    }
  }

  private planeMatrix(p: Plane) {
    return new THREE.Matrix4().makeBasis(vec(p.x), vec(p.y), vec(normalOf(p))).setPosition(vec(p.o));
  }

  /** Grid on the sketch plane; its spacing follows the zoom. */
  private updateGrid() {
    if (!this.plane) {
      this.gridG.visible = false;
      return;
    }
    this.gridG.visible = true;
    const step = this.cam.r < 140 ? 1 : this.cam.r < 1400 ? 10 : 100;
    if (step === this.gridStep) return;
    this.gridStep = step;
    this.gridG.clear();
    this.gridG.matrix.copy(this.planeMatrix(this.plane));
    const n = 60, minor: number[] = [], major: number[] = [];
    for (let i = -n; i <= n; i++) {
      const arr = i % 10 === 0 ? major : minor;
      arr.push(i * step, -n * step, 0, i * step, n * step, 0, -n * step, i * step, 0, n * step, i * step, 0);
    }
    const mk = (a: number[], col: number, op: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false }));
      l.renderOrder = 1;
      return l;
    };
    this.gridG.add(mk(minor, 0x7d8a99, 0.25), mk(major, 0x5d6b7b, 0.5));
    // The sketch's own axes.
    const ax = (a: number[], col: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, depthTest: false }));
      l.renderOrder = 2;
      return l;
    };
    const L = n * step;
    this.gridG.add(ax([-L, 0, 0, L, 0, 0], 0xd0402b), ax([0, -L, 0, 0, L, 0], 0x3a9a3a));
  }

  /** Lines for every shape in the sketch, the one being drawn, and a revolve's axis. */
  private drawSketch() {
    this.sketchG.clear();
    if (!this.sketch || !this.plane) return;
    this.sketchG.matrix.copy(this.planeMatrix(this.plane));
    const line = (pts: V2[], col: number, closed: boolean, dashed = false) => {
      const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p[0], p[1], 0)));
      const mat = dashed
        ? new THREE.LineDashedMaterial({ color: col, dashSize: 4, gapSize: 3, depthTest: false })
        : new THREE.LineBasicMaterial({ color: col, depthTest: false, linewidth: 2 });
      const l = closed ? new THREE.LineLoop(g, mat) : new THREE.Line(g, mat);
      if (dashed) l.computeLineDistances();
      l.renderOrder = 10;
      this.sketchG.add(l);
    };
    for (const s of this.sketch.shapes) {
      const ring = outline(s);
      const col = s.id === this.selShape ? ORANGE : BLUE;
      line(ring, col, true, !!s.hole);
      if (s.id === this.selShape) {
        // A faint fill shows what is selected.
        const shape = new THREE.Shape(ring.map((p) => new THREE.Vector2(p[0], p[1])));
        const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.15, depthTest: false, side: THREE.DoubleSide }));
        m.renderOrder = 9;
        this.sketchG.add(m);
      }
    }
    if (this.axis) {
      const L = Math.max(200, this.partSize() * 1.5);
      line(this.axis === 'v' ? [[0, -L], [0, L]] : [[-L, 0], [L, 0]], 0x111111, false, true);
    }
    const d = this.drawing;
    if (d) {
      const shape = this.fromDrawing(d, true);
      if (shape) line(outline({ ...shape, id: -1 } as Shape), ORANGE, shape.kind !== 'poly' || d.dragged);
      if (d.kind === 'poly') line([...d.pts, d.cur], ORANGE, false);
    }
  }

  // ---------- pointer ----------

  private ndc(e: PointerEvent | MouseEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  /** Millimetres per screen pixel at the target. */
  private mmPerPx() {
    return (2 * this.cam.r * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / this.renderer.domElement.clientHeight;
  }

  /** The pointer on the sketch plane, in sketch coordinates (mm), unsnapped. */
  private onPlane(e: PointerEvent | MouseEvent): V2 | null {
    if (!this.plane) return null;
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const n = vec(normalOf(this.plane)), o = vec(this.plane.o);
    const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, o);
    const hit = this.raycaster.ray.intersectPlane(pl, new THREE.Vector3());
    if (!hit) return null;
    hit.sub(o);
    return [hit.dot(vec(this.plane.x)), hit.dot(vec(this.plane.y))];
  }

  /** Snap to the sketch's points (origin, centres, corners) within 10 px, else to the 1 mm grid (0.1 mm with Alt). */
  private snap(p: V2, e: PointerEvent | MouseEvent): V2 {
    const tol = 10 * this.mmPerPx();
    let best: V2 | null = null, bd = tol;
    const pts: V2[] = [[0, 0]];
    for (const s of this.sketch?.shapes ?? []) {
      if (s.kind === 'poly') pts.push(...s.pts);
      else {
        pts.push(s.c);
        if (s.kind === 'rect' || s.kind === 'polygon') pts.push(...outline(s));
      }
    }
    if (this.drawing?.kind === 'poly') pts.push(...this.drawing.pts);
    for (const q of pts) {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) (bd = d), (best = q);
    }
    if (best) return [best[0], best[1]];
    const g = e.altKey ? 0.1 : this.cam.r > 1400 ? 5 : 1;
    const r = (v: number) => Math.round(Math.round(v / g) * g * 1000) / 1000;
    return [r(p[0]), r(p[1])];
  }

  private fromDrawing(d: Drawing, live = false): NewShape | null {
    const [a, b] = [d.pts[0], d.kind === 'poly' ? d.pts[0] : d.cur];
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    switch (d.kind) {
      case 'rect':
        if (Math.abs(dx) < 0.05 || Math.abs(dy) < 0.05) return null;
        return { kind: 'rect', c: [r3(a[0] + dx / 2), r3(a[1] + dy / 2)], w: r3(Math.abs(dx)), h: r3(Math.abs(dy)), angle: 0 };
      case 'circle':
        if (len < 0.05) return null;
        return { kind: 'circle', c: a, d: r3(2 * len) };
      case 'polygon':
        if (len < 0.05) return null;
        return { kind: 'polygon', c: a, d: r3(2 * len), n: 6, angle: r3((Math.atan2(dy, dx) * 180) / Math.PI) };
      case 'slot': {
        if (len < 0.05) return null;
        const w = r3(Math.max(1, Math.round(len * 0.35)));
        return { kind: 'slot', c: [r3(a[0] + dx / 2), r3(a[1] + dy / 2)], len: r3(len), w, angle: r3((Math.atan2(dy, dx) * 180) / Math.PI) };
      }
      case 'poly':
        if (live) return d.pts.length >= 2 ? { kind: 'poly', pts: [...d.pts, d.cur] } : null;
        return d.pts.length >= 3 ? { kind: 'poly', pts: d.pts } : null;
    }
  }

  private finish() {
    const d = this.drawing;
    this.drawing = null;
    const s = d && this.fromDrawing(d);
    if (s) this.cb.add(s);
    this.drawSketch();
  }

  /** The shape under the pointer: the smallest one containing it, or one whose edge is near. */
  private shapeAt(p: V2): Shape | null {
    if (!this.sketch) return null;
    const tol = 6 * this.mmPerPx();
    let best: Shape | null = null, area = Infinity;
    for (const s of this.sketch.shapes) {
      const ring = outline(s, 48);
      let near = inside(p, ring);
      for (let i = 0; i < ring.length && !near; i++) {
        const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
        const t = THREE.MathUtils.clamp(((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1), 0, 1);
        near = Math.hypot(a[0] + t * (b[0] - a[0]) - p[0], a[1] + t * (b[1] - a[1]) - p[1]) < tol;
      }
      if (!near) continue;
      let A = 0;
      for (let i = 0; i < ring.length; i++) {
        const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
        A += a[0] * b[1] - b[0] * a[1];
      }
      if (Math.abs(A) < area) (area = Math.abs(A)), (best = s);
    }
    return best;
  }

  /** A flat face of the part under the pointer: its triangles and the plane through it. */
  private faceAt(e: PointerEvent | MouseEvent): { tris: number[]; plane: Plane } | null {
    if (!this.part || !this.built) return null;
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hit = this.raycaster.intersectObject(this.part, false)[0];
    if (hit?.faceIndex == null) return null;
    const t = hit.faceIndex;
    const n = this.triN;
    const tris = this.faceOf(t);
    const normal: V3 = [n[t * 4], n[t * 4 + 1], n[t * 4 + 2]];
    return { tris, plane: planeOnFace(normal, [hit.point.x, hit.point.y, hit.point.z]) };
  }

  private highlightFace(tris: number[] | null) {
    if (this.faceHi) {
      this.scene.remove(this.faceHi);
      this.faceHi.geometry.dispose();
      this.faceHi = null;
    }
    if (!tris || !this.built) return;
    const b = this.built;
    const a = new Float32Array(tris.length * 9);
    tris.forEach((t, i) => {
      for (let k = 0; k < 3; k++) a.set(b.pos.subarray(b.tri[t * 3 + k] * 3, b.tri[t * 3 + k] * 3 + 3), i * 9 + k * 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a, 3));
    this.faceHi = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.45, depthTest: false, side: THREE.DoubleSide }));
    this.faceHi.renderOrder = 8;
    this.scene.add(this.faceHi);
  }

  private onDown = (e: PointerEvent) => {
    this.renderer.domElement.setPointerCapture(e.pointerId);
    const orbit = e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey);
    if (orbit || e.button !== 0) {
      this.orbiting = { x: e.clientX, y: e.clientY, pan: e.button === 2 || (e.button === 1 && e.shiftKey), moved: false };
      return;
    }
    if (this.picking) {
      this.orbiting = { x: e.clientX, y: e.clientY, pan: false, moved: false };
      return;
    }
    if (this.sketch && this.tool !== 'select') {
      const raw = this.onPlane(e);
      if (!raw) return;
      const p = this.snap(raw, e);
      if (this.drawing) {
        // Second click of a click–click shape, or another corner of an outline.
        if (this.drawing.kind === 'poly') {
          const first = this.drawing.pts[0];
          if (this.drawing.pts.length >= 3 && Math.hypot(first[0] - p[0], first[1] - p[1]) < 10 * this.mmPerPx()) return this.finish();
          this.drawing.pts.push(p);
          this.drawing.cur = p;
          this.drawSketch();
          return;
        }
        this.drawing.cur = p;
        return this.finish();
      }
      this.drawing = { kind: this.tool, pts: [p], cur: p, dragged: false, downAt: [e.clientX, e.clientY] };
      this.drawSketch();
      return;
    }
    if (this.sketch) {
      const raw = this.onPlane(e);
      const s = raw && this.shapeAt(raw);
      this.cb.select(s?.id ?? null);
      if (s && raw) {
        this.moving = { id: s.id, from: this.snap(raw, e), orig: structuredClone(s) };
        return;
      }
    }
    this.orbiting = { x: e.clientX, y: e.clientY, pan: false, moved: false };
  };

  private onMove = (e: PointerEvent) => {
    if (this.orbiting) {
      const dx = e.clientX - this.orbiting.x, dy = e.clientY - this.orbiting.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.orbiting.moved = true;
      this.orbiting.x = e.clientX;
      this.orbiting.y = e.clientY;
      if (this.orbiting.pan) {
        const s = this.mmPerPx();
        const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
        this.goal.t.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
      } else {
        this.goal.theta -= dx * 0.007;
        this.goal.phi = THREE.MathUtils.clamp(this.goal.phi + dy * 0.007, -Math.PI / 2 + 0.001, Math.PI / 2 - 0.001);
      }
      return;
    }
    if (this.picking) {
      const f = this.faceAt(e);
      this.highlightFace(f?.tris ?? null);
      this.cb.cursor(null, f ? 'Click to sketch on this face' : 'Pick a plane or a flat face');
      return;
    }
    const raw = this.onPlane(e);
    if (!raw) return this.cb.cursor(null, null);
    const p = this.snap(raw, e);
    if (this.moving) {
      const m = this.moving, o = m.orig;
      const d: V2 = [p[0] - m.from[0], p[1] - m.from[1]];
      const r3 = (v: number) => Math.round(v * 1000) / 1000;
      const moved: Shape = o.kind === 'poly' ? { ...o, pts: o.pts.map((q) => [r3(q[0] + d[0]), r3(q[1] + d[1])] as V2) } : { ...o, c: [r3(o.c[0] + d[0]), r3(o.c[1] + d[1])] };
      this.cb.change(moved);
      this.cb.cursor(p, 'Moving');
      return;
    }
    const d = this.drawing;
    if (d) {
      d.cur = p;
      if (Math.hypot(e.clientX - d.downAt[0], e.clientY - d.downAt[1]) > 4) d.dragged = true;
      this.drawSketch();
      const s = this.fromDrawing(d, true);
      this.cb.cursor(p, s ? describeNew(s) : null);
      return;
    }
    this.cb.cursor(p, null);
  };

  private onUp = (e: PointerEvent) => {
    const o = this.orbiting;
    this.orbiting = null;
    if (this.moving) {
      this.moving = null;
      return;
    }
    if (o && this.picking && !o.moved && e.button === 0) {
      const f = this.faceAt(e);
      if (f) return this.cb.pickPlane(f.plane);
      this.raycaster.setFromCamera(this.ndc(e), this.camera);
      const hit = this.raycaster.intersectObjects(this.planes.children, false)[0];
      if (hit) this.cb.pickPlane(hit.object.userData.plane as Plane);
      return;
    }
    const d = this.drawing;
    if (d && d.kind !== 'poly' && d.dragged) this.finish();
  };

  private onDbl = () => {
    if (this.drawing?.kind === 'poly') this.finish();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.goal.r = THREE.MathUtils.clamp(this.goal.r * Math.exp(e.deltaY * 0.0012), 10, 20000);
  };

  /** Keys while sketching: Enter closes an outline, Escape drops what is being drawn, Backspace its last corner. */
  key(e: KeyboardEvent): boolean {
    const d = this.drawing;
    if (!d) return false;
    if (e.key === 'Escape') {
      this.drawing = null;
      this.drawSketch();
      return true;
    }
    if (e.key === 'Enter' && d.kind === 'poly') {
      this.finish();
      return true;
    }
    if (e.key === 'Backspace' && d.kind === 'poly') {
      d.pts.pop();
      if (!d.pts.length) this.drawing = null;
      this.drawSketch();
      return true;
    }
    return false;
  }

  /** For tests: draw a shape as if with the mouse, in sketch coordinates. */
  testDraw(kind: ShapeKind, pts: V2[]) {
    this.drawing = { kind, pts: kind === 'poly' ? pts : [pts[0]], cur: pts[pts.length - 1], dragged: true, downAt: [0, 0] };
    this.finish();
  }
}

export function describeNew(s: NewShape): string {
  const f = (v: number) => (Math.round(v * 10) / 10).toString();
  switch (s.kind) {
    case 'rect': return `${f(s.w)} × ${f(s.h)} mm`;
    case 'circle': return `Ø${f(s.d)} mm`;
    case 'polygon': return `${s.n} sides, Ø${f(s.d)} mm`;
    case 'slot': return `${f(s.len)} long, ${f(s.w)} wide`;
    case 'poly': return `${s.pts.length} points`;
  }
}
