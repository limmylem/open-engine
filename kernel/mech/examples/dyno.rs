//! A dyno run of the bench single: start it, hold each brake load, and print the
//! averages of its fired cycles. `cargo run --release -p fo-mech --example dyno -- 8 12 16`
use fo_mech::rig::{self, RigSpec};
use fo_mech::{Vector, World};
use std::f64::consts::PI;

fn main() {
    let loads: Vec<f64> = std::env::args().skip(1).filter_map(|a| a.parse().ok()).collect();
    let loads = if loads.is_empty() { vec![6.0, 10.0, 14.0] } else { loads };
    for load in loads {
        let mut w = World::empty(1.0 / 2000.0);
        let mut spec = RigSpec::bench_single(Vector::ZERO);
        spec.settings.wall_t = 420.0; // warmed up, as on a real dyno
        let r = rig::build(&mut w, &spec, true);
        rig::starter(&mut w, &r, true, 40.0, 400.0);
        w.step(2000);
        rig::starter(&mut w, &r, false, 0.0, 0.0);
        w.step(1000);
        w.joint_mut(r.main).unwrap().brake = load;
        w.step(8000);
        let (mut cycles, mut fired, mut work, mut fuel, mut air, mut heat_loss, mut rate, mut steps) = (0, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 0);
        let mut seen = w.engine(r.engine).unwrap().gas.cycles;
        let t0 = w.time();
        while cycles < 20 && w.time() - t0 < 4.0 {
            w.step(1);
            rate += w.joint(r.main).unwrap().rate;
            steps += 1;
            let g = &w.engine(r.engine).unwrap().gas;
            if g.cycles != seen {
                seen = g.cycles;
                cycles += 1;
                if g.last.fired {
                    fired += 1;
                    work += g.last.work;
                    fuel += g.last.fuel_trapped;
                    air += g.last.air_trapped;
                    heat_loss += g.last.heat_loss;
                }
            }
        }
        let g = &w.engine(r.engine).unwrap().gas;
        let rpm = rate / steps.max(1) as f64 * 30.0 / PI;
        let n = fired.max(1) as f64;
        let vd = g.geo.displacement;
        let rho = 101_325.0 / (287.05 * 293.15);
        let fuel_energy = (fuel * g.fuel.lhv).max(1e-12);
        println!(
            "{load:5.1} N·m  {rpm:5.0} rpm  {:5.2} kW  IMEP {:5.2} bar  η {:4.1} %  VE {:3.0} %  heat loss {:3.0} %  fired {fired}/{cycles}",
            load * rpm * PI / 30.0 / 1e3,
            work / n / vd / 1e5,
            work / fuel_energy * 100.0,
            air / n / (rho * vd) * 100.0,
            heat_loss / fuel_energy * 100.0,
        );
    }
}
