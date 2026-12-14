// Part Studio parts on the bench: each design is built once (manifold-3d), handed to the kernel
// as a mesh, and drawn from the same triangles, so what you see is exactly what collides and weighs.
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MeshMass } from '../kernel/client';
import { build, kernelMesh, loadCsg, type Built } from './csg';
import type { PartDesign } from './model';

export interface Compiled {
  built: Built;
  verts: Float64Array;
  tris: Uint32Array;
  /** Where the kernel put the body frame (centre of mass, principal axes) in the design frame. */
  frame: { com: THREE.Vector3; q: THREE.Quaternion } | null;
  /** Mass properties as the inspector shows them: [volume m³, mass kg, I1, I2, I3 (principal) kg·m², com x, y, z]. */
  mass: number[] | null;
  /** The part's surface in its body frame (metres), built on first use. */
  geometry: THREE.BufferGeometry | null;
}

const cache = new Map<string, Compiled>();

/** Same design, same key: the features and material decide the shape and the mass. */
export const designKey = (d: PartDesign) => `${d.material}|${JSON.stringify(d.features)}`;

export async function compile(d: PartDesign): Promise<Compiled> {
  const key = designKey(d);
  const hit = cache.get(key);
  if (hit) return hit;
  await loadCsg();
  const built = build(d);
  if (!built.tri.length) throw new Error(`“${d.name}” has no solid yet: open it in the Part Studio.`);
  const { verts, tris } = kernelMesh(built);
  const c: Compiled = { built, verts, tris, frame: null, mass: null, geometry: null };
  cache.set(key, c);
  return c;
}

export const compiledOf = (d: PartDesign) => cache.get(designKey(d));

/** Record the kernel's mass properties (see MeshMass) for a compiled design. */
export function setMass(c: Compiled, m: MeshMass) {
  c.frame = { com: new THREE.Vector3(m[2], m[3], m[4]), q: new THREE.Quaternion(m[8], m[9], m[10], m[11]).normalize() };
  c.mass = [m[0], m[1], m[5], m[6], m[7], m[2], m[3], m[4]];
}

/** A mesh of the part with its origin at the body frame, as the kernel moves it. */
export function customGeometry(d: PartDesign): THREE.BufferGeometry {
  const c = compiledOf(d);
  if (!c || !c.frame) return new THREE.BoxGeometry(0.02, 0.02, 0.02);
  if (!c.geometry) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(c.verts.length);
    for (let i = 0; i < pos.length; i++) pos[i] = c.verts[i];
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(c.tris, 1));
    // Design frame → body frame: p_body = q⁻¹ (p − com).
    const inv = new THREE.Matrix4().compose(c.frame.com, c.frame.q, new THREE.Vector3(1, 1, 1)).invert();
    g.applyMatrix4(inv);
    c.geometry = toCreasedNormals(g, (32 * Math.PI) / 180);
    c.geometry.computeBoundingSphere();
  }
  return c.geometry.clone();
}

/** Bounding-box size of a built design, metres. */
export function sizeOf(b: Built): [number, number, number] {
  return [(b.max[0] - b.min[0]) / 1000, (b.max[1] - b.min[1]) / 1000, (b.max[2] - b.min[2]) / 1000];
}
