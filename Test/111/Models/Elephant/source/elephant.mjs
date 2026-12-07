import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { writeFile } from 'node:fs/promises';

const vec = (x,y,z) => new T.Vector3(x,y,z);
const bones=[], rest=new Map();
function joint(name,parent,x,y,z) {
  const b=new T.Bone(); b.name=name;
  const p=vec(x,y,z); rest.set(b,p);
  b.position.copy(p); if(parent){parent.add(b); b.position.sub(rest.get(parent));}
  bones.push(b); return b;
}
const body=joint('Body',null,0,1.76,-.18);
const head=joint('Head',body,0,2.24,.95);
const trunkPath=[[0,2.46,1.74],[0,2.18,1.92],[0,1.86,2.02],[0,1.55,2.05],[0,1.22,2.07],[0,.94,2.16],[0,.78,2.33],[0,.82,2.50],[0,.96,2.57]];
const trunk=[1,3,5,7];
const trunkBones=[];for(const idx of trunk) trunkBones.push(joint('Trunk'+idx,trunkBones.at(-1)||head,...trunkPath[idx]));
const pos=[], colors=[], joints=[], weights=[];
function vertex(p,color,a,b=a,t=0){
  const c=new T.Color(color);pos.push(p.x,p.y,p.z);colors.push(c.r,c.g,c.b);
  joints.push(bones.indexOf(a),bones.indexOf(b),0,0);weights.push(1-t,t,0,0);
}
const hide=0x82949b, face=0x8b9da0, ivory=0xf5dfae, dark=0x282c30;
function ellipsoid(center,scale,color,bone,tilt=0) {
  const geom=new T.IcosahedronGeometry(1,2), attr=geom.attributes.position;
  const rotation=new T.Euler(tilt,0,0);
  for(let i=0;i<attr.count;i++)vertex(new T.Vector3().fromBufferAttribute(attr,i).multiply(vec(...scale)).applyEuler(rotation).add(vec(...center)),color,bone);
  geom.dispose();
}
// Loft a closed tapered surface along a centreline. Each ring can blend two joints.
function loft(points,radii,bindings,color,sides=12) {
  const centers=points.map(p=>vec(...p)), rings=[];
  for(let i=0;i<centers.length;i++){
    const tangent=centers[Math.min(i+1,centers.length-1)].clone().sub(centers[Math.max(0,i-1)]).normalize();
    const u=vec(1,0,0).addScaledVector(tangent,-tangent.x).normalize(),v=tangent.clone().cross(u);
    rings.push(Array.from({length:sides},(_,j)=>centers[i].clone().addScaledVector(u,radii[i]*Math.cos(j*2*Math.PI/sides)).addScaledVector(v,radii[i]*Math.sin(j*2*Math.PI/sides))));
  }
  const put=(i,j)=>vertex(rings[i][j%sides],color,...bindings[i]);
  for(let i=0;i<rings.length-1;i++)for(let j=0;j<sides;j++){
    put(i,j);put(i,j+1);put(i+1,j);put(i,j+1);put(i+1,j+1);put(i+1,j);
  }
  for(const i of [0,rings.length-1])for(let j=0;j<sides;j++){
    vertex(centers[i],color,...bindings[i]);put(i,j+(i===0?1:0));put(i,j+(i===0?0:1));
  }
}
ellipsoid([0,1.94,-.24],[.79,.92,1.40],hide,body);
ellipsoid([0,2.25,.99],[.69,.79,.74],face,head);
ellipsoid([0,2.28,1.47],[.51,.57,.48],face,head);
const [t1,t2,t3,t4]=trunkBones;
loft(trunkPath,[.30,.285,.23,.19,.16,.14,.12,.103,.09],[[head],[head,t1,.65],[t1,t2,.45],[t2],[t2,t3,.45],[t3],[t3,t4,.45],[t4],[t4]],face);
const ears=[], legs=[];
for(const side of [-1,1]){
  const ear=joint('Ear'+(side<0?'L':'R'),head,side*.41,2.57,1.02);ears.push(ear);
  // A cupped, fan-shaped ear with a folded lower lobe.
  const rim=[[.43,2.65,1.28],[.70,2.92,1.09],[1.05,2.89,.86],[1.24,2.67,.63],[1.26,2.35,.60],[1.10,2.07,.72],[.94,1.91,.85],[.73,2.01,1.01],[.52,2.31,1.20]];
  const fan=(p,c)=>vertex(vec(side*p[0],p[1],p[2]),c,head,ear,Math.min(1,Math.max(0,(p[0]-.42)/.38)));
  for(let i=0;i<rim.length;i++){
    const a=rim[i],b=rim[(i+1)%rim.length];
    for(const p of [[.84,2.49,1.16],a,b])fan(p,0x788d93);
    for(const p of [[.84,2.48,.95],b,a])fan(p,hide);
  }
  ellipsoid([side*.486,2.49,1.64],[.060,.061,.052],dark,head);
  ellipsoid([side*.514,2.514,1.670],[.018,.016,.015],0xe9e6d9,head);
  loft([[side*.28,2.14,1.62],[side*.34,1.98,1.89],[side*.39,1.92,2.10],[side*.42,1.96,2.30],[side*.43,2.06,2.43]],
    [.11,.102,.077,.045,.006],Array.from({length:5},()=>[head]),ivory);
  for(const front of [true,false]){
    const x=side*.47,z=front?.65:-1.05, name=(front?'Fore':'Hind')+(side<0?'L':'R');
    const upper=joint(name+'Upper',body,x,1.82,z),lower=joint(name+'Lower',upper,x,.90,z),foot=joint(name+'Foot',lower,x,.28,z);
    legs.push({upper,lower,foot,phase:(front?.15:0)+(side>0?.5:0)});
    loft([[x,1.83,z],[x,1.45,z],[x,.99,z-.025],[x,.80,z],[x,.34,z],[x,.19,z+.035],[x,.06,z+.05],[x,.035,z+.05]],
      [.265,.247,.202,.198,.167,.203,.216,.198],[[upper],[upper],[upper,lower,.35],[lower],[lower,foot,.35],[foot],[foot],[foot]],hide);
    for(const offset of [-.095,0,.095])ellipsoid([x+offset,.095,z+.235-Math.abs(offset)*.4],[.045,.040,.025],0xb8b9aa,foot);
  }
}
const tail=joint('Tail',body,0,2.16,-1.48);
loft([[0,2.17,-1.46],[0,1.87,-1.64],[0,1.51,-1.66],[.025,1.22,-1.66]],[.065,.052,.040,.032],[[body,tail,.4],[tail],[tail],[tail]],hide,8);
ellipsoid([.025,1.14,-1.66],[.075,.15,.075],0x52646a,tail);
const geo=new T.BufferGeometry();
for(const [k,attr] of Object.entries({position:new T.Float32BufferAttribute(pos,3),color:new T.Float32BufferAttribute(colors,3),skinIndex:new T.Uint16BufferAttribute(joints,4),skinWeight:new T.Float32BufferAttribute(weights,4)}))geo.setAttribute(k,attr);
geo.computeVertexNormals();
const elephant=new T.SkinnedMesh(geo,new T.MeshStandardMaterial({vertexColors:true,roughness:.91,side:T.DoubleSide}));
elephant.name='Elephant';elephant.add(body);elephant.updateMatrixWorld(true);elephant.bind(new T.Skeleton(bones));
function clip(name,seconds,walk){
  const tracks=[],n=48,times=Array.from({length:n+1},(_,i)=>seconds*i/n);
  function rotate(b,angles){
    const values=times.flatMap((_,i)=>new T.Quaternion().setFromEuler(new T.Euler(...angles(2*Math.PI*i/n))).toArray());
    tracks.push(new T.QuaternionKeyframeTrack(b.name+'.quaternion',times,values));
  }
  rotate(head,p=>[Math.sin(p)*(walk?.035:.018),.017*Math.cos(p),0]);
  ears.forEach((b,i)=>rotate(b,p=>[0,(i?1:-1)*(.06*Math.sin(p)+.035*Math.sin(2*p)),0]));
  trunkBones.forEach((b,i)=>rotate(b,p=>[Math.sin(p-i*.39)*(walk?.073:.042),0,.025*Math.cos(p-i*.4)]));
  rotate(tail,p=>[0,0,Math.sin(p)*(walk?.19:.11)]);
  tracks.push(new T.VectorKeyframeTrack('Body.position',times,times.flatMap((_,i)=>{const p=2*Math.PI*i/n;return [walk?.036*Math.sin(p):0,1.76+(walk?.032*Math.sin(2*p):.013*Math.sin(p)),-.18]})));
  if(walk)for(const {upper,lower,foot,phase} of legs){
    const angle=p=>p+phase*2*Math.PI;
    rotate(upper,p=>[.225*Math.sin(angle(p)),0,0]);
    rotate(lower,p=>[-.24*Math.max(0,Math.cos(angle(p))),0,0]);
    rotate(foot,p=>[-.16*Math.sin(angle(p))+.15*Math.max(0,Math.cos(angle(p))),0,0]);
  }
  return new T.AnimationClip(name,seconds,tracks);
}
globalThis.FileReader=class {async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}};
const data=await new GLTFExporter().parseAsync(elephant,{binary:true,animations:[clip('Idle',4,false),clip('Walk',1.7,true)]});
await writeFile(new URL('../Elephant.glb',import.meta.url),Buffer.from(data));

