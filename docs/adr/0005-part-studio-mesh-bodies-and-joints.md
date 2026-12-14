# ADR 0005: The Part Studio, bodies from any mesh, and joints between any parts

- **Status:** Accepted (Sprint 4)
- **Date:** 2026-12-14

## Context

After Sprint 3 the player could size an engine but not shape one: every part came from the kit or the stock rack. Sprint 4's direction became "like Fusion 360":

- build any part from sketches;
- put parts together with joints;
- run the result on the same physics as the engine.

The point is to try engines that don't exist yet, so nothing about a designed part may be faked:

- its mass and inertia must come from its real solid;
- its joints must be the same joints the engine's crank and piston use.

Three questions followed:

1. Where does solid geometry come from?
2. How does the kernel turn an arbitrary solid into a body?
3. How does the player join two parts without typing coordinates?

## Decision

### Geometry: manifold-3d in the page (`app/src/studio`)

- **Library.** Solids are built by [manifold](https://github.com/elalish/manifold) (`manifold-3d` 3.5.5, Apache-2.0, pinned exactly).
  - Its booleans always return a closed, oriented 2-manifold, which is exactly what mass properties need.
  - It is fast enough to rebuild the whole timeline on every edit; the barrel template takes about 0.2 s.
- **Loading.** The 540 KB wasm is embedded as base64 by `scripts/embed-wasm.mjs`, like the kernel. It lives in its own chunk, loaded the first time the Part Studio opens, so the bench doesn't wait for it.
- **Alternatives rejected for now:**
  - OpenCascade (B-rep, fillets, STEP): tens of MB of wasm.
  - A Rust CSG crate inside the kernel: less mature booleans, and it would grow the kernel's wasm for something only the editor needs.

  The B-rep question comes back with fillets, chamfers and STEP export (ROADMAP Phase 13).
- **The model** (`model.ts`) is a parametric timeline. A `PartDesign` has a name, a material and a list of features. Units are mm, with Y up.
  - **Sketches** sit on the top, front or right plane, at any offset, or on a flat face of the part picked in the viewport. A sketch holds shapes:
    - rectangles, circles, regular polygons, slots, or straight-segment outlines;
    - each one solid or a hole.

    The profile is the union of the solids minus the holes.
  - **Features:**
    - extrude: one way, both ways or flipped, with an optional twist;
    - revolve: about the sketch's vertical or horizontal axis, by any angle. A profile drawn on the wrong side of the axis is mirrored onto the right one;
    - pattern: circular or linear;
    - mirror.

    Extrudes and revolves join, cut or intersect. Any feature can be suppressed or moved, and a feature that fails reports why while the rest still build.
  - **No sketch constraints yet.** Shapes snap to each other and to a 1 mm grid, and their sizes are typed. The constraint solver stays in Phase 13.
- **Templates** (piston, flywheel, barrel, bracket, twisted rotor) are ordinary designs, so they double as tests: each must build as one piece with no errors.

### Bodies from any closed mesh (`mech::world::add_mesh`)

- **`MeshInfo::of(verts, tris, density)`** computes a mesh's mass properties.
  - It refuses a mesh that is not closed: every edge must be used exactly once in each direction. It also refuses a mesh with bad indices, non-finite values, or no volume.
  - Volume, centre of mass and inertia tensor come from the divergence theorem over the triangles: exact for the mesh, with no voxels and no sampling.
  - `principal_axes` diagonalises the tensor by cyclic Jacobi. `quat_from_matrix` turns the axes into the body's orientation.
- **Body frame.** As for every other body, the frame is the centre of mass along the principal axes, so the solver's inertia is diagonal. A part designed off-centre or tilted behaves correctly: it rests, tips and swings about its real principal axes.
- **Collider.** Each body collides as the convex hull of its vertices.
  - Meshes with more than 384 vertices are first thinned to one point per cell of a grid 1/48 of their size.
  - A degenerate hull falls back to the mesh's bounding box.
- **The WebAssembly API** adds:
  - `fo_in` (an input buffer);
  - `fo_mesh_mass` (weigh without adding);
  - `fo_add_mesh`, which can place a body by its design pose or its body pose;
  - `fo_set_group`.

  The app converts mm to m and sends copies, so a design is never shared between the worker and the page.
- **Saving.** Saves carry designs, not meshes. A placed part and every part in **My parts** is rebuilt from its design when the bench loads. A design that no longer builds is left out with a note, never half-loaded.

### Joints between any two parts

- **The same joints as the engine.**
  - Rigid, revolute and slider joints are the SHAKE-projected joints of ADR 0003, with their motors, friction, damping, brake and limits.
  - `fo_joint_add`, `fo_joint_remove`, `fo_joint_set` and `fo_joints` expose them.
  - The wasm side keeps a list of the player's joints. Remove and set refuse any other joint, so the UI can never pull the engine's crank out of its bearings.
- **Picking, like Fusion.** The Joint tool (J) picks an *origin* on each part, or on the bench, which always stays put.
  - **A flat face** gives its area centroid and normal. The face is found by flood-filling coplanar triangles from the one clicked.
  - **A round face** (a shaft, bore or boss) is recognised when neighbouring normals turn by 0–35° and stay perpendicular to one axis.
    - A least-squares (Kåsa) circle fit must miss by under 4 % of the radius.
    - The origin goes on the axis, at the end nearest the click, with the axis pointing out of the part.
- **Mating.** The moving part is placed so its origin meets the fixed one, with the two axes opposed (faces together) or aligned (Flip). The player can then slide it along the axis (Offset) and turn it about the axis (Angle).
  - While the player decides, the part is held at that pose in the viewport.
  - **Make joint** puts the body there and creates the joint at the shared origin.
- **Motors.**
  - A revolute motor takes rpm and a largest torque. A slider motor takes mm/s and a largest force.
  - The inspector reads back each joint's angle or travel, its speed, the motor's torque or force, and the motor's power.
  - The app sends the limit before the speed, because the kernel keeps no speed for a joint without a motor.
- **Ground** fixes a part where it lies with a rigid joint to the bench.
- **Collision groups.** Parts connected through joints, directly or through other parts, share a collision group (a union-find over the joints), and members of a group don't collide. A shaft can therefore sit in its bore even though both collide as convex hulls.
- **Saving.** Joints are saved as part indices, with the origin and axis in the fixed part's frame. On load each pair is put back at its saved pose and joined there, and motors are switched back on.

## Consequences

- **What is proved:**
  - **Scenario 022:** an L-shaped bracket built as a triangle mesh swings on a hinge with the period its mesh inertia predicts, to 0.000 %. Its principal axes come out tilted 14.6°.
  - **Kernel unit tests:** a mesh body has the same mass and inertia as the equivalent stock part; an off-centre mesh part rests on the bench; open or empty meshes are refused.
  - **Browser checks:**
    - a sketched 80 × 50 × 15 mm steel plate with a Ø22 hole weighs 0.14665 kg, against 0.14660 kg by hand;
    - the tutorial's cast-iron disc weighs 5.050 kg, against 5.051 kg.
  - **Smoke test:** a Part Studio flywheel on a motorised revolute joint reaches 300 rpm.
  - **Friction is real:** lying on the wood, the tutorial's disc needs 1.2 N·m to hold 300 rpm. Lifted 2 mm clear, it needs none.
- **Limits, as of this sprint:**
  - **Concave parts collide as their convex hull.** A flywheel's lightening holes and a bracket's inside corner are filled in for contact. Mass and inertia are exact, but a part can't sit in another part's hollow unless the two are joined. Convex decomposition (for example V-HACD or CoACD) is the fix.
  - **Designed parts don't burn fuel yet.** The gas model only runs inside the engine kit, where the kernel knows which faces make the chamber. A piston of the player's own in a barrel of their own is mechanically real but never fires. Recognising chambers from the player's own bore, piston and head is the next step (ROADMAP §42, Sprint 5).
  - **Joint limits, friction and damping** exist in the kernel API but have no controls yet.
  - **No fillets, chamfers, sweeps, lofts, shells or threads,** no sketch constraints, and no STEP or STL import or export.
  - **The kernel's broadphase is O(n²).** It is fine for dozens of parts. A full engine built from designed parts will want the sweep-and-prune of Phase 21.
