//! An engine design: the few numbers a designer chooses (layout, bore, stroke, rod length,
//! compression ratio, cam timing, flywheel), and everything the kit derives from them.
//!
//! Every derived size is scaled from the bench single (68 × 54 mm), which the stock design
//! reproduces exactly. Twins put two of the same cylinder on one crankshaft:
//!
//! | Layout | Cylinders | Crank | Firing intervals |
//! |---|---|---|---|
//! | Inline, 360° crank | side by side, both upright | both pins together | 360°, 360° |
//! | Inline, 180° crank | side by side, both upright | pins opposite | 180°, 540° |
//! | V | in a V either side of upright, rods side by side on one pin | one pin | V angle + 360°, 360° − V angle |
//! | Flat (boxer) | opposite each other, horizontal | pins opposite | 360°, 360° |
//!
//! Angles: a cylinder's axis is upright (+Y) turned by `angle` about +Z, so a positive
//! angle leans it toward −X. Crank angle α is measured the same way, from upright.

use crate::mass::{crank_dims, rod_dims, PartShape};
use crate::rig::RigSpec;
use fo_thermo::ValveSpec;
use parry3d_f64::math::Vector;
use std::f64::consts::PI;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Layout {
    Single,
    /// Parallel twin, both crank pins together: even firing.
    Inline360,
    /// Parallel twin, crank pins opposite: smoother, but uneven firing.
    Inline180,
    /// V-twin with this included angle between the cylinders, degrees.
    Vee(f64),
    /// Opposed (boxer) twin.
    Flat,
}

impl Layout {
    pub fn code(&self) -> (u32, f64) {
        match *self {
            Layout::Single => (0, 0.0),
            Layout::Inline360 => (1, 0.0),
            Layout::Inline180 => (2, 0.0),
            Layout::Vee(a) => (3, a),
            Layout::Flat => (4, 0.0),
        }
    }

    pub fn from_code(c: u32, angle: f64) -> Option<Layout> {
        Some(match c {
            0 => Layout::Single,
            1 => Layout::Inline360,
            2 => Layout::Inline180,
            3 => Layout::Vee(angle),
            4 => Layout::Flat,
            _ => return None,
        })
    }

    pub fn cylinders(&self) -> usize {
        if *self == Layout::Single { 1 } else { 2 }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Design {
    pub layout: Layout,
    pub bore: f64,
    pub stroke: f64,
    /// Connecting rod, centre to centre.
    pub rod: f64,
    pub compression: f64,
    /// Valve events in crank degrees: intake opens before TDC and closes after BDC; exhaust
    /// opens before BDC and closes after TDC.
    pub ivo: f64,
    pub ivc: f64,
    pub evo: f64,
    pub evc: f64,
    /// Flywheel diameter.
    pub flywheel: f64,
}

/// The bench single's sizes, which everything else scales from.
const B0: f64 = 0.068;
const S0: f64 = 0.054;
const V0: f64 = 0.25 * PI * B0 * B0 * S0;
/// Cooling fins stand this far out from the bore.
pub const FIN: f64 = 0.018;

/// Why a design can't be built.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum Problem {
    Bore = 1,
    Stroke = 2,
    /// Rod too short for the stroke (the rod would swing too far, or hit the crank).
    Rod = 3,
    Compression = 4,
    Timing = 5,
    Flywheel = 6,
    VeeAngle = 7,
}

impl Design {
    /// The bench single: 68 × 54 mm, 196 cc, 8.5 : 1.
    pub fn stock() -> Design {
        Design {
            layout: Layout::Single,
            bore: B0,
            stroke: S0,
            rod: 0.084,
            compression: 8.5,
            ivo: 10.0,
            ivc: 40.0,
            evo: 40.0,
            evc: 10.0,
            flywheel: 0.18,
        }
    }

    pub fn cylinders(&self) -> usize {
        self.layout.cylinders()
    }

