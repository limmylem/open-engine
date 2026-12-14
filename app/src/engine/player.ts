// A cylinder the player builds from their own parts. The kernel recognises the crank train from
// the joints (`fo_cyl_probe`); only the solids can say the rest, so it is measured here: the
// bore, where the crown is, what closes the bore above it, and how much room the gas has. The
// room is exact: the bore column above the crown, less every solid in it, by manifold CSG.
import * as THREE from 'three';
import type { Manifold } from 'manifold-3d/manifold';
import { loadCsg } from '../studio/csg';

/** The crank train the kernel found from the joints, where it stands now. */
export interface Probe {
  /** Joint ids: the piston's slider, the wrist pin, the crank pin and the main bearing. */
  slide: number;
  wrist: number;
  pin: number;
  main: number;
  /** Kernel body ids of the rod and the crank. */
  rod: number;
  crank: number;
  /** Unit bore axis, from the crank toward the head. */
  axis: THREE.Vector3;
  /** A point on the crank's axis, and its direction. */
  center: THREE.Vector3;
  crankAxis: THREE.Vector3;
  throw: number;
  rodLen: number;
  /** The bore's offset from the crank axis, m. */
  offset: number;
  stroke: number;
  /** How far the piston is below top dead centre now, m. */
  toTdc: number;
  /** Degrees into the four-stroke cycle now (0 = firing top dead centre). */
  phase: number;
}

/** `fo_cyl_probe`'s answer: the train, or a problem code. */
export function decodeProbe(v: number[]): Probe | number {
  if (!v.length) return 1;
  if (v[0] !== 0) return v[0];
  const p = (i: number) => new THREE.Vector3(v[i], v[i + 1], v[i + 2]);
  return {
    slide: v[1], wrist: v[2], pin: v[3], main: v[4], rod: v[5], crank: v[6],
    axis: p(7), center: p(10), crankAxis: p(13),
    throw: v[16], rodLen: v[17], offset: v[18], stroke: v[19], toTdc: v[20], phase: v[21],
  };
}

/** What a kernel problem code means, in the player's terms. */
export const CYL_PROBLEMS: Record<number, string> = {
  1: 'The piston needs a Slider joint (to the bench or to a block that is fixed): that line is its bore.',
  2: 'The piston needs a connecting rod: join a rod to it with a Revolute joint (the wrist pin).',
  3: 'The rod needs a crank: join its other end to a crankshaft with a Revolute joint (the crank pin).',
  4: 'The crankshaft needs a main bearing: a Revolute joint to the bench or to a fixed block.',
  5: 'The wrist pin, the crank pin and the main bearing must be parallel, and the bore square to them.',
  6: 'The rod is too short for the throw and the offset: the crank can’t go all the way round.',
  7: 'The crank pin is on the main bearing’s axis: there is no throw, so no stroke.',
  20: 'The crown would hit the head before top dead centre: raise the head, or shorten the stroke.',
  21: 'The bore or the gap to the head is not a usable size.',
};

/** A part's solid where it lies: its built triangles (design frame, m) and the matrix to the world. */
export interface Solid {
  uid: number;
  name: string;
  verts: Float64Array;
  tris: Uint32Array;
  toWorld: THREE.Matrix4;
}

export interface Measured {
  /** Bore diameter, m (the piston's diameter at its top). */
  bore: number;
  /** Centre of the crown, in the world now and in the piston's body frame. */
  crown: THREE.Vector3;
  /** Where the crown would touch the head (world): the closest point of the head over the crown. */
  head: THREE.Vector3;
  /** Crown to head along the bore, now (m). */
  gap: number;
  /** The gas's volume now (m³), and what of it lies beyond the bore column from crown to head. */
  volume: number;
  chamber: number;
  /** The parts that close the chamber (head, barrel): uids. */
  housing: number[];
  /** The parts the crown faces: uids. */
  heads: number[];
}

/** Millimetres: manifold's tolerances suit part-sized numbers. */
const MM = 1000;

