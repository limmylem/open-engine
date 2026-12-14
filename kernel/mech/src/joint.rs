//! Joints: weld, hinge and slider between two parts, or between a part and the
//! workshop (the bench and everything bolted to it).
//!
//! Each joint is a set of XPBD position constraints solved inside the substep
//! loop, as in Müller et al. 2020, §3.3:
//! - **weld** locks relative position and orientation;
//! - **hinge** locks position and keeps the two axes aligned, leaving rotation about the axis free;
//! - **slider** locks orientation and the two directions across the axis, leaving travel along it free.
//!
//! Corrections follow SHAKE (Ryckaert, Ciccotti & Berendsen 1977) rather than plain
//! position-based dynamics: the error is measured at the current poses, but each
//! correction acts through the lever arms the bodies had at the start of the
//! substep (the constraint gradient there). Plain PBD projects along the arms at
//! the end of the step, which damps motion to first order in the step size (a
//! pendulum loses about 1 % of its swing per period at 2 kHz); with SHAKE's
//! projection the scheme is symplectic and the swing is kept.
//!
//! On top of the constraints, velocity-level effects act about (or along) the free
//! axis: a motor that drives toward a target speed with a torque limit (optionally
//! one-way, like a starter's overrunning clutch), Coulomb friction that grows with
//! the bearing load, viscous drag, and a brake.

use crate::world::{log_rotation, Body};
use parry3d_f64::math::{Rotation, Vector};

/// Sentinel index for "the workshop": immovable, frame at the world origin.
pub const WORLD: usize = usize::MAX;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JointKind {
    Weld,
    Hinge,
    Slider,
}

