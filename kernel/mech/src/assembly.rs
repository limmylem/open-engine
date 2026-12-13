//! Building an engine on the bench, one part at a time.
//!
//! The player fits real parts in a real order: the crankcase bolts to the bench, the
//! crankshaft drops into its main bearings, the rods go on the crank pins, the cylinders
//! bolt on, the pistons slide into the bores on the rods' small ends, the heads close the
//! cylinders, and the plugs, carburettors, exhausts, tank and starter go on last. Each part
//! becomes the physics it stands for: bodies and joints for the moving parts, fixed
//! bodies for the castings, and the gas in a cylinder once its bore is sealed.
//!
//! The engine is built to a [`Design`]: a single, or a twin with its cylinders inline,
//! in a V or flat. A twin has one of each per-cylinder part (rod, cylinder, piston, head,
//! plug, carburettor, exhaust) for each cylinder, and shares the rest.
//!
//! Frame: the crank axis lies along world Z through `center`. Each cylinder's parts are
//! laid out for an upright cylinder, then turned and shifted into place by its
//! [`CylFrame`]. The flywheel and starter sit behind (−Z).

use crate::design::{CylFrame, Design, Layout, FIN};
use crate::engine::EngineSpec;
use crate::joint::{JointKind, Motor};
use crate::mass::{crank_dims, rod_dims, CrankDims, PartShape, RodDims};
use crate::rig::{kinematics, RigSpec};
use crate::world::{Surface, World};
use fo_thermo::Settings;
use parry3d_f64::math::{Rotation, Vector};
use std::f64::consts::{FRAC_PI_2, PI};

/// Kinds of part, and the most cylinders an engine has.
pub const KINDS: usize = 12;
pub const MAX_CYL: usize = 2;
/// Part codes: kind + KINDS × cylinder.
pub const CODES: usize = KINDS * MAX_CYL;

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

pub const ALL: [Slot; KINDS] = [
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
    /// Parts of this kind that must already be fitted before it can go on.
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

    /// A twin has one of these per cylinder.
    pub fn per_cylinder(self) -> bool {
        matches!(self, Slot::Rod | Slot::Cylinder | Slot::Piston | Slot::Head | Slot::SparkPlug | Slot::Carburettor | Slot::Exhaust)
    }
}

/// One part of the kit: a kind, on a cylinder (0 for shared parts).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Part {
    pub kind: Slot,
    pub cyl: usize,
}

impl Part {
    pub const fn new(kind: Slot, cyl: usize) -> Part {
        Part { kind, cyl }
    }

    pub fn code(self) -> usize {
        self.kind as usize + KINDS * self.cyl
    }

    pub fn from_code(c: u32) -> Option<Part> {
        let kind = ALL[c as usize % KINDS];
        let cyl = c as usize / KINDS;
        if cyl >= MAX_CYL || (cyl > 0 && !kind.per_cylinder()) {
            return None;
        }
        Some(Part { kind, cyl })
    }

    /// Parts that must already be fitted before this one can go on. A twin's per-cylinder
    /// parts need their own cylinder's parts; the fuel tank needs the first carburettor.
    pub fn needs(self) -> Vec<Part> {
        self.kind.needs().iter().map(|n| Part::new(*n, if n.per_cylinder() && self.kind.per_cylinder() { self.cyl } else { 0 })).collect()
    }
}

/// Shorthand for a part on the first cylinder (or a shared part).
pub const fn p0(kind: Slot) -> Part {
    Part::new(kind, 0)
}

/// Error codes across the WASM boundary.
pub const ERR_FITTED: i32 = 1;
pub const ERR_NEEDS: i32 = 2;
pub const ERR_NOT_FITTED: i32 = 3;
pub const ERR_HELD: i32 = 4;
pub const ERR_NO_SUCH_PART: i32 = 5;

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
    /// Top of the crankcase (where a cylinder sits) and the head face, from the crank axis
    /// along the bore.
    pub deck: f64,
    pub head: f64,
    /// Bottom of the crankcase's mounting feet below the crank axis.
    pub base: f64,
    pub fly_r: f64,
    pub fly_h: f64,
    pub fly_z: f64,
    /// Half the crankshaft's length, and the radius its webs sweep.
    pub half_len: f64,
    pub sweep: f64,
    /// Scale of the cylinder's parts against the bench single (bore ratio), and of its
    /// carburettor (by the air it breathes).
    pub k: f64,
    pub kc: f64,
    pub head_h: f64,
}

