//! Validation scenarios for joints, motors and engines.

use crate::{num, Outcome};
use fo_mech::fo_core::G0;
use fo_mech::rig::{self, RigSpec};
use fo_mech::{JointKind, Motor, PartShape, Rotation, Surface, Vector, World};
use serde_json::Value;
use std::f64::consts::PI;

fn steel() -> Surface {
    Surface::default()
}

/// Complete elliptic integral of the first kind, K(k), by the arithmetic–geometric mean.
fn elliptic_k(k: f64) -> f64 {
    let (mut a, mut b) = (1.0, (1.0 - k * k).sqrt());
    for _ in 0..30 {
        let (an, bn) = (0.5 * (a + b), (a * b).sqrt());
        a = an;
        b = bn;
    }
    PI / (2.0 * a)
}

/// A steel bar swinging on a hinge at its top end, released from rest at `amp` degrees.
pub fn pendulum(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let amp = num(p, "amplitude_deg").to_radians();
    let len = 0.3;
    let mut w = World::empty(h);
    let d = 0.5 * len;
    let q = Rotation::from_rotation_z(amp);
    let com = q * Vector::new(0.0, -d, 0.0);
    let shape = PartShape::Block { x: 0.02, y: len, z: 0.02 };
    let (id, mp) = w.add_part(shape, 7850.0, steel(), com, q);
    w.add_joint(JointKind::Hinge, 0, id, Vector::ZERO, Vector::Z);
    let ip = mp.inertia[2] + mp.mass * d * d;
    let k = (amp / 2.0).sin();
    let exact = 4.0 * (ip / (mp.mass * G0 * d)).sqrt() * elliptic_k(k);

    let angle = |w: &World| {
        let b = w.body(id).unwrap();
        b.x.x.atan2(-b.x.y)
    };
    let energy = |w: &World| {
        let (k, p) = w.energy();
        k + p
    };
    let e0 = energy(&w);
    let periods = num(p, "periods") as usize;
    let mut crossings = Vec::new();
    let mut prev = angle(&w);
    let mut t = 0.0;
    let limit = ((periods as f64 + 1.5) * exact / h) as usize;
    for _ in 0..limit {
        w.step(1);
        t += h;
        let a = angle(&w);
        if prev < 0.0 && a >= 0.0 {
            crossings.push(t - h * a / (a - prev));
            if crossings.len() > periods {
                break;
            }
        }
        prev = a;
    }
    if crossings.len() <= periods {
        return Outcome { pass: false, detail: "pendulum did not swing".into() };
    }
    let measured = (crossings[periods] - crossings[0]) / periods as f64;
    let rel = (measured - exact) / exact;
    let de = (energy(&w) - e0).abs() / (mp.mass * G0 * d * (1.0 - amp.cos()));
    Outcome {
        pass: rel.abs() <= num(tol, "period_rel") && de <= num(tol, "energy_rel"),
        detail: format!("period {:.5} s, theory {:.5} s ({:+.3} %), energy drift {:.2} % of swing", measured, exact, rel * 100.0, de * 100.0),
    }
}

/// A closed L-shaped prism: arms `a` (along x) and `b` (along y), thickness `t`, depth `w` along z,
/// inside corner at (t, t). This is how the Part Studio hands a part to the kernel: a triangle mesh.
fn l_bracket(a: f64, b: f64, t: f64, w: f64) -> (Vec<[f64; 3]>, Vec<[u32; 3]>) {
    let ring = [(0.0, 0.0), (a, 0.0), (a, t), (t, t), (t, b), (0.0, b)];
    let n = ring.len() as u32;
    let mut v: Vec<[f64; 3]> = ring.iter().map(|&(x, y)| [x, y, 0.0]).collect();
    v.extend(ring.iter().map(|&(x, y)| [x, y, w]));
    let mut f = Vec::new();
    // Caps: a fan from the inside corner (index 3), which sees every other corner.
    for i in [4u32, 5, 0, 1] {
        let j = (i + 1) % n;
        f.push([3, j, i]);
        f.push([n + 3, n + i, n + j]);
    }
    for i in 0..n {
        let j = (i + 1) % n;
        f.push([i, j, n + j]);
        f.push([i, n + j, n + i]);
    }
    (v, f)
}

