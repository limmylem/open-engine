//! fo-mech: rigid bodies, mass properties, contact, friction, joints and engines.
//!
//! Parts on the workbench under gravity, with contact, friction, restitution,
//! rolling resistance, sleeping and the hand tool; weld, hinge and slider joints
//! with motors, bearing friction and brakes; and piston engines whose cylinder gas
//! (from fo-thermo) pushes on real pistons.

pub mod assembly;
pub mod design;
pub mod engine;
pub mod joint;
pub mod mass;
pub mod rig;
pub mod dyno;
pub mod train;
pub mod world;

pub use fo_core;
pub use fo_thermo;
pub use design::{CylFrame, Design, Layout};
pub use engine::{Engine, EngineSpec};
pub use joint::{Joint, JointKind, Motor};
pub use mass::{crank_dims, mesh_mass_props, piston_dims, principal_axes, quat_from_matrix, rod_dims, MassProps, PartShape};
pub use parry3d_f64::math::{Pose, Rotation, Vector};
pub use dyno::{dyno_point, DynoPoint, DYNO_MAX_TORQUE};
pub use train::{make_cylinder, Breathing, Cylinder, CylinderProblem, Made, Train, TrainProblem};
pub use world::{bench, Body, Grab, MeshInfo, Surface, World, HAND_MAX_FORCE};
