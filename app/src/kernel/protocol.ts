// Messages between the main thread and the simulation worker.

export const SUBSTEP = 1 / 2000; // seconds; the kernel always advances in whole substeps
export const SNAP_HEADER = 4;
export const SNAP_STRIDE = 16;

export interface Pose {
  p: [number, number, number];
  q: [number, number, number, number];
}

export type ToWorker =
  | { t: 'add'; req: number; kind: number; params: [number, number, number]; density: number; surface: [number, number, number, number]; pose: Pose; vel?: [number, number, number, number, number, number] }
  | { t: 'mass'; req: number; kind: number; params: [number, number, number]; density: number }
  | { t: 'remove'; ids: number[] }
  | { t: 'clear' }
  | { t: 'setState'; id: number; pose: Pose; vel: [number, number, number, number, number, number] }
  | { t: 'grab'; id: number; local: [number, number, number]; target: [number, number, number] }
  | { t: 'target'; target: [number, number, number] }
  | { t: 'release' }
  | { t: 'run'; paused: boolean; rate: number }
  | { t: 'step'; substeps: number }
  | { t: 'recycle'; buf: ArrayBuffer };

export interface Bench {
  topY: number;
  length: number;
  depth: number;
  thick: number;
  leg: number;
  legInset: number;
  shelfY: number;
  shelfT: number;
  wallZ: number;
}

export type FromWorker =
  | { t: 'ready'; bench: Bench; wasmBytes: number }
  | { t: 'added'; req: number; id: number; mass: number[] | null }
  | { t: 'mass'; req: number; mass: number[] | null }
  | { t: 'snap'; buf: ArrayBuffer; len: number; speed: number; stepsPerSec: number }
  | { t: 'error'; message: string };
