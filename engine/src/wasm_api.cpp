// Plain C interface to the engine, called by engine/js/engine.mjs.
#include "acs/circuit.hpp"

#include <emscripten/emscripten.h>

using namespace acs;

extern "C" {
EMSCRIPTEN_KEEPALIVE Circuit* acs_new() { return new Circuit(); }
EMSCRIPTEN_KEEPALIVE void acs_delete(Circuit* c) { delete c; }
EMSCRIPTEN_KEEPALIVE int acs_node(Circuit* c) { return c->addNode(); }
EMSCRIPTEN_KEEPALIVE int acs_resistor(Circuit* c, int a, int b, double ohms) { return c->addResistor(a, b, ohms); }
EMSCRIPTEN_KEEPALIVE int acs_switch(Circuit* c, int a, int b, int closed) { return c->addSwitch(a, b, closed != 0); }
EMSCRIPTEN_KEEPALIVE int acs_capacitor(Circuit* c, int a, int b, double farads, double volts0) { return c->addCapacitor(a, b, farads, volts0); }
EMSCRIPTEN_KEEPALIVE int acs_voltage(Circuit* c, int a, int b, int kind, double offset, double amplitude, double hertz, double shape) {
    Waveform w;
    w.kind = kind == 1 ? Waveform::Sine : kind == 2 ? Waveform::Square : Waveform::DC;
    w.offset = offset; w.amplitude = amplitude; w.hertz = hertz; w.shape = shape;
    return c->addVoltage(a, b, w);
}
EMSCRIPTEN_KEEPALIVE int acs_opamp(Circuit* c, int plus, int minus, int out, double gain, double bandwidth, double slew,
                                   double maxOut, double minOut, double offset, double outputOhms) {
    OpAmpModel m;
    m.gain = gain; m.bandwidth = bandwidth; m.slew = slew;
    m.maxOut = maxOut; m.minOut = minOut; m.offset = offset; m.outputOhms = outputOhms;
    return c->addOpAmp(plus, minus, out, m);
}
EMSCRIPTEN_KEEPALIVE int acs_block(Circuit* c, int integral, int out, const int* nodes, const double* gains, int count, double volts0) {
    std::vector<WeightedInput> inputs;
    for (int i = 0; i < count; ++i) inputs.push_back({nodes[i], gains[i]});
    return integral ? c->addIntegral(out, inputs, volts0) : c->addSum(out, inputs);
}
EMSCRIPTEN_KEEPALIVE int acs_set(Circuit* c, int element, int param, double value) { return c->set(element, static_cast<Param>(param), value); }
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
EMSCRIPTEN_KEEPALIVE double acs_state(Circuit* c, int element) { return c->state(element); }
EMSCRIPTEN_KEEPALIVE int acs_unknowns(Circuit* c) { return c->unknowns(); }
EMSCRIPTEN_KEEPALIVE const char* acs_error(Circuit* c) { return c->error().c_str(); }
}
