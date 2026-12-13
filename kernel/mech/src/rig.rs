//! A single-cylinder engine assembled in code: the same parts and joints the
//! player builds on the bench, used by the validation scenarios.
//!
//! Layout: crank axis along world Z through `center`, cylinder pointing up (+Y).
//! Crank angle α is measured from top dead centre, positive about +Z.

use crate::engine::EngineSpec;
use crate::joint::{JointKind, Motor};
use crate::mass::{crank_dims, rod_dims, PartShape};
use crate::world::{Surface, World};
use fo_thermo::{Settings, ValveSpec};
use parry3d_f64::math::{Rotation, Vector};

#[derive(Clone, Copy, Debug)]
pub struct RigSpec {
    pub center: Vector,
    pub bore: f64,
    pub stroke: f64,
    /// Connecting rod centre-to-centre length.
    pub rod: f64,
    /// Main journal radius and crank-pin length.
    pub rj: f64,
    pub lp: f64,
    /// Piston compression height (wrist pin to crown).
    pub ch: f64,
    /// Gap between the crown at TDC and the head face.
    pub squish: f64,
    /// Combustion chamber volume in the head, m³.
    pub chamber: f64,
    /// Flywheel radius and thickness (cast iron), if fitted.
    pub flywheel: Option<(f64, f64)>,
    /// Cycle angle to assemble at, degrees (0 = firing TDC).
    pub phase: f64,
    pub intake: ValveSpec,
    pub exhaust: ValveSpec,
    pub throttle_d: f64,
    pub settings: Settings,
    /// Real bearing and ring friction (false for conservation checks).
    pub friction: bool,
    pub group: u32,
}

