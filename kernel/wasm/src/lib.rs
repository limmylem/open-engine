//! WebAssembly boundary of the kernel: a small C ABI the browser worker calls.
//!
//! No wasm-bindgen: plain `extern "C"` functions with numeric arguments, and
//! results read straight out of linear memory as Float64Array views.

use fo_mech::assembly::{p0, Assembly, Part, Slot, CODES, ERR_NO_SUCH_PART, TANK_KG};
use fo_mech::{bench, dyno_point, make_cylinder, train, Breathing, Cylinder, Design, Engine, Grab, JointKind, Layout, MeshInfo, Motor, PartShape, Rotation, Surface, Vector, World};
use fo_mech::fo_thermo::{Settings, ValveSpec};
use std::f64::consts::PI;

struct State {
    world: World,
    snap: Vec<f64>,
    scratch: [f64; 16],
    out: Vec<f64>,
    /// Input buffer the app fills before a call that takes a list (a mesh).
    inp: Vec<f64>,
    /// Joints the player made between parts (not the engine's own).
    user_joints: Vec<u32>,
    /// Cylinders the player made from their own parts: engine id, swept and clearance volume.
    user_cyls: Vec<(u32, f64, f64)>,
    asm: Option<Assembly>,
}

static mut STATE: Option<State> = None;
/// The message of the panic that stopped the kernel, kept for the app to show.
static mut PANIC: String = String::new();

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
    3
}

#[no_mangle]
pub extern "C" fn fo_init(h: f64) {
    std::panic::set_hook(Box::new(|info| {
        // SAFETY: single-threaded; the app reads it only after the trap.
        unsafe { *std::ptr::addr_of_mut!(PANIC) = info.to_string() }
    }));
    let s = State { world: World::with_bench(h), snap: Vec::with_capacity(1024), scratch: [0.0; 16], out: Vec::with_capacity(2048), inp: Vec::new(), user_joints: Vec::new(), user_cyls: Vec::new(), asm: None };
    unsafe {
        *std::ptr::addr_of_mut!(STATE) = Some(s);
    }
}

/// The last panic's message as UTF-8 bytes (length from `fo_panic_len`), or empty.
#[no_mangle]
pub extern "C" fn fo_panic() -> *const u8 {
    // SAFETY: single-threaded, see `fo_init`.
    unsafe { (&(*std::ptr::addr_of!(PANIC))).as_ptr() }
}

