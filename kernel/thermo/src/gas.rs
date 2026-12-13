//! Ideal-gas mixtures of air, fuel vapour and burned products.
//!
//! Each species has a specific heat that rises linearly with temperature,
//! cv(T) = a + b·T (J/kg·K), fitted to JANAF tables between 300 and 2,500 K
//! (air: 0.72 → 1.00 kJ/kg·K at 2,000 K; products of stoichiometric petrol–air,
//! 72 % N₂, 13 % H₂O, 12 % CO₂ by mole: 0.76 → 1.18 kJ/kg·K at 2,500 K;
//! petrol vapour as iso-octane: 1.58 kJ/kg·K at 300 K). Internal energy is
//! u(T) = a·T + ½·b·T², measured from 0 K, so temperature follows from energy in
//! closed form.

pub const AIR: usize = 0;
pub const FUEL: usize = 1;
pub const BURNED: usize = 2;
pub const N: usize = 3;

/// Masses of air, fuel vapour and burned gas (kg).
pub type Comp = [f64; N];

#[derive(Clone, Copy, Debug)]
pub struct Species {
    pub name: &'static str,
    /// Gas constant, J/kg·K.
    pub r: f64,
    /// cv = a + b·T.
    pub a: f64,
    pub b: f64,
}

pub const REAL: [Species; N] = [
    Species { name: "air", r: 287.05, a: 667.0, b: 0.17 },
    Species { name: "fuel vapour", r: 72.9, a: 1100.0, b: 1.6 },
    Species { name: "burned gas", r: 288.3, a: 704.0, b: 0.19 },
];

/// Every species is air with constant cv (γ = 1.4): for checks against air-standard cycle theory.
pub const IDEAL: [Species; N] = [
    Species { name: "air", r: 287.05, a: 717.625, b: 0.0 },
    Species { name: "air", r: 287.05, a: 717.625, b: 0.0 },
    Species { name: "air", r: 287.05, a: 717.625, b: 0.0 },
];

/// A gas model: which species table to use.
#[derive(Clone, Copy, Debug)]
pub struct Model {
    pub sp: [Species; N],
}

impl Model {
    pub const REAL: Model = Model { sp: REAL };
    pub const IDEAL: Model = Model { sp: IDEAL };

    pub fn mass(m: &Comp) -> f64 {
        m.iter().sum()
    }

    /// Mixture gas constant, J/kg·K.
    pub fn r(&self, m: &Comp) -> f64 {
        let t = Self::mass(m);
        if t <= 0.0 {
            return self.sp[AIR].r;
        }
        (0..N).map(|i| m[i] * self.sp[i].r).sum::<f64>() / t
    }

    /// Internal energy of the mixture at temperature t, J.
    pub fn energy(&self, m: &Comp, t: f64) -> f64 {
        (0..N).map(|i| m[i] * (self.sp[i].a * t + 0.5 * self.sp[i].b * t * t)).sum()
    }

    /// Temperature for internal energy u: solves ½B·T² + A·T = u exactly.
    pub fn temperature(&self, m: &Comp, u: f64) -> f64 {
        let a: f64 = (0..N).map(|i| m[i] * self.sp[i].a).sum();
        let b: f64 = (0..N).map(|i| m[i] * self.sp[i].b).sum();
        if a <= 0.0 {
            return 0.0;
        }
        let u = u.max(0.0);
        // T = 2u / (A + √(A² + 2Bu)), the stable form of the quadratic root.
        2.0 * u / (a + (a * a + 2.0 * b * u).sqrt())
    }

    /// Heat capacity ratio γ = cp / cv of the mixture at t.
    pub fn gamma(&self, m: &Comp, t: f64) -> f64 {
        let mt = Self::mass(m);
        if mt <= 0.0 {
            return 1.4;
        }
        let cv: f64 = (0..N).map(|i| m[i] * (self.sp[i].a + self.sp[i].b * t)).sum::<f64>() / mt;
        (cv + self.r(m)) / cv
    }

    /// Specific enthalpy (J/kg) of gas with mass fractions `y` at t: h = u + R·T.
    pub fn enthalpy(&self, y: &Comp, t: f64) -> f64 {
        (0..N).map(|i| y[i] * (self.sp[i].a * t + 0.5 * self.sp[i].b * t * t + self.sp[i].r * t)).sum()
    }
}

/// Mass fractions of a composition (air if empty).
pub fn fractions(m: &Comp) -> Comp {
    let t = Model::mass(m);
    if t <= 0.0 {
        return [1.0, 0.0, 0.0];
    }
    [m[0] / t, m[1] / t, m[2] / t]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn temperature_inverts_energy() {
        let g = Model::REAL;
        let m = [0.0002, 0.000014, 0.00002];
        for t in [250.0, 300.0, 800.0, 2400.0] {
            let u = g.energy(&m, t);
            assert!((g.temperature(&m, u) - t).abs() < 1e-9);
        }
    }

    #[test]
    fn air_properties_match_tables() {
        let g = Model::REAL;
        let air = [1.0, 0.0, 0.0];
        // γ of air (JANAF): 1.400 at 300 K, 1.336 at 1,000 K, 1.288 at 2,000 K.
        assert!((g.gamma(&air, 300.0) - 1.400).abs() < 0.003);
        assert!((g.gamma(&air, 1000.0) - 1.336).abs() < 0.01);
        assert!((g.gamma(&air, 2000.0) - 1.288).abs() < 0.01);
    }
}
