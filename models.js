import * as THREE from 'three';
import { GLTFLoader } from './GLTFLoader.js';
import { clone as cloneSkeleton } from './SkeletonUtils.js';

let template = null;
let baseHeight = 1.8;

export async function loadSoldier(url = 'models/soldier.glb') {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(gltf.scene, true);
  const size = new THREE.Vector3();
  box.getSize(size);
  baseHeight = size.y || 1.8;
  gltf.userData.footOffset = box.min.y;
  template = gltf;
  return gltf;
}

export function hasSoldier() { return !!template; }
export function modelDebug() { return { baseHeight, scaleSample: 1.82 / baseHeight, foot: template ? template.userData.footOffset : null }; }

// builds one animated soldier; tint shifts the uniform colour so squads differ
export function createSoldier({ tint = null, height = 1.8, shadows = true } = {}) {
  if (!template) return null;
  const root = cloneSkeleton(template.scene);
  const s = height / baseHeight;
  root.scale.setScalar(s);
  root.position.y = -template.userData.footOffset * s;
  root.traverse(o => {
    if (o.isMesh || o.isSkinnedMesh) {
      o.castShadow = shadows;
      o.receiveShadow = false;
      o.frustumCulled = false;
      if (tint) {
        o.material = o.material.clone();
        if (o.material.color) o.material.color.multiply(new THREE.Color(tint));
      }
    }
  });
  const holder = new THREE.Group();
  holder.add(root);
  const mixer = new THREE.AnimationMixer(root);
  const actions = {};
  for (const clip of template.animations) {
    actions[clip.name] = mixer.clipAction(clip);
  }
  let current = null;
  function play(name, fade = 0.25, timeScale = 1) {
    const a = actions[name];
    if (!a || current === a) { if (a) a.timeScale = timeScale; return; }
    a.reset();
    a.timeScale = timeScale;
    a.setLoop(THREE.LoopRepeat, Infinity);
    a.enabled = true;
    a.setEffectiveWeight(1);
    if (current) { a.crossFadeFrom(current, fade, false); }
    a.play();
    current = a;
  }
  function stop() { if (current) { current.stop(); current = null; } }
  // returns the bone used to attach a weapon
  function handBone() {
    let bone = null;
    root.traverse(o => {
      if (bone) return;
      const n = (o.name || '').toLowerCase();
      if (n.includes('righthand') || n.endsWith('hand_r') || n.includes('hand.r')) bone = o;
    });
    return bone;
  }
  return { holder, root, mixer, actions, play, stop, handBone, height };
}

// simple low-poly rifle that can hang from a hand bone in third person
export function makeRifleMesh() {
  const g = new THREE.Group();
  const dark = new THREE.MeshLambertMaterial({ color: 0x24261f });
  const wood = new THREE.MeshLambertMaterial({ color: 0x4a3018 });
  const metal = new THREE.MeshLambertMaterial({ color: 0x3d413a });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.5), metal);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.22), wood);
  stock.position.z = 0.3;
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.08), dark);
  mag.position.set(0, -0.1, 0.02);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 6), metal);
  barrel.rotation.x = Math.PI / 2; barrel.position.z = -0.4;
  g.add(body, stock, mag, barrel);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}
