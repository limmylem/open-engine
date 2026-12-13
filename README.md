# Open Engine

A 3D, physics-first engine design sandbox. You start at a flat wooden workbench. A parts cabinet holds the mechanical parts you need to build an engine, including engines nobody has built yet. Nothing is scripted: the physics decides whether your design runs.

- **Plan:** [ROADMAP.md](ROADMAP.md) covers the vision, the physics fidelity contract, 25 build phases, the parts catalog and the validation plan.
- **Status:** Sprint 2 is built: you can build a single-cylinder four-stroke engine from its parts on the bench, start it, and run it on simulated physics. Sprint 1 gave the bench, the parts cabinet, a CAD camera and a validated rigid-body kernel.
- **New here?** Follow [the tutorial](docs/TUTORIAL.md), or press **Tutorial** in the game.

## What works today

### Build and run an engine

- **The engine kit.** Twelve parts for a 196 cc air-cooled single (68 × 54 mm, 8.5 : 1): crankcase, crankshaft, flywheel, connecting rod, cylinder, piston, cylinder head, spark plug, carburettor, exhaust, fuel tank and starter motor.
- **Build it by hand.** Drag each part onto the engine stand and a green ghost shows where it fits; let go and it goes on. Parts go on in a real build order, and come off in reverse.
- **Moving parts are real bodies.** The crankshaft and flywheel turn in their bearings on hinges, the piston slides in its bore, and the rod links them. You can turn the flywheel by hand and watch the piston follow through the cutaway.
- **Simulated gas.** The cylinder's gas is simulated through every stroke:
  - it flows through the throttle and both valves;
  - the spark lights it and it burns at a rate set by the flame speed;
  - it pushes the piston and loses heat to the walls.

  Torque, speed and power come out of that; none of them is a lookup table.
- **Real starting behaviour.** A cold engine needs the choke, because only part of the petrol evaporates on cold metal. Once it is warm, the choke floods it.
- **Engine panel.**
  - Controls: starter, ignition, choke, throttle and a brake load.
  - Readings: rpm, brake power, IMEP, efficiency, volumetric efficiency, manifold pressure, λ, peak pressure, wall and exhaust temperatures, and fuel.
  - A live pressure–volume loop of the last cycle.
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

## Layout

```
/app          TypeScript: React UI, Three.js renderer, kernel client (Web Worker)
/kernel       Rust workspace
  /core       units, constants, ambient conditions, clock
  /mech       part shapes, mass properties, the rigid-body world, contacts, joints,
              the gas-coupled engine and the engine-kit assembly
  /thermo     the cylinder's gas: properties, valve and throttle flow, combustion, heat loss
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
| `cargo test --manifest-path kernel/Cargo.toml` | Unit tests: units, mass properties, free fall, resting contact, joints, gas properties, and building the engine kit, starting it, and failing to start it cold without the choke |
| `cargo run --release --manifest-path kernel/Cargo.toml -p fo-validate` | The validation scenarios against analytic answers, plus a performance canary. It writes `validation/report.md` and fails on any miss. |
| `cd app && npm run build && npm run typecheck` | The app builds and type-checks |
| `cd app && npm run preview` then `npm run test:e2e` | A browser smoke test: the kit settles on the bench, a dropped ball lands, the hand tool moves a part, the engine builds and starts, the phone layout fits, and nothing logs errors |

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
| Crank train at 3,000 rpm | piston within 0.004 mm of slider-crank kinematics |
| Flywheel spin-up and coast-down | spin-up and stop time match theory to 0.01 % |
| Sealed cylinder, motored | p·V^γ held to 0.002 % |
| Air-standard Otto cycle in the running crank train | efficiency 57.4 % against 57.5 % theory |
| The bench single, full throttle, 14 N·m | 4,171 rpm, 6.1 kW, IMEP 10.3 bar, indicated efficiency 33 %, volumetric efficiency 80 %, every cycle fired |
| Performance canary | about 45,000 substeps/s, 22× real time |
