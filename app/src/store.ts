// Editor state and every action that changes the bench (all undoable where it matters).
import * as THREE from 'three';
import { create } from 'zustand';
import type { KernelClient, MassProps } from './kernel/client';
import type { Pose } from './kernel/protocol';
import { extent, kernelParams, materialByKey, specProblem, type PartSpec, type Units } from './parts/catalog';
import type { Bench3D } from './scene/bench3d';
import type { CamState } from './scene/camera';

export interface PartRec {
  uid: number;
  kid: number;
  spec: PartSpec;
  mass: MassProps | null;
}

interface Item {
  uid: number;
  spec: PartSpec;
  pose: Pose;
}

type Entry = { type: 'add' | 'remove'; items: Item[] };

export interface State {
  ready: boolean;
  /** True once the saved or demo bench has been fully restored (autosave waits for this). */
  booted: boolean;
  error: string | null;
  /** The kernel started but the browser could not give us WebGL, so nothing can be drawn. */
  noGL: string | null;
  wasmKiB: number;
  parts: PartRec[];
  selected: number | null;
  units: Units;
  grid: boolean;
  paused: boolean;
  rate: number;
  past: Entry[];
  future: Entry[];
  help: boolean;
  sheet: 'parts' | 'inspect' | null;
}

export const useStore = create<State>(() => ({
  ready: false,
  booted: false,
  error: null,
  noGL: null,
  wasmKiB: 0,
  parts: [],
  selected: null,
  units: 'mm',
  grid: true,
  paused: false,
  rate: 1,
  past: [],
  future: [],
  help: false,
  sheet: null,
}));

const set = useStore.setState;
const get = useStore.getState;

let kernel: KernelClient;
let view: Bench3D;
let nextUid = 1;

export function attach(k: KernelClient, v: Bench3D) {
  kernel = k;
  view = v;
}

export const kernelRef = () => kernel;
export const viewRef = () => view;

function surface(spec: PartSpec): [number, number, number, number] {
  const m = materialByKey(spec.material);
  return [m.muS, m.muD, m.restitution, m.rolling];
}

export function poseOf(kid: number): Pose | null {
  const s = kernel.snap.bodies.get(kid);
  return s ? { p: [...s.p], q: [...s.q] } : null;
}

/** Where a new part drops: above the bench point at the centre of the view, lying naturally. */
function dropPose(spec: PartSpec): Pose {
  const c = view.dropPoint();
  const [a, b] = spec.dims;
  const jitter = () => (Math.random() - 0.5) * 0.06;
  const e = new THREE.Euler(0, Math.random() * Math.PI * 2, 0, 'YXZ');
  const longRound = (spec.kind === 0 || spec.kind === 1 || spec.kind === 4) && (spec.kind === 1 ? spec.dims[2] : b) > a * 1.15;
  if (longRound) e.z = Math.PI / 2 + (Math.random() - 0.5) * 0.25;
  else e.x = (Math.random() - 0.5) * 0.3;
  const q = new THREE.Quaternion().setFromEuler(e);
  const y = c.y + extent(spec) / 2 + 0.12;
  return { p: [c.x + jitter(), y, c.z + jitter()], q: [q.x, q.y, q.z, q.w] };
}

async function spawn(uid: number, spec: PartSpec, pose: Pose, vel?: [number, number, number, number, number, number]) {
  const { id, mass } = await kernel.add(spec.kind, kernelParams(spec), materialByKey(spec.material).density, surface(spec), pose, vel);
  if (!id) throw new Error('The kernel rejected this part.');
  view.addPart(uid, id, spec);
  view.setPose(uid, pose.p, pose.q);
  const rec: PartRec = { uid, kid: id, spec, mass };
  set((s) => ({ parts: [...s.parts, rec] }));
  return rec;
}

function despawn(uids: number[]): Item[] {
  const recs = get().parts.filter((p) => uids.includes(p.uid));
  const items = recs.map((r) => ({ uid: r.uid, spec: r.spec, pose: poseOf(r.kid) ?? { p: [0, 1, 0], q: [0, 0, 0, 1] } }));
  kernel.remove(recs.map((r) => r.kid));
  recs.forEach((r) => view.removePart(r.uid));
  set((s) => ({ parts: s.parts.filter((p) => !uids.includes(p.uid)), selected: s.selected != null && uids.includes(s.selected) ? null : s.selected }));
  return items;
}

