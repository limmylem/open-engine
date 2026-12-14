/// <reference lib="webworker" />
// Simulation worker: owns the WebAssembly kernel and advances it in real time
// (or slower), in whole fixed substeps. Never skips physics to keep up: if the
// CPU falls behind, simulated time simply runs slower and the reported speed drops.

import { WASM_BASE64 } from './wasm-bytes';
import { CYL_STRIDE, OUT_CALLS, SNAP_HEADER, SNAP_STRIDE, SUBSTEP, type ToWorker, type FromWorker, type Bench } from './protocol';

interface Kernel {
  memory: WebAssembly.Memory;
  fo_init(h: number): void;
  fo_bench(): number;
  fo_mass(kind: number, a: number, b: number, c: number, density: number): number;
  fo_add_part(kind: number, a: number, b: number, c: number, density: number, muS: number, muD: number, e: number, roll: number,
    px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number): number;
  fo_remove(id: number): number;
  fo_clear(): void;
  fo_set_state(id: number, px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number,
    vx: number, vy: number, vz: number, wx: number, wy: number, wz: number): void;
  fo_step(n: number): void;
  fo_grab(id: number, lx: number, ly: number, lz: number, tx: number, ty: number, tz: number): void;
  fo_grab_target(tx: number, ty: number, tz: number): void;
  fo_release(): void;
  fo_snapshot(): number;
  fo_snapshot_len(): number;
  fo_out_len(): number;
  fo_asm_state(): number;
  [name: string]: unknown;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: FromWorker, transfer?: Transferable[]) => ctx.postMessage(m, transfer ?? []);

let k: Kernel;
let paused = false;
let rate = 1;
let owed = 0; // simulated seconds owed to the clock
let last = performance.now();
const spare: ArrayBuffer[] = [];
let stepsWindow = 0;
let simWindow = 0;
let wallWindow = 0;
let speed = 1;
let stepsPerSec = 0;
const MAX_TICK_STEPS = 120; // keep each tick short so the worker stays responsive
let traceAt = 0;
/** The kernel trapped (a Rust panic): its state can no longer be trusted, so nothing more runs. */
let dead = false;

function crashed(e: unknown) {
  if (dead) return;
  dead = true;
  let why = '';
  try {
    const p = (k.fo_panic as () => number)();
    const n = (k.fo_panic_len as () => number)();
    why = new TextDecoder().decode(new Uint8Array(k.memory.buffer, p, n).slice());
  } catch {
    // The message is a nicety; the trap itself is what matters.
  }
  post({ t: 'crash', message: why || (e instanceof Error ? e.message : String(e)) });
}

function f64(ptr: number, n: number) {
  return new Float64Array(k.memory.buffer, ptr, n);
}

function massOf(kind: number, p: number[], density: number): number[] | null {
  const ptr = k.fo_mass(kind, p[0], p[1], p[2], density);
  return ptr ? Array.from(f64(ptr, 8)) : null;
}

function out(ptr: number): number[] {
  return Array.from(f64(ptr, k.fo_out_len()));
}

/** Put a mesh in the kernel's input buffer: vertices then triangle indices. */
function putMesh(verts: Float64Array, tris: Uint32Array) {
  const n = verts.length + tris.length;
  const ptr = (k.fo_in as (n: number) => number)(n);
  const dst = f64(ptr, n);
  dst.set(verts);
  for (let i = 0; i < tris.length; i++) dst[verts.length + i] = tris[i];
}

function kitMass(code: number): number[] | null {
  const m = out((k.fo_asm_mass as (c: number) => number)(code));
  return m.length === 8 ? m : null;
}

/** A body's pose [x, y, z, qx, qy, qz, qw] from a fresh kernel snapshot. */
function snapOf(id: number): number[] | null {
  const ptr = k.fo_snapshot();
  const d = f64(ptr, k.fo_snapshot_len());
  for (let i = 0; i < d[0]; i++) {
    const o = SNAP_HEADER + i * SNAP_STRIDE;
    if (d[o] === id) return Array.from(d.subarray(o + 1, o + 8));
  }
  return null;
}

function snapshot() {
  const asm = out(k.fo_asm_state());
  let trace: number[][] | undefined;
  const now = performance.now();
  if (now - traceAt > 250) {
    traceAt = now;
    trace = Array.from({ length: asm[0] || 1 }, (_, c) => out((k.fo_asm_trace as (c: number) => number)(c)));
  }
  const joints = out((k.fo_joints as () => number)());
  const cyls = out((k.fo_cyls as () => number)());
  let cylTrace: [number, number[]][] | undefined;
  if (trace) {
    cylTrace = [];
    for (let i = 0; i < (cyls[0] ?? 0); i++) {
      const id = cyls[1 + i * CYL_STRIDE];
      cylTrace.push([id, out((k.fo_cyl_trace as (id: number) => number)(id))]);
    }
  }
  const ptr = k.fo_snapshot();
  const len = k.fo_snapshot_len();
  const src = f64(ptr, len);
  let buf = spare.pop();
  if (!buf || buf.byteLength < len * 8) buf = new ArrayBuffer(Math.max(len * 8, 4096));
  new Float64Array(buf, 0, len).set(src);
  post({ t: 'snap', buf, len, speed, stepsPerSec, asm, joints, trace, cyls, cylTrace }, [buf]);
}

function tick() {
  if (dead) return;
  try {
    tickOnce();
  } catch (e) {
    crashed(e);
  }
}

