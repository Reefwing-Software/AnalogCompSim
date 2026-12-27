#include "acs/circuit.hpp"

#include <algorithm>
#include <cmath>
#include <map>

namespace acs {
namespace {
constexpr double kPi = 3.14159265358979323846;
constexpr double kGmin = 1e-12;          // siemens from every node to ground, so an unconnected node is defined
constexpr double kSwitchOn = 0.1;        // ohms
constexpr double kSwitchOff = 1e9;       // ohms
constexpr double kPinRate = 1e9;         // 1/s; holds capacitor voltages while the circuit settles
constexpr double kClampKnee = 0.05;      // volts past the clamp at which the clamp balances full slew
constexpr double kVoltTol = 1e-8, kAmpTol = 1e-11, kRelTol = 1e-8;
constexpr int kMaxIterations = 40;
constexpr int kMaxHalvings = 14;
const double kGamma = 2.0 - std::sqrt(2.0);  // makes both TR-BDF2 stages share one matrix
}  // namespace

Node Circuit::addNode() { ready_ = false; return nodes_++; }

bool Circuit::fail(const std::string& message) { error_ = message; return false; }

Element Circuit::add(Part part) {
    bool ok = validNode(part.a) && validNode(part.b) && validNode(part.c);
    for (const auto& in : part.inputs) ok = ok && validNode(in.node) && std::isfinite(in.gain);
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
    } else if (param == Param::Value && (p.kind == Kind::Resistor || p.kind == Kind::Capacitor)) {
        if (!(value > 0.0)) return fail("A resistor or capacitor value must be greater than zero.");
        p.value = value;
    } else if (param == Param::Closed && p.kind == Kind::Switch) {
        p.value = value != 0.0 ? kSwitchOn : kSwitchOff;
    } else if (param == Param::InitialVolts && (p.kind == Kind::Capacitor || p.kind == Kind::Integral)) {
        p.initial = value;
        return true;
    } else if (param == Param::Offset && p.kind == Kind::OpAmp) {
        p.op.offset = value;
    } else if ((param == Param::Offset || param == Param::Value) && p.kind == Kind::Voltage) {
        p.wave.offset = value;
    } else if (param == Param::Amplitude && p.kind == Kind::Voltage) {
        p.wave.amplitude = value;
    } else if (param == Param::Hertz && p.kind == Kind::Voltage && value > 0.0) {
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
        if (p.kind != Kind::Voltage || p.wave.kind != Waveform::Square) continue;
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

// Builds the Jacobian and the residual f(x). Every call must stamp the same entries in the same order.
void Circuit::assemble(Mode mode) {
    std::fill(values_.begin(), values_.end(), 0.0);
    std::fill(f_.begin(), f_.end(), 0.0);
    cursor_ = 0;
    const bool settle = mode == Mode::Settle;

    for (int n = 0; n < nodes_ - 1; ++n) linear(n, n, kGmin);
    for (const Part& p : parts_) {
        const int a = p.a - 1, b = p.b - 1, c = p.c - 1;
        const size_t s = static_cast<size_t>(std::max(p.state, 0));
        switch (p.kind) {
            case Kind::Resistor:
            case Kind::Switch: {
                const double g = 1.0 / p.value;
                linear(a, a, g); linear(b, b, g); linear(a, b, -g); linear(b, a, -g);
                break;
            }
            case Kind::Capacitor: {
                const double g = p.value * (settle ? kPinRate : rate_);
                const double i0 = settle ? -g * y_[s] : p.value * history_[s];
                linear(a, a, g); linear(b, b, g); linear(a, b, -g); linear(b, a, -g);
                residual(a, i0); residual(b, -i0);
                break;
            }
            case Kind::Voltage:
                linear(a, p.branch, 1.0); linear(b, p.branch, -1.0);
                linear(p.branch, a, 1.0); linear(p.branch, b, -1.0);
                residual(p.branch, -source(p.wave));
                break;
            case Kind::Sum:
                linear(a, p.branch, 1.0);
                linear(p.branch, a, 1.0);
                for (const auto& in : p.inputs) linear(p.branch, in.node - 1, -in.gain);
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
                const double t = std::tanh(unity * (at(a) - at(b) + m.offset) / m.slew);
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
        }
    }
}

bool Circuit::prepare() {
    size_ = nodes_ - 1;
    int states = 0;
    nonlinear_ = false;
    for (Part& p : parts_) {
        if (p.kind == Kind::Voltage || p.kind == Kind::Sum || p.kind == Kind::Integral || p.kind == Kind::OpAmp) p.branch = size_++;
        if (p.kind == Kind::OpAmp) { p.internal = size_++; nonlinear_ = true; }
        if (p.kind == Kind::Capacitor || p.kind == Kind::Integral || p.kind == Kind::OpAmp) p.state = states++;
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
    double previous = 0.0;
    for (int iteration = 0; iteration < kMaxIterations; ++iteration) {
        assemble(mode);
        ++iterations_;
        if (!luValid_) {
            if (!lu_.factor(values_)) return fail("The circuit has no unique solution. Look for a loop of voltage sources or two outputs joined together.");
            luValid_ = true;
            luRate_ = key;
            ++factorisations_;
        }
        lu_.solve(f_);
        const double damping = iteration > 12 ? 0.5 : 1.0;
        double worst = 0.0;
        for (size_t i = 0; i < x_.size(); ++i) {
            const double dx = damping * f_[i];
            x_[i] -= dx;
            const double tol = (static_cast<int>(i) < nodes_ - 1 ? kVoltTol : kAmpTol) + kRelTol * std::fabs(x_[i]);
            worst = std::max(worst, std::fabs(dx) / tol);
            if (!std::isfinite(x_[i])) return fail("The solution did not stay finite.");
        }
        if (!nonlinear_ || worst < 1.0) return true;
        if (iteration > 0 && worst > 0.1 * previous) luValid_ = false;
        previous = worst;
    }
    luValid_ = false;
    return fail("The circuit did not converge.");
}

void Circuit::finishStage() {
    for (Part& p : parts_) {
        if (p.state < 0) continue;
        const size_t s = static_cast<size_t>(p.state);
        const double y = p.kind == Kind::Capacitor ? at(p.a - 1) - at(p.b - 1) : p.kind == Kind::Integral ? at(p.a - 1) : at(p.internal);
        yStage_[s] = y;
        dyStage_[s] = rate_ * y + history_[s];
    }
}

// Advances from t0 by h, halving the step if the equations do not converge.
bool Circuit::advance(double t0, double h, int depth) {
    const std::vector<double> x0 = x_;
    const size_t m = y_.size();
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
    if (ok) {
        y_ = yStage_;
        dy_ = dyStage_;
        restart_ = false;
        return true;
    }
    x_ = x0;
    if (depth >= kMaxHalvings) return false;
    restart_ = true;
    return advance(t0, 0.5 * h, depth + 1) && advance(t0 + 0.5 * h, 0.5 * h, depth + 1);
}

bool Circuit::reset(double time) {
    error_.clear();
    if (!prepare()) return false;
    time_ = origin_ = time;
    count_ = 0;
    factorisations_ = iterations_ = 0;
    for (const Part& p : parts_)
        if (p.state >= 0) y_[static_cast<size_t>(p.state)] = p.initial;
    sourceTime_ = time;
    edgeProbe_ = time + 1e-6 * step_;
    if (!solve(Mode::Settle)) {
        // Op amps with positive feedback may have several settled states; start from zero output instead.
        std::fill(x_.begin(), x_.end(), 0.0);
        const std::string reason = error_;
        rate_ = 1e15;
        for (size_t i = 0; i < y_.size(); ++i) history_[i] = -rate_ * y_[i];
        if (!solve(Mode::Step)) { ready_ = false; return fail(reason); }
    }
    for (Part& p : parts_)
        if (p.kind == Kind::OpAmp) y_[static_cast<size_t>(p.state)] = at(p.internal);
    std::fill(dy_.begin(), dy_.end(), 0.0);
    error_.clear();
    restart_ = true;
    return true;
}

bool Circuit::run(int steps) {
    if (!ready_ && !reset()) return false;
    error_.clear();
    for (int i = 0; i < steps; ++i) {
        const double end = origin_ + static_cast<double>(count_ + 1) * step_;
        double t = time_;
        while (t < end) {
            const double next = nextEdge(t, end);
            if (!advance(t, next - t, 0)) { time_ = t; return false; }
            if (nextEdge(next - 0.5 * (next - t), next + 1e-6 * step_) <= next) restart_ = true;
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
        case Kind::Capacitor: return p.value * dy_[static_cast<size_t>(p.state)];
        default: return at(p.branch);
    }
}

double Circuit::state(Element e) const {
    if (!ready_ || e < 0 || e >= static_cast<Element>(parts_.size())) return 0.0;
    const int s = parts_[static_cast<size_t>(e)].state;
    return s < 0 ? 0.0 : y_[static_cast<size_t>(s)];
}

}  // namespace acs
