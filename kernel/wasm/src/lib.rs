//! WebAssembly boundary of the kernel: a small C ABI the browser worker calls.
//!
//! No wasm-bindgen: plain `extern "C"` functions with numeric arguments, and
//! results read straight out of linear memory as Float64Array views.

use fo_mech::assembly::{Assembly, Slot, ALL, SLOTS, TANK_KG};
use fo_mech::rig::RigSpec;
use fo_mech::{bench, Grab, PartShape, Rotation, Surface, Vector, World};
use std::f64::consts::PI;

struct State {
    world: World,
    snap: Vec<f64>,
    scratch: [f64; 16],
    out: Vec<f64>,
    asm: Option<Assembly>,
}

static mut STATE: Option<State> = None;

fn st() -> &'static mut State {
    // SAFETY: WebAssembly runs this module on a single thread; references never outlive a call.
    unsafe { (*std::ptr::addr_of_mut!(STATE)).as_mut().expect("fo_init not called") }
}

/// Values per body in the snapshot.
pub const SNAP_STRIDE: usize = 16;
/// Header values before the first body.
pub const SNAP_HEADER: usize = 4;

#[no_mangle]
pub extern "C" fn fo_version() -> u32 {
    2
}

#[no_mangle]
pub extern "C" fn fo_init(h: f64) {
    let s = State { world: World::with_bench(h), snap: Vec::with_capacity(1024), scratch: [0.0; 16], out: Vec::with_capacity(2048), asm: None };
    unsafe {
        *std::ptr::addr_of_mut!(STATE) = Some(s);
    }
}

/// Bench geometry as the kernel knows it, so the renderer draws exactly what collides.
#[no_mangle]
pub extern "C" fn fo_bench() -> *const f64 {
    let s = st();
    let v = [
        bench::TOP_Y, bench::LENGTH, bench::DEPTH, bench::THICK, bench::LEG,
        bench::LEG_INSET, bench::SHELF_Y, bench::SHELF_T, bench::WALL_Z,
    ];
    s.scratch[..v.len()].copy_from_slice(&v);
    s.scratch.as_ptr()
}

/// Mass properties from geometry: [volume m³, mass kg, Ixx, Iyy, Izz kg·m², centre of mass x, y, z]
/// (the centre in the shape's design frame; zero for stock shapes). Null if the shape is invalid.
#[no_mangle]
pub extern "C" fn fo_mass(kind: u32, a: f64, b: f64, c: f64, density: f64) -> *const f64 {
    let s = st();
    match PartShape::from_code(kind, a, b, c) {
        Some(shape) => {
            let m = shape.mass_props(density);
            s.scratch[..8].copy_from_slice(&[m.volume, m.mass, m.inertia[0], m.inertia[1], m.inertia[2], m.com[0], m.com[1], m.com[2]]);
            s.scratch.as_ptr()
        }
        None => std::ptr::null(),
    }
}

/// The primitives an engine part is drawn from: [count, com x, y, z] then per piece
/// [shape code, a, b, c, axis (0 = Y, 1 = Z), centre x, y, z] in the design frame.
#[no_mangle]
pub extern "C" fn fo_pieces(kind: u32, a: f64, b: f64, c: f64) -> *const f64 {
    let s = st();
    s.out.clear();
    if let Some(shape) = PartShape::from_code(kind, a, b, c) {
        let pcs = shape.pieces_flat();
        let com = shape.mass_props(1.0).com;
        s.out.extend_from_slice(&[pcs.len() as f64, com[0], com[1], com[2]]);
        for p in pcs {
            s.out.extend_from_slice(&p);
        }
    } else {
        s.out.push(0.0);
    }
    s.out.as_ptr()
}

