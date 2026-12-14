// Main-thread handle on the simulation worker.

import KernelWorker from './worker?worker&inline';
import { CYL_HEADER, CYL_STRIDE, JOINT_STRIDE, SNAP_HEADER, SNAP_STRIDE, type Bench, type FromWorker, type KernelCall, type Pose, type ToWorker } from './protocol';

export interface BodyState {
  id: number;
  p: [number, number, number];
  q: [number, number, number, number];
  v: [number, number, number];
  w: [number, number, number];
  asleep: boolean;
  touching: boolean;
  mass: number;
}

export interface Snapshot {
  time: number;
  kinetic: number;
  potential: number;
  speed: number;
  stepsPerSec: number;
  bodies: Map<number, BodyState>;
  /** The engine on the bench: fitted parts and live readings (see engine/state.ts). */
  asm: number[];
  /** The player's joints by id. */
  joints: Map<number, JointState>;
  /** Cylinders the player made from their own parts, by engine id. */
  cyls: Map<number, CylState>;
}

/** A cylinder made from the player's parts: its header, and its gas as the kit's cylinders give it
 *  (decode `gas` with `decodeGas` from engine/kit.ts, at offset 0). */
export interface CylState {
  id: number;
  main: number;
  piston: number;
  rpm: number;
  fuel: number;
  swept: number;
  clearance: number;
  bore: number;
  gas: number[];
}

export interface JointState {
  id: number;
  /** 0 rigid, 1 revolute, 2 slider */
  kind: number;
  a: number;
  b: number;
  /** Angle (rad, unwrapped) or travel (m) since the joint was made. */
  value: number;
  rate: number;
  force: number;
  drive: number;
  loss: number;
  work: number;
}

/** Mass properties of a Part Studio mesh: [volume m³, mass kg, centre of mass x, y, z (design
 *  frame), principal moments ×3 kg·m², principal frame quaternion x, y, z, w (body → design),
 *  Ixx, Iyy, Izz, Ixy, Iyz, Ixz about the centre of mass in the design frame]. */
export type MeshMass = number[];

/** [volume m³, mass kg, Ixx, Iyy, Izz kg·m², centre of mass x, y, z in the design frame] */
export type MassProps = number[];

type Pending = (m: FromWorker) => void;

export class KernelClient {
  readonly worker: Worker;
  bench: Bench | null = null;
  wasmBytes = 0;
  snap: Snapshot = { time: 0, kinetic: 0, potential: 0, speed: 1, stepsPerSec: 0, bodies: new Map(), asm: [], joints: new Map(), cyls: new Map() };
  /** The player's cylinders' last full cycles by engine id: pressure then volume, 720 each. */
  cylTrace = new Map<number, number[]>();
  /** Each cylinder's last full cycle: pressure (Pa) then volume (m³), 720 each; empty while it has no gas. */
  trace: number[][] = [];
  private req = 1;
  private pending = new Map<number, Pending>();
  private snapWaiters: (() => void)[] = [];
  private readyWaiters: ((b: Bench) => void)[] = [];
  onError: (msg: string) => void = () => {};

  constructor() {
    this.worker = new KernelWorker();
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.receive(ev.data);
    this.worker.onerror = (e) => this.onError(e.message || 'The physics worker failed to start.');
  }

  ready(): Promise<Bench> {
    if (this.bench) return Promise.resolve(this.bench);
    return new Promise((res) => this.readyWaiters.push(res));
  }

  private send(m: ToWorker, transfer?: Transferable[]) {
    this.worker.postMessage(m, transfer ?? []);
  }

  private receive(m: FromWorker) {
    switch (m.t) {
      case 'ready':
        this.bench = m.bench;
        this.wasmBytes = m.wasmBytes;
        this.readyWaiters.splice(0).forEach((f) => f(m.bench));
        break;
      case 'snap': {
        const d = new Float64Array(m.buf, 0, m.len);
        const n = d[0];
        const bodies = new Map<number, BodyState>();
        for (let i = 0; i < n; i++) {
          const o = SNAP_HEADER + i * SNAP_STRIDE;
          const flags = d[o + 14];
          bodies.set(d[o], {
            id: d[o],
            p: [d[o + 1], d[o + 2], d[o + 3]],
            q: [d[o + 4], d[o + 5], d[o + 6], d[o + 7]],
            v: [d[o + 8], d[o + 9], d[o + 10]],
            w: [d[o + 11], d[o + 12], d[o + 13]],
            asleep: (flags & 1) !== 0,
            touching: (flags & 2) !== 0,
            mass: d[o + 15],
          });
        }
        const joints = new Map<number, JointState>();
        const j = m.joints;
        for (let i = 0; i < (j[0] ?? 0); i++) {
          const o = 1 + i * JOINT_STRIDE;
          joints.set(j[o], { id: j[o], kind: j[o + 1], a: j[o + 2], b: j[o + 3], value: j[o + 4], rate: j[o + 5], force: j[o + 6], drive: j[o + 7], loss: j[o + 8], work: j[o + 9] });
        }
        const cyls = new Map<number, CylState>();
        const c = m.cyls;
        for (let i = 0; i < (c[0] ?? 0); i++) {
          const o = 1 + i * CYL_STRIDE;
          cyls.set(c[o], { id: c[o], main: c[o + 1], piston: c[o + 2], rpm: c[o + 3], fuel: c[o + 4], swept: c[o + 5], clearance: c[o + 6], bore: c[o + 7], gas: c.slice(o + CYL_HEADER, o + CYL_STRIDE) });
        }
        this.snap = { time: d[1], kinetic: d[2], potential: d[3], speed: m.speed, stepsPerSec: m.stepsPerSec, bodies, asm: m.asm, joints, cyls };
        if (m.trace) this.trace = m.trace;
        if (m.cylTrace) this.cylTrace = new Map(m.cylTrace);
        this.send({ t: 'recycle', buf: m.buf }, [m.buf]);
        this.snapWaiters.splice(0).forEach((f) => f());
        break;
      }
      case 'added':
      case 'ret':
      case 'mass': {
        const f = this.pending.get(m.req);
        this.pending.delete(m.req);
        f?.(m);
        break;
      }
      case 'error':
        this.onError(m.message);
        break;
      case 'crash':
        console.error('kernel panic:', m.message);
        this.onError(`The physics stopped on an internal error and has to be reloaded. Please report it with this message: ${m.message}`);
        break;
    }
  }

