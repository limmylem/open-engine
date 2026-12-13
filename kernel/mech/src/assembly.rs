//! Building an engine on the bench, one part at a time.
//!
//! The player fits real parts in a real order: the crankcase bolts to the bench, the
//! crankshaft drops into its main bearings, the rod goes on the crank pin, the cylinder
//! bolts on, the piston slides into the bore on the rod's small end, the head closes the
//! cylinder, and the plug, carburettor, exhaust, tank and starter go on last. Each part
//! becomes the physics it stands for: bodies and joints for the moving parts, fixed
//! bodies for the castings, and the gas in the cylinder once the bore is sealed.
//!
//! Frame: the crank axis lies along world Z through `center`, and the cylinder points up
//! (+Y), the same layout as [`crate::rig`]. The flywheel and starter sit behind (−Z).

use crate::engine::EngineSpec;
use crate::joint::{JointKind, Motor};
use crate::mass::{crank_dims, rod_dims, CrankDims, PartShape, RodDims};
use crate::rig::{kinematics, RigSpec};
use crate::world::{Surface, World};
use fo_thermo::Settings;
use parry3d_f64::math::{Rotation, Vector};
use std::f64::consts::{FRAC_PI_2, PI};

pub const SLOTS: usize = 12;

/// A world position and orientation.
#[derive(Clone, Copy, Debug)]
pub struct Place {
    pub x: Vector,
    pub q: Rotation,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Slot {
    Crankcase = 0,
    Crankshaft = 1,
    Flywheel = 2,
    Rod = 3,
    Cylinder = 4,
    Piston = 5,
    Head = 6,
    SparkPlug = 7,
    Carburettor = 8,
    Exhaust = 9,
    FuelTank = 10,
    Starter = 11,
}

pub const ALL: [Slot; SLOTS] = [
    Slot::Crankcase,
    Slot::Crankshaft,
    Slot::Flywheel,
    Slot::Rod,
    Slot::Cylinder,
    Slot::Piston,
    Slot::Head,
    Slot::SparkPlug,
    Slot::Carburettor,
    Slot::Exhaust,
    Slot::FuelTank,
    Slot::Starter,
];

impl Slot {
    pub fn from_code(c: u32) -> Option<Slot> {
        ALL.get(c as usize).copied()
    }

    /// Parts that must already be fitted before this one can go on.
    pub fn needs(self) -> &'static [Slot] {
        use Slot::*;
        match self {
            Crankcase => &[],
            Crankshaft => &[Crankcase],
            Flywheel => &[Crankshaft],
            Rod => &[Crankshaft],
            Cylinder => &[Crankcase],
            Piston => &[Rod, Cylinder],
            Head => &[Cylinder],
            SparkPlug | Carburettor | Exhaust => &[Head],
            FuelTank => &[Carburettor],
            Starter => &[Flywheel],
        }
    }

    /// Moving parts are free bodies held by joints; the rest are bolted (fixed) castings.
    pub fn moves(self) -> bool {
        matches!(self, Slot::Crankshaft | Slot::Flywheel | Slot::Rod | Slot::Piston)
    }
}

/// Error codes across the WASM boundary.
pub const ERR_FITTED: i32 = 1;
pub const ERR_NEEDS: i32 = 2;
pub const ERR_NOT_FITTED: i32 = 3;
pub const ERR_HELD: i32 = 4;

/// What a part is when it lies loose: its collision shape, mass, and where that shape sits
/// in the engine frame once fitted (for the bolted parts).
#[derive(Clone, Copy, Debug)]
pub struct SlotInfo {
    pub shape: PartShape,
    pub mass: f64,
    /// Centre and orientation of the shape in the engine frame when fitted (bolted parts and the flywheel's centre).
    pub at: Vector,
    pub rot: Rotation,
}

#[derive(Clone, Copy, Debug)]
pub struct Geometry {
    pub r: f64,
    pub cd: CrankDims,
    pub rd: RodDims,
    pub rod_w: f64,
    /// Top of the crankcase (where the cylinder sits) and the head face, above the crank axis.
    pub deck: f64,
    pub head: f64,
    /// Bottom of the crankcase's mounting feet below the crank axis.
    pub base: f64,
    pub fly_r: f64,
    pub fly_h: f64,
    pub fly_z: f64,
}

