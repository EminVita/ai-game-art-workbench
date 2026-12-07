import * as T from 'three';
import {addExpressions} from './expressions.mjs';
import {componentNode,bindFigure,bodyClips} from './body-motion.mjs';
import defaults from './sculpt-spec.json' with { type: 'json' };

const tau = Math.PI * 2;
const vec = a => new T.Vector3(...a);

// Sections are ordered from sole to crown. Extra columns displace the section centre.
function section(rows, y) {
  const i = rows.findIndex(r => r[0] >= y);
  if (i < 0) return rows.at(-1).slice(1);
  if (!i) return rows[0].slice(1);
  const a = rows[i-1], b = rows[i], t = (y-a[0])/(b[0]-a[0]);
  return b.slice(1).map((v,j) => T.MathUtils.lerp(a[j+1],v,t));
}
function skinSurface(rows,x,y) {
  const [w,d,centerZ=0] = section(rows,y);
  return centerZ+d*Math.sqrt(Math.max(0,1-(x/w)**2));
}
function grid(nx,ny,point,wrap=false) {
  const positions=[], faces=[], width=wrap?nx:nx+1;
  for(let j=0;j<=ny;j++) for(let i=0;i<width;i++) positions.push(...point(i/nx,j/ny));
  for(let j=0;j<ny;j++) for(let i=0;i<nx;i++) {
    const a=j*width+i,b=j*width+(i+1)%width;
    faces.push(a,b,a+width,b,b+width,a+width);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setIndex(faces); g.computeVertexNormals(); return g;
}
function lathe(rows) {
  const sections=[[rows[0][0],.001,.001,...rows[0].slice(3)],...rows,[rows.at(-1)[0],.001,.001,...rows.at(-1).slice(3)]];
  return grid(64,sections.length-1,(u,v)=>{
    const [y,w,d,x=0,z=0]=sections[Math.round(v*(sections.length-1))];
    return [x+w*Math.sin(tau*u),y,z+d*Math.cos(tau*u)];
  },true);
}
export function createXinghuaModel(spec=defaults,{pass='optimization-pass'}={}) {
  const groups={}, mats={}, detail= !['blockout','structural-pass','proportion-lock'].includes(pass);
  for(const m of spec.materials) {
    mats[m.id]=new T.MeshStandardMaterial({name:m.id,color:m.baseColor,roughness:m.roughness.base,metalness:m.metalness.base,side:T.DoubleSide});
  }
  for(const c of spec.componentTree) {
    const g=componentNode(c.id); g.name=c.id; groups[c.id]=g;
    g.userData.partId=c.id;
  }
  for(const c of spec.componentTree) if(c.parent)groups[c.parent].add(groups[c.id]);
  function mesh(parent,name,g,material) {
    const obj=new T.Mesh(g,mats[material]);obj.name=name;
    (typeof parent==='string'?groups[parent]:parent).add(obj);return obj;
  }
  function orb(parent,name,center,r,material,rz=0) {
    const o=mesh(parent,name,new T.SphereGeometry(1,30,20),material);
    o.position.set(...center);o.scale.set(...r);o.rotation.z=rz;return o;
  }
  function line(parent,name,points,r,material,closed=false) {
    const path=new T.CatmullRomCurve3(points.map(vec),closed);
    return mesh(parent,name,new T.TubeGeometry(path,Math.min(128,Math.max(20,points.length*5)),r,8,closed),material);
  }
  function rim(parent,name,y,w,d,r,material,x=0,z=0) {
    return line(parent,name,Array.from({length:44},(_,i)=>[x+w*Math.sin(tau*i/44),y,z+d*Math.cos(tau*i/44)]),r,material,true);
  }
  function blossom(parent,name,x,y,z,r,mat='petal') {
    const flower=new T.Group();flower.name=name;groups[parent].add(flower);flower.position.set(x,y,z);
    for(let i=0;i<5;i++){
      const a=tau*i/5+.13;
      orb(flower,name+'_Petal'+i,[Math.sin(a)*r*.46,Math.cos(a)*r*.46,1],[r*.38,r*.57,r*.19],mat,-a);
    }
    orb(flower,name+'_Pollen',[0,0,r*.2+1],[r*.235,r*.235,r*.18],'gold');
  }

  const {head,dress,base}=spec.profiles;
  mesh('Plinth','PorcelainFoot',lathe(base),'celadon');
  rim('Plinth','GiltFootRing',-12,169.6,97.8,1.35,'gold');
  mesh('Head','CheeksAndChin',lathe(head.map(([y,w,d,z])=>[y,w,d,0,z])),'skin');
  orb('Qipao','Neck',[0,478,0],[31,35,27],'skin');
  mesh('Qipao','TailoredDress',lathe(dress),'cloth');
  mesh('Collar','MandarinStand',lathe([[457,42,37],[466,39,34],[482,34,30],[487,32,28]]),'trim');
  rim('Collar','CollarBinding',483,34,29,2.4,'gold');
  rim('Qipao','SkirtBinding',173,103,56,4.1,'trim');
  rim('Qipao','SkirtGoldCord',179,103.4,56,1.45,'gold');
  for(const [side,sign] of [['L',1],['R',-1]]) {
    orb('Head','Ear_'+side,[sign*155,571,-1],[27,34,22],'skin',-sign*.25);
    const shift=rows=>rows.map(([y,w,d,x,z=0])=>[y,w,d,x*sign,z]);
    mesh('Leg_'+side,'Calf_'+side,lathe(shift([[27,22,24,46],[64,26,27,47],[116,31,31,49],[166,35,35,49],[224,33,34,48]])),'skin');
    mesh('Knee_'+side,'AnkleSock_'+side,lathe(shift([[19,23,25,46],[42,25,27,46],[55,26.5,28,47]])),'ivory');
    const shoe=shift([[0,24,36,46,9],[4,29,42,46,10],[13,31,44,46,11],[22,30,42,46,10],[34,26,33,46,4],[39,23,27,46,0]]);
    mesh('Shoe_'+side,'Slipper_'+side,lathe(shoe),'rose');
    mesh('Shoe_'+side,'Sole_'+side,lathe(shoe.slice(0,3)),'ivory');
    rim('Shoe_'+side,'ShoeBinding_'+side,36,24,30,2,'gold',sign*46,2);
    if(detail) blossom('Shoe_'+side,'ToeFlower_'+side,sign*46,22,50,8);
    const arm=shift([[278,12,13,144,7],[290,16,17,139,6],[300,16.5,18,134,5],[320,19,21,123,3],[361,22,23,101,1],[404,25,25,80],[433,21,23,66]]);
    mesh('Arm_'+side,'Forearm_'+side,lathe(arm),'skin');
    // A single rounded fist sits along the forearm axis, tucked over the wrist.
    orb('Arm_'+side,'Palm_'+side,[sign*148,273,8],[24,27,23],'skin',sign*.44);
    const sleeve=shift([[397,28,30,83],[403,30,31,82],[423,32,32,72],[442,30,33,61],[455,24,29,50]]);
    mesh('Sleeve_'+side,'SilkSleeve_'+side,lathe(sleeve),'cloth');
    rim('Sleeve_'+side,'Cuff_'+side,398,28,30,3,'trim',sign*83);
    rim('Sleeve_'+side,'CuffBraid_'+side,404,29.5,31,1.35,'gold',sign*82);
  }
  // Cap edge rises at the forehead, descends past the ears and wraps the nape.
  function capPoint(u,v,offset=0) {
    const a=tau*u, front=Math.cos(a);
    const t=(front+1)/2;
    const edgeY=504+14*(1-t)**2+227*t**2.35+3*Math.cos(5*a);
    const chin=head[0][0], skullTop=head.at(-1)[0], hairTop=skullTop+14;
    // Cluster rows towards the crown to keep its shallow final arc smooth.
    const y=T.MathUtils.lerp(edgeY,hairTop,Math.sin(v*Math.PI/2));
    const sectionY=chin+(y-chin)*(skullTop-chin)/(hairTop-chin);
    const [w,d,centerZ]=section(head,sectionY);
    const ridges=1+.009*Math.sin(17*a+3*v)*Math.sin(Math.PI*v);
    const lift=1+.043*Math.min(1,(hairTop-y)/25);
    return [w*lift*ridges*Math.sin(a),y,centerZ+d*lift*ridges*Math.cos(a)];
  }
  mesh('Hair','ScalpShell',grid(92,36,capPoint,true),'hair');
  for(const [side,sign] of [['L',1],['R',-1]]) {
    const g=grid(80,44,(u,v)=>{
      const a=tau*u,b=.002+(1-v)*(Math.PI-.004);
      const wave=1+.04*Math.cos(6*a+6.4*b)*Math.sin(b)**.7;
      return [sign*143+68*wave*Math.sin(b)*Math.sin(a),816+74*wave*Math.cos(b),-27+63*wave*Math.sin(b)*Math.cos(a)];
    },true);
    mesh('Bun_'+side,'CoiledBun_'+side,g,'hair');
    if(detail){
      const points=Array.from({length:66},(_,i)=>{
        const a=i/65*tau*1.65,r=5+49*i/65;
        return [sign*(145+r*Math.cos(a)),820+r*Math.sin(a),-27+65*Math.sqrt(1-(r/69)**2)];
      });
      line('Bun_'+side,'WoundLock_'+side,points,3.8,'lock');
    }
  }
  // Closed tapered locks follow a curved spine and narrow at their tips.
  function lock(name,points,w,d,mat) {
    const path=new T.CatmullRomCurve3(points.map(vec));
    const g=grid(24,36,(u,v)=>{
      const p=path.getPoint(v), t=path.getTangent(v);
      const across=new T.Vector3(-t.y,t.x,0).normalize();
      const normal=new T.Vector3().crossVectors(t,across).normalize();
      const envelope=.003+Math.sin(Math.PI*v)**.76*(1.2-.43*v);
      p.addScaledVector(across,w*envelope*Math.cos(tau*u));
      p.addScaledVector(normal,d*envelope*Math.sin(tau*u));
      return p.toArray();
    },true);
    mesh('Fringe',name,g,mat);
  }
  lock('SweptForelock',[[-22,826,46],[-9,794,91],[22,744,125],[69,696,130],[111,667,108]],42,23,'lock');
  lock('PartedFringe',[[-9,828,46],[-32,790,99],[-62,747,123],[-102,708,109],[-133,675,89]],39,23,'hair');
  lock('CentreCurl',[[-29,810,68],[-48,767,105],[-48,723,131],[-30,686,140]],27,17,'lock');
  for(const [s,n] of [[1,'L'],[-1,'R']]){
    lock('TempleCurl_'+n,[[s*61,801,48],[s*114,751,92],[s*146,691,92],[s*157,637,72],[s*153,583,61]],25,19,'hair');
  }
  function patch(parent,name,cx,cy,rx,ry,mat,{lo=-1,hi=1,smile=false,tilt=0,offset=1.05}={}) {
    const g=grid(18,20,(u,v)=>{
      const h=lo+(hi-lo)*v, width=Math.sqrt(Math.max(.00001,1-h*h)), dx=(2*u-1)*width;
      const x=cx+rx*dx+tilt*h;
      const y=cy+ry*h+(smile?dx*dx*10:0);
      return [x,y,skinSurface(head,x,y)+offset];
    });
    mesh(parent,name,g,mat);
  }
  for(const [side,sg] of [['L',1],['R',-1]]){
    const x=68*sg;
    patch('Eye_'+side,'UpperInk_'+side,x,593,18.7,33,'eye',{lo:-.09,tilt:-sg*2});
    patch('Eye_'+side,'LowerAmber_'+side,x,593,18.7,33,'amber',{hi:-.09,tilt:-sg*2});
    if(detail){
      patch('Eye_'+side,'Catchlight_'+side,x-5,608,4,5,'ivory',{offset:1.7});
      patch('Face','CheekTint_'+side,sg*108,555,18,6,'blush');
      const brow=[[x-17,638],[x-4,643],[x+13,641]].map(([px,y])=>[px,y,skinSurface(head,px,y)+1]);
      line('Face','Brow_'+side,brow,2.1,'hair');
    }
  }
  patch('Smile','MouthPaint',2,519,36,14,'rose',{smile:true});
  if(detail) {
    const front=(x,y,d=2)=>[x,y,skinSurface(dress,x,y)+d];
    const seam=[[0,469],[9,454],[25,445],[45,436],[59,422],[67,398],[70,375],[69,350]];
    line('Placket','TealFacing',seam.map(([x,y])=>front(x,y)),4.1,'trim');
    line('Placket','FineGoldBinding',seam.map(([x,y])=>front(x-3,y,4)),1.5,'gold');
    for(const [i,[x,y]] of [[10,454],[45,435],[63,411]].entries()){
      const loop=[[-10,0],[-14,4],[-10,6],[-4,3],[0,0],[5,-3],[9,-3],[11,0],[8,3],[3,1]];
      line('Fastenings','SilkLoop_'+i,loop.map(([dx,dy])=>front(x+dx,y+dy,5)),1.65,'gold');
      orb('Fastenings','JadeButton_'+i,front(x,y,7),[3.7,3.7,3.3],'jade');
    }
    const sprigs=[[[-82,194],[-64,212],[-53,237],[-52,260],[-42,277]],[[-65,212],[-43,215],[-23,226]],[[-53,240],[-68,251],[-74,264]],[[-49,267],[-34,266],[-26,271]]];
    sprigs.forEach((pts,i)=>line('Embroidery','Stem_'+i,pts.map(([x,y])=>front(x,y)),i?1.35:2.1,'gold'));
    for(const [i,[x,y,r]] of [[-55,240,11],[-40,277,8],[-23,225,8],[-73,263,6],[-28,271,5],[-69,211,6]].entries()){
      blossom('Embroidery','Apricot_'+i,...front(x,y,3),r);
    }
    for(const [i,[x,y,a]] of [[-43,217,-1.1],[-57,229,.7],[-49,263,-.8],[-69,255,.5]].entries()){
      orb('Embroidery','Leaf_'+i,front(x,y,2),[2.6,7,2],'trim',a);
    }
    line('Hairpin','PinShaft',[[122,749,55],[148,779,52],[179,811,41]],3.3,'gold');
    blossom('Hairpin','ApricotComb',149,766,72,22);
    blossom('Hairpin','VermilionBud',169,750,64,12,'rose');
    for(const [i,[x,h]] of [[173,62],[183,44]].entries()){
      line('Hairpin','PendantCord_'+i,[[x-14,756,63],[x,741,62],[x+3,756-h,61]],1.6,'gold');
      orb('Hairpin','JadeDrop_'+i,[x+3,750-h,61],[4.8,8,4.8],'jade');
    }
  }
  addExpressions(groups,(x,y)=>skinSurface(head,x,y),spec.expressions);
  bindFigure(groups);
  groups.Root.scale.setScalar(.0002);
  groups.Root.position.y=.0036;
  groups.Root.userData.sculptRuntime={profile:'animated-character',units:'metres',forward:'+Z',pass};
  groups.Root.updateMatrixWorld(true);
  groups.Root.animations=bodyClips(groups,spec);
  return groups.Root;
}