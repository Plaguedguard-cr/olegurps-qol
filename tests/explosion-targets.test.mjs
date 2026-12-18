import test from 'node:test';
import assert from 'node:assert/strict';
import {blastActorTarget, blastText, blastTokenTargets, detectBlastPosture, mergeBlastTargets,
  pendingBlastTargets, snapshotBlastTarget} from '../scripts/tools/explosion-targets.js';
import {grenadeBlastOrigin} from '../scripts/tools/grenade-service.js';
import {installExplosionPings, pingExplosion} from '../scripts/tools/explosion-ping.js';

test('ordinary and Shift selection deduplicate token identities and retain different tokens of one Actor', () => {
  const scene={id:'scene'}, actor={id:'actor',name:'Actor'};
  const token=(id,parent=scene)=>({document:{id,parent,actor,name:id,texture:{src:'image.webp'}}});
  const runtime={game:{user:{targets:new Set([token('first'),token('second'),token('elsewhere',{id:'elsewhere'})])}}};
  const ordinary=blastTokenTargets({sceneId:scene.id},false,runtime);
  const shifted=blastTokenTargets({sceneId:scene.id},true,runtime);
  assert.deepEqual(ordinary.map(row=>row.name),['first']);
  const rows=mergeBlastTargets(ordinary,shifted);
  mergeBlastTargets(rows,shifted);
  mergeBlastTargets(rows,[blastActorTarget(actor)]);
  assert.deepEqual(rows.map(row=>row.name),['first','second']);
});

test('snapshot measures from corrected detonation and preserves explicit distance and posture edits', () => {
  const actor={id:'a',statuses:new Set(['prone']),system:{traits:{sizemod:'+1'}}};
  const scene={id:'s',grid:{distance:1,units:'yd'}};
  const token={id:'t',actor,parent:scene,elevation:2,object:{center:{x:725,y:500}}};
  scene.tokens=new Map([['t',token]]);
  const runtime={game:{actors:new Map(),scenes:new Map([['s',scene]])},canvas:{ready:true,scene,
    dimensions:{size:100},grid:{type:0,measurePath:([a,b])=>({distance:Math.hypot(a.x-b.x,a.y-b.y)/100})}}};
  const origin=grenadeBlastOrigin({map:{sceneId:'s',pixelsPerYard:100,origin:{x:1,y:1}},
    detonation:{landing:{x:4,y:4}},calculationLocation:{landing:{x:5,y:5}}});
  const row=snapshotBlastTarget({actorId:actor.id,geometry:{sceneId:'s',tokenId:'t'}},origin,runtime);
  assert.deepEqual([row.distance,row.posture,row.elevationFeet,row.sm],[2.25,'lying',6,1]);
  actor.statuses=new Set(['kneel']);
  token.object.center.x=800;
  assert.deepEqual([snapshotBlastTarget(row,origin,runtime).distance,row.posture],[3,'kneeling']);
  row.distance=9;row.posture='sitting';
  token.object.center.x=900;
  assert.deepEqual([snapshotBlastTarget(row,origin,runtime).distance,row.posture],[9,'sitting']);
});

test('theatre rows use Actor posture without a scene and pending rows exclude processed targets', () => {
  const actor={id:'a',name:'Actor',effects:[{disabled:true,statuses:['prone']},{statuses:['crouch']}]};
  const runtime={game:{actors:new Map([[actor.id,actor]]),i18n:{lang:'en'}}};
  const row=snapshotBlastTarget(blastActorTarget(actor),null,runtime);
  assert.equal(row.distance,undefined);
  assert.equal(row.posture,'crouching');
  assert.equal(detectBlastPosture({system:{conditions:{posture:'sit'}}}),'sitting');
  row.processed=true;
  assert.deepEqual(pendingBlastTargets([row]),[]);
  row.processed=false;
  assert.deepEqual(pendingBlastTargets([row]),[row]);
  assert.equal(blastText('Group',runtime),'Detonate all');
  assert.equal(blastText('Group',{game:{i18n:{lang:'ru'}}}),'Взорвать всё');
});

test('the explosion pulse uses the scene, actual coordinates and no forced pan', () => {
  const user={id:'owner'}, shown=[], receiver=[];
  const canvas=(scene,log)=>({ready:true,scene:{id:scene},dimensions:{rect:{contains:()=>true}},
    controls:{handlePing:(_user,point,options)=>log.push({point,options})}});
  const listeners=new Map();
  const sender={canvas:canvas('s',shown),game:{user,users:new Map([[user.id,user]]),
    socket:{emit:(channel,data)=>listeners.get(channel)?.(data)}}};
  const remote={canvas:canvas('s',receiver),game:{...sender.game,socket:{on:(channel,callback)=>listeners.set(channel,callback)}}};
  installExplosionPings(remote);
  pingExplosion({sceneId:'s',pixelsPerYard:100},{x:1.5,y:4.5},sender);
  assert.deepEqual(receiver,shown);
  assert.deepEqual(shown,[{point:{x:150,y:450},options:{scene:'s',style:'pulse',pull:false}}]);
  remote.canvas.scene.id='other';
  pingExplosion({sceneId:'s',pixelsPerYard:100},{x:2,y:4},sender);
  assert.equal(receiver.length,1);
});
