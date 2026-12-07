import fs from 'node:fs';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
const [source,output]=process.argv.slice(2);
const bytes=fs.readFileSync(source);
const {scene}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
const meshes=[];
scene.traverse(m=>{if(m.isMesh){const attributes={};for(const [name,a] of Object.entries(m.geometry.attributes)){
 const values=[];for(let i=0;i<a.count;i++)for(let c=0;c<a.itemSize;c++)values.push(a.getComponent(i,c));
 attributes[name]=values;
}meshes.push({name:m.name,attributes,index:Array.from(m.geometry.index.array)})}});
fs.writeFileSync(output,JSON.stringify({meshes}));