pub struct Assembly {
    pub design: Design,
    /// One cylinder's spec.
    pub spec: RigSpec,
    pub frames: Vec<CylFrame>,
    pub center: Vector,
    pub geo: Geometry,
    pub fitted: [bool; CODES],
    /// Kernel body per part code (0 when not fitted).
    pub body: [u32; CODES],
    pub main: u32,
    pub weld: u32,
    pub big_end: [u32; MAX_CYL],
    pub small_end: [u32; MAX_CYL],
    pub slide: [u32; MAX_CYL],
    pub engine: [u32; MAX_CYL],
    /// The driver's controls, kept while the engine is apart.
    pub settings: Settings,
    /// The governor is engaged: the throttle lever sets a speed instead of the plate.
    pub governor: bool,
    pub brake: f64,
    pub starter: bool,
    /// Petrol in the tank, kg, while no running cylinder is drawing on it.
    pub fuel: f64,
}

/// Effective densities: real part masses spread over their simple collision shapes.
const STEEL: f64 = 7850.0;
const ALU: f64 = 2700.0;
const IRON: f64 = 7200.0;
pub const TANK_KG: f64 = 2.0;

impl Assembly {
    /// An engine stand for `design` (which must pass [`Design::check`]).
    pub fn new(design: Design, center: Vector) -> Assembly {
        let spec = design.cylinder_spec();
        let r = 0.5 * spec.stroke;
        let cd = crank_dims(r, spec.rj, spec.lp);
        let rod_w = spec.lp - 0.002;
        let rd = rod_dims(cd.rp, rod_w);
        let (fly_r, fly_h) = spec.flywheel.unwrap_or((0.09, 0.022));
        let half_len = match design.crank() {
            PartShape::Crank { lp, .. } => 0.5 * lp + cd.web_t + cd.jl,
            PartShape::Crank2 { lp, spacing, .. } => 0.5 * spacing + 0.5 * lp + cd.web_t + cd.jl,
            _ => cd.half_len,
        };
        let geo = Geometry {
            r,
            cd,
            rd,
            rod_w,
            deck: r + 0.033,
            head: r + spec.rod + spec.ch + spec.squish,
            base: -(fly_r + 0.015),
            fly_r,
            fly_h,
            fly_z: -(half_len + 0.5 * fly_h),
            half_len,
            sweep: cd.web_top.max(cd.cw_r),
            k: spec.bore / 0.068,
            kc: spec.throttle_d / 0.015,
            head_h: 0.042 * spec.bore / 0.068,
        };
        let mut settings = spec.settings;
        settings.ignition = true;
        let mut a = Assembly {
            design,
            spec,
            frames: design.frames(),
            center,
            geo,
            fitted: [false; CODES],
            body: [0; CODES],
            main: 0,
            weld: 0,
            big_end: [0; MAX_CYL],
            small_end: [0; MAX_CYL],
            slide: [0; MAX_CYL],
            engine: [0; MAX_CYL],
            settings,
            governor: false,
            brake: 0.0,
            starter: false,
            fuel: TANK_KG,
        };
        // The crankcase reaches down to the lowest bolted-on part (a big flywheel, or a flat
        // twin's exhausts), so the engine stands on its feet with nothing through the bench.
        let low = a.parts().into_iter().filter(|p| !p.kind.moves() && p.kind != Slot::Crankcase).map(|p| a.lowest(p)).fold(f64::INFINITY, f64::min);
        a.geo.base = a.geo.base.min(low - 0.008);
        a
    }

    /// How far below the crank axis a fitted part reaches (negative when below it).
    pub fn lowest(&self, p: Part) -> f64 {
        let s = self.info(p);
        // The shape's half-extent along the engine's vertical, from its local axes.
        let reach = |half: Vector| -> f64 {
            let (x, y, z) = (s.rot * Vector::X, s.rot * Vector::Y, s.rot * Vector::Z);
            x.y.abs() * half.x + y.y.abs() * half.y + z.y.abs() * half.z
        };
        let below = match s.shape {
            PartShape::Block { x, y, z } => reach(Vector::new(0.5 * x, 0.5 * y, 0.5 * z)),
            PartShape::Cylinder { r, h } => {
                let a = (s.rot * Vector::Y).y.abs();
                a * 0.5 * h + (1.0 - a * a).max(0.0).sqrt() * r
            }
            _ => 0.0,
        };
        s.at.y - below
    }

    pub fn cylinders(&self) -> usize {
        self.frames.len()
    }

    /// Every part of this kit, in a sensible build order.
    pub fn parts(&self) -> Vec<Part> {
        let mut v = Vec::new();
        for kind in ALL {
            let n = if kind.per_cylinder() { self.cylinders() } else { 1 };
            v.extend((0..n).map(|c| Part::new(kind, c)));
        }
        v
    }

    pub fn has(&self, p: Part) -> bool {
        p.cyl < self.cylinders() && (p.cyl == 0 || p.kind.per_cylinder())
    }

    pub fn crank_shape(&self) -> PartShape {
        self.design.crank()
    }
    pub fn rod_shape(&self) -> PartShape {
        PartShape::Rod { len: self.spec.rod, rp: self.geo.cd.rp, w: self.geo.rod_w }
    }
    pub fn piston_shape(&self) -> PartShape {
        PartShape::Piston { d: self.spec.bore - 0.0001, ch: self.spec.ch, rw: self.geo.rd.rs }
    }

