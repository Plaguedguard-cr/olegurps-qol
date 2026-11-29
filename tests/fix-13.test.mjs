import test from 'node:test';
import assert from 'node:assert/strict';
import { weaponMassFact, feedMassFact } from '../scripts/weapon-mass-source.js';
import { ammunitionWeightFact } from '../scripts/tools/weapon-weight.js';
import { newMagazineProfile } from '../scripts/tools/magazine-policy.js';
import { applyInventoryOperation } from '../scripts/tools/ammo-inventory.js';
import { applyShotDamageOverride, createShotSnapshot } from '../scripts/tools/attack-profile-resolver.js';
import { grenadeTLLabel } from '../scripts/tools/grenade-catalog.js';
import { EARTH_FALL_PRESET, calculateFall } from '../scripts/tools/fall-collision-rules.js';

test('Needler bodies and available WPS are separate from contradictory or unknown magazine tare', () => {
  const cases = [
    ['eaKKqA3JDOSwqXunj','WRsVDXjeX3ABpRPVp',100,.7,null],
    ['eZIgsL6BKq0KLALZe','WGRshSOWjRXli8vBQ',25,.07,null],
    ['eyNQNtpJuKZjq7XKJ','WfcQvWVcsBWPUShFm',100,4,.5],
    ['ekZha7uYdpjrLUN_r','WTVT6tvGqOqE1N6e6',140,11,.3],
    ['eB9Bq0xHRY0y5RJCm','WQgMjnVvLnZiHzMnk',25,.07,null],
    ['eUT2007GaussNeedler3mm','WUT2007GaussNeedler3mm',100,1,.1],
    ['eSKjVLIsTZyAlU9ZS','WjHw1alZr-q5nItrB',100,5,.6],
    ['eweMBFsNUgBRDkzC3','W3frf9fpZ88nsGZgZ',100,null,null],
    ['eiqhK4fMSSfhzcC0H','WjwsSLtRhcz7RDQ3v',500,1,null],
    ['ebHQUsAn03woUW7De','WeWDVUcj3u60GEyCq',1000,5,null],
    ['ereAvfk4SYfVSH5XX','W8jY2Gu52B-HxBKPY',1000,9,null],
    ['eYfjG1bepxV6LDXA8','WzBIC0pLImzKfM4Q2',4000,16,null]
  ];
  for (const [model,mode,capacity,body,mag] of cases) {
    assert.equal(weaponMassFact(model).baseLb, body, model);
    assert.equal(feedMassFact(mode).nominalCapacity, capacity, mode);
    assert.equal(feedMassFact(mode).emptyLb, mag, mode);
  }
  assert.equal(ammunitionWeightFact({source:'catalog',book:'ut',ammoId:'3mm_n'}).unitLb,.005);
  assert.equal(ammunitionWeightFact({source:'catalog',book:'ut',ammoId:'3mm_em'}).unitLb,.004);
  assert.equal(ammunitionWeightFact({source:'catalog',book:'ut',ammoId:'grav_needler_round'}).unitLb,.001);
});

test('Aerosol WPS is the existing full-cartridge value independent of filling; absent WPS stays unresolved', () => {
  const physical = {source:'catalog',book:'ut',ammoId:'15mm_clp',recipe:{variantId:'ut_biochemical_aerosol'}};
  for (const chemicalId of ['sleep','smoke']) {
    const type={...physical,recipe:{...physical.recipe,parameters:{chemicalId,doses:3}}};
    assert.equal(ammunitionWeightFact(type).unitLb,.06);
  }
  assert.equal(ammunitionWeightFact({...physical,ammoId:'absent'}).unitLb,null);
});

test('Magazine defaults distinguish source Shots, chamber and alternate feed', () => {
  for (const [shots,capacity,nominal] of [['6(3)',6,6],['30(3)',30,30],['40(3)',40,40],['15+1(3)',16,15]]) {
    const catalogs={getMode:()=>({stats:{shots}})};
    const imported=newMagazineProfile({}, {shots});
    const standalone=newMagazineProfile({standaloneModeId:'catalogue'}, {catalogs});
    assert.deepEqual(imported,{capacity,chamber:capacity-nominal});
    assert.deepEqual(standalone,imported);
  }
  const storm={standaloneModeId:'WmyROTLk0gs7lrYCE'};
  assert.deepEqual(newMagazineProfile(storm,{capacity:13}),{capacity:13,chamber:1});
  assert.deepEqual(newMagazineProfile(storm,{capacity:60}),{capacity:60,chamber:0});
  assert.deepEqual(newMagazineProfile({},{shots:'T(1)'}),{capacity:null,chamber:0});
  const actor={system:{ranged:{one:{shots:'7+1(3)',mode:'Main',uuid:'current'}}}};
  const attackRef={path:'system.ranged.one',mode:'Main',uuid:'current'};
  assert.deepEqual(newMagazineProfile({attackRef},{actor}),{capacity:8,chamber:1});
  assert.equal(newMagazineProfile({attackRef:{...attackRef,uuid:'old'}},{actor}).capacity,null);
  for(const [standaloneModeId,capacity,chamber] of [
    ['WPa4KUGJ6449MaPL9',5,1],['WSv_Zh3pW3Tl-tCf5',9,1],['WGRshSOWjRXli8vBQ',25,0]
  ]) assert.deepEqual(newMagazineProfile({standaloneModeId}),{capacity,chamber});
});

