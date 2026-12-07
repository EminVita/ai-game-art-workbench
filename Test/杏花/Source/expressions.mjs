import * as T from 'three';

// All paint is still in sculpt coordinates. Bake each painted surface onto the
// same curved cheek before bindFigure sets the edit pivots.
export function addExpressions(groups, faceZ, expressions) {
  const neutral = groups.Face;
  neutral.userData.expression = 'Smile';
  for (const mood of ['Cry','Angry']) {
    const group = neutral.clone(true);
    group.name = expressions.nodes[mood];
    group.userData = {expression:mood};
    for (const child of group.children) child.traverse(node => {
      if (node.isMesh) {
        const side = node.name.endsWith('_L') ? 1 : -1;
        const eye = node.parent.name.startsWith('Eye_');
        const brow = node.name.startsWith('Brow_');
        const mouth = node.name === 'MouthPaint';
        if (eye || brow || mouth) {
          node.geometry = node.geometry.clone();
          const p = node.geometry.attributes.position;
          for (let i=0;i<p.count;i++) {
            const x=p.getX(i), y=p.getY(i), cx=side*68;
            let px=x, py=y;
            if (eye) {
              const u=(x-cx)/19, dy=y-593;
              px=mood==='Cry' ? cx+(x-cx)*1.07 : x;
              py=mood==='Cry' ? 592+.11*dy+5*(1-u*u)-1.5*side*u : 592+.60*dy+7*side*u;
            } else if (brow) {
              py=y+(mood==='Cry' ? -3-.42*(x-cx)*side : -16+.54*(x-cx)*side);
            } else {
              const u=(x-2)/36, dy=y-519-10*u*u;
              px=2+(mood==='Cry' ? 30 : 25)*u;
              py=mood==='Cry' ? 524+.86*dy-11*u*u+2*Math.cos(u*9) : 522+.27*dy-9*u*u-1.5*u;
            }
            p.setXYZ(i,px,py,p.getZ(i)+faceZ(px,py)-faceZ(x,y));
          }
          node.geometry.computeVertexNormals();
          node.geometry.computeBoundingBox();
          node.geometry.computeBoundingSphere();
        }
      }
      delete node.userData.partId;
    });
    group.traverse(node => { if (node!==group) node.name=mood+'_'+node.name; });
    if (mood==='Cry') {
      const material=new T.MeshStandardMaterial({name:'TearBlue',color:0x8cccdc,roughness:.27,side:T.DoubleSide});
      for (const [side,sign] of [['L',1],['R',-1]]) {
        const geo=new T.SphereGeometry(1,18,18), p=geo.attributes.position;
        for(let i=0;i<p.count;i++) {
          const h=(1+p.getY(i))*.5;
          const x=sign*(80+7*h)+p.getX(i)*(7-4*h), y=542+48*h;
          p.setXYZ(i,x,y,faceZ(x,y)+2+2.4*p.getZ(i));
        }
        geo.computeVertexNormals();
        const tear=new T.Mesh(geo,material);
        tear.name='Tear_'+side;
        group.add(tear);
      }
    }
    group.visible=false;
    groups.Head.add(group);
    groups[group.name]=group;
  }
}

// Older plain Three.js loaders expose unimplemented node extensions as userData.
export function applyNodeVisibility(scene) {
  scene.traverse(node => {
    const visibility=node.userData.gltfExtensions?.KHR_node_visibility;
    if (visibility) node.visible=visibility.visible;
  });
}
