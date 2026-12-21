import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);

function radialTexture(inner, outer, size = 64) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, inner); grd.addColorStop(0.45, inner); grd.addColorStop(1, outer);
  g.fillStyle = grd; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Effects {
  constructor(scene, world) {
    this.scene = scene; this.world = world;

    // ---- particle pools ----
    this.pools = {};
    this.softTex = radialTexture('rgba(255,255,255,0.92)', 'rgba(255,255,255,0)');
    this._makePool('blood', 420, 0x8e1111, 0.13, true);
    this._makePool('dust', 420, 0xc7b48d, 0.9, false, this.softTex);
    this._makePool('smoke', 260, 0xe8e8e8, 2.6, false, this.softTex);
    this._makePool('fire', 200, 0xffa23c, 1.7, true, this.softTex);
    this._makePool('soot', 160, 0x4c4a46, 2.4, false, this.softTex);
    this._makePool('wood', 180, 0x8a6636, 0.13, false);

    // ---- tracer pool ----
    this.tracerGeo = new THREE.BoxGeometry(0.045, 0.045, 1);
    this.tracers = [];
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(this.tracerGeo, new THREE.MeshBasicMaterial({
        color: 0xffc46b, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false
      }));
      m.visible = false; m.frustumCulled = false; scene.add(m);
      this.tracers.push({ mesh: m, life: 0 });
    }
    this.tracerIdx = 0;

    // ---- muzzle flash ----
    this.flashTex = radialTexture('rgba(255,236,180,1)', 'rgba(255,150,40,0)');
    this.flashes = [];
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.flashTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
      s.scale.set(1.1, 1.1, 1); s.visible = false; scene.add(s);
      this.flashes.push({ sprite: s, life: 0 });
    }
    this.flashIdx = 0;
    this.flashLight = new THREE.PointLight(0xffbb66, 0, 18, 2);
    scene.add(this.flashLight);
    this.flashLightLife = 0;

    // ---- decals ----
    this.bloodTex = radialTexture('rgba(120,10,10,0.95)', 'rgba(70,4,4,0)');
    this.holeTex = radialTexture('rgba(20,16,12,0.9)', 'rgba(20,16,12,0)');
    this.decals = [];
    for (let i = 0; i < 70; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
        map: this.bloodTex, transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4
      }));
      m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m);
      this.decals.push({ mesh: m, life: 0 });
    }
    this.decalIdx = 0;

    // ---- shell casings ----
    this.shells = [];
    const shellGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.05, 5);
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(shellGeo, new THREE.MeshLambertMaterial({ color: 0xc8a04a }));
      m.visible = false; scene.add(m);
      this.shells.push({ mesh: m, life: 0, vel: new THREE.Vector3(), spin: new THREE.Vector3() });
    }
    this.shellIdx = 0;
  }

  _makePool(name, count, color, size, additive, map = null) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color, size, transparent: true, opacity: 0.95, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, sizeAttenuation: true,
      map: map || null, alphaTest: map ? 0.02 : 0, fog: true
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.pools[name] = { pts, geo, mat, count, parts: [], head: 0, pos };
    for (let i = 0; i < count; i++) this.pools[name].parts.push({ life: 0, vx: 0, vy: 0, vz: 0, x: 0, y: -999, z: 0 });
  }

  _emit(name, x, y, z, vx, vy, vz, life) {
    const p = this.pools[name];
    const i = p.head; p.head = (p.head + 1) % p.count;
    const o = p.parts[i];
    o.x = x; o.y = y; o.z = z; o.vx = vx; o.vy = vy; o.vz = vz; o.life = life;
  }

  bloodBurst(x, y, z, dir, power = 1) {
    const n = Math.floor(10 * power + Math.random() * 6);
    for (let i = 0; i < n; i++) {
      const sp = rand(1.2, 4.2) * power;
      this._emit('blood', x, y, z,
        dir.x * sp * 0.5 + rand(-1.6, 1.6), dir.y * sp * 0.3 + rand(0.2, 2.6), dir.z * sp * 0.5 + rand(-1.6, 1.6),
        rand(0.45, 1.0));
    }
    // mist puff
    for (let i = 0; i < 4; i++) {
      this._emit('blood', x, y, z, rand(-0.6, 0.6), rand(0, 1.1), rand(-0.6, 0.6), rand(0.5, 0.9));
    }
  }

  dustBurst(x, y, z, dir, power = 1) {
    const n = Math.floor(6 * power + Math.random() * 4);
    for (let i = 0; i < n; i++) {
      this._emit('dust', x, y, z,
        dir.x * rand(0.4, 2.2) + rand(-1, 1), rand(0.3, 2.2), dir.z * rand(0.4, 2.2) + rand(-1, 1),
        rand(0.6, 1.4));
    }
  }

  smokePuff(x, y, z, power = 1) {
    for (let i = 0; i < Math.max(2, Math.round(6 * power)); i++) {
      this._emit('smoke', x + rand(-1.5, 1.5), y + rand(0, 1.1), z + rand(-1.2, 1.2),
        rand(-0.7, 0.7), rand(0.5, 1.6), rand(-0.7, 0.7), rand(2.2, 3.6));
    }
  }

  tracer(from, to, color = 0xffc46b) {
    const t = this.tracers[this.tracerIdx]; this.tracerIdx = (this.tracerIdx + 1) % this.tracers.length;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.2) return;
    const m = t.mesh;
    m.visible = true;
    m.material.color.setHex(color);
    m.material.opacity = 0.95;
    m.position.set((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    m.lookAt(to.x, to.y, to.z);
    m.scale.set(1, 1, len);
    t.life = 0.075;
  }

  muzzle(pos) {
    const f = this.flashes[this.flashIdx]; this.flashIdx = (this.flashIdx + 1) % this.flashes.length;
    f.sprite.position.copy(pos); f.sprite.visible = true;
    f.sprite.material.opacity = 0.95; f.life = 0.055;
    f.sprite.scale.setScalar(rand(0.85, 1.3));
    this.flashLight.position.copy(pos);
    this.flashLight.intensity = 22;
    this.flashLightLife = 0.06;
  }

  decal(x, z, blood, size) {
    const d = this.decals[this.decalIdx]; this.decalIdx = (this.decalIdx + 1) % this.decals.length;
    const m = d.mesh;
    m.visible = true;
    m.material.map = blood ? this.bloodTex : this.holeTex;
    m.material.needsUpdate = true;
    m.material.opacity = blood ? 0.95 : 0.75;
    const y = this.world.heightAt(x, z) + 0.02;
    m.position.set(x, y, z);
    m.rotation.z = rand(0, 6.28);
    m.scale.setScalar(size);
    d.life = 26;
  }

  ejectShell(pos, right, up) {
    const s = this.shells[this.shellIdx]; this.shellIdx = (this.shellIdx + 1) % this.shells.length;
    s.mesh.visible = true;
    s.mesh.position.copy(pos);
    s.vel.set(right.x * rand(1.5, 3) + rand(-0.5, 0.5), rand(1.4, 2.6), right.z * rand(1.5, 3) + rand(-0.5, 0.5));
    s.spin.set(rand(-14, 14), rand(-14, 14), rand(-14, 14));
    s.life = 2.2;
  }

  debris(x, y, z, power = 1) {
    for (let i = 0; i < Math.round(16 * power); i++) {
      const a = Math.random() * Math.PI * 2, sp = rand(1.5, 6) * power;
      this._emit('wood', x + rand(-0.4, 0.4), y + rand(-0.3, 0.4), z + rand(-0.4, 0.4),
        Math.cos(a) * sp, rand(1.5, 5.5), Math.sin(a) * sp, rand(0.8, 1.6));
    }
    this.dustBurst(x, y, z, { x: 0, y: 1, z: 0 }, power * 0.45);
  }

  explosion(x, y, z) {
    // fireball
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, sp = rand(2, 9);
      this._emit('fire', x + rand(-0.5, 0.5), y + rand(0, 0.8), z + rand(-0.5, 0.5),
        Math.cos(a) * sp, rand(1.5, 7), Math.sin(a) * sp, rand(0.35, 0.7));
    }
    // sparks / dirt
    this.dustBurst(x, y, z, { x: 0, y: 0, z: 0 }, 3);
    // soot column that lingers
    for (let i = 0; i < 12; i++) {
      this._emit('soot', x + rand(-1.4, 1.4), y + rand(0, 1.2), z + rand(-1.4, 1.4),
        rand(-1.2, 1.2), rand(1.2, 3.4), rand(-1.2, 1.2), rand(1.8, 3.4));
    }
    const f = this.flashes[this.flashIdx]; this.flashIdx = (this.flashIdx + 1) % this.flashes.length;
    f.sprite.position.set(x, y + 0.4, z); f.sprite.visible = true;
    f.sprite.material.opacity = 1; f.life = 0.16; f.sprite.scale.setScalar(5);
    this.flashLight.position.set(x, y + 1, z);
    this.flashLight.intensity = 60; this.flashLightLife = 0.2;
  }

  update(dt) {
    // particles
    for (const key in this.pools) {
      const p = this.pools[key];
      const isBlood = key === 'blood';
      const isSoft = key === 'smoke' || key === 'soot';
      const grav = isBlood ? -11 : key === 'wood' ? -14 : key === 'fire' ? -1.5 : isSoft ? 0.8 : -3.2;
      const drag = key === 'fire' ? 0.9 : isSoft ? 0.96 : 0.985;
      let any = false;
      for (let i = 0; i < p.count; i++) {
        const o = p.parts[i];
        if (o.life <= 0) { p.pos[i * 3 + 1] = -999; continue; }
        o.life -= dt; any = true;
        o.vy += grav * dt;
        o.vx *= drag; o.vy *= drag; o.vz *= drag;
        o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
        const gh = this.world.heightAt(o.x, o.z);
        if (o.y < gh + 0.03) {
          if (isBlood) { o.life = Math.min(o.life, 0.05); this.decal(o.x, o.z, true, rand(0.5, 1.2)); }
          else { o.y = gh + 0.03; o.vy = 0; o.vx *= 0.7; o.vz *= 0.7; }
        }
        p.pos[i * 3] = o.x; p.pos[i * 3 + 1] = o.y; p.pos[i * 3 + 2] = o.z;
      }
      p.geo.attributes.position.needsUpdate = true;
      p.pts.visible = any;
    }
    // tracers
    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt;
        t.mesh.material.opacity = Math.max(0, t.life / 0.075) * 0.95;
        if (t.life <= 0) t.mesh.visible = false;
      }
    }
    // flashes
    for (const f of this.flashes) {
      if (f.life > 0) {
        f.life -= dt;
        f.sprite.material.opacity = Math.max(0, f.life / 0.06);
        if (f.life <= 0) f.sprite.visible = false;
      }
    }
    if (this.flashLightLife > 0) {
      this.flashLightLife -= dt;
      this.flashLight.intensity *= 0.72;
      if (this.flashLightLife <= 0) this.flashLight.intensity = 0;
    }
    // decals fade
    for (const d of this.decals) {
      if (d.life > 0) {
        d.life -= dt;
        if (d.life < 4) d.mesh.material.opacity = Math.max(0, d.life / 4) * 0.9;
        if (d.life <= 0) d.mesh.visible = false;
      }
    }
    // shells
    for (const s of this.shells) {
      if (s.life > 0) {
        s.life -= dt;
        s.vel.y -= 14 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.spin.x * dt; s.mesh.rotation.y += s.spin.y * dt;
        if (s.mesh.position.y < this.world.heightAt(s.mesh.position.x, s.mesh.position.z) + 0.03) {
          s.mesh.position.y = this.world.heightAt(s.mesh.position.x, s.mesh.position.z) + 0.03;
          s.vel.set(0, 0, 0); s.spin.multiplyScalar(0.6);
        }
        if (s.life <= 0) s.mesh.visible = false;
      }
    }
  }
}
