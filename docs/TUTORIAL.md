# Tutorial: build and start your first engine

This walks you through building a single-cylinder, four-stroke petrol engine on the workbench and getting it running. The same steps are built into the game: press **Tutorial** in the top bar and a card guides you, moving on by itself as you finish each step.

The engine is a 196 cc air-cooled single, about the size of a lawnmower or go-kart engine:

| | |
|---|---|
| Bore × stroke | 68 × 54 mm |
| Displacement | 196 cc |
| Compression ratio | 8.5 : 1 |
| Connecting rod | 84 mm between centres |
| Flywheel | Ø180 mm cast iron, about 4 kg |
| Valves | one intake, one exhaust, 5.8 mm lift, cam geared 2 : 1 to the crank |
| Ignition | spark plug, 20° before top dead centre (adjustable) |
| Fuel | petrol from a 2.7 L tank through a carburettor with throttle and choke |

Nothing about how it runs is scripted. Each part is a rigid body with its real mass and inertia. Joints hold the crank in its bearings and the piston in its bore. The gas in the cylinder is simulated through every stroke: it flows through the valves, burns, pushes on the piston and loses heat to the walls. If you leave a part off, it doesn't run, for the same reason a real engine wouldn't.

## Controls you need

| To | Do this |
|---|---|
| Orbit the camera | Drag empty space |
| Pan | Right-drag, or Shift-drag |
| Zoom | Scroll, or pinch |
| Pick up a part | Drag it. It hangs from your hand on a spring, so it keeps its weight. |
| Lift or lower a held part | Scroll while holding it |
| See where a part goes | Hold it near the engine: a green ghost appears where it will fit |
| Fit a part | Let go while the green ghost shows, or select it and press **Fit** |
| Take a part off | Select it and press **Take off** (top parts first) |
| Look at the engine | Press **E**, or the **Engine** button over the view |
| Cut the engine open | Press **C**, or **Cutaway** in the engine panel |
| Crank the starter | Hold **S**, or press and hold **Hold to start** |

On a phone, the cabinet, engine panel and part inspector open as sheets from the bottom of the screen.

## 1. Look around

The kit is laid out on the bench in front of you, and a yellow outline at the back shows where the engine will stand. Orbit the camera a little to get your bearings.

## 2. Bolt down the crankcase

Drag the crankcase onto the yellow outline. When it is close, a green ghost shows where it will go: let go and it bolts down to the bench.

Parts must go on in order, the way you would build a real engine: you can't fit the piston before there is a rod for it to sit on. The engine kit list in the cabinet shows which part is ready to fit next and, for the others, what they are waiting for.

## 3. Fit the crankshaft

The crankshaft drops into the main bearings in the crankcase and turns freely on them. Its offset crank pin, 27 mm from the axis, turns the piston's up-and-down motion into rotation and sets the 54 mm stroke.

## 4. Fit the flywheel

The flywheel goes on the back of the crankshaft. A four-stroke engine makes power on only one stroke in four; the flywheel's stored energy carries it through the other three (intake, compression and exhaust).

## 5. Fit the connecting rod

The rod goes on the crank pin. Until the cylinder and piston hold it up, it will flop over under its own weight. That is the physics, not a bug.

## 6. Bolt on the cylinder

The finned aluminium cylinder bolts to the top of the crankcase. The fins shed heat to the air.

## 7. Fit the piston

The piston slides into the bore and onto the rod's small end with its wrist pin. The crank train is now complete: crankshaft, rod and piston move as one linkage.

## 8. Turn it over by hand

Grab the rim of the flywheel, behind the crankcase, and drag round in a circle. Moving parts on the engine are dragged in the plane they turn in, so a circular drag turns the flywheel. Press **C** to cut the engine open and watch the piston rise and fall. With no cylinder head yet, nothing resists you.

## 9. Fit the cylinder head

The head seals the top of the cylinder. Now each upstroke squeezes the air to 1/8.5 of its volume, so turning the flywheel by hand gets noticeably harder over the top. The head also carries the two valves, which open and close on a cam geared 2 : 1 to the crank: the crank turns twice for each complete four-stroke cycle.

## 10. Fit the rest

Fit the spark plug, carburettor, exhaust, fuel tank and starter motor.

| Part | Without it |
|---|---|
| Spark plug | Nothing lights the mixture. |
| Carburettor | No petrol and no throttle. |
| Exhaust | You can run it as an open port, a little louder and with a little less back pressure. |
| Fuel tank | The carburettor has nothing to draw from. |
| Starter motor | You have to spin the flywheel by hand, fast. |

## 11. Start it

Open the **Engine** panel (on the right, or the Engine tab on a phone).

1. Turn the **choke** on.
2. Set the **throttle** to about 15 %.
3. Press and hold **Hold to start**, or hold **S**. The starter spins the engine at up to 400 rpm.
4. Let go once it fires and keeps running.

