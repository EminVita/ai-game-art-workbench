import assert from 'node:assert/strict';
import {AnimationMixer,LoopOnce,Vector3} from 'three';

export function measurePlayback(root,clips){
  const get=n=>root.getObjectByName(n),calves=[get('Calf_L'),get('Calf_R')];
  const bones=calves[0].skeleton.bones;
  const stand=bones.map(b=>[...b.position,...b.quaternion,...b.scale]);
  const v=new Vector3(),sampleCounts={},meshSamples={};
  const points={Idle:[],Walk:[]};
  let maxBindingDelta=0,maxRestore=0,supportError=0;
  for(const mesh of calves)meshSamples[mesh.name]={frames:0,verticesPerFrame:mesh.geometry.attributes.position.count};
  for(const clip of clips){
    const mixer=new AnimationMixer(root), action=mixer.clipAction(clip);
    action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play();
    const samples=clip.tracks.map(tr=>{
      const i=tr.name.lastIndexOf('.');
      return {obj:get(tr.name.slice(0,i)),prop:tr.name.slice(i+1),at:tr.createInterpolant(new Float64Array(tr.getValueSize()))};
    });
    for(let frame=0;frame<=32;frame++){
      const t=clip.duration*frame/32;
      mixer.setTime(t);root.updateMatrixWorld(true);
      for(const {obj,prop,at} of samples){
        const got=obj[prop].toArray?.()??obj[prop];
        at.evaluate(t).forEach((x,i)=>{maxBindingDelta=Math.max(maxBindingDelta,Math.abs(x-got[i]))});
      }
      for(const mesh of calves){
        for(let i=0;i<mesh.geometry.attributes.position.count;i++){
          mesh.getVertexPosition(i,v);assert(Number.isFinite(v.lengthSq()),mesh.name);
        }
        meshSamples[mesh.name].frames++;
      }
      if(points[clip.name]){
        const framePoints={};
        for(const part of ['Head','Shoe_L','Shoe_R','Palm_L','Palm_R']){
          framePoints[part]=get(part).getWorldPosition(new Vector3()).toArray();
        }
        points[clip.name].push(framePoints);
        for(const [side,offset] of [['L',0],['R',.5]]){
          if(clip.name==='Walk'&&(frame/32+offset)%1>.5)continue;
          // The ankle pivot sits 30 author units above the sole (0.2 mm per unit).
          supportError=Math.max(supportError,Math.abs(framePoints['Shoe_'+side][1]-.0096));
        }
      }
    }
    sampleCounts[clip.name]={sampleCount:33};
    mixer.stopAllAction();mixer.uncacheRoot(root);
    bones.forEach((b,i)=>[...b.position,...b.quaternion,...b.scale].forEach((x,j)=>{maxRestore=Math.max(maxRestore,Math.abs(x-stand[i][j]))}));
  }
  const range=(frames,part,axis)=>{const vals=frames.map(f=>f[part][axis]);return Math.max(...vals)-Math.min(...vals)};
  const idleBreathing=range(points.Idle,'Head',1),walkLift=range(points.Walk,'Shoe_L',1);
  assert(idleBreathing>.0005&&walkLift>.003,'Body motion must change the displayed pose');
  assert(range(points.Walk,'Shoe_R',2)>.012,'Walk needs a second stride');
  assert(supportError<.00005,'Stance foot height');
  assert(maxBindingDelta<1e-6&&maxRestore<1e-10,'Animation channel sampling or rest pose');
  for(const frames of Object.values(points))for(const part in frames[0]){
    frames[0][part].forEach((x,i)=>assert(Math.abs(x-frames.at(-1)[part][i])<1e-8,'Loop seam '+part));
  }
  const faces=['Face','Face_Cry','Face_Angry'].map(get);
  for(const body of ['Idle','Walk']){
    const mixer=new AnimationMixer(root),clip=clips.find(c=>c.name===body), action=mixer.clipAction(clip).play();
    assert(clip.tracks.every(track=>!faces.some(face=>face.getObjectByName(track.name.split('.')[0]))));
    for(const face of faces){
      const time=action.time;
      faces.forEach(node=>{node.visible=node===face});
      assert.equal(action.time,time);
      mixer.update(.17);
      assert(Math.abs(action.time-time-.17)<1e-9);
      assert.deepEqual(faces.filter(node=>node.visible),[face]);
      const drawn=[];
      root.traverseVisible(node=>{if(node.isMesh)drawn.push(node.name)});
      assert.equal(drawn.includes('Tear_L'),face.name==='Face_Cry');
      const mouth=face.name==='Face'?'MouthPaint':face.userData.expression+'_MouthPaint';
      assert(drawn.includes(mouth));
      assert.equal(drawn.filter(n=>n.endsWith('MouthPaint')).length,1);
    }
    mixer.stopAllAction();mixer.uncacheRoot(root);
  }
  faces.forEach((node,index)=>{node.visible=index===0});
  const binding={positions:[],partIds:[],skinIndices:[],skinWeights:[],jointCount:bones.length};
  for(const mesh of calves){
    const a=mesh.geometry.attributes;
    for(let i=0;i<a.position.count;i++){
      binding.positions.push(v.fromBufferAttribute(a.position,i).toArray());binding.partIds.push(mesh.name);
      for(let j=0;j<4;j++){binding.skinIndices.push(a.skinIndex.getComponent(i,j));binding.skinWeights.push(a.skinWeight.getComponent(i,j))}
    }
  }
  const visible=[];get('Figure').traverseVisible(m=>{if(m.isMesh)visible.push(m)});
  return {bindingSamples:{maxSampledBindingDelta:maxBindingDelta,clips:sampleCounts},deformation:{allFinite:true,meshes:meshSamples},bindRestore:{maxBindRestoreDelta:maxRestore},binding,meshVisibility:{visibleMeshCount:visible.length,visibleSkinnedMeshCount:visible.filter(m=>m.isSkinnedMesh).length,unboundMeshes:visible.filter(m=>!m.isSkinnedMesh).map(m=>m.name)},idleBreathing,walkLift,supportError,expressionPairsChecked:6};
}