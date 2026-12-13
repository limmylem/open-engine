// Editor state and every action that changes the bench (all undoable where it matters).
import * as THREE from 'three';
import { create } from 'zustand';
import { CONTROL, decodeState, engineInfo, KIT, SLOT, SLOTS, type EngineState } from './engine/kit';
import type { KernelClient, MassProps } from './kernel/client';
import type { Pose } from './kernel/protocol';
import { extent, kernelCode, kernelDensity, kernelParams, kitSpec, materialByKey, specProblem, type PartSpec, type Units } from './parts/catalog';
import type { Bench3D, SnapHint } from './scene/bench3d';
import type { CamState } from './scene/camera';
import { disposeObject, partMesh } from './scene/parts';

export interface PartRec {
  uid: number;
  kid: number;
  spec: PartSpec;
  mass: MassProps | null;
  /** Fitted to the engine (its kernel body is then part of the engine). */
  fitted?: boolean;
}

interface Item {
  uid: number;
  spec: PartSpec;
  pose: Pose;
}

type Entry = { type: 'add' | 'remove'; items: Item[] } | { type: 'fit' | 'unfit'; uid: number };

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
  /** The engine's castings drawn cut open. */
  cutaway: boolean;
  /** Last word from the engine stand (why a part would not fit, and so on). */
  note: string | null;
  /** Tutorial step, or null when the tutorial is closed. */
  tutorial: number | null;
  /** What the right-hand panel shows. */
  panel: 'engine' | 'part';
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
  cutaway: true,
  note: null,
  tutorial: null,
  panel: 'engine',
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
  const { id, mass } = await kernel.add(kernelCode(spec), kernelParams(spec), kernelDensity(spec), surface(spec), pose, vel);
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
  // Fitted parts come off the engine first (see unfitPart); they are not thrown away from it.
  uids = uids.filter((u) => !get().parts.find((p) => p.uid === u)?.fitted);
  if (!uids.length) return;
  const items = despawn(uids);
  set((s) => ({ past: [...s.past, { type: 'remove', items }], future: [] }));
}

export function removeSelected() {
  const s = get().selected;
  if (s == null) return;
  if (get().parts.find((p) => p.uid === s)?.fitted) unfitPart(s);
  else removeParts([s]);
}

export function clearBench() {
  if (get().parts.some((p) => p.fitted)) {
    // The engine comes apart with everything else; this cannot be undone.
    kernel.clear();
    get().parts.forEach((p) => view.removePart(p.uid));
    set({ parts: [], selected: null, past: [], future: [], note: null });
    return;
  }
  removeParts(get().parts.map((p) => p.uid));
}

async function apply(entry: Entry, forward: boolean): Promise<Entry> {
  if ('uid' in entry) {
    const fit = (entry.type === 'fit') === forward;
    await (fit ? fitPart(entry.uid, false) : unfitPart(entry.uid, false));
    return entry;
  }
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
  set({ selected: uid, panel: uid == null ? 'engine' : 'part', note: null });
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

// ---------- the engine ----------

export function engineState(): EngineState | null {
  return kernel ? decodeState(kernel.snap.asm) : null;
}

/** Why a part cannot be fitted yet (the first part it needs that is missing), or null. */
export function fitProblem(slot: number): string | null {
  const info = engineInfo();
  const st = engineState();
  if (!info || !st) return 'The engine stand is not ready.';
  if (st.fitted[slot]) return 'Already fitted.';
  const need = info.slots[slot].needs.find((n) => !st.fitted[n]);
  return need == null ? null : `Fit the ${KIT[need].name.toLowerCase()} first.`;
}

/** Why a fitted part cannot come off yet (a part fitted on top of it), or null. */
export function unfitProblem(slot: number): string | null {
  const info = engineInfo();
  const st = engineState();
  if (!info || !st) return null;
  const on = info.slots.findIndex((g, i) => st.fitted[i] && g.needs.includes(slot));
  return on < 0 ? null : `Take off the ${KIT[on].name.toLowerCase()} first.`;
}

function quat(e: THREE.Euler): [number, number, number, number] {
  const q = new THREE.Quaternion().setFromEuler(e);
  return [q.x, q.y, q.z, q.w];
}

/** Where a part's kernel body sits once fitted, given the crank angle now. */
export function socketPose(slot: number): Pose {
  const info = engineInfo()!;
  const c = new THREE.Vector3(...info.center);
  const g = info.slots[slot];
  const alpha = THREE.MathUtils.degToRad(engineState()?.crank ?? 0);
  const r = info.stroke / 2, l = info.rod;
  const pin = new THREE.Vector3(-r * Math.sin(alpha), r * Math.cos(alpha), 0);
  const beta = Math.asin((-r / l) * Math.sin(alpha));
  const wrist = new THREE.Vector3(0, r * Math.cos(alpha) + l * Math.cos(beta), 0);
  const com = (s: number) => new THREE.Vector3(...info.pieces.get(s)!.com);
  switch (slot) {
    case SLOT.crankshaft: return { p: [c.x, c.y, c.z], q: [0, 0, 0, 1] };
    case SLOT.rod: {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), beta);
      const p = c.clone().add(pin).add(com(SLOT.rod).applyQuaternion(q));
      return { p: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w] };
    }
    case SLOT.piston: {
      const p = c.clone().add(wrist).add(com(SLOT.piston));
      return { p: [p.x, p.y, p.z], q: [0, 0, 0, 1] };
    }
    case SLOT.flywheel: {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), alpha).multiply(new THREE.Quaternion(...g.rot));
      return { p: [c.x + g.at[0], c.y + g.at[1], c.z + g.at[2]], q: [q.x, q.y, q.z, q.w] };
    }
    default:
      return { p: [c.x + g.at[0], c.y + g.at[1], c.z + g.at[2]], q: [...g.rot] };
  }
}