impl JointKind {
    pub fn from_code(c: u32) -> Option<Self> {
        match c {
            0 => Some(JointKind::Weld),
            1 => Some(JointKind::Hinge),
            2 => Some(JointKind::Slider),
            _ => None,
        }
    }
    pub fn code(self) -> u32 {
        match self {
            JointKind::Weld => 0,
            JointKind::Hinge => 1,
            JointKind::Slider => 2,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Motor {
    /// Target speed: rad/s for a hinge, m/s for a slider.
    pub speed: f64,
    /// Largest torque (N·m) or force (N) the motor can give.
    pub max: f64,
    /// Drives forward only and freewheels when overtaken (a starter's overrunning clutch).
    pub one_way: bool,
}

#[derive(Clone, Debug)]
pub struct Joint {
    pub id: u32,
    pub kind: JointKind,
    /// Body ids; 0 means the workshop.
    pub a: u32,
    pub b: u32,
    /// Anchor in each body's local frame (world frame for the workshop).
    pub la: Vector,
    pub lb: Vector,
    /// Unit axis in each local frame.
    pub axa: Vector,
    pub axb: Vector,
    /// Unit reference directions across the axis; the hinge angle is zero where they line up.
    pub rfa: Vector,
    pub rfb: Vector,
    /// qa⁻¹·qb when the joint was made (weld and slider keep it).
    pub q_rel: Rotation,
    /// Slider travel limits (m), measured from where the joint was made.
    pub limits: Option<(f64, f64)>,
    pub motor: Option<Motor>,
    /// Constant friction torque (N·m) or force (N).
    pub friction: f64,
    /// Load-dependent friction: torque = coefficient × bearing load (a hinge's μ·r, in m);
    /// for a slider, force = coefficient × side load.
    pub friction_load: f64,
    /// Viscous drag: N·m·s/rad or N·s/m.
    pub damping: f64,
    /// Extra Coulomb torque or force set from outside (a dynamometer brake, ring friction).
    pub brake: f64,

    /// Hinge: unwrapped angle (rad). Slider: travel (m).
    pub value: f64,
    /// Rate of `value`.
    pub rate: f64,
    /// Reaction force carried by the joint, N (last substep).
    pub force: f64,
    /// Motor torque or force delivered (last substep).
    pub drive: f64,
    /// Friction and brake torque or force (last substep).
    pub loss: f64,
    /// Work done by the motor and against friction and brake, J (cumulative).
    pub drive_work: f64,
    pub loss_work: f64,

    raw_prev: f64,
    imp: Vector,
    /// Velocity phase: the free axis's rate at its start, the motor's and friction's
    /// accumulated impulses, and friction's bound this substep.
    u0: f64,
    jm: f64,
    jf: f64,
    tau: f64,
    pub(crate) ia: usize,
    pub(crate) ib: usize,
}

impl Joint {
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn new(id: u32, kind: JointKind, a: u32, b: u32, fa: Frame, fb: Frame, p: Vector, axis: Vector) -> Joint {
        let axis = axis.normalize();
        let rf = perpendicular(axis);
        let qai = fa.q.conjugate();
        let qbi = fb.q.conjugate();
        let mut j = Joint {
            id,
            kind,
            a,
            b,
            la: qai * (p - fa.x),
            lb: qbi * (p - fb.x),
            axa: qai * axis,
            axb: qbi * axis,
            rfa: qai * rf,
            rfb: qbi * rf,
            q_rel: (qai * fb.q).normalize(),
            limits: None,
            motor: None,
            friction: 0.0,
            friction_load: 0.0,
            damping: 0.0,
            brake: 0.0,
            value: 0.0,
            rate: 0.0,
            force: 0.0,
            drive: 0.0,
            loss: 0.0,
            drive_work: 0.0,
            loss_work: 0.0,
            raw_prev: 0.0,
            imp: Vector::ZERO,
            u0: 0.0,
            jm: 0.0,
            jf: 0.0,
            tau: 0.0,
            ia: WORLD,
            ib: WORLD,
        };
        j.raw_prev = j.raw_value(fa, fb);
        j
    }

    /// Single-turn hinge angle, or slider travel, at the given frames.
    fn raw_value(&self, fa: Frame, fb: Frame) -> f64 {
        let aw = fa.q * self.axa;
        match self.kind {
            JointKind::Hinge => {
                let ra = fa.q * self.rfa;
                let rb = fb.q * self.rfb;
                ra.cross(rb).dot(aw).atan2(ra.dot(rb))
            }
            JointKind::Slider => ((fb.x + fb.q * self.lb) - (fa.x + fa.q * self.la)).dot(aw),
            JointKind::Weld => 0.0,
        }
    }
}

/// A body's pose, or the workshop's.
#[derive(Clone, Copy)]
pub(crate) struct Frame {
    pub x: Vector,
    pub q: Rotation,
}

impl Frame {
    pub const WORLD: Frame = Frame { x: Vector::ZERO, q: Rotation::IDENTITY };
}

fn frame(b: &Option<&mut Body>) -> Frame {
    match b {
        Some(b) => Frame { x: b.x, q: b.q },
        None => Frame::WORLD,
    }
}

/// Pose at the start of the substep: where SHAKE takes its constraint gradients.
fn frame0(b: &Option<&mut Body>) -> Frame {
    match b {
        Some(b) => Frame { x: b.x_prev, q: b.q_prev },
        None => Frame::WORLD,
    }
}

/// Two distinct bodies by index; `WORLD` gives `None`.
fn pair(bodies: &mut [Body], ia: usize, ib: usize) -> (Option<&mut Body>, Option<&mut Body>) {
    match (ia == WORLD, ib == WORLD) {
        (true, true) => (None, None),
        (true, false) => (None, Some(&mut bodies[ib])),
        (false, true) => (Some(&mut bodies[ia]), None),
        (false, false) => {
            assert!(ia != ib, "a joint must join two different bodies");
            if ia < ib {
                let (l, r) = bodies.split_at_mut(ib);
                (Some(&mut l[ia]), Some(&mut r[0]))
            } else {
                let (l, r) = bodies.split_at_mut(ia);
                (Some(&mut r[0]), Some(&mut l[ib]))
            }
        }
    }
}

fn w_lin(b: &Option<&mut Body>, r: Vector, n: Vector) -> f64 {
    b.as_ref().map_or(0.0, |b| b.gen_inv_mass(r, n))
}

fn w_ang(b: &Option<&mut Body>, n: Vector) -> f64 {
    b.as_ref().map_or(0.0, |b| n.dot(b.inv_i_world(n)))
}

/// How the separation of the two attachment points responds to a correction `p`
/// (+p on a, −p on b): the effective inverse-mass matrix applied to p.
fn response(a: &Option<&mut Body>, b: &Option<&mut Body>, ra: Vector, rb: Vector, p: Vector) -> Vector {
    let one = |o: &Option<&mut Body>, r: Vector| match o {
        Some(x) if !x.frozen() => p * x.inv_mass + x.inv_i_world(r.cross(p)).cross(r),
        _ => Vector::ZERO,
    };
    one(a, ra) + one(b, rb)
}

/// Solve K·p = d for the correction p, where K is the effective inverse mass of a point
/// constraint, restricted to the directions in `basis` (all three for a point; the two
/// across the axis for a slider). Solving the whole block at once, instead of one
/// direction at a time as plain PBD does, converges even when a body's translation and
/// rotation respond very differently.
fn solve_block(a: &Option<&mut Body>, b: &Option<&mut Body>, ra: Vector, rb: Vector, d: Vector, basis: &[Vector]) -> Vector {
    solve_in(basis, d, |p| response(a, b, ra, rb, p))
}

/// The same for a rotation: the angular impulse that removes the relative spin `d` within
/// the directions in `basis`, through both bodies' inverse inertia.
fn solve_spin(a: &Option<&mut Body>, b: &Option<&mut Body>, d: Vector, basis: &[Vector]) -> Vector {
    let inv = |o: &Option<&mut Body>, l: Vector| o.as_ref().map_or(Vector::ZERO, |x| x.inv_i_world(l));
    solve_in(basis, d, |l| inv(a, l) + inv(b, l))
}

/// Solve K·x = d within the span of `basis` (up to three directions), K given as a map.
fn solve_in(basis: &[Vector], d: Vector, k_of: impl Fn(Vector) -> Vector) -> Vector {
    let n = basis.len();
    let mut k = [[0.0f64; 3]; 3];
    let mut rhs = [0.0f64; 3];
    for j in 0..n {
        let col = k_of(basis[j]);
        for i in 0..n {
            k[i][j] = basis[i].dot(col);
        }
        rhs[j] = basis[j].dot(d);
    }
    let x = match n {
        1 => {
            if k[0][0] <= 0.0 {
                return Vector::ZERO;
            }
            [rhs[0] / k[0][0], 0.0, 0.0]
        }
        2 => {
            let det = k[0][0] * k[1][1] - k[0][1] * k[1][0];
            if det.abs() < 1e-300 {
                return Vector::ZERO;
            }
            [(rhs[0] * k[1][1] - k[0][1] * rhs[1]) / det, (k[0][0] * rhs[1] - k[1][0] * rhs[0]) / det, 0.0]
        }
        _ => {
            let c00 = k[1][1] * k[2][2] - k[1][2] * k[2][1];
            let c01 = k[1][2] * k[2][0] - k[1][0] * k[2][2];
            let c02 = k[1][0] * k[2][1] - k[1][1] * k[2][0];
            let det = k[0][0] * c00 + k[0][1] * c01 + k[0][2] * c02;
            if det.abs() < 1e-300 {
                return Vector::ZERO;
            }
            let inv = [
                [c00, k[0][2] * k[2][1] - k[0][1] * k[2][2], k[0][1] * k[1][2] - k[0][2] * k[1][1]],
                [c01, k[0][0] * k[2][2] - k[0][2] * k[2][0], k[0][2] * k[1][0] - k[0][0] * k[1][2]],
                [c02, k[0][1] * k[2][0] - k[0][0] * k[2][1], k[0][0] * k[1][1] - k[0][1] * k[1][0]],
            ];
            let mut x = [0.0; 3];
            for (i, xi) in x.iter_mut().enumerate() {
                *xi = (inv[i][0] * rhs[0] + inv[i][1] * rhs[1] + inv[i][2] * rhs[2]) / det;
            }
            x
        }
    };
    (0..n).fold(Vector::ZERO, |acc, i| acc + basis[i] * x[i])
}

/// Remove the separation `d` = pb − pa between two attachment points, within the
/// directions in `basis`. Corrections act through the start-of-substep lever arms
/// `ra0`, `rb0` (SHAKE); `ra`, `rb` are the current arms. Returns the correction applied to `a`.
#[allow(clippy::too_many_arguments)]
fn positional(a: &mut Option<&mut Body>, b: &mut Option<&mut Body>, ra0: Vector, rb0: Vector, ra: Vector, rb: Vector, d: Vector, basis: &[Vector]) -> Vector {
    if d.length() < 1e-13 {
        return Vector::ZERO;
    }
    let mut p = solve_block(a, b, ra0, rb0, d, basis);
    let (mut ra, mut rb) = (ra, rb);
    // SHAKE's start-of-substep arms are a linearisation. If a body would have to turn
    // through a large angle, project along the current arms instead (plain PBD:
    // slightly dissipative, always stable).
    let turn = |o: &Option<&mut Body>, r: Vector, p: Vector| o.as_ref().map_or(0.0, |x| x.inv_i_world(r.cross(p)).length());
    if turn(a, ra0, p) > 0.02 || turn(b, rb0, p) > 0.02 {
        p = solve_block(a, b, ra, rb, d, basis);
    } else {
        ra = ra0;
        rb = rb0;
    }
    if p == Vector::ZERO {
        return p;
    }
    if let Some(a) = a {
        a.apply_correction(ra, p);
    }
    if let Some(b) = b {
        b.apply_correction(rb, -p);
    }
    p
}

/// Remove the rotation error `theta` (rotation vector of b relative to its target).
fn angular(a: &mut Option<&mut Body>, b: &mut Option<&mut Body>, theta: Vector) {
    let ang = theta.length();
    if ang < 1e-13 {
        return;
    }
    let n = theta / ang;
    let w = w_ang(a, n) + w_ang(b, n);
    if w <= 0.0 {
        return;
    }
    let p = n * (ang / w);
    if let Some(a) = a {
        a.apply_rotation(p);
    }
    if let Some(b) = b {
        b.apply_rotation(-p);
    }
}

/// Rotation vector taking unit vector `u` onto unit vector `v`.
fn rotation_between(u: Vector, v: Vector) -> Vector {
    let c = u.cross(v);
    let s = c.length();
    if s < 1e-15 {
        return Vector::ZERO;
    }
    c * (s.atan2(u.dot(v)) / s)
}

pub(crate) fn perpendicular(n: Vector) -> Vector {
    let t = if n.x.abs() < 0.9 { Vector::X } else { Vector::Y };
    (t - n * t.dot(n)).normalize()
}

impl Joint {
    pub(crate) fn begin_substep(&mut self) {
        self.imp = Vector::ZERO;
    }

    /// One pass of the joint's position constraints.
    pub(crate) fn solve_positions(&mut self, bodies: &mut [Body]) {
        let (mut a, mut b) = pair(bodies, self.ia, self.ib);
        let movable = |o: &Option<&mut Body>| o.as_ref().is_some_and(|x| !x.frozen());
        if !movable(&a) && !movable(&b) {
            return;
        }
        // Orientation.
        let (fa, fb) = (frame(&a), frame(&b));
        match self.kind {
            JointKind::Hinge => {
                let aw = fa.q * self.axa;
                let bw = fb.q * self.axb;
                angular(&mut a, &mut b, rotation_between(aw, bw));
            }
            JointKind::Weld | JointKind::Slider => {
                let err = fb.q * (fa.q * self.q_rel).conjugate();
                angular(&mut a, &mut b, log_rotation(err));
            }
        }
        // Position: error at the current poses, corrections through the start-of-substep arms.
        let (fa0, fb0) = (frame0(&a), frame0(&b));
        let (ra0, rb0) = (fa0.q * self.la, fb0.q * self.lb);
        let gap = |a: &Option<&mut Body>, b: &Option<&mut Body>, la: Vector, lb: Vector| {
            let (fa, fb) = (frame(a), frame(b));
            (fb.x + fb.q * lb) - (fa.x + fa.q * la)
        };
        let d = gap(&a, &b, self.la, self.lb);
        let arms = |a: &Option<&mut Body>, b: &Option<&mut Body>, la: Vector, lb: Vector| (frame(a).q * la, frame(b).q * lb);
        let (ra, rb) = arms(&a, &b, self.la, self.lb);
        match self.kind {
            JointKind::Weld | JointKind::Hinge => {
                self.imp += positional(&mut a, &mut b, ra0, rb0, ra, rb, d, &[Vector::X, Vector::Y, Vector::Z]);
            }
            JointKind::Slider => {
                let aw = fa0.q * self.axa;
                let s = d.dot(aw);
                let t1 = perpendicular(aw);
                let t2 = aw.cross(t1);
                self.imp += positional(&mut a, &mut b, ra0, rb0, ra, rb, d - aw * s, &[t1, t2]);
                if let Some((lo, hi)) = self.limits {
                    let s = gap(&a, &b, self.la, self.lb).dot(aw);
                    let over = if s < lo { s - lo } else if s > hi { s - hi } else { 0.0 };
                    if over != 0.0 {
                        let (ra, rb) = arms(&a, &b, self.la, self.lb);
                        self.imp += positional(&mut a, &mut b, ra0, rb0, ra, rb, aw * over, &[aw]);
                    }
                }
            }
        }
    }

    /// RATTLE: take out the relative velocity the joint forbids (at the anchor, and the spin
    /// it locks), so velocity impulses from motors, friction, contacts or a large force on a
    /// light part travel through the whole mechanism at once instead of being undone by the
    /// next position solve, which would turn their energy into heat.
    pub(crate) fn project_velocities(&mut self, bodies: &mut [Body]) {
        let (mut a, mut b) = pair(bodies, self.ia, self.ib);
        let movable = |o: &Option<&mut Body>| o.as_ref().is_some_and(|x| !x.frozen());
        if !movable(&a) && !movable(&b) {
            return;
        }
        let (fa, fb) = (frame(&a), frame(&b));
        let aw = fa.q * self.axa;
        let t1 = perpendicular(aw);
        let t2 = aw.cross(t1);
        // Spin.
        let wa = a.as_ref().map_or(Vector::ZERO, |x| x.w);
        let wb = b.as_ref().map_or(Vector::ZERO, |x| x.w);
        let all = [Vector::X, Vector::Y, Vector::Z];
        let across = [t1, t2];
        let spin_basis: &[Vector] = if self.kind == JointKind::Hinge { &across } else { &all };
        let l = solve_spin(&a, &b, wb - wa, spin_basis);
        if l != Vector::ZERO {
            if let Some(a) = a.as_mut().filter(|x| !x.frozen()) {
                a.w += a.inv_i_world(l);
            }
            if let Some(b) = b.as_mut().filter(|x| !x.frozen()) {
                b.w -= b.inv_i_world(l);
            }
        }
        // The anchor.
        let (ra, rb) = (fa.q * self.la, fb.q * self.lb);
        let at = |o: &Option<&mut Body>, r: Vector| o.as_ref().map_or(Vector::ZERO, |x| x.v + x.w.cross(r));
        let u = at(&b, rb) - at(&a, ra);
        let lin_basis: &[Vector] = if self.kind == JointKind::Slider { &across } else { &all };
        let p = solve_block(&a, &b, ra, rb, u, lin_basis);
        if p != Vector::ZERO {
            if let Some(a) = a.as_mut() {
                a.apply_impulse(ra, p);
            }
            if let Some(b) = b.as_mut() {
                b.apply_impulse(rb, -p);
            }
        }
    }

    /// The free axis's rate (hinge: rad/s of b relative to a; slider: m/s along the axis),
    /// its effective inverse inertia for an impulse between the two bodies, and that impulse.
    fn dof_rate(&self, a: &Option<&mut Body>, b: &Option<&mut Body>, fa: Frame, fb: Frame, aw: Vector) -> f64 {
        match self.kind {
            JointKind::Hinge => b.as_ref().map_or(0.0, |x| x.w.dot(aw)) - a.as_ref().map_or(0.0, |x| x.w.dot(aw)),
            JointKind::Slider => self.anchor_rate(a, b, fa, fb, aw),
            JointKind::Weld => 0.0,
        }
    }

    fn dof_k(&self, a: &Option<&mut Body>, b: &Option<&mut Body>, fa: Frame, fb: Frame, aw: Vector) -> f64 {
        match self.kind {
            JointKind::Hinge => w_ang(a, aw) + w_ang(b, aw),
            JointKind::Slider => w_lin(a, fa.q * self.la, aw) + w_lin(b, fb.q * self.lb, aw),
            JointKind::Weld => 0.0,
        }
    }

    fn dof_push(&self, a: &mut Option<&mut Body>, b: &mut Option<&mut Body>, fa: Frame, fb: Frame, aw: Vector, j: f64) {
        match self.kind {
            JointKind::Hinge => {
                if let Some(a) = a.as_mut().filter(|x| !x.frozen()) {
                    a.w -= a.inv_i_world(aw * j);
                }
                if let Some(b) = b.as_mut().filter(|x| !x.frozen()) {
                    b.w += b.inv_i_world(aw * j);
                }
            }
            JointKind::Slider => {
                if let Some(a) = a.as_mut() {
                    a.apply_impulse(fa.q * self.la, -aw * j);
                }
                if let Some(b) = b.as_mut() {
                    b.apply_impulse(fb.q * self.lb, aw * j);
                }
            }
            JointKind::Weld => {}
        }
    }

    /// Start of the velocity phase: the reaction the position solve needed, the free axis's
    /// rate as it left it, and this substep's friction bound.
    pub(crate) fn begin_velocities(&mut self, bodies: &mut [Body], h: f64) {
        self.force = self.imp.length() / (h * h);
        self.jm = 0.0;
        self.jf = 0.0;
        let (a, b) = pair(bodies, self.ia, self.ib);
        let (fa, fb) = (frame(&a), frame(&b));
        self.u0 = self.dof_rate(&a, &b, fa, fb, fa.q * self.axa);
        // A hinge's load friction goes with its bearing load; a slider's with its side load,
        // which is all of its positional reaction.
        self.tau = self.friction + self.brake + self.friction_load * self.force + self.damping * self.u0.abs();
    }

    /// One pass of the motor and of friction, drag and brake about the free axis, as
    /// impulses accumulated over the passes (each clamped to what it may give in a substep),
    /// with the joints' velocity projection between passes: so the motor drives, and friction
    /// holds, the whole mechanism behind the joint rather than just the two parts on it.
    pub(crate) fn solve_velocity_rows(&mut self, bodies: &mut [Body], h: f64) {
        if self.kind == JointKind::Weld || (self.motor.is_none() && self.tau <= 0.0) {
            return;
        }
        let (mut a, mut b) = pair(bodies, self.ia, self.ib);
        if !(a.as_ref().is_some_and(|x| !x.frozen()) || b.as_ref().is_some_and(|x| !x.frozen())) {
            return;
        }
        let (fa, fb) = (frame(&a), frame(&b));
        let aw = fa.q * self.axa;
        let k = self.dof_k(&a, &b, fa, fb, aw);
        if k <= 0.0 {
            return;
        }
        if let Some(m) = self.motor {
            let lim = m.max * h;
            let u = self.dof_rate(&a, &b, fa, fb, aw);
            let acc = (self.jm + (m.speed - u) / k).clamp(if m.one_way { 0.0 } else { -lim }, lim);
            let dj = acc - self.jm;
            self.jm = acc;
            self.dof_push(&mut a, &mut b, fa, fb, aw, dj);
        }
        if self.tau > 0.0 {
            let u = self.dof_rate(&a, &b, fa, fb, aw);
            let acc = (self.jf - u / k).clamp(-self.tau * h, self.tau * h);
            let dj = acc - self.jf;
            self.jf = acc;
            self.dof_push(&mut a, &mut b, fa, fb, aw, dj);
        }
    }

    /// End of the velocity phase: the work the motor did and friction took (an impulse J
    /// moving a rate from u0 to u1 does J·(u0 + u1)/2 of work, exactly), then the readouts.
    pub(crate) fn end_velocities(&mut self, bodies: &mut [Body], h: f64) {
        let (a, b) = pair(bodies, self.ia, self.ib);
        let (fa, fb) = (frame(&a), frame(&b));
        let aw = fa.q * self.axa;
        let u1 = self.dof_rate(&a, &b, fa, fb, aw);
        let mean = 0.5 * (self.u0 + u1);
        self.drive_work += self.jm * mean;
        self.loss_work += (-self.jf * mean).max(0.0);
        self.drive = self.jm / h;
        self.loss = self.jf / h;
        let raw = self.raw_value(fa, fb);
        match self.kind {
            JointKind::Hinge => {
                let mut d = raw - self.raw_prev;
                if d > std::f64::consts::PI {
                    d -= std::f64::consts::TAU;
                } else if d < -std::f64::consts::PI {
                    d += std::f64::consts::TAU;
                }
                self.value += d;
                self.rate = u1;
            }
            JointKind::Slider => {
                self.value = raw;
                self.rate = u1;
            }
            JointKind::Weld => {}
        }
        self.raw_prev = raw;
    }

    fn anchor_rate(&self, a: &Option<&mut Body>, b: &Option<&mut Body>, fa: Frame, fb: Frame, aw: Vector) -> f64 {
        let ra = fa.q * self.la;
        let rb = fb.q * self.lb;
        let va = a.as_ref().map_or(Vector::ZERO, |x| x.v + x.w.cross(ra));
        let vb = b.as_ref().map_or(Vector::ZERO, |x| x.v + x.w.cross(rb));
        (vb - va).dot(aw)
    }
}