/// An L-shaped bracket built as a mesh (its principal axes are not along its edges) swinging on
/// a hinge through a bolt hole near one end: the same physical-pendulum law as the bar.
pub fn mesh_pendulum(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let amp = num(p, "amplitude_deg").to_radians();
    let (v, t) = l_bracket(0.24, 0.12, 0.02, 0.015);
    // Pivot near the end of the long arm.
    let pivot = Vector::new(0.22, 0.01, 0.0075);
    let mp = fo_mech::mesh_mass_props(&v, &t, 7850.0);
    let com = Vector::from(mp.com);
    let r = com - pivot;
    let d = (r.x * r.x + r.y * r.y).sqrt();
    let ip = mp.inertia[2] + mp.mass * d * d;
    let k = (amp / 2.0).sin();
    let exact = 4.0 * (ip / (mp.mass * G0 * d)).sqrt() * elliptic_k(k);

    // Hang it with the centre of mass straight below the pivot, then swing it out by `amp`.
    let hang = Rotation::from_rotation_z(-(r.x.atan2(-r.y)));
    let q = Rotation::from_rotation_z(amp) * hang;
    let mut w = World::empty(h);
    let Some((id, info)) = w.add_mesh(&v, &t, 7850.0, steel(), -(q * pivot), q) else {
        return Outcome { pass: false, detail: "the bracket mesh was refused".into() };
    };
    w.add_joint(JointKind::Hinge, 0, id, Vector::ZERO, Vector::Z);
    let tilt = info.principal * Vector::X;
    let angle = |w: &World| {
        let b = w.body(id).unwrap();
        b.x.x.atan2(-b.x.y)
    };
    let periods = num(p, "periods") as usize;
    let mut crossings = Vec::new();
    let mut prev = angle(&w);
    let mut time = 0.0;
    let limit = ((periods as f64 + 1.5) * exact / h) as usize;
    for _ in 0..limit {
        w.step(1);
        time += h;
        let a = angle(&w);
        if prev < 0.0 && a >= 0.0 {
            crossings.push(time - h * a / (a - prev));
            if crossings.len() > periods {
                break;
            }
        }
        prev = a;
    }
    if crossings.len() <= periods {
        return Outcome { pass: false, detail: "bracket did not swing".into() };
    }
    let measured = (crossings[periods] - crossings[0]) / periods as f64;
    let rel = (measured - exact) / exact;
    Outcome {
        pass: rel.abs() <= num(tol, "period_rel"),
        detail: format!(
            "period {:.5} s, theory {:.5} s ({:+.3} %); principal axis {:.1}° off the long arm",
            measured,
            exact,
            rel * 100.0,
            tilt.y.atan2(tilt.x).to_degrees()
        ),
    }
}

/// A block on a frictionless slider down a 30° incline: s = ½·g·sin θ·t².
pub fn slider_incline(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let t = num(p, "t");
    let th = num(p, "angle_deg").to_radians();
    let mut w = World::empty(h);
    let dir = Vector::new(th.cos(), -th.sin(), 0.0);
    let (id, _) = w.add_part(PartShape::Block { x: 0.05, y: 0.02, z: 0.03 }, 7850.0, steel(), Vector::ZERO, Rotation::from_rotation_z(-th));
    w.add_joint(JointKind::Slider, 0, id, Vector::ZERO, dir);
    w.step((t / h).round() as u32);
    let s = w.body(id).unwrap().x.dot(dir);
    let exact = 0.5 * G0 * th.sin() * t * t;
    let off = w.body(id).unwrap().x - dir * s;
    let rel = (s - exact) / exact;
    Outcome {
        pass: rel.abs() <= num(tol, "rel") && off.length() <= num(tol, "off_axis_m"),
        detail: format!("travel {:.2} mm, theory {:.2} mm ({:+.4} %), off-axis {:.1e} m", s * 1e3, exact * 1e3, rel * 100.0, off.length()),
    }
}

