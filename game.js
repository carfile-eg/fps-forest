import * as THREE from 'three';
import { createWorld } from './world.js';
import { AudioEngine } from './audio.js';
import { Effects } from './effects.js';
import { Bullets, Bots, WEAPONS } from './combat.js';
import { loadSoldier, createSoldier, makeRifleMesh, modelDebug } from './models.js';
import { loadProps, loadGuns, gunTemplate } from './props.js';
import { PRESETS, settings, loadSettings, saveSettings, detectQuality, initSettingsUI, applyButtonScale } from './settings.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------- setup
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;
app.insertBefore(renderer.domElement, app.firstChild);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(76, window.innerWidth / window.innerHeight, 0.06, 420);
camera.rotation.order = 'YXZ';

const MAPS = {
  arena: {
    size: 76,
    trees: 150,
    trenchPaths: [
      [[-24, -26], [-24, -8], [-10, 3]],
      [[10, -28], [10, -10], [26, 0]],
      [[-24, -8], [10, -10]],
      [[-8, 22], [16, 22]],
      [[26, 0], [26, 20]]
    ],
    buildings: [{ x: -1, z: 2, w: 20, d: 13, h: 5.6, door: 'south' }],
    spawnPoints: [[-28, -28], [22, -26], [-26, 22], [26, 18], [0, -30], [-4, 26], [30, 26], [-32, -2]]
  },
  forest: { }
};
let mapKey = 'arena';
try { mapKey = localStorage.getItem('fps_map') || 'arena'; } catch (e) {}
const world = createWorld(scene, MAPS[mapKey] || MAPS.arena);
const audio = new AudioEngine();
const effects = new Effects(scene, world);
const bullets = new Bullets(scene, world, effects, audio);
const bots = new Bots(scene, world, effects, audio, world.spawnPoints);

// ---------------------------------------------------------------- player state
const player = {
  pos: new THREE.Vector3(0, 0, 6),
  yaw: Math.PI, pitch: 0,
  health: 100, alive: true, speed: 0,
  vel: new THREE.Vector3(),
  bob: 0, trauma: 0, recoilPitch: 0, recoilYaw: 0, velY: 0, airborne: false, prone: false,
  kills: 0, heads: 0,
  hurtTimer: 0, regenTimer: 0,
  medkits: 2, downed: false, downTimer: 0, invuln: 0, vaultTimer: 0
};
player.pos.y = world.heightAt(player.pos.x, player.pos.z);

const weaponState = WEAPONS.map(w => ({ mag: w.mag, reserve: w.reserve }));
let weaponIdx = 0;
let reloading = false, reloadTimer = 0;
let fireTimer = 0, firing = false, scoped = false, semiLock = false;
let running = false;
let camMode = 0; // 0 = first person, 1 = third person
let playerModel = null;

