// AnalogCompSim live engine: time-domain simulation that can be changed while it runs.
//
// Method: modified nodal analysis, Newton iteration, and the TR-BDF2 integration rule.
// TR-BDF2 is second-order accurate and L-stable, so a step far longer than an op amp's
// own time constant settles instead of ringing. See engine/README.md.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "acs/sparse_lu.hpp"

namespace acs {

using Node = int;     // 0 is ground
using Element = int;  // index returned by the add functions, -1 on error

struct Waveform {
    enum Kind { DC, Sine, Square };
    Kind kind = DC;
    double offset = 0.0;     // DC: the value. Sine: mean. Square: low level.
    double amplitude = 0.0;  // Sine: peak. Square: high level minus low level.
    double hertz = 0.0;
    double shape = 0.0;      // Sine: phase in radians. Square: duty cycle, 0 to 1.
};

// A single-pole op amp with offset, slew limit, output clamps and output resistance.
// The defaults are generic round numbers, not a model of a particular part. Input bias
// current, output current limit and supply current are not modelled. Noise is off until Param::Noise is set.
struct OpAmpModel {
    double gain = 1e5;            // open-loop DC gain, V/V
    double bandwidth = 1e6;       // gain-bandwidth product, Hz
    double slew = 5e5;            // V/s
    double maxOut = 10.5;         // V
    double minOut = -10.5;        // V
    double offset = 0.0;          // input offset, V
    double outputOhms = 50.0;
};

struct WeightedInput { Node node; double gain; };

// Exponential junction with a series resistor. The defaults are commonly published 1N4148 values.
// Capacitance, reverse recovery and breakdown are not modelled.
struct DiodeModel {
    double saturation = 2.52e-9;  // A
    double emission = 1.752;
    double ohms = 0.568;          // 0 leaves the resistor out
};

// Ebers-Moll transistor in its transport form. Early effect, resistance and charge storage are not modelled.
struct TransistorModel {
    bool pnp = false;
    double beta = 100.0;
    double reverseBeta = 1.0;
    double saturation = 1e-14;  // A
};

// Square-law (SPICE level 1) MOSFET with its body diode and a resistor in series with the drain. The gate draws no
// current: its capacitance, channel-length modulation and conduction below the threshold are not modelled.
// The defaults fit the typical on-resistance and transconductance in the AO3400A data sheet.
struct MosfetModel {
    bool pChannel = false;
    double threshold = 1.05;    // V, positive for either channel
    double k = 95.0;            // A/V^2; the saturated drain current is k/2 (vgs - threshold)^2
    double ohms = 0.016;        // 0 leaves the resistor out
    double saturation = 1e-12;  // A, body diode
};

// A permanent-magnet DC motor: v = ohms i + henries di/dt + emf w, inertia dw/dt = torque i - friction w.
struct MotorModel {
    double henries = 0.5, ohms = 1.0;
    double torque = 0.15;     // N m/A
    double emf = 0.15;        // V s/rad
    double inertia = 0.02;    // kg m^2
    double friction = 0.05;   // N m s/rad
};

enum class GateKind { And, Or, Xor };

// A comparator with outputs at 0 V and `high`. Its output changes `delay` after the inputs have passed each other by half
// of `hysteresis`. Inputs draw no current. Bias current and the input range are not modelled.
struct ComparatorModel {
    double high = 5.0;        // V
    double delay = 0.0;       // s
    double hysteresis = 0.0;  // V, from the point where it switches one way to the point where it switches back
    double offset = 0.0;      // V, added to the non-inverting input
};

enum class Param {
    Value = 0,      // ohms, farads, henries, or a DC source's volts
    Closed = 1,     // switch: 0 or 1
    Offset = 2,     // op amp input offset, or a waveform's offset
    Amplitude = 3,
    Hertz = 4,
    InitialVolts = 5,  // first dynamic state of an element, such as a capacitor's voltage; used at the next reset
    Noise = 6,      // white noise density: volts per root hertz at an op amp's input, amperes per root hertz across a resistor
    Gain0 = 16,     // Gain0 + k is input k of a sum or integral
};

class Circuit {
public:
    Node addNode();

