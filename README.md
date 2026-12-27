# AnalogCompSim

AnalogCompSim is an open-source analog computer simulator. It treats each functional block, such as an integrator or a summer, as both an equation and a real circuit, so a design can be studied as mathematics and then taken down to component level for a PCB.

> **Status:** early prototype, with no release yet. The web editor runs integrator, summer, inverter, coefficient and source blocks on the [live engine](engine/README.md), and exports PNG and GIF figures and an EasyEDA schematic with parts stocked by LCSC. Integrators have a reset circuit that sets their start values. Loose components inside a design and desktop packages are still to come.

## Try it

You need Node.js 20 or later and [Emscripten](https://emscripten.org/) for the simulation engine.

```sh
npm ci
npm run build:engine
npm run dev
```

`npm test` runs the engine and editor tests. `npm run build` followed by `npm run test:e2e` runs the browser tests.

`node tools/update-parts.mjs` refreshes the part numbers and stock in `web/src/stock.json`. EasyEDA limits how fast it can be asked, so this takes a few minutes. Exported schematics name footprints from the JLCEDA/EasyEDA Official Library (https://lceda.cn/ and https://easyeda.com).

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