/** The frame the measuring is done in: origin at the crown centre, Z along the bore toward the head. */
function boreFrame(origin: THREE.Vector3, axis: THREE.Vector3): { toF: THREE.Matrix4; u: THREE.Vector3; v: THREE.Vector3 } {
  const z = axis.clone().normalize();
  const u = Math.abs(z.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  u.sub(z.clone().multiplyScalar(u.dot(z))).normalize();
  const v = new THREE.Vector3().crossVectors(z, u);
  const fromF = new THREE.Matrix4().makeBasis(u, v, z).setPosition(origin);
  const toF = fromF.clone().invert().premultiply(new THREE.Matrix4().makeScale(MM, MM, MM));
  return { toF, u, v };
}

/** A solid's vertices through a matrix (Float64, so the frames stay exact). */
function moved(s: Solid, m: THREE.Matrix4): Float64Array {
  const e = m.elements;
  const out = new Float64Array(s.verts.length);
  for (let i = 0; i < s.verts.length; i += 3) {
    const x = s.verts[i], y = s.verts[i + 1], z = s.verts[i + 2];
    out[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    out[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    out[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return out;
}

function box(p: Float64Array): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let c = 0; c < 3; c++) {
      if (p[i + c] < min[c]) min[c] = p[i + c];
      if (p[i + c] > max[c]) max[c] = p[i + c];
    }
  }
  return { min, max };
}

/** The first surface a ray straight up the bore (+Z, from (x, y, 0)) meets in a solid, or Infinity. */
function rayUp(p: Float64Array, tris: Uint32Array, x: number, y: number): number {
  let best = Infinity;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ax = p[a], ay = p[a + 1], bx = p[b], by = p[b + 1], cx = p[c], cy = p[c + 1];
    // Barycentric coordinates of (x, y) in the triangle seen from above.
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-12) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
    const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
    const z = l1 * p[a + 2] + l2 * p[b + 2] + l3 * p[c + 2];
    if (z > 1e-6 && z < best) best = z;
  }
  return best;
}

/** Circle segments for a radius in mm, as the Part Studio draws them. */
const segs = (r: number) => Math.max(24, Math.min(128, Math.ceil((2 * Math.PI * r) / 1.5)));

/**
 * Measure a cylinder round a piston: its bore from the piston's top, the head from rays up the
 * bore, and the gas's room by subtracting every solid from the bore column. `others` are the
 * parts that might close it (every Part Studio part but the piston and the train's moving parts).
 */
