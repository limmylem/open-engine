// Meshes for the engine kit, drawn from the design. Each part is drawn in the engine frame
// (crank axis along Z through the origin; a single's cylinder up +Y), then wrapped so its
// origin is the kernel body's origin: the centre of mass for the crank, rod and piston, the
// centre of the collision shape for everything else. Poses from the kernel then copy straight
// across. A cylinder's own parts are drawn for an upright cylinder with its carburettor on
// the −X side, then mirrored, turned and shifted onto their cylinder, as the kernel does.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAYOUT, SLOT, cylOf, kindOf, type EngineInfo } from '../engine/kit';

type V3 = [number, number, number];

/** Fresh materials for one part (so each part can be highlighted on its own). */
function paints() {
  const std = (color: string, metalness: number, roughness: number) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, side: THREE.DoubleSide });
  return {
    casting: std('#b8bbbe', 0.85, 0.55),
    machined: std('#d9dcdf', 1, 0.25),
    steel: std('#9ea3a9', 1, 0.3),
    iron: std('#55585c', 0.9, 0.6),
    liner: std('#6d7177', 1, 0.35),
    black: std('#1f1f21', 0.3, 0.7),
    rubber: std('#151515', 0, 0.9),
    red: std('#b3261e', 0.2, 0.35),
    chrome: std('#e8eaed', 1, 0.12),
    ceramic: std('#f2efe8', 0, 0.35),
    brass: std('#c9a24a', 1, 0.3),
    white: std('#f3f1ea', 0, 0.5),
    copper: std('#b87333', 1, 0.35),
  };
}
type Paints = ReturnType<typeof paints>;

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, at?: V3, rot?: THREE.Euler): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  if (at) m.position.set(...at);
  if (rot) m.rotation.copy(rot);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const alongZ = new THREE.Euler(Math.PI / 2, 0, 0);
const alongX = new THREE.Euler(0, 0, Math.PI / 2);

function cyl(r: number, h: number, seg = 40): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, h, seg);
}

/** A tube along Y, centred. */
function tube(ro: number, ri: number, h: number, seg = 48): THREE.BufferGeometry {
  const sh = new THREE.Shape();
  sh.absarc(0, 0, ro, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, ri, 0, Math.PI * 2, true);
  sh.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: seg });
  g.translate(0, 0, -h / 2);
  g.rotateX(-Math.PI / 2);
  return g;
}

function box(x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(x, y, z);
}

/** A kernel primitive (shape code and parameters) along its own Y axis. */
function primitive(code: number, a: number, b: number, c: number): THREE.BufferGeometry {
  switch (code) {
    case 0: return cyl(a, b, 48);
    case 1: return tube(a, b, c);
    default: return box(a, b, c);
  }
}

// ---------- moving parts ----------

function fromPieces(info: EngineInfo, kind: number, mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const p = info.pieces.get(kind)!;
  for (const [code, a, b, c, axis, x, y, z] of p.list) {
    g.add(mesh(primitive(code, a, b, c), mat, [x, y, z], axis === 1 ? alongZ : undefined));
  }
  return g;
}

function crankshaft(info: EngineInfo, m: Paints): THREE.Group {
  const g = fromPieces(info, SLOT.crankshaft, m.steel);
  const r = info.stroke / 2;
  // Polished crank pins (one per cylinder; a V-twin's rods share one long pin), and a keyed
  // stub for the flywheel.
  for (const f of info.frames) {
    g.add(mesh(cyl(info.rp * 1.002, info.lp * 0.98), m.machined, [-r * Math.sin(f.pin), r * Math.cos(f.pin), f.z], alongZ));
  }
  g.add(mesh(box(0.003, 0.002, 0.012), m.iron, [0, info.rj, -info.halfLen + 0.008]));
  return g;
}

function rod(info: EngineInfo, m: Paints): THREE.Group {
  const g = fromPieces(info, SLOT.rod, m.steel);
  // Big-end cap bolts.
  for (const s of [-1, 1]) g.add(mesh(cyl(0.0028, info.rodW * 0.9, 12), m.machined, [s * (info.rp + 0.006), -0.006, 0], alongZ));
  return g;
}

