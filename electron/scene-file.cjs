const fs = require('node:fs');
const path = require('node:path');

const filename = 'scene.wbscene';
const signature = Buffer.from('WBSCENE1');
function existing(root) {
  for (const name of [filename,'scene.glb']) {
    const file = path.join(root,name);
    if (fs.existsSync(file)) return file;
  }
}
function pack(bytes) {
  return Buffer.concat([signature,Buffer.from(bytes)]);
}
function unpack(bytes,file) {
  if (path.extname(file).toLowerCase() !== '.wbscene') return bytes;
  if (!bytes.subarray(0,signature.length).equals(signature)) throw Error('工作台场景格式无效');
  return bytes.subarray(signature.length);
}
function isScene(file) {
  return path.extname(file).toLowerCase()==='.wbscene' ||
    (path.basename(file).toLowerCase()==='scene.glb' && fs.existsSync(path.join(path.dirname(file),'project.sqlite')));
}
module.exports = {filename,existing,pack,unpack,isScene};