pub struct Assembly {
    pub spec: RigSpec,
    pub center: Vector,
    pub geo: Geometry,
    pub fitted: [bool; SLOTS],
    /// Kernel body per slot (0 when not fitted).
    pub body: [u32; SLOTS],
    pub main: u32,
    pub big_end: u32,
    pub small_end: u32,
    pub slide: u32,
    pub weld: u32,
    pub engine: u32,
    /// The driver's controls, kept while the engine is apart.
    pub settings: Settings,
    pub brake: f64,
    pub starter: bool,
    /// Petrol in the tank, kg, while the tank is not feeding a running engine.
    pub fuel: f64,
}

/// Effective densities: real part masses spread over their simple collision shapes.
const STEEL: f64 = 7850.0;
const ALU: f64 = 2700.0;
const IRON: f64 = 7200.0;
pub const TANK_KG: f64 = 2.0;

impl Assembly {
    pub fn new(spec: RigSpec, center: Vector) -> Assembly {
        let r = 0.5 * spec.stroke;
        let cd = crank_dims(r, spec.rj, spec.lp);
        let rod_w = spec.lp - 0.002;
        let rd = rod_dims(cd.rp, rod_w);
        let (fly_r, fly_h) = spec.flywheel.unwrap_or((0.09, 0.022));
        let geo = Geometry {
            r,
            cd,
            rd,
            rod_w,
            deck: 0.060,
            head: r + spec.rod + spec.ch + spec.squish,
            base: -(fly_r + 0.015),
            fly_r,
            fly_h,
            fly_z: -(cd.half_len + 0.5 * fly_h),
        };
        let mut settings = spec.settings;
        settings.ignition = true;
        Assembly {
            spec,
            center,
            geo,
            fitted: [false; SLOTS],
            body: [0; SLOTS],
            main: 0,
            big_end: 0,
            small_end: 0,
            slide: 0,
            weld: 0,
            engine: 0,
            settings,
            brake: 0.0,
            starter: false,
            fuel: TANK_KG,
        }
    }

    pub fn crank_shape(&self) -> PartShape {
        PartShape::Crank { throw: self.geo.r, rj: self.spec.rj, lp: self.spec.lp }
    }
    pub fn rod_shape(&self) -> PartShape {
        PartShape::Rod { len: self.spec.rod, rp: self.geo.cd.rp, w: self.geo.rod_w }
    }
    pub fn piston_shape(&self) -> PartShape {
        PartShape::Piston { d: self.spec.bore - 0.0001, ch: self.spec.ch, rw: self.geo.rd.rs }
    }

    /// The loose form of each part and where it sits when fitted.
    pub fn info(&self, s: Slot) -> SlotInfo {
        let g = &self.geo;
        let id = Rotation::IDENTITY;
        let head_h = 0.042;
        let fin_r = 0.5 * self.spec.bore + 0.018;
        let (shape, mass, at, rot) = match s {
            Slot::Crankcase => {
                let h = g.deck - g.base;
                (PartShape::Block { x: 0.13, y: h, z: 0.084 }, 2.6, Vector::new(0.0, g.base + 0.5 * h, 0.0), id)
            }
            Slot::Crankshaft => {
                let sh = self.crank_shape();
                (sh, sh.mass_props(STEEL).mass, Vector::ZERO, id)
            }
            Slot::Flywheel => {
                let sh = PartShape::Cylinder { r: g.fly_r, h: g.fly_h };
                (sh, sh.mass_props(IRON).mass, Vector::new(0.0, 0.0, g.fly_z), Rotation::from_rotation_x(FRAC_PI_2))
            }
            Slot::Rod => {
                let sh = self.rod_shape();
                (sh, sh.mass_props(STEEL).mass, Vector::ZERO, id)
            }
            Slot::Piston => {
                let sh = self.piston_shape();
                (sh, sh.mass_props(ALU).mass, Vector::ZERO, id)
            }
            Slot::Cylinder => {
                let h = g.head - g.deck;
                (PartShape::Cylinder { r: fin_r, h }, 1.3, Vector::new(0.0, g.deck + 0.5 * h, 0.0), id)
            }
            Slot::Head => (PartShape::Block { x: 0.11, y: head_h, z: 0.10 }, 0.9, Vector::new(0.0, g.head + 0.5 * head_h, 0.0), id),
            Slot::SparkPlug => (PartShape::Cylinder { r: 0.0105, h: 0.06 }, 0.045, Vector::new(0.0, g.head + head_h + 0.01, 0.026), id),
            Slot::Carburettor => (PartShape::Block { x: 0.075, y: 0.06, z: 0.06 }, 0.35, Vector::new(-0.0925, g.head + 0.004, 0.0), id),
            Slot::Exhaust => (
                PartShape::Cylinder { r: 0.032, h: 0.10 },
                0.6,
                Vector::new(0.105, g.head - 0.004, 0.0),
                Rotation::from_rotation_z(FRAC_PI_2),
            ),
            Slot::FuelTank => (PartShape::Block { x: 0.13, y: 0.065, z: 0.11 }, 0.7, Vector::new(-0.10, g.head + head_h + 0.06, -0.005), id),
            // Beside the crankcase, its pinion reaching back to the flywheel's ring gear.
            Slot::Starter => (
                PartShape::Cylinder { r: 0.024, h: 0.045 },
                1.1,
                Vector::new(0.09, -0.062, -0.0225),
                Rotation::from_rotation_x(FRAC_PI_2),
            ),
        };
        SlotInfo { shape, mass, at, rot }
    }

