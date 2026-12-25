// All sound is synthesised with the Web Audio API: no audio files.

export class Audio {
  constructor() {
    this.ctx = null;
    this.staticLevel = 0;
    this.volume = 0.9;
    this.onCaption = null;   // (text, seconds before the same text may show again)
  }

  setVolume(v) {
    this.volume = v;
    if (this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  caption(text, cooldown = 3) { this.onCaption?.(text, cooldown); }

  // Must be called from a user gesture (the click that starts the game).
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.out = ctx.createGain();            // the volume setting: everything goes through it
    this.out.gain.value = this.volume;
    this.out.connect(ctx.destination);
    this.master = ctx.createGain();
    // brick-wall-ish limiter so the loud moments (static at full + the terror layer) get loud
    // without hard digital clipping. The death scream bypasses it on purpose.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -8; this.limiter.knee.value = 4; this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002; this.limiter.release.value = 0.2;
    this.master.connect(this.limiter).connect(this.out);

    // shared white-noise buffer
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // ---- event bus with an echo that suits the room: made-up impulse responses, cross-faded
    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);
    this.rooms = {};
    for (const [name, secs, bright, wet] of [['soft', 0.35, 0.25, 0.25], ['hall', 1.5, 0.5, 0.5], ['stone', 2.6, 0.3, 0.75]]) {
      const n = Math.floor(ctx.sampleRate * secs), ir = ctx.createBuffer(2, n, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const o = ir.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < n; i++) { lp += ((Math.random() * 2 - 1) - lp) * bright; o[i] = lp * (1 - i / n) ** 3; }
      }
      const conv = ctx.createConvolver(); conv.buffer = ir;
      const g = ctx.createGain(); g.gain.value = 0;
      this.sfx.connect(g).connect(conv).connect(this.master);
      this.rooms[name] = { gain: g, wet };
    }

    // ---- rain: louder upstairs and by the windows, gone in the basement
    const rain = ctx.createBufferSource(); rain.buffer = this.noiseBuf; rain.loop = true;
    const rainBp = ctx.createBiquadFilter(); rainBp.type = 'bandpass'; rainBp.frequency.value = 1400; rainBp.Q.value = 0.4;
    this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0;
    rain.connect(rainBp).connect(this.rainGain).connect(this.master); rain.start();

    // ---- dread: a low beating pair that swells with the tension
    this.dreadGain = ctx.createGain(); this.dreadGain.gain.value = 0;
    this.dreadGain.connect(this.master);
    for (const f of [41, 43.5, 61.7]) {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      o.connect(this.dreadGain); o.start();
    }

    // ---- generator, once it runs
    this.genGain = ctx.createGain(); this.genGain.gain.value = 0;
    const genLp = ctx.createBiquadFilter(); genLp.type = 'lowpass'; genLp.frequency.value = 240;
    for (const f of [29, 58.4, 87]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(genLp); o.start(); }
    genLp.connect(this.genGain).connect(this.master);

    // ---- walkie-talkie static: noise -> band-pass -> distortion -> gain ----
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    this.staticBand = ctx.createBiquadFilter();
    this.staticBand.type = 'bandpass'; this.staticBand.frequency.value = 2200; this.staticBand.Q.value = 0.8;
    this.staticShape = ctx.createWaveShaper();
    this.setDistortion(0);
    this.staticGain = ctx.createGain();
    this.staticGain.gain.value = 0;
    src.connect(this.staticBand).connect(this.staticShape).connect(this.staticGain).connect(this.master);
    src.start();
    // a warbling carrier tone that creeps in when the signal is strong
    this.warble = ctx.createOscillator();
    this.warble.type = 'sawtooth'; this.warble.frequency.value = 90;
    this.warbleGain = ctx.createGain(); this.warbleGain.gain.value = 0;
    this.warble.connect(this.warbleGain).connect(this.staticShape);
    this.warble.start();

    // ---- room tone: very quiet low hum ----
    const hum = ctx.createOscillator(); hum.type = 'sine'; hum.frequency.value = 52;
    const humGain = ctx.createGain(); humGain.gain.value = 0.018;
    hum.connect(humGain).connect(this.master); hum.start();
    const air = ctx.createBufferSource(); air.buffer = this.noiseBuf; air.loop = true;
    const airLp = ctx.createBiquadFilter(); airLp.type = 'lowpass'; airLp.frequency.value = 220;
    const airGain = ctx.createGain(); airGain.gain.value = 0.02;
    air.connect(airLp).connect(airGain).connect(this.master); air.start();

