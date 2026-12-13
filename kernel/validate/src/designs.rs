//! Scenarios for engines drawn in the designer: twins fire as their cranks dictate, the
//! governor holds its speed with the droop it was built with, and scaled singles still
//! make the mean effective pressure and efficiency real engines do.

use crate::{num, Outcome};
use fo_mech::assembly::Assembly;
use fo_mech::fo_thermo::cylinder::GOV_DROOP;
use fo_mech::{Design, Layout, Vector, World};
use serde_json::Value;
use std::f64::consts::PI;

fn design(p: &Value) -> Design {
    let s = Design::stock();
    let get = |k: &str, d: f64| p.get(k).and_then(|v| v.as_f64()).unwrap_or(d);
    Design {
        layout: Layout::from_code(get("layout", 0.0) as u32, get("vee", 90.0)).expect("layout"),
        bore: get("bore", s.bore),
        stroke: get("stroke", s.stroke),
        rod: get("rod", s.rod),
        compression: get("compression", s.compression),
        ivo: get("ivo", s.ivo),
        ivc: get("ivc", s.ivc),
        evo: get("evo", s.evo),
        evc: get("evc", s.evc),
        flywheel: get("flywheel", s.flywheel),
    }
}

/// Build every part of the design on a stand, warm (walls at `wall_k`), with the spark at
/// `advance` if given, and start it on its starter with the throttle part open; then open it
/// fully.
fn started(d: Design, p: &Value) -> (World, Assembly) {
    assert!(d.check().is_ok(), "{d:?}");
    let mut w = World::empty(1.0 / 2000.0);
    let mut a = Assembly::new(d, Vector::new(0.0, 1.0, 0.0));
    a.settings.wall_t = num(p, "wall_k");
    if let Some(adv) = p.get("advance").and_then(|v| v.as_f64()) {
        a.settings.advance = adv;
    }
    for p in a.parts() {
        assert_eq!(a.install(&mut w, p), 0);
    }
    a.settings.throttle = 0.3;
    a.starter = true;
    a.refresh(&mut w);
    run(&mut w, &mut a, 2000);
    a.starter = false;
    a.settings.throttle = 1.0;
    a.refresh(&mut w);
    (w, a)
}

fn run(w: &mut World, a: &mut Assembly, steps: u32) {
    for _ in 0..steps / 100 {
        w.step(100);
        a.tick(w);
    }
}

fn load(w: &mut World, a: &mut Assembly, nm: f64) {
    a.brake = nm;
    a.refresh(w);
}

/// A twin at full throttle under load: the crank angle between one cylinder's spark and the
/// other's, both ways round, against the angles the crank's layout dictates.
pub fn twin_firing(p: &Value, tol: &Value) -> Outcome {
    let d = design(p);
    let (mut w, mut a) = started(d, p);
    load(&mut w, &mut a, num(p, "load_nm"));
    run(&mut w, &mut a, (num(p, "settle_s") * 2000.0) as u32);
    let mut fires: Vec<(usize, f64)> = Vec::new();
    let mut burning = [false; 2];
    let theta0 = w.joint(a.main).unwrap().value;
    let mut rate = 0.0;
    for i in 0..4000 {
        w.step(1);
        if i % 100 == 99 {
            a.tick(&mut w);
        }
        rate += w.joint(a.main).unwrap().rate;
        for (k, was) in burning.iter_mut().enumerate() {
            let b = w.engine(a.engine[k]).unwrap().gas.burning();
            if b && !*was {
                fires.push((k, (w.joint(a.main).unwrap().value - theta0).to_degrees().abs()));
            }
            *was = b;
        }
    }
    let speed = rate / 4000.0 * 30.0 / PI;
    let expect = d.firing_intervals();
    // Mean gap from the first cylinder's spark to the second's, and from the second's back.
    let (mut g12, mut g21) = (Vec::new(), Vec::new());
    for p in fires.windows(2) {
        let gap = p[1].1 - p[0].1;
        match (p[0].0, p[1].0) {
            (0, 1) => g12.push(gap),
            (1, 0) => g21.push(gap),
            _ => {}
        }
    }
    let mean = |v: &[f64]| if v.is_empty() { f64::NAN } else { v.iter().sum::<f64>() / v.len() as f64 };
    let (m12, m21) = (mean(&g12), mean(&g21));
    let t = tol["interval_deg"].as_f64().unwrap();
    let pass = g12.len() >= 3 && g21.len() >= 3 && (m12 - expect[0]).abs() <= t && (m21 - expect[1]).abs() <= t;
    Outcome {
        pass,
        detail: format!(
            "{speed:.0} rpm under {} N·m; cylinder 1 → 2 {m12:.0}° ({} times), 2 → 1 {m21:.0}° ({} times); the crank dictates {:.0}° / {:.0}°",
            a.brake,
            g12.len(),
            g21.len(),
            expect[0],
            expect[1]
        ),
    }
}

