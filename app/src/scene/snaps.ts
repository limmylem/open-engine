// Joint origins, as in a CAD assembly: click a flat face and get its centre and normal; click a
// round face (a shaft, a bore) and get its axis, through the centre of the end nearest the click.
// Works on any mesh: the triangles are welded and grouped into faces on first use.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface JointOrigin {
  /** World point and unit axis (a flat face's outward normal, or a round face's axis pointing out of the picked end). */
  p: THREE.Vector3;
  axis: THREE.Vector3;
  kind: 'face' | 'round' | 'bench';
  /** Radius of a round face, m. */
  r?: number;
}

interface FaceIndex {
  pos: Float32Array;
  tri: Uint32Array;
  /** Per triangle: normal x, y, z and plane offset. */
  n: Float32Array;
  area: Float32Array;
  nb: Int32Array[];
}

const cache = new WeakMap<THREE.BufferGeometry, FaceIndex>();

function indexOf(g: THREE.BufferGeometry): FaceIndex {
  const hit = cache.get(g);
  if (hit) return hit;
  const bare = new THREE.BufferGeometry();
  bare.setAttribute('position', g.getAttribute('position'));
  if (g.index) bare.setIndex(g.index);
  const w = mergeVertices(bare, 1e-6);
  const pos = w.getAttribute('position').array as Float32Array;
  const tri = w.index!.array as Uint32Array;
  const nt = tri.length / 3;
  const n = new Float32Array(nt * 4), area = new Float32Array(nt);
  const edges = new Map<number, number>();
  const nbs: number[][] = Array.from({ length: nt }, () => []);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  const nv = pos.length / 3;
  for (let t = 0; t < nt; t++) {
    const [a, b, c] = [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]];
    A.fromArray(pos, a * 3);
    B.fromArray(pos, b * 3).sub(A);
    C.fromArray(pos, c * 3).sub(A);
    const cr = new THREE.Vector3().crossVectors(B, C);
    area[t] = cr.length() / 2;
    cr.normalize();
    n.set([cr.x, cr.y, cr.z, cr.dot(A)], t * 4);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = Math.min(u, v) * nv + Math.max(u, v);
      const o = edges.get(key);
      if (o == null) edges.set(key, t);
      else {
        nbs[t].push(o);
        nbs[o].push(t);
      }
    }
  }
  const fi: FaceIndex = { pos, tri, n, area, nb: nbs.map((x) => Int32Array.from(x)) };
  cache.set(g, fi);
  return fi;
}

const normal = (f: FaceIndex, t: number) => new THREE.Vector3(f.n[t * 4], f.n[t * 4 + 1], f.n[t * 4 + 2]);

/** Triangles grown from `t` while `ok(next, from)` holds. */
function grow(f: FaceIndex, t: number, ok: (u: number, from: number) => boolean): number[] {
  const seen = new Set([t]);
  const todo = [t];
  while (todo.length && seen.size < 20000) {
    const u = todo.pop()!;
    for (const v of f.nb[u]) if (!seen.has(v) && ok(v, u)) (seen.add(v), todo.push(v));
  }
  return [...seen];
}

/** Least-squares circle through 2-D points (Kåsa): centre and radius, and the worst miss. */
function fitCircle(pts: [number, number][]) {
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  for (const [x, y] of pts) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  const n = pts.length;
  // Solve [sxx sxy sx; sxy syy sy; sx sy n] [D E F]ᵀ = −[sxz syz sz]ᵀ.
  const m = new THREE.Matrix3().set(sxx, sxy, sx, sxy, syy, sy, sx, sy, n);
  if (Math.abs(m.determinant()) < 1e-30) return null;
  const r = new THREE.Vector3(-sxz, -syz, -sz).applyMatrix3(m.invert());
  const [cx, cy] = [-r.x / 2, -r.y / 2];
  const rad = Math.sqrt(Math.max(0, cx * cx + cy * cy - r.z));
  let miss = 0;
  for (const [x, y] of pts) miss = Math.max(miss, Math.abs(Math.hypot(x - cx, y - cy) - rad));
  return { cx, cy, r: rad, miss };
}