function piston(info: EngineInfo, m: Paints): THREE.Group {
  const g = fromPieces(info, SLOT.piston, m.casting);
  const d = info.bore - 0.0001;
  // Three ring grooves with rings in them.
  for (let i = 0; i < 3; i++) {
    const y = info.ch - 0.004 - i * 0.0035;
    g.add(mesh(tube(d / 2 + 0.00005, d / 2 - 0.003, 0.0014, 64), i < 2 ? m.iron : m.steel, [0, y, 0]));
  }
  g.add(mesh(cyl(d / 2 * 0.999, 0.0006, 64), m.machined, [0, info.ch - 0.0003, 0]));
  return g;
}

function flywheel(info: EngineInfo, m: Paints): THREE.Group {
  // Local frame: the disc's axis is +Y, which faces the crankcase once fitted.
  const g = new THREE.Group();
  const R = info.flyR, H = info.flyH, s = R / 0.09;
  g.add(mesh(cyl(R - 0.008, H * 0.55, 96), m.iron, [0, 0.002, 0]));
  g.add(mesh(tube(R, R - 0.012, H, 96), m.iron));
  g.add(mesh(cyl(0.024, H + 0.008, 32), m.steel, [0, 0.002, 0]));
  g.add(mesh(cyl(0.008, H + 0.01, 6), m.machined, [0, 0.003, 0]));
  // Ring gear teeth for the starter.
  const teeth: THREE.BufferGeometry[] = [];
  const n = Math.round(84 * s);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const t = box(0.004, 0.012, 0.004);
    t.translate(0, 0, R + 0.0015);
    t.rotateY(a);
    t.translate(0, 0.004, 0);
    teeth.push(t);
  }
  g.add(mesh(mergeGeometries(teeth), m.steel));
  // Cooling fan blades on the back face.
  const blades: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 14; i++) {
    const b = box(0.003, 0.012, 0.046 * s);
    b.translate(0, -H / 2 - 0.006, 0.055 * s);
    b.rotateY((i / 14) * Math.PI * 2 + 0.2);
    blades.push(b);
  }
  g.add(mesh(mergeGeometries(blades), m.iron));
  // Lightening holes and a white TDC mark so the turning shows.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.6;
    g.add(mesh(cyl(0.011 * s, H * 0.56, 24), m.black, [Math.cos(a) * 0.052 * s, 0.002, Math.sin(a) * 0.052 * s]));
  }
  g.add(mesh(box(0.004, 0.002, 0.018), m.white, [0, H / 2 + 0.0005, R - 0.016]));
  return g;
}

// ---------- the crankcase ----------

interface CaseDims {
  /** Main bearing housing radius, feet half-width, deck half-width. */
  R: number;
  w: number;
  dw: number;
  /** Length along the crank axis. */
  L: number;
}

function caseDims(info: EngineInfo): CaseDims {
  const dw = info.bore / 2 + 0.012;
  const R = Math.max(info.sweep + 0.017, dw + 0.006);
  return { R, w: Math.max(info.caseBox[0] / 2, R + 0.007), dw, L: info.caseBox[2] };
}

function crankcaseOutline(notch: boolean, info: EngineInfo, d: CaseDims): THREE.Shape {
  const { base, deck, rj, sweep, bore } = info;
  const { R, w, dw } = d;
  const ped = -Math.min(0.97 * sweep, R - 0.004), cav = R - 0.008, ch = bore / 2 + 0.0015;
  const yd = Math.min(Math.sqrt(R * R - dw * dw), deck - 0.001);
  const xc = Math.sqrt(R * R - ped * ped);
  const s = new THREE.Shape();
  s.moveTo(-w, base);
  s.lineTo(w, base);
  s.lineTo(w, ped);
  s.lineTo(xc, ped);
  s.absarc(0, 0, R, Math.atan2(ped, xc), Math.atan2(yd, dw), false);
  s.lineTo(dw, deck);
  if (notch) {
    const yc = Math.min(Math.sqrt(cav * cav - ch * ch), deck - 0.001);
    s.lineTo(ch, deck);
    s.lineTo(ch, yc);
    s.absarc(0, 0, cav, Math.atan2(yc, ch), Math.atan2(yc, -ch), true);
    s.lineTo(-ch, deck);
  }
  s.lineTo(-dw, deck);
  s.lineTo(-dw, yd);
  s.absarc(0, 0, R, Math.atan2(yd, -dw), Math.atan2(ped, -xc) + Math.PI * 2, false);
  s.lineTo(-w, ped);
  s.closePath();
  if (!notch) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, rj + 0.0015, 0, Math.PI * 2, true);
    s.holes.push(hole);
  }
  return s;
}

