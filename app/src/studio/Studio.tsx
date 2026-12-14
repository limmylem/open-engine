// The Part Studio screen: a feature timeline, the 3-D view with sketching, and a panel of typed
// sizes for whatever is selected. Parts are saved to the cabinet's “My parts” and placed on the bench.
import { useEffect, useRef, useState } from 'react';
import { fmtMass, MATERIALS, materialByKey } from '../parts/catalog';
import { useStore } from '../store';
import {
  FEATURE_LABEL, OP_LABEL, PLANES, SHAPE_LABEL, TEMPLATES, type Feature, type Op, type Plane, type Shape, type V2, type V3,
} from './model';
import {
  addFeature, addShape, attachStudioView, changeShape, choosePlane, closeStudio, deleteFeature, deleteShape, edit, editFeature, editSketch, finishSketch,
  moveFeature, pickPlane, placeDesign, saveDesign, selectFeature, setTool, startFrom, updateBench, useStudio,
} from './state';
import { normalOf, StudioView, type DrawTool } from './view';

const TOOLS: [DrawTool, string, string][] = [
  ['select', 'Select', 'V'],
  ['rect', 'Rectangle', 'R'],
  ['circle', 'Circle', 'C'],
  ['polygon', 'Polygon', 'P'],
  ['slot', 'Slot', 'S'],
  ['poly', 'Outline', 'L'],
];

