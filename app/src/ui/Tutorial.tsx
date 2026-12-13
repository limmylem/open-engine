// The guided first build: a card that walks through fitting the kit and starting the engine,
// moving on by itself as each step is done.
import { useEffect, useRef, useState } from 'react';
import { engineInfo, isStock, partName, SLOT, STOCK, type EngineState } from '../engine/kit';
import { engineState, fitPart, selectSlot, setDesign, useStore, viewRef } from '../store';
import { engineSummary, useTick } from './EnginePanel';

interface Ctx {
  st: EngineState | null;
  /** Degrees the crank has been turned by hand since this step began. */
  turned: number;
  /** The camera has moved since this step began. */
  looked: boolean;
}

interface Step {
  title: string;
  body: string;
  /** The part this step fits (offers "Show me" and "Fit it for me"). */
  slot?: number;
  /** Open the engine panel for this step. */
  panel?: boolean;
  done?(c: Ctx): boolean;
  checklist?: number[];
}

const fitted = (slot: number) => (c: Ctx) => !!c.st?.fitted[slot];

export const STEPS: Step[] = [
  {
    title: 'Build an engine',
    body: 'You are going to build a real single-cylinder, four-stroke petrol engine (196 cc, the size of a lawnmower or go-kart engine) from its parts, then start it. Nothing is scripted: every part has its real mass, joints hold the parts together, and the gas in the cylinder is simulated through every stroke. The kit is laid out on the bench in front of you.',
  },
  {
    title: 'Look around',
    body: 'Drag empty space to orbit the camera, scroll or pinch to zoom, and right-drag or Shift-drag to pan. The yellow outline at the back of the bench is where the engine will stand.',
    done: (c) => c.looked,
  },
  {
    title: 'Bolt down the crankcase',
    body: 'Drag the crankcase onto the yellow outline. When it is close, a green ghost shows where it goes: let go and it bolts down. You can also select a part and press Fit.',
    slot: SLOT.crankcase,
    done: fitted(SLOT.crankcase),
  },
  {
    title: 'Fit the crankshaft',
    body: 'The crankshaft drops into the main bearings and turns freely. The offset crank pin is what turns up-and-down into round-and-round.',
    slot: SLOT.crankshaft,
    done: fitted(SLOT.crankshaft),
  },
  {
    title: 'Fit the flywheel',
    body: 'The flywheel goes on the back of the crankshaft. Only one stroke in four makes power; its 4 kg of cast iron keeps the engine turning through the other three.',
    slot: SLOT.flywheel,
    done: fitted(SLOT.flywheel),
  },
  {
    title: 'Fit the connecting rod',
    body: 'The rod goes on the crank pin. It will flop over under its own weight until the cylinder and piston hold it up. That is the physics, not a bug.',
    slot: SLOT.rod,
    done: fitted(SLOT.rod),
  },
  {
    title: 'Bolt on the cylinder',
    body: 'The finned cylinder bolts to the top of the crankcase. Its 68 mm bore is what the piston will slide in.',
    slot: SLOT.cylinder,
    done: fitted(SLOT.cylinder),
  },
  {
    title: 'Fit the piston',
    body: 'The piston slides up into the bore and onto the rod’s small end with its wrist pin. The crank train is now complete.',
    slot: SLOT.piston,
    done: fitted(SLOT.piston),
  },
  {
    title: 'Turn it over by hand',
    body: 'Grab the rim of the flywheel (behind the crankcase) and drag it round. Watch the piston rise and fall through the cutaway. With the cylinder still open, it turns easily.',
    done: (c) => c.turned > 300,
  },
  {
    title: 'Fit the cylinder head',
    body: 'The head seals the top of the cylinder. Now each upstroke squeezes the air to 1/8.5 of its volume, and you will feel it push back if you turn the flywheel. The valves open and close on a cam geared 2 : 1 to the crank.',
    slot: SLOT.head,
    done: fitted(SLOT.head),
  },
  {
    title: 'Fit the rest',
    body: 'Fit the spark plug, the carburettor, the exhaust, the fuel tank and the starter motor. Without the plug nothing lights; without the carburettor and tank there is no petrol; without the starter you would have to spin it by hand.',
    checklist: [SLOT.plug, SLOT.carb, SLOT.exhaust, SLOT.tank, SLOT.starter],
    done: (c) => [SLOT.plug, SLOT.carb, SLOT.exhaust, SLOT.tank, SLOT.starter].every((s) => c.st?.fitted[s]),
  },
  {
    title: 'Start it',
    body: 'In the Engine panel: turn the choke on, set the throttle to about 15 %, then press and hold “Hold to start” (or hold S). Let go once it fires and keeps running. On cold metal only about half the petrol evaporates, so a cold engine needs the choke’s extra fuel; try starting without it and it just won’t catch.',
    panel: true,
    done: (c) => !!c.st && !c.st.starter && Math.abs(c.st.rpm) > 900 && !!c.st.gas?.last.fired,
  },
  {
    title: 'Warm it up',
    body: 'It runs! Let it warm for a few seconds, watching “Petrol evaporating” climb as the chamber walls heat up. Then turn the choke off (left on, a warm engine floods and stalls) and open the throttle all the way.',
    panel: true,
    done: (c) => !!c.st && !c.st.choke && c.st.throttle > 0.9 && Math.abs(c.st.rpm) > 1500,
  },
  {
    title: 'Put it to work',
    body: 'Drag the Load slider up to about 10 N·m. A brake on the crankshaft soaks up the power: the engine slows a little and its pressure–volume loop fattens. Power is torque × speed.',
    panel: true,
    done: (c) => !!c.st && c.st.brake >= 8 && Math.abs(c.st.rpm) > 1500,
  },
  {
    title: 'You built a running engine',
    body: 'Things to try: switch on the governor and change the load, and watch it hold the speed; close the throttle and watch the manifold pressure drop; move the spark advance and watch where peak pressure lands; lean the mixture screw until it misfires; or take off the spark plug while it runs. Then open Design to draw your own engine: a bigger single, or a twin. Everything you see comes from the physics.',
    panel: true,
  },
];