    /// A cylinder's turn about the crank axis, and its offset along it.
    fn cyl_place(&self, cyl: usize) -> (Rotation, Vector) {
        let f = self.frames[cyl];
        (Rotation::from_rotation_z(f.angle), Vector::Z * f.z)
    }

    /// Crank pin and wrist pin (relative to the crank axis point) and the rod's and bore's
    /// orientations for one cylinder at crank angle α.
    pub fn train(&self, cyl: usize, alpha: f64) -> (Vector, Vector, Rotation, Rotation) {
        let f = self.frames[cyl];
        let (pin, wrist, beta) = kinematics(self.geo.r, self.spec.rod, alpha + f.pin - f.angle);
        let (rc, dz) = self.cyl_place(cyl);
        (rc * pin + dz, rc * wrist + dz, rc * Rotation::from_rotation_z(beta), rc)
    }

    /// Unit vector along a cylinder's bore, from the crank toward the head.
    pub fn bore_axis(&self, cyl: usize) -> Vector {
        self.cyl_place(cyl).0 * Vector::Y
    }

    /// The loose form of each part and where it sits when fitted.
    pub fn info(&self, p: Part) -> SlotInfo {
        let g = &self.geo;
        let id = Rotation::IDENTITY;
        let (k, kc) = (g.k, g.kc);
        let fin_r = 0.5 * self.spec.bore + FIN;
        let head_x = 0.11 * k;
        // A cylinder's own part: laid out for an upright cylinder (with the carburettor on
        // the −X side), then mirrored, turned and shifted onto this cylinder.
        let on_cyl = |shape: PartShape, mass: f64, local: Vector, rot: Rotation| {
            let f = self.frames[p.cyl];
            let (rc, dz) = self.cyl_place(p.cyl);
            let local = Vector::new(local.x * f.side, local.y, local.z);
            (shape, mass, rc * local + dz, rc * rot)
        };
        let (shape, mass, at, rot) = match p.kind {
            Slot::Crankcase => {
                let (x, top, z) = self.case_box();
                let h = top - g.base;
                (PartShape::Block { x, y: h, z }, 2.6 * (x * h * z / (0.13 * 0.165 * 0.084)).powf(0.8), Vector::new(0.0, g.base + 0.5 * h, 0.0), id)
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
                on_cyl(PartShape::Cylinder { r: fin_r, h }, 1.3 * k * k, Vector::new(0.0, g.deck + 0.5 * h, 0.0), id)
            }
            Slot::Head => on_cyl(
                PartShape::Block { x: head_x, y: g.head_h, z: 0.10 * k },
                0.9 * k * k,
                Vector::new(0.0, g.head + 0.5 * g.head_h, 0.0),
                id,
            ),
            Slot::SparkPlug => on_cyl(PartShape::Cylinder { r: 0.0105, h: 0.06 }, 0.045, Vector::new(0.0, g.head + g.head_h + 0.01, 0.026 * k), id),
            Slot::Carburettor => on_cyl(
                PartShape::Block { x: 0.075 * kc, y: 0.06 * kc, z: 0.06 * kc },
                0.35 * kc,
                Vector::new(-(0.5 * head_x + 0.0375 * kc), g.head + 0.004, 0.0),
                id,
            ),
            Slot::Exhaust => on_cyl(
                PartShape::Cylinder { r: 0.032, h: 0.10 },
                0.6,
                Vector::new(0.5 * head_x + 0.05, g.head - 0.004, 0.0),
                Rotation::from_rotation_z(FRAC_PI_2),
            ),
            Slot::FuelTank => (PartShape::Block { x: 0.13, y: 0.065, z: 0.11 }, 0.7, self.tank_at(), id),
            // Beside the crankcase, its pinion reaching back to the flywheel's ring gear.
            Slot::Starter => (PartShape::Cylinder { r: 0.024, h: 0.045 }, 1.1, self.starter_at(), Rotation::from_rotation_x(FRAC_PI_2)),
        };
        SlotInfo { shape, mass, at, rot }
    }

    /// The crankcase's width (x), the height of its top above the crank axis, and its length (z).
    pub fn case_box(&self) -> (f64, f64, f64) {
        let g = &self.geo;
        let bore_r = 0.5 * self.spec.bore;
        let long = 2.0 * (g.half_len - 0.005);
        match self.design.layout {
            Layout::Single => (2.0 * (g.sweep + 0.024), g.deck, long),
            Layout::Inline360 | Layout::Inline180 => (2.0 * (g.sweep + 0.024), g.deck, long.max(self.design.pitch() + 2.0 * bore_r + 0.012)),
            Layout::Vee(a) => {
                let h = 0.5 * a.to_radians();
                let half = (g.sweep + 0.024).max(g.deck * h.sin() + (bore_r + 0.01) * h.cos());
                (2.0 * half, g.deck * h.cos() + 0.01, long.max(2.0 * (bore_r + 0.012) + self.spec.lp))
            }
            Layout::Flat => (2.0 * g.deck, g.sweep + 0.024, long.max(2.0 * (bore_r + 0.012) + self.spec.lp)),
        }
    }