impl RigSpec {
    /// The bench single: 68 mm bore × 54 mm stroke (196 cc), 84 mm rod, compression ratio 8.5.
    pub fn bench_single(center: Vector) -> RigSpec {
        let bore: f64 = 0.068;
        let stroke: f64 = 0.054;
        let area = 0.25 * std::f64::consts::PI * bore * bore;
        let squish = 0.0008;
        // Clearance volume for 8.5:1, less what the squish gap already holds.
        let chamber = area * stroke / (8.5 - 1.0) - area * squish;
        RigSpec {
            center,
            bore,
            stroke,
            rod: 0.084,
            rj: 0.0125,
            lp: 0.022,
            ch: 0.028,
            squish,
            chamber,
            flywheel: Some((0.09, 0.022)),
            phase: 90.0,
            intake: ValveSpec { d: 0.40 * bore, lift: 0.0058, open: 350.0, close: 580.0 },
            exhaust: ValveSpec { d: 0.35 * bore, lift: 0.0058, open: 140.0, close: 370.0 },
            throttle_d: 0.015,
            settings: Settings::default(),
            friction: true,
            group: 7,
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Rig {
    pub crank: u32,
    pub rod: u32,
    pub piston: u32,
    pub flywheel: u32,
    pub main: u32,
    pub big_end: u32,
    pub small_end: u32,
    pub slide: u32,
    pub weld: u32,
    pub engine: u32,
}

fn steel() -> Surface {
    Surface::default()
}

/// Positions of the crank pin and wrist pin, and the rod angle, at crank angle α.
pub fn kinematics(r: f64, l: f64, alpha: f64) -> (Vector, Vector, f64) {
    let pin = Vector::new(-r * alpha.sin(), r * alpha.cos(), 0.0);
    let beta = (-(r / l) * alpha.sin()).asin();
    let wrist = Vector::new(0.0, r * alpha.cos() + l * beta.cos(), 0.0);
    (pin, wrist, beta)
}

/// Assemble the crank train (and, if `engine`, the cylinder) in `w`.
#[allow(clippy::field_reassign_with_default)]
pub fn build(w: &mut World, s: &RigSpec, engine: bool) -> Rig {
    let r = 0.5 * s.stroke;
    let c = s.center;
    let alpha = s.phase.rem_euclid(360.0).to_radians();
    let cd = crank_dims(r, s.rj, s.lp);
    let rod_w = s.lp - 0.002;
    let rd = rod_dims(cd.rp, rod_w);
    let crank_shape = PartShape::Crank { throw: r, rj: s.rj, lp: s.lp };
    let rod_shape = PartShape::Rod { len: s.rod, rp: cd.rp, w: rod_w };
    let piston_shape = PartShape::Piston { d: s.bore - 0.0001, ch: s.ch, rw: rd.rs };
    let rod_com = Vector::from_array(rod_shape.mass_props(1.0).com);
    let piston_com = Vector::from_array(piston_shape.mass_props(1.0).com);

    let (pin, wrist, beta) = kinematics(r, s.rod, alpha);
    let (pin, wrist) = (c + pin, c + wrist);
    let q_crank = Rotation::from_rotation_z(alpha);
    let q_rod = Rotation::from_rotation_z(beta);

    let mut rig = Rig::default();
    rig.crank = w.add_part(crank_shape, 7850.0, steel(), c, q_crank).0;
    rig.rod = w.add_part(rod_shape, 7850.0, steel(), pin + q_rod * rod_com, q_rod).0;
    rig.piston = w.add_part(piston_shape, 2700.0, steel(), wrist + piston_com, Rotation::IDENTITY).0;
    for id in [rig.crank, rig.rod, rig.piston] {
        w.set_group(id, s.group);
    }
    let z = Vector::Z;
    rig.main = w.add_joint(JointKind::Hinge, 0, rig.crank, c, z);
    rig.big_end = w.add_joint(JointKind::Hinge, rig.crank, rig.rod, pin, z);
    rig.small_end = w.add_joint(JointKind::Hinge, rig.rod, rig.piston, wrist, z);
    rig.slide = w.add_joint(JointKind::Slider, 0, rig.piston, wrist, Vector::Y);
    if let Some((fr, fh)) = s.flywheel {
        let at = c - z * (cd.half_len + 0.5 * fh);
        rig.flywheel = w.add_part(PartShape::Cylinder { r: fr, h: fh }, 7200.0, steel(), at, Rotation::from_rotation_x(std::f64::consts::FRAC_PI_2)).0;
        w.set_group(rig.flywheel, s.group);
        rig.weld = w.add_joint(JointKind::Weld, rig.crank, rig.flywheel, c - z * cd.half_len, z);
    }
    let head = c + Vector::Y * (r + s.rod + s.ch + s.squish);
    // The crown may not pass the head face.
    let hi = (head.y - s.ch - 0.0002) - wrist.y;
    if let Some(j) = w.joint_mut(rig.slide) {
        j.limits = Some((-1.0, hi));
    }
    if s.friction {
        // Main bearings plus what the crank drives: the camshaft, valve springs and oil
        // splash. Together with the piston below this gives the friction a small air-cooled
        // single shows on a motoring dyno, about 1.3 bar FMEP at 3,000 rpm.
        if let Some(j) = w.joint_mut(rig.main) {
            j.friction = 0.25;
            j.friction_load = 1.0e-4;
            j.damping = 1.0e-3;
        }
        for id in [rig.big_end, rig.small_end] {
            if let Some(j) = w.joint_mut(id) {
                j.friction_load = 5.0e-5;
            }
        }
        if let Some(j) = w.joint_mut(rig.slide) {
            // Ring tension and the oil film on the skirt.
            j.friction = 20.0;
            j.damping = 3.0;
        }
    }
    if engine {
        let spec = EngineSpec {
            piston: rig.piston,
            crank_joint: rig.main,
            slider_joint: rig.slide,
            head,
            axis: Vector::Y,
            crown: Vector::new(0.0, s.ch, 0.0) - piston_com,
            bore: s.bore,
            stroke: s.stroke,
            chamber: s.chamber,
            phase: s.phase,
            intake: s.intake,
            exhaust: s.exhaust,
            throttle_d: s.throttle_d,
            settings: s.settings,
        };
        rig.engine = w.add_engine(&spec);
    }
    rig
}

/// Fit a starter motor to the crank: one-way, `torque` N·m up to `rpm`.
pub fn starter(w: &mut World, rig: &Rig, on: bool, torque: f64, rpm: f64) {
    if let Some(j) = w.joint_mut(rig.main) {
        j.motor = if on { Some(Motor { speed: rpm * std::f64::consts::PI / 30.0, max: torque, one_way: true }) } else { None };
    }
    w.wake_joint(rig.main);
}
