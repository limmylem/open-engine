# Open Engine

A 3D, physics-first engine design sandbox. You start at a flat wooden workbench. A parts cabinet holds the mechanical parts you need to build an engine, including engines nobody has built yet. Nothing is scripted: the physics decides whether your design runs.

- **Plan:** [ROADMAP.md](ROADMAP.md) covers the vision, the physics fidelity contract, 25 build phases, the parts catalog and the validation plan.
- **Status:** Sprint 5 is built: **engines made of your own parts.**
  - Draw a block, crank, rod and piston in the Part Studio, join them, and the game measures the cylinder from the solids and fires it.
  - Put a **dyno** on any shaft to read torque, power, BMEP and efficiency against real engines.
  - Change a part and **update the bench**: lower the head 1.5 mm and the engine goes from 8.5 to 10.5 : 1, with about 5 % more torque.
- **Earlier sprints:**
  - Sprint 4: the **Part Studio** to design any part from sketches, weighed from the real solid, and **joints** to put parts together.
  - Sprint 3: design an engine (a single or a twin, any bore, stroke, rod, compression and cam timing), build it on the bench and run it, with or without a governor.
  - Sprint 2: the first buildable engine and the tutorial.
  - Sprint 1: the bench, the parts cabinet, a CAD camera and a validated rigid-body kernel.
- **New here?** Follow [the tutorial](docs/TUTORIAL.md), or press **Tutorial** in the game.

## What works today

### Design any part (Part Studio)

Press **Part Studio** in the top bar. It works like a small Fusion 360: a timeline of features, each built on a sketch.

- **Sketch** on the top, front or side plane, at an offset, or on any flat face of the part. Draw:
  - rectangles, circles, polygons, slots, or outlines of straight segments;
  - each shape as a solid or as a hole.

  Shapes snap to each other and to a 1 mm grid, and you can type exact sizes.
- **Features:**
  - extrude, one way, both ways or flipped, with an optional twist;
  - revolve about the sketch's vertical or horizontal axis, by any angle;
  - circular or linear patterns;
  - mirrors.

  Each feature joins, cuts or intersects the solid. Edit any feature later, switch it off, or move it up or down the timeline.
