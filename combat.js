import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

export const WEAPONS = [
  {
    id: 'rifle', name: 'بندقية هجومية', short: 'بندقية', sound: 'rifle', auto: true, rpm: 560,
    mag: 30, reserve: 210, reloadTime: 2.3, dmg: { head: 50, body: 34, legs: 25 },
    spread: 0.012, moveSpread: 0.03, recoil: 0.95, speed: 235, gravity: 9.8, tracer: 0xffc46b, zoom: 1.35
  },
  {
    id: 'smg', name: 'رشاش', short: 'رشاش', sound: 'pistol', auto: true, rpm: 900,
    mag: 25, reserve: 240, reloadTime: 1.85, dmg: { head: 50, body: 34, legs: 25 },
    spread: 0.026, moveSpread: 0.045, recoil: 0.5, speed: 200, gravity: 9.8, tracer: 0xffb055, zoom: 1.2
  },
  {
    id: 'sniper', name: 'سنايبر', short: 'سنايبر', sound: 'sniper', auto: false, rpm: 45,
    mag: 5, reserve: 30, reloadTime: 3.1, dmg: { head: 150, body: 120, legs: 50 },
    spread: 0.0012, moveSpread: 0.03, recoil: 3.6, speed: 430, gravity: 9.8, tracer: 0xfff0b0, zoom: 3.4, scope: true
  },
  {
    id: 'rpg', name: 'آر بي جي', short: 'RPG', sound: 'explosion', auto: false, rpm: 18,
    mag: 1, reserve: 4, reloadTime: 4.2, dmg: { head: 200, body: 200, legs: 130 },
    spread: 0.004, moveSpread: 0.02, recoil: 5.5, speed: 55, gravity: 5.5, tracer: 0xffd166, zoom: 1.15,
    explosive: true, blastRadius: 7, blastDamage: 120
  },
];

// ---------------------------------------------------------------- bullets
export class Bullets {
  constructor(scene, world, effects, audio) {
    this.scene = scene; this.world = world; this.effects = effects; this.audio = audio;
    this.list = [];
    this.geo = new THREE.SphereGeometry(0.045, 4, 3);
    this.mat = new THREE.MeshBasicMaterial({ color: 0xffdd88 });
  }

  fire(origin, dir, weapon, owner) {
    const b = { pos: origin.clone(), vel: dir.clone().multiplyScalar(weapon.speed), w: weapon, owner, life: 3.2 };
    this.list.push(b);
    this.effects.tracer(origin, origin.clone().addScaledVector(dir, 6), weapon.tracer);
    return b;
  }

