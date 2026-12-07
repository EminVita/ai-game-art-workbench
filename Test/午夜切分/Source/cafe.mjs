import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {FontLoader} from 'three/addons/loaders/FontLoader.js';
import {TextGeometry} from 'three/addons/geometries/TextGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
const font=new FontLoader().parse(JSON.parse(fs.readFileSync(new URL(import.meta.resolve('three/examples/fonts/helvetiker_bold.typeface.json')))));
globalThis.FileReader=class{async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.()}};
const ink='#29222a',black='#171822',red='#aa3034',scarlet='#da473c',cream='#f3d8ab',oak='#a86543',walnut='#613b36',brass='#d6a65e',teal='#496e70',glass='#68969b',ivory='#fff0ce',metal='#a3a4a0';
const mats=new Map(),catalog=new Map(),instances=[],tau=Math.PI*2;
let group;
function material(color){if(!mats.has(color))mats.set(color,new T.MeshStandardMaterial({color,roughness:.72,metalness:color===brass||color===metal?.31:0,flatShading:true,...(color===ivory?{emissive:'#ffa968',emissiveIntensity:.19}:{})}));return mats.get(color)}
function shape(g,c,x=0,y=0,z=0,rx=0,ry=0,rz=0){const m=new T.Mesh(g,material(c));m.position.set(x,y,z);m.rotation.set(rx,ry,rz);group.add(m);return m}
function box(w,h,d,c,x,y,z,r=0){return shape(r?new RoundedBoxGeometry(w,h,d,2,r):new T.BoxGeometry(w,h,d),c,x,y,z)}
function cyl(top,bot,h,c,x,y,z,n=24){return shape(new T.CylinderGeometry(top,bot,h,n),c,x,y,z)}
function rod(a,b,r,c){const u=new T.Vector3(...a),v=new T.Vector3(...b),d=v.clone().sub(u),mid=u.clone().lerp(v,.5),m=cyl(r,r,d.length(),c,...mid.toArray(),12);m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),d.normalize());return m}
function arc(points,r,c){const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));return shape(new T.TubeGeometry(curve,22,r,8,false),c)}
function profile(points,c,x=0,y=0,z=0,n=32){return shape(new T.LatheGeometry(points.map(p=>new T.Vector2(...p)),n),c,x,y,z)}
function label(s,size,c,x,y,z){return shape(new TextGeometry(s,{font,size,depth:.003,curveSegments:3,bevelEnabled:false}),c,x,y,z)}
function disc(r,c,x,y,z){const m=cyl(r,r,.018,c,x,y,z,40);m.rotation.x=Math.PI/2;return m}
function asset(name,build){group=new T.Group();build();const by=new Map();for(const m of group.children){m.updateMatrix();const g=(m.geometry.index?m.geometry.toNonIndexed():m.geometry.clone()).applyMatrix4(m.matrix);for(const k of Object.keys(g.attributes))if(k!=='position'&&k!=='normal')g.deleteAttribute(k);if(!by.has(m.material))by.set(m.material,[]);by.get(m.material).push(g)}const result=new T.Group();result.name=name;for(const [m,gs] of by)result.add(new T.Mesh(mergeGeometries(gs),m));catalog.set(name,result)}
function at(name,x,y,z,angle=0,scale=1){instances.push({name,x,y,z,angle,scale})}
asset('拼木地台',()=>{box(9,.20,6.6,ink,0,-.14,0,.055);const tones=['#9c6e51','#ab795a','#bb8764','#93684e','#b38261'];for(let row=0;row<22;row++){let x=-4.45;for(let k=0;x<4.449;k++){let w=Math.min(k===0?1+row%3*.49:2.05,4.45-x);box(w-.013,.045,.284,tones[(row*7+k*3)%5],x+w/2,-.022,-3.12+row*.297);x+=w}}});
asset('后墙护壁',()=>{box(9,3.6,.16,'#784242',0,1.8,0);box(9,1.18,.07,walnut,0,.59,.10);for(let i=0;i<26;i++)box(.036,1.16,.035,oak,-4.32+i*.345,.59,.15);for(const y of [.10,1.18,3.55])box(9,.10,.13,ink,0,y,.13);box(9,.025,.14,brass,0,1.25,.13)});
asset('临街窗墙',()=>{box(.16,.99,6.5,walnut,0,.50,0);box(.16,.32,6.5,walnut,0,3.42,0);for(let i=0;i<4;i++){const z=-2.4+i*1.6;box(.07,2.33,1.55,glass,0,2.15,z);for(let k=0;k<5;k++){const h=.32+((k*7+i*3)%9)*.09;box(.032,h,.29,'#456670',.054,1+h/2,z-.60+k*.30);for(let q=0;q<2;q++)box(.012,.065,.05,cream,.075,1+h*.65,z-.65+k*.30+q*.11)}box(.13,2.4,.085,ink,.084,2.15,z-.79);box(.10,2.36,.04,walnut,.085,2.15,z)}for(const y of [1,2.77,3.30])box(.19,.08,6.55,ink,.04,y,0);box(.29,.065,6.55,oak,.08,1.02,0)});
asset('吧台',()=>{box(4.65,.94,.83,walnut,0,.49,0,.045);for(let i=0;i<27;i++)box(.12,.75,.035,i%3?oak:'#99583e',-2.22+i*.17,.5,.43);box(4.82,.12,1.02,ink,0,1.01,0,.035);box(4.8,.045,1.01,oak,0,1.089,0,.016);rod([-2.25,.22,.56],[2.25,.22,.56],.031,brass);for(const x of [-2,0,2])rod([x,.22,.39],[x,.22,.56],.031,brass)});
asset('后吧操作柜',()=>{box(3.6,.87,.57,walnut,0,.44,0,.025);box(3.7,.065,.63,cream,0,.91,0);for(let i=0;i<5;i++){box(.65,.69,.04,oak,-1.4+i*.7,.46,.30);box(.16,.027,.04,brass,-1.4+i*.7,.65,.34)}});
asset('红皮高脚凳',()=>{cyl(.26,.32,.055,ink,0,.035,0);cyl(.048,.08,.67,metal,0,.38,0);shape(new T.TorusGeometry(.196,.017,8,28),brass,0,.27,0,Math.PI/2);cyl(.294,.26,.07,ink,0,.73,0);cyl(.275,.29,.10,red,0,.808,0,32);cyl(.265,.272,.018,scarlet,0,.865,0)});
asset('双人圆桌',()=>{cyl(.30,.33,.07,ink,0,.04,0);cyl(.052,.072,.67,brass,0,.40,0);cyl(.63,.60,.08,walnut,0,.77,0,44);cyl(.626,.626,.025,oak,0,.822,0,44)});
asset('弯木餐椅',()=>{for(const x of [-.19,.19])for(const z of [-.17,.17])rod([x*1.22,.02,z*1.2],[x,.44,z],.033,walnut);box(.49,.07,.47,walnut,0,.43,0,.032);box(.45,.065,.42,red,0,.487,.012,.03);for(const x of [-.19,.19])rod([x,.43,-.17],[x,.89,-.22],.032,walnut);box(.46,.155,.069,oak,0,.835,-.212,.032)});
asset('卡座沙发',()=>{box(1.72,.34,.62,walnut,0,.18,0,.04);box(1.76,.17,.65,red,0,.435,.025,.068);for(let i=0;i<7;i++)box(.244,.54,.15,i%2?red:'#b53c3b',-.75+i*.25,.70,-.27,.045);box(1.80,.035,.11,brass,0,.98,-.28,.014)});
asset('双头意式咖啡机',()=>{box(.91,.07,.47,ink,0,.045,0,.025);box(.88,.39,.245,red,0,.25,-.095,.045);box(.94,.185,.43,metal,0,.42,0,.04);box(.90,.045,.40,ink,0,.53,0,.012);for(const x of [-.22,.22]){cyl(.062,.058,.075,ink,x,.303,.135);rod([x,.27,.14],[x+.09,.26,.30],.025,black);disc(.053,cream,x,.423,.22);box(.008,.057,.007,ink,x,.43,.234).rotation.z=-.48}for(let i=0;i<11;i++)box(.046,.014,.19,metal,-.36+i*.072,.095,.115)});
asset('磨豆机',()=>{box(.27,.055,.35,black,0,.035,0,.018);box(.21,.30,.20,teal,0,.20,-.035,.028);cyl(.145,.079,.19,'#654637',0,.46,-.025);cyl(.15,.145,.027,ink,0,.57,-.025);box(.105,.046,.105,brass,0,.29,.098)});
asset('瓷杯',()=>{profile([[.001,.008],[.067,.008],[.090,.14],[.083,.149],[.076,.135],[.065,.05]],cream);cyl(.076,.076,.006,'#40271e',0,.124,0);arc([[.079,.12,0],[.14,.12,0],[.144,.077,0],[.074,.052,0]],.012,cream)});
asset('杯碟',()=>profile([[.001,0],[.116,0],[.139,.018],[.132,.027],[.084,.012],[.001,.012]],ivory));
asset('手冲壶',()=>{profile([[.002,0],[.131,.015],[.145,.105],[.094,.236],[.079,.25],[.003,.25]],teal);cyl(.031,.036,.028,walnut,0,.267,0);arc([[.096,.063,0],[.19,.093,0],[.22,.23,0],[.27,.25,0]],.022,teal);arc([[-.085,.219,0],[-.204,.221,0],[-.211,.11,0],[-.133,.067,0]],.023,walnut)});
asset('密封豆罐',()=>{cyl(.091,.089,.23,'#673d2f',0,.124,0);cyl(.096,.096,.033,brass,0,.253,0);box(.105,.078,.008,cream,0,.13,.088);box(.075,.010,.012,red,0,.139,.094)});
asset('墙面层板',()=>{box(2.07,.065,.35,oak,0,0,0,.015);for(const x of [-.78,.78])rod([x,-.23,-.13],[x,-.033,.12],.022,ink)});
asset('铜边吊灯',()=>{rod([0,.25,0],[0,1.00,0],.012,ink);cyl(.075,.075,.085,brass,0,.25,0);profile([[.001,.226],[.082,.224],[.147,.17],[.26,.087],[.31,.042],[.31,.024],[.29,.026],[.001,.12]],teal);cyl(.302,.302,.017,brass,0,.023,0);cyl(.28,.278,.014,ivory,0,.009,0)});
asset('唱片边柜',()=>{box(1.46,.59,.56,walnut,0,.43,0,.025);for(const x of [-.59,.59])for(const z of [-.18,.18])rod([x,.015,z],[x*.95,.18,z],.036,brass);});
const sleeves=['朱红唱片套','米白唱片套','青绿唱片套','墨黑唱片套'];sleeves.forEach((name,i)=>asset(name,()=>{box(.040,.32,.31,[red,cream,teal,ink][i],0,.16,0);box(.019,.055,.004,brass,0,.25,.157)}));
asset('黑胶唱片',()=>{cyl(.167,.167,.009,black,0,.005,0,48);cyl(.057,.057,.006,scarlet,0,.012,0)});
asset('黑胶唱机',()=>{box(.66,.095,.43,oak,0,.053,0,.021);cyl(.173,.173,.019,black,-.105,.111,0,48);rod([.235,.136,-.14],[.17,.145,.075],.013,metal);box(.062,.027,.04,ink,.158,.14,.081)});
asset('音箱',()=>{box(.35,.46,.27,walnut,0,.235,0,.02);box(.318,.427,.02,ink,0,.234,.139);disc(.107,black,0,.169,.158);disc(.048,brass,0,.169,.172);disc(.044,metal,0,.341,.158)});
asset('营业招牌',()=>{box(3.33,.95,.055,ink,0,0,0,.016);box(.075,.92,.024,scarlet,-1.6,0,.045);label('OFFBEAT',.313,cream,-1.43,-.048,.035);label('COFFEE   /   AFTER DARK',.075,brass,-1.39,-.29,.04);for(let i=0;i<3;i++)box(.07,.32,.02,scarlet,1.14+i*.117,.205,.04).rotation.z=-.32});
asset('演出海报',()=>{box(.89,1.18,.05,ink,0,0,0);box(.83,1.12,.018,cream,0,0,.033);box(.74,.81,.012,red,0,.086,.051);for(let i=0;i<5;i++)box(.048,.56-i*.055,.014,ink,-.26+i*.128,.085,.066).rotation.z=-.32;label('NIGHT SET',.085,ink,-.37,-.44,.052)});
asset('黑板菜单',()=>{box(1.37,1.02,.065,oak,0,0,0);box(1.29,.94,.019,ink,0,0,.046);label('BREW BAR',.117,cream,-.54,.25,.063);for(const [i,s] of ['ESPRESSO    03','FILTER          05','COLD BREW  06'].entries())label(s,.071,cream,-.54,.015-i*.153,.063)});
asset('墙钟',()=>{disc(.245,brass,0,0,0);disc(.218,cream,0,0,.017);for(let i=0;i<12;i++){const a=i*tau/12;box(.012,.034,.008,ink,Math.sin(a)*.176,Math.cos(a)*.176,.035).rotation.z=-a}rod([0,0,.04],[-.08,.06,.04],.011,ink);rod([0,0,.045],[.09,.10,.045],.008,ink)});
asset('盆栽',()=>{cyl(.177,.124,.27,teal,0,.14,0);cyl(.16,.16,.015,walnut,0,.28,0);for(let i=0;i<11;i++){const a=i*2.40,h=.54+(i%4)*.11,r=.18+(i%3)*.052,x=Math.cos(a)*r,z=Math.sin(a)*r;rod([0,.27,0],[x,h,z],.009,'#61794e');const leaf=shape(new T.SphereGeometry(1,10,6),i%2?'#47795e':'#709063',x*.83,h-.02,z*.83);leaf.scale.set(.064,.178,.032);leaf.rotation.set(Math.cos(a)*.78,a,Math.sin(a)*.85)}});
asset('菜单立牌',()=>{box(.19,.025,.11,walnut,0,.015,0);box(.16,.22,.018,cream,0,.13,0);box(.12,.04,.007,red,0,.20,.014);for(let i=0;i<3;i++)box(.094,.008,.007,ink,0,.15-i*.03,.014)});
asset('台面收银机',()=>{box(.43,.083,.33,ink,0,.046,0,.012);const m=box(.36,.23,.09,teal,0,.19,-.032,.018);m.rotation.x=-.21;box(.24,.065,.009,'#bdd1b5',0,.233,.016);for(let i=0;i<6;i++)box(.036,.021,.04,cream,-.138+i*.054,.103,.099)});
at('拼木地台',0,0,0);at('后墙护壁',0,0,-3.24);at('临街窗墙',-4.42,0,0);
at('吧台',1.39,0,-.76);at('后吧操作柜',1.47,0,-2.79);at('营业招牌',1.62,2.63,-3.07);
at('黑板菜单',-1.28,2.40,-3.08);at('演出海报',-2.70,2.28,-3.08);at('墙钟',3.73,2.91,-3.10);
at('墙面层板',1.56,1.80,-2.94);for(let i=0;i<5;i++)at('密封豆罐',.81+i*.31,1.834,-2.91);
at('双头意式咖啡机',1.59,.943,-2.76);at('磨豆机',2.38,.943,-2.77);at('手冲壶',.19,1.112,-.74);
at('台面收银机',3.16,1.112,-.71);at('菜单立牌',2.62,1.112,-.63);
function setting(x,y,z,rot=0){at('杯碟',x,y,z);at('瓷杯',x,y+.014,z,rot)}
for(let i=0;i<4;i++){at('红皮高脚凳',-.34+i*1.12,0,.25);if(i<3)setting(.66+i*.74,1.112,-.51,i*.8)}
for(const x of [-.06,1.48,3.05])at('铜边吊灯',x,2.55,-.88);
for(const z of [-1.36,1.30]){at('卡座沙发',-3.86,0,z,Math.PI/2);at('双人圆桌',-2.94,0,z);at('弯木餐椅',-2.00,0,z,-Math.PI/2);setting(-3.15,.835,z-.16);setting(-2.74,.835,z+.14,2);at('菜单立牌',-2.97,.835,z-.35)}
at('双人圆桌',1.44,0,2.22);at('弯木餐椅',.52,0,2.17,-Math.PI/2);at('弯木餐椅',2.37,0,2.27,Math.PI/2);setting(1.25,.835,2.16);at('盆栽',1.70,.835,2.29,0,.48);
at('唱片边柜',-3.09,0,-2.78);for(let i=0;i<17;i++)at(sleeves[i%4],-3.70+i*.062,.26,-2.63);at('黑胶唱机',-3.18,.735,-2.76);at('黑胶唱片',-3.285,.8555,-2.76);at('音箱',-2.61,.735,-2.77);at('盆栽',3.92,0,-2.12,0,1.8);
const scene=new T.Group();scene.name='OffbeatCafe';const files=new Map();
const exportGlb=async obj=>Buffer.from(await new GLTFExporter().parseAsync(obj,{binary:true}));
for(const [name,obj] of catalog){const bytes=await exportGlb(obj),file='Models/'+name+'.glb';fs.writeFileSync(path.join(root,file),bytes);files.set(name,{file,id:createHash('sha256').update(bytes).digest('hex')})}
const counts=new Map();
for(const i of instances){const meta=files.get(i.name),n=(counts.get(i.name)||0)+1;counts.set(i.name,n);const g=new T.Group();g.name=i.name+' '+n;g.position.set(i.x,i.y,i.z);g.rotation.y=i.angle;g.scale.setScalar(i.scale);g.userData={workbenchInstanceId:randomUUID(),workbenchAssetPath:meta.file,workbenchAssetId:meta.id,workbenchNativeSize:true};const obj=catalog.get(i.name).clone();obj.userData.workbenchModelContent=true;g.add(obj);scene.add(g)}
const bytes=await exportGlb(scene);
fs.writeFileSync(path.join(root,'scene.wbscene'),Buffer.concat([Buffer.from('WBSCENE1'),bytes]));
console.log(catalog.size,'models;',instances.length,'instances;',bytes.length,'bytes');