// ---------------------------------------------------------------- viewmodel
const vm = new THREE.Group();
camera.add(vm);
scene.add(camera);
const vmLight = new THREE.PointLight(0xfff2d8, 0.75, 5.0, 2);
vmLight.position.set(0.35, 0.05, -0.25);
camera.add(vmLight);
vm.scale.setScalar(0.85);
vm.position.set(0.09, -0.09, 0.06);
vm.rotation.y = -0.05;
const vmModels = [];
let GUNS = {};
function buildViewModel(kind) {
  const g = new THREE.Group();
  const glove = new THREE.MeshStandardMaterial({ color: 0x33382c, roughness: 0.9, metalness: 0.03 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x4d5544, roughness: 0.95, metalness: 0 });
  const tpl = GUNS[kind];
  if (tpl) {
    const m = tpl.make();
    m.rotation.y = Math.PI;                 // muzzle away from the eye
    m.scale.setScalar(1.15);
    m.position.set(0.30, -0.30, -1.02);
    g.add(m);
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x3b3a2c, roughness: 0.9, metalness: 0.02 });
    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x1b1e17, roughness: 0.98, metalness: 0 });
    const hand = (mirror) => {
      const h = new THREE.Group();
      h.add(new THREE.Mesh(new THREE.BoxGeometry(0.060, 0.090, 0.088), gloveMat));
      for (let i = 0; i < 4; i++) {
        const f = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.070, 0.021), gloveMat);
        f.position.set(-0.023 + i * 0.015, -0.038, 0.047);
        f.rotation.x = 0.95;
        h.add(f);
      }
      const th = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.062, 0.021), gloveMat);
      th.position.set(mirror ? -0.039 : 0.039, 0.014, 0.014);
      th.rotation.set(0.35, 0, mirror ? -0.75 : 0.75);
      h.add(th);
      return h;
    };
    const rh = hand(false);
    rh.position.set(0.058, -0.098, -0.150);
    rh.rotation.set(-0.15, 0.15, -0.25);
    m.add(rh);
    const lh = hand(true);
    lh.position.set(0.052, -0.082, 0.205);
    lh.rotation.set(-0.1, 0.12, -0.25);
    m.add(lh);
    const rs = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.062, 0.20), sleeveMat);
    rs.position.set(0.02, -0.085, -0.30); rs.rotation.set(-0.26, 0.05, 0.06);
    m.add(rs);
    const ls = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.058, 0.22), sleeveMat);
    ls.position.set(-0.055, -0.062, 0.09); ls.rotation.set(-0.2, 0.34, 0);
    m.add(ls);
    g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.renderOrder = 20; } });
    return g;
  }
  const dark = new THREE.MeshStandardMaterial({ color: 0x22251f, roughness: 0.72, metalness: 0.35 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x41453d, roughness: 0.45, metalness: 0.75 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a3018, roughness: 0.9, metalness: 0.05 });
  const tan = new THREE.MeshStandardMaterial({ color: 0x8a7a56, roughness: 0.9, metalness: 0.05 });
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); g.add(m); return m;
  };
  // all models sit low-right, barrel pointing -Z
  if (kind === 'rifle') {
    add(new THREE.BoxGeometry(0.07, 0.11, 0.44), metal, 0.19, -0.20, -0.62);      // receiver
    add(new THREE.BoxGeometry(0.06, 0.16, 0.10), dark, 0.19, -0.29, -0.55);       // magazine
    add(new THREE.BoxGeometry(0.055, 0.13, 0.09), dark, 0.19, -0.28, -0.40, 0.25); // grip
    add(new THREE.BoxGeometry(0.06, 0.085, 0.22), wood, 0.19, -0.205, -0.36, -0.04); // forend
    add(new THREE.CylinderGeometry(0.017, 0.017, 0.40, 8), metal, 0.19, -0.185, -0.95, Math.PI / 2);
    add(new THREE.BoxGeometry(0.05, 0.035, 0.16), dark, 0.19, -0.135, -0.70);     // top rail
    add(new THREE.BoxGeometry(0.02, 0.05, 0.02), metal, 0.19, -0.155, -1.14);     // front sight
  } else if (kind === 'smg') {
    add(new THREE.BoxGeometry(0.065, 0.10, 0.30), metal, 0.18, -0.21, -0.55);
    add(new THREE.BoxGeometry(0.05, 0.20, 0.08), dark, 0.18, -0.31, -0.52);
    add(new THREE.BoxGeometry(0.05, 0.11, 0.07), dark, 0.18, -0.29, -0.40, 0.2);
    add(new THREE.CylinderGeometry(0.015, 0.015, 0.18, 8), metal, 0.18, -0.20, -0.76, Math.PI / 2);
    add(new THREE.BoxGeometry(0.04, 0.09, 0.10), dark, 0.18, -0.17, -0.38);
  } else if (kind === 'rpg') {
    add(new THREE.CylinderGeometry(0.075, 0.075, 0.95, 10), metal, 0.19, -0.19, -0.75, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.11, 0.11, 0.16, 10), dark, 0.19, -0.19, -1.22, Math.PI / 2);
    add(new THREE.BoxGeometry(0.05, 0.14, 0.08), dark, 0.19, -0.30, -0.62);
    add(new THREE.BoxGeometry(0.06, 0.07, 0.16), dark, 0.19, -0.115, -0.72);
  } else {
    add(new THREE.BoxGeometry(0.05, 0.085, 0.52), wood, 0.19, -0.205, -0.62);     // stock
    add(new THREE.CylinderGeometry(0.015, 0.015, 0.66, 8), metal, 0.19, -0.175, -1.28, Math.PI / 2);
    add(new THREE.BoxGeometry(0.045, 0.045, 0.24), dark, 0.19, -0.125, -0.80);    // scope tube
    add(new THREE.CylinderGeometry(0.032, 0.032, 0.035, 10), dark, 0.19, -0.125, -0.92, Math.PI / 2);
    add(new THREE.BoxGeometry(0.05, 0.10, 0.07), dark, 0.19, -0.27, -0.42);
    add(new THREE.BoxGeometry(0.03, 0.05, 0.14), metal, 0.19, -0.235, -0.30, 0.35); // bolt handle area
  }
  // gloved hands gripping the weapon
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.13), glove);
  grip.position.set(0.19, -0.28, -0.42);
  grip.rotation.x = 0.25;
  const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.26), sleeve);
  forearm.position.set(0.22, -0.34, -0.26);
  forearm.rotation.x = 0.35;
  const front = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.1, 0.15), glove);
  front.position.set(0.19, -0.235, kind === 'sniper' ? -0.86 : -0.74);
  const frontArm = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.3), sleeve);
  frontArm.position.set(0.26, -0.28, kind === 'sniper' ? -0.72 : -0.6);
  frontArm.rotation.set(0.2, -0.35, 0);
  g.add(grip, forearm, front, frontArm);
  g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.renderOrder = 20; } });
  return g;
}
WEAPONS.forEach(w => { const m = buildViewModel(w.id); m.visible = false; vm.add(m); vmModels.push(m); });
function rebuildViewModels() {
  WEAPONS.forEach((w, i) => {
    if (vmModels[i]) vm.remove(vmModels[i]);
    const m = buildViewModel(w.id);
    m.visible = false;
    vm.add(m);
    vmModels[i] = m;
  });
  if (vmModels[weaponIdx]) vmModels[weaponIdx].visible = camMode === 0;
}

// ---------------------------------------------------------------- HUD refs
const H = {
  hud: document.getElementById('hud'), controls: document.getElementById('controls'),
  healthNum: document.getElementById('healthNum'), healthFill: document.getElementById('healthFill'),
  killNum: document.getElementById('killNum'), ammoMag: document.getElementById('ammoMag'),
  ammoRes: document.getElementById('ammoRes'), weaponName: document.getElementById('weaponName'),
  reloadHint: document.getElementById('reloadHint'), ammoBox: document.getElementById('ammoBox'),
  hitmarker: document.getElementById('hitmarker'), vignette: document.getElementById('vignette'),
  flash: document.getElementById('flash'), scope: document.getElementById('scopeOverlay'),
  banner: document.getElementById('banner'), fps: document.getElementById('fps'),
  crosshair: document.getElementById('crosshair'), dead: document.getElementById('deadScreen'),
  reviveBtn: document.getElementById('reviveBtn'),
  deadStats: document.getElementById('deadStats'), start: document.getElementById('startScreen'),
  loading: document.getElementById('loading'), loadFill: document.getElementById('loadFill'),
  loadTxt: document.getElementById('loadTxt'), slots: [...document.querySelectorAll('.slot')]
};