/** How close (m) a held part must come to its place on the engine to snap into it. */
/** How close (across the bench) the hand must bring a part to its socket for it to snap. */
const SNAP_RANGE = 0.1;
/** ... and how far above or below it. */
const SNAP_HEIGHT = 0.35;

/** ... or how close the pointer's line of sight must pass to it. */
const SNAP_AIM = 0.06;

/** The socket a held part would snap to. Parts often can't reach their socket bodily (a
 *  crankshaft held over the crankcase rests on top of it), so this goes by the hand holding
 *  the part, or by the pointer aiming at the socket on screen, not by the part itself. */
export function snapHint(uid: number, hand: THREE.Vector3, aim: THREE.Ray | null): SnapHint | null {
  const rec = get().parts.find((p) => p.uid === uid);
  if (!rec || rec.fitted || rec.spec.kit == null || fitProblem(rec.spec.kit)) return null;
  const s = socketPose(rec.spec.kit);
  const at = new THREE.Vector3(...s.p);
  const across = Math.hypot(hand.x - at.x, hand.z - at.z);
  if (across < SNAP_RANGE && Math.abs(hand.y - at.y) < SNAP_HEIGHT) return s;
  return aim && aim.distanceToPoint(at) < SNAP_AIM ? s : null;
}

const uidOf = (slot: number) => get().parts.find((p) => p.spec.kit === slot)?.uid;

/** Fit a loose kit part to the engine. */
export async function fitPart(uid: number, record = true): Promise<boolean> {
  const rec = get().parts.find((p) => p.uid === uid);
  if (!rec || rec.spec.kit == null || rec.fitted) return false;
  const slot = rec.spec.kit;
  const why = fitProblem(slot);
  if (why) {
    set({ note: why });
    return false;
  }
  const before = poseOf(rec.kid);
  kernel.remove([rec.kid]);
  const id = (await kernel.call('fo_asm_install', slot)) as number;
  if (id <= 0) {
    // Should not happen (we checked first): put the part back where it was.
    const { id: back } = await kernel.add(kernelCode(rec.spec), kernelParams(rec.spec), kernelDensity(rec.spec), surface(rec.spec), before ?? kitPose(slot));
    view.rebind(uid, back, false, false);
    set((s) => ({ parts: s.parts.map((p) => (p.uid === uid ? { ...p, kid: back } : p)), note: 'That part would not fit.' }));
    return false;
  }
  placeFitted(uid, slot, id);
  set((s) => ({
    parts: s.parts.map((p) => (p.uid === uid ? { ...p, kid: id, fitted: true } : p)),
    note: `${KIT[slot].name} fitted.`,
    ...(record ? { past: [...s.past, { type: 'fit' as const, uid }], future: [] } : {}),
  }));
  return true;
}

function placeFitted(uid: number, slot: number, id: number) {
  const info = engineInfo()!;
  const fixed = !info.slots[slot].moves;
  view.rebind(uid, id, fixed, true);
  const s = socketPose(slot);
  view.setPose(uid, s.p, s.q);
}

/** Take a part off the engine; it goes back to its place at the front of the bench. */
export async function unfitPart(uid: number, record = true): Promise<boolean> {
  const rec = get().parts.find((p) => p.uid === uid);
  if (!rec || rec.spec.kit == null || !rec.fitted) return false;
  const slot = rec.spec.kit;
  const why = unfitProblem(slot);
  if (why) {
    set({ note: why });
    return false;
  }
  const r = await kernel.list('fo_asm_remove', slot);
  if (r[0] !== 0) {
    set({ note: unfitProblem(slot) ?? 'That part will not come off yet.' });
    return false;
  }
  const pose = kitPose(slot);
  const { id, mass } = await kernel.add(kernelCode(rec.spec), kernelParams(rec.spec), kernelDensity(rec.spec), surface(rec.spec), pose);
  view.rebind(uid, id, false, false);
  view.setPose(uid, pose.p, pose.q);
  set((s) => ({
    parts: s.parts.map((p) => (p.uid === uid ? { ...p, kid: id, fitted: false, mass: mass ?? p.mass } : p)),
    note: `${KIT[slot].name} taken off.`,
    ...(record ? { past: [...s.past, { type: 'unfit' as const, uid }], future: [] } : {}),
  }));
  return true;
}