#[no_mangle]
pub extern "C" fn fo_panic_len() -> u32 {
    // SAFETY: single-threaded, see `fo_init`.
    unsafe { (&(*std::ptr::addr_of!(PANIC))).len() as u32 }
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
    s.user_joints.clear();
    s.user_cyls.clear();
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
    let s = st();
    s.world.step(n);
    if let Some(a) = s.asm.as_mut() {
        a.tick(&mut s.world);
    }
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

// ---------- parts from the Part Studio, and joints between parts ----------

/// Make room for `n` input values and return where the app writes them.
#[no_mangle]
pub extern "C" fn fo_in(n: u32) -> *mut f64 {
    let s = st();
    s.inp.clear();
    s.inp.resize(n as usize, 0.0);
    s.inp.as_mut_ptr()
}

/// The mesh in the input buffer: `nv` vertices (x, y, z) then `nt` triangles (three vertex indices).
type Mesh = (Vec<[f64; 3]>, Vec<[u32; 3]>);

fn input_mesh(nv: u32, nt: u32) -> Option<Mesh> {
    let inp = &st().inp;
    let (nv, nt) = (nv as usize, nt as usize);
    if inp.len() < 3 * (nv + nt) {
        return None;
    }
    let v = inp[..3 * nv].chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
    let t = inp[3 * nv..3 * (nv + nt)].chunks_exact(3).map(|c| [c[0] as u32, c[1] as u32, c[2] as u32]).collect();
    Some((v, t))
}

/// [volume m³, mass kg, centre of mass x, y, z (design frame), principal moments ×3 kg·m²,
///  principal frame quaternion x, y, z, w (body frame → design frame), Ixx, Iyy, Izz, Ixy, Iyz, Ixz]
fn mesh_out(i: &MeshInfo) -> *const f64 {
    let (m, q, t) = (i.moments, i.principal, i.mp.inertia);
    put(&[
        i.mp.volume, i.mp.mass, i.mp.com[0], i.mp.com[1], i.mp.com[2], m.x, m.y, m.z, q.x, q.y, q.z, q.w, t[0], t[1], t[2], t[3],
        t[4], t[5],
    ])
}

/// Mass properties of the mesh in the input buffer (see `mesh_out`); empty if it is not a closed solid.
#[no_mangle]
pub extern "C" fn fo_mesh_mass(nv: u32, nt: u32, density: f64) -> *const f64 {
    match input_mesh(nv, nt).and_then(|(v, t)| MeshInfo::of(&v, &t, density)) {
        Some(i) => mesh_out(&i),
        None => put(&[]),
    }
}

/// Add the mesh in the input buffer as a part. The pose (px, py, pz, q) is its design frame's,
/// or with `body_pose` set the body's own (centre of mass, principal axes: what snapshots
/// report, so a part can be put back exactly where a snapshot saw it).
/// Returns the body id (0 if refused); `fo_out` then holds its mass properties (see `mesh_out`).
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn fo_add_mesh(
    nv: u32, nt: u32, density: f64, mu_s: f64, mu_d: f64, restitution: f64, rolling: f64,
    px: f64, py: f64, pz: f64, qx: f64, qy: f64, qz: f64, qw: f64, body_pose: u32,
) -> u32 {
    let Some((v, t)) = input_mesh(nv, nt) else { return 0 };
    let surface = Surface { mu_static: mu_s, mu_dynamic: mu_d, restitution, rolling };
    let mut q = Rotation::from_xyzw(qx, qy, qz, qw).normalize();
    let mut x = Vector::new(px, py, pz);
    if body_pose != 0 {
        let Some(i) = MeshInfo::of(&v, &t, density) else {
            put(&[]);
            return 0;
        };
        q = (q * i.principal.conjugate()).normalize();
        x -= q * Vector::from(i.mp.com);
    }
    match st().world.add_mesh(&v, &t, density, surface, x, q) {
        Some((id, info)) => {
            mesh_out(&info);
            id
        }
        None => {
            put(&[]);
            0
        }
    }
}

/// The last list a call left (for calls that return an id and a list).
#[no_mangle]
pub extern "C" fn fo_out() -> *const f64 {
    st().out.as_ptr()
}

/// Bodies sharing a non-zero group never collide with each other (the parts of one assembly).
#[no_mangle]
pub extern "C" fn fo_set_group(id: u32, group: u32) {
    st().world.set_group(id, group);
}

/// Join parts `a` and `b` (0 = the bench) where they are now: 0 rigid, 1 revolute (hinge),
/// 2 slider; through world point p along world axis a. Returns the joint id, or 0.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn fo_joint_add(kind: u32, a: u32, b: u32, px: f64, py: f64, pz: f64, ax: f64, ay: f64, az: f64) -> u32 {
    let Some(k) = JointKind::from_code(kind) else { return 0 };
    let s = st();
    if [px, py, pz, ax, ay, az].iter().any(|v| !v.is_finite()) || (a != 0 && s.world.body(a).is_none()) || (b != 0 && s.world.body(b).is_none()) {
        return 0;
    }
    let id = s.world.add_joint(k, a, b, Vector::new(px, py, pz), Vector::new(ax, ay, az));
    if id != 0 {
        s.user_joints.push(id);
    }
    id
}

#[no_mangle]
pub extern "C" fn fo_joint_remove(id: u32) -> u32 {
    let s = st();
    if !s.user_joints.contains(&id) {
        return 0;
    }
    s.user_joints.retain(|&j| j != id);
    s.world.remove_joint(id) as u32
}