    fn tank_at(&self) -> Vector {
        let g = &self.geo;
        let top = g.head + g.head_h;
        match self.design.layout {
            Layout::Single => Vector::new(-0.10, top + 0.06, -0.005),
            Layout::Inline360 | Layout::Inline180 => Vector::new(-0.10, top + 0.06, 0.0),
            Layout::Vee(a) => Vector::new(0.0, top * (0.5 * a.to_radians()).cos() + 0.06, 0.0),
            Layout::Flat => Vector::new(0.0, g.fly_r + 0.019 + 0.06, 0.03),
        }
    }

    fn starter_at(&self) -> Vector {
        let g = &self.geo;
        let reach = g.fly_r + 0.019;
        let z = g.fly_z + 0.0355;
        match self.design.layout {
            // Flat twins have cylinders out to both sides: the starter sits on top.
            Layout::Flat => Vector::new(0.0, reach, z),
            _ => Vector::new(0.823 * reach, -0.567 * reach, z),
        }
    }

    /// Density that gives a loose part its real mass on its collision shape.
    pub fn density(&self, p: Part) -> f64 {
        let i = self.info(p);
        i.mass / i.shape.mass_props(1.0).volume
    }

    pub fn is_fitted(&self, p: Part) -> bool {
        self.has(p) && self.fitted[p.code()]
    }

    fn body_of(&self, p: Part) -> u32 {
        self.body[p.code()]
    }

    /// The first part this one still needs, if any.
    pub fn missing(&self, p: Part) -> Option<Part> {
        p.needs().into_iter().find(|n| !self.is_fitted(*n))
    }

    /// The first fitted part that is held on by this one, if any.
    pub fn holding(&self, p: Part) -> Option<Part> {
        self.parts().into_iter().find(|o| self.is_fitted(*o) && o.needs().contains(&p))
    }

    /// Crank angle from upright, radians, from where the crankshaft actually is.
    pub fn crank_angle(&self, w: &World) -> f64 {
        match w.body(self.body_of(p0(Slot::Crankshaft))) {
            Some(b) => 2.0 * b.q.z.atan2(b.q.w),
            None => 0.0,
        }
    }

    /// Where a part's body goes when it is fitted now (world pose of its centre of mass or shape centre).
    pub fn socket(&self, w: &World, p: Part) -> Place {
        let c = self.center;
        let alpha = self.crank_angle(w);
        match p.kind {
            Slot::Crankshaft => Place { x: c, q: Rotation::IDENTITY },
            Slot::Flywheel => {
                let i = self.info(p);
                Place { x: c + i.at, q: Rotation::from_rotation_z(alpha) * i.rot }
            }
            Slot::Rod => {
                let (pin, _, q, _) = self.train(p.cyl, alpha);
                Place { x: c + pin + q * Vector::from_array(self.rod_shape().mass_props(1.0).com), q }
            }
            Slot::Piston => {
                let (_, wrist, _, q) = self.train(p.cyl, alpha);
                Place { x: c + wrist + q * Vector::from_array(self.piston_shape().mass_props(1.0).com), q }
            }
            _ => {
                let i = self.info(p);
                Place { x: c + i.at, q: i.rot }
            }
        }
    }