function updateHUD() {
  H.healthNum.textContent = Math.max(0, Math.round(player.health));
  H.healthFill.style.width = Math.max(0, player.health) + '%';
  H.healthFill.classList.toggle('low', player.health < 40);
  H.killNum.textContent = player.kills;
  const w = WEAPONS[weaponIdx], st = weaponState[weaponIdx];
  H.ammoMag.textContent = st.mag;
  H.ammoRes.textContent = st.reserve;
  H.weaponName.textContent = w.name;
  H.ammoBox.classList.toggle('reloading', reloading);
  H.reloadHint.textContent = reloading ? 'بيعمّر…' : (st.mag === 0 ? 'اضغط تعمير' : '');
  H.slots.forEach((s, i) => s.classList.toggle('active', i === weaponIdx));
}

function banner(text, ms = 900) {
  H.banner.textContent = text;
  H.banner.style.opacity = 1;
  clearTimeout(banner._t);
  banner._t = setTimeout(() => H.banner.style.opacity = 0, ms);
}

function hitmarker(kill) {
  H.hitmarker.style.opacity = 1;
  H.hitmarker.classList.toggle('kill', !!kill);
  clearTimeout(hitmarker._t);
  hitmarker._t = setTimeout(() => H.hitmarker.style.opacity = 0, 110);
}

bots.onHit = (zone, killed, point) => {
  hitmarker(killed);
  audio.hitMarker();
  if (killed) {
    player.kills++;
    if (zone === 'head') { player.heads++; banner('هيدشوت'); }
    else banner('قتلة');
    updateHUD();
  }
};

// ---------------------------------------------------------------- damage
function damagePlayer(dmg) {
  if (!player.alive || player.downed) return;
  if (player.invuln > 0) return;
  player.health -= dmg;
  player.hurtTimer = 0.35;
  player.regenTimer = 6;
  player.trauma = Math.min(1, player.trauma + 0.28);
  H.vignette.style.opacity = Math.min(0.95, 0.25 + (100 - player.health) / 120);
  H.flash.style.opacity = 0.16;
  setTimeout(() => { H.flash.style.opacity = 0; }, 60);
  if (player.health <= 0) goDown();
  updateHUD();
}

function goDown() {
  if (player.medkits > 0) {
    player.downed = true; player.downTimer = 5; player.health = 0;
    player.prone = true;
    H.reviveBtn.classList.remove('hidden');
    H.vignette.style.opacity = 0.85;
    banner('انزلقت! اضغط إحياء', 1200);
    return;
  }
  die();
}

function revive() {
  if (!player.downed) return;
  player.downed = false; player.downTimer = 0;
  player.medkits -= 1;
  player.health = 60; player.invuln = 2.2;
  player.prone = false;
  H.reviveBtn.classList.add('hidden');
  H.vignette.style.opacity = 0.25;
  banner('تم الإحياء', 900);
  audio.play('step2', { vol: 0.5, rate: 0.8 });
  updateHUD();
}

function die() {
  player.downed = false;
  H.reviveBtn.classList.add('hidden');
  player.alive = false;
  running = false;
  H.deadStats.textContent = `قتلت ${player.kills} بوت · ${player.heads} هيدشوت`;
  H.dead.classList.remove('hidden');
  H.controls.classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
}

function restart() {
  player.health = 100; player.alive = true; player.downed = false; player.downTimer = 0;
  player.medkits = 2; player.invuln = 0; player.prone = false; player.kills = 0; player.heads = 0;
  player.pos.set(0, 0, 6); player.yaw = Math.PI; player.pitch = 0; player.trauma = 0;
  player.recoilPitch = 0; player.recoilYaw = 0;
  weaponState.forEach((s, i) => { s.mag = WEAPONS[i].mag; s.reserve = WEAPONS[i].reserve; });
  weaponIdx = 0; reloading = false; scoped = false;
  bots.list.forEach(b => bots.respawn(b));
  bullets.list.length = 0;
  H.dead.classList.add('hidden'); H.controls.classList.remove('hidden'); H.hud.classList.remove('hidden');
  H.vignette.style.opacity = 0;
  updateHUD();
  running = true;
  audio.resume();
}

// ---------------------------------------------------------------- input
const keys = {};
const stick = { active: false, id: null, x: 0, y: 0, cx: 0, cy: 0 };
const look = { active: false, id: null, x: 0, y: 0 };

window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'KeyR') startReload();
  if (e.code === 'Digit1') switchWeapon(0);
  if (e.code === 'Digit2') switchWeapon(1);
  if (e.code === 'Digit3') switchWeapon(2);
  if (e.code === 'Digit4') switchWeapon(3);
  if (e.code === 'KeyG') throwSmoke();
  if (e.code === 'ShiftLeft') keys.sprint = true;
  if (e.code === 'KeyV') toggleCamera();
  if (e.code === 'Space') jump();
  if (e.code === 'KeyC') toggleProne();
});
window.addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'ShiftLeft') keys.sprint = false; });
renderer.domElement.addEventListener('click', () => { if (running && !isTouch) renderer.domElement.requestPointerLock(); });
document.addEventListener('mousemove', e => {
  if (document.pointerLockElement === renderer.domElement) {
    player.yaw -= e.movementX * 0.0022;
    player.pitch = clamp(player.pitch - e.movementY * 0.0022, -1.45, 1.45);
  }
});
document.addEventListener('mousedown', e => { if (e.button === 0 && document.pointerLockElement) firing = true; });
document.addEventListener('mouseup', e => { if (e.button === 0) firing = false; });

