#include "acs/circuit.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <map>

namespace acs {
namespace {
constexpr double kPi = 3.14159265358979323846;
constexpr double kGmin = 1e-12;          // siemens from every node to ground, so an unconnected node is defined
constexpr double kSwitchOn = 0.1;        // ohms
constexpr double kSwitchOff = 1e9;       // ohms
constexpr double kPinRate = 1e9;         // 1/s; holds capacitor voltages while the circuit settles
constexpr double kStartRate = 1e10;      // 1/s; holds every state when a circuit starts without settling
constexpr double kClampKnee = 0.05;      // volts past the clamp at which the clamp balances full slew
constexpr double kVoltTol = 1e-8, kAmpTol = 1e-11, kRelTol = 1e-8;
constexpr double kRounding = 1e-14;       // volts by which rounding can blur the charge of a capacitor between two iterations
constexpr double kThermal = 0.025864186;  // volts, kT/q at 27 degrees C as in SPICE
constexpr double kLogicOhms = 50.0;       // output resistance of a gate or timer
constexpr double kGateKnee = 0.02;        // half-width of a gate's threshold, as a fraction of its high level
constexpr double kDividerOhms = 5e3;      // each of the three resistors in a 555
constexpr double kDischargeOhms = 10.0;
constexpr double kTimerReset = 0.7;       // volts
constexpr double kEventStep = 1.0 / 256;  // fraction of a step to which a timer's switching is located
constexpr double kFloatingHelp = 1e-6;    // siemens lent to every node when an iteration leaves some with nothing to hold them
constexpr double kDelayStep = 1.0 / 64;   // fraction of the shortest delay to which a change at an input is located
constexpr double kOpAmpJump = 0.25;       // volts an op amp may move beyond its present slope before a step is halved
constexpr double kOpAmpStep = 0.25;       // smallest step for that, as a fraction of the time constant of its unity gain
constexpr double kJunctionAmps = 1e3;     // no iteration looks at a junction carrying more than this
constexpr int kMaxIterations = 80;
constexpr int kMaxHalvings = 14;
const double kGamma = 2.0 - std::sqrt(2.0);  // makes both TR-BDF2 stages share one matrix
}  // namespace

Node Circuit::addNode() { ready_ = false; return nodes_++; }

bool Circuit::fail(const std::string& message) { error_ = message; return false; }

Element Circuit::add(Part part) {
    bool ok = validNode(part.a) && validNode(part.b) && validNode(part.c);
    for (const auto& in : part.inputs) ok = ok && validNode(in.node) && std::isfinite(in.gain);
    for (Node n : part.pins) ok = ok && validNode(n);
    if (!ok) { fail("An element refers to a node that does not exist."); return -1; }
    ready_ = false;
    parts_.push_back(std::move(part));
    return static_cast<Element>(parts_.size()) - 1;
}

Element Circuit::addResistor(Node a, Node b, double ohms) {
    if (!(ohms > 0.0) || !std::isfinite(ohms)) { fail("A resistor must be greater than zero ohms."); return -1; }
    Part p{Kind::Resistor}; p.a = a; p.b = b; p.value = ohms;
    return add(std::move(p));
}
Element Circuit::addSwitch(Node a, Node b, bool closed) {
    Part p{Kind::Switch}; p.a = a; p.b = b; p.value = closed ? kSwitchOn : kSwitchOff;
    return add(std::move(p));
}
Element Circuit::addCapacitor(Node a, Node b, double farads, double initialVolts) {
    if (!(farads > 0.0) || !std::isfinite(farads)) { fail("A capacitor must be greater than zero farads."); return -1; }
    Part p{Kind::Capacitor}; p.a = a; p.b = b; p.value = farads; p.initial = initialVolts;
    return add(std::move(p));
}
Element Circuit::addVoltage(Node plus, Node minus, const Waveform& wave) {
    if (wave.kind != Waveform::DC && !(wave.hertz > 0.0)) { fail("A periodic source needs a frequency above zero."); return -1; }
    Part p{Kind::Voltage}; p.a = plus; p.b = minus; p.wave = wave;
    return add(std::move(p));
}
Element Circuit::addCurrent(Node from, Node to, const Waveform& wave) {
    if (wave.kind != Waveform::DC && !(wave.hertz > 0.0)) { fail("A periodic source needs a frequency above zero."); return -1; }
    Part p{Kind::Current}; p.a = from; p.b = to; p.wave = wave;
    return add(std::move(p));
}
Element Circuit::addOpAmp(Node plus, Node minus, Node out, const OpAmpModel& m) {
    if (!(m.gain > 1.0 && m.bandwidth > 0.0 && m.slew > 0.0 && m.maxOut > m.minOut && m.outputOhms >= 0.0)) {
        fail("An op amp model value is out of range.");
        return -1;
    }
    Part p{Kind::OpAmp}; p.a = plus; p.b = minus; p.c = out; p.op = m;
    return add(std::move(p));
}
Element Circuit::addSum(Node out, const std::vector<WeightedInput>& inputs) {
    Part p{Kind::Sum}; p.a = out; p.inputs = inputs;
    return add(std::move(p));
}
Element Circuit::addIntegral(Node out, const std::vector<WeightedInput>& inputs, double initialVolts) {
    Part p{Kind::Integral}; p.a = out; p.inputs = inputs; p.initial = initialVolts;
    return add(std::move(p));
}
Element Circuit::addProduct(Node out, Node a, Node b, double gain) {
    if (!std::isfinite(gain)) { fail("The gain of a product must be a finite number."); return -1; }
    Part p{Kind::Product}; p.a = out; p.b = a; p.c = b; p.value = gain;
    return add(std::move(p));
}

Element Circuit::addInductor(Node a, Node b, double henries, double initialAmps) {
    if (!(henries > 0.0) || !std::isfinite(henries)) { fail("An inductor must be greater than zero henries."); return -1; }
    Part p{Kind::Inductor}; p.a = a; p.b = b; p.value = henries; p.initial = initialAmps;
    return add(std::move(p));
}
Element Circuit::addDiode(Node anode, Node cathode, const DiodeModel& m) {
    if (!(m.saturation > 0.0 && m.emission > 0.0 && m.ohms >= 0.0)) { fail("A diode model value is out of range."); return -1; }
    if (!validNode(anode) || !validNode(cathode)) { fail("An element refers to a node that does not exist."); return -1; }
    Part p{Kind::Diode}; p.a = anode; p.b = cathode; p.diode = m;
    p.c = m.ohms > 0.0 ? addNode() : anode;  // the junction side of the series resistor
    return add(std::move(p));
}
Element Circuit::addTransistor(Node collector, Node base, Node emitter, const TransistorModel& m) {
    if (!(m.saturation > 0.0 && m.beta > 0.0 && m.reverseBeta > 0.0)) { fail("A transistor model value is out of range."); return -1; }
    Part p{Kind::Transistor}; p.a = collector; p.b = base; p.c = emitter; p.bjt = m;
    return add(std::move(p));
}
Element Circuit::addMosfet(Node drain, Node gate, Node source, const MosfetModel& m) {
    if (!(m.k > 0.0 && m.ohms >= 0.0 && m.saturation > 0.0) || !std::isfinite(m.threshold)) { fail("A MOSFET model value is out of range."); return -1; }
    if (!validNode(drain) || !validNode(gate) || !validNode(source)) { fail("An element refers to a node that does not exist."); return -1; }
    Part p{Kind::Mosfet}; p.a = drain; p.b = gate; p.c = source; p.mos = m;
    p.inner = m.ohms > 0.0 ? addNode() : drain;
    return add(std::move(p));
}
Element Circuit::addMotor(Node a, Node b, const MotorModel& m, double initialAmps, double initialSpeed) {
    if (!(m.henries > 0.0 && m.ohms > 0.0 && m.inertia > 0.0 && m.friction >= 0.0) || !std::isfinite(m.torque) || !std::isfinite(m.emf)) {
        fail("A motor model value is out of range.");
        return -1;
    }
    Part p{Kind::Motor}; p.a = a; p.b = b; p.motor = m; p.initial = initialAmps; p.initial2 = initialSpeed;
    return add(std::move(p));
}
Element Circuit::addGate(GateKind kind, bool invert, Node out, const std::vector<Node>& inputs, double high, double delay, bool initiallyOn) {
    if (inputs.empty() || !(high > 0.0)) { fail("A gate needs an input and a high level above zero."); return -1; }
    if (!(delay >= 0.0) || !std::isfinite(delay)) { fail("A delay cannot be negative."); return -1; }
    Part p{Kind::Gate}; p.a = out; p.gate = kind; p.invert = invert; p.pins = inputs; p.value = high;
    p.event = delay > 0.0; p.delay = delay; p.initial = initiallyOn ? 1.0 : 0.0;
    return add(std::move(p));
}
Element Circuit::addComparator(Node plus, Node minus, Node out, const ComparatorModel& m, bool initiallyOn) {
    if (!(m.high > 0.0 && m.delay >= 0.0 && m.hysteresis >= 0.0) || !std::isfinite(m.delay) || !std::isfinite(m.offset)) {
        fail("A comparator model value is out of range.");
        return -1;
    }
    Part p{Kind::Comparator}; p.a = out; p.b = plus; p.c = minus; p.value = m.high;
    p.event = true; p.delay = m.delay; p.op.offset = m.offset; p.hysteresis = m.hysteresis; p.initial = initiallyOn ? 1.0 : 0.0;
    return add(std::move(p));
}
Element Circuit::addTimer(const std::vector<Node>& pins, bool initiallyOn) {
    if (pins.size() != 8) { fail("A timer has eight pins."); return -1; }
    Part p{Kind::Timer}; p.pins = pins; p.initial = initiallyOn ? 1.0 : 0.0;
    return add(std::move(p));
}

bool Circuit::setStep(double seconds) {
    if (!(seconds > 0.0) || !std::isfinite(seconds)) return fail("The time step must be greater than zero.");
    step_ = seconds;
    origin_ = time_;
    count_ = 0;
    return true;
}

bool Circuit::set(Element e, Param param, double value) {
    if (e < 0 || e >= static_cast<Element>(parts_.size())) return fail("There is no such element.");
    if (!std::isfinite(value)) return fail("A value must be a finite number.");
    Part& p = parts_[static_cast<size_t>(e)];
    const int input = static_cast<int>(param) - static_cast<int>(Param::Gain0);
    if (input >= 0) {
        if (input >= static_cast<int>(p.inputs.size())) return fail("That block has no such input.");
        p.inputs[static_cast<size_t>(input)].gain = value;
    } else if (param == Param::Value && (p.kind == Kind::Resistor || p.kind == Kind::Capacitor || p.kind == Kind::Inductor)) {
        if (!(value > 0.0)) return fail("A resistor, capacitor or inductor value must be greater than zero.");
        p.value = value;
    } else if (param == Param::Closed && p.kind == Kind::Switch) {
        p.value = value != 0.0 ? kSwitchOn : kSwitchOff;
    } else if (param == Param::InitialVolts && (p.kind == Kind::Capacitor || p.kind == Kind::Integral || p.kind == Kind::Inductor || p.kind == Kind::Motor)) {
        p.initial = value;
        return true;
    } else if (param == Param::Noise && (p.kind == Kind::OpAmp || p.kind == Kind::Resistor)) {
        if (value < 0.0) return fail("A noise density cannot be negative.");
        p.noise = value;
        if (value == 0.0) p.noiseNow = 0.0;
        noisy_ = noisy_ || value > 0.0;
        return true;
    } else if (param == Param::Offset && p.kind == Kind::OpAmp) {
        p.op.offset = value;
    } else if ((param == Param::Offset || param == Param::Value) && (p.kind == Kind::Voltage || p.kind == Kind::Current)) {
        p.wave.offset = value;
    } else if (param == Param::Amplitude && (p.kind == Kind::Voltage || p.kind == Kind::Current)) {
        p.wave.amplitude = value;
    } else if (param == Param::Hertz && (p.kind == Kind::Voltage || p.kind == Kind::Current) && value > 0.0) {
        p.wave.hertz = value;
    } else {
        return fail("That element does not have that parameter.");
    }
    luValid_ = false;
    restart_ = true;
    return true;
}

double Circuit::source(const Waveform& w) const {
    switch (w.kind) {
        case Waveform::DC: return w.offset;
        case Waveform::Sine: return w.offset + w.amplitude * std::sin(2.0 * kPi * w.hertz * sourceTime_ + w.shape);
        case Waveform::Square: {
            // Read inside the step, so a step that ends or starts on an edge sees the correct side of it.
            const double cycles = edgeProbe_ * w.hertz;
            return w.offset + (cycles - std::floor(cycles) < w.shape ? w.amplitude : 0.0);
        }
    }
    return 0.0;
}

double Circuit::nextEdge(double from, double to) const {
    const double margin = 1e-9 * step_;
    double edge = to;
    for (const auto& p : parts_) {
        if ((p.kind != Kind::Voltage && p.kind != Kind::Current) || p.wave.kind != Waveform::Square) continue;
        const double start = std::floor(from * p.wave.hertz);
        for (double k = start; k <= start + 1.0; k += 1.0)
            for (double part : {0.0, p.wave.shape}) {
                const double t = (k + part) / p.wave.hertz;
                if (t > from + margin && t < edge) edge = t;
            }
    }
    return edge > to - margin ? to : edge;
}

void Circuit::jacobian(int row, int col, double v) {
    if (row < 0 || col < 0) return;
    if (recording_) { pattern_.emplace_back(row, col); return; }
    values_[static_cast<size_t>(slots_[cursor_++])] += v;
}

void Circuit::linear(int row, int col, double v) {
    if (row < 0 || col < 0) return;
    if (!recording_) f_[static_cast<size_t>(row)] += v * x_[static_cast<size_t>(col)];
    jacobian(row, col, v);
}

// A conductance between two nodes. The current comes from the difference in voltage, so the same number leaves one node and
// enters the other. Added up term by term, the rounding beside a small resistance would hide the few nanoamperes of a
// junction that is off, and the iteration would not settle.
void Circuit::conductance(int a, int b, double g) {
    if (!recording_) {
        const double amps = g * (at(a) - at(b));
        residual(a, amps); residual(b, -amps);
    }
    jacobian(a, a, g); jacobian(b, b, g); jacobian(a, b, -g); jacobian(b, a, -g);
}

// Current and slope of a junction. A large jump in voltage is shortened, because the exponential would overflow; the
// result is then a straight line from the shortened point, and `limited_` keeps the iteration going.
Circuit::Junction Circuit::junction(double volts, double& last, double saturation, double scale) {
    const double critical = scale * std::log(scale / (std::sqrt(2.0) * saturation));
    double v = volts;
    if (v > critical && std::fabs(v - last) > 2.0 * scale) {
        if (last > 0.0) {
            const double grow = 1.0 + (v - last) / scale;
            v = grow > 0.0 ? last + scale * std::log(grow) : critical;
        } else {
            v = scale * std::log(v / scale);
        }
        limited_ = true;
    }
    // Coming back from too high a voltage takes one iteration per `scale`, so do not go there.
    const double highest = scale * std::log(kJunctionAmps / saturation);
    if (v > highest) { v = highest; limited_ = true; }
    last = v;
    const double e = std::exp(v / scale), g = saturation * e / scale + kGmin;
    return {saturation * (e - 1.0) + kGmin * v + g * (volts - v), g};
}

// Voltages are from the source. The channel is symmetrical, so with the drain below the source the two change places.
Circuit::Channel Circuit::channel(const MosfetModel& m, double gate, double drain) {
    if (drain < 0.0) {
        const Channel c = channel(m, gate - drain, -drain);
        return {-c.amps, -c.byGate, c.byGate + c.byDrain};
    }
    const double over = gate - m.threshold;
    if (over <= 0.0) return {0.0, 0.0, 0.0};
    if (drain >= over) return {0.5 * m.k * over * over, m.k * over, 0.0};
    return {m.k * (over - 0.5 * drain) * drain, m.k * drain, m.k * (over - drain)};
}

bool Circuit::timerWants(const Part& p) const {
    const auto pin = [&](size_t k) { return at(p.pins[k - 1] - 1); };
    const double ground = pin(1), upper = pin(5) - ground;
    if (pin(4) - ground < kTimerReset) return false;
    if (pin(2) - ground < 0.5 * upper) return true;
    if (pin(6) - ground > upper) return false;
    return p.on;
}
bool Circuit::timersChange() const {
    for (const Part& p : parts_)
        if (p.kind == Kind::Timer && timerWants(p) != p.on) return true;
    return false;
}
void Circuit::switchTimers() {
    for (Part& p : parts_)
        if (p.kind == Kind::Timer) p.on = timerWants(p);
    luValid_ = false;
    restart_ = true;
}

// What the inputs of a comparator or a delayed gate ask its output to be.
bool Circuit::asksFor(const Part& p) const {
    if (p.kind == Kind::Comparator) {
        const double over = at(p.b - 1) - at(p.c - 1) + p.op.offset, half = 0.5 * p.hysteresis;
        return p.seen ? over >= -half : over > half;
    }
    size_t high = 0;
    for (Node n : p.pins) high += at(n - 1) > 0.5 * p.value;
    return (p.gate == GateKind::And ? high == p.pins.size() : p.gate == GateKind::Or ? high > 0 : high % 2 == 1) != p.invert;
}
bool Circuit::inputsChange() const {
    for (const Part& p : parts_)
        if (p.event && asksFor(p) != p.seen) return true;
    return false;
}
// Changes the outputs that are due by `t`. Only the right-hand side of the equations changes, so the matrix stays.
bool Circuit::fire(double t) {
    bool any = false;
    for (Part& p : parts_) {
        if (!p.event || p.due > t) continue;
        p.on = p.seen;
        p.due = kNever;
        p.changed = t;
        any = restart_ = true;
    }
    return any;
}

// Builds the Jacobian and the residual f(x). Every call must stamp the same entries in the same order.
void Circuit::assemble(Mode mode) {
    std::fill(values_.begin(), values_.end(), 0.0);
    std::fill(f_.begin(), f_.end(), 0.0);
    cursor_ = 0;
    limited_ = false;
    const bool settle = mode == Mode::Settle;

    for (int n = 0; n < nodes_ - 1; ++n) linear(n, n, kGmin);
    for (Part& p : parts_) {
        const int a = p.a - 1, b = p.b - 1, c = p.c - 1;
        const size_t s = static_cast<size_t>(std::max(p.state, 0));
        switch (p.kind) {
            case Kind::Resistor:
            case Kind::Switch: {
                const double g = 1.0 / p.value;
                conductance(a, b, g);
                residual(a, p.noiseNow); residual(b, -p.noiseNow);
                break;
            }
            case Kind::Capacitor: {
                const double g = p.value * (settle ? kPinRate : rate_);
                const double i0 = settle ? -g * y_[s] : p.value * history_[s];
                conductance(a, b, g);
                residual(a, i0); residual(b, -i0);
                break;
            }
            case Kind::Voltage:
                linear(a, p.branch, 1.0); linear(b, p.branch, -1.0);
                linear(p.branch, a, 1.0); linear(p.branch, b, -1.0);
                residual(p.branch, -source(p.wave));
                break;
            case Kind::Current: {
                const double amps = source(p.wave);
                residual(a, amps); residual(b, -amps);
                break;
            }
            case Kind::Sum:
                linear(a, p.branch, 1.0);
                linear(p.branch, a, 1.0);
                for (const auto& in : p.inputs) linear(p.branch, in.node - 1, -in.gain);
                break;
            case Kind::Product:
                linear(a, p.branch, 1.0);
                linear(p.branch, a, 1.0);
                jacobian(p.branch, b, -p.value * at(c));
                jacobian(p.branch, c, -p.value * at(b));
                residual(p.branch, -p.value * at(b) * at(c));
                break;
            case Kind::Integral: {
                const double inv = settle ? 0.0 : 1.0 / rate_;
                linear(a, p.branch, 1.0);
                linear(p.branch, a, 1.0);
                for (const auto& in : p.inputs) linear(p.branch, in.node - 1, -in.gain * inv);
                residual(p.branch, settle ? -y_[s] : history_[s] * inv);
                break;
            }
            case Kind::OpAmp: {
                const OpAmpModel& m = p.op;
                const double unity = 2.0 * kPi * m.bandwidth, pole = unity / m.gain;
                const double volts = at(p.internal);
                const double t = std::tanh(unity * (at(a) - at(b) + m.offset + p.noiseNow) / m.slew);
                const double k = m.slew / (kClampKnee * kClampKnee);
                const double over = std::max(0.0, volts - m.maxOut), under = std::max(0.0, m.minOut - volts);
                const double slope = m.slew * t - pole * volts - k * over * over + k * under * under;
                const double r = settle ? 0.0 : rate_, scale = 1.0 / (r + pole);
                const double g = unity * (1.0 - t * t) * scale;
                linear(c, p.branch, 1.0);
                linear(p.branch, c, 1.0); linear(p.branch, p.internal, -1.0); linear(p.branch, p.branch, -m.outputOhms);
                jacobian(p.internal, p.internal, (r + pole + 2.0 * k * (over + under)) * scale);
                jacobian(p.internal, a, -g); jacobian(p.internal, b, g);
                residual(p.internal, (r * volts + (settle ? 0.0 : history_[s]) - slope) * scale);
                break;
            }
            case Kind::Inductor: {
                // While the circuit settles, the current is held at its initial value.
                const double v = settle ? 0.0 : 1.0;
                linear(a, p.branch, 1.0); linear(b, p.branch, -1.0);
                linear(p.branch, a, v); linear(p.branch, b, -v);
                linear(p.branch, p.branch, settle ? 1.0 : -p.value * rate_);
                residual(p.branch, settle ? -y_[s] : -p.value * history_[s]);
                break;
            }
            case Kind::Motor: {
                const MotorModel& m = p.motor;
                const double v = settle ? 0.0 : 1.0;
                linear(a, p.branch, 1.0); linear(b, p.branch, -1.0);
                linear(p.branch, a, v); linear(p.branch, b, -v);
                linear(p.branch, p.branch, settle ? 1.0 : -m.ohms - m.henries * rate_);
                linear(p.branch, p.internal, -m.emf * v);
                residual(p.branch, settle ? -y_[s] : -m.henries * history_[s]);
                linear(p.internal, p.internal, settle ? 1.0 : m.inertia * rate_ + m.friction);
                linear(p.internal, p.branch, -m.torque * v);
                residual(p.internal, settle ? -y_[s + 1] : m.inertia * history_[s + 1]);
                break;
            }
            case Kind::Diode: {
                if (p.c != p.a) {
                    const double g = 1.0 / p.diode.ohms;
                    conductance(a, c, g);
                }
                const Junction j = junction(at(c) - at(b), p.v1, p.diode.saturation, p.diode.emission * kThermal);
                jacobian(c, c, j.siemens); jacobian(b, b, j.siemens); jacobian(c, b, -j.siemens); jacobian(b, c, -j.siemens);
                residual(c, j.amps); residual(b, -j.amps);
                break;
            }
            case Kind::Transistor: {
                // a is the collector, b the base and c the emitter. A PNP is the same with every voltage and current reversed.
                const TransistorModel& m = p.bjt;
                const double sign = m.pnp ? -1.0 : 1.0;
                const Junction f = junction(sign * (at(b) - at(c)), p.v1, m.saturation, kThermal);
                const Junction r = junction(sign * (at(b) - at(a)), p.v2, m.saturation, kThermal);
                const double ic = f.amps - r.amps * (1.0 + 1.0 / m.reverseBeta), ib = f.amps / m.beta + r.amps / m.reverseBeta;
                const double icf = f.siemens, icr = -r.siemens * (1.0 + 1.0 / m.reverseBeta);
                const double ibf = f.siemens / m.beta, ibr = r.siemens / m.reverseBeta;
                residual(a, sign * ic); residual(b, sign * ib); residual(c, -sign * (ic + ib));
                jacobian(a, b, icf + icr); jacobian(a, c, -icf); jacobian(a, a, -icr);
                jacobian(b, b, ibf + ibr); jacobian(b, c, -ibf); jacobian(b, a, -ibr);
                jacobian(c, b, -(icf + icr + ibf + ibr)); jacobian(c, c, icf + ibf); jacobian(c, a, icr + ibr);
                break;
            }
            case Kind::Mosfet: {
                // A P-channel part is the same with every voltage and current reversed.
                const MosfetModel& m = p.mos;
                const int d = p.inner - 1;
                if (p.inner != p.a) {
                    const double g = 1.0 / m.ohms;
                    conductance(a, d, g);
                }
                // A saturated channel says nothing about the drain voltage, so the first guesses can be far off.
                const auto limit = [&](double v, double& last) {
                    const double most = 2.0 + std::fabs(last), kept = std::min(last + most, std::max(last - most, v));
                    if (kept != v) limited_ = true;
                    return last = kept;
                };
                const double sign = m.pChannel ? -1.0 : 1.0, vg = sign * (at(b) - at(c)), vd = sign * (at(d) - at(c));
                const double g = limit(vg, p.v2), v = limit(vd, p.v3);
                const Channel q = channel(m, g, v);
                const Junction body = junction(-vd, p.v1, m.saturation, kThermal);
                const double amps = q.amps + q.byGate * (vg - g) + q.byDrain * (vd - v) - body.amps, slope = q.byDrain + body.siemens;
                residual(d, sign * amps); residual(c, -sign * amps);
                jacobian(d, b, q.byGate); jacobian(d, d, slope); jacobian(d, c, -q.byGate - slope);
                jacobian(c, b, -q.byGate); jacobian(c, d, -slope); jacobian(c, c, q.byGate + slope);
                break;
            }
            case Kind::Comparator:
            case Kind::Gate: {
                if (p.event) {
                    linear(a, p.branch, 1.0);
                    linear(p.branch, a, 1.0); linear(p.branch, p.branch, -kLogicOhms);
                    residual(p.branch, p.on ? -p.value : 0.0);
                    break;
                }
                // Each input becomes a level from 0 to 1, and the gate is the product form of its truth table.
                const size_t n = p.pins.size();
                const auto level = [&](size_t i) { return 0.5 * (1.0 + std::tanh((at(p.pins[i] - 1) / p.value - 0.5) / kGateKnee)); };
                const auto factor = [&](size_t i) { const double x = level(i); return p.gate == GateKind::And ? x : p.gate == GateKind::Or ? 1.0 - x : 1.0 - 2.0 * x; };
                double product = 1.0;
                for (size_t i = 0; i < n; ++i) product *= factor(i);
                const double value = p.gate == GateKind::And ? product : p.gate == GateKind::Or ? 1.0 - product : 0.5 * (1.0 - product);
                const double sign = p.invert ? -1.0 : 1.0;
                linear(a, p.branch, 1.0);
                linear(p.branch, a, 1.0); linear(p.branch, p.branch, -kLogicOhms);
                residual(p.branch, -p.value * (p.invert ? 1.0 - value : value));
                for (size_t i = 0; i < n; ++i) {
                    double others = 1.0;
                    for (size_t k = 0; k < n; ++k) if (k != i) others *= factor(k);
                    const double x = level(i);  // d(value)/dx is `others` for every kind of gate
                    jacobian(p.branch, p.pins[i] - 1, -sign * others * 2.0 * x * (1.0 - x) / kGateKnee);
                }
                break;
            }
            case Kind::Timer: {
                const auto join = [&](size_t i, size_t j, double ohms) {
                    const int from = p.pins[i - 1] - 1, to = p.pins[j - 1] - 1;
                    const double g = 1.0 / ohms;
                    conductance(from, to, g);
                };
                join(8, 5, kDividerOhms);
                join(5, 1, 2.0 * kDividerOhms);
                join(3, 8, p.on ? kLogicOhms : kSwitchOff);
                join(3, 1, p.on ? kSwitchOff : kLogicOhms);
                join(7, 1, p.on ? kSwitchOff : kDischargeOhms);
                break;
            }
        }
    }
}

bool Circuit::prepare() {
    size_ = nodes_ - 1;
    int states = 0;
    nonlinear_ = junctions_ = events_ = false;
    largestFarads_ = 0.0;
    for (Part& p : parts_) {
        events_ = events_ || p.event;
        if (p.kind == Kind::Capacitor) largestFarads_ = std::max(largestFarads_, p.value);
        switch (p.kind) {
            case Kind::Voltage: case Kind::Sum: case Kind::Integral: case Kind::Product: case Kind::OpAmp: case Kind::Inductor: case Kind::Motor: case Kind::Gate: case Kind::Comparator:
                p.branch = size_++;
                break;
            default: break;
        }
        if (p.kind == Kind::OpAmp || p.kind == Kind::Motor) p.internal = size_++;
        if (p.kind == Kind::OpAmp || p.kind == Kind::Product || p.kind == Kind::Diode || p.kind == Kind::Transistor || p.kind == Kind::Mosfet || (p.kind == Kind::Gate && !p.event)) nonlinear_ = true;
        if (p.kind == Kind::Capacitor || p.kind == Kind::Integral || p.kind == Kind::OpAmp || p.kind == Kind::Inductor || p.kind == Kind::Motor) p.state = states++;
        if (p.kind == Kind::Motor) ++states;
        if (p.kind == Kind::Diode || p.kind == Kind::Transistor || p.kind == Kind::Mosfet) junctions_ = true;
        p.v1 = p.v2 = p.v3 = 0.0;
    }
    if (size_ == 0) return fail("The circuit is empty.");
    const size_t n = static_cast<size_t>(size_), m = static_cast<size_t>(states);
    x_.assign(n, 0.0);
    f_.assign(n, 0.0);
    for (auto* v : {&y_, &dy_, &yStage_, &dyStage_, &history_}) v->assign(m, 0.0);

    pattern_.clear();
    values_.clear();
    rate_ = 1.0;
    recording_ = true;
    assemble(Mode::Step);
    recording_ = false;
    std::map<std::pair<int, int>, int> index;
    std::vector<std::pair<int, int>> unique;
    slots_.clear();
    for (const auto& entry : pattern_) {
        auto found = index.emplace(entry, static_cast<int>(unique.size()));
        if (found.second) unique.push_back(entry);
        slots_.push_back(found.first->second);
    }
    values_.assign(unique.size(), 0.0);
    lu_.setPattern(size_, std::move(unique));
    luValid_ = false;
    ready_ = true;
    return true;
}

// Newton iteration. The factorised matrix is kept between iterations and steps, and is only
// refreshed when it no longer reduces the error quickly.
bool Circuit::solve(Mode mode) {
    const double key = mode == Mode::Settle ? -1.0 : rate_;
    if (luRate_ != key) luValid_ = false;
    // The very short steps around a delayed output turn rounding in the voltage of a large capacitor into a current.
    const double ampTol = kAmpTol + (events_ && mode == Mode::Step ? kRounding * largestFarads_ * rate_ : 0.0);
    const char* const singular = "The circuit has no unique solution. Look for a loop of voltage sources or two outputs joined together.";
    double previous = 0.0;
    bool helped = false;
    for (int iteration = 0; iteration < kMaxIterations; ++iteration) {
        assemble(mode);
        ++iterations_;
        helped = false;
        if (!luValid_) {
            bool factored = lu_.factor(values_);
            if (!factored) {
                // On the way to a bridge that has just reversed, every transistor can be off or saturated for an iteration,
                // so nothing holds the voltage of the motor. A little conductance in the matrix alone gets past that. It is
                // never the last iteration, so it is not in the result.
                for (int n = 0; n < nodes_ - 1; ++n) values_[static_cast<size_t>(slots_[static_cast<size_t>(n)])] += kFloatingHelp;
                factored = helped = lu_.factor(values_);
            }
            if (!factored) return fail(singular);
            luValid_ = true;
            luRate_ = key;
            ++factorisations_;
        }
        lu_.solve(f_);
        const double damping = iteration > 40 || (iteration > 12 && !junctions_) ? 0.5 : 1.0;
        double worst = 0.0;
        for (size_t i = 0; i < x_.size(); ++i) {
            const double dx = damping * f_[i];
            x_[i] -= dx;
            const double tol = (static_cast<int>(i) < nodes_ - 1 ? kVoltTol : ampTol) + kRelTol * std::fabs(x_[i]);
            worst = std::max(worst, std::fabs(dx) / tol);
            if (!std::isfinite(x_[i])) return fail("The solution did not stay finite.");
        }
        if (!helped && (!nonlinear_ || (worst < 1.0 && !limited_))) return true;
        if (limited_ || helped) luValid_ = false;
        if (iteration > 0 && worst > 0.1 * previous) luValid_ = false;
        previous = worst;
    }
    luValid_ = false;
    return fail(helped ? singular : "The circuit did not converge.");
}

void Circuit::finishStage() {
    for (Part& p : parts_) {
        if (p.state < 0) continue;
        const size_t s = static_cast<size_t>(p.state);
        const auto store = [&](size_t i, double y) { yStage_[i] = y; dyStage_[i] = rate_ * y + history_[i]; };
        switch (p.kind) {
            case Kind::Capacitor: store(s, at(p.a - 1) - at(p.b - 1)); break;
            case Kind::Integral: store(s, at(p.a - 1)); break;
            case Kind::Inductor: store(s, at(p.branch)); break;
            case Kind::Motor: store(s, at(p.branch)); store(s + 1, at(p.internal)); break;
            default: store(s, at(p.internal));
        }
    }
}

// Whether an op amp left its present slope during a step. An op amp with positive feedback has several solutions in a
// step that is long beside its bandwidth, and the iteration can land on one that it could not have reached. A short step
// has a single solution.
bool Circuit::opAmpsJump(double h) const {
    for (const Part& p : parts_) {
        if (p.kind != Kind::OpAmp || h * 2.0 * kPi * p.op.bandwidth <= kOpAmpStep) continue;
        const size_t s = static_cast<size_t>(p.state);
        if (std::fabs(yStage_[s] - y_[s] - h * dy_[s]) > kOpAmpJump) return true;
    }
    return false;
}

bool Circuit::halves(double t0, double h, int depth) {
    if (events_) return span(t0, t0 + 0.5 * h, depth) && span(t0 + 0.5 * h, t0 + h, depth);
    return advance(t0, 0.5 * h, depth) && advance(t0 + 0.5 * h, 0.5 * h, depth);
}

// Advances from t0 by h, halving the step if the equations do not converge.
bool Circuit::advance(double t0, double h, int depth) {
    const std::vector<double> x0 = x_;
    const size_t m = y_.size();
    const bool restarted = restart_;
    bool ok;
    edgeProbe_ = t0 + 0.5 * h;
    if (restart_) {
        // First step after a discontinuity: backward Euler, which needs no earlier derivative.
        rate_ = 1.0 / h;
        for (size_t i = 0; i < m; ++i) history_[i] = -rate_ * y_[i];
        sourceTime_ = t0 + h;
        ok = solve(Mode::Step);
        if (ok) finishStage();
    } else {
        rate_ = 2.0 / (kGamma * h);
        for (size_t i = 0; i < m; ++i) history_[i] = -rate_ * y_[i] - dy_[i];
        sourceTime_ = t0 + kGamma * h;
        ok = solve(Mode::Step);
        if (ok) {
            finishStage();
            const double c1 = 1.0 / (kGamma * (1.0 - kGamma) * h), c0 = (1.0 - kGamma) / (kGamma * h);
            for (size_t i = 0; i < m; ++i) history_[i] = c0 * y_[i] - c1 * yStage_[i];
            sourceTime_ = t0 + h;
            ok = solve(Mode::Step);
            if (ok) finishStage();
        }
    }
    const bool changed = ok && events_ && inputsChange();
    if (ok && ((timersChange() && h > kEventStep * step_) || opAmpsJump(h) || (changed && h > eventStep_))) {
        // Something switches somewhere in this step. Halve towards the moment it does.
        x_ = x0;
        restart_ = restarted;
        return halves(t0, h, depth);
    }
    if (ok) {
        y_ = yStage_;
        dy_ = dyStage_;
        restart_ = false;
        if (timersChange()) switchTimers();
        if (changed) {
            // An input that another output or a source moved did so at the start of this step.
            const double when = restarted ? t0 : t0 + h;
            for (Part& p : parts_) {
                if (!p.event || asksFor(p) == p.seen) continue;
                p.seen = !p.seen;
                p.due = p.seen == p.on ? kNever : when + p.delay;  // inputs that go back in time cancel the change
            }
        }
        return true;
    }
    x_ = x0;
    if (depth >= kMaxHalvings) return false;
    restart_ = true;
    const std::string reason = error_;
    if (halves(t0, h, depth + 1)) return true;
    return fail(reason);  // tiny steps fail in ways that say nothing about the cause
}

// Advances from one time to another, and stops on the way at each moment when a delayed output changes.
bool Circuit::span(double from, double to, int depth) {
    // Two moments that differ only by rounding are one. A step between them would be too short to solve.
    const double together = 1e-3 * eventStep_ + 8.0 * std::numeric_limits<double>::epsilon() * std::fabs(to);
    for (double t = from; t < to;) {
        double next = to;
        // What listens to an output that has just changed answers at once, so the step after it is as short as they come.
        if (fire(t)) next = std::min(next, t + eventStep_);
        for (const Part& p : parts_)
            if (p.event && p.due > t) next = std::min(next, p.due);
        if (next - t > together && !advance(t, next - t, depth)) return false;
        t = next;
    }
    return true;
}

bool Circuit::reset(double time) {
    error_.clear();
    if (!prepare()) return false;
    time_ = origin_ = time;
    count_ = 0;
    std::uint64_t bits;
    std::memcpy(&bits, &time, sizeof bits);
    random_ = bits ^ (static_cast<std::uint64_t>(seed_) * 0x9E3779B97F4A7C15ull);
    hasSpare_ = false;
    for (Part& p : parts_) p.noiseNow = 0.0;
    factorisations_ = iterations_ = 0;
    shortestDelay_ = kNever;
    for (Part& p : parts_) {
        if (p.state >= 0) y_[static_cast<size_t>(p.state)] = p.initial;
        if (p.kind == Kind::Motor) y_[static_cast<size_t>(p.state) + 1] = p.initial2;
        if (p.kind == Kind::Timer) p.on = p.initial != 0.0;
        if (!p.event) continue;
        p.on = p.seen = p.initial != 0.0;
        p.due = kNever;
        p.changed = time;
        if (p.delay > 0.0) shortestDelay_ = std::min(shortestDelay_, p.delay);
    }
    sourceTime_ = time;
    edgeProbe_ = time + 1e-6 * step_;
    if (!solve(Mode::Settle)) {
        // Op amps with positive feedback may have several settled states; start from zero output instead.
        std::fill(x_.begin(), x_.end(), 0.0);
        const std::string reason = error_;
        // Far quicker than any op amp, but not so quick that rounding in the current of a capacitor passes the tolerance.
        rate_ = kStartRate;
        for (size_t i = 0; i < y_.size(); ++i) history_[i] = -rate_ * y_[i];
        if (!solve(Mode::Step)) { ready_ = false; return fail(reason); }
    }
    // Timers that drive each other may need a few passes to agree. One that never settles is left to the run.
    for (int pass = 0; pass < 8 && timersChange(); ++pass) {
        switchTimers();
        if (!solve(Mode::Settle)) { ready_ = false; return false; }
    }
    // Outputs that follow others settle one at a time, so a latch finds one of its states. A ring that never settles is
    // left to the run.
    for (size_t pass = 0; events_ && pass < parts_.size() && inputsChange(); ++pass) {
        for (Part& p : parts_) {
            if (!p.event || asksFor(p) == p.seen) continue;
            p.on = p.seen = !p.seen;
            if (!solve(Mode::Settle)) { ready_ = false; return false; }
        }
    }
    for (Part& p : parts_)
        if (p.kind == Kind::OpAmp) y_[static_cast<size_t>(p.state)] = at(p.internal);
    std::fill(dy_.begin(), dy_.end(), 0.0);
    error_.clear();
    restart_ = true;
    return true;
}

// A normally distributed number, from SplitMix64 and the Box-Muller transform.
double Circuit::gaussian() {
    if (hasSpare_) { hasSpare_ = false; return spare_; }
    const auto uniform = [this] {
        std::uint64_t z = (random_ += 0x9E3779B97F4A7C15ull);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
        return (static_cast<double>((z ^ (z >> 31)) >> 11) + 0.5) / 9007199254740992.0;  // 2^53, so never 0 or 1
    };
    const double r = std::sqrt(-2.0 * std::log(uniform())), angle = 2.0 * kPi * uniform();
    spare_ = r * std::sin(angle);
    hasSpare_ = true;
    return r * std::cos(angle);
}
// White noise is held for a whole step. A density d then needs a standard deviation of d / sqrt(2 step), which gives the
// right density at every frequency well below half the step rate, whatever the step is.
void Circuit::drawNoise() {
    const double scale = 1.0 / std::sqrt(2.0 * step_);
    for (Part& p : parts_)
        if (p.noise > 0.0) p.noiseNow = p.noise * scale * gaussian();
}

bool Circuit::run(int steps) {
    if (!ready_ && !reset()) return false;
    error_.clear();
    eventStep_ = std::min(kEventStep * step_, kDelayStep * shortestDelay_);
    for (int i = 0; i < steps; ++i) {
        const double end = origin_ + static_cast<double>(count_ + 1) * step_;
        double t = time_;
        if (noisy_) drawNoise();
        while (t < end) {
            const double next = nextEdge(t, end);
            if (!(events_ ? span(t, next, 0) : advance(t, next - t, 0))) { time_ = t; return false; }
            // Rounding can put an edge just after this point. That matters where delays count.
            const double slack = events_ ? 1e-9 * step_ : 0.0;
            if (nextEdge(next - 0.5 * (next - t), next + 1e-6 * step_) <= next + slack) restart_ = true;
            t = next;
        }
        time_ = end;
        ++count_;
    }
    error_.clear();
    return true;
}

double Circuit::current(Element e) const {
    if (!ready_ || e < 0 || e >= static_cast<Element>(parts_.size())) return 0.0;
    const Part& p = parts_[static_cast<size_t>(e)];
    switch (p.kind) {
        case Kind::Resistor:
        case Kind::Switch: return (at(p.a - 1) - at(p.b - 1)) / p.value;
        case Kind::Current: return source(p.wave);
        case Kind::Capacitor: return p.value * dy_[static_cast<size_t>(p.state)];
        case Kind::Diode: {
            if (p.c != p.a) return (at(p.a - 1) - at(p.c - 1)) / p.diode.ohms;
            const double v = at(p.a - 1) - at(p.b - 1);
            return p.diode.saturation * (std::exp(v / (p.diode.emission * kThermal)) - 1.0) + kGmin * v;
        }
        case Kind::Transistor:
        case Kind::Mosfet: return terminal(e, 0);
        case Kind::Timer: return terminal(e, 2);
        default: return at(p.branch);
    }
}

double Circuit::terminal(Element e, int k) const {
    if (!ready_ || k < 0 || e < 0 || e >= static_cast<Element>(parts_.size())) return 0.0;
    const Part& p = parts_[static_cast<size_t>(e)];
    switch (p.kind) {
        case Kind::Transistor: {
            const TransistorModel& m = p.bjt;
            const double sign = m.pnp ? -1.0 : 1.0;
            const auto amps = [&](Node n) { return m.saturation * (std::exp(sign * (at(p.b - 1) - at(n - 1)) / kThermal) - 1.0); };
            const double f = amps(p.c), r = amps(p.a);
            const double ic = f - r * (1.0 + 1.0 / m.reverseBeta), ib = f / m.beta + r / m.reverseBeta;
            return sign * (k == 0 ? ic : k == 1 ? ib : k == 2 ? -(ic + ib) : 0.0);
        }
        case Kind::Mosfet: {
            const MosfetModel& m = p.mos;
            const double sign = m.pChannel ? -1.0 : 1.0, source = at(p.c - 1), drain = sign * (at(p.inner - 1) - source);
            const double amps = channel(m, sign * (at(p.b - 1) - source), drain).amps - m.saturation * (std::exp(-drain / kThermal) - 1.0);
            return k == 0 ? sign * amps : k == 2 ? -sign * amps : 0.0;
        }
        case Kind::Timer: {
            const auto through = [&](size_t i, size_t j, double ohms) { return (at(p.pins[i - 1] - 1) - at(p.pins[j - 1] - 1)) / ohms; };
            const double top = through(8, 5, kDividerOhms), low = through(5, 1, 2.0 * kDividerOhms);
            const double source = through(8, 3, p.on ? kLogicOhms : kSwitchOff), sink = through(3, 1, p.on ? kSwitchOff : kLogicOhms);
            const double discharge = through(7, 1, p.on ? kSwitchOff : kDischargeOhms);
            switch (k + 1) {
                case 1: return -(low + sink + discharge);
                case 3: return sink - source;
                case 5: return low - top;
                case 7: return discharge;
                case 8: return top + source;
                default: return 0.0;
            }
        }
        case Kind::OpAmp: return k == 2 ? current(e) : 0.0;
        case Kind::Sum: case Kind::Integral: case Kind::Product: case Kind::Gate: case Kind::Comparator: return k == 0 ? current(e) : 0.0;
        default: return k == 0 ? current(e) : k == 1 ? -current(e) : 0.0;
    }
}

double Circuit::state(Element e, int k) const {
    if (!ready_ || e < 0 || e >= static_cast<Element>(parts_.size())) return 0.0;
    const Part& p = parts_[static_cast<size_t>(e)];
    if (p.kind == Kind::Timer) return p.on ? 1.0 : 0.0;
    if (p.event) return k == 1 ? p.changed : k == 0 && p.on ? 1.0 : 0.0;
    if (p.state < 0 || k < 0 || k > (p.kind == Kind::Motor ? 1 : 0)) return 0.0;
    return y_[static_cast<size_t>(p.state + k)];
}

}  // namespace acs
