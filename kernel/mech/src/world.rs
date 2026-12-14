//! Rigid-body world: the workbench, parts on it, gravity, contact and friction.
//!
//! Contacts use substepped extended position-based dynamics (Müller et al. 2020,
//! "Detailed Rigid Body Simulation with Extended Position Based Dynamics"):
//! every substep predicts motion, resolves contact penetration and static
//! friction as position constraints, derives velocities, then applies dynamic
//! friction, restitution and rolling resistance as velocity updates.
//!
//! Deviations from the paper: a body in free flight predicts x + v·h + ½·a·h² and
//! recovers velocity with +½·a·h, which is exact under constant force; a body in
//! contact uses the paper's symplectic Euler so friction sees the full normal force.
//! Rotation carries world angular momentum L as its state: without torque L is
//! conserved exactly, and the orientation advances by the exact exponential map
//! at the midpoint orientation (a Lie-group midpoint rule), so free spins neither
//! gain nor drain energy. Bodies that no constraint touched this substep keep their
//! end-of-step velocities instead of recovering them from positions.

use crate::joint::{Frame, Joint, JointKind, WORLD};
use crate::mass::{mesh_mass_props, principal_axes, quat_from_matrix, MassProps, PartShape};
use fo_core::Ambient;
use parry3d_f64::math::{Pose, Rotation, Vector};
use parry3d_f64::query::{ContactManifold, DefaultQueryDispatcher, PersistentQueryDispatcher};
use parry3d_f64::shape::{HalfSpace, SharedShape};

/// Workbench geometry (metres). Must match the renderer's bench.
pub mod bench {
    pub const TOP_Y: f64 = 0.90;
    pub const LENGTH: f64 = 2.40;
    pub const DEPTH: f64 = 1.20;
    pub const THICK: f64 = 0.045;
    pub const LEG: f64 = 0.09;
    pub const LEG_INSET: f64 = 0.08;
    pub const SHELF_Y: f64 = 0.20;
    pub const SHELF_T: f64 = 0.025;
    pub const WALL_Z: f64 = -0.75;
}

/// Surface behaviour of a part's material against wood and other parts.
#[derive(Clone, Copy, Debug)]
pub struct Surface {
    pub mu_static: f64,
    pub mu_dynamic: f64,
    pub restitution: f64,
    /// Rolling/spin resistance arm length, m.
    pub rolling: f64,
}

impl Default for Surface {
    fn default() -> Self {
        Self { mu_static: 0.45, mu_dynamic: 0.35, restitution: 0.3, rolling: 0.0008 }
    }
}

pub struct Body {
    pub id: u32,
    /// The stock shape; `None` for the bench, fixtures and parts made from a mesh.
    pub shape: Option<PartShape>,
    pub collider: SharedShape,
    pub mass: f64,
    pub inv_mass: f64,
    /// Principal inertia in the local frame (the local axes are the principal axes).
    pub inertia: Vector,
    pub inv_inertia: Vector,
    pub x: Vector,
    pub q: Rotation,
    pub v: Vector,
    pub w: Vector,
    pub surface: Surface,
    pub asleep: bool,
    pub in_contact: bool,
    /// Bodies sharing a non-zero group never collide with each other (an engine's moving parts and its housing).
    pub group: u32,
    /// A static body the app bolted to the bench (crankcase, cylinder, head); removable.
    pub fixture: bool,
    /// External force applied at the centre of mass this substep (gas pressure on a piston).
    pub f_ext: Vector,
    /// Held by at least one joint.
    pub jointed: bool,
    sleep_timer: f64,
    pub(crate) x_prev: Vector,
    pub(crate) q_prev: Rotation,
    v_pre: Vector,
    w_pre: Vector,
    acc: Vector,
    v_end: Vector,
    w_end: Vector,
    corrected: bool,
    aabb_min: Vector,
    aabb_max: Vector,
}

impl Body {
    fn new_static(id: u32, collider: SharedShape, x: Vector, surface: Surface) -> Self {
        let mut b = Body {
            id,
            shape: None,
            collider,
            mass: 0.0,
            inv_mass: 0.0,
            inertia: Vector::ZERO,
            inv_inertia: Vector::ZERO,
            x,
            q: Rotation::IDENTITY,
            v: Vector::ZERO,
            w: Vector::ZERO,
            surface,
            asleep: false,
            in_contact: false,
            group: 0,
            fixture: false,
            f_ext: Vector::ZERO,
            jointed: false,
            sleep_timer: 0.0,
            x_prev: x,
            q_prev: Rotation::IDENTITY,
            v_pre: Vector::ZERO,
            w_pre: Vector::ZERO,
            acc: Vector::ZERO,
            v_end: Vector::ZERO,
            w_end: Vector::ZERO,
            corrected: false,
            aabb_min: Vector::ZERO,
            aabb_max: Vector::ZERO,
        };
        b.update_aabb(0.0);
        b
    }

    pub fn is_static(&self) -> bool {
        self.inv_mass == 0.0
    }

    /// Acts as immovable this substep (static, or asleep).
    pub(crate) fn frozen(&self) -> bool {
        self.inv_mass == 0.0 || self.asleep
    }

    pub fn pose(&self) -> Pose {
        Pose::from_parts(self.x, self.q)
    }

    fn update_aabb(&mut self, margin: f64) {
        let a = self.collider.compute_aabb(&self.pose());
        let m = Vector::splat(margin);
        self.aabb_min = a.mins - m;
        self.aabb_max = a.maxs + m;
    }

    pub(crate) fn inv_i_world(&self, a: Vector) -> Vector {
        if self.frozen() {
            return Vector::ZERO;
        }
        self.inv_i_at(self.q, a)
    }

    fn inv_i_at(&self, q: Rotation, a: Vector) -> Vector {
        q * (self.inv_inertia * (q.conjugate() * a))
    }