function extrudeZ(shape: THREE.Shape, z0: number, z1: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false, curveSegments: 40 });
  g.translate(0, 0, z0);
  return g;
}

/** A cylinder's frame: what turns a part drawn for an upright cylinder onto cylinder `c`. */
function onCylinder(info: EngineInfo, c: number, inner: THREE.Object3D): THREE.Group {
  const f = info.frames[c];
  const g = new THREE.Group();
  g.position.set(0, 0, f.z);
  g.rotation.z = f.angle;
  g.scale.set(f.side, 1, 1);
  g.add(inner);
  return g;
}

function crankcase(info: EngineInfo, m: Paints): THREE.Group {
  const g = new THREE.Group();
  const d = caseDims(info);
  const { base, deck, rj, bore } = info;
  const { R, w, L } = d;
  const lay = info.design.layout;
  const upright = lay === LAYOUT.single || lay === LAYOUT.inline360 || lay === LAYOUT.inline180;
  const zi = L / 2 - 0.006;
  if (upright) {
    // One casting, its cylinder opening running the length of the case.
    g.add(mesh(extrudeZ(crankcaseOutline(true, info, d), -zi, zi), m.casting));
    g.add(mesh(extrudeZ(crankcaseOutline(false, info, d), zi, L / 2), m.casting));
    g.add(mesh(extrudeZ(crankcaseOutline(false, info, d), -L / 2, -zi), m.casting));
  } else {
    // A drum round the crank, with a deck for each cylinder standing out along its bore.
    const ring = new THREE.Shape();
    ring.absarc(0, 0, R, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, R - 0.008, 0, Math.PI * 2, true);
    ring.holes.push(hole);
    g.add(mesh(extrudeZ(ring, -zi, zi), m.casting));
    for (const z of [zi, -L / 2]) {
      const plate = new THREE.Shape();
      plate.absarc(0, 0, R, 0, Math.PI * 2, false);
      const h = new THREE.Path();
      h.absarc(0, 0, rj + 0.0015, 0, Math.PI * 2, true);
      plate.holes.push(h);
      g.add(mesh(extrudeZ(plate, z, z + 0.006), m.casting));
    }
    // The lower case down to the feet.
    const low = new THREE.Shape();
    low.moveTo(-w, base);
    low.lineTo(w, base);
    low.lineTo(w, -0.4 * R);
    low.lineTo(-w, -0.4 * R);
    low.closePath();
    g.add(mesh(extrudeZ(low, -L / 2, L / 2), m.casting));
    for (const f of info.frames) {
      const t = new THREE.Group();
      const sq = bore / 2 + 0.012;
      const y0 = Math.sqrt(Math.max(R * R - sq * sq, 0)) - 0.004;
      // Four walls round the bore, from the drum out to the deck.
      const h = deck - y0, yc = (deck + y0) / 2, wall = 0.007;
      t.add(mesh(box(wall, h, 2 * sq), m.casting, [sq - wall / 2, yc, 0]));
      t.add(mesh(box(wall, h, 2 * sq), m.casting, [-sq + wall / 2, yc, 0]));
      t.add(mesh(box(2 * sq, h, wall), m.casting, [0, yc, sq - wall / 2]));
      t.add(mesh(box(2 * sq, h, wall), m.casting, [0, yc, -sq + wall / 2]));
      const tg = new THREE.Group();
      tg.position.set(0, 0, f.z);
      tg.rotation.z = f.angle;
      tg.add(t);
      g.add(tg);
    }
  }
  for (const s of [-1, 1]) {
    g.add(mesh(tube(0.024, rj + 0.0015, 0.006), m.casting, [0, 0, s * (L / 2 + 0.003)], alongZ));
    // Side-cover bolts.
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      g.add(mesh(cyl(0.0035, 0.004, 6), m.machined, [Math.cos(a) * (R - 0.011), Math.sin(a) * (R - 0.011) - 0.004, s * (L / 2 + 0.002)], alongZ));
    }
  }
  // Mounting feet and their bolts into the bench.
  g.add(mesh(box(2 * w + 0.04, 0.008, L), m.casting, [0, base + 0.004, 0]));
  for (const x of [-(w + 0.01), w + 0.01]) for (const z of [-(L / 2 - 0.012), L / 2 - 0.012]) g.add(mesh(cyl(0.0055, 0.006, 6), m.machined, [x, base + 0.011, z]));
  // Oil filler plug.
  g.add(mesh(cyl(0.009, 0.01, 6), m.black, [-0.78 * R, Math.max(-1.2 * R, base + 0.015), L / 2 + 0.005], alongZ));
  // Deck studs for each cylinder.
  for (let c = 0; c < info.cylinders; c++) {
    const studs = new THREE.Group();
    for (const x of [-1, 1]) for (const z of [-1, 1]) studs.add(mesh(cyl(0.003, 0.012, 10), m.machined, [x * (bore / 2 + 0.007), deck + 0.004, z * (bore / 2 + 0.002)]));
    g.add(onCylinder(info, c, studs));
  }
  return g;
}