/// A joint's settings as they are: [friction (N·m or N), load-dependent friction (m or
/// ratio), damping, brake, travel low, travel high (NaN = no limit), motor speed, motor max,
/// one-way (0/1), then where it is fixed in each body as the kernel holds it: anchor a xyz,
/// axis a xyz, anchor b xyz, axis b xyz (each body's own frame; world for the workshop)].
/// Empty if the player has no such joint.
#[no_mangle]
pub extern "C" fn fo_joint_info(id: u32) -> *const f64 {
    let s = st();
    let Some(j) = s.user_joints.contains(&id).then(|| s.world.joint(id)).flatten() else { return put(&[]) };
    let (lo, hi) = j.limits.map_or((f64::NAN, f64::NAN), |(a, b)| (if a.is_finite() { a } else { f64::NAN }, if b.is_finite() { b } else { f64::NAN }));
    let m = j.motor;
    put(&[
        j.friction,
        j.friction_load,
        j.damping,
        j.brake,
        lo,
        hi,
        m.map_or(0.0, |m| m.speed),
        m.map_or(0.0, |m| m.max),
        m.map_or(0.0, |m| m.one_way as u8 as f64),
        j.la.x,
        j.la.y,
        j.la.z,
        j.axa.x,
        j.axa.y,
        j.axa.z,
        j.lb.x,
        j.lb.y,
        j.lb.z,
        j.axb.x,
        j.axb.y,
        j.axb.z,
    ])
}

/// One dynamometer point on a revolute joint of the player's (see `fo_mech::dyno_point`):
/// hold `rpm` for `settle` s, then measure over `revs` turns. [rpm, torque N·m, power W,
/// fuel kg/s, air kg/s, indicated W, cycles, fired, seconds, friction W], or empty. The world runs for
/// the whole test before this returns.
#[no_mangle]
pub extern "C" fn fo_dyno_point(joint: u32, rpm: f64, settle: f64, revs: f64) -> *const f64 {
    let s = st();
    if !s.user_joints.contains(&joint) || !rpm.is_finite() || !settle.is_finite() || !revs.is_finite() {
        return put(&[]);
    }
    match dyno_point(&mut s.world, joint, rpm.clamp(-20000.0, 20000.0), settle.clamp(0.0, 5.0), revs.clamp(0.5, 200.0)) {
        Some(p) => put(&[p.rpm, p.torque, p.power, p.fuel, p.air, p.indicated, p.cycles as f64, p.fired as f64, p.time, p.friction]),
        None => put(&[]),
    }
}

/// Joint settings: 0 motor speed (rad/s or m/s), 1 motor's largest torque or force (0 = no
/// motor), 2 motor one-way (0/1), 3 friction (N·m or N), 4 damping, 5 brake, 6 slider travel
/// low and 7 high (m from where it was made; both NaN = no limits).
#[no_mangle]
pub extern "C" fn fo_joint_set(id: u32, key: u32, value: f64) {
    let s = st();
    if !s.user_joints.contains(&id) {
        return;
    }
    let Some(j) = s.world.joint_mut(id) else { return };
    let mut m = j.motor.unwrap_or(Motor { speed: 0.0, max: 0.0, one_way: false });
    match key {
        0..=2 if !value.is_finite() => return,
        0 => m.speed = value,
        1 => m.max = value.max(0.0),
        2 => m.one_way = value != 0.0,
        3 if value.is_finite() => j.friction = value.max(0.0),
        4 if value.is_finite() => j.damping = value.max(0.0),
        5 if value.is_finite() => j.brake = value.max(0.0),
        6 | 7 => {
            let (lo, hi) = j.limits.unwrap_or((f64::NEG_INFINITY, f64::INFINITY));
            let (lo, hi) = if key == 6 { (value, hi) } else { (lo, value) };
            j.limits = match (lo.is_finite(), hi.is_finite()) {
                (false, false) => None,
                _ => Some((if lo.is_finite() { lo } else { f64::NEG_INFINITY }, if hi.is_finite() { hi } else { f64::INFINITY })),
            };
        }
        _ => return,
    }
    if key <= 2 {
        j.motor = (m.max > 0.0).then_some(m);
    }
    s.world.wake_joint(id);
}

/// Values per joint in `fo_joints`.
pub const JOINT_STRIDE: usize = 10;

/// The player's joints: [count, then per joint: id, kind, a, b, value (rad or m), rate,
/// reaction force N, motor torque or force, friction torque or force, motor work J].
#[no_mangle]
pub extern "C" fn fo_joints() -> *const f64 {
    let s = st();
    let w = &s.world;
    s.user_joints.retain(|&id| w.joint(id).is_some());
    let mut v = vec![s.user_joints.len() as f64];
    for &id in &s.user_joints {
        let j = w.joint(id).unwrap();
        v.extend_from_slice(&[id as f64, j.kind.code() as f64, j.a as f64, j.b as f64, j.value, j.rate, j.force, j.drive, j.loss, j.drive_work]);
    }
    put(&v)
}

