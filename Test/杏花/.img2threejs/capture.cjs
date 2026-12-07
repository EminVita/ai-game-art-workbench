const {spawn}=require('node:child_process');
const fs=require('node:fs'), path=require('node:path'),http=require('node:http');
const base=path.resolve(__dirname,'..'),three=path.dirname(require.resolve('three'));
const files={'/three.module.js':path.join(three,'three.module.js'),'/three.core.js':path.join(three,'three.core.js'),'/loader.js':require.resolve('three/addons/loaders/GLTFLoader.js'),'/model.glb':path.join(base,'Models/Xinghua.glb'),'/source.mjs':path.join(base,'Source/createXinghuaModel.mjs'),'/sculpt-spec.json':path.join(base,'Source/sculpt-spec.json'),'/utils/BufferGeometryUtils.js':require.resolve('three/addons/utils/BufferGeometryUtils.js')};
files['/expressions.mjs']=path.join(base,'Source/expressions.mjs');
files['/body-motion.mjs']=path.join(base,'Source/body-motion.mjs');
const html=`<style>*{margin:0}</style><script type="importmap">{"imports":{"three":"/three.module.js"}}</script><script type=module>
import * as T from 'three';import {GLTFLoader} from '/loader.js';import {createXinghuaModel} from '/source.mjs';
const s=new T.Scene();s.background=new T.Color(0xf2efea);
const camera=new T.OrthographicCamera(-.075,.075,.1,-.1,.001,2);
const r=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});r.setSize(675,900);r.setPixelRatio(1);document.body.appendChild(r.domElement);
s.add(new T.HemisphereLight(0xfff5eb,0xe2d7c9,1.75));
for(const [x,y,z,color,intensity] of [[-.5,.8,1,0xfff2e2,2],[1,.3,.5,0xe8f6ff,.65],[.5,.8,-1,0xffe0c6,1]]){const d=new T.DirectionalLight(color,intensity);d.position.set(x,y,z);s.add(d)}
const {scene:final,animations}=await new GLTFLoader().loadAsync('/model.glb');
window.draw=(angle,stage,phase=null,emotion=null)=>{
const clip=animations.find(c=>c.name===stage);
const obj=stage==='final'||clip?final:createXinghuaModel(undefined,{pass:stage});
let mixer;if(clip){mixer=new T.AnimationMixer(obj);mixer.clipAction(clip).play();if(emotion)mixer.clipAction(animations.find(c=>c.name===emotion)).play();mixer.update(phase===null?.25:clip.duration*phase)}
s.add(obj);if(stage==="stripped")obj.traverse(n=>{if(n.isMesh)n.material=new T.MeshBasicMaterial({color:0x616161,side:T.DoubleSide})});
camera.position.set(.4*Math.sin(angle),.12,.4*Math.cos(angle));camera.lookAt(0,.0928,0);r.render(s,camera);s.remove(obj);if(mixer){mixer.stopAllAction();mixer.uncacheRoot(obj)}return r.domElement.toDataURL('image/png').split(',')[1];
};window.ready=true;</script>`;
const server=http.createServer((req,res)=>{const f=files[req.url];if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html)}else if(f){res.setHeader('Content-Type',f.endsWith('json')?'application/json':req.url.endsWith('glb')?'model/gltf-binary':'text/javascript');fs.createReadStream(f).pipe(res)}else{res.writeHead(404);res.end()}});
const os=require('node:os');
const wait=ms=>new Promise(ok=>setTimeout(ok,ms));
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xinghua-'));
 const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-first-run','--disable-extensions','--enable-unsafe-swiftshader','--remote-debugging-port=0','--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,stdio:'ignore'});
 try{
 let portFile=path.join(profile,'DevToolsActivePort');
 for(let i=0;i<100&&!fs.existsSync(portFile);i++) await wait(100);
 let port=fs.readFileSync(portFile,'utf8').split(/\s/)[0];
 let tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 let socket=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise(ok=>socket.onopen=ok);let id=0;const pending=new Map();
 socket.onmessage=ev=>{const m=JSON.parse(ev.data);if(m.id)pending.get(m.id)?.(m.result)};
 async function evaluate(expression){const resp=await new Promise(ok=>{pending.set(++id,ok);socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true}}))});if(resp.exceptionDetails)throw Error(resp.exceptionDetails.exception.description);return resp.result.value}
 for(let i=0;i<100&&!await evaluate('!!window.ready');i++)await wait(100);
 for(const [name,angle,stage] of [['blockout',0,'blockout'],['stripped',0,'stripped'],['front',0,'final'],['cry',0,'Cry'],['angry',0,'Angry'],['quarter',.61,'final'],['back',2.83,'final'],['side',1.57,'final']]){
 const data=await evaluate('draw('+angle+','+JSON.stringify(stage)+')');fs.writeFileSync(path.join(__dirname,name+'.png'),Buffer.from(data,'base64'))}
 if(process.argv.includes('--motion')){
   const dir=path.join(os.tmpdir(),'xinghua-body-motion');fs.mkdirSync(dir,{recursive:true});
   for(const [clip,angle,expression] of [['Idle',.28,null],['Walk',.9,'Angry']]){
     for(let i=0;i<24;i++){
       const data=await evaluate('draw('+[angle,JSON.stringify(clip),i/24,JSON.stringify(expression)].join(',')+')');
       fs.writeFileSync(path.join(dir,clip+i+'.png'),Buffer.from(data,'base64'));
     }
   }
 }
 socket.close();
 }finally{chrome.kill();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});