    /// Swept volume of one cylinder, m³.
    pub fn swept(&self) -> f64 {
        0.25 * PI * self.bore * self.bore * self.stroke
    }

    pub fn displacement(&self) -> f64 {
        self.swept() * self.cylinders() as f64
    }

    pub fn check(&self) -> Result<(), Problem> {
        let r = 0.5 * self.stroke;
        let in_range = |v: f64, lo: f64, hi: f64| v.is_finite() && v >= lo - 1e-9 && v <= hi + 1e-9;
        if !in_range(self.bore, 0.040, 0.110) {
            return Err(Problem::Bore);
        }
        if !in_range(self.stroke, 0.030, 0.100) {
            return Err(Problem::Stroke);
        }
        // Rod-to-crank-radius ratio: below about 2.8 the rod swings too far; real engines run 3–4.5.
        if !in_range(self.rod / r, 2.8, 6.0) || !in_range(self.rod, 0.05, 0.25) {
            return Err(Problem::Rod);
        }
        if !in_range(self.compression, 5.0, 14.0) {
            return Err(Problem::Compression);
        }
        let t = [self.ivo, self.ivc, self.evo, self.evc];
        if t.iter().any(|v| !in_range(*v, -20.0, 90.0)) {
            return Err(Problem::Timing);
        }
        if !in_range(self.flywheel, 0.10, 0.26) {
            return Err(Problem::Flywheel);
        }
        if let Layout::Vee(a) = self.layout {
            if !in_range(a, 40.0, 120.0) {
                return Err(Problem::VeeAngle);
            }
        }
        Ok(())
    }

    /// One cylinder's spec, as the rig and the kit build it.
    pub fn cylinder_spec(&self) -> RigSpec {
        let k = self.bore / B0;
        let mut s = RigSpec::bench_single(Vector::ZERO);
        let area = 0.25 * PI * self.bore * self.bore;
        let r = 0.5 * self.stroke;
        s.bore = self.bore;
        s.stroke = self.stroke;
        s.rod = self.rod;
        // Journals and pins grow with the bore (which sets the gas load), but a short-stroke
        // crank must still have its pin clear of the journal.
        s.rj = (0.0125 * k).min(r / 1.3);
        s.lp = 0.022 * k;
        s.ch = 0.028 * k;
        s.chamber = area * self.stroke / (self.compression - 1.0) - area * s.squish;
        s.flywheel = Some((0.5 * self.flywheel, 0.022));
        s.intake = ValveSpec { d: 0.40 * self.bore, lift: 0.0058 * k, open: 360.0 - self.ivo, close: 540.0 + self.ivc };
        s.exhaust = ValveSpec { d: 0.35 * self.bore, lift: 0.0058 * k, open: 180.0 - self.evo, close: 360.0 + self.evc };
        // The carburettor's bore grows with the air the cylinder breathes.
        s.throttle_d = 0.015 * (self.swept() / V0).sqrt();
        s.settings.rev_limit = self.rev_limit() * PI / 30.0;
        s
    }

    /// Rev limiter, rpm: the bench single's 4,200 rpm (a mean piston speed of 7.6 m/s),
    /// scaled to the same piston speed for other strokes.
    pub fn rev_limit(&self) -> f64 {
        (4200.0 * S0 / self.stroke).clamp(3000.0, 7500.0)
    }

    /// Width of a connecting rod along the crank axis.
    pub fn rod_width(&self) -> f64 {
        self.cylinder_spec().lp - 0.002
    }

