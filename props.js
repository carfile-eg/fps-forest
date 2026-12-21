import * as THREE from 'three';
import { GLTFLoader } from './GLTFLoader.js';

const cache = new Map();

export async function loadGLB(url) {
  if (cache.has(url)) return cache.get(url);
  const loader = new GLTFLoader();
  const g = await loader.loadAsync(url);
  g.scene.updateMatrixWorld(true);
  cache.set(url, g);
  return g;
}

function toLambert(src) {
  if (!src) return new THREE.MeshLambertMaterial({ color: 0x888888 });
  const m = new THREE.MeshLambertMaterial({
    color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
    map: src.map || null,
    transparent: !!src.transparent,
    alphaTest: src.alphaTest || 0,
    side: src.side !== undefined ? src.side : THREE.FrontSide,
    vertexColors: !!src.vertexColors
  });
  if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
  return m;
}

// split a gltf into one variant per top-level node, with geometries baked into variant space
export function variants(gltf, { lambert = true, desat = 0, tint = null, upright = false, leafTint = null } = {}) {
  const out = [];
  let roots = gltf.scene.children.length ? gltf.scene.children.slice() : [gltf.scene];
  // descend through wrapper nodes (RootNode) until the real model nodes
  while (roots.length === 1 && !roots[0].isMesh && roots[0].children && roots[0].children.length) {
    roots = roots[0].children.slice();
  }
  const inv = new THREE.Matrix4().copy(gltf.scene.matrixWorld).invert();
  for (const node of roots) {
    node.updateMatrixWorld(true);
    const parts = [];
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    node.traverse(o => {
      if (!o.isMesh || !o.geometry) return;
      const geo = o.geometry.clone();
      const mtx = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
      geo.applyMatrix4(mtx);
      geo.computeBoundingBox();
      tmp.copy(geo.boundingBox);
      box.union(tmp);
      const src = Array.isArray(o.material) ? o.material[0] : o.material;
      let mat = lambert ? toLambert(src) : src;
      if (mat && !mat.map && mat.color) mat.color.multiplyScalar(1.7);
      if (mat && mat.map && mat.alphaTest === 0 && /leaf|leaves|needle/i.test(mat.map.name || '')) { mat.alphaTest = 0.35; mat.side = THREE.DoubleSide; }
      if (mat && mat.color) {
        if (leafTint && mat.map && /leaf|leaves|needle/i.test(mat.map.name || '')) mat.color.multiply(new THREE.Color(leafTint));
        if (desat) {
          const c = mat.color;
          const g = c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
          c.lerp(new THREE.Color(g, g, g), desat);
        }
        if (tint) mat.color.multiply(new THREE.Color(tint));
      }
      parts.push({ geo, mat });
    });
    if (parts.length) {
      // recentre the variant: base at y=0, centred on its own footprint
      const ctr = new THREE.Vector3();
      box.getCenter(ctr);
      const off = new THREE.Vector3(-ctr.x, -box.min.y, -ctr.z);
      for (const p of parts) { p.geo.translate(off.x, off.y, off.z); p.geo.computeBoundingBox(); }
      box.translate(off);
      const size = new THREE.Vector3();
      box.getSize(size);
      if (upright && size.y < Math.max(size.x, size.z) * 0.8) continue;
      out.push({ name: node.name, parts, box });
    }
  }
  return out;
}

// one InstancedMesh per material part of a variant
export function instancedSet(variant, capacity, { castShadow = true, receiveShadow = false, cull = false } = {}) {
  const meshes = variant.parts.map(p => {
    const im = new THREE.InstancedMesh(p.geo, p.mat, Math.max(1, capacity));
    im.castShadow = castShadow;
    im.receiveShadow = receiveShadow;
    im.count = 0;
    im.frustumCulled = cull;
    return im;
  });
  const zeroM = new THREE.Matrix4().makeScale(0, 0, 0);
  return {
    meshes, capacity,
    set(i, m4) { for (const m of meshes) m.setMatrixAt(i, m4); },
    count(n) { const k = Math.max(0, Math.min(n, capacity)); for (const m of meshes) { m.count = k; m.instanceMatrix.needsUpdate = true; } },
    flush() { for (const m of meshes) m.instanceMatrix.needsUpdate = true; },
    zero(i) { for (const m of meshes) { m.setMatrixAt(i, zeroM); m.instanceMatrix.needsUpdate = true; } }
  };
}

