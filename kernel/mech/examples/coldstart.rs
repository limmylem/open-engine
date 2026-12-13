//! Cold start of the assembled bench engine: with and without the choke.
//! `cargo run --release -p fo-mech --example coldstart`
use fo_mech::assembly::{Assembly, ALL};
use fo_mech::rig::RigSpec;
use fo_mech::{Vector, World};
use std::f64::consts::PI;

fn main() {
    for choke in [true, false] {
        println!("--- choke {choke}");
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = Assembly::new(RigSpec::bench_single(Vector::ZERO), Vector::new(0.0, 1.0, 0.0));
        for s in ALL {
            a.install(&mut w, s);
        }
        a.settings.choke = choke;
        a.settings.throttle = 0.3;
        a.starter = true;
        a.refresh(&mut w);
        for k in 0..60 {
            let t = k as f64 * 0.5;
            if k == 4 {
                a.starter = false;
                a.refresh(&mut w);
            }
            if k == 24 && choke {
                a.settings.choke = false;
                a.settings.throttle = 1.0;
                a.refresh(&mut w);
            }
            if k == 40 {
                a.brake = 10.0;
                a.refresh(&mut w);
            }
            w.step(1000);
            let e = w.engine(a.engine).unwrap();
            let g = &e.gas;
            let rpm = w.joint(a.main).unwrap().rate * 30.0 / PI;
            let l = g.last;
            let lam = if l.fuel_trapped > 0.0 { l.air_trapped / (l.fuel_trapped * 14.7) } else { 0.0 };
            println!(
                "t={:5.1} rpm={rpm:6.0} λ={lam:5.2} fired={} mis={} vap={:.2} skin={:.0} bulk={:.0} work={:6.1}",
                t + 0.5, l.fired, l.misfire, g.vaporised(), g.wall, g.wall_bulk, l.work
            );
        }
    }
}
