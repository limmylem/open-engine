# ADR 0004: Engines from a design, twins, and a governor

- **Status:** Accepted (Sprint 3)
- **Date:** 2026-12-13

## Context

Sprint 2 built one engine: the 196 cc bench single, with every dimension fixed. Sprint 3's goal was to let the player draw the engine instead:

- size it: bore, stroke, rod length, compression ratio, cam timing and flywheel;
- choose a layout: a single, or a twin (inline at 360° or 180°, a V-twin of any angle from 40° to 120°, or a flat twin);
- run it on a governor, as stationary and lawnmower engines do.

The physics had to stay the same physics. A twin must fire when its crank says it does, because two gas models push on one crankshaft, not because a script says so.

## Decision

### A design, and everything sized from it (`mech::design`)

- **`Design`** holds the layout, bore, stroke, rod, compression ratio, the four valve events, and the flywheel's diameter.
  - `Design::check` refuses what can't be built, with a reason the app shows: bore 40–110 mm, stroke 30–100 mm, rod 2.8–6 crank throws, compression 5–14 : 1, valve events −20° to 90°, flywheel 100–260 mm, V angle 40–120°.
- **One cylinder's spec scales from the bench single** by the bore ratio k = B / 68 mm:
  - journals, pins, piston height and valve lift scale with k;
  - the valves stay at 0.40 B (intake) and 0.35 B (exhaust);
  - the chamber volume is solved from the compression ratio;
  - the throttle bore scales with the square root of the swept volume, so the carburettor breathes the same air per unit displacement.
