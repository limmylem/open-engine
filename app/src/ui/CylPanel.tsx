// Cylinders the player makes from their own parts: the draft in the part inspector (what was
// found and measured, and the valves to fit), and the dashboard of each engine in the Engine tab.
import { useState } from 'react';
import { decodeGas, PETROL_DENSITY, PETROL_LHV, type GasState } from '../engine/kit';
import type { Breath } from '../engine/player';
import {
  cancelCylDraft, crankCyls, draftCylinder, layOutSingle as layOut, draftFigures, editCylDraft, kernelRef, makeCylinder, pistonCandidate, refuelCyls, removeCylinder, setCrankLoad, setCylCtl,
  useStore, type CylDraft, type CylRec,
} from '../store';
import { Dyno } from './Dyno';
import { PvChart, Slider, useSmooth, useTick, type PvSource } from './EnginePanel';

const mm = (m: number, d = 1) => (m * 1000).toFixed(d);
const cc = (m3: number, d = 0) => (m3 * 1e6).toFixed(d);

/** The cylinder section of a part's inspector: make one, see one, or say why not. */
export function PistonSection({ uid }: { uid: number }) {
  const s = useStore();
  const cyl = s.cyls.find((c) => c.piston === uid);
  const d = s.cylDraft?.piston === uid ? s.cylDraft : null;
  if (cyl) {
    return (
      <>
        <div className="panel-head sub">
          <h3>Cylinder</h3>
          <button className="ghost danger" onClick={() => void removeCylinder(cyl.id)}>Remove</button>
        </div>
        <p className="muted small">{cylSummary(cyl)}</p>
        <div className="row">
          <button onClick={() => useStore.setState({ panel: 'engine', sheet: 'inspect' })}>Run it from the Engine tab</button>
        </div>
      </>
    );
  }
  if (d) return <CylDraftView d={d} />;
  if (!pistonCandidate(uid)) return null;
  return (
    <>
      <div className="panel-head sub"><h3>Cylinder</h3></div>
      <p className="muted small">This part slides. If a rod joins it to a crank and a head closes the bore above it, it can be a piston.</p>
      <div className="row">
        <button className="primary" onClick={() => void draftCylinder(uid)}>Make a cylinder…</button>
      </div>
    </>
  );
}

export const cylSummary = (c: CylRec) =>
  `${mm(c.bore)} × ${mm(c.made.stroke)} mm · ${cc(c.made.swept)} cc · ${c.made.cr.toFixed(2)} : 1 · rod ${mm(c.rodLen, 0)} mm${Math.abs(c.offset) > 2e-4 ? ` · offset ${mm(c.offset)} mm` : ''}`;

/** Conventional valve timing (° before/after the dead centres) ↔ the kernel's 720° cycle from firing TDC. */
const TIMING: [keyof Breath, string, (v: number) => number, (x: number) => number][] = [
  ['inOpen', 'Intake opens, ° BTDC', (v) => 360 - v, (x) => 360 - x],
  ['inClose', 'Intake closes, ° ABDC', (v) => v - 540, (x) => 540 + x],
  ['exOpen', 'Exhaust opens, ° BBDC', (v) => 180 - v, (x) => 180 - x],
  ['exClose', 'Exhaust closes, ° ATDC', (v) => v - 360, (x) => 360 + x],
];

function Num(p: { label: string; value: number; step: number; min?: number; max?: number; unit: string; onChange(v: number): void }) {
  return (
    <label className="num">
      <span>{p.label}</span>
      <input type="number" step={p.step} min={p.min} max={p.max} value={+p.value.toFixed(3)} onChange={(e) => e.target.value !== '' && Number.isFinite(+e.target.value) && p.onChange(+e.target.value)} />
      <span className="muted">{p.unit}</span>
    </label>
  );
}

