import {tailoredBody} from './owner-body.mjs';
import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
const v=(x,y,z)=>new T.Vector3(x,y,z), q=()=>new T.Quaternion(), down=v(0,-1,0);
const skin=0xcf936e,light=0xe4ad89,hair=0x373038,grey=0x92817c,shirt=0xe7ceb1,fold=0xc9ad99,apron=0x344e50,edge=0x273e41,red=0xa33737,pants=0x393640,brass=0xc89b56,cream=0xf6e6c4;
const bones=[],origin=new Map(),positions=[],normals=[],colors=[],indices=[],weights=[];
function bone(name,parent,p){const b=new T.Bone();b.name='CafeHost_'+name;origin.set(b,p);b.position.copy(p);if(parent){parent.add(b);b.position.sub(origin.get(parent))}bones.push(b);return b}
const root=bone('Root',null,v(0,0,0)),head=bone('Head',root,v(0,1.48,0));
function geo(b,g,color,p,rotation=q(),scale=v(1,1,1)){
 const m=new T.Matrix4().compose(p,rotation,scale),a=g.index?g.toNonIndexed():g;a.applyMatrix4(m);
 const c=new T.Color(color),ps=a.attributes.position,ns=a.attributes.normal;
 for(let i=0;i<ps.count;i++){positions.push(ps.getX(i),ps.getY(i),ps.getZ(i));normals.push(ns.getX(i),ns.getY(i),ns.getZ(i));colors.push(c.r,c.g,c.b);indices.push(bones.indexOf(b),0,0,0);weights.push(1,0,0,0)}
}
function oval(b,c,p,size,tilt=0){geo(b,new T.SphereGeometry(1,20,14),c,p,q().setFromAxisAngle(v(0,0,1),tilt),v(...size))}
function box(b,c,p,w,h,d,tilt=0){geo(b,new RoundedBoxGeometry(w,h,d,2,.012),c,p,q().setFromAxisAngle(v(0,0,1),tilt))}
function link(b,c,a,d,r1,r2,n=18){const delta=d.clone().sub(a);geo(b,new T.CylinderGeometry(r2,r1,delta.length(),n),c,a.clone().lerp(d,.5),q().setFromUnitVectors(v(0,1,0),delta.normalize()))}
function rings(b,c,rows){
 const g=new T.LatheGeometry(rows.map(([y,r])=>new T.Vector2(r,y)),28);
 geo(b,g,c,v(0,0,0),q(),v(1,1,.65));
}
function panel(b,c,pts){const g=new T.BufferGeometry(),data=[];for(let i=1;i<pts.length-1;i++)data.push(...pts[0],...pts[i],...pts[i+1]);g.setAttribute('position',new T.Float32BufferAttribute(data,3));g.computeVertexNormals();geo(b,g,c,v(0,0,0))}
for(const s of [-1,1]){
 link(root,0x6b4636,v(s*.119,1.34,.122),v(s*.091,1.449,.05),.016,.016,10);
 oval(root,brass,v(s*.119,1.335,.133),[.012,.012,.006]);
}
box(root,edge,v(0,.816,.137),.211,.124,.018);box(root,brass,v(0,.874,.148),.201,.006,.005);
box(root,red,v(.078,1.289,.135),.073,.027,.007);
panel(root,shirt,[[-.10,1.46,.042],[-.018,1.388,.142],[-.116,1.417,.109]]);
panel(root,shirt,[[.10,1.46,.042],[.116,1.417,.109],[.018,1.388,.142]]);
oval(root,red,v(0,1.409,.104),[.051,.030,.03]);box(root,red,v(.013,1.368,.127),.036,.082,.014,.24);
// A swept, continuous hair silhouette with a side part and a tapered fringe.

