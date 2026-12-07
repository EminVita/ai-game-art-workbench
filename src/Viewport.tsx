import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ThreeViewer, PerspectiveCamera2, TransformControls } from 'threepipe';
import { identity, partPose, resolveParts, type Mode, type Pose, type Instance, type Part, type Selection } from './model';

type Props = {
  parts: Part[];
  instances: Instance[];
  selection: Selection | null;
  onSelect: (selection: Selection | null) => void;
  mode: Mode;
  rootPose: Partial<Pose>;
  onPreview: (pose: Pose | null) => void;
  onCommit: (pose: Pose) => void;
};

function applyPose(object: THREE.Object3D, p: Pose) {
  object.position.set(p.px,p.py,p.pz);
  object.rotation.set(...([p.rx,p.ry,p.rz].map(THREE.MathUtils.degToRad) as [number,number,number]));
  object.scale.set(p.sx,p.sy,p.sz);
}
function readPose(object: THREE.Object3D): Pose {
  const {position:p, rotation:r, scale:s} = object;
  return {px:p.x,py:p.y,pz:p.z,rx:THREE.MathUtils.radToDeg(r.x),ry:THREE.MathUtils.radToDeg(r.y),
    rz:THREE.MathUtils.radToDeg(r.z),sx:s.x,sy:s.y,sz:s.z};
}
function displayNode(part: Part, transient: {dispose(): void}[]) {
  if (!part.mesh) return new THREE.Group();
  const mesh = part.mesh.clone(false);
  if (part.width !== undefined && part.height !== undefined) {
    const size = mesh.geometry.boundingBox!.getSize(new THREE.Vector3());
    if (Math.abs(part.width-size.x)>1e-6 || Math.abs(part.height-size.y)>1e-6) {
    const geometry = mesh.geometry.clone();
    const horizontal = size.x ? part.width / size.x : 1;
    geometry.scale(horizontal, size.y ? part.height / size.y : 1, part.modeling ? horizontal : 1);
    mesh.geometry = geometry;
    transient.push(geometry);
    }
  }
  if (part.color && mesh.material instanceof THREE.MeshStandardMaterial) {
    const material = mesh.material.clone();
    material.color.set(part.color);
    mesh.material = material;
    transient.push(material);
  }
  return mesh;
}

