import * as THREE from 'three';
import { instancedSet } from './props.js';

// ---------- helpers ----------
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);

// trench network (polyline segments in xz)
const TRENCH_PATHS = [
  [[-30, -62], [-30, -12], [-13, 9], [-13, 54]],
  [[17, -58], [17, -22], [35, -1], [35, 46]],
  [[-30, -12], [17, -22]],
  [[-13, 9], [17, -22]],
  [[-6, 34], [12, 34]]
];
let SEGS = [];
function buildSegs(paths) {
  SEGS = [];
  for (const path of paths) {
    for (let i = 0; i < path.length - 1; i++) {
      const [x1, z1] = path[i], [x2, z2] = path[i + 1];
      SEGS.push({ x1, z1, x2, z2, len: Math.hypot(x2 - x1, z2 - z1), ang: Math.atan2(z2 - z1, x2 - x1) });
    }
  }
}
buildSegs(TRENCH_PATHS);
const TW = 2.1;          // trench half width
const TDEPTH = 1.75;

function distToTrench(x, z) {
  let best = 1e9;
  for (const s of SEGS) {
    const dx = s.x2 - s.x1, dz = s.z2 - s.z1;
    const l2 = dx * dx + dz * dz;
    let t = ((x - s.x1) * dx + (z - s.z1) * dz) / l2;
    t = clamp(t, 0, 1);
    const px = s.x1 + dx * t, pz = s.z1 + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) best = d;
  }
  return best;
}

function baseHeight(x, z) {
  return 0.55 * Math.sin(x * 0.052) * Math.cos(z * 0.047) + 0.28 * Math.sin(x * 0.11 + z * 0.07) + 0.14 * Math.cos(z * 0.19 - x * 0.05);
}

export function heightAt(x, z) {
  const d = distToTrench(x, z);
  const inT = 1 - smoothstep(TW, TW + 1.6, d);
  return baseHeight(x, z) - TDEPTH * inT;
}

