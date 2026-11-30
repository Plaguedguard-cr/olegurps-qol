import {WEAPON_MASS_DATA as facts} from './weapon-mass-data.js';
// UT112 and UT135 give the loaded weapon and complete reload independently of WPS.
const needlerBodySources = {
 eaKKqA3JDOSwqXunj: 0.7, // UT140: 1 - 0.3
 eZIgsL6BKq0KLALZe: 0.07, // UT140: 0.1 - 0.03
 eB9Bq0xHRY0y5RJCm: 0.07 // UT142: 0.1 - 0.03, includes the B cell
};
export function weaponMassFact(id) {
 const fact=facts.weapons[id];
 if(!fact||!Object.hasOwn(needlerBodySources,id))return fact??null;
 return {...fact,baseLb:needlerBodySources[id],complete:true,status:'DERIVED_CONFIRMED_RULE',
  formula:'published loaded weight - published complete reload',reason:'',
  included:{...fact.included,ammunition:'EXCLUDED_FROM_BASE',standardFeed:'EXCLUDED_FROM_BASE'}};
}
export function feedMassFact(id) {
 const fact=facts.feeds[id];
 if(fact?.book==='UT'&&fact.pages.includes(143)&&fact.emptyLb===0&&!fact.fixed)
  return {...fact,emptyLb:null,status:'UNDETERMINED',reason:'UT143: округлённая масса полного магазина совпадает с суммой WPS; отдельная тара не опубликована.'};
 return fact??null;
}
export const ammunitionMassFact = (book,id) => facts.ammo[book+':'+id]??null;
export function variantMassFact(book,id) {
 if(book==='ut'&&id==='ut_biochemical_aerosol')return {book:'UT',pages:[135,153],category:'A',factor:1,
  status:'SOURCE_NOMINAL_WPS',reason:'UT135/153: готовый боеприпас учитывается по WPS. Дозы меняют цену и эффект; отдельный вес состава не указан.'};
 return facts.variants[book+':'+id]??null;
}
export const feedReferenceMassFact = id => facts.feedReferences[id]??null;
export function projectAmmoMass(book,record){
 if(!record)return record;
 const mass=ammunitionMassFact(book,record.id);
 return record.mass===mass?record:{...record,mass};
}
export function projectWeaponMass(book,data){
 if(book==='weapons')for(const e of data.equipment??[]){e.mass=weaponMassFact(e.equipment_id);for(const m of e.modes??[])m.massFeed=feedMassFact(m.weapon_mode_id);}
 for(const a of data.ammo_items??[])a.mass=ammunitionMassFact(book,a.id);
 for(const f of data.feed_devices_reference_only??[])f.massFeed=feedReferenceMassFact(f.id);
 for(const rows of Object.values(data))if(Array.isArray(rows))for(const row of rows){
  const mass=row&&variantMassFact(book,row.id);
  if(mass)row.massModifier=mass;
 }
 return data;
}