export function Studio() {
  const st = useStudio();
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const v = new StudioView(host.current, {
      add: addShape,
      change: changeShape,
      select: (id) => useStudio.setState({ shape: id }),
      pickPlane,
      cursor: (p, hint) => useStudio.setState({ cursor: p, hint }),
    });
    attachStudioView(v);
    (window as unknown as { __studio?: unknown }).__studio = { view: v, state: useStudio };
    return () => {
      attachStudioView(null);
      v.dispose();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea')) return;
      const s = useStudio.getState();
      const v = (window as unknown as { __studio?: { view: StudioView } }).__studio?.view;
      if (v?.key(e)) return e.preventDefault();
      if (e.key === 'Escape') {
        if (s.picking && s.sketching != null) return useStudio.setState({ picking: false });
        if (s.tool !== 'select') return setTool('select');
        if (s.sketching != null) return finishSketch();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (s.sketching != null && s.shape != null) deleteShape(s.shape);
        else if (s.sketching == null && s.feature != null) deleteFeature(s.feature);
        return;
      }
      if (s.sketching != null && !e.ctrlKey && !e.metaKey) {
        const tool = TOOLS.find(([, , k]) => k.toLowerCase() === e.key.toLowerCase());
        if (tool) setTool(tool[0]);
        if (e.key === 'Enter' && !s.picking) finishSketch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const d = st.design;
  const bench = useStore((x) => (d ? x.parts.filter((p) => p.spec.design?.id === d.id).length : 0));
  const sel = d?.features.find((f) => f.id === st.feature) ?? null;
  const sk = d?.features.find((f) => f.id === st.sketching);
  const sketch = sk && (sk.kind === 'extrude' || sk.kind === 'revolve') ? sk.sketch : null;

  return (
    <div className="studio" role="dialog" aria-label="Part Studio">
      <header className="studio-top">
        <h2>Part Studio</h2>
        {d && (
          <>
            <label className="vh" htmlFor="ps-name">Part name</label>
            <input id="ps-name" className="ps-name" value={d.name} onChange={(e) => edit((x) => { x.name = e.target.value; })} />
            <label className="vh" htmlFor="ps-mat">Material</label>
            <select id="ps-mat" value={d.material} onChange={(e) => edit((x) => { x.material = e.target.value; })}>
              {MATERIALS.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
            </select>
            <label className="vh" htmlFor="ps-start">Start from</label>
            <select id="ps-start" value="" onChange={(e) => e.target.value && startFrom(e.target.value)}>
              <option value="">Start from…</option>
              {TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.name}: {t.blurb}</option>)}
            </select>
          </>
        )}
        <span className="grow" />
        <button onClick={saveDesign} disabled={!d}>{st.dirty ? 'Save to My parts' : 'Saved'}</button>
        {d && bench > 0 && (
          <button onClick={() => void updateBench()} disabled={!st.built?.tri.length || st.sketching != null} title="Rebuild the copies on the bench where they are, keeping their joints">
            Update the bench ({bench})
          </button>
        )}
        <button className="primary" onClick={() => void placeDesign()} disabled={!st.built?.tri.length || st.sketching != null}>Place on bench</button>
        <button onClick={closeStudio} aria-label="Close the Part Studio">Close</button>
      </header>
      <div className="studio-body">
        <aside className="ps-timeline" aria-label="Timeline">
          <h3>Timeline</h3>
          <div className="ps-add" role="group" aria-label="Add a feature">
            <button onClick={() => addFeature('extrude')} disabled={!d}>+ Extrude</button>
            <button onClick={() => addFeature('revolve')} disabled={!d}>+ Revolve</button>
            <button onClick={() => addFeature('pattern')} disabled={!d?.features.length}>+ Pattern</button>
            <button onClick={() => addFeature('mirror')} disabled={!d?.features.length}>+ Mirror</button>
          </div>
          {!d?.features.length && (
            <p className="muted small">
              Every part starts as a sketch. Add an <b>Extrude</b> to push a drawn outline into a solid, or a <b>Revolve</b> to spin a
              profile round an axis (pistons, flywheels, shafts). Or start from one of the examples above.
            </p>
          )}
          <ol className="ps-features">
            {d?.features.map((f, i) => {
              const err = st.built?.errors.get(f.id);
              return (
                <li key={f.id} className={(f.id === st.feature ? 'on ' : '') + (f.off ? 'off ' : '') + (err ? 'bad' : '')}>
                  <button className="ps-f" onClick={() => selectFeature(f.id)} onDoubleClick={() => (f.kind === 'extrude' || f.kind === 'revolve') && editSketch(f.id)}
                    aria-current={f.id === st.feature} title={err ?? undefined}>
                    <span className={`ps-ico k-${f.kind}`} aria-hidden="true">{FEATURE_LABEL[f.kind][0]}</span>
                    <span className="ps-fn">
                      <b>{f.name}</b>
                      <small>{err ? `⚠ ${err}` : f.off ? 'Suppressed' : describe(f)}</small>
                    </span>
                  </button>
                  {f.id === st.feature && (
                    <span className="ps-move">
                      <button className="ghost" aria-label="Move up" disabled={i === 0} onClick={() => moveFeature(f.id, -1)}>↑</button>
                      <button className="ghost" aria-label="Move down" disabled={i === d.features.length - 1} onClick={() => moveFeature(f.id, 1)}>↓</button>
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          <PartFacts />
        </aside>
        <div className="ps-view">
          <div ref={host} className="ps-gl" />
          {st.loading && <div className="loading">Loading the geometry library…</div>}
          {st.error && <div className="loading err"><b>Part Studio</b><span>{st.error}</span></div>}
          {st.sketching != null && st.picking && (
            <div className="ps-bar">
              <b>Sketch on:</b>
              {Object.values(PLANES).map((p) => <button key={p.name} onClick={() => pickPlane(p)}>{p.name}</button>)}
              <span className="muted small">or click a flat face of the part</span>
              <button className="ghost" onClick={() => useStudio.setState({ picking: false })}>Cancel</button>
            </div>
          )}
          {st.sketching != null && !st.picking && (
            <div className="ps-bar" role="toolbar" aria-label="Sketch tools">
              {TOOLS.map(([t, label, key]) => (
                <button key={t} className={st.tool === t ? 'on' : ''} aria-pressed={st.tool === t} onClick={() => setTool(t)} title={`${label} (${key})`}>{label}</button>
              ))}
              <span className="sep" />
              <button onClick={choosePlane}>Plane…</button>
              <button className="primary" onClick={finishSketch} title="Enter">Finish sketch</button>
            </div>
          )}
          <div className="ps-status" aria-live="polite">
            {st.cursor && <span>{st.cursor[0].toFixed(1)}, {st.cursor[1].toFixed(1)} mm</span>}
            {st.hint && <b>{st.hint}</b>}
            {!st.cursor && !st.hint && <span className="muted">{st.sketching != null ? toolHint(st.tool) : 'Drag to orbit · right-drag to pan · wheel to zoom'}</span>}
          </div>
        </div>
        <aside className="ps-props" aria-label="Properties">
          {sketch ? <SketchPanel shapes={sketch.shapes} plane={sketch.plane} /> : sel ? <FeaturePanel f={sel} /> : <StudioIntro />}
        </aside>
      </div>
    </div>
  );
}

function toolHint(t: DrawTool): string {
  switch (t) {
    case 'select': return 'Click a shape to select it, drag to move it · Shift-drag orbits';
    case 'rect': return 'Drag from corner to corner (or click twice) · Alt for 0.1 mm';
    case 'circle': return 'Click the centre, drag out the radius';
    case 'polygon': return 'Click the centre, drag to a corner';
    case 'slot': return 'Click one end’s centre, then the other';
    case 'poly': return 'Click each corner · click the first again, double-click or Enter to close';
  }
}

function describe(f: Feature): string {
  switch (f.kind) {
    case 'extrude': return `${OP_LABEL[f.op]} · ${f.dist} mm${f.dir === 'two' ? ' both ways' : ''}${f.twist ? ` · ${f.twist}° twist` : ''}`;
    case 'revolve': return `${OP_LABEL[f.op]} · ${f.angle}°`;
    case 'pattern': return `${f.count} × ${f.mode === 'circular' ? `round ${f.axis.toUpperCase()}` : `along ${f.axis.toUpperCase()}, ${f.spacing} mm`}`;
    case 'mirror': return `Across ${f.plane.toUpperCase()}`;
  }
}

function StudioIntro() {
  return (
    <div className="ps-pane">
      <h3>Make any part</h3>
      <ol className="small ps-steps">
        <li><b>Sketch.</b> Add an Extrude or Revolve, pick a plane (or a flat face), and draw rectangles, circles, polygons, slots or outlines. Type exact sizes here.</li>
        <li><b>Shape it.</b> Each feature joins, cuts or intersects the solid. Patterns and mirrors repeat features: bolt circles, cooling fins, ring grooves.</li>
        <li><b>Weigh it.</b> Mass, centre of mass and inertia come from the real solid, through the same physics kernel that runs the bench.</li>
        <li><b>Use it.</b> Place it on the bench: it falls, collides and can be joined to other parts.</li>
      </ol>
      <p className="muted small">Double-click a feature to edit its sketch. Sizes are in millimetres.</p>
    </div>
  );
}

/** A number field that lets you type freely and commits valid numbers. */
function Num({ id, label, value, onChange, unit, step = 1, min, max }: {
  id: string; label: string; value: number; onChange: (v: number) => void; unit?: string; step?: number; min?: number; max?: number;
}) {
  const [text, setText] = useState(String(value));
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) setText(String(+value.toFixed(4)));
  }, [value, focus]);
  return (
    <div className="dim">
      <label htmlFor={id}>{label}</label>
      <span className="unit-input">
        <input id={id} type="number" inputMode="decimal" step={step} min={min} max={max} value={text}
          onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value !== '' && Number.isFinite(v) && (min == null || v >= min) && (max == null || v <= max)) onChange(v);
          }} />
        {unit && <span>{unit}</span>}
      </span>
    </div>
  );
}

function Choice<T extends string>({ id, label, value, options, onChange }: { id: string; label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="dim">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function PlaneRow({ f }: { f: Extract<Feature, { kind: 'extrude' | 'revolve' }> }) {
  const p = f.sketch.plane;
  const n = normalOf(p);
  const off = dot(p.o, n);
  return (
    <>
      <div className="ps-plane">
        <span>Sketch on <b>{p.name === 'Face' ? 'a face' : `${p.name} plane`}</b></span>
        <button onClick={() => editSketch(f.id)}>Edit sketch</button>
      </div>
      <Num id="ps-off" label="Plane offset" unit="mm" value={off} onChange={(v) => editFeature(f.id, { sketch: { ...f.sketch, plane: shift(p, v - off) } } as Partial<Feature>)} />
    </>
  );
}

function shift(p: Plane, by: number): Plane {
  const n = normalOf(p);
  return { ...p, o: [p.o[0] + n[0] * by, p.o[1] + n[1] * by, p.o[2] + n[2] * by] };
}

function FeaturePanel({ f }: { f: Feature }) {
  const d = useStudio((s) => s.design)!;
  const err = useStudio((s) => s.built?.errors.get(f.id));
  const set = (patch: Partial<Feature>) => editFeature(f.id, patch);
  const ops: [Op, string][] = [['join', 'Join (add material)'], ['cut', 'Cut (remove material)'], ['intersect', 'Intersect (keep the overlap)']];
  const before = d.features.slice(0, d.features.indexOf(f));
  return (
    <div className="ps-pane">
      <div className="panel-head">
        <h3>{FEATURE_LABEL[f.kind]}</h3>
        <label className="tick"><input type="checkbox" checked={!!f.off} onChange={(e) => set({ off: e.target.checked })} /> Suppress</label>
      </div>
      {err && <p className="warn small">{err}</p>}
      <div className="form">
        <div className="dim">
          <label htmlFor="ps-fname">Name</label>
          <input id="ps-fname" value={f.name} onChange={(e) => set({ name: e.target.value })} />
        </div>
        {f.kind === 'extrude' && (
          <>
            <PlaneRow f={f} />
            <Num id="ps-dist" label="Distance" unit="mm" value={f.dist} min={0.05} onChange={(v) => set({ dist: v })} />
            <Choice id="ps-dir" label="Direction" value={f.dir} onChange={(v) => set({ dir: v })}
              options={[['one', 'One side (along the normal)'], ['two', 'Both sides (symmetric)'], ['flip', 'Other side']]} />
            <Num id="ps-twist" label="Twist" unit="°" value={f.twist} step={5} onChange={(v) => set({ twist: v })} />
            <Choice id="ps-op" label="Operation" value={f.op} options={ops} onChange={(v) => set({ op: v })} />
          </>
        )}
        {f.kind === 'revolve' && (
          <>
            <PlaneRow f={f} />
            <Choice id="ps-axis" label="Axis" value={f.axis} onChange={(v) => set({ axis: v })}
              options={[['v', 'Sketch’s vertical axis'], ['h', 'Sketch’s horizontal axis']]} />
            <Num id="ps-angle" label="Angle" unit="°" value={f.angle} min={0.1} max={360} step={15} onChange={(v) => set({ angle: v })} />
            <Choice id="ps-op" label="Operation" value={f.op} options={ops} onChange={(v) => set({ op: v })} />
          </>
        )}
        {(f.kind === 'pattern' || f.kind === 'mirror') && (
          <fieldset className="ps-of">
            <legend>Copies</legend>
            {before.length ? before.map((b) => (
              <label key={b.id} className="tick">
                <input type="checkbox" checked={f.of.includes(b.id)} onChange={(e) => set({ of: e.target.checked ? [...f.of, b.id] : f.of.filter((x) => x !== b.id) })} />
                {b.name}
              </label>
            )) : <span className="muted small">Nothing above it to copy.</span>}
          </fieldset>
        )}
        {f.kind === 'pattern' && (
          <>
            <Choice id="ps-mode" label="Pattern" value={f.mode} onChange={(v) => set({ mode: v })} options={[['circular', 'Circular (round an axis)'], ['linear', 'Linear (in a row)']]} />
            <Choice id="ps-pax" label="Axis" value={f.axis} onChange={(v) => set({ axis: v })} options={[['x', 'X (red)'], ['y', 'Y (green, up)'], ['z', 'Z (blue)']]} />
            <Num id="ps-count" label="Count" value={f.count} min={2} max={120} onChange={(v) => set({ count: Math.round(v) })} />
            {f.mode === 'circular'
              ? <Num id="ps-pang" label="Spread over" unit="°" value={f.angle} min={1} max={360} step={15} onChange={(v) => set({ angle: v })} />
              : <Num id="ps-space" label="Spacing" unit="mm" value={f.spacing} step={1} onChange={(v) => set({ spacing: v })} />}
          </>
        )}
        {f.kind === 'mirror' && (
          <>
            <Choice id="ps-mpl" label="Mirror across" value={f.plane} onChange={(v) => set({ plane: v })} options={[['yz', 'YZ plane (flips X)'], ['xy', 'XY plane (flips Z)'], ['xz', 'XZ plane (flips Y)']]} />
            <Num id="ps-moff" label="Plane offset" unit="mm" value={f.offset} onChange={(v) => set({ offset: v })} />
          </>
        )}
      </div>
      <div className="row">
        <button className="danger" onClick={() => deleteFeature(f.id)}>Delete feature</button>
      </div>
    </div>
  );
}

function SketchPanel({ shapes, plane }: { shapes: Shape[]; plane: Plane }) {
  const sel = useStudio((s) => s.shape);
  const s = shapes.find((x) => x.id === sel);
  return (
    <div className="ps-pane">
      <div className="panel-head">
        <h3>Sketch</h3>
        <span className="chip">{plane.name === 'Face' ? 'On a face' : `${plane.name} plane`}</span>
      </div>
      {s ? <ShapeEditor s={s} key={s.id} /> : (
        <p className="muted small">Draw with the tools above the view, then select a shape to type its exact size. Shapes marked as holes are cut out of the shapes around them.</p>
      )}
      <h3>Shapes</h3>
      <ul className="ps-shapes">
        {shapes.map((x) => (
          <li key={x.id}>
            <button className={x.id === sel ? 'on' : ''} onClick={() => useStudio.setState({ shape: x.id })}>
              {SHAPE_LABEL[x.kind]}{x.hole ? ' (hole)' : ''}
            </button>
          </li>
        ))}
        {!shapes.length && <li className="muted small">None yet.</li>}
      </ul>
    </div>
  );
}

function ShapeEditor({ s }: { s: Shape }) {
  const put = (patch: Partial<Shape>) => changeShape({ ...s, ...patch } as Shape);
  // A plain function, not a component: a component made here would remount (and lose focus) on every keystroke.
  const centre = (c: V2) => (
    <>
      <Num id="sh-cx" label="Centre x" unit="mm" value={c[0]} onChange={(v) => put({ c: [v, c[1]] } as Partial<Shape>)} />
      <Num id="sh-cy" label="Centre y" unit="mm" value={c[1]} onChange={(v) => put({ c: [c[0], v] } as Partial<Shape>)} />
    </>
  );
  return (
    <div className="form">
      <div className="panel-head">
        <b>{SHAPE_LABEL[s.kind]}</b>
        <label className="tick"><input type="checkbox" checked={!!s.hole} onChange={(e) => put({ hole: e.target.checked })} /> Hole</label>
      </div>
      {s.kind === 'rect' && (
        <>
          {centre(s.c)}
          <Num id="sh-w" label="Width" unit="mm" value={s.w} min={0.05} onChange={(v) => put({ w: v })} />
          <Num id="sh-h" label="Height" unit="mm" value={s.h} min={0.05} onChange={(v) => put({ h: v })} />
          <Num id="sh-a" label="Angle" unit="°" value={s.angle} step={15} onChange={(v) => put({ angle: v })} />
        </>
      )}
      {s.kind === 'circle' && (
        <>
          {centre(s.c)}
          <Num id="sh-d" label="Diameter" unit="mm" value={s.d} min={0.05} onChange={(v) => put({ d: v })} />
        </>
      )}
      {s.kind === 'polygon' && (
        <>
          {centre(s.c)}
          <Num id="sh-d" label="Corner diameter" unit="mm" value={s.d} min={0.05} onChange={(v) => put({ d: v })} />
          <Num id="sh-n" label="Sides" value={s.n} min={3} max={64} onChange={(v) => put({ n: Math.round(v) })} />
          <Num id="sh-a" label="Angle" unit="°" value={s.angle} step={15} onChange={(v) => put({ angle: v })} />
        </>
      )}
      {s.kind === 'slot' && (
        <>
          {centre(s.c)}
          <Num id="sh-l" label="Length (centres)" unit="mm" value={s.len} min={0} onChange={(v) => put({ len: v })} />
          <Num id="sh-w" label="Width" unit="mm" value={s.w} min={0.05} onChange={(v) => put({ w: v })} />
          <Num id="sh-a" label="Angle" unit="°" value={s.angle} step={15} onChange={(v) => put({ angle: v })} />
        </>
      )}
      {s.kind === 'poly' && (
        <div className="ps-pts">
          {s.pts.map((p, i) => (
            <div key={i} className="ps-pt">
              <span className="muted small">{i + 1}</span>
              <Num id={`pt-${i}-x`} label="x" unit="mm" value={p[0]} onChange={(v) => put({ pts: s.pts.map((q, j) => (j === i ? [v, q[1]] : q)) as V2[] })} />
              <Num id={`pt-${i}-y`} label="y" unit="mm" value={p[1]} onChange={(v) => put({ pts: s.pts.map((q, j) => (j === i ? [q[0], v] : q)) as V2[] })} />
              <button className="ghost" aria-label={`Remove point ${i + 1}`} disabled={s.pts.length <= 3} onClick={() => put({ pts: s.pts.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <button onClick={() => {
            const [a, b] = [s.pts[s.pts.length - 1], s.pts[0]];
            put({ pts: [...s.pts, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]] });
          }}>Add a point</button>
        </div>
      )}
      <button className="danger" onClick={() => deleteShape(s.id)}>Delete shape</button>
    </div>
  );
}

function PartFacts() {
  const st = useStudio();
  const u = useStore((s) => s.units);
  const b = st.built;
  const m = st.mass;
  if (!b?.tri.length) return null;
  const mm = (v: number) => (v * 1000).toFixed(1);
  const i = (v: number) => {
    const x = v * 1e6;
    return x >= 100 ? x.toFixed(0) : x.toPrecision(3);
  };
  const mat = st.design ? materialByKey(st.design.material) : null;
  return (
    <div className="ps-facts">
      <h3>{st.sketching != null ? 'Before this sketch' : 'The part'}</h3>
      {b.pieces > 1 && <p className="warn small">This is {b.pieces} separate solids. A part should be one piece: join them or move them to touch.</p>}
      <dl className="facts">
        <div className="big"><dt>Mass</dt><dd>{m ? fmtMass(m[1], u) : '…'}</dd></div>
        <div><dt>Volume</dt><dd>{(b.volume / 1000).toFixed(2)} cm³</dd></div>
        <div><dt>Material</dt><dd>{mat?.name}</dd></div>
        <div><dt>Size</dt><dd>{(b.max[0] - b.min[0]).toFixed(1)} × {(b.max[1] - b.min[1]).toFixed(1)} × {(b.max[2] - b.min[2]).toFixed(1)} mm</dd></div>
        {m && <div className="wide"><dt>Centre of mass (mm)</dt><dd className="trip"><span>x {mm(m[2])}</span><span>y {mm(m[3])}</span><span>z {mm(m[4])}</span></dd></div>}
        {m && <div className="wide"><dt>Principal inertia (kg·mm²)</dt><dd className="trip"><span>{i(m[5])}</span><span>{i(m[6])}</span><span>{i(m[7])}</span></dd></div>}
        <div><dt>Triangles</dt><dd>{(b.tri.length / 3).toLocaleString()}</dd></div>
      </dl>
    </div>
  );
}