    /// Density that gives a loose part its real mass on its collision shape.
    pub fn density(&self, s: Slot) -> f64 {
        let i = self.info(s);
        i.mass / i.shape.mass_props(1.0).volume
    }

    pub fn is_fitted(&self, s: Slot) -> bool {
        self.fitted[s as usize]
    }

    /// The first part this one still needs, if any.
    pub fn missing(&self, s: Slot) -> Option<Slot> {
        s.needs().iter().copied().find(|n| !self.is_fitted(*n))
    }

    /// The first fitted part that is held on by this one, if any.
    pub fn holding(&self, s: Slot) -> Option<Slot> {
        ALL.iter().copied().find(|o| self.is_fitted(*o) && o.needs().contains(&s))
    }

    /// Crank angle from TDC, radians, from where the crankshaft actually is.
    pub fn crank_angle(&self, w: &World) -> f64 {
        match w.body(self.body[Slot::Crankshaft as usize]) {
            Some(b) => 2.0 * b.q.z.atan2(b.q.w),
            None => 0.0,
        }
    }

    /// Where a part's body goes when it is fitted now (world pose of its centre of mass or shape centre).
    pub fn socket(&self, w: &World, s: Slot) -> Place {
        let c = self.center;
        let alpha = self.crank_angle(w);
        let (pin, wrist, beta) = kinematics(self.geo.r, self.spec.rod, alpha);
        match s {
            Slot::Crankshaft => Place { x: c, q: Rotation::IDENTITY },
            Slot::Flywheel => {
                let i = self.info(s);
                Place { x: c + i.at, q: Rotation::from_rotation_z(alpha) * i.rot }
            }
            Slot::Rod => {
                let q = Rotation::from_rotation_z(beta);
                Place { x: c + pin + q * Vector::from_array(self.rod_shape().mass_props(1.0).com), q }
            }
            Slot::Piston => Place { x: c + wrist + Vector::from_array(self.piston_shape().mass_props(1.0).com), q: Rotation::IDENTITY },
            _ => {
                let i = self.info(s);
                Place { x: c + i.at, q: i.rot }
            }
        }
    }