// ---------- the engine on the bench ----------

/// Where the engine stand's crank axis is unless the app says otherwise (the bench single's
/// feet on the bench; a new design moves it up or down to stand on its own feet).
fn stand() -> Vector {
    Vector::new(0.0, bench::TOP_Y + 0.105, -0.15)
}

fn asm() -> (&'static mut Assembly, &'static mut World) {
    let s = st();
    let a = s.asm.get_or_insert_with(|| Assembly::new(Design::stock(), stand()));
    (a, &mut s.world)
}

fn put(v: &[f64]) -> *const f64 {
    let s = st();
    s.out.clear();
    s.out.extend_from_slice(v);
    s.out.as_ptr()
}

/// Take every fitted part off the engine (their bodies leave the world).
fn strip(a: &mut Assembly, w: &mut World) {
    for p in a.parts().into_iter().rev() {
        if a.is_fitted(p) {
            let id = a.body[p.code()];
            let _ = a.remove(w, p);
            w.remove(id);
        }
    }
}

/// A part of this engine's kit, from its code (kind + 12 × cylinder).
fn part(a: &Assembly, code: u32) -> Option<Part> {
    Part::from_code(code).filter(|p| a.has(*p))
}

/// Set up the engine stand with its crank axis at (x, y, z), keeping the design.
#[no_mangle]
pub extern "C" fn fo_asm_new(x: f64, y: f64, z: f64) {
    let (a, w) = asm();
    strip(a, w);
    let design = a.design;
    st().asm = Some(Assembly::new(design, Vector::new(x, y, z)));
}

/// Design the engine the stand will take: layout (0 single, 1 inline twin 360°, 2 inline twin
/// 180°, 3 V-twin, 4 flat twin), the V's angle (°), bore, stroke and rod length (m),
/// compression ratio, valve events (° before/after the dead centres: intake opens, intake
/// closes, exhaust opens, exhaust closes) and flywheel diameter (m). Returns 0, or why it
/// can't be built: 1 bore, 2 stroke, 3 rod, 4 compression, 5 valve timing, 6 flywheel,
/// 7 V angle, 8 unknown layout. On success every fitted part comes off (their bodies leave the
/// world) and the stand takes the new kit; the controls are kept.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn fo_asm_design(
    layout: u32, vee: f64, bore: f64, stroke: f64, rod: f64, cr: f64, ivo: f64, ivc: f64, evo: f64, evc: f64, flywheel: f64,
) -> i32 {
    let Some(layout) = Layout::from_code(layout, vee) else { return 8 };
    let d = Design { layout, bore, stroke, rod, compression: cr, ivo, ivc, evo, evc, flywheel };
    if let Err(e) = d.check() {
        return e as i32;
    }
    let (a, w) = asm();
    strip(a, w);
    let mut b = Assembly::new(d, a.center);
    // The stand's height follows the engine: its feet on the bench.
    b.center.y = bench::TOP_Y - b.geo.base;
    b.settings = a.settings;
    b.settings.rev_limit = d.rev_limit() * PI / 30.0;
    b.governor = a.governor;
    b.fuel = a.fuel;
    st().asm = Some(b);
    0
}

/// Values in `fo_asm_info`'s header, per cylinder frame, and per part.
pub const INFO_HEADER: usize = 48;
pub const INFO_FRAME: usize = 6;
pub const INFO_PART: usize = 20;