**Why the choke matters.** On cold metal, only about half the petrol the carburettor delivers evaporates; the rest wets the port walls and never burns. The mixture reaching the cylinder is therefore far too lean to light. The choke restricts the air so the carburettor delivers much more fuel, and the half that evaporates makes a burnable mixture. Try starting without the choke: it cranks and cranks and never catches.

## 12. Warm it up

Let it run for a few seconds and watch **Petrol evaporating** climb as the chamber walls heat up. Then turn the choke **off**: on a warm engine, nearly all the extra fuel evaporates, the mixture goes far too rich and the engine floods. Open the throttle all the way.

With no load the engine runs up to its rev limiter at 4,200 rpm, which cuts the spark to protect it.

## 13. Put it to work

Drag the **Load** slider to about 10 N·m. This is a brake on the crankshaft that soaks up the engine's power. The engine slows a little and settles where the torque it makes balances the load. The p–V loop in the panel (pressure against cylinder volume for the last cycle) gets fatter. Its area is the work done on the piston in one cycle.

Power is torque × speed: 10 N·m at about 4,200 rpm is about 4.4 kW, roughly 6 horsepower.

## Things to try

- **Close the throttle.** The manifold pressure drops well below atmospheric and the engine makes less power. That's how a petrol engine is throttled.
- **Move the spark advance** (in Tuning). Too little and the peak pressure comes late, while the piston is already running away from it. Too much and the pressure peaks before top dead centre and fights the piston on its way up. Watch where the peak lands on the p–V loop.
- **Turn the mixture screw.** Too lean and it starts to misfire; too rich and it wastes fuel and loses power.
- **Switch off the ignition.** The engine coasts down on its flywheel and stops.
- **Take off the spark plug while it runs.** Same result, the hard way.
- **Run out of fuel.** The fuel gauge on the tank drops as it runs; **Fill the tank** tops it up.
- **Switch on the governor.** The throttle lever now sets a speed, and flyweights work the throttle plate to hold it. Add load: the plate opens and the speed sags a little (the governor's droop), then holds. Take the load off and it closes again.

## Design your own engine

Open the **Design** tab (beside **Engine**). Pick a layout and size it:

- **Layout:** a single, an inline twin with its pistons rising together (360°) or opposite (180°), a V-twin from 40° to 120°, or a flat twin.
- **Bore, stroke and rod:** displacement follows, and so does the rev limit, which keeps the bench single's mean piston speed. The rod must be 2.8–6 times the crank throw.
- **Compression ratio:** higher burns the fuel more efficiently.
- **Cam timing:** when each valve opens and closes, in degrees from the dead centres.
- **Flywheel:** a bigger one carries a single more smoothly between its power strokes.

"What follows" works out what you have drawn as you type, including when each cylinder fires. Press **Build this engine**: the stand takes the old engine apart and lays out the new kit on the bench, every part sized from your numbers. Build it the same way as the single, then start it.

On a twin the Engine panel shows each cylinder's readings side by side, and draws a p–V loop for each. Watch the inline 180° twin's two cylinders fire 180° then 540° apart, as its crank dictates.

A wide, short engine needs more spark advance than the single: its flame has further to go. Try 28° on an 80 × 40 mm single and watch its peak pressure move back towards 15° after top dead centre.

## What the numbers mean

| Reading | Meaning |
|---|---|
| rpm | Crankshaft speed, revolutions per minute |
| kW at the brake | Power the load absorbs: brake torque × angular speed |
| Indicated power | Power the gas delivers to the piston, before friction |
| IMEP | Indicated mean effective pressure: work per cycle ÷ displacement. A size-independent measure of how hard the engine is working. |
| Indicated efficiency | Work on the piston ÷ heat in the fuel burned |
| Volumetric efficiency | Air trapped per cycle ÷ the air that would fill the displacement at ambient conditions |
| Manifold pressure | Pressure behind the throttle; atmospheric (about 101 kPa) at full throttle |
| Mixture (λ) | Actual air-to-fuel ratio ÷ the chemically correct ratio. 1 is stoichiometric, below 1 is rich, above 1 is lean. |
| Peak cylinder pressure | Highest pressure in the last cycle |
| Chamber wall | Temperature of the combustion chamber's inner surface |
| Petrol evaporating | Share of the fuel that reaches the cylinder as vapour |
| Exhaust gas | Temperature of the gas leaving through the exhaust valve |

## How real is it?

The thermodynamics and the mechanics are checked against textbook answers in the validation suite (`cargo run --release -p fo-validate`). For example:

- Compressing gas in the sealed cylinder follows p·V^γ = constant to within 0.002 %.
- A motored air-standard Otto cycle matches the theoretical efficiency.
- The fired engine at full throttle with 14 N·m on the brake makes an IMEP of about 10 bar at about 33 % indicated efficiency. That is in the range of real small air-cooled engines.
- Every twin fires at the angles its crank dictates, to within a degree.
- The governor settles where its droop predicts, to within 15 rpm.

[ADR 0003](adr/0003-joints-and-the-engine.md) describes the models and the shortcuts they take, and [ADR 0004](adr/0004-designs-twins-and-the-governor.md) how designs, twins and the governor work.
