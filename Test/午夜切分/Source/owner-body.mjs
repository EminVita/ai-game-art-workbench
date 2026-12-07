import * as T from 'three';

// One indexed garment-and-skin surface. Branches reuse the torso's actual edge
// loops at the shoulders and crotch. Material boundaries never split the skin.
export function tailoredBody({root,head,arms,bones}){
 const pts=[],skin=[],faces=[],N=16,PI=Math.PI;
 const C={shoe:0x392e30,trouser:0x393942,apron:0x385452,hem:0x2e4547,shirt:0xe8d3b5,cuff:0xcfb699,skin:0xd7a17c,hair:0x45383b};
 function point(x,y,z,a=root,b=a,t=0){
   pts.push(new T.Vector3(x,y,z));skin.push([bones.indexOf(a),bones.indexOf(b),t]);return pts.length-1;
 }
 function ring(y,rx,rz,cz=0,a=root,b=a,t=0,cx=0,n=N){
   return Array.from({length:n},(_,i)=>{const ang=i*2*PI/n;return point(cx+rx*Math.sin(ang),y,cz+rz*Math.cos(ang),a,b,t)});
 }
 function tri(a,b,c,col){faces.push({v:[a,b,c],col})}
 function sew(a,b,col,skip=()=>false){for(let i=0;i<a.length;i++){if(skip(i))continue;const j=(i+1)%a.length;tri(a[i],a[j],b[j],col);tri(a[i],b[j],b[i],col)}}
 function cap(loop,col){const p=loop.reduce((s,i)=>s.add(pts[i]),new T.Vector3()).multiplyScalar(1/loop.length),[a,b,t]=skin[loop[0]],id=point(p.x,p.y,p.z,bones[a],bones[b],t);for(let i=0;i<loop.length;i++)tri(loop[i],loop[(i+1)%loop.length],id,col)}
 function align(from,to){let best=Infinity,loop;for(const direction of [-1,1])for(let k=0;k<to.length;k++){const arr=to.map((_,i)=>to[(k+direction*i+2*to.length)%to.length]);const d=arr.reduce((s,id,i)=>s+pts[id].distanceToSquared(pts[from[i]]),0);if(d<best){best=d;loop=arr}}return loop}
 const waist=ring(.79,.202,.128),belt=ring(.96,.195,.138),mid=ring(1.11,.183,.132);
 const low=ring(1.236,.215,.138),high=ring(1.405,.205,.109),collar=ring(1.456,.085,.069);
 sew(waist,belt,C.apron);sew(belt,mid,C.apron);sew(mid,low,C.shirt);
 sew(low,high,C.shirt,i=>(i>=2&&i<6)||(i>=10&&i<14));sew(high,collar,C.shirt);
 // The two leg openings share a curved inseam from the front to the back.
 const bridge=[0,1,2].map(i=>point(0,.748-Math.sin(PI*(i+1)/4)*.036,.128*(.5-i*.5)));
 for(const side of [-1,1]){
   let seam=side===1?[...waist.slice(0,9),...bridge.slice().reverse()]:[waist[8],...waist.slice(9),waist[0],...bridge];
   for(const [y,x,rx,rz,z,c] of [[.72,.104,.097,.105,.003,C.trouser],[.51,.111,.087,.088,-.01,C.trouser],[.47,.112,.082,.087,-.009,C.trouser],[.17,.113,.069,.071,0,C.trouser],[.13,.113,.078,.082,.007,C.trouser],[.112,.113,.075,.095,.03,C.shoe],[.081,.113,.086,.149,.052,C.shoe],[.039,.113,.089,.154,.052,C.shoe],[.019,.113,.090,.153,.052,0x28262b]]){
     const next=align(seam,ring(y,rx,rz,z,root,root,0,x*side,seam.length));sew(seam,next,c);seam=next;
   }cap(seam,C.shoe);
 }
 for(const arm of arms){
   const {s,upper,lower,hand,sh}=arm,k=s>0?2:10;
   let seam=[...low.slice(k,k+5),...high.slice(k,k+5).reverse()];
   for(const [y,x,rx,rz,a,b,t,c] of [
    [1.339,.239,.077,.079,root,upper,.77,C.shirt],[1.297,.237,.074,.073,upper,upper,0,C.shirt],
    [1.136,.226,.067,.065,upper,lower,.08,C.shirt],[1.064,.223,.063,.061,upper,lower,.4,C.shirt],
    [1.025,.222,.064,.062,upper,lower,.72,C.shirt],[.998,.222,.065,.064,lower,lower,0,C.cuff],
    [.977,.222,.065,.064,lower,lower,0,C.cuff],[.974,.222,.052,.053,lower,lower,0,C.skin],
    [.90,.222,.048,.047,lower,lower,0,C.skin],[.818,.222,.035,.033,lower,hand,.10,C.skin],
    [.781,.222,.033,.032,lower,hand,.53,C.skin],[.759,.222,.042,.046,lower,hand,.86,C.skin],
    [.735,.222,.046,.051,hand,hand,0,C.skin],[.714,.222,.037,.040,hand,hand,0,C.skin]]){
      const next=align(seam,ring(y,rx,rz,0,a,b,t,s*x,seam.length));sew(seam,next,c);seam=next;
   }cap(seam,C.skin);
 }
 let neck=collar;
 for(const [y,rx,rz,z,t,col] of [[1.471,.066,.064,0,.24,C.skin],[1.50,.066,.063,0,.60,C.skin],[1.523,.079,.083,.012,.92,C.skin],[1.542,.100,.103,.016,1,C.skin],[1.578,.118,.121,.009,1,C.skin],[1.632,.134,.124,.003,1,C.skin],[1.684,.138,.125,.001,1,C.skin],[1.728,.131,.117,-.004,1,C.skin],[1.766,.11,.103,-.007,1,C.hair],[1.789,.072,.074,-.009,1,C.hair]]){
   const next=ring(y,rx,rz,z,root,head,t);sew(neck,next,col);neck=next;
 }cap(neck,C.hair);
 // Orient the closed shell and certify manifold edges before supplying flat facets.
 const edges=new Map(),adj=faces.map(()=>[]);
 for(const [i,f] of faces.entries())for(let j=0;j<3;j++){const a=f.v[j],b=f.v[(j+1)%3],key=Math.min(a,b)+':'+Math.max(a,b);if(!edges.has(key))edges.set(key,[]);edges.get(key).push([i,a<b?1:-1])}
 for(const pair of edges.values()){if(pair.length!==2)throw Error('Open or non-manifold body edge');const [[i,x],[j,y]]=pair;adj[i].push([j,-x*y]);adj[j].push([i,-x*y])}
 const signs=[1],queue=[0];for(let k=0;k<queue.length;k++){const i=queue[k];for(const [j,s] of adj[i]){if(signs[j]===undefined){signs[j]=signs[i]*s;queue.push(j)}else if(signs[j]!==signs[i]*s)throw Error('Inconsistent topology')}}
 if(queue.length!==faces.length)throw Error('Detached surface');
 const volume=faces.reduce((sum,f,i)=>sum+signs[i]*pts[f.v[0]].dot(pts[f.v[1]].clone().cross(pts[f.v[2]])),0);
 const position=[],color=[],normal=[],joint=[],weight=[];
 for(const [i,f] of faces.entries()){
   const [a,b,c]=f.v,order=signs[i]*volume>0?[a,b,c]:[a,c,b];
   const n=pts[order[1]].clone().sub(pts[a]).cross(pts[order[2]].clone().sub(pts[a])).normalize(),centroid=pts[a].clone().add(pts[b]).add(pts[c]).multiplyScalar(1/3);
   const bib=f.col===C.shirt && centroid.y<1.36 && centroid.y>1.10 && centroid.z>.075 && Math.abs(centroid.x)<.152;
   const col=new T.Color(bib?C.apron:f.col);
   for(const id of order){const [j,k,t]=skin[id];position.push(...pts[id].toArray());normal.push(...n.toArray());color.push(...col.toArray());joint.push(j,k,0,0);weight.push(1-t,t,0,0)}
 }
 console.log('Verified continuous body:',pts.length,'vertices,',faces.length,'triangles');
 return {position,color,normal,joint,weight};
}