  /**
   * Resolves with the first snapshot taken after every message sent so far has been handled,
   * so it shows the kernel as it is now (after a pause, exactly as it is).
   */
  async current(): Promise<Snapshot> {
    await this.call('fo_out_len');
    await new Promise<void>((res) => this.snapWaiters.push(res));
    return this.snap;
  }

  add(kind: number, params: [number, number, number], density: number, surface: [number, number, number, number], pose: Pose, vel?: [number, number, number, number, number, number]): Promise<{ id: number; mass: MassProps | null }> {
    const req = this.req++;
    return new Promise((res) => {
      this.pending.set(req, (m) => m.t === 'added' && res({ id: m.id, mass: m.mass }));
      this.send({ t: 'add', req, kind, params, density, surface, pose, vel });
    });
  }

  /** A loose copy of the engine kit's part with this code. */
  addKit(code: number, surface: [number, number, number, number], pose: Pose, vel?: [number, number, number, number, number, number]): Promise<{ id: number; mass: MassProps | null }> {
    const req = this.req++;
    return new Promise((res) => {
      this.pending.set(req, (m) => m.t === 'added' && res({ id: m.id, mass: m.mass }));
      this.send({ t: 'addKit', req, code, surface, pose, vel });
    });
  }

  mass(kind: number, params: [number, number, number], density: number): Promise<MassProps | null> {
    const req = this.req++;
    return new Promise((res) => {
      this.pending.set(req, (m) => m.t === 'mass' && res(m.mass));
      this.send({ t: 'mass', req, kind, params, density });
    });
  }

  /** Add a Part Studio part (mesh in metres). Its `mass` is a MeshMass. */
  addMesh(verts: Float64Array, tris: Uint32Array, density: number, surface: [number, number, number, number], pose: Pose, bodyPose: boolean, vel?: [number, number, number, number, number, number]): Promise<{ id: number; mass: MeshMass | null }> {
    const req = this.req++;
    return new Promise((res) => {
      this.pending.set(req, (m) => m.t === 'added' && res({ id: m.id, mass: m.mass }));
      // Copies, so the caller's cached mesh stays usable.
      this.send({ t: 'addMesh', req, verts: verts.slice(), tris: tris.slice(), density, surface, pose, bodyPose, vel });
    });
  }

  meshMass(verts: Float64Array, tris: Uint32Array, density: number): Promise<MeshMass | null> {
    const req = this.req++;
    return new Promise((res) => {
      this.pending.set(req, (m) => m.t === 'mass' && res(m.mass));
      this.send({ t: 'meshMass', req, verts: verts.slice(), tris: tris.slice(), density });
    });
  }

  /** Make a cylinder (`fo_cyl_add`): [engine id, stroke, swept, clearance, compression, cycle °],
   *  or [minus a problem code]. */
  cylAdd(input: number[]): Promise<number[]> {
    const req = this.req++;
    return new Promise((res) => {
      this.pending.set(req, (m) => m.t === 'ret' && res(Array.isArray(m.value) ? m.value : [m.value]));
      this.send({ t: 'cylAdd', req, input });
    });
  }

  /** Call a kernel function in the worker and get its result. */
  call(name: KernelCall, ...args: number[]): Promise<number | number[]> {
    const req = this.req++;
    return new Promise((res) => {
      this.pending.set(req, (m) => m.t === 'ret' && res(m.value));
      this.send({ t: 'call', req, name, args });
    });
  }
  async list(name: KernelCall, ...args: number[]): Promise<number[]> {
    const v = await this.call(name, ...args);
    return Array.isArray(v) ? v : [];
  }

  remove(ids: number[]) { this.send({ t: 'remove', ids }); }
  clear() { this.send({ t: 'clear' }); }
  setState(id: number, pose: Pose, vel: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0]) {
    this.send({ t: 'setState', id, pose, vel });
  }
  grab(id: number, local: [number, number, number], target: [number, number, number]) { this.send({ t: 'grab', id, local, target }); }
  target(target: [number, number, number]) { this.send({ t: 'target', target }); }
  release() { this.send({ t: 'release' }); }
  run(paused: boolean, rate: number) { this.send({ t: 'run', paused, rate }); }
  step(substeps: number) { this.send({ t: 'step', substeps }); }
}
