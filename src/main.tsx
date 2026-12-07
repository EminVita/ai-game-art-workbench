import { useState, useEffect } from 'react';
import { PanelDivider } from './PanelDivider';
import { BoxGeometry } from 'three';
import { createRoot } from 'react-dom/client';
import { Viewport } from './Viewport';
import { basicPart, sample, firstInstance, identity, partPose, resolveParts, channels, type Pose, type Mode } from './model';
import type { Instance, Part, PartPatch, Selection } from './model';
import './style.css';

const modelInstances = [{ ...firstInstance, id: 0 }];
const sceneGroup: Instance = {id:-1, group:true, pose:{}, overrides:{}};
type Source = { name: string; publishedName: string; parts: Part[]; published: Part[]; root: Partial<Pose>; publishedRoot: Partial<Pose>; };
type Scene = { instances: Instance[]; next: number };

function useHistory<T>(initial: T) {
  const [state, set] = useState({ value: initial, past: [] as T[] });
  return {
    value: state.value,
    canUndo: state.past.length > 0,
    edit: (update: (value: T) => T) => set(s => {
      const value = update(s.value);
      return value === s.value ? s : { value, past: [...s.past, s.value] };
    }),
    undo: () => set(s => s.past.length ? { value: s.past.at(-1)!, past: s.past.slice(0, -1) } : s),
  };
}

function NumberField({ label, value, min, onChange }: {
  label: string; value: number; min?: number; onChange: (value: number) => void;
}) {
  return <label>{label}<input key={value} type="number" defaultValue={value} min={min} step=".05"
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
    onBlur={event => {
      const next = event.currentTarget.valueAsNumber;
      if (!Number.isFinite(next) || (min !== undefined && next < min)) {
        event.currentTarget.value = String(value);
        return;
      }
      if (next !== value) onChange(next);
    }} /></label>;
}