const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// joystick
const stickZone = document.getElementById('stickZone');
const stickBase = document.getElementById('stickBase');
const stickKnob = document.getElementById('stickKnob');
function stickStart(e) {
  const t = e.changedTouches ? e.changedTouches[0] : e;
  stick.active = true; stick.id = t.identifier ?? 'mouse';
  const r = stickBase.getBoundingClientRect();
  stick.cx = r.left + r.width / 2; stick.cy = r.top + r.height / 2;
  stickMove(t);
}
function stickMove(e) {
  if (!stick.active) return;
  const t = e.changedTouches ? [...e.changedTouches].find(x => x.identifier === stick.id) : e;
  if (!t) return;
  let dx = t.clientX - stick.cx, dy = t.clientY - stick.cy;
  const max = 46, d = Math.hypot(dx, dy);
  if (d > max) { dx = dx / d * max; dy = dy / d * max; }
  stick.x = dx / max; stick.y = dy / max;
  stickKnob.style.transform = `translate(${dx}px,${dy}px)`;
}
function stickEnd(e) {
  const t = e.changedTouches ? [...e.changedTouches].find(x => x.identifier === stick.id) : e;
  if (e.changedTouches && !t) return;
  stick.active = false; stick.x = 0; stick.y = 0;
  stickKnob.style.transform = 'translate(0,0)';
}
stickZone.addEventListener('touchstart', e => { e.preventDefault(); stickStart(e); }, { passive: false });
stickZone.addEventListener('touchmove', e => { e.preventDefault(); stickMove(e); }, { passive: false });
stickZone.addEventListener('touchend', stickEnd);
stickZone.addEventListener('touchcancel', stickEnd);
stickZone.addEventListener('mousedown', e => { e.preventDefault(); stickStart(e); });
window.addEventListener('mousemove', e => { if (stick.active && stick.id === 'mouse') stickMove(e); });
window.addEventListener('mouseup', () => { if (stick.id === 'mouse') stickEnd(); });

// ---- camera look: any drag outside the stick and the buttons turns the camera ----
const lookZone = document.getElementById('lookZone');
const lookIgnore = new Set();
function shouldIgnoreLook(target) {
  return !!(target.closest && target.closest('#stickZone, #weaponSlots, .btn, button, #rotFull'));
}
function touchById(list, id) { for (const t of list) if (t.identifier === id) return t; return null; }

document.addEventListener('touchstart', e => {
  if (!running) return;
  for (const t of e.changedTouches) {
    if (look.active) continue;
    if (shouldIgnoreLook(t.target)) continue;
    look.active = true; look.id = t.identifier;
    look.x = t.clientX; look.y = t.clientY;
  }
}, { passive: true });

document.addEventListener('touchmove', e => {
  if (!running || !look.active) return;
  const t = touchById(e.changedTouches, look.id);
  if (!t) return;
  const dx = t.clientX - look.x, dy = t.clientY - look.y;
  look.x = t.clientX; look.y = t.clientY;
  const sens = (scoped ? 0.0016 : 0.0042) * (window.__sens || 1);
  player.yaw -= dx * sens;
  player.pitch = clamp(player.pitch - dy * sens, -1.45, 1.45);
  e.preventDefault();
}, { passive: false });

function endLook(e) {
  if (look.active && !touchById(e.touches, look.id)) look.active = false;
}
document.addEventListener('touchend', endLook, { passive: true });
document.addEventListener('touchcancel', e => { look.active = false; }, { passive: true });

// desktop: drag with the mouse also turns the camera (when pointer lock is not active)
let mouseLook = false;
renderer.domElement.addEventListener('mousedown', e => { if (!isTouch && !document.pointerLockElement) { mouseLook = true; look.x = e.clientX; look.y = e.clientY; } });
window.addEventListener('mouseup', () => { mouseLook = false; });
window.addEventListener('mousemove', e => {
  if (!mouseLook) return;
  const dx = e.clientX - look.x, dy = e.clientY - look.y;
  look.x = e.clientX; look.y = e.clientY;
  player.yaw -= dx * 0.0035;
  player.pitch = clamp(player.pitch - dy * 0.0035, -1.45, 1.45);
});

// buttons
const fireBtn = document.getElementById('fireBtn');
const setFire = v => { firing = v; };
fireBtn.addEventListener('touchstart', e => { e.preventDefault(); setFire(true); }, { passive: false });
fireBtn.addEventListener('touchend', e => { e.preventDefault(); setFire(false); }, { passive: false });
fireBtn.addEventListener('touchcancel', () => setFire(false));
fireBtn.addEventListener('mousedown', () => setFire(true));
fireBtn.addEventListener('mouseup', () => setFire(false));
document.getElementById('camBtn').addEventListener('click', toggleCamera);
document.getElementById('jumpBtn').addEventListener('click', jump);
document.getElementById('proneBtn').addEventListener('click', toggleProne);
document.getElementById('smokeBtn').addEventListener('click', throwSmoke);
document.getElementById('reviveBtn').addEventListener('click', revive);
document.getElementById('reloadBtn').addEventListener('click', startReload);
document.getElementById('scopeBtn').addEventListener('click', () => {
  scoped = !scoped;
  document.getElementById('scopeBtn').classList.toggle('on', scoped);
  H.scope.classList.toggle('on', scoped && WEAPONS[weaponIdx].scope);
  H.crosshair.style.opacity = scoped ? 0 : 0.85;
  document.getElementById('scopeBtn').textContent = scoped ? 'إلغاء' : 'تصويب';
});
H.slots.forEach((s, i) => s.addEventListener('click', () => switchWeapon(i)));

function switchWeapon(i) {
  if (i === weaponIdx) return;
  weaponIdx = i; reloading = false; reloadTimer = 0; fireTimer = 0.35;
  vmModels.forEach((m, k) => m.visible = k === i);
  scoped = false;
  document.getElementById('scopeBtn').classList.remove('on');
  document.getElementById('scopeBtn').textContent = 'تصويب';
  H.scope.classList.remove('on');
  H.crosshair.style.opacity = 0.85;
  audio.reload('click');
  updateHUD();
}

const smokeClouds = [];
const smokeMat = new THREE.MeshBasicMaterial({ color: 0xdadada, transparent: true, opacity: 0.0, depthWrite: false });
const smokeGeo = new THREE.SphereGeometry(1, 12, 10);
function throwSmoke() {
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  const p = camera.position.clone().addScaledVector(dir, 0.7);
  const v = dir.clone().multiplyScalar(11);
  v.y += 3.6;
  const mesh = new THREE.Mesh(smokeGeo, smokeMat.clone());
  mesh.position.copy(p);
  mesh.scale.setScalar(0.3);
  scene.add(mesh);
  smokeClouds.push({ pos: p, vel: v, life: 0, landed: false, emit: 0, mesh });
  audio.reload('click');
  banner('قنبلة دخان', 700);
}

