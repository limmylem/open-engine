// Stock materials and parts, and the engine kit's parts.
// Sizes are SI metres internally; the UI shows mm or inches.
import { KIT, engineInfo, kindOf, partName } from '../engine/kit';
import type { PartDesign } from '../studio/model';

export type ShapeKind = 0 | 1 | 2 | 3 | 4; // cylinder, tube, block, ball, hex (kernel codes)

export interface Material {
  key: string;
  name: string;
  /** kg/m³ */
  density: number;
  color: string;
  metalness: number;
  roughness: number;
  /** Friction and bounce of this material (combined with the other surface by the kernel). */
  muS: number;
  muD: number;
  restitution: number;
  /** Rolling/spin resistance arm, m. */
  rolling: number;
  wood?: boolean;
}

export const MATERIALS: Material[] = [
  { key: 'steel-1045', name: 'Steel 1045', density: 7850, color: '#a7abb1', metalness: 1, roughness: 0.32, muS: 0.45, muD: 0.35, restitution: 0.3, rolling: 0.0008 },
  { key: 'stainless-304', name: 'Stainless 304', density: 8000, color: '#c3c6cb', metalness: 1, roughness: 0.2, muS: 0.45, muD: 0.35, restitution: 0.3, rolling: 0.0008 },
  { key: 'cast-iron', name: 'Grey cast iron', density: 7200, color: '#5b5e62', metalness: 0.9, roughness: 0.62, muS: 0.4, muD: 0.32, restitution: 0.22, rolling: 0.0009 },
  { key: 'alu-6061', name: 'Aluminium 6061-T6', density: 2700, color: '#d4d7db', metalness: 1, roughness: 0.3, muS: 0.42, muD: 0.33, restitution: 0.28, rolling: 0.0008 },
  { key: 'brass-c360', name: 'Brass C360', density: 8500, color: '#caa24a', metalness: 1, roughness: 0.27, muS: 0.4, muD: 0.32, restitution: 0.3, rolling: 0.0008 },
  { key: 'copper-c101', name: 'Copper C101', density: 8940, color: '#c4774a', metalness: 1, roughness: 0.3, muS: 0.45, muD: 0.36, restitution: 0.25, rolling: 0.0008 },
  { key: 'ti-6al-4v', name: 'Titanium Ti-6Al-4V', density: 4430, color: '#8e9095', metalness: 1, roughness: 0.36, muS: 0.45, muD: 0.36, restitution: 0.3, rolling: 0.0008 },
  { key: 'nylon-66', name: 'Nylon 6/6', density: 1140, color: '#ebe6da', metalness: 0, roughness: 0.55, muS: 0.3, muD: 0.24, restitution: 0.5, rolling: 0.001 },
  { key: 'oak', name: 'White oak', density: 750, color: '#a8794a', metalness: 0, roughness: 0.7, muS: 0.55, muD: 0.4, restitution: 0.4, rolling: 0.0015, wood: true },
];

export const materialByKey = (k: string): Material => MATERIALS.find((m) => m.key === k) ?? MATERIALS[0];

export interface ShapeDef {
  kind: ShapeKind;
  name: string;
  /** Labels for parameters a, b, c (null = unused). */
  dims: (string | null)[];
}

export const SHAPES: ShapeDef[] = [
  { kind: 0, name: 'Round bar / disc', dims: ['Diameter', 'Length', null] },
  { kind: 1, name: 'Tube', dims: ['Outside diameter', 'Inside diameter', 'Length'] },
  { kind: 2, name: 'Block', dims: ['Length', 'Height', 'Width'] },
  { kind: 3, name: 'Ball', dims: ['Diameter', null, null] },
  { kind: 4, name: 'Hex bar', dims: ['Across flats', 'Length', null] },
];

/** A part's full description: what it is made of and its size, in metres (diameters, not radii). */
export interface PartSpec {
  name: string;
  kind: ShapeKind;
  dims: [number, number, number];
  material: string;
  /** Engine kit part: its code (kind + 12 × cylinder, see engine/kit.ts). Its shape and mass come from the kernel. */
  kit?: number;
  /** A part from the Part Studio: its whole design travels with it (`dims` is then its bounding box). */
  design?: PartDesign;
}

/** The spec of an engine kit part. */
export function kitSpec(code: number): PartSpec {
  const k = KIT[kindOf(code)];
  return { name: partName(code), kind: 2, dims: [0, 0, 0], material: k.material, kit: code };
}

/** Kernel shape code of a stock spec (0–4). Kit parts are made by the kernel from their code. */
export function kernelCode(s: PartSpec): number {
  return s.kind;
}

/** Density the kernel gets for a stock spec: its material's. */
export function kernelDensity(s: PartSpec): number {
  return materialByKey(s.material).density;
}

