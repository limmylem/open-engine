//! Every layout, started and loaded: speed, each cylinder's work, and the crank angles
//! at which the cylinders fire.
//! `cargo run --release -p fo-mech --example twins [load N·m]`
use fo_mech::assembly::Assembly;
use fo_mech::{Design, Layout, Vector, World};
use std::f64::consts::PI;

fn main() {
    let load: f64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(10.0);
    for layout in [Layout::Single, Layout::Inline360, Layout::Inline180, Layout::Vee(90.0), Layout::Vee(60.0), Layout::Flat] {
        let d = Design { layout, ..Design::stock() };
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = Assembly::new(d, Vector::new(0.0, 1.0, 0.0));
        for p in a.parts() {
            assert_eq!(a.install(&mut w, p), 0);
        }
        a.settings.choke = true;
        a.settings.throttle = 0.15;
        a.starter = true;
        a.refresh(&mut w);
        w.step(2000);
        a.starter = false;
        a.refresh(&mut w);
        w.step(6000);
        // Warm up on a light load, then load it.
        a.settings.choke = false;
        a.settings.throttle = 1.0;
        a.brake = 4.0 * d.cylinders() as f64;
        a.refresh(&mut w);
        w.step(30000);
        a.brake = load * d.cylinders() as f64;
        a.refresh(&mut w);
        w.step(8000);
        // Watch for each cylinder's spark: the crank angle (continuous) at each burn start.
        let mut fires: Vec<(usize, f64)> = Vec::new();
        let mut burning = [false; 2];
        let theta0 = w.joint(a.main).unwrap().value;
        for _ in 0..4000 {
            w.step(1);
            for (k, was) in burning.iter_mut().enumerate().take(d.cylinders()) {
                let b = w.engine(a.engine[k]).unwrap().gas.burning();
                if b && !*was {
                    fires.push((k, (w.joint(a.main).unwrap().value - theta0).to_degrees()));
                }
                *was = b;
            }
        }
        let rpm = a.speed(&w) * 30.0 / PI;
        let mut gaps = Vec::new();
        for p in fires.windows(2).take(6) {
            gaps.push(format!("{}→{} {:.0}°", p[0].0 + 1, p[1].0 + 1, p[1].1 - p[0].1));
        }
        let work: Vec<String> = (0..d.cylinders()).map(|k| {
            let e = w.engine(a.engine[k]).unwrap();
            format!("cyl {} {:.0} J{} λ {:.2}", k + 1, e.gas.last.work, if e.gas.last.fired { "" } else { " (no fire)" }, e.gas.lambda())
        }).collect();
        println!("{layout:?}: {rpm:.0} rpm at {:.0} N·m | {} | expected {:?} | seen {}", a.brake, work.join(", "), d.firing_intervals(), gaps.join(", "));
    }
}
