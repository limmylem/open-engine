//! One cylinder of a four-stroke spark-ignition engine, with its intake system.
//!
//! Cycle angle φ runs 0–720° and is 0 at firing top dead centre (TDC): power
//! stroke 0–180°, exhaust 180–360°, intake 360–540°, compression 540–720°.

use crate::flow::orifice;
use crate::fuel::{wiebe, Fuel};
use crate::gas::{fractions, Comp, Model, AIR, BURNED, FUEL, N};
use std::f64::consts::PI;

pub const CYCLE_DEG: f64 = 720.0;
/// Cycle statistics run from one bottom dead centre after expansion to the next, so one
/// cycle holds a charge's exhaust-free life: intake, compression, spark, burn, expansion.
pub const CYCLE_START: f64 = 180.0;
/// Conductance from the walls' gas-side skin into the castings, W/K, for 196 cc.
const SKIN_CONDUCTANCE: f64 = 60.0;
/// Share of the petrol that evaporates on stone-cold metal, and the port temperature (K) at which it all does.
const COLD_VAPOUR: f64 = 0.45;
const WARM_PORT: f64 = 340.0;
/// Governor: the speed band from wide open to shut, as a share of the governed speed
/// (small engines' governors droop 5–10 %); the flyweights' response time, s, which also
/// averages out the single's speed ripple within a cycle; the dashpot, s of lead on the
/// speed's rate of change, which keeps the governor from hunting; the linkage and plate's
/// lag, s; and the plate's stop at idle (it never shuts completely, so the engine can't
/// stall itself).
pub const GOV_DROOP: f64 = 0.08;
pub const GOV_SENSE: f64 = 0.03;
pub const GOV_DASHPOT: f64 = 0.1;
pub const GOV_LAG: f64 = 0.04;
pub const GOV_IDLE_PLATE: f64 = 0.03;
/// The share of the fuel that can burn which does (Heywood §7.6: crevices and wall quench).
const COMBUSTION_COMPLETENESS: f64 = 0.95;
/// Discharge coefficients of a poppet valve's curtain and of a throttle body.
const CD_VALVE: f64 = 0.6;
const CD_THROTTLE: f64 = 0.8;
/// Exhaust back pressure over ambient through a muffler and through an open port, and the
/// temperature of gas that flows back from the pipe.
const EXHAUST_BACK: f64 = 1.03;
const EXHAUST_OPEN: f64 = 1.005;
const EXHAUST_T: f64 = 800.0;

#[derive(Clone, Copy, Debug)]
pub struct ValveSpec {
    /// Valve head diameter, m.
    pub d: f64,
    /// Peak lift, m.
    pub lift: f64,
    /// Opening and closing, cycle degrees.
    pub open: f64,
    pub close: f64,
}

impl ValveSpec {
    /// Lift at cycle angle φ: a smooth cam profile, full at mid-duration.
    pub fn lift_at(&self, phi: f64) -> f64 {
        let dur = (self.close - self.open).rem_euclid(CYCLE_DEG);
        if self.lift <= 0.0 || dur <= 0.0 {
            return 0.0;
        }
        let x = (phi - self.open).rem_euclid(CYCLE_DEG) / dur;
        if x >= 1.0 {
            return 0.0;
        }
        let s = (PI * x).sin();
        self.lift * (1.0 - (1.0 - s) * (1.0 - s))
    }