/// The crank train driven at constant speed: the piston must follow x(α) = r·cos α + √(l² − r²·sin² α).
pub fn slider_crank(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let rpm = num(p, "rpm");
    let mut w = World::empty(h);
    w.micro = num(p, "micro") as u32;
    let mut s = RigSpec::bench_single(Vector::ZERO);
    s.friction = false;
    s.phase = 0.0;
    let r = rig::build(&mut w, &s, false);
    let omega = rpm * PI / 30.0;
    w.joint_mut(r.main).unwrap().motor = Some(Motor { speed: omega, max: 5000.0, one_way: false });
    // Spin up, then measure over a full revolution at speed.
    w.step((0.15 / h) as u32);
    let wrist0 = Vector::new(0.0, w.body(r.piston).unwrap().x.y, 0.0);
    let _ = wrist0;
    let piston_com_y = PartShape::Piston { d: s.bore - 0.0001, ch: s.ch, rw: fo_mech::rod_dims(fo_mech::crank_dims(0.5 * s.stroke, s.rj, s.lp).rp, s.lp - 0.002).rs }
        .mass_props(1.0)
        .com[1];
    let (rr, l) = (0.5 * s.stroke, s.rod);
    let mut worst: f64 = 0.0;
    let mut worst_joint: f64 = 0.0;
    let mut speed_err: f64 = 0.0;
    let n = ((2.0 * PI / omega) / h).ceil() as u32 + 1;
    for _ in 0..n {
        w.step(1);
        let crank = w.body(r.crank).unwrap();
        // Crank angle from the crank body's orientation.
        let pin_dir = crank.q * Vector::Y;
        let a = (-pin_dir.x).atan2(pin_dir.y);
        let exact = rr * a.cos() + (l * l - rr * rr * a.sin() * a.sin()).sqrt();
        let y = w.body(r.piston).unwrap().x.y - piston_com_y;
        worst = worst.max((y - exact).abs());
        // Separation at the big end.
        let rod = w.body(r.rod).unwrap();
        let j = w.joint(r.big_end).unwrap();
        let pa = crank.x + crank.q * j.la;
        let pb = rod.x + rod.q * j.lb;
        worst_joint = worst_joint.max((pa - pb).length());
        speed_err = speed_err.max((w.joint(r.main).unwrap().rate - omega).abs() / omega);
    }
    Outcome {
        pass: worst <= num(tol, "position_m") && worst_joint <= num(tol, "joint_gap_m"),
        detail: format!(
            "at {rpm:.0} rpm: piston within {:.4} mm of theory, big-end gap ≤ {:.4} mm, speed held to {:.2} %",
            worst * 1e3,
            worst_joint * 1e3,
            speed_err * 100.0
        ),
    }
}

/// A flywheel on a hinge: a torque-limited motor spins it up (ω = τ·t / I), then bearing friction stops it (t = I·ω / τf).
pub fn motor_and_coast(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let tau = num(p, "torque");
    let target = num(p, "speed");
    let tf = num(p, "friction");
    let mut w = World::empty(h);
    w.ambient.gravity = [0.0; 3];
    let (id, mp) = w.add_part(PartShape::Cylinder { r: 0.09, h: 0.022 }, 7200.0, steel(), Vector::ZERO, Rotation::from_rotation_x(PI / 2.0));
    let j = w.add_joint(JointKind::Hinge, 0, id, Vector::ZERO, Vector::Z);
    let i = mp.inertia[1];
    w.joint_mut(j).unwrap().motor = Some(Motor { speed: target, max: tau, one_way: true });
    let t_half = 0.5 * i * target / tau;
    w.step((t_half / h).round() as u32);
    let w_half = w.joint(j).unwrap().rate;
    let e1 = (w_half - 0.5 * target).abs() / (0.5 * target);
    w.step((t_half / h).round() as u32 + (0.2 / h) as u32);
    let w_full = w.joint(j).unwrap().rate;
    let e2 = (w_full - target).abs() / target;
    // Motor off, bearing friction on: time to stop.
    {
        let jj = w.joint_mut(j).unwrap();
        jj.motor = None;
        jj.friction = tf;
    }
    let exact_stop = i * w_full / tf;
    let mut t = 0.0;
    while w.joint(j).unwrap().rate > 1e-6 && t < 3.0 * exact_stop {
        w.step(1);
        t += h;
    }
    let e3 = (t - exact_stop).abs() / exact_stop;
    let rel = num(tol, "rel");
    Outcome {
        pass: e1 <= rel && e2 <= rel && e3 <= rel,
        detail: format!(
            "spin-up {:.2} rad/s at t½ (theory {:.2}), holds {:.2} rad/s, coasts to rest in {:.3} s (theory {:.3} s)",
            w_half,
            0.5 * target,
            w_full,
            t,
            exact_stop
        ),
    }
}

