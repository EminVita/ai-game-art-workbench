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
const hide=0x459657, face=0x8b9da0, ivory=0xf5dfae, dark=0x282c30;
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
const ears=[],legs=[],fields=[];
const saturate=v=>Math.max(0,Math.min(1,v));
function oval(cx,cy,cz,rx,ry,rz,bone,blend,slope=0){
  fields.push({bone,blend,distance:(x,y,z)=>(Math.hypot((x-cx)/rx,(y-cy)/ry,(z-cz-slope*(x-cx))/rz)-1)*Math.min(rx,ry,rz)});
}
function tube(a,b,ra,rb,bone,blend,sole=false){
  const [dx,dy,dz]=b.map((v,i)=>v-a[i]),length2=dx*dx+dy*dy+dz*dz;
  fields.push({bone,blend,distance:(x,y,z)=>{
    const t=saturate(((x-a[0])*dx+(y-a[1])*dy+(z-a[2])*dz)/length2);
    const d=Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy,z-a[2]-t*dz)-ra-t*(rb-ra);
    return sole?Math.max(d,.035-y):d;
  }});
}
oval(0,1.94,-.24,.79,.92,1.40,body,.15);
oval(0,2.28,.99,.67,.78,.74,head,.25);
oval(0,2.28,1.46,.51,.59,.48,head,.20);
const radius=[.30,.28,.23,.19,.16,.14,.12,.105,.088];
for(let i=0;i<8;i++) tube(trunkPath[i],trunkPath[i+1],radius[i],radius[i+1],trunkBones[Math.floor(i/2)],.055);
for(const side of [-1,1]){
  const ear=joint('Ear'+(side<0?'L':'R'),head,side*.41,2.57,1.02);ears.push(ear);
  oval(side*.80,2.47,.99,.49,.53,.145,ear,.12,-side*.65);
  ellipsoid([side*.485,2.49,1.64],[.067,.063,.056],dark,head);
  ellipsoid([side*.517,2.516,1.674],[.019,.017,.016],0xe9e6d9,head);
  loft([[side*.28,2.14,1.62],[side*.34,1.98,1.89],[side*.39,1.92,2.10],[side*.42,1.96,2.30],[side*.43,2.06,2.43]],
    [.11,.102,.077,.045,.006],Array.from({length:5},()=>[head]),ivory);
  for(const front of [true,false]){
    const x=side*.47,z=front?.65:-1.05,name=(front?'Fore':'Hind')+(side<0?'L':'R');
    const upper=joint(name+'Upper',body,x,1.82,z),lower=joint(name+'Lower',upper,x,.90,z),foot=joint(name+'Foot',lower,x,.28,z);
    legs.push({upper,lower,foot,phase:(front?.15:0)+(side>0?.5:0)});
    tube([x,1.82,z],[x,.94,z-.025],.31,.195,upper,.22);
    tube([x,.94,z-.025],[x,.27,z+.015],.195,.173,lower,.075);
    tube([x,.26,z+.015],[x,.115,z+.055],.17,.218,foot,.06,true);
  }
}
const tail=joint('Tail',body,0,2.16,-1.48);
tube([0,2.16,-1.48],[0,1.82,-1.64],.087,.061,tail,.08);
tube([0,1.82,-1.64],[.024,1.20,-1.67],.061,.049,tail,.025);
oval(.025,1.14,-1.67,.078,.15,.078,tail,.032);

// Blend signed distances and joint influences together through each anatomical junction.
function field(x,y,z,influence){
  let d=Infinity;
  for(const f of fields){
    const next=f.distance(x,y,z),h=saturate(.5+.5*(d-next)/f.blend);
    if(h===0)continue;
    if(influence){
      for(let j=0;j<influence.length;j++) influence[j]*=1-h;
      influence[bones.indexOf(f.bone)]+=h;
    }
    d=h===1?next:d*(1-h)+next*h-f.blend*h*(1-h);
  }
  return d;
}
// Neighbouring tetrahedra share exactly one skinned vertex per intersected edge.
const step=.069,nx=47,ny=53,nz=72,base=[-1.6,-.2,-1.97];
const stride=[1,nx,nx*ny],count=nx*ny*nz;
const values=new Float32Array(count);
const indices=Array.from({length:pos.length/3},(_,i)=>i);
const bodyStart=indices.length;
for(let z=0;z<nz;z++)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++)
  values[x+y*nx+z*nx*ny]=field(base[0]+x*step,base[1]+y*step,base[2]+z*step);