export function Tutorial() {
  useTick(150);
  const step = useStore((s) => s.tutorial);
  const ctx = useRef<{ step: number | null; turned: number; last: number | null; cam: string }>({ step: null, turned: 0, last: null, cam: '' });
  const [doneAt, setDoneAt] = useState<number | null>(null);
  const st = engineState();

  // Track what the player does during the step.
  const c = ctx.current;
  const view = viewRef();
  const camKey = view ? JSON.stringify(view.cad.goal) : '';
  if (c.step !== step) {
    c.step = step;
    c.turned = 0;
    c.last = null;
    c.cam = camKey;
  }
  if (st && st.fitted[SLOT.crankshaft]) {
    if (c.last != null && !st.starter) {
      let d = st.crank - c.last;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      c.turned += Math.abs(d);
    }
    c.last = st.crank;
  }
  const s = step != null ? STEPS[step] : null;
  const done = !!s?.done?.({ st, turned: c.turned, looked: camKey !== c.cam });

  useEffect(() => {
    if (s?.panel) useStore.setState({ panel: 'engine', sheet: window.matchMedia('(max-width: 760px)').matches ? null : useStore.getState().sheet });
  }, [step, s?.panel]);

  // Move on by itself shortly after a step is done.
  useEffect(() => {
    if (!done) {
      setDoneAt(null);
      return;
    }
    if (doneAt == null) setDoneAt(Date.now());
    const t = setTimeout(() => {
      const cur = useStore.getState().tutorial;
      if (cur === step && step != null && step < STEPS.length - 1) useStore.setState({ tutorial: step + 1 });
    }, 1400);
    return () => clearTimeout(t);
  }, [done, step, doneAt]);

  if (step == null || !s) return null;
  const info = engineInfo();
  const go = (n: number | null) => useStore.setState({ tutorial: n });
  const last = step === STEPS.length - 1;
  return (
    <section className="tut" aria-live="polite" aria-labelledby="tut-title">
      <div className="tut-head">
        <span>Tutorial · {step + 1} of {STEPS.length}</span>
        <button className="ghost" onClick={() => go(null)} aria-label="Close the tutorial">Close</button>
      </div>
      <h2 id="tut-title">{done ? '✓ ' : ''}{s.title}</h2>
      {info && !isStock(info.design) && (
        <div className="stock">
          <span>This tutorial builds the bench single, and the stand is set up for {engineSummary(info).split(' · ')[0].replace(/^([A-UW-Z])/, (c) => c.toLowerCase()).replace(/^/, 'a ')}.</span>
          <button onClick={() => setDesign(STOCK)}>Switch to the bench single</button>
        </div>
      )}
      <p>{s.body}</p>
      {s.checklist && (
        <ul className="check">
          {s.checklist.map((slot) => (
            <li key={slot} className={st?.fitted[slot] ? 'ok' : ''}>
              <button className="linkish" onClick={() => showPart(slot)}>{partName(slot)}</button>
              <span>{st?.fitted[slot] ? 'fitted' : ''}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="tut-actions">
        {step > 0 && <button onClick={() => go(step - 1)}>Back</button>}
        {s.slot != null && !done && (
          <>
            <button onClick={() => showPart(s.slot!)}>Show me</button>
            <button onClick={() => fitForMe(s.slot!)}>Fit it for me</button>
          </>
        )}
        {s.panel && <button onClick={() => viewRef()?.lookAtEngine()}>Look at the engine</button>}
        <button className="primary" onClick={() => go(last ? null : step + 1)}>{last ? 'Finish' : done || !s.done ? 'Next' : 'Skip'}</button>
      </div>
    </section>
  );
}

/** Pick the part out (selected, with its name tag) and step back to see both it and the engine. */
function showPart(slot: number) {
  selectSlot(slot);
  useStore.setState({ panel: 'part' });
  viewRef()?.view('fit');
}

function fitForMe(slot: number) {
  const rec = useStore.getState().parts.find((p) => p.spec.kit === slot);
  if (rec) fitPart(rec.uid);
}
