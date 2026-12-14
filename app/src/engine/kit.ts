// The engine kit: the design the engine stand builds, what each part is, the geometry the
// kernel built it from, and the live readings. A part's code is its kind plus 12 × its
// cylinder (so a single's parts are 0–11, and a twin's second cylinder's are 12 + kind).
import type { KernelClient } from '../kernel/client';

/** Part kinds, in build order. */
export const SLOT = {
  crankcase: 0,
  crankshaft: 1,
  flywheel: 2,
  rod: 3,
  cylinder: 4,
  piston: 5,
  head: 6,
  plug: 7,
  carb: 8,
  exhaust: 9,
  tank: 10,
  starter: 11,
} as const;
export const KINDS = 12;
export const CODES = 24;
export const partCode = (kind: number, cyl = 0) => kind + KINDS * cyl;
export const kindOf = (code: number) => code % KINDS;
export const cylOf = (code: number) => Math.floor(code / KINDS);
/** Kinds every cylinder has its own of. */
export const PER_CYLINDER: number[] = [SLOT.rod, SLOT.cylinder, SLOT.piston, SLOT.head, SLOT.plug, SLOT.carb, SLOT.exhaust];
/** Kinds that move once fitted. */
export const MOVING: number[] = [SLOT.crankshaft, SLOT.flywheel, SLOT.rod, SLOT.piston];

// ---------- the design ----------

export const LAYOUT = { single: 0, inline360: 1, inline180: 2, vee: 3, flat: 4 } as const;

export interface Design {
  layout: number;
  /** Included angle of a V-twin, degrees. */
  vee: number;
  bore: number;
  stroke: number;
  /** Connecting rod, centre to centre. */
  rod: number;
  cr: number;
  /** Valve events, degrees: intake opens before TDC, closes after BDC; exhaust opens before BDC, closes after TDC. */
  ivo: number;
  ivc: number;
  evo: number;
  evc: number;
  /** Flywheel diameter. */
  flywheel: number;
}

export const STOCK: Design = { layout: 0, vee: 90, bore: 0.068, stroke: 0.054, rod: 0.084, cr: 8.5, ivo: 10, ivc: 40, evo: 40, evc: 10, flywheel: 0.18 };

export const LAYOUTS: { id: number; name: string; blurb: string }[] = [
  { id: 0, name: 'Single cylinder', blurb: 'One cylinder: simple and light, but it shakes, and fires once every two turns.' },
  { id: 1, name: 'Inline twin, 360° crank', blurb: 'Two cylinders side by side, pistons rising together, firing one turn apart: even firing, but it shakes like a big single.' },
  { id: 2, name: 'Inline twin, 180° crank', blurb: 'Pistons opposite each other: their shaking mostly cancels, but they fire 180° then 540° apart.' },
  { id: 3, name: 'V-twin', blurb: 'Two cylinders in a V sharing one crank pin. The V’s angle sets the firing gaps: at 90°, 270° then 450°.' },
  { id: 4, name: 'Flat twin (boxer)', blurb: 'Cylinders opposite each other, pistons moving apart and together: smooth, and it fires every turn.' },
];

export const isStock = (d: Design) =>
  d.layout === STOCK.layout && (['bore', 'stroke', 'rod', 'cr', 'ivo', 'ivc', 'evo', 'evc', 'flywheel'] as const).every((k) => Math.abs(d[k] - STOCK[k]) < 1e-9);

/** Why the kernel refuses a design (wasm `fo_asm_design`'s codes). */
export const DESIGN_PROBLEM: Record<number, string> = {
  1: 'Bore must be 40–110 mm.',
  2: 'Stroke must be 30–100 mm.',
  3: 'The rod must be 2.8–6 times the crank throw (half the stroke), and 50–250 mm long.',
  4: 'Compression ratio must be 5 : 1 to 14 : 1.',
  5: 'Valve events must be between −20° and 90°.',
  6: 'Flywheel diameter must be 100–260 mm.',
  7: 'A V-twin’s angle must be 40–120°.',
  8: 'Unknown layout.',
};

export function applyDesign(k: KernelClient, d: Design): Promise<number> {
  return k.call('fo_asm_design', d.layout, d.vee, d.bore, d.stroke, d.rod, d.cr, d.ivo, d.ivc, d.evo, d.evc, d.flywheel) as Promise<number>;
}

// ---------- the parts ----------

export interface KitPart {
  kind: number;
  name: string;
  /** What it is made of, for the friction and bounce of its loose copy. */
  material: string;
  blurb(i: EngineInfo): string;
  /** What the part does once fitted, in one sentence. */
  role(i: EngineInfo): string;
  /** Where the stock single's loose copy lies on the bench (x, z); other kits are packed in rows. */
  tray: [number, number];
  lying: 'up' | 'flat' | 'side';
}

