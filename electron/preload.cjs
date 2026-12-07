const {contextBridge, ipcRenderer, webUtils} = require('electron');
contextBridge.exposeInMainWorld('workbench', {
  assets:(action,id)=>ipcRenderer.invoke('project-assets',action,id),
  onEditorCommand:callback=>ipcRenderer.on('editor-command',(_,command)=>callback(command)),
  isSceneDrop:files=>ipcRenderer.sendSync('is-scene-drop',files.map(f=>webUtils.getPathForFile(f))),
  startupModel: () => ipcRenderer.invoke('startup-model'),
  projectEntry:(action,name)=>ipcRenderer.invoke('project-entry',action,name),
  saveScene:bytes=>ipcRenderer.invoke('save-project',bytes),
  onSave:callback=>ipcRenderer.on('save-project-request',()=>callback()),
  mcp:(action)=>ipcRenderer.invoke('mcp-control',action),
  onMcpStatus:callback=>ipcRenderer.on('mcp-status',(_,status)=>callback(status)),
});