  update(dt, bots, player, onPlayerHit) {
    const steps = 3;
    const h = dt / steps;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const b = this.list[i];
      b.life -= dt;
      let dead = b.life <= 0;
      for (let s = 0; s < steps && !dead; s++) {
        const prev = b.pos.clone();
        b.vel.y -= b.w.gravity * h;
        const next = prev.clone().addScaledVector(b.vel, h);
        const seg = next.clone().sub(prev);
        const segLen = seg.length();
        if (segLen < 1e-4) continue;
        const dir = seg.clone().multiplyScalar(1 / segLen);

        // bots
        if (b.owner === 'player') {
          let hitBot = null, hitT = Infinity, hitZone = null;
          for (const bot of bots) {
            if (!bot.alive) continue;
            const r = bot.rayHit(prev, dir, segLen);
            if (r && r.t < hitT) { hitT = r.t; hitBot = bot; hitZone = r.zone; }
          }
          if (hitBot) {
            const point = prev.clone().addScaledVector(dir, hitT);
            if (b.w.explosive) {
              this.effects.explosion(point.x, point.y, point.z);
              this.audio.play('explosion', { vol: 1, rate: 0.95 });
              for (const bot of bots) {
                if (!bot.alive) continue;
                const d = bot.pos.distanceTo(point);
                if (d < b.w.blastRadius) bot.takeDamage(b.w.blastDamage * (1 - d / b.w.blastRadius), 'body', point, dir, b.w);
              }
              dead = true; break;
            }
            hitBot.takeDamage(b.w.dmg[hitZone], hitZone, point, dir, b.w);
            this.effects.bloodBurst(point.x, point.y, point.z, dir, hitZone === 'head' ? 1.5 : 1);
            this.effects.tracer(prev, point, b.w.tracer);
            dead = true; break;
          }
        } else if (b.owner === 'bot' && player.alive) {
          // bot bullets: approximate player as capsule
          const rel = prev.clone().sub(player.pos);
          const closest = clamp(-rel.dot(dir), 0, segLen);
          const p2 = prev.clone().addScaledVector(dir, closest);
          const d2 = p2.distanceTo(player.pos.clone().add(new THREE.Vector3(0, -0.3, 0)));
          if (d2 < 0.55) { onPlayerHit(b.w.dmg ? 9 : 9); dead = true; break; }
        }

        // world
        const wh = this.world.raycastWorld(prev, dir, segLen);
        if (wh < segLen) {
          const point = prev.clone().addScaledVector(dir, wh);
          this.effects.tracer(prev, point, b.w.tracer);
          if (b.w.explosive) {
            this.effects.explosion(point.x, point.y, point.z);
            this.audio.play('explosion', { vol: 1, rate: 0.95 });
            for (const bot of bots) {
              if (!bot.alive) continue;
              const d = bot.pos.distanceTo(point);
              if (d < b.w.blastRadius) {
                const dmg = b.w.blastDamage * (1 - d / b.w.blastRadius);
                bot.takeDamage(dmg, 'body', point, dir, b.w);
              }
            }
            if (this.world.damageProps) {
              const broken = this.world.damageProps(point, b.w.blastRadius, 260);
              for (const br of broken) this.effects.debris(br.x, br.y, br.z, br.s * 1.3);
            }
            if (player.alive) {
              const dp = player.pos.distanceTo(point);
              if (dp < b.w.blastRadius * 0.8) onPlayerHit(b.w.blastDamage * 0.35 * (1 - dp / (b.w.blastRadius * 0.8)));
            }
          } else {
            if (this.world.damageProps) {
              const broken = this.world.damageProps(point, 0.08, (b.w.dmg ? b.w.dmg.body : 30) * 3.2);
              for (const br of broken) this.effects.debris(br.x, br.y, br.z, br.s * 1.4);
            }
            this.effects.dustBurst(point.x, point.y, point.z, { x: -dir.x, y: 0.4, z: -dir.z }, 0.7);
            if (Math.random() < 0.5) this.effects.decal(point.x, point.z, false, rand(0.25, 0.5));
          }
          dead = true; break;
        }
        b.pos.copy(next);
        if (s === 0) this.effects.tracer(prev, next, b.w.tracer);
      }
      if (dead) this.list.splice(i, 1);
    }
  }
}

// ---------------------------------------------------------------- bots
const BOT_COUNT = 8;

export class Bots {
  constructor(scene, world, effects, audio, spawns, modelFactory = null) {
    this.scene = scene; this.world = world; this.effects = effects; this.audio = audio;
    this.spawns = spawns; this.modelFactory = modelFactory;
    this.list = [];
    for (let i = 0; i < BOT_COUNT; i++) this.list.push(this._makeBot(i));
  }