test('Adding empty magazines with a custom capacity preserves the installed and loose inventory', () => {
  const type={source:'catalog',book:'ht',kind:'ammo-item',ammoId:'cartridge',key:'test-round',name:'Test cartridge'};
  const entry={id:'existing',weaponId:'weapon',capacity:7,rounds:2,ammoKey:type.key};
  const saved={version:1,installedId:entry.id,stocks:[{key:type.key,type,rounds:9}],magazines:[entry]};
  const weapon={id:'weapon',ammunitionInventory:structuredClone(saved)};
  let count=0;
  applyInventoryOperation(weapon,'add-magazines',{capacity:5,amount:2,ammoKey:type.key,initialRounds:5},
    {allowedTypes:[type],makeId:()=>String(++count)});
  assert.equal(weapon.ammunitionInventory.installedId,entry.id);
  assert.deepEqual(weapon.ammunitionInventory.stocks,saved.stocks);
  assert.deepEqual(weapon.ammunitionInventory.magazines[0],entry);
  assert.deepEqual(weapon.ammunitionInventory.magazines.slice(1).map(m=>[m.capacity,m.rounds,m.ammoKey]),[[5,0,null],[5,0,null]]);
  assert.equal(weapon.totalAmmo,11);
  const before=structuredClone(weapon);
  assert.throws(()=>applyInventoryOperation(weapon,'add-magazines',{capacity:0,amount:1},{allowedTypes:[type]}),/InvalidQuantity/);
  assert.deepEqual(weapon,before);
});

test('One-shot manual Damage freezes the resolved primary formula and preserves the secondary component', () => {
  const automatic={context:{},actorId:'test',effective:{damage:'2d+1 pi'},resource:{magazineId:'test'},
    damage:{nativeSafe:true,formula:'2d+1 pi',rules:{resultDivisors:{kinetic:2}},components:[
      {role:'kinetic',status:'resolved',formula:'2d+1 pi'},{role:'follow-up',status:'resolved',formula:'1d cr ex'}
    ]},diceAdds:{enabled:true}};
  const parser=()=>({action:{type:'damage'}});
  const manual=applyShotDamageOverride({...automatic,context:{damageOverride:'3d+4 pi'}},parser);
  const shot=JSON.parse(JSON.stringify(createShotSnapshot(manual,{attackId:'fixture'})));
  assert.equal(shot.profile.damage.formula,'3d+4 pi');
  assert.equal(shot.profile.damage.components[0].formula,'3d+4 pi');
  assert.equal(shot.profile.damage.components[1].formula,'1d cr ex');
  assert.deepEqual(shot.profile.damage.rules.manualDamage,{formula:'3d+4 pi',automatic:'2d+1 pi',role:'kinetic'});
  assert.equal(automatic.damage.formula,'2d+1 pi');
  assert.equal(applyShotDamageOverride(automatic,parser),automatic);
  assert.throws(()=>applyShotDamageOverride({...automatic,context:{damageOverride:'2d pi & 1d burn'}},parser));
});

test('Tech levels retain unknown, numeric, range and superscience forms', () => {
  assert.equal(grenadeTLLabel('Source',{}),'Source');
  assert.equal(grenadeTLLabel('Source',{tl:7}),'Source (TL7)');
  assert.equal(grenadeTLLabel('Source',{tlRange:[9,12],superscience:true}),'Source (TL9–12^)');
  assert.equal(grenadeTLLabel('Source (TL8)',{tl:8}),'Source (TL8)');
  assert.equal(grenadeTLLabel('Source',{superscience:true}),'Source (TL^)');
});

test('Earth preset reproduces Basic Set B431 and supports hand-edited surfaces', () => {
  const input={...EARTH_FALL_PRESET,height:17,hp:10,fallType:'normal'};
  const expected=calculateFall(input);
  assert.equal(expected.damage.dice,'4d');
  assert.equal(calculateFall({...input,hardSurface:false}).damage.dice,'2d');
});
