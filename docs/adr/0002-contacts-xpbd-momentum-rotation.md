# ADR 0002: Substepped XPBD contacts with a momentum-based rotation integrator

- **Status:** Accepted (Sprint 1)
- **Date:** 2026-12-13

## Context

Sprint 1 needs parts that fall, slide, bounce, roll and come to rest on the bench. They must behave correctly against analytic answers, not just look plausible. Later phases add stiff joints and high-speed crank trains, so the contact method must take more constraints without a rewrite.

## Decision

- **Contacts:** substepped XPBD (Müller et al., *Detailed Rigid Body Simulation with Extended Position Based Dynamics*, 2020) at a fixed substep of h = 1/2000 s, with one solver iteration per substep.
  - The position pass solves non-penetration and static friction.
  - The velocity pass applies dynamic Coulomb friction, restitution (switched off below the 2gh bounce threshold), and rolling and spin resistance.
  - Surface pairs combine friction with a geometric mean, restitution with the minimum, and rolling resistance with the maximum.
- **Free flight is exact.** A body in no contact moves by x += v·h + ½·a·h². With constant gravity this matches the analytic free fall to rounding (5×10⁻¹⁴ m after 1 s).
- **Bodies in contact use symplectic Euler,** as in the paper. With the exact prediction, the normal constraint carried only half the weight, so friction was half strength. The first friction-slide test went 55 % too far.
- **Rotation state is world angular momentum L, not ω.**
  - Each substep finds the orientation by the exact exponential map at the midpoint orientation. ω comes from L through the world inverse inertia, with three fixed-point iterations.
  - A body no constraint touched keeps its end-of-step L and ω. Its velocity is not re-derived from position change, which would add first-order error.
  - With this, a torque-free asymmetric body conserves |L| and kinetic energy to about 1×10⁻¹¹ over 10 s, and shows the intermediate-axis (tennis-racket) flip. A first-order quaternion update lost 11 % of its energy.
- **Mass properties** use closed forms for primitives. Meshes use Eberly's polyhedral integration, so any future parametric or CAD part gets exact properties from its triangles.
- **Sleeping** freezes a body whose motion stays below a threshold for 0.6 s. A moving body that touches it, the hand tool, or an edit wakes it.

## Consequences

- Contacts, joints (Phase 3) and gear meshes (Phase 4) can share one constraint loop.
- The performance canary (12 steel pucks dropped on the bench) runs about 41,000 substeps per second on one core: 20× real time at 2 kHz.
- XPBD is still a first-order method for stiff constraint chains. The roadmap keeps a reduced-coordinate or exact solver for crank trains (section 7). Validation scenarios guard any later change.