export const PRESETS: PartSpec[] = [
  { name: 'Round bar', kind: 0, dims: [0.02, 0.2, 0], material: 'steel-1045' },
  { name: 'Flywheel blank', kind: 0, dims: [0.15, 0.03, 0], material: 'cast-iron' },
  { name: 'Tube', kind: 1, dims: [0.04, 0.034, 0.12], material: 'alu-6061' },
  { name: 'Block', kind: 2, dims: [0.06, 0.03, 0.04], material: 'alu-6061' },
  { name: 'Hex bar', kind: 4, dims: [0.024, 0.1, 0], material: 'brass-c360' },
  { name: 'Bearing ball', kind: 3, dims: [0.04, 0, 0], material: 'steel-1045' },
  { name: 'Disc', kind: 0, dims: [0.06, 0.01, 0], material: 'copper-c101' },
  { name: 'Oak block', kind: 2, dims: [0.15, 0.05, 0.05], material: 'oak' },
  { name: 'Puck', kind: 0, dims: [0.05, 0.025, 0], material: 'nylon-66' },
  { name: 'Titanium bar', kind: 0, dims: [0.016, 0.15, 0], material: 'ti-6al-4v' },
];

/** Kernel parameters (radii, half-sizes are handled in the kernel) from a spec. */
export function kernelParams(s: PartSpec): [number, number, number] {
  const [a, b, c] = s.dims;
  switch (s.kind) {
    case 0: return [a / 2, b, 0];
    case 1: return [a / 2, b / 2, c];
    case 2: return [a, b, c];
    case 3: return [a / 2, 0, 0];
    case 4: return [a, b, 0];
  }
}

/** Plain-language check before anything reaches the kernel. */
export function specProblem(s: PartSpec): string | null {
  if (s.kit != null) return engineInfo()?.slots[s.kit] ? null : 'Not a part of this engine’s kit.';
  if (s.design) return s.design.features.some((f) => !f.off) ? null : 'This part has no features yet.';
  const def = SHAPES.find((d) => d.kind === s.kind)!;
  for (let i = 0; i < 3; i++) {
    if (!def.dims[i]) continue;
    const v = s.dims[i];
    if (!Number.isFinite(v) || v < 0.001) return `${def.dims[i]} must be at least 1 mm.`;
    if (v > 1.2) return `${def.dims[i]} can be at most 1200 mm on this bench.`;
  }
  if (s.kind === 1 && s.dims[1] >= s.dims[0] - 0.0005) return 'The inside diameter must be smaller than the outside diameter (at least a 0.25 mm wall).';
  return null;
}

/** Longest extent, used for spawn height and focus distance. */
export function extent(s: PartSpec): number {
  if (s.kit != null) return kitExtent[s.kit] ?? 0.1;
  const [a, b, c] = s.dims;
  switch (s.kind) {
    case 0: return Math.max(a, b);
    case 1: return Math.max(a, c);
    case 2: return Math.max(a, b, c);
    case 3: return a;
    case 4: return Math.max(a * 1.155, b);
  }
}

export type Units = 'mm' | 'in';

export function fmtLen(m: number, u: Units, digits?: number): string {
  if (u === 'in') return `${(m / 0.0254).toFixed(digits ?? 3)} in`;
  return `${(m * 1000).toFixed(digits ?? 1)} mm`;
}

export function fmtLenBare(m: number, u: Units): string {
  if (u === 'in') return (m / 0.0254).toFixed(3);
  return (m * 1000).toFixed(1).replace(/\.0$/, '');
}

export function fmtMass(kg: number, u: Units): string {
  if (u === 'in') {
    const lb = kg / 0.45359237;
    return lb < 1 ? `${(lb * 16).toFixed(2)} oz` : `${lb.toFixed(3)} lb`;
  }
  return kg < 1 ? `${(kg * 1000).toFixed(1)} g` : `${kg.toFixed(3)} kg`;
}

/** Longest extent of each kit part by code, filled in when its mesh is first built (and
 *  emptied when the design changes). */
export const kitExtent: number[] = [];

export function describeSize(s: PartSpec, u: Units): string {
  if (s.kit != null) return engineInfo() ? KIT[kindOf(s.kit)].blurb(engineInfo()!) : '';
  const [a, b, c] = s.dims;
  const L = (v: number) => fmtLenBare(v, u);
  const unit = u === 'in' ? 'in' : 'mm';
  switch (s.kind) {
    case 0: return `Ø${L(a)} × ${L(b)} ${unit}`;
    case 1: return `Ø${L(a)} / Ø${L(b)} × ${L(c)} ${unit}`;
    case 2: return `${L(a)} × ${L(b)} × ${L(c)} ${unit}`;
    case 3: return `Ø${L(a)} ${unit}`;
    case 4: return `${L(a)} AF × ${L(b)} ${unit}`;
  }
}