function CylDraftView({ d }: { d: CylDraft }) {
  const [valves, setValves] = useState(false);
  const f = draftFigures(d);
  const b = d.breath;
  const setB = (patch: Partial<Breath>) => b && editCylDraft({ breath: { ...b, ...patch } });
  return (
    <div className="cyl-draft" role="group" aria-label="New cylinder">
      <div className="panel-head sub">
        <h3>New cylinder</h3>
        <button className="ghost" onClick={cancelCylDraft}>Cancel</button>
      </div>
      {d.busy && <p className="muted small">Finding the crank train and measuring the chamber…</p>}
      {d.problem && (
        <>
          <p className="warn" role="alert">{d.problem}</p>
          <div className="row"><button onClick={() => void draftCylinder(d.piston)}>Check again</button></div>
        </>
      )}
      {d.probe && d.m && f && !d.problem && (
        <>
          <dl className="facts">
            <div><dt>Bore</dt><dd>{mm(d.m.bore)} mm</dd></div>
            <div><dt>Stroke</dt><dd>{mm(d.probe.stroke)} mm</dd></div>
            <div><dt>Rod, centre to centre</dt><dd>{mm(d.probe.rodLen)} mm</dd></div>
            <div><dt>Bore offset</dt><dd>{mm(d.probe.offset)} mm</dd></div>
            <div><dt>Swept volume</dt><dd>{cc(f.swept, 1)} cc</dd></div>
            <div><dt>Clearance volume</dt><dd>{cc(f.clearance, 2)} cc</dd></div>
            <div className="big"><dt>Compression ratio</dt><dd>{f.cr.toFixed(2)} : 1</dd></div>
          </dl>
          {f.cr > 12.5 && <p className="warn">Above about 12 : 1, petrol knocks in a real engine. The model doesn’t knock yet, so treat this with care.</p>}
          {f.cr < 4 && <p className="warn">This little compression gives little power: bring the head closer to the piston.</p>}
          <p className="muted small">
            Measured from your parts: the bore is the piston’s diameter, and the gas fills everything between the crown and the head, less every solid in the way.
          </p>
          {b && (
            <>
              <button className="ghost more" aria-expanded={valves} onClick={() => setValves(!valves)}>{valves ? 'Hide valves and cam' : 'Valves and cam'}</button>
              {valves && (
                <div className="valves">
                  <Num label="Intake valve Ø" value={b.inD * 1000} step={0.5} min={1} unit="mm" onChange={(v) => setB({ inD: v / 1000 })} />
                  <Num label="Intake lift" value={b.inLift * 1000} step={0.1} min={0.5} unit="mm" onChange={(v) => setB({ inLift: v / 1000 })} />
                  <Num label="Exhaust valve Ø" value={b.exD * 1000} step={0.5} min={1} unit="mm" onChange={(v) => setB({ exD: v / 1000 })} />
                  <Num label="Exhaust lift" value={b.exLift * 1000} step={0.1} min={0.5} unit="mm" onChange={(v) => setB({ exLift: v / 1000 })} />
                  {TIMING.map(([k, label, show, back]) => (
                    <Num key={k} label={label} value={show(b[k])} step={1} min={-60} max={120} unit="°" onChange={(v) => setB({ [k]: back(v) })} />
                  ))}
                  <Num label="Carburettor bore" value={b.throttleD * 1000} step={0.5} min={3} unit="mm" onChange={(v) => setB({ throttleD: v / 1000 })} />
                  <Num label="Rev limit" value={b.revLimit} step={100} min={0} unit="rpm" onChange={(v) => setB({ revLimit: v })} />
                  <p className="muted small">
                    Suggested for this bore and stroke: the bench single’s cam and valves, scaled. The intake is open for {(b.inClose - b.inOpen).toFixed(0)}° of the crank,
                    the exhaust for {(b.exClose - b.exOpen).toFixed(0)}°.
                  </p>
                </div>
              )}
            </>
          )}
          <label className="tick"><input type="checkbox" checked={d.friction} onChange={(e) => editCylDraft({ friction: e.target.checked })} /> Bearing and ring friction of a small engine</label>
          <label className="tick"><input type="checkbox" checked={d.wallC > 60} onChange={(e) => editCylDraft({ wallC: e.target.checked ? 150 : 20 })} /> Start it warm (cylinder walls at 150 °C, not 20 °C)</label>
          <div className="row">
            <button className="primary" onClick={() => void makeCylinder()}>Make cylinder</button>
          </div>
        </>
      )}
    </div>
  );
}

/** Every engine the player built: one dashboard per crankshaft. */
export function YourEngines() {
  const s = useStore();
  const [busy, setBusy] = useState(false);
  const layOutSingle = async () => {
    setBusy(true);
    await layOut().finally(() => setBusy(false));
  };
  useTick(100);
  const mains = [...new Set(s.cyls.map((c) => c.joints.main))];
  if (!mains.length) {
    return (
      <div className="panel own">
        <h2>Your own engine</h2>
        <p className="muted small">
          Design the parts in the Part Studio, join them on the bench, then pick the piston and make it a cylinder. To start from something that works, set out
          a single made of the Part Studio’s engine templates: a block, a crankshaft, a rod and a piston, already joined.
        </p>
        <div className="row">
          <button onClick={() => void layOutSingle()} disabled={busy} >{busy ? 'Setting it out…' : 'Set out a single to build on'}</button>
        </div>
      </div>
    );
  }
  return <>{mains.map((m, i) => <YourEngine key={m} main={m} n={mains.length > 1 ? i + 1 : 0} />)}</>;
}