/// The bench single on its governor: speed with no load and under load, against the
/// governed speed less the droop at the plate opening the load takes; and no hunting.
pub fn governor_droop(p: &Value, tol: &Value) -> Outcome {
    let d = design(p);
    let (mut w, mut a) = started(d, p);
    a.governor = true;
    a.settings.throttle = num(p, "lever");
    a.refresh(&mut w);
    let set = a.governed_speed(a.settings.throttle) * 30.0 / PI;
    // Mean speed and plate over a window, and the spread of 0.1 s means (hunting).
    let measure = |w: &mut World, a: &mut Assembly| {
        run(w, a, (num(p, "settle_s") * 2000.0) as u32);
        let (mut means, mut plate) = (Vec::new(), 0.0);
        for _ in 0..20 {
            let mut acc = 0.0;
            for _ in 0..200 {
                w.step(1);
                acc += w.joint(a.main).unwrap().rate;
                plate += w.engine(a.engine[0]).unwrap().gas.plate;
            }
            a.tick(w);
            means.push(acc / 200.0 * 30.0 / PI);
        }
        let m = means.iter().sum::<f64>() / means.len() as f64;
        let sd = (means.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / means.len() as f64).sqrt();
        (m, sd, plate / 4000.0)
    };
    let (idle, idle_sd, idle_plate) = measure(&mut w, &mut a);
    load(&mut w, &mut a, num(p, "load_nm"));
    let (loaded, loaded_sd, plate) = measure(&mut w, &mut a);
    // A proportional governor settles where the plate it needs is the droop's share of the speed lost.
    let predicted = set * (1.0 - GOV_DROOP * plate);
    let t = tol["speed_frac"].as_f64().unwrap();
    let hunt = tol["hunting_frac"].as_f64().unwrap();
    let pass = (idle - set * (1.0 - GOV_DROOP * idle_plate)).abs() <= t * set
        && (loaded - predicted).abs() <= t * set
        && loaded < idle
        && idle_sd <= hunt * set
        && loaded_sd <= hunt * set;
    Outcome {
        pass,
        detail: format!(
            "set {set:.0} rpm; no load {idle:.0} ± {idle_sd:.0} rpm (plate {:.0} %); {} N·m {loaded:.0} ± {loaded_sd:.0} rpm (plate {:.0} %, droop predicts {predicted:.0})",
            idle_plate * 100.0,
            a.brake,
            plate * 100.0
        ),
    }
}

/// A single scaled from the bench single, at full throttle under a load in proportion to its
/// displacement: mean effective pressure and efficiency, averaged over fired cycles.
pub fn scaled_single(p: &Value, tol: &Value) -> Outcome {
    let d = design(p);
    let (mut w, mut a) = started(d, p);
    load(&mut w, &mut a, num(p, "load_nm"));
    run(&mut w, &mut a, (num(p, "settle_s") * 2000.0) as u32);
    let (mut work, mut fuel, mut air, mut fired, mut cycles, mut rate) = (0.0, 0.0, 0.0, 0u32, 0u32, 0.0);
    let mut seen = w.engine(a.engine[0]).unwrap().gas.cycles;
    for i in 0..2000 {
        w.step(1);
        if i % 100 == 99 {
            a.tick(&mut w);
        }
        rate += w.joint(a.main).unwrap().rate;
        let g = &w.engine(a.engine[0]).unwrap().gas;
        if g.cycles != seen {
            seen = g.cycles;
            cycles += 1;
            if g.last.fired {
                fired += 1;
                work += g.last.work;
                fuel += g.last.fuel_trapped;
                air += g.last.air_trapped;
            }
        }
    }
    let speed = rate / 2000.0 * 30.0 / PI;
    let e = w.engine(a.engine[0]).unwrap();
    let vd = d.swept();
    let n = fired.max(1) as f64;
    let imep = work / n / vd / 1e5;
    let eta = if fuel > 0.0 { work / (fuel * e.gas.fuel.lhv) } else { 0.0 };
    let ve = air / n / (101_325.0 / (287.05 * 293.15) * vd);
    let in_range = |v: f64, k: &str| v >= tol[k][0].as_f64().unwrap() && v <= tol[k][1].as_f64().unwrap();
    let pass = fired * 10 >= cycles * 9 && in_range(imep, "imep_bar") && in_range(eta, "indicated_eff") && in_range(ve, "vol_eff") && speed < d.rev_limit();
    Outcome {
        pass,
        detail: format!(
            "{:.0} × {:.0} mm, {:.0} cc, {:.1} : 1, spark {:.0}° BTDC: {speed:.0} rpm under {} N·m; fired {fired}/{cycles}; IMEP {imep:.2} bar; indicated eff. {:.1} %; vol. eff. {:.0} %",
            d.bore * 1e3,
            d.stroke * 1e3,
            vd * 1e6,
            d.built_compression(),
            a.settings.advance,
            a.brake,
            eta * 100.0,
            ve * 100.0
        ),
    }
}
