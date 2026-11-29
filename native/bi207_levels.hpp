// SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
// SPDX-License-Identifier: MIT
// Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663
#pragma once
#include <array>
#include <cmath>

// Evaluated intensities per 100 Bi-207 parents. Shell fractions are conditional
// on internal conversion. The residual EC feeding closes the parent probabilities.
namespace bi207 {
enum Kind { Gamma=1, Conversion, Xray, Auger, BetaPlus, PairElectron, PairPositron };
struct Line {
    int from,to,j1,j2,multipole,mixed;
    double energy,mixing,conversion,pair;
    std::array<double,10> shell;
};
constexpr Line lines[] = {
    {2340,570,7,5,1,2,1770.228,.087,.0041,.00025,{.8251,.1235,.009523,.0009605,.02846,.002468,.0002565,.000000918,.00000227,.009671}},
    {2340,898,7,3,2,0,1442.2,0,.00337,0,{.816,.1169,.01901,.004806,.02678,.00493,.001295,.00000796,.00000812,.01019}},
    {1633,570,13,5,4,5,1063.656,.02,.128,0,{.7497,.1459,.02982,.01326,.03508,.007912,.003759,.00006003,.00001005,.01458}},
    {898,570,3,5,1,0,328.10,0,.334,0,{.8179,.1256,.01284,.0009301,.02904,.003319,.000246,.00000545,.00000406,.01012}},
    {898,0,3,1,1,2,897.77,.091,.0233,0,{.8223,.124,.01123,.0008578,.02861,.002908,.0002292,.00000188,.00000230,.009849}},
    {570,0,5,1,2,0,569.698,0,.0217,0,{.7319,.1072,.07097,.02478,.02476,.0184,.006708,.00006676,.00004258,.01526}}
};
inline const Line& nextLine(int level,double draw) {
    if(level==2340) return draw<.1314/(.1314+6.898)?lines[1]:lines[0];
    if(level==898) return draw<.00069*1.334/(.128*1.0233+.00069*1.334)?lines[3]:lines[4];
    return level==1633?lines[2]:lines[5];
}

struct Feed {int level; bool positron;};
inline Feed parentFeed(double draw) {
    return {draw>=.9297?2340:draw>=.0897?1633:570,draw<.000380};
}
inline Kind radiation(const Line& line,double draw) {
    const double weight=draw*(1.+line.conversion+line.pair);
    return weight<1.?Gamma:weight<1.+line.conversion?Conversion:PairElectron;
}
inline double halfLifeNs(int level) {
    switch(level){
        case 1633:return 806000000.;
        case 898:return .000115;
        case 570:return .1305;
        default:return 0.;
    }
}
inline double levelWait(int level,double draw,bool zeroLifetime) {
    if(level==570 && zeroLifetime)return 0.;
    return -std::log1p(-draw)*halfLifeNs(level)/std::log(2.);
}
} // namespace bi207