    /// Effective flow area: discharge coefficient × the smaller of curtain and port area.
    pub fn area(&self, lift: f64) -> f64 {
        if lift <= 0.0 {
            return 0.0;
        }
        let curtain = PI * self.d * lift;
        let port = 0.25 * PI * (0.88 * self.d).powi(2);
        CD_VALVE * curtain.min(port)
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Geometry {
    pub bore: f64,
    pub stroke: f64,
    /// Swept volume, m³.
    pub displacement: f64,
    /// Throttle bore, m.
    pub throttle_d: f64,
    /// Intake manifold volume, m³.
    pub manifold: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Settings {
    /// Throttle opening, 0–1.
    pub throttle: f64,
    /// Carburettor mixture, air–fuel ratio by mass.
    pub afr: f64,
    /// Spark advance, degrees before TDC.
    pub advance: f64,
    pub ignition: bool,
    pub spark_plug: bool,
    pub carb: bool,
    /// Ignition cuts above this crank speed (rad/s); 0 = no limiter.
    pub rev_limit: f64,
    /// Initial cylinder wall temperature, K (the walls then warm up and cool down).
    pub wall_t: f64,
    /// Choke: richens the carburettor's mixture for starting.
    pub choke: bool,
    /// A muffler on the exhaust port (some back pressure) rather than an open port.
    pub muffler: bool,
    /// Air-standard mode for validation: constant properties, no heat loss, a fixed burn time.
    pub ideal: bool,
    pub ideal_burn: f64,
    /// Governed speed, rad/s, or 0 for no governor. With a governor the throttle lever no
    /// longer opens the plate directly: it sets this speed, and flyweights on the camshaft
    /// close the plate as the engine reaches it (see `GOV_DROOP`, `GOV_LAG`).
    pub governor: f64,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            throttle: 1.0,
            afr: 13.5,
            advance: 20.0,
            ignition: true,
            spark_plug: true,
            carb: true,
            rev_limit: 4200.0 * PI / 30.0,
            wall_t: 293.15,
            choke: false,
            muffler: true,
            ideal: false,
            ideal_burn: 1e-3,
            governor: 0.0,
        }
    }
}

/// What happened over one full cycle (720°, firing TDC to firing TDC).
#[derive(Clone, Copy, Debug, Default)]
pub struct CycleStats {
    /// Net work the gas did on the piston, J.
    pub work: f64,
    pub fuel_burned: f64,
    pub heat_released: f64,
    pub heat_loss: f64,
    /// Contents at intake valve closing, kg.
    pub air_trapped: f64,
    pub fuel_trapped: f64,
    pub residual: f64,
    pub peak_p: f64,
    pub peak_deg: f64,
    pub fired: bool,
    pub misfire: bool,
    pub ex_mass: f64,
    pub ex_heat: f64,
    pub fuel_used: f64,
    pub duration: f64,
    /// Ignition delay and burn duration (0–100 %) at the speed of the spark, crank degrees.
    pub delay_deg: f64,
    pub burn_deg: f64,
}

struct Burn {
    t: f64,
    delay: f64,
    dur: f64,
    fuel: f64,
    done: f64,
}

pub struct CylinderGas {
    pub model: Model,
    pub fuel: Fuel,
    pub geo: Geometry,
    pub intake: ValveSpec,
    pub exhaust: ValveSpec,
    pub s: Settings,
    /// Fuel left in the tank, kg.
    pub tank: f64,
    /// Cylinder contents, internal energy (J) and volume (m³).
    pub cyl: Comp,
    pub u: f64,
    pub v: f64,
    /// Intake manifold contents and internal energy.
    pub man: Comp,
    pub man_u: f64,
    burn: Option<Burn>,
    ivc: (f64, f64, f64),
    pub lift_in: f64,
    pub lift_ex: f64,
    /// Fraction of this cycle's charge burned so far.
    pub xb: f64,
    /// Fuel drawn from the tank, kg/s (smoothed).
    pub fuel_rate: f64,
    /// Where the throttle plate actually is, 0–1: the lever's setting, or the governor's.
    pub plate: f64,
    /// The speed the governor's flyweights feel, rad/s: the crank's, averaged over their inertia.
    pub sensed: f64,
    /// Temperature of the walls' gas-side skin, K: heated by the gas, it warms within seconds.
    pub wall: f64,
    /// Temperature of the cylinder and head castings, K: fed by the skin, cooled by the fins,
    /// it takes minutes to warm up. This is what a cylinder-head temperature gauge reads.
    pub wall_bulk: f64,
    pub cycle: CycleStats,
    pub last: CycleStats,
    pub cycles: u64,
    /// Pressure and volume at each degree of the cycle in progress, and of the last complete one.
    pub trace_p: Vec<f64>,
    pub trace_v: Vec<f64>,
    pub last_p: Vec<f64>,
    pub last_v: Vec<f64>,
}

impl CylinderGas {
    pub fn new(geo: Geometry, intake: ValveSpec, exhaust: ValveSpec, s: Settings, v: f64, amb_p: f64, amb_t: f64) -> Self {
        let model = if s.ideal { Model::IDEAL } else { Model::REAL };
        let air = |vol: f64| -> Comp { [amb_p * vol / (model.r(&[1.0, 0.0, 0.0]) * amb_t), 0.0, 0.0] };
        let cyl = air(v);
        let man = air(geo.manifold);
        let n = CYCLE_DEG as usize;
        CylinderGas {
            model,
            fuel: crate::fuel::GASOLINE,
            geo,
            intake,
            exhaust,
            s,
            tank: 1.0,
            u: model.energy(&cyl, amb_t),
            cyl,
            v,
            man_u: model.energy(&man, amb_t),
            man,
            burn: None,
            ivc: (amb_p, v, amb_t),
            lift_in: 0.0,
            lift_ex: 0.0,
            xb: 0.0,
            fuel_rate: 0.0,
            plate: s.throttle,
            sensed: 0.0,
            wall: s.wall_t,
            wall_bulk: s.wall_t,
            cycle: CycleStats::default(),
            last: CycleStats::default(),
            cycles: 0,
            trace_p: vec![0.0; n],
            trace_v: vec![0.0; n],
            last_p: vec![0.0; n],
            last_v: vec![0.0; n],
        }
    }