    pub(crate) fn gen_inv_mass(&self, r: Vector, n: Vector) -> f64 {
        if self.frozen() {
            return 0.0;
        }
        let rn = r.cross(n);
        self.inv_mass + rn.dot(self.inv_i_world(rn))
    }

    /// Positional correction P (kg·m) applied at offset r from the centre of mass.
    pub(crate) fn apply_correction(&mut self, r: Vector, p: Vector) {
        if self.frozen() {
            return;
        }
        self.corrected = true;
        self.x += p * self.inv_mass;
        let th = self.inv_i_world(r.cross(p));
        let dq = Rotation::from_xyzw(th.x, th.y, th.z, 0.0) * self.q;
        self.q = (self.q + dq * 0.5).normalize();
    }

    /// Pure rotational correction by angular "impulse" p (kg·m²·rad).
    pub(crate) fn apply_rotation(&mut self, p: Vector) {
        if self.frozen() {
            return;
        }
        self.corrected = true;
        let th = self.inv_i_world(p);
        let dq = Rotation::from_xyzw(th.x, th.y, th.z, 0.0) * self.q;
        self.q = (self.q + dq * 0.5).normalize();
    }

    pub(crate) fn apply_impulse(&mut self, r: Vector, j: Vector) {
        if self.frozen() {
            return;
        }
        self.v += j * self.inv_mass;
        self.w += self.inv_i_world(r.cross(j));
    }

    pub fn kinetic_energy(&self) -> f64 {
        if self.is_static() {
            return 0.0;
        }
        let wl = self.q.conjugate() * self.w;
        0.5 * self.mass * self.v.length_squared() + 0.5 * wl.dot(self.inertia * wl)
    }

    /// World-frame angular momentum about the centre of mass.
    pub fn angular_momentum(&self) -> Vector {
        let wl = self.q.conjugate() * self.w;
        self.q * (self.inertia * wl)
    }
}

struct Contact {
    a: usize,
    b: usize,
    la: Vector,
    lb: Vector,
    n: Vector,
    lambda: f64,
    mu_s: f64,
    mu_d: f64,
    e: f64,
    rolling: f64,
}

/// The "hand": a person's grip on a part, limited to what a person can do.
#[derive(Clone, Copy, Debug)]
pub struct Grab {
    pub body: u32,
    pub local: Vector,
    pub target: Vector,
}

/// Mass properties of a mesh part, and where its body frame sits in its design frame.
#[derive(Clone, Copy, Debug)]
pub struct MeshInfo {
    /// Volume, mass, centre of mass and inertia tensor about it, in the design frame.
    pub mp: MassProps,
    /// Principal moments of inertia, kg·m².
    pub moments: Vector,
    /// Rotation from the body frame (principal axes) to the design frame.
    pub principal: Rotation,
}

impl MeshInfo {
    /// `None` unless the mesh is a valid closed solid with positive volume.
    pub fn of(verts: &[[f64; 3]], tris: &[[u32; 3]], density: f64) -> Option<MeshInfo> {
        if verts.len() < 4 || tris.len() < 4 || !(density.is_finite() && density > 0.0) {
            return None;
        }
        if tris.iter().any(|t| t.iter().any(|&i| i as usize >= verts.len())) || verts.iter().flatten().any(|v| !v.is_finite()) {
            return None;
        }
        // Closed: every edge is walked once each way.
        let mut edges = std::collections::HashMap::new();
        for t in tris {
            for k in 0..3 {
                let (a, b) = (t[k], t[(k + 1) % 3]);
                *edges.entry((a.min(b), a.max(b))).or_insert(0i32) += if a < b { 1 } else { -1 };
            }
        }
        if edges.values().any(|&n| n != 0) {
            return None;
        }
        let mp = mesh_mass_props(verts, tris, density);
        if !(mp.volume.is_finite() && mp.volume > 1e-12) {
            return None;
        }
        let (m, axes) = principal_axes(mp.inertia);
        if m.iter().any(|&v| !(v.is_finite() && v > 0.0)) {
            return None;
        }
        let [qx, qy, qz, qw] = quat_from_matrix(axes);
        Some(MeshInfo { mp, moments: Vector::new(m[0], m[1], m[2]), principal: Rotation::from_xyzw(qx, qy, qz, qw) })
    }
}

/// Convex hull collider of a point cloud. Dense meshes are thinned first (one point kept per
/// cell of a grid 1/48 of the part's size), so contact stays quick; the hull then lies inside
/// the true hull by at most a cell's diagonal.
fn hull(pts: &[Vector]) -> Option<SharedShape> {
    const KEEP_ALL: usize = 384;
    let pts: Vec<Vector> = if pts.len() <= KEEP_ALL {
        pts.to_vec()
    } else {
        let (mut lo, mut hi) = (pts[0], pts[0]);
        for p in pts {
            lo = lo.min(*p);
            hi = hi.max(*p);
        }
        let cell = ((hi - lo).max_element() / 48.0).max(1e-9);
        let mut seen = std::collections::HashSet::new();
        pts.iter()
            .filter(|p| {
                let k = ((**p - lo) / cell).floor();
                seen.insert((k.x as i64, k.y as i64, k.z as i64))
            })
            .copied()
            .collect()
    };
    SharedShape::convex_hull(&pts).or_else(|| {
        // Flat or degenerate: fall back to the bounding box (at least 1 mm thick).
        let (mut lo, mut hi) = (pts[0], pts[0]);
        for p in &pts {
            lo = lo.min(*p);
            hi = hi.max(*p);
        }
        let half = ((hi - lo) * 0.5).max(Vector::splat(0.0005));
        let mid = (lo + hi) * 0.5;
        Some(SharedShape::compound(vec![(Pose::from_parts(mid, Rotation::IDENTITY), SharedShape::cuboid(half.x, half.y, half.z))]))
    })
}

