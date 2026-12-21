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

const _UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

// builds one animated soldier; tint shifts the uniform colour so squads differ
// gun: a template from props.gunTemplate() - when given the soldier carries it in his hands
export function createSoldier({ tint = null, height = 1.8, shadows = true, gun = null } = {}) {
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
  function handBone() {
    let bone = null;
    root.traverse(o => {
      if (bone) return;
      const n = (o.name || '').toLowerCase();
      if (n.includes('righthand') || n.endsWith('hand_r') || n.includes('hand.r')) bone = o;
    });
    return bone;
  }

  // arm bones used for the aiming pose
  const bones = {};
  root.traverse(o => {
    const n = (o.name || '').toLowerCase();
    if (!bones.rArm && n.includes('rightarm')) bones.rArm = o;
    else if (!bones.rFore && n.includes('rightforearm')) bones.rFore = o;
    else if (!bones.lArm && n.includes('leftarm')) bones.lArm = o;
    else if (!bones.lFore && n.includes('leftforearm')) bones.lFore = o;
  });

  let weaponPivot = null, muzzleMarker = null, gunLen = 0;
  if (gun) {
    const g = gun.make();
    weaponPivot = new THREE.Group();
    weaponPivot.position.set(0.2, 1.24, 0.1);
    weaponPivot.rotation.set(0.6, 0, 0);
    weaponPivot.add(g);
    holder.add(weaponPivot);
    gunLen = gun.length;
    muzzleMarker = new THREE.Object3D();
    muzzleMarker.position.set(0, 0, gun.muzzleZ);
    weaponPivot.add(muzzleMarker);
  }
  const _out = new THREE.Vector3();
  function muzzleWorld(out) {
    if (!muzzleMarker) {
      out.copy(holder.position);
      out.y += 1.25;
      return out;
    }
    return muzzleMarker.getWorldPosition(out || _out);
  }
  // t = 0 lowered, 1 aiming at the target; pitch > 0 means target is above
  let aimT = 0;
  function poseAim(t, pitch = 0) {
    if (!weaponPivot) return;
    const k = Math.max(0, Math.min(1, t));
    aimT = k;
    weaponPivot.rotation.x = 0.6 * (1 - k) - Math.max(-0.6, Math.min(0.6, pitch)) * k;
    if (k <= 0.02) return;
    if (bones.rArm) bones.rArm.quaternion.multiply(_q.setFromEuler(_e.set(-1.28 * k, 0.12 * k, 0.18 * k)));
    if (bones.rFore) bones.rFore.quaternion.multiply(_q.setFromEuler(_e.set(-0.85 * k, 0, 0)));
    if (bones.lArm) bones.lArm.quaternion.multiply(_q.setFromEuler(_e.set(-1.2 * k, 0, -0.38 * k)));
    if (bones.lFore) bones.lFore.quaternion.multiply(_q.setFromEuler(_e.set(-0.95 * k, 0, 0.45 * k)));
  }
  function aimAmount() { return aimT; }

  return { holder, root, mixer, actions, play, stop, handBone, height, weaponPivot, muzzleWorld, poseAim, aimAmount, gunLen, bones };
}

// simple low-poly rifle that can hang from a hand bone when no glb gun is loaded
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