function updateSmoke(dt) {
  for (let i = smokeClouds.length - 1; i >= 0; i--) {
    const c = smokeClouds[i];
    c.life += dt;
    if (!c.landed) {
      c.vel.y -= 16 * dt;
      c.pos.addScaledVector(c.vel, dt);
      const gh = world.heightAt(c.pos.x, c.pos.z);
      if (c.pos.y <= gh + 0.25) { c.pos.y = gh + 0.25; c.landed = true; }
      c.mesh.position.copy(c.pos);
    } else {
      c.emit -= dt;
      if (c.emit <= 0) { c.emit = 0.045; effects.smokePuff(c.pos.x + (Math.random() - 0.5) * 2.0, c.pos.y + Math.random() * 1.2, c.pos.z + (Math.random() - 0.5) * 2.0, 1.1); }
      const grow = Math.min(2.2, 0.5 + c.life * 0.55);
      c.mesh.scale.setScalar(grow);
      c.mesh.material.opacity = Math.max(0, Math.min(0.32, c.life * 0.3)) * (c.life > 9 ? Math.max(0, (12 - c.life) / 3) : 1);
      // never let the cloud sphere swallow the camera (full-screen wash)
      c.mesh.visible = camera.position.distanceTo(c.mesh.position) > grow * 1.3;
      if (c.life > 12) { scene.remove(c.mesh); smokeClouds.splice(i, 1); }
    }
  }
}

function jump() {
  if (player.prone) { toggleProne(); return; }
  if (player.airborne) return;
  // vault: low cover right in front (crate, sandbag wall, trench rim)
  const feet = player.pos.y;
  const ob = world.obstacleAhead ? world.obstacleAhead(player.pos.x, player.pos.z, player.yaw, 1.4, feet) : null;
  if (ob && ob.h - feet > 0.3 && ob.h - feet < 1.75) {
    const rise = Math.max(1.5, ob.h - feet + 0.75);
    player.velY = Math.sqrt(2 * 17 * rise);
    player.vaultTimer = 0.62;
    const fwd = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    player.vel.x = fwd.x * 6.4; player.vel.z = fwd.z * 6.4;
    player.airborne = true;
    banner('تخطي', 600);
    audio.play('step2', { vol: 0.4, rate: 0.9 });
    return;
  }
  player.velY = 5.4; player.airborne = true;
  audio.play('step2', { vol: 0.25, rate: 1.2 });
}

function toggleProne() {
  player.prone = !player.prone;
  document.getElementById('proneBtn').classList.toggle('on', player.prone);
  banner(player.prone ? 'نوم' : 'وقوف', 700);
  if (playerModel) playerModel.play(player.prone ? 'Idle' : 'Idle', 0.2);
}

function startReload() {
  const w = WEAPONS[weaponIdx], st = weaponState[weaponIdx];
  if (reloading || st.mag === w.mag || st.reserve <= 0) return;
  reloading = true; reloadTimer = w.reloadTime;
  audio.reload('out');
  setTimeout(() => audio.reload(w.id === 'sniper' ? 'bolt' : 'in'), w.reloadTime * 500);
  updateHUD();
}

// ---------------------------------------------------------------- firing
const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
function fire() {
  const w = WEAPONS[weaponIdx], st = weaponState[weaponIdx];
  if (reloading) return;
  if (st.mag <= 0) { audio.empty(); fireTimer = 0.25; if (st.reserve > 0) startReload(); return; }
  st.mag--; fireTimer = w.auto ? 60 / w.rpm : 60 / w.rpm;
  updateHUD();

  // camera direction with spread
  camera.getWorldDirection(tmpV);
  const spread = w.spread * (player.speed > 1 ? 2.2 : 1) + (scoped ? -w.spread * 0.6 : 0);
  const dir = tmpV.clone();
  dir.x += (Math.random() - 0.5) * spread * 2;
  dir.y += (Math.random() - 0.5) * spread * 2;
  dir.z += (Math.random() - 0.5) * spread * 2;
  dir.normalize();

  const muzzle = camera.localToWorld(new THREE.Vector3(0.19, -0.18, -1.15));
  bullets.fire(muzzle, dir, w, 'player');
  effects.muzzle(muzzle);
  effects.ejectShell(camera.localToWorld(new THREE.Vector3(0.19, -0.16, -0.62)), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0));
  audio.play(w.sound, { vol: w.id === 'sniper' ? 0.95 : 0.75, rate: 0.96 + Math.random() * 0.08 });

  // recoil
  const kick = w.recoil * (scoped ? 0.7 : 1);
  player.recoilPitch += kick * 0.016;
  player.recoilYaw += (Math.random() - 0.5) * kick * 0.01;
  player.trauma = Math.min(1, player.trauma + (w.id === 'sniper' ? 0.35 : 0.1));

  // no barrel smoke in the player's sightline (it washed out the view)
}

// ---------------------------------------------------------------- loop
let last = performance.now(), acc = 0, frames = 0, fpsAvg = 60, lowFpsTime = 0, quality = 1;
const clock = new THREE.Clock();

