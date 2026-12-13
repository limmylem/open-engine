//! WebAssembly boundary of the kernel: a small C ABI the browser worker calls.
//!
//! No wasm-bindgen: plain `extern "C"` functions with numeric arguments, and
//! results read straight out of linear memory as Float64Array views.

use fo_mech::{bench, Grab, PartShape, Rotation, Surface, Vector, World};

struct State {
    world: World,
    snap: Vec<f64>,
    scratch: [f64; 16],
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
    1
}

#[no_mangle]
pub extern "C" fn fo_init(h: f64) {
    let s = State { world: World::with_bench(h), snap: Vec::with_capacity(1024), scratch: [0.0; 16] };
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

/// Mass properties from geometry: [volume m³, mass kg, Ixx, Iyy, Izz kg·m²]. Null if the shape is invalid.
#[no_mangle]
pub extern "C" fn fo_mass(kind: u32, a: f64, b: f64, c: f64, density: f64) -> *const f64 {
    let s = st();
    match PartShape::from_code(kind, a, b, c) {
        Some(shape) => {
            let m = shape.mass_props(density);
            s.scratch[..5].copy_from_slice(&[m.volume, m.mass, m.inertia[0], m.inertia[1], m.inertia[2]]);
            s.scratch.as_ptr()
        }
        None => std::ptr::null(),
    }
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
    st().world.remove(id) as u32
}

#[no_mangle]
pub extern "C" fn fo_clear() {
    st().world.clear_parts();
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