pub const HAND_MAX_FORCE: f64 = 120.0;
const HAND_FREQ_HZ: f64 = 5.0;

pub struct World {
    pub ambient: Ambient,
    pub bodies: Vec<Body>,
    pub joints: Vec<Joint>,
    pub engines: Vec<crate::engine::Engine>,
    pub h: f64,
    /// Inner substeps per step of `h` (raised while an engine runs: a crank at
    /// 4,000 rpm turns 12° in 0.5 ms, too far for one constraint solve).
    pub micro: u32,
    /// Position passes over the joints per substep (closed loops like a crank train converge faster).
    pub joint_iters: u32,
    pub steps: u64,
    pub grab: Option<Grab>,
    next_id: u32,
    next_joint: u32,
    next_engine: u32,
    contacts: Vec<Contact>,
    manifold: ContactManifold<(), ()>,
    no_collide: Vec<(u32, u32)>,
    dirty: bool,
}

impl World {
    /// Empty world (no bench) with substep `h` seconds. Used by validation scenarios.
    pub fn empty(h: f64) -> Self {
        World {
            ambient: Ambient::default(),
            bodies: Vec::new(),
            joints: Vec::new(),
            engines: Vec::new(),
            h,
            micro: 1,
            joint_iters: 4,
            steps: 0,
            grab: None,
            next_id: 1,
            next_joint: 1,
            next_engine: 1,
            contacts: Vec::new(),
            manifold: ContactManifold::new(),
            no_collide: Vec::new(),
            dirty: true,
        }
    }

    /// The workshop: floor, back wall, and the workbench (top, four legs, lower shelf).
    pub fn with_bench(h: f64) -> Self {
        use bench::*;
        let mut w = World::empty(h);
        let wood = Surface { mu_static: 0.5, mu_dynamic: 0.38, restitution: 0.35, rolling: 0.0012 };
        let concrete = Surface { mu_static: 0.6, mu_dynamic: 0.5, restitution: 0.2, rolling: 0.001 };
        w.add_static(SharedShape::new(HalfSpace::new(Vector::Y)), Vector::ZERO, concrete);
        w.add_static(SharedShape::new(HalfSpace::new(Vector::Z)), Vector::new(0.0, 0.0, WALL_Z), concrete);
        w.add_static(
            SharedShape::cuboid(0.5 * LENGTH, 0.5 * THICK, 0.5 * DEPTH),
            Vector::new(0.0, TOP_Y - 0.5 * THICK, 0.0),
            wood,
        );
        let leg_h = TOP_Y - THICK;
        for sx in [-1.0, 1.0] {
            for sz in [-1.0, 1.0] {
                let x = sx * (0.5 * LENGTH - LEG_INSET - 0.5 * LEG);
                let z = sz * (0.5 * DEPTH - LEG_INSET - 0.5 * LEG);
                w.add_static(SharedShape::cuboid(0.5 * LEG, 0.5 * leg_h, 0.5 * LEG), Vector::new(x, 0.5 * leg_h, z), wood);
            }
        }
        let shelf_l = LENGTH - 2.0 * LEG_INSET;
        let shelf_d = DEPTH - 2.0 * LEG_INSET;
        w.add_static(
            SharedShape::cuboid(0.5 * shelf_l, 0.5 * SHELF_T, 0.5 * shelf_d),
            Vector::new(0.0, SHELF_Y - 0.5 * SHELF_T, 0.0),
            wood,
        );
        w
    }