fn spin_rig(ideal: bool, phase: f64) -> (World, rig::Rig) {
    let mut w = World::empty(1.0 / 2000.0);
    let mut s = RigSpec::bench_single(Vector::ZERO);
    s.friction = false;
    s.phase = phase;
    s.settings.ideal = ideal;
    s.settings.ignition = false;
    s.intake.lift = 0.0;
    s.exhaust.lift = 0.0;
    let r = rig::build(&mut w, &s, true);
    (w, r)
}

/// Valves shut, no heat loss, constant γ: compression and expansion are reversible, so
/// p·V^γ stays constant and gas + mechanism keep their total energy.
pub fn motored_adiabatic(p: &Value, tol: &Value) -> Outcome {
    let (mut w, r) = spin_rig(true, 200.0);
    let omega = num(p, "rpm") * PI / 30.0;
    w.joint_mut(r.main).unwrap().motor = Some(Motor { speed: omega, max: 200.0, one_way: false });
    w.step(400);
    w.joint_mut(r.main).unwrap().motor = None;
    // Gas, mechanism, and the work the atmosphere does on the underside of the piston.
    let total = |w: &World| {
        let (k, pe) = w.energy();
        let g = &w.engine(r.engine).unwrap().gas;
        k + pe + g.u + w.ambient.pressure_pa * g.v
    };
    let pv = |w: &World| {
        let g = &w.engine(r.engine).unwrap().gas;
        g.p() * g.v.powf(1.4)
    };
    let e0 = total(&w);
    let c0 = pv(&w);
    let mut worst_pv: f64 = 0.0;
    let mut p_max: f64 = 0.0;
    let revs = num(p, "revolutions");
    let n = (revs * 2.0 * PI / omega * 2000.0) as u32;
    for _ in 0..n {
        w.step(1);
        worst_pv = worst_pv.max((pv(&w) - c0).abs() / c0);
        p_max = p_max.max(w.engine(r.engine).unwrap().gas.p());
    }
    let de = (total(&w) - e0).abs() / e0.abs();
    let swing = w.engine(r.engine).unwrap().gas.u;
    let de_rel_gas = (total(&w) - e0).abs() / swing;
    Outcome {
        pass: worst_pv <= num(tol, "pv_rel") && de_rel_gas <= num(tol, "energy_rel"),
        detail: format!(
            "peak {:.2} bar; p·V^γ held to {:.3} %; energy drift {:.3} % of gas energy over {revs:.0} rev ({:.1e} of total)",
            p_max / 1e5,
            worst_pv * 100.0,
            de_rel_gas * 100.0,
            de
        ),
    }
}

