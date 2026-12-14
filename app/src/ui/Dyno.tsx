// The dynamometer: the main bearing's motor holds the crank at one speed after another, wide
// open, and absorbs what the engine makes (`fo_dyno_point`). Out come torque and power, and the
// figures that compare any engine with any other: BMEP (torque per litre) and efficiency, set
// against what real engines reach.
import { useEffect, useRef, useState } from 'react';
import { PETROL_LHV } from '../engine/kit';
import { kernelRef, setCylCtl, type CylRec } from '../store';

export interface DynoRow {
  rpm: number;
  torque: number;
  power: number;
  /** kg/s */
  fuel: number;
  air: number;
  /** Indicated power, W. */
  ind: number;
  cycles: number;
  fired: number;
  /** Power lost to friction in bearings, slides and rings, W. */
  friction: number;
}

export const decodeDyno = (v: number[]): DynoRow | null =>
  v.length >= 10 ? { rpm: v[0], torque: v[1], power: v[2], fuel: v[3], air: v[4], ind: v[5], cycles: v[6], fired: v[7], friction: v[9] } : null;

/** Naturally aspirated petrol engines at their peak torque: 8.5–10.5 bar BMEP (Heywood, *Internal
 *  Combustion Engine Fundamentals*, 1988, §2.7). */
export const BMEP_BAND: [number, number] = [8.5, 10.5];

/** Brake efficiency, for scale: small air-cooled singles, good car engines, the best production petrol engines. */
export const ETA_MARKS: [number, string][] = [
  [0.25, 'a small air-cooled single'],
  [0.33, 'a good car engine'],
  [0.4, 'the best production petrol engines'],
];

/** A dyno point's figures, per the usual definitions (Heywood ch. 2). */
export function dynoFigures(r: DynoRow, swept: number) {
  const omega = (r.rpm * Math.PI) / 30;
  return {
    bmep: omega > 0 ? (4 * Math.PI * r.torque) / swept / 1e5 : 0,
    etaBrake: r.fuel > 0 ? r.power / (r.fuel * PETROL_LHV) : 0,
    etaInd: r.fuel > 0 ? r.ind / (r.fuel * PETROL_LHV) : 0,
    bsfc: r.power > 0 ? (r.fuel * 3.6e9) / r.power : Infinity,
    mech: r.ind > 0 ? r.power / r.ind : 0,
    ve: omega > 0 ? r.air / ((1.204 * swept * omega) / (4 * Math.PI)) : 0,
  };
}

/** The speeds of a sweep: from a third of the rev limit to just under it. */
export function sweepSpeeds(revLimit: number, n = 8): number[] {
  const hi = Math.round((0.95 * revLimit) / 50) * 50;
  const lo = Math.max(800, Math.round((0.3 * revLimit) / 50) * 50);
  return Array.from({ length: n }, (_, i) => Math.round((lo + ((hi - lo) * i) / (n - 1)) / 50) * 50);
}

