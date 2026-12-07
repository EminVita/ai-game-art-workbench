import { AnimationMixer, PropertyBinding } from 'three';

// Saved GLBs can store animations on the scene root. Bind only tracks whose targets
// belong to the selected instance when the importer has hoisted a clip there.
function modelOf(object, root, groups) {
  let nearest;
  let model = object;
  while (model && model !== root) {
    if (model.userData.workbenchInstanceId) return model;
    if (!nearest && groups.some(group => group.object === model)) nearest = model;
    if (model.parent === root) return nearest || model;
    model = model.parent;
  }
}
function contains(parent, object) {
  for (let node = object; node; node = node.parent) if (node === parent) return true;
  return false;
}

function sceneClips(animation, model, selected) {
  const clips = [];
  const groups = animation.animations;
  for (const group of groups) {
    const local = contains(model, group.object);
    if (!local && !contains(group.object, selected)) continue;
    const root = group.mixer.getRoot();
    for (const action of group.actions) {
      let clip = action.getClip();
      if (!local) {
        const tracks = clip.tracks.filter(track => {
          const name = PropertyBinding.parseTrackName(track.name).nodeName;
          return contains(model, PropertyBinding.findNode(root, name));
        });
        if (!tracks.length) continue;
        if (tracks.length !== clip.tracks.length) {
          clip = clip.clone();
          clip.tracks = tracks;
        }
      }
      clips.push({clip, root: local ? root : model, group, source:action, local});
    }
  }
  return clips;
}

export function installInspectorClips(viewer) {
  const picker = viewer.getPlugin('PickingPlugin');
  const inspector = viewer.getPlugin('InspectorPlugin');
  const animation = viewer.getPlugin('GLTFAnimation');
  const section = document.createElement('section');
  section.id = 'wb-inspector-clips';
  section.innerHTML = '<strong>模型动画</strong><div class="wb-clip-list"></div><button type="button" class="wb-clip-pause"></button>';
  inspector.element.prepend(section);
  const list = section.querySelector('div');
  const pause = section.querySelector('.wb-clip-pause');
  let model, entries = [], playback, lastFrame;
  const standalone = viewer.modelPreview;

  function stop() {
    if (!playback) return;
    const {mixer, entry, previous} = playback;
    mixer.stopAllAction();
    mixer.uncacheRoot(entry.root);
    for (const old of previous) old.play();
    playback = undefined;
    viewer.setDirty();
  }
  function play(entry) {
    if (standalone) animation.select(entry.action);
    else {
      stop();
      const controlled = entry.local ? entry.group.actions : entries
        .filter(e => e.group === entry.group && e.clip === e.source.getClip())
        .map(e => e.source);
      const previous = controlled.filter(a => a.isScheduled());
      // The scene timeline retains ownership of its mixer and other instances.
      const mixer = new AnimationMixer(entry.root);
      for (const old of previous) old.stop();
      const action = mixer.clipAction(entry.clip).reset().play();
      playback = {mixer, entry, previous, controlled, action};
      lastFrame = performance.now();
      mixer.update(0);
      viewer.setDirty();
    }
    showState();
  }
  function showState() {
    const active = standalone ? animation.primary : playback?.entry;
    const paused = standalone ? animation.animationState === 'paused' : playback?.action.paused;
    entries.forEach((entry,i) => list.children[i]?.setAttribute('aria-pressed',String(active === (standalone ? entry.action : entry))));
    pause.hidden = !entries.length || !active;
    pause.textContent = paused ? '继续播放' : '暂停';
  }
  pause.onclick = () => {
    if (standalone) {
      if (animation.animationState === 'paused') animation.resumeAnimation();
      else animation.pauseAnimation();
    } else if (playback) playback.action.paused = !playback.action.paused;
    showState();
  };
  function render() {
    const selected = picker.getSelectedObject();
    const next = modelOf(selected, viewer.scene.modelRoot, animation.animations);
    if (next !== model) stop();
    model = next;
    section.hidden = !model;
    if (!model) return;
    const nextEntries = standalone ? animation.available().map(action=>({action,clip:action.getClip()})) : sceneClips(animation,model,selected);
    if (playback) {
      const index = nextEntries.findIndex(e => e.source === playback.entry.source);
      if (index < 0) stop();
      else nextEntries[index] = playback.entry;
    }
    entries = nextEntries;
    list.replaceChildren(...entries.map(entry => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = entry.clip.name || '未命名剪辑';
      button.onclick = () => play(entry);
      return button;
    }));
    if (!entries.length) list.textContent = '此模型没有动画剪辑';
    showState();
  }
  function tick() {
    if (!playback) return;
    const now = performance.now();
    const {mixer, controlled, action} = playback;
    // A timeline restart can schedule the source actions again during a preview.
    for (const old of controlled) if (old.isScheduled()) old.stop();
    mixer.update((now - lastFrame) / 1000);
    lastFrame = now;
    if (!action.paused) viewer.setDirty();
  }
  let pending = false;
  function schedule() {
    if (!pending) {
      pending = true;
      queueMicrotask(() => { pending = false; render(); });
    }
  }
  picker.addEventListener('selectedObjectChanged', schedule);
  animation.addEventListener('addAnimation', schedule);
  animation.addEventListener('removeAnimation', schedule);
  animation.addEventListener('previewChange', showState);
  viewer.addEventListener('preFrame', tick);
  viewer.addEventListener('dispose', () => {
    picker.removeEventListener('selectedObjectChanged', schedule);
    animation.removeEventListener('addAnimation', schedule);
    animation.removeEventListener('removeAnimation', schedule);
    animation.removeEventListener('previewChange', showState);
    viewer.removeEventListener('preFrame', tick);
    stop();
    section.remove();
  });
  render();
}