/// Air-standard Otto cycle: heat added at TDC, adiabatic strokes. Efficiency 1 − r^(1−γ).
pub fn otto_cycle(p: &Value, tol: &Value) -> Outcome {
    let (mut w, r) = spin_rig(true, 250.0);
    {
        let e = w.engine_mut(r.engine).unwrap();
        e.gas.s.ignition = true;
        e.gas.s.advance = 0.0;
        e.gas.s.ideal_burn = num(p, "burn_s");
        let air = e.gas.cyl[0];
        e.gas.cyl[1] = air / (14.7 * num(p, "lambda"));
    }
    let omega = num(p, "rpm") * PI / 30.0;
    w.joint_mut(r.main).unwrap().motor = Some(Motor { speed: omega, max: 500.0, one_way: false });
    let angle = |w: &World| w.engine(r.engine).unwrap().cycle_angle(&w.joints);
    // Run to just past BDC before compression (φ = 540°), note the work so far.
    let mut guard = 0;
    while !(angle(&w) > 541.0 && angle(&w) < 560.0) && guard < 20000 {
        w.step(1);
        guard += 1;
    }
    let w540 = w.engine(r.engine).unwrap().gas.cycle.work;
    // Through TDC (heat added) to BDC after expansion (φ = 180°), where the cycle closes.
    let cycles0 = w.engine(r.engine).unwrap().gas.cycles;
    guard = 0;
    while w.engine(r.engine).unwrap().gas.cycles == cycles0 && guard < 20000 {
        w.step(1);
        guard += 1;
    }
    let e = w.engine(r.engine).unwrap();
    let w_cycle = e.gas.last.work - w540;
    let q = e.gas.last.heat_released;
    let eff = w_cycle / q;
    let vd = e.gas.geo.displacement;
    let vc = RigSpec::bench_single(Vector::ZERO).chamber + e.area * 0.0008;
    let cr = (vd + vc) / vc;
    let exact = 1.0 - cr.powf(1.0 - 1.4);
    let rel = (eff - exact) / exact;
    Outcome {
        pass: rel.abs() <= num(tol, "rel"),
        detail: format!("efficiency {:.2} %, theory {:.2} % at r = {:.2} ({:+.2} %)", eff * 100.0, exact * 100.0, cr, rel * 100.0),
    }
}

/// The full model: start the bench single with its starter, open the throttle, load it on
/// the brake, then average the fired cycles of the last second.
/// A fired engine's averages over one second of running.
pub struct Run {
    pub rpm: f64,
    pub fired: u32,
    pub cycles: u32,
    pub imep: f64,
    pub eta: f64,
    pub ve: f64,
    pub lambda: f64,
    pub peak_p: f64,
    pub peak_deg: f64,
    pub exhaust_t: f64,
}

/// Crank an engine on its main joint, let it run up under `load_nm`, then average one second.
/// The starter turns the joint the way its angle grows.
pub fn run_engine(w: &mut World, main: u32, engine: u32, crank_s: f64, load_nm: f64, t: f64) -> Run {
    let set_starter = |w: &mut World, on: bool| {
        if let Some(j) = w.joint_mut(main) {
            j.motor = if on { Some(Motor { speed: 400.0 * PI / 30.0, max: 40.0, one_way: true }) } else { None };
        }
        w.wake_joint(main);
    };
    set_starter(w, true);
    w.step((crank_s * 2000.0) as u32);
    set_starter(w, false);
    w.step(1000);
    w.joint_mut(main).unwrap().brake = load_nm;
    let settle = t - crank_s - 0.5 - 1.0;
    w.step((settle * 2000.0) as u32);
    let mut acc = fo_mech::fo_thermo::CycleStats::default();
    let (mut fired, mut cycles, mut rate, mut steps) = (0u32, 0u32, 0.0, 0u32);
    let mut seen = w.engine(engine).unwrap().gas.cycles;
    for _ in 0..2000 {
        w.step(1);
        rate += w.joint(main).unwrap().rate;
        steps += 1;
        let g = &w.engine(engine).unwrap().gas;
        if g.cycles != seen {
            seen = g.cycles;
            cycles += 1;
            let l = g.last;
            if l.fired {
                fired += 1;
                acc.work += l.work;
                acc.fuel_trapped += l.fuel_trapped;
                acc.air_trapped += l.air_trapped;
                acc.peak_p += l.peak_p;
                acc.peak_deg += l.peak_deg;
                acc.ex_heat += l.ex_heat;
                acc.ex_mass += l.ex_mass;
            }
        }
    }
    let e = w.engine(engine).unwrap();
    let n = fired.max(1) as f64;
    let vd = e.gas.geo.displacement;
    let rho = 101_325.0 / (287.05 * 293.15);
    Run {
        rpm: (rate / steps as f64 * 30.0 / PI).abs(),
        fired,
        cycles,
        imep: acc.work / n / vd,
        // Indicated fuel conversion efficiency: work per unit of fuel energy taken in (Heywood eq. 2.24).
        eta: if acc.fuel_trapped > 0.0 { acc.work / (acc.fuel_trapped * e.gas.fuel.lhv) } else { 0.0 },
        ve: acc.air_trapped / n / (rho * vd),
        lambda: if acc.fuel_trapped > 0.0 { acc.air_trapped / (acc.fuel_trapped * 14.7) } else { 0.0 },
        peak_p: acc.peak_p / n,
        peak_deg: acc.peak_deg / n,
        exhaust_t: if acc.ex_mass > 0.0 { acc.ex_heat / acc.ex_mass } else { 0.0 },
    }
}

