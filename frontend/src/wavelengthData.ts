// SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
// SPDX-License-Identifier: MIT
// Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

type Series=[number,number,number,number,[number,number][]];
export type WavelengthBank=Record<string,{
 definition:{bin_nm:number;overflow_bin:number;emission:number[][]}|null;
 snapshot:{events:number;series:Series[]}|null;legacy:boolean;
}>;

// Shared by the live inset and the standalone HTML report.
export function wavelengthCounts(bank:WavelengthBank|null, detector:'A'|'B', primary:string,
 stage:'incident'|'detected', pulse:number, region:number, reference:boolean) {
  const entries=Object.entries(bank??{}).filter(([role])=>primary==='all'||role===primary).map(([,entry])=>entry);
  const channel=detector==='A'?0:1;
  const values=[Array<number>(401).fill(0),Array<number>(401).fill(0)];
  const refs=values.map(v=>v.slice());
  let events=0;
  for(const {definition,snapshot} of entries){
   if(!definition||!snapshot)continue;
   events+=snapshot.events;
   const crystal=[[0,0],[0,0]],produced=[Array<number>(401).fill(0),Array<number>(401).fill(0)];
   for(const [d,s,r,m,points] of snapshot.series){
    if(s===4){for(const [i,n] of points)produced[d][i]+=n;continue;}
    if(d!==channel)continue;
    if(stage==='incident'?s!==0:s===0||(pulse!==0&&s!==pulse))continue;
    if(region!==-1&&region!==(r===4?0:r))continue;
    for(const [i,n] of points){values[m-1][i]+=n;if(r===0||r===4)crystal[r===0?0:1][m-1]+=n;}
   }
   if(reference&&(region===-1||region===0)){
    for(let source=0;source<2;source++){
     const total=produced[source].reduce((a,b)=>a+b,0);
     for(let i=0;i<401;i++){
      refs[0][i]+=crystal[source][0]*definition.emission[source][i];
      if(total)refs[1][i]+=crystal[source][1]*produced[source][i]/total;
     }
    }
   }
  }
  return {values,refs,events,legacy:entries.some(e=>e.legacy),ready:entries.some(e=>e.snapshot)};

}
