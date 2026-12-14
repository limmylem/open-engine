//! Headless physics validation runner.
//!
//! Reads every `*.scenario.json` in `validation/scenarios`, runs it natively,
//! compares the result with its analytic reference and tolerance, prints a
//! table, writes `validation/report.md`, and exits non-zero if any scenario fails.
//!
//!     cargo run --release -p fo-validate

mod designs;
mod mechanisms;

use fo_mech::{bench, mesh_mass_props, PartShape, Rotation, Surface, Vector, World};
use serde::Deserialize;
use serde_json::Value;
use std::path::PathBuf;
use std::time::Instant;

#[derive(Deserialize)]
struct Scenario {
    name: String,
    kind: String,
    reference: String,
    params: Value,
    tolerance: Value,
}

pub(crate) struct Outcome {
    pub(crate) pass: bool,
    pub(crate) detail: String,
}

pub(crate) fn num(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or_else(|| panic!("missing number `{k}`"))
}

fn steel() -> Surface {
    Surface::default()
}

fn wood() -> Surface {
    Surface { mu_static: 0.5, mu_dynamic: 0.38, restitution: 0.35, rolling: 0.0012 }
}

fn free_fall(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let y0 = num(p, "y0");
    let t = num(p, "t");
    let mut w = World::empty(h);
    let (id, _) = w.add_part(PartShape::Ball { r: 0.01 }, 7850.0, steel(), Vector::new(0.0, y0, 0.0), Rotation::IDENTITY);
    w.step((t / h).round() as u32);
    let y = w.body(id).unwrap().x.y;
    let exact = y0 - 0.5 * fo_mech::fo_core::G0 * t * t;
    let err = (y - exact).abs();
    Outcome { pass: err <= num(tol, "abs_m"), detail: format!("error {err:.2e} m") }
}

fn mass_props(p: &Value, tol: &Value) -> Outcome {
    let rho = num(p, "density");
    let seg = num(p, "segments") as usize;
    let rel = num(tol, "rel");
    let mut worst: f64 = 0.0;
    for s in p["shapes"].as_array().unwrap() {
        let shape = PartShape::from_code(num(s, "kind") as u32, num(s, "a"), num(s, "b"), num(s, "c")).expect("valid shape");
        let a = shape.mass_props(rho);
        let (v, t) = shape.mesh(seg);
        let b = mesh_mass_props(&v, &t, rho);
        worst = worst.max(((a.mass - b.mass) / a.mass).abs());
        for k in 0..3 {
            worst = worst.max(((a.inertia[k] - b.inertia[k]) / a.inertia[k]).abs());
        }
    }
    Outcome { pass: worst <= rel, detail: format!("worst relative difference {worst:.2e}") }
}

fn rest_on_bench(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let mut w = World::with_bench(h);
    let half = 0.02;
    let (id, _) = w.add_part(
        PartShape::Block { x: 0.06, y: 0.04, z: 0.03 },
        2700.0,
        steel(),
        Vector::new(0.2, bench::TOP_Y + half + num(p, "drop_m"), 0.1),
        Rotation::from_rotation_y(0.4),
    );
    w.step((num(p, "t") / h).round() as u32);
    let b = w.body(id).unwrap();
    let dh = (b.x.y - (bench::TOP_Y + half)).abs();
    let sp = b.v.length();
    Outcome {
        pass: dh <= num(tol, "height_m") && sp <= num(tol, "speed_m_s"),
        detail: format!("height error {:.3} mm, speed {:.1e} m/s, asleep {}", dh * 1e3, sp, b.asleep),
    }
}

fn friction_slide(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let v0 = num(p, "v0");
    let mut w = World::with_bench(h);
    let x0 = -0.5;
    let (id, _) = w.add_part(
        PartShape::Block { x: 0.05, y: 0.02, z: 0.05 },
        7850.0,
        steel(),
        Vector::new(x0, bench::TOP_Y + 0.01, 0.0),
        Rotation::IDENTITY,
    );
    w.set_state(id, Vector::new(x0, bench::TOP_Y + 0.01, 0.0), Rotation::IDENTITY, Vector::new(v0, 0.0, 0.0), Vector::ZERO);
    w.step((num(p, "t") / h).round() as u32);
    let d = w.body(id).unwrap().x.x - x0;
    let mu = (steel().mu_dynamic * wood().mu_dynamic).sqrt();
    let exact = v0 * v0 / (2.0 * mu * fo_mech::fo_core::G0);
    let rel = ((d - exact) / exact).abs();
    Outcome { pass: rel <= num(tol, "rel"), detail: format!("slid {:.1} mm, theory {:.1} mm ({:+.1} %)", d * 1e3, exact * 1e3, (d - exact) / exact * 100.0) }
}

fn free_spin(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let mut w = World::empty(h);
    w.ambient.gravity = [0.0; 3];
    let (id, _) = w.add_part(PartShape::Block { x: 0.10, y: 0.06, z: 0.02 }, 2700.0, steel(), Vector::ZERO, Rotation::IDENTITY);
    let om = num(p, "omega");
    // Spin about the intermediate axis (local y) with a tiny perturbation.
    w.set_state(id, Vector::ZERO, Rotation::IDENTITY, Vector::ZERO, Vector::new(1e-3, om, 1e-3));
    let l0 = w.body(id).unwrap().angular_momentum();
    let e0 = w.body(id).unwrap().kinetic_energy();
    let n = (num(p, "t") / h).round() as u32;
    let mut flips = 0;
    let mut last_sign = 1.0;
    for _ in 0..n / 10 {
        w.step(10);
        let b = w.body(id).unwrap();
        let axis = b.q * Vector::Y;
        let s = axis.dot(l0).signum();
        if s != last_sign {
            flips += 1;
            last_sign = s;
        }
    }
    let b = w.body(id).unwrap();
    let dl = (b.angular_momentum() - l0).length() / l0.length();
    let de = (b.kinetic_energy() - e0).abs() / e0;
    Outcome {
        pass: dl <= num(tol, "momentum_rel") && de <= num(tol, "energy_rel") && flips >= 1,
        detail: format!("|ΔL|/L {dl:.1e}, |ΔE|/E {de:.1e}, flips {flips}"),
    }
}