pub fn fired_engine(p: &Value, tol: &Value) -> Outcome {
    let mut w = World::empty(1.0 / 2000.0);
    let mut s = RigSpec::bench_single(Vector::ZERO);
    // Dynamometers measure a warmed-up engine: walls at running temperature, so all the petrol evaporates.
    s.settings.wall_t = num(p, "wall_k");
    let r = rig::build(&mut w, &s, true);
    let load = num(p, "load_nm");
    let m = run_engine(&mut w, r.main, r.engine, num(p, "crank_s"), load, num(p, "t"));
    let (rpm, fired, cycles, imep, eta, ve, lambda) = (m.rpm, m.fired, m.cycles, m.imep, m.eta, m.ve, m.lambda);
    let power = load * rpm * PI / 30.0;
    let in_range = |v: f64, k: &str| {
        let r = &tol[k];
        v >= r[0].as_f64().unwrap() && v <= r[1].as_f64().unwrap()
    };
    let pass = fired * 10 >= cycles * 9
        && in_range(rpm, "rpm")
        && in_range(imep / 1e5, "imep_bar")
        && in_range(eta, "indicated_eff")
        && in_range(ve, "vol_eff");
    Outcome {
        pass,
        detail: format!(
            "{:.0} rpm under {load} N·m ({:.2} kW); fired {fired}/{cycles}; IMEP {:.2} bar; indicated eff. {:.1} %; vol. eff. {:.0} %; λ {:.2}; peak {:.0} bar at {:.0}° ATDC; exhaust {:.0} K",
            rpm,
            power / 1e3,
            imep / 1e5,
            eta * 100.0,
            ve * 100.0,
            lambda,
            m.peak_p / 1e5,
            m.peak_deg,
            m.exhaust_t
        ),
    }
}

