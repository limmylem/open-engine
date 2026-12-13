import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Pose } from '../kernel/protocol';
import { KernelClient } from '../kernel/client';
import { MATERIALS, PRESETS, SHAPES, describeSize, fmtLen, fmtMass, kernelParams, materialByKey, specProblem, type PartSpec, type ShapeKind, type Units } from '../parts/catalog';
import { Bench3D } from '../scene/bench3d';
import {
  addPart, attach, clearBench, fallenParts, focusSelected, kernelRef, putBackFallen, redo, removeSelected, restore,
  select, setGrid, setRun, setUnits, stepOnce, undo, useStore, viewRef, type Saved,
} from '../store';
import { PartIcon } from './PartIcon';

const RATES: [number, string][] = [[1, '1×'], [0.5, '½×'], [0.1, '⅒×'], [0.01, '1⁄100×']];

/** Re-render on a timer, for live readouts that come from the physics snapshot. */
function useTick(ms: number) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export function App({ boot }: { boot: Saved | null }) {
  const host = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLDivElement>(null);
  const s = useStore();

  useEffect(() => {
    const k = new KernelClient();
    k.onError = (m) => useStore.setState({ error: m });
    let v: Bench3D | null = null;
    let alive = true;
    k.ready().then(async (bench) => {
      if (!alive || !host.current) return;
      try {
        v = new Bench3D(host.current, k, bench, { select }, boot?.cam);
      } catch (e) {
        // No WebGL (hardware acceleration off, a locked-down browser): say so plainly rather than stop.
        // The kernel is fine, so prove it with one real computation: the mass of the demo flywheel blank.
        const fly = PRESETS.find((p) => p.name === 'Flywheel blank') ?? PRESETS[0];
        const m = await k.mass(fly.kind, kernelParams(fly), materialByKey(fly.material).density).catch(() => null);
        useStore.setState({
          wasmKiB: Math.round(k.wasmBytes / 1024),
          noGL: (e instanceof Error ? e.message : String(e)) + (m ? ` · kernel check: ${fly.name} = ${fmtMass(m[1], 'mm')}` : ''),
        });
        return;
      }
      v.tagEl = tag.current;
      attach(k, v);
      (window as unknown as { __oe: unknown }).__oe = { kernel: k, view: v, store: useStore };
      useStore.setState({ ready: true, wasmKiB: Math.round(k.wasmBytes / 1024) });
      if (boot && boot.parts?.length) await restore(boot);
      else await restore(DEMO);
    });
    return () => {
      alive = false;
      v?.dispose();
      k.worker.terminate();
    };
  }, [boot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod) {
        return;
      } else if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
      else if (e.key === 'f' || e.key === 'F') focusSelected();
      else if (e.key === ' ') {
        e.preventDefault();
        const st = useStore.getState();
        setRun(!st.paused);
      } else if (e.key === 'Escape') {
        select(null);
        useStore.setState({ help: false });
      } else if (e.key === 'g' || e.key === 'G') setGrid(!useStore.getState().grid);
      else if (e.key === 'u' || e.key === 'U') setUnits(useStore.getState().units === 'mm' ? 'in' : 'mm');
      else if (e.key === '?') useStore.setState({ help: !useStore.getState().help });
      else if (e.key === '1') viewRef()?.view('top');
      else if (e.key === '2') viewRef()?.view('front');
      else if (e.key === '3') viewRef()?.view('side');
      else if (e.key === '0') viewRef()?.view('iso');
      else if (e.key === '.') stepOnce();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sel = s.parts.find((p) => p.uid === s.selected) ?? null;

  return (
    <div className="app">
      <TopBar />
      <main>
        <aside className={'cabinet' + (s.sheet === 'parts' ? ' open' : '')} aria-label="Parts cabinet">
          <Cabinet />
        </aside>
        <div className="viewport">
          <div ref={host} className="gl" />
          <div ref={tag} className="tag" aria-hidden="true">
            {sel && (
              <>
                <b>{sel.spec.name}</b>
                <span>{sel.mass ? fmtMass(sel.mass[1], s.units) : ''}</span>
              </>
            )}
          </div>
          {!s.ready && !s.error && !s.noGL && <div className="loading">Starting the physics kernel…</div>}
          {s.noGL && (
            <div className="loading err">
              <b>This browser could not start 3D graphics.</b>
              <span>
                The physics kernel is running ({s.wasmKiB} KiB of WebAssembly), but the workbench needs WebGL to draw. Turn on
                hardware acceleration in your browser settings, or open this page in another browser.
              </span>
              <small>{s.noGL}</small>
            </div>
          )}
          {s.error && (
            <div className="loading err">
              <b>The physics kernel could not start.</b>
              <span>{s.error}</span>
            </div>
          )}
          {s.ready && <Hud />}
          {s.ready && <ViewPad />}
          <div className="sheet-tabs">
            <button className={s.sheet === 'parts' ? 'on' : ''} onClick={() => useStore.setState({ sheet: s.sheet === 'parts' ? null : 'parts' })}>Parts</button>
            <button className={s.sheet === 'inspect' ? 'on' : ''} disabled={!sel} onClick={() => useStore.setState({ sheet: s.sheet === 'inspect' ? null : 'inspect' })}>Inspector</button>
          </div>
        </div>
        <aside className={'inspector' + (s.sheet === 'inspect' ? ' open' : '') + (sel ? '' : ' empty')} aria-label="Inspector">
          {sel ? <Inspector uid={sel.uid} /> : <EmptyInspector />}
        </aside>
      </main>
      {s.help && <Help />}
    </div>
  );
}

/** A bench that opens mid-use: a few pieces of stock already lying on it. */
function demoPose(x: number, h: number, z: number, yaw: number, lying: boolean): Pose {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, lying ? Math.PI / 2 : 0, 'YXZ'));
  return { p: [x, 0.9 + h + 0.001, z], q: [q.x, q.y, q.z, q.w] };
}