// ---------- a cylinder's own parts (drawn upright, carburettor to −X) ----------

function cylinderBarrel(info: EngineInfo, m: Paints): THREE.Group {
  const g = new THREE.Group();
  const rb = info.bore / 2, r0 = rb + 0.007, rf = rb + 0.018;
  const { deck, head } = info;
  const pts: THREE.Vector2[] = [new THREE.Vector2(rb, deck), new THREE.Vector2(rb, head), new THREE.Vector2(r0 + 0.004, head), new THREE.Vector2(r0 + 0.004, head - 0.004)];
  for (let y = head - 0.008; y > deck + 0.012; y -= 0.0075) {
    pts.push(new THREE.Vector2(r0, y + 0.00125), new THREE.Vector2(rf, y + 0.00125), new THREE.Vector2(rf, y - 0.00125), new THREE.Vector2(r0, y - 0.00125));
  }
  pts.push(new THREE.Vector2(r0, deck + 0.005), new THREE.Vector2(r0 + 0.008, deck + 0.005), new THREE.Vector2(r0 + 0.008, deck), new THREE.Vector2(rb, deck));
  g.add(mesh(new THREE.LatheGeometry(pts, 72), m.casting));
  const liner = new THREE.CylinderGeometry(rb + 0.0002, rb + 0.0002, head - deck, 72, 1, true);
  g.add(mesh(liner, m.liner, [0, (deck + head) / 2, 0]));
  return g;
}

function headPart(info: EngineInfo, m: Paints): THREE.Group {
  const g = new THREE.Group();
  const h = info.head, k = info.k;
  // The casting, drawn for the bench single's 68 mm bore and scaled to this one.
  const cast = new THREE.Group();
  cast.position.set(0, h, 0);
  cast.scale.setScalar(k);
  cast.add(mesh(new RoundedBoxGeometry(0.11, 0.026, 0.1, 2, 0.004), m.casting, [0, 0.013, 0]));
  for (const x of [-0.048, -0.036, 0.036, 0.048]) cast.add(mesh(box(0.0025, 0.016, 0.096), m.casting, [x, 0.034, 0]));
  // Rocker cover behind the plug.
  cast.add(mesh(new RoundedBoxGeometry(0.05, 0.016, 0.05, 2, 0.004), m.casting, [0, 0.034, -0.022]));
  for (const x of [-0.018, 0.018]) cast.add(mesh(cyl(0.003, 0.004, 6), m.machined, [x, 0.043, -0.022]));
  // Intake and exhaust port flanges.
  cast.add(mesh(box(0.006, 0.026, 0.03), m.casting, [-0.058, 0.006, 0]));
  cast.add(mesh(box(0.006, 0.026, 0.03), m.casting, [0.058, 0.006, 0]));
  // Head bolts.
  for (const x of [-0.041, 0.041]) for (const z of [-0.036, 0.036]) cast.add(mesh(cyl(0.0045, 0.005, 6), m.machined, [x, 0.0285, z]));
  g.add(cast);
  // Valves, which follow the cam (see Bench3D's engine animation).
  const din = 0.4 * info.bore, dex = 0.35 * info.bore;
  for (const [name, x, d] of [['valve-in', -0.0145 * k, din], ['valve-ex', 0.0145 * k, dex]] as [string, number, number][]) {
    const v = new THREE.Group();
    v.name = name;
    v.add(mesh(cyl(d / 2, 0.0016, 32), m.steel, [0, 0.0008, 0]));
    v.add(mesh(cyl(0.0028, 0.04 * k, 12), m.steel, [0, 0.0016 + 0.02 * k, 0]));
    v.position.set(x, h, 0);
    g.add(v);
  }
  return g;
}