- **The rev limiter** keeps the bench single's mean piston speed: 4,200 rpm × 54 mm / stroke, within 3,000–7,500 rpm.
- **The engine stands on its own feet.** The crankcase reaches down to the lowest bolted-on part (a big flywheel, or a boxer's exhausts hanging under its cylinders), and a new design moves the stand's crank axis up or down so the feet sit on the bench. Nothing passes through the bench top.
- The stock design reproduces Sprint 2's engine exactly. Every Sprint 2 test and validation result is unchanged.

### Twins: one crankshaft, one gas model per cylinder

- **Part codes.** A part's code is its kind plus 12 × its cylinder. A single's parts keep their Sprint 2 codes (0–11), so Sprint 2 saves still load.
  - Rod, cylinder, piston, head, plug, carburettor and exhaust belong to a cylinder. The crankcase, crankshaft, flywheel, tank and starter are shared.
- **A cylinder frame** (`CylFrame`) places each cylinder:
  - its bore axis, as a turn about the crank axis;
  - its offset along the crank;
  - the angle of its crank pin;
  - which side its carburettor is on;
  - the crank angle at which it fires.
- **Crankshafts.**
  - Inline twins get a two-throw crank (`PartShape::Crank2`), with the second pin at 0° or 180°.
  - A flat twin gets two opposed throws, set as close together as the webs allow.
  - A V-twin's rods sit side by side on one pin of twice the width, so its cylinders are offset by a rod's width.
- **Each cylinder is its own `Engine`,** with its own gas, coupled to the same crank hinge.
  - `Engine` now takes any bore axis, so a cylinder can lean at any angle.
  - Its cycle phase is the crank angle plus a fixed offset. That offset puts its firing TDC where the frame says it fires.
- **Which TDC fires.** Each cylinder fires at one of its two top dead centres. The second cylinder's is chosen to space the firings as evenly as the crank allows. The firing intervals then follow from the crank alone:
  - inline 360° and flat twins: 360° / 360°;
  - inline 180°: 180° / 540°;
  - a V-twin of angle θ: (360 − θ)° / (360 + θ)°.
- **Fuel** comes from one tank. The cylinders with a carburettor fitted share it, rebalanced after every batch of steps, so neither runs dry first.
- **Starter torque** scales with the number of cylinders and with k², since compression torque grows with bore area.

### The governor (`thermo::cylinder`)

The governor is a proportional flyweight governor on the throttle plate:

- **Flyweights** sense the crank's speed through a 30 ms lag. That lag also averages out a single's speed ripple within a cycle.
- **The plate** opens in proportion to how far the sensed speed is below the set speed. It is fully open 8 % below the set speed (the droop) and at its idle stop (3 %) at the set speed.
- **A dashpot** adds 0.1 s of lead on the rate of change of speed.
  - Without it the loop hunted by ±200 rpm at light load: the plate swung from stop to half open every half second.
  - With it, the speed is steady to ±3 rpm under load, and ±45 rpm unloaded, where one stroke in four is a big share of the torque.
- **The linkage** moves the plate with a 40 ms lag.
- **With the governor on, the throttle lever sets the speed:** from 40 % to 6/7 of the rev limit (1,440–3,600 rpm on the bench single).

### The WebAssembly boundary

These calls are new or changed:

- **`fo_asm_design(layout, V angle, bore, stroke, rod, CR, ivo, ivc, evo, evc, flywheel)`** validates a design and rebuilds the stand for it, taking any fitted parts off first.
- **`fo_asm_spawn(code, …)` and `fo_asm_mass(code)`** make a loose kit part. A two-throw crank can't be described by the three numbers `fo_add_part` takes, so kit parts are made by the kernel from their code.
- **`fo_asm_pieces(code)`** gives the primitives the renderer draws the crank, rod and piston from.
- **`fo_asm_info` and `fo_asm_state`** carry the design, the cylinder frames, and a block of readings per cylinder.
- **`fo_asm_trace(cyl)`** gives one cylinder's last p–V loop.
- **`fo_step`** rebalances the fuel after stepping.

### The app

- **The kit is drawn from the design.**
  - A cylinder's parts are drawn upright with the carburettor to −X. They are then mirrored, turned and shifted onto their cylinder, exactly as the kernel places their collision shapes.
  - The head scales with the bore. The carburettor scales with its throttle bore. The plug stays a 14 mm plug.
  - The crankcase is one casting for upright layouts, or a drum with a deck for each cylinder for V and flat twins.
- **The tray.**
  - The stock single keeps its hand-laid tray.
  - Other kits are packed in build order, in rows across the front of the bench. The rows widen when the kit wouldn't fit the bench's depth.
  - The Bench view frames what is really on the bench: it projects every part's bounds and moves the camera until they all fit. The Engine view frames the kit's fitted positions the same way, so a boxer or a big single fills it as the bench single does.
- **Kit layout and redesigns run one at a time.** A redesign started while a kit is still being laid out (Build pressed just after the page loads, or twice) waits its turn, so the bench never holds two kits or parts drawn for an old design.
- **The cutaway** cuts each casting down its own cylinder's middle; the crankcase is cut at the front cylinder.
- **Saves are version 3** and carry the design. Version 1 and 2 saves load as the stock single.

## Consequences

- **What the validation now proves** (scenarios 015–021):
  - all four twin layouts fire at the angles their cranks dictate, to within 1°;
  - the governor settles where its droop predicts, to within 15 rpm, without hunting;
  - a 445 cc big single and an oversquare 80 × 40 mm single keep their IMEP, efficiency and volumetric efficiency in the ranges real engines show.
- **The oversquare engine needs more spark advance.** At the stock 20° BTDC its peak pressure came 26° after TDC and its efficiency fell to 29.8 %. At 28° it is 32.1 %. A wider bore gives the flame further to go, which is what real engines do. The player can find this with the spark advance slider.
- **Limits, as of this sprint:**
  - **No intake or exhaust wave dynamics.** A long cam with late intake closing only loses charge here: nothing rams it in at speed. Cam timing is honest for a plenum-fed engine, but racing cams don't pay yet. That waits for 1-D gas dynamics (ROADMAP Phase 8).
  - **No knock.** High compression ratios are limited only by the 14 : 1 design cap. Knock arrives with Phase 9.
  - **At most two cylinders.** The assembly is written for N, but codes, frames and crank shapes stop at two.
  - **Shaking forces aren't shown.** An inline 360° twin shakes like a big single and a 180° twin rocks. The kernel computes those forces, but the crankcase is welded to the bench, so the player can't see or feel them yet.
