//! The governor on the bench single: speed and throttle plate as the load steps up.
//! `cargo run --release -p fo-mech --example governor`
use fo_mech::assembly::Assembly;
use fo_mech::{Design, Vector, World};
use std::f64::consts::PI;

fn main() {
    let mut w = World::empty(1.0 / 2000.0);
    let mut a = Assembly::new(Design::stock(), Vector::new(0.0, 1.0, 0.0));
    a.settings.wall_t = 400.0;
    for p in a.parts() {
        a.install(&mut w, p);
    }
    a.settings.throttle = 0.3;
    a.starter = true;
    a.refresh(&mut w);
    w.step(2000);
    a.starter = false;
    a.governor = true;
    a.settings.throttle = 1.0;
    a.refresh(&mut w);
    println!("governed speed {:.0} rpm", a.governed_speed(1.0) * 30.0 / PI);
    for (i, load) in [0.0, 0.0, 4.0, 8.0, 12.0, 4.0].iter().enumerate() {
        a.brake = *load;
        a.refresh(&mut w);
        let mut line = format!("load {load:4.1} N·m:");
        for _ in 0..8 {
            w.step(500);
            let e = w.engine(a.engine[0]).unwrap();
            line += &format!(" {:4.0}/{:.2}", a.speed(&w) * 30.0 / PI, e.gas.plate);
        }
        println!("{line}  (step {i}: rpm/plate every 0.25 s)");
    }
}
