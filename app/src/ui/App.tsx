import { useEffect, useRef, useState } from 'react';
import { KIT, engineInfo, kindOf, loadEngineInfo, partName, SLOT } from '../engine/kit';
import { KernelClient } from '../kernel/client';
import { MATERIALS, PRESETS, SHAPES, describeSize, fmtLen, fmtMass, kernelParams, materialByKey, specProblem, type PartSpec, type ShapeKind, type Units } from '../parts/catalog';
import { Bench3D } from '../scene/bench3d';
import {
  addPart, attach, clearBench, CONTROL, duplicateSelected, engineState, fallenParts, fitPart, fitProblem, focusSelected, kernelRef, kitPose, kitSpan, layoutKit, putBackFallen, redo,
  removeSelected, restore, select, setControl, setCutaway, setDesign, setGrid, setLamp, setRun, setSnap, setTool, setUnits, snapHint, socketPose, stepOnce, tipSelected, turnable,
  turnSelected, undo, unfitPart, unfitProblem, useStore, viewRef, type Saved,
} from '../store';
import { Studio } from '../studio/Studio';
import { deleteDesign, openStudio, useStudio } from '../studio/state';
import {
  cancelJoint, designSpec, editJoint, groundSelected, jointable, jointPick, JOINT_NAMES, makeJoint, removeJoint, setJointProps, setMotor, type JointKind, type JointRec,
} from '../store';
import { cancelCylDraft, crankCyls, draftCylinder, layOutSingle, makeCylinder, removeCylinder, replaceOnBench, setCrankLoad, setCylCtl } from '../store';
import { blockDesign } from '../studio/model';
const cylHooks = { draftCylinder, makeCylinder, cancelCylDraft, removeCylinder, setCylCtl, setCrankLoad, crankCyls, layOutSingle, replaceOnBench, setJointProps, blockDesign };
import { PistonSection, YourEngines } from './CylPanel';
import { Designer } from './Designer';
import { EnginePanel, engineSummary, useTick } from './EnginePanel';
import { PartIcon } from './PartIcon';
import { Tutorial } from './Tutorial';