const DEMO: Saved = {
  v: 1,
  units: 'mm',
  grid: true,
  parts: [
    { spec: PRESETS[1], pose: demoPose(-0.3, 0.015, 0.04, 0, false) },
    { spec: PRESETS[0], pose: demoPose(0.06, 0.01, 0.2, 0.5, true) },
    { spec: PRESETS[4], pose: demoPose(0.3, 0.012, -0.04, -0.3, true) },
    { spec: PRESETS[3], pose: demoPose(0.03, 0.015, -0.13, 0.7, false) },
    { spec: PRESETS[5], pose: demoPose(0.42, 0.02, 0.22, 0, false) },
    { spec: PRESETS[7], pose: demoPose(-0.1, 0.025, -0.32, 0.25, false) },
  ],
};

function TopBar() {
  const s = useStore();
  useTick(250);
  const snap = kernelRef()?.snap;
  return (
    <header className="top">
      <div className="brand">
        <h1>Open Engine</h1>
        <span>Sprint 1 · the bench</span>
      </div>
      <div className="transport" role="group" aria-label="Simulation">
        <button className="primary" onClick={() => setRun(!s.paused)} aria-label={s.paused ? 'Run simulation' : 'Pause simulation'} title="Space">
          {s.paused ? <Icon d="M7 5l12 7-12 7z" /> : <Icon d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />}
          <span>{s.paused ? 'Run' : 'Pause'}</span>
        </button>
        <button onClick={stepOnce} disabled={!s.paused} aria-label="Step 10 milliseconds" title="Step 10 ms (.)">
          <Icon d="M6 5l9 7-9 7zM16 5h2.5v14H16z" />
        </button>
        <label className="rate">
          <span className="vh">Simulation rate</span>
          <select id="rate" value={s.rate} onChange={(e) => setRun(s.paused, Number(e.target.value))}>
            {RATES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}
          </select>
        </label>
        <div className="readout" title="Simulated time · achieved speed">
          <b>{(snap?.time ?? 0).toFixed(2)} s</b>
          <span>{s.paused ? 'paused' : `${(snap?.speed ?? 0).toFixed(2)}× real time`}</span>
        </div>
      </div>
      <div className="tools">
        <button onClick={undo} disabled={!s.past.length} aria-label="Undo" title="Undo (Ctrl+Z)"><Icon stroke d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11" /></button>
        <button onClick={redo} disabled={!s.future.length} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Icon stroke d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 000 11H13" /></button>
        <div className="seg" role="group" aria-label="Units">
          {(['mm', 'in'] as Units[]).map((u) => (
            <button key={u} className={s.units === u ? 'on' : ''} onClick={() => setUnits(u)} aria-pressed={s.units === u}>{u}</button>
          ))}
        </div>
        <button className={s.grid ? 'on' : ''} onClick={() => setGrid(!s.grid)} aria-pressed={s.grid} title="Grid (G)">Grid</button>
        <button onClick={() => useStore.setState({ help: true })} aria-label="Controls and help" title="Help (?)">?</button>
      </div>
    </header>
  );
}