// ---------- world build ----------
const TL = new THREE.TextureLoader();
function loadTex(name, rx, ry, srgb) {
  const t = TL.load('tex/' + name);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createWorld(scene, cfg = {}) {
  const group = new THREE.Group();
  if (cfg.trenchPaths) buildSegs(cfg.trenchPaths);
  const HALF = (cfg.size || 176) / 2;
  const TREE_TARGET = cfg.trees || 430;
  scene.add(group);

  const solids = { circles: [], boxes: [] };   // circles: {x,z,r,h}; boxes: {minx,maxx,minz,maxz,h}

  // --- ground ---
  const GS = HALF * 2, GN = cfg.size && cfg.size < 100 ? 120 : 176;
  const gGeo = new THREE.PlaneGeometry(GS, GS, GN, GN);
  gGeo.rotateX(-Math.PI / 2);
  const pos = gGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color(0x5f6b4c), cGrass2 = new THREE.Color(0x747c5e),
        cDirt = new THREE.Color(0x605345), cDark = new THREE.Color(0x40392f);
  const tmpC = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    const d = distToTrench(x, z);
    const dirt = 1 - smoothstep(TW * 0.7, TW + 2.2, d);
    const n = (Math.sin(x * 0.7) * Math.cos(z * 0.63) + 1) * 0.5;
    tmpC.copy(cGrass).lerp(cGrass2, n);
    tmpC.lerp(cDirt, dirt * 0.92);
    if (h < -0.9) tmpC.lerp(cDark, 0.55);
    colors[i * 3] = tmpC.r; colors[i * 3 + 1] = tmpC.g; colors[i * 3 + 2] = tmpC.b;
  }
  gGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  gGeo.computeVertexNormals();
  const grassMap = loadTex('Grass005_Color.jpg', 46, 46, true);
  const grassNrm = loadTex('Grass005_NormalGL.jpg', 46, 46, false);
  const grassRgh = loadTex('Grass005_Roughness.jpg', 46, 46, false);
  const ground = new THREE.Mesh(gGeo, new THREE.MeshLambertMaterial({ vertexColors: true, map: grassMap }));
  ground.receiveShadow = true;
  group.add(ground);

  // --- trench walls + sandbags ---
  const wallMat = new THREE.MeshLambertMaterial({ color: 0x5a4732 });
  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  const wallCount = SEGS.length * 2;
  const walls = new THREE.InstancedMesh(wallGeo, wallMat, wallCount);
  walls.castShadow = true; walls.receiveShadow = true;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  let wi = 0;
  const bagGeo = new THREE.BoxGeometry(0.52, 0.3, 0.34);
  const bagMat = new THREE.MeshLambertMaterial({ color: 0x7d6d4e });
  const bagList = [];
  for (const s of SEGS) {
    for (const side of [-1, 1]) {
      const mx = (s.x1 + s.x2) / 2 + Math.cos(s.ang + Math.PI / 2) * TW * side;
      const mz = (s.z1 + s.z2) / 2 + Math.sin(s.ang + Math.PI / 2) * TW * side;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -s.ang);
      m4.compose(v3.set(mx, baseHeight(mx, mz) - TDEPTH * 0.35, mz), q, sc.set(s.len, TDEPTH + 0.75, 0.42));
      walls.setMatrixAt(wi++, m4);
      // sandbags along the rim
      const n = Math.floor(s.len / 0.56);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const bx = s.x1 + (s.x2 - s.x1) * t + Math.cos(s.ang + Math.PI / 2) * (TW + 0.22) * side;
        const bz = s.z1 + (s.z2 - s.z1) * t + Math.sin(s.ang + Math.PI / 2) * (TW + 0.22) * side;
        bagList.push({ x: bx, z: bz, y: baseHeight(bx, bz) + 0.16, ang: -s.ang + rand(-0.1, 0.1) });
        if (Math.random() < 0.55) bagList.push({ x: bx, z: bz, y: baseHeight(bx, bz) + 0.44, ang: -s.ang + rand(-0.14, 0.14) });
      }
    }
  }
  walls.instanceMatrix.needsUpdate = true;
  group.add(walls);

  const bags = new THREE.InstancedMesh(bagGeo, bagMat, bagList.length);
  bags.castShadow = true; bags.receiveShadow = true;
  bagList.forEach((b, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.ang);
    m4.compose(v3.set(b.x, b.y, b.z), q, sc.set(1, 1, 1));
    bags.setMatrixAt(i, m4);
  });
  bags.instanceMatrix.needsUpdate = true;
  group.add(bags);
  // trench walls act as cover: register as solids (two boxes per segment)
  for (const s of SEGS) {
    for (const side of [-1, 1]) {
      const mx = (s.x1 + s.x2) / 2 + Math.cos(s.ang + Math.PI / 2) * TW * side;
      const mz = (s.z1 + s.z2) / 2 + Math.sin(s.ang + Math.PI / 2) * TW * side;
      const hx = Math.abs(Math.cos(s.ang)) * s.len / 2 + Math.abs(Math.sin(s.ang)) * 0.18;
      const hz = Math.abs(Math.sin(s.ang)) * s.len / 2 + Math.abs(Math.cos(s.ang)) * 0.18;
      solids.boxes.push({ minx: mx - hx, maxx: mx + hx, minz: mz - hz, maxz: mz + hz, h: baseHeight(mx, mz) + 0.55, y0: baseHeight(mx, mz) - TDEPTH });
    }
  }

  // --- log rails on the trench rim ---
  const logGeo = new THREE.CylinderGeometry(0.13, 0.15, 1, 7);
  logGeo.rotateZ(Math.PI / 2);
  const logMat = new THREE.MeshLambertMaterial({ map: loadTex('Bark012_Color.jpg', 3, 1, true), color: 0xa79c86 });
  const logCount = SEGS.length * 2 * 3;
  const logs = new THREE.InstancedMesh(logGeo, logMat, logCount);
  logs.castShadow = true;
  let logi = 0;
  for (const s2 of SEGS) {
    for (const side of [-1, 1]) {
      const n = Math.max(1, Math.round(s2.len / 3.2));
      for (let i = 0; i < n && logi < logCount; i++) {
        const t = (i + 0.5) / n;
        const lx = s2.x1 + (s2.x2 - s2.x1) * t + Math.cos(s2.ang + Math.PI / 2) * (TW + 0.05) * side;
        const lz = s2.z1 + (s2.z2 - s2.z1) * t + Math.sin(s2.ang + Math.PI / 2) * (TW + 0.05) * side;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -s2.ang);
        m4.compose(v3.set(lx, baseHeight(lx, lz) + 0.32, lz), q, sc.set(s2.len / n * 0.95, 1, 1));
        logs.setMatrixAt(logi++, m4);
      }
    }
  }
  logs.count = logi;
  logs.instanceMatrix.needsUpdate = true;
  group.add(logs);

  // --- trees ---
  const TREES = TREE_TARGET;
  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.36, 6.4, 6);
  trunkGeo.translate(0, 3.2, 0);
  const trunkMat = new THREE.MeshLambertMaterial({ map: loadTex('Bark012_Color.jpg', 2, 3, true), color: 0xc8bda8 });
  const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, TREES);
  trunkMesh.castShadow = true;
  const coneGeo = new THREE.ConeGeometry(1.9, 5.2, 7);
  coneGeo.translate(0, 2.6, 0);
  const leafMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const leafMesh = new THREE.InstancedMesh(coneGeo, leafMat, TREES * 3);
  leafMesh.castShadow = true;
  let ti = 0, li = 0;
  const tmpLeaf = new THREE.Color();
  const treePts = [];
  let guard = 0;
  while (ti < TREES && guard++ < 20000) {
    const x = rand(-HALF + 2, HALF - 2), z = rand(-HALF + 2, HALF - 2);
    if (Math.hypot(x, z) < 9) continue;                 // spawn clearing
    const d = distToTrench(x, z);
    if (d < TW + 3.2) continue;                          // keep trenches clear
    if (cfg.buildings && cfg.buildings.some(b => Math.abs(x - b.x) < b.w / 2 + 4 && Math.abs(z - b.z) < b.d / 2 + 4)) continue;
    let ok = true;
    for (const p of treePts) { if (Math.hypot(p.x - x, p.z - z) < 3.1) { ok = false; break; } }
    if (!ok) continue;
    const y = baseHeight(x, z);
    const s = rand(0.72, 1.28);
    treePts.push({ x, z, s, y });
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(0, 6.28));
    m4.compose(v3.set(x, y - 0.2, z), q, sc.set(s, s * rand(0.9, 1.25), s));
    trunkMesh.setMatrixAt(ti, m4);
    solids.circles.push({ x, z, r: 0.36 * s, h: y + 5.5 * s });
    for (let k = 0; k < 3; k++) {
      const cs = s * (1 - k * 0.26);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(0, 6.28));
      m4.compose(v3.set(x + rand(-0.2, 0.2), y + 3.1 * s + k * 1.9 * s, z + rand(-0.2, 0.2)), q, sc.set(cs, cs, cs));
      leafMesh.setColorAt(li, tmpLeaf.setHSL(0.27 + Math.random() * 0.04, 0.32 + Math.random() * 0.12, 0.22 + Math.random() * 0.1));
      leafMesh.setMatrixAt(li++, m4);
    }
    ti++;
  }
  trunkMesh.instanceMatrix.needsUpdate = true;
  leafMesh.instanceMatrix.needsUpdate = true;
  if (leafMesh.instanceColor) leafMesh.instanceColor.needsUpdate = true;
  group.add(trunkMesh, leafMesh);

  // --- bushes / undergrowth ---
  const bushGeo = new THREE.ConeGeometry(1.05, 1.5, 6);
  const bushMesh = new THREE.InstancedMesh(bushGeo, new THREE.MeshLambertMaterial({ color: 0x3d5233, flatShading: true }), 340);
  const bushPts = [];
  let bi = 0;
  for (let i = 0; i < 340; i++) {
    let x, z, tries = 0;
    do { x = rand(-HALF + 2, HALF - 2); z = rand(-HALF + 2, HALF - 2); tries++; } while (tries < 60 && (distToTrench(x, z) < TW + 1.2 || Math.hypot(x, z) < 6));
    const y = baseHeight(x, z);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(0, 6.28));
    const s = rand(0.6, 1.5);
    m4.compose(v3.set(x, y + 0.5 * s, z), q, sc.set(s, s, s));
    bushMesh.setMatrixAt(bi++, m4);
    bushPts.push({ x, y, z, s, ry: rand(0, 6.28) });
  }
  bushMesh.instanceMatrix.needsUpdate = true;
  group.add(bushMesh);

  // --- props: crates, barrels, rocks, concrete blocks ---
  const crateGeo = new THREE.BoxGeometry(1, 1, 1);
  const crateMat = new THREE.MeshLambertMaterial({ color: 0x7a5c33 });
  const crates = new THREE.InstancedMesh(crateGeo, crateMat, 46);
  crates.castShadow = true; crates.receiveShadow = true;
  let ci = 0;
  const crateList = [];
  for (let i = 0; i < 46; i++) {
    let x, z, tries = 0;
    do { x = rand(-HALF + 6, HALF - 6); z = rand(-HALF + 6, HALF - 6); tries++; } while (tries < 80 && (distToTrench(x, z) < TW + 0.9 || Math.hypot(x, z) < 7));
    const y = baseHeight(x, z);
    const s = rand(0.85, 1.25);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(-0.4, 0.4));
    m4.compose(v3.set(x, y + s * 0.5, z), q, sc.set(s, s, s));
    const box = { minx: x - s * 0.62, maxx: x + s * 0.62, minz: z - s * 0.62, maxz: z + s * 0.62, h: y + s, y0: y };
    solids.boxes.push(box);
    crateList.push({ i: ci, x, z, s, y, ry: rand(-0.4, 0.4), box, hp: 48, alive: true });
    crates.setMatrixAt(ci++, m4);
  }
  crates.instanceMatrix.needsUpdate = true;
  group.add(crates);

  const barrelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.05, 10);
  const barrels = new THREE.InstancedMesh(barrelGeo, new THREE.MeshLambertMaterial({ color: 0x5c5a44 }), 30);
  barrels.castShadow = true;
  for (let i = 0; i < 30; i++) {
    let x, z, tries = 0;
    do { x = rand(-HALF + 5, HALF - 5); z = rand(-HALF + 5, HALF - 5); tries++; } while (tries < 80 && (distToTrench(x, z) < TW + 0.8 || Math.hypot(x, z) < 7));
    const y = baseHeight(x, z);
    m4.compose(v3.set(x, y + 0.52, z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(0, 6)), sc.set(1, 1, 1));
    barrels.setMatrixAt(i, m4);
    solids.circles.push({ x, z, r: 0.45, h: y + 1.05 });
  }
  barrels.instanceMatrix.needsUpdate = true;
  group.add(barrels);

  const rockGeo = new THREE.IcosahedronGeometry(0.8, 0);
  const rockMat = new THREE.MeshLambertMaterial({ map: loadTex('Rock030_Color.jpg', 1, 1, true), color: 0xbdb9ad, flatShading: true });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 60);
  const rockPts = [];
  rocks.castShadow = true; rocks.receiveShadow = true;
  for (let i = 0; i < 60; i++) {
    let x, z, tries = 0;
    do { x = rand(-HALF + 3, HALF - 3); z = rand(-HALF + 3, HALF - 3); tries++; } while (tries < 80 && Math.hypot(x, z) < 6);
    const y = baseHeight(x, z);
    const s = rand(0.5, 1.4);
    q.setFromEuler(new THREE.Euler(rand(0, 3), rand(0, 6), rand(0, 3)));
    m4.compose(v3.set(x, y + s * 0.35, z), q, sc.set(s, s * 0.8, s));
    rocks.setMatrixAt(i, m4);
    rockPts.push({ x, y, z, s, ry: rand(0, 6.28) });
    solids.circles.push({ x, z, r: s * 0.7, h: y + s * 0.9 });
  }
  rocks.instanceMatrix.needsUpdate = true;
  group.add(rocks);

  // --- buildings (arena) ---
  if (cfg.buildings) {
    const concrete = new THREE.MeshLambertMaterial({ map: loadTex('Rock030_Color.jpg', 3, 2, true), color: 0xd8d2c6 });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x55524a });
    const doorMat = new THREE.MeshLambertMaterial({ color: 0x3a352c });
    for (const b of cfg.buildings) {
      const y0 = baseHeight(b.x, b.z);
      const t = 0.4;                       // wall thickness
      const H = b.h;
      const addWall = (cx, cz, w, d) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, H, d), concrete);
        m.position.set(cx, y0 + H / 2, cz);
        m.castShadow = true; m.receiveShadow = true;
        group.add(m);
        solids.boxes.push({ minx: cx - w / 2, maxx: cx + w / 2, minz: cz - d / 2, maxz: cz + d / 2, h: y0 + H, y0 });
      };
      const gap = b.doorGap || 3.2;
      // north / south walls (along x), split for a doorway
      for (const side of [-1, 1]) {
        const cz = b.z + side * (b.d / 2);
        if (b.door === (side < 0 ? 'north' : 'south')) {
          const seg = (b.w - gap) / 2;
          addWall(b.x - (b.w / 2 - seg / 2), cz, seg, t);
          addWall(b.x + (b.w / 2 - seg / 2), cz, seg, t);
          // lintel above the doorway
          const lintel = new THREE.Mesh(new THREE.BoxGeometry(gap, H - 2.3, t), concrete);
          lintel.position.set(b.x, y0 + 2.3 + (H - 2.3) / 2, cz);
          lintel.castShadow = true; group.add(lintel);
        } else addWall(b.x, cz, b.w, t);
      }
      // east / west walls (along z)
      for (const side of [-1, 1]) {
        const cx = b.x + side * (b.w / 2);
        if (b.door === (side < 0 ? 'west' : 'east')) {
          const seg = (b.d - gap) / 2;
          addWall(cx, b.z - (b.d / 2 - seg / 2), t, seg);
          addWall(cx, b.z + (b.d / 2 - seg / 2), t, seg);
          const lintel = new THREE.Mesh(new THREE.BoxGeometry(t, H - 2.3, gap), concrete);
          lintel.position.set(cx, y0 + 2.3 + (H - 2.3) / 2, b.z);
          lintel.castShadow = true; group.add(lintel);
        } else addWall(cx, b.z, t, b.d);
      }
      // roof
      const roof = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.8, 0.3, b.d + 0.8), roofMat);
      roof.position.set(b.x, y0 + H + 0.15, b.z);
      roof.castShadow = true; roof.receiveShadow = true;
      group.add(roof);
      // interior pillars + crates
      for (let i = -1; i <= 1; i += 2) {
        const px = b.x + i * b.w * 0.25;
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.6, H, 0.6), concrete);
        pil.position.set(px, y0 + H / 2, b.z);
        pil.castShadow = true; group.add(pil);
        solids.boxes.push({ minx: px - 0.35, maxx: px + 0.35, minz: b.z - 0.35, maxz: b.z + 0.35, h: y0 + H, y0 });
      }
      for (let i = 0; i < 8; i++) {
        const cx2 = b.x + rand(-b.w * 0.35, b.w * 0.35), cz2 = b.z + rand(-b.d * 0.3, b.d * 0.3);
        const cs = rand(0.8, 1.3);
        const cm = new THREE.Mesh(new THREE.BoxGeometry(cs, cs, cs), crateMat);
        cm.position.set(cx2, y0 + cs / 2, cz2);
        cm.rotation.y = rand(-0.4, 0.4);
        cm.castShadow = true; cm.receiveShadow = true;
        group.add(cm);
        solids.boxes.push({ minx: cx2 - cs * 0.6, maxx: cx2 + cs * 0.6, minz: cz2 - cs * 0.6, maxz: cz2 + cs * 0.6, h: y0 + cs, y0 });
      }
    }
  }

  // --- sky dome ---
  const skyGeo = new THREE.SphereGeometry(320, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    toneMapped: false, uniforms: { top: { value: new THREE.Color(0x7d90a4) }, bottom: { value: new THREE.Color(0xcdd3d2) }, sunDir: { value: new THREE.Vector3(-0.55, 0.62, 0.55).normalize() } },
    vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 sunDir; varying vec3 vP;
      void main(){ float h = clamp(vP.y*0.5+0.5,0.0,1.0); vec3 c = mix(bottom, top, pow(h,0.75));
        float s = pow(max(dot(normalize(vP), normalize(sunDir)),0.0), 220.0);
        c += vec3(1.0,0.92,0.72)*s*1.4; gl_FragColor = vec4(pow(c, vec3(0.4545)),1.0); }`
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  // --- lights ---
  const hemi = new THREE.HemisphereLight(0xc9d4de, 0x646c52, 1.3);
  scene.add(hemi);
  const amb = new THREE.AmbientLight(0xa9b6c6, 0.62);
  scene.add(amb);
  const sun = new THREE.DirectionalLight(0xf2ead8, 2.35);
  sun.position.set(-72, 44, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 220;
  sun.shadow.camera.left = -46; sun.shadow.camera.right = 46;
  sun.shadow.camera.top = 46; sun.shadow.camera.bottom = -46;
  sun.shadow.bias = -0.0009;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  scene.add(sun);
  scene.add(sun.target);
  scene.fog = new THREE.FogExp2(0xb9c0c4, 0.016);

  // --- floating dust ---
  const DUST = 900;
  const dGeo = new THREE.BufferGeometry();
  const dPos = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i++) {
    dPos[i * 3] = rand(-70, 70); dPos[i * 3 + 1] = rand(0.4, 16); dPos[i * 3 + 2] = rand(-70, 70);
  }
  dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  const dust = new THREE.Points(dGeo, new THREE.PointsMaterial({ color: 0xd8d2b4, size: 0.11, transparent: true, opacity: 0.35, depthWrite: false, sizeAttenuation: true }));
  dust.frustumCulled = false;
  scene.add(dust);

  // ---------- GLB prop upgrade (runs after the assets finish loading) ----------
  const UP = new THREE.Vector3(0, 1, 0);
  const propSets = { trees: [], rocks: [], bushes: [], plant: [], crates: null };

  function buildSets(variantsArr, pts, { castShadow = true, receiveShadow = false, heightOf }) {
    const nV = variantsArr.length;
    const buckets = variantsArr.map(() => []);
    pts.forEach((p, i) => buckets[i % nV].push(p));
    const made = [];
    variantsArr.forEach((v, vi) => {
      const list = buckets[vi];
      if (!list.length) return;
      const set = instancedSet(v, list.length, { castShadow, receiveShadow });
      const sz = new THREE.Vector3();
      v.box.getSize(sz);
      const modelH = Math.max(sz.y, 1e-4);
      list.forEach((p, k) => {
        const k2 = heightOf(p) / modelH;
        const qq = new THREE.Quaternion().setFromAxisAngle(UP, p.ry || 0);
        m4.compose(v3.set(p.x, p.y - v.box.min.y * k2, p.z), qq, sc.set(k2, k2, k2));
        set.set(k, m4);
      });
      set.count(list.length);
      set.meshes.forEach(mm => group.add(mm));
      made.push({ set, count: list.length });
    });
    return made;
  }

  function applyProps(A) {
    if (!A) return false;
    let did = false;
    try {
      if (A.pine && A.pine.length && treePts.length) {
        propSets.trees = buildSets(A.pine, treePts, { castShadow: true, heightOf: p => 8.2 * p.s });
        trunkMesh.visible = false; leafMesh.visible = false;
        did = true;
      }
      if (A.bush && A.bush.length && bushPts.length) {
        propSets.bushes = buildSets(A.bush, bushPts, { castShadow: true, heightOf: p => 0.75 * p.s });
        bushMesh.visible = false;
        did = true;
      }
      if (A.rock && A.rock.length && rockPts.length) {
        propSets.rocks = buildSets(A.rock, rockPts, { castShadow: true, receiveShadow: true, heightOf: p => 1.3 * p.s });
        rocks.visible = false;
        did = true;
      }
      if (A.crate && A.crate.length && crateList.length) {
        const pts = crateList.map(c => ({ x: c.x, y: c.y, z: c.z, s: c.s, ry: c.ry || 0 }));
        const sets = buildSets(A.crate, pts, { castShadow: true, receiveShadow: true, heightOf: p => 1.0 * p.s });
        propSets.crates = sets[0] ? sets[0].set : null;
        crates.visible = false;
        did = true;
      }
      if (A.plant && A.plant.length) {
        const pts = [];
        for (let i = 0; i < 460; i++) {
          const x = rand(-HALF + 2, HALF - 2), z = rand(-HALF + 2, HALF - 2);
          if (distToTrench(x, z) < TW + 0.7) continue;
          pts.push({ x, y: baseHeight(x, z), z, s: rand(0.7, 1.5), ry: rand(0, 6.28) });
        }
        propSets.plant = buildSets(A.plant, pts, { castShadow: false, heightOf: p => 0.4 * p.s });
      }
    } catch (e) { console.warn('applyProps failed', e); }
    return did;
  }

  // ---------- queries ----------
  function collide(x, z, r) {
    for (const c of solids.circles) {
      const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), min = c.r + r;
      if (d < min && d > 1e-5) { const k = (min - d) / d; x += dx * k; z += dz * k; }
    }
    for (const b of solids.boxes) {
      const cx = clamp(x, b.minx, b.maxx), cz = clamp(z, b.minz, b.maxz);
      const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
      if (d < r) {
        if (d > 1e-5) { const k = (r - d) / d; x += dx * k; z += dz * k; }
        else {
          const pL = Math.abs(x - b.minx), pR = Math.abs(b.maxx - x), pT = Math.abs(z - b.minz), pB = Math.abs(b.maxz - z);
          const m = Math.min(pL, pR, pT, pB);
          if (m === pL) x = b.minx - r; else if (m === pR) x = b.maxx + r; else if (m === pT) z = b.minz - r; else z = b.maxz + r;
        }
      }
    }
    x = clamp(x, -HALF + 2, HALF - 2); z = clamp(z, -HALF + 2, HALF - 2);
    return { x, z };
  }

  // segment vs world: returns distance along segment or Infinity
  function raycastWorld(o, d, maxDist) {
    let best = maxDist;
    // ground / trench profile
    const step = 0.6;
    for (let t = 0; t < maxDist; t += step) {
      const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t;
      if (py <= heightAt(px, pz)) { best = Math.min(best, t); break; }
    }
    // vertical cylinders (trees, barrels, rocks)
    for (const c of solids.circles) {
      const ox = o.x - c.x, oz = o.z - c.z;
      const a = d.x * d.x + d.z * d.z;
      if (a < 1e-6) continue;
      const b = 2 * (ox * d.x + oz * d.z);
      const cc = ox * ox + oz * oz - c.r * c.r;
      const disc = b * b - 4 * a * cc;
      if (disc < 0) continue;
      const sq = Math.sqrt(disc);
      for (const tt of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
        if (tt > 0.05 && tt < best) {
          const hy = o.y + d.y * tt;
          if (hy < c.h) best = tt;
        }
      }
    }
    // boxes (crates, walls)
    for (const bx of solids.boxes) {
      let tmin = 0, tmax = best, hit = true;
      const p = [o.x, o.y, o.z], dd = [d.x, d.y, d.z];
      const mn = [bx.minx, bx.y0 ?? -2, bx.minz], mx = [bx.maxx, bx.h, bx.maxz];
      for (let i = 0; i < 3; i++) {
        if (Math.abs(dd[i]) < 1e-6) { if (p[i] < mn[i] || p[i] > mx[i]) { hit = false; break; } }
        else {
          let t1 = (mn[i] - p[i]) / dd[i], t2 = (mx[i] - p[i]) / dd[i];
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
          if (tmin > tmax) { hit = false; break; }
        }
      }
      if (hit && tmin > 0.05 && tmin < best) best = tmin;
    }
    return best;
  }

  function lineOfSight(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.001) return true;
    const d = { x: dx / len, y: dy / len, z: dz / len };
    const hit = raycastWorld(a, d, len - 0.4);
    return hit >= len - 0.4;
  }

  function setTreeDensity(f) {
    const n = Math.max(30, Math.floor(TREES * f));
    trunkMesh.count = n;
    leafMesh.count = Math.min(TREES * 3, n * 3);
    bushMesh.count = Math.max(30, Math.floor(340 * f));
    for (const g of propSets.trees) g.set.count(Math.floor(g.count * f));
    for (const g of propSets.bushes) g.set.count(Math.floor(g.count * f));
  }
  function setFog(d) { if (scene.fog) scene.fog.density = d; }
  // damage destructible crates near a point; returns list of crates broken
  const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
  function damageProps(point, radius, dmg) {
    const broken = [];
    for (const c of crateList) {
      if (!c.alive) continue;
      const d = Math.hypot(c.x - point.x, c.z - point.z);
      if (d > radius + c.s * 0.6) continue;
      const falloff = radius <= 0.001 ? 1 : Math.max(0.25, 1 - d / (radius + c.s * 0.6));
      c.hp -= dmg * falloff;
      if (c.hp <= 0) {
        c.alive = false;
        crates.setMatrixAt(c.i, _zero);
        crates.instanceMatrix.needsUpdate = true;
        if (propSets.crates) propSets.crates.zero(c.i);
        const k = solids.boxes.indexOf(c.box);
        if (k >= 0) solids.boxes.splice(k, 1);
        broken.push({ x: c.x, y: c.y + c.s * 0.5, z: c.z, s: c.s });
      }
    }
    return broken;
  }

  // tallest solid directly in front of (x,z) facing yaw, within maxDist
  function obstacleAhead(x, z, yaw, maxDist, feetY) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    let top = -Infinity, found = null;
    const probe = (px, pz, h, y0) => {
      if (h <= feetY + 0.15) return;
      if (y0 !== undefined && y0 > feetY + 1.9) return;
      if (h > top) { top = h; found = { h, y0 }; }
    };
    for (const b of solids.boxes) {
      const cx = clamp(x + fx * 0.7, b.minx, b.maxx), cz = clamp(z + fz * 0.7, b.minz, b.maxz);
      if (Math.hypot(x + fx * 0.7 - cx, z + fz * 0.7 - cz) < 0.45) probe(cx, cz, b.h, b.y0);
      const cx2 = clamp(x + fx * 1.25, b.minx, b.maxx), cz2 = clamp(z + fz * 1.25, b.minz, b.maxz);
      if (Math.hypot(x + fx * 1.25 - cx2, z + fz * 1.25 - cz2) < 0.45) probe(cx2, cz2, b.h, b.y0);
    }
    for (const c of solids.circles) {
      if (Math.hypot(x + fx * 0.9 - c.x, z + fz * 0.9 - c.z) < c.r + 0.4) probe(c.x, c.z, c.h, undefined);
    }
    return found;
  }

  function setDust(f) { dust.material.opacity = 0.35 * f; dust.visible = f > 0.08; }
  function setShadowSize(n) {
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    sun.shadow.mapSize.set(n, n);
  }

  return {
    group, solids, heightAt, collide, raycastWorld, lineOfSight, sun, dust,
    damageProps, obstacleAhead, crates: crateList, applyProps, propSets,
    setTreeDensity, setFog, setDust, setShadowSize,
    spawnPoints: cfg.spawnPoints || [[-30, -30], [30, -34], [-34, 26], [34, 20], [0, -45], [-6, 34], [40, 44], [-46, -2], [8, -8], [22, 40]]
  };
}