    /// Fit a part. Returns 0, or an error code (already fitted, or a part it needs is missing).
    pub fn install(&mut self, w: &mut World, s: Slot) -> i32 {
        if self.is_fitted(s) {
            return ERR_FITTED;
        }
        if self.missing(s).is_some() {
            return ERR_NEEDS;
        }
        let c = self.center;
        let g = self.geo;
        let group = self.spec.group;
        let z = Vector::Z;
        let at = self.socket(w, s);
        let steel = Surface::default();
        let id = match s {
            Slot::Crankshaft => {
                let id = w.add_part(self.crank_shape(), STEEL, steel, at.x, at.q).0;
                w.set_group(id, group);
                self.main = w.add_joint(JointKind::Hinge, 0, id, c, z);
                if let Some(j) = w.joint_mut(self.main) {
                    // Main bearings, camshaft, valve springs and oil splash (see rig.rs).
                    j.friction = 0.25;
                    j.friction_load = 1.0e-4;
                    j.damping = 1.0e-3;
                }
                id
            }
            Slot::Flywheel => {
                let id = w.add_part(self.info(s).shape, IRON, steel, at.x, at.q).0;
                w.set_group(id, group);
                self.weld = w.add_joint(JointKind::Weld, self.body[Slot::Crankshaft as usize], id, c - z * g.cd.half_len, z);
                id
            }
            Slot::Rod => {
                let id = w.add_part(self.rod_shape(), STEEL, steel, at.x, at.q).0;
                w.set_group(id, group);
                let alpha = self.crank_angle(w);
                let (pin, _, _) = kinematics(g.r, self.spec.rod, alpha);
                self.big_end = w.add_joint(JointKind::Hinge, self.body[Slot::Crankshaft as usize], id, c + pin, z);
                if let Some(j) = w.joint_mut(self.big_end) {
                    j.friction_load = 5.0e-5;
                }
                id
            }
            Slot::Piston => {
                // Stand the rod up on the crank pin where the bore will hold it, then slide the
                // piston into the bore over the small end.
                self.hold_still(w);
                let rod = self.socket(w, Slot::Rod);
                w.set_state(self.body[Slot::Rod as usize], rod.x, rod.q, Vector::ZERO, Vector::ZERO);
                let id = w.add_part(self.piston_shape(), ALU, steel, at.x, at.q).0;
                w.set_group(id, group);
                let alpha = self.crank_angle(w);
                let (_, wrist, _) = kinematics(g.r, self.spec.rod, alpha);
                let wrist = c + wrist;
                self.small_end = w.add_joint(JointKind::Hinge, self.body[Slot::Rod as usize], id, wrist, z);
                self.slide = w.add_joint(JointKind::Slider, 0, id, wrist, Vector::Y);
                let hi = (c.y + g.head - self.spec.ch - 0.0002) - wrist.y;
                if let Some(j) = w.joint_mut(self.small_end) {
                    j.friction_load = 5.0e-5;
                }
                if let Some(j) = w.joint_mut(self.slide) {
                    j.limits = Some((-1.0, hi));
                    // Ring tension and the oil film on the skirt.
                    j.friction = 20.0;
                    j.damping = 3.0;
                }
                id
            }
            _ => {
                let i = self.info(s);
                w.add_fixture(i.shape, at.x, at.q, Surface { mu_static: 0.45, mu_dynamic: 0.35, restitution: 0.2, rolling: 0.0008 }, group)
            }
        };
        if id == 0 {
            return ERR_NEEDS;
        }
        self.fitted[s as usize] = true;
        self.body[s as usize] = id;
        self.refresh(w);
        0
    }

    /// Take a part off. Returns its world pose when it came off, or an error code.
    pub fn remove(&mut self, w: &mut World, s: Slot) -> Result<Place, i32> {
        if !self.is_fitted(s) {
            return Err(ERR_NOT_FITTED);
        }
        if self.holding(s).is_some() {
            return Err(ERR_HELD);
        }
        let id = self.body[s as usize];
        let pose = w.body(id).map(|b| Place { x: b.x, q: b.q }).unwrap_or(Place { x: self.center, q: Rotation::IDENTITY });
        if s == Slot::FuelTank {
            if let Some(e) = w.engine(self.engine) {
                self.fuel = e.gas.tank;
            }
        }
        // Removing a body takes its joints and any engine built on it with it.
        w.remove(id);
        self.fitted[s as usize] = false;
        self.body[s as usize] = 0;
        match s {
            Slot::Crankshaft => self.main = 0,
            Slot::Flywheel => self.weld = 0,
            Slot::Rod => self.big_end = 0,
            Slot::Piston => {
                self.small_end = 0;
                self.slide = 0;
            }
            Slot::Starter => self.starter = false,
            _ => {}
        }
        if w.engine(self.engine).is_none() {
            self.engine = 0;
        }
        self.refresh(w);
        Ok(pose)
    }

    /// Stop the crank train (before re-posing parts on it).
    fn hold_still(&self, w: &mut World) {
        for s in [Slot::Crankshaft, Slot::Flywheel, Slot::Rod] {
            let id = self.body[s as usize];
            if let Some(b) = w.body(id) {
                let (x, q) = (b.x, b.q);
                w.set_state(id, x, q, Vector::ZERO, Vector::ZERO);
            }
        }
    }

