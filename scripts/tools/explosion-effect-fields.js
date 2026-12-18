import {mineEscape as esc, mt} from './mine-localization.js';
import {grenadeProtection,grenadeHasCheck} from './grenade-effect-chat.js';
import {blastActor} from './explosion-targets.js';

export function captureBlastFields(element,target){
  for(const input of element.querySelectorAll('[data-target-field]')){
    const key=input.dataset.targetField;
    const value=input.type==='checkbox'?input.checked:input.type==='number'?(input.value===''?'':Number(input.value)):input.value;
    if(key.startsWith('effect.'))(target.effect??={})[key.slice(7)]=value;
    else target[key]=value;
  }
}

export function explosionEffectFields(runtime=globalThis, language='ru', grenade=false){
  const t=key=>mt(key,language);
  const targetField=(key,label,value,type='number')=>`<label>${esc(t(label))}<input data-target-field="${key}" type="${type}" value="${esc(value??'')}" ${type==='number'?'step="any"':''}></label>`;
  const targetCheck=(key,label,value=false)=>`<label class="og-grenade-check"><span>${esc(t(label))}</span><input data-target-field="${key}" type="checkbox" ${value?'checked':''}></label>`;
  function effectHTML(p,target){
    const e=p.payloadEffect;if(!e)return '';const actor=blastActor(target,runtime);
    const defaults=grenadeHasCheck(p)&&actor?grenadeProtection(p,actor).choices:{};
    const v=target.effect={...defaults,...target.effect};
    let html=targetCheck('effect.exposed','Exposed',v.exposed!==false)+targetCheck('effect.protected','Protected',v.protected)+targetCheck('effect.immune','Immune',v.immune);
    if(e.chemical?.checks?.length)html+=grenade?
      `<label>${esc(t('Effect'))}<select data-target-field="effect.checkId">${e.chemical.checks.map(c=>`<option value="${esc(c.id)}" ${c.id===v.checkId?'selected':''}>${esc(c.label)}</option>`).join('')}</select></label>`:
      `<p>${e.chemical.checks.map(c=>esc(c.label)).join(' · ')}</p>`;
    if(grenade)html+=`<label>${esc(t('Atmosphere'))}<select data-target-field="effect.atmosphere">${Object.entries({normal:'Normal','very-thin':'Thin',trace:'Trace',vacuum:'Vacuum'}).map(([id,label])=>`<option value="${id}" ${id===v.atmosphere?'selected':''}>${esc(t(label))}</option>`).join('')}</select></label>`;
    if(['strobe','warbler','flare'].includes(e.family))html+=targetCheck('effect.protectedSense','ProtectedSense',v.protectedSense);
    if(e.family==='strobe')html+=targetCheck('effect.epilepsy','Epilepsy',v.epilepsy);
    if(e.family==='warbler')html+=targetField('effect.elapsedSeconds','Elapsed',v.elapsedSeconds??0);
    if(e.family==='flare')html+=targetCheck('effect.darkness','Dark',v.darkness)+targetCheck('effect.contact','DirectContact',v.contact);
    if(e.family==='emp')html+=targetCheck('effect.electrical','Electrical',v.electrical)+targetField('effect.dr','DR',v.dr??0);
    if(['psi_bomb','message_psi_bomb','terror_psi_bomb'].includes(e.family))html+=targetField('effect.mindShield','MindShield',v.mindShield??0)+targetCheck('effect.digitalMind','Digital',v.digitalMind);
    if(e.family==='terror_psi_bomb'){
      html+=targetField('effect.fearValue','Fear',v.fearValue??(grenade?actor?.system?.frightcheck:''));
      if(grenade)html+=targetCheck('effect.rule15','Rule15',v.rule15);
    }
    if(e.family==='vortex')html+=targetCheck('effect.gravity','Gravity',v.gravity)+targetField('effect.objectExtent','Extent',v.objectExtent??'');
    if(e.family==='tangler')html+=targetField('effect.layers','Layers',v.layers??1)+targetField('effect.strandDamage','StrandDamage',v.strandDamage??0);
    if(!grenade&&e.components.some(c=>c.radiation))html+=targetField('effect.radiationFactor','RadiationFactor',v.radiationFactor??1);
    if(!grenade&&e.chemical?.id==='disassembler')html+=targetField('effect.sealedDR','SealedDR',v.sealedDR??0);
    if(['procedure','swarm'].includes(e.kind)||e.kind==='chemical'&&!e.chemical.checks.length)html+=targetCheck('effect.confirmed','ConfirmEffect',v.confirmed)+targetField('effect.note','Note',v.note??'','text');
    html+=targetField('effect.modifier','Modifier',v.modifier??0);
    return `<details><summary>${esc(t('Effect'))}</summary><div class="og-mine-grid">${html}</div><p>${esc(e.rules.join(' '))}</p></details>`;
  }
  return {targetField,targetCheck,effectHTML};
}
