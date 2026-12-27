# AnalogCompSim

AnalogCompSim is an open-source analog computer simulator. It treats each functional block, such as an integrator or a summer, as both an equation and a real circuit, so a design can be studied as mathematics and then taken down to component level for a PCB.

> **Status:** early prototype, with no release yet. The web editor runs integrator, summer, inverter, coefficient and source blocks on the [live engine](engine/README.md), and exports PNG and GIF figures and an EasyEDA schematic with parts stocked by LCSC. Integrators have a reset circuit that sets their start values. The six [Primal Layers reflex circuits](web/src/reflex/README.md) run part by part, alone or joined into a shield with four nerves, and other Falstad files open if they use the same kinds of part. Circuits can also be drawn from nothing or edited part by part, and they export to EasyEDA too. Desktop packages are still to come.

## Try it

You need Node.js 20 or later and [Emscripten](https://emscripten.org/) for the simulation engine.

```sh
npm ci
npm run build:engine
npm run dev
```

`npm test` runs the engine and editor tests. `npm run build` followed by `npm run test:e2e` runs the browser tests.

`node tools/update-parts.mjs` refreshes the part numbers and stock in `web/src/stock.json`. EasyEDA limits how fast it can be asked, so this takes a few minutes. Exported schematics name footprints from the JLCEDA/EasyEDA Official Library (https://lceda.cn/ and https://easyeda.com).

## Reflex circuits

Choose a reflex circuit from the **New** menu, or open a text file saved by the [Falstad simulator](https://www.falstad.com/circuit/).

| Circuit | What it does |
| --- | --- |
| Reflex monostable | A button starts an 11 ms pulse from a 555 timer |
| Reflex classification | DIP switches give a nerve its class and side |
| Reflex bus | Turns an enabled nerve into one of five requests |
| Motor arbitration | Combines the requests into directions |
| PWM generator | A 555 timer sets the speed of a motor |
| H-bridge driver | Gives the left motors their enable and direction |
| Reflex shield | All of them as one board, with four nerves and both motor groups |
| Compact reflex shield | The same behaviour from 8 logic chips in place of 21 |
| Reflex shield with motor drivers | The compact shield with a driver for each of its four motors |

### Reflex shield

`web/src/shield.ts` builds the shield from the six unchanged files. Each nerve has its own one-shot, DIP switch and request gates. Labels with the same name join the sheets. Four things differ from the separate circuits:

- OR gates combine the requests of the four nerves. The article describes this stage, but no file holds it.
- The H-bridge driver is there twice, for the left and right motors.
- The PWM generator keeps its timer and leaves out its transistor and motor, because the shield drives H-bridges.
- The one-shots use 1 MΩ and 470 nF, so a reflex lasts 1.1 RC, which is 0.52 s. The 11 ms of the file is only one or two PWM pulses.

The nerves start as avoid left, avoid right, approach left and freeze. Hold a sensor in the panel to see the motors respond. The tests compare the motion with the article for sets of sensors, classes and sides, and work the exported board beside the drawing.

The first shield takes 21 logic chips and five timers. The **compact reflex shield** has the same nerves, connectors and motion with 8 logic chips:

| Chips | Job |
| --- | --- |
| 4 × 74HC138 | Each decodes the DIP switch of a nerve into one request while the one-shot is on |
| 2 × 74HC20 | Combine the requests of the four nerves |
| 1 × 74HC02 | Steering: the direction of each side |
| 1 × 74HC10 | Enable: PWM, no freeze, and something to do |

Eight diodes and a resistor combine the freeze requests. Both sides share the enable signal, as they always agree in the first shield. A direction output can differ from the first shield while the motors are off, where it has no effect.

The **reflex shield with motor drivers** adds a DRV8876 for each motor, controlled by the enable and direction signals. It takes a motor supply of 4.5 V to 28 V on its own terminal. While the enable signal is low, the motors brake.

- The SN754410 of the article is rated for 1 A for each output, and the article gives a stall current of 2.8 A for each motor. The DRV8876 is rated for 3.5 A peak.
- Each driver holds its motor to 1.5 A, which it can carry all the time at room temperature if its pad is soldered to a ground plane. Select a driver in the drawing to change its limit. The export sets it with one resistor.
- The simulated motor has the data sheet values of the [DFRobot FIT0450](https://wiki.dfrobot.com/fit0450/) at 6 V, because its stall current is also 2.8 A. Change the motor and the supply to those of your robot.
- The simulation shows the average of a current that is limited, not the chopping. It has no thermal shutdown.
- The board has no fuse and no protection against a reversed battery.

Before you build any of them:

- The length of a reflex follows the values of its resistor and capacitor, so a capacitor that is 10% off changes it by 10%. A second touch during a reflex does not extend it.
- The outputs of the first two shields are logic levels for a separate motor driver.
- The simulation does not cover gate delays or the state at power-up.

### Drawing and editing

Choose **Empty circuit** to draw your own.

| To | Do this |
| --- | --- |
| Add a part | Choose it on the left. It goes to the middle of the view |
| Move a part | Drag it, or select it and use the arrow keys. Its wires follow |
| Put a new part into a wire | Drop it along the wire |
| Draw a wire | Drag from the end of a part. The **Wire** tool (W) starts anywhere |
| Turn or delete the selected part | R, or Delete |
| Exchange a transistor and a MOSFET | Select it, then **Use a MOSFET**. The wires stay joined |

An open ring marks an end that is not joined to anything. Everything can also be done from **Search**, for example "connect q1 gate to r2 end 1". The circuit keeps running through an edit, with its capacitor voltages and motor speed.

Click an input or a switch to change it while the circuit runs. **Truth table** simulates a logic circuit with every combination of its inputs and saves the result as CSV. The tests compare every row with the behaviour described in the Primal Layers article.

The files can hold resistors, capacitors, diodes, bipolar transistors, N-channel MOSFETs, potentiometers, switches, logic inputs, AND, OR, NAND, NOR, XOR and NOT gates, 555 timers, DC motors, labels, and constant, sine or square supplies. Any other part is named in an error message.

MOSFETs start with the typical values of the AO3400A and AO3401A, which are also the parts the EasyEDA export uses. The model has no gate charge, so it does not show switching losses.

**Export to EasyEDA** keeps the layout of the drawing and replaces each part with one that LCSC stocks. Gates are packed into 74HC chips and switches into a DIP switch. A supply connector, decoupling capacitors, connectors for the inputs and outputs, and resistors that hold open inputs low are added below the drawing. A label that is on the drawing more than once joins its parts and gets no connector. A switch can be set to be a connector on the board, for a sensor on a cable. The circuit needs a single supply from 3 V to 6 V, apart from the supply of motor drivers. The tests read each exported file back and compare its truth table or timing with the simulated circuit.

## Planned features

- **Functional blocks:** integrators, summers and coefficient blocks first, each of which opens to show its op amps, resistors and capacitors.
- **Live simulation:** animated current and voltage, with input and output waveforms.
- **Reference checking:** component-level results compared with [ngspice](https://ngspice.sourceforge.io/).
- **PCB hand-off:** schematic and parts list export for EasyEDA, using a curated list of stocked components.
- **Publishing:** PNG images and GIF animations.
- **Platforms:** web first, then desktop packages for macOS, Linux and Windows.

## Example: the integrator block

An ideal inverting op amp integrator with input resistor $R$ and feedback capacitor $C$ implements

$$V_{out}(t) = V_{out}(0) - \frac{1}{RC}\int_0^t V_{in}(\tau)\,d\tau$$

With $R = 10\ \text{k}\Omega$ and $C = 100\ \text{nF}$, the gain $1/(RC)$ is $1000\ \text{s}^{-1}$. The component view will add the effects the equation omits, including part tolerance and finite op amp gain, bandwidth, offset and output range.

## Related work

AnalogCompSim supports the modelling and design of circuits for [Primal Layers](https://github.com/Reefwing-Software/PrimalLayers), a biologically inspired framework for layered intelligent systems.

## Licence

Released under the [MIT License](LICENSE).
