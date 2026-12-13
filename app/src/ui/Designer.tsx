// The engine designer: choose a layout and size the engine, see what follows from it, and
// have the stand build its kit.
import { useEffect, useState } from 'react';
import { engineInfo, isStock, LAYOUT, LAYOUTS, STOCK, type Design } from '../engine/kit';
import { engineState, setDesign, useStore, viewRef } from '../store';

const PRESETS: { name: string; d: Design }[] = [
  { name: 'Bench single (stock)', d: STOCK },
  { name: 'Big single', d: { ...STOCK, bore: 0.09, stroke: 0.07, rod: 0.12, cr: 9, flywheel: 0.22 } },
  { name: 'Short-stroke revver', d: { ...STOCK, bore: 0.08, stroke: 0.04, rod: 0.08, cr: 10.5, flywheel: 0.16 } },
  { name: 'Parallel twin, 360°', d: { ...STOCK, layout: LAYOUT.inline360 } },
  { name: 'Parallel twin, 180°', d: { ...STOCK, layout: LAYOUT.inline180 } },
  { name: 'V-twin, 90°', d: { ...STOCK, layout: LAYOUT.vee, vee: 90, bore: 0.076, stroke: 0.064, rod: 0.11, flywheel: 0.2 } },
  { name: 'V-twin, 45°', d: { ...STOCK, layout: LAYOUT.vee, vee: 45, bore: 0.076, stroke: 0.064, rod: 0.11, flywheel: 0.22 } },
  { name: 'Boxer twin', d: { ...STOCK, layout: LAYOUT.flat, bore: 0.078, stroke: 0.06, rod: 0.105, flywheel: 0.2 } },
];

/** The same limits the kernel checks (`Design::check`), as plain words. */
function problem(d: Design): string | null {
  const r = d.stroke / 2;
  const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo - 1e-9 && v <= hi + 1e-9;
  if (!within(d.bore, 0.04, 0.11)) return 'Bore must be 40–110 mm.';
  if (!within(d.stroke, 0.03, 0.1)) return 'Stroke must be 30–100 mm.';
  if (!within(d.rod, 0.05, 0.25)) return 'The rod must be 50–250 mm long.';
  if (!within(d.rod / r, 2.8, 6)) return `The rod must be 2.8–6 times the crank throw: ${(2.8 * r * 1000).toFixed(0)}–${(6 * r * 1000).toFixed(0)} mm for this stroke.`;
  if (!within(d.cr, 5, 14)) return 'Compression ratio must be 5 : 1 to 14 : 1.';
  if (![d.ivo, d.ivc, d.evo, d.evc].every((t) => within(t, -20, 90))) return 'Valve events must be between −20° and 90°.';
  if (!within(d.flywheel, 0.1, 0.26)) return 'Flywheel diameter must be 100–260 mm.';
  if (d.layout === LAYOUT.vee && !within(d.vee, 40, 120)) return 'A V-twin’s angle must be 40–120°.';
  return null;
}

/** Crank degrees between firings, from the first cylinder's (as the kernel chooses them). */
function firing(d: Design): number[] {
  switch (d.layout) {
    case LAYOUT.single: return [720];
    case LAYOUT.inline180: return [180, 540];
    case LAYOUT.vee: return [360 - d.vee, 360 + d.vee];
    default: return [360, 360];
  }
}

const same = (a: Design, b: Design) => JSON.stringify(a) === JSON.stringify(b);