const mm = (m: number) => (m * 1000).toFixed(0);

export const KIT: KitPart[] = [
  { kind: 0, name: 'Crankcase', material: 'alu-6061', blurb: () => 'Cast aluminium, with the main bearings', role: () => 'Bolts to the bench and holds the crankshaft in its main bearings.', tray: [-0.3, 0.08], lying: 'up' },
  {
    kind: 1, name: 'Crankshaft', material: 'steel-1045',
    blurb: (i) => `Forged steel, ${mm(i.stroke / 2)} mm throw${i.cylinders > 1 ? (i.design.layout === LAYOUT.vee ? ', one pin for both rods' : ', two throws') : ''}, counterweighted`,
    role: (i) => `Turns the piston${i.cylinders > 1 ? 's’' : '’s'} up-and-down push into rotation. Its throw sets the ${mm(i.stroke)} mm stroke.`,
    tray: [-0.1, 0.08], lying: 'up',
  },
  { kind: 2, name: 'Flywheel', material: 'cast-iron', blurb: (i) => `Cast iron, Ø${mm(2 * i.flyR)} mm, with a ring gear`, role: () => 'Stores energy to carry the engine between power strokes.', tray: [0.3, 0.1], lying: 'up' },
  { kind: 3, name: 'Connecting rod', material: 'steel-1045', blurb: (i) => `Steel, ${mm(i.rod)} mm between centres`, role: () => 'Links the piston’s wrist pin to the crank pin.', tray: [0.09, 0.06], lying: 'flat' },
  { kind: 4, name: 'Cylinder', material: 'alu-6061', blurb: (i) => `Finned aluminium barrel, ${mm(i.bore)} mm bore`, role: () => 'The bore the piston slides in. Its fins shed heat to the air.', tray: [-0.31, 0.27], lying: 'up' },
  { kind: 5, name: 'Piston', material: 'alu-6061', blurb: (i) => `Aluminium, Ø${mm(i.bore)} mm, with rings and wrist pin`, role: () => 'Seals the bore. Gas pressure on its crown drives the engine.', tray: [-0.15, 0.27], lying: 'up' },
  { kind: 6, name: 'Cylinder head', material: 'alu-6061', blurb: () => 'Combustion chamber, two valves, cam drive', role: (i) => `Closes the cylinder (${i.cr.toFixed(1)} : 1 compression) and opens the valves in time with the crank.`, tray: [0.02, 0.27], lying: 'up' },
  { kind: 7, name: 'Spark plug', material: 'steel-1045', blurb: () => '14 mm thread', role: () => 'Lights the compressed mixture near the top of the compression stroke.', tray: [0.16, 0.25], lying: 'side' },
  { kind: 8, name: 'Carburettor', material: 'alu-6061', blurb: (i) => `Float bowl, Ø${mm(0.015 * i.kc)} mm throttle, choke, air filter`, role: () => 'Meters petrol into the air the engine breathes. The throttle sets how much.', tray: [-0.27, 0.44], lying: 'up' },
  { kind: 9, name: 'Exhaust & muffler', material: 'steel-1045', blurb: () => 'Steel header and silencer', role: () => 'Carries the burned gas away, with a little back pressure.', tray: [-0.06, 0.44], lying: 'side' },
  { kind: 10, name: 'Fuel tank', material: 'steel-1045', blurb: () => '2 kg of petrol (about 2.7 litres)', role: (i) => `Feeds petrol to the carburettor${i.cylinders > 1 ? 's' : ''} by gravity.`, tray: [0.15, 0.45], lying: 'up' },
  {
    kind: 11, name: 'Starter motor', material: 'steel-1045',
    blurb: (i) => `Electric, ${(40 * i.cylinders * i.k * i.k).toFixed(0)} N·m at the crank, to 400 rpm`,
    role: () => 'Spins the engine over through the flywheel’s ring gear until it fires.', tray: [0.34, 0.29], lying: 'side',
  },
];

/** A part's name, with its cylinder's number on a twin. */
export function partName(code: number, i: EngineInfo | null = info): string {
  const k = KIT[kindOf(code)];
  return i && i.cylinders > 1 && PER_CYLINDER.includes(k.kind) ? `${k.name} ${cylOf(code) + 1}` : k.name;
}

export interface SlotGeo {
  code: number;
  kind: number;
  cyl: number;
  /** Kernel shape code and parameters of its collision shape (or its exact shape, for crank, rod and piston). */
  shape: number;
  params: [number, number, number];
  mass: number;
  density: number;
  moves: boolean;
  /** Centre and orientation of its shape in the engine frame when fitted. */
  at: [number, number, number];
  rot: [number, number, number, number];
  needs: number[];
}