const GUN_URLS = {
  rifle: 'models/glb/ak47.glb',
  smg: 'models/glb/rifle.glb',
  sniper: 'models/glb/rifle.glb',
  rpg: null
};

// normalise a gun glb: barrel along +Z, centred at origin, length in metres
export async function gunTemplate(url, { length = 0.95, flip = false } = {}) {
  const gltf = await loadGLB(url);
  const proto = gltf.scene.clone(true);
  proto.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; o.material = toLambert(o.material); } });
  const inner = new THREE.Group();
  inner.add(proto);
  const holder = new THREE.Group();
  holder.add(inner);
  holder.updateMatrixWorld(true);
  const b0 = new THREE.Box3().setFromObject(holder);
  const s0 = new THREE.Vector3();
  b0.getSize(s0);
  const ax = s0.x >= s0.y && s0.x >= s0.z ? 'x' : (s0.y >= s0.z ? 'y' : 'z');
  if (ax === 'x') inner.rotation.y = flip ? Math.PI / 2 : -Math.PI / 2;
  else if (ax === 'y') inner.rotation.x = Math.PI / 2;
  else if (flip) inner.rotation.y = Math.PI;
  holder.updateMatrixWorld(true);
  const b1 = new THREE.Box3().setFromObject(holder);
  const s1 = new THREE.Vector3();
  b1.getSize(s1);
  const k = length / Math.max(s1.z, 1e-5);
  inner.scale.setScalar(k);
  holder.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(holder);
  const c = new THREE.Vector3();
  b2.getCenter(c);
  inner.position.sub(c);
  holder.updateMatrixWorld(true);
  const b3 = new THREE.Box3().setFromObject(holder);
  // which end is the muzzle? the thinner one
  const len = b3.max.z - b3.min.z;
  const cy = (b3.max.y + b3.min.y) / 2;
  let fR = 0, fN = 0, bR = 0, bN = 0;
  const vtx = new THREE.Vector3();
  holder.traverse(o => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      vtx.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      const r = Math.hypot(vtx.x, vtx.y - cy);
      if (vtx.z > b3.max.z - len * 0.18) { fR += r; fN++; }
      else if (vtx.z < b3.min.z + len * 0.18) { bR += r; bN++; }
    }
  });
  const muzzleAtPositiveZ = (fN ? fR / fN : 0) <= (bN ? bR / bN : 0);
  return {
    muzzleAtPositiveZ,
    length: b3.max.z - b3.min.z,
    muzzleZ: b3.max.z,
    size: { x: b3.max.x - b3.min.x, y: b3.max.y - b3.min.y, z: b3.max.z - b3.min.z },
    make() { const g = holder.clone(true); g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } }); return g; }
  };
}

export async function loadGuns() {
  const guns = {};
  const jobs = Object.entries(GUN_URLS).filter(([, u]) => u);
  await Promise.all(jobs.map(async ([k, u]) => {
    try { guns[k] = await gunTemplate(u, { length: k === 'sniper' ? 1.15 : k === 'smg' ? 0.72 : 0.95 }); }
    catch (e) { console.warn('gun load failed', k, e); }
  }));
  return guns;
}

export async function loadProps() {
  const dbg = (n, arr) => { if (typeof window !== 'undefined') { window.__names = window.__names || {}; window.__names[n] = arr.map(v => v.name + ':' + v.parts.map(p => (p.mat.map && p.mat.map.name) || '-').join('|')); } };
  const [pine, tree, crate, rock, bush, plant] = await Promise.all([
    loadGLB('models/glb/pine_final.glb'),
    loadGLB('models/glb/tree_final.glb'),
    loadGLB('models/glb/crate.glb'),
    loadGLB('models/glb/rock.glb'),
    loadGLB('models/glb/bushes_final.glb'),
    loadGLB('models/glb/plant.glb')
  ]);
  const out = {
    pine: variants(pine, { desat: 0.22, upright: true, leafTint: 0x7d8a5c }),
    tree: variants(tree, { desat: 0.18, leafTint: 0x86925f }),
    crate: variants(crate, { desat: 0.25, tint: 0xa19684 }),
    rock: variants(rock, { desat: 0.6, tint: 0x9ba3a2 }),
    bush: variants(bush, { desat: 0.2, leafTint: 0x84925f }).filter(v => !/flower/i.test(v.name) && !v.parts.some(p => /flower/i.test((p.mat.map && p.mat.map.name) || ''))),
    plant: []
  };
  Object.keys(out).forEach(k => dbg(k, out[k]));
  return out;
}
