import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';

// The skill may be copied outside the checkout during an isolated build.
const dependencies = process.env.WORKBENCH_ROOT
  ? createRequire(resolve(process.env.WORKBENCH_ROOT, 'package.json')) : createRequire(import.meta.url);
const {GLTFLoader} = await import(pathToFileURL(dependencies.resolve('three/addons/loaders/GLTFLoader.js')));
import {installCanvas} from './node-textures.mjs';
installCanvas();
const [file,...args] = process.argv.slice(2);
if (!file || args.length % 2) throw Error('Usage: node verify-model.mjs file.glb [--node name] [--clip name] [--visible name] [--hidden name]');
const bytes = await readFile(file);
if (bytes.toString('ascii',0,4)!=='glTF' || bytes.readUInt32LE(8)!==bytes.length) throw Error('Invalid GLB header or length');
const {scene,animations,parser} = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
const textures = [];
for (const [i, def] of (parser.json.images ?? []).entries()) {
  if (!Number.isInteger(def.bufferView)) throw Error('Image is not embedded: '+i);
  const imageBytes = await parser.getDependency('bufferView', def.bufferView);
  const image = await createImageBitmap(new Blob([imageBytes], {type:def.mimeType}));
  if (!(image.width && image.height)) throw Error('Invalid embedded image '+i);
  textures.push({index:i, width:image.width, height:image.height, mime:def.mimeType});
}
for (let i=0;i<(parser.json.textures?.length ?? 0);i++) {
  const texture=await parser.getDependency('texture',i);
  if (!texture?.image?.width) throw Error('Texture did not decode: '+i);
}
const slots=new Set();
const nodes=new Map(), materials=new Set();
let meshes=0;
scene.traverse(n=>{
  if(n.name) nodes.set(n.name,n);
  const visibility=n.userData.gltfExtensions?.KHR_node_visibility;
  if(visibility) n.visible=visibility.visible??true;
  if(!n.isMesh) return;
  meshes++;
  const positions=n.geometry.getAttribute('position');
  if(!positions?.count || !positions.array.every(Number.isFinite)) throw Error('Invalid positions on '+n.name);
  for(const m of [].concat(n.material)) {
    materials.add(m.name||m.type);
    for(const [slot,texture] of Object.entries(m)) {
      if (!texture?.isTexture) continue;
      const uv=n.geometry.getAttribute(texture.channel ? 'uv'+texture.channel : 'uv');
      if (!uv || uv.count!==positions.count || !uv.array.every(Number.isFinite))
        throw Error('Missing or invalid UV on '+n.name+' for '+slot);
      slots.add(slot);
    }
  }
});
if(!meshes) throw Error('GLB has no meshes');
const clips=animations.map(c=>c.name);
for(let i=0;i<args.length;i+=2){
  const [key,name]=args.slice(i,i+2);
  if(key==='--map'){if(!slots.has(name)) throw Error('Missing texture slot '+name);continue;}
  if(key==='--clip'){if(!clips.includes(name)) throw Error('Missing clip '+name);continue;}
  if(!['--node','--visible','--hidden'].includes(key)) throw Error('Unknown option '+key);
  const n=nodes.get(name);
  if(!n) throw Error('Missing node '+name);
  let shown=true;
  for(let p=n;p;p=p.parent) shown=shown&&p.visible;
  if((key==='--visible'&&!shown)||(key==='--hidden'&&shown)) throw Error('Unexpected visibility '+name);
}
console.log(JSON.stringify({file,meshes,textures,textureSlots:[...slots],materials:[...materials],nodes:[...nodes.keys()],clips},null,2));
