// Slow dread: fills the time when the monster is away with distant sounds, dying lights and,
// rarely, a glimpse of it standing at the edge of the flashlight beam.
const GLIMPSE = { first: 35, gap: 100, max: 3, dark: 0.35, shown: 1.1 };

export class Director {
  constructor({ game, player, audio, lights, camera, canGlimpse }) {
    Object.assign(this, { game, player, audio, lights, camera, canGlimpse });
    this.eventTimer = 18;
    this.glimpseTimer = GLIMPSE.first;
    this.glimpses = 0;
    this.lightsKilled = 0;
    this.scene = null;       // the glimpse being played: { node, step, t }
  }

  // true while the flashlight must be dark
  get blackout() { return !!this.scene && this.scene.step !== 'shown'; }

  update(dt) {
    const m = this.game.monster;
    if (this.scene) { this.updateGlimpse(dt, m); return; }
    if (m && m.phase !== 'gone' && m.state === 'chase') return;

    this.eventTimer -= dt;
    if (this.eventTimer <= 0) {
      this.eventTimer = 25 + Math.random() * 30;
      if (this.lightsKilled < 4 && Math.random() < 0.3 && this.lights.kill(this.camera.position)) {
        this.lightsKilled++;
        this.audio.bulbDies();
      } else this.audio.distant();
    }

    this.glimpseTimer -= dt;
    if (this.glimpseTimer > 0 || this.glimpses >= GLIMPSE.max) return;
    this.glimpseTimer = 0.5;                                   // look again shortly if now is no good
    if (!m?.ready || m.phase !== 'gone' || m.goneTimer < 8 || this.player.hidden || this.game.hold) return;
    const node = m.glimpseNode();
    if (!node || !this.canGlimpse(node)) return;
    this.glimpses++;
    this.glimpseTimer = GLIMPSE.gap;
    this.scene = { node, step: 'before', t: GLIMPSE.dark };
    this.audio.flashFail();
  }

  updateGlimpse(dt, m) {
    const s = this.scene;
    s.t -= dt;
    if (s.t > 0) return;
    if (s.step === 'before') { m.showGlimpse(s.node); s.step = 'shown'; s.t = GLIMPSE.shown; }
    else if (s.step === 'shown') { s.step = 'after'; s.t = GLIMPSE.dark; this.audio.flashFail(); m.endGlimpse(); }
    else this.scene = null;
  }
}
