# ADR 0006: Engines from your own parts, the dyno, and a velocity phase that drives whole mechanisms

- **Status:** Accepted (Sprint 5)
- **Date:** 2026-12-14

## Context

After Sprint 4 a player could draw any part and join parts with revolute, slider and rigid joints. But only the kit engine burned fuel. Sprint 5's goal was an engine drawn entirely in the Part Studio that starts, runs and is measured on a dyno against real engines. Changing its compression in the Part Studio had to change its power the way the physics says.

Four questions followed:

1. How does the kernel know which parts make a cylinder, and how big its chamber is?
2. How do you change a part that is already joined into a running engine?
3. What does a dyno measure, and how do we know its numbers are right?
4. The dyno's energy balance first came out 3–9 % short. Where did the energy go?

## Decision

### The crank train is found from the joints (`kernel/mech/src/train.rs`)

A cylinder starts from its piston. The kernel walks the player's joints:

- a slider that the piston runs on;
- a revolute from the piston (the wrist pin) to a rod;
- a revolute from the rod (the crank pin) to a crank;
- a revolute from the crank (the main bearing) to whatever holds it.

The bore axis is the slider's axis, with either sign. Stroke, rod length, offset and the crank's phase come from where the joints actually are, so nothing is typed in. Seven problems are named rather than guessed: no slider, no wrist pin, a rod that is not a rod, and so on.

The cylinder itself is stored independently of when it was measured:

- the crown, in the piston's own body frame;
- the head face, as a world point;
- the chamber volume beyond the bore's own cylinder;
- the bore.

The chamber's volume at any instant is `chamber + area · (head − crown) · axis`. It follows the piston exactly, however it got there. A cylinder that would let the crown reach the head (a clearance under 1/29 of the swept volume) is refused.

### The chamber is measured from the solids (`app/src/engine/player.ts`)

The app measures the cylinder, not the kernel, because the solids and manifold live in the page.

- **Bore.** The bounding circle of the top 40 % of the piston's vertices.
- **Head.** Rays from 25 points across the crown go up the bore axis until they hit another solid. The nearest and furthest hits give the gap, and which parts close the bore.
- **Chamber.** A tool solid is built in the bore frame: the bore's cylinder, 1 mm wider, from the crown to beyond the furthest hit. Every solid is subtracted from it with manifold, and the piece that holds a point just above the crown is the gas.
  - A slightly narrower column below the crown keeps ring grooves out of the chamber. Without it they added 1.27 cc and lowered the compression ratio from 8.5 to 8.15.
  - If the gas reaches the top of the tool, the chamber is open; if it reaches the tool's side, the bore wall fits too loosely. Either is refused with a sentence that says which.
- **Breathing.** Valves default to the stock single's timing scaled to the bore. They are edited in the usual BTDC/ABDC/BBDC/ATDC degrees, since cams and gears (Sprint 5 items 2 and 3) are deferred.

The Part Studio's engine templates (block, crankshaft, rod, piston) measure 68 × 54 mm, 196 cc, 8.52 : 1. The kernel's own copy of the bench single measures 8.50 : 1.

### Rebuilding a part in place ("Update the bench")

Changing a design rebuilds every bench copy of it where it lies.

- The design frame stays put, so a block whose head moved down 1.5 mm comes back with its base where it was.
- Its joints are made again at the same points. The point is taken from the kernel's own anchor on the part that is staying (`fo_joint_info` now returns both anchors and axes). A point a fraction of a millimetre off a crank's real axis would fight the bearing at every turn.
- Its cylinders are measured again from the new solids, with the same valves, controls and load.

Three bugs surfaced on the way, each now fixed and covered by the browser smoke test:

- **A stale snapshot.** Poses were read from a snapshot up to one tick older than the pause. A crank at 4000 rpm had moved by then.
- **Anchors as intended, not as made.** The app recorded each joint's anchor from the pose it intended, not where the kernel made it. Every joint now takes its anchor back from the kernel.
- **Collision groups by uid.** The no-collide group was remembered by uid. A part rebuilt under the same uid kept the old group's record but its new body was never told, so the block's hull collided with the whole train inside it.

### The dyno (`kernel/mech/src/dyno.rs`)

The dyno can be put on any revolute joint, as an eddy-current dyno would be.

- The joint's motor holds a set speed with up to 50 kN·m. Over whole turns, the brake power is minus the motor's work over time.
- From one run it also reports:
  - fuel and air flow;
  - the gas's indicated power, counted continuously (net of the atmosphere behind the piston), so the window need not hold whole cycles;
  - the power lost to friction anywhere in the mechanism.
- The joint's own motor and brake come back afterwards.

The panel sweeps eight speeds at full throttle. It shows torque, power, BMEP, brake efficiency and BSFC against Heywood's band for naturally aspirated petrol engines (8.5–10.5 bar BMEP), with marks for brake efficiency: 25 % (a small air-cooled single), 33 % (a good car engine), 40 % (the best production petrol engines).