const RATES: [number, string][] = [[1, '1×'], [0.5, '½×'], [0.1, '⅒×'], [0.01, '1⁄100×']];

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
        v = new Bench3D(host.current, k, bench, { select, snap: snapHint, fit: (uid) => void fitPart(uid), turnable, jointPick, jointable }, boot?.cam);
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
      // A handle for the end-to-end tests.
      (window as unknown as { __oe: unknown }).__oe = {
        kernel: k, view: v, store: useStore,
        engine: { fitPart, engineState, engineInfo, setControl, setDesign, socketPose, kitPose, CONTROL },
        joints: { jointPick, makeJoint, editJoint, setMotor, removeJoint, groundSelected },
        cyl: cylHooks,
      };
      v.setEngine(await loadEngineInfo(k));
      v.setKitSpan(kitSpan());
      useStore.setState({ ready: true, wasmKiB: Math.round(k.wasmBytes / 1024) });
      if (boot && boot.parts?.length) await restore(boot);
      else await restore(DEMO);
      // Older benches and the demo get the engine kit laid out in front.
      if (!useStore.getState().parts.some((p) => p.spec.kit != null)) {
        await layoutKit();
        useStore.setState({ past: [], future: [] });
      }
      useStore.setState({ booted: true });
    });
    return () => {
      alive = false;
      v?.dispose();
      k.worker.terminate();
    };
  }, [boot]);

  useEffect(() => {
    const onUp = (e: KeyboardEvent) => {
      if (e.key === 's' || e.key === 'S') {
        setControl(CONTROL.starter, 0);
        crankCyls(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (useStudio.getState().open) return; // the Part Studio has its own keys
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea')) return;
      if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey) {
        if (!e.repeat) {
          setControl(CONTROL.starter, 1);
          crankCyls(true);
        }
        return;
      }
      if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) return setCutaway(!useStore.getState().cutaway);
      if ((e.key === 'e' || e.key === 'E') && !e.ctrlKey && !e.metaKey) return viewRef()?.lookAtEngine();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        void duplicateSelected();
        return;
      }
      if (!mod && (e.key === 'm' || e.key === 'M')) return setTool(useStore.getState().tool === 'measure' ? 'hand' : 'measure');
      if (!mod && (e.key === 'j' || e.key === 'J')) return setTool(useStore.getState().tool === 'joint' ? 'hand' : 'joint');
      if (e.key === 'Enter' && useStore.getState().jointDraft) return void makeJoint();
      if (!mod && (e.key === 'n' || e.key === 'N')) return setSnap(!useStore.getState().snap);
      if (!mod && (e.key === 'r' || e.key === 'R')) return turnSelected(e.shiftKey ? -15 : 15);
      if (!mod && (e.key === 't' || e.key === 'T')) return tipSelected();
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
        if (useStore.getState().jointDraft || useStore.getState().jointPicks.length) return cancelJoint();
        if (useStore.getState().tool !== 'hand') setTool('hand');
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
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', () => {
      setControl(CONTROL.starter, 0);
      crankCyls(false);
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onUp);
    };
  }, []);

  const sel = s.parts.find((p) => p.uid === s.selected) ?? null;
  const studioOpen = useStudio((x) => x.open);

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
          {s.ready && <ToolPad />}
          {s.ready && s.tool === 'joint' && <JointPanel />}
          {s.booted && <Tutorial />}
          {s.note && <Note text={s.note} />}
          <div className="sheet-tabs">
            <button className={s.sheet === 'parts' ? 'on' : ''} onClick={() => useStore.setState({ sheet: s.sheet === 'parts' ? null : 'parts' })}>Parts</button>
            <button className={s.sheet === 'inspect' && s.panel === 'engine' ? 'on' : ''} onClick={() => useStore.setState({ sheet: s.sheet === 'inspect' && s.panel === 'engine' ? null : 'inspect', panel: 'engine' })}>Engine</button>
            <button className={s.sheet === 'inspect' && s.panel === 'design' ? 'on' : ''} onClick={() => useStore.setState({ sheet: s.sheet === 'inspect' && s.panel === 'design' ? null : 'inspect', panel: 'design' })}>Design</button>
            <button className={s.sheet === 'inspect' && s.panel === 'part' ? 'on' : ''} disabled={!sel} onClick={() => useStore.setState({ sheet: s.sheet === 'inspect' && s.panel === 'part' ? null : 'inspect', panel: 'part' })}>Part</button>
          </div>
        </div>
        <aside className={'inspector' + (s.sheet === 'inspect' ? ' open' : '')} aria-label="Engine and part details">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={s.panel === 'engine'} className={s.panel === 'engine' ? 'on' : ''} onClick={() => useStore.setState({ panel: 'engine' })}>Engine</button>
            <button role="tab" aria-selected={s.panel === 'design'} className={s.panel === 'design' ? 'on' : ''} onClick={() => useStore.setState({ panel: 'design' })}>Design</button>
            <button role="tab" aria-selected={s.panel === 'part'} className={s.panel === 'part' ? 'on' : ''} disabled={!sel} onClick={() => useStore.setState({ panel: 'part' })}>{sel ? sel.spec.name : 'Part'}</button>
          </div>
          {s.panel === 'part' && sel ? (sel.spec.kit != null ? <KitInspector uid={sel.uid} /> : <Inspector uid={sel.uid} />)
            : !s.ready ? <EmptyInspector /> : s.panel === 'design' ? <Designer /> : <><YourEngines /><EnginePanel /></>}
        </aside>
      </main>
      {s.help && <Help />}
      {studioOpen && <Studio />}
    </div>
  );
}

/** A fresh bench: empty but for the engine kit, which is laid out after this. */
const DEMO: Saved = { v: 3, units: 'mm', grid: true, parts: [] };