    pub fn mass(&self) -> f64 {
        Model::mass(&self.cyl)
    }
    pub fn t(&self) -> f64 {
        self.model.temperature(&self.cyl, self.u)
    }
    pub fn p(&self) -> f64 {
        self.mass() * self.model.r(&self.cyl) * self.t() / self.v.max(1e-9)
    }
    pub fn man_t(&self) -> f64 {
        self.model.temperature(&self.man, self.man_u)
    }
    pub fn man_p(&self) -> f64 {
        Model::mass(&self.man) * self.model.r(&self.man) * self.man_t() / self.geo.manifold
    }
    /// Air–fuel equivalence λ of the cylinder contents (∞ with no fuel).
    pub fn lambda(&self) -> f64 {
        if self.cyl[FUEL] <= 1e-12 {
            return f64::INFINITY;
        }
        self.cyl[AIR] / (self.cyl[FUEL] * self.fuel.afr)
    }
    pub fn burning(&self) -> bool {
        self.burn.is_some()
    }

    /// Advance the gas by `dt` while the cylinder volume goes from `v0` to `v1` and the
    /// cycle angle from `phi0` to `phi1` (degrees, continuous), with the crank turning at
    /// `omega` (rad/s). The gas does work ∫p·dV along its own path, sub-stepped finely.
    #[allow(clippy::too_many_arguments)]
    pub fn advance(&mut self, dt: f64, v0: f64, v1: f64, phi0: f64, phi1: f64, omega: f64, amb_p: f64, amb_t: f64) {
        self.v = v0;
        self.govern(dt, omega);
        let dphi = phi1 - phi0;
        let n = ((dphi.abs() / 0.5).ceil() as usize).clamp(2, 64);
        let ds = dt / n as f64;
        let dv = (v1 - v0) / n as f64;
        let mut gas_work = 0.0;
        for k in 0..n {
            let pa = phi0 + dphi * k as f64 / n as f64;
            let pb = phi0 + dphi * (k + 1) as f64 / n as f64;
            self.events(pa, pb, omega);
            let phase = (0.5 * (pa + pb)).rem_euclid(CYCLE_DEG);
            self.lift_in = self.intake.lift_at(phase);
            self.lift_ex = self.exhaust.lift_at(phase);
            self.flows(ds, amb_p, amb_t);
            self.combust(ds);
            if !self.s.ideal {
                self.heat_loss(ds, omega);
                self.cool_walls(ds, omega, amb_t);
            }
            // Work on the piston by the trapezoid rule, iterated (implicit): the error per
            // step is third order, so the gas holds its adiabat over thousands of cycles.
            let (u0, pa) = (self.u, self.p());
            self.v += dv;
            let mut w = pa * dv;
            for _ in 0..3 {
                self.u = (u0 - w).max(1e-9);
                w = 0.5 * (pa + self.p()) * dv;
            }
            self.u = (u0 - w).max(1e-9);
            gas_work += w;
            let p = self.p();
            let i = (phase as usize).min(CYCLE_DEG as usize - 1);
            self.trace_p[i] = p;
            self.trace_v[i] = self.v;
            if p > self.cycle.peak_p {
                self.cycle.peak_p = p;
                self.cycle.peak_deg = phase;
            }
            self.cycle.duration += ds;
        }
        self.v = v1;
        self.cycle.work += gas_work;
        if !(self.u.is_finite() && self.p().is_finite() && self.man_u.is_finite() && self.wall.is_finite() && self.wall_bulk.is_finite()) {
            self.recover(amb_p, amb_t);
        }
    }

