# Open Engine

A 3D, physics-first engine design sandbox. You start at a flat wooden workbench. A parts cabinet holds the mechanical parts you need to build an engine, including engines nobody has built yet. Nothing is scripted: the physics decides whether your design runs.

- **Plan:** [ROADMAP.md](ROADMAP.md) covers the vision, the physics fidelity contract, 25 build phases, the parts catalog and the validation plan.
- **Status:** Sprint 1 (Phase 0 and the start of Phase 1) is built. It gives you the bench, the parts cabinet, a CAD camera, and a validated rigid-body kernel.

## What works today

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
  /mech       part shapes, mass properties, the rigid-body world and contact solver
  /wasm       the WebAssembly interface (a plain C ABI, no imports)
  /validate   headless validation runner
/validation   scenarios with analytic answers and tolerances
/docs/adr     architecture decision records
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
| `cargo test --manifest-path kernel/Cargo.toml` | Unit tests: units, mass properties, free fall, resting contact |
| `cargo run --release --manifest-path kernel/Cargo.toml -p fo-validate` | The validation scenarios against analytic answers, plus a performance canary. It writes `validation/report.md` and fails on any miss. |
| `cd app && npm run build && npm run typecheck` | The app builds and type-checks |
| `cd app && npm run preview` then `npm run test:e2e` | A browser smoke test: the demo bench settles, a dropped ball lands, the hand tool moves a part, the phone layout fits, and nothing logs errors |

### Sprint 1 validation results

| Scenario | Result |
|---|---|
| Free fall, 1 s | position error 5×10⁻¹⁴ m |
| Mass properties of every shape | worst relative error 6×10⁻⁵ against closed form |
| Block at rest on the bench | 0.000 mm drift, falls asleep |
| Friction slide, μ = 0.35 | 139.3 mm against 139.8 mm theory |
| Torque-free spin of an asymmetric body | momentum and energy conserved to 1×10⁻¹¹; shows the tennis-racket flip |
| Ball bounce, e = 0.3 | 17.9 mm against 18.0 mm theory |
| Performance canary | about 41,000 substeps/s, 20× real time |
