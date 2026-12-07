import { Group, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { TweakpaneEditorPlugin } from '@threepipe/plugin-tweakpane-editor';
import './project-assets.css';

export function installLibraryButton(open) {
  const button = document.createElement('button');
  button.id = 'wb-library-button';
  button.type = 'button';
  button.textContent = '资产库';
  button.title = '打开项目资产库';
  button.onclick = open;
  document.body.classList.add('wb-has-library');
  document.body.append(button);
}

export async function installProjectAssets(viewer) {
  const api = window.workbench;
  const panel = document.createElement('section');
  panel.id = 'project-files';
  panel.innerHTML = `<header><strong>资产库</strong><nav aria-label="当前目录"></nav><button data-refresh>刷新</button><button data-reveal>在资源管理器中打开</button></header>
    <div class="file-grid"></div><small role="status"></small>`;
  const editor = viewer.getPlugin(TweakpaneEditorPlugin);
  editor.addPanel('workbench-files',panel,{name:'资产库',area:'bottom'});
  function showLibrary() {
    if (!editor.frame) editor.layout = 'titlebar';
    const frame = editor.frame;
    frame.movePanel('workbench-files','bottom');
    frame.setPanelHidden('workbench-files',false,true);
    frame.setAreaCollapsed('bottom',false,true);
    panel.querySelector('[data-refresh]').focus({preventScroll:true});
  }
  api.onEditorCommand(command => { if (command === 'show-library') showLibrary(); });
  const grid = panel.querySelector('.file-grid'), status = panel.querySelector('small');
  const picker = viewer.getPlugin('PickingPlugin'), root = viewer.scene.modelRoot;
  const canvas = viewer.canvas;
  const camera = viewer.scene.mainCamera;
  if (!root.children.length && Math.abs(camera.position.y)<0.001) {
    camera.position.set(5,4,7);
    camera.lookAt(camera.target);
    camera.setDirty();
  }
  let directory = '', epoch = 0, dragged, pending = 0;
  function report(error) { status.textContent = error.message; }
  function button(label,action) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = action;
    return b;
  }
  async function browse(path) {
    const request = ++epoch;
    try {
      const data = await api.assets('directory',path);
      if (request !== epoch) return;
      directory = path;
      const crumbs = [button(data.rootName,()=>browse(''))];
      const segments = path.split('/').filter(Boolean);
      segments.forEach((name,index)=>crumbs.push(' › ',button(name,()=>browse(segments.slice(0,index+1).join('/')))));
      panel.querySelector('nav').replaceChildren(...crumbs);
      const entries = data.entries.map(entry=>{
        const model = !entry.scene && !entry.folder && /\.glb$/i.test(entry.path);
        const tile = button(entry.name,undefined);
        tile.dataset.kind = entry.folder?'folder':entry.scene?'scene':model?'model':'file';
        tile.title = entry.path;
        tile.ondblclick = () => {
          if (entry.folder) browse(entry.path);
          else if (model) api.assets('preview',entry.path).catch(report);
        };
        tile.onkeydown = e=>{if(e.key==='Enter'){e.preventDefault();tile.ondblclick();}};
        if (model) {
          tile.draggable = true;
          tile.ondragstart = e=>{
            dragged = entry;
            e.dataTransfer.setData('application/x-workbench-model',entry.path);
            e.dataTransfer.effectAllowed = 'copy';
          };
          tile.ondragend = ()=>{dragged=null;canvas.classList.remove('file-hover');};
        }
        return tile;
      });
      grid.replaceChildren(...entries);
      status.textContent = entries.length?'双击打开文件夹或预览 GLB，拖动 GLB 到场景中放置。':'此文件夹为空';
    } catch(error) { if (request===epoch) report(error); }
  }
  const refreshButton = panel.querySelector('[data-refresh]');
  async function refreshScene(force = false) {
    if (refreshButton.disabled) return;
    refreshButton.disabled = true;
    pending++;
    try {
      await browse(directory);
      const byPath = new Map();
      root.traverse(group => {
        const meta = group.userData;
        if (!meta.workbenchInstanceId) return;
        // The first asset-library format used the digest as its project filename.
        const path = meta.workbenchAssetPath ?? (/^[a-f0-9]{64}$/.test(meta.workbenchAssetId) ? 'assets/'+meta.workbenchAssetId+'.glb' : null);
        if (!path) return;
        if (!byPath.has(path)) byPath.set(path,[]);
        byPath.get(path).push(group);
      });
      const errors = [];
      let count = 0;
      for (const [path,groups] of byPath) {
        const staged = [];
        try {
          const data = await api.assets('read',path);
          for (const group of groups) {
            if (!force && group.userData.workbenchAssetId === data.id) continue;
            const previous = group.children.find(child => child.userData.workbenchModelContent)
              ?? group.children.find(child => !child.userData.workbenchInstanceId);
            const file = new File([data.bytes],data.name+'.glb');
            const normalize = !group.userData.workbenchNativeSize;
            const next = await viewer.load(file,{autoCenter:normalize,autoScale:normalize,forceImport:true,cacheAsset:false});
            if (!next?.isObject3D) throw Error('模型载入失败');
            next.removeFromParent();
            staged.push({group,previous,next});
          }
          for (const {group,previous,next} of staged) {
            previous?.removeFromParent();
            next.userData.workbenchModelContent = true;
            group.add(next);
            Object.assign(group.userData,{workbenchAssetPath:path,workbenchAssetId:data.id});
            group.setDirty();
            count++;
          }
        } catch(error) {
          errors.push(path+' · '+error.message);
          for (const {next} of staged) if (!next.parent) next.dispose?.();
        }
      }
      if (errors.length) status.textContent = errors.join('；');
      else if (count) status.textContent = '已刷新 '+count+' 个场景实例';
      else if (force) status.textContent = '当前场景没有引用项目文件的实例。';
    } finally {
      pending--;
      refreshButton.disabled = false;
    }
  }
  refreshButton.onclick = () => refreshScene(true);
  panel.querySelector('[data-reveal]').onclick = ()=>api.assets('reveal',directory).catch(report);
  window.addEventListener('focus',()=>browse(directory));
  function instanceOf(object) {
    while (object && !object.userData?.workbenchInstanceId) object=object.parent;
    return object;
  }
  picker.addEventListener('hitObject',event=>{
    const group=instanceOf(event.intersects.selectedObject);
    if(group) event.intersects.selectedObject=group;
  });
  picker.addEventListener('selectedObjectChanged',()=>{
    const object=picker.getSelectedObject(), group=instanceOf(object);
    if(group && group!==object) picker.setSelectedObject(group,false,false);
  });
  async function place(entry, point) {
    pending++;
    try {
      const data = await api.assets('read',entry.path);
      const id = crypto.randomUUID(), name=entry.name.replace(/\.glb$/i,'');
      const object = await viewer.load(new File([data.bytes],entry.name),{autoCenter:true,autoScale:true});
      if (!object?.isObject3D) throw Error('模型载入失败');
      const group = new Group();
      let number=1;
      while(root.getObjectByName(name+' '+number)) number++;
      group.name=name+' '+number;
      Object.assign(group.userData,{workbenchInstanceId:id,workbenchAssetId:data.id,workbenchAssetPath:entry.path});
      object.userData.workbenchModelContent = true;
      root.add(group);group.add(object);
      group.position.copy(root.worldToLocal(point));
      group.setDirty();
      picker.setSelectedObject(group,false);
      const undo = viewer.getPlugin('UndoManagerPlugin')?.undoManager;
      undo?.record({undo:()=>{picker.setSelectedObject(undefined,false,false);group.removeFromParent();},redo:()=>{root.add(group);group.setDirty();}});
      status.textContent='已放置 '+group.name;
    } catch(error) { report(error); }
    finally { pending--; }
  }
  const ground=new Plane(new Vector3(0,1,0),0), ray=new Raycaster();
  for(const type of ['dragenter','dragover','dragleave','drop']) {
    window.addEventListener(type,e=>{
      if(!dragged || e.target!==canvas) return;
      e.preventDefault();e.stopImmediatePropagation();
      canvas.classList.toggle('file-hover',type==='dragenter'||type==='dragover');
      if(type==='dragover') e.dataTransfer.dropEffect='copy';
      if(type!=='drop') return;
      const rect=canvas.getBoundingClientRect();
      const pointer=new Vector2(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
      ray.setFromCamera(pointer,viewer.scene.mainCamera);
      let point=ray.ray.intersectPlane(ground,new Vector3());
      // A camera sitting on the ground intersects it at the eye for every pixel.
      if (Math.abs(ray.ray.origin.y)<0.001) {
        const facing = camera.getWorldDirection(new Vector3());
        const plane = new Plane().setFromNormalAndCoplanarPoint(facing,camera.target);
        point = ray.ray.intersectPlane(plane,new Vector3());
        if (point) point.y=0;
      }
      const entry=dragged;dragged=null;
      if(point) void place(entry,point);
      else status.textContent='请朝向地面，将模型拖到地面上。';
    },true);
  }
  await refreshScene();
  return ()=>pending>0;
}





