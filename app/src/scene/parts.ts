// Meshes for stock parts. Each mesh's origin is the part's centre of mass,
// matching the kernel body, so poses copy straight across.
import * as THREE from 'three';
import { engineInfo } from '../engine/kit';
import { kitExtent, materialByKey, type PartSpec } from '../parts/catalog';
import { customGeometry } from '../studio/library';
import { enginePartMesh } from './engine';
import { plainWood } from './textures';

let oakTex: THREE.Texture | null = null;

export function partGeometry(s: PartSpec): THREE.BufferGeometry {
  const [a, b, c] = s.dims;
  switch (s.kind) {
    case 0:
      return new THREE.CylinderGeometry(a / 2, a / 2, b, Math.min(96, Math.max(32, Math.round(a * 900))));
    case 1: {
      const sh = new THREE.Shape();
      sh.absarc(0, 0, a / 2, 0, Math.PI * 2, false);
      const hole = new THREE.Path();
      hole.absarc(0, 0, b / 2, 0, Math.PI * 2, true);
      sh.holes.push(hole);
      const geo = new THREE.ExtrudeGeometry(sh, { depth: c, bevelEnabled: false, curveSegments: 40 });
      geo.translate(0, 0, -c / 2);
      geo.rotateX(-Math.PI / 2);
      return geo;
    }
    case 2:
      return new THREE.BoxGeometry(a, b, c);
    case 3:
      return new THREE.SphereGeometry(a / 2, 48, 32);
    case 4: {
      const geo = new THREE.CylinderGeometry(a / Math.sqrt(3), a / Math.sqrt(3), b, 6).toNonIndexed();
      geo.computeVertexNormals();
      return geo;
    }
  }
}

export function partMaterial(s: PartSpec): THREE.MeshStandardMaterial {
  const m = materialByKey(s.material);
  if (m.wood) {
    oakTex ??= plainWood(61, [168, 121, 74]);
    return new THREE.MeshStandardMaterial({ map: oakTex, color: '#ffffff', roughness: m.roughness, metalness: 0 });
  }
  return new THREE.MeshStandardMaterial({ color: m.color, roughness: m.roughness, metalness: m.metalness });
}

export function partMesh(s: PartSpec): THREE.Object3D {
  if (s.kit != null) {
    const g = enginePartMesh(s.kit, engineInfo()!);
    if (kitExtent[s.kit] == null) {
      const size = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
      kitExtent[s.kit] = Math.max(size.x, size.y, size.z);
    }
    return g;
  }
  const mesh = new THREE.Mesh(s.design ? customGeometry(s.design) : partGeometry(s), partMaterial(s));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Every mesh's materials in a part's object. */
export function materialsOf(o: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const out = new Set<THREE.MeshStandardMaterial>();
  o.traverse((c) => {
    const m = (c as THREE.Mesh).material;
    if (!m) return;
    for (const x of Array.isArray(m) ? m : [m]) out.add(x as THREE.MeshStandardMaterial);
  });
  return [...out];
}

export function disposeObject(o: THREE.Object3D) {
  o.traverse((c) => (c as THREE.Mesh).geometry?.dispose());
  materialsOf(o).forEach((m) => m.dispose());
}
