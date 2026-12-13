//! fo-thermo: working gases, flow through valves and throttles, combustion and
//! heat loss — the gas side of an engine.
//!
//! The model is a single-zone ("0-D") cylinder, the standard first model of
//! engine simulation (Heywood, *Internal Combustion Engine Fundamentals*, ch. 14):
//!
//! - **Gas:** three ideal-gas species (air, fuel vapour, burned products), each with
//!   a heat capacity that rises with temperature, so γ falls as the gas heats.
//! - **Flow:** compressible, possibly choked, flow through each valve's curtain
//!   area and through the throttle, in either direction (Heywood App. C).
//! - **Intake:** ambient air → throttle → carburettor (fuel metered in proportion
//!   to the air) → intake manifold volume → intake valve.
//! - **Combustion:** a spark at a set crank angle lights the charge if it can burn.
//!   Laminar flame speed follows Metghalchi & Keck (1982), with dilution by
//!   residual gas; turbulence scales with piston speed; mass burns along a Wiebe curve.
//! - **Heat loss:** Woschni's correlation (1967) into a two-layer wall: a thin skin the
//!   gas heats quickly, on a heavy casting that the fins cool.
//! - **Energy:** the first law, dU = Σh·dm + dQ_comb − dQ_wall − p·dV, sub-stepped
//!   finely within each mechanical substep.

pub mod gas;
pub mod flow;
pub mod fuel;
pub mod cylinder;

pub use cylinder::{CycleStats, CylinderGas, Geometry, Settings, ValveSpec, CYCLE_DEG, CYCLE_START};
pub use fuel::{Fuel, GASOLINE};
pub use gas::{Comp, AIR, BURNED, FUEL};
