// The single-cylinder engine kit: what each part is, the geometry the kernel built it
// from, and where its loose copy lies on the bench before it is fitted.
import type { KernelClient } from '../kernel/client';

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
export const SLOTS = 12;

export interface KitPart {
  slot: number;
  name: string;
  /** What it is made of, for the friction and bounce of its loose copy. */
  material: string;
  blurb: string;
  /** What the part does once fitted, in one sentence. */
  role: string;
  /** Where its loose copy lies on the bench (x, z) and how it is turned. */
  tray: [number, number];
  lying: 'up' | 'flat' | 'side';
}

export const KIT: KitPart[] = [
  { slot: 0, name: 'Crankcase', material: 'alu-6061', blurb: 'Cast aluminium, with the main bearings', role: 'Bolts to the bench and holds the crankshaft in its main bearings.', tray: [-0.3, 0.08], lying: 'up' },
  { slot: 1, name: 'Crankshaft', material: 'steel-1045', blurb: 'Forged steel, 27 mm throw, counterweighted', role: 'Turns the piston’s up-and-down push into rotation. Its throw sets the 54 mm stroke.', tray: [-0.1, 0.08], lying: 'up' },
  { slot: 2, name: 'Flywheel', material: 'cast-iron', blurb: 'Cast iron, Ø180 mm, with a ring gear', role: 'Stores energy to carry the engine through the three strokes that make no power.', tray: [0.3, 0.1], lying: 'up' },
  { slot: 3, name: 'Connecting rod', material: 'steel-1045', blurb: 'Steel, 84 mm between centres', role: 'Links the piston’s wrist pin to the crank pin.', tray: [0.09, 0.06], lying: 'flat' },
  { slot: 4, name: 'Cylinder', material: 'alu-6061', blurb: 'Finned aluminium barrel, 68 mm bore', role: 'The bore the piston slides in. Its fins shed heat to the air.', tray: [-0.31, 0.27], lying: 'up' },
  { slot: 5, name: 'Piston', material: 'alu-6061', blurb: 'Aluminium, Ø68 mm, with rings and wrist pin', role: 'Seals the bore. Gas pressure on its crown drives the engine.', tray: [-0.15, 0.27], lying: 'up' },
  { slot: 6, name: 'Cylinder head', material: 'alu-6061', blurb: 'Combustion chamber, two valves, cam drive', role: 'Closes the cylinder (8.5 : 1 compression) and opens the valves in time with the crank.', tray: [0.02, 0.27], lying: 'up' },
  { slot: 7, name: 'Spark plug', material: 'steel-1045', blurb: '14 mm thread, fires 20° before TDC', role: 'Lights the compressed mixture near the top of the compression stroke.', tray: [0.16, 0.25], lying: 'side' },
  { slot: 8, name: 'Carburettor', material: 'alu-6061', blurb: 'Float bowl, throttle, choke, air filter', role: 'Meters petrol into the air the engine breathes. The throttle sets how much.', tray: [-0.27, 0.44], lying: 'up' },
  { slot: 9, name: 'Exhaust & muffler', material: 'steel-1045', blurb: 'Steel header and silencer', role: 'Carries the burned gas away, with a little back pressure.', tray: [-0.06, 0.44], lying: 'side' },
  { slot: 10, name: 'Fuel tank', material: 'steel-1045', blurb: '2 kg of petrol (about 2.7 litres)', role: 'Feeds petrol to the carburettor by gravity.', tray: [0.15, 0.45], lying: 'up' },
  { slot: 11, name: 'Starter motor', material: 'steel-1045', blurb: 'Electric, 40 N·m at the crank, to 400 rpm', role: 'Spins the engine over through the flywheel’s ring gear until it fires.', tray: [0.34, 0.29], lying: 'side' },
];

export interface SlotGeo {
  /** Kernel shape code and parameters of its collision shape (or its exact shape, for crank, rod and piston). */
  code: number;
  params: [number, number, number];
  mass: number;
  density: number;
  moves: boolean;
  /** Centre and orientation of its shape in the engine frame when fitted. */
  at: [number, number, number];
  rot: [number, number, number, number];
  needs: number[];
}

