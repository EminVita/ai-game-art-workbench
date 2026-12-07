import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// All construction points are in metres in the common drafting frame.
// Batched geometry is moved back into the named part's local frame below.
export function createModel() {
  const root = new T.Group();
  root.name = 'BellkeeperTreehouse';
  const V = (x,y,z) => new T.Vector3(x,y,z);
  const v = a => Array.isArray(a) ? V(...a) : a;
  const parts = new Map();
  function part(name, pivot=[0,0,0]) {
    const group = new T.Group();
    group.name = name;
    group.position.set(...pivot);
    root.add(group);
    parts.set(group,new Map());
    return group;
  }
  let seed = 18457;
  function random(){ seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; }
  function mat(name,color,roughness=0.85,metalness=0,extra={}) {
    return new T.MeshStandardMaterial({name,color,roughness,metalness,vertexColors:true,...extra});
  }
  const bark=mat('Furrowed_oak',0x524438), split=mat('Exposed_heartwood',0x9a7953);
  const wood=mat('Smoke_darkened_oak',0x644b3a), timber=mat('Weathered_endgrain',0x887158);
  const iron=mat('Forged_iron',0x514743,.67,.65), bronze=mat('Patinated_bronze',0x977c4d,.49,.73);
  const slate=mat('Blue_grey_slate',0x52606a), pane=mat('Amber_glass',0xffae4d,.32,.05,{emissive:0xf08b30,emissiveIntensity:.68});
  const leaves=mat('Last_ochre_leaves',0x947041,.95,0,{side:T.DoubleSide});
  const up=V(0,1,0);
  function emit(g,m,geo,level=.92) {
    if(geo.index) geo=geo.toNonIndexed();
    geo.deleteAttribute('uv');
    if(!geo.attributes.normal) geo.computeVertexNormals();
    if(!geo.attributes.color) {
      const colors=[];
      for(let i=0;i<geo.attributes.position.count;i++) colors.push(level,level,level);
      geo.setAttribute('color', new T.Float32BufferAttribute(colors,3));
    }
    geo.translate(-g.position.x,-g.position.y,-g.position.z);
    const batches=parts.get(g);
    if(!batches.has(m)) batches.set(m,[]);
    batches.get(m).push(geo);
  }
  function box(g,m,at,size,angle=0,axis='y') {
    const geo=new T.BoxGeometry(...size);
    geo['rotate'+axis.toUpperCase()](angle);
    geo.translate(...at);emit(g,m,geo,.72+random()*.37);
  }
  function beam(g,m,a,b,w,d=w){
    a=v(a); b=v(b);
    const delta=b.clone().sub(a), mid=a.clone().lerp(b,.5);
    const geo=new T.BoxGeometry(w,delta.length(),d);
    geo.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,delta.normalize()));
    geo.translate(mid.x,mid.y,mid.z);emit(g,m,geo,.8+random()*.22);
  }
  function round(g,m,at,top,bottom,h,n=16) {
    const geo=new T.CylinderGeometry(top,bottom,h,n);
    geo.translate(...at);emit(g,m,geo);
  }
  // Parallel-transported cross sections with continuous bark flutes and local colour.
  function limb(g,m,points,radii,sides=24,coarse=.12){
    const curve=new T.CatmullRomCurve3(points.map(v)), steps=(points.length-1)*4;
    const ring=[],positions=[],colors=[],phase=random()*6.28;
    let normal=V(1,0,0);
    for(let i=0;i<=steps;i++){
      const t=i/steps, c=curve.getPoint(t), tangent=curve.getTangent(t);
      normal.addScaledVector(tangent,-normal.dot(tangent)).normalize();
      const across=new T.Vector3().crossVectors(tangent,normal);
      const k=Math.min(radii.length-2,Math.floor(t*(radii.length-1)));
      const radius=T.MathUtils.lerp(radii[k],radii[k+1],t*(radii.length-1)-k);
      const row=[];
      for(let j=0;j<sides;j++){
        const a=2*Math.PI*j/sides, twist=a+.58*t+phase;
        const rib=Math.sin(7*twist+1.8*t)+.55*Math.sin(13*twist-.7*t)+.45*Math.cos(3*a+phase);
        const r=radius*(1+coarse*rib);
        row.push({p:c.clone().addScaledVector(normal,r*Math.cos(a)).addScaledVector(across,r*Math.sin(a)),l:.78+.18*rib+.045*Math.sin(i*.4+j)});
      }
      ring.push(row);
    }
    function tri(a,b,c){for(const entry of [a,b,c]){positions.push(...entry.p.toArray());colors.push(entry.l,entry.l,entry.l);}}
    for(let i=0;i<steps;i++)for(let j=0;j<sides;j++){
      const next=(j+1)%sides,a=ring[i][j],b=ring[i][next],c=ring[i+1][next],d=ring[i+1][j];
      tri(a,b,d);tri(b,c,d);
    }
    for(let j=0;j<sides;j++){
      const next=(j+1)%sides;
      tri({p:v(points[0]),l:.8},ring[0][next],ring[0][j]);
      tri({p:v(points.at(-1)),l:.9},ring[steps][j],ring[steps][next]);
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));emit(g,m,geo);
  }
  const roots=part('Roots'), trunk=part('Trunk'), dead=part('LightningScar',[-.85,3.1,0]), live=part('LivingBough',[.35,3.1,-.35]);
  limb(trunk,bark,[[0,-.05,0],[.03,.56,.02],[-.16,1.55,.07],[-.22,2.7,0],[-.28,3.65,-.25],[-.35,4.15,-.45]],[1.4,1.07,.90,.82,.84,.55],64);
  for(let i=0;i<12;i++){
    const a=i*.524+random()*.18,r=2+random()*1.2;
    const p=(dist,y,off)=>[dist*Math.cos(a+off),y,dist*Math.sin(a+off)];
    limb(roots,bark,[p(.47,.64,0),p(1.10,.32,0),p(r*.81,.12,.15),p(r,.025,.19)],[.44,.37,.17,.015],20,.14);
  }
  const torn=[[-.42,2.65,.02],[-1.12,3.85,.08],[-1.72,4.86,.23],[-2.22,5.86,.05],[-2.10,6.72,-.12],[-1.9,7.55,-.1],[-2.11,8.26,.03],[-1.89,8.95,-.04]];
  limb(dead,bark,torn,[.78,.64,.54,.43,.36,.27,.15,.014],48);
  limb(dead,split,[[-2.22,5.74,.38],[-2.14,6.42,.25],[-1.86,7.31,.18],[-2.02,8.06,.18],[-1.92,8.68,.03]],[.07,.12,.11,.06,.005],13);
  limb(dead,bark,[[-2.08,6.54,-.11],[-2.52,7.27,-.21],[-2.73,7.94,-.13],[-2.59,8.28,-.22]],[.25,.17,.085,.009],20);
  for(const [coords,rs] of [
    [[[-2.15,5.83,.02],[-2.77,6.03,.12],[-3.16,6.32,.2]],[.18,.10,.015]],
    [[[-2.5,7.24,-.21],[-2.95,7.52,-.04],[-3.12,7.85,.04]],[.12,.07,.009]],
    [[[-1.95,7.62,-.06],[-1.60,8.04,-.26],[-1.58,8.39,-.29]],[.14,.07,.01]]])limb(dead,bark,coords,rs,17);
  limb(live,bark,[[.12,2.85,-.33],[.85,3.88,-.4],[1.57,4.55,-.57],[2.48,5,-.61],[3.05,5.68,-.62],[3,6.31,-.55],[3.52,6.86,-.56]],[.62,.55,.43,.33,.23,.16,.035],36);
  const ends=[[3.92,7.02,-.71],[2.6,7.58,-.98],[3.9,6.07,.21],[2.02,7.03,-1.51]];
  const origins=[[3,6.25,-.55],[3,6.08,-.58],[2.57,5.06,-.55],[2.92,5.75,-.72]];
  ends.forEach((end,i)=>{
    const a=v(origins[i]),b=v(end),mid=a.clone().lerp(b,.57);mid.y-=.12;
    limb(live,bark,[a,mid,b],[.15,.095,.016],18);
    for(let j=0;j<6;j++){
      const from=mid.clone().lerp(b,j/7),tip=from.clone().add(V((j%2?1:-1)*(.2+random()*.39),.22+random()*.44,(random()-.5)*.8));
      limb(live,bark,[from,tip],[.042,.004],8);
      for(let h=0;h<8;h++){
        const xyz=tip.clone().add(V((random()-.5)*.36,(random()-.5)*.22,(random()-.5)*.32));
        const geo=new T.OctahedronGeometry(.09+random()*.055);geo.scale(.85,.14,1.3);geo.rotateZ(random()-.5);geo.rotateY(random()*6);geo.translate(...xyz.toArray());emit(live,leaves,geo,.7+random()*.4);
      }
    }
  });
  const deckY=3.6;
  const deck=part('Deck',[0,deckY,0]), braces=part('KneeBraces',[0,1.75,0]);
  const bands=part('TrunkCollars'), rails=part('Balustrade',[0,deckY,0]);
  for(const [y,r,x] of [[1.6,.99,-.16],[2.62,.94,-.21]]){
    round(bands,iron,[x,y,.035],r+.14,r+.155,.15,48);
    for(let j=0;j<12;j++){const a=j*Math.PI/6;round(bands,bronze,[x+(r+.15)*Math.sin(a),y,.035+(r+.15)*Math.cos(a)],.045,.044,.065,8);}
  }
  const left=-2.14,right=1.59,back=-1.42,front=2.68;
  for(let i=0;i<17;i++){
    const z=back+(i+.5)*(front-back)/17;
    box(deck,timber,[(left+right)/2,deckY-.073,z],[right-left,.146,(front-back)/17-.009]);
  }
  for(const x of [left+.09,-.55,.56,right-.09])beam(deck,wood,[x,3.37,back],[x,3.37,front],.19,.24);
  for(const z of [back+.08,.36,front-.07])beam(deck,wood,[left,3.41,z],[right,3.41,z],.21,.20);
  for(const [x,z] of [[left+.1,front-.1],[right-.1,front-.1],[right-.12,back+.08],[left+.1,back+.1],[-.36,front-.1]]){
    const dir=V(x,0,z).normalize(),foot=[-.18+dir.x*.76,1.64,.04+dir.z*.76];
    beam(braces,wood,foot,[x,3.34,z],.23,.23);
    beam(braces,timber,[foot[0]*1.09,2.64,foot[2]*1.1],[x*.88,3.36,z*.90],.14);
  }
  function railSection(g,a,b,interval=1){
    const length=v(a).distanceTo(v(b)),n=Math.ceil(length/interval);
    for(let i=0;i<=n;i++){const p=v(a).clone().lerp(v(b),i/n);beam(g,wood,p,p.clone().add(V(0,.83,0)),.10);}
    for(const h of [.34,.77])beam(g,timber,v(a).clone().add(V(0,h,0)),v(b).clone().add(V(0,h,0)),.074,.087);
  }
  railSection(rails,[left,deckY,front],[right,deckY,front]);
  railSection(rails,[right,deckY,front],[right,deckY,back]);
  railSection(rails,[right,deckY,back],[left,deckY,back]);
  railSection(rails,[left,deckY,1.45],[left,deckY,back]);
  railSection(rails,[left,deckY,front],[left,deckY,2.56]);
  const stairs=part('WindingStair',[-.62,0,4.13]), handrail=part('StairHandrail',[-.62,0,4.13]);
  const path=new T.CatmullRomCurve3([[-.62,0,4.13],[-1.96,0,3.99],[-2.98,0,3.45],[-3.24,0,2.78],[-2.92,0,2.22],[-2.52,0,2.015],[left,0,2.0]].map(v));
  const count=19, bases=[],outer=[],inner=[];
  for(let i=0;i<count;i++){
    const t=i/(count-1), p=path.getPointAt(t),dir=path.getTangentAt(t),cross=V(-dir.z,0,dir.x);
    p.y=deckY*(i+1)/count;
    // Last tread ends flush with the side deck, with no railing across the landing.
    const depth=path.getLength()/(count-1)+.045;
    if(i===count-1)p.addScaledVector(dir,-depth/2);
    const yaw=Math.atan2(dir.x,dir.z);
    box(stairs,timber,[p.x,p.y-.055,p.z],[.90,.11,depth],yaw);
    const edge=p.clone().addScaledVector(cross,-.44), inside=p.clone().addScaledVector(cross,.39);
    outer.push(edge);inner.push(inside);bases.push(p);
    if(i%2===0){beam(handrail,wood,edge,edge.clone().add(V(0,.81,0)),.084);}
    if(i){
      for(const arr of [outer,inner])beam(stairs,wood,arr[i-1].clone().add(V(0,-.29,0)),arr[i].clone().add(V(0,-.29,0)),.115,.16);
      for(const h of [.39,.79])beam(handrail,timber,outer[i-1].clone().add(V(0,h,0)),edge.clone().add(V(0,h,0)),.065);
    }
    if(i%4===2 && i>4)beam(stairs,wood,[-.24+.76*Math.sign(p.x),Math.max(.36,p.y-.9),p.z*.18],inside.clone().add(V(0,-.30,0)),.115);
  }

  const walls=part('CabinShell',[0,deckY,0]), roof=part('SlateRoof',[0,5.66,0]);
  const porch=part('PorchRoof',[0,5.6,1.13]), dormer=part('SideGable',[-1.02,5.65,0]);
  const bellFrame=part('Belfry',[0,5.67,1.08]), bell=part('BronzeBell',[0,6.99,1.32]);
  const door=part('HingedDoor',[-.45,deckY,1.14]), window=part('Lancet',[-1.09,4.58,.61]);
  const eave=5.66;
  // Continuous inner linings back the board joints; the doorway remains usable.
  box(walls,wood,[0,3.59,-.02],[2.08,.12,2.25]);
  for(const x of [-.992,.992])box(walls,wood,[x,4.64,-.025],[.075,2.1,2.25]);
  box(walls,wood,[0,4.64,-1.107],[2.06,2.1,.072]);
  for(const x of [-.738,.738])box(walls,wood,[x,4.63,1.05],[.608,2.1,.075]);
  box(walls,wood,[0,5.60,1.05],[1,.16,.075]);
  box(door,wood,[0,4.567,1.105],[.907,1.945,.045]);
  function closedGable(group,profile,depth,yaw,origin){
    const shape=new T.Shape(profile.map(([x,y])=>new T.Vector2(x,y)));
    shape.closePath();
    const solid=new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false});
    solid.rotateY(yaw);solid.translate(...origin);emit(group,wood,solid,.78);
  }
  // The attic follows the actual roof pitch all the way to both eaves.
  closedGable(walls,[[-1.035,0],[1.035,0],[1.035,.455],[0,2.102],[-1.035,.455]],2.20,0,[0,5.624,-1.15]);
  // Plank facing behind the bell. The bell hangs forward of this gable.
  for(let j=-5;j<=5;j++){
    const x=j*.175, height=2.07-(Math.abs(x)+.0875)*2.07/1.30;
    box(walls,wood,[x,eave+height/2,1.061],[.169,height,.036]);
  }
  closedGable(porch,[[-.67,0],[.67,0],[0,.575]],.68,0,[0,5.563,1.065]);
  closedGable(dormer,[[-.555,0],[.555,0],[.555,1.65],[0,2.50],[-.555,1.65]],1.23,Math.PI/2,[-1.386,3.99,.61]);
  // Vertical weatherboards, split front facade to leave an actual door opening.
  function panels(x1,x2,y1,y2,z){
    const n=Math.ceil((x2-x1)/.18);
    for(let i=0;i<n;i++)box(walls,wood,[x1+(i+.5)*(x2-x1)/n,(y1+y2)/2,z],[(x2-x1)/n-.005,y2-y1,.12]);
  }
  panels(-1.04,1.04,deckY,eave,-1.13);panels(-1.04,-.46,deckY,eave,1.07);panels(.46,1.04,deckY,eave,1.07);
  panels(-.46,.46,5.55,eave,1.07);
  for(const x of [-1.02,1.02]){
    for(let i=0;i<13;i++)box(walls,wood,[x,(eave+deckY)/2,-1.12+(i+.5)*2.2/13],[.105,eave-deckY,2.2/13-.006]);
    for(const z of [-1.13,-.53,.60,1.09])beam(walls,timber,[x,deckY,z],[x,eave,z],.13);
    for(const y of [3.75,4.28,5.59])beam(walls,timber,[x,y,-1.16],[x,y,1.11],.11);
  }
  for(const z of [-1.15,1.11]){
    beam(walls,timber,[-1.05,eave,z],[1.05,eave,z],.13);
    if(z<0)for(let j=-6;j<=6;j++){
      const x=j*.16,h=(1-Math.abs(x)/1.12)*1.91;
      box(walls,wood,[x,eave+h/2,z],[.157,h,.1]);
    }
  }
  for(let j=0;j<5;j++)box(door,wood,[-.45+(j+.5)*.18,4.57,1.14],[.175,1.94,.10]);
  for(const h of [3.96,5.07]){
    box(door,iron,[-.17,h,1.204],[.54,.054,.033]);
    round(door,iron,[-.45,h,1.19],.039,.039,.14,12);
  }
  const handle=new T.TorusGeometry(.072,.015,8,18);handle.translate(.28,4.48,1.226);emit(door,iron,handle);
  for(const x of [-.51,.51])beam(walls,timber,[x,3.59,1.13],[x,5.62,1.13],.12,.15);
  // A roof uses overlapping plates of variable-width slate over two watertight planes.
  function pitched(g,cx,cy,cz,half,rise,depth,turn=0,rows=7){
    const tr=(x,y,z)=>[cx+x*Math.cos(turn)+z*Math.sin(turn),cy+y,cz-x*Math.sin(turn)+z*Math.cos(turn)];
    for(const s of [-1,1]){
      const len=Math.hypot(half,rise),theta=s*Math.atan2(half,rise);
      function plate(frac,z,w,l,h,offset,m) {
        const geo=new T.BoxGeometry(h,l,w);
        geo.rotateZ(theta);geo.rotateY(turn);
        const at=tr(s*(half*(1-frac)+offset*rise/len),rise*frac+offset*half/len,z);
        geo.translate(...at);emit(g,m,geo,.70+random()*.38);
      }
      plate(.5,0,depth,len,.085,0,wood);
      for(let row=0;row<rows;row++){
        const n=Math.ceil(depth/.35), width=depth/n;
        for(let j=(row%2?-.5:0);j<n;j++){
          const lo=Math.max(0,j)*width,hi=Math.min(n,j+1)*width;
          plate((row+.47)/rows,(lo+hi-depth)/2,(hi-lo)-.007,len/rows*1.13,.046,.064+row*.004+random()*.012,slate);
        }
      }
      for(const z of [-depth/2,depth/2])beam(g,timber,tr(s*half,0,z),tr(0,rise,z),.11,.12);
    }
    beam(g,iron,tr(0,rise+.075,-depth/2),tr(0,rise+.075,depth/2),.12,.12);
  }
  pitched(roof,0,eave,0,1.30,2.07,2.91);
  pitched(porch,0,5.56,1.34,.71,.61,.85,0,3);
  pitched(dormer,-1.11,5.52,.61,.64,.98,.91,Math.PI/2,4);
  for(const x of [-.57,.57]){
    beam(porch,wood,[x,4.99,1.16],[x,5.57,1.66],.095);
    beam(porch,timber,[x,5.57,1.13],[x,5.57,1.71],.11);
  }
  for(const h of [3.96,5.07])for(const x of [-.38,-.22,-.03]){
    const rivet=new T.SphereGeometry(.024,8,6);rivet.scale(1,1,.48);rivet.translate(x,h,1.226);emit(door,iron,rivet);
  }
  // Raised weather streaks interrupt the broad boards without needing a texture file.
  for(const z of [-1.216,1.136])for(let i=0;i<70;i++){
    const x=-.99+random()*1.98,y=3.86+random()*1.36;
    if(z>0 && Math.abs(x)<.52)continue;
    beam(walls,wood,[x,y,z],[x+.014,y+.09+random()*.30,z],.009,.008);
  }
  // Pointed side-light and lead came on the outward face of the side gable.
  function pointed(g,m,x,z,base,w,h){
    const shape=new T.Shape();shape.moveTo(-w/2,0);shape.lineTo(w/2,0);shape.lineTo(w/2,h*.67);
    shape.quadraticCurveTo(w*.46,h*.82,0,h);shape.quadraticCurveTo(-w*.46,h*.82,-w/2,h*.67);shape.closePath();
    const geo=new T.ExtrudeGeometry(shape,{depth:.05,bevelEnabled:false});geo.rotateY(-Math.PI/2);geo.translate(x,base,z);emit(g,m,geo);
  }
  pointed(dormer,wood,-1.37,.61,4.1,1.01,2.17);pointed(window,timber,-1.43,.61,4.32,.78,1.69);pointed(window,pane,-1.49,.61,4.42,.53,1.36);
  beam(window,iron,[-1.55,4.43,.61],[-1.55,5.74,.61],.032);
  for(const h of [4.51,4.86,5.20])for(const s of [-1,1]){
    beam(window,iron,[-1.55,h,.61+s*.235],[-1.55,h+.22,.61],.026);
    beam(window,iron,[-1.55,h+.22,.61],[-1.55,h+.36,.61+s*.22],.025);
  }
  for(const x of [-.64,.64]){
    beam(bellFrame,wood,[x,5.66,1.29],[x,6.72,1.29],.13);
    beam(bellFrame,timber,[x,6.58,1.29],[0,7.60,1.29],.11);
  }
  beam(bellFrame,timber,[-.62,7.02,1.32],[.62,7.02,1.32],.13);
  const profile=[[.035,-.02],[.09,-.09],[.145,-.14],[.16,-.28],[.19,-.43],[.255,-.54],[.28,-.56],[.278,-.60],[.243,-.60],[.183,-.48],[.12,-.28],[.09,-.17],[.025,-.14]];
  const casting=new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)).reverse(),40);
  casting.translate(0,6.99,1.32);emit(bell,bronze,casting);
  round(bell,iron,[0,6.64,1.32],.024,.024,.62,12);
  const clapper=new T.SphereGeometry(.065,12,8);clapper.translate(0,6.33,1.32);emit(bell,bronze,clapper);
  // Pin the stair stringers to a low sill at their first ground contact.
  box(stairs,wood,[bases[0].x,.048,bases[0].z],[.96,.096,.26],Math.atan2(path.getTangentAt(0).x,path.getTangentAt(0).z));
  // Turn the complete projecting window bay toward the reference camera.
  const bayAnchor=V(-1.43,0,.61), bayFace=V(-1.36,0,1.02);
  for(const node of [dormer,window]){
    node.position.sub(bayAnchor).applyAxisAngle(up,.81).add(bayFace);
    node.rotation.y=.81;
  }
  // Keep the attachment at the fork and sweep the upper limb outside the facade.
  dead.rotation.z=.135;
  dead.rotation.x=-.14;
  for(const [group,batches] of parts){
    for(const [material,geometries] of batches){
      const mesh=new T.Mesh(mergeGeometries(geometries),material);
      mesh.name=group.name+'_'+material.name;group.add(mesh);
      for(const geom of geometries)geom.dispose();
    }
  }
  porch.position.y+=.20;
  return root;
}

