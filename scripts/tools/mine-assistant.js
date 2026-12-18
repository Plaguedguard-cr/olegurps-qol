import {HT_MINES,LIMPET_BODIES,minePayloads,resolveMine} from './mine-catalog.js';
import {readMines,requestMineOperation,canManageMine,mineIsFinished,mineResultHTML,latestMineTargets,MINE_SCOPE} from './mine-service.js';
import {mt as t,mineEscape as esc} from './mine-localization.js';
import {utGrenadeChoices,utPayloadLabel} from './grenade-ut.js';
import {utChemicalName,utSwarmName} from './ut-nomenclature.js';
import {blastText,blastTargetControls,targetsFromControl,mergeBlastTargets,snapshotBlastTarget,openBlastTargets} from './explosion-targets.js';
import {explosionEffectFields,captureBlastFields} from './explosion-effect-fields.js';
import {mineDistance,mineSector} from './mine-rules.js';
import {generateId} from '../random-id.js';

export async function mountMineAssistant(root,{dialog,runtime=globalThis}={}){
  const panel=root.querySelector('[data-mine-panel]');if(!panel)return null;
  const rt=runtime,game=rt.game,user=game.user,catalogs=rt.OleGURPSQOL?.catalogs;await catalogs?.load();
  let draft={id:'tmi35',theatre:true,actorId:'',bodyId:'hand64',payloadId:'he',tl:9,facing:0,place:'',heightFeet:'',groundElevationFeet:0,...user.getFlag(MINE_SCOPE,'minePreferences')};
  let group=null,groupBatch=null;
  const bt=key=>blastText(key,rt);
  let selected=null,targets=[],busy=false,closed=false,picker=null,atmosphere='normal',layoutPending=false;const expanded=new Set();
  function fitWindow(){
    if(layoutPending)return;layoutPending=true;
    rt.requestAnimationFrame(()=>{layoutPending=false;if(closed)return;const element=dialog.element;if(!element?.getBoundingClientRect)return;
      const r=element.getBoundingClientRect(),height=rt.innerHeight;
      if(r.bottom>height-10||r.top<10)dialog.setPosition({top:Math.max(10,Math.min(r.top,height-r.height-15))});
    });
  }
  const opt=(v,label,value)=>`<option value="${esc(v)}" ${String(v)===String(value)?'selected':''}>${esc(label)}</option>`;
  const field=(key,label,value,type='number',attributes='')=>`<label>${esc(t(label))}<input data-mine-field="${key}" type="${type}" value="${esc(value??'')}" ${attributes}></label>`;
  const check=(key,label,value=false)=>`<label class="og-grenade-check"><span>${esc(t(label))}</span><input data-mine-field="${key}" type="checkbox" ${value?'checked':''}></label>`;
  const button=(action,label,extra='')=>`<button type="button" data-mine-action="${action}" ${busy?'disabled':''} ${extra}>${esc(t(label))}</button>`;
  const selection=()=>draft.id==='ut'?{...draft,tl:Number(draft.tl)}:{id:draft.id};
  const profile=()=>resolveMine(selection(),catalogs);
  const events=()=>readMines(rt).events.filter(e=>canManageMine(e,user,rt));
  const active=()=>events().find(e=>e.id===selected);
  const actorOptions=value=>opt('',t('None'),value)+game.actors.filter(a=>a.isOwner).map(a=>opt(a.id,a.name,value)).join('');
  function capture(){
    for(const input of panel.querySelectorAll('[data-mine-field]'))draft[input.dataset.mineField]=input.type==='checkbox'?input.checked:input.value;
    for(const element of panel.querySelectorAll('[data-mine-target]')){
      const target=targets[Number(element.dataset.mineTarget)];if(!target)continue;
      if(!group?.rendered)captureBlastFields(element,target);
    }
    atmosphere=panel.querySelector('[data-mine-atmosphere]')?.value??atmosphere;
    for(const details of panel.querySelectorAll('details[data-mine-details]'))details.open?expanded.add(details.dataset.mineDetails):expanded.delete(details.dataset.mineDetails);
  }
  function targetHTML(target,index,p,compact=false){
    const language=compact?game.i18n?.lang:'ru';
    const {targetField,targetCheck,effectHTML}=explosionEffectFields(rt,language);
    const local=key=>t(key,language);
    return `<section data-mine-target="${index}" class="og-mine-target">${compact?'':`<div class="og-mine-grid">${targetField('name','Name',target.name,'text')}${targetField('distance','Distance',target.distance)}</div>`}
      <details data-mine-details="target-${index}" ${expanded.has('target-'+index)?'open':''}><summary>${esc(local('Details'))}</summary><div class="og-mine-grid">
      ${compact?'':`<label>${esc(t('Actor'))}<select data-target-field="actorId">${actorOptions(target.actorId)}</select></label>`}
      ${targetField('elevationFeet','Elevation',target.elevationFeet??'')}${targetField('sm','SM',target.sm??0)}
      <label>Bodyplan<select data-target-field="bodyplan">${['humanoid','quadruped','winged-quadruped','hexapod','winged-hexapod','centaur','avian'].map(b=>opt(b,b,target.bodyplan??'humanoid')).join('')}</select></label>
      ${compact?'':`<label>${esc(t('Posture'))}<select data-target-field="postureModifier">${[[0,'Standing'],[-2,'Prone']].map(([v,k])=>opt(v,t(k),target.postureModifier??0)).join('')}</select></label>`}
      ${targetField('blastCoverDR','BlastDR',target.blastCoverDR??0)}${targetField('projectileCoverDR','CoverDR',target.projectileCoverDR??0)}${targetField('coveredLocations','CoverHits',Array.isArray(target.coveredLocations)?target.coveredLocations.join(', '):target.coveredLocations??'','text')}${targetField('partialCoveredLocations','HalfCover',Array.isArray(target.partialCoveredLocations)?target.partialCoveredLocations.join(', '):target.partialCoveredLocations??'','text')}
      ${p.directed?targetCheck('inSector','Sector',target.inSector)+targetField('modifier','Modifier',target.modifier??0)+targetCheck('immobile','Immobile',target.immobile):''}
      ${p.dropAvoidsFragments?targetCheck('dropImmediately','Drop',target.dropImmediately):''}
      ${p.directed?targetField('dodged','Dodge',target.dodged??0):''}
      ${p.requiresContact?targetCheck('contact','DirectContact',target.contact):''}</div>${effectHTML(p,target)}
      <p>${esc(local('Geometry'))}</p>${compact?'':targetCheck('coverChecked','Cover',target.coverChecked)}</details>
      ${compact?targetCheck('coverChecked','Cover',target.coverChecked):button('remove-target','Remove',`data-index="${index}"`)}</section>`;
  }
  function render(){
    if(closed)return;
    let p,validationError;
    try {p=profile();} catch (error) {validationError=error.message;}
    const e=active(),hidden=new Set(user.getFlag(MINE_SCOPE,'mineHiddenHistory')??[]),history=events().filter(e=>e.state==='done'&&!hidden.has(e.id));
    const payloads=minePayloads(catalogs,draft.bodyId,Number(draft.tl));
    const inProgress=e?.groups?.find(batch=>batch.state!=='done');
    const editable=e && (e.state==='placed'||e.state==='done');
    panel.innerHTML=`<div class="og-mine-grid"><label>${esc(t('Model'))}<select data-mine-field="id">${HT_MINES.map(p=>opt(p.id,p.name,draft.id)).join('')}${opt('ut','Limpet Mine (UT147)',draft.id)}</select></label>
      <label>${esc(t('Actor'))}<select data-mine-field="actorId">${actorOptions(draft.actorId)}</select></label></div>
      ${draft.id==='ut'?`<div class="og-mine-grid"><label>${esc(t('Size'))}<select data-mine-field="bodyId">${LIMPET_BODIES.map(b=>opt(b.id,b.name,draft.bodyId)).join('')}</select></label>
      <label>${esc(t('TL'))}<select data-mine-field="tl">${[9,10,11,12].map(n=>opt(n,n,draft.tl)).join('')}</select></label>
      <label>${esc(t('Payload'))}<select data-mine-field="payloadId">${opt('', '–',draft.payloadId)}${payloads.map(v=>opt(v.id,utPayloadLabel(v),draft.payloadId)).join('')}</select></label>
      ${['biochemical_aerosol','biochemical_liquid','swarm'].includes(draft.payloadId)?`<label>${esc(t('Substance'))}<select data-mine-field="${draft.payloadId==='swarm'?'swarmType':'chemicalId'}">${opt('','–','')}${utGrenadeChoices(draft.payloadId,draft.tl).map(c=>opt(c.id,(draft.payloadId==='swarm'?utSwarmName(c.id):utChemicalName(c.id))??c.name,draft[draft.payloadId==='swarm'?'swarmType':'chemicalId'])).join('')}</select></label>`:''}
      ${['mininuke','micro_antimatter'].includes(draft.payloadId)?`<label>${esc(t('Setting'))}<select data-mine-field="setting">${opt('','–',draft.setting)}${Object.keys(payloads.find(v=>v.id===draft.payloadId)?.damage_table??{}).map(s=>opt(s,s,draft.setting)).join('')}</select></label>`:''}
      ${draft.payloadId==='message_psi_bomb'?field('message','Message',draft.message,'text'):''}${draft.payloadId==='stasis'?field('durationValue','Duration',draft.durationValue)+ '<input type="hidden" data-mine-field="durationUnit" value="minutes">':''}
      ${['biochemical_aerosol','biochemical_liquid','swarm'].includes(draft.payloadId)?field('payloadNote','Note',draft.payloadNote,'text'):''}</div>`:''}
      ${p?`<p>${esc(p.source)} · ${esc(p.blast?.formula??p.primary??p.direct?.formula??'')} ${esc(p.blast?.type??'')}${p.fragments?' ['+esc(p.fragments.formula)+']':''}${p.directed?' · '+p.directed.sector+'° · '+p.directed.maxRange+' yd · '+p.directed.pellets+' × '+p.directed.formula+'('+p.directed.divisor+') '+p.directed.type:''}</p>`:''}
      <div class="og-mine-grid">${check('theatre','Theatre',draft.theatre)}${field('place','ManualPlace',draft.place,'text')}${p?.burstHeightFeet===null?field('heightFeet','Height',draft.heightFeet):p?'<p>'+esc(t('Height'))+': '+p.burstHeightFeet+'</p>':''}
      ${p?.directed?field('facing','Facing',draft.facing):''}${!draft.theatre?field('groundElevationFeet','GroundElevation',draft.groundElevationFeet):''}</div>
      ${p?.burstHeightFeet===null?'<p>'+esc(t('HeightUnknown'))+'</p>':''}
      ${validationError?'<p role="status">'+esc(validationError)+'</p>':''}
      ${button(draft.theatre?'place':'pick',draft.theatre?'Place':'Pick',p?'':'disabled')}
      <h4>${esc(t('Devices'))}</h4>${events().filter(e=>!mineIsFinished(e)).map(e=>{
        const attrs=`data-id="${esc(e.id)}"`;
        return `<div class="og-mine-device"><span>${esc(e.profile.name)} · ${esc(e.place||(!e.theatre?(game.scenes.get(e.map?.sceneId)?.name??t('Map')):t('Theatre')))}${e.profile.directed?' · '+e.facing+'°':''}</span>
          ${button('select',e.state==='placed'?'Detonate':'Resume',attrs)}${e.state==='placed'&&!e.groups?.length?button('remove-mine','RemoveMine',attrs):''}</div>`;
      }).join('')||'<p>'+esc(t('Empty'))+'</p>'}
      ${e?`<section class="og-mine-resolution"><h4>${esc(e.profile.name)}</h4>${editable?`<label>${esc(t('Atmosphere'))}<select data-mine-atmosphere>${(e.profile.payloadEffect?['normal','very-thin','trace','vacuum']:['normal','trace','vacuum','water']).map(v=>opt(v,t({normal:'Normal','very-thin':'Thin',trace:'Trace',vacuum:'Vacuum',water:'Water'}[v]),atmosphere)).join('')}</select></label>
      ${group?.rendered?'':targets.map((target,i)=>targetHTML(target,i,e.profile)).join('')}
      <fieldset ${group?.rendered?'disabled':''}>${blastTargetControls(e.map,rt)}
        <div class="og-mine-grid">${button('add-target','Add')}${!e.theatre&&e.state==='placed'&&!inProgress?button('scan','Scan'):''}</div>
        <button type="button" data-mine-action="group">${esc(bt('Group'))}</button>
        ${e.state==='placed'&&!inProgress?button('confirm','Confirm'):''}
      </fieldset>
      ${inProgress?button('resume-group','Resume'):''}
      ${inProgress&&user.isGM?`<label>${esc(t('RecoveryNote'))}<input data-recovery-note></label>
        ${inProgress.receipts.filter(r=>r.state==='resolving').map(r=>`<div>${esc(r.key)}${button('recover','Retry',`data-key="${esc(r.key)}" data-decision="retry"`) }${button('recover','Done',`data-key="${esc(r.key)}" data-decision="done"`)}</div>`).join('')}`:''}`:
      `<p>${esc(t('Recovery'))}</p>${e.result?mineResultHTML(e):''}${button('resume','Resume')}${user.isGM?`<label>${esc(t('RecoveryNote'))}<input data-recovery-note></label>${[...(e.state==='calculating'?[{key:'calculation',state:'resolving'}]:e.receipts)].filter(r=>r.state==='resolving').map(r=>`<div>${esc(r.key)}${button('recover','Retry',`data-key="${esc(r.key)}" data-decision="retry"`)}${r.key!=='calculation'?button('recover','Done',`data-key="${esc(r.key)}" data-decision="done"`):''}</div>`).join('')}`:''}`}${button('cancel','Cancel')}</section>`:''}
      <details data-mine-details="history" ${expanded.has('history')?'open':''}><summary>${esc(t('History'))} (${history.length})</summary>${button('clear','Clear')}${history.map(e=>`<details><summary>${esc(e.profile.name)} – ${esc(e.initiatorName)} · ${esc([...latestMineTargets(e).values()].map(row=>row.target.name).join(', '))}</summary>${e.result?mineResultHTML(e):''}${(e.groups??[]).filter(batch=>batch.state==='done').map(mineResultHTML).join('')}${button('select','Resume',`data-id="${esc(e.id)}"`)}</details>`).join('')}</details>`;
    fitWindow();
  }
  function initialize(row,event){
    const latest=latestMineTargets(event).get(row.id);
    if(latest&&!row.previousAttempt){
      Object.assign(row,latest.target,{processed:true,previousAttempt:latest.attempt});
      return row;
    }
    snapshotBlastTarget(row,event.map,rt);
    row.elevationFeet??=event.map?'':0;
    row.coverChecked??=false;
    if(event.profile.directed&&Number.isFinite(row.bearing)){
      const inSector=mineSector(row.bearing,event.facing,event.profile.directed.sector);
      if(row.inSector==null||row.inSector===row.automatic.inSector)row.inSector=inSector;
      row.automatic.inSector=inSector;
    }else row.inSector??=false;
    return row;
  }
  async function run(action,element={dataset:{}}){
    capture();if(busy)return;busy=true;
    try{
      if(['place','pick'].includes(action)){
        const selectedProfile=profile();
        if(selectedProfile.burstHeightFeet===null&&draft.heightFeet==='')throw Error(t('HeightUnknown'));
        let map=null;
        if(action==='pick'){
          const m=await import('./grenade-map.js');picker=new AbortController();map=await m.pickGrenadePoint({runtime:rt,signal:picker.signal});picker=null;if(!map)return;
          map.groundElevationFeet=Number(draft.groundElevationFeet);
        }
        await requestMineOperation('place',null,{selection:selection(),actorId:draft.actorId||null,theatre:action==='place',map,place:draft.place,facing:Number(draft.facing),heightFeet:selectedProfile.burstHeightFeet??Number(draft.heightFeet)},rt);
        await user.setFlag(MINE_SCOPE,'minePreferences',structuredClone(draft));
      }
      if(action==='select'){
        if(group?.rendered)await group.close();
        selected=element.dataset.id;groupBatch=null;
        targets=[...latestMineTargets(active()).values()].map(row=>({...row.target,processed:true,previousAttempt:row.attempt}));
      }
      if(action==='remove-mine'){
        const id=element.dataset.id;
        await requestMineOperation('remove',id,{},rt);
        if(selected===id){selected=null;targets=[];}
      }
      if(action==='pick-targets')mergeBlastTargets(targets,targetsFromControl(element,panel,active()?.map,element._blastShift,rt).map(row=>initialize(row,active())));
      if(action==='group'){
        if(group?.rendered){group.bringToFront();return;}
        const event=active(),id=event.id,environment=atmosphere,groupTargets=targets;
        group=await openBlastTargets({name:event.profile.name,rows:groupTargets,origin:event.map,horizontal:true,runtime:rt,
          initialize:row=>initialize(row,active()??event),details:(row,i)=>targetHTML(row,i,event.profile,true),
          range:row=>row.distance!==''&&row.distance!=null&&row.elevationFeet!==''&&row.elevationFeet!=null&&row.distance>=0
            ? mineDistance(event.profile,row,event.heightFeet).toFixed(2):'–',
          capture:captureBlastFields,
          calculate:async rows=>{
            const saved=active();
            const pending=saved.groups?.find(batch=>batch.state!=='done');
            const batchId=pending?.id.slice((id+'-group-').length)??(groupBatch??=generateId(rt,{preferFoundry:true}));
            const result=await requestMineOperation('group',id,{batchId,targets:rows,atmosphere:environment},rt);
            const batch=result.groups.find(record=>record.id===id+'-group-'+batchId);
            groupBatch=null;
            for(const row of groupTargets)if(batch.result.targets.some(savedRow=>savedRow.target.id===row.id)){
              row.processed=true;row.previousAttempt=batch.id;
            }
          }});
        group.addEventListener('close',()=>{group=null;render();},{once:true});
      }
      if(action==='resume-group'){
        const pending=active()?.groups?.find(batch=>batch.state!=='done');
        if(!pending)return;
        const result=await requestMineOperation('group',selected,{batchId:pending.id.slice((selected+'-group-').length)},rt);
        const latest=latestMineTargets(result);
        for(const [id,row]of latest){
          const target=targets.find(t=>t.id===id);
          if(target)Object.assign(target,row.target,{processed:true,previousAttempt:row.attempt});
          else targets.push({...row.target,processed:true,previousAttempt:row.attempt});
        }
      }
      if(action==='add-target')targets.push({id:String(targets.reduce((n,t)=>Math.max(n,Number(t.id)||0),0)+1),name:'',distance:'',elevationFeet:'',coverChecked:false,inSector:false});
      if(action==='remove-target')targets.splice(Number(element.dataset.index),1);
      if(action==='scan'){const m=await import('./mine-map.js');targets=m.mineMapTargets(active(),rt);}
      if(action==='confirm'){await requestMineOperation('detonate',selected,{targets,atmosphere},rt);selected=null;targets=[];}
      if(action==='resume'){await requestMineOperation('resume',selected,{},rt);selected=null;targets=[];}
      if(action==='recover'){await requestMineOperation('recover',selected,{key:element.dataset.key,decision:element.dataset.decision,batchId:active()?.groups?.find(batch=>batch.state!=='done')?.id.slice((selected+'-group-').length),note:panel.querySelector('[data-recovery-note]')?.value??''},rt);}
      if(action==='cancel'){await group?.close();selected=null;targets=[];}
      if(action==='clear')await user.setFlag(MINE_SCOPE,'mineHiddenHistory',[...new Set([...(user.getFlag(MINE_SCOPE,'mineHiddenHistory')??[]),...events().filter(e=>e.state==='done').map(e=>e.id)])]);
    }finally{busy=false;render();}
  }
  panel.addEventListener('click',async click=>{const b=click.target.closest('[data-mine-action],[data-blast-add]');if(!b)return;click.preventDefault();click.stopPropagation();try{b._blastShift=click.shiftKey;await run(b.dataset.mineAction??'pick-targets',b);}catch(error){rt.ui.notifications.error(error.message);}});
  panel.addEventListener('change',event=>{capture();if(['id','bodyId','tl','payloadId','theatre','chemicalId','swarmType','setting'].includes(event.target.dataset.mineField))render();});
  const hooks=[['updateSetting',rt.Hooks.on('updateSetting',setting=>{if(setting.key===MINE_SCOPE+'.placedMines'){capture();render();}})]];
  const originalClose=dialog.close.bind(dialog);dialog.close=async function(...args){closed=true;await group?.close();picker?.abort();for(const [name,id]of hooks)rt.Hooks.off(name,id);return originalClose(...args);};
  const controller={run,refresh:render,get draft(){return structuredClone(draft);},select(value){capture();Object.assign(draft,value);render();},get targets(){return structuredClone(targets);},setTargets(value){targets=structuredClone(value);render();},get selected(){return selected;}};
  dialog.mines=controller;render();return controller;
}