export interface EngineInfo {
  center: [number, number, number];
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
  cr: number;
  tankKg: number;
  displacement: number;
  slots: SlotGeo[];
  /** Primitives of the crank, rod and piston: [code, a, b, c, axis, x, y, z] in the design frame, and the centre of mass. */
  pieces: Map<number, { com: [number, number, number]; list: number[][] }>;
}

let info: EngineInfo | null = null;
export const engineInfo = () => info;

export async function loadEngineInfo(k: KernelClient): Promise<EngineInfo> {
  const v = await k.list('fo_asm_info');
  const n = v[0];
  const slots: SlotGeo[] = [];
  for (let i = 0; i < n; i++) {
    const o = 24 + i * 16;
    const mask = v[o + 14];
    slots.push({
      code: v[o],
      params: [v[o + 1], v[o + 2], v[o + 3]],
      mass: v[o + 4],
      density: v[o + 5],
      moves: v[o + 6] !== 0,
      at: [v[o + 7], v[o + 8], v[o + 9]],
      rot: [v[o + 10], v[o + 11], v[o + 12], v[o + 13]],
      needs: Array.from({ length: n }, (_, j) => j).filter((j) => (mask >> j) & 1),
    });
  }
  const pieces = new Map<number, { com: [number, number, number]; list: number[][] }>();
  for (const s of [SLOT.crankshaft, SLOT.rod, SLOT.piston]) {
    const g = slots[s];
    const p = await k.list('fo_pieces', g.code, ...g.params);
    const list: number[][] = [];
    for (let i = 0; i < p[0]; i++) list.push(p.slice(4 + i * 8, 12 + i * 8));
    pieces.set(s, { com: [p[1], p[2], p[3]], list });
  }
  info = {
    center: [v[1], v[2], v[3]],
    bore: v[4], stroke: v[5], rod: v[6], rj: v[7], lp: v[8], ch: v[9], squish: v[10],
    deck: v[11], head: v[12], base: v[13], flyR: v[14], flyH: v[15], flyZ: v[16], halfLen: v[17],
    rp: v[18], rodW: v[19], rs: v[20], cr: v[21], tankKg: v[22], displacement: v[23],
    slots, pieces,
  };
  return info;
}

/** Live engine readings, decoded from the kernel's state vector (wasm `fo_asm_state`). */
export interface EngineState {
  engine: number;
  fitted: boolean[];
  bodies: number[];
  rpm: number;
  /** Crank angle from top dead centre, degrees. */
  crank: number;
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
  gas: GasState | null;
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
}

export function decodeState(v: number[]): EngineState | null {
  if (v.length < 28) return null;
  const mask = v[2];
  const g = v[27] ? v : null;
  return {
    engine: v[0],
    fitted: Array.from({ length: SLOTS }, (_, i) => ((mask >> i) & 1) === 1),
    bodies: v.slice(3, 15),
    rpm: v[15],
    crank: v[16],
    throttle: v[17],
    afr: v[18],
    advance: v[19],
    ignition: v[20] !== 0,
    choke: v[21] !== 0,
    starter: v[22] !== 0,
    brake: v[23],
    fuel: v[24],
    motorTorque: v[25],
    lossTorque: v[26],
    gas: g && {
      cycle: g[28], p: g[29], t: g[30], map: g[31], lambda: g[32], wall: g[33], fuelRate: g[34],
      liftIn: g[35], liftEx: g[36], burned: g[37], volume: g[38], cycles: g[39],
      last: {
        work: g[40], duration: g[41], fuelTrapped: g[42], airTrapped: g[43], fired: g[44] !== 0, misfire: g[45] !== 0,
        peakP: g[46], peakDeg: g[47], exhaustT: g[48], heatLoss: g[49], fuelBurned: g[50],
      },
      struck: g[51] !== 0,
      ambient: g[52],
      bulk: g[53],
      vaporised: g[54],
    },
  };
}

/** Driver's controls, as the kernel numbers them (wasm `fo_asm_set`). */
export const CONTROL = { throttle: 0, afr: 1, advance: 2, ignition: 3, choke: 4, starter: 5, brake: 6, refuel: 7, revLimit: 8 } as const;

export const PETROL_LHV = 43.4e6; // J/kg
export const PETROL_DENSITY = 740; // kg/m³
