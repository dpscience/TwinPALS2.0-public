// SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
// SPDX-License-Identifier: MIT
// Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663
#include "../native/bi207_levels.hpp"
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <random>
#include <stdexcept>

int main() {
    using namespace bi207;
    constexpr int parents=3000000;
    std::mt19937_64 engine(73125);
    auto random=[&]{return std::generate_canonical<double,53>(engine);};
    std::map<int,int> gamma;
    int nPositron=0, nPair=0, nCharge=0;
    std::map<int, int> feeds, waits;
    std::map<int, double> totalWait;
    for(int i=0;i<parents;++i){
        auto feed=parentFeed(random());
        ++feeds[feed.level];
        nPositron+=feed.positron;
        for(int level=feed.level;level;){
            auto& line=nextLine(level,random());
            auto kind=radiation(line,random());
            if(kind==Gamma)++gamma[int(std::lround(line.energy))];
            if(kind==Conversion)++nCharge;
            if(kind==PairElectron)++nPair;
            double u=random();
            double physical=levelWait(level,u,false),zero=levelWait(level,u,true);
            ++waits[level];
            totalWait[level] += physical;
            if(level==570){if(zero!=0.)return 1;}
            else if(physical!=zero)return 1;
            level=line.to;
        }
    }
    // ENSDF absolute gamma yields include branches lost to conversion.
    for(auto [line,yield]:std::map<int,double>{{328,.0000069},{570,.9775},{898,.00128},
                                              {1064,.745},{1442,.00131},{1770,.0687}}){
        const double expected=parents*yield;
        const double tolerance=6.*std::sqrt(expected*(1.-yield))+.003*expected;
        std::cout<<line<<" keV: "<<gamma[line]<<'\n';
        if(!gamma[line] || std::abs(gamma[line]-expected)>tolerance)return 2;
    }
    if(nPair<15 || nPositron<900 || nPositron>1400 || !nCharge)return 3;
    // Independently specified half-lives exercise the time units and exp sampler.
    for (auto [level, halfLife] : std::map<int, double>{{570,.1305},{898,.000115},{1633,806.e6}}) {
        double mean = halfLife / std::log(2.);
        if (std::abs(totalWait[level] / waits[level] - mean) > 6. * mean / std::sqrt(waits[level])) return 4;
    }
    for (auto [level, fraction] : std::map<int,double>{{570,.0897},{1633,.84},{2340,.0703}}) {
        if (std::abs(feeds[level] - parents * fraction) > 6. * std::sqrt(parents * fraction * (1. - fraction))) return 5;
    }
    std::cout<<parents<<" parents, beta+ "<<nPositron<<", internal pairs "<<nPair
             <<", mean level wait (ns) "<<totalWait[570]/waits[570]<<'\n';
}
