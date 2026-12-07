import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import url from './arc-lamp.glb?inline&url';
import {nodesFromObject,type Part} from './model';

export async function loadArcLamp(): Promise<Part[]> {
  const bytes = await (await fetch(url)).arrayBuffer();
  return loadStaticGLB(bytes);
}

export async function loadStaticGLB(bytes: ArrayBuffer): Promise<Part[]> {
  const {scene} = await new GLTFLoader().parseAsync(bytes, '');
  scene.updateMatrixWorld(true);
  return scene.children.flatMap(object => nodesFromObject(object));
}
