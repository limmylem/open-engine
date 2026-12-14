// The static world: the workbench and the workshop around it.
// Bench dimensions come from the kernel, so what you see is exactly what collides.
import * as THREE from 'three';
import type { Bench } from '../kernel/protocol';
import { benchEdge, butcherBlock, concrete, pegboard, plainWood, plaster, steelRule } from './textures';

const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);

function box(w: number, h: number, d: number, mat: THREE.Material | THREE.Material[], x: number, y: number, z: number, shadows = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadows;
  m.receiveShadow = true;
  return m;
}

/** A cylinder between two points. */
function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, dir.length(), 16), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = true;
  return m;
}

/** The bench lamp's brightness when turned up full (candela-ish, for the spot light). */
const LAMP_POWER = 9;

export interface Workshop {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  lamp: THREE.SpotLight;
  aimLamp: (at: THREE.Vector3) => void;
  setLamp: (on: boolean, power: number) => void;
}

export function buildWorkshop(b: Bench): Workshop {
  const g = new THREE.Group();
  const topY = b.topY;
  const wallZ = b.wallZ;

  // Room: concrete floor, plaster walls, ceiling.
  const conc = concrete();
  conc.repeat.set(4, 4);
  const pl = plaster();
  pl.repeat.set(3, 2);
  const wallMat = std({ map: pl, roughness: 0.95, side: THREE.BackSide });
  const ceilMat = std({ color: '#8d877e', roughness: 1, side: THREE.BackSide });
  const floorMat = std({ map: conc, roughness: 0.9, side: THREE.BackSide });
  const room = new THREE.Mesh(new THREE.BoxGeometry(6.4, 2.8, 5.75), [wallMat, wallMat, ceilMat, floorMat, wallMat, wallMat]);
  room.position.set(0.2, 1.4, wallZ + 5.75 / 2);
  room.receiveShadow = true;
  g.add(room);

  // Skirting board along the back wall.
  g.add(box(6.4, 0.1, 0.015, std({ color: '#5c5248', roughness: 0.8 }), 0.2, 0.05, wallZ + 0.008, false));

  // Window on the left wall: daylight.
  const win = new THREE.Group();
  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 1.0),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#dfeaf5').multiplyScalar(1.6) }),
  );
  sky.rotation.y = Math.PI / 2;
  win.add(sky);
  const frameMat = std({ color: '#ece7dc', roughness: 0.6 });
  for (const [w, h, y, z] of [[1.5, 0.06, 0.53, 0], [1.5, 0.06, -0.53, 0], [0.06, 1.1, 0, 0.73], [0.06, 1.1, 0, -0.73], [0.04, 1.0, 0, 0], [1.4, 0.04, 0, 0]] as const) {
    const f = box(0.05, h, w, frameMat, 0.02, y, z, false);
    win.add(f);
  }
  const sill = box(0.18, 0.03, 1.6, frameMat, 0.07, -0.56, 0, false);
  win.add(sill);
  win.position.set(-2.99, 1.75, 0.3);
  g.add(win);

  // Workbench top: maple butcher block.
  const top = butcherBlock(b.length, b.depth);
  const edge = benchEdge();
  edge.repeat.set(2.5, 1);
  const longEdge = plainWood(21, [205, 165, 115]);
  longEdge.rotation = Math.PI / 2;
  longEdge.center.set(0.5, 0.5);
  longEdge.repeat.set(0.15, 6);
  const sideMat = std({ map: edge, roughness: 0.6 });
  const longMat = std({ map: longEdge, roughness: 0.6 });
  const topMat = std({ map: top.map, roughnessMap: top.roughnessMap, roughness: 1, metalness: 0 });
  const underMat = std({ color: '#b48c5e', roughness: 0.9 });
  const benchTop = box(b.length, b.thick, b.depth, [sideMat, sideMat, topMat, underMat, longMat, longMat], 0, topY - b.thick / 2, 0);
  benchTop.name = 'bench-top';
  g.add(benchTop);

  // Legs, rails, shelf.
  const legTex = plainWood(31, [176, 132, 86]);
  const legMat = std({ map: legTex, roughness: 0.75 });
  const legH = topY - b.thick;
  const lx = b.length / 2 - b.legInset - b.leg / 2;
  const lz = b.depth / 2 - b.legInset - b.leg / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      g.add(box(b.leg, legH, b.leg, legMat, sx * lx, legH / 2, sz * lz));
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.052, 0.012, 24), std({ color: '#1d1d1d', roughness: 0.9 }));
      foot.position.set(sx * lx, 0.006, sz * lz);
      g.add(foot);
    }
  }
  for (const sz of [-1, 1]) g.add(box(2 * lx - b.leg, 0.11, 0.03, legMat, 0, topY - b.thick - 0.055, sz * lz));
  for (const sx of [-1, 1]) g.add(box(0.03, 0.11, 2 * lz - b.leg, legMat, sx * lx, topY - b.thick - 0.055, 0));
  const shelfL = b.length - 2 * b.legInset;
  const shelfD = b.depth - 2 * b.legInset;
  g.add(box(shelfL, b.shelfT, shelfD, std({ map: plainWood(41, [190, 150, 105]), roughness: 0.8 }), 0, b.shelfY - b.shelfT / 2, 0));

  // Things on the lower shelf (they sit below the bench and never collide with parts above).
  const caseMat = std({ color: '#b3261e', roughness: 0.45, metalness: 0.3 });
  const tb = box(0.5, 0.22, 0.24, caseMat, -0.55, b.shelfY + 0.11, 0.05);
  g.add(tb);
  g.add(box(0.5, 0.012, 0.245, std({ color: '#2a2a2a', roughness: 0.5, metalness: 0.6 }), -0.55, b.shelfY + 0.16, 0.05, false));
  g.add(box(0.12, 0.02, 0.03, std({ color: '#cfd2d6', metalness: 1, roughness: 0.3 }), -0.55, b.shelfY + 0.235, 0.05, false));
  for (let i = 0; i < 3; i++) g.add(box(0.3, 0.025, 0.22, std({ color: ['#2f5d8c', '#3f6f9e', '#4a4a4a'][i], roughness: 0.8 }), 0.45, b.shelfY + 0.0125 + i * 0.026, -0.05 + i * 0.01));

  // Steel rule inlaid along the front edge.
  const rule = new THREE.Mesh(new THREE.PlaneGeometry(1.01, 0.03), std({ map: steelRule(), metalness: 0.85, roughness: 0.35 }));
  rule.rotation.x = -Math.PI / 2;
  rule.position.set(-0.6, topY + 0.0004, b.depth / 2 - 0.022);
  rule.receiveShadow = true;
  g.add(rule);

  // Pegboard with tools.
  const pbW = 2.0, pbH = 0.9, pbY = topY + 0.15 + pbH / 2;
  const pb = new THREE.Mesh(new THREE.PlaneGeometry(pbW, pbH), std({ map: pegboard(pbW, pbH), roughness: 0.85 }));
  pb.position.set(0, pbY, wallZ + 0.015);
  pb.receiveShadow = true;
  g.add(pb);
  const trim = std({ color: '#3b3129', roughness: 0.7 });
  g.add(box(pbW + 0.04, 0.025, 0.02, trim, 0, pbY + pbH / 2, wallZ + 0.012, false));
  g.add(box(pbW + 0.04, 0.025, 0.02, trim, 0, pbY - pbH / 2, wallZ + 0.012, false));
  addTools(g, pbY, wallZ + 0.03);

  // Shelf above the pegboard with parts bins.
  const shelfY = pbY + pbH / 2 + 0.12;
  g.add(box(2.1, 0.025, 0.26, std({ map: plainWood(51, [180, 140, 95]), roughness: 0.8 }), 0, shelfY, wallZ + 0.13));
  for (const x of [-0.95, 0.95]) g.add(box(0.02, 0.18, 0.2, trim, x, shelfY - 0.1, wallZ + 0.1, false));
  const binColors = ['#2c5e9e', '#2c5e9e', '#c9a227', '#c9a227', '#b3261e', '#2c5e9e', '#4b4b4b'];
  binColors.forEach((c, i) => {
    const x = -0.85 + i * 0.28;
    g.add(box(0.22, 0.12, 0.22, std({ color: c, roughness: 0.55 }), x, shelfY + 0.0725, wallZ + 0.135));
    g.add(box(0.1, 0.035, 0.002, std({ color: '#f2efe8', roughness: 0.9 }), x, shelfY + 0.085, wallZ + 0.247, false));
  });

  // Ceiling light fitting.
  const fit = box(1.3, 0.06, 0.2, std({ color: '#d9d6cf', roughness: 0.6 }), 0, 2.74, 0.1, false);
  g.add(fit);
  for (const z of [0.05, 0.15]) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.2, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff8ea').multiplyScalar(2) }));
    tube.rotation.z = Math.PI / 2;
    tube.position.set(0, 2.7, z);
    g.add(tube);
  }

  // Bench lamp clamped to the back edge, right side.
  const lampMat = std({ color: '#1f1f22', roughness: 0.45, metalness: 0.4 });
  const chrome = std({ color: '#d8dade', roughness: 0.18, metalness: 1 });
  const clampX = 0.95, clampZ = -b.depth / 2 - 0.02;
  g.add(box(0.06, 0.12, 0.05, lampMat, clampX, topY - 0.03, clampZ));
  const p0 = new THREE.Vector3(clampX, topY + 0.03, clampZ);
  const p1 = new THREE.Vector3(clampX - 0.05, topY + 0.5, clampZ + 0.12);
  const p2 = new THREE.Vector3(clampX - 0.35, topY + 0.62, clampZ + 0.45);
  g.add(rod(p0, p1, 0.008, chrome), rod(p1, p2, 0.008, chrome));
  g.add(rod(p0.clone().add(new THREE.Vector3(0.015, 0, 0)), p1.clone().add(new THREE.Vector3(0.015, 0, 0)), 0.003, chrome));
  for (const p of [p0, p1]) {
    const j = new THREE.Mesh(new THREE.SphereGeometry(0.016, 16, 12), lampMat);
    j.position.copy(p);
    g.add(j);
  }
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.13, 32, 1, true), std({ color: '#1f3b5c', roughness: 0.4, metalness: 0.3, side: THREE.DoubleSide }));
  shade.position.copy(p2);
  shade.castShadow = true;
  g.add(shade);
  const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe7c2').multiplyScalar(3) });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), bulbMat);
  g.add(bulb);

  const lamp = new THREE.SpotLight('#ffd9a8', LAMP_POWER, 0, 0.62, 0.55, 2);
  /** Swing the shade (on its ball joint) to shine on a point of the bench. */
  const aimLamp = (at: THREE.Vector3) => {
    shade.position.copy(p2);
    shade.lookAt(at);
    shade.rotateX(-Math.PI / 2);
    bulb.position.copy(p2).addScaledVector(new THREE.Vector3().subVectors(at, p2).normalize(), 0.03);
    lamp.position.copy(bulb.position);
    lamp.target.position.copy(at);
    lamp.target.updateMatrixWorld();
  };
  /** Switch the lamp on or off, at a fraction of its full brightness. */
  const setLamp = (on: boolean, power: number) => {
    lamp.visible = on;
    lamp.intensity = LAMP_POWER * power;
    bulbMat.color.set('#ffe7c2').multiplyScalar(on ? 1 + 2 * Math.min(power, 1.5) : 0.35);
  };
  aimLamp(new THREE.Vector3(0.2, topY, 0.15));
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.bias = -0.0002;
  lamp.shadow.normalBias = 0.01;
  lamp.shadow.camera.near = 0.05;
  g.add(lamp, lamp.target);

  // Daylight through the window.
  const sun = new THREE.DirectionalLight('#e8efff', 1.8);
  sun.position.set(-2.8, 2.6, 0.9);
  sun.target.position.set(0, topY, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -1.7; sc.right = 1.7; sc.top = 1.3; sc.bottom = -1.3; sc.near = 0.5; sc.far = 7;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.015;
  g.add(sun, sun.target);

  // Soft fill from the ceiling fitting and the room.
  const fill = new THREE.DirectionalLight('#fff4e2', 0.6);
  fill.position.set(0.2, 3, 1.2);
  g.add(fill);
  g.add(new THREE.HemisphereLight('#fff1dc', '#6b5a48', 0.45));

  return { group: g, sun, lamp, aimLamp, setLamp };
}

