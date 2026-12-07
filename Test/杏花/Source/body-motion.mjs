import * as T from 'three';

const anchors={Figure:[0,210,0],Qipao:[0,218,0],Head:[0,483,0]};
for(const [side,sign] of [['L',1],['R',-1]]){
  anchors['Leg_'+side]=[46*sign,210,0];
  anchors['Knee_'+side]=[46*sign,120,0];
  anchors['Shoe_'+side]=[46*sign,30,0];
  anchors['Arm_'+side]=[60*sign,440,0];
}
export function componentNode(id){return anchors[id]?new T.Bone():new T.Group()}

// Add ease at the hem on the advancing side; the stitched flowers follow the same surface.
function prepareSkirt(groups){
  groups.Root.updateMatrixWorld(true);
  groups.Qipao.traverse(mesh=>{
    if(!mesh.isMesh)return;
    let ancestor=mesh.parent;
    while(ancestor&&ancestor!==groups.Qipao){
      if(ancestor===groups.Head||ancestor===groups.Arm_L||ancestor===groups.Arm_R)return;
      ancestor=ancestor.parent;
    }
    const base=mesh.geometry.attributes.position, world=new T.Vector3();
    let atHem=false;
    for(let i=0;i<base.count&&!atHem;i++)atHem=mesh.localToWorld(world.fromBufferAttribute(base,i)).y<259;
    if(!atHem)return;
    mesh.geometry.morphAttributes.position=[1,-1].map(sign=>{
      const attr=base.clone();attr.name=sign===1?'Step_L':'Step_R';
      for(let i=0;i<base.count;i++){
        mesh.localToWorld(world.fromBufferAttribute(base,i));
        const hem=1-T.MathUtils.smoothstep(world.y,170,259);
        const side=.3+.7*T.MathUtils.smoothstep(sign*world.x,-45,28);
        world.z+=hem*side*(world.z>=0?36:18)*T.MathUtils.clamp(world.z/48,-1,1);
        mesh.worldToLocal(world);attr.setXYZ(i,world.x,world.y,world.z);
      }
      return attr;
    });
    mesh.updateMorphTargets();
  });
}

export function bindFigure(groups){
  // Geometry was authored in one coordinate frame. Set pivots bottom-up in that frame.
  function center(group){
    for(const child of group.children) if(groups[child.name]===child) center(child);
    if(group===groups.Root||!group.children.length)return;
    const p=anchors[group.name]?new T.Vector3(...anchors[group.name]):new T.Box3().setFromObject(group).getCenter(new T.Vector3());
    for(const child of group.children)child.position.sub(p);
    group.position.copy(p);group.updateMatrixWorld(true);
  }
  prepareSkirt(groups);
  center(groups.Root);
  groups.Root.updateMatrixWorld(true);
  const bones=[];groups.Figure.traverse(n=>{if(n.isBone)bones.push(n)});
  const skeleton=new T.Skeleton(bones);
  for(const side of ['L','R']){
    const thigh=groups['Leg_'+side],knee=groups['Knee_'+side];
    const old=thigh.getObjectByName('Calf_'+side),g=old.geometry;
    const ids=[],weights=[],hipId=bones.indexOf(thigh),kneeId=bones.indexOf(knee);
    for(let i=0;i<g.attributes.position.count;i++){
      const upper=T.MathUtils.smoothstep(g.attributes.position.getY(i),98,145);
      ids.push(hipId,kneeId,0,0);weights.push(upper,1-upper,0,0);
    }
    g.setAttribute('skinIndex',new T.Uint16BufferAttribute(ids,4));
    g.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
    const calf=new T.SkinnedMesh(g,old.material);
    calf.name=old.name;calf.position.copy(old.position);
    thigh.remove(old);thigh.add(calf);calf.bind(skeleton,new T.Matrix4());
    calf.frustumCulled=false;
  }
}

const tau=Math.PI*2;
function pose(groups,mode,u){
  const channels={},cycle=tau*u, wave=Math.sin(cycle), breath=(1-Math.cos(cycle))/2;
  function rotate(name,x=0,y=0,z=0){
    channels[name+'.quaternion']=new T.Quaternion().setFromEuler(new T.Euler(x,y,z)).toArray();
  }
  function translate(name,x,y,z){
    channels[name+'.position']=groups[name].position.clone().add(new T.Vector3(x,y,z)).toArray();
  }
  if(mode==='Idle'){
    translate('Qipao',0,3.6*breath,0);
    rotate('Qipao',.009*wave,0,.009*wave);
    rotate('Head',.019*breath,.042*wave,-.017*wave);
    for(const [side,sign] of [['L',1],['R',-1]])rotate('Arm_'+side,-.024*breath,0,sign*.024*breath);
    return channels;
  }
  const drop=-6-3*Math.cos(2*cycle), stride=35;
  translate('Figure',0,drop,0);
  rotate('Qipao',.018,.052*Math.cos(cycle),.022*wave);
  rotate('Head',-.014*Math.cos(2*cycle),-.04*Math.cos(cycle),-.017*wave);
  for(const [side,phase] of [['L',u],['R',(u+.5)%1]]){
    const t=phase%1;
    const swing=t>.5?(t-.5)*2:0;
    const lift=17*Math.sin(Math.PI*swing)**2;
    const reach=t<=.5?stride*(1-4*t):stride*(-1+2*swing-Math.sin(tau*swing)*2/Math.PI);
    const vertical=180+drop-lift;
    const flex=Math.acos(T.MathUtils.clamp(Math.hypot(vertical,reach)/180,-1,1));
    const hip=-Math.atan2(reach,vertical)-flex,knee=2*flex;
    rotate('Leg_'+side,hip);rotate('Knee_'+side,knee);
    rotate('Shoe_'+side,-hip-knee);
    rotate('Arm_'+side,.34*Math.cos(tau*t),0,0);
  }
  return channels;
}
export function bodyClips(groups,spec){
  return ['Idle','Walk'].map(name=>{
    const frames=64,seconds=spec.bodyAnimations[name].seconds,times=[],values={};
    for(let i=0;i<=frames;i++){
      times.push(seconds*i/frames);
      for(const [key,v] of Object.entries(pose(groups,name,i===frames?0:i/frames))){
        (values[key]??=[]).push(...v);
      }
    }
    const tracks=Object.entries(values).map(([key,v])=>key.endsWith('.position')
      ?new T.VectorKeyframeTrack(key,times,v):new T.QuaternionKeyframeTrack(key,times,v));
    if(name==='Walk'){
      const weights=times.flatMap(t=>{
        const phase=t/seconds*tau;
        return [.68+.32*Math.cos(phase+.5),.68-.32*Math.cos(phase+.5)];
      });
      groups.Qipao.traverse(m=>{
        if(m.morphTargetDictionary?.Step_L!==undefined)tracks.push(new T.NumberKeyframeTrack(m.name+'.morphTargetInfluences',times,weights));
      });
    }
    return new T.AnimationClip(name,seconds,tracks);
  });
}