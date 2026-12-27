#include "acs/sparse_lu.hpp"

#include <algorithm>
#include <cmath>

namespace acs {
namespace {
constexpr double kPivotThreshold = 0.1;   // accepted pivot relative to the largest in its column
constexpr double kSingular = 1e-15;       // pivot relative to the original column
constexpr double kMaxMultiplier = 1e4;    // larger than this and the pivot order is chosen again
}  // namespace

void SparseLU::setPattern(int n, std::vector<std::pair<int, int>> entries) {
    n_ = n;
    entries_ = std::move(entries);
    analysed_ = false;
    work_.assign(static_cast<size_t>(n), 0.0);
}

bool SparseLU::factor(const std::vector<double>& values) {
    if (analysed_ && refactor(values)) return true;
    if (!analyse(values)) {
        analysed_ = false;
        return false;
    }
    return refactor(values);
}

bool SparseLU::analyse(const std::vector<double>& values) {
    const size_t n = static_cast<size_t>(n_);
    std::vector<double> a(n * n, 0.0);
    std::vector<char> used(n * n, 0);
    std::vector<double> colScale(n, 0.0);
    for (size_t k = 0; k < entries_.size(); ++k) {
        const size_t r = static_cast<size_t>(entries_[k].first), c = static_cast<size_t>(entries_[k].second);
        a[r * n + c] = values[k];
        used[r * n + c] = 1;
        colScale[c] = std::max(colScale[c], std::fabs(values[k]));
    }

    std::vector<int> rowCount(n, 0), colCount(n, 0);
    std::vector<char> rowDone(n, 0), colDone(n, 0);
    for (size_t r = 0; r < n; ++r)
        for (size_t c = 0; c < n; ++c)
            if (used[r * n + c]) { ++rowCount[r]; ++colCount[c]; }

    rowOrder_.assign(n, 0);
    colOrder_.assign(n, 0);
    for (size_t k = 0; k < n; ++k) {
        long bestCost = -1;
        double bestSize = 0.0;
        size_t pr = 0, pc = 0;
        for (size_t c = 0; c < n; ++c) {
            if (colDone[c]) continue;
            double largest = 0.0;
            for (size_t r = 0; r < n; ++r)
                if (!rowDone[r]) largest = std::max(largest, std::fabs(a[r * n + c]));
            if (!(largest > kSingular * colScale[c])) return false;  // also catches NaN
            for (size_t r = 0; r < n; ++r) {
                const double size = std::fabs(a[r * n + c]);
                if (rowDone[r] || size < kPivotThreshold * largest) continue;
                const long cost = static_cast<long>(rowCount[r] - 1) * (colCount[c] - 1);
                if (bestCost < 0 || cost < bestCost || (cost == bestCost && size > bestSize)) {
                    bestCost = cost; bestSize = size; pr = r; pc = c;
                }
            }
        }
        rowOrder_[k] = static_cast<int>(pr);
        colOrder_[k] = static_cast<int>(pc);
        rowDone[pr] = colDone[pc] = 1;
        for (size_t c = 0; c < n; ++c) if (used[pr * n + c]) --colCount[c];
        for (size_t r = 0; r < n; ++r) {
            if (rowDone[r] || !used[r * n + pc]) continue;
            --rowCount[r];
            const double m = a[r * n + pc] / a[pr * n + pc];
            for (size_t c = 0; c < n; ++c) {
                if (colDone[c] || !used[pr * n + c]) continue;
                a[r * n + c] -= m * a[pr * n + c];
                if (!used[r * n + c]) { used[r * n + c] = 1; ++rowCount[r]; ++colCount[c]; }
            }
        }
    }

    std::vector<int> colPosition(n, 0), rowPosition(n, 0);
    for (size_t k = 0; k < n; ++k) {
        rowPosition[static_cast<size_t>(rowOrder_[k])] = static_cast<int>(k);
        colPosition[static_cast<size_t>(colOrder_[k])] = static_cast<int>(k);
    }

    // "used" now holds the original entries plus all fill.
    rowStart_.assign(1, 0);
    diag_.assign(n, 0);
    colIndex_.clear();
    for (size_t i = 0; i < n; ++i) {
        const size_t r = static_cast<size_t>(rowOrder_[i]);
        for (size_t j = 0; j < n; ++j) {
            if (!used[r * n + static_cast<size_t>(colOrder_[j])]) continue;
            if (j == i) diag_[i] = static_cast<int>(colIndex_.size());
            colIndex_.push_back(static_cast<int>(j));
        }
        rowStart_.push_back(static_cast<int>(colIndex_.size()));
    }
    lu_.assign(colIndex_.size(), 0.0);

    std::vector<std::vector<Source>> byRow(n);
    for (size_t k = 0; k < entries_.size(); ++k)
        byRow[static_cast<size_t>(rowPosition[static_cast<size_t>(entries_[k].first)])].push_back(
            {static_cast<int>(k), colPosition[static_cast<size_t>(entries_[k].second)]});
    sources_.clear();
    sourceStart_.assign(1, 0);
    for (const auto& row : byRow) {
        sources_.insert(sources_.end(), row.begin(), row.end());
        sourceStart_.push_back(static_cast<int>(sources_.size()));
    }
    analysed_ = true;
    return true;
}

bool SparseLU::refactor(const std::vector<double>& values) {
    double* const w = work_.data();
    const int* const col = colIndex_.data();
    double* const lu = lu_.data();
    for (int i = 0; i < n_; ++i) {
        const size_t row = static_cast<size_t>(i);
        const int begin = rowStart_[row], end = rowStart_[row + 1], diag = diag_[row];
        for (int p = begin; p < end; ++p) w[col[p]] = 0.0;
        for (int s = sourceStart_[row]; s < sourceStart_[row + 1]; ++s)
            w[sources_[static_cast<size_t>(s)].col] = values[static_cast<size_t>(sources_[static_cast<size_t>(s)].slot)];
        for (int p = begin; p < diag; ++p) {
            const size_t j = static_cast<size_t>(col[p]);
            const double m = w[j] / lu[diag_[j]];
            if (!(std::fabs(m) <= kMaxMultiplier)) return false;
            w[j] = m;
            if (m == 0.0) continue;
            for (int q = diag_[j] + 1; q < rowStart_[j + 1]; ++q) w[col[q]] -= m * lu[q];
        }
        for (int p = begin; p < end; ++p) lu[p] = w[col[p]];
        if (lu[diag] == 0.0 || !std::isfinite(lu[diag])) return false;
    }
    return true;
}

void SparseLU::solve(std::vector<double>& b) {
    double* const w = work_.data();
    const int* const col = colIndex_.data();
    const double* const lu = lu_.data();
    for (int i = 0; i < n_; ++i) {
        const size_t row = static_cast<size_t>(i);
        double sum = b[static_cast<size_t>(rowOrder_[row])];
        for (int p = rowStart_[row]; p < diag_[row]; ++p) sum -= lu[p] * w[col[p]];
        w[i] = sum;
    }
    for (int i = n_ - 1; i >= 0; --i) {
        const size_t row = static_cast<size_t>(i);
        double sum = w[i];
        for (int p = diag_[row] + 1; p < rowStart_[row + 1]; ++p) sum -= lu[p] * w[col[p]];
        w[i] = sum / lu[diag_[row]];
    }
    for (int i = 0; i < n_; ++i) b[static_cast<size_t>(colOrder_[static_cast<size_t>(i)])] = w[i];
}

}  // namespace acs