#[no_mangle]
pub extern "C" fn fo_out_len() -> u32 {
    st().out.len() as u32
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn fo_add_part(
    kind: u32, a: f64, b: f64, c: f64, density: f64,
    mu_s: f64, mu_d: f64, restitution: f64, rolling: f64,
    px: f64, py: f64, pz: f64, qx: f64, qy: f64, qz: f64, qw: f64,
) -> u32 {
    let Some(shape) = PartShape::from_code(kind, a, b, c) else { return 0 };
    if !(density.is_finite() && density > 1.0) {
        return 0;
    }
    let surface = Surface { mu_static: mu_s, mu_dynamic: mu_d, restitution, rolling };
    let q = Rotation::from_xyzw(qx, qy, qz, qw);
    st().world.add_part(shape, density, surface, Vector::new(px, py, pz), q).0
}

#[no_mangle]
pub extern "C" fn fo_remove(id: u32) -> u32 {
    let s = st();
    let r = s.world.remove(id) as u32;
    if let Some(a) = s.asm.as_mut() {
        a.forget_missing(&mut s.world);
    }
    r
}

#[no_mangle]
pub extern "C" fn fo_clear() {
    let s = st();
    s.world.clear_parts();
    if let Some(a) = s.asm.as_mut() {
        a.reset();
    }
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn fo_set_state(
    id: u32, px: f64, py: f64, pz: f64, qx: f64, qy: f64, qz: f64, qw: f64,
    vx: f64, vy: f64, vz: f64, wx: f64, wy: f64, wz: f64,
) {
    st().world.set_state(
        id,
        Vector::new(px, py, pz),
        Rotation::from_xyzw(qx, qy, qz, qw),
        Vector::new(vx, vy, vz),
        Vector::new(wx, wy, wz),
    );
}

#[no_mangle]
pub extern "C" fn fo_step(n: u32) {
    st().world.step(n);
}

/// Grab part `id` at local point (lx, ly, lz) and pull it toward world target (tx, ty, tz).
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn fo_grab(id: u32, lx: f64, ly: f64, lz: f64, tx: f64, ty: f64, tz: f64) {
    st().world.set_grab(Some(Grab { body: id, local: Vector::new(lx, ly, lz), target: Vector::new(tx, ty, tz) }));
}

#[no_mangle]
pub extern "C" fn fo_grab_target(tx: f64, ty: f64, tz: f64) {
    let w = &mut st().world;
    if let Some(mut g) = w.grab {
        g.target = Vector::new(tx, ty, tz);
        w.grab = Some(g);
    }
}

#[no_mangle]
pub extern "C" fn fo_release() {
    st().world.set_grab(None);
}

#[no_mangle]
pub extern "C" fn fo_wake_all() {
    st().world.wake_all();
}

/// Snapshot: [part count, sim time, kinetic J, potential J] then per part
/// [id, x, y, z, qx, qy, qz, qw, vx, vy, vz, wx, wy, wz, flags, mass].
/// flags: 1 = asleep, 2 = touching something.
#[no_mangle]
pub extern "C" fn fo_snapshot() -> *const f64 {
    let s = st();
    let (ke, pe) = s.world.energy();
    s.snap.clear();
    s.snap.extend_from_slice(&[0.0, s.world.time(), ke, pe]);
    let mut n = 0.0;
    for b in s.world.bodies.iter().filter(|b| !b.is_static()) {
        n += 1.0;
        let flags = (b.asleep as u32) | ((b.in_contact as u32) << 1);
        s.snap.extend_from_slice(&[
            b.id as f64, b.x.x, b.x.y, b.x.z, b.q.x, b.q.y, b.q.z, b.q.w,
            b.v.x, b.v.y, b.v.z, b.w.x, b.w.y, b.w.z, flags as f64, b.mass,
        ]);
    }
    s.snap[0] = n;
    s.snap.as_ptr()
}

#[no_mangle]
pub extern "C" fn fo_snapshot_len() -> u32 {
    st().snap.len() as u32
}

// ---------- the engine on the bench ----------

fn asm() -> (&'static mut Assembly, &'static mut World) {
    let s = st();
    let a = s.asm.get_or_insert_with(|| Assembly::new(RigSpec::bench_single(Vector::ZERO), Vector::new(0.0, bench::TOP_Y + 0.105, -0.15)));
    (a, &mut s.world)
}

fn put(v: &[f64]) -> *const f64 {
    let s = st();
    s.out.clear();
    s.out.extend_from_slice(v);
    s.out.as_ptr()
}

/// Set up the engine stand with its crank axis at (x, y, z).
#[no_mangle]
pub extern "C" fn fo_asm_new(x: f64, y: f64, z: f64) {
    let s = st();
    if let Some(a) = s.asm.as_mut() {
        for slot in ALL.iter().rev() {
            let _ = a.remove(&mut s.world, *slot);
        }
    }
    s.asm = Some(Assembly::new(RigSpec::bench_single(Vector::ZERO), Vector::new(x, y, z)));
}

/// Engine geometry and the parts kit. Header (24 values):
/// [slots, cx, cy, cz, bore, stroke, rod, rj, lp, ch, squish, deck, head, base,
///  fly_r, fly_h, fly_z, half_len, rp, rod_w, rs, compression ratio, tank kg, displacement]
/// then per slot (16 values): [shape code, a, b, c, mass kg, density, moves, at x, y, z,
/// q x, y, z, w, needs bitmask, 0].
#[no_mangle]
pub extern "C" fn fo_asm_info() -> *const f64 {
    let (a, _) = asm();
    let g = a.geo;
    let sp = a.spec;
    let area = 0.25 * PI * sp.bore * sp.bore;
    let vd = area * sp.stroke;
    let vc = sp.chamber + area * sp.squish;
    let mut v = vec![
        SLOTS as f64, a.center.x, a.center.y, a.center.z, sp.bore, sp.stroke, sp.rod, sp.rj, sp.lp, sp.ch, sp.squish,
        g.deck, g.head, g.base, g.fly_r, g.fly_h, g.fly_z, g.cd.half_len, g.cd.rp, g.rod_w, g.rd.rs, (vd + vc) / vc, TANK_KG, vd,
    ];
    for slot in ALL {
        let i = a.info(slot);
        let (k, p0, p1, p2) = i.shape.code_params();
        let needs = slot.needs().iter().fold(0u32, |m, n| m | (1 << (*n as u32)));
        v.extend_from_slice(&[
            k as f64, p0, p1, p2, i.mass, a.density(slot), slot.moves() as u32 as f64, i.at.x, i.at.y, i.at.z,
            i.rot.x, i.rot.y, i.rot.z, i.rot.w, needs as f64, 0.0,
        ]);
    }
    put(&v)
}

/// Fit a part: the new body's id, or −1 already fitted, −2 a part it needs is missing.
#[no_mangle]
pub extern "C" fn fo_asm_install(slot: u32) -> i32 {
    let (a, w) = asm();
    match Slot::from_code(slot) {
        Some(s) => match a.install(w, s) {
            0 => a.body[s as usize] as i32,
            e => -e,
        },
        None => -9,
    }
}

/// Take a part off: [code, x, y, z, qx, qy, qz, qw] (code 0 on success, 3 not fitted, 4 holds other parts).
#[no_mangle]
pub extern "C" fn fo_asm_remove(slot: u32) -> *const f64 {
    let (a, w) = asm();
    let Some(s) = Slot::from_code(slot) else { return put(&[-1.0]) };
    match a.remove(w, s) {
        Ok(p) => put(&[0.0, p.x.x, p.x.y, p.x.z, p.q.x, p.q.y, p.q.z, p.q.w]),
        Err(e) => put(&[e as f64]),
    }
}

/// Where a part's body would sit if fitted now: [x, y, z, qx, qy, qz, qw].
#[no_mangle]
pub extern "C" fn fo_asm_socket(slot: u32) -> *const f64 {
    let (a, w) = asm();
    let Some(s) = Slot::from_code(slot) else { return put(&[0.0; 7]) };
    let p = a.socket(w, s);
    put(&[p.x.x, p.x.y, p.x.z, p.q.x, p.q.y, p.q.z, p.q.w])
}

/// Driver's controls. 0 throttle (0–1), 1 mixture (air–fuel ratio), 2 spark advance (°),
/// 3 ignition (0/1), 4 choke (0/1), 5 starter (0/1), 6 brake load (N·m), 7 add fuel (kg),
/// 8 rev limit (rpm, 0 = none).
#[no_mangle]
pub extern "C" fn fo_asm_set(key: u32, value: f64) {
    let (a, w) = asm();
    if !value.is_finite() {
        return;
    }
    match key {
        0 => a.settings.throttle = value.clamp(0.0, 1.0),
        1 => a.settings.afr = value.clamp(6.0, 24.0),
        2 => a.settings.advance = value.clamp(-10.0, 60.0),
        3 => a.settings.ignition = value != 0.0,
        4 => a.settings.choke = value != 0.0,
        5 => a.starter = value != 0.0 && a.is_fitted(Slot::Starter),
        6 => a.brake = value.clamp(0.0, 100.0),
        7 => {
            a.refuel(w, value);
            return;
        }
        8 => a.settings.rev_limit = value.max(0.0) * PI / 30.0,
        _ => return,
    }
    a.refresh(w);
}

/// Fitted parts and live engine readings. See `app/src/kernel/protocol.ts` (ENGINE_FIELDS)
/// for the layout: [engine id, crank joint, fitted bitmask, body id × 12, then readings].
#[no_mangle]
pub extern "C" fn fo_asm_state() -> *const f64 {
    let (a, w) = asm();
    let mut v = Vec::with_capacity(64);
    let mask = ALL.iter().fold(0u32, |m, s| if a.is_fitted(*s) { m | (1 << (*s as u32)) } else { m });
    v.extend_from_slice(&[a.engine as f64, a.main as f64, mask as f64]);
    v.extend(a.body.iter().map(|b| *b as f64));
    let crank = w.joint(a.main);
    let omega = crank.map_or(0.0, |j| j.rate);
    let alpha = a.crank_angle(w).to_degrees().rem_euclid(360.0);
    let fuel = a.fuel_left(w);
    let s = &a.settings;
    v.extend_from_slice(&[
        omega * 30.0 / PI,
        alpha,
        s.throttle,
        s.afr,
        s.advance,
        s.ignition as u32 as f64,
        s.choke as u32 as f64,
        a.starter as u32 as f64,
        a.brake,
        fuel,
        crank.map_or(0.0, |j| j.drive),
        crank.map_or(0.0, |j| j.loss),
    ]);
    match w.engine(a.engine) {
        Some(e) => {
            let g = &e.gas;
            let l = &g.last;
            v.extend_from_slice(&[
                1.0,
                e.cycle_angle(&w.joints),
                g.p(),
                g.t(),
                g.man_p(),
                g.lambda(),
                g.wall,
                g.fuel_rate,
                g.lift_in,
                g.lift_ex,
                g.xb,
                g.v,
                g.cycles as f64,
                l.work,
                l.duration,
                l.fuel_trapped,
                l.air_trapped,
                l.fired as u32 as f64,
                l.misfire as u32 as f64,
                l.peak_p,
                l.peak_deg,
                if l.ex_mass > 0.0 { l.ex_heat / l.ex_mass } else { 0.0 },
                l.heat_loss,
                l.fuel_burned,
                e.struck as u32 as f64,
                w.ambient.pressure_pa,
                g.wall_bulk,
                g.vaporised(),
            ]);
        }
        None => v.push(0.0),
    }
    put(&v)
}

/// The last full cycle's pressure (Pa) and volume (m³) by crank degree: 720 + 720 values.
#[no_mangle]
pub extern "C" fn fo_asm_trace() -> *const f64 {
    let (a, w) = asm();
    match w.engine(a.engine) {
        Some(e) => {
            let mut v = Vec::with_capacity(1440);
            v.extend_from_slice(&e.gas.last_p);
            v.extend_from_slice(&e.gas.last_v);
            put(&v)
        }
        None => put(&[]),
    }
}