const restOffset: number[] = [];

/** A kit part's place in the tray at the front of the bench, resting on the bench. */
export function kitPose(slot: number): Pose {
  const k = KIT[slot];
  const e = k.lying === 'flat' ? new THREE.Euler(Math.PI / 2, 0, 0) : k.lying === 'side' ? new THREE.Euler(0, 0, Math.PI / 2) : new THREE.Euler();
  if (restOffset[slot] == null) {
    const m = partMesh(kitSpec(slot));
    m.quaternion.setFromEuler(e);
    m.updateMatrixWorld(true);
    restOffset[slot] = -new THREE.Box3().setFromObject(m).min.y;
    disposeObject(m);
  }
  const top = view.bench.topY;
  return { p: [k.tray[0], top + restOffset[slot] + 0.003, k.tray[1]], q: quat(e) };
}

/** Put any kit part that is not on the bench (or on the engine) back in the tray. */
export async function layoutKit() {
  const have = new Set(get().parts.filter((p) => p.spec.kit != null).map((p) => p.spec.kit));
  const items: Item[] = [];
  for (let slot = 0; slot < SLOTS; slot++) {
    if (have.has(slot)) continue;
    const uid = nextUid++;
    const pose = kitPose(slot);
    await spawn(uid, kitSpec(slot), pose);
    items.push({ uid, spec: kitSpec(slot), pose });
  }
  if (items.length) set((s) => ({ past: [...s.past, { type: 'add', items }], future: [] }));
}

/** Select a kit part, wherever it is. */
export function selectSlot(slot: number) {
  const u = uidOf(slot);
  if (u != null) select(u);
}

export function setControl(key: number, value: number) {
  kernel.call('fo_asm_set', key, value);
}

export function setCutaway(on: boolean) {
  set({ cutaway: on });
  view.setCutaway(on);
}

export { CONTROL };

// ---------- saving ----------

export interface Saved {
  v: 1 | 2;
  parts: { spec: PartSpec; pose: Pose; fitted?: boolean }[];
  units: Units;
  grid: boolean;
  cam?: CamState;
  engine?: { throttle: number; afr: number; advance: number; choke: boolean; brake: number; fuel: number };
  cutaway?: boolean;
  tutorial?: number | null;
}

export function saveState(): Saved {
  const s = get();
  const st = engineState();
  return {
    v: 2,
    parts: s.parts.map((p) => ({ spec: p.spec, pose: poseOf(p.kid) ?? { p: [0, 1, 0], q: [0, 0, 0, 1] }, fitted: p.fitted || undefined })),
    units: s.units,
    grid: s.grid,
    cam: view ? structuredClone(view.cad.goal) : undefined,
    engine: st ? { throttle: st.throttle, afr: st.afr, advance: st.advance, choke: st.choke, brake: st.brake, fuel: st.fuel } : undefined,
    cutaway: s.cutaway,
    tutorial: s.tutorial,
  };
}

export async function restore(d: Saved) {
  setUnits(d.units === 'in' ? 'in' : 'mm');
  setGrid(d.grid !== false);
  const fitted: { spec: PartSpec }[] = [];
  for (const p of d.parts ?? []) {
    if (specProblem(p.spec)) continue;
    if (p.fitted && p.spec.kit != null) {
      fitted.push(p);
      continue;
    }
    await spawn(nextUid++, p.spec, p.pose);
  }
  // Rebuild the engine in the order it goes together.
  fitted.sort((a, b) => a.spec.kit! - b.spec.kit!);
  for (const p of fitted) {
    const slot = p.spec.kit!;
    const id = (await kernel.call('fo_asm_install', slot)) as number;
    if (id <= 0) {
      await spawn(nextUid++, p.spec, kitPose(slot));
      continue;
    }
    const uid = nextUid++;
    const mass = await kernel.mass(kernelCode(p.spec), kernelParams(p.spec), kernelDensity(p.spec));
    view.addPart(uid, id, p.spec);
    set((s) => ({ parts: [...s.parts, { uid, kid: id, spec: p.spec, mass, fitted: true }] }));
    placeFitted(uid, slot, id);
  }
  const e = d.engine;
  if (e) {
    setControl(CONTROL.throttle, e.throttle);
    setControl(CONTROL.afr, e.afr);
    setControl(CONTROL.advance, e.advance);
    setControl(CONTROL.choke, e.choke ? 1 : 0);
    setControl(CONTROL.brake, e.brake);
  }
  setCutaway(d.cutaway !== false);
  set({ selected: null, past: [], future: [], booted: true, tutorial: d.tutorial === undefined ? 0 : d.tutorial });
}