/** The joint origin on `mesh` under a ray hit on triangle `face` at world `point`. */
export function originAt(mesh: THREE.Mesh, face: number, point: THREE.Vector3): JointOrigin | null {
  const f = indexOf(mesh.geometry);
  if (face < 0 || face * 3 >= f.tri.length) return null;
  const n0 = normal(f, face);
  const local = mesh.worldToLocal(point.clone());
  const toWorld = (p: THREE.Vector3, axis: THREE.Vector3, kind: JointOrigin['kind'], r?: number): JointOrigin => {
    mesh.updateWorldMatrix(true, false);
    const s = new THREE.Vector3().setFromMatrixScale(mesh.matrixWorld).x;
    return { p: mesh.localToWorld(p.clone()), axis: axis.clone().transformDirection(mesh.matrixWorld).normalize(), kind, r: r != null ? r * s : undefined };
  };

  // A round face: neighbours bend a little (a faceted cylinder), all about one axis.
  for (const u of f.nb[face]) {
    const n1 = normal(f, u);
    const c = n0.dot(n1);
    if (c > 0.99999 || c < Math.cos((35 * Math.PI) / 180)) continue;
    const axis = new THREE.Vector3().crossVectors(n0, n1).normalize();
    const region = grow(f, face, (v, from) => Math.abs(normal(f, v).dot(axis)) < 0.03 && normal(f, v).dot(normal(f, from)) > Math.cos((35 * Math.PI) / 180));
    if (region.length < 6) continue;
    // Fit a circle to the region's corners, seen down the axis.
    const e1 = new THREE.Vector3(1, 0, 0);
    if (Math.abs(e1.dot(axis)) > 0.9) e1.set(0, 1, 0);
    const bu = e1.addScaledVector(axis, -e1.dot(axis)).normalize();
    const bv = new THREE.Vector3().crossVectors(axis, bu);
    const pts: [number, number][] = [];
    let tmin = Infinity, tmax = -Infinity;
    const P = new THREE.Vector3();
    for (const t of region) {
      for (let k = 0; k < 3; k++) {
        P.fromArray(f.pos, f.tri[t * 3 + k] * 3);
        pts.push([P.dot(bu), P.dot(bv)]);
        const along = P.dot(axis);
        tmin = Math.min(tmin, along);
        tmax = Math.max(tmax, along);
      }
    }
    const fit = fitCircle(pts);
    if (!fit || fit.r <= 0 || fit.miss > 0.04 * fit.r + 1e-5) continue;
    // Turn the axis so it points out of the end nearest the click, and put the origin there.
    const at = local.dot(axis);
    const end = at - tmin < tmax - at ? tmin : tmax;
    const out = end === tmax ? axis.clone() : axis.clone().negate();
    const p = bu.clone().multiplyScalar(fit.cx).addScaledVector(bv, fit.cy).addScaledVector(axis, end);
    return toWorld(p, out, 'round', fit.r);
  }

  // A flat face: everything coplanar and joined to the clicked triangle; origin at its centre of area.
  const d0 = f.n[face * 4 + 3];
  const region = grow(f, face, (v) => normal(f, v).dot(n0) > 0.99999 && Math.abs(f.n[v * 4 + 3] - d0) < 1e-6 + 1e-4 * Math.abs(d0));
  const c = new THREE.Vector3();
  let total = 0;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (const t of region) {
    A.fromArray(f.pos, f.tri[t * 3] * 3);
    B.fromArray(f.pos, f.tri[t * 3 + 1] * 3);
    C.fromArray(f.pos, f.tri[t * 3 + 2] * 3);
    c.addScaledVector(A.add(B).add(C), f.area[t] / 3);
    total += f.area[t];
  }
  if (total <= 0) return null;
  return toWorld(c.divideScalar(total), n0, 'face');
}

/** A marker for a joint origin: a disc across the axis and an arrow along it. */
export function originMarker(o: JointOrigin, color: number): THREE.Object3D {
  const g = new THREE.Group();
  const size = Math.max(0.012, Math.min(0.05, (o.r ?? 0.015) * 1.15));
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthTest: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(size, size * 0.09, 8, 40), mat);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(size * 0.18, 12, 8), mat);
  const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), size * 2.2, color, size * 0.6, size * 0.35);
  arrow.traverse((x) => {
    const m = (x as THREE.Mesh).material as THREE.Material | undefined;
    if (m) m.depthTest = false;
  });
  g.add(ring, dot, arrow);
  g.position.copy(o.p);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), o.axis);
  g.renderOrder = 20;
  g.traverse((x) => (x.renderOrder = 20));
  return g;
}
