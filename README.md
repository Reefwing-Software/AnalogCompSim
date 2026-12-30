[![checks](https://github.com/Reefwing-Software/AnalogCompSim/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/Reefwing-Software/AnalogCompSim/actions/workflows/checks.yml) ![status](https://img.shields.io/badge/status-prototype-orange) [![license](https://img.shields.io/badge/license-MIT-green)](LICENSE) ![last commit](https://img.shields.io/github/last-commit/Reefwing-Software/AnalogCompSim) ![open source](https://badgen.net/badge/open/source/blue?icon=github)

# AnalogCompSim

AnalogCompSim is an open-source analog computer simulator. It treats each functional block, such as an integrator or a summer, as both an equation and a real circuit, so a design can be studied as mathematics and then taken down to component level for a PCB.

> **Status:** early prototype, with no release yet. A [preview runs in your browser](https://reefwing-software.github.io/AnalogCompSim/). The web editor runs integrator, summer, inverter, coefficient, multiplier and source blocks on the [live engine](engine/README.md), and exports PNG and GIF figures and an EasyEDA schematic with parts stocked by LCSC. Integrators have a reset circuit that sets their start values. The six [Primal Layers reflex circuits](web/src/reflex/README.md) run part by part, alone or joined into a shield with four nerves, and other Falstad files open if they use the same kinds of part. [Spiking neurons](#neural-circuits) run alone, as a winner-take-all circuit and as a rhythm generator, two [crossbars](#crossbars) multiply their inputs by a matrix of resistors, and three [small networks](#networks-that-compute-remember-and-learn) compute, remember and learn. Three more circuits [sense edges and motion, and fire in bursts](#edges-bursts-and-motion). [Blocks and components](#blocks-and-components-together) can share one design. Five [classic problems](#classic-problems), such as a car on its suspension, show what analog computers were built for. Circuits can also be drawn from nothing or edited part by part, and they export to EasyEDA too. The [desktop app](#desktop-app) for macOS, Windows and Linux can be built from the source.

## Try it

Open the [web preview](https://reefwing-software.github.io/AnalogCompSim/). There is nothing to install, and your circuits stay in your browser. GitHub Pages hosts it, and each change merged to `main` updates it once the web tests pass.

New to the app? **Help**, **Getting started tutorial** builds a first circuit with you in ten short steps.

To run it from the source, you need Node.js 22.12 or later and [Emscripten](https://emscripten.org/) for the simulation engine.

```sh
npm ci
npm run build:engine
npm run dev
```

`npm test` runs the engine and editor tests. `npm run build` followed by `npm run test:e2e` runs the browser tests.

`node tools/update-parts.mjs` refreshes the part numbers and stock in `web/src/stock.json`. EasyEDA limits how fast it can be asked, so this takes a few minutes. Exported schematics name footprints from the JLCEDA/EasyEDA Official Library (https://lceda.cn/ and https://easyeda.com).

## Desktop app

The same editor runs as an app on macOS, Windows and Linux, with native menus and its own files. There is no release yet. To try it from the source, build the engine as above, then:

```sh
npm run build
npm run desktop    # run it
npm run package    # make the installers for this system, in build/desktop
```

- Double-clicking an `.acsim` file opens it in the installed app, and **Save** then writes to that file. A circuit without a file is kept in the app, under **File**, **Open**.
- The app loads nothing from the network and has no update check. Links open in your usual browser. `npm run test:package` starts the packaged app and fails if it tries to reach a server.
- Packages made this way carry no developer's signature, so macOS and Windows warn before the first start. On a Mac, try to open the app once, then choose **Open Anyway** in **System Settings**, **Privacy & Security**. On Windows, choose **More info**, **Run anyway**.

`npm run test:desktop` tests the app. Its code is in `desktop/`, with the steps for [signing the Mac version](desktop/SIGNING.md).

## Saving and sharing

- **Save** (Ctrl+S or ⌘S) keeps the circuit in the browser, or in the desktop app writes to the file it came from. **File**, **Open** shows your circuits and the examples in a gallery, and **Open recent** lists the last ten that you opened.
- **Share** makes one `.acsim` file that holds the whole circuit as JSON. To open it, drop it on the window or choose **File**, **Open a file**. Project files saved earlier as `.json` still open. Nothing is uploaded.
- **Export** makes pictures and animations, the EasyEDA schematic and the bill of materials.

The side panels and the scope can be dragged to another size. As the parts list widens, more parts fit on each row, and dragged almost shut it becomes a strip of icons. A double click on an edge brings back the usual size, and **F** hides every panel. Beside the traces, the scope lists the peak-to-peak voltage, mean and frequency of each signal over the time shown.

## Multipliers

A multiplier gives $A B / 10$ V, so two inputs of 10 V give 10 V. It makes nonlinear equations possible. Two block diagrams in the gallery (**File**, **Open**) use it:

| Example | Equations |
| --- | --- |
| FitzHugh-Nagumo neuron | $\dot v = v - v^3/3 - w + I, \quad \dot w = 0.08\,(v + 0.7 - 0.8 w)$ |
| Lorenz attractor | $\dot x = 10(y - x), \quad \dot y = x(28 - z) - y, \quad \dot z = xy - \tfrac{8}{3} z$ |

- **Neuron:** 4 V stands for one unit of $v$, $w$ and $I$. The stimulus is a square wave of 0 V and 2 V. At 0 V the neuron rests, and at 2 V it fires repeatedly. The Rest source of 3.5 V stands for the constant 0.7 / 0.8, and a board needs that voltage on its connector.
- **Lorenz attractor:** opens in the X-Y view. The ideal and component traces start together and then separate, because the system is chaotic and the parts are not exact. Both stay on the same attractor.

On a board, each multiplier is an AD633. The simulation gives it the typical bandwidth and slew rate from its data sheet, and **Vary parts** adds its typical total error of 1% of full scale as a gain error and an output offset. Its nonlinearity and noise are not modelled. The data sheet specifies the chip on ±15 V, so the output limit of ±10 V on ±12 V is an estimate. The AD633 costs far more than any other part here, and LCSC holds only a few hundred.

## Blocks and components together

A design can hold blocks and single parts, joined by the same wires. Add a part to a block diagram, or a block to a drawn circuit. A block diagram becomes a drawn circuit when it gets its first part, which **Undo** reverses.

- Two simulations run side by side. In one, the blocks are their equations. In the other, they are op amps, resistors and capacitors. The single parts are the same in both, so the **Ideal**, **Components**, **Both** and **Error** views compare the blocks only.
- An ideal block drives any load. A component block has the output resistance and the limits of its op amp.
- A block takes and gives up to ±10 V. A logic chip or an MCP6002 on 5 V needs a smaller range, and the export warns where they meet.
- Temperature and **Vary parts** change the parts inside the blocks, not the single parts.
- The export draws each block as an outline, with its op amp circuit below. It shares the ±12 V supplies with any 12 V supply in the drawing.

The example **Drive level lamps** in the gallery is a leaky integrator with a time constant of 25 ms, as a model of a drive level. A red LED is lit while the drive is positive and a green one while it is negative. A transistor lights a yellow LED once the drive passes a threshold, which a potentiometer sets.

**LEDs** come in red, yellow, green, blue and white. Their forward voltages at 5 mA are 2 V for red and yellow and 2.9 V for the others, which is about the middle of the maker's range. The shape of the curve is an estimate. A real LED can differ by a few tenths of a volt. The inspector warns when the current passes the limit of the part.

## Classic problems

Five examples come from the circuits and machines in "Analog Computers" by Dr David Maddison (*Silicon Chip*, May and June 2026). They are in the gallery under **Classic problems**.

| Example | What it shows |
| --- | --- |
| Falling object | Two integrators turn constant gravity into speed and height |
| Bouncing ball | The same fall, onto a floor made of a diode |
| Car suspension | One car, solved by equation and by analogy, on the same scope |
| Groundwater | A grid of resistors and capacitors as wet soil, with two wells |
| Three-dial computer | Multiplies and divides with three potentiometers and two lamps |

- **Falling object:** 1 V is 1 m of height or 2 m/s of speed, and the circuit runs 50 times faster than the fall. Nothing in the equations stops the object at the ground, so it carries on until the op amps overload. Choose **Restart** to see the fall again.
- **Bouncing ball:** the diode conducts when the height drops below zero by its forward voltage, and pushes back in proportion to the depth. That is why the ball rests near −0.5 V. **Bounce loss** sets the energy that each bounce takes.
- **Car suspension:** both halves get the same force $F$. The upper one solves $\dot u = \omega(aF - 2\zeta u - x)$ and $\dot x = \omega u$ with two integrators. In the lower one voltage stands for velocity and current for force, so a 1 µF capacitor is the mass, a resistor the damper and an inductor the spring. The inductor would be 6.1 H, so a gyrator takes its place: an op amp with $L = R_1 R_2 C_1$. The two traces lie on each other to within 5% of their peak.
- **Groundwater:** the voltage is the level of the water, a capacitor is what a square of soil stores, and a resistor is what holds the flow back. Coarse soil has large capacitors and small resistors, and fine soil the reverse. One pump turns itself on and off. Close **Second pump** to start the other.
- **Three-dial computer:** after the Edmund Scientific kit of the 1960s, with two op amps and lamps in place of its meter. Set A and B, then turn Answer until the lamps change over. The second potentiometer loads the first, which makes the product up to 1.2% too small.

## Noise and drift

The **Conditions** in the side panel show how far a real circuit strays from its equations.

| Condition | What changes |
| --- | --- |
| Temperature, 0 °C to 70 °C | Op amp offsets by up to the typical 18 µV/°C, resistors by up to 100 ppm/°C, C0G capacitors by up to 30 ppm/°C, polyester capacitors by 600 ppm/°C and multiplier gains by up to 0.04%/°C |
| Noise | Thermal noise $\sqrt{4kTR}$ in every resistor, and 37 nV/√Hz in each TL072, 28 nV/√Hz in each MCP6002 and 0.8 µV/√Hz in each AD633 |

Drift is measured from 25 °C. Each part drifts by its own fixed fraction of the limit, and **Vary parts** picks another set. Real noise is microvolts, so it can also be made 10, 100 or 1000 times stronger. The same project always gives the same noise, so figures can be repeated.

Choose **Error** above the scope to see the component circuit minus the ideal one, on a scale of its own and with its rms value over the time shown.

The **Integrator drift** example has three integrators with nothing connected to their inputs, at 45 °C and with 1000 times the real noise. An offset $V_{os}$ makes an integrator of gain $k$ drift by $k V_{os}$ volts per second. The example starts from op amps that are exact at 25 °C. **Vary parts** adds offsets of up to the typical 3 mV, which make the drift about eight times faster.

Limits:

- Noise is white. The extra noise of real op amps at low frequencies is not modelled, so slow wandering is understated.
- The noise reaches up to 100 kHz, half the rate of the 5 µs steps. A real TL072 passes noise at higher frequencies too.
- The figures for polyester capacitors and multipliers are estimates. The others come from data sheets or the class of the part.
- Drawn circuits, such as the neurons, have noise but no temperature. Diodes, transistors and logic have no noise.

## Reflex circuits

Choose a reflex circuit from the gallery (**File**, **Open**), or open a text file saved by the [Falstad simulator](https://www.falstad.com/circuit/).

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
| Reflex shield, revision 2 | Two edge sensors block forward drive through gates alone, a selector lets the reflexes take over from a controller, and a manual stop brakes the motors before their drivers sleep |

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
- Their gates have no delay, and the simulation does not cover the state at power-up. Revision 2 has both.

### Reflex shield, revision 2

`web/src/rev2.ts` draws the second revision. **Its parts are proposals, and nothing has been built or measured.** It opens as at power-up, with the motors off. Press START, and they turn once the first brake window has passed, about half a second into the run. Click LIGHT_FL or LIGHT_FR to take the floor away from an edge sensor, and STOP_RELEASED to press the stop.

- **From a sensor to the motor drivers:** a photodiode, a comparator and three gates. No timer and no program is in the way.
- **At an edge:** the motors brake for about half a second. After that only reverse is let through for as long as the edge is there.
- **Manual stop:** the enable signals go low at once, which brakes the motors, and nSLEEP goes low some seconds later. Letting go of the stop does not start the motors. START does.

The delays of the interlock, the selector, the latch and the inverters are the largest that Texas Instruments gives for the SN74LVC10A, SN74LVC08A, SN74LVC157A, SN74LVC1G74 and SN74LVC14A at 3.3 V ± 0.3 V and up to 125 °C. The comparator has the largest delay and offset of the TLV3201. The list, with the data sheets, is at the top of the file.

What it does not show:

- The photocurrents, the leakage of the photodiode and the stray capacitance are estimates. Light or leakage that is left over an edge adds to the delay, so measure it on the real sensor.
- No chip is chosen yet for the gates that work out what the reflexes ask for. They have the delay of the interlock's gates.
- The brake window is made of two gates that stand for a one-shot chip.
- The drivers have no sleep input and no delay of their own, and one motor stands for the two on each side.
- It does not export to EasyEDA yet, because the export has no comparator or photodiode.

The tests compare the logic with its equations for 320 settings of the inputs, press the stop at full speed, and check that gates which are faster than their largest delays let no forward pulse through after an edge.

### Delay and worst case

**Delay**, in the panel or under **View**, times how long a circuit takes to answer a change of an input, a switch or the light on a photodiode. It starts from the circuit as it is on the screen, and gives the delay with the parts as marked and at the worst ends of their tolerances. It lists what each part adds, and saves the traces as CSV to compare with a measurement. The result is a simulation, not a measurement.

- Select a gate to give it a delay. Without one it switches at once, as before. Take the largest value from the data sheet for a worst case.
- Select a resistor, a capacitor or a supply to set its tolerance. A resistor has 1% and a capacitor 5% unless you say otherwise, and a supply is exact.
- A comparator has a delay, a hysteresis and a largest offset. The overdrive is how far past the threshold the input must be for the delay to hold, so the simulated comparator waits for that too.
- A photodiode has a photocurrent when it is lit, another for the strongest light, and what is left when it is dark.

The search puts each part at both ends of its tolerance alone, combines the ends that delay the most, and then tries to beat the result by moving one part at a time and with 40 random sets. This finds the longest delay when each part only ever makes it longer or shorter along its tolerance. If a part delays the answer at both of its ends, the dialog says so, because the true worst case can then lie in between. The delays of gates and comparators stay at the values that are set. Temperature and ageing count only as far as you include them in the tolerances.

## Neural circuits

These are in the gallery too. The learning neuron and the Hindmarsh-Rose neuron are block diagrams, and the motion detector mixes blocks with components. The others are drawn with the same parts as the reflexes. They export to EasyEDA from one 5 V supply.

| Circuit | What it does |
| --- | --- |
| Spiking neuron | A leaky integrate-and-fire neuron, with a potentiometer as its stimulus |
| Winner-take-all | Three neurons. Only the one with the strongest stimulus fires |
| Rhythm generator | Two neurons that fire in turn, as a half-centre oscillator does |
| XOR network | Two hidden neurons do what one neuron cannot |
| Hopfield memory | Four neurons repair a damaged picture |
| Learning neuron | Finds its two weights by comparing itself with a teacher |
| Lateral inhibition | Six light cells, each held back by its neighbours, make an edge stand out |
| Hindmarsh-Rose neuron | Three equations of a neuron that fires in bursts |
| Motion detector | Two light sensors and two delays tell which way a pattern moves |
| Steering crossbar | Turns light and wall sensors into the speeds of two wheels |
| Letter reader | Tells which of three letters a grid of nine pixels looks like |

`web/src/neurons.ts` holds the values and draws the circuits. The crossbars are [below](#crossbars). Each neuron takes one MCP6002, which has two op amps:

1. A capacitor is the membrane. The stimulus charges it through $R_{in}$, and it leaks through $R_{leak}$.
2. The first op amp compares the membrane with a threshold. At $V_{hi} = 1.98$ V its output goes low, which starts a spike. A resistor and a diode then empty the capacitor, and at $V_{lo} = 1.00$ V the spike ends. A spike lasts about 1.2 ms.
3. The second op amp inverts that output, so a spike is a pulse to 5 V.

Between spikes the membrane rises towards $V_\infty$ with the time constant $\tau$, so the gap from one spike to the next is

$$T = \tau \ln\frac{V_\infty - V_{lo}}{V_\infty - V_{hi}}, \qquad V_\infty = V_{in}\frac{R_{leak}}{R_{in} + R_{leak}}, \qquad \tau = C\,(R_{in} \parallel R_{leak})$$

Below about 3.4 V of stimulus, $V_\infty$ stays under $V_{hi}$ and the neuron is silent.

**Winner-take-all:** a spike empties the membranes of all three neurons through one more diode for each connection. The neuron with the strongest stimulus reaches its threshold first every time, so the others never fire. On a real board, stimuli that differ by less than the tolerances of the parts can be won by the wrong neuron.

**Rhythm generator:** a spike turns on a MOSFET that holds the other neuron near 0 V for some tens of milliseconds. Each spike also takes charge from the capacitor that feeds its own neuron, so the neuron tires and its spikes come further apart. When a gap outlasts the hold, the other neuron takes over. One full cycle takes about 0.7 s, and the balance potentiometer favours one side.

The tests compare the gaps with the equation to 1% and the spikes with ngspice. They also run the rhythm with parts that are off by their tolerances, and compare the spikes of each exported board with those of its drawing. Nothing has been measured on a real board yet. The membranes have a high impedance, so use a 10 MΩ probe on them.

### Crossbars

A crossbar multiplies a vector by a matrix in one step. Each input drives a column. Where a column meets a row, a resistor turns the input's voltage into a current, and the row adds the currents. A resistor cannot have a negative weight, so each output has two rows, one for positive weights and one for negative ones. One op amp for each row takes the difference. Voltages count from half of the supply, $V_0 = 2.5$ V, so an input below it is negative:

$$V_i = V_0 + \sum_j w_{ij}\,(V_j - V_0), \qquad w_{ij} = \pm\frac{R_f}{R_{ij}}$$

`web/src/crossbar.ts` holds the weights as tables and draws the circuit from them. To change a weight in the editor, click its resistor and set another value: half the resistance is twice the weight.

- **Steering crossbar:** a left and a right sensor for light and for walls, and a constant that drives ahead. A wheel stops at 2.5 V. The weights turn the robot towards light and away from walls. Those for walls are 0.2 and those for light 0.15, so a wall wins when both are as strong.
- **Letter reader:** click the pixels to draw a T, an L or an X. Every pixel that agrees with a letter raises that letter's output by 0.25 V, and every other one lowers it by as much, so a perfect match gives 4.75 V. The highest output is the best match.

The tests compare every output with the equation to 5 mV, and with the exported board. They also check that each letter is still read with any one pixel wrong and resistors that are off by 1%. The outputs are not measured on a real board yet. The weights are fixed resistors, not memristors, so they cannot learn. The [learning neuron](#networks-that-compute-remember-and-learn) can, because its weights are voltages.

### Networks that compute, remember and learn

`web/src/networks.ts` holds the values and draws the circuits.

**XOR network:** a neuron here is an op amp that compares the weighted sum of its inputs with a threshold. With $A$, $B$ and the outputs as 0 or 1:

| Neuron | Fires when |
| --- | --- |
| AND, hidden | $A + B > 1.5$ |
| OR, hidden | $A + B > 0.5$ |
| XOR, output | $\text{OR} - 1.5\,\text{AND} > 0.5$ |
| ALONE | $A + B$ is above the threshold of the potentiometer |

Click A and B. The green LED is the output of the network. The red one belongs to a single neuron with the same inputs, which gives OR or AND but never XOR, whatever its threshold. It takes two MCP6002.

**Hopfield memory:** four neurons each hold one pixel of a picture of two by two. The weight between two neurons is

$$w_{ij} = \xi_i \xi_j, \qquad \xi = (+1, -1, -1, +1)$$

so it stores one diagonal, and the other diagonal with it, because changing every sign leaves the weights as they are. Each neuron has a second op amp that gives the opposite of its output, for the negative weights.

- Draw a picture with the four switches. LOAD is high for a quarter of each 250 ms and sets the neurons to it. Then the network is on its own, and the four LEDs show what it recalls.
- With one wrong pixel it returns to the nearest diagonal. The capacitor of that neuron moves with a time constant of $RC/3 = 34$ ms, where $R$ is the 220 kΩ of each weight.
- With two wrong pixels, both diagonals are as near. A 1 MΩ resistor on the first neuron breaks the tie towards the stored one. On a real board the tolerances of the parts can outweigh it.
- On a board, LOAD is an input for a 5 V logic signal. It takes five MCP6002.

**Learning neuron:** a block diagram with the least mean squares (LMS) rule of Widrow and Hoff, as in their ADALINE. The weights are the voltages of two integrators, and 10 V stands for a weight of 1:

$$y = w_1 x_1 + w_2 x_2, \qquad e = d - y, \qquad \dot w_i = \mu\, e\, x_i$$

- The teacher makes the target $d$ from the same two inputs with gains of 0.6 and 0.3. The weights start at zero and reach 6 V and 3 V in about 0.2 s, while the error goes to zero. The summers invert, so **Teacher** and **Output** are $-d$ and $-y$.
- Select **Teacher** and change its gains while it runs, and the neuron learns again.
- **Vary parts** moves the weights a little, but the error stays small, because the neuron learns to make up for its own parts.
- It runs on ±12 V with four AD633, which makes it a costly board. It is meant for simulation first.

The tests check all four inputs of the XOR network and all 16 pictures of the memory with parts in their tolerances, and compare the learning neuron with its equations. They also compare each circuit with ngspice to 5 mV, and with its exported board. Nothing has been measured on a real board yet.

### Edges, bursts and motion

`web/src/cells.ts` holds the values and draws the circuits.

**Lateral inhibition:** each cell passes on its own light, less a part of the light on each side, as in the retina. With $L$ as 0 or 5 V:

$$V_n = 2.5 + 0.416\,(L_n - 2.5) - 0.15\,(L_{n-1} - 2.5) - 0.15\,(L_{n+1} - 2.5)$$

- Click the lights. In the middle of a dark or a bright area the cells give 2.21 V and 2.79 V. Beside an edge they give 1.46 V and 3.54 V, so the step at the edge is more than three times as large.
- A cell at either end counts its own light for the neighbour that it lacks, so that the end of the row does not look like an edge.
- Six LEDs show what the cells pass on. It takes four MCP6002.

**Hindmarsh-Rose neuron:** a block diagram of the equations

$$\dot x = y - x^3 + 3x^2 - z + I, \qquad \dot y = 1 - 5x^2 - y, \qquad \dot z = r\,(4(x + 1.6) - z)$$

with $I = 3$ and $r = 0.005$, at 1000 units of time for each second. $x$ is the membrane, and the slow $z$ builds up while the neuron fires until it stops a burst.

- The scales are 4 V, 0.6 V and 1.5 V for each unit of $x$, $y$ and $z$. The diagram counts $y$ from 1 and $z$ from 6.4, which leaves two constants to add. **Stimulus** is $2(I - 5.4)$ V: at −8.8 V, which is $I = 1$, the neuron is silent.
- The bursts of the component circuit drift away from those of the ideal blocks, because small errors change when a burst starts. The number of spikes in a burst depends on the parts too: **Vary parts** gives roughly two to eight.
- It takes two AD633 and runs on ±12 V.

**Motion detector:** the correlation detector of Hassenstein and Reichardt. Each sensor is delayed and multiplied by the other one as it is now, and the difference of the two products is the motion:

$$M = \frac{4}{10}\left(A_{\text{late}}\,B - B_{\text{late}}\,A\right)$$

- **Direction** moves the second sensor's wave from behind the first one (above 50%) to ahead of it (below 50%). `MOTION` is positive with the green LED on for A to B, negative with the red one for B to A, and near zero at 50%.
- The pattern is a 34 Hz sine wave, near the frequency at which the 4.7 ms delays work best. Like the biological model, it reports direction, not true speed: the output also depends on the brightness and on the spacing of the pattern.
- The input resistor of a real inverter loads the second sensor, so the component circuit gives about 0.7 V less than the ideal 4.6 V. It takes two AD633 and runs on ±12 V.

The tests check all 64 patterns of light, compare the spikes of the ideal neuron with a numerical solution to 0.3 ms, and check that the motion has the size and the sign that the phases give. They vary the parts within their tolerances, and compare the first two circuits with ngspice to 10 mV. Nothing has been measured on a real board yet.

## Drawing and editing

Choose **Empty circuit** to draw your own.

| To | Do this |
| --- | --- |
| Add a part or a block | Choose it on the left, under **Parts** or **Blocks**. It goes to the middle of the view |
| Move a part | Drag it, or select it and use the arrow keys. Its wires follow |
| Put a new part into a wire | Drop it along the wire |
| Select several parts or blocks | Drag a box around them, starting on the background. **Shift** and a click adds one or takes it away |
| Copy and paste | Ctrl+C or Ctrl+X, then Ctrl+V (Cmd on a Mac). The copy goes to the free space nearest the pointer, and works between circuits |
| Move the view | Drag with **Space** held down or with the middle button. The hand button (H) makes every drag move the view. On a touchscreen, drag the background |
| Zoom | Scroll or pinch. With **View > Mouse wheel: Move view**, which suits a trackpad, scrolling moves the view and Ctrl or Cmd with it zooms |
| Draw a wire | Drag from the end of a part. The **Wire** tool (W) starts anywhere |
| Turn or delete the selected part | R, or Delete |
| Exchange the inputs of an op amp | Select it, then **Flip** |
| Exchange a transistor and a MOSFET | Select it, then **Use a MOSFET**. The wires stay joined |

Pasted parts keep their values and the wires between them. A pasted label keeps its name, so it joins the same net, unless its signal is made by the copied parts themselves. Then it gets a new name, such as `OUT_2`, so that the copy works on its own.

An open ring marks an end that is not joined to anything. Everything can also be done from **Search**, for example "connect q1 gate to r2 end 1". The circuit keeps running through an edit, with its capacitor voltages and motor speed.

Click an input, a switch or a photodiode to change it while the circuit runs. **Truth table** simulates a logic circuit with every combination of its inputs and saves the result as CSV. The tests compare every row with the behaviour described in the Primal Layers article.

The files can hold resistors, capacitors, diodes, LEDs, bipolar transistors, N-channel MOSFETs, potentiometers, switches, logic inputs, AND, OR, NAND, NOR, XOR and NOT gates, 555 timers, DC motors, labels, and constant, sine or square supplies. Any other part is named in an error message.

MOSFETs start with the typical values of the AO3400A and AO3401A, which are also the parts the EasyEDA export uses. The model has no gate charge, so it does not show switching losses.

An op amp is half of an MCP6002, with the typical values of its data sheet. It runs from ground and one supply, and its output reaches both.

**Export to EasyEDA** keeps the layout of the drawing and replaces each part with one that LCSC stocks. Gates are packed into 74HC chips and switches into a DIP switch. A supply connector, decoupling capacitors, connectors for the inputs and outputs, and resistors that hold open inputs low are added below the drawing. A label that is on the drawing more than once joins its parts and gets no connector. A switch can be set to be a connector on the board, for a sensor on a cable. The parts need a single supply from 3 V to 6 V, apart from the supply of motor drivers and the ±12 V of blocks. The tests read each exported file back and compare its truth table or timing with the simulated circuit.

## Parts and bill of materials

Click a line of a parts list in the side panel to see the components behind it: maker, package, LCSC part number and stock, and where each one is used. Choose a use to select it in the design. A selected part has a **Part details** button too.

**Export BOM** lists every component of the board, with its connectors and decoupling, and saves the list in three forms:

| Form | For |
| --- | --- |
| CSV | JLCPCB assembly, or a spreadsheet |
| Text | Aligned columns, for notes and repositories |
| PDF | Printing, on A4 |

The references are those of the EasyEDA schematic. The stock is a snapshot from the day that the list shows. The PDF uses the standard fonts, so letters outside the Latin alphabet in a project name become question marks.

## Accuracy

The live engine is within 0.5 mV of ngspice on the component circuits of the Damped oscillator, FitzHugh-Nagumo and Lorenz examples. Both use the same equations for each part, so this checks the engine and not the models. A real board will differ by more: with parts in their tolerances, the simulated oscillator is up to 5.5% off in frequency. Nothing has been measured on a real board yet.

**Help > How it works and how accurate it is** has the method, the other test limits, what is left out, and the credits and references. `web/test/accuracy.test.ts` holds its figures.

## Example: the integrator block

An ideal inverting op amp integrator with input resistor $R$ and feedback capacitor $C$ implements

$$V_{out}(t) = V_{out}(0) - \frac{1}{RC}\int_0^t V_{in}(\tau)\,d\tau$$

With $R = 10\ \text{k}\Omega$ and $C = 100\ \text{nF}$, the gain $1/(RC)$ is $1000\ \text{s}^{-1}$. The component view will add the effects the equation omits, including part tolerance and finite op amp gain, bandwidth, offset and output range.

## Related work

AnalogCompSim supports the modelling and design of circuits for [Primal Layers](https://github.com/Reefwing-Software/PrimalLayers), a biologically inspired framework for layered intelligent systems.

## Privacy

AnalogCompSim does not collect personal information. See the [privacy policy](PRIVACY.md).

## Licence

Released under the [MIT License](LICENSE).
