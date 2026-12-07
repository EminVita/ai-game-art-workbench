import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

const bytes=await readFile(process.argv[2] ?? new URL('../Models/BellkeeperTreehouse.glb',import.meta.url));
const {scene}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
const root=scene.getObjectByName('BellkeeperTreehouse');
const names='Roots Trunk LightningScar LivingBough Deck KneeBraces TrunkCollars Balustrade WindingStair StairHandrail CabinShell SlateRoof PorchRoof SideGable Belfry BronzeBell HingedDoor Lancet'.split(' ');
assert.deepEqual(root.children.map(n=>n.name).sort(),names.sort());
root.updateMatrixWorld(true);
const box=new T.Box3().setFromObject(root,true);
const meshes=[], materials=new Set();
root.traverse(n=>{if(n.isMesh){meshes.push(n);materials.add(n.material.name);assert(n.geometry.attributes.position.array.every(Number.isFinite));}});
assert.equal(materials.size,9);
for(const part of root.children){
  const original=part.position.clone(), sibling=root.children.find(p=>p!==part), prior=sibling.matrixWorld.clone();
  part.position.x+=.25;root.updateMatrixWorld(true);assert(sibling.matrixWorld.equals(prior));
  part.position.copy(original);root.updateMatrixWorld(true);
}
const pivot=n=>root.getObjectByName(n).position.toArray();
assert.deepEqual(pivot('BronzeBell'),[0,6.99,1.32]);
assert.deepEqual(pivot('HingedDoor'),[-.45,3.6,1.14]);
// Builder emits one nonindexed box (36 vertices) per tread, in ascent order.
const treads=root.getObjectByName('WindingStair_Weathered_endgrain');
const pos=treads.geometry.attributes.position;
assert.equal(pos.count,19*36);
const stepBoxes=[];
for(let k=0;k<19;k++){
  const tread=new T.Box3();
  for(let i=k*36;i<(k+1)*36;i++)tread.expandByPoint(treads.localToWorld(new T.Vector3().fromBufferAttribute(pos,i)));
  stepBoxes.push(tread);
  if(k)assert(Math.abs(tread.max.y-stepBoxes[k-1].max.y-3.6/19)<1e-5);
}
const landing=stepBoxes.at(-1), deck=new T.Box3().setFromObject(root.getObjectByName('Deck_Weathered_endgrain'),true);
assert(Math.abs(landing.max.y-deck.max.y)<1e-5);
assert(Math.abs(landing.max.x-deck.min.x)<.055);
assert(landing.min.z>=1.45 && landing.max.z<=2.56);
// Test oriented walking volumes against the actual exported triangles.
const V=(x,y,z)=>new T.Vector3(x,y,z);
const obstacles=[];
for(const mesh of meshes){
  if(mesh===treads)continue;
  const geometry=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry;
  const attr=geometry.attributes.position;
  for(let i=0;i<attr.count;i+=3){
    const pts=[i,i+1,i+2].map(k=>mesh.localToWorld(new T.Vector3().fromBufferAttribute(attr,k)));
    obstacles.push({name:mesh.name,pts,bounds:new T.Box3().setFromPoints(pts)});
  }
}
let corridorSections=0;
function clearSection(a,b,floor){
  const axis=b.clone().sub(a);axis.y=0;
  const len=axis.length();axis.normalize();
  const cross=V(-axis.z,0,axis.x),mid=a.clone().lerp(b,.5);mid.y=floor;
  const bounds=new T.Box3(V(-.35,.006,-len/2),V(.35,2,len/2));
  const world=new T.Box3();
  for(const w of [-.35,.35])for(const d of [-len/2,len/2])for(const y of [.006,2])
    world.expandByPoint(mid.clone().addScaledVector(cross,w).addScaledVector(axis,d).add(V(0,y,0)));
  for(const {name,pts,bounds:faceBox} of obstacles){
    if(!world.intersectsBox(faceBox))continue;
    const local=pts.map(p=>{const q=p.clone().sub(mid);return V(q.dot(cross),q.y,q.dot(axis));});
    assert(!bounds.intersectsTriangle(new T.Triangle(...local)), 'Clearance blocked by '+name+' in section '+corridorSections+' at '+JSON.stringify(pts));
  }
  corridorSections++;
}
const centers=stepBoxes.map(b=>b.getCenter(new T.Vector3()));
for(let k=0;k<centers.length;k++){
  const c=centers[k], prev=k?c.clone().lerp(centers[k-1],.5):c.clone().addScaledVector(c.clone().sub(centers[1]),.5);
  const next=k+1<centers.length?c.clone().lerp(centers[k+1],.5):V(deck.min.x,c.y,c.z);
  clearSection(prev,c,stepBoxes[k].max.y);
  clearSection(c,next,stepBoxes[k].max.y);
}
const end=centers.at(-1);
clearSection(V(deck.min.x,deck.max.y,end.z),V(.02,deck.max.y,end.z),deck.max.y);

// Test occlusion at the vertices and centroids of the frame and the window glass.
const sight=V(-.46,.16,1).normalize(), ray=new T.Raycaster(), branches=['LightningScar','Trunk','LivingBough'].map(n=>root.getObjectByName(n));
let windowSamples=0;
root.getObjectByName('Lancet').traverse(mesh=>{
  if(!mesh.isMesh)return;
  const pos=mesh.geometry.attributes.position;
  for(let i=0;i<pos.count;i+=3){
    const verts=[i,i+1,i+2].map(k=>mesh.localToWorld(new T.Vector3().fromBufferAttribute(pos,k)));
    const center=verts[0].clone().add(verts[1]).add(verts[2]).multiplyScalar(1/3);
    for(const p of [...verts,center]){
      ray.set(p.clone().addScaledVector(sight,12),sight.clone().negate());ray.far=11.999;
      assert(!ray.intersectObjects(branches,true).length,'Tree obscures window');
      windowSamples++;
    }
  }
});
const envelope=['CabinShell','SlateRoof','HingedDoor'].map(n=>root.getObjectByName(n));
const sides=new Map();
for(const mesh of meshes){sides.set(mesh.material,mesh.material.side);}
for(const material of sides.keys())material.side=T.DoubleSide;
let enclosureSamples=0;
for(const origin of [V(0,4.5,0),V(-.78,5.4,.78),V(.79,3.89,-.80)]){
  for(let i=0;i<2400;i++){
    const y=1-2*(i+.5)/2400,theta=i*2.399963229728653, r=Math.sqrt(1-y*y);
    ray.set(origin,V(r*Math.cos(theta),y,r*Math.sin(theta)));ray.far=5;
    assert(ray.intersectObjects(envelope,true).length,'Open cabin ray '+i);
    enclosureSamples++;
  }
}
for(const [material,side] of sides)material.side=side;
console.log(JSON.stringify({asset:'Models/BellkeeperTreehouse.glb',bytes:bytes.length,editableParts:names.length,meshes:meshes.length,triangles:meshes.reduce((n,m)=>n+(m.geometry.index?.count??m.geometry.attributes.position.count)/3,0),materials:[...materials],sizeMetres:box.getSize(new T.Vector3()).toArray(),axisOrder:'XYZ',stairs:19,landingHeightMetres:landing.max.y,deckHeightMetres:deck.max.y,landingEdgeDeltaMetres:landing.max.x-deck.min.x,doorPivot:pivot('HingedDoor'),bellPivot:pivot('BronzeBell'),siblingTransformChecks:names.length,corridorSections,corridorWidthMetres:.70,corridorHeightMetres:2,windowSamples,enclosureSamples},null,2));
