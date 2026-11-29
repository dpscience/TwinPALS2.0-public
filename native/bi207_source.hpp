// SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
// SPDX-License-Identifier: MIT
// Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663
#pragma once
#include "bi207_levels.hpp"
#include "G4AtomicShell.hh"
#include "G4BetaDecayCorrections.hh"
#include "G4EmParameters.hh"
#include "G4LossTableManager.hh"
#include "G4NuclearPolarization.hh"
#include "G4PolarizationTransition.hh"
#include "G4Positron.hh"
#include "G4VAtomDeexcitation.hh"

// ENSDF, 207Bi EC/beta+ decay, Kondev and Lalkovski (2011).
// Subshell fractions follow PhotonEvaporation 6.1.2, z82.a207.
namespace bi207 {
inline int conversionShell(const Line& line) {
    double sum=0; for(double p:line.shell)sum+=p;
    double u=G4UniformRand()*sum;
    for(int i=0;i<9;++i)if((u-=line.shell[i])<0)return i;
    return 9; // Effective N1 vacancy for the evaluated N+ group.
}
inline int captureShell(int level) {
    // ENSDF K, L and M+ fractions are per feeding transition, including beta+.
    // Sample them conditionally on electron capture. M+ uses an effective M vacancy.
    const double k = level == 2340 ? 0. : level == 1633 ? .7325 : .7965;
    const double l = level == 2340 ? .651 : level == 1633 ? .19856 : .15007;
    const double outer = level == 2340 ? .349 : level == 1633 ? .06897 : .049201;
    const double shellDraw = G4UniformRand() * (k + l + outer);
    if (shellDraw < k) return 0;
    // G4ECDecay's allowed-transition subshell approximation for daughter Z=82.
    constexpr double l2OverL1 = .079085;
    constexpr double m2OverM1 = .088843;
    if (shellDraw < k + l) return G4UniformRand() < l2OverL1 / (1. + l2OverL1) ? 2 : 1;
    return G4UniformRand() < m2OverM1 / (1. + m2OverM1) ? 5 : 4;
}
inline double betaEnergy() {
    constexpr int bins=1024;
    constexpr double endpoint=2397.5-569.6988-2*510.99895;
    static const auto cdf=[]{
        std::array<double,bins+1> sum{};
        // Geant4 approximates the non-unique second-forbidden shape factor by unity.
        G4BetaDecayCorrections correction(-82,207);
        for(int i=0;i<bins;++i){
            double t=endpoint*(i+.5)/bins, w=1+t/510.99895, p=std::sqrt(w*w-1), nu=(endpoint-t)/510.99895;
            sum[i+1]=sum[i]+p*w*nu*nu*correction.FermiFunction(w)*correction.ShapeFactor(secondForbidden,p,nu);
        }
        return sum;
    }();
    double x=G4UniformRand()*cdf.back();
    int i=std::clamp(int(std::upper_bound(cdf.begin(),cdf.end(),x)-cdf.begin())-1,0,bins-1);
    return endpoint*(i+(x-cdf[i])/(cdf[i+1]-cdf[i]))/bins;
}
template<class Emit>
void generate(bool zeroLifetime, Emit emit) {
    const auto feed=parentFeed(G4UniformRand());
    int level=feed.level;
    const int initial=level;
    double time=0;
    auto particle=[&](Kind kind,double energy,int transition,const G4ThreeVector& dir){
        if(energy>0)emit(kind,energy,time,transition,initial,dir);
    };
    auto vacancy=[&](int shellIndex,int transition){
        auto* deex=G4LossTableManager::Instance()->AtomDeexcitation();
        require(deex!=nullptr,"Bi-207 needs Geant4 atomic relaxation");
        auto* shell=deex->GetAtomicShell(82,static_cast<G4AtomicShellEnumerator>(shellIndex));
        std::vector<G4DynamicParticle*> products;
        deex->GenerateParticles(&products,shell,82,0.,0.);
        for(auto* item:products){
            std::unique_ptr<G4DynamicParticle> owned(item);
            particle(item->GetDefinition()==G4Gamma::Definition()?Xray:Auger,
                     item->GetKineticEnergy()/keV,transition,item->GetMomentumDirection());
        }
        return shell->BindingEnergy()/keV;
    };
    if(feed.positron)particle(BetaPlus,betaEnergy(),0,isotropic());
    else vacancy(captureShell(level),0);
    G4NuclearPolarization pol(82,207,level*keV);
    G4PolarizationTransition angular;
    while(level){
        const Line& line=nextLine(level,(level==898 || level==2340)?G4UniformRand():0.);
        // Always consume the physical waiting-time draw, including in zero mode.
        if(halfLifeNs(level)>0)time+=levelWait(level,G4UniformRand(),zeroLifetime);
        int transition=static_cast<int>(std::lround(line.energy));
        auto channel=radiation(line,G4UniformRand());
        if(channel==Gamma){
            double mu=0,phi=0;
            angular.SampleGammaTransition(&pol,line.j1,line.j2,line.multipole,line.mixed,line.mixing,mu,phi);
            double sinTheta=std::sqrt(std::max(0.,1-mu*mu));
            particle(Gamma,line.energy,transition,{sinTheta*std::cos(phi),sinTheta*std::sin(phi),mu});
        }else if(channel==Conversion){
            double binding=vacancy(conversionShell(line),transition);
            particle(Conversion,line.energy-binding,transition,isotropic());
            pol.Unpolarize();
        }else{
            // Three-body phase-space approximation for the very weak 1770-keV IPF branch.
            const double mass=510.99895, available=line.energy-2*mass;
            const auto weight=[&](double t){return (t+mass)*std::sqrt(t*(t+2*mass));};
            double t;
            do {t=available*G4UniformRand();} while(G4UniformRand()*std::pow(weight(available/2),2)>weight(t)*weight(available-t));
            particle(PairElectron,t,transition,isotropic());
            particle(PairPositron,available-t,transition,isotropic());
            pol.Unpolarize();
        }
        level=line.to;
    }
}
} // namespace bi207
