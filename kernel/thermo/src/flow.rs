//! Compressible flow through a restriction (a valve curtain, a port, a throttle).

/// Mass flow (kg/s) from the upstream side (p_up, t_up, gas constant r, ratio of
/// specific heats gamma) to a downstream pressure p_down, through effective area
/// `area` (discharge coefficient × geometric area). Zero if p_down ≥ p_up.
///
/// Isentropic nozzle flow, choked below the critical pressure ratio
/// (Heywood, *Internal Combustion Engine Fundamentals*, App. C). Very close to
/// equal pressures the √(1 − pr) behaviour is replaced by a straight line, so an
/// explicit integrator settles instead of chattering.
pub fn orifice(area: f64, p_up: f64, t_up: f64, r: f64, gamma: f64, p_down: f64) -> f64 {
    if area <= 0.0 || p_up <= p_down || p_up <= 0.0 || t_up <= 0.0 {
        return 0.0;
    }
    let g = gamma;
    let pr = (p_down / p_up).max(0.0);
    let crit = (2.0 / (g + 1.0)).powf(g / (g - 1.0));
    let psi = |pr: f64| {
        if pr <= crit {
            g.sqrt() * (2.0 / (g + 1.0)).powf((g + 1.0) / (2.0 * (g - 1.0)))
        } else {
            (2.0 * g / (g - 1.0) * (pr.powf(2.0 / g) - pr.powf((g + 1.0) / g))).max(0.0).sqrt()
        }
    };
    const LIN: f64 = 0.995;
    let f = if pr > LIN { psi(LIN) * (1.0 - pr) / (1.0 - LIN) } else { psi(pr) };
    area * p_up / (r * t_up).sqrt() * f
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choked_flow_matches_textbook() {
        // Air at 1 bar, 300 K into vacuum through 1 cm²: ṁ = 0.0404·A·p0/√T0 ≈ 0.02333 kg/s.
        let m = orifice(1e-4, 1e5, 300.0, 287.05, 1.4, 0.0);
        assert!((m - 0.02333).abs() < 2e-5, "{m}");
    }

    #[test]
    fn no_flow_at_equal_pressure() {
        assert_eq!(orifice(1e-4, 1e5, 300.0, 287.05, 1.4, 1e5), 0.0);
        assert!(orifice(1e-4, 1e5, 300.0, 287.05, 1.4, 0.9999e5) < 1e-4);
    }
}
