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
  /** A loose copy of the engine kit's part with this code (its shape and mass come from the kernel). */
  | { t: 'addKit'; req: number; code: number; surface: [number, number, number, number]; pose: Pose; vel?: [number, number, number, number, number, number] }
  | { t: 'mass'; req: number; kind: number; params: [number, number, number]; density: number }
  /** A part from the Part Studio: a closed triangle mesh in metres. With `bodyPose` the pose is
   *  the body's own (centre of mass on principal axes, as snapshots give it), else its design frame's. */
  | { t: 'addMesh'; req: number; verts: Float64Array; tris: Uint32Array; density: number; surface: [number, number, number, number]; pose: Pose; bodyPose: boolean; vel?: [number, number, number, number, number, number] }
  | { t: 'meshMass'; req: number; verts: Float64Array; tris: Uint32Array; density: number }
  /** Make a cylinder from the player's parts: the kernel's `fo_cyl_add` input list. */
  | { t: 'cylAdd'; req: number; input: number[] }
  | { t: 'remove'; ids: number[] }
  | { t: 'clear' }
  | { t: 'setState'; id: number; pose: Pose; vel: [number, number, number, number, number, number] }
  | { t: 'grab'; id: number; local: [number, number, number]; target: [number, number, number] }
  | { t: 'target'; target: [number, number, number] }
  | { t: 'release' }
  | { t: 'run'; paused: boolean; rate: number }
  | { t: 'step'; substeps: number }
  | { t: 'call'; req: number; name: KernelCall; args: number[] }
  | { t: 'recycle'; buf: ArrayBuffer };

/** Kernel functions the main thread may call directly. Those in OUT_CALLS return a list of numbers. */
export type KernelCall =
  | 'fo_pieces' | 'fo_asm_info' | 'fo_asm_install' | 'fo_asm_remove' | 'fo_asm_socket' | 'fo_asm_set' | 'fo_asm_trace' | 'fo_asm_new'
  | 'fo_asm_design' | 'fo_asm_pieces' | 'fo_asm_mass'
  | 'fo_joint_add' | 'fo_joint_remove' | 'fo_joint_set' | 'fo_set_group' | 'fo_joints'
  | 'fo_cyl_probe' | 'fo_cyl_breathing' | 'fo_cyl_set' | 'fo_cyl_remove' | 'fo_cyl_trace'
  | 'fo_joint_info' | 'fo_dyno_point' | 'fo_out_len';
export const OUT_CALLS: KernelCall[] = [
  'fo_pieces', 'fo_asm_info', 'fo_asm_remove', 'fo_asm_socket', 'fo_asm_trace', 'fo_asm_pieces', 'fo_asm_mass', 'fo_joints',
  'fo_cyl_probe', 'fo_cyl_breathing', 'fo_cyl_trace', 'fo_joint_info', 'fo_dyno_point',
];

/** Values per joint in a snapshot's `joints` (after the count): see the kernel's `fo_joints`. */
export const JOINT_STRIDE = 10;
/** Values per cylinder in a snapshot's `cyls` (after the count): see the kernel's `fo_cyls`. */
export const CYL_HEADER = 8;
export const CYL_STRIDE = CYL_HEADER + 32;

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
  /** `trace`: each cylinder's last cycle, pressure then volume (720 each), when it was refreshed. */
  | { t: 'snap'; buf: ArrayBuffer; len: number; speed: number; stepsPerSec: number; asm: number[]; joints: number[]; trace?: number[][];
      /** The player's cylinders (`fo_cyls`), and each one's last cycle by engine id when refreshed. */
      cyls: number[]; cylTrace?: [number, number[]][] }
  | { t: 'ret'; req: number; value: number | number[] }
  | { t: 'error'; message: string }
  /** The kernel panicked: the message, and nothing runs after it. */
  | { t: 'crash'; message: string };
