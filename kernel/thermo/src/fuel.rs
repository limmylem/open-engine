//! Fuels: heating value, stoichiometry and flame speed.

#[derive(Clone, Copy, Debug)]
pub struct Fuel {
    pub name: &'static str,
    /// Lower heating value, J/kg.
    pub lhv: f64,
    /// Stoichiometric air–fuel ratio by mass.
    pub afr: f64,
    /// Metghalchi–Keck laminar flame speed fit: S_L0 = bm + bphi·(φ − phim)² (m/s, 298 K, 1 atm).
    pub bm: f64,
    pub bphi: f64,
    pub phim: f64,
}

/// Petrol (gasoline), using the iso-octane flame-speed fit (Metghalchi & Keck 1982).
pub const GASOLINE: Fuel = Fuel { name: "Petrol", lhv: 43.4e6, afr: 14.7, bm: 0.305, bphi: -0.549, phim: 1.21 };

impl Fuel {
    /// Laminar flame speed, m/s, at equivalence ratio `phi`, unburned temperature `t_u` (K),
    /// pressure `p` (Pa), and burned-gas (residual) mass fraction `xr`.
    pub fn laminar_flame_speed(&self, phi: f64, t_u: f64, p: f64, xr: f64) -> f64 {
        let s0 = self.bm + self.bphi * (phi - self.phim).powi(2);
        if s0 <= 0.0 || phi <= 0.0 {
            return 0.0;
        }
        let alpha = 2.18 - 0.8 * (phi - 1.0);
        let beta = -0.16 + 0.22 * (phi - 1.0);
        let dilution = (1.0 - 2.06 * xr.max(0.0).powf(0.77)).max(0.0);
        s0 * (t_u / 298.0).powf(alpha) * (p / 101_325.0).powf(beta) * dilution
    }

    /// Laminar flame speed at 298 K and 1 atm: below about 5 cm/s a spark cannot light the mixture.
    pub fn base_flame_speed(&self, phi: f64) -> f64 {
        (self.bm + self.bphi * (phi - self.phim).powi(2)).max(0.0)
    }
}

/// Wiebe mass-fraction-burned curve, x in [0, 1] of the burn duration (a = 6.908 → 99.9 % burned, m = 2).
pub fn wiebe(x: f64) -> f64 {
    if x <= 0.0 {
        0.0
    } else if x >= 1.0 {
        1.0
    } else {
        1.0 - (-6.908 * x * x * x).exp()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flame_speed_matches_published_values() {
        // Iso-octane, stoichiometric, 298 K, 1 atm: about 0.27 m/s.
        let s = GASOLINE.laminar_flame_speed(1.0, 298.0, 101_325.0, 0.0);
        assert!((s - 0.281).abs() < 0.01, "{s}");
        // Fastest slightly rich.
        assert!(GASOLINE.base_flame_speed(1.2) > GASOLINE.base_flame_speed(0.9));
        assert_eq!(wiebe(0.0), 0.0);
        assert!(wiebe(1.0) == 1.0 && (wiebe(0.999999) - 0.999).abs() < 1e-3);
    }
}