    /// The crankshaft for this layout.
    pub fn crank(&self) -> PartShape {
        let s = self.cylinder_spec();
        let throw = 0.5 * self.stroke;
        let cd = crank_dims(throw, s.rj, s.lp);
        match self.layout {
            Layout::Single => PartShape::Crank { throw, rj: s.rj, lp: s.lp },
            // Both rods side by side on one long pin.
            Layout::Vee(_) => PartShape::Crank { throw, rj: s.rj, lp: 2.0 * s.lp },
            Layout::Inline360 | Layout::Inline180 => PartShape::Crank2 {
                throw,
                rj: s.rj,
                lp: s.lp,
                spacing: self.pitch(),
                opposed: self.layout == Layout::Inline180,
            },
            Layout::Flat => PartShape::Crank2 { throw, rj: s.rj, lp: s.lp, spacing: s.lp + 2.0 * cd.web_t + 0.006, opposed: true },
        }
    }

    /// Distance between the bores of an inline twin: two finned barrels side by side.
    pub fn pitch(&self) -> f64 {
        self.bore + 2.0 * FIN + 0.006
    }

    /// Where each cylinder is and when it fires.
    pub fn frames(&self) -> Vec<CylFrame> {
        let s = self.cylinder_spec();
        let throw = 0.5 * self.stroke;
        let cd = crank_dims(throw, s.rj, s.lp);
        let mut f = match self.layout {
            Layout::Single => vec![CylFrame::new(0.0, 0.0, 0.0, 1.0)],
            Layout::Inline360 | Layout::Inline180 => {
                let back = if self.layout == Layout::Inline180 { PI } else { 0.0 };
                vec![CylFrame::new(0.0, -0.5 * self.pitch(), 0.0, 1.0), CylFrame::new(0.0, 0.5 * self.pitch(), back, 1.0)]
            }
            Layout::Vee(a) => {
                // Rods side by side on the pin; the cylinders are offset by a rod's width. The
                // carburettors sit inside the V, the exhausts outside.
                let half = 0.5 * a.to_radians();
                let dz = 0.5 * s.lp;
                vec![CylFrame::new(half, -dz, 0.0, -1.0), CylFrame::new(-half, dz, 0.0, 1.0)]
            }
            Layout::Flat => {
                // Intakes on top for both: the first cylinder points along +X, the second along −X.
                let dz = 0.5 * (s.lp + 2.0 * cd.web_t + 0.006);
                vec![CylFrame::new(-0.5 * PI, -dz, 0.0, 1.0), CylFrame::new(0.5 * PI, dz, PI, -1.0)]
            }
        };
        // Each cylinder fires at one of its two TDCs; choose the second cylinder's to space the
        // firing strokes as evenly as the crank allows.
        let tdc = |c: &CylFrame| (c.angle - c.pin).to_degrees();
        f[0].fire = tdc(&f[0]).rem_euclid(720.0);
        if f.len() > 1 {
            let a0 = f[0].fire;
            let gap = |a1: f64| {
                let d = (a1 - a0).rem_euclid(720.0);
                d.min(720.0 - d)
            };
            let t = tdc(&f[1]);
            let (x, y) = (t.rem_euclid(720.0), (t + 360.0).rem_euclid(720.0));
            // Prefer the later of two equal choices so the second cylinder fires after the first.
            f[1].fire = if gap(y) > gap(x) + 1e-9 || ((gap(y) - gap(x)).abs() < 1e-9 && (y - a0).rem_euclid(720.0) < (x - a0).rem_euclid(720.0)) { y } else { x };
        }
        f
    }

    /// Crank degrees between firings, starting from the first cylinder's.
    pub fn firing_intervals(&self) -> Vec<f64> {
        let f = self.frames();
        if f.len() == 1 {
            return vec![720.0];
        }
        let d = (f[1].fire - f[0].fire).rem_euclid(720.0);
        vec![d, 720.0 - d]
    }

    /// Geometric compression ratio of the built cylinder (a check on the chamber volume).
    pub fn built_compression(&self) -> f64 {
        let s = self.cylinder_spec();
        let area = 0.25 * PI * s.bore * s.bore;
        let vc = s.chamber + area * s.squish;
        (self.swept() + vc) / vc
    }