    /// Build or tear down the gas in the cylinder, and pass the controls and fitted
    /// accessories through to it and to the crank.
    pub fn refresh(&mut self, w: &mut World) {
        let sealed = self.is_fitted(Slot::Head) && self.is_fitted(Slot::Piston);
        if !sealed && self.engine != 0 {
            if let Some(e) = w.engine(self.engine) {
                if self.is_fitted(Slot::FuelTank) {
                    self.fuel = e.gas.tank;
                }
            }
            w.remove_engine(self.engine);
            self.engine = 0;
        }
        if sealed && self.engine == 0 {
            let alpha = self.crank_angle(w);
            let piston_com = Vector::from_array(self.piston_shape().mass_props(1.0).com);
            let spec = EngineSpec {
                piston: self.body[Slot::Piston as usize],
                crank_joint: self.main,
                slider_joint: self.slide,
                head: self.center + Vector::Y * self.geo.head,
                axis: Vector::Y,
                crown: Vector::new(0.0, self.spec.ch, 0.0) - piston_com,
                bore: self.spec.bore,
                stroke: self.spec.stroke,
                chamber: self.spec.chamber,
                // The cam is timed so that TDC at assembly is the top of the exhaust stroke:
                // the first stroke the starter turns draws in a charge.
                phase: alpha.to_degrees().rem_euclid(360.0) + 360.0,
                intake: self.spec.intake,
                exhaust: self.spec.exhaust,
                throttle_d: self.spec.throttle_d,
                settings: self.settings,
            };
            self.engine = w.add_engine(&spec);
            if let Some(e) = w.engine_mut(self.engine) {
                e.gas.tank = 0.0;
            }
        }
        let mut s = self.settings;
        s.spark_plug = self.is_fitted(Slot::SparkPlug);
        s.carb = self.is_fitted(Slot::Carburettor);
        s.muffler = self.is_fitted(Slot::Exhaust);
        let tank = self.is_fitted(Slot::FuelTank);
        if let Some(e) = w.engine_mut(self.engine) {
            e.gas.s.throttle = s.throttle;
            e.gas.s.afr = s.afr;
            e.gas.s.advance = s.advance;
            e.gas.s.ignition = s.ignition;
            e.gas.s.choke = s.choke;
            e.gas.s.rev_limit = s.rev_limit;
            e.gas.s.spark_plug = s.spark_plug;
            e.gas.s.carb = s.carb;
            e.gas.s.muffler = s.muffler;
            // The tank feeds the carburettor only while both are on.
            if tank && s.carb && e.gas.tank == 0.0 && self.fuel > 0.0 {
                e.gas.tank = self.fuel;
                self.fuel = 0.0;
            } else if !(tank && s.carb) && e.gas.tank > 0.0 {
                self.fuel += e.gas.tank;
                e.gas.tank = 0.0;
            }
        }
        if !self.is_fitted(Slot::Starter) {
            self.starter = false;
        }
        let (starter, brake) = (self.starter, self.brake);
        if let Some(j) = w.joint_mut(self.main) {
            j.motor = if starter { Some(Motor { speed: 400.0 * PI / 30.0, max: 40.0, one_way: true }) } else { None };
            j.brake = brake;
        }
        if self.main != 0 {
            w.wake_joint(self.main);
        }
    }

    /// Fuel on board, kg: in the running engine's tank, or waiting in the tank.
    pub fn fuel_left(&self, w: &World) -> f64 {
        self.fuel + w.engine(self.engine).map_or(0.0, |e| e.gas.tank)
    }

    pub fn refuel(&mut self, w: &mut World, kg: f64) {
        let have = self.fuel_left(w);
        let add = (TANK_KG.min(have + kg.max(0.0)) - have).max(0.0);
        match w.engine_mut(self.engine) {
            Some(e) if e.gas.tank > 0.0 => e.gas.tank += add,
            _ => self.fuel += add,
        }
        self.refresh(w);
    }

