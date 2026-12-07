const { app, BrowserWindow, ipcMain, Menu, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const store = require('./project-store.cjs');
const history = require('./recent-projects.cjs');
const sceneFile = require('./scene-file.cjs');
const mcpHost = require('./mcp-host.cjs');
app.commandLine.appendSwitch('lang', 'zh-CN');

const file = process.argv.find(arg => arg.startsWith('--model='))?.slice(8);
let workspace = '';
const projects = new Map();
const editors = new Map();
const managers = new Map();
function projectManager(owner) {
  if (owner && !editors.has(owner.webContents.id)) return;
  const win = new BrowserWindow({parent:owner,modal:!!owner,width:580,height:455,minWidth:480,minHeight:320,backgroundColor:'#2b2b2b',title:'项目选择 · 游戏美术工作台',
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true}});
  win.setMenu(null);
  managers.set(win.webContents.id,owner);
  const id=win.webContents.id;
  win.on('closed',()=>managers.delete(id));
  win.loadFile(path.join(__dirname,'project.html'));
}
ipcMain.handle('project-entry',async (event,action,name)=>{
  const owner=managers.get(event.sender.id);
  if (!managers.has(event.sender.id) || event.senderFrame!==event.sender.mainFrame) throw Error('入口无效');
  const manager=BrowserWindow.fromWebContents(event.sender);
  let project=editors.get(owner?.webContents.id);
  try {
    const userData = app.getPath('userData');
    const recent = history.list(userData);
    let opened;
    if (action==='workspace'||action==='open') {
      const last = recent.find(item=>fs.existsSync(path.join(item.root,'project.sqlite')));
      const defaultPath = action==='workspace' ? workspace || (last && path.dirname(last.root)) : last?.root;
      const result=await dialog.showOpenDialog(manager,{title:action==='open'?'打开已有项目':'选择工作目录',defaultPath,properties:['openDirectory']});
      if (!result.canceled) {
        if (action==='workspace') workspace=result.filePaths[0];
        else opened=store.openProject(result.filePaths[0]);
      }
    } else if(action==='create') opened=store.createProject(workspace,name);
    else if(action==='recent') {
      const entry=recent.find(item=>item.root===name);
      if (!entry) throw Error('最近项目记录已变更，请重新选择项目。');
      try { opened=store.openProject(entry.root); }
      catch { throw Error('原位置无法打开，请点「打开已有项目」重新选择项目目录。'); }
    }
    if(opened){
      history.remember(userData,opened);
      const target=projects.get(opened.root)??openWindow(opened);
      manager.close();target.focus();
    }
    return {workspace,current:project?.root,recent};
  } catch(e){return {error: action==='open'?'无法打开该项目，请选择含有效 project.sqlite 的目录。':e.message};}
});
const assets = require('./project-assets.cjs');
const previews = new Map();
ipcMain.handle('project-assets',async(event,action,id)=>{
  const parent = BrowserWindow.fromWebContents(event.sender);
  if (action === 'show-library' && previews.has(event.sender.id) && event.senderFrame === event.sender.mainFrame) {
    const owner = parent.getParentWindow();
    if (owner && editors.get(owner.webContents.id)) {
      owner.webContents.send('editor-command','show-library');
      parent.close();
      owner.focus();
    }
    return;
  }
  const project = editors.get(event.sender.id);
  if (action === 'show-library' && !project && editors.has(event.sender.id) && event.senderFrame === event.sender.mainFrame) {
    projectManager(parent);
    return;
  }
  if (!project || event.senderFrame !== event.sender.mainFrame) throw Error('请先打开项目');
  if (action === 'directory') return assets.directory(project.root,id);
  if (action === 'read') return assets.model(project.root,id);
  if (action === 'reveal') {
    const dir = assets.resolveEntry(project.root,id);
    if (!fs.statSync(dir).isDirectory()) throw Error('请选择目录');
    const error = await require('electron').shell.openPath(dir);
    if (error) throw Error(error);
    return;
  }
  if (action === 'preview') {
    const asset = assets.directory(project.root,path.posix.dirname(id)==='.'?'':path.posix.dirname(id)).entries.find(entry=>entry.path===id);
    if (!asset || asset.folder || asset.scene || !/\.glb$/i.test(asset.path)) throw Error('请选择 GLB 模型');
    const win = new BrowserWindow({parent,modal:true,width:980,height:720,title:'模型预览 · '+asset.name,
      webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true}});
    const key=win.webContents.id;
    previews.set(key,{root:project.root,id});
    win.on('closed',()=>previews.delete(key));
    win.on('page-title-updated',event=>event.preventDefault());
    win.setMenu(null);
    await win.loadFile(path.join(__dirname,'../dist/index.html'),{query:{preview:'1',model:'1'}});
  }
});
ipcMain.on('is-scene-drop',(event,files)=>{
  event.returnValue = (editors.has(event.sender.id)||previews.has(event.sender.id)) &&
    Array.isArray(files) && files.some(file=>typeof file==='string' && sceneFile.isScene(file));
});
ipcMain.handle('startup-model',async event=>{
  const preview = previews.get(event.sender.id);
  if (preview && event.senderFrame===event.sender.mainFrame) return assets.model(preview.root,preview.id);
  if (!editors.has(event.sender.id)||event.senderFrame!==event.sender.mainFrame) throw Error('无效窗口');
  const project=editors.get(event.sender.id);
  const model=project?sceneFile.existing(project.root):file;
  if(project && !model) return null;
  if(!model||(!project && path.extname(model).toLowerCase()!=='.glb'))throw Error('请选择 GLB 模型');
  return {name:path.basename(model,path.extname(model)),bytes:sceneFile.unpack(await fs.promises.readFile(model),model)};
});
ipcMain.handle('save-project',async(event,bytes)=>{
  const project=editors.get(event.sender.id);
  if (!project||event.senderFrame!==event.sender.mainFrame)throw Error('请先打开项目。');
  const temp=path.join(project.root,require('node:crypto').randomUUID()+'.tmp');
  try {
    await fs.promises.writeFile(temp,sceneFile.pack(bytes),{flag:'wx'});
    await fs.promises.rename(temp,path.join(project.root,sceneFile.filename));
  } finally {await fs.promises.rm(temp,{force:true});}
});
function openWindow(project=null) {
  const items = pairs => pairs.map(([role,label])=>({role,label}));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'文件',submenu:[{label:'项目…',click:(_item,win)=>projectManager(win)},
      {label:'保存项目场景',accelerator:'Ctrl+S',click:(_item,win)=>{
        if(win && editors.get(win.webContents.id))win.webContents.send('save-project-request');
        else if(win)dialog.showMessageBox(win,{message:'请先通过「文件 → 项目」创建或打开项目。'});
      }},...items([['quit','退出']])]},
    {label:'编辑',submenu:[
      ...[['undo','撤销','Ctrl+Z'],['redo','重做','Ctrl+Shift+Z'],['delete','删除','Delete']].map(([command,label,accelerator])=>({
        label,accelerator,click:(_item,win)=>{
          if (win && editors.has(win.webContents.id)) win.webContents.send('editor-command',command);
        }
      })),
      ...items([['cut','剪切'],['copy','复制'],['paste','粘贴'],['selectAll','全选']])
    ]},
    {label:'视图',submenu:items([['reload','重新加载'],['forceReload','强制重新加载'],['toggleDevTools','开发者工具'],['resetZoom','实际大小'],['zoomIn','放大'],['zoomOut','缩小'],['togglefullscreen','切换全屏']])},
    {label:'窗口',submenu:[{label:'资产库',click:(_item,win)=>{
      if (win && editors.get(win.webContents.id)) win.webContents.send('editor-command','show-library');
      else if (win && editors.has(win.webContents.id)) projectManager(win);
    }},{type:'separator'},...items([['minimize','最小化'],['zoom','最大化或还原'],['close','关闭']])]},
    {label:'帮助',submenu:[{label:'快捷键',click:(_item,win)=>win?.webContents.sendInputEvent({type:'keyDown',keyCode:'/',modifiers:['shift']})}]}
  ]));
  const window = new BrowserWindow({
    width: 1360, height: 850, minWidth: 850, minHeight: 580,
    backgroundColor: '#171a20',
    webPreferences: { preload: path.join(__dirname,"preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const id=window.webContents.id;
  editors.set(id,project);
  if (project) {
    projects.set(project.root,window);
    window.on('page-title-updated',event=>event.preventDefault());
    window.setTitle(project.name+' · '+project.root+' · 游戏美术工作台');
  }
  window.on('closed',()=>{editors.delete(id);if(project)projects.delete(project.root)});
  const query=project?{project:'1'}:file?{model:'1'}:{};
  window.loadFile(path.join(__dirname, '../dist/index.html'), {query});
  return window;
}

mcpHost.setOnChange((status) => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('mcp-status', status);
  }
});

ipcMain.handle('mcp-control', async (event, action) => {
  if ((!editors.has(event.sender.id) && !previews.has(event.sender.id)) || event.senderFrame !== event.sender.mainFrame) {
    throw Error('入口无效');
  }
  if (action === 'start') return mcpHost.start();
  if (action === 'stop') return mcpHost.stop();
  return mcpHost.getStatus();
});

app.whenReady().then(()=>file ? openWindow() : projectManager());
app.on('will-quit', () => { mcpHost.stop().catch(() => {}); });
app.on('window-all-closed', () => app.quit());