const corner=Array.from({length:8},(_,i)=>(i&1)+((i>>1)&1)*nx+((i>>2)&1)*nx*ny);
const skinColor=new T.Color(hide);
const crossings=new Map();
function pointOf(k){return vec(base[0]+(k%nx)*step,base[1]+(Math.floor(k/nx)%ny)*step,base[2]+Math.floor(k/(nx*ny))*step);}
function crossing(a,b){
  if(b<a)return crossing(b,a);
  const key=a*count+b;
  if(crossings.has(key))return crossings.get(key);
  const p=pointOf(a).lerp(pointOf(b),values[a]/(values[a]-values[b]));
  const index=pos.length/3;crossings.set(key,index);
  pos.push(...p.toArray());colors.push(skinColor.r,skinColor.g,skinColor.b);
  const w=new Float64Array(bones.length);field(p.x,p.y,p.z,w);
  const top=Array.from(w.keys()).sort((a,b)=>w[b]-w[a]).slice(0,4);
  const sum=top.reduce((s,j)=>s+w[j],0);joints.push(...top);weights.push(...top.map(j=>w[j]/sum));
  return index;
}
const tetrahedra=[[0,1,3,7],[0,3,2,7],[0,2,6,7],[0,6,4,7],[0,4,5,7],[0,5,1,7]];
function triangle(a,b,c,outward){
  const p=new T.Vector3().fromArray(pos,a*3);
  const cross=new T.Vector3().fromArray(pos,b*3).sub(p).cross(new T.Vector3().fromArray(pos,c*3).sub(p));
  if(cross.dot(outward)>0)indices.push(a,b,c);else indices.push(a,c,b);
}
for(let z=0;z<nz-1;z++)for(let y=0;y<ny-1;y++)for(let x=0;x<nx-1;x++){
  const id=x+y*nx+z*nx*ny;
  if(corner.every(k=>(values[id+k]<0)===(values[id]<0)))continue;
  for(const tetra of tetrahedra){
    const ids=tetra.map(k=>id+corner[k]),inside=ids.filter(k=>values[k]<0),outside=ids.filter(k=>values[k]>=0);
    if(!inside.length||!outside.length)continue;
    const out=pointOf(outside[0]).sub(pointOf(inside[0]));
    if(inside.length===2){
      const [a,b]=inside,[c,d]=outside;
      const quad=[crossing(a,c),crossing(a,d),crossing(b,d),crossing(b,c)];
      triangle(quad[0],quad[1],quad[2],out);triangle(quad[0],quad[2],quad[3],out);
    }else{
      const [single,many]=inside.length===1?[inside[0],outside]:[outside[0],inside];
      triangle(...many.map(k=>crossing(single,k)),out);
    }
  }
}
// Require one closed, connected anatomical surface before writing the asset.
const parent=new Map(),edges=new Map();
function find(v){if(!parent.has(v))parent.set(v,v);if(parent.get(v)!==v)parent.set(v,find(parent.get(v)));return parent.get(v);}
for(let i=bodyStart;i<indices.length;i+=3)for(let j=0;j<3;j++){
  const a=indices[i+j],b=indices[i+(j+1)%3],key=Math.min(a,b)+','+Math.max(a,b);
  parent.set(find(a),find(b));edges.set(key,(edges.get(key)||0)+1);
}
if(new Set([...parent.keys()].map(find)).size!==1||[...edges.values()].some(n=>n!==2))throw Error('components='+new Set([...parent.keys()].map(find)).size+' badEdges='+JSON.stringify([...edges].filter(e=>e[1]!==2).slice(0,4).map(e=>[e[1],pos.slice(Number(e[0].split(',')[0])*3,Number(e[0].split(',')[0])*3+3)])));
console.log('Closed skin:',parent.size,'vertices,',(indices.length-bodyStart)/3,'triangles');
const geo=new T.BufferGeometry();
for(const [k,attr] of Object.entries({position:new T.Float32BufferAttribute(pos,3),color:new T.Float32BufferAttribute(colors,3),skinIndex:new T.Uint16BufferAttribute(joints,4),skinWeight:new T.Float32BufferAttribute(weights,4)}))geo.setAttribute(k,attr);
geo.setIndex(indices);geo.computeVertexNormals();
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
await writeFile(new URL('../Elephant-Seamless.glb',import.meta.url),Buffer.from(data));