    fn add_static(&mut self, collider: SharedShape, x: Vector, s: Surface) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        self.bodies.push(Body::new_static(id, collider, x, s));
        self.dirty = true;
        id
    }

    /// Bolt a static fixture to the bench (a crankcase, a cylinder barrel, a head).
    pub fn add_fixture(&mut self, shape: PartShape, x: Vector, q: Rotation, surface: Surface, group: u32) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        let mut b = Body::new_static(id, shape.collider(), x, surface);
        b.q = q.normalize();
        b.q_prev = b.q;
        b.fixture = true;
        b.group = group;
        b.update_aabb(0.0);
        self.bodies.push(b);
        self.dirty = true;
        id
    }

    pub fn set_group(&mut self, id: u32, group: u32) {
        if let Some(b) = self.body_mut(id) {
            b.group = group;
            b.asleep = false;
            b.sleep_timer = 0.0;
        }
    }

    fn frame_of(&self, id: u32) -> Option<Frame> {
        if id == 0 {
            return Some(Frame::WORLD);
        }
        self.body(id).map(|b| Frame { x: b.x, q: b.q })
    }

    /// Join bodies `a` and `b` (0 = the workshop) at world point `p` with world axis `axis`,
    /// as they are posed now. Returns the joint id, or 0 if either body is missing.
    pub fn add_joint(&mut self, kind: JointKind, a: u32, b: u32, p: Vector, axis: Vector) -> u32 {
        if a == b || !axis.is_finite() || axis.length() < 1e-9 || !p.is_finite() {
            return 0;
        }
        let (Some(fa), Some(fb)) = (self.frame_of(a), self.frame_of(b)) else { return 0 };
        let id = self.next_joint;
        self.next_joint += 1;
        self.joints.push(Joint::new(id, kind, a, b, fa, fb, p, axis));
        self.dirty = true;
        for i in [a, b] {
            if let Some(x) = self.body_mut(i) {
                x.asleep = false;
                x.sleep_timer = 0.0;
            }
        }
        id
    }

    pub fn joint(&self, id: u32) -> Option<&Joint> {
        self.joints.iter().find(|j| j.id == id)
    }

    pub fn joint_mut(&mut self, id: u32) -> Option<&mut Joint> {
        self.joints.iter_mut().find(|j| j.id == id)
    }

    pub fn remove_joint(&mut self, id: u32) -> bool {
        let n = self.joints.len();
        self.joints.retain(|j| j.id != id);
        self.engines.retain(|e| e.crank_joint != id && e.slider_joint != id);
        if self.engines.is_empty() {
            self.micro = 1;
        }
        self.dirty = true;
        self.wake_all();
        n != self.joints.len()
    }

    /// Wake the bodies on a joint (after a motor or brake change).
    pub fn wake_joint(&mut self, id: u32) {
        let Some((a, b)) = self.joint(id).map(|j| (j.a, j.b)) else { return };
        for i in [a, b] {
            if let Some(x) = self.body_mut(i) {
                x.asleep = false;
                x.sleep_timer = 0.0;
            }
        }
    }

    /// Build a cylinder on an assembled crank train. Returns the engine id, or 0.
    pub fn add_engine(&mut self, spec: &crate::engine::EngineSpec) -> u32 {
        self.dirty = true;
        self.resolve();
        let id = self.next_engine;
        match crate::engine::Engine::new(id, spec, &self.bodies, &self.joints, &self.ambient) {
            Some(e) => {
                self.next_engine += 1;
                self.engines.push(e);
                self.micro = 5;
                id
            }
            None => 0,
        }
    }

    pub fn remove_engine(&mut self, id: u32) -> bool {
        let n = self.engines.len();
        self.engines.retain(|e| e.id != id);
        if self.engines.is_empty() {
            self.micro = 1;
        }
        n != self.engines.len()
    }

    pub fn engine(&self, id: u32) -> Option<&crate::engine::Engine> {
        self.engines.iter().find(|e| e.id == id)
    }

    pub fn engine_mut(&mut self, id: u32) -> Option<&mut crate::engine::Engine> {
        self.engines.iter_mut().find(|e| e.id == id)
    }

    /// Rebuild body indices on joints and engines, and the no-collision pairs.
    fn resolve(&mut self) {
        if !self.dirty {
            return;
        }
        let index = |bodies: &[Body], id: u32| if id == 0 { WORLD } else { bodies.iter().position(|b| b.id == id).unwrap_or(WORLD) };
        for j in &mut self.joints {
            j.ia = index(&self.bodies, j.a);
            j.ib = index(&self.bodies, j.b);
        }
        for e in &mut self.engines {
            e.ip = index(&self.bodies, e.piston);
        }
        self.no_collide = self.joints.iter().map(|j| (j.a.min(j.b), j.a.max(j.b))).collect();
        for b in &mut self.bodies {
            b.jointed = false;
        }
        for j in &self.joints {
            for i in [j.ia, j.ib] {
                if i != WORLD {
                    self.bodies[i].jointed = true;
                }
            }
        }
        self.dirty = false;
    }

    pub fn time(&self) -> f64 {
        self.steps as f64 * self.h
    }

    /// Add a part. Mass properties come from the shape's geometry × density.
    pub fn add_part(&mut self, shape: PartShape, density: f64, surface: Surface, x: Vector, q: Rotation) -> (u32, MassProps) {
        let mp = shape.mass_props(density);
        let id = self.next_id;
        self.next_id += 1;
        let inertia = Vector::new(mp.inertia[0], mp.inertia[1], mp.inertia[2]);
        let mut b = Body::new_static(id, shape.collider(), x, surface);
        b.shape = Some(shape);
        b.mass = mp.mass;
        b.inv_mass = 1.0 / mp.mass;
        b.inertia = inertia;
        b.inv_inertia = Vector::new(1.0 / inertia.x, 1.0 / inertia.y, 1.0 / inertia.z);
        b.q = q.normalize();
        b.q_prev = b.q;
        b.update_aabb(0.0);
        self.bodies.push(b);
        self.dirty = true;
        (id, mp)
    }

    /// Add a part whose shape is a closed, outward-wound triangle mesh in its own design frame
    /// (a part from the Part Studio), with its design frame posed at `x`, `q`.
    ///
    /// Mass, centre of mass and the full inertia tensor come from exact polyhedral integration;
    /// the body's local frame sits at the centre of mass along the principal axes, so the
    /// solver's diagonal inertia is exact for any shape. It collides as its convex hull.
    /// Returns `None` for a mesh that does not enclose a volume.
    pub fn add_mesh(
        &mut self,
        verts: &[[f64; 3]],
        tris: &[[u32; 3]],
        density: f64,
        surface: Surface,
        x: Vector,
        q: Rotation,
    ) -> Option<(u32, MeshInfo)> {
        let info = MeshInfo::of(verts, tris, density)?;
        let c = Vector::from(info.mp.com);
        let inv = info.principal.conjugate();
        let local: Vec<Vector> = verts.iter().map(|p| inv * (Vector::new(p[0], p[1], p[2]) - c)).collect();
        let collider = hull(&local)?;
        let id = self.next_id;
        self.next_id += 1;
        let q = q.normalize();
        let mut b = Body::new_static(id, collider, x + q * c, surface);
        b.mass = info.mp.mass;
        b.inv_mass = 1.0 / info.mp.mass;
        b.inertia = info.moments;
        b.inv_inertia = Vector::new(1.0 / info.moments.x, 1.0 / info.moments.y, 1.0 / info.moments.z);
        b.q = (q * info.principal).normalize();
        b.q_prev = b.q;
        b.x_prev = b.x;
        b.update_aabb(0.0);
        self.bodies.push(b);
        self.dirty = true;
        Some((id, info))
    }

    pub fn index_of(&self, id: u32) -> Option<usize> {
        self.bodies.iter().position(|b| b.id == id)
    }

    pub fn body(&self, id: u32) -> Option<&Body> {
        self.bodies.iter().find(|b| b.id == id)
    }

    pub fn body_mut(&mut self, id: u32) -> Option<&mut Body> {
        self.bodies.iter_mut().find(|b| b.id == id)
    }

    /// Remove a part or fixture, with every joint and engine that used it.
    pub fn remove(&mut self, id: u32) -> bool {
        let before = self.bodies.len();
        self.bodies.retain(|b| b.id != id || (b.is_static() && !b.fixture));
        if self.grab.map(|g| g.body == id).unwrap_or(false) {
            self.grab = None;
        }
        let gone: Vec<u32> = self.joints.iter().filter(|j| j.a == id || j.b == id).map(|j| j.id).collect();
        self.joints.retain(|j| j.a != id && j.b != id);
        self.engines.retain(|e| e.piston != id && !gone.contains(&e.crank_joint));
        if self.engines.is_empty() {
            self.micro = 1;
        }
        self.dirty = true;
        self.wake_all();
        before != self.bodies.len()
    }

    pub fn clear_parts(&mut self) {
        self.bodies.retain(|b| b.is_static() && !b.fixture);
        self.joints.clear();
        self.engines.clear();
        self.micro = 1;
        self.grab = None;
        self.dirty = true;
    }

    pub fn wake_all(&mut self) {
        for b in &mut self.bodies {
            if !b.is_static() {
                b.asleep = false;
                b.sleep_timer = 0.0;
            }
        }
    }

    pub fn set_state(&mut self, id: u32, x: Vector, q: Rotation, v: Vector, w: Vector) {
        if let Some(b) = self.body_mut(id) {
            if b.is_static() {
                return;
            }
            b.x = x;
            b.q = q.normalize();
            b.v = v;
            b.w = w;
            b.asleep = false;
            b.sleep_timer = 0.0;
        }
    }

    pub fn set_grab(&mut self, g: Option<Grab>) {
        if let Some(g) = g {
            if let Some(b) = self.body_mut(g.body) {
                b.asleep = false;
                b.sleep_timer = 0.0;
            }
        }
        self.grab = g;
    }

    /// Total mechanical energy of all parts (kinetic + gravitational, floor = 0).
    pub fn energy(&self) -> (f64, f64) {
        let gy = -self.ambient.gravity[1];
        self.bodies
            .iter()
            .filter(|b| !b.is_static())
            .fold((0.0, 0.0), |(k, p), b| (k + b.kinetic_energy(), p + b.mass * gy * b.x.y))
    }

    /// Advance `n` steps of `h` (each split into `micro` substeps).
    pub fn step(&mut self, n: u32) {
        self.resolve();
        let m = self.micro.max(1);
        let hh = self.h / m as f64;
        for _ in 0..n {
            for _ in 0..m {
                self.substep(hh);
            }
            self.steps += 1;
        }
    }

    fn hand_force(&self, b: &Body) -> Option<(Vector, Vector)> {
        let g = self.grab?;
        if g.body != b.id {
            return None;
        }
        let r = b.q * g.local;
        let p = b.x + r;
        let vp = b.v + b.w.cross(r);
        let wn = std::f64::consts::TAU * HAND_FREQ_HZ;
        let k = b.mass * wn * wn;
        let c = 2.0 * b.mass * wn;
        // Hold the part's weight as well, the way a hand does.
        let lift = -Vector::from_array(self.ambient.gravity) * b.mass;
        let mut f = (g.target - p) * k - vp * c + lift;
        let fl = f.length();
        if fl > HAND_MAX_FORCE {
            f *= HAND_MAX_FORCE / fl;
        }
        Some((f, r))
    }

    fn substep(&mut self, h: f64) {
        let gravity = Vector::from_array(self.ambient.gravity);

        // 0. A joint never holds a sleeping body against a moving one: wake it.
        for j in &self.joints {
            let sa = j.ia != WORLD && self.bodies[j.ia].asleep;
            let sb = j.ib != WORLD && self.bodies[j.ib].asleep;
            let ma = j.ia != WORLD && !self.bodies[j.ia].frozen();
            let mb = j.ib != WORLD && !self.bodies[j.ib].frozen();
            if (sa && mb) || (sb && ma) {
                for i in [j.ia, j.ib] {
                    if i != WORLD {
                        self.bodies[i].asleep = false;
                        self.bodies[i].sleep_timer = 0.0;
                    }
                }
            }
        }
        // Engines: gas force on each piston for this substep.
        for e in &mut self.engines {
            e.before_substep(&mut self.bodies, &mut self.joints, &self.ambient);
        }

        // 1. Predict.
        for i in 0..self.bodies.len() {
            let hand = self.hand_force(&self.bodies[i]);
            let b = &mut self.bodies[i];
            b.x_prev = b.x;
            b.q_prev = b.q;
            b.v_pre = b.v;
            b.w_pre = b.w;
            b.corrected = false;
            if b.frozen() {
                b.acc = Vector::ZERO;
                b.f_ext = Vector::ZERO;
                continue;
            }
            let mut acc = gravity + b.f_ext * b.inv_mass;
            b.f_ext = Vector::ZERO;
            let mut torque = Vector::ZERO;
            if let Some((f, r)) = hand {
                acc += f * b.inv_mass;
                // A hand also steadies the part against spinning.
                let wl = b.q.conjugate() * b.w;
                torque += r.cross(f) - b.q * (b.inertia * wl) * 6.0;
            }
            if b.in_contact || b.jointed {
                // Constrained: symplectic Euler, as in the XPBD paper, so the constraint
                // multipliers carry the full force (friction depends on it).
                b.v += acc * h;
                b.x += b.v * h;
                b.acc = Vector::ZERO;
            } else {
                // Free flight: exact for constant force (velocity is recovered with +½·a·h).
                b.x += b.v * h + acc * (0.5 * h * h);
                b.acc = acc;
            }
            b.v_end = b.v_pre + acc * h;
            // Angular momentum is the state: L ← L + τ·h, then the orientation advances
            // with ω evaluated at the midpoint orientation (fixed-point iterations).
            let l = b.q * (b.inertia * (b.q.conjugate() * b.w)) + torque * h;
            let q0 = b.q;
            let mut q1 = (exp_rotation(b.inv_i_at(q0, l) * h) * q0).normalize();
            for _ in 0..3 {
                let qm = q0.slerp(q1, 0.5);
                q1 = (exp_rotation(b.inv_i_at(qm, l) * h) * q0).normalize();
            }
            b.q = q1;
            b.w_end = b.inv_i_at(q1, l);
        }

        // 2. Collide at the predicted poses.
        self.detect();

        // 3. Position solve: joints first (several passes), then non-penetration and static friction.
        for j in &mut self.joints {
            j.begin_substep();
        }
        for _ in 0..self.joint_iters.max(1) {
            for j in &mut self.joints {
                j.solve_positions(&mut self.bodies);
            }
        }
        for ci in 0..self.contacts.len() {
            let (a, bi) = (self.contacts[ci].a, self.contacts[ci].b);
            let (ba, bb) = two_mut(&mut self.bodies, a, bi);
            let c = &mut self.contacts[ci];
            let ra = ba.q * c.la;
            let rb = bb.q * c.lb;
            let s = ((bb.x + rb) - (ba.x + ra)).dot(c.n);
            if s >= 0.0 {
                continue;
            }
            let wsum = ba.gen_inv_mass(ra, c.n) + bb.gen_inv_mass(rb, c.n);
            if wsum <= 0.0 {
                continue;
            }
            let dl = -s / wsum;
            c.lambda += dl;
            ba.apply_correction(ra, -c.n * dl);
            bb.apply_correction(rb, c.n * dl);

            let ra = ba.q * c.la;
            let rb = bb.q * c.lb;
            let dpa = (ba.x + ra) - (ba.x_prev + ba.q_prev * c.la);
            let dpb = (bb.x + rb) - (bb.x_prev + bb.q_prev * c.lb);
            let dp = dpa - dpb;
            let dpt = dp - c.n * dp.dot(c.n);
            let len = dpt.length();
            if len > 1e-12 {
                let t = dpt / len;
                let wt = ba.gen_inv_mass(ra, t) + bb.gen_inv_mass(rb, t);
                if wt > 0.0 {
                    let dlt = len / wt;
                    if dlt < c.mu_s * c.lambda {
                        ba.apply_correction(ra, -t * dlt);
                        bb.apply_correction(rb, t * dlt);
                    }
                }
            }
        }

        // 4. Velocities from positions.
        for b in &mut self.bodies {
            if b.frozen() {
                continue;
            }
            if b.corrected {
                b.v = (b.x - b.x_prev) / h + b.acc * (0.5 * h);
                b.w = log_rotation(b.q * b.q_prev.conjugate()) / h;
            } else {
                b.v = b.v_end;
                b.w = b.w_end;
            }
        }

        // 5. Velocity solve: dynamic friction, restitution, rolling resistance.
        let g_mag = gravity.length();
        for ci in 0..self.contacts.len() {
            let c = &self.contacts[ci];
            if c.lambda <= 0.0 {
                continue;
            }
            let (ba, bb) = two_mut(&mut self.bodies, c.a, c.b);
            let ra = ba.q * c.la;
            let rb = bb.q * c.lb;
            let n = c.n;
            let rel = |ba: &Body, bb: &Body| (bb.v + bb.w.cross(rb)) - (ba.v + ba.w.cross(ra));
            let u = rel(ba, bb);
            let un = u.dot(n);
            let ut = u - n * un;
            let utl = ut.length();
            if utl > 1e-12 {
                let t = ut / utl;
                let wt = ba.gen_inv_mass(ra, t) + bb.gen_inv_mass(rb, t);
                if wt > 0.0 {
                    let j = (c.mu_d * c.lambda / h).min(utl / wt);
                    ba.apply_impulse(ra, t * j);
                    bb.apply_impulse(rb, -t * j);
                }
            }
            let un_pre = ((bb.v_pre + bb.w_pre.cross(rb)) - (ba.v_pre + ba.w_pre.cross(ra))).dot(n);
            let un_now = rel(ba, bb).dot(n);
            let target = if un_pre < -2.0 * g_mag * h { (-c.e * un_pre).max(0.0) } else { 0.0 };
            let wn = ba.gen_inv_mass(ra, n) + bb.gen_inv_mass(rb, n);
            if wn > 0.0 {
                let j = (target - un_now) / wn;
                ba.apply_impulse(ra, -n * j);
                bb.apply_impulse(rb, n * j);
            }
            // Rolling and spin resistance: opposes relative rotation, bounded so it never reverses it.
            let wrel = bb.w - ba.w;
            let wl = wrel.length();
            if wl > 1e-9 {
                let axis = wrel / wl;
                let k = axis.dot(ba.inv_i_world(axis)) + axis.dot(bb.inv_i_world(axis));
                if k > 0.0 {
                    let ang = (c.rolling * c.lambda / h).min(wl / k);
                    if !ba.frozen() {
                        ba.w += ba.inv_i_world(axis * ang);
                    }
                    if !bb.frozen() {
                        bb.w -= bb.inv_i_world(axis * ang);
                    }
                }
            }
        }

        // Joints: motors, friction and brakes as accumulated impulses, each pass followed by
        // the joints' velocity projection (RATTLE), then the work done and the readouts.
        for j in &mut self.joints {
            j.begin_velocities(&mut self.bodies, h);
        }
        for _ in 0..self.joint_iters.max(1) {
            for j in &mut self.joints {
                j.solve_velocity_rows(&mut self.bodies, h);
            }
            for j in &mut self.joints {
                j.project_velocities(&mut self.bodies);
            }
        }
        for j in &mut self.joints {
            j.end_velocities(&mut self.bodies, h);
        }
        // Engines: the gas responds to how far each piston actually moved.
        for e in &mut self.engines {
            e.after_substep(&self.bodies, &self.joints, &self.ambient, h);
        }

        // 6. Sleep bookkeeping.
        let grabbed = self.grab.map(|g| g.body);
        for b in &mut self.bodies {
            if b.frozen() {
                continue;
            }
            if b.v.length() < 0.004 && b.w.length() < 0.04 && (b.in_contact || b.jointed) && grabbed != Some(b.id) {
                b.sleep_timer += h;
                if b.sleep_timer > 0.6 {
                    b.asleep = true;
                    b.v = Vector::ZERO;
                    b.w = Vector::ZERO;
                }
            } else {
                b.sleep_timer = 0.0;
            }
        }
    }

    fn detect(&mut self) {
        self.contacts.clear();
        let h = self.h / self.micro.max(1) as f64;
        for b in &mut self.bodies {
            b.in_contact = false;
            if !b.frozen() {
                let m = 0.001 + b.v.length() * h;
                b.update_aabb(m);
            } else if b.asleep {
                b.update_aabb(0.001);
            }
        }
        let n = self.bodies.len();
        let dispatcher = DefaultQueryDispatcher;
        let mut wake: Vec<usize> = Vec::new();
        for i in 0..n {
            for j in (i + 1)..n {
                let (bi, bj) = (&self.bodies[i], &self.bodies[j]);
                let awake_i = !bi.frozen();
                let awake_j = !bj.frozen();
                if !awake_i && !awake_j {
                    // Sleeping parts still count as "in contact" with what they rest on.
                    continue;
                }
                if bi.is_static() && bj.is_static() {
                    continue;
                }
                if bi.group != 0 && bi.group == bj.group {
                    continue;
                }
                let ov = bi.aabb_min.cmple(bj.aabb_max).all() && bj.aabb_min.cmple(bi.aabb_max).all();
                if !ov {
                    continue;
                }
                if !self.no_collide.is_empty() {
                    let key = (bi.id.min(bj.id), bi.id.max(bj.id));
                    if self.no_collide.contains(&key) {
                        continue;
                    }
                }
                let p1 = bi.pose();
                let p2 = bj.pose();
                let pos12 = p1.inv_mul(&p2);
                self.manifold.clear();
                if dispatcher
                    .contact_manifold_convex_convex(&pos12, bi.collider.as_ref(), bj.collider.as_ref(), None, None, 0.001, &mut self.manifold)
                    .is_err()
                {
                    continue;
                }
                let nrm = p1.rotation * self.manifold.local_n1;
                let s = combine(&bi.surface, &bj.surface);
                let mut any = false;
                for pt in self.manifold.points.iter() {
                    any = true;
                    self.contacts.push(Contact {
                        a: i,
                        b: j,
                        la: pt.local_p1,
                        lb: pt.local_p2,
                        n: nrm,
                        lambda: 0.0,
                        mu_s: s.mu_static,
                        mu_d: s.mu_dynamic,
                        e: s.restitution,
                        rolling: s.rolling,
                    });
                    if pt.dist < 0.0 {
                        if bi.asleep && awake_j {
                            wake.push(i);
                        }
                        if bj.asleep && awake_i {
                            wake.push(j);
                        }
                    }
                }
                if any {
                    self.bodies[i].in_contact = true;
                    self.bodies[j].in_contact = true;
                }
            }
        }
        for i in wake {
            self.bodies[i].asleep = false;
            self.bodies[i].sleep_timer = 0.0;
        }
    }
}