/// The engine's design and geometry and its kit. Header (`INFO_HEADER` values):
/// [parts, cx, cy, cz, layout, V angle °, cylinders, bore, stroke, rod, rj, lp, ch, squish,
///  deck, head, base, fly_r, fly_h, fly_z, half_len, rp, rod_w, rs, compression ratio (built),
///  tank kg, displacement (all cylinders), k, kc, head_h, sweep, case x, case top, case z,
///  compression ratio (asked), ivo, ivc, evo, evc, flywheel Ø, rev limit rpm, web_t, pitch,
///  governed rpm low, high, 0, 0, 0];
/// then per cylinder (`INFO_FRAME`): [angle rad, z, pin rad, side, fires at °, 0];
/// then per part (`INFO_PART`): [code, kind, cylinder, shape code, a, b, c, mass kg, density,
/// moves, at x, y, z, q x, y, z, w, needs (bitmask of codes), 0, 0].
#[no_mangle]
pub extern "C" fn fo_asm_info() -> *const f64 {
    let (a, _) = asm();
    let g = a.geo;
    let sp = a.spec;
    let d = a.design;
    let area = 0.25 * PI * sp.bore * sp.bore;
    let vc = sp.chamber + area * sp.squish;
    let (layout, vee) = d.layout.code();
    let (cx, ctop, cz) = a.case_box();
    let parts = a.parts();
    let mut v = vec![
        parts.len() as f64, a.center.x, a.center.y, a.center.z, layout as f64, vee, a.cylinders() as f64,
        sp.bore, sp.stroke, sp.rod, sp.rj, sp.lp, sp.ch, sp.squish,
        g.deck, g.head, g.base, g.fly_r, g.fly_h, g.fly_z, g.half_len, g.cd.rp, g.rod_w, g.rd.rs,
        (d.swept() + vc) / vc, TANK_KG, d.displacement(), g.k, g.kc, g.head_h, g.sweep, cx, ctop, cz,
        d.compression, d.ivo, d.ivc, d.evo, d.evc, d.flywheel, d.rev_limit(), g.cd.web_t, d.pitch(),
        a.governed_speed(0.0) * 30.0 / PI, a.governed_speed(1.0) * 30.0 / PI, 0.0, 0.0, 0.0,
    ];
    debug_assert_eq!(v.len(), INFO_HEADER);
    for f in &a.frames {
        v.extend_from_slice(&[f.angle, f.z, f.pin, f.side, f.fire, 0.0]);
    }
    for p in parts {
        let i = a.info(p);
        let (k, p0, p1, p2) = i.shape.code_params();
        let needs = p.needs().iter().fold(0u32, |m, n| m | (1 << n.code()));
        v.extend_from_slice(&[
            p.code() as f64, p.kind as u32 as f64, p.cyl as f64, k as f64, p0, p1, p2, i.mass, a.density(p),
            p.kind.moves() as u32 as f64, i.at.x, i.at.y, i.at.z, i.rot.x, i.rot.y, i.rot.z, i.rot.w, needs as f64, 0.0, 0.0,
        ]);
    }
    put(&v)
}

/// The primitives a kit part is drawn from: as `fo_pieces`, for the part with this code.
#[no_mangle]
pub extern "C" fn fo_asm_pieces(code: u32) -> *const f64 {
    let (a, _) = asm();
    let Some(p) = part(a, code) else { return put(&[0.0]) };
    let shape = a.info(p).shape;
    let pcs = shape.pieces_flat();
    let com = shape.mass_props(1.0).com;
    let mut v = vec![pcs.len() as f64, com[0], com[1], com[2]];
    for pc in pcs {
        v.extend_from_slice(&pc);
    }
    put(&v)
}

/// Put a loose copy of a kit part in the world, with its real mass: the new body's id, or 0.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn fo_asm_spawn(
    code: u32, mu_s: f64, mu_d: f64, restitution: f64, rolling: f64,
    px: f64, py: f64, pz: f64, qx: f64, qy: f64, qz: f64, qw: f64,
) -> u32 {
    let (a, w) = asm();
    let Some(p) = part(a, code) else { return 0 };
    let shape = a.info(p).shape;
    let surface = Surface { mu_static: mu_s, mu_dynamic: mu_d, restitution, rolling };
    w.add_part(shape, a.density(p), surface, Vector::new(px, py, pz), Rotation::from_xyzw(qx, qy, qz, qw)).0
}

/// Mass properties of a kit part, as `fo_mass` gives them; empty if there is no such part.
#[no_mangle]
pub extern "C" fn fo_asm_mass(code: u32) -> *const f64 {
    let (a, _) = asm();
    let Some(p) = part(a, code) else { return put(&[]) };
    let m = a.info(p).shape.mass_props(a.density(p));
    put(&[m.volume, m.mass, m.inertia[0], m.inertia[1], m.inertia[2], m.com[0], m.com[1], m.com[2]])
}