    // ---- terror layer: plays while the player can see the monster ----
    // a dissonant low drone (minor seconds and a tritone) under a wavering high screech
    this.terrorGain = ctx.createGain(); this.terrorGain.gain.value = 0;
    const tShape = ctx.createWaveShaper();
    const tc = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = (i * 2) / 256 - 1; tc[i] = Math.tanh(x * 2.5); }
    tShape.curve = tc;
    tShape.connect(this.terrorGain).connect(this.master);
    this.terrorOsc = [];
    for (const [f, type, g] of [[55, 'sawtooth', 0.22], [58.3, 'sawtooth', 0.2], [77.8, 'square', 0.1], [110, 'sawtooth', 0.1]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      const og = ctx.createGain(); og.gain.value = g;
      o.connect(lp).connect(og).connect(tShape); o.start();
    }
    for (const [f, g] of [[1480, 0.05], [1568, 0.05], [2217, 0.03]]) {   // close high clusters: a screech
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 5 + Math.random() * 4;
      const lg = ctx.createGain(); lg.gain.value = f * 0.04;
      lfo.connect(lg).connect(o.frequency); lfo.start();
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * 1.2; bp.Q.value = 2;
      const og = ctx.createGain(); og.gain.value = g;
      o.connect(bp).connect(og).connect(tShape); o.start();
      this.terrorOsc.push(o);
    }
    this.terrorOn = false;
    this.terrorCool = 0;
  }

  // on: the player can see the monster right now. Called every frame.
  updateTerror(on, dt) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.terrorCool = Math.max(0, this.terrorCool - dt);
    if (on && !this.terrorOn && this.terrorCool <= 0) { this.stinger(); this.terrorCool = 7; }
    if (on !== this.terrorOn) {
      this.terrorGain.gain.cancelScheduledValues(t);
      this.terrorGain.gain.setValueAtTime(this.terrorGain.gain.value, t);
      this.terrorGain.gain.setTargetAtTime(on ? 0.85 : 0, t, on ? 0.06 : 0.3);   // in fast, out over ~1 s
    }
    this.terrorOn = on;
  }

  // sharp hit the moment it comes into view: a slammed low boom, a noise crack and a falling shriek
  stinger() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    this.tone({ from: 120, to: 32, dur: 1.2, gain: 0.9, type: 'sine' });
    this.burst({ dur: 0.35, freq: 1800, q: 0.7, type: 'bandpass', gain: 0.8, attack: 0.002 });
    this.burst({ dur: 0.6, freq: 180, gain: 0.7, attack: 0.002 });
    for (const [a, b] of [[2400, 900], [2550, 870], [1700, 640]]) {
      this.tone({ from: a, to: b, dur: 1.1, gain: 0.12, type: 'sawtooth' });
    }
  }

  setDistortion(amount) {
    const n = 256, curve = new Float32Array(n), k = 2 + amount * 60;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
    this.staticShape.curve = curve;
    this._dist = amount;
  }

  // level 0 (monster far away / gone / another floor) .. 1 (in sight). Called every frame.
  // Level 0 means a completely silent radio: no base hiss, gain exactly 0.
  updateStatic(level, dt, radioOn = true) {
    if (!this.ctx) return;
    if (!radioOn) level = 0;
    this.staticLevel += (level - this.staticLevel) * Math.min(1, dt * 4);
    if (level <= 0 && this.staticLevel < 0.004) this.staticLevel = 0;   // the smoothing never reaches 0 on its own
    if (this.staticLevel > 0.6) this.caption('[Radio shrieks with static]', 12);
    else if (this.staticLevel > 0.08) this.caption('[Radio crackles]', 12);
    const l = this.staticLevel, t = this.ctx.currentTime, gain = this.staticGain.gain;
    if (l <= 0) {
      // fade out, then hold at exactly 0
      gain.cancelScheduledValues(t);
      if (gain.value < 0.002) gain.setValueAtTime(0, t);
      else { gain.setValueAtTime(gain.value, t); gain.setTargetAtTime(0, t, 0.03); }
      this.warbleGain.gain.setTargetAtTime(0, t, 0.05);
      return;
    }
    // crackle: random dropouts and pops; sparse and faint when far, violent when close
    const crackle = Math.random() < 0.35 - l * 0.25 ? 0 : 1 + (Math.random() - 0.5) * (0.5 + l * 1.4);
    const g = (0.02 + Math.pow(l, 1.3) * 0.48) * Math.max(0, crackle);
    gain.setTargetAtTime(g, t, 0.03);
    this.staticBand.frequency.setTargetAtTime(2200 - l * 1400 + (Math.random() - 0.5) * l * 900, t, 0.05);
    this.warbleGain.gain.setTargetAtTime(l > 0.35 ? (l - 0.35) * 0.5 : 0, t, 0.08);
    this.warble.frequency.setTargetAtTime(70 + l * 120 + Math.sin(t * 9) * 25 * l, t, 0.05);
    if (Math.abs(l - this._dist) > 0.08) this.setDistortion(l);
  }

  burst({ dur = 0.15, freq = 800, q = 1, type = 'lowpass', gain = 0.3, attack = 0.005, when = 0, pan = 0 }) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + when;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
    s.connect(f).connect(g).connect(p).connect(this.sfx);
    s.start(t, Math.random() * 1.5, dur + 0.05);
  }

  tone({ from = 200, to = 100, dur = 0.3, gain = 0.1, type = 'sine', when = 0 }) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + when;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfx);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // the player's own step: a light, short shoe tap (high and quiet) so it can never be mistaken
  // for the monster's heavy low thud
  footstep(sprint, soft = false) {
    if (soft) { this.burst({ dur: 0.05, freq: 500, gain: 0.02, attack: 0.01 }); return; }
    this.burst({ dur: 0.04, freq: 1500 + Math.random() * 300, type: 'bandpass', q: 1.2, gain: sprint ? 0.05 : 0.03, attack: 0.002 });
    this.burst({ dur: 0.025, freq: 3200, type: 'highpass', gain: sprint ? 0.02 : 0.012, attack: 0.001, when: 0.01 });
  }

  doorOpen(vol = 1, slow = false) {
    const d = slow ? 1.6 : 0.5;
    this.tone({ from: 180, to: 320, dur: d, gain: 0.05 * vol, type: 'sawtooth' }); // hinge creak
    this.burst({ dur: 0.12, freq: 900, gain: 0.2 * vol });                          // latch
    if (slow) this.tone({ from: 250, to: 140, dur: 1.2, gain: 0.05 * vol, type: 'sawtooth', when: 0.5 });
  }

  doorClose(vol = 1) {
    this.tone({ from: 260, to: 170, dur: 0.35, gain: 0.04 * vol, type: 'sawtooth' });
    this.burst({ dur: 0.2, freq: 260, gain: 0.5 * vol, when: 0.33 });
  }

  rattle() {
    for (let i = 0; i < 4; i++) this.burst({ dur: 0.05, freq: 1700, type: 'bandpass', q: 3, gain: 0.35, when: i * 0.085 });
    this.burst({ dur: 0.1, freq: 300, gain: 0.25, when: 0.05 });
  }

  click() { this.burst({ dur: 0.03, freq: 3000, type: 'highpass', gain: 0.15 }); }

  pickup() {
    this.tone({ from: 880, to: 880, dur: 0.12, gain: 0.08 });
    this.tone({ from: 1320, to: 1320, dur: 0.25, gain: 0.08, when: 0.1 });
  }

  // breaker reset: a heavy metal clunk, then the building's mains humming up and tubes ticking on
  breaker() {
    if (!this.ctx) return;
    this.burst({ dur: 0.55, freq: 110, gain: 0.95, attack: 0.003 });
    this.burst({ dur: 0.08, freq: 1900, type: 'bandpass', q: 3, gain: 0.55 });
    this.burst({ dur: 0.35, freq: 420, type: 'bandpass', q: 2, gain: 0.4, when: 0.04 });
    const ctx = this.ctx, t = ctx.currentTime + 0.15;
    for (const [mult, g] of [[1, 0.14], [2, 0.07], [3, 0.035]]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(18 * mult, t);
      o.frequency.exponentialRampToValueAtTime(60 * mult, t + 1.3);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      const gn = ctx.createGain();
      gn.gain.setValueAtTime(0.0001, t);
      gn.gain.exponentialRampToValueAtTime(g, t + 1.1);
      gn.gain.setValueAtTime(g, t + 1.8);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
      o.connect(lp).connect(gn).connect(this.master);
      o.start(t); o.stop(t + 3.5);
    }
    for (let i = 0; i < 6; i++) this.burst({ dur: 0.04, freq: 2500 + Math.random() * 1500, type: 'highpass', gain: 0.12, when: 0.5 + Math.random() * 1.4 });
  }

  // the panel door creaking while the fuse goes in
  panelStart() {
    this.burst({ dur: 0.18, freq: 700, type: 'bandpass', q: 6, gain: 0.18 });
    this.burst({ dur: 0.05, freq: 2600, type: 'bandpass', q: 4, gain: 0.2, when: 0.2 });
  }

  unlock() {
    this.burst({ dur: 0.06, freq: 2200, type: 'bandpass', q: 4, gain: 0.4 });
    this.burst({ dur: 0.25, freq: 300, gain: 0.5, when: 0.25 });
  }

  // heavy step of the monster; vol already scaled by distance
  // One bare foot coming down, heel first: a heavy dull thud, then the wet slap of skin
  // flattening on the floor and the toes peeling after it. `heavy` 0..1 (a running step lands harder).
  monsterStep(vol, pan, heavy = 0, muffled = 0) {
    if (vol < 0.004) return;
    this.caption(`[${heavy ? 'Running' : 'Heavy'} footsteps${pan < -0.4 ? ', left' : pan > 0.4 ? ', right' : ''}]`, 5);
    const g = vol * (1 + heavy * 0.5) * (muffled ? 0.75 : 1);
    if (muffled) {      // through a wall only the thud arrives
      this.burst({ dur: 0.24, freq: 75 + Math.random() * 20, gain: Math.min(0.9, g * 1.1), pan, attack: 0.012 });
      return;
    }
    this.burst({ dur: 0.22, freq: 95 + Math.random() * 30, gain: Math.min(0.9, g * 1.1), pan, attack: 0.006 });
    this.burst({ dur: 0.07, freq: 850 + Math.random() * 250, type: 'bandpass', q: 1.4, gain: Math.min(0.4, g * 0.45), pan, when: 0.035 });
    this.burst({ dur: 0.05, freq: 1900 + Math.random() * 600, type: 'bandpass', q: 2.5, gain: Math.min(0.16, g * 0.16), pan, when: 0.11 + Math.random() * 0.03 });
  }

  // ---- the place: called a few times a second
  // echo: soft | hall | stone. rain, dread, generator: 0..1
  setPlace({ echo, rain, dread, generator }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const [name, r] of Object.entries(this.rooms)) r.gain.gain.setTargetAtTime(name === echo ? r.wet : 0, t, 0.25);
    this.rainGain.gain.setTargetAtTime(rain * 0.09, t, 0.4);
    this.dreadGain.gain.setTargetAtTime(dread * 0.16, t, 1.5);
    this.genGain.gain.setTargetAtTime(generator * 0.2, t, 0.4);
  }

  thunder(near) {
    this.caption('[Thunder]', 6);
    this.burst({ dur: 3.2, freq: 130, gain: 0.3 + near * 0.4, attack: 0.08 });
    this.burst({ dur: 1.6, freq: 380, gain: 0.12 + near * 0.2, attack: 0.03, when: 0.1 });
  }

  // the generator catching
  generatorStart() {
    this.caption('[The generator roars to life]');
    for (let i = 0; i < 5; i++) this.burst({ dur: 0.2, freq: 150, gain: 0.7, when: i * 0.28 });
    this.tone({ from: 20, to: 58, dur: 2, gain: 0.4, type: 'sawtooth', when: 0.4 });
  }
  crank() { for (let i = 0; i < 8; i++) this.burst({ dur: 0.18, freq: 260, type: 'bandpass', q: 3, gain: 0.35, when: i * 0.48 }); }
  valve() {
    this.caption('[Metal squeals]');
    for (let i = 0; i < 4; i++) this.tone({ from: 620 + i * 60, to: 540 + Math.random() * 300, dur: 0.6, gain: 0.05, type: 'sawtooth', when: i * 0.72 });
  }
  page() { this.burst({ dur: 0.18, freq: 2600, type: 'bandpass', q: 0.8, gain: 0.14, attack: 0.05 }); }
  keypad(ok) { for (const [i, f] of (ok ? [660, 880, 1320] : [220, 180]).entries()) this.tone({ from: f, to: f, dur: 0.14, gain: 0.1, type: 'square', when: i * 0.13 }); }
  key() { this.tone({ from: 740, to: 740, dur: 0.05, gain: 0.05, type: 'square' }); }
  tape() {
    this.burst({ dur: 0.06, freq: 1500, type: 'bandpass', q: 2, gain: 0.4 });
    this.burst({ dur: 6, freq: 700, type: 'bandpass', q: 0.7, gain: 0.05, attack: 0.5, when: 0.2 });
    this.mutter(5, 0.05, 110);
  }
  throwIt() { this.burst({ dur: 0.2, freq: 900, type: 'bandpass', q: 0.8, gain: 0.1, attack: 0.08 }); }
  smash(vol, pan) {
    this.caption('[Glass breaks]');
    this.burst({ dur: 0.25, freq: 3600, type: 'highpass', gain: 0.6 * vol, attack: 0.001, pan });
    for (let i = 0; i < 7; i++) this.tone({ from: 2400 + Math.random() * 3000, to: 2000, dur: 0.12, gain: 0.05 * vol, when: 0.03 + Math.random() * 0.3 });
  }
  elevator() {
    this.caption('[The elevator grinds upward]');
    this.burst({ dur: 3.4, freq: 170, gain: 0.5, attack: 0.3 });
    this.tone({ from: 52, to: 64, dur: 3.2, gain: 0.25, type: 'triangle' });
    for (const [i, f] of [988, 784].entries()) this.tone({ from: f, to: f, dur: 0.7, gain: 0.12, when: 3.3 + i * 0.4 });
  }
  doorSlam() {
    this.caption('[Something hits the gallery door]', 1);
    this.burst({ dur: 0.5, freq: 120, gain: 1, attack: 0.002 });
    this.burst({ dur: 0.2, freq: 700, type: 'bandpass', q: 1.5, gain: 0.5, attack: 0.002 });
  }
  breakFree() {
    this.burst({ dur: 0.3, freq: 500, type: 'bandpass', gain: 0.8, attack: 0.002 });
    this.gasp();
  }
  scuttle(vol, pan, muffled) {
    if (vol < 0.01) return;
    this.caption('[Something crawls]', 6);
    for (let i = 0; i < 3; i++) this.burst({ dur: 0.05, freq: muffled ? 420 : 1300 + Math.random() * 700, type: 'bandpass', q: 1.5, gain: vol * (muffled ? 0.2 : 0.4), attack: 0.002, pan, when: i * 0.09 + Math.random() * 0.03 });
  }
  wheeze(vol, pan, muffled) {
    if (vol < 0.01) return;
    this.caption('[A long wet breath]', 8);
    this.burst({ dur: 1.4, freq: muffled ? 300 : 620, type: 'bandpass', q: 2.2, gain: vol * 0.4, attack: 0.6, pan });
  }

  // speech with the words worn off: buzzing syllables through a vowel filter
  mutter(secs, gain, pitch) {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime + 0.1;
    for (let t = 0; t < secs; t += 0.13 + Math.random() * 0.13) {
      if (Math.random() < 0.16) continue;
      const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain(), at = t0 + t, d = 0.08 + Math.random() * 0.09;
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(pitch * (0.9 + Math.random() * 0.25), at);
      f.type = 'bandpass'; f.frequency.value = [520, 760, 1150, 1700][Math.floor(Math.random() * 4)]; f.Q.value = 4;
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain, at + 0.02); g.gain.linearRampToValueAtTime(0, at + d);
      o.connect(f).connect(g).connect(this.master);
      o.start(at); o.stop(at + d + 0.02);
    }
  }
  // a voice on the walkie-talkie. The false one is a shade too low.
  radioVoice(secs, wrong) {
    this.burst({ dur: 0.12, freq: 2200, type: 'bandpass', q: 1, gain: 0.25 });
    this.burst({ dur: secs, freq: 2400, type: 'bandpass', q: 0.8, gain: 0.03, attack: 0.05 });
    this.mutter(secs, 0.22, wrong ? 168 : 205);
    this.burst({ dur: 0.1, freq: 2600, type: 'bandpass', q: 1, gain: 0.2, when: secs + 0.1 });
  }

  alarm(on) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (!on) { this.alarmGain?.gain.setTargetAtTime(0, t, 0.1); return; }
    this.caption('[Alarm]', 20);
    const o = this.ctx.createOscillator(), lfo = this.ctx.createOscillator(), depth = this.ctx.createGain(), lp = this.ctx.createBiquadFilter();
    this.alarmGain = this.ctx.createGain();
    o.type = 'square'; o.frequency.value = 520; lfo.type = 'square'; lfo.frequency.value = 0.9; depth.gain.value = 90;
    lp.type = 'lowpass'; lp.frequency.value = 1100; this.alarmGain.gain.value = 0.07;
    lfo.connect(depth).connect(o.frequency);
    o.connect(lp).connect(this.alarmGain).connect(this.sfx);
    o.start(); lfo.start();
  }

  // It is smelling round a hiding spot: two wet breaths in.
  sniff(vol, pan) {
    this.caption('[Sniffing, very close]', 4);
    for (const when of [0, 0.28]) this.burst({ dur: 0.24, freq: 1300 + Math.random() * 500, type: 'bandpass', q: 1.6, gain: 0.28 * vol, attack: 0.12, pan, when });
  }

  // The only thing that gives it away while it stands and waits: a dry click in the throat.
  throatClick(vol, pan) {
    if (vol < 0.02) return;
    this.caption('[Clicking]', 4);
    for (let i = 0; i < 5; i++) this.burst({ dur: 0.03, freq: 1100 + i * 60, type: 'bandpass', q: 7, gain: 0.5 * vol, attack: 0.002, pan, when: i * (0.07 + Math.random() * 0.03) });
  }

  // The player, out of breath.
  gasp() {
    this.caption('[You gasp for air]', 1);
    this.burst({ dur: 0.5, freq: 1500, type: 'bandpass', q: 0.9, gain: 0.4, attack: 0.2 });
    this.burst({ dur: 0.6, freq: 800, type: 'bandpass', q: 0.9, gain: 0.25, attack: 0.1, when: 0.5 });
  }

  flashFail() {
    this.burst({ dur: 0.03, freq: 2600, type: 'highpass', gain: 0.2 });
    this.tone({ from: 60, to: 34, dur: 1.1, gain: 0.22 });
  }

  bulbDies() {
    this.caption('[A light burns out]', 1);
    for (let i = 0; i < 5; i++) this.burst({ dur: 0.05, freq: 3000, type: 'highpass', gain: 0.09, when: Math.random() });
    this.burst({ dur: 0.12, freq: 2400, type: 'bandpass', q: 2, gain: 0.3, when: 1.1 });
  }

  // Something elsewhere in the building. Never the monster: it only sets the mood.
  distant() {
    if (!this.ctx) return;
    const pan = Math.random() * 1.6 - 0.8;
    const pick = Math.floor(Math.random() * 4);
    if (pick === 0) {
      this.caption('[A door closes, far away]');
      this.burst({ dur: 0.5, freq: 160, gain: 0.3, pan });
    } else if (pick === 1) {
      this.caption('[Something is dragged across the floor above]');
      for (let i = 0; i < 3; i++) this.burst({ dur: 0.9, freq: 210, type: 'bandpass', q: 2, gain: 0.22, attack: 0.3, pan, when: i * 1.1 });
    } else if (pick === 2) {
      this.caption('[Three slow knocks]');
      for (let i = 0; i < 3; i++) this.burst({ dur: 0.14, freq: 240, gain: 0.3, pan, when: i * 0.75 });
    } else {
      this.caption('[Pipes groan]');
      this.tone({ from: 92, to: 61, dur: 2.6, gain: 0.07, type: 'triangle' });
    }
  }

  scream() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(1.0, t + 0.04);
    out.gain.setValueAtTime(1.0, t + 1.3);
    out.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
    const shape = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = (i * 2) / 256 - 1; curve[i] = Math.tanh(x * 6); }
    shape.curve = curve;
    shape.connect(out).connect(this.out);
    for (const [f0, f1, type] of [[620, 1500, 'sawtooth'], [655, 1380, 'square'], [311, 760, 'sawtooth']]) {
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + 0.25);
      o.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + 2.1);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 27 + Math.random() * 9;
      const lg = ctx.createGain(); lg.gain.value = 90;
      lfo.connect(lg).connect(o.frequency);
      const g = ctx.createGain(); g.gain.value = 0.3;
      o.connect(g).connect(shape);
      o.start(t); lfo.start(t); o.stop(t + 2.3); lfo.stop(t + 2.3);
    }
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.6;
    const ng = ctx.createGain(); ng.gain.value = 0.7;
    n.connect(bp).connect(ng).connect(shape);
    n.start(t); n.stop(t + 2.3);
    this.staticGain.gain.setTargetAtTime(0, t, 0.05);
  }
}
