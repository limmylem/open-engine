# ADR 0003: Joints, a gas-coupled piston, and an engine built from parts

- **Status:** Accepted (Sprint 2)
- **Date:** 2026-12-13

## Context

Sprint 2's goal was the first playable engine. The player builds a single-cylinder four-stroke from parts on the bench, starts it, and it runs on the physics, not on a torque curve. That needs three things the Sprint 1 kernel lacked:

1. joints that hold a crank train together at thousands of rpm without bleeding energy;
2. a gas model of the cylinder that pushes on the simulated piston;
3. an assembly layer that turns loose parts into those bodies, joints and gas as the player fits them.

## Decision

### Joints (`mech::joint`)

- **Types:** weld, hinge and slider, as XPBD position constraints in the same substep loop as contacts (Müller et al. 2020, §3.3).
- **SHAKE projection.** The error is measured at the current poses, but corrections act along the lever arms the bodies had at the start of the substep (Ryckaert, Ciccotti & Berendsen 1977).
  - Plain PBD projects along end-of-step arms. That damps a pendulum by about 1 % of its swing per period at 2 kHz.
  - With SHAKE the scheme is symplectic, and the swing is kept.
- **Block solve.** A joint's positional rows (all three for a point, the two across the axis for a slider) are solved together through the effective-mass matrix of both bodies, rather than one direction at a time as plain PBD does. This converges even when a body's translation and rotation respond very differently, as a light rod pinned to a heavy flywheel does.
- **Velocity-level effects** act about (or along) a joint's free axis:
  - a motor with a target speed and a torque limit, optionally one-way (the starter's overrunning clutch);
  - Coulomb bearing friction that grows with load;
  - viscous drag;
  - a brake (the dynamometer load).
- **Limits** keep a slider's travel in range: the piston can't leave the bore.

### The gas pushes the piston (`thermo`, `mech::engine`)

- **The cylinder is a single-zone ("0-D") model,** the standard first model of engine simulation (Heywood ch. 14):
  - three ideal-gas species, with heat capacities fitted to JANAF data so γ falls as the gas heats;
  - compressible, possibly choked, flow through the throttle and each valve's curtain area;
  - a spark-lit Wiebe burn whose duration follows the Metghalchi–Keck laminar flame speed, scaled by turbulence from piston speed and slowed by residual gas;
  - Woschni heat transfer to the walls.
- **Leapfrog coupling.** Each substep, the piston is pushed with the pressure at the start of the substep, when its position is known exactly. The gas then takes the volume change the piston actually made, doing ∫p·dV with an implicit trapezoid (three fixed-point iterations).
  - The mechanism's kinetic energy changes by p_n·(ΔV_{n−1} + ΔV_n)/2. The gas loses ½(p_n + p_{n+1})·ΔV_n. Summed over steps the two telescope into each other, so the coupling neither creates nor destroys energy.
  - Explicit Euler in the gas work step drifted p·V^γ by about 1 % a revolution. The trapezoid holds it to 0.002 % (scenario 012).
- **Valve timing and spark** follow the crank hinge's angle, as a camshaft geared 2 : 1 would.
- **Cycle statistics** (work, IMEP, efficiency, volumetric efficiency, peak pressure) are booked from bottom dead centre after expansion to the next. The spark and the burn it starts then fall in the same cycle.
- **Two-layer walls.** A thin skin that the gas heats quickly sits on a heavy bulk casting that the fins cool, joined by a conductance.
- **Cold starts.** The share of carburetted petrol that evaporates rises from 45 % to 100 % as the skin warms from 293 K to 340 K; the rest is lost on the port walls. A cold engine is too lean to light without the choke, and a warm engine floods with it on. No rule says "needs choke": it follows from the evaporation.
- **Calibration** to a 196 cc air-cooled single:
  - burn completeness 0.95;
  - intake and exhaust valve sizes and lifts;
  - throttle bore;
  - bearing, ring and slider friction;
  - muffler back pressure.

  At full throttle with 14 N·m on the brake it gives IMEP 10.3 bar, indicated efficiency 33 % and volumetric efficiency 80 % at about 4,200 rpm (scenario 014).

### Building it from parts (`mech::assembly`)

- **Twelve slots** with a dependency order: crankcase → crankshaft → flywheel / rod; cylinder → piston (needs the rod too) → head → plug, carburettor, exhaust; carburettor → tank; flywheel → starter.
- **Fitting a part** makes it real in the kernel:
  - Moving parts (crankshaft, flywheel, rod, piston) become bodies joined by hinges, a weld and a slider.
  - Bolted parts become fixtures in their own collision group. They are part of the workshop, so they can't knock the crank train about.
- **The gas exists only when the head and piston are both fitted.** Each other part switches on what it provides: the plug the spark, the carburettor the fuel and throttle, the tank the supply, the exhaust its back pressure, the starter its motor.
- **Taking a part off** reverses this. Parts that depend on it must come off first.
- **The app** renders each part in the engine's frame and maps it onto its kernel body. While a kit part is held near its socket, it shows a ghost of where it will fit. A held part snaps if:
  - the hand is within 10 cm across the bench and 35 cm in height of its socket; or
  - the pointer's line of sight passes within 6 cm of the socket.

  The snap goes by the hand rather than the part, because a part often can't reach its socket bodily (a crankshaft held over the crankcase rests on top of it).

## Consequences

- An engine is a set of ordinary bodies and joints. Later sprints can open the kit up into free-form design (any bore, stroke, rod, cylinder count or layout) without changing the solver.
- The 0-D gas model has no wave dynamics, knock or emissions. The roadmap's later phases add 1-D gas dynamics in the intake and exhaust, and a knock model.
- Running an engine needs five inner substeps (10 kHz) for the gas. The browser still runs it at real time on one core: about 31,000 substeps a second, 15× real time headless.
- The fixed rev limiter at 4,200 rpm stands in for a governor. Unloaded, the engine runs up to it even at part throttle.