/// Fit a part: the new body's id, or −1 already fitted, −2 a part it needs is missing,
/// −5 no such part in this kit.
#[no_mangle]
pub extern "C" fn fo_asm_install(code: u32) -> i32 {
    let (a, w) = asm();
    match part(a, code) {
        Some(p) => match a.install(w, p) {
            0 => a.body[p.code()] as i32,
            e => -e,
        },
        None => -ERR_NO_SUCH_PART,
    }
}

/// Take a part off: [code, x, y, z, qx, qy, qz, qw] (code 0 on success, 3 not fitted, 4 holds
/// other parts, 5 no such part).
#[no_mangle]
pub extern "C" fn fo_asm_remove(code: u32) -> *const f64 {
    let (a, w) = asm();
    let Some(p) = part(a, code) else { return put(&[ERR_NO_SUCH_PART as f64]) };
    match a.remove(w, p) {
        Ok(pl) => put(&[0.0, pl.x.x, pl.x.y, pl.x.z, pl.q.x, pl.q.y, pl.q.z, pl.q.w]),
        Err(e) => put(&[e as f64]),
    }
}

/// Where a part's body would sit if fitted now: [x, y, z, qx, qy, qz, qw].
#[no_mangle]
pub extern "C" fn fo_asm_socket(code: u32) -> *const f64 {
    let (a, w) = asm();
    let Some(p) = part(a, code) else { return put(&[0.0; 7]) };
    let pl = a.socket(w, p);
    put(&[pl.x.x, pl.x.y, pl.x.z, pl.q.x, pl.q.y, pl.q.z, pl.q.w])
}

/// Driver's controls. 0 throttle lever (0–1: the plate, or with the governor on, the speed it
/// holds), 1 mixture (air–fuel ratio), 2 spark advance (°), 3 ignition (0/1), 4 choke (0/1),
/// 5 starter (0/1), 6 brake load (N·m), 7 add fuel (kg), 8 rev limit (rpm, 0 = none),
/// 9 governor (0/1).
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
        5 => a.starter = value != 0.0 && a.is_fitted(p0(Slot::Starter)),
        6 => a.brake = value.clamp(0.0, 200.0),
        7 => {
            a.refuel(w, value);
            return;
        }
        8 => a.settings.rev_limit = value.max(0.0) * PI / 30.0,
        9 => a.governor = value != 0.0,
        _ => return,
    }
    a.refresh(w);
}

/// Values before the first cylinder's block in `fo_asm_state`, and per cylinder.
pub const STATE_HEADER: usize = 48;
pub const STATE_GAS: usize = 32;

/// Fitted parts and live engine readings. Header (`STATE_HEADER` values):
/// [cylinders, crank joint, fitted bitmask (by code), body id × 24 (by code), rpm, crank °,
///  throttle lever, afr, advance, ignition, choke, starter, brake, fuel kg, motor N·m,
///  loss N·m, governor (0/1), governed rpm, 0, 0, 0, 0, 0, 0, 0, 0, 0];
/// then per cylinder (`STATE_GAS`): [has gas, cycle °, p, T, manifold p, λ, wall skin K,
/// fuel kg/s, intake lift, exhaust lift, burned fraction, volume, cycles, last cycle's work,
/// duration, fuel trapped, air trapped, fired, misfired, peak p, peak at °, exhaust T,
/// heat loss, fuel burned, struck, ambient p, wall bulk K, vaporised, plate, 0, 0, 0].
/// See `app/src/engine/kit.ts` (decodeState).
#[no_mangle]
pub extern "C" fn fo_asm_state() -> *const f64 {
    let (a, w) = asm();
    let mut v = Vec::with_capacity(STATE_HEADER + 2 * STATE_GAS);
    let mask = (0..CODES as u32).fold(0u32, |m, c| if Part::from_code(c).is_some_and(|p| a.is_fitted(p)) { m | (1 << c) } else { m });
    v.extend_from_slice(&[a.cylinders() as f64, a.main as f64, mask as f64]);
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
        a.governor as u32 as f64,
        a.governed_speed(s.throttle) * 30.0 / PI,
    ]);
    v.resize(STATE_HEADER, 0.0);
    for k in 0..a.cylinders() {
        let start = v.len();
        match w.engine(a.engine[k]) {
            Some(e) => v.extend_from_slice(&gas_block(e, w)),
            None => v.push(0.0),
        }
        v.resize(start + STATE_GAS, 0.0);
    }
    put(&v)
}