function updatePlayer(dt) {
  const fwd = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) mz += 1;
  if (keys.KeyS || keys.ArrowDown) mz -= 1;
  if (keys.KeyA) mx -= 1;
  if (keys.KeyD) mx += 1;
  if (stick.active) { mx += stick.x; mz -= stick.y; }
  if (player.downed) { mx = 0; mz = 0; }
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  const sprint = keys.sprint && mz > 0 && !player.prone ? 1.5 : 1;
  const speedBase = player.prone ? 1.25 : (scoped ? 1.9 : 4.6) * sprint;
  const wish = new THREE.Vector3(fwd.x * mz + right.x * mx, 0, fwd.z * mz + right.z * mx).multiplyScalar(speedBase);
  if (!(player.vaultTimer > 0)) {
    player.vel.x = lerp(player.vel.x, wish.x, 1 - Math.pow(0.0008, dt));
    player.vel.z = lerp(player.vel.z, wish.z, 1 - Math.pow(0.0008, dt));
  }
  player.pos.x += player.vel.x * dt;
  player.pos.z += player.vel.z * dt;
  if (player.vaultTimer > 0) player.vaultTimer -= dt;
  if (!(player.vaultTimer > 0)) {
    const c = world.collide(player.pos.x, player.pos.z, 0.34);
    player.pos.x = c.x; player.pos.z = c.z;
  }

  const gh = world.heightAt(player.pos.x, player.pos.z);
  // vertical: gravity, jumping, landing
  if (player.airborne) {
    player.velY -= 17 * dt;
    player.pos.y += player.velY * dt;
    if (player.pos.y <= gh) { player.pos.y = gh; player.velY = 0; player.airborne = false; player.trauma = Math.min(1, player.trauma + 0.12); }
  } else {
    player.pos.y = lerp(player.pos.y, gh, 1 - Math.pow(0.0001, dt));
    if (gh < player.pos.y - 0.9) { player.airborne = true; player.velY = 0; }
  }
  player.speed = Math.hypot(player.vel.x, player.vel.z);

  // head bob
  const moving = player.speed > 0.6;
  player.bob += dt * (moving ? player.speed * 2.1 : 0);
  const bobY = moving ? Math.sin(player.bob * 2) * 0.035 : 0;
  const bobX = moving ? Math.cos(player.bob) * 0.028 : 0;
  const bobRoll = moving ? Math.sin(player.bob) * 0.012 : 0;

  // footstep sounds
  if (moving) {
    const prevStep = Math.floor(player.bob / Math.PI);
    if (prevStep !== player._lastStep) {
      player._lastStep = prevStep;
      const n = ['step1', 'step2', 'step3'][Math.floor(Math.random() * 3)];
      audio.play(n, { vol: 0.28, rate: 0.9 + Math.random() * 0.2 });
    }
  }

  // camera transform with shake + recoil
  player.trauma = Math.max(0, player.trauma - dt * 1.6);
  const sh = player.trauma * player.trauma;
  const t = performance.now() * 0.001;
  const shakePitch = (Math.sin(t * 41.3) * 0.5 + Math.sin(t * 23.7) * 0.5) * sh * 0.09;
  const shakeYaw = (Math.sin(t * 37.1) * 0.5 + Math.sin(t * 19.3) * 0.5) * sh * 0.09;
  const shakeRoll = Math.sin(t * 29.7) * sh * 0.05;

  player.recoilPitch = lerp(player.recoilPitch, 0, 1 - Math.pow(0.02, dt));
  player.recoilYaw = lerp(player.recoilYaw, 0, 1 - Math.pow(0.02, dt));

  const camYaw = player.yaw + player.recoilYaw + shakeYaw;
  const camPitch = player.pitch + player.recoilPitch + shakePitch;
  if (camMode === 1 && playerModel) {
    // third person: pivot behind the shoulder, pulled in if something blocks the view
    const pivot = new THREE.Vector3(player.pos.x, player.pos.y + 1.55, player.pos.z);
    const back = new THREE.Vector3(Math.sin(camYaw), 0, Math.cos(camYaw));
    const dist = 3.4;
    const hit = world.raycastWorld(pivot, back, dist);
    const use = Math.max(2.0, Math.min(dist, hit - 0.4));
    camera.position.set(pivot.x + back.x * use, pivot.y + 0.45 - Math.sin(camPitch) * use * 0.8, pivot.z + back.z * use);
    camera.rotation.set(camPitch, camYaw, bobRoll + shakeRoll);
    playerModel.holder.position.copy(player.pos);
    playerModel.holder.rotation.y = camYaw + Math.PI;
    playerModel.mixer.update(dt);
    if (playerModel.poseAim) playerModel.poseAim(1, 0);
    if (player.speed > 3.2) playerModel.play('Run', 0.2, 1.0);
    else if (player.speed > 0.5) playerModel.play('Walk', 0.25, 0.9);
    else playerModel.play('Idle', 0.3);
  } else {
    const eye = player.prone ? 0.62 : 1.62;
    camera.position.set(player.pos.x + bobX * 0.4, player.pos.y + eye + bobY, player.pos.z);
    camera.rotation.set(camPitch, camYaw, bobRoll + shakeRoll);
  }

  // viewmodel sway
  vm.visible = camMode === 0;
  if (playerModel) playerModel.holder.visible = camMode === 1;
  if (camMode === 0) { vm.position.set(bobX * 0.35, bobY * 0.5, 0); }
  vm.rotation.z = -bobRoll * 1.4;
  vm.rotation.x = lerp(vm.rotation.x, (reloading ? 0.55 : 0) + player.recoilPitch * 0.9, 1 - Math.pow(0.001, dt));

  // fov / zoom
  const targetFov = 76 / (scoped ? WEAPONS[weaponIdx].zoom : 1);
  camera.fov = lerp(camera.fov, targetFov, 1 - Math.pow(0.0005, dt));
  camera.updateProjectionMatrix();

  // regen
  if (player.alive) {
    player.regenTimer -= dt;
    if (player.regenTimer <= 0 && player.health < 100) {
      player.health = Math.min(100, player.health + dt * 7);
      updateHUD();
    }
  }
  if (player.hurtTimer > 0) {
    player.hurtTimer -= dt;
    if (player.hurtTimer <= 0) H.vignette.style.opacity = Math.min(0.5, (100 - player.health) / 220);
  }
}

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, clock.getDelta());
  if (!running) { renderer.render(scene, camera); return; }

  if (player.invuln > 0) player.invuln -= dt;
  if (player.downed) {
    player.downTimer -= dt;
    H.reviveBtn.textContent = 'إحياء (' + Math.max(0, Math.ceil(player.downTimer)) + ')';
    if (player.downTimer <= 0) { player.medkits = 0; die(); }
  }
  updatePlayer(dt);

  // firing
  fireTimer -= dt;
  const w = WEAPONS[weaponIdx];
  if (firing && fireTimer <= 0) {
    if (w.auto) fire();
    else if (!semiLock) { fire(); semiLock = true; }
  }
  if (!firing) semiLock = false;

  if (reloading) {
    reloadTimer -= dt;
    if (reloadTimer <= 0) {
      const st = weaponState[weaponIdx];
      const need = WEAPONS[weaponIdx].mag - st.mag;
      const take = Math.min(need, st.reserve);
      st.mag += take; st.reserve -= take;
      reloading = false;
      updateHUD();
    }
  }

  bullets.update(dt, bots.list, player, damagePlayer);
  bots.update(dt, player, damagePlayer);
  effects.update(dt);
  updateSmoke(dt);

  // sun follows player for tight shadow map
  world.sun.position.set(player.pos.x - 72, 44, player.pos.z + 40);
  world.sun.target.position.set(player.pos.x, 0, player.pos.z);
  world.sun.target.updateMatrixWorld();

  // dust drift
  const dp = world.dust.geometry.attributes.position;
  for (let i = 0; i < dp.count; i += 3) {
    let y = dp.getY(i) + Math.sin(performance.now() * 0.0002 + i) * 0.004;
    if (y > 18) y = 0.5;
    dp.setY(i, y);
  }
  dp.needsUpdate = true;

  renderer.render(scene, camera);

  // fps + adaptive quality
  frames++;
  acc += dt;
  if (acc > 0.5) {
    fpsAvg = frames / acc;
    H.fps.textContent = Math.round(fpsAvg) + ' fps';
    frames = 0; acc = 0;
    if (fpsAvg < 42) { lowFpsTime += 0.5; } else lowFpsTime = 0;
    if (lowFpsTime > 4 && quality === 1) {
      quality = 0.6;
      renderer.setPixelRatio(Math.min(1, window.devicePixelRatio || 1) * 0.8);
      renderer.shadowMap.enabled = false;
      world.sun.castShadow = false;
      scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
    }
  }
}