const band=(level,i)=>{
  const ang=i*2*Math.PI/20,s=Math.sin(ang),c=Math.cos(ang),front=Math.max(0,c);
  const radius=[1,1.012,.83,.46,.025][level];
  const y=[1.664+.052*front+.026*s*front+.008*Math.cos(3*ang),1.735+.021*s,1.776+.020*s,1.799+.011*s,1.807][level];
  return [.144*radius*s-.022*level/4,y,.135*radius*c-.012];
};
for(let j=0;j<4;j++)for(let i=0;i<20;i++){
 const a=band(j,i),b=band(j,i+1),c=band(j+1,i+1),d=band(j+1,i);
 const tint=i===15||i===16?0x796d69:[0x342d32,0x393135,0x41373a,0x493e40][(i>>1)%4];
 panel(head,tint,[a,b,c,d]);
}
for(const s of [-1,1]){
 oval(head,skin,v(s*.138,1.623,-.001),[.027,.043,.019]);oval(head,grey,v(s*.116,1.688,-.002),[.027,.058,.078],s*-.13);
 oval(head,light,v(s*.055,1.648,.111),[.040,.016,.012]);oval(head,0x29232a,v(s*.053,1.646,.123),[.012,.011,.007]);
 box(head,hair,v(s*.057,1.676,.112),.068,.012,.013,s*.095);
 geo(head,new T.TorusGeometry(.040,.004,8,32),brass,v(s*.054,1.647,.134),q(),v(1,.82,1));link(head,brass,v(s*.093,1.65,.133),v(s*.141,1.65,.013),.003,.003);
 oval(head,hair,v(s*.029,1.567,.140),[.038,.012,.012],s*-.19);
}
link(head,brass,v(-.014,1.65,.134),v(.014,1.65,.134),.003,.003);
oval(head,skin,v(0,1.613,.128),[.021,.045,.029]);oval(head,light,v(0,1.592,.142),[.027,.017,.026]);
box(head,0x955f50,v(0,1.545,.137),.052,.006,.007);
const arms=[];
for(const s of [-1,1]){
 const sh=v(s*.222,1.354,0),el=sh.clone().addScaledVector(down,.305),wr=el.clone().addScaledVector(down,.272);
 const upper=bone(s<0?'R_Upper':'L_Upper',root,sh),lower=bone(s<0?'R_Elbow':'L_Elbow',upper,el),hand=bone(s<0?'R_Hand':'L_Hand',lower,wr);
 arms.push({s,sh,upper,lower,hand,wr});
}
const surface=tailoredBody({root,head,arms,bones});
positions.push(...surface.position);normals.push(...surface.normal);colors.push(...surface.color);indices.push(...surface.joint);weights.push(...surface.weight);
const g=new T.BufferGeometry();for(const [n,data,k] of [['position',positions,3],['normal',normals,3],['color',colors,3],['skinWeight',weights,4]])g.setAttribute(n,new T.Float32BufferAttribute(data,k));
g.setAttribute('skinIndex',new T.Uint16BufferAttribute(indices,4));
const host=new T.SkinnedMesh(g,new T.MeshStandardMaterial({vertexColors:true,roughness:.83,side:T.DoubleSide}));host.name='Offbeat_Proprietor';host.add(root);host.updateMatrixWorld(true);host.bind(new T.Skeleton(bones));
function prop(name,arm){const p=new T.Group();p.name='CafeHost_'+name;arm.hand.add(p);return p}
const plate=prop('Plate',arms[1]),cloth=prop('Cloth',arms[0]),pot=prop('Pot',arms[0]),cup=prop('Cup',arms[1]),stream=prop('CoffeeStream',arms[1]);
function piece(p,g,c,x,y,z){const m=new T.Mesh(g,new T.MeshStandardMaterial({color:c,roughness:.51,side:T.DoubleSide}));m.position.set(x,y,z);p.add(m);return m}
function lathe(p,profile,c,x,y,z){piece(p,new T.LatheGeometry(profile.map(([r,h])=>new T.Vector2(r,h)),32),c,x,y,z)}
function pipe(p,pts,r,c){piece(p,new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(t=>v(...t))),18,r,10,false),c,0,0,0)}
lathe(plate,[[.001,0],[.095,.002],[.146,.018],[.153,.026],[.147,.031],[.088,.013],[.001,.013]],cream,-.104,.033,.018);
const towel=piece(cloth,new RoundedBoxGeometry(.10,.024,.115,2,.011),0xb8b9aa,0,-.041,.020);towel.rotation.y=-.3;
lathe(pot,[[.001,0],[.072,0],[.085,.043],[.083,.109],[.056,.153],[.062,.16],[.001,.16]],apron,.075,-.083,0);
pipe(pot,[[.132,-.047,0],[.176,-.029,0],[.197,.056,0],[.23,.087,0]],.014,apron);
pipe(pot,[[.03,.046,0],[-.022,.046,0],[-.026,-.026,0],[.017,-.042,0]],.012,0x56382a);
lathe(cup,[[.001,0],[.046,.001],[.063,.095],[.055,.098],[.050,.079],[.001,.023]],cream,-.036,.023,.022);
pipe(cup,[[.019,.104,.02],[.055,.105,.02],[.061,.067,.02],[.016,.061,.02]],.008,cream);
lathe(cup,[[.001,0],[.054,0]],0x483026,-.036,.110,.022);
plate.position.y=-.04;cup.position.y=-.04;stream.position.y=-.04;
const streamLen=.098;
piece(stream,new T.CylinderGeometry(.003,.004,streamLen,10),0x553323,-.036,.112+streamLen/2,.022);
const allProps=[plate,cloth,pot,cup,stream];
function makeClip(name,wipe){
 const duration=wipe?3.2:4.8,times=[],data=new Map();
 function key(obj,channel,value){const n=obj.name+'.'+channel;if(!data.has(n))data.set(n,[]);data.get(n).push(...value)}
 const initial=new Map();
 for(let i=0;i<=96;i++){
   const t=i/96,p=2*Math.PI*t;times.push(t*duration);
   const envelope=(start,end)=>{const a=Math.max(0,Math.min(1,(t-start)/(end-start)));return a*a*(3-2*a)};
   const tilt=envelope(.09,.35)*(1-envelope(.70,.92));
   const left=v(.174,1.135,.279),right=v(0,0,0);
   let roll=0;
   if(wipe){right.set(.068+.059*Math.cos(p*2),1.182,.280+.048*Math.sin(p*2));}
   else {
     roll=-.78*tilt;
     const aim=left.clone().add(v(-.036,.072+streamLen,.022));
     const pouringWrist=aim.sub(v(.23,.087,0).applyAxisAngle(v(0,0,1),roll));
     right.copy(v(-.242,1.08,.245)).lerp(pouringWrist,tilt);
   }
   for(const a of arms){
     const target=a.s<0?right:left, dir=target.clone().sub(a.sh),dist=dir.length();dir.normalize();
     const pole=v(a.s*.67,-1,-.28);pole.addScaledVector(dir,-dir.dot(pole)).normalize();
     const along=(.305**2-.272**2+dist**2)/(2*dist),elbow=a.sh.clone().addScaledVector(dir,along).addScaledVector(pole,Math.sqrt(Math.max(0,.305**2-along**2)));
     const upper=q().setFromUnitVectors(down,elbow.clone().sub(a.sh).normalize()),lower=q().setFromUnitVectors(down,target.clone().sub(elbow).normalize());
     const handQ=q().setFromAxisAngle(v(0,0,1),a.s<0?roll:0);
     const angles=[[a.upper,upper],[a.lower,upper.clone().invert().multiply(lower)],[a.hand,lower.clone().invert().multiply(handQ)]];
     for(const [obj,rot] of angles){key(obj,'quaternion',rot.toArray());if(!i)initial.set(obj,rot)}
   }
   const nod=q().setFromEuler(new T.Euler(.19+.035*Math.cos(p),-.045+.03*Math.sin(p),.025));key(head,'quaternion',nod.toArray());if(!i)initial.set(head,nod);
   for(const item of allProps){let visible=wipe?(item===cloth||item===plate):(item===pot||item===cup);
     if(item===stream)visible=!wipe&&tilt>.999;
     const scale=visible?1:.00001;key(item,'scale',[scale,scale,scale]);if(!i&&wipe)item.scale.setScalar(scale);
   }
 }
 if(wipe)for(const [bone,rot] of initial)bone.quaternion.copy(rot);
 const tracks=[...data].map(([n,values])=>n.endsWith('.scale')?new T.VectorKeyframeTrack(n,times,values,T.InterpolateDiscrete):new T.QuaternionKeyframeTrack(n,times,values));
 return new T.AnimationClip(name,duration,tracks);
}
const clips=[makeClip('擦盘子',true),makeClip('倒咖啡',false)];
globalThis.FileReader=class{async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.()}};
const exporter=new GLTFExporter();
const bytes=Buffer.from(await exporter.parseAsync(host,{binary:true,animations:clips}));
const modelPath='Models/咖啡店老板.glb',modelURL=new URL('../'+modelPath,import.meta.url);fs.writeFileSync(modelURL,bytes);
const sceneURL=new URL('../scene.wbscene',import.meta.url),saved=fs.readFileSync(sceneURL);
const gltf=await new GLTFLoader().parseAsync(saved.buffer.slice(saved.byteOffset+8,saved.byteOffset+saved.byteLength),'');
let slot;gltf.scene.traverse(o=>{if(o.userData.workbenchAssetPath===modelPath)slot=o});
if(!slot){slot=new T.Group();slot.name='咖啡店老板';slot.position.set(.58,0,-1.83);slot.rotation.y=.16;slot.userData.workbenchInstanceId=randomUUID();gltf.scene.add(slot)}
slot.clear();host.userData.workbenchModelContent=true;slot.add(host);Object.assign(slot.userData,{workbenchNativeSize:true,workbenchAssetPath:modelPath,workbenchAssetId:createHash('sha256').update(bytes).digest('hex')});
const sceneBytes=await exporter.parseAsync(gltf.scene,{binary:true,animations:[...gltf.animations.filter(a=>!clips.some(c=>c.name===a.name)),...clips]});
const temp=new URL('../scene.wbscene.tmp',import.meta.url);fs.writeFileSync(temp,Buffer.concat([Buffer.from('WBSCENE1'),Buffer.from(sceneBytes)]));fs.renameSync(temp,sceneURL);
console.log('Saved proprietor and both clips',bytes.length);



