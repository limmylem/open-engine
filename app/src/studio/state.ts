// Part Studio state and actions: the design being edited, its timeline, the open sketch,
// and the built solid with its mass properties (from the physics kernel, as on the bench).
import { create } from 'zustand';
import type { MeshMass } from '../kernel/client';
import { materialByKey } from '../parts/catalog';
import { addPart, designSpec, kernelRef, replaceOnBench, useStore } from '../store';
import { build, kernelMesh, loadCsg, type Built } from './csg';
import {
  FEATURE_LABEL, fromTemplate, nextId, PLANES, type Feature, type FeatureKind, type PartDesign, type Plane, type Shape, type V2,
} from './model';
import type { DrawTool, NewShape, StudioView } from './view';

export interface StudioState {
  open: boolean;
  loading: boolean;
  error: string | null;
  design: PartDesign | null;
  /** Selected feature in the timeline. */
  feature: number | null;
  /** The feature whose sketch is open, if any. */
  sketching: number | null;
  /** Choosing the plane for the open sketch. */
  picking: boolean;
  /** Selected shape in the open sketch. */
  shape: number | null;
  tool: DrawTool;
  built: Built | null;
  /** The finished part's mass properties (see MeshMass), or null while sketching or empty. */
  mass: MeshMass | null;
  cursor: V2 | null;
  hint: string | null;
  /** Edits since the design was last saved to My parts. */
  dirty: boolean;
}

export const useStudio = create<StudioState>(() => ({
  open: false,
  loading: false,
  error: null,
  design: null,
  feature: null,
  sketching: null,
  picking: false,
  shape: null,
  tool: 'select',
  built: null,
  mass: null,
  cursor: null,
  hint: null,
  dirty: false,
}));

const set = useStudio.setState;
const get = useStudio.getState;
let view: StudioView | null = null;
let timer = 0;

export function attachStudioView(v: StudioView | null) {
  view = v;
  if (v) {
    showBuilt();
    showSketch();
    v.setTool(get().tool);
    v.setPicking(get().picking);
    v.fit();
  }
}

export async function openStudio(d?: PartDesign) {
  set({ open: true, loading: true, error: null });
  try {
    await loadCsg();
  } catch (e) {
    set({ loading: false, error: `The geometry library did not load: ${e instanceof Error ? e.message : String(e)}` });
    return;
  }
  const design = d ? structuredClone(d) : fromTemplate('blank');
  set({ loading: false, design, feature: null, sketching: null, picking: false, shape: null, tool: 'select', dirty: !d, built: null, mass: null });
  rebuild(true);
  view?.fit();
}

export function closeStudio() {
  set({ open: false, sketching: null, picking: false });
}

export function startFrom(template: string) {
  const d = fromTemplate(template);
  set({ design: d, feature: null, sketching: null, picking: false, shape: null, tool: 'select', dirty: true });
  rebuild(true);
  view?.lookAt(null);
}

/** Change the design (a copy is edited, then rebuilt). */
export function edit(fn: (d: PartDesign) => void) {
  const d = get().design;
  if (!d) return;
  const next = structuredClone(d);
  fn(next);
  next.rev = d.rev + 1;
  set({ design: next, dirty: true });
  rebuild();
}

export function editFeature(id: number, patch: Partial<Feature>) {
  edit((d) => {
    const f = d.features.find((x) => x.id === id);
    if (f) Object.assign(f, patch);
  });
}