    Element addResistor(Node a, Node b, double ohms);
    Element addSwitch(Node a, Node b, bool closed);
    Element addCapacitor(Node a, Node b, double farads, double initialVolts = 0.0);
    Element addVoltage(Node plus, Node minus, const Waveform& wave);
    // Drives its waveform, in amperes, from `from` through itself to `to`.
    Element addCurrent(Node from, Node to, const Waveform& wave);
    Element addOpAmp(Node plus, Node minus, Node out, const OpAmpModel& model = {});
    Element addInductor(Node a, Node b, double henries, double initialAmps = 0.0);
    Element addDiode(Node anode, Node cathode, const DiodeModel& model = {});
    Element addTransistor(Node collector, Node base, Node emitter, const TransistorModel& model = {});
    Element addMosfet(Node drain, Node gate, Node source, const MosfetModel& model = {});
    Element addMotor(Node a, Node b, const MotorModel& model = {}, double initialAmps = 0.0, double initialSpeed = 0.0);
    // Logic gate with outputs at 0 V and `high`, and a threshold halfway between. An AND with one input and `invert` set is
    // an inverter. Inputs draw no current. With a `delay` in seconds, the output follows the inputs that much later, and
    // inputs that go back sooner leave it as it is. `initiallyOn` is where a delayed gate starts if its inputs do not
    // settle that, as in a latch.
    Element addGate(GateKind kind, bool invert, Node out, const std::vector<Node>& inputs, double high = 5.0, double delay = 0.0, bool initiallyOn = false);
    Element addComparator(Node plus, Node minus, Node out, const ComparatorModel& model = {}, bool initiallyOn = false);
    // 555 timer. `pins` are pins 1 to 8 of the package: ground, trigger, output, reset, control, threshold, discharge, supply.
    // The output reaches both supply rails, as a CMOS 555 nearly does and a bipolar one does not.
    Element addTimer(const std::vector<Node>& pins, bool initiallyOn = false);
    // Ideal blocks. Inputs draw no current; the output is a perfect voltage source to ground.
    Element addSum(Node out, const std::vector<WeightedInput>& inputs);                          // v = sum(g u)
    Element addIntegral(Node out, const std::vector<WeightedInput>& inputs, double initialVolts);  // dv/dt = sum(g u)
    Element addProduct(Node out, Node a, Node b, double gain);  // v = gain a b

    bool setStep(double seconds);
    // Picks the random numbers that noise uses. The same seed and start time always give the same run.
    void setSeed(std::uint32_t seed) { seed_ = seed; }
    // Goes to `time` with every capacitor and integral at its initial voltage and op amps settled.
    bool reset(double time = 0.0);
    // Advances whole steps. Returns false and sets error() if a step cannot be solved.
    bool run(int steps);

    // Changes a parameter, including while the circuit is running.
    bool set(Element e, Param p, double value);

    double time() const { return time_; }
    double voltage(Node n) const { return n > 0 && n < nodes_ && ready_ ? x_[static_cast<size_t>(n - 1)] : 0.0; }
    double current(Element e) const;  // from the first node to the second; into the output for blocks and op amps
    double terminal(Element e, int k) const;  // current into the element at its terminal k, in the order of its add function
    // Capacitor voltage, integral value, op amp internal voltage, inductor current, whether a timer is on, or for a motor
    // its current (k = 0) and its speed in rad/s (k = 1). For a comparator or a delayed gate, whether its output is high
    // (k = 0) and when that last changed (k = 1), which is the time of the reset until it does.
    double state(Element e, int k = 0) const;

