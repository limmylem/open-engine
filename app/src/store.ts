// Editor state and every action that changes the bench (all undoable where it matters).
import * as THREE from 'three';
import { create } from 'zustand';
import {
  applyDesign, CONTROL, cylOf, decodeState, DESIGN_PROBLEM, engineInfo, isStock, KIT, kindOf, loadEngineInfo, partName, SLOT, STOCK,
  type Design, type EngineState,
} from './engine/kit';
import type { KernelClient, MassProps } from './kernel/client';
import type { Pose } from './kernel/protocol';
import { extent, kernelCode, kernelDensity, kernelParams, kitExtent, kitSpec, materialByKey, specProblem, type PartSpec, type Units } from './parts/catalog';
import type { Bench3D, SnapHint, Tool } from './scene/bench3d';
import type { CamState } from './scene/camera';
import { disposeObject, partMesh } from './scene/parts';
import { compile, setMass, sizeOf } from './studio/library';
import type { PartDesign } from './studio/model';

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
  panel: 'engine' | 'part' | 'design';
  /** Counts design changes (so views of the kit refresh). */
  designs: number;
  /** What a click on the bench does: pick parts up, or measure with the tape. */
  tool: Tool;
  /** Snap to the grid and to 15° when placing, turning and measuring. */
  snap: boolean;
  /** The bench lamp: on or off, and how bright (1 = full). */
  lamp: { on: boolean; power: number };
  /** Designs saved from the Part Studio. */
  myParts: PartDesign[];
  /** Joints between parts (and the bench). */
  joints: JointRec[];
  /** Joint tool: origins picked so far, then the joint being set up. */
  jointPicks: JointPick[];
  jointDraft: JointDraft | null;
}

type V3 = [number, number, number];

/** 0 rigid, 1 revolute, 2 slider (the kernel's codes). */
export type JointKind = 0 | 1 | 2;
export const JOINT_NAMES = ['Rigid', 'Revolute', 'Slider'] as const;

export interface JointRec {
  /** Kernel joint id. */
  id: number;
  kind: JointKind;
  /** Part uids; 0 is the bench. */
  a: number;
  b: number;
  /** Anchor and axis in part a's body frame (the world's for the bench). */
  la: V3;
  axa: V3;
  /** Drive: rpm (revolute) or mm/s (slider), up to `max` N·m or N. */
  motor: { on: boolean; speed: number; max: number };
}

export interface JointPick {
  /** null: the bench. */
  uid: number | null;
  p: V3;
  axis: V3;
  kind: 'face' | 'round' | 'bench';
}

