# Open Engine — Master Roadmap
### A 3D, physics-first engine design sandbox

> You stand at a flat wooden workbench. Beside you is a cabinet that holds every mechanical part you need to build any engine: real ones, historical ones, and ones nobody has invented yet. Nothing is scripted. The physics decides whether your engine coughs to life, screams to 12,000 rpm, or throws a connecting rod across the bench.

| | |
|---|---|
| **Document version** | 1.3 |
| **Date** | 2026-12-13 |
| **Status** | Sprint 3 built: you can design a single or a twin, build it from parts and run it, with or without a governor (see section 42). |
| **Scope** | Whole product: from an empty 3D bench to a 1.0 release and beyond |

---

## Table of contents

**Part I: Vision**
1. [The pitch](#1-the-pitch)
2. [Design pillars](#2-design-pillars)
3. [The fidelity contract: what "the most realistic physics" means](#3-the-fidelity-contract)
4. [Scope: in, out, and stretch](#4-scope)

**Part II: Technical foundation**

5. [Platform and tech stack](#5-platform-and-tech-stack)
6. [System architecture](#6-system-architecture)
7. [Simulation kernel design](#7-simulation-kernel-design)
8. [Data model: parts, connectors, mates, assemblies](#8-data-model)

**Part III: The phased roadmap**

9. [Stages and milestones at a glance](#9-stages-and-milestones-at-a-glance)
- [Phase 0: Project foundation](#phase-0--project-foundation)
- [Phase 1: The workbench](#phase-1--the-workbench)
- [Phase 2: Parts cabinet and hands-on editor](#phase-2--parts-cabinet-and-hands-on-editor)
- [Phase 3: Physics kernel v1 (rigid bodies and mechanisms)](#phase-3--physics-kernel-v1-rigid-bodies-and-mechanisms)
- [Phase 4: Motion and power transmission](#phase-4--motion-and-power-transmission)
- [Phase 5: Reciprocating engine hardware (motored)](#phase-5--reciprocating-engine-hardware-motored)
- [Phase 6: Chambers and thermodynamics](#phase-6--chambers-and-thermodynamics)
- [Phase 7: FIRST FIRE (the vertical slice)](#phase-7--first-fire-the-vertical-slice)
- [Phase 8: Gas dynamics (intake and exhaust)](#phase-8--gas-dynamics-intake-and-exhaust)
- [Phase 9: Fuel, mixture and combustion](#phase-9--fuel-mixture-and-combustion)
- [Phase 10: Ignition, electrical and control systems](#phase-10--ignition-electrical-and-control-systems)
- [Phase 11: Heat, lubrication and cooling](#phase-11--heat-lubrication-and-cooling)
- [Phase 12: Materials, stress, wear and failure](#phase-12--materials-stress-wear-and-failure)
- [Phase 13: Workshop CAD (design your own parts)](#phase-13--workshop-cad-design-your-own-parts)
- [Phase 14: Every engine family](#phase-14--every-engine-family)
- [Phase 15: Forced induction and performance parts](#phase-15--forced-induction-and-performance-parts)
- [Phase 16: Instruments, dyno and analysis](#phase-16--instruments-dyno-and-analysis)
- [Phase 17: Physically based sound](#phase-17--physically-based-sound)
- [Phase 18: Visual fidelity and feel](#phase-18--visual-fidelity-and-feel)
- [Phase 19: Game layer (modes, tutorials, challenges, progression)](#phase-19--game-layer)
- [Phase 20: Test rigs and applications](#phase-20--test-rigs-and-applications)
- [Phase 21: Performance and scalability](#phase-21--performance-and-scalability)
- [Phase 22: Saving, sharing and modding](#phase-22--saving-sharing-and-modding)
- [Phase 23: Multiplayer (stretch)](#phase-23--multiplayer-stretch)
- [Phase 24: Platforms, polish and release](#phase-24--platforms-polish-and-release)

**Part IV: Cross-cutting plans**

35. [Validation and test plan](#35-validation-and-test-plan)
36. [Performance budgets](#36-performance-budgets)
37. [UX, controls and interface layout](#37-ux-controls-and-interface-layout)
38. [Art and audio direction](#38-art-and-audio-direction)
39. [Risk register](#39-risk-register)
40. [Effort and timeline](#40-effort-and-timeline)
41. [Open decisions](#41-open-decisions)
42. [Immediate next steps (Sprints 1–6)](#42-immediate-next-steps-sprints-16)

**Appendices**

- [A. The complete parts catalog](#appendix-a--the-complete-parts-catalog)
- [B. Materials database](#appendix-b--materials-database)
- [C. Fuels, oxidizers and working fluids](#appendix-c--fuels-oxidizers-and-working-fluids)
- [D. Engine families and how each one emerges from the physics](#appendix-d--engine-families-and-how-each-emerges)
- [E. Instruments and tools](#appendix-e--instruments-and-tools)
- [F. Physics models reference (equations and sources)](#appendix-f--physics-models-reference)
- [G. Glossary](#appendix-g--glossary)

---

# PART I: VISION

## 1. The pitch

**Open Engine** is a 3D engineering sandbox. The world starts as one thing: a solid wooden workbench under a warm workshop lamp. That bench is your floor, your test stand and your canvas.

From the parts cabinet you pull real, parametric, physically simulated components: crankshafts, pistons, rings, valves, springs, cams, gears, bearings, carburetors, injectors, spark plugs, magnetos, boilers, turbine wheels, magnets, copper windings and hundreds more. You bolt them together, mate shafts into bearings, route fuel lines and exhaust pipes, wire the ignition, add oil and coolant, then press **RUN**.

The simulation does the rest:

- The crank turns because gas pressure on a piston pushes a rod that rotates a shaft, not because an animation plays.
- The engine breathes through pipes in which real pressure waves travel. Change the header length and the torque peak moves.
- Fuel burns at a rate set by mixture, turbulence, flame geometry and spark timing. Advance the timing too far and it knocks, and you can hear the ping.
- Heat flows into parts, parts expand, clearances shrink. Run it hot without oil and it seizes.
- Every part has a material, a stress and a fatigue life. Over-rev it and the weakest part breaks, in the place where the stress was highest.

### The core loop

```
   ┌──────────► DESIGN ──────► ASSEMBLE ──────► RUN ──────┐
   │      (pick, size, CAD)  (bolt, mate,   (start it,    │
   │                          plumb, wire)   tune it)     ▼
 ITERATE ◄──── LEARN ◄──── DIAGNOSE ◄──── MEASURE / BREAK
            (encyclopedia, (why won't it  (dyno, sensors,
             instruments)   start? why    P-V diagrams,
                            did it fail?) failures)
```

### Moments the game is built to deliver

1. **The first spin.** You turn a crankshaft by hand with the mouse and feel compression push back on each stroke.
2. **First fire.** A single-cylinder engine you built part by part coughs, catches, and idles unevenly on the bench while its exhaust note thumps out of the pipe.
3. **The tune.** You swap a cam, lengthen the header, and watch the dyno curve change the way a real one would.
4. **The failure.** You hold it past redline. The valves float, a valve hits the piston, the rod lets go, and the debris clatters across the wood. The replay shows you the exact crank angle when it happened.
5. **The invention.** You sketch a three-lobed rotor in an odd housing nobody has built. The game finds the sealed chambers, computes their volumes, and it runs (or it doesn't, and the instruments tell you why).

## 2. Design pillars

Every feature decision is tested against these seven pillars.

| # | Pillar | What it means in practice |
|---|---|---|
| 1 | **Nothing is scripted; everything emerges.** | There is no "engine type" flag anywhere in the code. A V8, a Wankel and a Stirling are all just parts plus physics. **If an engine needs special-case code, the generic system is incomplete, and we fix the generic system.** This rule is what makes engines that don't exist yet possible. |
| 2 | **Real units, real scale, real materials.** | SI units internally, metric or imperial on screen. 1 world unit = 1 m. A 0.5 mm valve-lash gap is really 0.5 mm. Mass and inertia come from geometry × material density. |
| 3 | **Honest physics: fail the way real engines fail.** | If it doesn't seal, it leaks. If it's unbalanced, it shakes the bench. If the spark is too early, it knocks. No fake "health bars"; damage is stress, fatigue, wear and heat. |
| 4 | **Measure everything.** | Any value the simulation computes can be probed, graphed, logged and exported. The game is also a lab. |
| 5 | **Hands-on and tactile.** | A real bench, real tools, grabbing and spinning parts by hand, the click of a torque wrench, the smell-you-can-almost-see of a rich exhaust. |
| 6 | **Accuracy over speed.** | When the computer can't keep up, the simulation slows down (and says so) instead of quietly cutting corners. Lower fidelity is always an explicit choice the player makes. |
| 7 | **Approachable depth.** | Beginners use templates, auto-mating and a diagnosis assistant. Experts edit cam lobe profiles point by point and write their own ECU maps. Same physics underneath. |

## 3. The fidelity contract

"The most realistic physics possible" needs an honest definition. Full 3D computational fluid dynamics (CFD) of one engine cycle takes hours on a computing cluster, so no consumer computer can run it live. The approach here is the one the engine industry itself uses for performance prediction: **multibody dynamics + 0D/1D thermo-fluid models + quasi-dimensional combustion + lumped thermal networks**, run at very high step rates, with heavier analysis (FEA, detailed chemistry) available on demand.

That means the game models the same physical effects that real engine-simulation tools model, at the same class of accuracy, in real time.

### Real-time model per subsystem

| Subsystem | Real-time model | What it captures | What it simplifies | Heavier "Analysis mode" option |
|---|---|---|---|---|
| Rigid-body mechanics | 6-DOF bodies, exact joint constraints, direct sparse solver, 10–100 kHz steps | Inertia, gyroscopic effects, imbalance, shaking forces and moments, vibration | Parts are rigid | Flexible bodies via modal reduction (crankshaft torsional vibration, rod bending) |
| Contact and friction | Compliant contact, Coulomb + Stribeck friction, rolling resistance | Loose parts, debris, sliding, tipping | Contact patch shape | Finer collision meshes |
| Gears | Mesh constraint with time-varying stiffness, backlash, friction | Exact ratios, rattle, whine frequency, tooth loads | Tooth geometry is not collided every step | Tooth-resolved contact |
| Bearings and lubrication | Stribeck curve, Petroff/Sommerfeld journal model, Palmgren rolling-bearing friction | Friction vs speed, load, temperature and viscosity; seizure | Film pressure distribution | Reynolds equation solved on a grid |
| Working gas in chambers | 0D multi-zone control volumes; ideal-gas mixtures with NASA polynomial properties | Pressure, temperature, composition, heat release | Uniform state inside each zone | Quasi-dimensional multi-zone |
| Gas exchange (pipes) | 1D compressible finite-volume network | Wave tuning, scavenging, reversion, choked flow, resonators | 3D flow in bends | Calibrated loss coefficients |
| Combustion | Two-zone, turbulent flame propagation over the actual chamber geometry; ignition delay; chemical equilibrium products | Spark timing, knock, misfire, lean limit, mixture effects, emissions | Turbulence comes from correlations | Detailed chemical kinetics for single-cycle studies |
| Heat transfer | Woschni/Annand in-cylinder; lumped thermal network over all parts | Warm-up, overheating, thermal expansion, seizure | Coarse nodes per part | 3D heat conduction (FEM) |
| Structural | Analytic stress per part role every step; fatigue accumulation | Fracture, bending, fatigue, bolt loosening | Stress concentrations via factors | Linear tetrahedral FEA and modal analysis |
| Electrical and magnetic | Lumped circuits (modified nodal analysis), magnetic equivalent circuits, motor dq models | Motors, generators, ignition coils, batteries | Field details | 2D magnetostatic FEM |
| Acoustics | Sound synthesized from simulated pressure at pipe exits + structural vibration + impact modes | An engine note that follows the physics | Room acoustics via convolution | — |

### Guarantees the kernel makes

1. **Conservation audit.** Every step keeps an energy ledger: fuel chemical energy in → shaft work + heat to walls + exhaust enthalpy + friction + stored kinetic/potential energy. The ledger must balance to better than 0.1 %. It is also shown to the player as a live Sankey diagram.
2. **Determinism.** The same design + the same inputs = bit-identical results on the same build. That enables replays, rewind, shared "watch my engine explode" recordings and fair leaderboards.
3. **No silent degradation.** If the hardware can't keep up at the chosen fidelity, the sim-speed indicator drops below 1.0× rather than the physics changing behind the player's back.
4. **Model confidence labels.** Correlations (for example turbulent flame speed or valve discharge coefficients) were fitted to real engines. When a design goes far outside the range they were fitted on, the game shows a *model confidence: low* badge on that subsystem instead of pretending.

## 4. Scope

### In scope for 1.0
- Heat engines of every kind: 4-stroke and 2-stroke piston engines, rotary (Wankel and custom rotary), radial, opposed-piston, free-piston, steam (piston and turbine), Stirling and hot-air, gas turbines and small jets, pulse jets.
- Electric machines (DC, BLDC, induction, stepper, custom-wound) and fluid-power motors (pneumatic and hydraulic).
- Clockwork and spring motors (great for the tutorial).
- Any mechanism built from the parts library or from parts the player designs in the built-in CAD.
- A bench-centered world that expands through workshop upgrades (bench → garage → engine test cell → outdoor test pad).

### Out of scope for 1.0
- Driving vehicles in an open world.
- Live 3D CFD of the full engine.
- Nuclear and exotic-physics propulsion.

### Stretch and post-1.0
- Engines installed in test rigs: generators, propeller stands, a chassis dyno with a simple vehicle, a boat test tank.
- Rocket engines on a static test stand.
- VR mode (standing at the bench in VR is a natural fit).
- Co-op multiplayer workshop.

---

# PART II: TECHNICAL FOUNDATION

## 5. Platform and tech stack

**Recommendation: web-first, packaged for desktop later, with a custom simulation kernel.**

| Layer | Choice | Why |
|---|---|---|
| App, UI and editor | **TypeScript** | Fast to build and change, huge ecosystem, runs everywhere. |
| UI framework | **React** + a docking panel layout; **Zustand** for editor state | Many panels (inspector, graphs, instruments) need a mature UI toolkit. |
| 3D rendering | **Three.js** with the **WebGPU** renderer (WebGL2 fallback) | Mature, PBR materials, clipping planes for cutaways, instancing, compute shaders. |
| Simulation kernel | **Rust compiled to WebAssembly**, running in a Web Worker | Near-native speed, 64-bit floats, no garbage-collection pauses, memory safety. The same code compiles natively for desktop builds and headless validation runs. |
| Threads | WASM threads via SharedArrayBuffer (needs cross-origin isolation headers) | Parallel gas dynamics per cylinder and pipe; background FEA. |
| Collision and geometry queries | **parry3d** (Rust) | Robust distance, contact and ray queries; we write our own dynamics solver on top. |
| Math | **glam** / **nalgebra**; custom sparse LDLᵀ solver | Speed for small dense blocks; exact solves for mechanisms. |
| Solid geometry (CSG) | **manifold-3d** (WASM) | Fast, robust boolean operations for parametric parts and the in-game CAD. |
| CAD import/export, fillets | **opencascade.js** (later phases) | STEP import/export, fillets and chamfers that are hard to write from scratch. |
| Audio | **Web Audio API** AudioWorklet reading a lock-free ring buffer filled by the kernel | Sample-accurate, low-latency physically derived sound. |
| Local storage | IndexedDB; files exported as zipped JSON bundles | Works offline. |
| Build and test | Vite, wasm-bindgen / wasm-pack, Cargo workspace, Vitest, Playwright, `cargo test`, GitHub Actions CI | Fast iteration, screenshot tests, physics regression tests in CI. |
| Desktop packaging | **Tauri** (later) | Small native app, runs the kernel natively with all CPU cores, Steam-ready. |

### Why not Unity, Unreal or Godot?
Their built-in physics engines (PhysX, Chaos, Jolt, Godot Physics) are built for games: iterative solvers at 60–240 Hz that trade accuracy for stability. They are not energy-accurate and handle stiff, high-speed, closed-loop mechanisms like crank trains poorly. We would bypass them anyway. **The custom kernel is the product; the renderer is replaceable.** The kernel is written engine-agnostic, so if a future version wants a heavier renderer, the Rust kernel can be embedded in Unreal or Godot as a native plugin.

### Repository layout (planned)

```
/app            TypeScript: UI, editor, renderer, audio
/kernel         Rust workspace
  /core         units, math, time stepping, scheduler
  /mech         multibody dynamics, joints, contacts, gears
  /fluid        chambers, 1D pipes, ports, leakage
  /combust      fuels, flame models, chemistry, emissions
  /thermal      thermal network, lubrication, cooling
  /struct       stress, fatigue, wear, failure, FEA
  /elec         circuits, magnetics, motors, ECU logic
  /acoustic     sound sources and propagation
  /compile      design document → simulation model
  /wasm         JavaScript bindings
/parts          part definitions (parametric generators + metadata)
/materials      material, fuel and fluid databases
/validation     headless scenarios + reference data + tolerances
/docs           architecture decision records, encyclopedia sources
```

## 6. System architecture

```
┌──────────────────────────── Main thread (TypeScript) ─────────────────────────────┐
│  UI panels (React)     Editor (selection, gizmos, mates, undo)     Renderer (Three) │
│        │                         │                                     ▲          │
│        └──────── Command bus ────┴──────────── Scene mirror ───────────┘          │
└────────────────────────────┬─────────────────────────────────▲─────────────────────┘
                             │ design edits, user inputs         │ snapshots (SharedArrayBuffer,
                             ▼                                   │ triple-buffered transforms + fields)
┌─────────────────────── Simulation worker (Rust → WASM) ────────┴───────────────────┐
│  Assembly compiler ─► mechanism graph ─► chamber detector ─► pipe/circuit networks │
│                                                                                    │
│  ┌───────────┐  ┌─────────────┐  ┌────────────┐  ┌───────────┐  ┌──────────────┐   │
│  │ Multibody │◄►│ Thermo-fluid│◄►│ Combustion │  │  Thermal  │  │ Structural / │   │
│  │ dynamics  │  │  0D + 1D    │  │ & chemistry│  │  network  │  │ fatigue/wear │   │
│  └───────────┘  └─────────────┘  └────────────┘  └───────────┘  └──────────────┘   │
│  ┌───────────┐  ┌─────────────┐  ┌────────────┐                                    │
│  │ Electrical│  │ Lubrication │  │ Acoustics  │──► audio ring buffer ──► AudioWorklet
│  │ & control │  │             │  │            │                                    │
│  └───────────┘  └─────────────┘  └────────────┘                                    │
│  Probe / telemetry recorder ──► ring buffers ──► graphs, dyno, data export         │
└────────────────────────────────────────────────────────────────────────────────────┘
          (Analysis workers: FEA, modal, detailed chemistry — run in the background)
```

### Key concepts

- **Design document**: the single source of truth. It holds parts, their parameters, placements, mates, fasteners, fluid connections, wires, fluids filled and sim settings. Editable, undoable and saved to disk.
- **Assembly compiler**: turns the design document into a simulation model. It merges bolted parts into single rigid bodies, builds joints, gear couplings, chambers, pipe networks, circuits, the thermal network and sensors. It recompiles incrementally when something is edited or breaks.
- **Multi-rate scheduler**: each subsystem runs at the rate its physics needs:

| Loop | Typical rate | Contents |
|---|---|---|
| Fast | 20–100 kHz (adaptive, crank-angle aware) | Mechanics, chamber gas, pipe gas dynamics, combustion, spark events |
| Electrical | 10–100 kHz, or averaged | Circuits, coils, motor currents |
| Medium | 1 kHz | Controllers/ECU, governors, sensors with lag |
| Slow | 50–200 Hz | Thermal network, lubrication film, oil and coolant loops |
| Very slow | 10 Hz | Wear, fatigue damage, material property updates |
| Render | 60–144 Hz | Snapshot of transforms and visual fields |
| Audio | 48 kHz | Resampled from the fast loop's source signals |

## 7. Simulation kernel design

### 7.1 Units and numerics
- 64-bit floats everywhere in the kernel. SI units. Unit-typed values at API boundaries so a millimeter can never be mistaken for a meter.
- 32-bit floats only for rendering transforms on the GPU.
- Bench scale (millimeters to meters) needs no floating-origin tricks.

### 7.2 Time stepping
A fixed base step with adaptive substeps. The step is the smallest of:
- the **crank-angle target** (default 0.5° of rotation per step; at 8,000 rpm that is 96,000 steps per second),
- the **CFL limit** of the 1D gas dynamics (pipe cell size ÷ (flow speed + speed of sound)),
- the stability limit of the stiffest spring or contact,
- the electrical time constants in active circuits.

Slow motion keeps exactly the same step size, so slow motion is always full fidelity.

### 7.3 Multibody dynamics
- **Bodies**: 6 degrees of freedom each, full inertia tensor, explicit gyroscopic term (ω × Iω) integrated implicitly for stability.
- **Mechanism joints** are solved **exactly** with a direct sparse Lagrange-multiplier solve (Baraff-style linear-time solve for tree-shaped parts, a general sparse LDLᵀ factorization for closed loops such as the crank–rod–piston–cylinder loop), followed by position projection so joints never drift apart. Game-style iterative solvers leave residual error that shows up as a "rubbery" crank and as energy gained or lost from nowhere; the direct solve avoids that.
- **Contacts** for loose parts, dropped bolts and debris use a separate compliant-contact solver with substepping, so the precise mechanism solve is not polluted by noisy contact.
- **Joint library**: weld, revolute, prismatic, cylindrical, spherical, universal, planar, screw (helical), gear, rack and pinion, cam–follower (surface contact with lift-off), belt and chain (elastic, with slip), pin-in-slot.
- **Joint realism**: any joint can have clearance (play), friction, stiffness and damping. Clearance plus load reversal produces impacts, which is how rod knock and piston slap arise on their own.

### 7.4 Mechanism compilation
- Union-find merges bolted or welded parts into one rigid body with combined mass properties. If a bolt fails, the body is split back into its parts mid-simulation.
- Mass properties (mass, center of mass, inertia tensor) come from the actual geometry and material density using exact polyhedral integration (Mirtich's method). Hollow parts, drillings and lightening holes all count.

### 7.5 Chambers: the generic volume system
*This is the heart of "engines that don't exist yet."* The kernel never knows it is simulating a "cylinder." It finds **sealed volumes** and simulates the gas inside them.

1. **Detection.** In design mode the free space of the assembly is voxelized on an adaptive octree (down to about 0.25 mm). A flood fill finds regions that are not connected to the open air, or are connected only through ports and small gaps. Each such region becomes a chamber.
2. **Volume as a function of configuration, V(q).** Most engines have one degree of freedom (crank angle θ), so V(θ) and dV/dθ are precomputed at fine resolution by sampling the mechanism's motion with signed-distance fields of the moving parts, then cached. Recognized primitive pairs (a piston sliding in a round bore) use exact analytic formulas. Multi-DOF and free-piston designs compute volumes online (GPU-accelerated).
3. **Ports and leak paths.** For every opening between a chamber and its neighbors, the open area is computed as a function of configuration: valve curtain area from lift, piston-uncovered port area, ring end gaps, rotor apex-seal gaps, sloppy fits between custom parts. Gas flows through each one as compressible orifice flow. **A poorly sealed design leaks, automatically.**
4. **Wall surfaces.** Each chamber knows which parts form its walls and how much area each one contributes, which drives heat transfer to each part.
5. **Ignition and injection geometry.** The spark plug and injector positions relative to the chamber shape feed the flame propagation model (Phase 9). Plug placement matters, as it does in a real engine.
6. **Changing topology.** Chambers can split and merge as the mechanism moves (a Wankel rotor sweeping past a port, vanes in a vane motor). A chamber graph tracks this with mass- and energy-conserving split and merge events.

### 7.6 Coupling gas to mechanics: one equation for every engine
The force of gas on the mechanism comes from the principle of virtual work. For each mechanism coordinate *q*:

> **Q_q = −Σ over chambers (p_chamber − p_neighbor) · ∂V_chamber/∂q**

This is exact for any geometry. A piston, a Wankel rotor, a vane or a design nobody has thought of gets the correct torque without special code. For the full 6-DOF body forces (needed for vibration and bearing loads), pressure is also integrated over each wall part's wetted surface.

### 7.7 Thermo-fluid core
- **Species tracked**: N₂, O₂, Ar, CO₂, H₂O, CO, H₂, OH, O, H, NO, fuel(s), plus lumped unburned hydrocarbons and soot.
- **Properties**: NASA 7-coefficient polynomials (heat capacity, enthalpy, entropy vs temperature). Steam and water use IAPWS-IF97. Real-gas corrections where pressures demand them.
- **Chamber state**: species masses and internal energy; pressure and temperature follow from them.
- **1D pipes**: conservative finite-volume Euler equations with area change, wall friction (Colebrook) and wall heat transfer; HLLC Riemann solver with second-order MUSCL reconstruction; multi-pipe junctions; atmospheric boundaries at the bench's room conditions (temperature, pressure, humidity are settings).

### 7.8 The simulation loop (one fast step)

```
for each fast step Δt:
   1. read inputs        throttle, ignition switch, hand forces from the mouse
   2. controllers        ECU, governors (each at its own rate)
   3. electrical solve   circuits → coil currents, spark events, motor torques
   4. gas dynamics       port areas from current q → fluxes between chambers
                         and pipe cells → species and energy update
                         → combustion source terms
   5. force assembly     gas pressure (−p ∂V/∂q), springs, motors, friction,
                         gear mesh, contacts, gravity
   6. multibody solve    constrained accelerations → integrate → project
   7. slower systems     thermal network, oil film, wear and fatigue
                         (only on their own tick)
   8. failure checks     break joints, fracture parts, spawn debris
                         → incremental recompile
   9. telemetry          probes record, audio sources push samples
  10. every render tick  publish snapshot to the main thread
```

### 7.9 Determinism, replay and rewind
- Fixed update order, fixed seeds, no data races in the fast loop.
- Inputs are recorded, so any session can be replayed exactly.
- Checkpoints every N milliseconds in a ring buffer allow rewind and scrubbing (for example "show me the 50 ms before the rod broke").

## 8. Data model

### 8.1 Part definitions (templates)
Each part type in the cabinet is a **definition**:

| Field | Example |
|---|---|
| `id` | `core.piston.trunk` |
| `category` | Reciprocating → Pistons |
| `parameters` | Typed, with units, ranges and defaults: bore, compression height, pin diameter, crown shape, valve reliefs, skirt length, ring groove positions |
| `generator` | A function from parameters to geometry (B-rep or mesh) |
| `connectors` | Named attachment features (see 8.2) |
| `roles` | Physical behaviors the kernel should apply (sealing surface, bearing surface, gear teeth, port, spark plug boss…) |
| `defaults` | Material, surface finish, coatings |
| `rules` | Validity checks (pin diameter < bore × 0.35, etc.) with friendly error messages |

### 8.2 Connectors (how parts know what fits)
Connectors give snapping and compatibility checks:

- **Shaft / bore**: diameter, tolerance class (e.g. H7/g6 → computes the actual clearance or interference), keyway, spline.
- **Threads**: metric or unified sizes, pitch, length, engagement.
- **Mounting faces**: bolt patterns, dowel locations, gasket seats.
- **Fluid ports**: inner diameter, flange or fitting type.
- **Electrical terminals**: wire gauge range.
- **Mesh features**: gear module/pitch and pressure angle, chain pitch, belt profile.
- **Seal seats**: ring grooves, O-ring glands.
- **Special**: spark plug thread and reach, injector bore, sensor bosses.

### 8.3 Part instance example

```json
{
  "id": "p_0193",
  "def": "core.piston.trunk",
  "params": {
    "bore_mm": 86.0,
    "compression_height_mm": 31.0,
    "pin_d_mm": 21.0,
    "crown": "flat",
    "valve_reliefs": 2
  },
  "material": "alu.4032-T6",
  "finish": { "skirt_coating": "graphite" },
  "transform": { "p": [0.142, 0.903, 0.051], "q": [0, 0, 0, 1] }
}
```

### 8.4 Mate example

```json
{
  "type": "revolute",
  "a": ["p_0193", "pin_bore"],
  "b": ["p_0201", "small_end"],
  "clearance_um": 12,
  "lubrication": "splash"
}
```

### 8.5 Assembly
An assembly = part instances + mates + fasteners (with torque specs) + fluid connections + wires + fluid fills (oil, coolant, fuel) + annotations + sim settings. Sub-assemblies (a cylinder head, a turbocharger) can be saved and reused as blueprints.

### 8.6 Versioning
Every file carries a schema version. Migrations upgrade old files automatically, so blueprints from early access still open in 1.0.

---

# PART III: THE PHASED ROADMAP

## 9. Stages and milestones at a glance

The phases below are ordered by dependency, but they are **not** built strictly one after another. Phases 2–6 are first built *thin* (only what a single running engine needs), so that **FIRST FIRE** (a real single-cylinder engine running on the bench) arrives as early as possible. That vertical slice proves the whole concept. After it, each phase is completed and deepened.

| Stage | Name | Phases included | What the player can do at the end |
|---|---|---|---|
| **A** | **The Bench** | 0, 1, 2 (thin) | Walk up to a beautiful 3D workbench, pull parts out of the cabinet, place and arrange them. |
| **B** | **It Moves** | 3, 4 (thin) | Mate shafts into bearings, mesh gears, spin a flywheel by hand, drive a crank with a test motor. |
| **C** | ⭐ **FIRST FIRE** | 5 (thin), 6 (thin), 7 | Build a single-cylinder 4-stroke from parts, yank the pull cord, and it runs. |
| **D** | **Real Engine Lab** | 2–6 completed, 8, 9, 10, 11 | Multi-cylinder engines, tuned intake/exhaust, real combustion, EFI and ECU maps, heat, oil, cooling. |
| **E** | **Breaking Point** | 12, 16 (core), 17 (core) | Engines wear, fatigue and break realistically; full dyno and instruments; physically based sound. |
| **F** | **Inventor** | 13, 14, 15 | Design your own parts in CAD; build 2-strokes, Wankels, radials, steam, Stirling, turbines, electric motors, turbos — and inventions. |
| **G** | **Early Access** | 18, 19, 21, 22 (core) | Polished visuals, tutorials, challenges, sharing, solid performance. Public early access. |
| **H** | **1.0** | 16–22 completed, 20, 24 | Test rigs, desktop builds, modding, accessibility, full release. |
| **Post** | **Expansions** | 23 + stretch items | Multiplayer workshop, rockets, VR, vehicles. |

Each phase below lists its **goal**, **features**, **deliverables** and **exit criteria** ("done when"). Effort estimates are collected in [section 40](#40-effort-and-timeline).

---

## Phase 0 — Project foundation

**Goal:** a solid, testable skeleton that every later phase builds on.

### Features
- [ ] Monorepo layout (`/app`, `/kernel`, `/parts`, `/materials`, `/validation`, `/docs`).
- [ ] Build pipeline: Vite dev server with hot reload; Rust → WASM via wasm-bindgen; one command to build and run everything.
- [ ] Cross-origin isolation headers (COOP/COEP) in dev and production so WASM threads and SharedArrayBuffer work.
- [ ] Kernel skeleton: unit-typed quantities, math library, scheduler stub, logging, panic → error reporting to the UI.
- [ ] Main thread ↔ worker messaging: command bus (design edits) and triple-buffered snapshot channel (sim → renderer).
- [ ] **Validation framework**: a scenario file format (`.scenario.json`) that builds a model, runs it headless for N seconds, records probes, and compares against analytic formulas or reference data with tolerances. Runs natively (fast) in CI. Produces an HTML report.
- [ ] Testing: `cargo test` for the kernel, Vitest for TypeScript, Playwright screenshot tests for the UI.
- [ ] CI on every push: build, lint, unit tests, validation scenarios, screenshot diffs.
- [ ] **Performance canary**: a micro-benchmark (step a 1-DOF slider-crank 1,000,000 times) tracked over time, so slowdowns are caught the day they happen.
- [ ] Architecture Decision Records (`/docs/adr`) for every major technical choice.
- [ ] Coding standards, formatting, license choice, contribution guide.

### Deliverables
A browser page showing a cube whose rotation is computed by the WASM kernel in a worker and rendered by Three.js; CI green.

### Exit criteria
- One command builds and runs the app locally.
- A validation scenario (free-falling body vs. ½gt²) passes in CI with error < 1e-9.

---

## Phase 1 — The workbench

**Goal:** the bench is the world. It should feel solid, warm and real from the first second.

### The bench itself
- [ ] A solid butcher-block workbench as the floor of the world: about **2.4 m × 1.2 m**, 45 mm thick hardwood top (maple by default; oak, beech and steel-topped options later).
- [ ] The bench **is** the ground plane for physics; the camera can never go below its surface.
- [ ] Realistic wood: PBR material with grain, end-grain on the edges, faint scratches, dents, oil stains, a slightly worn area where most work happens.
- [ ] Optional measurement overlay: a subtle grid on the bench (mm or inch), and a steel ruler inlaid along the front edge.
- [ ] **Mounting system**: a grid of threaded inserts (or optional T-slot rails) so engines and fixtures can be bolted down. Unbolted engines will walk across the bench when they vibrate.
- [ ] Fixtures: bench vise, C-clamps, engine stand, V-blocks, a small anvil.
- [ ] The bench is a physics object with mass and stiffness, standing on rubber feet. An unbalanced engine shakes it (visible at first, measurable once Phase 3 lands).

### The workshop around it
- [ ] Backdrop: pegboard wall with hanging tools, shelves of parts boxes, a window with daylight, concrete floor beyond the bench edge, an overhead lamp and an adjustable bench lamp.
- [ ] Lighting: image-based lighting of the workshop, directional window light, adjustable bench lamp, soft shadows, ambient occlusion, filmic tone mapping.
- [ ] Ambient sound: quiet room tone, distant outdoor sounds, the lamp's faint hum.

### Camera
- [ ] CAD-style orbit / pan / zoom with smooth damping.
- [ ] Focus on selection; standard views (top, front, side, isometric); perspective / orthographic toggle.
- [ ] "Stand at the bench" first-person view.
- [ ] Very small near plane plus logarithmic depth so a 2 mm screw and the whole room both render cleanly.

### Basics
- [ ] Settings menu: graphics quality presets, units (metric/imperial), mouse sensitivity, invert axes.
- [ ] FPS and frame-time overlay (developer toggle).

### Exit criteria
- 60 FPS on a mid-range laptop with integrated graphics; 120+ FPS on a desktop GPU.
- Someone seeing a screenshot says "that's a workbench," not "that's a game level."
- Camera control feels like a CAD program.

---

## Phase 2 — Parts cabinet and hands-on editor

**Goal:** finding, placing, sizing and connecting parts is fast, precise and satisfying.

### Parts cabinet
- [ ] A cabinet/drawer UI: categories (Appendix A), search, favorites, recently used.
- [ ] Thumbnails rendered automatically from each part's generator.
- [ ] Drag a part onto the bench: it drops and settles physically, or snaps precisely if held over a compatible connector.
- [ ] Blueprints (saved sub-assemblies) appear in the cabinet too.

### Placing and moving
- [ ] Move and rotate gizmos; numeric entry for exact positions and angles.
- [ ] Snapping: to connectors, to the bench grid, to angle increments, to other parts' faces and edges.
- [ ] Parts are **not** scaled freely: you change their real parameters instead (a bigger bore, a longer rod), so geometry, mass and strength stay consistent.

### Selecting and organizing
- [ ] Click, box select, select-by-type, select-connected.
- [ ] Assembly tree panel (hierarchy of sub-assemblies, parts and mates).
- [ ] Hide, isolate, ghost (semi-transparent), lock.

### Parameter inspector
- [ ] Every parametric dimension editable with units; the part regenerates live.
- [ ] Validity rules with friendly explanations ("The pin bore is too close to the ring grooves; there is no material left").
- [ ] Material picker with key properties shown.
- [ ] Computed facts: mass, center of mass, inertia, volume, surface area.

### Mates (CAD-style constraints that become physics joints)
- [ ] Coincident, concentric, parallel, perpendicular, distance, angle, tangent.
- [ ] Mechanical mates: revolute, slider, gear, rack, cam, belt, chain, slot.
- [ ] Shaft-in-bore fits use real tolerance classes (e.g. H7/g6) and show the resulting clearance or interference.
- [ ] Auto-mate: drop a shaft near a bearing and it offers the right mate.

### Fasteners
- [ ] Bolt tool: click a hole pattern, it picks matching bolts by thread size and length; choose washers and nuts.
- [ ] Torque spec per bolt → preload calculated (T = K·F·d). Under-torqued bolts can loosen under vibration later; over-torqued ones can yield.

### Productivity
- [ ] Undo/redo for every action (command pattern).
- [ ] Copy, paste, duplicate, mirror; linear and circular patterns (eight cylinders, 36 cooling fins).
- [ ] **Interference check**: overlapping parts glow red with the overlap volume shown.
- [ ] **Calipers / measure tool**: distance, angle, radius, clearance between any two features.

### Modes
- [ ] **DESIGN** mode: simulation paused, full editing.
- [ ] **RUN** mode: simulation live; only "operator" changes allowed (throttle, ignition, timing, mixture screws, valve lash adjusters).
- [ ] Save/load to local storage (file format v0).

### Exit criteria
- A new user can build a static assembly (a crankshaft in two bearings, bolted to the bench) in under five minutes with the tutorial hints.
- Every action can be undone.

---

## Phase 3 — Physics kernel v1 (rigid bodies and mechanisms)

**Goal:** mechanisms move exactly as real ones do.

### Features
- [ ] Rigid body state, implicit gyroscopic integration, mass properties from geometry and material.
- [ ] Direct sparse joint solver (section 7.3) with position projection; joint library: weld, revolute, prismatic, cylindrical, spherical, universal, planar, screw.
- [ ] Joint clearance, friction (Coulomb + viscous + Stribeck), stiffness and damping.
- [ ] Gravity; **no artificial damping** by default (energy is lost only to physical friction).
- [ ] Compliant contact and friction for loose parts; collision shapes from automatic convex decomposition, exact primitives where possible; continuous collision detection for small fast debris; sleeping for parts at rest.
- [ ] **Hand tool**: grab any part with a spring-damper "hand" (the force is limited to what a person can apply), spin a flywheel, push a piston, flick a gear.
- [ ] **Test motor**: an ideal speed or torque source you can couple to any shaft. It drives mechanisms before engines exist and later becomes the motoring dyno.
- [ ] Debug visualizations: joint axes, constraint forces as arrows, centers of mass, inertia ellipsoids, kinetic-energy readout.

### Validation scenarios
| Scenario | Reference | Tolerance |
|---|---|---|
| Simple pendulum, small amplitude | T = 2π√(L/g) | < 0.01 % |
| Double pendulum | Total energy drift over 60 s | < 1e-6 relative |
| Spinning top / gyroscope | Precession rate Ω = mgr / (Iω) | < 0.5 % |
| Tennis-racket (intermediate axis) flip | Qualitative flip + energy and momentum conserved | < 1e-6 |
| Slider-crank at 6,000 rpm | Closed-form piston position, velocity, acceleration | < 0.1 % |
| Four-bar linkage | Grashof classification + coupler curve | < 0.1 mm |
| Atwood machine | a = g(m₁ − m₂)/(m₁ + m₂) | < 0.01 % |

### Exit criteria
- All scenarios above pass in CI.
- A slider-crank driven at 6,000 rpm by the test motor produces shaking forces that match theory.
- Spinning a flywheel by hand and letting go: it coasts down only because of modeled bearing friction.

---

## Phase 4 — Motion and power transmission

**Goal:** every way of moving power from one shaft to another.

### Gears (parametric, true involute geometry)
- [ ] Spur, helical, double-helical, internal (ring), rack, straight and spiral bevel, crown, worm and wheel, planetary sets, cycloidal drive, harmonic (strain-wave) drive, non-circular gears.
- [ ] Parameters: module or diametral pitch, tooth count, pressure angle, helix angle, face width, profile shift, backlash.
- [ ] Physics: mesh constraint with **time-varying mesh stiffness** (from contact ratio), backlash dead-band, sliding friction (efficiency depends on load and lubrication), tooth bending stress (Lewis/AGMA) and contact stress (Hertz).
- [ ] Mesh frequency = tooth count × shaft speed, available to the audio system (gear whine).

### Bearings, bushings and seals
- [ ] Plain journal bearings (with a hydrodynamic friction model), bushings, thrust washers.
- [ ] Rolling bearings: deep-groove ball, angular contact, thrust, cylindrical, tapered, needle, spherical roller; Palmgren friction, load ratings, L10 life.
- [ ] Seals: lip seals, O-rings with friction and leakage.

### Belts, chains, couplings
- [ ] Flat, V, poly-V and toothed belts; pulleys, idlers, tensioners. Belt slip via the capstan equation; belt stretch.
- [ ] Roller and silent chains, sprockets; chordal (polygon) speed variation.
- [ ] Couplings: rigid, jaw, Oldham, bellows, disc; universal joints (with their real speed fluctuation at an angle), constant-velocity joints.

### Clutches, brakes and drives
- [ ] Single-plate, multi-plate wet/dry, centrifugal, dog, sprag (one-way), electromagnetic clutches.
- [ ] Drum, disc and band brakes (heat generation goes to the thermal network later).
- [ ] Differentials (open, limited-slip, locking); CVTs (variable pulleys, toroidal); fluid coupling and torque converter (characteristic-curve model at first).

### Mechanisms
- [ ] Links, cranks, rockers, sliders, bell cranks, levers, eccentrics and straps.
- [ ] Cams of every type (plate, barrel, face, globoidal, conjugate) with followers (flat, roller, mushroom, knife-edge) and a **cam profile editor** (polynomial and spline lift curves, with velocity, acceleration and jerk plots).
- [ ] Follower lift-off ("jump") detected from contact force going negative.
- [ ] Geneva drive, ratchet and pawl, escapements, Scotch yoke, Watt and Peaucellier linkages, toggle mechanisms.

### Springs and dampers
- [ ] Compression, extension, torsion, leaf, Belleville, wave, spiral (clock mainspring), gas springs.
- [ ] Viscous, friction and hydraulic dampers.

### Exit criteria
- A gearbox demo: input/output speed ratios exact; measured efficiency plausible for the gear type; gear rattle appears with backlash under torsional excitation.
- A clockwork motor (mainspring + gear train + escapement) runs for a realistic time on one wind.

---

## Phase 5 — Reciprocating engine hardware (motored)

**Goal:** every mechanical part of a piston engine, driven by the test motor before any fuel is burned.

### Parametric generators
- [ ] **Engine blocks / crankcases**: single, inline (2–12), V (any bank angle), flat/boxer, W, radial, opposed-piston; open or closed deck; wet or dry liners; air-cooled finned barrels.
- [ ] **Cylinder heads**: flathead/side-valve, F-head, OHV wedge, hemispherical, pent-roof, 2/3/4/5 valves per cylinder; port shapes; combustion chamber shapes; spark plug and injector bosses.
- [ ] **Pistons**: flat, domed, dished, valve reliefs, slipper and full-skirt, crosshead; ring grooves; pin offset.
- [ ] **Rings**: top compression, second, three-piece oil control, Dykes; end gap and tension.
- [ ] **Connecting rods**: I-beam, H-beam, fork-and-blade, master-and-articulating (radials); rod length, big- and small-end sizes, bolts.
- [ ] **Crankshaft generator**: number of throws, crank pin phasing (any firing order), counterweights (sized automatically or by hand), flying arms, main bearing count, cross-plane or flat-plane, stroke, pin and journal diameters, fillet radii, oil drillings.
- [ ] **Camshafts**: lobe profiles from the cam editor; duration, lift, lobe separation angle, ramps; single or dual cams, cam-in-block or overhead.
- [ ] **Valvetrain**: valves (stem/head sizes, materials, sodium-filled), seats, guides, springs (single, dual, beehive; with natural frequency), retainers, keepers, rockers, finger followers, flat/roller/hydraulic lifters, shims, pushrods, desmodromic closers.
- [ ] **Timing drives**: gears, chains, belts with tensioners; cam phasers (variable valve timing).
- [ ] Balance shafts, flywheels, harmonic dampers, oil pans, covers, gaskets.

### Physics to verify
- [ ] Valve lift vs cam angle exactly as designed.
- [ ] **Valve float**: at high rpm, spring force < valve train inertia → the follower leaves the cam. Emerges from the cam-follower lift-off constraint.
- [ ] Coil bind, spring surge (spring modeled as a chain of masses when needed).
- [ ] **Valve-to-piston contact** detected, and with Phase 12, it bends valves.
- [ ] Motored friction torque (friction mean effective pressure, FMEP).
- [ ] **Balance analysis tool**: unbalanced forces and couples broken down by order (1st, 2nd, 4th…) with plots, so the reasons a straight-six is smooth and a flat-plane V8 buzzes can be seen and felt.

### Mounting
- [ ] Engine mounts (rubber with stiffness and damping, or solid) to the bench or an engine stand.

### Exit criteria
- A motored inline-4 shows second-order vertical shaking at twice crank frequency matching theory.
- Cross-plane vs flat-plane V8 differences are measurable on the balance tool and visible as bench vibration.

---

## Phase 6 — Chambers and thermodynamics

**Goal:** sealed volumes of gas that compress, expand, leak and push on parts.

### Features
- [ ] Chamber detection by flood fill (section 7.5); V(q) tables and analytic fast paths; chamber split/merge tracking.
- [ ] Ports and leak paths with area as a function of configuration; compressible orifice flow with discharge coefficients.
- [ ] 0D gas state: species masses, internal energy; NASA polynomial properties.
- [ ] **Gas-to-mechanism coupling** via Q = −p ∂V/∂q (section 7.6) and wall pressure integration.
- [ ] In-cylinder heat transfer (Woschni; Annand as an alternative), initially to walls held at fixed temperatures (made dynamic in Phase 11).
- [ ] Blow-by through ring gaps into the crankcase, which is itself a chamber (crankcase pressure, breathers, PCV).
- [ ] **Compression tester**: screw a gauge into the spark plug hole and crank the engine for a realistic reading.
- [ ] **Leak-down tester**: pressurize a cylinder at TDC and hear and see where the air escapes.
- [ ] Live P-V and log P–log V diagrams.

### Validation
| Scenario | Reference | Tolerance |
|---|---|---|
| Adiabatic compression | p·V^γ = constant | < 0.1 % |
| Ideal Otto cycle (heat added at constant volume) | η = 1 − 1/r^(γ−1) | < 0.1 % |
| Orifice blowdown of a tank | Analytic choked/unchoked blowdown | < 1 % |
| Motored engine pressure trace | Polytropic index ≈ 1.3–1.35 with heat transfer | qualitative + range |

### Exit criteria
- Spinning a sealed engine by hand, you feel compression resistance on every compression stroke.
- Doubling a ring gap visibly reduces cranking compression on the gauge.

---

## Phase 7 — FIRST FIRE (the vertical slice)

**Goal:** prove the whole concept. A single-cylinder 4-stroke engine, built from individual parts by the player, starts and runs on the bench.

### The thin path (only what First Fire needs from earlier phases)
- Phase 2 thin: cabinet with the ~40 parts a single-cylinder engine needs; placement, basic mates, bolts, undo.
- Phase 3 thin: revolute, prismatic and weld joints; hand tool; test motor.
- Phase 4 thin: plain bearings, timing gears, flat-tappet cam + followers, valve springs.
- Phase 5 thin: single-cylinder block, OHV head, piston, rings, rod, crank, cam, valves, flywheel.
- Phase 6 thin: one cylinder chamber + crankcase, valve ports, ring leakage, heat transfer.

### New for this phase
- [ ] **Fuel**: a gravity-fed tank and a simple carburetor (venturi + main jet + throttle butterfly) using gasoline.
- [ ] **Ignition**: spark plug + simple magneto or an ideal ignition source with a timing knob.
- [ ] **Combustion (temporary model)**: Wiebe burn function whose duration and completeness depend on mixture strength, residual gas and timing. Replaced by the real flame model in Phase 9.
- [ ] Intake and exhaust as short pipes / orifices to the room (full 1D gas dynamics arrives in Phase 8).
- [ ] **Starting**: a pull-cord starter (grab the handle with the mouse and yank) and an electric starter option.
- [ ] Throttle lever and a flyball governor option.
- [ ] Basic physically driven sound: exhaust pressure pulses at the pipe exit.
- [ ] Tachometer, throttle position, a simple power readout from the test motor acting as a brake.
- [ ] **The "why won't it start?" checklist** panel: fuel? spark? compression? timing? (the classic diagnosis).

### Exit criteria
- A player can build a single-cylinder engine from parts (not from a template), yank the cord, and it **starts, idles, revs under throttle, and stops when the fuel is turned off**.
- Wrong valve timing, no spark, or a missing ring each produce the correct failure to start.
- Full-throttle power within ±25 % of a comparable real small engine (tightened in later phases).

> **This is the most important milestone in the roadmap.** If First Fire feels great, everything after it is deepening a proven core.

---

## Phase 8 — Gas dynamics (intake and exhaust)

**Goal:** engines breathe through pipes in which real pressure waves travel, so tuning works the way it does in reality.

### Features
- [ ] 1D finite-volume pipe network (section 7.7): pipes with diameter, length, bends, tapers, wall material and roughness; junctions with 2–8 branches.
- [ ] **Intake parts**: air filters (pressure drop vs flow), velocity stacks and trumpets, airboxes, plenums, individual throttle bodies, butterfly and slide throttles (angle-dependent discharge coefficient), runners of fixed or variable length.
- [ ] **Exhaust parts**: manifolds and headers (4-1, 4-2-1, tri-Y), collectors with merge angles, mufflers (chambers, perforated tubes, absorptive packing), resonators (Helmholtz and quarter-wave), catalytic converters (flow resistance; chemistry later), expansion chambers (for 2-strokes), flex sections, V-band clamps.
- [ ] Valve flow: discharge coefficient as a function of lift/diameter from correlations, or measured from your actual port geometry on the **virtual flowbench**.
- [ ] Emergent effects to verify: ram tuning, exhaust scavenging, reversion at low rpm, choked flow at high rpm, volumetric efficiency curves with tuning peaks.
- [ ] Flow visualization in pipes: particles colored by velocity, pressure, temperature or composition.

### Validation
| Scenario | Reference | Tolerance |
|---|---|---|
| Sod shock tube | Exact Riemann solution | Shock position < 1 cell, plateau values < 1 % |
| Open–closed pipe resonance | f = c / 4L (with end correction) | < 1 % |
| Helmholtz resonator | f = (c/2π)·√(A / (V·L_eff)) | < 2 % |
| Steady pipe friction | Darcy–Weisbach with Colebrook friction factor | < 2 % |

### Exit criteria
- Changing header length moves the torque peak in the expected direction and by a plausible amount.
- A muffler measurably and audibly reduces sound level at the pipe exit.

---

## Phase 9 — Fuel, mixture and combustion

**Goal:** replace the temporary burn model with real combustion physics that responds to geometry, mixture, turbulence and timing.

### Fuels (see Appendix C)
- [ ] Each fuel carries: heating value, stoichiometric air-fuel ratio, density, latent heat of vaporization, boiling range, octane (RON/MON) or cetane number, laminar flame speed correlation, autoignition parameters, composition (C/H/O/N ratios).
- [ ] Blends (e.g. gasoline + 10 % ethanol) computed from components.

### Fuel delivery
- [ ] Tanks, lines, petcocks, filters, mechanical and electric pumps, pressure regulators, return lines.
- [ ] **Carburetors** as real assemblies: float bowl and needle valve, venturi, main jet, emulsion tube, idle circuit, accelerator pump, choke, needle-and-slide types. Jets are swappable parts.
- [ ] Mechanical injection, port injection, throttle-body injection, direct injection (injector flow rate, pulse width, spray angle), diesel inline/rotary pumps and common rail.

### Mixture formation
- [ ] Droplet evaporation, wall-film (fuel puddling) dynamics with the classic τ–X model, charge cooling from evaporation, residual gas fraction from the gas dynamics.

### Spark-ignition combustion
- [ ] **Quasi-dimensional two-zone flame model**: the flame grows as a sphere from the spark plug location; its intersection with the *actual* chamber geometry (from the chamber SDF) gives flame area A_f(r, q). Burn rate = ρ_unburned · A_f · S_turbulent.
- [ ] Laminar flame speed from correlations (Metghalchi–Keck / Gülder) as a function of fuel, mixture, pressure, temperature and dilution; turbulent flame speed from turbulence intensity driven by intake flow and piston motion (a K–k turbulence model).
- [ ] Spark energy and kernel growth; cycle-to-cycle variation emerges from small turbulence fluctuations, so real engines and our engines both "lope."
- [ ] Partial burn and misfire at the lean and dilute limits.
- [ ] **Knock**: Livengood–Wu integral over the end-gas with an Arrhenius-type ignition delay (Douaud–Eyzat as default). Knock intensity produces chamber pressure oscillations at the chamber's acoustic frequency (audible ping), heat-transfer spikes, and piston/ring-land damage over time.
- [ ] **Pre-ignition** from hot spots (wrong spark plug heat range, carbon deposits, glowing exhaust valve edges).

### Compression-ignition (diesel) combustion
- [ ] Spray penetration and breakup (Hiroyasu correlations), ignition delay (Hardenberg–Hase or Arrhenius), premixed + mixing-controlled burning (Watson-type), glow plugs for cold starts, smoke limit.

### Other combustion modes
- [ ] Hydrogen (very fast flames, wide flammability, backfire risk), HCCI, dual-fuel, nitromethane (oxygen-carrying fuel), alcohols (big charge cooling).

### Chemistry and emissions
- [ ] Burned-gas composition from **chemical equilibrium with dissociation** (Gibbs energy minimization over ~11 species).
- [ ] NO via the extended Zeldovich mechanism; CO from rate-limited oxidation; HC from crevices and wall quench; soot (Hiroyasu-type formation/oxidation).
- [ ] **Exhaust gas analyzer** instrument (O₂, CO, CO₂, HC, NOx, lambda).
- [ ] Analysis mode: detailed chemical kinetics with reduced mechanisms for single-cycle studies.

### Validation
| Scenario | Reference | Tolerance |
|---|---|---|
| Adiabatic flame temperature, stoichiometric methane–air at 1 atm, 298 K | ≈ 2,225 K (with dissociation) | < 1 % |
| Laminar flame speed vs equivalence ratio (gasoline surrogate, methane) | Published measurements | < 10 % |
| Knock onset vs compression ratio and octane | Published trends | Correct trends, plausible limits |
| Small single-cylinder engine (≈196 cc OHV) | Typical published rating ≈ 4.8 kW at 3,600 rpm | ±10 % |

### Exit criteria
- Spark timing sweep produces a realistic "MBT" curve (best torque timing) and knock at over-advance.
- Leaning out raises exhaust temperature and NOx and eventually misfires.

---

## Phase 10 — Ignition, electrical and control systems

**Goal:** wire it, time it, control it.

### Circuit solver
- [ ] Modified nodal analysis transient solver: batteries (chemistry, internal resistance, state of charge), wires (gauge → resistance, current limits, fuses that blow), switches, relays, resistors, capacitors, inductors, diodes, transistors as switches, transformers.

### Ignition
- [ ] Points and condenser, magnetos (rotating magnet past a coil), capacitor discharge (CDI), transistorized, coil-on-plug, wasted spark.
- [ ] Ignition coils as coupled inductors; secondary voltage and spark energy.
- [ ] **Spark plug breakdown voltage** rises with gap and cylinder pressure, so high boost with a weak coil blows the spark out, as in reality.
- [ ] Distributors (rotor and cap, mechanical and vacuum advance), spark plug wires.

### Starting and charging
- [ ] Starter motors with solenoid and pinion engagement; dynamos, alternators with rectifiers, voltage regulators; battery drain and charge.

### Sensors
- [ ] Crank and cam position (Hall and variable reluctance with tooth wheels), MAP, MAF, throttle position, narrowband and wideband O₂, knock sensor (an accelerometer on the block!), coolant/oil temperature, exhaust gas temperature. Each with realistic lag and noise.

### Control
- [ ] **Programmable ECU**: fuel and ignition maps (rpm × load tables with an editor), closed-loop lambda, idle control, rev limiter, knock retard, launch control, cold-start enrichment.
- [ ] **Logic blocks** (visual programming): PID controllers, lookup tables, comparators, filters, timers, so inventions like a free-piston engine can have custom controllers.
- [ ] Optional sandboxed scripting for advanced users.
- [ ] Mechanical controls: flyball and centrifugal governors, throttle cables and linkages, chokes, Bowden cables, hobby servos.

### Exit criteria
- An EFI inline-4 with player-tuned maps runs; leaning out produces measurable knock and higher exhaust temperatures; wiring mistakes produce "no spark."

---

## Phase 11 — Heat, lubrication and cooling

**Goal:** engines warm up, expand, need oil and coolant, and overheat when neglected.

### Thermal network
- [ ] Every part is split into lumped thermal nodes (more nodes for big or critical parts: piston crown, head, block, exhaust valve).
- [ ] Conduction between touching parts based on contact area and pressure; convection to air, oil and coolant (Nusselt-number correlations); radiation (glowing exhaust headers).
- [ ] Temperatures drive material properties, **thermal expansion** (clearances change: cold piston slap, hot piston seizure, valve lash shrinking), oil viscosity and fuel evaporation.

### Cooling
- [ ] Water pumps (centrifugal pump curves), thermostats (wax element with hysteresis), radiators (ε-NTU heat exchanger model), fans (mechanical, electric, viscous clutch), shrouds, hoses, pressure caps.
- [ ] Coolants (water, glycol mixtures) with boiling point vs pressure; localized boiling and steam pockets cause hot spots.
- [ ] Air cooling: fins with fin-efficiency model, shrouds, a bench fan accessory for airflow.

### Lubrication
- [ ] Oils by grade (SAE 0W-20 … 20W-50, straight weights, castor oil) with viscosity vs temperature (Walther/Vogel equations) and shear thinning.
- [ ] Wet and dry sumps, gear and gerotor pumps, relief valves, filters (bypass when clogged), oil coolers, galleries as a flow network, piston cooling jets, splash lubrication, total-loss and premix (2-stroke) systems.
- [ ] Journal bearing film thickness from the Sommerfeld number; friction follows the Stribeck curve from boundary through mixed to hydrodynamic lubrication.
- [ ] Oil starvation → boundary lubrication → wear and heat → bearing spin → seizure.
- [ ] Oil pressure gauge, oil temperature, oil level dipstick.

### Exit criteria
- Cold start needs more choke/enrichment and shows higher friction; warm-up curves look realistic.
- Running without coolant overheats the engine within a plausible time; continued running leads to head gasket failure or seizure.

---

## Phase 12 — Materials, stress, wear and failure

**Goal:** parts break where, when and how real parts break.

### Materials
- [ ] Full materials database (Appendix B) with temperature-dependent properties.

### Real-time stress, every step, per part role
- [ ] Shafts: torsion + bending with stress-concentration factors at keyways, fillets and holes.
- [ ] Connecting rods: tension at TDC overlap, compression and buckling (Euler/Johnson), big-end ovalization.
- [ ] Crankshafts: fillet stresses at pins and journals; torsional vibration in Analysis mode.
- [ ] Pistons: crown pressure + thermal stress; pin boss loads; ring land loads under knock.
- [ ] Bolts: preload, joint stiffness diagram, separation, fatigue (Goodman).
- [ ] Gear teeth: Lewis/AGMA bending and Hertzian contact (pitting).
- [ ] Springs: Wahl correction, surge, coil bind.
- [ ] Valves: stem tension, head bending, seat impact velocity.
- [ ] Flywheels and rotors: hoop stress σ = ρω²r² → **burst at overspeed**.
- [ ] Pressure vessels (boilers, tanks, cylinders): hoop and axial stress → rupture.

### Fatigue and wear
- [ ] Rainflow cycle counting at critical locations; S-N curves; mean-stress correction (Goodman/Gerber); Miner's rule damage accumulation shown as a part's "fatigue used" percentage.
- [ ] Archard wear on sliding contacts (rings, cylinder walls, cam lobes, bearings, apex seals), accelerated when lubrication fails. Wear changes clearances: blow-by rises, oil consumption rises, compression falls.
- [ ] **Time-warp durability testing**: run hundreds of hours in minutes using a cycle-averaged surrogate model (section 21) that is re-checked against the full simulation.

### Failure events (all physically triggered)
- [ ] Yield → permanent deformation (the part's geometry bends).
- [ ] Fracture → the part splits along a pre-computed fracture pattern seeded at the highest-stress location; fragments become free rigid bodies with real mass and momentum.
- [ ] Bolts stretch, loosen under vibration, or shear.
- [ ] Gaskets blow out; seals fail.
- [ ] Seizure (surfaces weld) → instant lock-up with huge torque spike.
- [ ] Dropped valves, bent valves (piston contact), cracked heads (thermal shock), melted or holed pistons (knock, lean mixtures), thrown rods punching through the block, burst flywheels, boiler explosions.
- [ ] Debris damages whatever it hits (impact energy check), oil spills stain the bench, smoke pours out.

### Analysis mode (background)
- [ ] Tetrahedral meshing of any part; linear static FEA under the worst load case recorded from the simulation; modal analysis (natural frequencies and mode shapes); thermal FEM; results as colored heatmaps with exaggerated deformation.

### Repair and rebuild
- [ ] Replace broken parts; rebore and hone cylinders; regrind crankshafts; lap valves (with the machine shop from Phase 13).

### Exit criteria
- Over-revving a stock-rod engine breaks the rod at a plausible rpm given its material and dimensions.
- A time-warp durability test produces fatigue failures after a realistic number of cycles.

---

## Phase 13 — Workshop CAD (design your own parts)

**Goal:** if the cabinet doesn't have it, the player can make it. This is what makes truly new engines possible.

> **Started early, in Sprint 4** (see §42), because designing any part is the heart of the game.
>
> **Built so far:**
> - sketches on planes and faces (rectangles, circles, polygons, slots, outlines, holes);
> - extrude (with twist), revolve, circular and linear patterns, mirrors, and union/subtract/intersect;
> - a parametric timeline;
> - mass properties from the real solid;
> - Fusion-style joints between any two parts.
>
> **Still to come:** splines, arcs, sketch constraints, sweep, loft, shell, fillets, chamfers, threads, variables, physical roles, and import and export.

### Sketching
- [ ] 2D sketches on planes or part faces: lines, arcs, circles, splines, conics.
- [ ] Geometric constraints (coincident, tangent, horizontal, vertical, equal, symmetric, parallel, perpendicular) and dimensions, solved by a 2D constraint solver.

### Features
- [ ] Extrude, revolve, sweep, loft, shell, rib.
- [ ] Holes with thread specs (become threaded connectors automatically).
- [ ] Fillets and chamfers, patterns, mirrors.
- [ ] Booleans (union, subtract, intersect).
- [ ] Parametric history tree with variables and expressions (`stroke = bore * 1.1`).

### Physical roles
- [ ] Mark faces as sealing surfaces, bearing surfaces, ports, gear teeth, cam profiles, spark plug bosses, sensor mounts. Most roles are inferred automatically; the player can override.
- [ ] Custom gears and cams with arbitrary profiles, including non-circular gears.

### Import and export
- [ ] Import STL, OBJ, STEP, glTF.
- [ ] Export STL (3D printing), STEP (real CAD) and glTF. An engine invented in the game can go to the real world.

### Virtual machine shop (optional gameplay layer)
- [ ] Lathe, mill, drill press, surface grinder, hone, welder: make parts from stock, with tolerance and surface-finish outcomes that affect friction and sealing.
- [ ] Optional manufacturability checks (can this be cast, forged, machined, printed?).

### Exit criteria
- A player designs a novel rotary engine (for example a three-lobed rotor in a custom housing) entirely in-game; the chamber system finds its chambers; it runs; the results are physically consistent (energy ledger balances, behavior matches intuition).

---

## Phase 14 — Every engine family

**Goal:** prove pillar 1. Each family below **emerges** from the generic systems plus the parts it needs. Any new kernel code must be generic (a new physical effect), never "if Wankel then…".

### 14.1 Two-strokes
- [ ] Cylinder-wall ports via a port editor (timing, width, shape, angles) or CAD; transfer and boost ports.
- [ ] Reed valves (flexible reed dynamics), rotary disc valves, piston-port induction.
- [ ] Crankcase scavenging (the crankcase is just another chamber); loop, cross and uniflow scavenging with a multi-zone scavenging model (perfect displacement ↔ perfect mixing blend).
- [ ] Expansion chambers (from Phase 8), power valves, premix and oil-injection lubrication.
- [ ] Large 2-stroke diesels with Roots blowers.

### 14.2 Rotary (Wankel and custom)
- [ ] Epitrochoid housing generator (generating radius, eccentricity, width), rotor with apex, side and corner seals, eccentric shaft, phasing gears, peripheral and side ports.
- [ ] Chamber split/merge handled by the generic system; apex seal wear and chatter marks.

### 14.3 Radials and rotaries
- [ ] Master and articulating rods, cam rings for valve actuation, odd cylinder counts, multi-row radials.
- [ ] Rotary-radial (spinning crankcase with fixed crank): gyroscopic effects appear for free from the rigid-body physics.

### 14.4 Unusual piston engines
- [ ] Opposed-piston (two cranks geared together), free-piston with linear generators, swashplate/axial/barrel engines, Scotch-yoke engines, Atkinson and Miller linkages, variable-compression mechanisms, split-cycle, six-stroke, sleeve-valve, rotary-valve, desmodromic and camless (electro-hydraulic valves under ECU control).

### 14.5 Steam
- [ ] Water and steam properties from IAPWS-IF97.
- [ ] Boilers: fire-tube, water-tube, flash, small model-engineering boilers; burners (gas, alcohol, oil), solid-fuel fireboxes (coal, wood); safety valves, pressure gauges, sight glasses, injectors and feed pumps.
- [ ] Engines: oscillating, single- and double-acting, compound, uniflow; slide (D) valves, piston valves, Corliss valves; Stephenson and Walschaerts valve gear built as real linkages (cut-off and reversing emerge naturally).
- [ ] Condensers, flyball governors, steam turbines (impulse and reaction stages from nozzle and blade velocity triangles).
- [ ] Boiler explosions when pressure exceeds burst strength (superheated water flashing to steam releases enormous energy).

### 14.6 Stirling and hot-air
- [ ] Alpha, beta and gamma layouts; displacers; regenerators (matrix porosity, effectiveness, flow loss); heater and cooler heat exchangers.
- [ ] Working gases: air, helium, hydrogen, nitrogen, at chosen charge pressure.
- [ ] **Low-temperature-difference engines** running on a mug of hot coffee placed on the bench.
- [ ] Ringbom engines, Ericsson engines, and thermoacoustic engines (the 1D acoustics can model these).

### 14.7 Gas turbines and jets
- [ ] Centrifugal and axial compressors and turbines built from blade geometry; performance from mean-line analysis (velocity triangles, Euler work equation, loss and deviation correlations), so compressor maps are *generated* from the design.
- [ ] Combustors (liner, primary zone, flame stability), fuel nozzles, igniters; shafts and spools; convergent and convergent-divergent nozzles.
- [ ] Turbojets, turboshafts, turboprops, small turbofans (stretch), afterburners.
- [ ] Surge, stall, flame-out, over-temperature and blade creep (Larson–Miller).
- [ ] Model-scale jets fit on the bench; bigger ones need the test cell upgrade.

### 14.8 Pulse jets and ramjets
- [ ] Valved and valveless pulse jets emerge directly from 1D acoustics + combustion: a showcase of the generic physics.
- [ ] Ramjets with a wind-tunnel accessory supplying ram air.

### 14.9 Electric machines
- [ ] Brushed DC (permanent magnet, series, shunt, compound), universal motors, BLDC/PMSM with inverters (6-step and field-oriented control), induction motors (squirrel cage, wound rotor) with variable-frequency drives, switched reluctance, steppers, synchronous machines, linear motors, solenoids, homopolar motors.
- [ ] Custom motor design from parts: magnets (grade, temperature-dependent demagnetization), laminated stator and rotor stacks (slots, poles), windings (turns, wire gauge, slot fill), commutators and brushes, slip rings.
- [ ] Losses: copper (with temperature-dependent resistance), iron (Steinmetz), friction and windage; cooling via the thermal network.
- [ ] Generators and alternators, including engine-driven generator sets lighting bulbs on the bench.

### 14.10 Fluid power
- [ ] Pneumatic and hydraulic motors (vane, gear, gerotor, radial piston, axial piston), cylinders, spool valves, pumps, accumulators, compressed-air tanks.
- [ ] Compressed-air engines; Tesla turbines (stretch).

### 14.11 Stored-energy and hybrid
- [ ] Clockwork and rubber-band motors (tutorial favorites).
- [ ] Hybrid powertrains (engine + motor/generator + battery), thermoelectric generators.

### Exit criteria per family
- At least one reference engine of each family built from parts and validated against published data where it exists (Appendix D lists the references).

---

## Phase 15 — Forced induction and performance parts

**Goal:** boost, cool and strengthen.

### Features
- [ ] **Turbochargers**: compressor and turbine maps generated from geometry (or edited by hand), wastegates (internal and external), boost controllers, blow-off valves, twin-scroll housings, variable-geometry turbines, sequential and compound setups; turbo lag from rotor inertia; oil and water cooling; surge and choke limits.
- [ ] **Superchargers**: Roots (lobes, leakage), twin-screw (internal compression), centrifugal (belt drive with step-up gears), vane; clutched drives.
- [ ] Intercoolers (air-to-air, air-to-water; ε-NTU), water/methanol injection, nitrous oxide systems (wet and dry, solenoids, jets; nitrous properties for cooling and extra oxygen).
- [ ] Performance parts: stroker cranks, forged pistons, titanium rods, big-valve heads, ported heads (the virtual flowbench shows the gain), roller rockers, dual springs, dry sumps, lightweight flywheels, high-compression pistons.

### Exit criteria
- A turbo engine shows realistic lag, boost curve and wastegate control; a badly matched compressor surges audibly.

---

## Phase 16 — Instruments, dyno and analysis

**Goal:** the bench doubles as a real engine laboratory.

### Dynamometers
- [ ] Engine dyno (water brake or eddy-current absorber) coupled to the output shaft: steady-state sweeps, acceleration sweeps, constant-load runs.
- [ ] Standard atmospheric correction of power figures; outputs: torque, power, BSFC, BMEP, volumetric efficiency, AFR, exhaust temperature per cylinder.
- [ ] Motor/generator test stand for electric machines; thrust stand for jets.

### Placeable sensors and tools (Appendix E has the full list)
- [ ] Pressure transducers, thermocouples, accelerometers, strain gauges, flowmeters, tachometers, timing light (a strobe that visually freezes the timing marks), vacuum gauge, compression and leak-down testers, mechanic's stethoscope (listen at one point), exhaust gas analyzer, smoke machine (finds leaks), borescope (a camera inside the cylinder), high-speed camera, oscilloscope (ignition patterns), multimeter, ECU scan tool.

### Plots and analysis
- [ ] Time domain and crank-angle domain plots.
- [ ] P-V and log P–log V diagrams; heat-release rate computed from the pressure trace (the same way engineers do it).
- [ ] FFT and spectrograms of vibration and sound; order tracking; Campbell diagrams.
- [ ] Polar plots of bearing loads; valve lift/velocity/acceleration; Sankey energy flow.

### Visualization modes
- [ ] Section/cutaway planes, X-ray/ghost mode, animated exploded views (generated from mates).
- [ ] Flow particles in pipes and ports; flame front visible inside the chamber; heatmaps of temperature, stress, fatigue damage and wear; force vectors; exaggerated vibration.

### Time control
- [ ] Pause; step one substep, one degree, or one cycle; slow motion down to 1/10,000× (full fidelity); real time; time-warp (cycle-averaged) for warm-up and durability.
- [ ] Rewind and scrub through checkpoints; bookmarks; automatic instant replay of failures.

### Data
- [ ] CSV and JSON export; screenshots and video capture; an auto-generated "lab notebook" report for each test run.

### Exit criteria
- A player can produce a standard dyno report and a P-V diagram for their engine and export both.

---

## Phase 17 — Physically based sound

**Goal:** the engine sounds the way it does *because of* the physics, so every change you make can be heard.

### Sound sources (all computed from the simulation)
- [ ] **Exhaust**: radiation from the pipe exit, driven by the 1D gas dynamics at the outlet (the muffler and pipe lengths are already in the model).
- [ ] **Intake**: orifice noise at the air filter or velocity stacks.
- [ ] **Combustion**: structure-borne noise from block vibration.
- [ ] **Mechanical**: valvetrain impacts, piston slap, rod knock (clearance impacts), gear whine (mesh frequency), chain and belt noise, bearing failure growl.
- [ ] **Knock ping**: chamber pressure ringing at its first acoustic mode, f ≈ 1.841·c / (π·B) (about 5–8 kHz for typical bores).
- [ ] **Turbomachinery**: turbo whistle and supercharger whine at blade-passing frequency.
- [ ] Starter motors, fuel pumps, relays clicking, spark snap in open air, explosions.
- [ ] Impact sounds by modal synthesis: each part's natural frequencies (estimated from geometry and material) are excited by contact impulses, so a dropped wrench and a dropped piston sound different.

### Pipeline
- [ ] Sources sampled at the fast-loop rate → resampled to 48 kHz → listener model (distance, direction, stereo/HRTF per pipe outlet) → workshop room reverb (convolution) → limiter.
- [ ] Microphone instrument: place it anywhere, record, view the spectrogram.
- [ ] Slow motion: sound is pitch-shifted (or optionally muted) to match sim speed.
- [ ] Hearing safety: a master limiter and an "ear protection" option.

### Exit criteria
- A listener can tell a cross-plane V8, a flat-plane V8 and an inline-4 apart by sound alone; changing exhaust length audibly changes the tone.

---

## Phase 18 — Visual fidelity and feel

**Goal:** it looks as good as it simulates.

### Materials and surfaces
- [ ] Physically based materials for every material class: brushed and machined aluminum (anisotropic highlights), cast iron, polished and ground steel, chrome, anodized colors, brass, copper, paint, powder coat, ceramics, carbon fiber, rubber, gasket fiber, wood.
- [ ] Machining marks (lathe rings, mill passes) on parts made in the machine shop.

### Wear you can see
- [ ] Heat tint on steel (straw → bronze → blue) from the actual temperature history.
- [ ] Soot on spark plugs and exhaust tips that you can **read like a mechanic** (black and sooty = rich, white = lean/hot, oily = worn rings).
- [ ] Oil leaks and stains, scuffed pistons, worn cam lobes, carbon deposits, rust if left with water.

### Light and effects
- [ ] Blackbody glow from temperature (steel starts to glow dull red around 800 K).
- [ ] Exhaust smoke colored by cause (black = rich, blue = burning oil, white = coolant/water), exhaust flames from unburned fuel, backfire pops, metal sparks, steam, coolant spray, oil mist, debris, heat shimmer.
- [ ] Sparks visible across the plug gap in cutaway view.

### Motion
- [ ] Optional motion blur for fast parts; stroboscopic mode that "freezes" rotating parts at a chosen frequency.

### The bench comes alive
- [ ] Tools you can pick up and use (wrench, screwdriver, feeler gauges), a coffee mug (also a Stirling heat source), service manuals, rags, a parts tray that collects small fasteners.
- [ ] Photo mode with depth of field and lighting presets.

### Rendering performance
- [ ] Instancing for fasteners and fins, LODs, GPU-driven culling, shader warm-up to avoid stutter.

---

## Phase 19 — Game layer

**Goal:** turn the lab into a game people love, without hiding the engineering.

### Modes
- [ ] **Sandbox**: everything unlocked, no constraints.
- [ ] **Tutorial campaign, "From Spring to Spark"**:
  1. A clockwork motor (springs, gears, escapement)
  2. A gear train and a flywheel (inertia, ratios)
  3. An oscillating steam engine on a small boiler
  4. A Stirling engine running on a coffee mug
  5. A single-cylinder 4-stroke: **First Fire**
  6. A two-stroke with an expansion chamber
  7. Multi-cylinder engines and balance
  8. Tuning: cams, intake, exhaust, timing
  9. Boost: turbos and superchargers
  10. Invent your own engine
- [ ] **Challenges** with objectives and constraints, for example:
  - ≥ 10 kW from an engine weighing ≤ 8 kg
  - Best fuel efficiency (BSFC) at 2,000 rpm
  - Quietest engine below 80 dB at 1 m
  - An engine that runs on a 30 °C temperature difference
  - 1,000 hours in the durability test without a failure
  - Lowest NOx for a given power
  - The smallest engine that runs at all
  - Star ratings; leaderboards validated by deterministic replay.
- [ ] **Career (optional)**: run a workshop. Customers order engines with specs and budgets; parts cost money; machining takes time; earnings unlock workshop upgrades (bigger bench, engine stand, chassis dyno, engine test cell, outdoor jet test pad).
- [ ] **Museum**: blueprints of historical, public-domain engine designs to rebuild (atmospheric steam engines, early gas engines, early four-strokes, early diesels, early aircraft rotaries), each with its history.

### Learning
- [ ] **Encyclopedia**: every part and concept explained with diagrams; press **?** on any part or reading to open its entry.
- [ ] **Diagnose assistant**: reads the sensors and walks through "fuel? spark? compression? timing?" when an engine won't start, and suggests likely causes when it runs badly.
- [ ] Achievements tied to real engineering milestones ("Break-even: your engine made more power than its own friction").

---

## Phase 20 — Test rigs and applications

**Goal:** put the engines to work (stretch toward "use your engine").

- [ ] Generator head: your engine lights a row of bulbs; electrical load changes engine speed.
- [ ] Propeller test stand: blade-element propeller model, measured thrust.
- [ ] Water pump rig: your engine pumps water; flow and head measured.
- [ ] Chassis dyno with a simple vehicle on rollers: clutch, gearbox, differential, wheels with a tire model.
- [ ] Boat test tank and model airplane test stand (stretch).
- [ ] Small test track for driving a simple vehicle (far stretch, outside core scope).

---

## Phase 21 — Performance and scalability

**Goal:** real-time at full fidelity on ordinary hardware for typical engines, and clearly labeled trade-offs beyond that.

- [ ] Continuous profiling; performance regression gates in CI.
- [ ] WASM SIMD; data-oriented layouts (structure-of-arrays) for pipe cells and chambers.
- [ ] Multithreading: gas dynamics partitioned by cylinder and pipe branch; a job system; background analysis workers.
- [ ] GPU compute (WebGPU) for chamber SDF volumes, FEA, particle effects and flow visualization.
- [ ] **Fidelity presets** (explicit, never silent):
  | Preset | Crank step | Pipes | Combustion | Use |
  |---|---|---|---|---|
  | Lab | 0.25° | Fine 1D | Quasi-dimensional + equilibrium | Analysis, slow motion, validation |
  | Workshop (default) | 0.5° | 1D | Quasi-dimensional | Normal play |
  | Fast | 1–2° | Coarse 1D | Simplified | Big engines on weak hardware |
- [ ] **Sim-speed indicator** always visible; the sim slows down rather than cheating.
- [ ] **Cycle-averaged surrogate ("time-warp")**: fit per-cycle maps from the full simulation (mean torque, heat flows, wear rates vs rpm, load and temperature), run hours quickly, and re-sync with the full model periodically.
- [ ] Targets for very large assemblies (V12s, 28-cylinder multi-row radials).
- [ ] Memory budgets per subsystem.

---

## Phase 22 — Saving, sharing and modding

**Goal:** designs are durable, shareable and extensible.

- [ ] File format v1: a zipped bundle of JSON (design document) + custom meshes + thumbnail; schema versions with automatic migrations.
- [ ] Autosave and backups; crash recovery.
- [ ] Blueprint library: local and cloud (with an account), share links, ratings, comments, "fork this engine."
- [ ] Shareable deterministic replays ("watch my engine explode").
- [ ] **Mod SDK**: define new parts (JSON + a geometry generator script), materials, fuels, instruments and challenges; sandboxed scripting for custom behaviors and controllers; documentation and examples.
- [ ] The kernel enforces conservation laws on modded content, so mods can add parts but cannot break physics.
- [ ] Steam Workshop integration on desktop.

---

## Phase 23 — Multiplayer (stretch)

- [ ] Co-op workshop: several players at one bench; the design document syncs with CRDTs (conflict-free merging).
- [ ] Simulation runs on one host or in deterministic lockstep.
- [ ] Spectating, shared test sessions, voice/text chat.

---

## Phase 24 — Platforms, polish and release

- [ ] Desktop builds with Tauri (Windows, macOS, Linux) running the kernel natively with all cores.
- [ ] Input: mouse and keyboard first; basic gamepad; VR as a stretch goal.
- [ ] Accessibility: colorblind-safe heatmap palettes, UI scaling, captions for important sounds ("[knocking]", "[valve float]"), reduced-motion option, hold/toggle options, full keyboard navigation.
- [ ] Localization pipeline; metric and imperial everywhere.
- [ ] First-run onboarding, settings, opt-in crash reporting and analytics.
- [ ] Store page, trailer, a free **First Fire** demo.
- [ ] Early access after Stage F with a public roadmap; 1.0 after Stage H.

---

# PART IV: CROSS-CUTTING PLANS

## 35. Validation and test plan

Realism is proven, not claimed. Every subsystem has validation scenarios that run headless in CI against analytic solutions or published data.

### Levels of testing
1. **Unit tests** for every function in the kernel (properties, solvers, geometry).
2. **Physics validation scenarios** (tables in each phase) with numeric tolerances.
3. **Conservation audits** in every scenario: mass, energy, momentum and angular momentum ledgers.
4. **Whole-engine benchmarks** against published dyno data for real engine types.
5. **Regression "golden runs"**: reference engines whose full telemetry is stored; any change in results must be explained and approved.
6. **UI tests**: Playwright flows (build an engine, run it, save, reload) and screenshot diffs.
7. **Playtests**: recorded sessions with new players for every stage.

### Master validation list (summary)

| Area | Scenario | Reference |
|---|---|---|
| Mechanics | Pendulum, double pendulum, gyroscope, slider-crank, four-bar, Atwood | Closed-form solutions |
| Transmission | Gear ratios, U-joint speed fluctuation, belt capstan slip | Closed-form |
| Thermo | Adiabatic compression, ideal Otto/Diesel/Brayton cycles | Closed-form |
| Gas dynamics | Sod shock tube, pipe resonance, Helmholtz resonator, pipe friction | Exact / textbook |
| Combustion | Adiabatic flame temperature, laminar flame speed, knock trends | Published data |
| Heat | Fin efficiency, lumped cooling curves, radiator ε-NTU | Textbook |
| Lubrication | Petroff friction, Sommerfeld charts | Textbook |
| Structures | Cantilever and shaft stresses, Euler buckling, thin-ring burst speed, FEA patch tests | Closed-form |
| Electrical | RC/RL transients, DC motor torque-speed line, transformer ratios | Closed-form |
| Steam | IAPWS-IF97 verification tables | Official tables |
| Stirling | Schmidt isothermal analysis | Closed-form |
| Turbomachinery | Euler work, choked nozzle mass flow | Closed-form |
| Whole engines | Small single-cylinder 4-stroke, 2-stroke, naturally aspirated inline-4, turbo inline-4, Wankel, model steam engine, LTD Stirling, small turbojet | Published performance data |

### Acceptance targets for whole engines (Workshop preset)
- Peak torque and power within ±10 % of reference.
- Volumetric efficiency curve within ±5 percentage points.
- rpm of torque peak within ±10 %.
- Brake fuel consumption within ±10 %.

## 36. Performance budgets

| Scenario | Target |
|---|---|
| Bench scene, no simulation | 120 FPS on a desktop GPU; 60 FPS on integrated graphics |
| Single-cylinder, Workshop preset | ≥ 3× real time |
| Inline-4 with full 1D intake/exhaust, 0.5° steps, 7,000 rpm | Real time on a 4-core laptop from 2020 or newer |
| V8, Workshop preset | Real time on a desktop CPU |
| V12 / big radial | Real time on Fast preset; Lab preset may run below real time (shown) |
| Input → visible response | < 50 ms |
| Audio | No dropouts; latency < 30 ms |
| Recompile after an edit | < 200 ms for typical engines |
| Chamber detection (design → run) | < 2 s for typical engines; progress bar for complex CAD |

## 37. UX, controls and interface layout

### Screen layout

```
┌───────────────────────────────────────────────────────────────────────┐
│ [DESIGN | RUN]   ▶ ❚❚ ⏭   speed 1.00×   sim time 00:42.318   ⚙ ?    │  top bar
├──────────┬───────────────────────────────────────────┬────────────────┤
│  PARTS   │                                           │   INSPECTOR    │
│ CABINET  │                                           │ parameters     │
│          │            3D BENCH VIEW                  │ material       │
│ search   │                                           │ computed facts │
│ category │                                           │ stresses/temps │
│ favorites│                                           │                │
│          │                                           │ ASSEMBLY TREE  │
├──────────┴───────────────────────────────────────────┴────────────────┤
│  INSTRUMENT DOCK: gauges │ graphs │ dyno │ P-V │ timeline/rewind       │  bottom dock
└───────────────────────────────────────────────────────────────────────┘
```

### Default controls (all rebindable)

| Input | Action |
|---|---|
| Left mouse | Select / drag / use tool |
| Right mouse drag | Orbit |
| Middle mouse drag | Pan |
| Wheel | Zoom |
| F | Focus selection |
| Tab | Toggle DESIGN / RUN |
| Space | Play / pause |
| . (period) | Step one cycle (Shift: one degree) |
| G / R | Move / rotate gizmo |
| M | Mate tool |
| B | Bolt tool |
| C | Calipers (measure) |
| H | Hand tool (grab and spin) |
| X | Section/cutaway plane |
| E | Exploded view |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| ? | Encyclopedia entry for what's under the cursor |

### UX principles
- Every number has units, and hovering a value explains it.
- Errors explain the physics ("The piston can't reach TDC: rod length + crank radius + compression height exceeds the deck height by 1.2 mm").
- Templates and auto-mates for beginners; full manual control for experts.

## 38. Art and audio direction

**Visual:** a warm, real workshop: wood, steel and lamp light; photoreal materials. Engineering overlays (dimensions, heatmaps, graphs) use a clean blueprint style that sits on top of the realism without fighting it.

**UI:** quiet and technical, inspired by engineering drawings and lab instruments: thin lines, monospace numbers, high contrast for readings.

**Audio:** everything you hear from engines is synthesized from the simulation. UI and tool sounds are tactile and mechanical: ratchet clicks, the snap of a torque wrench, drawers sliding, parts set down on wood.

## 39. Risk register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| 1 | Real-time performance can't reach the target fidelity | Medium | High | Performance canary from Phase 0; native desktop build; fidelity presets; GPU compute; profile every phase. |
| 2 | Chamber detection is fragile with arbitrary player CAD | High | High | Analytic fast paths for common shapes; tolerant SDF methods; clear visual feedback of detected chambers; manual "mark as chamber" override. |
| 3 | Numerical stiffness (gas springs, contacts, gear mesh) causes instability | Medium | High | Implicit integration where needed; adaptive substeps; validation suite catches regressions immediately. |
| 4 | **Scope creep: the vision is enormous** | Certain | High | Vertical slice first (First Fire); each stage shippable; strict exit criteria; expansions after 1.0. |
| 5 | CAD kernel complexity (fillets, robust booleans) | High | Medium | Use proven libraries (manifold, OpenCascade) instead of writing a CAD kernel. |
| 6 | Too complex for beginners | Medium | High | Tutorial campaign, templates, auto-mate, diagnose assistant, encyclopedia, playtests every stage. |
| 7 | Correlations extrapolate poorly for exotic inventions | High | Medium | "Model confidence" badges; prefer first-principles models where affordable; Analysis mode with heavier physics. |
| 8 | Browser limits (memory, threads, isolation headers) | Medium | Medium | Desktop build path from early on; memory budgets. |
| 9 | Audio glitches when the sim slows | Medium | Medium | Buffering, pitch-shift in slow motion, graceful fade on stalls. |
| 10 | Legal: brand names of real engines and parts | Low | Medium | Generic names for everything; historical designs only where public domain. |
| 11 | Determinism breaks across browsers/CPUs | Medium | Medium | Avoid platform-dependent math in the fast loop; cross-platform replay tests in CI. |

## 40. Effort and timeline

These are rough estimates for **one developer working full-time with AI assistance**. A team of 3–5 would shorten the calendar time to roughly a third to a half, since many phases can run in parallel. Treat them as planning ranges, not promises.

| Phase | Name | Size | Rough effort |
|---|---|---|---|
| 0 | Foundation | S | 2–3 weeks |
| 1 | Workbench | S | 2–4 weeks |
| 2 | Parts cabinet and editor | L | 6–10 weeks (thin version: 3 weeks) |
| 3 | Physics kernel v1 | L | 6–10 weeks (thin: 3 weeks) |
| 4 | Transmission | M | 4–8 weeks (thin: 1 week) |
| 5 | Reciprocating hardware | L | 6–10 weeks (thin: 2 weeks) |
| 6 | Chambers and thermodynamics | L | 6–8 weeks (thin: 2 weeks) |
| 7 | **First Fire** | M | 3–5 weeks |
| 8 | Gas dynamics | L | 6–10 weeks |
| 9 | Combustion | XL | 10–16 weeks |
| 10 | Electrical and control | L | 6–10 weeks |
| 11 | Heat, lubrication, cooling | L | 6–10 weeks |
| 12 | Materials and failure | XL | 10–16 weeks |
| 13 | Workshop CAD | XL | 12–20 weeks |
| 14 | Engine families | XXL | 30–60 weeks (3–8 per family) |
| 15 | Forced induction | M | 4–8 weeks |
| 16 | Instruments and analysis | L | 6–10 weeks |
| 17 | Sound | L | 6–10 weeks |
| 18 | Visuals | L | 6–10 weeks |
| 19 | Game layer | L | 8–12 weeks |
| 20 | Test rigs | M | 4–8 weeks |
| 21 | Performance | M + ongoing | 4–8 weeks |
| 22 | Saving, sharing, modding | L | 6–10 weeks |
| 23 | Multiplayer | XL | stretch |
| 24 | Release | L | 6–10 weeks |

### Milestone calendar (solo, approximate)

| Milestone | Cumulative time |
|---|---|
| Stage A: The Bench | ~2 months |
| Stage B: It Moves | ~3–4 months |
| **Stage C: FIRST FIRE** | **~5–7 months** |
| Stage D: Real Engine Lab | ~14–20 months |
| Stage E: Breaking Point | ~18–26 months |
| Stage F: Inventor | ~30–45 months |
| Stage G: Early Access | ~34–50 months |
| Stage H: 1.0 | ~40–60 months |

Early access could start sooner (after Stage E) if the community is happy with conventional piston engines first.

## 41. Open decisions

These need an answer from the project owner; each has a recommended default.

| Decision | Options | Recommended default |
|---|---|---|
| Primary platform | Browser first / desktop first | Browser first, desktop via Tauri later |
| Art style | Photoreal / stylized | Photoreal workshop + clean blueprint overlays |
| Audience | Engineers and students / car and gaming enthusiasts / both | Both, via approachable depth |
| Progression | Pure sandbox / sandbox + career | Sandbox first; career is optional and later |
| Monetization | Premium / free + paid expansions | Premium with a free First Fire demo |
| Name | "Open Engine" (the repository name); "Firing Order" was the first placeholder | Confirm before Stage G |
| Bench wood | Maple / oak / beech | Maple butcher block |

## 42. Immediate next steps (Sprints 1–6)

When building starts, the first sprint covers Phase 0 and the start of Phase 1:

1. Create the monorepo, Vite app and Rust kernel crate; wire up WASM in a worker with the snapshot channel.
2. Add CI with the first validation scenario (free fall) and the performance canary.
3. Build the workbench scene: the butcher-block bench, workshop backdrop, lighting and shadows.
4. Implement the CAD-style camera (orbit, pan, zoom, focus, standard views).
5. Add the measurement grid overlay and units setting.
6. Place a first test part (a simple steel shaft) on the bench, with mass computed from geometry by the kernel.
7. Screenshot tests for the bench scene.

**Sprint 1 demo:** open the browser, see the bench under the lamp, orbit around it, drop a steel shaft that falls onto the wood under kernel-computed gravity.

### Sprint 1 status (2026-12-13): done

Every item above is built, and the demo goes further than planned: ten pieces of stock in nine materials, custom stock, a hand tool for picking up and throwing parts, and contact with friction, bounce and rolling resistance.

- **Six validation scenarios pass in CI:** free fall, mass properties, rest on the bench, friction slide, torque-free spin, and bounce. A performance canary also runs. The results are in the README.
- **Two choices differ from section 5.**
  - The worker talks to the page with transferable buffers, not SharedArrayBuffer, because the artifact host cannot send cross-origin isolation headers.
  - The kernel uses a plain C ABI instead of wasm-bindgen.
  - Both are recorded in `docs/adr/0001` with the conditions for revisiting them.
- **The contact and rotation integrator is recorded in `docs/adr/0002`.**

### Sprint 2 status (2026-12-13): done, re-scoped

The plan for Sprint 2 was to finish Phase 1 and start Phases 2 and 3. It was re-scoped to reach the first playable engine as early as possible: **build an engine from parts, start it, run it on real physics, and learn how in a tutorial.** This pulls work forward from Phases 3, 5, 6 and 7 in a narrow form, around one engine, instead of finishing the editor phases first.

- **Phase 3 (joints), in full for this engine:**
  - weld, hinge and slider joints with motors, limits, load-dependent bearing friction, damping and a brake, solved with SHAKE projection and a block solve;
  - validated by a pendulum, an incline slider, a 3,000 rpm crank train, and a flywheel spin-up and coast-down.
- **Phases 5–7 (thermodynamics, combustion, the engine cycle), as one 0-D cylinder:**
  - real gas properties, compressible valve and throttle flow, Metghalchi–Keck flame speed with a Wiebe burn, and Woschni heat loss into a two-layer wall;
  - cold-start fuel evaporation;
  - leapfrog energy-exact coupling to the simulated piston;
  - validated by reversible compression, the air-standard Otto cycle, and the fired engine against Heywood's ranges for small air-cooled engines.
- **An engine kit instead of the free-form designer:**
  - twelve fixed parts with a build order, drag-to-fit sockets and take-off in reverse, a cutaway, an engine panel with a live p–V loop, and a guided tutorial (also in `docs/TUTORIAL.md`).
  - The kernel side (`mech::assembly`) builds real bodies and joints, so opening it up to any bore, stroke or layout later needs no solver changes.
- **The decisions are recorded in `docs/adr/0003`.**
- **Deferred to Sprint 3:**
  - Phase 1's screenshot baselines, lamp controls and measuring tape;
  - Phase 2's snap-to-grid, rotate gizmo, duplicate and part search.

### Sprint 3 status (2026-12-13): done, editor work deferred again

The plan was to make the kit parametric, add a second cylinder, add a governor, and pick up the deferred editor work. The first three are built; the editor work is deferred again, so the sprint went into the engine.

- **A parametric engine (`mech::design`).**
  - The designer takes bore, stroke, rod length, compression ratio, the four valve events and the flywheel's diameter, refuses what can't be built (with the reason), and works out what follows: displacement, ratios, firing intervals, valve durations, rev limit and piston speed.
  - Every part of the kit is sized from the design: the crank's throw and pins, the rod, the piston, the barrel, the chamber (solved from the compression ratio), valves, carburettor bore and crankcase.
  - The rev limiter keeps the bench single's mean piston speed.
  - "Parts drawn from the catalog" became parts drawn from the design: the kit is generated, not picked part by part. Picking individual catalog parts waits for the free-form designer (Phase 13).
- **Twins (Phase 14, the first of it).**
  - Inline 360° and 180°, V-twins of 40–120° on a shared pin, and flat twins, each with its own crankshaft and crankcase.
  - Each cylinder has its own gas model on the shared crank. The firing intervals come from the crank's layout, and the validation suite checks all four layouts to within 1° (scenarios 015–018).
  - One tank feeds both carburettors.
- **A governor (from Phase 10).** A proportional flyweight governor with a dashpot on the throttle plate: 8 % droop, steady to ±3 rpm under load (scenario 019). With it on, the throttle lever sets the speed.
- **Scaled engines are validated:** a 445 cc single and an oversquare 80 × 40 mm single stay in the IMEP, efficiency and volumetric-efficiency ranges of real engines (scenarios 020–021). The oversquare one needs more spark advance, as real ones do.
- **The decisions are recorded in `docs/adr/0004`,** with the limits: no intake or exhaust wave dynamics (so long cams don't pay yet), no knock, at most two cylinders, and shaking forces not yet shown.
- **Deferred again, to Sprint 4:**
  - Phase 1's screenshot baselines, lamp controls and measuring tape;
  - Phase 2's snap-to-grid, rotate gizmo, duplicate and part search.

### Sprint 4 status (2026-12-14): done, re-scoped to "design any part"

The plan was rubber mounts, three- and four-cylinder layouts, intake and exhaust pipes, and the editor work deferred twice. Partway through, the direction changed. The game should work like Fusion 360:

- build any part;
- put parts together;
- run them on physics real enough to develop theoretical engines that could outperform today's.

The editor work was finished first. Then the sprint went into Phase 13 (pulled forward from Stage F) and Phase 3's joints, opened to any part.

- **Editor tools (Phases 1–2), done at last:**
  - a tape measure, snapping to the grid and to 15°, a turn ring, and turn-and-tip keys;
  - duplicating stock, searching the cabinet, and lamp controls;
  - screenshot baselines of the bench, the engine and a V-twin, checked in CI.
- **The Part Studio (Phase 13, first slice):**
  - a parametric timeline of extrudes (with twist), revolves, patterns and mirrors that join, cut or intersect;
  - sketches of rectangles, circles, polygons, slots and outlines on planes, offsets or part faces;
  - solids built by manifold-3d, so every part is a closed mesh;
  - templates: a piston, a flywheel, a finned barrel, a bracket and a twisted rotor;
  - designs saved under **My parts**.
- **Bodies from any mesh (kernel):**
  - mass, centre of mass and inertia tensor by the divergence theorem;
  - principal axes by Jacobi;
  - convex-hull collision.

  Scenario 022, an L-shaped mesh bracket on a hinge, matches its predicted period to 0.000 %.
- **Joints between any parts (Phase 3, opened up):**
  - pick a face or round surface on each part, Fusion-style;
  - preview the mate, with flip, offset and angle;
  - make it rigid, revolute or slider, with motors in rpm or mm/s up to a set torque or force;
  - ground parts, with live readouts per joint.

  Joined parts stop colliding with each other. Joints are saved with the bench.
- **The decisions are recorded in `docs/adr/0005`,** with the limits:
  - concave parts collide as their convex hull;
  - designed parts don't burn fuel yet;
  - no fillets, sketch constraints, or import and export.
- **Deferred again, to after Sprint 6:**
  - rubber mounts and balance weights;
  - three- and four-cylinder kit layouts (the player's own parts may get there first);
  - intake and exhaust pipes (Phase 8).

### Sprint 5 status (2026-12-14): done; roles, cams and convex decomposition deferred

**The exit criteria are met.**

- The Part Studio's template single (block, crankshaft, rod, piston) is drawn entirely as Part Studio parts and joined with the player's own joints. Its cylinder is measured from the solids at 8.52 : 1. It starts on its starter and runs to its rev limit.
- On the dyno its full-throttle BMEP is 9–10.4 bar, inside the band naturally aspirated petrol engines reach (8.5–10.5 bar).
- Lowering the head 1.5 mm in the Part Studio and updating the bench takes it to 10.5 : 1. Torque rises about 5 % and brake efficiency rises about 1.5 points, a little under the ideal Otto cycle's gain, as heat loss predicts.
- The browser smoke test checks all of this on every push.

What was built, against the plan above:

1. **Chamber recognition: done, split between kernel and app.**
   - The kernel finds the crank train from the player's joints: slider, wrist pin, crank pin, main bearing.
   - The app measures the bore, the head and the chamber's volume from the solids, subtracting every part from the bore with manifold.
   - Scenario 023: the bench single's parts on a player's own joints match the kit engine to 0.7 %.
   - The chamber's volume follows the piston exactly.
2. **Physical roles: deferred.** Ports and plugs are set in the cylinder panel, not read from faces.
3. **Valve timing: the fallback only.** Events in crank degrees, edited in BTDC/ABDC/BBDC/ATDC. Gears and Part Studio cams are deferred.
4. **The dyno: done.**
   - It goes on any revolute joint and gives torque, power, BMEP, brake efficiency and BSFC, against the reference band and efficiency marks.
   - Scenario 024: brake power + friction = gas work to 0.54 %.
   - Scenario 025: indicated efficiency gains ×1.174 from 6 to 10 : 1, against ×1.200 for the ideal Otto cycle.
5. **Joint friction, damping and slider stops in the UI: done.** A cylinder gives its train realistic bearing and ring friction.
6. **Convex decomposition: deferred.** Joined parts, and a cylinder's housing and piston, don't collide with each other, which is enough for a single.

Also built:

- **"Update the bench."** Edit a design and every copy on the bench is rebuilt where it lies, rejoined at the kernel's own anchors, and its cylinder measured again.
- **A better velocity phase in the solver.** The dyno exposed it.
  - Motor and friction impulses used to act on the two bodies on a joint alone. The next position solve then shared that velocity with the rest of the mechanism, which amounted to an inelastic collision every substep. Brake power read 3–9 % low.
  - They are now solved with a velocity projection of every joint (RATTLE) and booked exactly, J·(u0 + u1)/2.
  - Every scenario still passes, several more closely, for about 5 % more time per step.
- **Robustness.** The kernel reports its panic message instead of trapping silently. A non-finite gas state is refilled with fresh air. Joints with non-finite points are refused.
- **The decisions are in `docs/adr/0006`.**

**Sprint 6 (next): honest limits, and engines nobody has built.** Sprint 5 made the player's own engine run and measured it. Sprint 6 makes sure an invention can't win by exploiting what the model leaves out, and widens what can be built.

1. **Knock (Phase 7).**
   - An autoignition integral (Livengood–Wu, with a Douaud–Eyzat correlation for octane) on the end gas.
   - Knock intensity, and a knock-limited spark advance found by the dyno.
   - Without it, compression is free, and "more compression" would beat every real engine.
   - Validation: the knock-limited compression ratio of a 2-valve single on 95 RON against published data.
2. **Gears and cams from the player's own parts (Phase 4).**
   - A gear coupling between two revolute joints, with a ratio.
   - A cam drawn in the Part Studio, with its follower's lift found from the lobe's profile, so valve events follow from the shape.
3. **Physical roles (Phase 13).** Mark faces as an intake or exhaust port (sized by the valve), a plug boss, or a bearing, so the cylinder reads them instead of asking.
4. **Several cylinders on one crank of the player's own,** with the dyno taking all of them. Validation: a player-built twin fires at the intervals its crank dictates (as scenarios 014–017 do for the kit).
5. **Convex decomposition** of concave parts, so a crank can swing inside a crankcase without being joined to it.
6. **A second physics world for the dyno,** so a sweep doesn't freeze the bench.

Exit criteria for Sprint 6: an engine with a cam and gear train of the player's own design runs and is measured; raising its compression past the knock limit stops paying; a twin built from the player's own parts fires on schedule.

---

# APPENDICES

## Appendix A — The complete parts catalog

Every part is **parametric** (its dimensions are editable), has a **material**, and has **connectors**. Bracketed numbers show the phase in which each group arrives.

### A.1 Structure and mounting [1–5]
- Workbench fixtures: threaded-insert grid, T-slot rails, bench vise, C-clamps, engine stand, V-blocks, anvil
- Engine blocks and crankcases (single, inline, V, flat, W, radial, opposed); split and tunnel crankcases
- Cylinder barrels (finned air-cooled, wet liner, dry liner, plated bores), cylinder heads
- Head gaskets (multi-layer steel, copper, composite), base gaskets, spacers, deck plates
- Engine mounts (rubber, hydraulic, solid), brackets, gussets, standoffs
- Structural stock: aluminum extrusion profiles, plates, sheets, tubes, angles, channels, beams

### A.2 Fasteners and joining [2]
- Bolts (hex, flange, socket cap, button, countersunk), studs, set screws
- Nuts (hex, nyloc, flange, castle + cotter pin, jam), washers (flat, split lock, Belleville, wave)
- Threaded inserts, helicoils, dowel pins, roll pins, taper pins
- Circlips and snap rings, keys (Woodruff, parallel, tapered), splines
- Rivets, safety wire, thread-locker (a property of a threaded joint), welds and adhesives (joint types)

### A.3 Rotating elements [3–5]
- Shafts (plain, stepped, keyed, splined, hollow, threaded ends)
- Crankshafts (generator), camshafts (generator), eccentric shafts, quill shafts
- Flywheels (solid, spoked, lightweight), harmonic balancers (rubber, viscous), pendulum absorbers
- Balance shafts, hubs, collars
- Couplings (rigid, jaw, Oldham, bellows, disc, fluid), universal joints, constant-velocity joints

### A.4 Bearings, bushings and seals [4]
- Journal bearing shells (bi-metal, tri-metal, Babbitt), thrust washers, flanged bearings
- Bushings (bronze, oil-impregnated sintered, PTFE-lined, polymer)
- Ball bearings (deep groove, angular contact, four-point, thrust), roller bearings (cylindrical, tapered, needle, spherical)
- Linear bearings, rod ends, spherical plain bearings, cam followers
- Air bearings and magnetic bearings (stretch)
- Lip seals, O-rings, quad rings, mechanical face seals, labyrinth seals, felt seals

### A.5 Gears and power transmission [4]
- Spur, helical, herringbone, internal ring, rack, straight and spiral bevel, hypoid, crown, worm and wheel
- Planetary sets, cycloidal drives, harmonic (strain-wave) drives, non-circular gears
- Geneva mechanism, ratchet and pawl, escapements (anchor, lever)
- Sprockets, roller chains, silent chains, chain guides and tensioners
- Toothed belts, V-belts, flat belts, poly-V belts, pulleys, idlers, tensioners (fixed, spring, hydraulic)
- Clutches (single-plate, multi-plate wet/dry, centrifugal, dog, sprag, electromagnetic)
- Brakes (drum, disc, band)
- Differentials (open, limited-slip, locking), CVTs (variable pulley, toroidal), fluid couplings, torque converters, freewheels

### A.6 Linkages, cams, springs and dampers [4]
- Links, bars, cranks, rockers, sliders, pins, bell cranks, levers, toggles
- Eccentrics and straps, Scotch yokes, Watt linkages, Peaucellier linkages
- Cams: plate, barrel, face, globoidal, conjugate, desmodromic, with a profile editor
- Followers: flat, roller, mushroom, knife-edge
- Springs: compression, extension, torsion, leaf, Belleville, wave, spiral mainspring, gas springs, air springs
- Dampers: viscous, friction, hydraulic, tuned mass

### A.7 Reciprocating engine core [5]
- Pistons (flat, dome, dish, valve reliefs, slipper, full skirt, crosshead), piston pins (floating or pressed), pin clips
- Piston rings (top compression, second, three-piece oil control, Dykes)
- Connecting rods (I-beam, H-beam, fork-and-blade, master and articulating), rod bolts
- Crankshafts (one-piece or built-up, any throw arrangement)
- Valves (poppet intake/exhaust, sodium-filled, titanium), seats, guides, seals
- Valve springs (single, dual, beehive), retainers, keepers, spring seats
- Rocker arms, finger followers, tappets (flat, roller, hydraulic, solid), shims, pushrods
- Timing gears, chains and belts; cam phasers; variable-lift mechanisms
- Sleeve valves, rotary valves, reed valves, disc valves, decompression valves
- Spark plugs (thread, reach, heat range, gap), glow plugs
- Crankcase breathers, PCV valves, oil pans, valve covers, timing covers

### A.8 Rotary and turbomachinery [14]
- Wankel housings (epitrochoid generator), rotors, apex/side/corner seals, phasing gears
- Vane rotors and housings, gerotors, Roots lobes, screw rotors
- Centrifugal impellers, axial compressor blades and disks, stators, inlet guide vanes, diffusers
- Turbine wheels and blades, nozzle guide vanes, casings, scrolls/volutes
- Combustor liners, fuel nozzles, igniters, flame holders
- Exhaust nozzles (convergent, convergent-divergent), afterburner parts
- Tesla turbine disk stacks, steam turbine nozzles and stages
- Propellers and fans (blade-element models)

### A.9 Air handling [7–8, 15]
- Air filters, velocity stacks, airboxes, ducts, plenums, intake runners (fixed and variable)
- Throttle bodies (butterfly), slide throttles, individual throttle bodies
- Carburetors (float, needle-and-slide, variable venturi) and their jets, needles, floats, chokes
- Intake and exhaust manifolds, headers, collectors, pipes, bends, flex sections, flanges, V-band clamps
- Mufflers, resonators, catalytic converters, expansion chambers, silencers
- Turbochargers, superchargers (Roots, twin-screw, centrifugal, vane), wastegates, blow-off valves, intercoolers

### A.10 Liquid handling [9–11]
- Fuel: tanks, caps, petcocks, lines, hoses, fittings, filters, pumps (diaphragm, electric), pressure regulators, injectors, fuel rails, injection pumps (inline, rotary), common rail
- Oil: pumps (gear, gerotor), pickups, filters, coolers, relief valves, galleries, jets, dry-sump tanks
- Cooling: water pumps, radiators, thermostats, pressure caps, expansion tanks, hoses, fans, shrouds, heater cores
- Hydraulics: pumps, motors, cylinders, spool valves, check valves, accumulators, reservoirs

### A.11 Steam, heat and thermal parts [14]
- Boilers (fire-tube, water-tube, flash, pot boilers), fireboxes, grates, burners (gas, alcohol, oil), chimneys
- Safety valves, pressure gauges, sight glasses, blow-down valves, injectors, feed pumps
- Condensers, heat exchangers, regenerators, heater heads, displacers, insulation
- Heat sinks, cooling fins, thermoelectric (Peltier/Seebeck) modules
- Heat sources for the bench: hot plate, coffee mug, candle, blowtorch

### A.12 Electrical [10]
- Batteries, bench power supply, wires and cables, connectors, terminals, fuses
- Switches (toggle, key, push, kill switch), relays, resistors, capacitors, inductors, diodes, transistors, transformers
- Ignition coils, points and condensers, magnetos, CDI units, distributors, plug leads
- Starter motors, dynamos, alternators, voltage regulators
- Motor controllers, ESCs, inverters, variable-frequency drives
- Sensors: crank/cam position, MAP, MAF, throttle position, O₂ (narrow/wide), knock, temperatures, pressures, speed
- ECU, gauges, light bulbs and resistive loads

### A.13 Electromagnetic components [14]
- Permanent magnets (NdFeB grades, SmCo, ferrite, AlNiCo) in blocks, arcs, rings
- Electrical steel lamination stacks (parametric slots and poles), cobalt-iron
- Windings and coils (turns, wire gauge, configuration), commutators, brushes, slip rings
- Hall sensors, encoders, resolvers

### A.14 Controls [10]
- Throttle cables, levers, knobs, Bowden cables, linkages
- Governors (flyball, centrifugal, electronic), servos, solenoids, chokes

### A.15 Raw stock (for the machine shop) [13]
- Round bar, hex bar, tube, plate, sheet, billet, casting and forging blanks

### A.16 Consumables [9–11]
- Fuels, oils, greases, coolants, sealants, thread-lockers, assembly lube, gasket sheet

## Appendix B — Materials database

### Properties stored per material (all temperature-dependent where relevant)
Density · Young's modulus · Poisson's ratio · yield strength · ultimate strength · elongation · endurance limit and S-N curve · fracture toughness · hardness · thermal conductivity · specific heat · thermal expansion · melting/solidus temperature · maximum service temperature · creep data · electrical resistivity · magnetic B-H curve (where relevant) · friction coefficients per material pair · wear coefficient · cost · machinability · castability · weldability · visual material preset

### Material list
| Family | Materials |
|---|---|
| Carbon and alloy steels | 1018, 1045, 4130, 4140, 4340, 300M, maraging steel, 52100 bearing steel, 8620 (case-hardened gears) |
| Tool and spring steels | H13, music wire, chrome-silicon and chrome-vanadium spring steels |
| Stainless and valve steels | 304, 316, 17-4PH, 440C, 21-4N valve steel |
| Cast irons | Gray iron, ductile (nodular) iron, compacted graphite iron |
| Aluminum alloys | 6061-T6, 7075-T6, 2024-T3, 2618 (forged pistons), 4032 (pistons), A356 and 319 (castings) |
| Magnesium | AZ91 |
| Titanium | Ti-6Al-4V, commercially pure titanium |
| Nickel superalloys | Inconel 718 and 625, Nimonic 80A (valves), Waspaloy, single-crystal superalloys (turbine blades) |
| Copper alloys | Pure copper, brass, phosphor bronze, aluminum bronze, beryllium copper |
| Bearing alloys | Babbitt (tin- and lead-based), tri-metal bearing layers |
| Other metals | Tungsten, zinc die-cast alloys, lead (counterweights) |
| Ceramics | Silicon nitride, alumina, zirconia, silicon carbide |
| Glass | Borosilicate (transparent cylinders for viewing combustion, as research engines use) |
| Composites | Carbon fiber, glass fiber |
| Polymers | PTFE, PEEK, nylon 6/6, acetal (POM), UHMWPE, phenolic |
| Elastomers | Nitrile, fluoroelastomer, silicone, EPDM, natural rubber |
| Wood | Maple, oak, beech, ash, hickory, plywood |
| Others | Graphite, cork, gasket fiber |
| Magnet materials | NdFeB grades, SmCo, ferrite, AlNiCo |
| Electrical materials | Silicon electrical steels, cobalt-iron, magnet wire with insulation classes |
| Surface treatments (as surface properties) | Nickel-silicon carbide bore plating, hard chrome, DLC, moly coatings, thermal barrier ceramic, anodizing, nitriding, case hardening, shot peening (improves fatigue life) |

## Appendix C — Fuels, oxidizers and working fluids

| Group | Members | Key properties tracked |
|---|---|---|
| Gasolines | Regular, premium, race fuels by octane; ethanol blends | Heating value, stoich AFR, octane (RON/MON), volatility, flame speed |
| Alcohols | Ethanol, E85, methanol | Large latent heat (charge cooling), high octane |
| Nitro fuels | Nitromethane and blends | Oxygen-carrying, very low stoich AFR |
| Diesel-type | Diesel by cetane, biodiesel, kerosene/jet fuel | Cetane number, viscosity, spray properties |
| Aviation | Aviation gasoline grades | Octane, lead content (historical) |
| Gaseous | Hydrogen, methane/natural gas, propane, butane, acetylene | Wide flammability, flame speeds |
| Emerging | Ammonia, dimethyl ether | Slow flames (ammonia), high cetane (DME) |
| Solid | Coal, wood, charcoal (boiler fireboxes) | Heating value, burn rate, ash |
| Burner fuels | Methylated spirit/alcohol (model steam), paraffin | Heating value |
| Oxidizers | Air (with humidity), oxygen, nitrous oxide | Oxygen fraction, cooling effect |
| Rocket propellants (stretch) | Kerosene/LOX, hydrogen/LOX, methane/LOX, hydrogen peroxide, solid propellants | Combustion temperature, molecular weight, exhaust velocity |
| Working gases | Air, helium, hydrogen, nitrogen, CO₂ | Heat capacity, conductivity, viscosity |
| Water/steam | IAPWS-IF97 | Full liquid/vapor/supercritical properties |
| Organic Rankine fluids (stretch) | Pentane, common refrigerants | Real-fluid properties |
| Lubricants | Mineral and synthetic oils by grade, castor oil, greases | Viscosity vs temperature, shear thinning, flash point |
| Coolants | Water, ethylene glycol mixes, propylene glycol, waterless coolants | Boiling point vs pressure, heat capacity |

## Appendix D — Engine families and how each emerges

| Family | Key parts | Physics it relies on (all generic) | Validation reference | Phase |
|---|---|---|---|---|
| Clockwork motor | Mainspring, gears, escapement | Springs, gear mesh, contact | Spring energy vs run time | 4 |
| 4-stroke spark ignition | Crank, rods, pistons, valves, cams, carb/EFI, plugs | Chambers, 1D pipes, flame model | Published dyno data | 7–9 |
| 4-stroke diesel | Same + injection pump, injectors, glow plugs | Spray and ignition-delay models | Published data | 9 |
| 2-stroke | Ported cylinder, reed/disc valves, expansion chamber | Crankcase chamber, scavenging, 1D pipes | Published data | 14.1 |
| Wankel / custom rotary | Housing, rotor, apex seals, eccentric shaft | Chamber split/merge, leak paths | Published data | 14.2 |
| Radial / rotary-radial | Master and articulating rods, cam ring | Multibody, gyroscopics | Historical data | 14.3 |
| Opposed-piston, free-piston, axial, Scotch-yoke | Linkages, linear generators | Multibody, chambers, controllers | Published research | 14.4 |
| Steam (piston and turbine) | Boiler, valve gear, cylinders, turbine stages | IAPWS-IF97, chambers, velocity triangles | Model-engineering and textbook data | 14.5 |
| Stirling / hot-air / thermoacoustic | Displacer, regenerator, heater, cooler | Chambers, heat exchangers, 1D acoustics | Schmidt analysis, published data | 14.6 |
| Gas turbine / jet | Compressor, combustor, turbine, nozzle | Mean-line turbomachinery, combustion, nozzles | Small turbojet data | 14.7 |
| Pulse jet / ramjet | Tube, valves (or none), fuel injection | 1D acoustics + combustion | Published data | 14.8 |
| Electric machines | Magnets, laminations, windings, controllers | Circuits, magnetics, dq models | Motor datasheets | 14.9 |
| Pneumatic / hydraulic motors | Vanes, gears, pistons, valves | Chambers with liquids/gases | Datasheets | 14.10 |
| Hybrid | Engine + motor/generator + battery | All of the above | — | 14.11 |
| **Your invention** | Anything from the cabinet or your CAD | **All of the above, nothing special-cased** | Energy ledger + consistency | 13 |

## Appendix E — Instruments and tools

| Tool / instrument | What it does | Phase |
|---|---|---|
| Hand | Grab, push, spin parts with human-limited force | 3 |
| Calipers / measure | Distances, angles, radii, clearances | 2 |
| Torque wrench | Tightens bolts to a torque → preload | 2 |
| Feeler gauges | Measure and set valve lash, ring gaps, plug gaps | 5 |
| Test motor | Drives any shaft at set speed or torque | 3 |
| Tachometer | rpm (contact or optical) | 7 |
| Compression tester | Cranking cylinder pressure | 6 |
| Leak-down tester | Where pressurized air escapes | 6 |
| Vacuum gauge | Manifold vacuum (classic engine health check) | 8 |
| Virtual flowbench | Measures port and valve flow vs lift | 8 |
| Exhaust gas analyzer | O₂, CO, CO₂, HC, NOx, lambda | 9 |
| Timing light | Strobe that freezes timing marks | 10 |
| Multimeter | Voltage, current, resistance | 10 |
| Oscilloscope | Ignition primary/secondary patterns, sensor signals | 10 |
| ECU scan tool | Live data, maps, error codes | 10 |
| Thermocouples / IR thermometer | Temperatures anywhere | 11 |
| Oil pressure gauge | Oil system health | 11 |
| Strain gauges | Measured strain/stress on parts | 12 |
| Accelerometers | Vibration anywhere | 12 |
| Engine dyno | Torque, power, BSFC, BMEP sweeps | 16 |
| Pressure transducers | In-cylinder, intake, exhaust pressure traces | 16 |
| Mechanic's stethoscope | Listen at one point on the engine | 16 |
| Smoke machine | Finds leaks | 16 |
| Borescope | Camera inside cylinders and ports | 16 |
| High-speed camera | Slow-motion capture of any area | 16 |
| Microphone | Records sound, shows the spectrogram | 17 |
| Machine shop tools | Lathe, mill, drill press, grinder, hone, welder | 13 |

## Appendix F — Physics models reference

Core equations the kernel implements. All in SI units unless noted.

### Mechanics
- Newton–Euler for each body: **m·a = F**; **I·ω̇ + ω × (I·ω) = τ**
- Constrained dynamics (Lagrange multipliers): **[M  Jᵀ; J  0]·[a; −λ] = [f; −J̇·v]**
- Slider-crank piston position: **x = r·cos θ + √(l² − r²·sin² θ)**
- Gyroscopic precession: **Ω = m·g·r / (I·ω)**
- Capstan (belt slip): **T_tight / T_slack = e^(μ·θ)**
- Bolt preload from torque: **T = K·F·d** (K ≈ 0.2 dry steel)

### Thermodynamics and gas flow
- First law for a chamber: **dU/dt = −p·dV/dt + Σ ṁᵢ·hᵢ − Q̇_wall** (chemical energy release appears through composition change)
- Ideal gas: **p·V = m·R·T**
- Generalized gas force on the mechanism: **Q_q = −Σ (p_c − p_neighbor)·∂V_c/∂q**
- Compressible orifice flow: **ṁ = C_d·A·p₀/√(R·T₀)·Ψ(p/p₀, γ)**, choked when **p/p₀ ≤ (2/(γ+1))^(γ/(γ−1))**
- 1D pipe flow (conservation form): **∂(A·U)/∂t + ∂(A·F(U))/∂x = S** (area change, friction, heat)
- Ideal Otto cycle efficiency: **η = 1 − 1/r^(γ−1)**
- Helmholtz resonator: **f = (c/2π)·√(A / (V·L_eff))**

### Heat transfer
- Woschni in-cylinder coefficient: **h = 3.26·B^−0.2·p^0.8·T^−0.55·w^0.8** (B in m, p in kPa, T in K, w in m/s)
- Radiation: **q = ε·σ·T⁴**
- Heat exchangers: ε-NTU method

### Combustion
- Wiebe burn fraction (temporary model): **x_b = 1 − exp(−a·((θ − θ₀)/Δθ)^(m+1))**
- Flame burn rate: **ṁ_b = ρ_u·A_f·S_T**
- Laminar flame speed: **S_L = S_L0·(T_u/T₀)^α·(p/p₀)^β·(1 − 2.06·x_dil^0.77)**
- Knock (Livengood–Wu): knock when **∫ dt/τ(p, T) = 1**
- Douaud–Eyzat ignition delay: **τ = 17.68·(ON/100)^3.402·p^−1.7·exp(3800/T)** (τ in ms, p in atm, T in K)
- Knock frequency (first circumferential mode): **f ≈ 1.841·c / (π·B)**
- NO formation: extended Zeldovich mechanism
- Product composition: chemical equilibrium by Gibbs energy minimization

### Lubrication and tribology
- Petroff journal friction torque: **T = 4π²·r³·l·μ·N / c** (N in rev/s)
- Sommerfeld number: **S = (r/c)²·μ·N / P**
- Archard wear: **V = K·F·s / H**

### Structures and fatigue
- Lewis gear tooth bending: **σ = F_t / (b·m·Y)**
- Thin rotating ring hoop stress: **σ = ρ·ω²·r²**
- Euler buckling: **F_cr = π²·E·I / (K·L)²**
- Basquin S-N curve: **σ_a = σ_f′·(2N)^b**
- Goodman criterion: **σ_a/S_e + σ_m/S_ut = 1/n**
- Miner's rule: **D = Σ nᵢ/Nᵢ** (failure at D = 1)

### Electrical
- DC motor: **V = R·i + L·di/dt + k_e·ω**, **τ = k_t·i**
- Iron losses (Steinmetz): **P = k·f^α·B^β**

### Turbomachinery and nozzles
- Euler turbomachine work: **w = U₂·c_θ2 − U₁·c_θ1**
- Thrust: **F = ṁ·v_e + (p_e − p_a)·A_e**

### Key references
- J. B. Heywood, *Internal Combustion Engine Fundamentals*, 2nd ed.
- G. P. Blair, *Design and Simulation of Four-Stroke Engines* and *Design and Simulation of Two-Stroke Engines*
- C. R. Ferguson & A. T. Kirkpatrick, *Internal Combustion Engines: Applied Thermosciences*
- W. W. Pulkrabek, *Engineering Fundamentals of the Internal Combustion Engine*
- D. E. Winterbone & R. J. Pearson, *Theory of Engine Manifold Design*
- S. R. Turns, *An Introduction to Combustion*
- R. G. Budynas & J. K. Nisbett, *Shigley's Mechanical Engineering Design*
- R. L. Norton, *Design of Machinery* (cams and linkages)
- R. Featherstone, *Rigid Body Dynamics Algorithms*
- D. Baraff, "Linear-Time Dynamics using Lagrange Multipliers," SIGGRAPH 1996
- B. Mirtich, "Fast and Accurate Computation of Polyhedral Mass Properties," 1996
- C. Ericson, *Real-Time Collision Detection*
- E. F. Toro, *Riemann Solvers and Numerical Methods for Fluid Dynamics*
- F. P. Incropera et al., *Fundamentals of Heat and Mass Transfer*
- B. J. Hamrock et al., *Fundamentals of Machine Elements* / fluid film lubrication texts
- H. I. H. Saravanamuttoo et al., *Gas Turbine Theory*
- S. L. Dixon & C. A. Hall, *Fluid Mechanics and Thermodynamics of Turbomachinery*
- I. Urieli & D. M. Berchowitz, *Stirling Cycle Engine Analysis*
- P. C. Krause et al., *Analysis of Electric Machinery and Drive Systems*
- D. Hanselman, *Brushless Permanent Magnet Motor Design*
- G. P. Sutton & O. Biblarz, *Rocket Propulsion Elements* (stretch)
- IAPWS, *Revised Release on the IAPWS Industrial Formulation 1997 for the Thermodynamic Properties of Water and Steam*
- B. J. McBride, S. Gordon et al., NASA thermodynamic polynomial data and NASA RP-1311 (chemical equilibrium)

## Appendix G — Glossary

| Term | Meaning |
|---|---|
| **AFR** | Air-fuel ratio by mass |
| **λ (lambda)** | Actual AFR ÷ stoichiometric AFR (1.0 = chemically correct) |
| **TDC / BDC** | Top / bottom dead center of piston travel |
| **Bore / stroke** | Cylinder diameter / piston travel |
| **CR** | Compression ratio: largest ÷ smallest chamber volume |
| **IMEP / BMEP / FMEP** | Indicated / brake / friction mean effective pressure: work per cycle ÷ displacement |
| **BSFC** | Brake specific fuel consumption: fuel mass per unit of work |
| **VE** | Volumetric efficiency: air actually trapped ÷ displacement at ambient density |
| **MBT** | Minimum spark advance for best torque |
| **LSA** | Lobe separation angle between intake and exhaust cam lobes |
| **OHV / SOHC / DOHC** | Overhead valve (pushrod) / single / double overhead cam |
| **EGT** | Exhaust gas temperature |
| **ECU** | Engine control unit |
| **MAP / MAF / TPS** | Manifold pressure / mass airflow / throttle position sensors |
| **C_d** | Discharge coefficient: real flow ÷ ideal flow through an opening |
| **CFL** | Courant–Friedrichs–Lewy condition: the time-step limit for wave simulations |
| **DOF** | Degree of freedom |
| **SDF** | Signed distance field: distance to the nearest surface, negative inside |
| **CSG** | Constructive solid geometry (booleans of solids) |
| **B-rep** | Boundary representation: exact CAD geometry |
| **FEA / FEM** | Finite element analysis / method |
| **ε-NTU** | Effectiveness–number of transfer units method for heat exchangers |
| **Stribeck curve** | Friction vs speed·viscosity/load, covering boundary, mixed and hydrodynamic lubrication |
| **Valve float** | Valve follower leaving the cam at high rpm because the spring can't control the valve's inertia |
| **Knock** | Autoignition of the unburned end-gas before the flame reaches it; causes a pressure ring and damage |
| **Scavenging** | Pushing exhaust gas out of the cylinder with fresh charge |
| **Reversion** | Backflow of exhaust or charge in the wrong direction |
| **Surge** | Unstable compressor flow reversal when pressure ratio is too high for the flow |
| **WASM** | WebAssembly: near-native-speed code in the browser |
| **CRDT** | Conflict-free replicated data type: lets several users edit one document at once |

---

*End of roadmap v1.0. The next step is Sprint 1 (section 42): the project skeleton and the workbench.*
