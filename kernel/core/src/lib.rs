//! fo-core: units, constants and shared numerics for the FIRING ORDER kernel.
//!
//! Everything inside the kernel is SI (metres, kilograms, seconds, newtons)
//! in 64-bit floats. Conversions to display units happen at the edges.

/// Standard gravity, m/s².
pub const G0: f64 = 9.806_65;

/// Unit helpers. Values are always stored in SI; these convert at the boundary.
pub mod units {
    pub const MM: f64 = 1.0e-3;
    pub const INCH: f64 = 0.0254;
    pub const GRAM: f64 = 1.0e-3;

    #[inline]
    pub fn mm(v: f64) -> f64 {
        v * MM
    }
    #[inline]
    pub fn to_mm(m: f64) -> f64 {
        m / MM
    }
    #[inline]
    pub fn inch(v: f64) -> f64 {
        v * INCH
    }
    /// Density from g/cm³ to kg/m³.
    #[inline]
    pub fn g_per_cc(v: f64) -> f64 {
        v * 1000.0
    }
}

/// Ambient conditions of the workshop the bench stands in.
#[derive(Clone, Copy, Debug)]
pub struct Ambient {
    pub gravity: [f64; 3],
    pub temperature_k: f64,
    pub pressure_pa: f64,
}

impl Default for Ambient {
    fn default() -> Self {
        Self { gravity: [0.0, -G0, 0.0], temperature_k: 293.15, pressure_pa: 101_325.0 }
    }
}

/// Fixed-step clock. The kernel always advances in whole substeps of `h`,
/// so results are deterministic and slow motion keeps full fidelity.
#[derive(Clone, Copy, Debug)]
pub struct Clock {
    pub h: f64,
    pub steps: u64,
}

impl Clock {
    pub fn new(h: f64) -> Self {
        Self { h, steps: 0 }
    }
    pub fn time(&self) -> f64 {
        self.steps as f64 * self.h
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unit_round_trip() {
        assert!((units::to_mm(units::mm(86.0)) - 86.0).abs() < 1e-12);
        assert!((units::inch(1.0) - 0.0254).abs() < 1e-15);
        assert_eq!(units::g_per_cc(7.85), 7850.0);
    }
    #[test]
    fn clock_is_exact_multiple() {
        let mut c = Clock::new(0.0005);
        c.steps = 2000;
        assert!((c.time() - 1.0).abs() < 1e-12);
    }
}
