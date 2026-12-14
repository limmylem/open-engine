// Builds a Part Studio design into one solid with manifold-3d (exact, always-watertight CSG):
// each sketch becomes a 2-D profile, extruded or revolved into a tool body that joins, cuts
// or intersects the part so far; patterns and mirrors replay earlier tools. The result is a
// closed triangle mesh in millimetres, which the kernel turns into mass properties and a body.
import type { CrossSection, Manifold, ManifoldToplevel, Mat4 } from 'manifold-3d/manifold';
import { featureProblem, type Feature, type Op, type PartDesign, type Plane, type Shape, type Sketch, type V3 } from './model';

let api: ManifoldToplevel | null = null;
let loading: Promise<ManifoldToplevel> | null = null;

/** Load the geometry library (about 540 KiB of WebAssembly, carried inside the page). */
export function loadCsg(): Promise<ManifoldToplevel> {
  loading ??= (async () => {
    const [{ default: Module }, { MANIFOLD_BASE64 }] = await Promise.all([import('manifold-3d/manifold'), import('./manifold-bytes')]);
    const bin = atob(MANIFOLD_BASE64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const m = await (Module as unknown as (o: object) => Promise<ManifoldToplevel>)({ wasmBinary: bytes });
    m.setup();
    api = m;
    return m;
  })();
  return loading;
}

export const csgReady = () => api != null;

/** For tests outside the browser: use an already loaded library. */
export function useCsg(m: ManifoldToplevel) {
  api = m;
}

export interface Built {
  /** Vertex positions, mm (x, y, z), shared between triangles. */
  pos: Float32Array;
  /** Triangles, counter-clockwise seen from outside. */
  tri: Uint32Array;
  /** Why features failed, by feature id. */
  errors: Map<number, string>;
  /** mm³ */
  volume: number;
  min: V3;
  max: V3;
  /** Separate solids in the result (a part should be one). */
  pieces: number;
}

type Disposable = { delete(): void };

/** Circle segments for a radius: chords of about 1.5 mm, between 24 and 128. */
const segs = (r: number) => Math.max(24, Math.min(128, Math.ceil((2 * Math.PI * r) / 1.5)));

function planeMatrix(p: Plane): Mat4 {
  const [x, y, o] = [p.x, p.y, p.o];
  const n: V3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, n[0], n[1], n[2], 0, o[0], o[1], o[2], 1];
}

/** A revolve's frame (axis along Z, profile Y on Z) back to the sketch's (axis along v). */
const REVOLVE_TO_SKETCH: Mat4 = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
/** A quarter turn about the sketch normal (undoes turning an 'h' axis profile onto v). */
const QUARTER: Mat4 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

class Build {
  private trash: Disposable[] = [];
  constructor(private m: ManifoldToplevel) {}

  keep<T extends Disposable>(x: T): T {
    this.trash.push(x);
    return x;
  }

  dispose() {
    for (const t of this.trash) t.delete();
    this.trash = [];
  }

  shape(s: Shape): CrossSection {
    const C = this.m.CrossSection;
    const k = <T extends Disposable>(x: T) => this.keep(x);
    switch (s.kind) {
      case 'rect':
        return k(k(k(C.square([s.w, s.h], true)).rotate(s.angle)).translate(s.c));
      case 'circle':
        return k(k(C.circle(s.d / 2, segs(s.d / 2))).translate(s.c));
      case 'polygon':
        return k(k(k(C.circle(s.d / 2, s.n)).rotate(s.angle)).translate(s.c));
      case 'slot': {
        const r = s.w / 2, n = segs(r);
        const a = k(k(C.circle(r, n)).translate([-s.len / 2, 0]));
        const b = k(k(C.circle(r, n)).translate([s.len / 2, 0]));
        return k(k(k(C.hull([a, b])).rotate(s.angle)).translate(s.c));
      }
      case 'poly':
        return k(C.ofPolygons([s.pts], 'NonZero'));
    }
  }

  /** The sketch's region: its shapes joined, minus the ones marked as holes. */
  profile(sk: Sketch): CrossSection | null {
    const C = this.m.CrossSection;
    const adds = sk.shapes.filter((s) => !s.hole).map((s) => this.shape(s));
    const holes = sk.shapes.filter((s) => s.hole).map((s) => this.shape(s));
    if (!adds.length) return null;
    let cs = adds.length === 1 ? adds[0] : this.keep(C.union(adds));
    if (holes.length) cs = this.keep(cs.subtract(holes.length === 1 ? holes[0] : this.keep(C.union(holes))));
    return cs.isEmpty() ? null : cs;
  }

  extrude(f: Extract<Feature, { kind: 'extrude' }>): Manifold | null {
    const cs = this.profile(f.sketch);
    if (!cs) return null;
    const div = f.twist ? Math.ceil(Math.abs(f.twist) / 3) : 0;
    let m = this.keep(this.m.Manifold.extrude(cs, f.dist, div, f.twist));
    if (f.dir === 'two') m = this.keep(m.translate([0, 0, -f.dist / 2]));
    else if (f.dir === 'flip') m = this.keep(m.translate([0, 0, -f.dist]));
    return this.keep(m.transform(planeMatrix(f.sketch.plane)));
  }