/** One cylinder's last cycle, worked out. */
function figures(g: GasState | null, vd: number) {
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

const COLOURS = ['#c4361f', '#2f72c4', '#2f8f5b', '#b06ad4', '#d9a400', '#555'];

function YourEngine({ main, n }: { main: number; n: number }) {
  const s = useStore();
  const k = kernelRef();
  const cyls = s.cyls.filter((c) => c.joints.main === main);
  const live = cyls.map((c) => k?.snap.cyls.get(c.id));
  const gas = live.map((l) => (l ? decodeGas(l.gas, 0) : null));
  const j = k?.snap.joints.get(main);
  const rpm = useSmooth(j ? (j.rate * 30) / Math.PI : 0);
  const ctl = cyls[0].ctl;
  const swept = cyls.reduce((a, c) => a + c.made.swept, 0);
  const per = cyls.map((c, i) => figures(gas[i], c.made.swept));
  const pInd = per.reduce((a, x) => a + x.pInd, 0);
  const omega = (rpm * Math.PI) / 30;
  const load = s.loads[main] ?? 0;
  const pBrake = load * Math.max(0, omega);
  const fuelRate = gas.reduce((a, g) => a + (g?.fuelRate ?? 0), 0);
  const fuel = Math.min(...live.map((l) => l?.fuel ?? 0));
  const fired = gas.some((g) => g?.last.fired);
  const status = s.cranking ? 'cranking' : fuel <= 0 ? 'nofuel' : rpm > 250 && fired && ctl.ignition ? 'running' : rpm > 30 ? 'coasting' : 'stopped';
  const text = { cranking: 'Cranking', nofuel: 'Out of fuel', running: 'Running', coasting: 'Coasting', stopped: 'Stopped' }[status];
  const revLimit = Math.max(...cyls.map((c) => c.input[18] || 0));
  const rpmMax = (revLimit || 6000) * 1.07;
  const loadMax = Math.max(10, Math.ceil((20 * swept) / 196e-6 / 5) * 5);
  const mean = (f: (x: ReturnType<typeof figures>) => number) => per.reduce((a, x) => a + f(x), 0) / per.length;
  const pv = (): PvSource => ({ traces: cyls.map((c) => k?.cylTrace.get(c.id) ?? []), now: gas, last: gas[0]?.last });
  const start = (on: boolean) => crankCyls(on);
  return (
    <div className="panel engine">
      <div className="panel-head">
        <h2>Your engine{n ? ` ${n}` : ''}</h2>
        <span className={'chip st-' + status} role="status">{text}</span>
      </div>
      <p className="muted small">
        {cyls.length} cylinder{cyls.length > 1 ? 's' : ''} you built, four-stroke · {cc(swept)} cc{cyls.length === 1 ? ` · ${cylSummary(cyls[0])}` : ''}
      </p>
      <div className="gauges">
        <div className="rpm">
          <b>{Math.abs(rpm).toFixed(0)}</b>
          <span>rpm</span>
          <div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(Math.abs(rpm) / rpmMax, 1) * 100}%` }} /></div>
        </div>
        <div className="pw">
          <div><b>{(pBrake / 1000).toFixed(2)}</b> <span>kW at the brake</span></div>
          <div><b>{load.toFixed(1)}</b> <span>N·m load</span></div>
        </div>
      </div>
      <div className="controls">
        <button
          className="start primary"
          aria-pressed={s.cranking}
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
            start(true);
          }}
          onPointerUp={() => start(false)}
          onPointerCancel={() => start(false)}
          onKeyDown={(e) => {
            if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
              e.preventDefault();
              start(true);
            }
          }}
          onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && start(false)}
          title="Hold to crank (or hold S): the main bearing's motor turns it through a one-way clutch"
        >
          {s.cranking ? 'Cranking…' : 'Hold to start'}
        </button>
        <button className={ctl.ignition ? 'on' : ''} aria-pressed={ctl.ignition} onClick={() => setCylCtl(main, { ignition: !ctl.ignition })}>Ignition {ctl.ignition ? 'on' : 'off'}</button>
        <button className={ctl.choke ? 'on' : ''} aria-pressed={ctl.choke} onClick={() => setCylCtl(main, { choke: !ctl.choke })}>Choke {ctl.choke ? 'on' : 'off'}</button>
      </div>
      <Slider id={`thr${main}`} label="Throttle" value={ctl.throttle * 100} min={0} max={100} step={1} unit="%" onChange={(v) => setCylCtl(main, { throttle: v / 100 })} />
      <Slider id={`brk${main}`} label="Load (brake on the crank)" value={load} min={0} max={loadMax} step={0.5} unit="N·m" onChange={(v) => setCrankLoad(main, v)} />
      <dl className="facts engine-facts">
        <div><dt>Indicated power</dt><dd>{(pInd / 1000).toFixed(2)} kW</dd></div>
        <div><dt>IMEP{cyls.length > 1 ? ' (mean)' : ''}</dt><dd>{mean((x) => x.imep).toFixed(1)} bar</dd></div>
        <div><dt>Indicated efficiency</dt><dd>{(mean((x) => x.eta) * 100).toFixed(1)} %</dd></div>
        <div><dt>Volumetric efficiency</dt><dd>{(mean((x) => x.ve) * 100).toFixed(0)} %</dd></div>
        <div><dt>Mixture (λ)</dt><dd>{per[0].lambda > 0 ? per[0].lambda.toFixed(2) : '–'}</dd></div>
        <div><dt>Peak cylinder pressure</dt><dd>{gas[0] ? (gas[0].last.peakP / 1e5).toFixed(1) : '–'} bar</dd></div>
        <div><dt>Chamber wall</dt><dd>{gas[0] ? (gas[0].wall - 273.15).toFixed(0) : '–'} °C</dd></div>
        <div><dt>Exhaust gas</dt><dd>{gas[0] && gas[0].last.exhaustT > 0 ? (gas[0].last.exhaustT - 273.15).toFixed(0) : '–'} °C</dd></div>
        <div><dt>Fuel flow</dt><dd>{((fuelRate / PETROL_DENSITY) * 3.6e6).toFixed(2)} L/h</dd></div>
        <div><dt>Fuel left{cyls.length > 1 ? ' (lowest)' : ''}</dt><dd>{((fuel / PETROL_DENSITY) * 1000).toFixed(2)} L</dd></div>
      </dl>
      {cyls.length > 1 && (
        <table className="cyls">
          <thead>
            <tr><th scope="col"><span className="vh">Reading</span></th>{cyls.map((c, i) => <th scope="col" key={c.id}><i className="sw" style={{ background: COLOURS[i % COLOURS.length] }} aria-hidden="true" />{i + 1}</th>)}</tr>
          </thead>
          <tbody>
            <tr><th scope="row">Compression</th>{cyls.map((c) => <td key={c.id}>{c.made.cr.toFixed(1)}</td>)}</tr>
            <tr><th scope="row">Last cycle</th>{gas.map((g, i) => <td key={i}>{g ? (g.last.fired ? 'fired' : g.last.misfire ? 'misfired' : 'no spark') : '–'}</td>)}</tr>
            <tr><th scope="row">IMEP</th>{per.map((x, i) => <td key={i}>{x.imep.toFixed(1)}</td>)}</tr>
            <tr><th scope="row">Peak bar</th>{gas.map((g, i) => <td key={i}>{g ? (g.last.peakP / 1e5).toFixed(0) : '–'}</td>)}</tr>
          </tbody>
        </table>
      )}
      <h3>Pressure–volume loop{cyls.length > 1 ? 's' : ''}</h3>
      <PvChart src={pv} />
      <Tuning main={main} cyls={cyls} />
      <Dyno main={main} cyls={cyls} />
    </div>
  );
}

function Tuning({ main, cyls }: { main: number; cyls: CylRec[] }) {
  const [more, setMore] = useState(false);
  const ctl = cyls[0].ctl;
  return (
    <>
      <button className="ghost more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Fewer settings' : 'Tuning'}</button>
      {more && (
        <div className="tuning">
          <Slider id={`afr${main}`} label="Mixture screw (air : fuel)" value={ctl.afr} min={9} max={20} step={0.1} unit=": 1" digits={1} onChange={(v) => setCylCtl(main, { afr: v })} />
          <Slider id={`adv${main}`} label="Spark advance" value={ctl.advance} min={0} max={45} step={1} unit="° BTDC" onChange={(v) => setCylCtl(main, { advance: v })} />
          <div className="row">
            <button onClick={() => refuelCyls(main)}>Fill the tank</button>
          </div>
          <p className="muted small">
            To change the bore, the stroke or the compression, change the parts: edit them in the Part Studio, or move the head, then make the cylinder again.
          </p>
        </div>
      )}
    </>
  );
}
