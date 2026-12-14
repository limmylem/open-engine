//! Crank trains built by the player: find the piston's slider, the connecting rod and the
//! crank from the joints alone, and work out the kinematics a cylinder needs.
//!
//! The kit knows its own geometry (`assembly`); a player's engine is just bodies and
//! joints. Starting from the piston:
//!
//! - its **slider** sets the bore axis;
//! - a **hinge** on the piston (the wrist pin) leads to the rod;
//! - a hinge on the rod (the crank pin) leads to the crank;
//! - another hinge on the crank (the main bearing) is the crank's axis, to the workshop
//!   or to a crankcase.
//!
//! In the plane across the crank axis this is a slider-crank with throw r, rod L and bore
//! offset e (desaxé). The piston's distance from the crank axis along the bore is
//! s(θ) = r·cos θ + √(L² − (e − r·sin θ)²), which tops out at √((L + r)² − e²) at top
//! dead centre and bottoms at √((L − r)² − e²) at bottom dead centre. The stroke is the
//! difference, which is 2r only without offset.

use crate::design::Design;
use crate::engine::EngineSpec;
use crate::joint::{Joint, JointKind};
use crate::world::World;
use fo_thermo::{Settings, ValveSpec};
use parry3d_f64::math::{Rotation, Vector};
use std::f64::consts::PI;

/// Why the joints don't make a crank train.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum TrainProblem {
    /// The piston isn't on a slider.
    NoSlider = 1,
    /// No hinge joins the piston to a connecting rod.
    NoWrist = 2,
    /// No hinge joins the rod to a crank.
    NoPin = 3,
    /// The crank has no main bearing (a hinge to the workshop or a crankcase).
    NoMain = 4,
    /// The hinges aren't parallel, or the bore isn't square to the crank axis.
    NotPlanar = 5,
    /// The rod is too short for the throw and offset: the crank can't go all the way round.
    CantTurn = 6,
    /// The crank pin sits on the crank's own axis: no throw, no stroke.
    NoThrow = 7,
}

/// A recognised crank train, measured where it stands now.
#[derive(Clone, Copy, Debug)]
pub struct Train {
    pub piston: u32,
    pub rod: u32,
    pub crank: u32,
    /// Joint ids.
    pub slide: u32,
    pub wrist: u32,
    pub pin: u32,
    pub main: u32,
    /// The crank's axis: a point on it and its direction (the main joint's own axis).
    pub center: Vector,
    pub crank_axis: Vector,
    /// Unit bore axis, from the crank toward the head.
    pub axis: Vector,
    pub throw: f64,
    pub rod_len: f64,
    /// The bore's offset from the crank axis (desaxé), signed.
    pub offset: f64,
    pub stroke: f64,
    /// How far the piston is below top dead centre now, along the axis.
    pub to_tdc: f64,
    /// Crank angle past top dead centre now, degrees 0–360, in the main joint's positive sense
    /// (the sense its angle grows in).
    pub phase: f64,
}

fn pose(w: &World, id: u32) -> (Vector, Rotation) {
    if id == 0 {
        return (Vector::ZERO, Rotation::IDENTITY);
    }
    w.body(id).map_or((Vector::ZERO, Rotation::IDENTITY), |b| (b.x, b.q))
}

/// A joint's anchor and axis in the world, as body `a` holds them.
fn anchor(w: &World, j: &Joint) -> (Vector, Vector) {
    let (x, q) = pose(w, j.a);
    (x + q * j.la, (q * j.axa).normalize())
}

fn other(j: &Joint, id: u32) -> u32 {
    if j.a == id { j.b } else { j.a }
}

fn on(j: &Joint, id: u32) -> bool {
    j.a == id || j.b == id
}