export interface CylFrame {
  /** Bore axis: upright turned by this about +Z, radians. */
  angle: number;
  /** Offset along the crank axis. */
  z: number;
  /** Its crank pin's angle from the first pin, radians. */
  pin: number;
  /** +1: carburettor on the cylinder's own −X side; −1 mirrored. */
  side: number;
  /** Crank angle at which it fires, degrees (0–720). */
  fire: number;
}

export interface EngineInfo {
  center: [number, number, number];
  design: Design;
  cylinders: number;
  bore: number;
  stroke: number;
  rod: number;
  rj: number;
  lp: number;
  ch: number;
  squish: number;
  deck: number;
  head: number;
  base: number;
  flyR: number;
  flyH: number;
  flyZ: number;
  halfLen: number;
  rp: number;
  rodW: number;
  rs: number;
  /** Compression ratio as built. */
  cr: number;
  tankKg: number;
  /** All cylinders. */
  displacement: number;
  /** Scale of a cylinder's parts against the bench single (bore ratio), and of its carburettor. */
  k: number;
  kc: number;
  headH: number;
  sweep: number;
  /** The crankcase's width, top above the crank axis, and length. */
  caseBox: [number, number, number];
  revLimit: number;
  webT: number;
  pitch: number;
  /** Speeds the governor holds at the bottom and top of the lever's travel, rpm. */
  govLo: number;
  govHi: number;
  frames: CylFrame[];
  /** This kit's part codes, in build order. */
  codes: number[];
  /** Part geometry by code (only this kit's codes are filled). */
  slots: SlotGeo[];
  /** Primitives of the crank, rod and piston by kind: [code, a, b, c, axis, x, y, z] in the design frame, and the centre of mass. */
  pieces: Map<number, { com: [number, number, number]; list: number[][] }>;
}

let info: EngineInfo | null = null;
export const engineInfo = () => info;

const INFO_HEADER = 48, INFO_FRAME = 6, INFO_PART = 20;

export async function loadEngineInfo(k: KernelClient): Promise<EngineInfo> {
  const v = await k.list('fo_asm_info');
  const n = v[0], ncyl = v[6];
  const frames: CylFrame[] = [];
  for (let c = 0; c < ncyl; c++) {
    const o = INFO_HEADER + c * INFO_FRAME;
    frames.push({ angle: v[o], z: v[o + 1], pin: v[o + 2], side: v[o + 3], fire: v[o + 4] });
  }
  const slots: SlotGeo[] = [];
  const codes: number[] = [];
  for (let i = 0; i < n; i++) {
    const o = INFO_HEADER + ncyl * INFO_FRAME + i * INFO_PART;
    const mask = v[o + 17];
    const code = v[o];
    codes.push(code);
    slots[code] = {
      code,
      kind: v[o + 1],
      cyl: v[o + 2],
      shape: v[o + 3],
      params: [v[o + 4], v[o + 5], v[o + 6]],
      mass: v[o + 7],
      density: v[o + 8],
      moves: v[o + 9] !== 0,
      at: [v[o + 10], v[o + 11], v[o + 12]],
      rot: [v[o + 13], v[o + 14], v[o + 15], v[o + 16]],
      needs: Array.from({ length: CODES }, (_, j) => j).filter((j) => (mask >> j) & 1),
    };
  }
  const pieces = new Map<number, { com: [number, number, number]; list: number[][] }>();
  for (const kind of [SLOT.crankshaft, SLOT.rod, SLOT.piston]) {
    const p = await k.list('fo_asm_pieces', kind);
    const list: number[][] = [];
    for (let i = 0; i < p[0]; i++) list.push(p.slice(4 + i * 8, 12 + i * 8));
    pieces.set(kind, { com: [p[1], p[2], p[3]], list });
  }
  info = {
    center: [v[1], v[2], v[3]],
    design: { layout: v[4], vee: v[4] === LAYOUT.vee ? v[5] : 90, bore: v[7], stroke: v[8], rod: v[9], cr: v[34], ivo: v[35], ivc: v[36], evo: v[37], evc: v[38], flywheel: v[39] },
    cylinders: ncyl,
    bore: v[7], stroke: v[8], rod: v[9], rj: v[10], lp: v[11], ch: v[12], squish: v[13],
    deck: v[14], head: v[15], base: v[16], flyR: v[17], flyH: v[18], flyZ: v[19], halfLen: v[20],
    rp: v[21], rodW: v[22], rs: v[23], cr: v[24], tankKg: v[25], displacement: v[26],
    k: v[27], kc: v[28], headH: v[29], sweep: v[30], caseBox: [v[31], v[32], v[33]],
    revLimit: v[40], webT: v[41], pitch: v[42], govLo: v[43], govHi: v[44],
    frames, codes, slots, pieces,
  };
  return info;
}

