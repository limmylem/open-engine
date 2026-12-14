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
import { compile, compiledOf, designKey, setMass, sizeOf } from './studio/library';
import { CYL_PROBLEMS, decodeProbe, fromBreath, measureCylinder, toBreath, type Breath, type Measured, type Probe, type Solid } from './engine/player';
import { BLOCK_BASE, CRANK_THROW, fromTemplate, PISTON_CROWN, ROD_LENGTH, type PartDesign } from './studio/model';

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
  /** Cylinders the player made from their own parts, and one being drafted. */
  cyls: CylRec[];
  cylDraft: CylDraft | null;
  /** The player's starter is turning their crank. */
  cranking: boolean;
  /** Brake loads on main bearings, N·m by joint id. */
  loads: Record<number, number>;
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
  /** Friction, damping and slider travel the player set (else the kernel's defaults). */
  props?: JointProps;
}

export interface JointProps {
  /** N·m (revolute) or N (slider). */
  friction?: number;
  /** N·m per rad/s, or N per m/s. */
  damping?: number;
  /** Slider travel from where it was made, m (null: no stop). */
  lo?: number | null;
  hi?: number | null;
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
  cyls: [],
  cylDraft: null,
  cranking: false,
  loads: {},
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
  // A new body is in no group yet, even under a uid that was (a part rebuilt in place).
  groups.delete(uid);
  view.addPart(uid, id, spec);
  view.setPose(uid, pose.p, pose.q);
  const rec: PartRec = { uid, kid: id, spec, mass };
  set((s) => ({ parts: [...s.parts, rec] }));
  return rec;
}

