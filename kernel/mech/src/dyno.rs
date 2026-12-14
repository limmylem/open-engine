//! A dynamometer on any revolute joint. The joint's motor holds the shaft at a set speed and
//! absorbs whatever the engines on it make, as an eddy-current dyno does; the torque it takes
//! is the brake torque. Fuel and gas work come from the engines themselves, so the figures
//! a test bench reports (power, torque, BMEP, BSFC, efficiencies) all follow from one run.

use crate::joint::Motor;
use crate::world::World;
use std::f64::consts::PI;

/// One steady speed, averaged over whole turns of the shaft.
#[derive(Clone, Copy, Debug, Default)]
pub struct DynoPoint {
    /// Mean speed held, rpm.
    pub rpm: f64,
    /// Mean torque the shaft gave the dyno, N·m (negative: the dyno had to drive it).
    pub torque: f64,
    /// Mean power the shaft gave the dyno, W.
    pub power: f64,
    /// Petrol the engines on the shaft drew, kg/s.
    pub fuel: f64,
    /// Air they trapped, kg/s.
    pub air: f64,
    /// Work their gas did on the pistons (net of the atmosphere behind them), W.
    pub indicated: f64,
    /// Power the whole mechanism lost to friction: bearings, slides and piston rings, W.
    pub friction: f64,
    /// Cycles completed and how many fired, all cylinders together.
    pub cycles: u32,
    pub fired: u32,
    /// Seconds measured.
    pub time: f64,
}

/// The largest torque the dyno can hold a shaft against, N·m.
pub const DYNO_MAX_TORQUE: f64 = 5.0e4;

/// Hold `joint` at `rpm` for `settle` seconds, then measure over `revs` whole turns (at most
/// four seconds). Everything else keeps running; the joint's own motor and brake come back
/// afterwards. None if there is no such joint.
pub fn dyno_point(w: &mut World, joint: u32, rpm: f64, settle: f64, revs: f64) -> Option<DynoPoint> {
    let h = w.h;
    let j = w.joint_mut(joint)?;
    let (motor, brake) = (j.motor, j.brake);
    let omega = rpm * PI / 30.0;
    j.motor = Some(Motor { speed: omega, max: DYNO_MAX_TORQUE, one_way: false });
    j.brake = 0.0;
    w.wake_joint(joint);
    w.step((settle.max(0.0) / h).round() as u32);

    let on: Vec<u32> = w.engines.iter().filter(|e| e.crank_joint == joint).map(|e| e.id).collect();
    let tanks = |w: &World| -> f64 { on.iter().filter_map(|&id| w.engine(id)).map(|e| e.gas.tank).sum() };
    let mut seen: Vec<u64> = on.iter().map(|&id| w.engine(id).map_or(0, |e| e.gas.cycles)).collect();
    let (v0, dw0) = w.joint(joint).map(|j| (j.value, j.drive_work))?;
    let (t0, fuel0) = (w.time(), tanks(w));
    // Gas work counted continuously, so the window need not hold whole cycles: the current
    // cycle's work so far, and the volume (the atmosphere does p·ΔV on the piston's back).
    let open = |w: &World| -> (f64, f64) {
        on.iter().filter_map(|&id| w.engine(id)).fold((0.0, 0.0), |(c, v), e| (c + e.gas.cycle.work, v + e.gas.v))
    };
    let (part0, vol0) = open(w);
    let lost = |w: &World| -> f64 { w.joints.iter().map(|j| j.loss_work).sum() };
    let loss0 = lost(w);
    let (mut work, mut air, mut cycles, mut fired) = (0.0, 0.0, 0u32, 0u32);
    let target = revs.max(0.5) * 2.0 * PI;
    let max_steps = (4.0 / h) as u32;
    for _ in 0..max_steps {
        w.step(1);
        for (k, &id) in on.iter().enumerate() {
            let Some(e) = w.engine(id) else { continue };
            if e.gas.cycles != seen[k] {
                seen[k] = e.gas.cycles;
                cycles += 1;
                work += e.gas.last.work;
                air += e.gas.last.air_trapped;
                fired += e.gas.last.fired as u32;
            }
        }
        if (w.joint(joint)?.value - v0).abs() >= target {
            break;
        }
    }
    let (v1, dw1) = w.joint(joint).map(|j| (j.value, j.drive_work))?;
    let dt = (w.time() - t0).max(h);
    let (part1, vol1) = open(w);
    let gas = work + part1 - part0 - w.ambient.pressure_pa * (vol1 - vol0);
    let turned = v1 - v0;
    // The motor's work is what it put in; what it absorbed is the shaft's output.
    let power = -(dw1 - dw0) / dt;
    let mean_rate = turned / dt;
    let p = DynoPoint {
        rpm: mean_rate * 30.0 / PI,
        torque: if mean_rate.abs() > 1e-6 { power / mean_rate } else { 0.0 },
        power,
        fuel: (fuel0 - tanks(w)).max(0.0) / dt,
        air: air / dt,
        indicated: gas / dt,
        friction: (lost(w) - loss0) / dt,
        cycles,
        fired,
        time: dt,
    };
    if let Some(j) = w.joint_mut(joint) {
        j.motor = motor;
        j.brake = brake;
    }
    w.wake_joint(joint);
    Some(p)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{JointKind, PartShape, Rotation, Surface, Vector};

    /// A bare flywheel on a bearing with 2 N·m of friction: the dyno has to drive it, so the
    /// torque and power it reports are negative, and all that power goes into the bearing.
    #[test]
    fn dyno_drives_a_flywheel_against_its_bearing() {
        let mut w = World::empty(1.0 / 2000.0);
        let at = Vector::new(0.0, 1.0, 0.0);
        let b = w.add_part(PartShape::Cylinder { r: 0.1, h: 0.02 }, 7850.0, Surface::default(), at, Rotation::IDENTITY).0;
        let j = w.add_joint(JointKind::Hinge, 0, b, at, Vector::Y);
        {
            let j = w.joint_mut(j).unwrap();
            j.friction = 2.0;
            j.friction_load = 0.0;
            j.damping = 0.0;
        }
        let p = dyno_point(&mut w, j, 600.0, 0.5, 5.0).unwrap();
        let omega = 600.0 * PI / 30.0;
        assert!((p.rpm - 600.0).abs() < 1.0, "rpm {}", p.rpm);
        assert!((p.torque + 2.0).abs() < 0.02, "torque {}", p.torque);
        assert!((p.power + 2.0 * omega).abs() < 1.5, "power {}", p.power);
        assert!((p.friction - 2.0 * omega).abs() < 1.5, "friction {}", p.friction);
        assert_eq!(p.cycles, 0);
        // The joint gets its own (absent) motor back.
        assert!(w.joint(j).unwrap().motor.is_none());
    }
}