export function Designer() {
  const s = useStore();
  const built = engineInfo()?.design ?? STOCK;
  const [d, setD] = useState<Design>(built);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Follow the stand when its design changes from elsewhere (a restored bench).
  useEffect(() => setD(engineInfo()?.design ?? STOCK), [s.designs]);

  const n = d.layout === LAYOUT.single ? 1 : 2;
  const why = problem(d);
  const r = d.stroke / 2;
  const cc = (Math.PI / 4) * d.bore * d.bore * d.stroke * n * 1e6;
  const rev = Math.min(7500, Math.max(3000, (4200 * 0.054) / d.stroke));
  const pistonSpeed = (2 * d.stroke * rev) / 60;
  const power = (8e5 * cc * 1e-6 * rev) / 120;
  const gaps = firing(d);
  const st = engineState();
  const apart = !!st && st.fitted.some(Boolean);
  const changed = !same(d, built);
  const set = (k: keyof Design, v: number) => setD({ ...d, [k]: v });

  const build = async () => {
    setBusy(true);
    setErr(null);
    const e = await setDesign(d);
    setBusy(false);
    if (e) return setErr(e);
    useStore.setState({ note: `New kit laid out: ${engineInfo()!.codes.length} parts.`, panel: 'engine' });
    viewRef()?.view('fit');
  };

  return (
    <div className="panel design">
      <div className="panel-head">
        <h2>Design an engine</h2>
        {!changed && <span className="chip">On the stand</span>}
      </div>
      <p className="muted small">
        Choose a layout and size it. The stand builds a matching kit: every part is sized from these numbers, and the physics runs the engine you drew.
      </p>

      <label className="field-label" htmlFor="preset">Start from</label>
      <select id="preset" value={PRESETS.findIndex((p) => same(p.d, d))} onChange={(e) => Number(e.target.value) >= 0 && setD({ ...PRESETS[Number(e.target.value)].d })}>
        <option value={-1}>Your design</option>
        {PRESETS.map((p, i) => <option key={p.name} value={i}>{p.name}</option>)}
      </select>

      <fieldset className="layouts">
        <legend>Layout</legend>
        {LAYOUTS.map((l) => (
          <label key={l.id} className={d.layout === l.id ? 'on' : ''}>
            <input type="radio" name="layout" value={l.id} checked={d.layout === l.id} onChange={() => set('layout', l.id)} />
            <span><b>{l.name}</b><small>{l.blurb}</small></span>
          </label>
        ))}
      </fieldset>
      {d.layout === LAYOUT.vee && <Field id="vee" label="Angle between the cylinders" value={d.vee} min={40} max={120} step={1} unit="°" onChange={(v) => set('vee', v)} />}

      <h3>Cylinder{n > 1 ? 's' : ''}</h3>
      <Field id="bore" label="Bore" value={d.bore * 1000} min={40} max={110} step={1} unit="mm" onChange={(v) => set('bore', v / 1000)} />
      <Field id="stroke" label="Stroke" value={d.stroke * 1000} min={30} max={100} step={1} unit="mm" onChange={(v) => set('stroke', v / 1000)} />
      <Field id="rod" label="Connecting rod (centres)" value={d.rod * 1000} min={50} max={250} step={1} unit="mm" onChange={(v) => set('rod', v / 1000)} />
      <Field id="cr" label="Compression ratio" value={d.cr} min={5} max={14} step={0.1} digits={1} unit=": 1" onChange={(v) => set('cr', v)} />
      <Field id="fly" label="Flywheel diameter" value={d.flywheel * 1000} min={100} max={260} step={5} unit="mm" onChange={(v) => set('flywheel', v / 1000)} />

      <h3>Cam timing</h3>
      <div className="cam-grid">
        <Field id="ivo" label="Intake opens, before TDC" value={d.ivo} min={-20} max={90} step={1} unit="°" compact onChange={(v) => set('ivo', v)} />
        <Field id="ivc" label="Intake closes, after BDC" value={d.ivc} min={-20} max={90} step={1} unit="°" compact onChange={(v) => set('ivc', v)} />
        <Field id="evo" label="Exhaust opens, before BDC" value={d.evo} min={-20} max={90} step={1} unit="°" compact onChange={(v) => set('evo', v)} />
        <Field id="evc" label="Exhaust closes, after TDC" value={d.evc} min={-20} max={90} step={1} unit="°" compact onChange={(v) => set('evc', v)} />
      </div>

      <h3>What follows</h3>
      <dl className="facts">
        <div><dt>Displacement</dt><dd>{cc.toFixed(0)} cc</dd></div>
        <div><dt>Bore : stroke</dt><dd>{(d.bore / d.stroke).toFixed(2)} {d.bore > d.stroke * 1.05 ? '(oversquare)' : d.bore < d.stroke * 0.95 ? '(undersquare)' : '(square)'}</dd></div>
        <div><dt>Rod : crank throw</dt><dd>{(d.rod / r).toFixed(2)}</dd></div>
        <div><dt>Fires every</dt><dd>{gaps.map((g) => g.toFixed(0)).join(' / ')}°</dd></div>
        <div><dt>Intake / exhaust open for</dt><dd>{(180 + d.ivo + d.ivc).toFixed(0)}° / {(180 + d.evo + d.evc).toFixed(0)}°</dd></div>
        <div><dt>Valve overlap</dt><dd>{(d.ivo + d.evc).toFixed(0)}°</dd></div>
        <div><dt>Rev limit</dt><dd>{rev.toFixed(0)} rpm</dd></div>
        <div><dt>Piston speed there</dt><dd>{pistonSpeed.toFixed(1)} m/s</dd></div>
        <div className="wide"><dt>Rough power at the limit (if it makes 8 bar brake mean effective pressure, as small engines do)</dt><dd>{(power / 1000).toFixed(1)} kW</dd></div>
      </dl>
      <p className="muted small">
        The rev limit keeps the mean piston speed of the bench single, 7.6 m/s. A higher compression ratio burns the fuel more efficiently, up to the point where real
        petrol would knock (knock isn’t simulated yet). Later intake closing lets charge flow back out of the cylinder: here, with no tuned intake pipe to ram it in at
        speed, longer cams lose breath.
      </p>

      {(why || err) && <p className="warn" role="alert">{why ?? err}</p>}
      <button className="primary wide" disabled={!!why || busy || !changed} onClick={build}>
        {busy ? 'Building…' : !changed ? 'This engine is on the stand' : apart ? 'Take the engine apart and build this' : 'Build this engine'}
      </button>
      {changed && <button className="ghost wide" onClick={() => setD(built)}>Back to the engine on the stand</button>}
      {!changed && !isStock(d) && <button className="ghost wide" onClick={() => setD(STOCK)}>Start again from the bench single</button>}
    </div>
  );
}

function Field(p: { id: string; label: string; value: number; min: number; max: number; step: number; unit: string; digits?: number; compact?: boolean; onChange(v: number): void }) {
  const [text, setText] = useState(p.value.toFixed(p.digits ?? 0));
  useEffect(() => setText(p.value.toFixed(p.digits ?? 0)), [p.value, p.digits]);
  return (
    <div className={'field' + (p.compact ? ' compact' : '')}>
      <label htmlFor={p.id}>{p.label}</label>
      {!p.compact && (
        <input type="range" aria-label={`${p.label} slider`} min={p.min} max={p.max} step={p.step} value={Math.min(p.max, Math.max(p.min, p.value))} onChange={(e) => p.onChange(Number(e.target.value))} />
      )}
      <span className="unit-input">
        <input id={p.id} type="number" inputMode="decimal" min={p.min} max={p.max} step={p.step} value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value !== '' && Number.isFinite(v)) p.onChange(v);
          }} />
        <span>{p.unit}</span>
      </span>
    </div>
  );
}