// ---------- live readings ----------

/** Live engine readings, decoded from the kernel's state vector (wasm `fo_asm_state`). */
export interface EngineState {
  cylinders: number;
  /** By part code. */
  fitted: boolean[];
  bodies: number[];
  rpm: number;
  /** Crank angle from top dead centre, degrees. */
  crank: number;
  /** The throttle lever: the plate's opening, or with the governor on, the speed it holds. */
  throttle: number;
  afr: number;
  advance: number;
  ignition: boolean;
  choke: boolean;
  starter: boolean;
  brake: number;
  /** Petrol on board, kg. */
  fuel: number;
  motorTorque: number;
  lossTorque: number;
  governor: boolean;
  /** The speed the governor holds at this lever setting, rpm. */
  governed: number;
  /** The first cylinder's gas (null until a head and piston seal it). */
  gas: GasState | null;
  /** Every cylinder's gas. */
  cyl: (GasState | null)[];
}

export interface GasState {
  /** Cycle angle 0–720°, 0 = firing TDC. */
  cycle: number;
  p: number;
  t: number;
  map: number;
  lambda: number;
  wall: number;
  fuelRate: number;
  liftIn: number;
  liftEx: number;
  burned: number;
  volume: number;
  cycles: number;
  last: {
    work: number;
    duration: number;
    fuelTrapped: number;
    airTrapped: number;
    fired: boolean;
    misfire: boolean;
    peakP: number;
    peakDeg: number;
    exhaustT: number;
    heatLoss: number;
    fuelBurned: number;
  };
  struck: boolean;
  ambient: number;
  /** Temperature of the cylinder and head castings, K (the walls' skin is `wall`). */
  bulk: number;
  /** Share of the carburettor's petrol that evaporates (the rest wets cold port walls). */
  vaporised: number;
  /** Where the throttle plate is, 0–1 (the governor's doing, when it is on). */
  plate: number;
}

const STATE_HEADER = 48, STATE_GAS = 32;

export function decodeGas(g: number[], o: number): GasState | null {
  if (!g[o]) return null;
  return {
    cycle: g[o + 1], p: g[o + 2], t: g[o + 3], map: g[o + 4], lambda: g[o + 5], wall: g[o + 6], fuelRate: g[o + 7],
    liftIn: g[o + 8], liftEx: g[o + 9], burned: g[o + 10], volume: g[o + 11], cycles: g[o + 12],
    last: {
      work: g[o + 13], duration: g[o + 14], fuelTrapped: g[o + 15], airTrapped: g[o + 16], fired: g[o + 17] !== 0, misfire: g[o + 18] !== 0,
      peakP: g[o + 19], peakDeg: g[o + 20], exhaustT: g[o + 21], heatLoss: g[o + 22], fuelBurned: g[o + 23],
    },
    struck: g[o + 24] !== 0,
    ambient: g[o + 25],
    bulk: g[o + 26],
    vaporised: g[o + 27],
    plate: g[o + 28],
  };
}

export function decodeState(v: number[]): EngineState | null {
  if (v.length < STATE_HEADER) return null;
  const n = v[0];
  const mask = v[2];
  const h = 3 + CODES;
  const cyl = Array.from({ length: n }, (_, c) => decodeGas(v, STATE_HEADER + c * STATE_GAS));
  return {
    cylinders: n,
    fitted: Array.from({ length: CODES }, (_, i) => ((mask >> i) & 1) === 1),
    bodies: v.slice(3, h),
    rpm: v[h],
    crank: v[h + 1],
    throttle: v[h + 2],
    afr: v[h + 3],
    advance: v[h + 4],
    ignition: v[h + 5] !== 0,
    choke: v[h + 6] !== 0,
    starter: v[h + 7] !== 0,
    brake: v[h + 8],
    fuel: v[h + 9],
    motorTorque: v[h + 10],
    lossTorque: v[h + 11],
    governor: v[h + 12] !== 0,
    governed: v[h + 13],
    gas: cyl[0] ?? null,
    cyl,
  };
}

/** Driver's controls, as the kernel numbers them (wasm `fo_asm_set`). */
export const CONTROL = { throttle: 0, afr: 1, advance: 2, ignition: 3, choke: 4, starter: 5, brake: 6, refuel: 7, revLimit: 8, governor: 9 } as const;

export const PETROL_LHV = 43.4e6; // J/kg
export const PETROL_DENSITY = 740; // kg/m³