fn bounce(p: &Value, tol: &Value) -> Outcome {
    let h = num(p, "h");
    let drop = num(p, "drop_m");
    let r = 0.0125;
    let mut w = World::with_bench(h);
    let base = bench::TOP_Y + r;
    let surf = Surface { restitution: 0.30, ..steel() };
    let (id, _) = w.add_part(PartShape::Ball { r }, 7850.0, surf, Vector::new(0.3, base + drop, 0.2), Rotation::IDENTITY);
    let n = (num(p, "t") / h).round() as u32;
    let mut bounced = false;
    let mut apex: f64 = 0.0;
    for _ in 0..n {
        w.step(1);
        let b = w.body(id).unwrap();
        if !bounced && b.v.y > 0.0 && b.x.y < base + 0.01 {
            bounced = true;
        }
        if bounced {
            apex = apex.max(b.x.y - base);
            if b.v.y < 0.0 && apex > 0.0 {
                break;
            }
        }
    }
    let e = 0.30f64;
    let exact = e * e * drop;
    let rel = ((apex - exact) / exact).abs();
    Outcome { pass: rel <= num(tol, "rel"), detail: format!("rebound {:.1} mm, theory {:.1} mm ({:+.0} %)", apex * 1e3, exact * 1e3, (apex - exact) / exact * 100.0) }
}

fn canary() -> String {
    let mut w = World::with_bench(0.0005);
    for i in 0..12 {
        let x = -0.5 + 0.09 * i as f64;
        w.add_part(PartShape::Cylinder { r: 0.02, h: 0.03 }, 7850.0, steel(), Vector::new(x, 1.0 + 0.02 * i as f64, 0.0), Rotation::from_rotation_x(0.3));
    }
    let t = Instant::now();
    let n = 4000;
    w.step(n);
    let dt = t.elapsed().as_secs_f64();
    format!("12 parts on the bench: {:.0} substeps/s ({:.1}x real time at 2 kHz)", n as f64 / dt, n as f64 * 0.0005 / dt)
}

fn main() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../validation");
    let mut files: Vec<_> = std::fs::read_dir(root.join("scenarios"))
        .expect("validation/scenarios")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.to_string_lossy().ends_with(".scenario.json"))
        .collect();
    files.sort();
    let mut rows = Vec::new();
    let mut failed = 0;
    for f in &files {
        let s: Scenario = serde_json::from_str(&std::fs::read_to_string(f).unwrap()).expect("scenario json");
        let t = Instant::now();
        let o = match s.kind.as_str() {
            "free_fall" => free_fall(&s.params, &s.tolerance),
            "mass_props" => mass_props(&s.params, &s.tolerance),
            "rest_on_bench" => rest_on_bench(&s.params, &s.tolerance),
            "friction_slide" => friction_slide(&s.params, &s.tolerance),
            "free_spin" => free_spin(&s.params, &s.tolerance),
            "bounce" => bounce(&s.params, &s.tolerance),
            "pendulum" => mechanisms::pendulum(&s.params, &s.tolerance),
            "mesh_pendulum" => mechanisms::mesh_pendulum(&s.params, &s.tolerance),
            "slider_incline" => mechanisms::slider_incline(&s.params, &s.tolerance),
            "slider_crank" => mechanisms::slider_crank(&s.params, &s.tolerance),
            "motor_and_coast" => mechanisms::motor_and_coast(&s.params, &s.tolerance),
            "motored_adiabatic" => mechanisms::motored_adiabatic(&s.params, &s.tolerance),
            "otto_cycle" => mechanisms::otto_cycle(&s.params, &s.tolerance),
            "fired_engine" => mechanisms::fired_engine(&s.params, &s.tolerance),
            "player_built_single" => mechanisms::player_built_single(&s.params, &s.tolerance),
            "dyno_balance" => mechanisms::dyno_balance(&s.params, &s.tolerance),
            "compression_scaling" => mechanisms::compression_scaling(&s.params, &s.tolerance),
            "twin_firing" => designs::twin_firing(&s.params, &s.tolerance),
            "governor_droop" => designs::governor_droop(&s.params, &s.tolerance),
            "scaled_single" => designs::scaled_single(&s.params, &s.tolerance),
            k => Outcome { pass: false, detail: format!("unknown kind `{k}`") },
        };
        if !o.pass {
            failed += 1;
        }
        let mark = if o.pass { "PASS" } else { "FAIL" };
        println!("{mark}  {:<66} {}  [{:.0} ms]", s.name, o.detail, t.elapsed().as_secs_f64() * 1e3);
        rows.push(format!("| {mark} | {} | {} | {} |", s.name, s.reference, o.detail));
    }
    let perf = canary();
    println!("\nPerformance canary: {perf}");
    let report = format!(
        "# Physics validation report\n\n| Result | Scenario | Reference | Measured |\n|---|---|---|---|\n{}\n\n**Performance canary:** {perf}\n",
        rows.join("\n")
    );
    let _ = std::fs::write(root.join("report.md"), report);
    if failed > 0 {
        eprintln!("\n{failed} scenario(s) failed");
        std::process::exit(1);
    }
    println!("\nAll {} scenarios passed.", files.len());
}