function sparkPlug(info: EngineInfo, m: Paints): THREE.Group {
  const g = new THREE.Group();
  const y0 = info.head + info.headH, z = 0.026 * info.k;
  g.add(mesh(cyl(0.007, 0.02, 16), m.steel, [0, y0 - 0.01, z]));
  g.add(mesh(cyl(0.0105, 0.01, 6), m.machined, [0, y0 + 0.005, z]));
  const rib: THREE.Vector2[] = [new THREE.Vector2(0, y0 + 0.01), new THREE.Vector2(0.0065, y0 + 0.01)];
  for (let i = 0; i < 5; i++) {
    const y = y0 + 0.012 + i * 0.0045;
    rib.push(new THREE.Vector2(0.0065, y), new THREE.Vector2(0.0058, y + 0.0022));
  }
  rib.push(new THREE.Vector2(0.005, y0 + 0.034), new THREE.Vector2(0, y0 + 0.034));
  g.add(mesh(new THREE.LatheGeometry(rib, 24), m.ceramic, [0, 0, z]));
  g.add(mesh(cyl(0.003, 0.007, 12), m.steel, [0, y0 + 0.037, z]));
  return g;
}

/** Where the intake port's face is on an upright cylinder (the exhaust's is mirrored). */
const portX = (info: EngineInfo) => 0.055 * info.k;

function carburettor(info: EngineInfo, m: Paints): THREE.Group {
  // Drawn from the port face outward (−X), for the bench single, and scaled by the air it breathes.
  const g = new THREE.Group();
  g.position.set(-portX(info), info.head + 0.004, 0);
  g.scale.setScalar(info.kc);
  g.add(mesh(cyl(0.012, 0.012, 24), m.casting, [-0.012, 0, 0], alongX));
  g.add(mesh(new RoundedBoxGeometry(0.03, 0.034, 0.038, 2, 0.003), m.casting, [-0.033, 0, 0]));
  g.add(mesh(cyl(0.019, 0.02, 32), m.casting, [-0.033, -0.027, 0]));
  g.add(mesh(cyl(0.004, 0.006, 6), m.brass, [-0.033, -0.04, 0]));
  const lever = new THREE.Group();
  lever.name = 'throttle';
  lever.position.set(-0.033, 0.018, 0.019);
  lever.add(mesh(box(0.004, 0.022, 0.003), m.machined, [0, 0.009, 0]));
  g.add(lever);
  const choke = new THREE.Group();
  choke.name = 'choke';
  choke.position.set(-0.045, 0.012, -0.019);
  choke.add(mesh(box(0.016, 0.003, 0.003), m.red, [0.006, 0, 0]));
  g.add(choke);
  // Air filter.
  g.add(mesh(cyl(0.028, 0.03, 40), m.black, [-0.062, 0, 0], alongX));
  g.add(mesh(cyl(0.029, 0.003, 40), m.steel, [-0.076, 0, 0], alongX));
  g.add(mesh(cyl(0.029, 0.003, 40), m.steel, [-0.048, 0, 0], alongX));
  const outer = new THREE.Group();
  outer.add(g);
  return outer;
}