/// The bench single built the way a player builds one: the same parts, but joined with
/// their own joints (anchors wherever a click put them, axes either way round, the bench on
/// the other side of the slider), and the cylinder found from those joints and the gap to
/// the head, as `train::make_cylinder` finds it. It must run like the rig's single.
pub fn player_built_single(p: &Value, tol: &Value) -> Outcome {
    let crank_s = num(p, "crank_s");
    let load = num(p, "load_nm");
    let t = num(p, "t");
    let mut s = RigSpec::bench_single(Vector::ZERO);
    s.settings.wall_t = num(p, "wall_k");

    let mut wr = World::empty(1.0 / 2000.0);
    let rig_ref = rig::build(&mut wr, &s, true);
    let a = run_engine(&mut wr, rig_ref.main, rig_ref.engine, crank_s, load, t);

    // The same bodies, with the rig's joints taken away and a player's put in.
    let mut w = World::empty(1.0 / 2000.0);
    let r = rig::build(&mut w, &s, false);
    for id in [r.main, r.big_end, r.small_end, r.slide] {
        w.remove_joint(id);
    }
    let pose = |w: &World, id: u32| {
        let b = w.body(id).unwrap();
        (b.x, b.q)
    };
    let rr = 0.5 * s.stroke;
    let alpha = s.phase.to_radians();
    let (pin, wrist, _) = rig::kinematics(rr, s.rod, alpha);
    let z = Vector::Z;
    // The main bearing picked on the shaft's far face (axis −Z), the crank pin on the rod's
    // side face, the wrist pin from the piston's side, and the slider on the crown, pointing down.
    let main = w.add_joint(JointKind::Hinge, 0, r.crank, Vector::ZERO + z * 0.02, -z);
    w.add_joint(JointKind::Hinge, r.crank, r.rod, pin + z * 0.009, z);
    w.add_joint(JointKind::Hinge, r.piston, r.rod, wrist - z * 0.015, -z);
    let (px, pq) = pose(&w, r.piston);
    let crown_local = {
        // The rig places the piston with its crown s.ch above the wrist pin.
        let crown_world = wrist + Vector::Y * s.ch;
        pq.inverse() * (crown_world - px)
    };
    let crown = px + pq * crown_local;
    w.add_joint(JointKind::Slider, 0, r.piston, crown, -Vector::Y);
    let head = Vector::Y * (rr + s.rod + s.ch + s.squish);
    let cyl = fo_mech::Cylinder {
        piston: r.piston,
        crown: crown_local,
        head,
        chamber: s.chamber,
        bore: s.bore,
        breathing: fo_mech::Breathing::stock(s.bore, s.stroke),
        friction: true,
    };
    let made = match fo_mech::make_cylinder(&mut w, &cyl, s.settings) {
        Ok(m) => m,
        Err(e) => return Outcome { pass: false, detail: format!("not recognised: {e:?}") },
    };
    let b = run_engine(&mut w, main, made.engine, crank_s, load, t);
    let rel = |x: f64, y: f64| (x - y) / y;
    let (d_rpm, d_imep, d_eta) = (rel(b.rpm, a.rpm), rel(b.imep, a.imep), rel(b.eta, a.eta));
    let lim = num(tol, "rel");
    let pass = (made.compression() - 8.5).abs() < num(tol, "cr")
        && (made.train.stroke - s.stroke).abs() < 1e-9
        && b.fired * 10 >= b.cycles * 9
        && d_rpm.abs() < lim
        && d_imep.abs() < lim
        && d_eta.abs() < lim;
    Outcome {
        pass,
        detail: format!(
            "found stroke {:.1} mm, {:.2} : 1, starting {:.0}° into the cycle; {:.0} rpm, IMEP {:.2} bar, indicated eff. {:.1} %, fired {}/{} against the rig's {:.0} rpm, {:.2} bar, {:.1} % ({:+.2} %, {:+.2} %, {:+.2} %)",
            made.train.stroke * 1e3,
            made.compression(),
            made.train.phase,
            b.rpm,
            b.imep / 1e5,
            b.eta * 100.0,
            b.fired,
            b.cycles,
            a.rpm,
            a.imep / 1e5,
            a.eta * 100.0,
            d_rpm * 100.0,
            d_imep * 100.0,
            d_eta * 100.0
        ),
    }
}

/// The bench single, warm, on a dynamometer at full throttle at each speed in `rpm`.
fn dyno_sweep(s: &RigSpec, rpm: &[f64], settle: f64, revs: f64) -> Option<Vec<(fo_mech::DynoPoint, f64)>> {
    let mut w = World::empty(1.0 / 2000.0);
    let r = rig::build(&mut w, s, true);
    let lhv = w.engine(r.engine)?.gas.fuel.lhv;
    let mut out = Vec::new();
    for (i, &n) in rpm.iter().enumerate() {
        // The first point also spins the engine up from rest.
        out.push((fo_mech::dyno_point(&mut w, r.main, n, if i == 0 { 2.0 * settle } else { settle }, revs)?, lhv));
    }
    Some(out)
}

fn list(p: &Value, key: &str) -> Vec<f64> {
    p[key].as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default()
}