function addTools(g: THREE.Group, cy: number, z: number) {
  const steel = std({ color: '#c9ccd1', metalness: 1, roughness: 0.28 });
  // Combination wrenches, 8–19 mm.
  [0.13, 0.16, 0.19, 0.22, 0.25].forEach((len, i) => {
    const s = new THREE.Shape();
    const w = 0.009 + i * 0.0015;
    s.moveTo(-w / 2, -len / 2);
    s.lineTo(w / 2, -len / 2);
    s.lineTo(w / 2, len / 2);
    s.lineTo(-w / 2, len / 2);
    s.closePath();
    const ring = new THREE.Shape();
    ring.absarc(0, len / 2, w * 1.25, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, len / 2, w * 0.75, 0, Math.PI * 2, true);
    ring.holes.push(hole);
    const jaw = new THREE.Shape();
    jaw.absarc(0, -len / 2, w * 1.3, 0, Math.PI * 2, false);
    const opts = { depth: 0.004, bevelEnabled: true, bevelThickness: 0.001, bevelSize: 0.001, bevelSegments: 2, curveSegments: 24 };
    const grp = new THREE.Group();
    for (const sh of [s, ring, jaw]) {
      const m = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, opts), steel);
      m.castShadow = true;
      grp.add(m);
    }
    grp.position.set(-0.8 + i * 0.06, cy + 0.05, z);
    grp.rotation.z = 0.04 * (i - 2);
    g.add(grp);
  });
  // Screwdrivers.
  ['#c0281e', '#d9a520', '#c0281e', '#1d5aa6'].forEach((c, i) => {
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.012, 0.1, 6), std({ color: c, roughness: 0.35 }));
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.12 + i * 0.03, 12), steel);
    const x = -0.35 + i * 0.07;
    handle.position.set(x, cy + 0.2, z + 0.02);
    shaft.position.set(x, cy + 0.15 - (0.12 + i * 0.03) / 2, z + 0.02);
    handle.castShadow = shaft.castShadow = true;
    g.add(handle, shaft);
  });
  // Hammer.
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.022), std({ color: '#b98a55', roughness: 0.6 }));
  handle.position.set(0.15, cy - 0.02, z + 0.015);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.035), std({ color: '#3b3d40', metalness: 0.9, roughness: 0.4 }));
  head.position.set(0.15, cy + 0.14, z + 0.015);
  handle.castShadow = head.castShadow = true;
  g.add(handle, head);
  // Hacksaw frame.
  const saw = new THREE.Group();
  const frame = std({ color: '#2b5c96', metalness: 0.5, roughness: 0.4 });
  saw.add(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.32, 0, 0), 0.006, frame));
  saw.add(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.09, 0), 0.006, frame));
  saw.add(rod(new THREE.Vector3(0.32, 0, 0), new THREE.Vector3(0.32, -0.09, 0), 0.006, frame));
  saw.add(rod(new THREE.Vector3(0, -0.085, 0), new THREE.Vector3(0.32, -0.085, 0), 0.0015, steel));
  saw.position.set(0.35, cy + 0.2, z + 0.01);
  g.add(saw);
  // Coil of wire and a pair of calipers.
  const coil = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.01, 12, 40), std({ color: '#b5703f', metalness: 1, roughness: 0.35 }));
  coil.position.set(0.85, cy + 0.05, z + 0.012);
  coil.castShadow = true;
  g.add(coil);
  const cal = new THREE.Group();
  cal.add(new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.2, 0.003), steel));
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.012, 0.003), steel);
  jaw.position.set(0.025, 0.09, 0);
  cal.add(jaw);
  cal.position.set(0.66, cy - 0.05, z + 0.01);
  g.add(cal);
}