export async function measureCylinder(piston: Solid, others: Solid[], probe: Probe): Promise<Measured | string> {
  const api = await loadCsg();
  const a = probe.axis.clone().normalize();
  // 1. The bore and the crown, from the piston where it is now.
  const pw = moved(piston, piston.toWorld);
  const { u, v } = boreFrame(new THREE.Vector3(), a);
  const n = pw.length / 3;
  const h = new Float64Array(n), x = new Float64Array(n), y = new Float64Array(n);
  let hTop = -Infinity, hLow = Infinity;
  for (let i = 0; i < n; i++) {
    const px = pw[3 * i], py = pw[3 * i + 1], pz = pw[3 * i + 2];
    h[i] = px * a.x + py * a.y + pz * a.z;
    x[i] = px * u.x + py * u.y + pz * u.z;
    y[i] = px * v.x + py * v.y + pz * v.z;
    hTop = Math.max(hTop, h[i]);
    hLow = Math.min(hLow, h[i]);
  }
  // The piston's top 40 % (the crown and ring land) says the bore; a skirt or pin bosses don't.
  const near = (i: number) => h[i] >= hTop - 0.4 * (hTop - hLow);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!near(i)) continue;
    x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]);
    y0 = Math.min(y0, y[i]); y1 = Math.max(y1, y[i]);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let R = 0;
  for (let i = 0; i < n; i++) if (near(i)) R = Math.max(R, Math.hypot(x[i] - cx, y[i] - cy));
  if (!(R > 0.003 && R < 0.25)) return 'The piston is not a usable size for a bore (6 to 500 mm across).';
  const crown = a.clone().multiplyScalar(hTop).addScaledVector(u, cx).addScaledVector(v, cy);

  // 2. What closes the bore: rays straight up from across the crown.
  const { toF } = boreFrame(crown, a);
  const Rm = R * MM;
  const near2 = others
    .map((s) => ({ s, p: moved(s, toF.clone().multiply(s.toWorld)) }))
    .map((o) => ({ ...o, b: box(o.p) }))
    .filter((o) => o.b.max[2] > 0 && o.b.min[0] < Rm + 2 && o.b.max[0] > -Rm - 2 && o.b.min[1] < Rm + 2 && o.b.max[1] > -Rm - 2);
  const spots: [number, number][] = [[0, 0]];
  for (const rho of [0.35, 0.7, 0.92]) for (let k = 0; k < 8; k++) spots.push([rho * Rm * Math.cos((k * Math.PI) / 4), rho * Rm * Math.sin((k * Math.PI) / 4)]);
  let gapMin = Infinity, gapMax = 0;
  const heads = new Set<number>();
  for (const [sx, sy] of spots) {
    let best = Infinity, who = 0;
    for (const o of near2) {
      const z = rayUp(o.p, o.s.tris, sx, sy);
      if (z < best) [best, who] = [z, o.s.uid];
    }
    if (!Number.isFinite(best)) return 'Nothing closes the top of the bore: put a head (a Part Studio part) over the piston.';
    heads.add(who);
    gapMin = Math.min(gapMin, best);
    gapMax = Math.max(gapMax, best);
  }

  // 3. The gas's room: the bore column above the crown less every solid in it.
  const Rt = Rm + 1;
  const z0 = -0.15 * 2 * Rm;
  const z1 = gapMax + 0.15 * 2 * Rm;
  const trash: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(t: T) => (trash.push(t), t);
  try {
    // Above the crown, the column is a little wider than the bore, so a loose fit shows as a
    // leak; below it, a little narrower, so a dish or valve pockets in the crown count but
    // the ring grooves (filled by rings in a real engine) don't.
    const upper = keep(api.Manifold.cylinder(z1, Rt, Rt, segs(Rt), false));
    const lower = keep(keep(api.Manifold.cylinder(0.5 - z0, 0.98 * Rm, 0.98 * Rm, segs(Rm), false)).translate([0, 0, z0]));
    const tool = keep(upper.add(lower));
    const housing = new Set<number>();
    const solids: Manifold[] = [];
    const pistonF = moved(piston, toF.clone().multiply(piston.toWorld));
    for (const o of [{ s: piston as Solid, p: pistonF, b: box(pistonF) }, ...near2]) {
      if (o.b.min[2] > z1 || o.b.max[2] < z0 || o.b.min[0] > Rt || o.b.max[0] < -Rt || o.b.min[1] > Rt || o.b.max[1] < -Rt) continue;
      const mesh = new api.Mesh({ numProp: 3, vertProperties: Float32Array.from(o.p), triVerts: o.s.tris.slice() });
      mesh.merge();
      const m = keep(new api.Manifold(mesh));
      if (m.status() !== 'NoError' || m.isEmpty()) return `“${o.s.name}” is not a closed solid, so the chamber can’t be measured.`;
      solids.push(m);
      if (o.s !== piston) housing.add(o.s.uid);
    }
    const gas = keep(tool.subtract(keep(api.Manifold.union(solids))));
    const parts = gas.decompose();
    parts.forEach(keep);
    if (!parts.length) return 'There is no room above the piston.';
    // The gas is the piece that holds the point halfway from the crown to the head.
    const c = Math.max(0.01, Math.min(0.3 * gapMin, 0.5));
    const probeCube = keep(keep(api.Manifold.cube([c, c, c], true)).translate([0, 0, gapMin / 2]));
    let room = parts.find((p) => keep(p.intersect(probeCube)).volume() > 0) ?? null;
    room ??= parts.reduce((best, p) => (p.volume() > best.volume() ? p : best));
    const bb = room.boundingBox();
    if (bb.max[2] >= z1 - 1e-3) return 'The chamber is open at the top: the head must close the bore (the valves and the plug go in as numbers, not holes).';
    const edge = Rt * Math.cos(Math.PI / segs(Rt)) - 0.02;
    if (Math.max(-bb.min[0], bb.max[0], -bb.min[1], bb.max[1]) >= edge) {
      return 'The gas can get round the piston: the bore wall must fit the piston to within 1 mm all round.';
    }
    const volume = room.volume() / MM ** 3;
    const gap = gapMin / MM;
    const area = Math.PI * R * R;
    for (const uid of heads) housing.add(uid);
    return {
      bore: 2 * R,
      crown,
      head: crown.clone().addScaledVector(a, gap),
      gap,
      volume,
      chamber: volume - area * gap,
      housing: [...housing],
      heads: [...heads],
    };
  } finally {
    for (const t of trash) t.delete();
  }
}

/** The breathing `fo_cyl_breathing` suggests, by name. */
export interface Breath {
  inD: number;
  inLift: number;
  inOpen: number;
  inClose: number;
  exD: number;
  exLift: number;
  exOpen: number;
  exClose: number;
  throttleD: number;
  revLimit: number;
}

export const toBreath = (b: number[]): Breath => ({
  inD: b[0], inLift: b[1], inOpen: b[2], inClose: b[3], exD: b[4], exLift: b[5], exOpen: b[6], exClose: b[7], throttleD: b[8], revLimit: b[9],
});
export const fromBreath = (b: Breath) => [b.inD, b.inLift, b.inOpen, b.inClose, b.exD, b.exLift, b.exOpen, b.exClose, b.throttleD, b.revLimit];
