// Tests of the live engine against exact solutions. No test framework is needed.
#include "acs/circuit.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <random>

using namespace acs;

namespace {
int failures = 0;

void check(bool ok, const char* what, double got, double want) {
    if (!ok) ++failures;
    std::printf("  %s  %-58s got %.9g, want %.9g\n", ok ? "ok  " : "FAIL", what, got, want);
}
void near(const char* what, double got, double want, double tolerance) {
    check(std::fabs(got - want) <= tolerance, what, got, want);
}
void isTrue(const char* what, bool ok) { check(ok, what, ok ? 1 : 0, 1); }
void begin(const char* name) { std::printf("%s\n", name); }

Waveform dc(double v) { return {Waveform::DC, v, 0, 0, 0}; }

// Largest error over 5 ms of a 1 kohm, 1 uF charge from 0 V to 5 V.
double rcError(double step) {
    Circuit c;
    const Node in = c.addNode(), out = c.addNode();
    c.addVoltage(in, 0, dc(5));
    c.addResistor(in, out, 1e3);
    c.addCapacitor(out, 0, 1e-6);
    c.setStep(step);
    c.reset();
    double worst = 0;
    for (int i = 0; i < static_cast<int>(std::lround(5e-3 / step)); ++i) {
        c.run(1);
        worst = std::max(worst, std::fabs(c.voltage(out) - 5 * (1 - std::exp(-c.time() / 1e-3))));
    }
    return worst;
}

// x'' + 2 z w x' + w^2 x = 0 from two integrals and a sum, the standard analog computer program.
double oscillatorError(double step) {
    const double w = 1000, z = 0.1, wd = w * std::sqrt(1 - z * z);
    Circuit c;
    const Node acc = c.addNode(), vel = c.addNode(), pos = c.addNode();
    c.addSum(acc, {{pos, -1}, {vel, -2 * z}});
    c.addIntegral(vel, {{acc, w}}, 0);
    c.addIntegral(pos, {{vel, w}}, 5);
    c.setStep(step);
    c.reset();
    double worst = 0;
    for (int i = 0; i < static_cast<int>(std::lround(20e-3 / step)); ++i) {
        c.run(1);
        const double t = c.time();
        const double exact = 5 * std::exp(-z * w * t) * (std::cos(wd * t) + z * w / wd * std::sin(wd * t));
        worst = std::max(worst, std::fabs(c.voltage(pos) - exact));
    }
    return worst;
}

struct Inverter { Circuit c; Node in, sum, out; Element source; };
void inverter(Inverter& v, double rin, double rf, const Waveform& w, const OpAmpModel& m = {}) {
    v.in = v.c.addNode(); v.sum = v.c.addNode(); v.out = v.c.addNode();
    v.source = v.c.addVoltage(v.in, 0, w);
    v.c.addResistor(v.in, v.sum, rin);
    v.c.addResistor(v.sum, v.out, rf);
    v.c.addOpAmp(0, v.sum, v.out, m);
}
}  // namespace

