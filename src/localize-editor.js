import messages from './zh-CN.json';

const attributes = ['title', 'aria-label', 'placeholder', 'data-tippy-content'];
const skip = 'script,style,textarea,kbd,[contenteditable]:not([contenteditable=false]),.lyp-name,.lay-file,.ecu-name,.isp-card:not(.isp-card-plain) .isp-card-name,.sn-note,.wb-clip-list';
const lookup = text => Object.hasOwn(messages,text) ? messages[text] : text;

function translate(value) {
  if (!value || !/[a-z]/i.test(value)) return value;
  const key = value.trim();
  let result = lookup(key);
  if (result === key) {
    const count = /^(Objects|Textures|Geometry|Materials):\s*(\d+)$/.exec(key);
    if (count) result = lookup(count[1]) + '：' + count[2];
    else if (/^[\d.]+ fps$/i.test(key)) result = key.replace(/ fps/i,' 帧/秒');
    else if (key.startsWith('Add Animation for ')) result = '为' + lookup(key.slice(18)) + '添加动画';
    else if (/^Rotate [XYZ] [+-]90$/.test(key)) result = '绕 ' + key.slice(7,8) + ' 轴旋转 ' + key.slice(9) + '°';
    else if (key.startsWith('Clip - ')) result = '剪辑 · '+key.slice(7);
    else if (key.startsWith('Animation - ')) result = '动画 · '+key.slice(12);
    else if (key.startsWith('Current time: ')) result = '当前时间：'+key.slice(14);
  }
  return result === key ? value : value.replace(key,()=>result);
}

// Localize rendered labels without changing plugin IDs, action keys or input bindings.
export function localizeEditor() {
  function text(node) {
    const el = node.parentElement;
    if (!el || el.closest(skip)) return;
    if (el.matches('.isp-title') && node.data !== 'Inspector') return;
    const translated = translate(node.data);
    if (translated === node.data) return;
    // An option without an explicit value takes its value from its label.
    if (el.tagName === 'OPTION' && !el.hasAttribute('value')) el.value = el.textContent;
    node.data = translated;
  }
  function attr(el,name) {
    if (el.closest(skip) && !['placeholder','aria-label'].includes(name) && el.getAttribute(name)!=='Rename') return;
    const value = el.getAttribute(name), translated = translate(value);
    if (value !== translated) el.setAttribute(name,translated);
  }
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) return text(node);
    if (!(node instanceof Element)) return;
    for (const name of attributes) if(node.hasAttribute(name)) attr(node,name);
    if (node.matches(skip)) return;
    for (const child of node.childNodes) visit(child);
  }
  visit(document.body);
  new MutationObserver(records=>{
    for (const record of records) {
      if (record.type === 'attributes') attr(record.target,record.attributeName);
      else if (record.type === 'characterData') text(record.target);
      else for(const child of record.addedNodes) visit(child);
    }
  }).observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:attributes});
}

export function localizeActions(registry) {
  function update() {
    for (const action of registry.list()) {
      action.label = translate(action.label);
      if (action.group) action.group = translate(action.group);
    }
  }
  update();
  registry.addEventListener('actionsChange',update);
}
