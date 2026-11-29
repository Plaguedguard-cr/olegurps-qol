import {physicalRangedProfile} from '../ut-physical-ranged-source.js';
import {ltBowProfile,ltBowCapacity} from '../lt-bow-source.js';
import {ltPersonalProfile} from '../lt-personal-source.js';
import {ltEarlyProfile} from '../lt-early-firearms-source.js';
import {utFixedFeed} from './ut-physical-feeds.js';
import {plasmaGunProfile} from '../ut-plasma-gun-source.js';
import { uawFeed } from './ut-uaw.js';
import { LEMAT } from '../ht-physical-ammunition-evidence.js';
import { LP_PROFILES } from './ut-liquid-propellant.js';
import { isStorm, stormFeed } from './ut-storm-feeds.js';
import { feedMassFact } from '../weapon-mass-source.js';
import { htPreGaussProfile } from '../ht-pre-gauss-profiles.js';
import { gaussProfile } from '../ut-gauss-source.js';
// Count every object, including installed and empty containers. Legacy excess
// is valid inventory; only additions/transfers are constrained.
export function magazinePolicy(weapon){
  const compartments=utFixedFeed(weapon);
  if(compartments)return {limit:compartments.count,fixed:true,capacity:compartments.capacity};
  const modeId=weapon?.standaloneModeId??weapon?.catalogModeId;
  const early=ltEarlyProfile(modeId);if(early)return {limit:early.kind==='puckle'?10:early.places,fixed:early.kind!=='puckle',capacity:early.containerCapacity??(early.kind==='puckle'?9:1)};
  if(ltBowProfile(modeId))return {limit:1,fixed:true,capacity:ltBowCapacity(modeId,weapon.ltBow)};
  if(ltPersonalProfile(modeId))return {limit:1,fixed:true,capacity:1};
  const uaw=uawFeed(modeId);
  const fixed=modeId===LEMAT.shotModeId||weapon?.physicalResource?.detachable===false||weapon?.ammunitionFeed?.kind==='fixed';
  const lp=LP_PROFILES[modeId];
  const converted=lp&&(weapon.lpConfigured||weapon.executionVariant==='lp');
  return {limit:fixed?1:uaw||gaussProfile(modeId)?5:10,fixed,capacity:physicalRangedProfile(modeId)?.shots??plasmaGunProfile(modeId)?.shots??gaussProfile(modeId)?.feedCapacity??htPreGaussProfile(modeId)?.capacity??(isStorm(weapon)&&weapon.executionVariant!=='lp'?null:converted?
    (weapon.executionVariant==='lp'?lp.nominalCapacity:lp.baseNominal)+lp.chamber:uaw?.capacity??null)};
}
function shotCapacities(shots) {
  const match = String(shots??'').match(/^\s*(\d+)(?:\s*\+\s*(\d+))?(?:\s*\([^)]*\))?\s*$/u);
  const nominal = Number(match?.[1]);
  return Number.isSafeInteger(nominal)&&nominal>0 ? {nominal, chamber:Number(match[2]??0)} : null;
}
export function newMagazineProfile(weapon, {actor, catalogs, shots, capacity} = {}) {
  const modeId=weapon?.standaloneModeId??weapon?.catalogModeId;
  const mode=catalogs?.getMode?.(modeId), fact=feedMassFact(modeId), policy=magazinePolicy(weapon);
  const ref=weapon?.attackRef;
  const attack=ref?.path?.split('.').reduce((value,key)=>value?.[key],actor);
  const nativeShots=attack&&(!ref.uuid||ref.uuid===attack.uuid)&&(!ref.mode||ref.mode===attack.mode)?attack.shots:null;
  const source=shotCapacities(mode?.stats?.shots)??shotCapacities(mode?.raw_calc?.shots);
  const imported=shotCapacities(shots??nativeShots);
  const suggested=policy.capacity??(source ? source.nominal+source.chamber :
    fact?.logicalCapacity??(imported ? imported.nominal+imported.chamber : null));
  const selected=capacity??suggested;
  const storm=stormFeed(weapon,{capacity:selected});
  const chamber=storm&&selected===storm.loadedCapacity?storm.chamberCapacity:
    selected===suggested?(source?.chamber??fact?.chamberCapacity??imported?.chamber??0):0;
  return {capacity:selected, chamber};
}
export function assertMagazineAddition(weapon,amount){
  const policy=magazinePolicy(weapon),count=weapon.ammunitionInventory?.magazines?.length??weapon.magazines?.length??0;
  if(!Number.isSafeInteger(amount)||amount<1||count+amount>policy.limit)
    throw Error(policy.fixed?'FixedFeedLimit':'MagazineLimit');
}