    /// Forget every part (the world was cleared under us).
    pub fn reset(&mut self) {
        self.fitted = [false; SLOTS];
        self.body = [0; SLOTS];
        self.main = 0;
        self.big_end = 0;
        self.small_end = 0;
        self.slide = 0;
        self.weld = 0;
        self.engine = 0;
        self.starter = false;
        self.brake = 0.0;
        self.fuel = TANK_KG;
    }

    /// A removed body was taken out of the world from outside (e.g. the player deleted a fitted
    /// part): drop it and everything that depended on it.
    pub fn forget_missing(&mut self, w: &mut World) {
        loop {
            let gone = ALL.iter().copied().find(|s| self.is_fitted(*s) && w.body(self.body[*s as usize]).is_none());
            let Some(s) = gone else { break };
            self.fitted[s as usize] = false;
            self.body[s as usize] = 0;
            // Anything held by it comes off too.
            while let Some(h) = self.holding(s) {
                let id = self.body[h as usize];
                w.remove(id);
                self.fitted[h as usize] = false;
                self.body[h as usize] = 0;
            }
        }
        if w.engine(self.engine).is_none() {
            self.engine = 0;
        }
        if !self.is_fitted(Slot::Crankshaft) {
            self.main = 0;
        }
        self.refresh(w);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_all(w: &mut World) -> Assembly {
        let mut a = Assembly::new(RigSpec::bench_single(Vector::ZERO), Vector::new(0.0, 1.0, 0.0));
        for s in ALL {
            assert_eq!(a.install(w, s), 0, "fitting {s:?}");
        }
        a
    }

    #[test]
    fn order_is_enforced() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = Assembly::new(RigSpec::bench_single(Vector::ZERO), Vector::new(0.0, 1.0, 0.0));
        assert_eq!(a.install(&mut w, Slot::Piston), ERR_NEEDS);
        assert_eq!(a.missing(Slot::Piston), Some(Slot::Rod));
        assert_eq!(a.install(&mut w, Slot::Crankcase), 0);
        assert_eq!(a.install(&mut w, Slot::Crankcase), ERR_FITTED);
        assert_eq!(a.install(&mut w, Slot::Crankshaft), 0);
        assert_eq!(a.remove(&mut w, Slot::Crankcase).err(), Some(ERR_HELD));
        assert!(a.remove(&mut w, Slot::Crankshaft).is_ok());
        assert!(a.remove(&mut w, Slot::Crankcase).is_ok());
    }

    #[test]
    fn built_engine_starts_and_runs() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = build_all(&mut w);
        assert!(a.engine != 0);
        assert!(a.fuel_left(&w) > 1.9);
        // Cold: choke it, crank it, let it run, then open up.
        a.settings.choke = true;
        a.settings.throttle = 0.15;
        a.starter = true;
        a.refresh(&mut w);
        w.step(2000);
        a.starter = false;
        a.refresh(&mut w);
        w.step(6000);
        a.settings.choke = false;
        a.settings.throttle = 1.0;
        a.refresh(&mut w);
        w.step(4000);
        let rpm = w.joint(a.main).unwrap().rate * 30.0 / PI;
        assert!(rpm > 2000.0, "running at {rpm:.0} rpm");
        // Ignition off: it stops.
        a.settings.ignition = false;
        a.refresh(&mut w);
        w.step(12000);
        let rpm = w.joint(a.main).unwrap().rate.abs() * 30.0 / PI;
        assert!(rpm < 50.0, "still turning at {rpm:.0} rpm");
    }

    #[test]
    fn cold_without_choke_will_not_start() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = build_all(&mut w);
        a.starter = true;
        a.refresh(&mut w);
        w.step(3000);
        a.starter = false;
        a.refresh(&mut w);
        w.step(4000);
        let rpm = w.joint(a.main).unwrap().rate.abs() * 30.0 / PI;
        assert!(rpm < 50.0, "started cold without the choke ({rpm:.0} rpm)");
    }

    #[test]
    fn no_plug_no_run() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = build_all(&mut w);
        assert!(a.remove(&mut w, Slot::SparkPlug).is_ok());
        a.settings.choke = true;
        a.starter = true;
        a.refresh(&mut w);
        w.step(2000);
        a.starter = false;
        a.refresh(&mut w);
        w.step(4000);
        let rpm = w.joint(a.main).unwrap().rate.abs() * 30.0 / PI;
        assert!(rpm < 50.0, "turning at {rpm:.0} rpm without a plug");
    }
}
