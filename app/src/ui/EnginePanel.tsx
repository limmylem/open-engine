// The engine's dashboard: what is fitted, the driver's controls, the readings and the p–V loop.
import { useEffect, useRef, useState } from 'react';
import { KIT, PETROL_DENSITY, PETROL_LHV, SLOT, engineInfo, type EngineState } from '../engine/kit';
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
function useSmooth(v: number, tau = 0.35) {
  const r = useRef({ v, t: performance.now() });
  const now = performance.now();
  const dt = Math.min((now - r.current.t) / 1000, 1);
  r.current.v += (v - r.current.v) * (1 - Math.exp(-dt / tau));
  r.current.t = now;
  return r.current.v;
}

export type EngineStatus = 'unbuilt' | 'open' | 'stopped' | 'cranking' | 'running' | 'coasting' | 'nofuel';

export function engineStatus(st: EngineState | null): EngineStatus {
  if (!st || !st.fitted[SLOT.crankshaft]) return 'unbuilt';
  if (!st.gas) return 'open';
  if (st.starter) return 'cranking';
  const rpm = Math.abs(st.rpm);
  if (rpm > 250 && st.gas.last.fired && st.ignition && st.fuel > 0) return 'running';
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
  coasting: 'Coasting',
  nofuel: 'Out of fuel',
};

function fmt(v: number, d = 0) {
  return Number.isFinite(v) ? v.toFixed(d) : '–';
}

