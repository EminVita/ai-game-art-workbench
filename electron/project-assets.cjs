const fs = require('node:fs');
const path = require('node:path');
const sceneFile = require('./scene-file.cjs');
const {DatabaseSync} = require('node:sqlite');
const {createHash} = require('node:crypto');

function resolveEntry(root, relative) {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes(':')) throw Error('项目路径无效');
  const base = fs.realpathSync(root);
  const target = fs.realpathSync(path.resolve(base, relative));
  const local = path.relative(base, target);
  if (local === '..' || local.startsWith('..' + path.sep) || path.isAbsolute(local)) throw Error('请选择项目内的文件');
  return target;
}
function legacyNames(root) {
  const db = new DatabaseSync(path.join(root,'project.sqlite'),{readOnly:true});
  try {
    const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='assets'").get();
    return new Map(exists ? db.prepare('SELECT id,name FROM assets').all().map(row=>[row.id,row.name+'.glb']) : []);
  } finally { db.close(); }
}
function directory(root, relative) {
  const dir = resolveEntry(root,relative);
  const names = relative === 'assets' ? legacyNames(root) : new Map();
  const entries = fs.readdirSync(dir,{withFileTypes:true}).filter(row=>row.isDirectory()||row.isFile()).map(row=>({
    path: path.posix.join(relative,row.name), folder:row.isDirectory(), scene:row.isFile() && sceneFile.isScene(path.join(dir,row.name)),
    name: names.get(row.name.replace(/\.glb$/i,'')) || row.name,
  }));
  entries.sort((a,b)=>Number(b.folder)-Number(a.folder)||a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
  return {rootName:path.basename(root), entries};
}
function model(root, relative) {
  const file = resolveEntry(root,relative);
  if (sceneFile.isScene(file) || path.extname(file).toLowerCase()!=='.glb' || !fs.statSync(file).isFile()) throw Error('请选择 GLB 模型');
  const bytes = fs.readFileSync(file);
  if(bytes.length<20 || bytes.toString('ascii',0,4)!=='glTF' || bytes.readUInt32LE(4)!==2 || bytes.readUInt32LE(8)!==bytes.length) throw Error('GLB 文件无效');
  return {bytes,id:createHash('sha256').update(bytes).digest('hex'),name:path.parse(file).name};
}
module.exports={directory,model,resolveEntry};