function Icon({ d, stroke }: { d: string; stroke?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path d={d} fill={stroke ? 'none' : 'currentColor'} stroke={stroke ? 'currentColor' : 'none'} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function usePresetMasses(ready: boolean) {
  const [m, setM] = useState<(number | null)[]>([]);
  useEffect(() => {
    if (!ready) return;
    const k = kernelRef();
    Promise.all(PRESETS.map((p) => k.mass(p.kind, kernelParams(p), materialByKey(p.material).density))).then((r) => setM(r.map((x) => (x ? x[1] : null))));
  }, [ready]);
  return m;
}

function Cabinet() {
  const s = useStore();
  const masses = usePresetMasses(s.ready);
  const [custom, setCustom] = useState<PartSpec>({ name: 'Custom stock', kind: 0, dims: [0.03, 0.08, 0], material: 'steel-1045' });
  const [cMass, setCMass] = useState<number | null>(null);
  const problem = specProblem(custom);
  const u = s.units;
  const toDisp = (m: number) => (u === 'in' ? +(m / 0.0254).toFixed(3) : +(m * 1000).toFixed(2));
  const fromDisp = (v: number) => (u === 'in' ? v * 0.0254 : v / 1000);
  const shape = SHAPES.find((d) => d.kind === custom.kind)!;

  useEffect(() => {
    if (!s.ready || problem) return setCMass(null);
    let live = true;
    kernelRef().mass(custom.kind, kernelParams(custom), materialByKey(custom.material).density).then((m) => live && setCMass(m ? m[1] : null));
    return () => { live = false; };
  }, [custom, s.ready, problem]);

  const drop = (spec: PartSpec) => {
    addPart(spec);
    useStore.setState({ sheet: null });
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Parts cabinet</h2>
        <button className="ghost" onClick={clearBench} disabled={!s.parts.length}>Clear bench</button>
      </div>
      <p className="muted small">Click a part to drop it on the bench where you are looking.</p>
      <ul className="drawer">
        {PRESETS.map((p, i) => {
          const m = materialByKey(p.material);
          return (
            <li key={p.name}>
              <button onClick={() => drop(p)} disabled={!s.ready}>
                <PartIcon spec={p} />
                <span className="pi">
                  <b>{p.name}</b>
                  <span>{m.name} · {describeSize(p, u)}</span>
                </span>
                <span className="pm">{masses[i] != null ? fmtMass(masses[i]!, u) : ''}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <h3>Cut your own stock</h3>
      <div className="form">
        <label htmlFor="c-shape">Shape</label>
        <select id="c-shape" value={custom.kind} onChange={(e) => {
          const kind = Number(e.target.value) as ShapeKind;
          const dims: Record<number, [number, number, number]> = { 0: [0.03, 0.08, 0], 1: [0.05, 0.04, 0.06], 2: [0.08, 0.02, 0.05], 3: [0.03, 0, 0], 4: [0.03, 0.08, 0] };
          setCustom({ ...custom, kind, dims: dims[kind] });
        }}>
          {SHAPES.map((d) => <option key={d.kind} value={d.kind}>{d.name}</option>)}
        </select>
        <label htmlFor="c-mat">Material</label>
        <select id="c-mat" value={custom.material} onChange={(e) => setCustom({ ...custom, material: e.target.value })}>
          {MATERIALS.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
        </select>
        {shape.dims.map((label, i) => label && (
          <div className="dim" key={label}>
            <label htmlFor={`c-d${i}`}>{label}</label>
            <span className="unit-input">
              <input id={`c-d${i}`} type="number" inputMode="decimal" step={u === 'in' ? 0.125 : 1} min={0}
                value={toDisp(custom.dims[i])}
                onChange={(e) => {
                  const d = [...custom.dims] as [number, number, number];
                  d[i] = fromDisp(Number(e.target.value));
                  setCustom({ ...custom, dims: d });
                }} />
              <span>{u}</span>
            </span>
          </div>
        ))}
        <div className="calc">
          {problem ? <span className="warn">{problem}</span> : (
            <>
              <span>Mass from geometry</span>
              <b>{cMass != null ? fmtMass(cMass, u) : '…'}</b>
            </>
          )}
        </div>
        <button className="primary wide" disabled={!!problem || !s.ready} onClick={() => drop({ ...custom, name: `${SHAPES.find((d) => d.kind === custom.kind)!.name.split(' /')[0]}` })}>Drop on bench</button>
      </div>
    </div>
  );
}

function EmptyInspector() {
  return (
    <div className="panel">
      <h2>Inspector</h2>
      <p className="muted">Select a part to see its mass, inertia and motion. Everything is computed by the physics kernel from the part's geometry and material.</p>
    </div>
  );
}

function Inspector({ uid }: { uid: number }) {
  const s = useStore();
  useTick(120);
  const rec = s.parts.find((p) => p.uid === uid);
  if (!rec) return null;
  const u = s.units;
  const m = materialByKey(rec.spec.material);
  const st = kernelRef()?.snap.bodies.get(rec.kid);
  const top = viewRef()?.bench.topY ?? 0.9;
  const speed = st ? Math.hypot(...st.v) : 0;
  const spin = st ? Math.hypot(...st.w) : 0;
  const ke = st && rec.mass ? 0.5 * rec.mass[1] * speed * speed : 0;
  const state = !st ? '' : st.p[1] < top - 0.05 ? 'On the floor' : st.asleep ? 'Resting' : st.touching ? (speed > 0.01 || spin > 0.2 ? 'Sliding or rolling' : 'Settling') : 'In the air';
  const inertiaUnit = u === 'in' ? 'lb·in²' : 'kg·mm²';
  const iconv = (v: number) => (u === 'in' ? v / (0.45359237 * 0.0254 * 0.0254) : v * 1e6);
  const fmtI = (v: number) => {
    const x = iconv(v);
    return x >= 100 ? x.toFixed(0) : x >= 1 ? x.toFixed(2) : x.toPrecision(3);
  };
  const vol = rec.mass ? rec.mass[0] : 0;
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>{rec.spec.name}</h2>
        <span className="chip">{state}</span>
      </div>
      <p className="muted small">{m.name} · {describeSize(rec.spec, u)}</p>
      <dl className="facts">
        <div className="big"><dt>Mass</dt><dd>{rec.mass ? fmtMass(rec.mass[1], u) : '…'}</dd></div>
        <div><dt>Volume</dt><dd>{u === 'in' ? `${(vol / 1.6387064e-5).toFixed(3)} in³` : `${(vol * 1e6).toFixed(2)} cm³`}</dd></div>
        <div><dt>Density</dt><dd>{u === 'in' ? `${(m.density * 3.6127292e-5).toFixed(4)} lb/in³` : `${m.density} kg/m³`}</dd></div>
        {rec.mass && (
          <div className="wide"><dt>Inertia about the centre of mass ({inertiaUnit})</dt>
            <dd className="trip"><span>x {fmtI(rec.mass[2])}</span><span>y {fmtI(rec.mass[3])}</span><span>z {fmtI(rec.mass[4])}</span></dd>
          </div>
        )}
      </dl>
      <h3>Live</h3>
      <dl className="facts">
        <div><dt>Height above bench</dt><dd>{st ? fmtLen(st.p[1] - top, u, u === 'in' ? 2 : 0) : '…'}</dd></div>
        <div><dt>Speed</dt><dd>{u === 'in' ? `${(speed / 0.0254).toFixed(1)} in/s` : `${(speed * 1000).toFixed(0)} mm/s`}</dd></div>
        <div><dt>Spin</dt><dd>{(spin * 60 / (2 * Math.PI)).toFixed(0)} rpm</dd></div>
        <div><dt>Kinetic energy</dt><dd>{ke < 1 ? `${(ke * 1000).toFixed(1)} mJ` : `${ke.toFixed(2)} J`}</dd></div>
        <div><dt>Friction vs maple (static / sliding)</dt><dd>{Math.sqrt(m.muS * 0.5).toFixed(2)} / {Math.sqrt(m.muD * 0.38).toFixed(2)}</dd></div>
        <div><dt>Bounce (restitution)</dt><dd>{Math.min(m.restitution, 0.35).toFixed(2)}</dd></div>
      </dl>
      <div className="row">
        <button onClick={focusSelected} title="F">Focus</button>
        <button className="danger" onClick={removeSelected} title="Delete">Remove</button>
      </div>
      <p className="muted small">Drag the part to pick it up. Hold Shift while dragging to lift it, or use the mouse wheel. Let go mid-swing to throw it.</p>
    </div>
  );
}

function Hud() {
  const s = useStore();
  useTick(200);
  const snap = kernelRef()?.snap;
  const fallen = fallenParts().length;
  if (!snap) return null;
  const total = snap.kinetic + snap.potential;
  return (
    <div className="hud">
      <div className="hud-row">
        <span>Parts <b>{s.parts.length}</b></span>
        <span>Kinetic <b>{snap.kinetic < 1 ? `${(snap.kinetic * 1000).toFixed(0)} mJ` : `${snap.kinetic.toFixed(2)} J`}</b></span>
        <span title="Kinetic + gravitational potential energy of all parts, measured from the floor">Total energy <b>{total.toFixed(2)} J</b></span>
        <span className="hide-sm">Kernel <b>{(snap.stepsPerSec / 1000).toFixed(1)}k steps/s</b></span>
      </div>
      {fallen > 0 && <button className="primary" onClick={putBackFallen}>Put {fallen} fallen part{fallen > 1 ? 's' : ''} back on the bench</button>}
      <p className="hint">Drag a part to pick it up · drag empty space to orbit · right-drag or Shift-drag to pan · scroll to zoom</p>
    </div>
  );
}

function ViewPad() {
  const v = viewRef();
  const views: ['fit' | 'top' | 'front' | 'side' | 'iso', string][] = [['fit', 'Bench'], ['top', 'Top'], ['front', 'Front'], ['side', 'Side'], ['iso', 'Iso']];
  return (
    <div className="viewpad" role="group" aria-label="Camera views">
      {views.map(([k, l]) => <button key={k} onClick={() => v?.view(k)}>{l}</button>)}
    </div>
  );
}

function Help() {
  const rows: [string, string][] = [
    ['Drag a part', 'Pick it up with your hand (up to 120 N, like a real grip)'],
    ['Shift + drag a part / scroll while holding', 'Lift or lower it'],
    ['Let go while moving', 'Throw it'],
    ['Click a part', 'Select it and read its mass, inertia and motion'],
    ['Drag empty space / right-drag', 'Orbit the camera'],
    ['Shift-drag or middle-drag', 'Pan'],
    ['Scroll / pinch', 'Zoom toward the cursor'],
    ['F', 'Focus on the selected part'],
    ['1 / 2 / 3 / 0', 'Top / front / side / iso view'],
    ['Space', 'Pause or run the simulation'],
    ['.', 'Step 10 ms while paused'],
    ['Delete', 'Remove the selected part'],
    ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'],
    ['G / U', 'Grid on or off / switch mm and inches'],
  ];
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="help-title" onClick={() => useStore.setState({ help: false })}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2 id="help-title">Controls</h2>
          <button className="ghost" onClick={() => useStore.setState({ help: false })}>Close</button>
        </div>
        <table>
          <tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody>
        </table>
        <p className="muted small">
          This is Sprint 1 of the roadmap: the workbench, the parts cabinet and the physics kernel (Rust, compiled to WebAssembly, {useStore.getState().wasmKiB} KiB).
          Every part's mass and inertia come from its geometry and material; contact, friction, bouncing and rolling are simulated at 2,000 steps per second. Joints, gears and engines come next.
        </p>
      </div>
    </div>
  );
}