  _makeBot(idx) {
    const g = new THREE.Group();
    const uniform = new THREE.MeshLambertMaterial({ color: idx % 3 === 0 ? 0x4a4a34 : idx % 3 === 1 ? 0x3d4430 : 0x4f4234 });
    const skin = new THREE.MeshLambertMaterial({ color: 0x8d6b4d });
    const gear = new THREE.MeshLambertMaterial({ color: 0x2b2b22 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, 0.3), uniform);
    torso.position.y = 1.24; g.add(torso);
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.4, 0.34), gear);
    vest.position.y = 1.28; g.add(vest);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), skin);
    head.position.y = 1.66; g.add(head);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.6), gear);
    helmet.position.y = 1.68; g.add(helmet);
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.9, 0.2), uniform);
    legL.position.set(-0.15, 0.46, 0); g.add(legL);
    const legR = legL.clone(); legR.position.x = 0.15; g.add(legR);
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.16), uniform);
    armL.position.set(-0.34, 1.2, 0.05); g.add(armL);
    const armR = armL.clone(); armR.position.x = 0.34; g.add(armR);
    const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.85), gear);
    rifle.position.set(0.18, 1.12, 0.35); g.add(rifle);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    let model = null;
    if (this.modelFactory) {
      g.clear();
      const tint = [0x8f9a7a, 0x7d8a6a, 0x9a8f72, 0x6f7a5f][idx % 4];
      model = this.modelFactory(tint);
      if (model) g.add(model.holder);
    }
    this.scene.add(g);
    const sp = this.spawns[idx % this.spawns.length];
    const bot = {
      group: g, parts: { legL, legR, armL, armR, torso, head, helmet, rifle },
      hp: 100, alive: true, state: 'patrol',
      pos: new THREE.Vector3(sp[0] + rand(-3, 3), 0, sp[1] + rand(-3, 3)),
      yaw: rand(0, 6.28), target: null, waypoint: null,
      fireCd: rand(1.5, 3.5), burst: 0, detect: 0, deathTimer: 0, walkPhase: 0,
      lastSeen: 0, strafe: Math.random() < 0.5 ? 1 : -1, aimTime: 0, model
    };
    if (model) model.play('Idle', 0);
    bot.pos.y = this.world.heightAt(bot.pos.x, bot.pos.z);
    bot.rayHit = (p0, dir, maxT) => this._rayHit(bot, p0, dir, maxT);
    bot.takeDamage = (amt, zone, point, dir, w) => this._takeDamage(bot, amt, zone, point, dir, w);
    this._place(bot);
    return bot;
  }

  _place(bot) {
    bot.group.position.copy(bot.pos);
    bot.group.rotation.y = bot.yaw;
  }

  setActiveCount(n) {
    this.list.forEach((bot, i) => {
      const on = i < n;
      bot.disabled = !on;
      if (!on) { bot.alive = false; bot.group.visible = false; }
      else if (bot.disabled === false && !bot.alive && bot.hp <= 0) { /* revived by respawn */ }
    });
    // bring the first n bots back to life if they were disabled
    for (let i = 0; i < Math.min(n, this.list.length); i++) {
      const bot = this.list[i];
      if (bot.hp <= 0) { bot.hp = 100; bot.alive = true; bot.group.visible = true; bot.group.rotation.set(0, bot.yaw, 0); if (bot.model) { bot.model.mixer.stopAllAction(); bot.model.play('Idle', 0); } }
      bot.group.visible = true;
    }
  }

  attachModels(factory) {
    this.modelFactory = factory;
    let i = 0;
    for (const bot of this.list) {
      if (bot.model) { i++; continue; }
      const tint = [0x8f9a7a, 0x7d8a6a, 0x9a8f72, 0x6f7a5f][i % 4];
      const m = factory(tint);
      if (!m) return;
      bot.group.clear();
      bot.group.add(m.holder);
      bot.model = m;
      m.play('Idle', 0);
      i++;
    }
  }

  respawn(bot) {
    const sp = this.spawns[Math.floor(Math.random() * this.spawns.length)];
    bot.pos.set(sp[0] + rand(-3, 3), 0, sp[1] + rand(-3, 3));
    bot.pos.y = this.world.heightAt(bot.pos.x, bot.pos.z);
    bot.hp = 100; bot.alive = true; bot.state = 'patrol'; bot.deathTimer = 0;
    bot.group.rotation.set(0, bot.yaw, 0);
    bot.group.position.copy(bot.pos);
    bot.group.visible = true;
    if (bot.model) { bot.model.mixer.stopAllAction(); bot.model.play('Idle', 0); }
  }

  // segment vs bot hit zones, evaluated in the bot's local frame
  _rayHit(bot, p0, dir, maxT) {
    const s = Math.sin(-bot.yaw), c = Math.cos(-bot.yaw);
    const px = p0.x - bot.pos.x, pz = p0.z - bot.pos.z, py = p0.y - bot.pos.y;
    const o = { x: px * c - pz * s, y: py, z: px * s + pz * c };
    const d = { x: dir.x * c - dir.z * s, y: dir.y, z: dir.x * s + dir.z * c };
    let best = null;
    // head sphere
    const hy = o.y - 1.66;
    const a = d.x * d.x + d.y * d.y + d.z * d.z;
    const bq = 2 * (o.x * d.x + hy * d.y + o.z * d.z);
    const cq = o.x * o.x + hy * hy + o.z * o.z - 0.0529;
    const disc = bq * bq - 4 * a * cq;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      const t = (-bq - sq) / (2 * a);
      if (t > 0 && t < maxT) best = { t, zone: 'head' };
    }
    const boxes = [
      { zone: 'body', min: [-0.30, 0.95, -0.20], max: [0.30, 1.50, 0.20] },
      { zone: 'legs', min: [-0.26, 0.02, -0.18], max: [0.26, 0.95, 0.18] }
    ];
    for (const bx of boxes) {
      let tmin = 0, tmax = maxT, ok = true;
      const p = [o.x, o.y, o.z], dd = [d.x, d.y, d.z];
      for (let i = 0; i < 3; i++) {
        if (Math.abs(dd[i]) < 1e-6) { if (p[i] < bx.min[i] || p[i] > bx.max[i]) { ok = false; break; } }
        else {
          let t1 = (bx.min[i] - p[i]) / dd[i], t2 = (bx.max[i] - p[i]) / dd[i];
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
          if (tmin > tmax) { ok = false; break; }
        }
      }
      if (ok && tmin > 0 && tmin < maxT && (!best || tmin < best.t)) best = { t: tmin, zone: bx.zone };
    }
    return best;
  }

  _takeDamage(bot, amount, zone, point, dir, weapon) {
    if (!bot.alive) return false;
    bot.hp -= amount;
    bot.state = 'combat';
    bot.lastSeen = 0;
    bot.detect = 0;
    this.audio.hitFlesh();
    let killed = false;
    if (bot.hp <= 0) {
      bot.alive = false;
      bot.deathTimer = 0;
      bot.deathDir = Math.random() < 0.5 ? 1 : -1;
      killed = true;
    }
    this.onHit && this.onHit(zone, killed, point);
    return killed;
  }

  update(dt, player, onPlayerHit) {
    for (const bot of this.list) {
      if (bot.disabled) continue;
      if (!bot.alive) {
        if (bot.model && bot.deathTimer === 0) bot.model.stop();
        bot.deathTimer += dt;
        const t = Math.min(1, bot.deathTimer * 2.2);
        bot.group.rotation.x = -t * Math.PI * 0.48 * bot.deathDir;
        bot.group.position.y = bot.pos.y - t * 0.15;
        if (bot.deathTimer > 14) this.respawn(bot);
        continue;
      }
      const dx = player.pos.x - bot.pos.x, dz = player.pos.z - bot.pos.z;
      const dist = Math.hypot(dx, dz);
      const eye = new THREE.Vector3(bot.pos.x, bot.pos.y + 1.6, bot.pos.z);
      const target = new THREE.Vector3(player.pos.x, player.pos.y + 1.3, player.pos.z);

      // perception
      bot.detect -= dt;
      let canSee = false;
      if (dist < 46 && bot.detect <= 0) {
        canSee = this.world.lineOfSight(eye, target);
        bot.detect = 0.25;
        bot._canSee = canSee;
      } else canSee = bot._canSee && dist < 46;

      if (canSee) { bot.state = 'combat'; bot.lastSeen = 0; }
      else { bot.lastSeen += dt; if (bot.lastSeen > 3) bot.state = 'patrol'; }

      if (bot.state === 'combat') {
        bot._aimT = 1;
        bot._aimP = Math.atan2((player.pos.y + 1.25) - (bot.pos.y + 1.25), Math.max(2, dist));
        // face player
        const want = Math.atan2(dx, dz);
        let diff = want - bot.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        bot.yaw += clamp(diff, -3.2 * dt, 3.2 * dt);

        // movement: keep range, strafe
        const desired = dist > 26 ? 1 : dist < 12 ? -1 : 0;
        let mx = 0, mz = 0;
        if (desired !== 0) { mx += (dx / (dist || 1)) * desired; mz += (dz / (dist || 1)) * desired; }
        mx += (-dz / (dist || 1)) * bot.strafe * 0.7;
        mz += (dx / (dist || 1)) * bot.strafe * 0.7;
        const sp = 3.1;
        bot.pos.x += mx * sp * dt; bot.pos.z += mz * sp * dt;
        const c = this.world.collide(bot.pos.x, bot.pos.z, 0.4);
        bot.pos.x = c.x; bot.pos.z = c.z;
        bot.walkPhase += dt * 7;
        bot.aimTime = (bot.aimTime || 0) + dt;

        // shooting
        bot.fireCd -= dt;
        if (canSee && bot.fireCd <= 0) {
          const muzzle = (bot.model && bot.model.muzzleWorld)
            ? bot.model.muzzleWorld(new THREE.Vector3())
            : new THREE.Vector3(bot.pos.x + Math.sin(bot.yaw) * 0.35, bot.pos.y + 1.25, bot.pos.z + Math.cos(bot.yaw) * 0.35);
          this.effects.muzzle(muzzle);
          const spreadBase = 0.5 + dist * 0.06;
          const aim = new THREE.Vector3(
            player.pos.x - muzzle.x + rand(-spreadBase, spreadBase),
            player.pos.y + 1.2 - muzzle.y + rand(-spreadBase, spreadBase),
            player.pos.z - muzzle.z + rand(-spreadBase, spreadBase)
          ).normalize();
          const end = muzzle.clone().addScaledVector(aim, Math.min(dist, 70));
          this.effects.tracer(muzzle, end, 0xffb060);
          this.audio.play('rifle', { vol: 0.55, rate: rand(0.95, 1.05), dist: Math.max(0, dist - 6), pan: clamp(dx / 20, -1, 1) });

          const acc = clamp(0.34 - dist * 0.006 - (player.speed > 3 ? 0.12 : 0) - (player.speed > 1 ? 0.05 : 0), 0.04, 0.3);
          if (Math.random() < acc) onPlayerHit(rand(5, 9), muzzle);
          bot.burst++;
          if (bot.burst >= 2 + Math.floor(Math.random() * 3)) { bot.burst = 0; bot.fireCd = rand(1.4, 3.4); }
          else bot.fireCd = rand(0.1, 0.16);
        }
      } else {
        bot._aimT = 0;
        // patrol
        if (!bot.waypoint || bot.pos.distanceTo(bot.waypoint) < 2.2 || Math.random() < 0.002) {
          const sp2 = this.spawns[Math.floor(Math.random() * this.spawns.length)];
          bot.waypoint = new THREE.Vector3(sp2[0] + rand(-10, 10), 0, sp2[1] + rand(-10, 10));
        }
        const wx = bot.waypoint.x - bot.pos.x, wz = bot.waypoint.z - bot.pos.z;
        const wd = Math.hypot(wx, wz) || 1;
        const want = Math.atan2(wx, wz);
        let diff = want - bot.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        bot.yaw += clamp(diff, -2.2 * dt, 2.2 * dt);
        bot.pos.x += (wx / wd) * 1.7 * dt; bot.pos.z += (wz / wd) * 1.7 * dt;
        const c = this.world.collide(bot.pos.x, bot.pos.z, 0.4);
        bot.pos.x = c.x; bot.pos.z = c.z;
        bot.walkPhase += dt * 5;
      }

      bot.pos.y = this.world.heightAt(bot.pos.x, bot.pos.z);
      bot.group.position.copy(bot.pos);
      bot.group.rotation.y = bot.yaw;
      if (bot.model) {
        bot.model.mixer.update(dt);
        if (bot.model.poseAim) bot.model.poseAim(bot._aimT || 0, bot._aimP || 0);
        const spd = bot.state === 'combat' ? 3.1 : 1.7;
        if (bot.state === 'combat') bot.model.play('Run', 0.2, Math.max(0.7, Math.min(1.35, spd / 3.2)));
        else bot.model.play('Walk', 0.25, Math.max(0.65, Math.min(1.3, spd / 1.9)));
      } else {
        const sw = Math.sin(bot.walkPhase) * (bot.state === 'combat' ? 0.5 : 0.35);
        bot.parts.legL.rotation.x = sw;
        bot.parts.legR.rotation.x = -sw;
        bot.parts.armL.rotation.x = -sw * 0.5;
      }
    }
  }
}