/// One cylinder's gas, the per-cylinder block of `fo_asm_state` (and of `fo_cyls`).
fn gas_block(e: &Engine, w: &World) -> [f64; 29] {
    let g = &e.gas;
    let l = &g.last;
    [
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
        g.plate,
    ]
}

/// A cylinder's last full cycle: pressure (Pa) and volume (m³) by crank degree, 720 + 720
/// values; empty while it has no gas.
#[no_mangle]
pub extern "C" fn fo_asm_trace(cyl: u32) -> *const f64 {
    let (a, w) = asm();
    match a.engine.get(cyl as usize).and_then(|e| w.engine(*e)) {
        Some(e) => {
            let mut v = Vec::with_capacity(1440);
            v.extend_from_slice(&e.gas.last_p);
            v.extend_from_slice(&e.gas.last_v);
            put(&v)
        }
        None => put(&[]),
    }
}

// ---------- cylinders built from the player's own parts ----------

/// Values per cylinder in `fo_cyls`: [engine id, main joint, piston body, rpm, fuel kg,
/// swept m³, clearance m³, bore m, then the 32-value gas block of `fo_asm_state`].
pub const CYL_HEADER: usize = 8;

/// Find the crank train behind a piston body: [0 or a problem code (`TrainProblem`), slider,
/// wrist, pin and main joint ids, rod and crank bodies, bore axis xyz (toward the head),
/// crank centre xyz, crank axis xyz, throw, rod length, offset, stroke, distance below TDC,
/// crank angle past TDC (°)].
#[no_mangle]
pub extern "C" fn fo_cyl_probe(piston: u32) -> *const f64 {
    let w = &st().world;
    match train::find(w, piston) {
        Ok(t) => {
            let mut v = vec![0.0, t.slide as f64, t.wrist as f64, t.pin as f64, t.main as f64, t.rod as f64, t.crank as f64];
            v.extend_from_slice(&t.axis.to_array());
            v.extend_from_slice(&t.center.to_array());
            v.extend_from_slice(&t.crank_axis.to_array());
            v.extend_from_slice(&[t.throw, t.rod_len, t.offset, t.stroke, t.to_tdc, t.phase]);
            put(&v)
        }
        Err(e) => put(&[e as i32 as f64]),
    }
}

/// The bench single's valves, cam, carburettor and rev limit scaled to a bore and stroke:
/// [intake d, lift, opens °, closes °, exhaust d, lift, opens °, closes °, throttle bore, rev limit rpm].
#[no_mangle]
pub extern "C" fn fo_cyl_breathing(bore: f64, stroke: f64) -> *const f64 {
    let b = Breathing::stock(bore.clamp(0.01, 0.4), stroke.clamp(0.01, 0.4));
    put(&[
        b.intake.d, b.intake.lift, b.intake.open, b.intake.close, b.exhaust.d, b.exhaust.lift, b.exhaust.open, b.exhaust.close, b.throttle_d, b.rev_limit,
    ])
}