function exhaust(info: EngineInfo, m: Paints): THREE.Group {
  const g = new THREE.Group();
  const x0 = portX(info);
  const y = info.head - 0.004;
  g.add(mesh(cyl(0.011, 0.02, 24), m.steel, [x0 + 0.013, info.head + 0.004 * info.k, 0], alongX));
  g.add(mesh(cyl(0.03, 0.074, 40), m.black, [x0 + 0.057, y, 0], alongX));
  g.add(mesh(cyl(0.031, 0.004, 40), m.iron, [x0 + 0.02, y, 0], alongX));
  g.add(mesh(cyl(0.031, 0.004, 40), m.iron, [x0 + 0.094, y, 0], alongX));
  g.add(mesh(cyl(0.008, 0.012, 20), m.steel, [x0 + 0.1, y - 0.01, 0], alongX));
  return g;
}

// ---------- the tank and starter ----------

/** The first carburettor's float bowl, in the engine frame. */
function floatBowl(info: EngineInfo): THREE.Vector3 {
  const f = info.frames[0];
  const local = new THREE.Vector3(-(portX(info) + 0.033 * info.kc) * f.side, info.head + 0.004 - 0.03 * info.kc, 0.019 * info.kc);
  return local.applyAxisAngle(new THREE.Vector3(0, 0, 1), f.angle).add(new THREE.Vector3(0, 0, f.z));
}

function fuelTank(info: EngineInfo, m: Paints): THREE.Group {
  const g = new THREE.Group();
  const [xc, yc, zc] = info.slots[SLOT.tank].at;
  g.add(mesh(new RoundedBoxGeometry(0.13, 0.065, 0.11, 4, 0.014), m.red, [xc, yc, zc]));
  g.add(mesh(cyl(0.017, 0.012, 32), m.chrome, [xc + 0.03, yc + 0.036, zc + 0.02]));
  // Brackets down to what it stands on, and the fuel line to the float bowl.
  const lay = info.design.layout;
  const bottom = yc - 0.0325;
  const seat = lay === LAYOUT.flat ? info.caseBox[1] : lay === LAYOUT.vee ? bottom - 0.03 : info.head + info.headH;
  if (bottom - seat > 0.003) {
    for (const z of [-0.035, 0.03]) g.add(mesh(box(0.005, bottom - seat, 0.01), m.black, [xc + 0.04, (bottom + seat) / 2, zc + z + 0.005]));
  }
  const bowl = floatBowl(info);
  const from = new THREE.Vector3(xc - 0.035, bottom, zc + 0.04);
  const mid = from.clone().lerp(bowl, 0.5).add(new THREE.Vector3(-0.02, 0.01, 0.012));
  g.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([from, mid, bowl]), 24, 0.0028, 8, false), m.rubber));
  // A sight strip whose dark part shows the fuel level (scaled by Bench3D).
  g.add(mesh(box(0.06, 0.04, 0.001), m.white, [xc, yc, zc + 0.0555]));
  const level = new THREE.Group();
  level.name = 'fuel-level';
  level.position.set(xc, yc - 0.02, zc + 0.0562);
  level.add(mesh(box(0.06, 0.04, 0.001), m.copper, [0, 0.02, 0]));
  g.add(level);
  return g;
}

function starter(info: EngineInfo, m: Paints): THREE.Group {
  const g = new THREE.Group();
  const [x, y, zc] = info.slots[SLOT.starter].at;
  const front = zc - 0.0225;
  g.add(mesh(cyl(0.024, 0.04, 40), m.black, [x, y, zc], alongZ));
  g.add(mesh(cyl(0.0245, 0.004, 40), m.steel, [x, y, zc + 0.022], alongZ));
  g.add(mesh(cyl(0.0245, 0.004, 40), m.steel, [x, y, zc - 0.022], alongZ));
  // The solenoid on top, with its terminal.
  g.add(mesh(cyl(0.012, 0.03, 24), m.black, [x, y + 0.028, zc + 0.0005], alongZ));
  g.add(mesh(cyl(0.004, 0.006, 10), m.copper, [x, y + 0.042, zc + 0.0105]));
  // Pinion shaft and pinion on the flywheel's ring gear.
  const pz = info.flyZ + 0.004;
  g.add(mesh(cyl(0.005, front - pz, 16), m.steel, [x, y, (pz + front) / 2], alongZ));
  const d = Math.hypot(x, y) - info.flyR - 0.0015;
  g.add(mesh(cyl(d, 0.012, 14), m.steel, [x, y, pz], alongZ));
  return g;
}