/// Find the crank train behind `piston` and measure it.
pub fn find(w: &World, piston: u32) -> Result<Train, TrainProblem> {
    let joints = &w.joints;
    let slide = joints.iter().find(|j| j.kind == JointKind::Slider && on(j, piston)).ok_or(TrainProblem::NoSlider)?;
    let wrist = joints
        .iter()
        .find(|j| j.kind == JointKind::Hinge && on(j, piston) && other(j, piston) != 0)
        .ok_or(TrainProblem::NoWrist)?;
    let rod = other(wrist, piston);
    let pin = joints
        .iter()
        .find(|j| j.kind == JointKind::Hinge && j.id != wrist.id && on(j, rod) && other(j, rod) != 0 && other(j, rod) != piston)
        .ok_or(TrainProblem::NoPin)?;
    let crank = other(pin, rod);
    let main = joints
        .iter()
        .find(|j| j.kind == JointKind::Hinge && j.id != pin.id && on(j, crank) && other(j, crank) != rod)
        .ok_or(TrainProblem::NoMain)?;

    let (c, n) = anchor(w, main);
    let (p, np) = anchor(w, pin);
    let (wp, nw) = anchor(w, wrist);
    let (_, a) = anchor(w, slide);
    if np.dot(n).abs() < 0.995 || nw.dot(n).abs() < 0.995 || a.dot(n).abs() > 0.05 {
        return Err(TrainProblem::NotPlanar);
    }
    // In-plane frame: e1 along the bore toward the piston, e2 = n × e1 (right-handed about n).
    let mut e1 = (a - n * a.dot(n)).normalize();
    if (wp - c).dot(e1) < 0.0 {
        e1 = -e1;
    }
    let e2 = n.cross(e1);
    let flat = |v: Vector| (v.dot(e1), v.dot(e2));
    let (px, py) = flat(p - c);
    let (wx, wy) = flat(wp - c);
    let r = px.hypot(py);
    let l = (px - wx).hypot(py - wy);
    let e = wy;
    if r < 1e-4 {
        return Err(TrainProblem::NoThrow);
    }
    if l < r + e.abs() + 1e-4 {
        return Err(TrainProblem::CantTurn);
    }
    let s_top = ((l + r).powi(2) - e * e).sqrt();
    let s_bottom = ((l - r).powi(2) - e * e).sqrt();
    let theta_tdc = e.atan2(s_top);
    let theta = py.atan2(px);
    // The main joint's angle grows as its body b turns about n relative to a.
    let sense = if main.b == crank { 1.0 } else { -1.0 };
    let phase = (sense * (theta - theta_tdc).to_degrees()).rem_euclid(360.0);
    Ok(Train {
        piston,
        rod,
        crank,
        slide: slide.id,
        wrist: wrist.id,
        pin: pin.id,
        main: main.id,
        center: c,
        crank_axis: n,
        axis: e1,
        throw: r,
        rod_len: l,
        offset: e,
        stroke: s_top - s_bottom,
        to_tdc: (s_top - wx).max(0.0),
        phase,
    })
}

/// Give a recognised train the friction of a small air-cooled single, scaled by bore
/// (ring drag grows with the bore's circumference, bearing drag with the journals): the
/// figures the validation rig uses for the 68 mm bench single (`rig::build`).
pub fn apply_friction(w: &mut World, t: &Train, bore: f64) {
    let k = (bore / 0.068).max(0.2);
    if let Some(j) = w.joint_mut(t.main) {
        j.friction = 0.25 * k * k;
        j.friction_load = 1.0e-4 * k;
        j.damping = 1.0e-3 * k * k;
    }
    for id in [t.pin, t.wrist] {
        if let Some(j) = w.joint_mut(id) {
            j.friction_load = 5.0e-5 * k;
        }
    }
    if let Some(j) = w.joint_mut(t.slide) {
        j.friction = 20.0 * k;
        j.damping = 3.0 * k;
    }
}

/// What a cylinder breathes through: valves, carburettor and rev limit.
#[derive(Clone, Copy, Debug)]
pub struct Breathing {
    pub intake: ValveSpec,
    pub exhaust: ValveSpec,
    pub throttle_d: f64,
    /// Ignition cut, rpm.
    pub rev_limit: f64,
}

impl Breathing {
    /// The bench single's head, cam and carburettor scaled to this bore and stroke, as the
    /// kit's designs scale them (`Design::cylinder_spec`).
    pub fn stock(bore: f64, stroke: f64) -> Breathing {
        let d = Design { bore, stroke, ..Design::stock() };
        let s = d.cylinder_spec();
        Breathing { intake: s.intake, exhaust: s.exhaust, throttle_d: s.throttle_d, rev_limit: d.rev_limit() }
    }
}