    /// Fit a part. Returns 0, or an error code (no such part, already fitted, or a part it needs is missing).
    pub fn install(&mut self, w: &mut World, p: Part) -> i32 {
        if !self.has(p) {
            return ERR_NO_SUCH_PART;
        }
        if self.is_fitted(p) {
            return ERR_FITTED;
        }
        if self.missing(p).is_some() {
            return ERR_NEEDS;
        }
        let c = self.center;
        let g = self.geo;
        let group = self.spec.group;
        let z = Vector::Z;
        let at = self.socket(w, p);
        let steel = Surface::default();
        let crank = self.body_of(p0(Slot::Crankshaft));
        let n = self.cylinders() as f64;
        let id = match p.kind {
            Slot::Crankshaft => {
                let id = w.add_part(self.crank_shape(), STEEL, steel, at.x, at.q).0;
                w.set_group(id, group);
                self.main = w.add_joint(JointKind::Hinge, 0, id, c, z);
                if let Some(j) = w.joint_mut(self.main) {
                    // Main bearings, camshaft, valve springs and oil splash (see rig.rs),
                    // for each cylinder and growing with its size.
                    j.friction = 0.25 * n * g.k;
                    j.friction_load = 1.0e-4;
                    j.damping = 1.0e-3 * n * g.k;
                }
                id
            }
            Slot::Flywheel => {
                let id = w.add_part(self.info(p).shape, IRON, steel, at.x, at.q).0;
                w.set_group(id, group);
                self.weld = w.add_joint(JointKind::Weld, crank, id, c - z * g.half_len, z);
                id
            }
            Slot::Rod => {
                let id = w.add_part(self.rod_shape(), STEEL, steel, at.x, at.q).0;
                w.set_group(id, group);
                let (pin, _, _, _) = self.train(p.cyl, self.crank_angle(w));
                let j = w.add_joint(JointKind::Hinge, crank, id, c + pin, z);
                if let Some(j) = w.joint_mut(j) {
                    j.friction_load = 5.0e-5;
                }
                self.big_end[p.cyl] = j;
                id
            }
            Slot::Piston => {
                // Stand the rod up on the crank pin where the bore will hold it, then slide the
                // piston into the bore over the small end.
                self.hold_still(w);
                let rod = Part::new(Slot::Rod, p.cyl);
                let rp = self.socket(w, rod);
                w.set_state(self.body_of(rod), rp.x, rp.q, Vector::ZERO, Vector::ZERO);
                let id = w.add_part(self.piston_shape(), ALU, steel, at.x, at.q).0;
                w.set_group(id, group);
                let (_, wrist, _, _) = self.train(p.cyl, self.crank_angle(w));
                let axis = self.bore_axis(p.cyl);
                let along = (wrist - Vector::Z * self.frames[p.cyl].z).dot(axis);
                let wrist = c + wrist;
                let small = w.add_joint(JointKind::Hinge, self.body_of(rod), id, wrist, z);
                let slide = w.add_joint(JointKind::Slider, 0, id, wrist, axis);
                let hi = (g.head - self.spec.ch - 0.0002) - along;
                if let Some(j) = w.joint_mut(small) {
                    j.friction_load = 5.0e-5;
                }
                if let Some(j) = w.joint_mut(slide) {
                    j.limits = Some((-1.0, hi));
                    // Ring tension and the oil film on the skirt, growing with the bore.
                    j.friction = 20.0 * g.k;
                    j.damping = 3.0 * g.k;
                }
                self.small_end[p.cyl] = small;
                self.slide[p.cyl] = slide;
                id
            }
            _ => {
                let i = self.info(p);
                w.add_fixture(i.shape, at.x, at.q, Surface { mu_static: 0.45, mu_dynamic: 0.35, restitution: 0.2, rolling: 0.0008 }, group)
            }
        };
        if id == 0 {
            return ERR_NEEDS;
        }
        self.fitted[p.code()] = true;
        self.body[p.code()] = id;
        self.refresh(w);
        0
    }

    /// Take a part off. Returns its world pose when it came off, or an error code.
    pub fn remove(&mut self, w: &mut World, p: Part) -> Result<Place, i32> {
        if !self.is_fitted(p) {
            return Err(ERR_NOT_FITTED);
        }
        if self.holding(p).is_some() {
            return Err(ERR_HELD);
        }
        let id = self.body_of(p);
        let pose = w.body(id).map(|b| Place { x: b.x, q: b.q }).unwrap_or(Place { x: self.center, q: Rotation::IDENTITY });
        // The running cylinders' petrol goes back to the tank before any of them is taken apart.
        self.collect_fuel(w);
        // Removing a body takes its joints and any engine built on it with it.
        w.remove(id);
        self.fitted[p.code()] = false;
        self.body[p.code()] = 0;
        match p.kind {
            Slot::Crankshaft => self.main = 0,
            Slot::Flywheel => self.weld = 0,
            Slot::Rod => self.big_end[p.cyl] = 0,
            Slot::Piston => {
                self.small_end[p.cyl] = 0;
                self.slide[p.cyl] = 0;
            }
            Slot::Starter => self.starter = false,
            _ => {}
        }
        for e in self.engine.iter_mut() {
            if w.engine(*e).is_none() {
                *e = 0;
            }
        }
        self.refresh(w);
        Ok(pose)
    }

    /// Stop the crank train (before re-posing parts on it).
    fn hold_still(&self, w: &mut World) {
        for p in self.parts() {
            if p.kind.moves() {
                let id = self.body_of(p);
                if let Some(b) = w.body(id) {
                    let (x, q) = (b.x, b.q);
                    w.set_state(id, x, q, Vector::ZERO, Vector::ZERO);
                }
            }
        }
    }

    /// Cycle angle (degrees, continuous) the first cylinder is at now: from a running
    /// cylinder's cam if there is one, else timed afresh so that the top dead centre the
    /// first cylinder is nearest is the top of its exhaust stroke (the first stroke the
    /// starter turns then draws in a charge).
    fn first_cycle_angle(&self, w: &World) -> f64 {
        for (k, e) in self.engine.iter().enumerate() {
            if let Some(e) = w.engine(*e) {
                return e.phase(&w.joints) + (self.frames[k].fire - self.frames[0].fire);
            }
        }
        let f = self.frames[0];
        (self.crank_angle(w) + f.pin - f.angle).to_degrees().rem_euclid(360.0) + 360.0
    }

