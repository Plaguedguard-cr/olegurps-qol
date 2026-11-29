import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {CatalogService} from '../scripts/catalog-service.js';
import {calculateWeaponWeight,setWeaponBackpack,setManualWeaponMass} from '../scripts/tools/weapon-weight.js';
import {WeaponListVisibility,weaponStateKey} from '../scripts/tools/weapon-list-visibility.js';
import {WEAPON_MASS_DATA as data} from '../scripts/weapon-mass-data.js';
const catalogs=new CatalogService({fetcher:async url=>({ok:true,json:async()=>JSON.parse(await fs.readFile(new URL('../data/catalogs/'+url.split('/').at(-1),import.meta.url),'utf8'))}),logger:{info(){},warn(){},error(){}}});
await catalogs.load();
const settings={enabled:true,A:true,B:true,C:true,D:true};
const user={id:'owner',uuid:'User.owner',getFlag:()=>undefined};globalThis.game={user};
const clone=x=>structuredClone(x);
function fixture({model='eT448e6j7QT5yBB9-',mode='W27s4Lm8QlkKVKUPn',ammoId='ht_7_62x39mm',book='ht',magazines=[25,25],loose=0,capacity=30}={}){
 const type={source:'catalog',book,kind:'ammo-item',ammoId,key:book+':'+ammoId,name:ammoId},w={id:'carrier',name:'weapon',standaloneWeaponId:'instance',standaloneModeId:mode,capacity,
 ammunitionInventory:{version:1,installedId:'mag0',stocks:[{key:type.key,type,rounds:loose}],magazines:magazines.map((rounds,i)=>({id:'mag'+i,weaponId:'carrier',capacity,rounds,ammoKey:type.key}))}};
 const flags={world:{gurpsAmmoManager:{version:10,weapons:[w]}},'olegurps-qol':{standaloneWeapons:{version:1,weapons:[{id:'instance',name:'weapon',source:{equipmentId:model},modes:[{modeId:mode}]}]}}};
 const actor={id:'a',uuid:'Actor.a',isOwner:true,items:new Map(),system:{melee:{},ranged:{},equipment:{}},flags,getFlag(s,k){return flags[s]?.[k];},async update(patch){for(const [path,v] of Object.entries(patch)){let x=this;const keys=path.split('.');for(const k of keys.slice(0,-1))x=x[k]??={};x[keys.at(-1)]=clone(v);}return this;}};
 return {actor,w,type,read:(options={})=>calculateWeaponWeight(actor,{catalogs,settings,...options})};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
test('catalogs load with exact public coverage and finite nonnegative confirmed components',()=>{
 assert.equal(catalogs.getDiagnostics().state,'ready');assert.equal(Object.keys(data.weapons).length,1256);assert.equal(Object.keys(data.ammo).length,635);
 for(const collection of [data.weapons,data.ammo,data.feeds])for(const row of Object.values(collection))for(const key of ['baseLb','unitLb','emptyLb'])if(row[key]!=null)assert.ok(Number.isFinite(row[key])&&row[key]>=0);
 assert.equal(catalogs.getEquipment('eT448e6j7QT5yBB9-').mass.baseLb,9.5);
 assert.ok(catalogs.getAmmoItem('ht','olegurps_lemat_18g_shot_charge').mass);
});
test('AK source WPS .036, body9.5 and tare .72: two 25-round magazines =12.74',()=>{const {read}=fixture();near(read().knownLb,12.74);assert.equal(read().complete,true);});
for(const [rounds,expected] of [[0,10.22],[30,11.3],[25,11.12]])test('single magazine physical load '+rounds,()=>near(fixture({magazines:[rounds]}).read().knownLb,expected));
test('two full spares are counted even when inactive; selection is mass neutral',()=>{const {read,w}=fixture({magazines:[25,30,30]});near(read().knownLb,14.72);w.ammunitionInventory.installedId='mag2';near(read().knownLb,14.72);});
test('loose stocks are separate; legacy projected fields never contribute twice',()=>{const {read,w}=fixture({loose:10});near(read().knownLb,13.1);w.totalAmmo=999999;w.magazines=[9999];near(read().knownLb,13.1);});
test('spending reduces physical mass; loading preserves it',()=>{const {read,w}=fixture({loose:10});const before=read().knownLb;w.ammunitionInventory.magazines[0].rounds--;near(before-read().knownLb,.036);w.ammunitionInventory.stocks[0].rounds-=5;w.ammunitionInventory.magazines[0].rounds+=5;near(before-read().knownLb,.036);});
for(const [category,amount] of [['A',9.5],['B',1.44],['C',1.8],['D',.36]])test('independent category '+category,()=>{const {read}=fixture({loose:10});const full=read().knownLb;near(full-read({settings:{...settings,[category]:false}}).knownLb,amount);});
test('global off leaves all saved resources and manual choices intact',()=>{const {read,actor}=fixture();const before=JSON.stringify(actor.flags);near(read({settings:{...settings,enabled:false}}).knownLb,0);assert.equal(JSON.stringify(actor.flags),before);});
test('unknown body retains known loaded ammunition and reports incomplete',()=>{const {read}=fixture({model:'absent-model'});assert.equal(read().complete,false);near(read().knownLb,3.24);});
test('unknown nonstandard feed has no invented zero tare',()=>{const {read}=fixture({capacity:99});assert.equal(read().complete,false);near(read().knownLb,11.3);assert.ok(read().groups[0].atoms.filter(a=>a.category==='B').every(a=>a.unitLb===null));});
test('manual replacement is per component, shared and never added twice',async()=>{const {read,actor}=fixture({model:'absent-model'});await setManualWeaponMass(actor,'standalone:instance','body',{mode:'replace',value:9});near(read().knownLb,12.24);near(read().knownLb,12.24);assert.equal(read().groups[0].atoms[0].provenance,'USER_DEFINED');await setManualWeaponMass(actor,'standalone:instance','body',{mode:'auto',value:9});assert.equal(read().complete,false);});
test('manual add keeps the source and explicit missing mass separately',async()=>{const {read,actor}=fixture();await setManualWeaponMass(actor,'standalone:instance','body',{mode:'add',value:2});near(read().knownLb,14.74);});
test('manual ammo unit follows subsequent actual quantities',async()=>{const {read,actor,w,type}=fixture();await setManualWeaponMass(actor,'standalone:instance','ammo:'+type.key,{mode:'replace',value:.1});const before=read().knownLb;w.ammunitionInventory.magazines[0].rounds-=2;near(before-read().knownLb,.2);});
test('shared hide excludes all modes, preserves backpack and ignores old User flags',async()=>{const {actor,read}=fixture(),entries=()=>[{id:'standalone:instance',name:'weapon',type:'ranged'}],s=new WeaponListVisibility(actor,user);await setWeaponBackpack(actor,'standalone:instance',false);await s.change('hide','standalone:instance',entries);near(read().knownLb,0);await s.change('restore','standalone:instance',entries);near(read().knownLb,0);await setWeaponBackpack(actor,'standalone:instance',true);near(read().knownLb,12.74);assert.equal(new WeaponListVisibility(actor,{id:'gm',getFlag:()=>({actors:{}})}).isHidden('standalone:instance'),false);});
test('duplicate modes/resources share one body, with both distinct feed ledgers',()=>{const {actor,w,read}=fixture();const second=clone(w);second.id='other-feed';second.ammunitionInventory.magazines=[];second.ammunitionInventory.stocks=[];actor.flags.world.gurpsAmmoManager.weapons.push(second);near(read().knownLb,12.74);assert.equal(read().groups.length,1);});
test('UAW and LeMat keep exactly one unresolved shared body',()=>{for(const mode of ['WtM51JNSpOUIy3Eo1','WbrBqEG-vOeKVREkf']){const model=catalogs.getEquipmentForMode(mode).equipment_id,{read}=fixture({model,mode});assert.equal(read().groups[0].atoms.filter(a=>a.key==='body').length,1);assert.equal(read().groups[0].atoms[0].unitLb,null);}});
test('all ten A1 feed conflicts have explicit fixed or unresolved outcomes',()=>{assert.equal(data.feeds.W7kWIaYEyk3VPM3vf.fixed,true);assert.equal(data.feeds.W7kWIaYEyk3VPM3vf.emptyLb,0);assert.equal(data.feeds['WnWndTNgDebQ8O-Jh'].emptyLb,null);assert.equal(Object.values(data.feeds).filter(f=>f.status==='CONTRADICTION').length,9);});
test('invalid manual inputs and nonowners do not write',async()=>{const {actor}=fixture();for(const value of [-1,NaN,Infinity])await assert.rejects(setManualWeaponMass(actor,'x','body',{mode:'replace',value}));actor.isOwner=false;await assert.rejects(setWeaponBackpack(actor,'x',true));});

test('whole-round light case factor is numeric and applied exactly once',()=>{const {type,read}=fixture({magazines:[25]});type.recipe={variantId:'ht_light_case',parameters:{}};near(read().knownLb,9.5+.72+25*.036*.7);assert.equal(typeof data.variants['ht:ht_light_case'].factor,'number');});
test('already light-cased baseline is not reduced a second time',()=>{const {type,read}=fixture({ammoId:'ht_12_gauge_2_75_18_5x70mmr',magazines:[1]});const before=read().knownLb;type.recipe={variantId:'ht_light_case',parameters:{}};near(read().knownLb,before);});
test('unknown special and LP split do not reuse conventional full-round mass',()=>{for(const variant of ['unknown-special','lp']){const {w,type,read}=fixture({magazines:[25]});if(variant==='lp')w.executionVariant='lp';else type.recipe={variantId:variant};near(read().knownLb,10.22);assert.equal(read().complete,false);}});
test('manual stale form cannot overwrite a newer per-component record',async()=>{const {actor}=fixture();const expected={mode:'auto',value:0};await setManualWeaponMass(actor,'standalone:instance','body',{mode:'replace',value:9,expected});await assert.rejects(setManualWeaponMass(actor,'standalone:instance','body',{mode:'replace',value:8,expected}),/другом окне/);});
test('negative and malformed legacy quantities remain incomplete without writes',()=>{for(const count of [-1,1.5,'25']){const {w,read}=fixture();w.ammunitionInventory.magazines[0].rounds=count;assert.equal(read().complete,false);}});
test('UAW secondary integral feed is normalized independently of its primary mode',()=>{assert.equal(data.feeds.WRvS5pz3LMCzqQyiZ.fixed,true);assert.equal(data.feeds.WRvS5pz3LMCzqQyiZ.emptyLb,0);assert.equal(data.feeds.WRvS5pz3LMCzqQyiZ.publishedReloadLb,.75);});
test('historical accessory sources separate a can from its belt and preserve ambiguous constructions',()=>{const ref=name=>Object.values(data.feedReferences).find(r=>r.name===name);near(ref('Browning M2HB, .50 Browning 100-round can').emptyLb,4.4);near(ref('FN MINIMI, 5.56x45mm 200-round plastic can').emptyLb,.6);near(ref('Izhmash AK-47, 7.62x39mm 75-round drum magazine').emptyLb,4.6-75*.036);assert.equal(ref('Bergmann MP18/I, 9x19mm 32-round magazine').emptyLb,null);assert.equal(ref('Mauser Gew98, 7.92x57mm 5-round stripper clip').emptyLb,null);});
test('weight controls and manual editor remain Russian under ru and en, with source reasons kept out of UI',async()=>{
  globalThis.foundry={applications:{api:{ApplicationV2:class{constructor(){this.id='qa';}}}}};
  const {WeaponWeightApp,weaponWeightControls}=await import('../scripts/tools/weapon-weight-app.js');
  const {actor}=fixture();
  globalThis.OleGURPSQOL={catalogs};
  game.settings={get:(_scope,key)=>key==='weaponWeightEnabled'?true:undefined};
  try {
    for(const lang of ['ru','en']){
      game.i18n={lang};
      const controls=weaponWeightControls(actor,'standalone:instance');
      const html=await new WeaponWeightApp(actor,'standalone:instance')._renderHTML();
      assert.match(controls,/Учитывать вес/);
      assert.match(html,/Заменить массу компонента/);
      assert.doesNotMatch(html,/published|reload|nominal|Current logical|Integral loading/);
    }
  } finally {delete game.settings;}
});
test('the personal setting hides both card controls and restores the stored backpack selection',async()=>{
  const {weaponWeightControls}=await import('../scripts/tools/weapon-weight-app.js');
  const {actor}=fixture(),id='standalone:instance';
  await setWeaponBackpack(actor,id,false);
  const before=structuredClone(actor.flags),values={gm:true,owner:false};
  game.settings={get:(_scope,key)=>key==='weaponWeightEnabled'?values[game.user.id]:undefined};
  try {
    for(const actionAttribute of ['data-ammo-action','data-melee-action']){
      game.user={id:'owner'};
      assert.equal(weaponWeightControls(actor,id,{actionAttribute}),'');
      game.user={id:'gm'};
      const visible=weaponWeightControls(actor,id,{actionAttribute});
      assert.match(visible,new RegExp(actionAttribute+'="weight-backpack"'));
      assert.match(visible,/aria-pressed="false"/);
      assert.match(visible,/class="gam-weight-value"[^>]+>12,74 lb/);
    }
    assert.deepEqual(actor.flags,before);
  } finally {game.user=user;delete game.settings;}
});
test('changing the weight setting refreshes the open token-backed ranged manager and actor-backed window',async()=>{
  const {refreshWeaponWeightActors}=await import('../scripts/tools/weapon-weight-gga.js');
  const {actor}=fixture(),calls=[];
  const base=globalThis.foundry.applications.api.ApplicationV2;
  const melee=Object.assign(new base(),{actor,rendered:true,render:options=>calls.push(['melee',options])});
  const ranged={token:{actor},rendered:true,async refreshContent(){calls.push(['ranged']);}};
  const closed={token:{actor},rendered:false,async refreshContent(){assert.fail('closed manager refreshed');}};
  actor.prepareData=()=>calls.push(['prepare']);
  game.actors={contents:[actor]};
  globalThis.foundry.applications.instances=new Map([['ranged',ranged],['closed',closed],['melee',melee]]);
  try {
    refreshWeaponWeightActors();
    assert.deepEqual(calls,[['prepare'],['ranged'],['melee',{force:false}]]);
  } finally {delete game.actors;delete globalThis.foundry.applications.instances;}
});