// ---------------------------------------------------------------- boot
function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 250));

function applyPreset(name) {
  const p = PRESETS[name] || PRESETS.medium;
  settings.quality = name;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, p.pixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = p.shadows;
  world.sun.castShadow = p.shadows;
  if (p.shadows) world.setShadowSize(p.shadowMap);
  world.setTreeDensity(p.trees);
  world.setFog(p.fog);
  world.setDust(p.dust);
  bots.setActiveCount(p.bots);
}

function toggleCamera() {
  camMode = camMode ? 0 : 1;
  vm.visible = camMode === 0;
  if (playerModel) playerModel.holder.visible = camMode === 1;
  if (playerModel) playerModel.holder.visible = camMode === 1;
  const b = document.getElementById('camBtn');
  if (b) b.classList.toggle('on', camMode === 1);
  banner(camMode ? 'منظور تالت' : 'منظور أول', 800);
}

async function boot() {
  H.loadFill.style.width = '20%'; H.loadTxt.textContent = '٢٥٪';
  // licensed props + gun models first, so the world and the soldiers can use them
  try {
    const [props, guns] = await Promise.all([loadProps(), loadGuns()]);
    GUNS = guns;
    world.applyProps(props);
    rebuildViewModels();
  } catch (e) { console.warn('props/guns failed: ' + (e && e.message ? e.message : String(e))); }
  H.loadFill.style.width = '35%'; H.loadTxt.textContent = '٤٥٪';
  try {
    await loadSoldier('models/soldier.glb');
    const gun = GUNS.rifle || null;
    bots.attachModels((tint) => createSoldier({ tint, height: 1.82, gun }));
    playerModel = createSoldier({ tint: 0xb9b39c, height: 1.82, gun });
    if (playerModel) {
      playerModel.holder.visible = false;
      scene.add(playerModel.holder);
    }
  } catch (e) { console.warn('soldier model failed', e); }

  loadSettings();
  if (settings.autoQuality) {
    const d = detectQuality();
    settings.quality = d.quality;
    saveSettings();
    const info = document.getElementById('gpuInfo');
    if (info) info.textContent = `كشف تلقائي: ${PRESETS[d.quality].label} · كروت ${d.cores} · رام ${d.mem}GB · ${d.gpu.slice(0, 42)}`;
  }
  applyPreset(settings.quality);
  initSettingsUI(applyPreset);
  applyButtonScale(settings.buttonScale);
  window.__sens = settings.sensitivity;
  await audio.init(p => {
    H.loadFill.style.width = (35 + p * 60) + '%';
    H.loadTxt.textContent = Math.round(35 + p * 60) + '٪';
  });
  H.loadFill.style.width = '100%'; H.loadTxt.textContent = '١٠٠٪';
  H.loading.classList.add('hidden');
  H.start.classList.remove('hidden');
  // warm up shaders
  renderer.compile(scene, camera);
  tick();
}

async function goFullscreenLandscape() {
  try {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
  } catch (e) {}
  try {
    if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape');
  } catch (e) {}
  setTimeout(resize, 300);
}

function startGame() {
  goFullscreenLandscape();
  H.start.classList.add('hidden');
  H.hud.classList.remove('hidden');
  H.controls.classList.remove('hidden');
  vmModels[weaponIdx].visible = true;
  audio.resume();
  running = true;
  updateHUD();
  banner('ادخل الغابة', 1200);
  if (!isTouch) renderer.domElement.requestPointerLock();
}

