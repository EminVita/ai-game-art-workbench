import { nodeVisibility } from './gltf-node-visibility.js';
import { installLibraryButton, installProjectAssets } from './project-assets.js';
import { installMcpToggle } from './mcp-toggle.js';
import { DefaultLoadingManager, DirectionalLight, HemisphereLight } from 'three';
import { DRACOLoader2, LoadingScreenPlugin } from 'threepipe';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import logo from './threepipe-logo.svg?inline';
import environmentUrl from './venice_sunset_1k.hdr?url';
import sampleUrl from './arc-lamp.glb?inline&url';
import { localizeEditor, localizeActions } from './localize-editor.js';

async function start() {
  localizeEditor();
  window.addEventListener('drop',event=>{
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.some(f=>/\.wbscene$/i.test(f.name)) &&
        !(files.some(f=>/^scene\.glb$/i.test(f.name)) && window.workbench?.isSceneDrop(files))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const status=document.querySelector('#project-files [role=status]');
    if(status) status.textContent='场景文件只能通过打开项目载入。';
  },true);
  const fonts = import.meta.glob('../node_modules/three/examples/fonts/*.typeface.json',
    {eager:true, query:'?url', import:'default'});
  DefaultLoadingManager.setURLModifier(url => {
    const prefix = 'https://threejs.org/examples/fonts/';
    return url.startsWith(prefix) ? fonts['../node_modules/three/examples/fonts/'+url.slice(prefix.length)] ?? url : url;
  });
  window.MeshoptDecoder = MeshoptDecoder;
  DRACOLoader2.DRACO_LIBRARY_PATH = new URL('./draco/',document.baseURI).href;
  LoadingScreenPlugin.LS_DEFAULT_LOGO = logo;
  const { ThreeEditor } = await import('./ThreeEditor.js');
  const viewer = new ThreeEditor({
    canvas: document.querySelector('canvas'), renderScale: 'auto', msaa: true,
    dropzone: {autoImport:true, autoAdd:true, addOptions:{autoCenter:true, autoScale:true}},
  });
  viewer.assetManager.registerGltfExtension(nodeVisibility);
  await viewer.init();
  const picker = viewer.getPlugin('PickingPlugin');
  const history = viewer.getPlugin('UndoManagerPlugin');
  function deleteSelection() {
    const object = picker.getSelectedObject();
    if (!object?.isObject3D || object === viewer.scene.modelRoot ||
        !viewer.scene.modelRoot.getObjectById(object.id)) return;
    const parent = object.parent, index = parent.children.indexOf(object);
    const remove = () => {
      picker.setSelectedObject(undefined,false,false);
      object.removeFromParent();
      viewer.setDirty();
    };
    remove();
    history.undoManager?.record({
      undo: () => {
        parent.add(object);
        parent.children.splice(parent.children.indexOf(object),1);
        parent.children.splice(index,0,object);
        picker.setSelectedObject(object,false,false);
        viewer.setDirty();
      },
      redo: remove,
    });
  }
  const editingText = () => document.activeElement?.matches('input, textarea, [contenteditable=true]');
  window.workbench?.onEditorCommand?.(command => {
    if (command === 'show-library') return;
    if (editingText()) { document.execCommand(command); return; }
    if (command === 'delete') deleteSelection();
    else if (command === 'undo') history.undo();
    else if (command === 'redo') history.redo();
  });
  window.addEventListener('keydown',event=>{
    if ((event.key==='Delete'||event.key==='Backspace') && !editingText() && picker.getSelectedObject()) {
      event.preventDefault();event.stopImmediatePropagation();deleteSelection();
    }
  },true);
  localizeActions(viewer.actions);
  await viewer.setEnvironmentMap(environmentUrl);
  const sun = new DirectionalLight(0xfff5df, 3);
  sun.position.set(3, 5, 4);
  viewer.scene.add(sun, new HemisphereLight(0xffffff, 0x66717d, 2));
  const project = new URLSearchParams(location.search).has('project');
  let file;
  if (project || new URLSearchParams(location.search).has('model')) {
    const saved = await window.workbench.startupModel();
    if (saved) file = new File([saved.bytes], saved.name + '.glb');
  } else if (!project) {
    file = new File([await (await fetch(sampleUrl)).blob()], '弧臂台灯.glb');
  }
  if (file) await viewer.load(file,{autoCenter:!project, autoScale:!project});
  const assetBusy = project ? await installProjectAssets(viewer) : () => false;
  if (!project && new URLSearchParams(location.search).has('model')) {
    installLibraryButton(() => window.workbench.assets('show-library'));
  }
  installMcpToggle();
  if (new URLSearchParams(location.search).has('preview')) {
    const back = document.createElement('button');
    back.id = 'return-scene';
    back.textContent = '返回场景';
    back.onclick = () => window.close();
    document.body.append(back);
  }
  let saving = false;
  if (project) window.workbench.onSave(async () => {
    if (assetBusy()) { alert('请等资产操作完成后再保存。'); return; }
    if (saving) return;
    saving = true;
    try {
      const blob = await viewer.export(viewer.scene.modelRoot,{exportExt:'glb'});
      if (!blob) throw Error('没有生成场景文件');
      await window.workbench.saveScene(await blob.arrayBuffer());
      alert('项目场景已保存。');
    } catch (error) { alert('保存失败 · ' + error.message); }
    finally { saving = false; }
  });
  document.querySelector('#startup').remove();
}

start().catch(error=>{
  console.error(error);
  document.querySelector('#startup').textContent = '编辑器启动失败 · ' + error.message;
});