#[cfg(test)]
mod linkage {
    use super::*;
    use crate::rig::{self, RigSpec};
    use crate::Vector;

    /// The dyno's mean power over whole turns while it holds the bench single's crank train
    /// (no gas, no friction) at `rpm` with a steady push of `force` on the piston. A constant
    /// force along a closed path does no net work, so this is the solver's own loss.
    fn held(force: f64, rpm: f64) -> f64 {
        let h = 1.0 / 10_000.0;
        let mut w = World::empty(h);
        let mut s = RigSpec::bench_single(Vector::ZERO);
        s.friction = false;
        let r = rig::build(&mut w, &s, false);
        w.micro = 1;
        w.joint_mut(r.main).unwrap().motor = Some(Motor { speed: rpm * PI / 30.0, max: DYNO_MAX_TORQUE, one_way: false });
        let push = |w: &mut World| {
            w.body_mut(r.piston).unwrap().f_ext -= Vector::Y * force;
            w.step(1);
        };
        for _ in 0..10_000 {
            push(&mut w);
        }
        let (v0, dw0, t0) = (w.joint(r.main).unwrap().value, w.joint(r.main).unwrap().drive_work, w.time());
        while w.joint(r.main).unwrap().value - v0 < 40.0 * 2.0 * PI {
            push(&mut w);
        }
        (w.joint(r.main).unwrap().drive_work - dw0) / (w.time() - t0)
    }

    /// The motor's impulses act on the whole train behind its joint, and friction's too, so a
    /// large force on a light part is not turned into heat by the solver (it was 3 kW at 8 kN
    /// before the velocity phase drove the mechanism as one).
    #[test]
    fn a_steady_push_on_the_piston_costs_the_dyno_nothing() {
        let idle = held(0.0, 2000.0);
        let pushed = held(8000.0, 2000.0);
        let typical = 8000.0 * 0.054 * 2.0 * 2000.0 / 60.0; // the force's work per stroke, as power
        assert!(idle.abs() < 5.0, "idle {idle} W");
        assert!(pushed.abs() < 0.01 * typical, "pushed {pushed} W against {typical} W of stroke work");
    }
}