/// The dynamometer on the bench single, warm and at full throttle. Energy is conserved through
/// the whole train: the gas's work on the piston is what the dyno takes plus what the bearings,
/// slide and rings turn to heat. And the brake mean effective pressure at peak torque is what
/// naturally aspirated petrol engines make (Heywood 1988, §2.7: 8.5–10.5 bar).
pub fn dyno_balance(p: &Value, tol: &Value) -> Outcome {
    let mut s = RigSpec::bench_single(Vector::ZERO);
    s.settings.wall_t = num(p, "wall_k");
    s.settings.throttle = 1.0;
    let speeds = list(p, "rpm");
    let Some(rows) = dyno_sweep(&s, &speeds, num(p, "settle"), num(p, "revs")) else {
        return Outcome { pass: false, detail: "the dyno found no joint".into() };
    };
    let vd = 0.25 * PI * s.bore * s.bore * s.stroke;
    let mut worst = 0.0f64;
    let mut peak_bmep = 0.0f64;
    let mut all_fired = true;
    let mut detail = Vec::new();
    for (d, lhv) in &rows {
        let balance = (d.indicated - d.power - d.friction) / d.indicated;
        worst = worst.max(balance.abs());
        let bmep = 4.0 * PI * d.torque / vd;
        peak_bmep = peak_bmep.max(bmep);
        all_fired &= d.fired == d.cycles && d.cycles > 0;
        let eta = d.power / (d.fuel * lhv);
        detail.push(format!(
            "{:.0} rpm: {:.2} N·m, BMEP {:.2} bar, brake {:.0} W + friction {:.0} W vs gas {:.0} W ({:+.2} %), η brake {:.1} %",
            d.rpm,
            d.torque,
            bmep / 1e5,
            d.power,
            d.friction,
            d.indicated,
            balance * 100.0,
            eta * 100.0
        ));
    }
    let band = list(tol, "bmep_bar");
    let pass = rows.len() == speeds.len()
        && worst < num(tol, "balance")
        && all_fired
        && peak_bmep / 1e5 >= band[0]
        && peak_bmep / 1e5 <= band[1];
    Outcome { pass, detail: format!("{}; largest imbalance {:.2} %", detail.join("; "), worst * 100.0) }
}

/// The same single at several compression ratios, on the dyno at one speed, full throttle:
/// indicated efficiency must rise with compression, and by about what the fuel–air cycle
/// says less the extra heat a smaller, hotter chamber loses (Heywood 1988, ch. 5 and §9.3).
pub fn compression_scaling(p: &Value, tol: &Value) -> Outcome {
    let crs = list(p, "cr");
    let rpm = num(p, "rpm");
    let mut etas = Vec::new();
    let mut detail = Vec::new();
    for &cr in &crs {
        let mut s = RigSpec::bench_single(Vector::ZERO);
        let area = 0.25 * PI * s.bore * s.bore;
        s.chamber = area * s.stroke / (cr - 1.0) - area * s.squish;
        s.settings.wall_t = num(p, "wall_k");
        s.settings.throttle = 1.0;
        let Some(rows) = dyno_sweep(&s, &[rpm], num(p, "settle"), num(p, "revs")) else {
            return Outcome { pass: false, detail: "the dyno found no joint".into() };
        };
        let (d, lhv) = rows[0];
        let eta_i = d.indicated / (d.fuel * lhv);
        let eta_b = d.power / (d.fuel * lhv);
        etas.push(eta_i);
        detail.push(format!("{cr:.1} : 1 → η indicated {:.1} %, brake {:.1} %, {:.2} N·m", eta_i * 100.0, eta_b * 100.0, d.torque));
    }
    let rising = etas.windows(2).all(|x| x[1] > x[0]);
    let ratio = etas.last().copied().unwrap_or(0.0) / etas.first().copied().unwrap_or(1.0);
    // The air-standard Otto cycle with γ = 1.3 for comparison: an upper bound on the gain.
    let otto = |r: f64| 1.0 - r.powf(-0.3);
    let ideal = otto(*crs.last().unwrap()) / otto(crs[0]);
    let band = list(tol, "ratio");
    let pass = rising && ratio >= band[0] && ratio <= band[1] && ratio < ideal;
    Outcome {
        pass,
        detail: format!("{}; {:.1} → {:.1} : 1 gains ×{:.3} (air-standard Otto, γ 1.3: ×{:.3})", detail.join("; "), crs[0], crs.last().unwrap(), ratio, ideal),
    }
}
