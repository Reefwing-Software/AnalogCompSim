// Sparse LU factorisation for small circuit matrices.
//
// analyse() chooses a pivot order once (Markowitz count with threshold pivoting)
// and records the fill pattern. refactor() then reuses that order, which is the
// common case while a circuit is running: the values change, the structure does not.
#pragma once

#include <utility>
#include <vector>

namespace acs {

class SparseLU {
public:
    // entries[k] is the (row, column) of value k. Duplicates are not allowed.
    void setPattern(int n, std::vector<std::pair<int, int>> entries);

    // Factorises the matrix. Returns false when it is numerically singular.
    bool factor(const std::vector<double>& values);

    // Solves A x = b in place.
    void solve(std::vector<double>& b);

    int size() const { return n_; }
    int nonZeros() const { return static_cast<int>(colIndex_.size()); }

private:
    bool analyse(const std::vector<double>& values);
    bool refactor(const std::vector<double>& values);

    struct Source { int slot; int col; };  // col is in pivot order

    int n_ = 0;
    bool analysed_ = false;
    std::vector<std::pair<int, int>> entries_;
    std::vector<int> rowOrder_, colOrder_;       // pivot k uses this original row / column
    std::vector<int> rowStart_, diag_, colIndex_;  // L and U share one row-wise pattern
    std::vector<double> lu_;
    std::vector<int> sourceStart_;
    std::vector<Source> sources_;
    std::vector<double> work_;
};

}  // namespace acs
