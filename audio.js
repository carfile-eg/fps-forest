// WebAudio engine: real CC0 recordings + synthesized mechanical sounds + war ambience
const FILES = {
  pistol: 'audio/gun_pistol.ogg',
  rifle: 'audio/gun_rifle.ogg',
  sniper: 'audio/gun_sniper.ogg',
  shotgun: 'audio/gun_shotgun.ogg',
  explosion: 'audio/explosion.ogg',
  step1: 'audio/step_a.ogg',
  step2: 'audio/step_b.ogg',
  step3: 'audio/step_c.ogg'
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.ready = false;
    this.master = null;
  }

  async init(onProgress) {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.85;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 24; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.22;
    this.master.connect(comp).connect(this.ctx.destination);

    const names = Object.keys(FILES);
    let done = 0;
    await Promise.all(names.map(async (n) => {
      try {
        const res = await fetch(FILES[n]);
        const buf = await res.arrayBuffer();
        this.buffers[n] = await this.ctx.decodeAudioData(buf);
      } catch (e) { console.warn('audio load failed', n, e); }
      done++; onProgress && onProgress(done / names.length);
    }));
    this.noise = this._makeNoise(2);
    this.ready = true;
    this._startAmbience();
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  _makeNoise(sec) {
    const len = Math.floor(this.ctx.sampleRate * sec);
    const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  // vol: 0..1 base; dist: meters from listener (0 = at player)
  play(name, { vol = 1, rate = 1, dist = 0, pan = 0 } = {}) {
    if (!this.ready || !this.buffers[name]) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.buffers[name];
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    const att = 1 / (1 + Math.max(0, dist - 4) * 0.055);
    g.gain.value = vol * att;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(900, 16000 - dist * 260);
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) p.pan.value = Math.max(-1, Math.min(1, pan));
    src.connect(g).connect(lp);
    if (p) lp.connect(p).connect(this.master); else lp.connect(this.master);
    src.start(0);
    src.stop(ctx.currentTime + 4);
  }

  // ---- synthesized mechanical sounds ----
  _click(t, freq, dur, vol, type = 'bandpass') {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 1;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.2, dur + 0.02);
  }

  reload(kind) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    if (kind === 'out') { this._click(t, 1500, 0.09, 0.35); this._click(t + 0.03, 700, 0.12, 0.3); }
    else if (kind === 'in') { this._click(t, 1100, 0.08, 0.4); this._click(t + 0.05, 2600, 0.06, 0.28); this._click(t + 0.1, 800, 0.1, 0.3); }
    else if (kind === 'bolt') { this._click(t, 1800, 0.07, 0.32); this._click(t + 0.11, 900, 0.1, 0.34); }
    else this._click(t, 2200, 0.04, 0.2);
  }

  hitFlesh() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._click(t, 380, 0.07, 0.3, 'lowpass');
    this._click(t + 0.01, 160, 0.1, 0.22, 'lowpass');
  }

  hitMarker() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(); const g = this.ctx.createGain();
    o.type = 'square'; o.frequency.setValueAtTime(1750, t);
    g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.05);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.06);
  }

  empty() { if (this.ready) this._click(this.ctx.currentTime, 3000, 0.04, 0.25); }

  // ---- ambience: wind bed + distant war ----
  _startAmbience() {
    const ctx = this.ctx;
    const wind = ctx.createBufferSource();
    wind.buffer = this.noise; wind.loop = true;
    const wf = ctx.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 420; wf.Q.value = 0.7;
    const wg = ctx.createGain(); wg.gain.value = 0.05;
    wind.connect(wf).connect(wg).connect(this.master);
    wind.start(0);
    // slow gust modulation
    const lfo = ctx.createOscillator(); const lg = ctx.createGain();
    lfo.frequency.value = 0.07; lg.gain.value = 0.025;
    lfo.connect(lg).connect(wg.gain); lfo.start(0);

    const schedule = () => {
      if (!this.ready) return;
      const r = Math.random();
      if (r < 0.55) {
        // distant burst of small arms
        const n = 3 + Math.floor(Math.random() * 7);
        let d = 0;
        for (let i = 0; i < n; i++) {
          d += 0.06 + Math.random() * 0.16;
          setTimeout(() => this.play(Math.random() < 0.5 ? 'rifle' : 'pistol', {
            vol: 0.1 + Math.random() * 0.12, rate: 0.9 + Math.random() * 0.15,
            dist: 90 + Math.random() * 90, pan: Math.random() * 2 - 1
          }), d * 1000);
        }
      } else if (r < 0.82) {
        this.play('explosion', { vol: 0.16 + Math.random() * 0.12, rate: 0.7 + Math.random() * 0.3, dist: 110 + Math.random() * 100, pan: Math.random() * 2 - 1 });
      } else {
        this.play('sniper', { vol: 0.09, rate: 0.85, dist: 130 + Math.random() * 80, pan: Math.random() * 2 - 1 });
      }
      setTimeout(schedule, 2600 + Math.random() * 7000);
    };
    setTimeout(schedule, 1800);
  }
}