/// Make a cylinder from the input buffer (`fo_in`): [piston body, crown centre xyz (the
/// piston's own frame), head point xyz (world), chamber m³ (beyond bore area × crown-to-head),
/// bore, friction (0/1), intake d, lift, opens, closes, exhaust d, lift, opens, closes,
/// throttle bore, rev limit rpm, fuel kg, wall K] (see `fo_mech::Cylinder`). Returns the engine id, or minus a problem code
/// (`CylinderProblem::code`). On success `fo_out` holds [stroke, swept, clearance,
/// compression ratio, starting cycle °].
#[no_mangle]
pub extern "C" fn fo_cyl_add() -> i32 {
    let s = st();
    let v = std::mem::take(&mut s.inp);
    if v.len() < 22 || v.iter().any(|x| !x.is_finite()) {
        s.inp = v;
        return -21;
    }
    let valve = |o: usize| ValveSpec { d: v[o].max(0.0), lift: v[o + 1].max(0.0), open: v[o + 2], close: v[o + 3] };
    let c = Cylinder {
        piston: v[0] as u32,
        crown: Vector::new(v[1], v[2], v[3]),
        head: Vector::new(v[4], v[5], v[6]),
        chamber: v[7],
        bore: v[8],
        friction: v[9] != 0.0,
        breathing: Breathing { intake: valve(10), exhaust: valve(14), throttle_d: v[18].max(0.001), rev_limit: v[19].max(0.0) },
    };
    let settings = Settings { wall_t: v[21].clamp(200.0, 600.0), throttle: 0.3, ..Settings::default() };
    let r = make_cylinder(&mut s.world, &c, settings);
    s.inp = v;
    match r {
        Ok(m) => {
            if let Some(e) = s.world.engine_mut(m.engine) {
                e.gas.tank = s.inp[20].clamp(0.0, TANK_KG);
            }
            s.user_cyls.push((m.engine, m.swept, m.clearance));
            s.out.clear();
            s.out.extend_from_slice(&[m.train.stroke, m.swept, m.clearance, m.compression(), m.train.phase]);
            m.engine as i32
        }
        Err(e) => -e.code(),
    }
}

#[no_mangle]
pub extern "C" fn fo_cyl_remove(id: u32) -> u32 {
    let s = st();
    if !s.user_cyls.iter().any(|c| c.0 == id) {
        return 0;
    }
    s.user_cyls.retain(|c| c.0 != id);
    s.world.remove_engine(id) as u32
}

/// A player's cylinder's controls: 0 throttle (0–1), 1 air–fuel ratio, 2 spark advance °,
/// 3 ignition (0/1), 4 choke (0/1), 7 add fuel (kg), 8 rev limit rpm (0 = none),
/// 9 governed speed rpm (0 = no governor).
#[no_mangle]
pub extern "C" fn fo_cyl_set(id: u32, key: u32, value: f64) {
    let s = st();
    if !value.is_finite() || !s.user_cyls.iter().any(|c| c.0 == id) {
        return;
    }
    let Some(e) = s.world.engine_mut(id) else { return };
    let g = &mut e.gas.s;
    match key {
        0 => g.throttle = value.clamp(0.0, 1.0),
        1 => g.afr = value.clamp(6.0, 24.0),
        2 => g.advance = value.clamp(-10.0, 60.0),
        3 => g.ignition = value != 0.0,
        4 => g.choke = value != 0.0,
        7 => e.gas.tank = (e.gas.tank + value).clamp(0.0, TANK_KG),
        8 => g.rev_limit = value.max(0.0) * PI / 30.0,
        9 => g.governor = value.max(0.0) * PI / 30.0,
        _ => return,
    }
    let crank = e.crank_joint;
    s.world.wake_joint(crank);
}

/// Every cylinder the player made: [count, then per cylinder `CYL_HEADER` + 32 values].
#[no_mangle]
pub extern "C" fn fo_cyls() -> *const f64 {
    let s = st();
    let w = &s.world;
    s.user_cyls.retain(|c| w.engine(c.0).is_some());
    let mut v = vec![s.user_cyls.len() as f64];
    for &(id, swept, clearance) in &s.user_cyls {
        let e = w.engine(id).expect("kept above");
        let start = v.len();
        let rate = e.crank_rate(&w.joints);
        v.extend_from_slice(&[id as f64, e.crank_joint as f64, e.piston as f64, rate * 30.0 / PI, e.gas.tank, swept, clearance, e.gas.geo.bore]);
        v.extend_from_slice(&gas_block(e, w));
        v.resize(start + CYL_HEADER + STATE_GAS, 0.0);
    }
    put(&v)
}

/// A player's cylinder's last full cycle, as `fo_asm_trace`.
#[no_mangle]
pub extern "C" fn fo_cyl_trace(id: u32) -> *const f64 {
    let s = st();
    match s.user_cyls.iter().find(|c| c.0 == id).and_then(|c| s.world.engine(c.0)) {
        Some(e) => {
            let mut v = Vec::with_capacity(1440);
            v.extend_from_slice(&e.gas.last_p);
            v.extend_from_slice(&e.gas.last_v);
            put(&v)
        }
        None => put(&[]),
    }
}