    /// The gas state went non-finite (a mechanism tore itself apart, say): refill the cylinder
    /// with fresh air at ambient rather than poison everything that reads it. Fuel in the tank,
    /// the cycle count and the settings stay.
    fn recover(&mut self, amb_p: f64, amb_t: f64) {
        let v = if self.v.is_finite() && self.v > 0.0 { self.v } else { self.geo.displacement };
        let mut fresh = CylinderGas::new(self.geo, self.intake, self.exhaust, self.s, v, amb_p, amb_t);
        fresh.tank = self.tank;
        fresh.cycles = self.cycles;
        fresh.plate = if self.plate.is_finite() { self.plate } else { fresh.plate };
        *self = fresh;
    }

    /// Spark, intake closing, exhaust opening and the cycle boundary, crossed going forward.
    fn events(&mut self, pa: f64, pb: f64, omega: f64) {
        if pb <= pa {
            return;
        }
        let crossed = |e: f64| ((pb - e) / CYCLE_DEG).floor() > ((pa - e) / CYCLE_DEG).floor();
        if crossed(CYCLE_START) {
            self.end_cycle();
        }
        if crossed(self.exhaust.open) {
            // The exhaust valve opens: whatever has not burned leaves with the exhaust.
            self.burn = None;
        }
        if crossed(self.intake.close) {
            let (t, p) = (self.t(), self.p());
            self.ivc = (p, self.v, t);
            let m = self.mass().max(1e-12);
            self.cycle.air_trapped = self.cyl[AIR];
            self.cycle.fuel_trapped = self.cyl[FUEL];
            self.cycle.residual = self.cyl[BURNED] / m;
        }
        if crossed(CYCLE_DEG - self.s.advance) {
            self.spark(omega);
        }
    }

    fn end_cycle(&mut self) {
        self.last = self.cycle;
        self.cycle = CycleStats::default();
        std::mem::swap(&mut self.trace_p, &mut self.last_p);
        std::mem::swap(&mut self.trace_v, &mut self.last_v);
        self.trace_p.fill(0.0);
        self.trace_v.fill(0.0);
        self.cycles += 1;
    }

