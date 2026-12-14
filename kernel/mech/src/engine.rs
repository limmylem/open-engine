//! Piston engines: the gas in a cylinder (fo-thermo) pushing on a real piston.
//!
//! An engine here is not a formula for torque. It is a cylinder of gas whose
//! volume is set by where the simulated piston actually is, on a crank train held
//! together by joints. Each substep:
//!
//! 1. the gas pushes the piston with (p − p_ambient)·A along the bore;
//! 2. the joints carry that force through the rod into the crank, which turns;
//! 3. the gas then takes the volume change the piston really made, with valve flows,
//!    combustion and heat loss along the way, and gives up exactly the work the piston received.
//!
//! The coupling is leapfrog: the piston is pushed with the pressure at the start of
//! each substep, the instant its position is known exactly, and the gas then does
//! work ∫p·dV along its true volume path. The mechanism's discrete kinetic energy
//! changes by p_n·(ΔV_{n−1} + ΔV_n)/2 and the gas loses ½(p_n + p_{n+1})·ΔV_n; summed
//! over steps these telescope into each other, so no energy is created or destroyed
//! at the coupling, and the gas stays on its true path (validation scenario 012).
//!
//! The valve timing and spark follow the crank hinge's angle, as a camshaft geared
//! 2:1 to the crank would make them.

use crate::joint::{Joint, WORLD};
use crate::world::Body;
use fo_core::Ambient;
use fo_thermo::{CylinderGas, Geometry, Settings, ValveSpec};
use parry3d_f64::math::Vector;
use std::f64::consts::PI;

/// Ring friction from gas pressure behind the top ring: coefficient × gauge pressure × ring face area.
const RING_MU: f64 = 0.06;
const RING_FACE: f64 = 0.0015;

#[derive(Clone, Copy, Debug)]
pub struct EngineSpec {
    /// The piston body, the crank's hinge to the crankcase, and the piston's slider in the bore.
    pub piston: u32,
    pub crank_joint: u32,
    pub slider_joint: u32,
    /// World point at the centre of the head face (the top of the bore).
    pub head: Vector,
    /// Unit vector along the bore, from the crank toward the head.
    pub axis: Vector,
    /// Centre of the piston crown in the piston body's local frame.
    pub crown: Vector,
    pub bore: f64,
    pub stroke: f64,
    /// Combustion chamber volume in the head, beyond the bore (m³).
    pub chamber: f64,
    /// Cycle angle (degrees, 0 = firing TDC) at the moment the engine is assembled.
    pub phase: f64,
    pub intake: ValveSpec,
    pub exhaust: ValveSpec,
    pub throttle_d: f64,
    pub settings: Settings,
}

pub struct Engine {
    pub id: u32,
    pub piston: u32,
    pub crank_joint: u32,
    pub slider_joint: u32,
    pub head: Vector,
    pub axis: Vector,
    pub crown: Vector,
    pub area: f64,
    pub chamber: f64,
    pub gas: CylinderGas,
    /// The piston crown has reached the head (the engine is wrongly built).
    pub struck: bool,
    pub(crate) ip: usize,
    theta0: f64,
    phase0: f64,
    p_force: f64,
    v0: f64,
    phi0: f64,
}

impl Engine {
    pub(crate) fn new(id: u32, s: &EngineSpec, bodies: &[Body], joints: &[Joint], amb: &Ambient) -> Option<Engine> {
        let ip = bodies.iter().position(|b| b.id == s.piston)?;
        let crank = joints.iter().find(|j| j.id == s.crank_joint)?;
        let area = 0.25 * PI * s.bore * s.bore;
        let geo = Geometry {
            bore: s.bore,
            stroke: s.stroke,
            displacement: area * s.stroke,
            throttle_d: s.throttle_d,
            manifold: (1.2 * area * s.stroke).max(5e-5),
        };
        let mut e = Engine {
            id,
            piston: s.piston,
            crank_joint: s.crank_joint,
            slider_joint: s.slider_joint,
            head: s.head,
            axis: s.axis.normalize(),
            crown: s.crown,
            area,
            chamber: s.chamber,
            gas: CylinderGas::new(geo, s.intake, s.exhaust, s.settings, 1e-6, amb.pressure_pa, amb.temperature_k),
            struck: false,
            ip,
            theta0: crank.value,
            phase0: s.phase,
            p_force: amb.pressure_pa,
            v0: 0.0,
            phi0: s.phase,
        };
        let v = e.volume(bodies);
        e.gas = CylinderGas::new(geo, s.intake, s.exhaust, s.settings, v, amb.pressure_pa, amb.temperature_k);
        e.v0 = v;
        Some(e)
    }

    /// Cylinder volume from where the piston crown actually is.
    pub fn volume(&mut self, bodies: &[Body]) -> f64 {
        let b = &bodies[self.ip];
        let crown = b.x + b.q * self.crown;
        let d = (self.head - crown).dot(self.axis);
        if d < 0.0 {
            self.struck = true;
        }
        self.chamber + self.area * d.max(0.0)
    }

    /// Cycle angle in degrees, continuous (not wrapped), from the crank hinge.
    pub fn phase(&self, joints: &[Joint]) -> f64 {
        let v = joints.iter().find(|j| j.id == self.crank_joint).map_or(self.theta0, |j| j.value);
        self.phase0 + (v - self.theta0).to_degrees()
    }

    pub fn crank_rate(&self, joints: &[Joint]) -> f64 {
        joints.iter().find(|j| j.id == self.crank_joint).map_or(0.0, |j| j.rate)
    }

    pub(crate) fn before_substep(&mut self, bodies: &mut [Body], joints: &mut [Joint], amb: &Ambient) {
        if self.ip == WORLD {
            return;
        }
        let p = self.gas.p();
        // The pressure where the piston is now: with the solver's predict step this is
        // Störmer–Verlet, which keeps the gas spring's energy (scenario 012).
        self.p_force = p;
        let f = (self.p_force - amb.pressure_pa) * self.area;
        bodies[self.ip].f_ext -= self.axis * f;
        let ring = if self.gas.s.ideal { 0.0 } else { RING_MU * (p - amb.pressure_pa).max(0.0) * PI * self.gas.geo.bore * RING_FACE };
        if let Some(j) = joints.iter_mut().find(|j| j.id == self.slider_joint) {
            j.brake = ring;
        }
        self.v0 = self.volume(bodies);
        self.phi0 = self.phase(joints);
    }

    pub(crate) fn after_substep(&mut self, bodies: &[Body], joints: &[Joint], amb: &Ambient, h: f64) {
        if self.ip == WORLD {
            return;
        }
        let v1 = self.volume(bodies);
        let phi1 = self.phase(joints);
        let w = self.crank_rate(joints);
        self.gas.advance(h, self.v0, v1, self.phi0, phi1, w, amb.pressure_pa, amb.temperature_k);
    }

    /// Cycle angle 0–720°.
    pub fn cycle_angle(&self, joints: &[Joint]) -> f64 {
        self.phase(joints).rem_euclid(fo_thermo::CYCLE_DEG)
    }
}