export function Dyno({ main, cyls }: { main: number; cyls: CylRec[] }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<DynoRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const swept = cyls.reduce((a, c) => a + c.made.swept, 0);
  const revLimit = Math.max(...cyls.map((c) => c.input[18] || 0)) || 6000;

  async function sweep() {
    const k = kernelRef();
    if (!k) return;
    const before = { ...cyls[0].ctl };
    setCylCtl(main, { throttle: 1, ignition: true, choke: false });
    setRows([]);
    const out: DynoRow[] = [];
    const speeds = sweepSpeeds(revLimit);
    for (const [i, rpm] of speeds.entries()) {
      setBusy(`Holding ${rpm} rpm, wide open (${i + 1} of ${speeds.length})…`);
      // The first speed settles longer: the walls warm and the gas finds its rhythm.
      const r = decodeDyno(await k.list('fo_dyno_point', main, rpm, i === 0 ? 2 : 0.7, 16));
      if (!r) break;
      out.push(r);
      setRows([...out]);
    }
    setCylCtl(main, { throttle: before.throttle, choke: before.choke, ignition: before.ignition });
    setBusy(null);
  }

  const figs = rows.map((r) => dynoFigures(r, swept));
  const best = rows.length ? rows.reduce((a, r) => (r.power > a.power ? r : a), rows[0]) : null;
  const peakT = rows.length ? rows.reduce((a, r) => (r.torque > a.torque ? r : a), rows[0]) : null;
  const bestEta = figs.length ? Math.max(...figs.map((f) => f.etaBrake)) : 0;
  const bmepPeak = peakT ? dynoFigures(peakT, swept).bmep : 0;
  const misfires = rows.reduce((a, r) => a + (r.cycles - r.fired), 0);
  const scale = ETA_MARKS.filter(([e]) => bestEta >= e - 0.02).pop();

  return (
    <>
      <button className="ghost more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the dyno' : 'Dyno'}</button>
      {open && (
        <div className="dyno">
          <p className="muted small">
            The main bearing’s motor holds the crank at {sweepSpeeds(revLimit).length} speeds from {sweepSpeeds(revLimit)[0]} to {sweepSpeeds(revLimit).at(-1)} rpm with the
            throttle wide open, and takes all the engine makes. The bench pauses while it runs.
          </p>
          <div className="row">
            <button className="primary" disabled={!!busy} onClick={() => void sweep()}>{rows.length ? 'Run it again' : 'Run a power curve'}</button>
          </div>
          {busy && <p className="muted small" role="status">{busy}</p>}
          {rows.length > 0 && <DynoChart rows={rows} swept={swept} />}
          {rows.length > 0 && (
            <table className="cyls dyno-table">
              <thead>
                <tr>
                  <th scope="col">rpm</th><th scope="col">N·m</th><th scope="col">kW</th>
                  <th scope="col"><abbr title="Brake mean effective pressure, bar">BMEP</abbr></th>
                  <th scope="col"><abbr title="Brake efficiency: power out over the fuel's heat in">η</abbr></th>
                  <th scope="col"><abbr title="Brake specific fuel consumption, g/kWh">BSFC</abbr></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.rpm.toFixed(0)}</td>
                    <td>{r.torque.toFixed(2)}</td>
                    <td>{(r.power / 1000).toFixed(2)}</td>
                    <td>{figs[i].bmep.toFixed(1)}</td>
                    <td>{(figs[i].etaBrake * 100).toFixed(1)}%</td>
                    <td>{Number.isFinite(figs[i].bsfc) && figs[i].bsfc < 5000 ? figs[i].bsfc.toFixed(0) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {rows.length > 0 && <p className="muted small">BMEP in bar, brake efficiency η, BSFC in grams of petrol per kWh.</p>}
          {best && peakT && !busy && (
            <p className="small dyno-verdict">
              Peak power <b>{(best.power / 1000).toFixed(2)} kW</b> at {best.rpm.toFixed(0)} rpm; peak torque <b>{peakT.torque.toFixed(1)} N·m</b> at {peakT.rpm.toFixed(0)} rpm,
              a BMEP of <b>{bmepPeak.toFixed(1)} bar</b> ({bmepPeak < BMEP_BAND[0] ? 'below' : bmepPeak > BMEP_BAND[1] ? 'above' : 'within'} the {BMEP_BAND[0]}–{BMEP_BAND[1]} bar
              naturally aspirated petrol engines reach). Best brake efficiency <b>{(bestEta * 100).toFixed(1)} %</b>
              {scale ? `, about ${scale[1]}` : ''} (the best production petrol engines reach about 40 %).
              {' '}Mechanical efficiency at peak power {(dynoFigures(best, swept).mech * 100).toFixed(0)} %.
              {misfires > 0 && ` ${misfires} cycle${misfires > 1 ? 's' : ''} didn’t fire.`}
            </p>
          )}
        </div>
      )}
    </>
  );
}

/** Torque and power against speed, with the torque naturally aspirated engines of this size reach. */
function DynoChart({ rows, swept }: { rows: DynoRow[]; swept: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth, h = c.clientHeight;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(c);
    const ink = css.getPropertyValue('--muted').trim() || '#888';
    const line = css.getPropertyValue('--line').trim() || '#ccc';
    const L = 40, R = 40, T = 10, B = 26;
    const band = BMEP_BAND.map((b) => (b * 1e5 * swept) / (4 * Math.PI));
    const r0 = Math.min(...rows.map((r) => r.rpm)), r1 = Math.max(...rows.map((r) => r.rpm), r0 + 500);
    const tMax = Math.max(...rows.map((r) => r.torque), band[1]) * 1.1;
    const pMax = Math.max(...rows.map((r) => r.power / 1000), 0.1) * 1.15;
    const px = (rpm: number) => L + ((rpm - r0) / (r1 - r0)) * (w - L - R);
    const pt = (t: number) => h - B - (Math.max(0, t) / tMax) * (h - B - T);
    const pp = (p: number) => h - B - (Math.max(0, p) / pMax) * (h - B - T);
    g.font = '12px Barlow, Arial, sans-serif';
    // The band naturally aspirated petrol engines of this displacement reach at peak torque.
    g.fillStyle = 'rgba(47, 143, 91, 0.14)';
    g.fillRect(L, pt(band[1]), w - L - R, pt(band[0]) - pt(band[1]));
    g.fillStyle = '#2f8f5b';
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    g.fillText(`${BMEP_BAND[0]}–${BMEP_BAND[1]} bar BMEP`, L + 4, pt(band[1]) - 2);
    g.strokeStyle = line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(L, h - B + 0.5);
    g.lineTo(w - R, h - B + 0.5);
    g.stroke();
    g.fillStyle = ink;
    g.textBaseline = 'top';
    g.textAlign = 'center';
    const step = r1 - r0 > 4000 ? 1000 : 500;
    for (let x = Math.ceil(r0 / step) * step; x <= r1; x += step) g.fillText(String(x), px(x), h - B + 6);
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.fillStyle = '#c4361f';
    g.fillText('N·m', L - 6, T + 4);
    g.fillText(tMax.toFixed(tMax < 10 ? 1 : 0), L - 6, pt(tMax) + 14);
    g.fillText('0', L - 6, pt(0));
    g.textAlign = 'left';
    g.fillStyle = '#2f72c4';
    g.fillText('kW', w - R + 6, T + 4);
    g.fillText(pMax.toFixed(pMax < 10 ? 1 : 0), w - R + 6, pp(pMax) + 14);
    g.fillText('0', w - R + 6, pp(0));
    const draw = (col: string, f: (r: DynoRow) => number) => {
      g.strokeStyle = col;
      g.fillStyle = col;
      g.lineWidth = 2;
      g.beginPath();
      rows.forEach((r, i) => (i ? g.lineTo(px(r.rpm), f(r)) : g.moveTo(px(r.rpm), f(r))));
      g.stroke();
      rows.forEach((r) => {
        g.beginPath();
        g.arc(px(r.rpm), f(r), 3, 0, Math.PI * 2);
        g.fill();
      });
    };
    draw('#c4361f', (r) => pt(r.torque));
    draw('#2f72c4', (r) => pp(r.power / 1000));
  });
  const best = rows.reduce((a, r) => (r.power > a.power ? r : a), rows[0]);
  return (
    <div className="pv">
      <canvas
        ref={ref}
        role="img"
        aria-label={`Torque (red) and power (blue) against speed, ${rows[0].rpm.toFixed(0)} to ${rows.at(-1)!.rpm.toFixed(0)} rpm: peak power ${(best.power / 1000).toFixed(2)} kW at ${best.rpm.toFixed(0)} rpm.`}
      />
      <div className="pv-key" aria-hidden="true">
        <span><i className="sw" style={{ background: '#c4361f' }} />Torque</span>
        <span><i className="sw" style={{ background: '#2f72c4' }} />Power</span>
        <span><i className="sw" style={{ background: 'rgba(47, 143, 91, 0.35)' }} />Typical torque for its size</span>
      </div>
    </div>
  );
}