    /// Governed speed for the throttle lever's position, rad/s: from a fast idle at the
    /// bottom of the lever's travel to 6/7 of the rev limit at the top (3,600 rpm on the
    /// bench single).
    pub fn governed_speed(&self, lever: f64) -> f64 {
        let hi = self.design.rev_limit() * 6.0 / 7.0;
        let lo = 0.4 * hi;
        (lo + lever.clamp(0.0, 1.0) * (hi - lo)) * PI / 30.0
    }

    /// Build or tear down the gas in each cylinder, and pass the controls and fitted
    /// accessories through to them and to the crank.
    pub fn refresh(&mut self, w: &mut World) {
        for k in 0..self.cylinders() {
            let sealed = self.is_fitted(Part::new(Slot::Head, k)) && self.is_fitted(Part::new(Slot::Piston, k));
            if !sealed && self.engine[k] != 0 {
                self.collect_fuel(w);
                w.remove_engine(self.engine[k]);
                self.engine[k] = 0;
            }
            if sealed && self.engine[k] == 0 {
                let phase = (self.first_cycle_angle(w) - (self.frames[k].fire - self.frames[0].fire)).rem_euclid(720.0);
                let rc = self.cyl_place(k).0;
                let piston_com = Vector::from_array(self.piston_shape().mass_props(1.0).com);
                let spec = EngineSpec {
                    piston: self.body_of(Part::new(Slot::Piston, k)),
                    crank_joint: self.main,
                    slider_joint: self.slide[k],
                    head: self.center + rc * Vector::Y * self.geo.head + Vector::Z * self.frames[k].z,
                    axis: rc * Vector::Y,
                    crown: Vector::new(0.0, self.spec.ch, 0.0) - piston_com,
                    bore: self.spec.bore,
                    stroke: self.spec.stroke,
                    chamber: self.spec.chamber,
                    phase,
                    intake: self.spec.intake,
                    exhaust: self.spec.exhaust,
                    throttle_d: self.spec.throttle_d,
                    settings: self.settings,
                };
                self.engine[k] = w.add_engine(&spec);
                if let Some(e) = w.engine_mut(self.engine[k]) {
                    e.gas.tank = 0.0;
                }
            }
        }
        let governed = if self.governor { self.governed_speed(self.settings.throttle) } else { 0.0 };
        for k in 0..self.cylinders() {
            let mut s = self.settings;
            s.spark_plug = self.is_fitted(Part::new(Slot::SparkPlug, k));
            s.carb = self.is_fitted(Part::new(Slot::Carburettor, k));
            s.muffler = self.is_fitted(Part::new(Slot::Exhaust, k));
            if let Some(e) = w.engine_mut(self.engine[k]) {
                e.gas.s.throttle = s.throttle;
                e.gas.s.afr = s.afr;
                e.gas.s.advance = s.advance;
                e.gas.s.ignition = s.ignition;
                e.gas.s.choke = s.choke;
                e.gas.s.rev_limit = s.rev_limit;
                e.gas.s.spark_plug = s.spark_plug;
                e.gas.s.carb = s.carb;
                e.gas.s.muffler = s.muffler;
                e.gas.s.governor = governed;
            }
        }
        self.balance_fuel(w);
        if !self.is_fitted(p0(Slot::Starter)) {
            self.starter = false;
        }
        let (starter, brake) = (self.starter, self.brake);
        let torque = 40.0 * self.cylinders() as f64 * self.geo.k * self.geo.k;
        if let Some(j) = w.joint_mut(self.main) {
            j.motor = if starter { Some(Motor { speed: 400.0 * PI / 30.0, max: torque, one_way: true }) } else { None };
            j.brake = brake;
        }
        if self.main != 0 {
            w.wake_joint(self.main);
        }
    }

    /// Move every running cylinder's share of the petrol back into the tank.
    fn collect_fuel(&mut self, w: &mut World) {
        for e in self.engine {
            if let Some(e) = w.engine_mut(e) {
                self.fuel += e.gas.tank;
                e.gas.tank = 0.0;
            }
        }
    }

    /// Share the tank between the cylinders it feeds: those whose carburettor is on, while the
    /// tank is on. The carburettors draw from one tank, so their shares are kept level.
    fn balance_fuel(&mut self, w: &mut World) {
        self.collect_fuel(w);
        if !self.is_fitted(p0(Slot::FuelTank)) {
            return;
        }
        let fed: Vec<u32> = (0..self.cylinders())
            .filter(|k| self.is_fitted(Part::new(Slot::Carburettor, *k)) && w.engine(self.engine[*k]).is_some())
            .map(|k| self.engine[k])
            .collect();
        if fed.is_empty() || self.fuel <= 0.0 {
            return;
        }
        let share = self.fuel / fed.len() as f64;
        for e in fed {
            if let Some(e) = w.engine_mut(e) {
                e.gas.tank = share;
            }
        }
        self.fuel = 0.0;
    }