export function Viewport(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const refresh = useRef<() => void>(() => {});
  const [error, setError] = useState(false);

  useEffect(() => {
    const element = host.current!;
    const canvas = document.createElement('canvas');
    element.append(canvas);
    let viewer: ThreeViewer;
    try {
      viewer = new ThreeViewer({canvas, backgroundColor:'#242b37', tonemap:false,
        rgbm:false, msaa:true, renderScale:'auto'});
    } catch (cause) {
      console.error('Threepipe initialization failed',cause);
      canvas.remove();
      setError(true);
      return;
    }
    const world = viewer.scene;
    world.add(new THREE.HemisphereLight('#edf5ff', '#53576b', 2.1));
    const sun = new THREE.DirectionalLight('#fff6de', 2);
    sun.position.set(4, 8, 5);
    world.add(sun);
    const grid = new THREE.GridHelper(50, 100, '#647282', '#394557');
    world.add(grid);
    const camera = world.mainCamera as PerspectiveCamera2;
    camera.fov = 42;
    camera.autoNearFar = false;
    const objects = new THREE.Group();
    world.add(objects);
    const gizmo = new TransformControls(camera, canvas);
    const axes = new THREE.AxesHelper(3);
    world.add(axes);
    gizmo.setSize(.8);
    world.add(gizmo);
    gizmo.addEventListener('change', () => viewer.setDirty());
    let suppressPick = false;
    gizmo.addEventListener('dragging-changed', event => {
      camera.setInteractions(!event.value, 'workbench-transform');
      if (event.value) suppressPick = true;
    });
    gizmo.addEventListener('objectChange', () => {
      highlight?.update();
      if (gizmo.object) latest.current.onPreview(readPose(gizmo.object));
    });
    gizmo.addEventListener('mouseUp', () => {
      if (gizmo.object) latest.current.onCommit(readPose(gizmo.object));
      latest.current.onPreview(null);
    });

    const transient: {dispose():void}[] = [];
    let highlight: THREE.BoxHelper | undefined;
    function clearObjects() {
      if (highlight) {world.remove(highlight);highlight.dispose();highlight=undefined;}
      objects.clear();
      transient.splice(0).forEach(resource=>resource.dispose());
    }
    let framed = false;
    function frameOnce() {
      if (framed || !element.clientWidth || !element.clientHeight) return;
      const bounds = new THREE.Box3().setFromObject(objects);
      if (bounds.isEmpty()) return;
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      const radius = Math.max(sphere.radius, .01);
      camera.aspect = element.clientWidth / element.clientHeight;
      const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
      const limiting = Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect));
      const distance = radius * 1.12 / Math.sin(limiting);
      camera.target.copy(sphere.center);
      camera.position.set(5, 3, 8).normalize().multiplyScalar(distance).add(sphere.center);
      camera.near = Math.min(.05, radius / 100);
      camera.far = Math.max(150, distance + 100 * radius);
      camera.updateProjectionMatrix();
      camera.lookAt(camera.target);
      camera.setDirty();
      framed = true;
    }

    refresh.current = () => {
      gizmo.detach();
      clearObjects();
      const {parts, instances, selection, rootPose, mode} = latest.current;
      gizmo.setMode(mode);
      const roots = new Map(instances.map(item => [item.id,new THREE.Group()]));
      let selectionObject: THREE.Object3D | undefined;
      for (const instance of instances) {
        const lamp = roots.get(instance.id)!;
        lamp.userData.pick = {instance:instance.id};
        applyPose(lamp, {...identity, ...(instance.group ? {} : rootPose), ...instance.pose});
        const parent = instance.parentId === undefined ? objects : roots.get(instance.parentId) ?? objects;
        parent.add(lamp);
        const resolved = instance.group ? [] : resolveParts(parts, instance);
        const nodes = new Map(resolved.map(part => [part.id, displayNode(part,transient)]));
        for (const part of resolved) {
          const object = nodes.get(part.id)!;
          applyPose(object, partPose(part));
          object.userData.pick = { instance: instance.id, part: part.id };
          (part.parentId ? nodes.get(part.parentId) ?? lamp : lamp).add(object);
        }
        if (selection?.instance === instance.id) {
          selectionObject = selection.part ? nodes.get(selection.part) : lamp;
        }
      }
      if (selectionObject) {
        gizmo.attach(selectionObject);
        highlight = new THREE.BoxHelper(selectionObject,0xaad878);
        world.add(highlight);
      }
      frameOnce();
      viewer.setDirty();
    };
    const resize = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      if (!width || !height) return;
      frameOnce();
    });
    resize.observe(element);
    const ray = new THREE.Raycaster();
    let down: [number, number] = [0, 0];
    function pointerDown(event: PointerEvent) {
      down = [event.clientX, event.clientY];
    }
    function pointerUp(event: PointerEvent) {
      const handled = suppressPick;
      suppressPick = false;
      if (handled || event.button !== 0 || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5) return;
      const rect = canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(
        (event.clientX - rect.left) / rect.width * 2 - 1,
        -(event.clientY - rect.top) / rect.height * 2 + 1,
      ), camera);
      const hit = ray.intersectObjects(objects.children, true)[0];
      latest.current.onSelect(hit?.object.userData.pick ?? null);
    }
    canvas.addEventListener('pointerdown', pointerDown);
    canvas.addEventListener('pointerup', pointerUp);
    return () => {
      refresh.current = () => {};
      resize.disconnect();
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointerup', pointerUp);
      world.remove(gizmo);
      gizmo.dispose();
      clearObjects();
      axes.dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      viewer.dispose();
      canvas.remove();
    };
  }, []);
  useEffect(() => refresh.current(), [props.parts, props.instances, props.selection, props.mode, props.rootPose]);
  return <div className="view" ref={host}>{error && <p role="alert">无法初始化 WebGL 视口。</p>}</div>;
}

