// AnalogCompSim live engine: time-domain simulation that can be changed while it runs.
//
// Method: modified nodal analysis, Newton iteration, and the TR-BDF2 integration rule.
// TR-BDF2 is second-order accurate and L-stable, so a step far longer than an op amp's
// own time constant settles instead of ringing. See engine/README.md.
#pragma once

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
// current, output current limit, supply current and noise are not modelled.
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

enum class Param {
    Value = 0,      // ohms, farads, or a DC source's volts
    Closed = 1,     // switch: 0 or 1
    Offset = 2,     // op amp input offset, or a waveform's offset
    Amplitude = 3,
    Hertz = 4,
    InitialVolts = 5,  // capacitor or integral, used at the next reset
    Gain0 = 16,     // Gain0 + k is input k of a sum or integral
};

class Circuit {
public:
    Node addNode();

    Element addResistor(Node a, Node b, double ohms);
    Element addSwitch(Node a, Node b, bool closed);
    Element addCapacitor(Node a, Node b, double farads, double initialVolts = 0.0);
    Element addVoltage(Node plus, Node minus, const Waveform& wave);
    Element addOpAmp(Node plus, Node minus, Node out, const OpAmpModel& model = {});
    // Ideal blocks. Inputs draw no current; the output is a perfect voltage source to ground.
    Element addSum(Node out, const std::vector<WeightedInput>& inputs);                          // v = sum(g u)
    Element addIntegral(Node out, const std::vector<WeightedInput>& inputs, double initialVolts);  // dv/dt = sum(g u)

    bool setStep(double seconds);
    // Goes to `time` with every capacitor and integral at its initial voltage and op amps settled.
    bool reset(double time = 0.0);
    // Advances whole steps. Returns false and sets error() if a step cannot be solved.
    bool run(int steps);

    // Changes a parameter, including while the circuit is running.
    bool set(Element e, Param p, double value);

    double time() const { return time_; }
    double voltage(Node n) const { return n > 0 && n < nodes_ && ready_ ? x_[static_cast<size_t>(n - 1)] : 0.0; }
    double current(Element e) const;  // from the first node to the second; into the output for blocks and op amps
    double state(Element e) const;    // capacitor voltage, integral value, or op amp internal voltage

    const std::string& error() const { return error_; }
    int unknowns() const { return size_; }
    int nonZeros() const { return lu_.nonZeros(); }
    long factorisations() const { return factorisations_; }
    long iterations() const { return iterations_; }

private:
    enum class Kind { Resistor, Switch, Capacitor, Voltage, OpAmp, Sum, Integral };
    struct Part {
        explicit Part(Kind k) : kind(k) {}
        Kind kind;
        Node a = 0, b = 0, c = 0;
        double value = 0.0;
        double initial = 0.0;
        Waveform wave;
        OpAmpModel op;
        std::vector<WeightedInput> inputs;
        int branch = -1;    // index of an extra unknown
        int internal = -1;  // op amp internal voltage
        int state = -1;     // index into the dynamic states
    };
    enum class Mode { Settle, Step };

    Element add(Part part);
    bool validNode(Node n) const { return n >= 0 && n < nodes_; }
    bool fail(const std::string& message);
    bool prepare();
    void assemble(Mode mode);
    bool solve(Mode mode);
    bool advance(double t0, double h, int depth);
    void finishStage();
    double source(const Waveform& w) const;
    double nextEdge(double from, double to) const;

    void linear(int row, int col, double v);  // Jacobian entry whose residual is v * x[col]
    void jacobian(int row, int col, double v);
    void residual(int row, double v) { if (row >= 0) f_[static_cast<size_t>(row)] += v; }
    double at(int unknown) const { return unknown < 0 ? 0.0 : x_[static_cast<size_t>(unknown)]; }

    int nodes_ = 1, size_ = 0;
    std::vector<Part> parts_;
    bool ready_ = false, nonlinear_ = false, restart_ = true;
    double step_ = 5e-6, time_ = 0.0, origin_ = 0.0;
    long long count_ = 0;
    std::string error_;

    // Dynamic states. Over a stage, dy/dt = rate_ * y + history_[i].
    std::vector<double> y_, dy_, yStage_, dyStage_, history_;
    double rate_ = 0.0, sourceTime_ = 0.0, edgeProbe_ = 0.0;

    std::vector<double> x_, f_, values_;
    std::vector<std::pair<int, int>> pattern_;
    std::vector<int> slots_;
    size_t cursor_ = 0;
    bool recording_ = false;
    SparseLU lu_;
    bool luValid_ = false;
    double luRate_ = 0.0;
    long factorisations_ = 0, iterations_ = 0;
};

}  // namespace acs