    /// Keep things level between steps (call after stepping the world).
    pub fn tick(&mut self, w: &mut World) {
        if self.engine.iter().filter(|e| **e != 0).count() > 1 {
            self.balance_fuel(w);
        }
    }

    /// Fuel on board, kg: in the running cylinders' carburettors, or waiting in the tank.
    pub fn fuel_left(&self, w: &World) -> f64 {
        self.fuel + self.engine.iter().filter_map(|e| w.engine(*e)).map(|e| e.gas.tank).sum::<f64>()
    }

    pub fn refuel(&mut self, w: &mut World, kg: f64) {
        self.collect_fuel(w);
        self.fuel = TANK_KG.min(self.fuel + kg.max(0.0)).max(self.fuel);
        self.refresh(w);
    }

    /// Forget every part (the world was cleared under us).
    pub fn reset(&mut self) {
        self.fitted = [false; CODES];
        self.body = [0; CODES];
        self.main = 0;
        self.weld = 0;
        self.big_end = [0; MAX_CYL];
        self.small_end = [0; MAX_CYL];
        self.slide = [0; MAX_CYL];
        self.engine = [0; MAX_CYL];
        self.starter = false;
        self.brake = 0.0;
        self.fuel = TANK_KG;
    }

    /// A removed body was taken out of the world from outside (e.g. the player deleted a fitted
    /// part): drop it and everything that depended on it.
    pub fn forget_missing(&mut self, w: &mut World) {
        loop {
            let gone = self.parts().into_iter().find(|p| self.is_fitted(*p) && w.body(self.body_of(*p)).is_none());
            let Some(p) = gone else { break };
            self.fitted[p.code()] = false;
            self.body[p.code()] = 0;
            // Anything held by it comes off too.
            while let Some(h) = self.holding(p) {
                let id = self.body_of(h);
                w.remove(id);
                self.fitted[h.code()] = false;
                self.body[h.code()] = 0;
            }
        }
        for e in self.engine.iter_mut() {
            if w.engine(*e).is_none() {
                *e = 0;
            }
        }
        if !self.is_fitted(p0(Slot::Crankshaft)) {
            self.main = 0;
        }
        self.refresh(w);
    }

    /// Crank speed, rad/s.
    pub fn speed(&self, w: &World) -> f64 {
        w.joint(self.main).map_or(0.0, |j| j.rate)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build(w: &mut World, design: Design) -> Assembly {
        let mut a = Assembly::new(design, Vector::new(0.0, 1.0, 0.0));
        for p in a.parts() {
            assert_eq!(a.install(w, p), 0, "fitting {p:?}");
        }
        a
    }

    #[test]
    fn every_layout_stands_on_its_own_feet() {
        assert!((Assembly::new(Design::stock(), Vector::ZERO).geo.base + 0.105).abs() < 1e-12, "the bench single stands as before");
        for layout in [Layout::Single, Layout::Inline360, Layout::Inline180, Layout::Vee(45.0), Layout::Vee(90.0), Layout::Vee(120.0), Layout::Flat] {
            for flywheel in [0.14, 0.18, 0.24] {
                let d = Design { layout, flywheel, ..Design::stock() };
                let a = Assembly::new(d, Vector::ZERO);
                for p in a.parts().into_iter().filter(|p| !p.kind.moves() && p.kind != Slot::Crankcase) {
                    assert!(a.lowest(p) > a.geo.base, "{layout:?} {flywheel}: {p:?} reaches {} below a base at {}", a.lowest(p), a.geo.base);
                }
            }
        }
    }

    fn rpm(a: &Assembly, w: &World) -> f64 {
        a.speed(w) * 30.0 / PI
    }

    /// Choke it, crank it, let it run, then open up.
    fn start(a: &mut Assembly, w: &mut World) {
        a.settings.choke = true;
        a.settings.throttle = 0.15;
        a.starter = true;
        a.refresh(w);
        w.step(2000);
        a.starter = false;
        a.refresh(w);
        w.step(6000);
        a.settings.choke = false;
        a.settings.throttle = 1.0;
        a.refresh(w);
        w.step(4000);
    }

    #[test]
    fn order_is_enforced() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = Assembly::new(Design::stock(), Vector::new(0.0, 1.0, 0.0));
        assert_eq!(a.parts().len(), 12);
        assert_eq!(a.install(&mut w, p0(Slot::Piston)), ERR_NEEDS);
        assert_eq!(a.missing(p0(Slot::Piston)), Some(p0(Slot::Rod)));
        assert_eq!(a.install(&mut w, Part::new(Slot::Rod, 1)), ERR_NO_SUCH_PART);
        assert_eq!(a.install(&mut w, p0(Slot::Crankcase)), 0);
        assert_eq!(a.install(&mut w, p0(Slot::Crankcase)), ERR_FITTED);
        assert_eq!(a.install(&mut w, p0(Slot::Crankshaft)), 0);
        assert_eq!(a.remove(&mut w, p0(Slot::Crankcase)).err(), Some(ERR_HELD));
        assert!(a.remove(&mut w, p0(Slot::Crankshaft)).is_ok());
        assert!(a.remove(&mut w, p0(Slot::Crankcase)).is_ok());
    }