/// A cylinder the player has built around a piston: what the app measured from the solids.
#[derive(Clone, Copy, Debug)]
pub struct Cylinder {
    pub piston: u32,
    /// Centre of the piston crown, in the piston's own frame. Like the head and the chamber,
    /// it doesn't depend on when it was measured, so the train may be turning meanwhile.
    pub crown: Vector,
    /// A point on the head face where the crown would touch it (world; the head is fixed).
    pub head: Vector,
    /// The gas's volume beyond the bore-sized column between the crown and the head (m³): the
    /// gas fills `chamber + bore area × (head − crown)·axis`. 0 for a flat head over a flat crown.
    pub chamber: f64,
    pub bore: f64,
    pub breathing: Breathing,
    /// Give the train a small engine's bearing and ring friction.
    pub friction: bool,
}

/// Why a cylinder can't be made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CylinderProblem {
    Train(TrainProblem),
    /// The crown would reach the head before top dead centre.
    HitsHead,
    /// The bore or the gap is not a usable size.
    Size,
}

impl CylinderProblem {
    /// A code for the app: the train's problems as they are, then 20 and up.
    pub fn code(self) -> i32 {
        match self {
            CylinderProblem::Train(t) => t as i32,
            CylinderProblem::HitsHead => 20,
            CylinderProblem::Size => 21,
        }
    }
}

/// The figures a made cylinder works to.
#[derive(Clone, Copy, Debug)]
pub struct Made {
    pub engine: u32,
    pub train: Train,
    /// Swept volume and the gas's volume at top dead centre, m³.
    pub swept: f64,
    pub clearance: f64,
}

impl Made {
    pub fn compression(&self) -> f64 {
        (self.clearance + self.swept) / self.clearance
    }
}