- **The solid is real:** a closed triangle mesh built by [manifold](https://github.com/elalish/manifold).
  - The kernel takes its volume, mass, centre of mass and inertia tensor straight from the mesh, in any of the nine materials.
  - For a sketched 80 × 50 × 15 mm steel plate with a Ø22 hole, the mass comes out within 0.04 % of the hand calculation.
- **Templates** to start from: a piston with its pin bosses, a spoked flywheel, a finned barrel, an angle bracket and a twisted rotor.
- **Place it on the bench.**
  - It becomes a body like any other: it falls, slides and collides, with its principal axes found by the kernel.
  - Parts you design are kept in **My parts** in the cabinet, saved with the bench, and can be edited again.

### Put parts together (joints)

- **Pick two faces.** With the **Joint** tool (J), click a face on the part that stays put (or a spot on the bench), then one on the part that moves.
  - A round face (a shaft, a bore or a boss) snaps to its axis.
  - A flat face snaps to its centre.
- **Preview it.** The moving part jumps into place, faces together.
  - Choose **rigid**, **revolute** (a hinge) or **slider**.
  - Flip it, set an offset along the axis, or turn it about the axis, then press **Make joint**.
- **Run it.** Revolute and slider joints take a **motor**: a speed in rpm or mm/s, up to a torque or force you set. The inspector shows each joint's angle or travel, speed, motor torque and power.
- **Ground** fixes a part to the bench where it lies. Parts joined to each other stop colliding with each other.
- Joints use the same solver as the engine's crankshaft and piston. They are saved with the bench, motors and all.

### An engine from your own parts

- **Set out a single to build on.** On the **Engine** tab, this lays out the Part Studio's engine templates, joined as you would join them:
  - a finned block with its head, grounded;
  - a crankshaft with its flywheel, on a revolute in the block's bearings;
  - a rod on the crank pin and on the wrist pin;
  - a piston on a slider up the bore.

  The templates are also in the Part Studio to start your own from.
- **Make a cylinder.** Select a piston and press **Make a cylinder…**.
  - The game finds the crank train from your joints: slider, wrist pin, crank pin, main bearing.
  - It measures from the solids: the bore from the piston; the head by looking up the bore; the chamber's volume by subtracting every solid from the bore with manifold.
  - You see the stroke, swept volume and compression ratio before you commit, and can edit the valve timing in the usual degrees.
  - Anything that won't work is refused with a reason: an open chamber, a loose bore, a crown that would hit the head.
- **Hold to start**, then use throttle, choke, ignition and a brake load. A pressure–volume loop is drawn from the running cylinder.
- **Dyno.** It sweeps eight speeds at full throttle and gives torque, power, BMEP, brake efficiency and BSFC per point. These are set against the band naturally aspirated petrol engines reach (8.5–10.5 bar BMEP), with efficiency marks for a small single, a good car engine and the best production engines.
- **Change it.** Edit a part's design and press **Update the bench**. Every copy is rebuilt where it lies, rejoined at the same points, and its cylinder is measured again. On the template single, raising compression from 8.5 to 10.5 : 1 gives about 5 % more torque, and at 3,000 rpm brake efficiency rises from 28.6 % to 30.2 %.
- **Joint settings.** Each revolute and slider has friction, damping and (for sliders) travel stops, in the inspector.

### Design an engine

- **Layouts.** A single, an inline twin with its crank pins together (360°) or opposite (180°), a V-twin of any angle from 40° to 120° with both rods on one pin, or a flat (boxer) twin.
- **Dimensions.** Bore 40–110 mm, stroke 30–100 mm, connecting rod, compression ratio 5–14 : 1, the four valve events, and the flywheel's diameter. The designer refuses what can't be built, and says why.
- **What follows from it,** worked out as you type: displacement, bore : stroke and rod : crank ratios, firing intervals, valve durations and overlap, the rev limit and piston speed there, and a rough power figure.
- **Presets** to start from: the bench single, a big single, a short-stroke revver, both parallel twins, two V-twins and a boxer.
- **Build this engine.** The stand takes the old engine apart and lays out the new kit, every part sized from your numbers: a two-throw crank for an inline twin, a long shared pin for a V-twin, a V-shaped or flat crankcase, heads and carburettors scaled to the bore.
- **The firing order comes from the crank.** Each cylinder has its own gas model pushing on the same crankshaft. An inline 180° twin fires 180° then 540° apart, and a 90° V-twin 270° then 450°, because that is when its pistons reach the top, not because a table says so.

### Build and run it

- **The engine kit.** The stock kit is twelve parts for a 196 cc air-cooled single (68 × 54 mm, 8.5 : 1): crankcase, crankshaft, flywheel, connecting rod, cylinder, piston, cylinder head, spark plug, carburettor, exhaust, fuel tank and starter motor. A twin has nineteen: each cylinder has its own rod, cylinder, piston, head, plug, carburettor and exhaust.
- **Build it by hand.** Drag each part onto the engine stand and a green ghost shows where it fits; let go and it goes on. Parts go on in a real build order, and come off in reverse.
- **Moving parts are real bodies.** The crankshaft and flywheel turn in their bearings on hinges, the piston slides in its bore, and the rod links them. You can turn the flywheel by hand and watch the piston follow through the cutaway.
- **Simulated gas.** The cylinder's gas is simulated through every stroke:
  - it flows through the throttle and both valves;
  - the spark lights it and it burns at a rate set by the flame speed;
  - it pushes the piston and loses heat to the walls.

  Torque, speed and power come out of that; none of them is a lookup table.
- **Real starting behaviour.** A cold engine needs the choke, because only part of the petrol evaporates on cold metal. Once it is warm, the choke floods it.
- **A governor.** A flyweight governor with a dashpot works the throttle plate to hold a speed, drooping 8 % from no load to full load as real ones do. With it on, the throttle lever sets the speed.
- **Engine panel.**
  - Controls: starter, ignition, choke, governor, throttle (or governed speed) and a brake load.
  - Readings: rpm, brake power, IMEP, efficiency, volumetric efficiency, manifold pressure, λ, peak pressure, wall and exhaust temperatures, and fuel; on a twin, each cylinder side by side.
  - A live pressure–volume loop of the last cycle, one per cylinder.
- **Cutaway view,** animated valves, throttle and choke levers, and a fuel gauge on the tank.
- **Guided tutorial** in the game, from the empty bench to a running engine under load.

### The bench

- **The bench.** A maple butcher-block workbench in a small workshop, with a lamp, a pegboard, a measuring grid in mm or inches, and shadows.
- **Parts cabinet.** Ten pieces of stock: steel bar, cast-iron flywheel blank, aluminium tube and block, brass hex bar, bearing ball, copper disc, oak block, nylon puck and titanium bar. A form lets you cut your own stock in any of nine materials.
- **Kernel-computed properties.** Every part's mass, volume and inertia tensor comes from its geometry and material density. The Rust kernel computes them; nothing is typed in by hand.
- **Real contact physics.** Parts fall, bounce, slide, roll and come to rest under substepped XPBD contact with Coulomb friction, restitution and rolling resistance. The kernel runs 2,000 steps per simulated second.
- **Hand tool.** Drag a part to pick it up and throw it. A spring carries it, so the part keeps its real weight and inertia.
- **Camera.** Orbit, pan, zoom, focus, and top, front, side and iso views. Touch works too.
- **Inspector.** Live height, speed, spin and kinetic energy, plus friction and restitution, for the selected part.
- **Editing.** Undo and redo, autosave, sim pause and step, and slow motion down to 1/100×.
- **Workshop tools:**
  - a tape measure (M);
  - snapping to the grid and to 15° (N);
  - turning a part with a ring or in 15° steps, and tipping it over;
  - duplicating stock and searching the cabinet;
  - a lamp you can dim or switch off.

## Layout

```
/app          TypeScript: React UI, Three.js renderer, kernel client (Web Worker),
              and the Part Studio (/app/src/studio: sketches, features, manifold-3d solids)
/kernel       Rust workspace
  /core       units, constants, ambient conditions, clock
  /mech       part shapes, mass properties, the rigid-body world, contacts, joints,
              engine designs and their layouts,
              the gas-coupled engine and the engine-kit assembly
  /thermo     the cylinder's gas: properties, valve and throttle flow, combustion, heat loss,
              and the governor on its throttle
  /wasm       the WebAssembly interface (a plain C ABI, no imports)
  /validate   headless validation runner
/validation   scenarios with analytic answers and tolerances
/docs         the tutorial and the architecture decision records (/docs/adr)
```

## Build and run

You need Rust (stable) with the `wasm32-unknown-unknown` target, and Node 22.

```bash
rustup target add wasm32-unknown-unknown
```

```bash
cd app && npm ci && npm run dev
```

`npm run dev` builds the kernel to WebAssembly, embeds it in the app, and starts Vite.

## Tests

| Command | What it checks |
|---|---|
| `cargo test --manifest-path kernel/Cargo.toml` | Unit tests: units, mass properties, free fall, resting contact, joints, gas properties, design limits, firing intervals, building the engine kit, starting it, failing to start it cold without the choke, every twin layout running, and the governor holding speed under load |
| `cargo run --release --manifest-path kernel/Cargo.toml -p fo-validate` | The validation scenarios against analytic answers, plus a performance canary. It writes `validation/report.md` and fails on any miss. |
| `cd app && npm run build && npm run typecheck` | The app builds and type-checks |
| `cd app && npm run preview` then `npm run test:e2e` | A browser smoke test: the kit settles on the bench, a dropped ball lands, the hand tool moves a part, the engine builds and starts, a V-twin is designed, built and runs on both cylinders, a Part Studio flywheel weighs what it should and a motorised joint brings it to 300 rpm, and the phone layout fits. Then the Part Studio single is set out, made into a cylinder from its solids, started, put on the dyno (BMEP in band), and rebuilt at 10.5 : 1, which must give 2–10 % more torque and better efficiency. Nothing may log errors. |
| `cd app && npm run test:visual` | Screenshots of the bench, the engine and a V-twin against committed baselines (fails if more than 2 % of pixels differ) |

### Validation results

| Scenario | Result |
|---|---|
| Free fall, 1 s | position error 5×10⁻¹⁴ m |
| Mass properties of every shape | worst relative error 6×10⁻⁵ against closed form |
| Block at rest on the bench | 0.000 mm drift, falls asleep |
| Friction slide, μ = 0.35 | 139.3 mm against 139.8 mm theory |
| Torque-free spin of an asymmetric body | momentum and energy conserved to 1×10⁻¹¹; shows the tennis-racket flip |
| Ball bounce, e = 0.3 | 17.9 mm against 18.0 mm theory |
| Bar pendulum on a hinge, 5° and 90° | period matches the elliptic-integral answer to 0.000 %, no energy drift |
| Block on a frictionless slider down a 30° incline | +0.1 % travel, no drift off the axis |
| Crank train at 3,000 rpm | piston within 0.0023 mm of slider-crank kinematics, speed held to 0.15 % |
| Flywheel spin-up and coast-down | spin-up and stop time match theory to 0.01 % |
| Sealed cylinder, motored | p·V^γ held to 0.002 % |
| Air-standard Otto cycle in the running crank train | efficiency 57.4 % against 57.5 % theory |
| The bench single, full throttle, 14 N·m | 4,222 rpm, 6.2 kW, IMEP 10.3 bar, indicated efficiency 33 %, volumetric efficiency 80 %, every cycle fired |
| Twins at full throttle, 28 N·m: inline 360°, inline 180°, V 90°, flat | fire 360/360°, 181/539°, 270/450° and 360/360° apart, against 360/360°, 180/540°, 270/450° and 360/360° from the crank |
| The bench single on its governor, set to 3,600 rpm | 3,651 ± 44 rpm unloaded; 3,428 ± 3 rpm under 10 N·m, where its 8 % droop predicts 3,441 |
| A 445 cc big single (90 × 70 mm), 37 N·m | IMEP 11.3 bar, indicated efficiency 34 %, volumetric efficiency 85 % |
| An oversquare 80 × 40 mm single at 10.5 : 1, spark 28° | IMEP 9.8 bar, indicated efficiency 32 %, volumetric efficiency 78 % |
| An L-shaped bracket built as a triangle mesh, swinging on a hinge | period 0.87895 s against 0.87895 s from its mesh inertia (−0.000 %); its principal axes are found tilted 14.6° |
| The bench single's parts on a player's own joints, cylinder found from them | 8.50 : 1 and 54.0 mm stroke found; speed, IMEP and efficiency within 0.7 % of the kit engine's |
| Dyno on the bench single at 2,000, 3,000 and 4,000 rpm, full throttle | brake power + friction = gas work to 0.54 %; BMEP 10.4, 10.3 and 9.2 bar (real engines: 8.5–10.5); brake efficiency 29–30 % |
| The bench single at 6, 8.5 and 10 : 1 | indicated efficiency 29.5, 33.2 and 34.6 %: ×1.174 from 6 to 10 : 1, against ×1.200 for the ideal Otto cycle, as heat loss predicts |
| Performance canary, 12 parts settling | 25,000–45,000 substeps/s (12–22× real time) depending on the machine; about 110,000 once they come to rest |