document.getElementById('settingsApply').addEventListener('click', () => document.getElementById('settingsPanel').classList.add('hidden'));
document.getElementById('startBtn').addEventListener('click', startGame);
document.getElementById('startBtn2').addEventListener('click', () => { goFullscreenLandscape(); restart(); if (!isTouch) renderer.domElement.requestPointerLock(); });
document.getElementById('rotFull').addEventListener('click', goFullscreenLandscape);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { firing = false; }
  else { clock.getDelta(); }
});

window.__dbg = {
  fire: () => fire(),
  state: () => ({ running, weaponIdx, ammo: weaponState[weaponIdx].mag, health: player.health, kills: player.kills, bots: bots.list.map(b => ({ hp: b.hp, alive: b.alive, x: +b.pos.x.toFixed(1), z: +b.pos.z.toFixed(1) })) }),
  aimAt: (i) => { const b = bots.list[i]; if (!b) return; const dx = b.pos.x - player.pos.x, dz = b.pos.z - player.pos.z; player.yaw = Math.atan2(-dx, -dz); player.pitch = Math.atan2((b.pos.y + 1.25) - (player.pos.y + 1.62), Math.hypot(dx, dz)); },
  teleport: (x, z) => { player.pos.set(x, world.heightAt(x, z), z); },
  weapon: (i) => switchWeapon(i),
  vm: (v) => { vm.visible = v; },
  rayBot: (i) => { const b = bots.list[i]; const o = camera.position.clone(); const d = new THREE.Vector3(); camera.getWorldDirection(d);
    const r = b.rayHit(o, d, 120); const w = world.raycastWorld(o, d, 120);
    return { bot: r, world: w, dist: +b.pos.distanceTo(player.pos).toFixed(1), camY: +o.y.toFixed(2), botY: +b.pos.y.toFixed(2) }; },
  bullets: () => bullets.list.length,
  diag: () => bullets.diag,
  hurt: (n) => damagePlayer(n),
  revive: () => revive(),
  crates: () => world.crates.map(c => ({ x: +c.x.toFixed(2), y: +c.y.toFixed(2), z: +c.z.toFixed(2), s: +c.s.toFixed(2), alive: c.alive, hp: Math.round(c.hp) })),
  ppos: () => ({ x: +player.pos.x.toFixed(2), y: +player.pos.y.toFixed(2), z: +player.pos.z.toFixed(2), vault: +(player.vaultTimer||0).toFixed(2), vy: +(player.velY||0).toFixed(2), air: !!player.airborne, vx: +player.vel.x.toFixed(2) }),
  botModelInfo: (i) => { const b = bots.list[i]; if (!b || !b.model) return { model: false };
    const box = new THREE.Box3().setFromObject(b.model.holder);
    const sz = new THREE.Vector3(); box.getSize(sz);
    return { model: true, h: +sz.y.toFixed(2), minY: +box.min.y.toFixed(2), botY: +b.pos.y.toFixed(2), topY: +box.max.y.toFixed(2), vis: b.group.visible }; },
  setView: (y, p) => { player.yaw = y; player.pitch = p; },
  camMode: () => camMode,
  modelDebug: () => modelDebug(),
  tpInfo: () => { if (!playerModel) return null; const box = new THREE.Box3().setFromObject(playerModel.holder); const sz = new THREE.Vector3(); box.getSize(sz);
    return { holderY: +playerModel.holder.position.y.toFixed(2), minY: +box.min.y.toFixed(2), maxY: +box.max.y.toFixed(2), h: +sz.y.toFixed(2), visible: playerModel.holder.visible, cam: camera.position.toArray().map(v=>+v.toFixed(2)), playerY: +player.pos.y.toFixed(2) }; },
  yawv: () => +player.yaw.toFixed(3),
  pitchv: () => +player.pitch.toFixed(3),
  yaw: (v) => { player.yaw = v; },
  toggleCam: () => toggleCamera(),
  botPos: (i) => { const b = bots.list[i]; return b ? { x: +b.pos.x.toFixed(1), y: +b.pos.y.toFixed(2), z: +b.pos.z.toFixed(1), state: b.state, aim: (b.model && b.model.aimAmount) ? +b.model.aimAmount().toFixed(2) : -1 } : null; },
  muzzle: (i) => { const b = bots.list[i]; if (!b || !b.model || !b.model.muzzleWorld) return null; const v = b.model.muzzleWorld(new THREE.Vector3()); return { x: +v.x.toFixed(2), y: +v.y.toFixed(2), z: +v.z.toFixed(2), distFromBot: +Math.hypot(v.x - b.pos.x, v.z - b.pos.z).toFixed(2) }; },
  props: () => ({ trees: world.propSets.trees.reduce((a, s) => a + s.count, 0), rocks: world.propSets.rocks.reduce((a, s) => a + s.count, 0), bushes: world.propSets.bushes.reduce((a, s) => a + s.count, 0), crates: world.propSets.crates ? 'glb' : 'cube', guns: Object.keys(GUNS), vm: vmModels.length }),
  vmLight: (i) => { vmLight.intensity = i; return i; },
  setGun: async (url, len) => { const t = await gunTemplate(url, { length: len || 0.95 }); GUNS.rifle = t; GUNS.smg = t; rebuildViewModels(); return t.size; },
  vmTune: (o) => { const m = vmModels[weaponIdx]; if (!m) return null; const g = m.children[0]; if (!g) return null;
    if (o.ry !== undefined) g.rotation.y = o.ry; if (o.rx !== undefined) g.rotation.x = o.rx; if (o.rz !== undefined) g.rotation.z = o.rz;
    if (o.x !== undefined) g.position.x = o.x; if (o.y !== undefined) g.position.y = o.y; if (o.z !== undefined) g.position.z = o.z;
    if (o.s !== undefined) g.scale.setScalar(o.s); return { ry: +g.rotation.y.toFixed(2), rx: +g.rotation.x.toFixed(2), x: +g.position.x.toFixed(2), y: +g.position.y.toFixed(2), z: +g.position.z.toFixed(2), s: +g.scale.x.toFixed(2) }; },
  scope: () => document.getElementById('scopeBtn').click()
};
boot();