export interface JointDraft {
  a: JointPick;
  b: JointPick;
  /** Where part b was before the joint moved it. */
  from: Pose;
  kind: JointKind;
  flip: boolean;
  /** Along a's axis, m. */
  offset: number;
  /** About a's axis, degrees. */
  angle: number;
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
  designs: 0,
  tool: 'hand',
  snap: false,
  lamp: { on: true, power: 1 },
  myParts: [],
  joints: [],
  jointPicks: [],
  jointDraft: null,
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

/** A kernel body for a spec: stock from its shape and material, a kit part from its code, a
 *  Part Studio part from its built mesh (posed by its body frame, as snapshots report it). */
async function body(spec: PartSpec, pose: Pose, vel?: [number, number, number, number, number, number]): Promise<{ id: number; mass: MassProps | null }> {
  if (spec.design) {
    const c = await compile(spec.design);
    const r = await kernel.addMesh(c.verts, c.tris, materialByKey(spec.material).density, surface(spec), pose, true, vel);
    if (r.id && r.mass) setMass(c, r.mass);
    return { id: r.id, mass: c.mass };
  }
  return spec.kit != null
    ? kernel.addKit(spec.kit, surface(spec), pose, vel)
    : kernel.add(kernelCode(spec), kernelParams(spec), kernelDensity(spec), surface(spec), pose, vel);
}

/** The spec of a Part Studio part (it carries its design). */
export async function designSpec(d: PartDesign): Promise<PartSpec> {
  const c = await compile(d);
  return { name: d.name, kind: 2, dims: sizeOf(c.built), material: d.material, design: structuredClone(d) };
}

async function spawn(uid: number, spec: PartSpec, pose: Pose, vel?: [number, number, number, number, number, number]) {
  const { id, mass } = await body(spec, pose, vel);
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
  // The kernel dropped their joints with them.
  if (get().joints.some((j) => uids.includes(j.a) || uids.includes(j.b))) {
    set((s) => ({ joints: s.joints.filter((j) => !uids.includes(j.a) && !uids.includes(j.b)) }));
    regroup();
  }
  if (get().jointDraft || get().jointPicks.length) cancelJoint();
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
    set({ parts: [], selected: null, past: [], future: [], note: null, joints: [] });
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

export function setTool(tool: Tool) {
  if (tool !== 'joint' && (get().jointPicks.length || get().jointDraft)) cancelJoint();
  set({ tool });
  view.setTool(tool);
}

export function setSnap(snap: boolean) {
  set({ snap });
  view.setSnap(snap);
}

export function setLamp(on: boolean, power = get().lamp.power) {
  set({ lamp: { on, power } });
  view.setLamp(on, power);
}

/** A loose part the hand can turn with the ring or the keys (fitted parts move with the engine). */
export function turnable(uid: number): boolean {
  const r = get().parts.find((p) => p.uid === uid);
  return !!r && !r.fitted;
}

/** Turn the selected loose part a step about the vertical (15°, or 90° with Shift). */
export function turnSelected(deg: number) {
  view.turnSelected((deg * Math.PI) / 180);
}

export function tipSelected() {
  view.tipSelected();
}

/** A copy of the selected piece of stock, set down beside it (kit parts are one of each). */
export async function duplicateSelected(): Promise<number | null> {
  const rec = get().parts.find((p) => p.uid === get().selected);
  if (!rec || rec.spec.kit != null) return null;
  const at = poseOf(rec.kid);
  if (!at) return addPart(rec.spec);
  const step = Math.max(0.04, extent(rec.spec) + 0.02);
  return addPart(rec.spec, { p: [at.p[0] + step, at.p[1] + 0.01, at.p[2]], q: at.q });
}

export function focusSelected() {
  const s = get();
  const rec = s.parts.find((p) => p.uid === s.selected);
  view.focus(rec?.uid ?? null, rec ? extent(rec.spec) : 0);
}

// ---------- joints ----------

const v3 = (v: THREE.Vector3): V3 => [v.x, v.y, v.z];
const vec = (v: V3) => new THREE.Vector3(v[0], v[1], v[2]);

/** A part the joint tool can join: loose, and not one of the engine kit's (those fit to the stand). */
export function jointable(uid: number): boolean {
  const r = get().parts.find((p) => p.uid === uid);
  return !!r && !r.fitted && r.spec.kit == null;
}

const partName2 = (uid: number) => (uid === 0 ? 'the bench' : get().parts.find((p) => p.uid === uid)?.spec.name ?? 'a part');

/** The joint tool picked an origin: the first is on the part that stays put, the second on the one that moves. */
export function jointPick(o: { p: THREE.Vector3; axis: THREE.Vector3; kind: JointPick['kind'] }, uid: number | null) {
  const pick: JointPick = { uid, p: v3(o.p), axis: v3(o.axis), kind: o.kind };
  const picks = get().jointPicks;
  if (get().jointDraft) cancelJoint();
  if (!picks.length || get().jointDraft) {
    set({ jointPicks: [pick], note: null });
    view.setJointMarks([o]);
    return;
  }
  let [a, b] = [picks[0], pick];
  if (a.uid === b.uid) {
    set({ note: a.uid == null ? 'Pick a face on a part as well as the bench.' : 'Pick the second origin on a different part.' });
    return;
  }
  // The bench always stays put.
  if (b.uid == null) [a, b] = [b, a];
  const kid = get().parts.find((p) => p.uid === b.uid)?.kid;
  const from = kid != null ? poseOf(kid) : null;
  if (!from) return;
  const round = a.kind === 'round' || b.kind === 'round';
  set({ jointPicks: [a, b], jointDraft: { a, b, from, kind: round ? 1 : 0, flip: false, offset: 0, angle: 0 } });
  previewJoint();
}

/** Where part b goes for the draft: its origin onto a's, axes opposed (faces meet) or, flipped, aligned. */
function matePose(d: JointDraft): { pose: Pose; p: THREE.Vector3; axis: THREE.Vector3 } {
  const zA = vec(d.a.axis).normalize(), zB = vec(d.b.axis).normalize();
  const target = d.flip ? zA.clone() : zA.clone().negate();
  const R = new THREE.Quaternion().setFromAxisAngle(zA, (d.angle * Math.PI) / 180).multiply(new THREE.Quaternion().setFromUnitVectors(zB, target));
  const p = vec(d.a.p).addScaledVector(zA, d.offset);
  const x = vec(d.from.p).sub(vec(d.b.p)).applyQuaternion(R).add(p);
  const q = R.clone().multiply(new THREE.Quaternion(...d.from.q)).normalize();
  return { pose: { p: v3(x), q: [q.x, q.y, q.z, q.w] }, p, axis: zA };
}

const partOf = (uid: number | null) => (uid == null ? null : get().parts.find((p) => p.uid === uid) ?? null);

function previewJoint() {
  const d = get().jointDraft;
  const b = partOf(d?.b.uid ?? null);
  if (!d || !b) return;
  // While previewing, the two parts may overlap: they stop colliding with each other.
  const a = partOf(d.a.uid);
  const g = a ? groupOf(a.uid) || newGroup() : 0;
  if (a && g) {
    setGroup(a.uid, g);
    setGroup(b.uid, g);
  }
  const m = matePose(d);
  view.hold(b.kid, m.pose);
  // The two origins now meet: one mark where the joint will be.
  view.setJointMarks([{ p: m.p, axis: m.axis, kind: d.a.kind === 'round' ? 'round' : d.b.kind }]);
}

export function editJoint(patch: Partial<JointDraft>) {
  const d = get().jointDraft;
  if (!d) return;
  set({ jointDraft: { ...d, ...patch } });
  previewJoint();
}

export function cancelJoint() {
  const d = get().jointDraft;
  view.hold(null);
  const b = partOf(d?.b.uid ?? null);
  if (d && b) kernel.setState(b.kid, d.from);
  set({ jointPicks: [], jointDraft: null });
  view.setJointMarks([]);
  regroup();
}

/** Make the drafted joint: part b moves into place and the kernel joins the two. */
export async function makeJoint(): Promise<number | null> {
  const d = get().jointDraft;
  const a = partOf(d?.a.uid ?? null), b = partOf(d?.b.uid ?? null);
  if (!d || !b) return null;
  const { pose, p, axis } = matePose(d);
  view.hold(null);
  kernel.setState(b.kid, pose);
  const id = (await kernel.call('fo_joint_add', d.kind, a?.kid ?? 0, b.kid, p.x, p.y, p.z, axis.x, axis.y, axis.z)) as number;
  set({ jointPicks: [], jointDraft: null });
  view.setJointMarks([]);
  if (!id) {
    set({ note: 'The kernel could not make that joint.' });
    regroup();
    return null;
  }
  const local = toLocal(a?.kid ?? 0, p, axis);
  const rec: JointRec = { id, kind: d.kind, a: a?.uid ?? 0, b: b.uid, la: local.p, axa: local.axis, motor: { on: false, speed: d.kind === 2 ? 50 : 300, max: d.kind === 2 ? 50 : 5 } };
  set((s) => ({ joints: [...s.joints, rec], note: `${JOINT_NAMES[d.kind]} joint: ${partName2(rec.b)} to ${partName2(rec.a)}.` }));
  regroup();
  setTool('hand');
  select(b.uid);
  return id;
}

/** A world point and axis in a body's own frame (the world's for the bench, kid 0). */
function toLocal(kid: number, p: THREE.Vector3, axis: THREE.Vector3): { p: V3; axis: V3 } {
  const f = kid ? view.bodyFrame(kid) : null;
  if (!f) return { p: v3(p), axis: v3(axis) };
  const inv = f.q.clone().invert();
  return { p: v3(p.clone().sub(f.p).applyQuaternion(inv)), axis: v3(axis.clone().applyQuaternion(inv)) };
}

/** Fix the selected part to the bench where it is. */
export async function groundSelected() {
  const r = partOf(get().selected);
  if (!r || !jointable(r.uid)) return;
  const at = poseOf(r.kid);
  if (!at) return;
  const id = (await kernel.call('fo_joint_add', 0, 0, r.kid, ...at.p, 0, 1, 0)) as number;
  if (!id) return;
  set((s) => ({ joints: [...s.joints, { id, kind: 0, a: 0, b: r.uid, la: at.p, axa: [0, 1, 0], motor: { on: false, speed: 0, max: 0 } }] }));
}

export async function removeJoint(id: number) {
  await kernel.call('fo_joint_remove', id);
  set((s) => ({ joints: s.joints.filter((j) => j.id !== id) }));
  regroup();
}

/** Drive a joint: rpm for a revolute joint, mm/s for a slider, up to max N·m or N. */
export function setMotor(id: number, motor: JointRec['motor']) {
  const j = get().joints.find((x) => x.id === id);
  if (!j) return;
  const speed = j.kind === 2 ? motor.speed / 1000 : (motor.speed * Math.PI) / 30;
  // The limit first: while a joint has no motor the kernel keeps no speed for it.
  void kernel.call('fo_joint_set', id, 1, motor.on ? Math.max(0, motor.max) : 0);
  void kernel.call('fo_joint_set', id, 0, speed);
  set((s) => ({ joints: s.joints.map((x) => (x.id === id ? { ...x, motor } : x)) }));
}

// Collision groups: parts joined together (directly or through others) do not collide with each other.
const groups = new Map<number, number>();
let groupSeq = 1000;
const groupOf = (uid: number) => groups.get(uid) ?? 0;
const newGroup = () => ++groupSeq;

function setGroup(uid: number, g: number) {
  if (groupOf(uid) === g) return;
  const r = partOf(uid);
  if (!r) return;
  groups.set(uid, g);
  void kernel.call('fo_set_group', r.kid, g);
}

/** Recompute the groups from the joints: one per set of joined parts. */
function regroup() {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    while (parent.get(x) !== undefined && parent.get(x) !== x) x = parent.get(x)!;
    return x;
  };
  for (const j of get().joints) {
    if (!j.a) continue;
    for (const u of [j.a, j.b]) if (!parent.has(u)) parent.set(u, u);
    parent.set(find(j.a), find(j.b));
  }
  const ids = new Map<number, number>();
  for (const u of [...groups.keys(), ...parent.keys()]) {
    if (!parent.has(u)) {
      setGroup(u, 0);
      continue;
    }
    const root = find(u);
    if (!ids.has(root)) ids.set(root, groupOf(root) || groupOf(u) || newGroup());
    setGroup(u, ids.get(root)!);
  }
}

// ---------- the engine ----------

export function engineState(): EngineState | null {
  return kernel ? decodeState(kernel.snap.asm) : null;
}

/** Why a part cannot be fitted yet (the first part it needs that is missing), or null. */
export function fitProblem(code: number): string | null {
  const info = engineInfo();
  const st = engineState();
  if (!info || !st) return 'The engine stand is not ready.';
  if (!info.slots[code]) return 'That part is not in this engine’s kit.';
  if (st.fitted[code]) return 'Already fitted.';
  const need = info.slots[code].needs.find((n) => !st.fitted[n]);
  return need == null ? null : `Fit the ${partName(need).toLowerCase()} first.`;
}

/** Why a fitted part cannot come off yet (a part fitted on top of it), or null. */
export function unfitProblem(code: number): string | null {
  const info = engineInfo();
  const st = engineState();
  if (!info || !st) return null;
  const on = info.codes.find((c) => st.fitted[c] && info.slots[c].needs.includes(code));
  return on == null ? null : `Take off the ${partName(on).toLowerCase()} first.`;
}

function quat(e: THREE.Euler): [number, number, number, number] {
  const q = new THREE.Quaternion().setFromEuler(e);
  return [q.x, q.y, q.z, q.w];
}

const Z = new THREE.Vector3(0, 0, 1);

/** Where a part's kernel body sits once fitted, given the crank angle now (as the kernel's
 *  `Assembly::socket` works it out). */
export function socketPose(code: number): Pose {
  const info = engineInfo()!;
  const c = new THREE.Vector3(...info.center);
  const g = info.slots[code];
  const kind = kindOf(code);
  const alpha = THREE.MathUtils.degToRad(engineState()?.crank ?? 0);
  const f = info.frames[Math.min(cylOf(code), info.frames.length - 1)];
  const r = info.stroke / 2, l = info.rod;
  const th = alpha + f.pin - f.angle;
  const turn = new THREE.Quaternion().setFromAxisAngle(Z, f.angle);
  const dz = new THREE.Vector3(0, 0, f.z);
  const beta = Math.asin((-r / l) * Math.sin(th));
  const com = (k: number) => new THREE.Vector3(...info.pieces.get(k)!.com);
  const out = (p: THREE.Vector3, q: THREE.Quaternion): Pose => ({ p: [p.x, p.y, p.z], q: [q.x, q.y, q.z, q.w] });
  switch (kind) {
    case SLOT.crankshaft: return { p: [c.x, c.y, c.z], q: [0, 0, 0, 1] };
    case SLOT.rod: {
      const pin = new THREE.Vector3(-r * Math.sin(th), r * Math.cos(th), 0).applyQuaternion(turn).add(dz);
      const q = turn.clone().multiply(new THREE.Quaternion().setFromAxisAngle(Z, beta));
      return out(c.clone().add(pin).add(com(SLOT.rod).applyQuaternion(q)), q);
    }
    case SLOT.piston: {
      const wrist = new THREE.Vector3(0, r * Math.cos(th) + l * Math.cos(beta), 0).applyQuaternion(turn).add(dz);
      return out(c.clone().add(wrist).add(com(SLOT.piston).applyQuaternion(turn)), turn);
    }
    case SLOT.flywheel: {
      const q = new THREE.Quaternion().setFromAxisAngle(Z, alpha).multiply(new THREE.Quaternion(...g.rot));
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

const uidOf = (code: number) => get().parts.find((p) => p.spec.kit === code)?.uid;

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
    const { id: back } = await body(rec.spec, before ?? kitPose(slot));
    view.rebind(uid, back, false, false);
    set((s) => ({ parts: s.parts.map((p) => (p.uid === uid ? { ...p, kid: back } : p)), note: 'That part would not fit.' }));
    return false;
  }
  placeFitted(uid, slot, id);
  set((s) => ({
    parts: s.parts.map((p) => (p.uid === uid ? { ...p, kid: id, fitted: true } : p)),
    note: `${partName(slot)} fitted.`,
    ...(record ? { past: [...s.past, { type: 'fit' as const, uid }], future: [] } : {}),
  }));
  return true;
}

function placeFitted(uid: number, slot: number, id: number) {
  const info = engineInfo()!;
  const fixed = !info.slots[slot]?.moves;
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
  const { id, mass } = await body(rec.spec, pose);
  view.rebind(uid, id, false, false);
  view.setPose(uid, pose.p, pose.q);
  set((s) => ({
    parts: s.parts.map((p) => (p.uid === uid ? { ...p, kid: id, fitted: false, mass: mass ?? p.mass } : p)),
    note: `${partName(slot)} taken off.`,
    ...(record ? { past: [...s.past, { type: 'unfit' as const, uid }], future: [] } : {}),
  }));
  return true;
}

/** How each kit part lies in the tray: its orientation, and its resting box (half-extents
 *  across the bench, the height of its origin above its lowest point, and the box's centre
 *  from its origin), by code. Emptied when the design changes. */
let resting = new Map<number, { e: THREE.Euler; lift: number; hx: number; hz: number; cx: number; cz: number }>();

function rest(code: number) {
  let r = resting.get(code);
  if (!r) {
    const k = KIT[kindOf(code)];
    const e = k.lying === 'flat' ? new THREE.Euler(Math.PI / 2, 0, 0) : k.lying === 'side' ? new THREE.Euler(0, 0, Math.PI / 2) : new THREE.Euler();
    const m = partMesh(kitSpec(code));
    m.quaternion.setFromEuler(e);
    m.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(m);
    disposeObject(m);
    r = { e, lift: -b.min.y, hx: (b.max.x - b.min.x) / 2, hz: (b.max.z - b.min.z) / 2, cx: (b.max.x + b.min.x) / 2, cz: (b.max.z + b.min.z) / 2 };
    resting.set(code, r);
  }
  return r;
}

/** Where each part of a kit other than the stock single's lies (x, z of its origin), packed
 *  in rows across the front of the bench in build order, and half the kit's width. */
let packed: { at: Map<number, [number, number]>; span: number } | null = null;

function pack(): { at: Map<number, [number, number]>; span: number } {
  if (packed) return packed;
  const info = engineInfo()!;
  const gap = 0.025, z0 = 0.03, deepest = 0.56;
  let best: { at: Map<number, [number, number]>; span: number } | null = null;
  for (const width of [0.84, 1.1, 1.4, 1.8]) {
    const at = new Map<number, [number, number]>();
    let row: number[] = [], rowW = 0, z = z0;
    const flush = () => {
      const d = Math.max(...row.map((c) => rest(c).hz));
      let x = -rowW / 2;
      for (const c of row) {
        const r = rest(c);
        at.set(c, [x + r.hx - r.cx, z + d - r.cz]);
        x += 2 * r.hx + gap;
      }
      z += 2 * d + gap;
      row = [];
      rowW = 0;
    };
    for (const c of info.codes) {
      const w = 2 * rest(c).hx;
      if (row.length && rowW + gap + w > width) flush();
      rowW += (row.length ? gap : 0) + w;
      row.push(c);
    }
    if (row.length) flush();
    best = { at, span: width / 2 };
    if (z - gap <= deepest) break;
  }
  packed = best!;
  return packed;
}

/** Half the width of the kit as it is laid out, m. */
export function kitSpan(): number {
  const info = engineInfo();
  return !info || isStock(info.design) ? 0.42 : pack().span;
}

/** A kit part's place in the tray at the front of the bench, resting on the bench. */
export function kitPose(code: number): Pose {
  const info = engineInfo()!;
  const r = rest(code);
  const [x, z] = isStock(info.design) ? KIT[kindOf(code)].tray : pack().at.get(code) ?? [0, 0.3];
  const top = view.bench.topY;
  return { p: [x, top + r.lift + 0.003, z], q: quat(r.e) };
}

/** Kit layout and redesigns run one at a time: one started while another is still spawning
 *  parts would lay out a second kit, or keep parts drawn for the old design. */
let kitJobs: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = kitJobs.then(job, job);
  kitJobs = run.catch(() => undefined);
  return run;
}

/** Put any kit part that is not on the bench (or on the engine) back in the tray. */
export const layoutKit = () => oneAtATime(layoutKitNow);

async function layoutKitNow() {
  const info = engineInfo();
  if (!info) return;
  const have = new Set(get().parts.filter((p) => p.spec.kit != null).map((p) => p.spec.kit));
  const items: Item[] = [];
  for (const code of info.codes) {
    if (have.has(code)) continue;
    const uid = nextUid++;
    const pose = kitPose(code);
    await spawn(uid, kitSpec(code), pose);
    items.push({ uid, spec: kitSpec(code), pose });
  }
  if (items.length) set((s) => ({ past: [...s.past, { type: 'add', items }], future: [] }));
}

/** The design the engine stand builds now. */
export const currentDesign = (): Design => engineInfo()?.design ?? STOCK;

/** Build a new engine: every kit part leaves the bench (the engine comes apart), the stand
 *  takes the new design, and its kit is laid out. Returns why the design can't be built, or
 *  null. Not undoable. */
export const setDesign = (d: Design, lay = true): Promise<string | null> => oneAtATime(() => setDesignNow(d, lay));

async function setDesignNow(d: Design, lay: boolean): Promise<string | null> {
  const kitUids = get().parts.filter((p) => p.spec.kit != null).map((p) => p.uid);
  const code = await applyDesign(kernel, d);
  if (code !== 0) return DESIGN_PROBLEM[code] ?? 'That engine can’t be built.';
  // The kernel took the fitted parts off and out of the world; the loose ones go too.
  const recs = get().parts.filter((p) => kitUids.includes(p.uid));
  kernel.remove(recs.filter((r) => !r.fitted).map((r) => r.kid));
  recs.forEach((r) => view.removePart(r.uid));
  set((s) => ({
    parts: s.parts.filter((p) => !kitUids.includes(p.uid)),
    selected: s.selected != null && kitUids.includes(s.selected) ? null : s.selected,
    past: [],
    future: [],
  }));
  resting = new Map();
  packed = null;
  kitExtent.length = 0;
  const info = await loadEngineInfo(kernel);
  view.setEngine(info);
  view.setKitSpan(kitSpan());
  if (lay) await layoutKitNow();
  set({ past: [], future: [], designs: get().designs + 1 });
  return null;
}

/** Select a kit part, wherever it is. */
export function selectSlot(slot: number) {
  const u = uidOf(slot);
  if (u != null) select(u);
}

export function setControl(key: number, value: number) {
  kernel.call('fo_asm_set', key, value);
}

export { isStock, STOCK };

export function setCutaway(on: boolean) {
  set({ cutaway: on });
  view.setCutaway(on);
}

export { CONTROL };

// ---------- saving ----------

export interface Saved {
  v: 1 | 2 | 3;
  parts: { spec: PartSpec; pose: Pose; fitted?: boolean }[];
  units: Units;
  grid: boolean;
  cam?: CamState;
  engine?: { throttle: number; afr: number; advance: number; choke: boolean; brake: number; fuel: number; governor?: boolean };
  /** The engine's design (v3; earlier saves are the stock single). */
  design?: Design;
  cutaway?: boolean;
  tutorial?: number | null;
  snap?: boolean;
  lamp?: { on: boolean; power: number };
  /** Designs saved from the Part Studio (the cabinet's “My parts”). */
  myParts?: PartDesign[];
  /** Joints, by index into `parts` (−1 = the bench). */
  joints?: { a: number; b: number; kind: JointKind; la: V3; axa: V3; motor: JointRec['motor'] }[];
}

export function saveState(): Saved {
  const s = get();
  const st = engineState();
  return {
    v: 3,
    design: engineInfo()?.design,
    parts: s.parts.map((p) => ({ spec: p.spec, pose: poseOf(p.kid) ?? { p: [0, 1, 0], q: [0, 0, 0, 1] }, fitted: p.fitted || undefined })),
    units: s.units,
    grid: s.grid,
    cam: view ? structuredClone(view.cad.goal) : undefined,
    engine: st ? { throttle: st.throttle, afr: st.afr, advance: st.advance, choke: st.choke, brake: st.brake, fuel: st.fuel, governor: st.governor } : undefined,
    cutaway: s.cutaway,
    tutorial: s.tutorial,
    snap: s.snap || undefined,
    lamp: s.lamp.on && s.lamp.power === 1 ? undefined : s.lamp,
    myParts: s.myParts.length ? s.myParts : undefined,
    joints: s.joints.length
      ? s.joints.map((j) => ({ a: j.a ? s.parts.findIndex((p) => p.uid === j.a) : -1, b: s.parts.findIndex((p) => p.uid === j.b), kind: j.kind, la: j.la, axa: j.axa, motor: j.motor }))
          .filter((j) => j.b >= 0 && (j.a >= 0 || j.a === -1))
      : undefined,
  };
}

export async function restore(d: Saved) {
  setUnits(d.units === 'in' ? 'in' : 'mm');
  if (Array.isArray(d.myParts)) set({ myParts: d.myParts.filter((x) => x && typeof x.id === 'string' && Array.isArray(x.features)) });
  setGrid(d.grid !== false);
  setSnap(!!d.snap);
  if (d.lamp) setLamp(!!d.lamp.on, Math.min(1.5, Math.max(0.1, Number(d.lamp.power) || 1)));
  // The stand takes the saved design first, so the kit's parts exist to put back.
  if (d.design && JSON.stringify(d.design) !== JSON.stringify(currentDesign())) {
    if (await setDesign(d.design, false)) await setDesign(STOCK, false);
  }
  view.setKitSpan(kitSpan());
  const fitted: { spec: PartSpec }[] = [];
  /** Saved index → uid, for putting joints back. */
  const uidAt = new Map<number, number>();
  for (const [i, p] of (d.parts ?? []).entries()) {
    if (specProblem(p.spec)) continue;
    if (p.spec.design) {
      // A Part Studio part is rebuilt from its design; one that no longer builds is left out.
      const uid = nextUid++;
      if (await spawn(uid, p.spec, p.pose).catch((e) => set({ note: e instanceof Error ? e.message : String(e) }))) uidAt.set(i, uid);
      continue;
    }
    if (!p.fitted && p.spec.kit == null) uidAt.set(i, nextUid);
    if (p.fitted && p.spec.kit != null) {
      fitted.push(p);
      continue;
    }
    await spawn(nextUid++, p.spec, p.pose);
  }
  // Rebuild the engine in the order it goes together.
  const order = engineInfo()!.codes;
  fitted.sort((a, b) => order.indexOf(a.spec.kit!) - order.indexOf(b.spec.kit!));
  for (const p of fitted) {
    const slot = p.spec.kit!;
    const id = (await kernel.call('fo_asm_install', slot)) as number;
    if (id <= 0) {
      await spawn(nextUid++, p.spec, kitPose(slot));
      continue;
    }
    const uid = nextUid++;
    const m = await kernel.list('fo_asm_mass', slot);
    const mass = m.length === 8 ? m : null;
    view.addPart(uid, id, p.spec);
    set((s) => ({ parts: [...s.parts, { uid, kid: id, spec: p.spec, mass, fitted: true }] }));
    placeFitted(uid, slot, id);
  }
  // Joints: put each pair back exactly as saved, then join them as they lie.
  for (const j of d.joints ?? []) {
    const b = uidAt.get(j.b), a = j.a === -1 ? 0 : uidAt.get(j.a);
    const rb = b != null ? partOf(b) : null, ra = a ? partOf(a) : null;
    if (!rb || a == null || (a && !ra)) continue;
    kernel.setState(rb.kid, d.parts[j.b].pose);
    if (ra) kernel.setState(ra.kid, d.parts[j.a].pose);
    let p = vec(j.la), axis = vec(j.axa);
    if (ra) {
      const pa = d.parts[j.a].pose, q = new THREE.Quaternion(...pa.q);
      p = p.applyQuaternion(q).add(vec(pa.p));
      axis = axis.applyQuaternion(q);
    }
    const id = (await kernel.call('fo_joint_add', j.kind, ra?.kid ?? 0, rb.kid, p.x, p.y, p.z, axis.x, axis.y, axis.z)) as number;
    if (!id) continue;
    const motor = j.motor ?? { on: false, speed: 0, max: 0 };
    set((s) => ({ joints: [...s.joints, { id, kind: j.kind, a, b: rb.uid, la: j.la, axa: j.axa, motor }] }));
    if (motor.on) setMotor(id, motor);
  }
  regroup();
  const e = d.engine;
  if (e) {
    setControl(CONTROL.throttle, e.throttle);
    setControl(CONTROL.afr, e.afr);
    setControl(CONTROL.advance, e.advance);
    setControl(CONTROL.choke, e.choke ? 1 : 0);
    setControl(CONTROL.brake, e.brake);
    setControl(CONTROL.governor, e.governor ? 1 : 0);
  }
  setCutaway(d.cutaway !== false);
  set({ selected: null, past: [], future: [], tutorial: d.tutorial === undefined ? 0 : d.tutorial });
}