    fn spark(&mut self, omega: f64) {
        if !(self.s.ignition && self.s.spark_plug) {
            return;
        }
        if self.s.rev_limit > 0.0 && omega.abs() > self.s.rev_limit {
            return;
        }
        let fuel = self.cyl[FUEL];
        let air = self.cyl[AIR];
        if self.s.ideal {
            self.burn = Some(Burn { t: 0.0, delay: 0.0, dur: self.s.ideal_burn, fuel, done: 0.0 });
            self.cycle.fired = fuel > 0.0;
            return;
        }
        let m = self.mass().max(1e-12);
        let phi = if air > 0.0 { fuel * self.fuel.afr / air } else { 0.0 };
        let xr = self.cyl[BURNED] / m;
        let sl = self.fuel.laminar_flame_speed(phi, self.t(), self.p(), xr);
        if fuel < 1e-9 || self.fuel.base_flame_speed(phi) < 0.05 || sl < 0.03 {
            self.cycle.misfire = fuel >= 1e-9;
            return;
        }
        // Turbulence grows with piston speed, so the burn takes a similar crank angle at any speed.
        let sp = self.geo.stroke * omega.abs() / PI;
        let ut = 0.75 * sp;
        let st = sl + 6.85 * ut.powf(0.7) * sl.powf(0.3);
        let dur = (1.7 * 0.55 * self.geo.bore / st).clamp(4e-4, 0.08);
        let delay = (0.3e-3 * 0.77 / sl).min(4e-3);
        // Some of the charge hides in crevices (ring lands, the head gasket) and quenches at
        // the walls, so a few percent never burns; small engines lose more than large ones.
        self.burn = Some(Burn { t: 0.0, delay, dur, fuel: COMBUSTION_COMPLETENESS * fuel.min(air / self.fuel.afr), done: 0.0 });
        self.cycle.delay_deg = delay * omega.abs().to_degrees();
        self.cycle.burn_deg = dur * omega.abs().to_degrees();
        self.cycle.fired = true;
    }

    fn combust(&mut self, ds: f64) {
        let Some(b) = self.burn.as_mut() else {
            self.xb = 0.0;
            return;
        };
        b.t += ds;
        let x = wiebe((b.t - b.delay) / b.dur);
        let dx = x - b.done;
        if dx > 0.0 {
            let afr = self.fuel.afr;
            let dmf = (dx * b.fuel).min(self.cyl[FUEL]).min(self.cyl[AIR] / afr).max(0.0);
            self.cyl[FUEL] -= dmf;
            self.cyl[AIR] -= dmf * afr;
            self.cyl[BURNED] += dmf * (1.0 + afr);
            let q = dmf * self.fuel.lhv;
            self.u += q;
            self.cycle.fuel_burned += dmf;
            self.cycle.heat_released += q;
            b.done = x;
        }
        self.xb = x;
        if x >= 1.0 {
            self.burn = None;
        }
    }

    /// Woschni (1967): h = 3.26·B^−0.2·p^0.8·T^−0.55·w^0.8 (p in kPa), with the combustion term.
    fn heat_loss(&mut self, ds: f64, omega: f64) {
        let t = self.t();
        let p = self.p();
        let sp = self.geo.stroke * omega.abs() / PI;
        let open = self.lift_in > 0.0 || self.lift_ex > 0.0;
        let mut w = if open { 6.18 } else { 2.28 } * sp;
        if !open {
            let (p1, v1, t1) = self.ivc;
            if p1 > 0.0 && v1 > 0.0 {
                let p_mot = p1 * (v1 / self.v).powf(1.35);
                w += 3.24e-3 * self.geo.displacement * t1 / (p1 * v1) * (p - p_mot).max(0.0);
            }
        }
        let w = w.max(0.3);
        let b = self.geo.bore;
        let hc = 3.26 * b.powf(-0.2) * (p / 1000.0).powf(0.8) * t.powf(-0.55) * w.powf(0.8);
        let area = 0.5 * PI * b * b + 4.0 * self.v / b;
        let q = hc * area * (t - self.wall) * ds;
        // Never cool the gas past the wall in one step.
        let cap = (self.u - self.model.energy(&self.cyl, self.wall)).abs();
        if !(cap.is_finite() && q.is_finite()) {
            return;
        }
        let q = q.clamp(-cap, cap);
        self.u -= q;
        self.cycle.heat_loss += q;
        self.wall += q / self.skin_capacity();
    }