function tickOnce() {
  const now = performance.now();
  const wall = Math.min((now - last) / 1000, 0.25);
  last = now;
  let n = 0;
  if (!paused) {
    owed += wall * rate;
    n = Math.floor(owed / SUBSTEP);
    if (n > MAX_TICK_STEPS) {
      n = MAX_TICK_STEPS;
      owed = 0; // fell behind: do not try to catch up, run slower instead
    } else {
      owed -= n * SUBSTEP;
    }
    if (n > 0) k.fo_step(n);
  }
  stepsWindow += n;
  simWindow += n * SUBSTEP;
  wallWindow += wall;
  if (wallWindow > 0.5) {
    speed = paused ? 0 : simWindow / wallWindow;
    stepsPerSec = stepsWindow / wallWindow;
    stepsWindow = simWindow = wallWindow = 0;
  }
  snapshot();
}

ctx.onmessage = (ev: MessageEvent<ToWorker>) => {
  if (!k || dead) return;
  try {
    handle(ev.data);
  } catch (e) {
    crashed(e);
  }
};

function handle(m: ToWorker) {
  switch (m.t) {
    case 'add': {
      const [a, b, c] = m.params;
      const [ms, md, e, r] = m.surface;
      const { p, q } = m.pose;
      const id = k.fo_add_part(m.kind, a, b, c, m.density, ms, md, e, r, p[0], p[1], p[2], q[0], q[1], q[2], q[3]);
      if (id && m.vel) k.fo_set_state(id, p[0], p[1], p[2], q[0], q[1], q[2], q[3], ...m.vel);
      post({ t: 'added', req: m.req, id, mass: id ? massOf(m.kind, m.params, m.density) : null });
      break;
    }
    case 'addKit': {
      const [ms, md, e, r] = m.surface;
      const { p, q } = m.pose;
      const spawn = k.fo_asm_spawn as (...a: number[]) => number;
      const id = spawn(m.code, ms, md, e, r, p[0], p[1], p[2], q[0], q[1], q[2], q[3]);
      if (id && m.vel) k.fo_set_state(id, p[0], p[1], p[2], q[0], q[1], q[2], q[3], ...m.vel);
      post({ t: 'added', req: m.req, id, mass: id ? kitMass(m.code) : null });
      break;
    }
    case 'mass':
      post({ t: 'mass', req: m.req, mass: massOf(m.kind, m.params, m.density) });
      break;
    case 'addMesh': {
      const [ms, md, e, r] = m.surface;
      const { p, q } = m.pose;
      putMesh(m.verts, m.tris);
      const add = k.fo_add_mesh as (...a: number[]) => number;
      const id = add(m.verts.length / 3, m.tris.length / 3, m.density, ms, md, e, r, p[0], p[1], p[2], q[0], q[1], q[2], q[3], m.bodyPose ? 1 : 0);
      const mass = id ? out((k.fo_out as () => number)()) : null;
      if (id && m.vel) {
        const s = snapOf(id);
        if (s) k.fo_set_state(id, s[0], s[1], s[2], s[3], s[4], s[5], s[6], ...m.vel);
      }
      post({ t: 'added', req: m.req, id, mass });
      break;
    }
    case 'meshMass': {
      putMesh(m.verts, m.tris);
      const r = out((k.fo_mesh_mass as (...a: number[]) => number)(m.verts.length / 3, m.tris.length / 3, m.density));
      post({ t: 'mass', req: m.req, mass: r.length ? r : null });
      break;
    }
    case 'remove':
      m.ids.forEach((id) => k.fo_remove(id));
      break;
    case 'clear':
      k.fo_clear();
      break;
    case 'setState': {
      const { p, q } = m.pose;
      k.fo_set_state(m.id, p[0], p[1], p[2], q[0], q[1], q[2], q[3], ...m.vel);
      break;
    }
    case 'grab':
      k.fo_grab(m.id, ...m.local, ...m.target);
      break;
    case 'target':
      k.fo_grab_target(...m.target);
      break;
    case 'release':
      k.fo_release();
      break;
    case 'run':
      paused = m.paused;
      rate = m.rate;
      owed = 0;
      break;
    case 'step':
      k.fo_step(m.substeps);
      break;
    case 'call': {
      const f = k[m.name] as (...a: number[]) => number;
      const r = f(...m.args);
      post({ t: 'ret', req: m.req, value: OUT_CALLS.includes(m.name) ? out(r) : r });
      break;
    }
    case 'recycle':
      spare.push(m.buf);
      break;
    case 'cylAdd': {
      const ptr = (k.fo_in as (n: number) => number)(m.input.length);
      f64(ptr, m.input.length).set(m.input);
      const id = (k.fo_cyl_add as () => number)();
      post({ t: 'ret', req: m.req, value: id > 0 ? [id, ...out((k.fo_out as () => number)())] : [id] });
      break;
    }
  }
}

async function boot() {
  try {
    const bin = atob(WASM_BASE64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const { instance } = await WebAssembly.instantiate(bytes, {});
    k = instance.exports as unknown as Kernel;
    k.fo_init(SUBSTEP);
    const b = f64(k.fo_bench(), 9);
    const bench: Bench = {
      topY: b[0], length: b[1], depth: b[2], thick: b[3], leg: b[4], legInset: b[5], shelfY: b[6], shelfT: b[7], wallZ: b[8],
    };
    post({ t: 'ready', bench, wasmBytes: bytes.length });
    last = performance.now();
    setInterval(tick, 8);
  } catch (e) {
    post({ t: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

boot();
