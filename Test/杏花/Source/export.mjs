import assert from 'node:assert/strict';
import {writeFile,readFile,rename} from 'node:fs/promises';
import {Box3,Scene,Vector3} from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createXinghuaModel} from './createXinghuaModel.mjs';
import {applyNodeVisibility} from './expressions.mjs';
import {measurePlayback} from './verify-motion.mjs';
import spec from './sculpt-spec.json' with {type:'json'};

// GLTFExporter uses the browser FileReader API even for an in-memory binary export.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}
  async readAsDataURL(blob){this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onloadend?.();}
};
const scene=new Scene(), root=createXinghuaModel();
scene.name='ApricotBlossom'; scene.add(root);
const output=new URL('../Models/Xinghua.glb',import.meta.url);
root.traverse(node=>{
  if(!node.visible) node.userData.gltfExtensions={KHR_node_visibility:{visible:false}};
});
const binary=await new GLTFExporter().parseAsync(scene,{binary:true,onlyVisible:false,includeCustomExtensions:true,animations:root.animations});
const staged=new URL('../.img2threejs/Xinghua.pending.glb',import.meta.url);
await writeFile(staged,Buffer.from(binary));
const bytes=await readFile(staged);
const {scene:loaded,animations}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
applyNodeVisibility(loaded);
assert.deepEqual(animations.map(c=>c.name).sort(),['Idle','Walk']);
for(const [mood,name] of Object.entries(spec.expressions.nodes)) {
  const group=loaded.getObjectByName(name);
  assert.equal(group.parent.name,'Head');
  assert.equal(group.visible,mood==='Smile');
  assert(group.children.length>0);
}
const motion=measurePlayback(loaded,animations);
await writeFile(new URL('../.img2threejs/playback.json',import.meta.url),JSON.stringify(motion));
const materials=new Set(),names=new Set();
let meshes=0,triangles=0;
loaded.traverse(node=>{
  assert(node.name&&!names.has(node.name),'Missing or duplicate name '+node.name); names.add(node.name);
  if(!node.isMesh)return;
  meshes++;
  const geo=node.geometry;
  for(const key of ['position','normal'])assert(geo.attributes[key].array.every(Number.isFinite),node.name+' '+key);
  assert(geo.index.array.every(i=>i<geo.attributes.position.count));
  triangles+=geo.index.count/3;materials.add(node.material.name);
});
for(const {id,parent} of spec.componentTree){
  const group=loaded.getObjectByName(id);
  assert(group?.children.length,id);
  if(parent)assert.equal(group.parent.name,parent);
  // Changing a local transform must move its descendant but leave siblings in place.
  let leaf;group.traverse(n=>{if(n.isMesh&&!leaf)leaf=n}); assert(leaf,id);
  const before=leaf.getWorldPosition(new Vector3());
  const sibling=group.parent.children.find(n=>n!==group);
  const prior=sibling?.getWorldPosition(new Vector3());
  const x=group.position.x;group.position.x+=1;
  assert(before.distanceTo(leaf.getWorldPosition(new Vector3()))>1e-7,id);
  if(sibling)assert(prior.distanceTo(sibling.getWorldPosition(new Vector3()))<1e-9,id);
  group.position.x=x;
}
const bounds=new Box3().setFromObject(loaded,true),size=bounds.getSize(new Vector3());
assert(size.y>.17&&size.y<.20&&size.x>.075&&size.x<.10);
const report={clips:animations.map(c=>c.name),bytes:bytes.length,groups:spec.componentTree.length,meshes,triangles,materials:[...materials],boundsMeters:[bounds.min.toArray(),bounds.max.toArray()],loader:'Three.js GLTFLoader',partTransformsVerified:true};
await writeFile(new URL('../.img2threejs/glb-readback.json',import.meta.url),JSON.stringify(report,null,2));
console.log(report);
const parts=[];
loaded.traverse(g=>{
  if(!g.userData.partId)return;
  let triangles=0;g.traverse(m=>{if(m.isMesh)triangles+=m.geometry.index.count/3});
  parts.push({name:g.name,kind:'part',module:g.userData.partId,triangles});
});
await writeFile(new URL('../.img2threejs/parts.json',import.meta.url),JSON.stringify({parts,unnamedMeshes:0,integralMeshes:meshes}));
const points=[],hair=loaded.getObjectByName('Hair'),origin=loaded.getObjectByName('Root');
hair.traverse(m=>{
  if(!m.isMesh||!['hair','lock'].includes(m.material.name))return;
  const positions=m.geometry.attributes.position;
  for(let i=0;i<positions.count;i++){
    const v=new Vector3().fromBufferAttribute(positions,i);
    points.push(origin.worldToLocal(m.localToWorld(v)).toArray());
  }
});
await writeFile(new URL('../.img2threejs/hair-points.json',import.meta.url),JSON.stringify(points));
await writeFile(new URL('../.img2threejs/head-rings.json',import.meta.url),JSON.stringify(spec.profiles.head));

await rename(staged,output);