    #[test]
    fn part_codes_round_trip() {
        for c in 0..CODES as u32 {
            if let Some(p) = Part::from_code(c) {
                assert_eq!(p.code() as u32, c);
            }
        }
        assert_eq!(Part::from_code(12 + Slot::Crankcase as u32), None);
        assert_eq!(Part::from_code(12 + Slot::Piston as u32), Some(Part::new(Slot::Piston, 1)));
    }

    #[test]
    fn built_engine_starts_and_runs() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = build(&mut w, Design::stock());
        assert!(a.engine[0] != 0);
        assert!(a.fuel_left(&w) > 1.9);
        start(&mut a, &mut w);
        assert!(rpm(&a, &w) > 2000.0, "running at {:.0} rpm", rpm(&a, &w));
        // Ignition off: it stops.
        a.settings.ignition = false;
        a.refresh(&mut w);
        w.step(12000);
        assert!(rpm(&a, &w).abs() < 50.0, "still turning at {:.0} rpm", rpm(&a, &w));
    }

    #[test]
    fn cold_without_choke_will_not_start() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = build(&mut w, Design::stock());
        a.starter = true;
        a.refresh(&mut w);
        w.step(3000);
        a.starter = false;
        a.refresh(&mut w);
        w.step(4000);
        assert!(rpm(&a, &w).abs() < 50.0, "started cold without the choke ({:.0} rpm)", rpm(&a, &w));
    }

    #[test]
    fn no_plug_no_run() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = build(&mut w, Design::stock());
        assert!(a.remove(&mut w, p0(Slot::SparkPlug)).is_ok());
        a.settings.choke = true;
        a.starter = true;
        a.refresh(&mut w);
        w.step(2000);
        a.starter = false;
        a.refresh(&mut w);
        w.step(4000);
        assert!(rpm(&a, &w).abs() < 50.0, "turning at {:.0} rpm without a plug", rpm(&a, &w));
    }

    #[test]
    fn every_twin_builds_and_runs() {
        for layout in [Layout::Inline360, Layout::Inline180, Layout::Vee(90.0), Layout::Flat] {
            let mut w = World::empty(1.0 / 2000.0);
            let mut a = Assembly::new(Design { layout, ..Design::stock() }, Vector::new(0.0, 1.0, 0.0));
            // A hot restart: warm walls, so no choke and no warm-up.
            a.settings.wall_t = 400.0;
            for p in a.parts() {
                assert_eq!(a.install(&mut w, p), 0, "fitting {p:?}");
            }
            assert_eq!(a.parts().len(), 19);
            assert!(a.engine.iter().all(|e| *e != 0), "{layout:?}: both cylinders sealed");
            a.settings.throttle = 0.3;
            a.starter = true;
            a.refresh(&mut w);
            w.step(2000);
            // Full throttle under load, so it runs below the rev limiter (which cuts the spark).
            a.starter = false;
            a.settings.throttle = 1.0;
            a.brake = 32.0;
            a.refresh(&mut w);
            w.step(8000);
            let r = rpm(&a, &w);
            assert!(r > 1500.0 && r < 4150.0, "{layout:?} running at {r:.0} rpm");
            for k in 0..2 {
                let e = w.engine(a.engine[k]).unwrap();
                assert!(e.gas.last.fired, "{layout:?}: cylinder {} fires", k + 1);
                assert!(!e.struck, "{layout:?}: cylinder {} piston hits the head", k + 1);
            }
        }
    }

    #[test]
    fn governor_holds_speed_under_load() {
        let mut w = World::empty(1.0 / 2000.0);
        let mut a = build(&mut w, Design::stock());
        start(&mut a, &mut w);
        a.governor = true;
        a.settings.throttle = 1.0;
        a.refresh(&mut w);
        w.step(8000);
        let light = rpm(&a, &w);
        a.brake = 8.0;
        a.refresh(&mut w);
        w.step(12000);
        let loaded = rpm(&a, &w);
        let set = a.governed_speed(1.0) * 30.0 / PI;
        assert!((light - set).abs() < 0.06 * set, "unloaded {light:.0} rpm against {set:.0}");
        assert!(loaded < light && loaded > 0.85 * set, "loaded {loaded:.0} rpm (unloaded {light:.0})");
    }
}