/** A part's mesh in its kernel body frame. */
export function enginePartMesh(code: number, info: EngineInfo): THREE.Group {
  const m = paints();
  const s = info.slots[code];
  const kind = kindOf(code), c = cylOf(code);
  let inner: THREE.Group;
  switch (kind) {
    case SLOT.crankshaft: inner = crankshaft(info, m); break;
    case SLOT.rod: inner = rod(info, m); break;
    case SLOT.piston: inner = piston(info, m); break;
    case SLOT.flywheel: inner = flywheel(info, m); break;
    case SLOT.crankcase: inner = crankcase(info, m); break;
    case SLOT.cylinder: inner = onCylinder(info, c, cylinderBarrel(info, m)); break;
    case SLOT.head: inner = onCylinder(info, c, headPart(info, m)); break;
    case SLOT.plug: inner = onCylinder(info, c, sparkPlug(info, m)); break;
    case SLOT.carb: inner = onCylinder(info, c, carburettor(info, m)); break;
    case SLOT.exhaust: inner = onCylinder(info, c, exhaust(info, m)); break;
    case SLOT.tank: inner = fuelTank(info, m); break;
    default: inner = starter(info, m); break;
  }
  // `inner` keeps its own transform (a cylinder's parts are turned onto their bore); the
  // offset to the body's frame goes on a group of its own round it.
  const frame = new THREE.Group();
  frame.add(inner);
  const outer = new THREE.Group();
  outer.add(frame);
  if (kind === SLOT.crankshaft || kind === SLOT.rod || kind === SLOT.piston) {
    const com = info.pieces.get(kind)!.com;
    frame.position.set(-com[0], -com[1], -com[2]);
  } else if (kind !== SLOT.flywheel) {
    // Drawn in the engine frame: undo where the collision shape sits in it.
    const q = new THREE.Quaternion(...s.rot).invert();
    frame.quaternion.copy(q);
    frame.position.set(-s.at[0], -s.at[1], -s.at[2]).applyQuaternion(q);
  }
  outer.userData.slot = code;
  return outer;
}

/** The castings a cutaway slices open. */
export const CUTAWAY_KINDS: number[] = [SLOT.crankcase, SLOT.cylinder, SLOT.head];

/** Where (along the crank axis, from the engine's centre) a casting is cut open: down the
 *  middle of its own cylinder, or for the crankcase, of the front cylinder. */
export function cutZ(code: number, info: EngineInfo): number {
  return kindOf(code) === SLOT.crankcase ? Math.max(...info.frames.map((f) => f.z)) : info.frames[cylOf(code)].z;
}

/** A painted mark on the bench where the crankcase bolts down. */
export function standMark(info: EngineInfo, topY: number): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: '#d9a400', roughness: 0.8, metalness: 0 });
  const [cx, , cz] = info.center;
  const { w: fw, L } = caseDims(info);
  const w = 2 * fw + 0.07, d = L + 0.036, t = 0.006;
  for (const [x, z, sx, sz] of [[0, -d / 2, w, t], [0, d / 2, w, t], [-w / 2, 0, t, d], [w / 2, 0, t, d]] as const) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.0006, sz), mat);
    m.position.set(cx + x, topY + 0.0003, cz + z);
    m.receiveShadow = true;
    g.add(m);
  }
  const holeMat = new THREE.MeshStandardMaterial({ color: '#2b2520', roughness: 1 });
  for (const x of [-(fw + 0.01), fw + 0.01]) for (const z of [-(L / 2 - 0.012), L / 2 - 0.012]) {
    const h = new THREE.Mesh(new THREE.CircleGeometry(0.004, 16), holeMat);
    h.rotation.x = -Math.PI / 2;
    h.position.set(cx + x, topY + 0.0004, cz + z);
    g.add(h);
  }
  return g;
}