    /// Heat capacity of the cylinder, head and fins (aluminium, scaled with displacement), J/K.
    pub fn wall_capacity(&self) -> f64 {
        1.4e7 * self.geo.displacement
    }

    /// Heat capacity of the walls' gas-side skin (the chamber, crown side and ports), J/K.
    pub fn skin_capacity(&self) -> f64 {
        0.15 * self.wall_capacity()
    }

    /// Conduction from the skin into the castings, and finned air cooling of the castings,
    /// with the flywheel fan blowing harder as the engine speeds up.
    fn cool_walls(&mut self, ds: f64, omega: f64, amb_t: f64) {
        let scale = (self.geo.displacement / 1.96e-4).powf(2.0 / 3.0);
        let q = SKIN_CONDUCTANCE * scale * (self.wall - self.wall_bulk) * ds;
        self.wall -= q / self.skin_capacity();
        self.wall_bulk += q / self.wall_capacity();
        let rpm = omega.abs() * 30.0 / PI;
        let k = (2.0 + 0.0056 * rpm) * scale;
        self.wall_bulk -= k * (self.wall_bulk - amb_t) * ds / self.wall_capacity();
    }

    /// The share of the carburettor's petrol that evaporates into the air. On cold metal much
    /// of it stays liquid, wets the port walls and leaves unburned, so a cold engine runs lean
    /// unless it is choked; once the walls are hot, all of it evaporates.
    pub fn vaporised(&self) -> f64 {
        if self.s.ideal {
            return 1.0;
        }
        (COLD_VAPOUR + (1.0 - COLD_VAPOUR) * (self.wall - 293.0) / (WARM_PORT - 293.0)).clamp(COLD_VAPOUR, 1.0)
    }

    /// Move the throttle plate: straight to the lever, or, with a governor, toward the opening
    /// the flyweights call for. A proportional governor: wide open below the governed speed
    /// less the droop, shut at the governed speed, and lagging behind the speed by the time
    /// the flyweights and linkage take to move, with a dashpot that damps its hunting.
    fn govern(&mut self, dt: f64, omega: f64) {
        if self.s.governor <= 0.0 {
            self.plate = self.s.throttle;
            self.sensed = omega.abs();
            return;
        }
        let rate = (omega.abs() - self.sensed) / GOV_SENSE;
        self.sensed += (omega.abs() - self.sensed) * (dt / GOV_SENSE).min(1.0);
        let want = ((self.s.governor - self.sensed - GOV_DASHPOT * rate) / (GOV_DROOP * self.s.governor))
            .clamp(GOV_IDLE_PLATE, 1.0);
        self.plate += (want - self.plate) * (dt / GOV_LAG).min(1.0);
    }