  revolve(f: Extract<Feature, { kind: 'revolve' }>): Manifold | null {
    let cs = this.profile(f.sketch);
    if (!cs) return null;
    if (f.axis === 'h') cs = this.keep(cs.rotate(-90));
    // Drawn on the left of the axis only: use its mirror image (the solid is the same).
    if (cs.bounds().max[0] <= 1e-6) cs = this.keep(cs.mirror([1, 0]));
    const rmax = Math.max(Math.abs(cs.bounds().max[0]), 1);
    let m = this.keep(this.m.Manifold.revolve(cs, segs(rmax), f.angle));
    m = this.keep(m.transform(REVOLVE_TO_SKETCH));
    if (f.axis === 'h') m = this.keep(m.transform(QUARTER));
    return this.keep(m.transform(planeMatrix(f.sketch.plane)));
  }

  combine(body: Manifold | null, tool: Manifold, op: Op): Manifold | null {
    if (!body) return op === 'join' ? tool : null;
    return this.keep(op === 'join' ? body.add(tool) : op === 'cut' ? body.subtract(tool) : body.intersect(tool));
  }
}

type Entry = { tool: Manifold; op: Op };

const AXIS: Record<'x' | 'y' | 'z', V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const NORMAL: Record<'yz' | 'xy' | 'xz', V3> = { yz: [1, 0, 0], xy: [0, 0, 1], xz: [0, 1, 0] };

/** Build the design's first `upTo` features (all by default). Needs `loadCsg()` first. */
export function build(d: PartDesign, upTo = d.features.length): Built {
  if (!api) throw new Error('The geometry library is not loaded yet.');
  const b = new Build(api);
  const errors = new Map<number, string>();
  const tools = new Map<number, Entry[]>();
  let body: Manifold | null = null;
  try {
    for (const f of d.features.slice(0, upTo)) {
      if (f.off) continue;
      const problem = featureProblem(f, d.features);
      if (problem) {
        errors.set(f.id, problem);
        continue;
      }
      try {
        let entries: Entry[] = [];
        if (f.kind === 'extrude' || f.kind === 'revolve') {
          const tool = f.kind === 'extrude' ? b.extrude(f) : b.revolve(f);
          if (!tool || tool.isEmpty()) {
            errors.set(f.id, f.kind === 'revolve' ? 'The profile has no area beside the axis.' : 'The sketch encloses no area.');
            continue;
          }
          entries = [{ tool, op: f.op }];
          if (!body && f.op !== 'join') {
            errors.set(f.id, `There is nothing to ${f.op === 'cut' ? 'cut' : 'intersect'} yet: start with a Join.`);
            continue;
          }
          body = b.combine(body, tool, f.op);
        } else {
          const src = f.of.flatMap((id) => tools.get(id) ?? []);
          const missing = f.of.filter((id) => !tools.has(id));
          if (missing.length) {
            errors.set(f.id, 'A feature it copies is suppressed or failed.');
            continue;
          }
          const copies: Entry[] = [];
          if (f.kind === 'pattern') {
            const full = f.mode === 'circular' && Math.abs(f.angle) >= 360;
            for (let k = 1; k < f.count; k++) {
              for (const e of src) {
                let t: Manifold;
                if (f.mode === 'circular') {
                  const a = (f.angle * k) / (full ? f.count : f.count - 1);
                  const ax = AXIS[f.axis];
                  t = b.keep(e.tool.rotate([ax[0] * a, ax[1] * a, ax[2] * a]));
                } else {
                  const s = f.spacing * k, ax = AXIS[f.axis];
                  t = b.keep(e.tool.translate([ax[0] * s, ax[1] * s, ax[2] * s]));
                }
                copies.push({ tool: t, op: e.op });
              }
            }
          } else {
            const n = NORMAL[f.plane], o = f.offset;
            for (const e of src) {
              const t = b.keep(b.keep(b.keep(e.tool.translate([-n[0] * o, -n[1] * o, -n[2] * o])).mirror(n)).translate([n[0] * o, n[1] * o, n[2] * o]));
              copies.push({ tool: t, op: e.op });
            }
          }
          for (const c of copies) body = b.combine(body, c.tool, c.op);
          entries = [...src, ...copies];
        }
        tools.set(f.id, entries);
      } catch (e) {
        errors.set(f.id, e instanceof Error ? e.message : String(e));
      }
    }
    if (!body || body.isEmpty()) {
      return { pos: new Float32Array(), tri: new Uint32Array(), errors, volume: 0, min: [0, 0, 0], max: [0, 0, 0], pieces: 0 };
    }
    const mesh = body.getMesh();
    const box = body.boundingBox();
    const parts = body.decompose();
    const pieces = parts.length;
    parts.forEach((p) => p.delete());
    const np = mesh.numProp, nv = mesh.vertProperties.length / np;
    const pos = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) for (let c = 0; c < 3; c++) pos[i * 3 + c] = mesh.vertProperties[i * np + c];
    return {
      pos,
      tri: Uint32Array.from(mesh.triVerts),
      errors,
      volume: body.volume(),
      min: [box.min[0], box.min[1], box.min[2]],
      max: [box.max[0], box.max[1], box.max[2]],
      pieces,
    };
  } finally {
    b.dispose();
  }
}

/** A built part for the kernel: vertices in metres (f64), triangles. */
export function kernelMesh(bt: Built): { verts: Float64Array; tris: Uint32Array } {
  const verts = new Float64Array(bt.pos.length);
  for (let i = 0; i < verts.length; i++) verts[i] = bt.pos[i] / 1000;
  return { verts, tris: bt.tri };
}