function despawn(uids: number[]): Item[] {
  const recs = get().parts.filter((p) => uids.includes(p.uid));
  for (const c of get().cyls) if ([c.piston, ...c.parts].some((u) => uids.includes(u))) void removeCylinder(c.id);
  if (get().cylDraft && uids.includes(get().cylDraft!.piston)) set({ cylDraft: null });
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

/** Put a Part Studio design on the bench with its design frame (metres) at `at` in the world.
 *  Returns its uid and its body's pose. */
export async function placeDesignAt(d: PartDesign, at: THREE.Matrix4): Promise<{ uid: number; pose: Pose } | null> {
  const spec = await designSpec(d);
  const c = await compile(d);
  if (!c.frame) {
    const m = await kernel.meshMass(c.verts, c.tris, materialByKey(d.material).density);
    if (m) setMass(c, m);
  }
  if (!c.frame) return null;
  const body = at.clone().multiply(new THREE.Matrix4().compose(c.frame.com, c.frame.q, new THREE.Vector3(1, 1, 1)));
  const p = new THREE.Vector3(), q = new THREE.Quaternion();
  body.decompose(p, q, new THREE.Vector3());
  const pose: Pose = { p: v3(p), q: [q.x, q.y, q.z, q.w] };
  const uid = await addPart(spec, pose);
  return uid == null ? null : { uid, pose };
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
    set({ parts: [], selected: null, past: [], future: [], note: null, joints: [], cyls: [], cylDraft: null, cranking: false });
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
  await syncJoint(id);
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

/** Where a joint is fixed in each of its bodies, as the kernel holds it. */
interface JointFrame { la: V3; axa: V3; lb: V3; axb: V3 }

async function jointFrame(id: number): Promise<JointFrame | null> {
  const v = await kernel.list('fo_joint_info', id);
  if (v.length < 21) return null;
  return { la: [v[9], v[10], v[11]], axa: [v[12], v[13], v[14]], lb: [v[15], v[16], v[17]], axb: [v[18], v[19], v[20]] };
}

/**
 * Keep a joint's record of its anchor in part a as the kernel made it, from where the bodies
 * really were, not where the app last drew them: a joint made again from the record (on load,
 * or when a part is rebuilt) then sits exactly where it was.
 */
async function syncJoint(id: number) {
  const f = await jointFrame(id);
  if (f) set((s) => ({ joints: s.joints.map((j) => (j.id === id ? { ...j, la: f.la, axa: f.axa } : j)) }));
}

/** Fix the selected part to the bench where it is. */
export const groundSelected = () => groundPart(get().selected);

export async function groundPart(uid: number | null) {
  const r = partOf(uid);
  if (!r || !jointable(r.uid)) return;
  const at = poseOf(r.kid);
  if (!at) return;
  const id = (await kernel.call('fo_joint_add', 0, 0, r.kid, ...at.p, 0, 1, 0)) as number;
  if (!id) return;
  set((s) => ({ joints: [...s.joints, { id, kind: 0, a: 0, b: r.uid, la: at.p, axa: [0, 1, 0], motor: { on: false, speed: 0, max: 0 } }] }));
  await syncJoint(id);
}

export async function removeJoint(id: number) {
  // A cylinder whose train it was stops being one.
  for (const c of get().cyls) if (Object.values(c.joints).includes(id)) await removeCylinder(c.id);
  await kernel.call('fo_joint_remove', id);
  set((s) => ({ joints: s.joints.filter((j) => j.id !== id) }));
  regroup();
}

/** A joint's friction, damping and (slider) travel stops. */
export function setJointProps(id: number, patch: JointProps) {
  const j = get().joints.find((x) => x.id === id);
  if (!j) return;
  applyJointProps(id, patch);
  set((s) => ({ joints: s.joints.map((x) => (x.id === id ? { ...x, props: { ...x.props, ...patch } } : x)) }));
}

function applyJointProps(id: number, p: JointProps) {
  if (p.friction != null) void kernel.call('fo_joint_set', id, 3, Math.max(0, p.friction));
  if (p.damping != null) void kernel.call('fo_joint_set', id, 4, Math.max(0, p.damping));
  if (p.lo !== undefined) void kernel.call('fo_joint_set', id, 6, p.lo ?? NaN);
  if (p.hi !== undefined) void kernel.call('fo_joint_set', id, 7, p.hi ?? NaN);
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

// ---------- cylinders made from the player's own parts ----------

/** A cylinder's driver controls. */
export interface CylCtl {
  throttle: number;
  afr: number;
  advance: number;
  ignition: boolean;
  choke: boolean;
}

export const CYL_CTL: CylCtl = { throttle: 0.3, afr: 13, advance: 20, ignition: true, choke: false };

export interface CylRec {
  /** The kernel's engine id. */
  id: number;
  piston: number;
  /** The rod and the crank, then the parts that close the chamber. */
  parts: number[];
  housing: number[];
  /** The train's joints (kernel ids). */
  joints: { slide: number; wrist: number; pin: number; main: number };
  /** `fo_cyl_add`'s input after the piston: kept to save the cylinder and make it again. */
  input: number[];
  made: { stroke: number; swept: number; clearance: number; cr: number; phase: number };
  ctl: CylCtl;
  /** How it was measured, for the inspector. */
  bore: number;
  rodLen: number;
  offset: number;
}

export interface CylDraft {
  piston: number;
  busy: boolean;
  problem: string | null;
  probe: Probe | null;
  m: Measured | null;
  /** The crown centre in the piston's own frame. */
  crownLocal: V3 | null;
  breath: Breath | null;
  friction: boolean;
  /** Chamber wall temperature to start from, °C. */
  wallC: number;
}

/** A Part Studio part's solid where its body lies now. */
function solidOf(r: PartRec): Solid | null {
  const c = r.spec.design ? compiledOf(r.spec.design) : undefined;
  const st = kernel.snap.bodies.get(r.kid);
  if (!c?.frame || !st) return null;
  const body = new THREE.Matrix4().compose(new THREE.Vector3(...st.p), new THREE.Quaternion(...st.q), new THREE.Vector3(1, 1, 1));
  const design = new THREE.Matrix4().compose(c.frame.com, c.frame.q, new THREE.Vector3(1, 1, 1)).invert();
  return { uid: r.uid, name: r.spec.name, verts: c.verts, tris: c.tris, toWorld: body.multiply(design) };
}

/** Parts held still: rigidly joined to the bench, directly or through other such parts. */
export function fixedParts(): Set<number> {
  const fixed = new Set<number>([0]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const j of get().joints) {
      if (j.kind !== 0) continue;
      for (const [x, y] of [[j.a, j.b], [j.b, j.a]]) {
        if (fixed.has(x) && !fixed.has(y)) {
          fixed.add(y);
          grew = true;
        }
      }
    }
  }
  fixed.delete(0);
  return fixed;
}

const kidToUid = (kid: number) => get().parts.find((p) => p.kid === kid)?.uid ?? 0;

/** Can this part be a piston? It needs to be a Part Studio part on a slider. */
export function pistonCandidate(uid: number): boolean {
  const r = partOf(uid);
  return !!r?.spec.design && get().joints.some((j) => j.kind === 2 && j.b === uid) && !get().cyls.some((c) => c.piston === uid);
}

/** Wait (a little) for a snapshot that has all these bodies in it. */
async function snapWith(kids: number[]) {
  for (let i = 0; i < 100 && !kids.every((k) => kernel.snap.bodies.has(k)); i++) await new Promise((r) => setTimeout(r, 20));
}

/** Find the crank train behind a piston and measure its cylinder from the solids. */
export async function draftCylinder(uid: number) {
  const r = partOf(uid);
  if (!r) return;
  const base: CylDraft = { piston: uid, busy: true, problem: null, probe: null, m: null, crownLocal: null, breath: null, friction: true, wallC: 120 };
  set({ cylDraft: base });
  const fail = (problem: string) => set({ cylDraft: { ...base, busy: false, problem } });
  if (!r.spec.design) return fail('The piston must be a Part Studio part, so its shape can be measured.');
  const probe = decodeProbe(await kernel.list('fo_cyl_probe', r.kid));
  if (typeof probe === 'number') return fail(CYL_PROBLEMS[probe] ?? `The kernel can’t use this train (problem ${probe}).`);
  // Every solid as one snapshot has it, so they agree with each other (parts just made may
  // not be in one yet).
  await snapWith(get().parts.filter((p) => p.spec.design).map((p) => p.kid));
  const moving = new Set([r.kid, probe.rod, probe.crank]);
  const piston = solidOf(r);
  const st = kernel.snap.bodies.get(r.kid);
  if (!piston || !st) return fail('The piston has not been built yet: try again in a moment.');
  const others = get().parts.filter((p) => p.spec.design && !moving.has(p.kid)).map(solidOf).filter((x): x is Solid => !!x);
  let m: Measured | string;
  try {
    m = await measureCylinder(piston, others, probe);
  } catch (e) {
    m = `The chamber could not be measured: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (get().cylDraft?.piston !== uid) return;
  if (typeof m === 'string') return set({ cylDraft: { ...base, busy: false, probe, problem: m } });
  const fixed = fixedParts();
  const loose = m.heads.filter((h) => !fixed.has(h));
  if (loose.length) {
    const names = loose.map((h) => partOf(h)?.spec.name ?? 'a part').join(', ');
    return set({ cylDraft: { ...base, busy: false, probe, m, problem: `The head (${names}) must be held still: ground it, or join it rigidly to something grounded.` } });
  }
  const q = new THREE.Quaternion(...st.q).invert();
  const crownLocal = v3(m.crown.clone().sub(new THREE.Vector3(...st.p)).applyQuaternion(q));
  const breath = toBreath(await kernel.list('fo_cyl_breathing', m.bore, probe.stroke));
  set({ cylDraft: { ...base, busy: false, probe, m, crownLocal, breath } });
}

export function editCylDraft(patch: Partial<CylDraft>) {
  const d = get().cylDraft;
  if (d) set({ cylDraft: { ...d, ...patch } });
}

export const cancelCylDraft = () => set({ cylDraft: null });

/** The draft's compression ratio, from its measurements (the kernel works it out again when it makes it). */
export function draftFigures(d: CylDraft): { swept: number; clearance: number; cr: number } | null {
  if (!d.m || !d.probe) return null;
  const area = Math.PI * (d.m.bore / 2) ** 2;
  const swept = area * d.probe.stroke;
  const clearance = d.m.volume - area * d.probe.toTdc;
  return { swept, clearance, cr: (swept + clearance) / clearance };
}

/** Make the drafted cylinder: the kernel takes the piston, the train and the gas from here. */
export async function makeCylinder(): Promise<number | null> {
  const d = get().cylDraft;
  const r = partOf(d?.piston ?? null);
  if (!d || !r || !d.m || !d.probe || !d.crownLocal || !d.breath) return null;
  const input = [...d.crownLocal, ...v3(d.m.head), d.m.chamber, d.m.bore, d.friction ? 1 : 0, ...fromBreath(d.breath), 2.0, d.wallC + 273.15];
  return addCylinder(r, input, d.probe, d.m.housing, CYL_CTL, d.m.bore);
}

async function addCylinder(r: PartRec, input: number[], probe: Probe, housing: number[], ctl: CylCtl, bore: number): Promise<number | null> {
  const res = await kernel.cylAdd([r.kid, ...input]);
  if (!(res[0] > 0)) {
    const code = -res[0];
    if (get().cylDraft) editCylDraft({ problem: CYL_PROBLEMS[code] ?? `The kernel refused this cylinder (problem ${code}).` });
    return null;
  }
  const id = res[0];
  const rec: CylRec = {
    id, piston: r.uid, parts: [kidToUid(probe.rod), kidToUid(probe.crank)].filter(Boolean), housing,
    joints: { slide: probe.slide, wrist: probe.wrist, pin: probe.pin, main: probe.main },
    input, made: { stroke: res[1], swept: res[2], clearance: res[3], cr: res[4], phase: res[5] }, ctl: { ...ctl },
    bore, rodLen: probe.rodLen, offset: probe.offset,
  };
  set((s) => ({ cyls: [...s.cyls, rec], cylDraft: null }));
  applyCylCtl(rec, ctl);
  // A motor left on the main bearing would hold the engine to its speed.
  const main = get().joints.find((j) => j.id === probe.main);
  if (main?.motor.on) setMotor(main.id, { ...main.motor, on: false });
  regroup();
  set({ note: `Cylinder made: ${cylLine(rec)}.` });
  return id;
}

function applyCylCtl(c: CylRec, ctl: Partial<CylCtl>) {
  const k: [keyof CylCtl, number][] = [['throttle', 0], ['afr', 1], ['advance', 2], ['ignition', 3], ['choke', 4]];
  for (const [name, key] of k) if (ctl[name] !== undefined) void kernel.call('fo_cyl_set', c.id, key, Number(ctl[name]));
}

/** Change the controls of every cylinder on one crank (they share the throttle and the key). */
export function setCylCtl(main: number, patch: Partial<CylCtl>) {
  const mine = get().cyls.filter((c) => c.joints.main === main);
  mine.forEach((c) => applyCylCtl(c, patch));
  set((s) => ({ cyls: s.cyls.map((c) => (c.joints.main === main ? { ...c, ctl: { ...c.ctl, ...patch } } : c)) }));
}

export async function removeCylinder(id: number) {
  if (!get().cyls.some((c) => c.id === id)) return;
  set((s) => ({ cyls: s.cyls.filter((c) => c.id !== id) }));
  await kernel.call('fo_cyl_remove', id);
  regroup();
}

/** Put fuel in every cylinder on a crank (they each draw from their own float bowl). */
export function refuelCyls(main: number) {
  for (const c of get().cyls) if (c.joints.main === main) void kernel.call('fo_cyl_set', c.id, 7, 2.0);
}

/** The starter: the main bearing's motor turns the crank forward at 400 rpm through a
 *  one-way clutch, with torque for the engine's size; let go and the joint's own motor returns. */
export function crankCyls(on: boolean) {
  const mains = [...new Set(get().cyls.map((c) => c.joints.main))];
  if (!mains.length || on === get().cranking) return;
  set({ cranking: on });
  for (const main of mains) {
    const swept = get().cyls.filter((c) => c.joints.main === main).reduce((a, c) => a + c.made.swept, 0);
    if (on) {
      // The torque first: until a joint has a motor, the kernel keeps nothing else for it.
      void kernel.call('fo_joint_set', main, 1, Math.min(400, Math.max(5, (40 * swept) / 196e-6)));
      void kernel.call('fo_joint_set', main, 2, 1);
      void kernel.call('fo_joint_set', main, 0, (400 * Math.PI) / 30);
    } else {
      void kernel.call('fo_joint_set', main, 2, 0);
      const j = get().joints.find((x) => x.id === main);
      if (j) setMotor(main, j.motor);
      else void kernel.call('fo_joint_set', main, 1, 0);
    }
  }
}

/** A steady load on a crank: a brake's torque on its main bearing, N·m. */
export function setCrankLoad(main: number, nm: number) {
  void kernel.call('fo_joint_set', main, 5, Math.max(0, nm));
  set((s) => ({ loads: { ...s.loads, [main]: Math.max(0, nm) } }));
}


/** Join two placed parts (a null: the bench) at a world point and axis, recording the joint
 *  in a's frame from the pose it was placed at (the snapshot may not show it yet). */
async function joinAt(kind: JointKind, a: { uid: number; pose: Pose } | null, b: { uid: number }, p: THREE.Vector3, axis: THREE.Vector3): Promise<number> {
  const ra = a ? partOf(a.uid) : null, rb = partOf(b.uid);
  if (!rb || (a && !ra)) return 0;
  const id = (await kernel.call('fo_joint_add', kind, ra?.kid ?? 0, rb.kid, p.x, p.y, p.z, axis.x, axis.y, axis.z)) as number;
  if (!id) return 0;
  let la = v3(p), axa = v3(axis);
  if (a) {
    const inv = new THREE.Quaternion(...a.pose.q).invert();
    la = v3(p.clone().sub(vec(a.pose.p)).applyQuaternion(inv));
    axa = v3(axis.clone().applyQuaternion(inv));
  }
  const motor = { on: false, speed: kind === 2 ? 50 : 300, max: kind === 2 ? 50 : 5 };
  set((s) => ({ joints: [...s.joints, { id, kind, a: a?.uid ?? 0, b: b.uid, la, axa, motor }] }));
  await syncJoint(id);
  return id;
}

/** Keep designs in My parts (once each), so the player can open and change them. */
function keepDesigns(ds: PartDesign[]) {
  const have = new Set(get().myParts.map(designKey));
  const add = ds.filter((d) => !have.has(designKey(d)));
  if (add.length) set((s) => ({ myParts: [...s.myParts, ...add] }));
}

/**
 * Set out a single built from the Part Studio's engine templates (block, crankshaft, rod,
 * piston), each in place and joined as a player would join them: the block grounded, the
 * crank on a revolute in its bearings, the rod on the crank pin and the wrist pin, and the
 * piston on a slider up the bore. The crank stands `theta` degrees past top dead centre.
 */
export async function layOutSingle(theta = 60): Promise<{ block: number; crank: number; rod: number; piston: number } | null> {
  const was = get().paused;
  setRun(true);
  try {
    const spot = view.dropPoint(0.2);
    const O = new THREE.Vector3(spot.x, spot.y - BLOCK_BASE / 1000 + 0.0005, spot.z);
    const R = CRANK_THROW / 1000, L = ROD_LENGTH / 1000, th = (theta * Math.PI) / 180;
    const pin = new THREE.Vector3(R * Math.sin(th), R * Math.cos(th), 0);
    const yw = R * Math.cos(th) + Math.sqrt(L * L - (R * Math.sin(th)) ** 2);
    const wrist = new THREE.Vector3(0, yw, 0);
    const X = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
    const turn = (axis: THREE.Vector3, a: number) => new THREE.Quaternion().setFromAxisAngle(axis, a);
    const at = (x: THREE.Vector3, q = new THREE.Quaternion()) => new THREE.Matrix4().compose(O.clone().add(x), q, new THREE.Vector3(1, 1, 1));
    const w = (x: THREE.Vector3) => O.clone().add(x);
    const designs = ['block', 'crankshaft', 'rod', 'piston'].map(fromTemplate);
    keepDesigns(designs);
    const block = await placeDesignAt(designs[0], at(X));
    const crank = await placeDesignAt(designs[1], at(X, turn(Z, -th)));
    const rod = await placeDesignAt(designs[2], at(pin, turn(Z, Math.atan2(R * Math.sin(th), yw - R * Math.cos(th)))));
    const piston = await placeDesignAt(designs[3], at(wrist, turn(Y, Math.PI / 2)));
    if (!block || !crank || !rod || !piston) return null;
    await joinAt(0, null, block, vec(block.pose.p), Y);
    await joinAt(1, block, crank, w(X), Z);
    await joinAt(1, crank, rod, w(pin), Z);
    await joinAt(1, rod, piston, w(wrist), Z);
    await joinAt(2, block, piston, w(new THREE.Vector3(0, yw + PISTON_CROWN / 1000, 0)), Y);
    regroup();
    select(piston.uid);
    set({ note: 'A single from the Part Studio’s templates, joined. Select the piston and make it a cylinder.' });
    return { block: block.uid, crank: crank.uid, rod: rod.uid, piston: piston.uid };
  } finally {
    setRun(was);
  }
}


/** A joint's anchor and axis in the world now (a's frame, or the world's for the bench). */
/**
 * A joint's point and axis in the world, from the kernel's own anchors on the part that is
 * staying (`keep`), so that part is joined again exactly where it was: a point a fraction of a
 * millimetre off a crank's real axis would fight the bearing at every turn.
 */
function jointWorld(j: JointRec, f: JointFrame | null, poses: Map<number, Pose>, keep: (uid: number) => boolean): { p: THREE.Vector3; axis: THREE.Vector3 } | null {
  const at = (uid: number, l: V3, ax: V3) => {
    const pose = poses.get(uid);
    if (!pose) return null;
    const q = new THREE.Quaternion(...pose.q);
    return { p: vec(l).applyQuaternion(q).add(vec(pose.p)), axis: vec(ax).applyQuaternion(q) };
  };
  const la = f?.la ?? j.la, axa = f?.axa ?? j.axa;
  if (f && keep(j.b)) return at(j.b, f.lb, f.axb);
  if (!j.a) return { p: vec(la), axis: vec(axa) };
  return at(j.a, la, axa) ?? (f ? at(j.b, f.lb, f.axb) : null);
}

/**
 * Rebuild every bench part made from design `d` (an edited version of it) where it lies: the
 * design frame stays put, so a part whose shape changed keeps its place. Its joints are made
 * again at the same points, and any cylinder it was part of is measured and made again, with
 * the same valves and controls. Returns how many parts were replaced.
 */
export async function replaceOnBench(d: PartDesign): Promise<number> {
  const olds = get().parts.filter((p) => p.spec.design?.id === d.id);
  if (!olds.length) return 0;
  const was = get().paused;
  setRun(true);
  try {
    const fresh = await compile(d);
    if (!fresh.frame) {
      const m = await kernel.meshMass(fresh.verts, fresh.tris, materialByKey(d.material).density);
      if (m) setMass(fresh, m);
    }
    if (!fresh.frame) return 0;
    const spec = await designSpec(d);
    const uids = new Set(olds.map((r) => r.uid));
    // Where everything is now, and what hangs off the parts being replaced. A snapshot from
    // before the pause would put the joints where a running crank used to be.
    await kernel.current();
    const poses = new Map<number, Pose>();
    for (const r of get().parts) {
      const p = poseOf(r.kid);
      if (p) poses.set(r.uid, p);
    }
    const joints: { j: JointRec; at: ReturnType<typeof jointWorld> }[] = [];
    for (const j of get().joints.filter((x) => uids.has(x.a) || uids.has(x.b))) {
      joints.push({ j, at: jointWorld(j, await jointFrame(j.id), poses, (u) => !uids.has(u)) });
    }
    const cyls = get().cyls.filter((c) => [c.piston, ...c.parts, ...c.housing].some((u) => uids.has(u)));
    const loads = new Map(cyls.map((c) => [c.piston, get().loads[c.joints.main] ?? 0]));
    for (const c of cyls) await removeCylinder(c.id);
    for (const { j } of joints) {
      await kernel.call('fo_joint_remove', j.id);
      set((s) => ({ joints: s.joints.filter((x) => x.id !== j.id) }));
    }
    // The design frame where each old part had it, then the new body in it.
    const newPose = new Map<number, Pose>();
    for (const r of olds) {
      const old = r.spec.design ? compiledOf(r.spec.design) : undefined;
      const pose = poses.get(r.uid);
      if (!old?.frame || !pose) continue;
      const body = new THREE.Matrix4().compose(vec(pose.p), new THREE.Quaternion(...pose.q), new THREE.Vector3(1, 1, 1));
      const frame = body.multiply(new THREE.Matrix4().compose(old.frame.com, old.frame.q, new THREE.Vector3(1, 1, 1)).invert());
      const nb = frame.multiply(new THREE.Matrix4().compose(fresh.frame.com, fresh.frame.q, new THREE.Vector3(1, 1, 1)));
      const p = new THREE.Vector3(), q = new THREE.Quaternion();
      nb.decompose(p, q, new THREE.Vector3());
      newPose.set(r.uid, { p: v3(p), q: [q.x, q.y, q.z, q.w] });
    }
    // Out with the old (the kernel drops its joints and engines with it), in with the new, same uid.
    kernel.remove(olds.map((r) => r.kid));
    olds.forEach((r) => view.removePart(r.uid));
    set((s) => ({ parts: s.parts.filter((p) => !uids.has(p.uid)) }));
    for (const r of olds) {
      const pose = newPose.get(r.uid);
      if (pose) await spawn(r.uid, spec, pose);
    }
    // The joints again, at the same points.
    const placed = (uid: number) => {
      const pose = newPose.get(uid) ?? poses.get(uid);
      return pose ? { uid, pose } : null;
    };
    const ids = new Map<number, number>();
    for (const { j, at } of joints) {
      if (!at || !partOf(j.b)) continue;
      const a = j.a ? placed(j.a) : null;
      if (j.a && !a) continue;
      const id = await joinAt(j.kind, a, { uid: j.b }, at.p, at.axis);
      if (!id) continue;
      ids.set(j.id, id);
      set((s) => ({ joints: s.joints.map((x) => (x.id === id ? { ...x, motor: j.motor, props: j.props } : x)) }));
      if (j.motor.on) setMotor(id, j.motor);
      if (j.props) applyJointProps(id, j.props);
    }
    regroup();
    // And the cylinders, measured from the new solids.
    const notes: string[] = [];
    for (const c of cyls) {
      const r = partOf(c.piston);
      if (!r) continue;
      await draftCylinder(c.piston);
      const dr = get().cylDraft;
      if (!dr?.m || !dr.probe || !dr.crownLocal || dr.problem) {
        notes.push(dr?.problem ?? 'A cylinder could not be measured again.');
        continue;
      }
      const input = [...dr.crownLocal, ...v3(dr.m.head), dr.m.chamber, dr.m.bore, c.input[8], ...c.input.slice(9, 21)];
      const id = await addCylinder(r, input, dr.probe, dr.m.housing, c.ctl, dr.m.bore);
      if (id && loads.get(c.piston)) setCrankLoad(dr.probe.main, loads.get(c.piston)!);
      const made = get().cyls.find((x) => x.id === id);
      if (made) notes.push(`Cylinder made again: ${cylLine(made)}.`);
    }
    set({ cylDraft: null, note: `${d.name}: ${olds.length} on the bench rebuilt where ${olds.length > 1 ? 'they were' : 'it was'}.${notes.length ? ' ' + notes.join(' ') : ''}` });
    return olds.length;
  } finally {
    setRun(was);
  }
}

const cylLine = (c: CylRec) => `${(c.bore * 1000).toFixed(1)} × ${(c.made.stroke * 1000).toFixed(1)} mm, ${(c.made.swept * 1e6).toFixed(0)} cc, ${c.made.cr.toFixed(2)} : 1`;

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
  const pairs: [number, number][] = get().joints.filter((j) => j.a).map((j) => [j.a, j.b]);
  // A cylinder's head and barrel enclose its piston: they must not collide either.
  for (const c of get().cyls) for (const h of c.housing) pairs.push([c.piston, h]);
  for (const [a, b] of pairs) {
    for (const u of [a, b]) if (!parent.has(u)) parent.set(u, u);
    parent.set(find(a), find(b));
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
  joints?: { a: number; b: number; kind: JointKind; la: V3; axa: V3; motor: JointRec['motor']; props?: JointProps }[];
  /** Cylinders made from the player's parts, by index into `parts`, with what made them. */
  cyls?: { piston: number; housing: number[]; input: number[]; ctl: CylCtl; bore: number; load?: number }[];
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
      ? s.joints.map((j) => ({ a: j.a ? s.parts.findIndex((p) => p.uid === j.a) : -1, b: s.parts.findIndex((p) => p.uid === j.b), kind: j.kind, la: j.la, axa: j.axa, motor: j.motor, props: j.props }))
          .filter((j) => j.b >= 0 && (j.a >= 0 || j.a === -1))
      : undefined,
    cyls: s.cyls.length
      ? s.cyls.map((c) => ({
          piston: s.parts.findIndex((p) => p.uid === c.piston),
          housing: c.housing.map((h) => s.parts.findIndex((p) => p.uid === h)).filter((i) => i >= 0),
          input: c.input, ctl: c.ctl, bore: c.bore, load: s.loads[c.joints.main] || undefined,
        })).filter((c) => c.piston >= 0)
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
    set((s) => ({ joints: [...s.joints, { id, kind: j.kind, a, b: rb.uid, la: j.la, axa: j.axa, motor, props: j.props }] }));
    await syncJoint(id);
    if (motor.on) setMotor(id, motor);
  }
  // Cylinders: the train is found afresh from the joints; the rest was saved.
  for (const c of d.cyls ?? []) {
    const r = partOf(uidAt.get(c.piston) ?? -1);
    if (!r || !Array.isArray(c.input) || c.input.length !== 21) continue;
    const probe = decodeProbe(await kernel.list('fo_cyl_probe', r.kid));
    if (typeof probe === 'number') continue;
    const housing = c.housing.map((i) => uidAt.get(i)).filter((u): u is number => u != null);
    if (await addCylinder(r, c.input, probe, housing, { ...CYL_CTL, ...c.ctl }, c.bore) && c.load) setCrankLoad(probe.main, c.load);
  }
  // The player's own friction and stops go on last, over what a cylinder gave its train.
  for (const j of get().joints) if (j.props) applyJointProps(j.id, j.props);
  set({ note: null });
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
