// Plain C interface to the engine, called by engine/js/engine.mjs.
#include "acs/circuit.hpp"

#include <emscripten/emscripten.h>

using namespace acs;

static Waveform waveform(int kind, double offset, double amplitude, double hertz, double shape) {
    return {kind == 1 ? Waveform::Sine : kind == 2 ? Waveform::Square : Waveform::DC, offset, amplitude, hertz, shape};
}

extern "C" {
EMSCRIPTEN_KEEPALIVE Circuit* acs_new() { return new Circuit(); }
EMSCRIPTEN_KEEPALIVE void acs_delete(Circuit* c) { delete c; }
EMSCRIPTEN_KEEPALIVE int acs_node(Circuit* c) { return c->addNode(); }
EMSCRIPTEN_KEEPALIVE int acs_resistor(Circuit* c, int a, int b, double ohms) { return c->addResistor(a, b, ohms); }
EMSCRIPTEN_KEEPALIVE int acs_switch(Circuit* c, int a, int b, int closed) { return c->addSwitch(a, b, closed != 0); }
EMSCRIPTEN_KEEPALIVE int acs_capacitor(Circuit* c, int a, int b, double farads, double volts0) { return c->addCapacitor(a, b, farads, volts0); }
EMSCRIPTEN_KEEPALIVE int acs_voltage(Circuit* c, int a, int b, int kind, double offset, double amplitude, double hertz, double shape) {
    return c->addVoltage(a, b, waveform(kind, offset, amplitude, hertz, shape));
}
EMSCRIPTEN_KEEPALIVE int acs_current_source(Circuit* c, int from, int to, int kind, double offset, double amplitude, double hertz, double shape) {
    return c->addCurrent(from, to, waveform(kind, offset, amplitude, hertz, shape));
}
EMSCRIPTEN_KEEPALIVE int acs_opamp(Circuit* c, int plus, int minus, int out, double gain, double bandwidth, double slew,
                                   double maxOut, double minOut, double offset, double outputOhms) {
    OpAmpModel m;
    m.gain = gain; m.bandwidth = bandwidth; m.slew = slew;
    m.maxOut = maxOut; m.minOut = minOut; m.offset = offset; m.outputOhms = outputOhms;
    return c->addOpAmp(plus, minus, out, m);
}
EMSCRIPTEN_KEEPALIVE int acs_inductor(Circuit* c, int a, int b, double henries, double amps0) { return c->addInductor(a, b, henries, amps0); }
EMSCRIPTEN_KEEPALIVE int acs_diode(Circuit* c, int anode, int cathode, double saturation, double emission, double ohms) {
    DiodeModel m;
    m.saturation = saturation; m.emission = emission; m.ohms = ohms;
    return c->addDiode(anode, cathode, m);
}
EMSCRIPTEN_KEEPALIVE int acs_transistor(Circuit* c, int collector, int base, int emitter, int pnp, double beta, double reverseBeta, double saturation) {
    TransistorModel m;
    m.pnp = pnp != 0; m.beta = beta; m.reverseBeta = reverseBeta; m.saturation = saturation;
    return c->addTransistor(collector, base, emitter, m);
}
EMSCRIPTEN_KEEPALIVE int acs_mosfet(Circuit* c, int drain, int gate, int source, int pChannel, double threshold, double k, double ohms, double saturation) {
    MosfetModel m;
    m.pChannel = pChannel != 0; m.threshold = threshold; m.k = k; m.ohms = ohms; m.saturation = saturation;
    return c->addMosfet(drain, gate, source, m);
}
EMSCRIPTEN_KEEPALIVE int acs_motor(Circuit* c, int a, int b, double henries, double ohms, double torque, double emf,
                                   double inertia, double friction, double amps0, double speed0) {
    MotorModel m;
    m.henries = henries; m.ohms = ohms; m.torque = torque; m.emf = emf; m.inertia = inertia; m.friction = friction;
    return c->addMotor(a, b, m, amps0, speed0);
}
EMSCRIPTEN_KEEPALIVE int acs_gate(Circuit* c, int kind, int invert, int out, const int* inputs, int count, double high, double delay, int on) {
    return c->addGate(kind == 1 ? GateKind::Or : kind == 2 ? GateKind::Xor : GateKind::And, invert != 0, out, std::vector<Node>(inputs, inputs + count), high, delay, on != 0);
}
EMSCRIPTEN_KEEPALIVE int acs_comparator(Circuit* c, int plus, int minus, int out, double high, double delay, double hysteresis, double offset, int on) {
    ComparatorModel m;
    m.high = high; m.delay = delay; m.hysteresis = hysteresis; m.offset = offset;
    return c->addComparator(plus, minus, out, m, on != 0);
}
EMSCRIPTEN_KEEPALIVE int acs_timer(Circuit* c, const int* pins, int on) { return c->addTimer(std::vector<Node>(pins, pins + 8), on != 0); }
EMSCRIPTEN_KEEPALIVE int acs_block(Circuit* c, int integral, int out, const int* nodes, const double* gains, int count, double volts0) {
    std::vector<WeightedInput> inputs;
    for (int i = 0; i < count; ++i) inputs.push_back({nodes[i], gains[i]});
    return integral ? c->addIntegral(out, inputs, volts0) : c->addSum(out, inputs);
}
EMSCRIPTEN_KEEPALIVE int acs_product(Circuit* c, int out, int a, int b, double gain) { return c->addProduct(out, a, b, gain); }
EMSCRIPTEN_KEEPALIVE int acs_set(Circuit* c, int element, int param, double value) { return c->set(element, static_cast<Param>(param), value); }
EMSCRIPTEN_KEEPALIVE void acs_seed(Circuit* c, unsigned seed) { c->setSeed(seed); }
EMSCRIPTEN_KEEPALIVE int acs_set_step(Circuit* c, double seconds) { return c->setStep(seconds); }
EMSCRIPTEN_KEEPALIVE int acs_reset(Circuit* c, double time) { return c->reset(time); }

// Runs `samples` groups of `stride` steps. After each group, writes the time and then each probed
// node voltage to `out`. Returns the number of complete samples; fewer than asked means an error.
EMSCRIPTEN_KEEPALIVE int acs_run(Circuit* c, int samples, int stride, const int* probes, int probeCount, double* out) {
    for (int s = 0; s < samples; ++s) {
        if (!c->run(stride)) return s;
        *out++ = c->time();
        for (int p = 0; p < probeCount; ++p) *out++ = c->voltage(probes[p]);
    }
    return samples;
}
EMSCRIPTEN_KEEPALIVE double acs_time(Circuit* c) { return c->time(); }
EMSCRIPTEN_KEEPALIVE double acs_voltage_at(Circuit* c, int node) { return c->voltage(node); }
EMSCRIPTEN_KEEPALIVE double acs_current(Circuit* c, int element) { return c->current(element); }
EMSCRIPTEN_KEEPALIVE double acs_terminal(Circuit* c, int element, int k) { return c->terminal(element, k); }
EMSCRIPTEN_KEEPALIVE double acs_state(Circuit* c, int element, int k) { return c->state(element, k); }
EMSCRIPTEN_KEEPALIVE int acs_unknowns(Circuit* c) { return c->unknowns(); }
EMSCRIPTEN_KEEPALIVE const char* acs_error(Circuit* c) { return c->error().c_str(); }
}