function TopBar() {
  const s = useStore();
  useTick(250);
  const snap = kernelRef()?.snap;
  return (
    <header className="top">
      <div className="brand">
        <h1>Open Engine</h1>
        <span>Sprint 5 · engines of your own</span>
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
        <button className="studio-btn" onClick={() => void openStudio()} disabled={!s.ready} title="Design your own parts">Part Studio</button>
        <button onClick={undo} disabled={!s.past.length} aria-label="Undo" title="Undo (Ctrl+Z)"><Icon stroke d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11" /></button>
        <button onClick={redo} disabled={!s.future.length} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Icon stroke d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 000 11H13" /></button>
        <div className="seg" role="group" aria-label="Units">
          {(['mm', 'in'] as Units[]).map((u) => (
            <button key={u} className={s.units === u ? 'on' : ''} onClick={() => setUnits(u)} aria-pressed={s.units === u}>{u}</button>
          ))}
        </div>
        <button className={s.grid ? 'on' : ''} onClick={() => setGrid(!s.grid)} aria-pressed={s.grid} title="Grid (G)">Grid</button>
        <button onClick={() => useStore.setState({ tutorial: s.tutorial == null ? 0 : null })} className={s.tutorial != null ? 'on' : ''} aria-pressed={s.tutorial != null}>Tutorial</button>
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
  const [find, setFind] = useState('');
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = PRESETS.map((p, i) => ({ p, i })).filter(({ p }) => {
    const text = `${p.name} ${materialByKey(p.material).name} ${SHAPES.find((d) => d.kind === p.kind)?.name ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });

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
      <EngineKit />
      <MyParts />
      <h3>Stock</h3>
      <p className="muted small">Click a part to drop it on the bench where you are looking.</p>
      <label className="vh" htmlFor="stock-search">Search stock</label>
      <input id="stock-search" className="search" type="search" placeholder="Search: steel, bar, ball…" value={find} onChange={(e) => setFind(e.target.value)} />
      {!shown.length && <p className="muted small">No stock matches “{find}”. Try a material or a shape, or cut your own below.</p>}
      <ul className="drawer">
        {shown.map(({ p, i }) => {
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

/** Parts designed in the Part Studio. */
function MyParts() {
  const s = useStore();
  const place = async (i: number) => {
    const d = s.myParts[i];
    try {
      await addPart(await designSpec(d));
      useStore.setState({ sheet: null });
    } catch (e) {
      useStore.setState({ note: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <>
      <div className="panel-head sub">
        <h3>My parts</h3>
        <button onClick={() => void openStudio()} disabled={!s.ready}>New part</button>
      </div>
      {!s.myParts.length && <p className="muted small">Design any part in the Part Studio: sketch it, extrude or revolve it, cut holes and patterns. It weighs what its solid and material weigh.</p>}
      <ul className="drawer mine">
        {s.myParts.map((d, i) => (
          <li key={d.id}>
            <button onClick={() => void place(i)} disabled={!s.ready} title="Drop it on the bench">
              <span className="pi">
                <b>{d.name}</b>
                <span>{materialByKey(d.material).name} · {d.features.length} feature{d.features.length === 1 ? '' : 's'}</span>
              </span>
            </button>
            <button className="ghost" onClick={() => void openStudio(d)} aria-label={`Edit ${d.name}`}>Edit</button>
            <button className="ghost danger" onClick={() => deleteDesign(d.id)} aria-label={`Delete ${d.name}`}>×</button>
          </li>
        ))}
      </ul>
    </>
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
          <div className="wide"><dt>{rec.spec.design ? 'Principal inertia' : 'Inertia about the centre of mass'} ({inertiaUnit})</dt>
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
        <button onClick={() => turnSelected(15)} title="R">Turn 15°</button>
        <button onClick={() => turnSelected(-15)} title="Shift+R">Turn back</button>
        <button onClick={tipSelected} title="T">Tip over</button>
      </div>
      {rec.spec.design && (
        <div className="row">
          <button onClick={() => void openStudio(rec.spec.design)}>Edit in Part Studio</button>
        </div>
      )}
      <PartJoints uid={rec.uid} />
      <PistonSection uid={rec.uid} />
      <div className="row">
        <button onClick={focusSelected} title="F">Focus</button>
        <button onClick={() => void duplicateSelected()} title="Ctrl+D">Duplicate</button>
        <button className="danger" onClick={removeSelected} title="Delete">Remove</button>
      </div>
      <p className="muted small">Drag the part to pick it up. Hold Shift while dragging to lift it, or use the mouse wheel. Let go mid-swing to throw it. Drag the blue ring round it to turn it; with Snap on it turns in 15° steps and lands square on the grid.</p>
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
      <p className="hint">{s.tool === 'joint'
        ? 'Joint: click a face or a round surface on the part that stays (or the bench), then one on the part that moves · Esc to cancel'
        : s.tool === 'measure'
        ? 'Tape: click two points on the bench or a part to measure between them · a third click starts again · Esc to put the tape away'
        : 'Drag a part to pick it up · drag the blue ring to turn it · drag empty space to orbit · right-drag or Shift-drag to pan · scroll to zoom'}</p>
    </div>
  );
}

/** The bench tools: the hand, the tape measure, snapping and the lamp. */
function ToolPad() {
  const s = useStore();
  const [lamp, setLampOpen] = useState(false);
  return (
    <div className="toolpad" role="toolbar" aria-label="Bench tools">
      <div className="seg vert" role="group" aria-label="Tool">
        <button className={s.tool === 'hand' ? 'on' : ''} aria-pressed={s.tool === 'hand'} onClick={() => setTool('hand')} title="Hand: pick parts up and turn them">Hand</button>
        <button className={s.tool === 'measure' ? 'on' : ''} aria-pressed={s.tool === 'measure'} onClick={() => setTool(s.tool === 'measure' ? 'hand' : 'measure')} title="Tape measure (M)">Tape</button>
        <button className={s.tool === 'joint' ? 'on' : ''} aria-pressed={s.tool === 'joint'} onClick={() => setTool(s.tool === 'joint' ? 'hand' : 'joint')} title="Joint: join two parts, or a part to the bench (J)">Joint</button>
      </div>
      <button className={s.snap ? 'on' : ''} aria-pressed={s.snap} onClick={() => setSnap(!s.snap)} title="Snap to the grid and to 15° (N)">Snap</button>
      <button className={lamp ? 'on' : ''} aria-expanded={lamp} onClick={() => setLampOpen(!lamp)} title="Bench lamp">Lamp</button>
      {lamp && (
        <div className="popover" role="group" aria-label="Bench lamp">
          <label className="switch">
            <input type="checkbox" checked={s.lamp.on} onChange={(e) => setLamp(e.target.checked)} />
            <span>Lamp {s.lamp.on ? 'on' : 'off'}</span>
          </label>
          <label htmlFor="lamp-power">Brightness</label>
          <input id="lamp-power" type="range" min={0.1} max={1.5} step={0.05} value={s.lamp.power} disabled={!s.lamp.on}
            onChange={(e) => setLamp(true, Number(e.target.value))} />
          <span className="muted small">{Math.round(s.lamp.power * 100)} %</span>
          <div className="row">
            <button onClick={() => viewRef()?.aimLamp('engine')}>Aim at the engine</button>
            <button onClick={() => viewRef()?.aimLamp('view')}>Aim where I'm looking</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ViewPad() {
  const v = viewRef();
  const views: ['fit' | 'top' | 'front' | 'side' | 'iso', string][] = [['fit', 'Bench'], ['top', 'Top'], ['front', 'Front'], ['side', 'Side'], ['iso', 'Iso']];
  return (
    <div className="viewpad" role="group" aria-label="Camera views">
      <button onClick={() => v?.lookAtEngine()} title="E">Engine</button>
      {views.map(([k, l]) => <button key={k} className={k === 'side' || k === 'iso' ? 'hide-sm' : ''} onClick={() => v?.view(k)}>{l}</button>)}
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
    ['Drag a kit part near its place on the engine', 'A green ghost shows where it goes; let go to fit it'],
    ['Hold S', 'Crank the engine with the starter motor'],
    ['C / E', 'Cutaway on or off / look at the engine'],
    ['Drag the blue ring / R, Shift+R', 'Turn the selected part (15° a press)'],
    ['T', 'Tip the selected part over a quarter turn'],
    ['Ctrl+D', 'Duplicate the selected piece of stock'],
    ['M', 'Tape measure: click two points to measure between them'],
    ['N', 'Snap to the grid and to 15° when placing, turning and measuring'],
    ['J', 'Joint tool: click a face or round surface on two parts (or a part and the bench) to join them rigidly, on a hinge or on a slider'],
    ['Enter / Esc', 'Make the joint being set up / cancel it'],
    ['Part Studio (top bar)', 'Design any part: sketch, extrude, revolve, cut, pattern and mirror it, then place it on the bench'],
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
          This is Sprint 5 of the roadmap: design any part in the Part Studio, put parts together with joints and motors, make a cylinder from your own
          piston, crank and head, and run it on a dyno; or design a kit engine (one or two cylinders, any bore, stroke, rod, compression and cam timing),
          build it and run it. The physics kernel (Rust, compiled to WebAssembly, {useStore.getState().wasmKiB} KiB) simulates
          every part's mass and inertia, contact and friction, the joints that hold the engine together, and the gas in the cylinder: valve flow, the carburettor,
          the flame, heat loss to the walls and the exhaust, at up to 10,000 steps per second.
        </p>
      </div>
    </div>
  );
}

/** Setting up a joint: the two origins picked, then its type, flip, offset and angle. */
function JointPanel() {
  const s = useStore();
  const d = s.jointDraft;
  const name = (uid: number | null) => (uid == null ? 'the bench' : s.parts.find((p) => p.uid === uid)?.spec.name ?? 'part');
  if (!d) {
    return (
      <div className="joint-panel" role="group" aria-label="Joint">
        <b>Joint</b>
        <span className="muted small">
          {s.jointPicks.length
            ? `Origin 1 on ${name(s.jointPicks[0].uid)}. Now click a face or round surface on the part that moves.`
            : 'Click a face or round surface on the part that stays put, or a spot on the bench.'}
        </span>
        {s.jointPicks.length > 0 && <button className="ghost" onClick={cancelJoint}>Start again</button>}
      </div>
    );
  }
  const kinds: [JointKind, string, string][] = [
    [0, 'Rigid', 'Locked together'],
    [1, 'Revolute', 'Turns about the axis'],
    [2, 'Slider', 'Slides along the axis'],
  ];
  return (
    <div className="joint-panel" role="group" aria-label="Joint">
      <b>{name(d.b.uid)} → {name(d.a.uid)}</b>
      <div className="seg" role="group" aria-label="Joint type">
        {kinds.map(([k, l, t]) => (
          <button key={k} className={d.kind === k ? 'on' : ''} aria-pressed={d.kind === k} title={t} onClick={() => editJoint({ kind: k })}>{l}</button>
        ))}
      </div>
      <div className="joint-fields">
        <label className="tick"><input type="checkbox" checked={d.flip} onChange={(e) => editJoint({ flip: e.target.checked })} /> Flip</label>
        <label>
          <span>Offset</span>
          <input type="number" step={1} value={+(d.offset * 1000).toFixed(2)} onChange={(e) => Number.isFinite(+e.target.value) && editJoint({ offset: +e.target.value / 1000 })} aria-label="Offset along the axis, mm" />
          <span className="muted">mm</span>
        </label>
        <label>
          <span>Angle</span>
          <input type="number" step={15} value={d.angle} onChange={(e) => Number.isFinite(+e.target.value) && editJoint({ angle: +e.target.value })} aria-label="Angle about the axis, degrees" />
          <span className="muted">°</span>
        </label>
      </div>
      <div className="row">
        <button onClick={cancelJoint}>Cancel</button>
        <button className="primary" onClick={() => void makeJoint()} title="Enter">Make joint</button>
      </div>
    </div>
  );
}

/** The joints on a part, with live readings and a motor for each. */
function PartJoints({ uid }: { uid: number }) {
  const s = useStore();
  useTick(150);
  const mine = s.joints.filter((j) => j.a === uid || j.b === uid);
  const other = (j: JointRec) => {
    const o = j.a === uid ? j.b : j.a;
    return o === 0 ? 'the bench' : s.parts.find((p) => p.uid === o)?.spec.name ?? 'a part';
  };
  return (
    <>
      <div className="panel-head sub">
        <h3>Joints</h3>
        <span className="row tight">
          <button onClick={() => setTool('joint')} disabled={!jointable(uid)}>Add</button>
          <button onClick={() => void groundSelected()} disabled={!jointable(uid)} title="Fix it to the bench where it is">Ground</button>
        </span>
      </div>
      {!mine.length && <p className="muted small">{jointable(uid) ? 'None. Use the Joint tool (J) to join it to another part or to the bench.' : 'Engine kit parts fit to the engine stand instead.'}</p>}
      {mine.map((j) => <JointRow key={j.id} j={j} other={other(j)} />)}
    </>
  );
}

function JointRow({ j, other }: { j: JointRec; other: string }) {
  const live = kernelRef()?.snap.joints.get(j.id);
  const m = j.motor;
  const revolve = j.kind === 1, slide = j.kind === 2;
  return (
    <div className="joint-row">
      <div className="panel-head">
        <b>{JOINT_NAMES[j.kind]} to {other}</b>
        <button className="ghost danger" onClick={() => void removeJoint(j.id)} aria-label="Remove joint">Remove</button>
      </div>
      {live && (revolve || slide) && (
        <dl className="facts">
          <div><dt>{revolve ? 'Angle' : 'Travel'}</dt><dd>{revolve ? `${((live.value * 180) / Math.PI).toFixed(0)}°` : `${(live.value * 1000).toFixed(1)} mm`}</dd></div>
          <div><dt>{revolve ? 'Speed' : 'Speed'}</dt><dd>{revolve ? `${((live.rate * 30) / Math.PI).toFixed(0)} rpm` : `${(live.rate * 1000).toFixed(0)} mm/s`}</dd></div>
          {m.on && <div><dt>Motor {revolve ? 'torque' : 'force'}</dt><dd>{live.drive.toFixed(2)} {revolve ? 'N·m' : 'N'}</dd></div>}
          {m.on && <div><dt>Motor power</dt><dd>{(live.drive * live.rate).toFixed(1)} W</dd></div>}
        </dl>
      )}
      {(revolve || slide) && (
        <div className="joint-motor">
          <label className="tick"><input type="checkbox" checked={m.on} onChange={(e) => setMotor(j.id, { ...m, on: e.target.checked })} /> Motor</label>
          <label>
            <input type="number" step={revolve ? 50 : 10} value={m.speed} onChange={(e) => Number.isFinite(+e.target.value) && setMotor(j.id, { ...m, speed: +e.target.value })} aria-label={revolve ? 'Motor speed, rpm' : 'Motor speed, mm/s'} />
            <span className="muted">{revolve ? 'rpm' : 'mm/s'}</span>
          </label>
          <label>
            <input type="number" step={revolve ? 1 : 10} min={0} value={m.max} onChange={(e) => Number.isFinite(+e.target.value) && setMotor(j.id, { ...m, max: Math.max(0, +e.target.value) })} aria-label={revolve ? 'Largest torque, N·m' : 'Largest force, N'} />
            <span className="muted">{revolve ? 'N·m' : 'N'} max</span>
          </label>
        </div>
      )}
      {(revolve || slide) && <JointPropsView j={j} />}
    </div>
  );
}

/** A joint's friction and damping, and a slider's stops, as the kernel has them. */
function JointPropsView({ j }: { j: JointRec }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<number[]>([]);
  useEffect(() => {
    if (open) void kernelRef()?.list('fo_joint_info', j.id).then(setInfo);
  }, [open, j.id, j.props]);
  const revolve = j.kind === 1;
  const num = (v: string) => (v.trim() === '' || !Number.isFinite(+v) ? null : +v);
  const stop = (k: 'lo' | 'hi', v: number) => (
    <label>
      <span>{k === 'lo' ? 'Stop below' : 'Stop above'}</span>
      <input type="number" step={1} placeholder="none" value={Number.isFinite(v) ? +(v * 1000).toFixed(1) : ''} aria-label={`${k === 'lo' ? 'Lower' : 'Upper'} travel stop, mm from where the joint was made`}
        onChange={(e) => setJointProps(j.id, { [k]: num(e.target.value) == null ? null : num(e.target.value)! / 1000 })} />
      <span className="muted">mm</span>
    </label>
  );
  return (
    <>
      <button className="ghost toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide friction and stops' : revolve ? 'Friction' : 'Friction and stops'}</button>
      {open && info.length >= 6 && (
        <div className="joint-fields joint-props">
          <label>
            <span>Friction</span>
            <input type="number" step={revolve ? 0.05 : 1} min={0} value={+info[0].toFixed(3)} aria-label={revolve ? 'Friction torque, N·m' : 'Friction force, N'}
              onChange={(e) => num(e.target.value) != null && setJointProps(j.id, { friction: num(e.target.value)! })} />
            <span className="muted">{revolve ? 'N·m' : 'N'}</span>
          </label>
          <label>
            <span>Damping</span>
            <input type="number" step={revolve ? 0.001 : 0.5} min={0} value={+info[2].toFixed(4)} aria-label={revolve ? 'Damping, N·m per rad/s' : 'Damping, N per m/s'}
              onChange={(e) => num(e.target.value) != null && setJointProps(j.id, { damping: num(e.target.value)! })} />
            <span className="muted">{revolve ? 'N·m·s' : 'N·s/m'}</span>
          </label>
          {!revolve && stop('lo', info[4])}
          {!revolve && stop('hi', info[5])}
          {info[1] > 0 && <p className="muted small">Plus {revolve ? `${(info[1] * 1000).toFixed(2)} mm` : info[1].toFixed(3)} × the load it carries{revolve ? ' (the bearing’s friction radius)' : ''}.</p>}
        </div>
      )}
    </>
  );
}

/** A short message from the engine stand, fading after a few seconds. */
function Note({ text }: { text: string }) {
  useEffect(() => {
    const t = setTimeout(() => useStore.setState({ note: null }), 3500);
    return () => clearTimeout(t);
  }, [text]);
  return <div className="note" role="status">{text}</div>;
}

/** The engine kit: every part, where it is, and a quick way to fit it. */
function EngineKit() {
  const s = useStore();
  useTick(300);
  const st = engineState();
  const info = engineInfo();
  if (!info) return null;
  const present = new Map(s.parts.filter((p) => p.spec.kit != null).map((p) => [p.spec.kit!, p]));
  const missing = info.codes.filter((c) => !present.has(c)).length;
  return (
    <>
      <div className="panel-head">
        <h3>Engine kit</h3>
        {missing > 0 && <button className="ghost" onClick={() => layoutKit()}>Lay out {missing === info.codes.length ? 'the kit' : `${missing} missing`}</button>}
      </div>
      <p className="muted small">
        {engineSummary(info)}. Fit the parts in order: drag each onto the engine, or press Fit.{' '}
        <button className="linkish" onClick={() => useStore.setState({ panel: 'design', sheet: window.matchMedia('(max-width: 760px)').matches ? 'inspect' : s.sheet })}>Design a different engine</button>
      </p>
      <ol className="kit">
        {info.codes.map((code) => {
          const rec = present.get(code);
          const fitted = !!st?.fitted[code];
          const why = rec && !fitted ? fitProblem(code) : null;
          const name = partName(code);
          return (
            <li key={code} className={fitted ? 'fitted' : ''} data-slot={code}>
              <button className="kit-name" onClick={() => rec && select(rec.uid)} disabled={!rec}>
                <b>{name}</b>
                <span>{fitted ? 'Fitted' : rec ? (why ?? 'Ready to fit') : 'Not on the bench'}</span>
              </button>
              {rec && !fitted && (
                <button className={why ? '' : 'primary'} disabled={!!why} onClick={() => fitPart(rec.uid)} aria-label={`Fit the ${name.toLowerCase()}`}>Fit</button>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** A kit part: what it does, and fitting it to or taking it off the engine. */
function KitInspector({ uid }: { uid: number }) {
  const s = useStore();
  useTick(200);
  const rec = s.parts.find((p) => p.uid === uid);
  const info = engineInfo();
  if (!rec || rec.spec.kit == null || !info) return null;
  const code = rec.spec.kit;
  const k = KIT[kindOf(code)];
  const fitted = !!rec.fitted;
  const why = fitted ? unfitProblem(code) : fitProblem(code);
  const u = s.units;
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>{partName(code)}</h2>
        <span className="chip">{fitted ? 'Fitted' : 'On the bench'}</span>
      </div>
      <p className="muted small">{k.blurb(info)} · {materialByKey(k.material).name.split(' ')[0]}</p>
      <p>{k.role(info)}</p>
      <dl className="facts">
        <div className="big"><dt>Mass</dt><dd>{rec.mass ? fmtMass(rec.mass[1], u) : '…'}</dd></div>
      </dl>
      <div className="row">
        {fitted ? (
          <button disabled={!!why} onClick={() => unfitPart(uid)}>Take off</button>
        ) : (
          <button className="primary" disabled={!!why} onClick={() => fitPart(uid)}>Fit to the engine</button>
        )}
        <button onClick={focusSelected} title="F">Focus</button>
      </div>
      {!fitted && (
        <div className="row">
          <button onClick={() => turnSelected(15)} title="R">Turn 15°</button>
          <button onClick={tipSelected} title="T">Tip over</button>
        </div>
      )}
      {why && <p className="warn">{why}</p>}
      {!fitted && !why && <p className="muted small">Or drag it to the engine: a green ghost shows where it goes, and it fits when you let go.</p>}
      {fitted && k.kind === SLOT.flywheel && <p className="muted small">Grab the flywheel rim and drag to turn the engine over by hand.</p>}
    </div>
  );
}
