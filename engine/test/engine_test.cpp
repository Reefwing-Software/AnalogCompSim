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
    }

    if (failures) std::printf("%d check(s) failed\n", failures); else std::printf("all checks passed\n");
    return failures ? 1 : 0;
}