### The velocity phase drives whole mechanisms (`kernel/mech/src/joint.rs`, `world.rs`)

Scenario 024 checks conservation of energy through the train: the gas's work on the piston must equal the dyno's power plus friction. At first it was 9.3 / 5.2 / 3.3 % short at 2000 / 3000 / 4000 rpm. The gap shrank only as h^0.7 when the timestep was cut, and solver iterations made no difference.

A probe found the cause. It motored the bare train with no gas and no friction, then pushed the piston with a steady force, which does no net work over a turn. The dyno's power grew with force²: 237 W at 2 kN, 3.1 kW at 8 kN.

Two things were wrong.

1. **Booking.** Motor and friction work were booked as the impulse times the speed *after* it. An impulse J that moves a joint's rate from u0 to u1 does J·(u0 + u1)/2 of work, exactly. The old booking overstated the motor's input by J²/2k every substep. That was about half the gap.
2. **Inelastic collisions every substep.** The motor's and friction's impulses were computed for the two bodies on the joint alone: the crank, without its welded flywheel and without the rod and piston. The next position solve then shared that velocity with the rest of the train, which amounts to an inelastic collision every substep.

The velocity phase is now a sequential-impulse solve:

- Motor and friction impulses accumulate over the passes, each clamped to what it may give in a substep.
- Between passes, every joint's forbidden relative velocity is projected out (RATTLE, the velocity partner of the SHAKE position solve already in use).
- The work done is booked once at the end, from each joint's rate before and after the whole phase.

Results:

- The steady push now costs 63 W against 14.4 kW of stroke work, down from 1.5 kW. That is a unit test.
- The energy balance closes to 0.54 % at the default 2 kHz.
- The crank train holds its set speed to 0.15 %.
- The bench single under 14 N·m runs at 4222 rpm, up from 4171, because less is lost to numerical friction.
- The solver is about 5 % slower (31.9k against 33.5k substeps/s on the canary).

### What was tried and rejected

- **Mid-substep pressure** (extrapolated from the last substep, or looked ahead along the adiabat) instead of the start-of-substep pressure on the piston. Both broke scenario 012's reversible compression: 23.6 % energy drift over 20 revolutions.
  - Force from the start-of-substep position *is* Störmer–Verlet with this predict step: x(n+1) = 2x(n) − x(n−1) + h²·F(x(n))/m. That is symplectic.
  - The apparent 2 % excess of "piston work" over gas work was the diagnostic's fault. It paired F(x(n)) with the forward step instead of the central difference.
- **More substeps for engines.** This halves the error for twice the cost. The coupled velocity phase removes most of it for 5 %.

### Robustness

- **The kernel keeps its last panic's message** (`fo_panic`, `fo_panic_len`). The worker catches a trap, stops stepping, and shows the message instead of failing silently.
- **NaN state.** A gas state that goes non-finite is refilled with fresh air at ambient, keeping fuel, cycle count and settings. The heat-loss cap no longer calls `clamp` on NaN bounds. That `clamp` was the panic behind the first failed rebuild.
- **Bad joints.** A joint with a non-finite point or axis is refused.

## Validation added

- **024 Dynamometer energy balance:**
  - gas work = brake + friction to 0.54 %, tolerance 1 %;
  - BMEP 10.35 / 10.29 / 9.19 bar at 2000 / 3000 / 4000 rpm, inside 8.5–10.5;
  - brake efficiency 28.6–30.1 %.
- **025 Compression ratio:**
  - indicated efficiency of the bench single at 6, 8.5 and 10 : 1 is 29.5, 33.2 and 34.6 %;
  - from 6 to 10 : 1 it gains ×1.174, against the air-standard Otto cycle's ×1.200 (γ = 1.3). A real engine gains less, since a smaller, hotter chamber loses more heat.
- **The browser smoke test now builds the template single.** It:
  - makes its cylinder from the solids;
  - starts it on the starter;
  - dynos it at 3000 rpm and checks BMEP is in band;
  - rebuilds the block with the head 1.5 mm lower;
  - checks that 10.5 : 1 gives 2–10 % more torque and higher brake efficiency.

## Consequences and limits

- **Collisions are still convex hulls.** Concave parts collide as their convex hull. Convex decomposition (Sprint 5 item 6) is deferred. Joined parts, and a cylinder's housing and piston, simply don't collide with each other, which covers the single but not a crank swinging through someone else's crankcase opening.
- **No physical roles, cams or gears yet** (Sprint 5 items 2–3). Ports, plugs and valve events are set in the cylinder's panel rather than read from faces and lobes. A cylinder needs a slider on its piston; a piston held only by its rod is not recognised.
- **Knock is not modelled.** In real engines on pump petrol, compression gains stop being free somewhere between 10 and 13 : 1, depending on the chamber and the fuel. Here they keep coming. The cylinder panel warns above 12.5 : 1.
- **The dyno blocks the physics worker for a whole sweep.** It takes a few seconds at real speed, during which the bench freezes. That is fine for a test bench, and it will move to a second world when one exists.