export function EnginePanel() {
  useTick(100);
  const s = useStore();
  const st = engineState();
  const info = engineInfo();
  const rpm = useSmooth(st ? st.rpm : 0);
  const [more, setMore] = useState(false);
  if (!st || !info) return null;
  const status = engineStatus(st);
  const fitted = st.fitted.filter(Boolean).length;
  const missing = KIT.filter((k) => !st.fitted[k.slot]);
  const g = st.gas;
  const omega = (rpm * Math.PI) / 30;
  const l = g?.last;
  const vd = info.displacement;
  const rho = (g?.ambient ?? 101325) / (287.05 * 293.15);
  const work = l && l.fired ? l.work : 0;
  const pInd = l && l.duration > 0 ? l.work / l.duration : 0;
  const imep = l ? l.work / vd / 1e5 : 0;
  const eta = l && l.fuelTrapped > 0 ? l.work / (l.fuelTrapped * PETROL_LHV) : 0;
  const ve = l ? l.airTrapped / (rho * vd) : 0;
  const lambda = l && l.fuelTrapped > 0 ? l.airTrapped / (l.fuelTrapped * 14.7) : 0;
  const pBrake = st.brake * Math.abs(omega);
  void work;

  return (
    <div className="panel engine">
      <div className="panel-head">
        <h2>Engine</h2>
        <span className={'chip st-' + status} role="status">{STATUS_TEXT[status]}</span>
      </div>
      <p className="muted small">
        Single cylinder, four-stroke · {fmt(info.bore * 1000)} × {fmt(info.stroke * 1000)} mm · {fmt(vd * 1e6)} cc · {info.cr.toFixed(1)} : 1
      </p>
      {missing.length > 0 && (
        <div className="build">
          <div className="bar" aria-hidden="true"><i style={{ width: `${(fitted / KIT.length) * 100}%` }} /></div>
          <span>{fitted} of {KIT.length} parts fitted. Next: </span>
          <button className="linkish" onClick={() => selectSlot(missing.find((k) => !info.slots[k.slot].needs.some((n) => !st.fitted[n]))?.slot ?? missing[0].slot)}>
            {(missing.find((k) => !info.slots[k.slot].needs.some((n) => !st.fitted[n])) ?? missing[0]).name.toLowerCase()}
          </button>
        </div>
      )}

      <div className="gauges">
        <div className="rpm">
          <b>{fmt(Math.abs(rpm))}</b>
          <span>rpm</span>
          <div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(Math.abs(rpm) / 4500, 1) * 100}%` }} /></div>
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
        <button className={st.choke ? 'on' : ''} aria-pressed={st.choke} disabled={!st.fitted[SLOT.carb]} onClick={() => setControl(CONTROL.choke, st.choke ? 0 : 1)}>
          Choke {st.choke ? 'on' : 'off'}
        </button>
      </div>
      {!st.fitted[SLOT.starter] && st.fitted[SLOT.flywheel] && (
        <p className="muted small">No starter fitted: grab the flywheel rim and spin it by hand.</p>
      )}
      <Slider id="thr" label="Throttle" value={st.throttle * 100} min={0} max={100} step={1} unit="%" disabled={!st.fitted[SLOT.carb]} onChange={(v) => setControl(CONTROL.throttle, v / 100)} />
      <Slider id="brk" label="Load (brake on the crank)" value={st.brake} min={0} max={20} step={0.5} unit="N·m" onChange={(v) => setControl(CONTROL.brake, v)} />

      <dl className="facts engine-facts">
        <div><dt>Indicated power</dt><dd>{(pInd / 1000).toFixed(2)} kW</dd></div>
        <div><dt>IMEP</dt><dd>{imep.toFixed(1)} bar</dd></div>
        <div><dt>Indicated efficiency</dt><dd>{(eta * 100).toFixed(1)} %</dd></div>
        <div><dt>Volumetric efficiency</dt><dd>{(ve * 100).toFixed(0)} %</dd></div>
        <div><dt>Manifold pressure</dt><dd>{g ? (g.map / 1000).toFixed(0) : '–'} kPa</dd></div>
        <div><dt>Mixture (λ)</dt><dd>{lambda > 0 ? lambda.toFixed(2) : '–'}</dd></div>
        <div><dt>Peak cylinder pressure</dt><dd>{l ? (l.peakP / 1e5).toFixed(1) : '–'} bar</dd></div>
        <div><dt>Chamber wall</dt><dd>{g ? (g.wall - 273.15).toFixed(0) : '–'} °C</dd></div>
        <div><dt>Petrol evaporating</dt><dd>{g ? (g.vaporised * 100).toFixed(0) : '–'} %{g && g.vaporised < 0.9 ? ' (cold)' : ''}</dd></div>
        <div><dt>Exhaust gas</dt><dd>{l && l.exhaustT > 0 ? (l.exhaustT - 273.15).toFixed(0) : '–'} °C</dd></div>
        <div><dt>Fuel left</dt><dd>{((st.fuel / PETROL_DENSITY) * 1000).toFixed(2)} L</dd></div>
        <div><dt>Fuel flow</dt><dd>{g ? ((g.fuelRate / PETROL_DENSITY) * 3.6e6).toFixed(2) : '–'} L/h</dd></div>
        <div><dt>Last cycle</dt><dd>{l ? (l.fired ? 'fired' : l.misfire ? 'misfired' : 'no spark') : '–'}</dd></div>
      </dl>

      <h3>Pressure–volume loop</h3>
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
          </p>
        </div>
      )}
    </div>
  );
}

function Slider(p: { id: string; label: string; value: number; min: number; max: number; step: number; unit: string; digits?: number; disabled?: boolean; onChange(v: number): void }) {
  return (
    <div className="slider">
      <label htmlFor={p.id}>{p.label}</label>
      <input id={p.id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} disabled={p.disabled} onChange={(e) => p.onChange(Number(e.target.value))} />
      <output htmlFor={p.id}>{p.value.toFixed(p.digits ?? 0)} {p.unit}</output>
    </div>
  );
}

/** The last full cycle's pressure against volume, with the gas's state now as a dot. */
function PvChart() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number; i: number } | null>(null);
  const geom = useRef<{ px: (v: number) => number; py: (p: number) => number } | null>(null);
  useTick(120);
  const k = kernelRef();
  const trace = k?.trace ?? [];
  const st = engineState();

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
    const accent = '#c4361f';
    const L = 38, R = 8, T = 8, B = 26;
    const pts: [number, number][] = [];
    for (let i = 0; i < 720 && trace.length >= 1440; i++) if (trace[720 + i] > 0) pts.push([trace[720 + i] * 1e6, trace[i] / 1e5]);
    const vmax = Math.max(250, ...pts.map((q) => q[0])) * 1.05;
    const pmax = Math.max(10, ...pts.map((q) => q[1]), (st?.gas?.p ?? 0) / 1e5) * 1.08;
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
    g.textAlign = 'center';
    g.textBaseline = 'top';
    for (let v = 0; v <= vmax; v += 50) g.fillText(String(v), px(v), h - B + 6);
    g.textAlign = 'left';
    g.fillText('bar', 4, 0);
    g.textAlign = 'right';
    g.fillText('cm³', w - R, h - B + 6 - 14);
    if (pts.length > 2) {
      g.strokeStyle = accent;
      g.lineWidth = 2;
      g.lineJoin = 'round';
      g.beginPath();
      pts.forEach(([v, p], i) => (i ? g.lineTo(px(v), py(p)) : g.moveTo(px(v), py(p))));
      g.closePath();
      g.stroke();
    } else {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(st?.gas ? 'Turn the engine through a full cycle to draw its loop' : 'The loop appears once the head seals the cylinder', (L + w - R) / 2, (T + h - B) / 2);
    }
    if (st?.gas) {
      const x = px(st.gas.volume * 1e6), y = py(st.gas.p / 1e5);
      g.fillStyle = panel;
      g.beginPath();
      g.arc(x, y, 6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = accent;
      g.beginPath();
      g.arc(x, y, 4, 0, Math.PI * 2);
      g.fill();
    }
    if (hover && pts.length > 2) {
      const i = hover.i;
      const v = trace[720 + i] * 1e6, p = trace[i] / 1e5;
      g.strokeStyle = ink;
      g.lineWidth = 1;
      g.beginPath();
      g.arc(px(v), py(p), 5, 0, Math.PI * 2);
      g.stroke();
    }
  });

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const gm = geom.current;
    if (!gm || trace.length < 1440) return;
    let best = -1, bd = 24 * 24;
    for (let i = 0; i < 720; i++) {
      if (!(trace[720 + i] > 0)) continue;
      const dx = gm.px(trace[720 + i] * 1e6) - x, dy = gm.py(trace[i] / 1e5) - y;
      const d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    setHover(best < 0 ? null : { x, y, i: best });
  };

  const l = st?.gas?.last;
  const label = l
    ? `Pressure against volume over the last cycle: peak ${(l.peakP / 1e5).toFixed(1)} bar at ${l.peakDeg.toFixed(0)} degrees after firing top dead centre.`
    : 'Pressure against volume: no cycle recorded yet.';
  const phase = (i: number) => (i < 180 ? `${i}° after firing TDC · power` : i < 360 ? `${i}° · exhaust` : i < 540 ? `${i}° · intake` : `${i}° · compression`);
  return (
    <div className="pv">
      <canvas ref={ref} role="img" aria-label={label} onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
      {hover && trace.length >= 1440 && (
        <div className="pv-tip" style={{ left: hover.x, top: hover.y }}>
          <b>{(trace[hover.i] / 1e5).toFixed(1)} bar</b> · {(trace[720 + hover.i] * 1e6).toFixed(0)} cm³
          <span>{phase(hover.i)}</span>
        </div>
      )}
    </div>
  );
}