function App({initialParts=sample, initialName='路灯'}: {initialParts?: Part[]; initialName?: string}) {
  const [page, setPage] = useState<'model' | 'scene'>('model');
  const [modelPick, setModelPick] = useState<Selection | null>({ instance: 0, part: initialParts.find(p=>p.name.includes('罩'))?.id });
  const [scenePick, setScenePick] = useState<Selection | null>({ instance: 1 });
  const [showAI, setShowAI] = useState(false);
  const [notice, setNotice] = useState('会话内编辑 · '+initialName);
  const source = useHistory<Source>({ name: initialName, publishedName: initialName, parts: initialParts, published: initialParts, root: {}, publishedRoot: {} });
  const scene = useHistory<Scene>({ instances: [{...sceneGroup,name:initialName==='路灯'?'街道照明':'场景对象'}, {...firstInstance,parentId:sceneGroup.id}], next: 2 });
  const modeling = page === 'model';
  const parts = modeling ? source.value.parts : source.value.published;
  const instances = modeling ? modelInstances : scene.value.instances;
  const rawPick = modeling ? modelPick : scenePick;
  const pick = rawPick && instances.some(item => item.id === rawPick.instance)
    && (!rawPick.part || parts.some(part => part.id === rawPick.part)) ? rawPick : null;
  const instance = instances.find(item => item.id === pick?.instance);
  const base = parts.find(part => part.id === pick?.part);
  const part = base ? { ...base, ...instance?.overrides[base.id] } : null;
  function select(target: Selection | null) {
    if (modeling) setModelPick(target);
    else setScenePick(target && {instance:target.instance});
  }
  const [mode,setMode] = useState<Mode>('translate');
  const [live,setLive] = useState<Pose | null>(null);
  const [closed,setClosed] = useState<Record<string, boolean>>({});
  const rootPose = modeling ? source.value.root : source.value.publishedRoot;
  const resolved = instance ? resolveParts(parts,instance) : [];
  const selectedPart = resolved.find(p=>p.id === pick?.part);
  const pose = selectedPart ? partPose(selectedPart) : {...identity,...(instance?.group ? {} : rootPose),...instance?.pose};
  const shown = live ?? pose;
  const tools = [['translate','移动 W'],['rotate','旋转 E'],['scale','缩放 R']] as const;
  useEffect(()=>{
    function key(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.altKey || e.metaKey) return;
      const next = ({w:'translate',e:'rotate',r:'scale'} as const)[e.key.toLowerCase() as 'w'|'e'|'r'];
      if(next)setMode(next);
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[]);
  const history = modeling ? source : scene;

  function adjust(patch: PartPatch) {
    if (!base || !instance) return;
    if (modeling) {
      source.edit(value => ({ ...value, parts: value.parts.map(p => p.id === base.id ? { ...p, ...patch } : p) }));
    } else {
      scene.edit(value => ({ ...value, instances: value.instances.map(item => item.id === instance.id
        ? { ...item, overrides: { ...item.overrides, [base.id]: { ...item.overrides[base.id], ...patch } } } : item) }));
    }
  }
  function rootName(item: Instance) {
    return modeling ? source.value.name : item.name ?? (source.value.publishedName + ' ' + item.id);
  }
  const selectedName = part?.name ?? (instance ? rootName(instance) : '');
  function rename(name: string) {
    if (!instance || !name || name === selectedName) return;
    if (part) adjust({name});
    else if (modeling) source.edit(value => ({...value, name}));
    else scene.edit(value => ({...value, instances: value.instances.map(item =>
      item.id === instance.id ? {...item, name} : item)}));
  }
  function transform(next: Partial<Pose>) {
    if (!instance) return;
    const patch = Object.fromEntries(channels.filter(k=>next[k] !== undefined && Math.abs(next[k]! - pose[k])>1e-8).map(k=>[k,next[k]]));
    if(!Object.keys(patch).length)return;
    if (base) adjust({pose:{...(modeling ? base.pose : instance.overrides[base.id]?.pose), ...patch}});
    else if(modeling) source.edit(v=>({...v,root:{...v.root,...patch}}));
    else scene.edit(v=>({...v,instances:v.instances.map(o=>o.id===instance.id?{...o,pose:{...o.pose,...patch}}:o)}));
  }
  function place() {
    const id = scene.value.next;
    scene.edit(value => ({ next: value.next + 1,
      instances: [...value.instances, { id: value.next, parentId:sceneGroup.id, pose: { px: (source.value.publishedRoot.px ?? 0) + (value.next - 1) * 1.7 }, overrides: {} }] }));
    setScenePick({ instance: id });
  }
  function addBox() {
    const id = crypto.randomUUID();
    source.edit(value => {
      const index=value.parts.filter(p=>p.modeling?.generator==='BoxGeometry').length+1;
      const box=basicPart(id,'立方体 '+index,new BoxGeometry(.55,.55,.55),.55,.55,'#82aebd',{px:index*1.1,py:.275});
      return {...value,parts:[...value.parts,box]};
    });
    setModelPick({ instance: 0, part: id });
  }
  function publish() {
    source.edit(value => value.parts === value.published && value.root === value.publishedRoot && value.name === value.publishedName ? value : { ...value, published: value.parts, publishedRoot: value.root, publishedName: value.name });
    setNotice('源模型已更新 · 场景实例保留各自的覆盖属性');
  }
  function tree(item: Instance, node?: Part, depth = 0): import('react').ReactNode {
    const children = modeling ? parts.filter(p=>p.parentId === node?.id) : [];
    const sceneChildren = modeling ? [] : instances.filter(child=>child.parentId===item.id);
    const key = item.id + '/' + (node?.id ?? '');
    const active = pick?.instance===item.id && pick.part===node?.id;
    const name = node ? item.overrides[node.id]?.name ?? node.name : rootName(item);
    return <div key={key}>
      <div className="tree-parent" style={{paddingLeft: Math.min(depth * 10, 52)}}><button className="row" title={name} aria-pressed={active}
        onClick={()=>select({instance:item.id,part:node?.id})}>{name}</button>
        {(children.length>0 || sceneChildren.length>0) && <button aria-label={closed[key]?'展开子节点':'收起子节点'} aria-expanded={!closed[key]}
          onClick={()=>setClosed(v=>({...v,[key]:!v[key]}))}>{closed[key]?'▸':'▾'}</button>}</div>
      {!closed[key] && children.map(child=>tree(item,child,depth+1))}
      {!closed[key] && sceneChildren.map(child=>tree(child,undefined,depth+1))}
    </div>;
  }
  return <>
    <header><strong>游戏美术工作台</strong><nav aria-label="工作区">
      <button aria-pressed={modeling} onClick={() => setPage('model')}>模型制作</button>
      <button aria-pressed={!modeling} onClick={() => setPage('scene')}>场景搭建</button>
    </nav><button onClick={() => setShowAI(v => !v)} aria-expanded={showAI}>AI 对话</button></header>
    <main><aside className={modeling ? 'sidebar solo' : 'sidebar'}>
      <section aria-label={modeling ? '模型部件' : '场景树'}>
        <h2>{modeling ? '模型部件' : '场景树'}</h2>
        {instances.filter(item=>item.parentId===undefined).map(item=>tree(item))}
        {modeling && <button onClick={addBox}>＋ 添加立方体</button>}
      </section>
      {!modeling && <><PanelDivider panel="tree"/><section aria-label="资产库"><h2>资产库</h2><button className="row" onClick={place}>＋ 放置{source.value.publishedName}</button></section></>}
    </aside>
    <PanelDivider panel="left"/>
    <section className="workspace">
      <div className="toolbar"><span>{modeling ? source.value.name + ' · 源资产' : '街角 · 场景'}</span>
        <div className="transform-tools">{tools.map(([id,label])=><button key={id} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label}</button>)}</div>
        <button onClick={history.undo} disabled={!history.canUndo}>↶ 撤销</button>
        <button className="primary" onClick={modeling ? publish : place}>{modeling ? '发布到资产库' : '放置' + source.value.publishedName}</button>
      </div>
      <Viewport key={page} parts={parts} instances={instances} selection={pick} onSelect={select} mode={mode} rootPose={rootPose} onPreview={setLive} onCommit={transform} />
      <div className="hint">{modeling?'左键选部件':'左键选模型实例'} · 拖动空白区域旋转视角 · 滚轮缩放 · X 红 / Y 绿 / Z 蓝</div>
    </section>
    <PanelDivider panel="right"/>
    <aside className={'details'+(showAI?' with-ai':'')}><section className="inspector"><h2>属性</h2>
      {pick && <label>名称<input key={JSON.stringify([page,pick.instance,pick.part,selectedName])}
        type="text" defaultValue={selectedName} onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') event.currentTarget.value = selectedName;
          if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
        }} onBlur={event => {
          const name = event.currentTarget.value.trim();
          event.currentTarget.value = name || selectedName;
          rename(name);
        }} /></label>}
      {pick && <>{['位置（m）','旋转（°）','缩放'].map((title,i)=><fieldset key={title}><legend>{title}</legend>
        {channels.slice(i*3,i*3+3).map(k=><NumberField key={k} label={k[1].toUpperCase()} value={Number(shown[k].toFixed(4))} onChange={v=>transform({[k]:v})}/>)}
      </fieldset>)}</>}
      {part ? <><p className="scope">{modeling ? '源资产' : '当前实例'}</p><h3>{part.name}</h3>
        {part.width !== undefined && part.height !== undefined && <><NumberField label="宽度（m）" value={part.width} min={.02} onChange={width => adjust({ width })} />
        <NumberField label="高度（m）" value={part.height} min={.02} onChange={height => adjust({ height })} /></>}
        {part.color && <label>颜色<input type="color" key={part.color} defaultValue={part.color} onBlur={e => {
          if (e.currentTarget.value !== part.color) adjust({ color: e.currentTarget.value });
        }} /></label>}
      </> : instance ? <><h3>{rootName(instance)}</h3>
        {!modeling && !instance.group && <button onClick={() => setPage('model')}>打开源资产</button>}
      </> : <p>从列表或视口选择对象。</p>}
      </section>
      {showAI && <><PanelDivider panel="properties"/><section className="ai"><h2>AI 对话</h2><p>当前交互版仅提供入口。</p></section></>}
    </aside></main><footer role="status">{notice}</footer>
  </>;
}

const root = createRoot(document.getElementById('root')!);
declare global { interface Window { workbench: {startupModel(): Promise<{name:string;bytes:Uint8Array}>} } }
if (new URLSearchParams(location.search).has('model')) {
  Promise.all([window.workbench.startupModel(), import('./import-lamp')])
    .then(async ([file, loader]) => {
      const parts=await loader.loadStaticGLB(new Uint8Array(file.bytes).buffer);
      if (!parts.some(p=>p.mesh)) throw Error('文件没有可编辑网格');
      root.render(<App initialName={file.name} initialParts={parts}/>);
    }).catch(error=>root.render(<p role="alert">模型导入失败：{String(error)}</p>));
} else if (new URLSearchParams(location.search).has('arc-lamp')) {
  import('./import-lamp').then(module => module.loadArcLamp())
    .then(parts => root.render(<App initialName="弧臂台灯" initialParts={parts} />))
    .catch(error => root.render(<p role="alert">样例导入失败：{String(error)}</p>));
} else root.render(<App />);
