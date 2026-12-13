//! fo-mech: rigid bodies, mass properties, contact and friction.
//!
//! Sprint 1 scope: stock parts on the workbench under gravity, with contact,
//! friction, restitution, rolling resistance, sleeping and the hand tool.
//! Joints and the direct mechanism solver arrive in Phase 3 (see ROADMAP.md §7.3).

pub mod mass;
pub mod world;

pub use fo_core;
pub use mass::{mesh_mass_props, MassProps, PartShape};
pub use parry3d_f64::math::{Pose, Rotation, Vector};
pub use world::{bench, Body, Grab, Surface, World, HAND_MAX_FORCE};
