// SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
// SPDX-License-Identifier: MIT
// Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

namespace wavelength {
constexpr unsigned width = 5, overflow = 400, bins = overflow + 1;
enum Stage { Incident, Accepted, Produced };
enum Region : uint8_t { CrystalA, Coupling, Window, Other, CrystalB };
constexpr unsigned regions = 5, seriesPerStage = regions * 2;
using Observations = std::array<std::vector<uint16_t>, 2>;

uint16_t key(double energy, Stage stage, Region region, unsigned mechanism) {
    const double bin = (CLHEP::h_Planck * CLHEP::c_light / (nm * width)) / energy;
    return static_cast<uint16_t>(((stage * regions + region) * 2 + mechanism - 1) * bins
                                 + static_cast<unsigned>(std::min<double>(bin, overflow)));
}

// Area in wavelength bins, integrated on the energy axis used by Geant4.
// Normalize each scintillation component before applying its photon fraction.
json emission(const DetectorConfig& detector) {
    std::array<double, bins> result{};
    const double hc = CLHEP::h_Planck * CLHEP::c_light / (eV * nm);
    for (size_t c = 0; c < detector.emissions.size(); ++c) {
        std::array<double, bins> mass{};
        const auto& curve = detector.emissions[c];
        double total = 0;
        for (size_t i = 1; i < curve.size(); ++i) {
            const auto [x, y] = curve[i - 1];
            const auto [end, last] = curve[i];
            const double slope = (last - y) / (end - x);
            total += (y + last) * (end - x) / 2;
            for (unsigned b = 0; b < bins; ++b) {
                const double lo = b == overflow ? x : std::max(x, hc / ((b + 1) * width));
                const double hi = b == 0 ? end : std::min(end, hc / (b * width));
                if (hi > lo) mass[b] += (hi - lo) * (y + slope * ((hi + lo) / 2 - x));
            }
        }
        for (unsigned b = 0; b < bins; ++b)
            result[b] += detector.components[c].at("fraction").get<double>() * mass[b] / total;
    }
    return result;
}

class Bank {
    // stage 0 incident, 1..3 accepted by whole pulse origin mask, 4 produced.
    std::vector<uint64_t> counts = std::vector<uint64_t>(2 * 5 * seriesPerStage * bins);
public:
    void add(unsigned detector, unsigned mask, const std::vector<uint16_t>& observations) {
        for (auto k : observations) {
            const unsigned stage = k / (seriesPerStage * bins);
            const unsigned group = stage == Incident ? 0 : stage == Accepted ? mask : 4;
            ++counts[(detector * 5 + group) * seriesPerStage * bins + k % (seriesPerStage * bins)];
        }
    }
    json snapshot(uint64_t rows) const {
        json series = json::array();
        for (unsigned group = 0; group < 2 * 5 * seriesPerStage; ++group) {
            json values = json::array();
            for (unsigned i = 0; i < bins; ++i) {
                const auto n = counts[group * bins + i];
                if (n) values.push_back({i, n});
            }
            if (!values.empty()) series.push_back({group / (5 * seriesPerStage), group / seriesPerStage % 5,
                group / 2 % regions, group % 2 + 1, std::move(values)});
        }
        return {{"events", rows}, {"series", std::move(series)}};
    }
};
}
