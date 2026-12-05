// SPDX-FileCopyrightText: 2026 Danny Petschke <twinpals@proton.me>
// SPDX-License-Identifier: MIT
// Scientific basis: Dominik Boras (2024), https://doi.org/10.25972/OPUS-37663

import type {ViewSettings} from './Preferences';
import type {ReportPlot} from './reportDensity';
import type {WavelengthBank,wavelengthCounts} from './wavelengthData';

// Embedded in the HTML report. All selections draw from its frozen stream snapshot.
export function reportWavelength(section:HTMLElement,bank:WavelengthBank,initial:Partial<ViewSettings['detector_inset']>,
 roles:Record<string,string>,counts:typeof wavelengthCounts,draw:(plot:ReportPlot,target:HTMLElement)=>void){
 section.hidden=false;
 const controls=document.createElement('div'),target=document.createElement('div');
 controls.className='plot-actions';
 section.append(controls,target);
 function select(label:string,options:[string,string][],value:string){
  const field=document.createElement('label'),input=document.createElement('select');
  field.textContent=label+' ';
  for(const [key,name] of options)input.add(new Option(name,key));
  if(options.some(([key])=>key===value))input.value=value;
  field.append(input);controls.append(field);
  return input;
 }
 const detector=select('Detector',[['A','A'],['B','B']],initial.detector??'A');
 const primary=select('Primary',[['all','All primaries'],...Object.keys(bank).map((r):[string,string]=>[r,roles[r]??r])],initial.primary??'all');
 const stage=select('Photon selection',[['incident','At cathode'],['detected','Detected']],initial.wavelengthStage??'incident');
 const material=select('Birth material',[['-1','All materials'],['0','Crystal'],['1','Optical coupling'],['2','PMT window'],['3','Other volumes']],String(initial.wavelengthRegion??-1));
 const pulse=select('Pulse origin',[['0','All pulses'],['1','Pure scintillation'],['2','Pure Cherenkov'],['3','Mixed']],String(initial.wavelengthPulse??0));
 const label=document.createElement('label'),reference=document.createElement('input');
 reference.type='checkbox';reference.checked=!!initial.wavelengthReference;
 label.append(reference,' Crystal emission references');controls.append(label);
 function render(){
  const detected=stage.value==='detected',region=Number(material.value);
  pulse.parentElement!.hidden=!detected;label.hidden=region>0;
  const showRef=reference.checked&&region<=0;
  const result=counts(bank,detector.value==='A'?'A':'B',primary.value,detected?'detected':'incident',Number(pulse.value),region,showRef);
  target.replaceChildren();
  const totals=result.values.map(v=>v.reduce((sum,n)=>sum+n,0)),total=totals[0]+totals[1];
  if(result.legacy||!result.ready||!total){
   const note=document.createElement('p');
   note.textContent=result.legacy?'The selection includes a stream that predates wavelength recording.':
    !result.ready?'No wavelength snapshot was available at export.':`No photons match this selection in ${result.events.toLocaleString()} processed rows.`;
   target.append(note);return;
  }
  const curves=showRef?[...result.values,...result.refs]:result.values;
  const active=curves[0].map((_,i)=>curves.some(v=>v[i]>0));
  const first=Math.max(0,active.indexOf(true)-1),last=Math.min(400,active.lastIndexOf(true)+1);
  const names=['Scintillation','Cherenkov','Catalogue scintillation','Generated Cherenkov'];
  const colors=['#128583','#d27a27','#164b62','#964b12'];
  const note=`${total.toLocaleString()} photons · ${result.events.toLocaleString()} processed rows. `+
   totals.map((n,i)=>`${names[i]} ${(100*n/total).toFixed(1)}%`).join(' · ')+
   (showRef?'. Dashed curves show crystal emission before transport, scaled to the selected crystal-origin counts.':'')+
   (last===400?' The final bin includes all wavelengths ≥2000 nm.':'');
  draw({title:'Detector '+detector.value+' · '+stage.selectedOptions[0].text,xLabel:'Wavelength (nm)',yLabel:'Photons / 5 nm',note,
   series:curves.map((v,m)=>({name:names[m],color:colors[m],dashed:m>=2,
    points:v.slice(first,last+1).map((n,j):[number,number]=>[(first+j)*5+2.5,n])}))},target);
 }
 controls.addEventListener('change',render);render();
}