int main() {
    begin("Sparse solver on random matrices");
    {
        std::mt19937 rng(1);
        std::uniform_real_distribution<double> u(-1, 1);
        double worst = 0;
        bool factored = true;
        for (int trial = 0; trial < 40; ++trial) {
            const int n = 5 + trial;
            std::vector<std::pair<int, int>> entries;
            for (int r = 0; r < n; ++r)
                for (int k = 0; k < n; ++k)
                    if (k == (r + 1) % n || rng() % 6 == 0) entries.emplace_back(r, k);  // mostly no diagonal
            SparseLU lu;
            lu.setPattern(n, entries);
            for (int pass = 0; pass < 3; ++pass) {  // passes 2 and 3 reuse the pivot order
                std::vector<double> a(entries.size()), x(static_cast<size_t>(n)), b(static_cast<size_t>(n), 0.0);
                for (auto& v : x) v = u(rng);
                for (size_t k = 0; k < a.size(); ++k) {
                    a[k] = entries[k].second == (entries[k].first + 1) % n ? 4 + u(rng) : u(rng);
                    b[static_cast<size_t>(entries[k].first)] += a[k] * x[static_cast<size_t>(entries[k].second)];
                }
                factored = lu.factor(a) && factored;
                lu.solve(b);
                for (size_t i = 0; i < x.size(); ++i) worst = std::max(worst, std::fabs(b[i] - x[i]));
            }
        }
        isTrue("every matrix factorises", factored);
        near("largest error", worst, 0, 1e-10);
    }

    begin("RC charge against the exact exponential");
    {
        const double coarse = rcError(1e-4), fine = rcError(5e-5);
        near("error at a 100 us step, V", coarse, 0, 0.03);
        near("error ratio when the step is halved (2nd order: 4)", coarse / fine, 4, 0.8);
    }

    begin("Damped oscillator from ideal blocks against the exact solution");
    {
        const double coarse = oscillatorError(2e-5), fine = oscillatorError(1e-5);
        near("error at a 20 us step, V", coarse, 0, 0.002);
        near("error ratio when the step is halved (2nd order: 4)", coarse / fine, 4, 0.8);
    }

    begin("Op amp inverter");
    {
        Inverter v; inverter(v, 1e4, 2e4, dc(1));
        v.c.reset();
        near("settled output, gain -2 with finite gain 1e5", v.c.voltage(v.out), -2 / (1 + 3 / 1e5), 1e-6 * 50);
        v.c.set(v.source, Param::Value, 8);
        isTrue("overdriven circuit still solves", v.c.run(400));
        const double clamp = -10.5 - 0.05;
        isTrue("output stops at the clamp", v.c.voltage(v.out) > clamp - 0.01 && v.c.voltage(v.out) < -10.3);
        v.c.set(v.source, Param::Value, 1);
        v.c.run(400);
        near("recovers when the drive is reduced", v.c.voltage(v.out), -2, 1e-3);
    }
    {
        OpAmpModel m; m.offset = 0.002;
        Inverter v; inverter(v, 1e3, 1e4, dc(0), m);
        v.c.reset();
        near("2 mV offset appears with noise gain 11", v.c.voltage(v.out), 0.022, 2e-5);
    }
    {
        Inverter v; inverter(v, 1e4, 1e4, dc(0));
        v.c.setStep(1e-7);
        v.c.reset();
        v.c.set(v.source, Param::Value, -8);
        v.c.run(40);
        const double a = v.c.voltage(v.out);
        v.c.run(40);
        near("large step rises at the slew limit, V/us", (v.c.voltage(v.out) - a) / 4, 0.5, 0.005);
    }

    begin("Component integrator");
    {
        Circuit c;
        const Node in = c.addNode(), sum = c.addNode(), out = c.addNode();
        c.addVoltage(in, 0, dc(-0.5));
        c.addResistor(in, sum, 1e4);
        const Element cap = c.addCapacitor(sum, out, 100e-9);
        const Element op = c.addOpAmp(0, sum, out);
        c.reset();
        c.run(2000);  // 10 ms at k0 = 1000/s
        near("ramp of 0.5 V at 1000 per second for 10 ms, V", c.voltage(out), 5, 0.002);
        // The op amp needs a small input voltage to slew and to hold its output, which reduces the resistor current.
        const double error = 500 / (2 * 3.14159265358979 * 1e6) + 5 / 1e5;
        near("capacitor current, A", c.current(cap), -(0.5 - error) / 1e4, 1e-10);
        near("op amp supplies the capacitor current, A", c.current(op), c.current(cap), 1e-10);
    }

    begin("Changing the circuit while it runs");
    {
        Circuit c;
        const Node in = c.addNode(), out = c.addNode();
        c.addVoltage(in, 0, dc(5));
        const Element sw = c.addSwitch(in, out, false);
        const Element r = c.addResistor(out, 0, 1e3);
        c.addCapacitor(out, 0, 1e-6);
        c.reset();
        c.run(100);
        near("open switch passes only leakage", c.voltage(out), 0, 1e-5);
        c.set(sw, Param::Closed, 1);
        c.run(100);
        near("closing it charges the capacitor", c.voltage(out), 5 * 1000 / 1000.1, 1e-6);
        c.set(sw, Param::Closed, 0);
        c.run(200);
        near("opening it discharges for one time constant", c.voltage(out), 5 * std::exp(-1.0), 0.002);
        near("resistor current matches", c.current(r), c.voltage(out) / 1e3, 1e-12);
        c.set(sw, Param::Closed, 0);
        c.reset();
        near("reset returns to zero time", c.time(), 0, 0);
        near("reset returns to the initial voltage", c.voltage(out), 0, 1e-5);
    }

    begin("Square wave edges between steps");
    {
        // 700 Hz edges never line up with the 5 us steps. The integral of the wave is exact if edges are found exactly.
        Circuit c;
        const Node in = c.addNode(), out = c.addNode();
        c.addVoltage(in, 0, {Waveform::Square, -1, 2, 700, 0.5});
        c.addIntegral(out, {{in, 1000}}, 0);
        c.reset();
        double worst = 0;
        for (int i = 0; i < 4000; ++i) {
            c.run(1);
            const double phase = c.time() * 700 - std::floor(c.time() * 700);
            worst = std::max(worst, std::fabs(c.voltage(out) - 1000 / 700.0 * (phase < 0.5 ? phase : 1 - phase)));
        }
        near("largest error over 14 cycles, V", worst, 0, 1e-6);
    }

    begin("Positive feedback");
    {
        // Schmitt trigger: thresholds at one eleventh of the output.
        Circuit c;
        const Node in = c.addNode(), fb = c.addNode(), out = c.addNode();
        const Element vin = c.addVoltage(in, 0, dc(-3));
        c.addOpAmp(fb, in, out);
        c.addResistor(out, fb, 1e4);
        c.addResistor(fb, 0, 1e3);
        isTrue("starts", c.reset() && c.run(100));
        isTrue("output is high", c.voltage(out) > 10);
        c.set(vin, Param::Value, 0.5);
        isTrue("runs", c.run(100));
        isTrue("holds its state between the thresholds", c.voltage(out) > 10);
        c.set(vin, Param::Value, 1.5);
        isTrue("runs through the transition", c.run(100));
        isTrue("switches past the threshold", c.voltage(out) < -10);
    }

    begin("Inductor and motor");
    {
        Circuit c;
        const Node in = c.addNode(), mid = c.addNode();
        c.addVoltage(in, 0, dc(5));
        c.addResistor(in, mid, 100);
        const Element coil = c.addInductor(mid, 0, 10e-3);  // time constant 100 us
        c.reset();
        c.run(40);
        near("current after two time constants, A", c.current(coil), 0.05 * (1 - std::exp(-2.0)), 2e-5);

        Circuit d;
        const Node supply = d.addNode();
        d.addVoltage(supply, 0, dc(5));
        MotorModel m;
        m.henries = 1e-3; m.inertia = 1e-4; m.friction = 1e-3;
        const Element motor = d.addMotor(supply, 0, m);
        d.setStep(20e-6);
        d.reset();
        near("starts at rest", d.state(motor, 1), 0, 0);
        d.run(50000);
        const double speed = m.torque * 5 / (m.ohms * m.friction + m.torque * m.emf);
        near("steady speed, rad/s", d.state(motor, 1), speed, 1e-6);
        near("steady current, A", d.current(motor), m.friction * speed / m.torque, 1e-7);
    }

    begin("Diode and transistor");
    {
        Circuit c;
        const Node in = c.addNode(), a = c.addNode();
        c.addVoltage(in, 0, dc(5));
        c.addResistor(in, a, 1e3);
        DiodeModel m;
        m.ohms = 0;
        const Element diode = c.addDiode(a, 0, m);
        isTrue("diode settles", c.reset() && c.run(1));
        near("diode current equals the resistor's, A", c.current(diode), (5 - c.voltage(a)) / 1e3, 1e-9);
        near("diode voltage", c.voltage(a), m.emission * 0.025864186 * std::log(c.current(diode) / m.saturation + 1), 1e-7);

        for (const bool pnp : {false, true}) {
            // Common emitter stage with 10 uA into the base, then enough to saturate it.
            Circuit d;
            const Node supply = d.addNode(), base = d.addNode(), out = d.addNode(), drive = d.addNode();
            const double sign = pnp ? -1 : 1;
            TransistorModel t;
            t.pnp = pnp;
            d.addVoltage(supply, 0, dc(sign * 10));
            d.addResistor(supply, out, 1e3);
            const Element v = d.addVoltage(drive, 0, dc(sign * 1));
            d.addResistor(drive, base, 1e4);
            const Element q = d.addTransistor(out, base, 0, t);
            isTrue(pnp ? "PNP settles" : "NPN settles", d.reset() && d.run(1));
            near("gain in the active region", d.terminal(q, 0) / d.terminal(q, 1), 100, 1e-3);
            near("terminal currents add to zero, A", d.terminal(q, 0) + d.terminal(q, 1) + d.terminal(q, 2), 0, 1e-15);
            d.set(v, Param::Value, sign * 5);
            isTrue("saturates", d.run(1) && std::fabs(d.voltage(out)) < 0.2);
        }
    }

    begin("MOSFET");
    for (const bool pChannel : {false, true}) {
        // A load of 100 ohms at the drain, with the gate below the threshold, just above it, and fully on.
        Circuit c;
        const Node supply = c.addNode(), gate = c.addNode(), drain = c.addNode();
        const double sign = pChannel ? -1 : 1;
        MosfetModel m;
        m.pChannel = pChannel;
        const Element rail = c.addVoltage(supply, 0, dc(sign * 5)), drive = c.addVoltage(gate, 0, dc(0));
        c.addResistor(supply, drain, 100);
        const Element q = c.addMosfet(drain, gate, 0, m);
        isTrue(pChannel ? "P-channel settles" : "N-channel settles", c.reset() && c.run(1));
        near("off below the threshold, A", c.current(q), 0, 1e-10);
        c.set(drive, Param::Value, sign * (m.threshold + 0.02));
        c.run(1);
        near("saturated current is k/2 (vgs - vt)^2, A", c.current(q), sign * 0.5 * m.k * 0.02 * 0.02, 1e-9);
        c.set(drive, Param::Value, sign * 4.5);
        c.run(1);
        near("on-resistance at 4.5 V, ohms", c.voltage(drain) / c.current(q), 0.019, 2e-4);
        near("no gate current, A", c.terminal(q, 1), 0, 0);
        near("terminal currents add to zero, A", c.terminal(q, 0) + c.terminal(q, 2), 0, 1e-15);
        c.set(drive, Param::Value, 0);
        c.set(rail, Param::Value, sign * -5);
        c.run(1);
        near("the body diode conducts in reverse, V", c.voltage(drain) * sign, -0.7, 0.1);
    }

    begin("Logic gates");
    for (const GateKind kind : {GateKind::And, GateKind::Or, GateKind::Xor})
        for (const bool invert : {false, true}) {
            Circuit c;
            const Node a = c.addNode(), b = c.addNode(), d = c.addNode(), out = c.addNode();
            const Element in[] = {c.addVoltage(a, 0, dc(0)), c.addVoltage(b, 0, dc(0)), c.addVoltage(d, 0, dc(0))};
            c.addGate(kind, invert, out, {a, b, d});
            c.reset();
            bool ok = true;
            for (int row = 0; row < 8; ++row) {
                for (int i = 0; i < 3; ++i) c.set(in[i], Param::Value, (row >> i & 1) * 5.0);
                ok = c.run(1) && ok;
                const int ones = (row & 1) + (row >> 1 & 1) + (row >> 2 & 1);
                const bool want = (kind == GateKind::And ? ones == 3 : kind == GateKind::Or ? ones > 0 : ones % 2 == 1) != invert;
                ok = ok && std::fabs(c.voltage(out) - (want ? 5 : 0)) < 1e-6;
            }
            isTrue(kind == GateKind::And ? "AND, all rows" : kind == GateKind::Or ? "OR, all rows" : "XOR, all rows", ok);
        }

    begin("A motor bridge that reverses at once");
    {
        // Two upper transistors that limit the current and two lower ones, steered by gates without a delay. While the
        // solution is still being found, both upper ones can be on at their limit, so that nothing holds the voltage of the
        // motor. The leads are short, which makes the leakage look like nothing beside them.
        Circuit c;
        const Node supply = c.addNode(), command = c.addNode(), opposite = c.addNode();
        const Node ends[2] = {c.addNode(), c.addNode()};
        c.addVoltage(supply, 0, dc(6));
        const Element direction = c.addVoltage(command, 0, dc(5));
        c.addGate(GateKind::And, true, opposite, {command});
        MosfetModel upper, lower;
        upper.pChannel = true; upper.threshold = 4; upper.k = 3; upper.ohms = 1e-5;  // 1.5 A at 5 V
        lower.threshold = 1; lower.k = 1; lower.ohms = 1e-5;
        for (int k = 0; k < 2; ++k) {
            const Node gate = c.addNode(), on = k ? opposite : command, off = k ? command : opposite;
            c.addSum(gate, {{supply, 1}, {on, -1}});
            c.addMosfet(ends[k], gate, supply, upper);
            c.addMosfet(ends[k], off, 0, lower);
        }
        MotorModel m;
        m.henries = 1e-3; m.ohms = 2; m.torque = m.emf = 0.03; m.inertia = 2e-6; m.friction = 3e-4;
        const Element motor = c.addMotor(ends[0], ends[1], m);
        c.setStep(10e-6);
        isTrue("starts", c.reset());
        double most = 0;
        for (const double way : {1.0, -1.0, 1.0, -1.0}) {
            c.set(direction, Param::Value, way > 0 ? 5 : 0);
            bool ok = true;
            for (int i = 0; i < 20000 && ok; ++i) { ok = c.run(1); most = std::max(most, std::fabs(c.current(motor))); }
            isTrue(way > 0 ? "runs forward" : "runs in reverse", ok);
            const double amps = c.current(motor), speed = c.state(motor, 1);
            near("steady current, A", amps, m.friction * speed / m.torque, 1e-6);
            near("the motor takes what the bridge gives it, V", c.voltage(ends[0]) - c.voltage(ends[1]), m.ohms * amps + m.emf * speed, 1e-5);
            isTrue("it turns the way it is told", speed * way > 50);
        }
        near("largest current, A", most, 1.5, 0.01);
    }

    begin("Gates with a delay");
    {
        // Three gates in a row after a step in the middle of a time step 500 times longer than a delay.
        const double delays[] = {4e-9, 7e-9, 5e-9};
        for (const double step : {5e-6, 1e-7, 1e-9}) {
            Circuit c;
            const Node in = c.addNode(), high = c.addNode(), out[] = {c.addNode(), c.addNode(), c.addNode()};
            c.addVoltage(high, 0, dc(3.3));
            c.addVoltage(in, 0, {Waveform::Square, 0, 3.3, 100e3, 0.25});  // falls at 2.5 us
            const Element gates[] = {c.addGate(GateKind::And, true, out[0], {in, high, high}, 3.3, delays[0]),
                                     c.addGate(GateKind::And, true, out[1], {out[0], high, high}, 3.3, delays[1]),
                                     c.addGate(GateKind::And, false, out[2], {out[1], high}, 3.3, delays[2])};
            c.setStep(step);
            c.reset();
            isTrue("settles through the chain", c.voltage(out[0]) < 0.1 && c.voltage(out[1]) > 3.2 && c.voltage(out[2]) > 3.2);
            c.run(static_cast<int>(std::lround(5e-6 / step)));
            double due = 2.5e-6;
            for (int i = 0; i < 3; ++i) near("each gate adds its own delay, s", c.state(gates[i], 1), due += delays[i], 1e-13);
        }

        // A ring of three inverters turns over every three delays.
        Circuit ring;
        const Node a = ring.addNode(), b = ring.addNode(), d = ring.addNode();
        const Element first = ring.addGate(GateKind::And, true, a, {d}, 5, 10e-9);
        ring.addGate(GateKind::And, true, b, {a}, 5, 10e-9);
        ring.addGate(GateKind::And, true, d, {b}, 5, 10e-9);
        ring.setStep(1e-9);
        ring.reset();
        ring.run(100);
        const double before = ring.state(first, 1);
        while (ring.state(first, 1) == before) ring.run(1);
        near("half a period of a ring, s", ring.state(first, 1) - before, 30e-9, 1e-12);

        // A pulse shorter than the delay is lost, and a longer one comes out as long as it went in.
        for (const double width : {4e-9, 9e-9}) {
            Circuit c;
            const Node in = c.addNode(), q = c.addNode();
            c.addVoltage(in, 0, {Waveform::Square, 0, 5, 10e6, width * 10e6});
            const Element gate = c.addGate(GateKind::Or, false, q, {in}, 5, 6e-9);
            c.setStep(0.5e-9);
            c.reset(99.5e-9);
            double rose = 0, fell = 0;
            for (int i = 0; i < 80; ++i) { c.run(1); (c.state(gate) > 0 ? rose : fell) = c.state(gate, 1); }
            near("length of the pulse that comes out, s", rose > 0 ? fell - rose : 0, width > 6e-9 ? width : 0, 1e-12);
        }

        // Two NAND gates that hold each other are a latch.
        Circuit latch;
        const Node set = latch.addNode(), clear = latch.addNode(), q = latch.addNode(), nq = latch.addNode();
        const Element nSet = latch.addVoltage(set, 0, dc(5)), nClear = latch.addVoltage(clear, 0, dc(5));
        latch.addGate(GateKind::And, true, q, {set, nq}, 5, 4e-9, true);
        latch.addGate(GateKind::And, true, nq, {clear, q}, 5, 4e-9);
        latch.reset();
        near("a latch starts as it is told to, V", latch.voltage(q), 5, 1e-6);
        const auto pulse = [&](Element input) { latch.set(input, Param::Value, 0); latch.run(1); latch.set(input, Param::Value, 5); latch.run(1); return latch.voltage(q); };
        near("cleared, V", pulse(nClear), 0, 1e-6);
        near("set, V", pulse(nSet), 5, 1e-6);
    }

    begin("Comparator and current source");
    {
        // A current into 330 kohm and 150 pF stops, and the voltage falls from 1.98 V to 0.6 V.
        const double tau = 330e3 * 150e-12, fall = tau * std::log(1.98 / 0.6);
        for (const double step : {1e-6, 1e-7, 2e-8}) {
            Circuit c;
            const Node v = c.addNode(), ref = c.addNode(), out = c.addNode();
            const Element light = c.addCurrent(0, v, dc(6e-6));
            c.addResistor(v, 0, 330e3);
            c.addCapacitor(v, 0, 150e-12, 1.98);
            c.addVoltage(ref, 0, dc(0.6));
            ComparatorModel m;
            m.high = 3.3; m.delay = 55e-9;
            const Element compare = c.addComparator(v, ref, out, m);
            c.setStep(step);
            c.reset();
            c.run(20);
            near("holds the voltage of the current, V", c.voltage(v), 1.98, 1e-6);
            near("output high, V", c.voltage(out), 3.3, 1e-6);
            const double dark = c.time();
            c.set(light, Param::Value, 0);
            while (c.state(compare) > 0 && c.time() < 1e-3) c.run(1);
            // A step of 1 us is a fiftieth of the time constant, and the rule is of second order.
            near("falls to the threshold and waits for the delay, s", c.state(compare, 1) - dark, fall + 55e-9, step > 5e-7 ? 5e-8 : 1e-9);
        }

        Circuit c;
        const Node in = c.addNode(), out = c.addNode();
        const Element drive = c.addVoltage(in, 0, dc(0));
        ComparatorModel m;
        m.hysteresis = 0.2; m.offset = 0.05;
        c.addComparator(in, 0, out, m);
        c.reset();
        const auto level = [&](double v) { c.set(drive, Param::Value, v); c.run(2); return c.voltage(out) > 2.5; };
        isTrue("hysteresis and offset: low below the upper point", !level(0.04));
        isTrue("high above it", level(0.06));
        isTrue("still high above the lower point", level(-0.14));
        isTrue("low below it", !level(-0.16));

        Circuit bad;
        const Node n = bad.addNode();
        isTrue("a negative delay is refused", bad.addGate(GateKind::And, false, n, {n}, 5, -1e-9) < 0);
    }

    begin("555 timer");
    {
        // One-shot: 1 kohm and 10 uF. The trigger is pulled low for 1 ms, and the pulse lasts RC ln 3.
        Circuit c;
        const Node vcc = c.addNode(), trigger = c.addNode(), out = c.addNode(), control = c.addNode(), timing = c.addNode();
        c.addVoltage(vcc, 0, dc(5));
        const Element drive = c.addVoltage(trigger, 0, dc(5));
        c.addResistor(vcc, timing, 1e3);
        c.addCapacitor(timing, 0, 10e-6);
        const Element timer = c.addTimer({0, trigger, out, vcc, control, timing, timing, vcc});
        c.reset();
        c.run(400);
        near("rests low", c.voltage(out), 0, 1e-3);
        near("control pin at two thirds of the supply", c.voltage(control), 10 / 3.0, 1e-7);
        const double start = c.time(), held = c.voltage(timing);  // the discharge transistor leaves a little charge
        c.set(drive, Param::Value, 0);
        c.run(200);
        near("output high, V", c.voltage(out), 5, 1e-3);
        c.set(drive, Param::Value, 5);
        while (c.state(timer) > 0 && c.time() < 0.1) c.run(1);
        near("pulse length, s", c.time() - start, 1e-2 * std::log((5 - held) / (5 / 3.0)), 6e-6);

        // Free-running, 10 kohm, 47 kohm and 100 nF.
        Circuit d;
        const Node v = d.addNode(), dis = d.addNode(), cap = d.addNode(), q = d.addNode(), ctl = d.addNode(), reset = d.addNode();
        d.addVoltage(v, 0, dc(5));
        const Element resetPin = d.addVoltage(reset, 0, dc(5));
        d.addResistor(v, dis, 1e4);
        d.addResistor(dis, cap, 47e3);
        d.addCapacitor(cap, 0, 100e-9);
        const Element t = d.addTimer({0, cap, q, reset, ctl, cap, dis, v});
        d.reset();
        d.run(4000);
        double rises[2] = {0, 0}, high = 0;
        for (int k = 0; k < 2; ++k) {
            while (d.state(t) > 0) d.run(1);
            while (!(d.state(t) > 0)) d.run(1);
            rises[k] = d.time();
        }
        while (d.state(t) > 0) d.run(1);
        high = d.time() - rises[1];
        near("period, s", rises[1] - rises[0], (1e4 + 2 * 47e3) * 100e-9 * std::log(2.0), 8e-6);
        near("time high, s", high, (1e4 + 47e3) * 100e-9 * std::log(2.0), 8e-6);
        d.set(resetPin, Param::Value, 0);
        d.run(2000);
        near("held low by its reset pin, V", d.voltage(q), 0, 1e-3);
    }

    begin("A product: v' = -v^2 / 10 has the solution 1 / (1/v0 + t/10)");
    {
        Circuit c;
        const Node v = c.addNode(), square = c.addNode();
        c.addProduct(square, v, v, 0.1);
        c.addIntegral(v, {{square, -1000}}, 8);
        c.reset();
        near("square at the start, V", c.voltage(square), 6.4, 1e-9);
        c.run(2000);
        near("after 10 ms, V", c.voltage(v), 1 / (1 / 8.0 + 1000 * c.time() / 10), 1e-5);
        isTrue("a gain that is not a number", c.addProduct(v, v, v, NAN) == -1);
    }

    begin("The noise of a resistor on a capacitor is kT/C, whatever the resistor and the step");
    for (const double ohms : {1e3, 1e4})
        for (const double step : {1e-6, 5e-6}) {
            // The noise is made 1e12 times stronger in power, so that it is far above the solver's tolerance.
            const double farads = 1e-7, kT = 1.380649e-23 * 300 * 1e12;
            Circuit c;
            const Node v = c.addNode();
            c.set(c.addResistor(v, 0, ohms), Param::Noise, std::sqrt(4 * kT / ohms));
            c.addCapacitor(v, 0, farads);
            c.setStep(step);
            c.reset();
            const int count = static_cast<int>(3000 * ohms * farads / step);
            double sum = 0;
            for (int i = 0; i < count; ++i) { c.run(1); sum += c.voltage(v) * c.voltage(v); }
            near("rms, relative to theory", std::sqrt(sum / count / (kT / farads)), 1, 0.05);
        }

    begin("The noise of an op amp makes an integrator walk at random");
    {
        // The output is the noise itself plus its integral, whose variance after a time t is t / 2 times the square of (density / RC).
        const double density = 1e-5, rc = 1e-4, t = 20e-3, step = 5e-6;
        double sum = 0;
        for (std::uint32_t seed = 1; seed <= 200; ++seed) {
            Circuit c;
            const Node minus = c.addNode(), out = c.addNode();
            c.addResistor(minus, 0, 1e3);
            c.addCapacitor(minus, out, 1e-7);
            c.set(c.addOpAmp(0, minus, out), Param::Noise, density);
            c.setSeed(seed);
            c.setStep(step);
            c.reset();
            c.run(4000);
            sum += c.voltage(out) * c.voltage(out);
        }
        near("rms, relative to theory", std::sqrt(sum / 200 / (density * density * (t / 2 / (rc * rc) + 1 / (2 * step)))), 1, 0.12);
    }

    begin("Mistakes are reported");
    {
        Circuit c;
        const Node a = c.addNode();
        c.addVoltage(a, 0, dc(5));
        c.addVoltage(a, 0, dc(3));
        isTrue("two sources across one node", !c.reset() && !c.error().empty());
        isTrue("zero ohms", c.addResistor(a, 0, 0) == -1);
        isTrue("unknown node", c.addResistor(a, 99, 1) == -1);
        Circuit d;
        const Node x = d.addNode(), y = d.addNode();
        d.addVoltage(x, 0, dc(5));
        d.addResistor(x, 0, 1e3);
        isTrue("an unconnected node is allowed", d.reset() && d.run(10) && d.voltage(y) == 0);
        // The solver lends conductance to a matrix that it cannot solve, but not to the answer.
        Circuit e;
        const Node p = e.addNode(), q = e.addNode(), r = e.addNode(), diode = e.addNode();
        e.addVoltage(diode, 0, dc(5));
        e.addDiode(diode, 0);
        e.addResistor(p, q, 1e-8);
        e.addResistor(q, r, 1e-8);
        isTrue("parts that nothing holds beside a diode", !e.reset() && e.error().find("no unique solution") != std::string::npos);
    }

    if (failures) std::printf("%d check(s) failed\n", failures); else std::printf("all checks passed\n");
    return failures ? 1 : 0;
}