fn combine(a: &Surface, b: &Surface) -> Surface {
    Surface {
        mu_static: (a.mu_static * b.mu_static).sqrt(),
        mu_dynamic: (a.mu_dynamic * b.mu_dynamic).sqrt(),
        restitution: a.restitution.min(b.restitution),
        rolling: a.rolling.max(b.rolling),
    }
}

fn two_mut<T>(v: &mut [T], a: usize, b: usize) -> (&mut T, &mut T) {
    assert!(a != b);
    if a < b {
        let (l, r) = v.split_at_mut(b);
        (&mut l[a], &mut r[0])
    } else {
        let (l, r) = v.split_at_mut(a);
        (&mut r[0], &mut l[b])
    }
}

/// Rotation by the rotation vector `v` (axis × angle), exactly.
fn exp_rotation(v: Vector) -> Rotation {
    let a = v.length();
    if a < 1e-15 {
        return Rotation::IDENTITY;
    }
    Rotation::from_axis_angle(v / a, a)
}

/// Rotation vector (axis × angle) of a rotation, taking the short way round.
pub(crate) fn log_rotation(q: Rotation) -> Vector {
    let q = if q.w < 0.0 { -q } else { q };
    let s = Vector::new(q.x, q.y, q.z);
    let sl = s.length();
    if sl < 1e-15 {
        return s * 2.0;
    }
    s * (2.0 * sl.atan2(q.w) / sl)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn steel() -> Surface {
        Surface::default()
    }

    #[test]
    fn free_fall_is_exact() {
        let mut w = World::empty(1.0 / 2000.0);
        let (id, _) = w.add_part(PartShape::Ball { r: 0.01 }, 7850.0, steel(), Vector::new(0.0, 10.0, 0.0), Rotation::IDENTITY);
        w.step(2000);
        let y = w.body(id).unwrap().x.y;
        let exact = 10.0 - 0.5 * fo_core::G0 * 1.0;
        assert!((y - exact).abs() < 1e-9, "y={y} exact={exact}");
    }

    /// A block as a mesh, built tilted and off its design origin, must behave as the stock block.
    #[test]
    fn mesh_part_has_the_stock_parts_mass_and_inertia() {
        let shape = PartShape::Block { x: 0.08, y: 0.03, z: 0.05 };
        let (v, t) = shape.mesh(0);
        let tilt = Rotation::from_axis_angle(Vector::new(1.0, 2.0, 0.5).normalize(), 0.7);
        let off = Vector::new(0.02, -0.01, 0.03);
        let verts: Vec<[f64; 3]> = v.iter().map(|p| (tilt * Vector::new(p[0], p[1], p[2]) + off).to_array()).collect();
        let mut w = World::empty(1.0 / 2000.0);
        let at = Vector::new(0.3, 1.0, -0.2);
        let (id, info) = w.add_mesh(&verts, &t, 7850.0, steel(), at, Rotation::IDENTITY).unwrap();
        let exact = shape.mass_props(7850.0);
        assert!((info.mp.mass - exact.mass).abs() < 1e-12 * exact.mass);
        let mut got = [info.moments.x, info.moments.y, info.moments.z];
        let mut want = [exact.inertia[0], exact.inertia[1], exact.inertia[2]];
        got.sort_by(f64::total_cmp);
        want.sort_by(f64::total_cmp);
        for (g, e) in got.iter().zip(want) {
            assert!((g - e).abs() < 1e-9 * e, "moments {got:?} want {want:?}");
        }
        // The body frame sits at the centre of mass, its axes along the block's edges.
        let b = w.body(id).unwrap();
        assert!((b.x - (at + off)).length() < 1e-12, "x={:?}", b.x);
        for e in [Vector::X, Vector::Y, Vector::Z] {
            let axis = b.q * e;
            let best = [Vector::X, Vector::Y, Vector::Z].iter().map(|k| (tilt * *k).dot(axis).abs()).fold(0.0, f64::max);
            assert!((best - 1.0).abs() < 1e-9, "principal axis {axis:?} is not along an edge");
        }
    }

    /// An off-centre mesh part (its centre of mass far from its design origin) lands flat.
    #[test]
    fn off_centre_mesh_part_rests_on_bench() {
        let (v, t) = PartShape::Block { x: 0.06, y: 0.04, z: 0.03 }.mesh(0);
        let verts: Vec<[f64; 3]> = v.iter().map(|p| [p[0] + 0.25, p[1] + 0.02, p[2]]).collect();
        let mut w = World::with_bench(1.0 / 2000.0);
        let (id, _) = w.add_mesh(&verts, &t, 2700.0, steel(), Vector::new(-0.2, bench::TOP_Y + 0.01, 0.0), Rotation::IDENTITY).unwrap();
        w.step(4000);
        let b = w.body(id).unwrap();
        assert!((b.x.y - (bench::TOP_Y + 0.02)).abs() < 5e-4, "y={}", b.x.y);
        assert!((b.x.x - 0.05).abs() < 2e-3, "x={}", b.x.x);
        assert!(b.v.length() < 1e-3);
    }

    #[test]
    fn open_or_empty_meshes_are_refused() {
        let mut w = World::empty(1.0 / 2000.0);
        let (v, t) = PartShape::Block { x: 0.06, y: 0.04, z: 0.03 }.mesh(0);
        assert!(w.add_mesh(&v, &t[..6], 1000.0, steel(), Vector::ZERO, Rotation::IDENTITY).is_none());
        assert!(w.add_mesh(&v, &[[0, 1, 99]; 12], 1000.0, steel(), Vector::ZERO, Rotation::IDENTITY).is_none());
        let inside_out: Vec<[u32; 3]> = t.iter().map(|f| [f[0], f[2], f[1]]).collect();
        assert!(w.add_mesh(&v, &inside_out, 1000.0, steel(), Vector::ZERO, Rotation::IDENTITY).is_none());
        assert!(w.bodies.iter().all(|b| b.is_static()));
    }

    #[test]
    fn principal_axes_of_a_repeated_moment_tensor() {
        // A cylinder's tensor: two equal moments, so any axes across it are principal.
        let (m, v) = principal_axes([2.0, 1.0, 2.0, 0.0, 0.0, 0.0]);
        assert_eq!(m, [2.0, 1.0, 2.0]);
        assert_eq!(v, [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]);
        let (m, v) = principal_axes([3.0, 3.0, 1.0, -1.0, 0.0, 0.0]);
        let mut s = m;
        s.sort_by(f64::total_cmp);
        assert!((s[0] - 1.0).abs() < 1e-14 && (s[1] - 2.0).abs() < 1e-14 && (s[2] - 4.0).abs() < 1e-14, "{m:?}");
        let q = quat_from_matrix(v);
        let r = Rotation::from_xyzw(q[0], q[1], q[2], q[3]);
        for c in 0..3 {
            let col = Vector::new(v[0][c], v[1][c], v[2][c]);
            let e = [Vector::X, Vector::Y, Vector::Z][c];
            assert!((r * e - col).length() < 1e-12);
        }
    }

    #[test]
    fn block_comes_to_rest_on_bench() {
        let mut w = World::with_bench(1.0 / 2000.0);
        let (id, _) = w.add_part(
            PartShape::Block { x: 0.06, y: 0.04, z: 0.03 },
            2700.0,
            steel(),
            Vector::new(0.1, bench::TOP_Y + 0.05, 0.0),
            Rotation::IDENTITY,
        );
        w.step(4000);
        let b = w.body(id).unwrap();
        assert!((b.x.y - (bench::TOP_Y + 0.02)).abs() < 5e-4, "y={}", b.x.y);
        assert!(b.v.length() < 1e-3);
    }
}
