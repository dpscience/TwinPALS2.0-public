// SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
// SPDX-License-Identifier: MIT
// Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

import {memo,useLayoutEffect,useMemo,useState} from 'react';
import {Help} from './Fields';
import {usePreference} from './Preferences';

import {wavelengthCounts} from './wavelengthData';
import type {WavelengthBank} from './wavelengthData';
const colors=['#128583','#d27a27'];
const mechanisms=['Scintillation','Cherenkov'];
const regions=['Crystal','Optical coupling','PMT window','Other volumes'];
const format=(v:number)=>v.toLocaleString('en-US');
const help='At cathode counts each photon on its first encounter with this detector’s active photocathode, before QE. Detected counts the parent photon of each photoelectron driving the anode. Wavelength is measured at that encounter.\n- Birth material follows the photon’s production volume. PMT window includes light produced in the entrance glass of either detector.\n- The pulse filter uses all accepted photons for this detector and primary stream, before selecting a birth material. Mixed pulses retain separate scintillation and Cherenkov counts. All processed stream rows contribute, independently of preview and energy filters.';

export const WavelengthSpectrum=memo(function WavelengthSpectrum({bank,detector,primary}:{bank:WavelengthBank|null;detector:'A'|'B';primary:string}){
 const [choice,setChoice]=usePreference('detector_inset');
 const {wavelengthStage:stage='incident',wavelengthPulse:pulse=0,wavelengthRegion:region=-1,wavelengthReference:reference=false}=choice;
 const [hover,setHover]=useState<number|null>(null);
 const [svg,setSvg]=useState<SVGSVGElement|null>(null);
 const [size,setSize]=useState({width:360,height:148});
 useLayoutEffect(()=>{
  if(!svg)return;
  const measure=()=>setSize(previous=>{
   const {width,height}=svg.getBoundingClientRect();
   return width>0&&height>0&&(width!==previous.width||height!==previous.height)?{width,height}:previous;
  });
  measure();const observer=new ResizeObserver(measure);observer.observe(svg);
  return ()=>observer.disconnect();
 },[svg]);
 const plot=useMemo(()=>wavelengthCounts(bank,detector,primary,stage,pulse,region,reference),
  [bank,detector,primary,stage,pulse,region,reference]);
 const totals=plot.values.map(v=>v.reduce((a,b)=>a+b,0)),total=totals[0]+totals[1];
 const showRef=reference&&region<=0;
 const active=plot.values[0].map((n,i)=>n+plot.values[1][i]+plot.refs[0][i]+plot.refs[1][i]>0);
 const first=Math.max(0,active.indexOf(true)-1),last=Math.min(400,active.lastIndexOf(true)+1);
 const lo=first*5,hi=(last+1)*5,peak=Math.max(1,...plot.values[0].map((n,i)=>Math.max(n+plot.values[1][i],plot.refs[0][i],plot.refs[1][i])));
 const left=39,right=size.width-10,top=16,bottom=size.height-27,dx=(right-left)/Math.max(1,last-first+1);
 const x=(i:number)=>left+(i-first)*dx,y=(n:number)=>bottom-n/peak*(bottom-top);
 const indices=Array.from({length:Math.max(0,last-first+1)},(_,i)=>i+first);
 const inspected=hover!==null&&hover>=first&&hover<=last?hover:null;
 const percent=(n:number)=>total?(100*n/total).toFixed(1)+'%':'—';
 return <section className="wl-spectrum" aria-label="Wavelength spectrum">
  <div className="wl-stage"><div role="group" aria-label="Photon selection">{(['incident','detected'] as const).map(s=><button key={s} aria-pressed={stage===s} onClick={()=>setChoice(v=>({...v,wavelengthStage:s}))}>{s==='incident'?'At cathode':'Detected'}</button>)}</div><Help text={help} ariaLabel="Wavelength spectrum help"/></div>
  <div className="wl-selects">
   <label>Birth material<select aria-label="Birth material" value={region} onChange={e=>setChoice(v=>({...v,wavelengthRegion:Number(e.target.value)}))}><option value={-1}>All materials</option>{regions.map((r,i)=><option key={r} value={i}>{r}</option>)}</select></label>
   {stage==='detected'&&<label>Pulse origin<select aria-label="Pulse origin" value={pulse} onChange={e=>setChoice(v=>({...v,wavelengthPulse:Number(e.target.value)}))}>{['All pulses','Pure scintillation','Pure Cherenkov','Mixed'].map((s,i)=><option key={s} value={i}>{s}</option>)}</select></label>}
  </div>
  {plot.legacy?<p className="wl-empty">This stream predates wavelength recording.</p>:!plot.ready?<p className="wl-empty">Waiting for the first wavelength counts…</p>:!total?<p className="wl-empty">No photons match this selection in {format(plot.events)} processed rows.</p>:<>
   <div className="wl-summary">{mechanisms.map((m,i)=><span key={m}><i style={{background:colors[i]}}/>{m} <b>{percent(totals[i])}</b></span>)}</div>
   <svg ref={setSvg} viewBox={`0 0 ${size.width} ${size.height}`} role="img" aria-label="Stacked photon counts per 5 nm" tabIndex={0}
    onPointerLeave={()=>setHover(null)} onBlur={()=>setHover(null)}
    onPointerMove={e=>{const matrix=e.currentTarget.getScreenCTM();if(!matrix)return;const px=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()).x;setHover(px<left||px>=right?null:first+Math.floor((px-left)/dx));}}
    onKeyDown={e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();setHover(Math.min(last,Math.max(first,(inspected??first)+(e.key==='ArrowRight'?1:-1))));}}}>
    <text x={left} y="10">Photons / 5 nm</text>
    {(peak<2?[0,1]:[0,Math.floor(peak/2),Math.ceil(peak)]).map(n=><g key={n}><line x1={left} x2={right} y1={y(n)} y2={y(n)} stroke="#dde7ec"/><text x={left-4} y={y(n)+3} textAnchor="end">{format(n)}</text></g>)}
    {indices.map(i=><g key={i}>{plot.values.map((v,m)=>v[i]>0&&<rect key={m} x={x(i)} width={dx} y={y(v[i]+(m?plot.values[0][i]:0))} height={bottom-y(v[i])} fill={colors[m]}/>)}</g>)}
    {showRef&&plot.refs.map((v,m)=><polyline key={m} points={indices.map(i=>(x(i)+dx/2)+','+y(v[i])).join(' ')} fill="none" stroke={m?'#964b12':'#164b62'} strokeWidth="1.5" strokeDasharray={m?'2 3':'5 3'}/>)}
    {inspected!==null&&<line x1={x(inspected)+dx/2} x2={x(inspected)+dx/2} y1={top} y2={bottom} stroke="#273d55" strokeDasharray="3 2"/>}
    {[lo,Math.round((lo+hi)/10)*5,hi].map((v,i)=><text key={i} x={left+(right-left)*(v-lo)/(hi-lo)} y={bottom+13} textAnchor={i===0?'start':i===2?'end':'middle'}>{v>=2000?'≥2000':v}</text>)}
    <text x={(left+right)/2} y={bottom+25} textAnchor="middle">Wavelength (nm)</text>
   </svg>
   <div className="wl-readout">{inspected===null?<>{format(total)} photons · {format(plot.events)} stream rows</>:<>{inspected===400?'≥2000':inspected*5+'–'+(inspected+1)*5} nm · {plot.values.map((v,m)=><span key={m}>{format(v[inspected])} {mechanisms[m].toLowerCase()} ({percent(v[inspected])}) </span>)}</>}</div>
  </>}
  {region<=0&&<label className="wl-ref" title="Crystal source shapes before optical transport. Dashed: catalogue scintillation. Dotted: simulated Cherenkov production. Each is scaled to its selected crystal-origin photon count."><input type="checkbox" checked={reference} onChange={e=>setChoice(v=>({...v,wavelengthReference:e.target.checked}))}/>Crystal emission references</label>}
  {showRef&&<div className="wl-ref-key">– – Catalogue scintillation &nbsp; ··· Generated Cherenkov</div>}
 </section>;
});
