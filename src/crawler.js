import { Monster } from './monster.js';

// The one in the basement. It is blind: it never sees the player, it goes to whatever it hears.
// Standing still and crouching are silent. It never leaves the basement floor.
const SPEED = { wander: 1.0, investigate: 2.2, rush: 4.4 };
const HEARING = 1.5;          // hears everything this much farther than the one upstairs
const RUSH_RANGE = 6;         // a noise closer than this makes it charge
const TOUCH = 0.95;           // bumping into it is always the end
const HIDE_RANGE = 2.4;       // it can hear breathing in a hiding spot from here

export class Crawler extends Monster {
  constructor(opts) {
    super({
      ...opts, model: 'monster_v2_crawler.glb', keep: (n) => n.y < -3,
      points: [[0.6, 0.9], [0, 0.6], [-0.3, 0.4]],
    });
    this.goneTimer = 10;
    this.away = 0;
    this.exposed = 0;
    this.breathTimer = 0;
  }

  playerInBasement() { return this.player.feetY < -2.6; }

  spawn() {
    const p = this.player.pos;
    const far = this.nav.nodes
      .filter((n) => !n.doorNode && Math.hypot(n.x - p.x, n.z - p.z) > 14 && !this.inSight(n))
      .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
    const n = far[Math.floor(Math.random() * Math.min(6, far.length))];
    if (!n) return false;
    this.pos.set(n.x, n.y, n.z);
    Object.assign(this, { phase: 'active', state: 'wander', path: [], wait: 1, exposed: 0, away: 0, target: null });
    this.group.visible = true;
    return true;
  }

  despawn() {
    this.phase = 'gone';
    this.goneTimer = 12;
    this.group.visible = false;
    this.visible = false;
    this.path = [];
  }

  hearNearest() {
    let best = null;
    for (const n of this.game.noises) {
      if (Math.abs(n.y - this.pos.y) > 2) continue;
      const d = Math.hypot(n.x - this.pos.x, n.z - this.pos.z);
      if (d < n.radius * HEARING && (!best || d < best.d)) best = { ...n, d };
    }
    return best;
  }

  update(dt) {
    if (!this.ready) return;
    const p = this.player, below = this.playerInBasement();
    if (this.phase === 'gone') {
      if (below) this.goneTimer -= dt;
      if (this.goneTimer <= 0 && !this.spawn()) this.goneTimer = 3;
      return;
    }
    this.away = below ? 0 : this.away + dt;
    if (this.away > 15) { this.despawn(); return; }
    if (this.updateStun(dt)) return;

    this.senseTimer -= dt;
    if (this.senseTimer <= 0) { this.senseTimer = 0.1; this.visible = this.playerCanSee(); }

    const heard = this.hearNearest();
    if (heard) {
      this.state = heard.d < RUSH_RANGE ? 'rush' : 'investigate';
      const moved = !this.target || Math.hypot(this.target.x - heard.x, this.target.z - heard.z) > 0.8;
      this.target = { x: heard.x, z: heard.z };
      if (moved) this.goTo(heard.x, this.pos.y, heard.z);
      this.wait = 2.5;
    }

    const flat = this.flatDistToPlayer();
    if (below && Math.abs(p.feetY - this.pos.y) < 1) {
      if (!p.hidden && flat < TOUCH) { this.onCatch('It cannot see. It heard you.'); return; }
      if (p.hidden && flat < HIDE_RANGE && !p.holding) {
        this.exposed += dt;
        if (this.exposed > 0.7) { this.onCatch('It heard you breathing.'); return; }
      } else this.exposed = 0;
    }

    const speed = SPEED[this.state];
    let moving = false;
    if (this.path.length) moving = this.followPath(speed, dt);
    else if (this.target && Math.hypot(this.target.x - this.pos.x, this.target.z - this.pos.z) > 0.5 && this.nav.clear(this.pos, { ...this.target, y: this.pos.y })) {
      this.moveToward(this.target.x, this.target.z, speed, dt, true);
      moving = true;
      this.lastLeg = (this.lastLeg ?? 0) + dt;
      if (this.lastLeg > 3) { this.target = null; this.lastLeg = 0; }
    } else {
      // it got there: listen, then wander on
      this.target = null;
      this.lastLeg = 0;
      this.wait -= dt;
      if (this.wait <= 0) {
        this.state = 'wander';
        const c = this.nav.nodes.filter((n) => !n.doorNode && Math.hypot(n.x - this.pos.x, n.z - this.pos.z) > 5);
        // drifts loosely toward the player, so the basement never feels empty
        c.sort((a, b) => Math.hypot(a.x - p.pos.x, a.z - p.pos.z) - Math.hypot(b.x - p.pos.x, b.z - p.pos.z));
        const pool = Math.random() < 0.4 ? c.slice(0, Math.ceil(c.length / 3)) : c;
        const n = pool[Math.floor(Math.random() * pool.length)];
        if (n) this.goTo(n.x, n.y, n.z);
        this.wait = 1.5 + Math.random() * 3;
      }
    }
    this.play(!moving ? 'Idle' : this.state === 'rush' ? 'Run' : 'Walk', moving ? Math.max(0.35, speed / 2.6) : 1);
    this.mixer.update(dt);

    const vol = this.stepVolume();
    this.stepTimer -= dt * (moving ? speed : 0);
    if (this.stepTimer <= 0) { this.stepTimer = 0.55; this.audio.scuttle(vol, this.panToPlayer(), this.muffle()); }
    this.breathTimer -= dt;
    if (this.breathTimer <= 0) { this.breathTimer = 3 + Math.random() * 2; this.audio.wheeze(vol, this.panToPlayer(), this.muffle()); }

    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
  }

  debugText() { return `${this.phase} ${this.state} ${this.flatDistToPlayer().toFixed(1)} m path ${this.path.length}`; }
}
