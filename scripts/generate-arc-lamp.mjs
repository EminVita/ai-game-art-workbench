import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { writeFile } from 'node:fs/promises';

// GLTFExporter uses the browser FileReader interface to package binary chunks.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};
const lamp = new T.Group();
lamp.name = '弧臂台灯';
function part(name, geometry, color, x, y, z) {
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({color}));
  mesh.name = name;
  mesh.position.set(x,y,z);
  lamp.add(mesh);
  return mesh;
}
const outline = new T.Shape();
outline.absellipse(0,0,.79,.54,0,Math.PI*2,false,0);
const hole = new T.Path();
hole.absarc(.48,0,.13,0,Math.PI*2,true);
outline.holes.push(hole);
const foot = new T.ExtrudeGeometry(outline,{depth:.15,bevelSize:.025,bevelThickness:.025,bevelSegments:3});
foot.rotateX(-Math.PI/2);
part('带孔底座',foot,'#55716e',0,.025,0);
const path = new T.CatmullRomCurve3([[-.34,.16,0],[-.46,1.15,0],[-.38,1.95,0],[-.04,2.26,0],[.46,2.27,0],[.6,2.1,0]].map(p=>new T.Vector3(...p)));
part('弯管灯臂',new T.TubeGeometry(path,64,.06,16,false),'#caab72',0,0,0);
const profile=[[.035,.1],[.18,.04],[.31,-.09],[.4,-.22],[.43,-.24],[.43,-.27],[.395,-.25],[.28,-.10],[.16,.015],[.035,.07]].map(p=>new T.Vector2(...p));
part('旋压灯罩',new T.LatheGeometry(profile,64),'#439787',.60,2.01,0);
const fin = new T.BufferGeometry();
fin.setAttribute('position',new T.Float32BufferAttribute([-.15,0,-.12,.15,0,-.12,.15,0,.12,-.15,0,.12,0,.19,0],3));
fin.setIndex([0,1,2,0,2,3,0,4,1,1,4,2,2,4,3,3,4,0]);fin.computeVertexNormals();
part('棱面开关',fin,'#df905e',.05,.2,.22);
part('灯泡',new T.SphereGeometry(.15,32,20),'#ffe7a1',.6,1.84,0);
const bytes=await new GLTFExporter().parseAsync(lamp,{binary:true});
await writeFile(new URL('../src/arc-lamp.glb',import.meta.url),Buffer.from(bytes));
