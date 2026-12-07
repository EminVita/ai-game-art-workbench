import {rename,writeFile,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {resolve,dirname,join} from 'node:path';
import {createRequire} from 'node:module';
import {installCanvas, trackLocalImages} from './node-textures.mjs';
const [source, factory, output, ...checks]=process.argv.slice(2);
if(!source || !factory || !output?.toLowerCase().endsWith('.glb'))
  throw Error('Usage: node export-model.mjs source.mjs factoryName destination.glb [verify options]');
const require=createRequire(process.env.WORKBENCH_ROOT?resolve(process.env.WORKBENCH_ROOT,'package.json'):import.meta.url);
const {GLTFExporter}=await import(pathToFileURL(require.resolve('three/addons/exporters/GLTFExporter.js')));
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}
  async readAsDataURL(blob){this.result='data:'+blob.type+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onloadend?.();}
};
installCanvas();
const three = await import(pathToFileURL(join(dirname(require.resolve('three')), 'three.module.js')));
const waitForImages = trackLocalImages(three);
const module=await import(pathToFileURL(resolve(source)));
const root=await module[factory]();
await waitForImages();
if(!root?.isObject3D) throw Error('Factory must return a Three.js Object3D');
const clips=new Set();
root.traverse(n=>{
  for (const material of [].concat(n.material ?? [])) {
    for (const texture of Object.values(material)) {
      if (!texture?.isDataTexture || !texture.image?.data) continue;
      const {width,height,data}=texture.image;
      if (texture.format!==three.RGBAFormat || texture.type!==three.UnsignedByteType ||
          data.byteLength!==width*height*4) throw Error('Expected unsigned-byte RGBA texture on '+n.name);
      const canvas=document.createElement('canvas');
      canvas.width=width;
      canvas.height=height;
      const pixels=new ImageData(new Uint8ClampedArray(data),width,height);
      canvas.getContext('2d').putImageData(pixels,0,0);
      texture.source=new three.Source(canvas);
    }
  }
  for(const clip of n.animations) clips.add(clip);
  if(!n.visible){
    n.userData.gltfExtensions??={};
    n.userData.gltfExtensions.KHR_node_visibility={visible:false};
  }
});
const bytes=await new GLTFExporter().parseAsync(root,{binary:true,onlyVisible:false,includeCustomExtensions:true,animations:[...clips]});
const tmp=join(dirname(resolve(output)),randomUUID()+'.pending.glb');
await writeFile(tmp,Buffer.from(bytes),{flag:'wx'});
try {
  const check=spawnSync(process.execPath,[fileURLToPath(new URL('verify-model.mjs',import.meta.url)),tmp,...checks],{stdio:'inherit'});
  if(check.error) throw check.error;
  if(check.status!==0) throw Error('Candidate failed GLB readback');
  await rename(tmp,resolve(output));
} finally {await unlink(tmp).catch(err=>{if(err.code!=='ENOENT')throw err});}
console.log(output);
