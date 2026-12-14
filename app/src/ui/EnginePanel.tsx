// The engine's dashboard: what is fitted, the driver's controls, the readings and the p–V loop.
import { useEffect, useRef, useState } from 'react';
import { LAYOUT, LAYOUTS, PETROL_DENSITY, PETROL_LHV, SLOT, engineInfo, partName, type EngineInfo, type EngineState, type GasState } from '../engine/kit';
import { CONTROL, engineState, kernelRef, selectSlot, setControl, setCutaway, useStore, viewRef } from '../store';

/** Re-render on a timer, for live readouts. */
export function useTick(ms: number) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** A reading smoothed over a fraction of a second (a single cylinder's speed wobbles every stroke). */
export function useSmooth(v: number, tau = 0.35) {
  const r = useRef({ v, t: performance.now() });
  const now = performance.now();
  const dt = Math.min((now - r.current.t) / 1000, 1);
  r.current.v += (v - r.current.v) * (1 - Math.exp(-dt / tau));
  r.current.t = now;
  return r.current.v;
}

export type EngineStatus = 'unbuilt' | 'open' | 'stopped' | 'cranking' | 'running' | 'limiter' | 'coasting' | 'nofuel';

/** What the engine is doing. Given the rev limit, a cylinder whose spark it cut reads as on
 *  the limiter, not as coasting. */
export function engineStatus(st: EngineState | null, revLimit = Infinity): EngineStatus {
  if (!st || !st.fitted[SLOT.crankshaft]) return 'unbuilt';
  if (!st.cyl.some(Boolean)) return 'open';
  if (st.starter) return 'cranking';
  const rpm = Math.abs(st.rpm);
  if (rpm > 250 && st.cyl.some((g) => g?.last.fired) && st.ignition && st.fuel > 0) return 'running';
  if (rpm > 0.95 * revLimit && st.ignition && st.fuel > 0) return 'limiter';
  if (rpm > 30) return 'coasting';
  if (st.fuel <= 0 && st.fitted[SLOT.tank]) return 'nofuel';
  return 'stopped';
}

const STATUS_TEXT: Record<EngineStatus, string> = {
  unbuilt: 'Not built',
  open: 'Turns, no compression',
  stopped: 'Stopped',
  cranking: 'Cranking',
  running: 'Running',
  limiter: 'On the rev limiter',
  coasting: 'Coasting',
  nofuel: 'Out of fuel',
};

function fmt(v: number, d = 0) {
  return Number.isFinite(v) ? v.toFixed(d) : '–';
}

/** One cylinder's last cycle, worked out. */
function cycleFigures(g: GasState | null, vd: number) {
  const l = g?.last;
  const rho = (g?.ambient ?? 101325) / (287.05 * 293.15);
  return {
    pInd: l && l.duration > 0 ? l.work / l.duration : 0,
    imep: l ? l.work / vd / 1e5 : 0,
    eta: l && l.fuelTrapped > 0 ? l.work / (l.fuelTrapped * PETROL_LHV) : 0,
    ve: l ? l.airTrapped / (rho * vd) : 0,
    lambda: l && l.fuelTrapped > 0 ? l.airTrapped / (l.fuelTrapped * 14.7) : 0,
  };
}

/** The engine in one line: its layout, bore × stroke, displacement and compression. */
export function engineSummary(info: EngineInfo): string {
  const lay = LAYOUTS.find((l) => l.id === info.design.layout)?.name ?? '';
  const v = info.design.layout === LAYOUT.vee ? ` ${fmt(info.design.vee)}°` : '';
  return `${lay}${v}, four-stroke · ${fmt(info.bore * 1000)} × ${fmt(info.stroke * 1000)} mm · ${fmt(info.displacement * 1e6)} cc · ${info.cr.toFixed(1)} : 1`;
}

/** The next part to fit: the first missing one whose own needs are all fitted. */
export function nextPart(info: EngineInfo, st: EngineState): number | null {
  const missing = info.codes.filter((c) => !st.fitted[c]);
  return missing.find((c) => !info.slots[c].needs.some((n) => !st.fitted[n])) ?? missing[0] ?? null;
}

export function EnginePanel() {
  useTick(100);
  const s = useStore();
  const st = engineState();
  const info = engineInfo();
  const rpm = useSmooth(st ? st.rpm : 0);
  const [more, setMore] = useState(false);
  if (!st || !info) return null;
  const status = engineStatus(st, info.revLimit);
  const fitted = info.codes.filter((c) => st.fitted[c]).length;
  const next = nextPart(info, st);
  const n = info.cylinders;
  const g = st.gas;
  const omega = (rpm * Math.PI) / 30;
  const vd = info.displacement / n;
  const per = st.cyl.map((c) => cycleFigures(c, vd));
  const live = per.filter((_, i) => st.cyl[i]);
  const mean = (f: (x: ReturnType<typeof cycleFigures>) => number) => (live.length ? live.reduce((a, x) => a + f(x), 0) / live.length : 0);
  const pInd = per.reduce((a, x) => a + x.pInd, 0);
  const pBrake = st.brake * Math.abs(omega);
  const fuelRate = st.cyl.reduce((a, c) => a + (c?.fuelRate ?? 0), 0);
  const l = g?.last;
  const loadMax = Math.max(20, Math.ceil((20 * info.displacement) / 196e-6 / 5) * 5);
  const rpmMax = info.revLimit * 1.07;
  const carb = st.fitted[SLOT.carb];

  return (
    <div className="panel engine">
      <div className="panel-head">
        <h2>Engine</h2>
        <span className={'chip st-' + status} role="status">{STATUS_TEXT[status]}</span>
      </div>
      <p className="muted small">
        {engineSummary(info)} · <button className="linkish" onClick={() => useStore.setState({ panel: 'design' })}>Design a different engine</button>
      </p>
      {next != null && (
        <div className="build">
          <div className="bar" aria-hidden="true"><i style={{ width: `${(fitted / info.codes.length) * 100}%` }} /></div>
          <span>{fitted} of {info.codes.length} parts fitted. Next: </span>
          <button className="linkish" onClick={() => selectSlot(next)}>{partName(next).toLowerCase()}</button>
        </div>
      )}

      <div className="gauges">
        <div className="rpm">
          <b>{fmt(Math.abs(rpm))}</b>
          <span>rpm</span>
          <div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(Math.abs(rpm) / rpmMax, 1) * 100}%` }} /></div>
        </div>
        <div className="pw">
          <div><b>{(pBrake / 1000).toFixed(2)}</b> <span>kW at the brake</span></div>
          <div><b>{st.brake.toFixed(1)}</b> <span>N·m load</span></div>
        </div>
      </div>

      <div className="controls">
        <button
          className="start primary"
          disabled={!st.fitted[SLOT.starter]}
          aria-pressed={st.starter}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
            setControl(CONTROL.starter, 1);
          }}
          onPointerUp={() => setControl(CONTROL.starter, 0)}
          onPointerCancel={() => setControl(CONTROL.starter, 0)}
          onKeyDown={(e) => {
            if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
              e.preventDefault();
              setControl(CONTROL.starter, 1);
            }
          }}
          onKeyUp={(e) => {
            if (e.key === ' ' || e.key === 'Enter') setControl(CONTROL.starter, 0);
          }}
          title="Hold to crank (or hold S)"
        >
          {st.starter ? 'Cranking…' : 'Hold to start'}
        </button>
        <button className={st.ignition ? 'on' : ''} aria-pressed={st.ignition} onClick={() => setControl(CONTROL.ignition, st.ignition ? 0 : 1)}>
          Ignition {st.ignition ? 'on' : 'off'}
        </button>
        <button className={st.choke ? 'on' : ''} aria-pressed={st.choke} disabled={!carb} onClick={() => setControl(CONTROL.choke, st.choke ? 0 : 1)}>
          Choke {st.choke ? 'on' : 'off'}
        </button>
      </div>
      {!st.fitted[SLOT.starter] && st.fitted[SLOT.flywheel] && (
        <p className="muted small">No starter fitted: grab the flywheel rim and spin it by hand.</p>
      )}
      <div className="gov">
        <button className={st.governor ? 'on' : ''} aria-pressed={st.governor} disabled={!carb} onClick={() => setControl(CONTROL.governor, st.governor ? 0 : 1)}>
          Governor {st.governor ? 'on' : 'off'}
        </button>
        <span className="muted small">
          {st.governor
            ? `Holds ${fmt(st.governed)} rpm: flyweights close the throttle as it gets there${g ? ` (plate ${fmt(g.plate * 100)} % open)` : ''}.`
            : 'Off: the lever moves the throttle plate directly.'}
        </span>
      </div>
      {st.governor ? (
        <Slider id="thr" label="Governed speed" value={st.throttle * 100} min={0} max={100} step={1} unit="%" disabled={!carb} onChange={(v) => setControl(CONTROL.throttle, v / 100)}
          show={`${fmt(info.govLo + st.throttle * (info.govHi - info.govLo))} rpm`} />
      ) : (
        <Slider id="thr" label="Throttle" value={st.throttle * 100} min={0} max={100} step={1} unit="%" disabled={!carb} onChange={(v) => setControl(CONTROL.throttle, v / 100)} />
      )}
      <Slider id="brk" label="Load (brake on the crank)" value={st.brake} min={0} max={loadMax} step={0.5} unit="N·m" onChange={(v) => setControl(CONTROL.brake, v)} />

      <dl className="facts engine-facts">
        <div><dt>Indicated power</dt><dd>{(pInd / 1000).toFixed(2)} kW</dd></div>
        <div><dt>IMEP{n > 1 ? ' (mean)' : ''}</dt><dd>{mean((x) => x.imep).toFixed(1)} bar</dd></div>
        <div><dt>Indicated efficiency</dt><dd>{(mean((x) => x.eta) * 100).toFixed(1)} %</dd></div>
        <div><dt>Volumetric efficiency</dt><dd>{(mean((x) => x.ve) * 100).toFixed(0)} %</dd></div>
        <div><dt>Manifold pressure</dt><dd>{g ? (g.map / 1000).toFixed(0) : '–'} kPa</dd></div>
        <div><dt>Mixture (λ)</dt><dd>{per[0]?.lambda > 0 ? per[0].lambda.toFixed(2) : '–'}</dd></div>
        <div><dt>Peak cylinder pressure</dt><dd>{l ? (l.peakP / 1e5).toFixed(1) : '–'} bar</dd></div>
        <div><dt>Chamber wall</dt><dd>{g ? (g.wall - 273.15).toFixed(0) : '–'} °C</dd></div>
        <div><dt>Petrol evaporating</dt><dd>{g ? (g.vaporised * 100).toFixed(0) : '–'} %{g && g.vaporised < 0.9 ? ' (cold)' : ''}</dd></div>
        <div><dt>Exhaust gas</dt><dd>{l && l.exhaustT > 0 ? (l.exhaustT - 273.15).toFixed(0) : '–'} °C</dd></div>
        <div><dt>Fuel left</dt><dd>{((st.fuel / PETROL_DENSITY) * 1000).toFixed(2)} L</dd></div>
        <div><dt>Fuel flow</dt><dd>{st.cyl.some(Boolean) ? ((fuelRate / PETROL_DENSITY) * 3.6e6).toFixed(2) : '–'} L/h</dd></div>
        <div><dt>Last cycle</dt><dd>{l ? (l.fired ? 'fired' : l.misfire ? 'misfired' : 'no spark') : '–'}</dd></div>
      </dl>
      {n > 1 && <CylinderTable st={st} per={per} />}

      <h3>Pressure–volume loop{n > 1 ? 's' : ''}</h3>
      <PvChart />

      <button className="ghost more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Fewer settings' : 'Tuning and view'}</button>
      {more && (
        <div className="tuning">
          <Slider id="afr" label="Mixture screw (air : fuel)" value={st.afr} min={9} max={20} step={0.1} unit=": 1" digits={1} onChange={(v) => setControl(CONTROL.afr, v)} />
          <Slider id="adv" label="Spark advance" value={st.advance} min={0} max={45} step={1} unit="° BTDC" onChange={(v) => setControl(CONTROL.advance, v)} />
          <div className="row">
            <button onClick={() => kernelRef()?.call('fo_asm_set', CONTROL.refuel, info.tankKg)} disabled={!st.fitted[SLOT.tank]}>Fill the tank</button>
            <button className={s.cutaway ? 'on' : ''} aria-pressed={s.cutaway} onClick={() => setCutaway(!s.cutaway)}>Cutaway</button>
          </div>
          <button className="wide" onClick={() => viewRef()?.lookAtEngine()}>Look at the engine</button>
          <p className="muted small">
            Chemically correct petrol is 14.7 : 1 by mass; best power is near 12.5–13.5 : 1. Too lean or too rich and the
            flame is too slow to light. Peak pressure should land about 15° after top dead centre: advance the spark to bring it earlier.
            The rev limiter cuts the spark above {fmt(info.revLimit)} rpm.
          </p>
        </div>
      )}
    </div>
  );
}

/** Each cylinder side by side: does it fire, and how hard. */
function CylinderTable({ st, per }: { st: EngineState; per: ReturnType<typeof cycleFigures>[] }) {
  const info = engineInfo()!;
  const rows: [string, (c: number) => string][] = [
    ['Fires at', (c) => `${fmt(info.frames[c].fire)}°`],
    ['Last cycle', (c) => { const l = st.cyl[c]?.last; return l ? (l.fired ? 'fired' : l.misfire ? 'misfired' : 'no spark') : 'open'; }],
    ['IMEP', (c) => (st.cyl[c] ? `${per[c].imep.toFixed(1)} bar` : '–')],
    ['Peak pressure', (c) => { const l = st.cyl[c]?.last; return l ? `${(l.peakP / 1e5).toFixed(1)} bar` : '–'; }],
    ['Mixture (λ)', (c) => (per[c].lambda > 0 ? per[c].lambda.toFixed(2) : '–')],
    ['Chamber wall', (c) => { const g = st.cyl[c]; return g ? `${(g.wall - 273.15).toFixed(0)} °C` : '–'; }],
  ];
  return (
    <table className="cyls">
      <thead>
        <tr><th scope="col"><span className="vh">Reading</span></th>{st.cyl.map((_, c) => <th scope="col" key={c}><i className={`sw c${c}`} aria-hidden="true" />Cylinder {c + 1}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(([label, f]) => <tr key={label}><th scope="row">{label}</th>{st.cyl.map((_, c) => <td key={c}>{f(c)}</td>)}</tr>)}
      </tbody>
    </table>
  );
}

export function Slider(p: { id: string; label: string; value: number; min: number; max: number; step: number; unit: string; digits?: number; disabled?: boolean; show?: string; onChange(v: number): void }) {
  return (
    <div className="slider">
      <label htmlFor={p.id}>{p.label}</label>
      <input id={p.id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} disabled={p.disabled} onChange={(e) => p.onChange(Number(e.target.value))} />
      <output htmlFor={p.id}>{p.show ?? `${p.value.toFixed(p.digits ?? 0)} ${p.unit}`}</output>
    </div>
  );
}

/** Line colours of the cylinders' loops (also the swatches in the cylinder table). */
export const CYL_COLOURS = ['#c4361f', '#2f72c4'];

/** What a p–V chart draws: each cylinder's last cycle (720 pressures then 720 volumes) and its gas now. */
export interface PvSource {
  traces: number[][];
  now: (GasState | null)[];
  last: GasState['last'] | undefined;
}

/** The kit engine's loops. */
function kitPv(): PvSource {
  const st = engineState();
  return { traces: kernelRef()?.trace ?? [], now: st?.cyl ?? [], last: st?.gas?.last };
}

/** Each cylinder's last full cycle, pressure against volume, with its gas's state now as a dot. */
export function PvChart({ src = kitPv }: { src?: () => PvSource }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number; i: number; c: number } | null>(null);
  const geom = useRef<{ px: (v: number) => number; py: (p: number) => number } | null>(null);
  useTick(120);
  const S = src();
  const traces = S.traces.filter((t) => t.length >= 1440);
  const n = Math.max(1, S.now.length);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr);
    if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(c);
    const ink = css.getPropertyValue('--muted').trim() || '#888';
    const line = css.getPropertyValue('--line').trim() || '#ccc';
    const panel = css.getPropertyValue('--panel').trim() || '#fff';
    const L = 38, R = 8, T = 8, B = 26;
    const loops = S.traces.map((t) => {
      const pts: [number, number][] = [];
      for (let i = 0; i < 720 && t.length >= 1440; i++) if (t[720 + i] > 0) pts.push([t[720 + i] * 1e6, t[i] / 1e5]);
      return pts;
    });
    const all = loops.flat();
    const vtop = Math.max(...all.map((q) => q[0]), ...S.now.map((g) => (g ? g.volume * 1e6 : 0)), 1);
    const vmax = Math.max(250, vtop) * 1.05;
    const pmax = Math.max(10, ...all.map((q) => q[1]), ...S.now.map((g) => (g ? g.p / 1e5 : 0))) * 1.08;
    const px = (v: number) => L + (v / vmax) * (w - L - R);
    const py = (p: number) => h - B - (p / pmax) * (h - B - T);
    geom.current = { px, py };
    g.font = '12px Barlow, Arial, sans-serif';
    g.fillStyle = ink;
    g.strokeStyle = line;
    g.lineWidth = 1;
    const pStep = pmax > 40 ? 10 : pmax > 20 ? 5 : 2;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (let p = 0; p <= pmax; p += pStep) {
      g.beginPath();
      g.moveTo(L, Math.round(py(p)) + 0.5);
      g.lineTo(w - R, Math.round(py(p)) + 0.5);
      g.stroke();
      g.fillText(String(p), L - 6, py(p));
    }
    const vStep = vmax > 600 ? 200 : vmax > 300 ? 100 : 50;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    for (let v = 0; v <= vmax; v += vStep) g.fillText(String(v), px(v), h - B + 6);
    g.textAlign = 'left';
    g.fillText('bar', 4, 0);
    g.textAlign = 'right';
    g.fillText('cm³', w - R, h - B + 6 - 14);
    loops.forEach((pts, ci) => {
      if (pts.length < 3) return;
      g.strokeStyle = CYL_COLOURS[ci % CYL_COLOURS.length];
      g.lineWidth = 2;
      g.lineJoin = 'round';
      g.beginPath();
      pts.forEach(([v, p], i) => (i ? g.lineTo(px(v), py(p)) : g.moveTo(px(v), py(p))));
      g.closePath();
      g.stroke();
    });
    if (!loops.some((pts) => pts.length > 2)) {
      g.fillStyle = ink;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(S.now.some(Boolean) ? 'Turn it through a cycle to draw its loop' : 'The loop appears once the head seals it', (L + w - R) / 2, (T + h - B) / 2);
    }
    S.now.forEach((gas, ci) => {
      if (!gas) return;
      const x = px(gas.volume * 1e6), y = py(gas.p / 1e5);
      g.fillStyle = panel;
      g.beginPath();
      g.arc(x, y, 6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = CYL_COLOURS[ci % CYL_COLOURS.length];
      g.beginPath();
      g.arc(x, y, 4, 0, Math.PI * 2);
      g.fill();
    });
    if (hover) {
      const t = S.traces[hover.c];
      if (t && t.length >= 1440) {
        g.strokeStyle = ink;
        g.lineWidth = 1;
        g.beginPath();
        g.arc(px(t[720 + hover.i] * 1e6), py(t[hover.i] / 1e5), 5, 0, Math.PI * 2);
        g.stroke();
      }
    }
  });

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const gm = geom.current;
    if (!gm) return;
    let best: { i: number; c: number } | null = null, bd = 24 * 24;
    S.traces.forEach((t, c) => {
      if (t.length < 1440) return;
      for (let i = 0; i < 720; i++) {
        if (!(t[720 + i] > 0)) continue;
        const dx = gm.px(t[720 + i] * 1e6) - x, dy = gm.py(t[i] / 1e5) - y;
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = { i, c };
        }
      }
    });
    const b = best as { i: number; c: number } | null;
    setHover(b ? { x, y, i: b.i, c: b.c } : null);
  };

  const l = S.last;
  const label = l
    ? `Pressure against volume over the last cycle${n > 1 ? ', one loop per cylinder' : ''}: peak ${(l.peakP / 1e5).toFixed(1)} bar at ${l.peakDeg.toFixed(0)} degrees after firing top dead centre.`
    : 'Pressure against volume: no cycle recorded yet.';
  const phase = (i: number) => (i < 180 ? `${i}° after firing TDC · power` : i < 360 ? `${i}° · exhaust` : i < 540 ? `${i}° · intake` : `${i}° · compression`);
  const ht = hover ? S.traces[hover.c] : undefined;
  return (
    <div className="pv">
      <canvas ref={ref} role="img" aria-label={label} onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
      {n > 1 && traces.length > 0 && (
        <div className="pv-key" aria-hidden="true">{Array.from({ length: n }, (_, c) => <span key={c}><i className={`sw c${c}`} />Cylinder {c + 1}</span>)}</div>
      )}
      {hover && ht && ht.length >= 1440 && (
        <div className="pv-tip" style={{ left: hover.x, top: hover.y }}>
          <b>{(ht[hover.i] / 1e5).toFixed(1)} bar</b> · {(ht[720 + hover.i] * 1e6).toFixed(0)} cm³
          <span>{n > 1 ? `Cylinder ${hover.c + 1} · ` : ''}{phase(hover.i)}</span>
        </div>
      )}
    </div>
  );
}
