import {SkinnedMesh, Float32BufferAttribute, Mesh, Object3D, BufferGeometry, CylinderGeometry, MeshStandardMaterial, Vector3, MathUtils} from 'three';
export const channels = ['px','py','pz','rx','ry','rz','sx','sy','sz'] as const;
export type Channel = typeof channels[number];
export type Pose = Record<Channel, number>;
export type Mode = 'translate' | 'rotate' | 'scale';
export const identity: Pose = {px:0,py:0,pz:0,rx:0,ry:0,rz:0,sx:1,sy:1,sz:1};
export function partPose(part: Part): Pose {
  return {...identity,...part.pose};
}
export type Part = {
  id: string;
  name: string;
  parentId?: string;
  mesh?: Mesh;
  modeling?: { generator: string; parameters: Record<string, unknown> };
  width?: number;
  height?: number;
  color?: string;
  pose?: Partial<Pose>;
};

// The editor works on static instances. Capture the current pose before the
// imported skeleton is separated from the editable scene graph.
function staticMesh(source: Mesh): Mesh {
  if (!(source instanceof SkinnedMesh)) return source;
  const geometry = source.geometry.clone();
  const count = geometry.getAttribute('position').count;
  const positions = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const vertex = new Vector3();
  for (let i = 0; i < count; i++) {
    source.getVertexPosition(i, vertex);
    positions.setXYZ(i, vertex.x, vertex.y, vertex.z);
  }
  geometry.setAttribute('position', positions);
  geometry.deleteAttribute('skinIndex');
  geometry.deleteAttribute('skinWeight');
  geometry.morphAttributes = {};
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return new Mesh(geometry, source.material);
}

export function nodesFromObject(root: Object3D): Part[] {
  const nodes: Part[] = [];
  function visit(object: Object3D, parentId?: string) {
    const {position:p,rotation:r,scale:s} = object;
    const mesh = object instanceof Mesh ? staticMesh(object) : undefined;
    const material = mesh?.material;
    const bounds = mesh?.geometry;
    if (bounds && !bounds.boundingBox) bounds.computeBoundingBox();
    const dimensions = bounds?.boundingBox?.getSize(new Vector3());
    nodes.push({
      id: object.uuid, parentId, name: object.name || (mesh ? '网格' : '分组'), mesh,
      width: dimensions?.x, height: dimensions?.y,
      color: material instanceof MeshStandardMaterial ? '#'+material.color.getHexString() : undefined,
      pose: {px:p.x,py:p.y,pz:p.z,rx:MathUtils.radToDeg(r.x),ry:MathUtils.radToDeg(r.y),
        rz:MathUtils.radToDeg(r.z),sx:s.x,sy:s.y,sz:s.z},
    });
    object.children.forEach(child=>visit(child,object.uuid));
  }
  visit(root);
  return nodes;
}

export function basicPart(id: string,name: string,geometry: BufferGeometry,width: number,height: number,color: string,pose: Partial<Pose>): Part {
  geometry.computeBoundingBox();
  const mesh = new Mesh(geometry,new MeshStandardMaterial({color,roughness:.65,metalness:.12}));
  return {id,name,mesh,width,height,color,pose,modeling:{generator:geometry.type,parameters:{...('parameters' in geometry ? geometry.parameters as object : {})}}};
}
export type PartPatch = Partial<Pick<Part, 'width' | 'height' | 'color' | 'name'>> & { pose?: Partial<Pose> };
export type Instance = { id: number; parentId?: number; group?: boolean; name?: string; pose: Partial<Pose>; overrides: Record<string, PartPatch> };
export type Selection = { instance: number; part?: string };
export const sample: Part[] = [
  basicPart('base','底座',new CylinderGeometry(.36,.36,.19,36),.72,.19,'#687d92',{py:.095}),
  basicPart('pole','灯杆',new CylinderGeometry(.075,.075,2.25,36),.15,2.25,'#819bab',{py:1.315}),
  basicPart('shade','灯罩',new CylinderGeometry(.2145,.39,.32,36),.78,.32,'#f4be67',{py:2.6}),
];
export const firstInstance: Instance = { id: 1, pose: {}, overrides: {} };


export function resolveParts(parts: Part[], instance: Instance): Part[] {
  return parts.map(p => {
    const patch = instance.overrides[p.id];
    return {...p, ...patch, pose: {...p.pose, ...patch?.pose}};
  });
}