/** Measurement grid on the bench top: 10 mm / 100 mm, or ¼ in / 1 in. */
export function buildGrid(b: Bench, units: 'mm' | 'in'): THREE.Group {
  const g = new THREE.Group();
  const minor = units === 'mm' ? 0.01 : 0.0254 / 4;
  const majorEvery = units === 'mm' ? 10 : 4;
  const hx = b.length / 2, hz = b.depth / 2;
  const mk = (every: number, onlyMajor: boolean) => {
    const pts: number[] = [];
    const nx = Math.floor(hx / minor), nz = Math.floor(hz / minor);
    for (let i = -nx; i <= nx; i++) {
      const isMajor = i % every === 0;
      if (isMajor !== onlyMajor) continue;
      pts.push(i * minor, 0, -hz, i * minor, 0, hz);
    }
    for (let i = -nz; i <= nz; i++) {
      const isMajor = i % every === 0;
      if (isMajor !== onlyMajor) continue;
      pts.push(-hx, 0, i * minor, hx, 0, i * minor);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return geo;
  };
  const minorLines = new THREE.LineSegments(mk(majorEvery, false), new THREE.LineBasicMaterial({ color: '#2a1a0c', transparent: true, opacity: 0.06, depthWrite: false }));
  const majorLines = new THREE.LineSegments(mk(majorEvery, true), new THREE.LineBasicMaterial({ color: '#2a1a0c', transparent: true, opacity: 0.24, depthWrite: false }));
  g.add(minorLines, majorLines);
  g.position.y = b.topY + 0.0006;
  g.renderOrder = 2;
  return g;
}