/** Rebuild now or shortly (edits come in bursts while typing or dragging). */
export function rebuild(now = false) {
  clearTimeout(timer);
  const run = () => {
    const { design, sketching } = get();
    if (!design) return;
    // While a sketch is open, show the part as it was before that feature.
    const upTo = sketching != null ? design.features.findIndex((f) => f.id === sketching) : design.features.length;
    let built: Built | null = null;
    try {
      built = build(design, upTo < 0 ? design.features.length : upTo);
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
    set({ built, error: null });
    showBuilt();
    if (sketching == null) void weigh(design, built);
    else set({ mass: null });
  };
  if (now) run();
  else timer = window.setTimeout(run, 60);
}

let weighing = 0;
async function weigh(d: PartDesign, b: Built) {
  const k = kernelRef();
  if (!k || !b.tri.length) return set({ mass: null });
  const my = ++weighing;
  const { verts, tris } = kernelMesh(b);
  const m = await k.meshMass(verts, tris, materialByKey(d.material).density);
  if (my === weighing) set({ mass: m });
}

function showBuilt() {
  const { built, design } = get();
  view?.setPart(built, design ? materialByKey(design.material).color : '#b8bcc2');
}

function showSketch() {
  const { design, sketching, shape } = get();
  const f = design?.features.find((x) => x.id === sketching);
  const sk = f && (f.kind === 'extrude' || f.kind === 'revolve') ? f.sketch : null;
  view?.setSketch(sk, shape, f?.kind === 'revolve' ? f.axis : null);
}

useStudio.subscribe((s, prev) => {
  if (s.design !== prev.design || s.sketching !== prev.sketching || s.shape !== prev.shape) showSketch();
  if (s.tool !== prev.tool) view?.setTool(s.tool);
  if (s.picking !== prev.picking) view?.setPicking(s.picking);
});

// ---------- timeline ----------

export function selectFeature(id: number | null) {
  set({ feature: id });
}

/** Add a feature. A sketch feature opens its sketch and asks for a plane first. */
export function addFeature(kind: FeatureKind) {
  const d = get().design;
  if (!d) return;
  const id = nextId(d.features);
  const n = d.features.filter((f) => f.kind === kind).length + 1;
  const name = `${FEATURE_LABEL[kind]} ${n}`;
  const first = !d.features.some((f) => !f.off);
  let f: Feature;
  switch (kind) {
    case 'extrude':
      f = { id, kind, name, sketch: { plane: PLANES.top, shapes: [] }, dist: 20, dir: 'one', twist: 0, op: 'join' };
      break;
    case 'revolve':
      f = { id, kind, name, sketch: { plane: PLANES.front, shapes: [] }, axis: 'v', angle: 360, op: 'join' };
      break;
    case 'pattern':
    case 'mirror': {
      const last = [...d.features].reverse().find((x) => x.kind === 'extrude' || x.kind === 'revolve');
      f = kind === 'pattern'
        ? { id, kind, name, of: last ? [last.id] : [], mode: 'circular', axis: 'y', count: 6, angle: 360, spacing: 20 }
        : { id, kind, name, of: last ? [last.id] : [], plane: 'yz', offset: 0 };
    }
  }
  edit((x) => x.features.push(f));
  set({ feature: id });
  if (kind === 'extrude' || kind === 'revolve') {
    set({ sketching: id, picking: true, shape: null, tool: kind === 'revolve' ? 'poly' : 'rect' });
    // The first sketch of a part has nothing to sketch on yet: start on the obvious plane.
    if (first) pickPlane(kind === 'revolve' ? PLANES.front : PLANES.top);
    rebuild(true);
  }
}

export function deleteFeature(id: number) {
  edit((d) => {
    d.features = d.features.filter((f) => f.id !== id);
    for (const f of d.features) if (f.kind === 'pattern' || f.kind === 'mirror') f.of = f.of.filter((x) => x !== id);
  });
  const s = get();
  set({ feature: s.feature === id ? null : s.feature, sketching: s.sketching === id ? null : s.sketching, picking: s.sketching === id ? false : s.picking });
}

export function moveFeature(id: number, by: -1 | 1) {
  edit((d) => {
    const i = d.features.findIndex((f) => f.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= d.features.length) return;
    [d.features[i], d.features[j]] = [d.features[j], d.features[i]];
  });
}

// ---------- sketching ----------

export function editSketch(id: number) {
  set({ sketching: id, feature: id, picking: false, shape: null, tool: 'select' });
  rebuild(true);
  const f = get().design?.features.find((x) => x.id === id);
  if (f && (f.kind === 'extrude' || f.kind === 'revolve')) view?.lookAt(f.sketch.plane);
}

export function choosePlane() {
  if (get().sketching != null) set({ picking: true });
}

export function pickPlane(p: Plane) {
  const id = get().sketching;
  if (id == null) return;
  edit((d) => {
    const f = d.features.find((x) => x.id === id);
    if (!f || (f.kind !== 'extrude' && f.kind !== 'revolve')) return;
    f.sketch.plane = structuredClone(p);
    // On a face of the part, a cut goes into it.
    if (f.kind === 'extrude' && p.name === 'Face' && f.op === 'cut') f.dir = 'flip';
  });
  set({ picking: false });
  view?.lookAt(p);
}

export function finishSketch() {
  set({ sketching: null, picking: false, shape: null, tool: 'select' });
  rebuild(true);
  view?.lookAt(null);
}

function editShapes(fn: (shapes: Shape[]) => Shape[]) {
  const id = get().sketching;
  if (id == null) return;
  edit((d) => {
    const f = d.features.find((x) => x.id === id);
    if (f && (f.kind === 'extrude' || f.kind === 'revolve')) f.sketch.shapes = fn(f.sketch.shapes);
  });
}

export function addShape(s: NewShape) {
  const d = get().design;
  const f = d?.features.find((x) => x.id === get().sketching);
  if (!f || (f.kind !== 'extrude' && f.kind !== 'revolve')) return;
  const id = nextId(f.sketch.shapes);
  editShapes((list) => [...list, { ...s, id } as Shape]);
  set({ shape: id });
}

export function changeShape(s: Shape) {
  editShapes((list) => list.map((x) => (x.id === s.id ? s : x)));
}

export function deleteShape(id: number) {
  editShapes((list) => list.filter((x) => x.id !== id));
  if (get().shape === id) set({ shape: null });
}

export function setTool(tool: DrawTool) {
  set({ tool });
}

// ---------- saving ----------

/** Save the design into My parts (replacing its earlier version). */
export function saveDesign() {
  const d = get().design;
  if (!d) return;
  const mine = useStore.getState().myParts;
  const i = mine.findIndex((x) => x.id === d.id);
  const copy = structuredClone(d);
  useStore.setState({ myParts: i < 0 ? [...mine, copy] : mine.map((x, j) => (j === i ? copy : x)) });
  set({ dirty: false });
}

/** Save, close the studio and drop the part on the bench. */
export async function placeDesign() {
  const d = get().design;
  if (!d || !get().built?.tri.length) return;
  saveDesign();
  closeStudio();
  const spec = await designSpec(d);
  await addPart(spec);
}

/** Save, close the studio and rebuild this design's copies on the bench where they are. */
export async function updateBench() {
  const d = get().design;
  if (!d || !get().built?.tri.length) return;
  saveDesign();
  closeStudio();
  await replaceOnBench(structuredClone(d));
}

export function deleteDesign(id: string) {
  useStore.setState((s) => ({ myParts: s.myParts.filter((x) => x.id !== id) }));
}