    /// Throttle, intake valve and exhaust valve flows over one gas step.
    fn flows(&mut self, ds: f64, amb_p: f64, amb_t: f64) {
        let g = self.model;
        let air: Comp = [1.0, 0.0, 0.0];
        // 1. Ambient ↔ manifold through the throttle (and the carburettor's fuel jet).
        let a_full = 0.25 * PI * self.geo.throttle_d * self.geo.throttle_d;
        let a_th = if self.s.carb {
            CD_THROTTLE * a_full * (0.012 + 0.988 * self.plate.clamp(0.0, 1.0).powi(2))
        } else {
            // No carburettor: the intake port is open to the room.
            4.0 * a_full
        };
        let (mt, mp) = (self.man_t(), self.man_p());
        let mm = Model::mass(&self.man);
        if amb_p > mp {
            let m = orifice(a_th, amb_p, amb_t, g.r(&air), 1.4, mp) * ds;
            let mut mf = 0.0;
            if self.s.carb && self.tank > 0.0 && self.s.afr > 0.0 {
                let afr = if self.s.choke { 0.55 * self.s.afr } else { self.s.afr };
                mf = (m / afr).min(self.tank);
                self.tank -= mf;
            }
            let mv = mf * self.vaporised();
            self.man[AIR] += m;
            self.man[FUEL] += mv;
            self.man_u += g.enthalpy(&air, amb_t) * m + g.enthalpy(&[0.0, 1.0, 0.0], amb_t) * mv;
            self.cycle.fuel_used += mf;
            let rate = mf / ds;
            self.fuel_rate += (rate - self.fuel_rate) * (ds / 0.5).min(1.0);
        } else {
            let y = fractions(&self.man);
            let m = (orifice(a_th, mp, mt, g.r(&self.man), g.gamma(&self.man, mt), amb_p) * ds).min(0.3 * mm);
            self.take(true, m, y, g.enthalpy(&y, mt));
            self.fuel_rate -= self.fuel_rate * (ds / 0.5).min(1.0);
        }

        // 2. Manifold ↔ cylinder through the intake valve.
        let a_iv = self.intake.area(self.lift_in);
        if a_iv > 0.0 {
            let (mt, mp) = (self.man_t(), self.man_p());
            let (t, p) = (self.t(), self.p());
            if mp > p {
                let y = fractions(&self.man);
                let m = (orifice(a_iv, mp, mt, g.r(&self.man), g.gamma(&self.man, mt), p) * ds).min(0.3 * Model::mass(&self.man));
                let h = g.enthalpy(&y, mt);
                self.take(true, m, y, h);
                self.give(false, m, y, h);
            } else {
                let y = fractions(&self.cyl);
                let m = (orifice(a_iv, p, t, g.r(&self.cyl), g.gamma(&self.cyl, t), mp) * ds).min(0.3 * self.mass());
                let h = g.enthalpy(&y, t);
                self.take(false, m, y, h);
                self.give(true, m, y, h);
            }
        }

        // 3. Cylinder ↔ exhaust through the exhaust valve.
        let a_ev = self.exhaust.area(self.lift_ex);
        if a_ev > 0.0 {
            let (t, p) = (self.t(), self.p());
            let pe = amb_p * if self.s.muffler { EXHAUST_BACK } else { EXHAUST_OPEN };
            if p > pe {
                let y = fractions(&self.cyl);
                let m = (orifice(a_ev, p, t, g.r(&self.cyl), g.gamma(&self.cyl, t), pe) * ds).min(0.3 * self.mass());
                self.take(false, m, y, g.enthalpy(&y, t));
                self.cycle.ex_mass += m;
                self.cycle.ex_heat += m * t;
            } else {
                let y: Comp = [0.0, 0.0, 1.0];
                let m = orifice(a_ev, pe, EXHAUST_T, g.r(&y), g.gamma(&y, EXHAUST_T), p) * ds;
                self.give(false, m, y, g.enthalpy(&y, EXHAUST_T));
            }
        }
    }

    fn take(&mut self, manifold: bool, m: f64, y: Comp, h: f64) {
        let (c, u) = if manifold { (&mut self.man, &mut self.man_u) } else { (&mut self.cyl, &mut self.u) };
        for i in 0..N {
            c[i] = (c[i] - m * y[i]).max(0.0);
        }
        *u = (*u - m * h).max(1e-9);
    }

    fn give(&mut self, manifold: bool, m: f64, y: Comp, h: f64) {
        let (c, u) = if manifold { (&mut self.man, &mut self.man_u) } else { (&mut self.cyl, &mut self.u) };
        for i in 0..N {
            c[i] += m * y[i];
        }
        *u += m * h;
    }
}

