const fs = require('node:fs');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {randomUUID} = require('node:crypto');

function openProject(root) {
  const db = new DatabaseSync(path.join(root,'project.sqlite'),{readOnly:true});
  try {
    const meta = db.prepare('SELECT id,name,version FROM project').get();
    if (!meta?.id || !meta.name || meta.version !== 1) throw Error('项目元数据无效');
    return {...meta,root};
  } finally { db.close(); }
}

function createProject(workspace,name) {
  if (!workspace) throw Error('请先选择工作目录。');
  if (typeof name !== 'string' || !name.trim() || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) throw Error('请输入有效的项目名称。');
  const root = path.join(workspace,name);
  try { fs.mkdirSync(root); } catch (e) {
    if (e.code==='EEXIST') throw Error('已有同名项目或文件夹，请更换名称。');
    throw e;
  }
  const file = path.join(root,'project.sqlite');
  try {
    const db = new DatabaseSync(file);
    try {
      db.exec('CREATE TABLE project(id TEXT PRIMARY KEY,name TEXT NOT NULL,version INTEGER NOT NULL)');
      db.prepare('INSERT INTO project VALUES(?,?,1)').run(randomUUID(),name);
    } finally { db.close(); }
    return openProject(root);
  } catch(e) {
    fs.rmSync(file,{force:true});
    fs.rmdirSync(root);
    throw e;
  }
}
module.exports = {createProject,openProject};