    /// Rough mass of the reciprocating parts per cylinder (piston, plus a third of the rod), kg.
    pub fn reciprocating_mass(&self) -> f64 {
        let s = self.cylinder_spec();
        let cd = crank_dims(0.5 * self.stroke, s.rj, s.lp);
        let rd = rod_dims(cd.rp, self.rod_width());
        let piston = PartShape::Piston { d: s.bore - 0.0001, ch: s.ch, rw: rd.rs }.mass_props(2700.0).mass;
        let rod = PartShape::Rod { len: s.rod, rp: cd.rp, w: self.rod_width() }.mass_props(7850.0).mass;
        piston + rod / 3.0
    }
}

/// Where one cylinder sits on the crankcase, which crank pin drives it, and when it fires.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CylFrame {
    /// Bore axis: upright turned by this about +Z, radians.
    pub angle: f64,
    /// Offset along the crank axis.
    pub z: f64,
    /// Angle of this cylinder's crank pin from the crankshaft's first pin, radians.
    pub pin: f64,
    /// Which way the cylinder's own sideways axis points: +1 puts the carburettor on the
    /// cylinder's local −X side, −1 mirrors it.
    pub side: f64,
    /// Crank angle (degrees, 0–720) at which this cylinder fires.
    pub fire: f64,
}

impl CylFrame {
    fn new(angle: f64, z: f64, pin: f64, side: f64) -> CylFrame {
        CylFrame { angle, z, pin, side, fire: 0.0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stock_matches_the_bench_single() {
        let d = Design::stock();
        let a = d.cylinder_spec();
        let b = RigSpec::bench_single(Vector::ZERO);
        assert_eq!((a.bore, a.stroke, a.rod, a.rj, a.lp, a.ch), (b.bore, b.stroke, b.rod, b.rj, b.lp, b.ch));
        assert!((a.chamber - b.chamber).abs() < 1e-12);
        assert!((a.throttle_d - b.throttle_d).abs() < 1e-12);
        assert_eq!((a.intake.open, a.intake.close, a.exhaust.open, a.exhaust.close), (b.intake.open, b.intake.close, b.exhaust.open, b.exhaust.close));
        assert!((d.built_compression() - 8.5).abs() < 1e-9);
        assert!((d.displacement() - 196.1e-6).abs() < 0.1e-6);
    }

    #[test]
    fn twins_fire_as_their_cranks_dictate() {
        let with = |layout| Design { layout, ..Design::stock() };
        assert_eq!(with(Layout::Inline360).firing_intervals(), vec![360.0, 360.0]);
        assert_eq!(with(Layout::Inline180).firing_intervals(), vec![180.0, 540.0]);
        assert_eq!(with(Layout::Flat).firing_intervals(), vec![360.0, 360.0]);
        let v = with(Layout::Vee(90.0)).firing_intervals();
        assert!((v[0] - 270.0).abs() < 1e-9 && (v[1] - 450.0).abs() < 1e-9, "{v:?}");
        let v = with(Layout::Vee(60.0)).firing_intervals();
        assert!((v[0] - 300.0).abs() < 1e-9 && (v[1] - 420.0).abs() < 1e-9, "{v:?}");
    }

    #[test]
    fn checks_catch_bad_designs() {
        let d = Design::stock();
        assert_eq!(d.check(), Ok(()));
        assert_eq!(Design { rod: 0.06, ..d }.check(), Err(Problem::Rod));
        assert_eq!(Design { compression: 20.0, ..d }.check(), Err(Problem::Compression));
        assert_eq!(Design { layout: Layout::Vee(10.0), ..d }.check(), Err(Problem::VeeAngle));
        for b in [0.04, 0.11] {
            for st in [0.03, 0.1] {
                let x = Design { bore: b, stroke: st, rod: (1.6 * st).max(0.05), ..d };
                assert_eq!(x.check(), Ok(()));
                assert!(x.crank().is_valid(), "crank for {b} × {st}");
                assert!((x.built_compression() - 8.5).abs() < 1e-9);
            }
        }
    }
}