export async function addPart(spec: PartSpec, pose?: Pose): Promise<number | null> {
  if (specProblem(spec)) return null;
  const uid = nextUid++;
  const p = pose ?? dropPose(spec);
  await spawn(uid, spec, p);
  set((s) => ({ past: [...s.past, { type: 'add', items: [{ uid, spec, pose: p }] }], future: [], selected: uid }));
  view.setSelected(uid);
  return uid;
}

export function removeParts(uids: number[]) {
  if (!uids.length) return;
  const items = despawn(uids);
  set((s) => ({ past: [...s.past, { type: 'remove', items }], future: [] }));
}

export function removeSelected() {
  const s = get().selected;
  if (s != null) removeParts([s]);
}

export function clearBench() {
  removeParts(get().parts.map((p) => p.uid));
}

async function apply(entry: Entry, forward: boolean): Promise<Entry> {
  const adding = (entry.type === 'add') === forward;
  if (adding) {
    for (const it of entry.items) await spawn(it.uid, it.spec, it.pose);
    return entry;
  }
  return { type: entry.type, items: despawn(entry.items.map((i) => i.uid)) };
}

export async function undo() {
  const e = get().past.at(-1);
  if (!e) return;
  set((s) => ({ past: s.past.slice(0, -1) }));
  const done = await apply(e, false);
  set((s) => ({ future: [...s.future, done] }));
}

export async function redo() {
  const e = get().future.at(-1);
  if (!e) return;
  set((s) => ({ future: s.future.slice(0, -1) }));
  const done = await apply(e, true);
  set((s) => ({ past: [...s.past, done] }));
}

export function select(uid: number | null) {
  set({ selected: uid });
  view.setSelected(uid);
}

export function setUnits(units: Units) {
  set({ units });
  view.setGrid(get().grid, units);
}

export function setGrid(grid: boolean) {
  set({ grid });
  view.setGrid(grid, get().units);
}

export function setRun(paused: boolean, rate = get().rate) {
  set({ paused, rate });
  kernel.run(paused, rate);
}

/** Advance 10 ms of simulated time while paused. */
export function stepOnce() {
  kernel.step(20);
}

export function fallenParts(): PartRec[] {
  const top = view?.bench.topY ?? 0.9;
  return get().parts.filter((p) => {
    const s = kernel?.snap.bodies.get(p.kid);
    return s && s.p[1] < top - 0.05;
  });
}

/** Lift parts that fell off the bench back onto it. */
export function putBackFallen() {
  const top = view.bench.topY;
  fallenParts().forEach((p, i) => {
    const x = -0.6 + (i % 6) * 0.22;
    const z = 0.1 + Math.floor(i / 6) * 0.18;
    kernel.setState(p.kid, { p: [x, top + extent(p.spec) / 2 + 0.05, z], q: [0, 0, 0, 1] });
  });
}

export function focusSelected() {
  const s = get();
  const rec = s.parts.find((p) => p.uid === s.selected);
  view.focus(rec?.uid ?? null, rec ? extent(rec.spec) : 0);
}

// ---------- saving ----------

export interface Saved {
  v: 1;
  parts: { spec: PartSpec; pose: Pose }[];
  units: Units;
  grid: boolean;
  cam?: CamState;
}

export function saveState(): Saved {
  const s = get();
  return {
    v: 1,
    parts: s.parts.map((p) => ({ spec: p.spec, pose: poseOf(p.kid) ?? { p: [0, 1, 0], q: [0, 0, 0, 1] } })),
    units: s.units,
    grid: s.grid,
    cam: view ? structuredClone(view.cad.goal) : undefined,
  };
}

export async function restore(d: Saved) {
  setUnits(d.units === 'in' ? 'in' : 'mm');
  setGrid(d.grid !== false);
  for (const p of d.parts ?? []) {
    if (specProblem(p.spec)) continue;
    await spawn(nextUid++, p.spec, p.pose);
  }
  set({ selected: null, past: [], future: [], booted: true });
}