/// Seal the gas between a player's piston and head, and run it as a cylinder on their crank.
pub fn make_cylinder(w: &mut World, c: &Cylinder, settings: Settings) -> Result<Made, CylinderProblem> {
    let t = find(w, c.piston).map_err(CylinderProblem::Train)?;
    let Some(b) = w.body(c.piston) else { return Err(CylinderProblem::Train(TrainProblem::NoSlider)) };
    let gap = (c.head - (b.x + b.q * c.crown)).dot(t.axis);
    if !(c.bore > 0.005 && c.bore < 0.5 && gap.is_finite() && gap > 0.0 && gap < 1.0 && c.chamber.is_finite()) {
        return Err(CylinderProblem::Size);
    }
    let area = 0.25 * PI * c.bore * c.bore;
    let now = c.chamber + area * gap;
    let clearance = now - area * t.to_tdc;
    // At least a 30 : 1 squeeze's worth of room at the top: tighter than that, the crown hits.
    let swept = area * t.stroke;
    if clearance < swept / 29.0 {
        return Err(CylinderProblem::HitsHead);
    }
    let mut s = settings;
    s.rev_limit = c.breathing.rev_limit * PI / 30.0;
    let spec = EngineSpec {
        piston: c.piston,
        crank_joint: t.main,
        slider_joint: t.slide,
        head: c.head,
        axis: t.axis,
        crown: c.crown,
        bore: c.bore,
        stroke: t.stroke,
        chamber: c.chamber,
        phase: t.phase,
        intake: c.breathing.intake,
        exhaust: c.breathing.exhaust,
        throttle_d: c.breathing.throttle_d,
        settings: s,
    };
    let engine = w.add_engine(&spec);
    if engine == 0 {
        return Err(CylinderProblem::Train(TrainProblem::NoSlider));
    }
    if c.friction {
        apply_friction(w, &t, c.bore);
    }
    Ok(Made { engine, train: t, swept, clearance })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rig::{build, RigSpec};
    use crate::PartShape;

    #[test]
    fn the_rig_is_recognised_with_its_own_numbers() {
        for phase in [0.0, 37.0, 90.0, 200.0, 333.0] {
            let mut w = World::with_bench(0.0005);
            let mut s = RigSpec::bench_single(Vector::new(0.0, 1.0, 0.0));
            s.phase = phase;
            let rig = build(&mut w, &s, false);
            let t = find(&w, rig.piston).expect("a crank train");
            assert_eq!((t.slide, t.wrist, t.pin, t.main), (rig.slide, rig.small_end, rig.big_end, rig.main));
            assert_eq!((t.rod, t.crank), (rig.rod, rig.crank));
            assert!((t.stroke - s.stroke).abs() < 1e-9, "stroke {}", t.stroke);
            assert!((t.rod_len - s.rod).abs() < 1e-9);
            assert!(t.offset.abs() < 1e-9);
            assert!((t.axis - Vector::Y).length() < 1e-9);
            let d = (t.phase - phase).rem_euclid(360.0);
            assert!(d.min(360.0 - d) < 1e-6, "phase {} for {}", t.phase, phase);
            // Below TDC by r(1 − cos α) + L(1 − cos β).
            let a = phase.to_radians();
            let r = 0.5 * s.stroke;
            let beta = ((r / s.rod) * a.sin()).asin();
            let below = r * (1.0 - a.cos()) + s.rod * (1.0 - beta.cos());
            assert!((t.to_tdc - below).abs() < 1e-9, "to tdc {} vs {}", t.to_tdc, below);
        }
    }

    #[test]
    fn an_offset_bore_lengthens_the_stroke() {
        // A desaxé train, crank pin straight up: the bore runs up +Y, e2 = Z × Y = −X, so the
        // wrist sits at x = −e for an offset of +e.
        let mut w = World::with_bench(0.0005);
        let (r, l, e) = (0.025, 0.09, 0.01);
        let c = Vector::new(0.0, 1.0, 0.0);
        let pin = c + Vector::new(0.0, r, 0.0);
        let wrist = c + Vector::new(-e, r + (l * l - e * e).sqrt(), 0.0);
        let cube = PartShape::Block { x: 0.01, y: 0.01, z: 0.01 };
        let crank = w.add_part(cube, 7850.0, Default::default(), c, Rotation::IDENTITY).0;
        let rod = w.add_part(cube, 7850.0, Default::default(), 0.5 * (pin + wrist), Rotation::IDENTITY).0;
        let piston = w.add_part(cube, 2700.0, Default::default(), wrist, Rotation::IDENTITY).0;
        w.add_joint(JointKind::Hinge, 0, crank, c, Vector::Z);
        w.add_joint(JointKind::Hinge, crank, rod, pin, Vector::Z);
        w.add_joint(JointKind::Hinge, rod, piston, wrist, Vector::Z);
        w.add_joint(JointKind::Slider, 0, piston, wrist, Vector::Y);
        let t = find(&w, piston).unwrap();
        let expect = ((l + r).powi(2) - e * e).sqrt() - ((l - r).powi(2) - e * e).sqrt();
        assert!((t.stroke - expect).abs() < 1e-9 && t.stroke > 2.0 * r, "stroke {} vs {}", t.stroke, expect);
        assert!((t.offset - e).abs() < 1e-9, "offset {}", t.offset);
        // Top dead centre comes when the pin leans toward the offset by atan(e / s_top).
        let s_top = ((l + r).powi(2) - e * e).sqrt();
        let lean = e.atan2(s_top).to_degrees();
        let d = (t.phase + lean).rem_euclid(360.0);
        assert!(d.min(360.0 - d) < 1e-6, "phase {} lean {}", t.phase, lean);
    }

    #[test]
    fn missing_links_are_named() {
        let mut w = World::with_bench(0.0005);
        let p = w.add_part(PartShape::Block { x: 0.02, y: 0.02, z: 0.02 }, 2700.0, Default::default(), Vector::new(0.0, 1.0, 0.0), Rotation::IDENTITY).0;
        assert_eq!(find(&w, p).unwrap_err(), TrainProblem::NoSlider);
        w.add_joint(JointKind::Slider, 0, p, Vector::new(0.0, 1.0, 0.0), Vector::Y);
        assert_eq!(find(&w, p).unwrap_err(), TrainProblem::NoWrist);
    }
}