    const std::string& error() const { return error_; }
    int unknowns() const { return size_; }
    int nonZeros() const { return lu_.nonZeros(); }
    long factorisations() const { return factorisations_; }
    long iterations() const { return iterations_; }

private:
    static constexpr double kNever = 1e300;
    enum class Kind { Resistor, Switch, Capacitor, Voltage, OpAmp, Sum, Integral, Product, Inductor, Diode, Transistor, Mosfet, Motor, Gate, Timer, Current, Comparator };
    struct Part {
        explicit Part(Kind k) : kind(k) {}
        Kind kind;
        Node a = 0, b = 0, c = 0;
        double value = 0.0;
        double initial = 0.0, initial2 = 0.0;
        double noise = 0.0, noiseNow = 0.0;  // density, and the value during this step
        Waveform wave;
        OpAmpModel op;
        std::vector<WeightedInput> inputs;
        DiodeModel diode;
        TransistorModel bjt;
        MosfetModel mos;
        MotorModel motor;
        GateKind gate = GateKind::And;
        bool invert = false;
        std::vector<Node> pins;       // gate inputs, or the eight pins of a timer
        bool on = false;              // output of a timer, a comparator or a delayed gate
        // Comparators and delayed gates: what the inputs ask for, when the output will follow, and when it last changed.
        bool event = false, seen = false;
        double delay = 0.0, hysteresis = 0.0, due = kNever, changed = 0.0;
        double v1 = 0.0, v2 = 0.0, v3 = 0.0;  // junction, gate and drain voltages of the last iteration
        Node inner = 0;     // MOSFET drain, inside its resistor
        int branch = -1;    // index of an extra unknown
        int internal = -1;  // op amp internal voltage, or motor speed
        int state = -1;     // index into the dynamic states; a motor has two
    };
    struct Junction { double amps, siemens; };
    struct Channel { double amps, byGate, byDrain; };  // drain current and its slopes
    enum class Mode { Settle, Step };

    Element add(Part part);
    bool validNode(Node n) const { return n >= 0 && n < nodes_; }
    bool fail(const std::string& message);
    bool prepare();
    void assemble(Mode mode);
    bool solve(Mode mode);
    bool advance(double t0, double h, int depth);
    bool halves(double t0, double h, int depth);
    bool span(double from, double to, int depth);
    bool asksFor(const Part& p) const;
    bool inputsChange() const;
    bool fire(double t);
    void finishStage();
    void drawNoise();
    double gaussian();
    Junction junction(double volts, double& last, double saturation, double scale);
    static Channel channel(const MosfetModel& m, double gate, double drain);
    bool timerWants(const Part& p) const;
    bool timersChange() const;
    bool opAmpsJump(double h) const;
    void switchTimers();
    double source(const Waveform& w) const;
    double nextEdge(double from, double to) const;

    void linear(int row, int col, double v);  // Jacobian entry whose residual is v * x[col]
    void jacobian(int row, int col, double v);
    void conductance(int a, int b, double g);
    void residual(int row, double v) { if (row >= 0) f_[static_cast<size_t>(row)] += v; }
    double at(int unknown) const { return unknown < 0 ? 0.0 : x_[static_cast<size_t>(unknown)]; }

    int nodes_ = 1, size_ = 0;
    std::vector<Part> parts_;
    bool ready_ = false, nonlinear_ = false, junctions_ = false, restart_ = true, limited_ = false, events_ = false;
    double step_ = 5e-6, time_ = 0.0, origin_ = 0.0;
    long long count_ = 0;
    std::string error_;

    // Dynamic states. Over a stage, dy/dt = rate_ * y + history_[i].
    std::vector<double> y_, dy_, yStage_, dyStage_, history_;
    double rate_ = 0.0, sourceTime_ = 0.0, edgeProbe_ = 0.0, eventStep_ = 0.0, shortestDelay_ = kNever, largestFarads_ = 0.0;

    std::vector<double> x_, f_, values_;
    std::vector<std::pair<int, int>> pattern_;
    std::vector<int> slots_;
    size_t cursor_ = 0;
    bool recording_ = false;
    SparseLU lu_;
    bool luValid_ = false;
    double luRate_ = 0.0;
    long factorisations_ = 0, iterations_ = 0;

    std::uint32_t seed_ = 1;
    std::uint64_t random_ = 0;
    double spare_ = 0.0;
    bool hasSpare_ = false, noisy_ = false;
};

}  // namespace acs
