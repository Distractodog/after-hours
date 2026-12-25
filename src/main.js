import * as THREE from 'three';
import mapData from './data/map.json';
import { buildWorld } from './world/builder.js';
import { Physics } from './physics.js';
import { Player } from './player.js';
import { Minimap } from './minimap.js';
import { Lights } from './lights.js';
import { Audio } from './audio.js';
import { Monster } from './monster.js';
import { Crawler } from './crawler.js';
import { Director } from './director.js';
import { Objectives, bottleMesh } from './objectives.js';
import { Radio, NOTES, ENDINGS } from './story.js';
import { Fx, Dust, Storm, beamTexture } from './fx.js';
import { Held } from './hands.js';
import { Gamepad, setupTouch, isTouch } from './input.js';
import { settings, bindSettings, DIFFICULTY } from './settings.js';
import { seededRandom, dailySeed, today, checkpoint, records, clockText } from './run.js';

const params = new URLSearchParams(location.search);
const data = mapData;
const DEBUG = params.has('debug');
const FH = data.settings.floorHeight;
const $ = (id) => document.getElementById(id);

// ---------- renderer / scene ----------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 90);
scene.add(camera);
const held = new Held();
const fx = new Fx(renderer, scene, camera, held);
addEventListener('resize', () => fx.resize());

// ---------- world ----------
const world = buildWorld(data);
scene.add(world.group);
const physics = new Physics(world.colliders, world.surfaces);
const lights = new Lights(scene, world.fixtures);
const audio = new Audio();
const storm = new Storm({ scene, world, data, audio });
const dust = new Dust(scene);
const roomData = Object.fromEntries(data.rooms.map((r) => [r.id, r]));

// ---------- player and flashlight ----------
const player = new Player(camera, physics, canvas);
const start = data.settings.playerStart;
player.spawn = { x: start.x, z: start.z, y: world.levelY(start.floor), facingDeg: start.facingDeg };
player.teleport(player.spawn.x, player.spawn.z, player.spawn.y, player.spawn.facingDeg);
const gamepad = new Gamepad(player);
setupTouch(player);

const flashlight = new THREE.SpotLight(0xfff1d6, 0, 26, 0.52, 0.35, 1.5);
flashlight.position.set(0.22, -0.2, -0.15);
flashlight.target.position.set(0.02, -0.03, -4);
flashlight.map = beamTexture();
flashlight.castShadow = true;
flashlight.shadow.mapSize.set(1024, 1024);
flashlight.shadow.camera.near = 0.3;
flashlight.shadow.camera.far = 26;
flashlight.shadow.bias = -0.0008;
camera.add(flashlight, flashlight.target);
const BEAM = 80;
let flashOn = true;
const aim = new THREE.Vector3();
let beam = 0, beamGain = 1; // how bright the light is, 0..1, and the correction for close walls
let flashDip = 0;          // seconds left of a flicker
function setFlash(on) { flashOn = on; }

// ---------- game state ----------
const game = {
  state: 'title',        // title | playing | paused | reading | riding | struggle | dying | leaving | won | dead
  mode: 'normal',        // normal | daily
  hold: null,            // { thing, t } while E is held
  eHeld: false,
  noises: [],            // things the monsters can hear: { x, y, z, radius }
  monster: null,         // the one upstairs
  crawler: null,         // the one in the basement
  time: 0,
  diff: DIFFICULTY[settings.difficulty],   // fixed when the run starts
  battery: 1,            // charge of the one in the flashlight, 0..1
  spares: 0,
  bottles: 0,
  hideSeen: false,       // the monster watched the player get into the current hiding spot
  brokeFree: false,      // the one escape from its hands is used up
  poweredFloors: new Set(),
  started: false,
};
const creatures = () => [game.monster, game.crawler].filter(Boolean);
function noise(x, y, z, radius, global = false) {
  game.noises.push({ x, y, z, radius, global });
}

// a flat battery still gives a faint glow, too weak to be seen by, so nobody is stuck in the dark
const flashVisible = () => flashOn && game.battery > 0;
function updateFlash(dt) {
  if (flashOn && game.state === 'playing') {
    const before = game.battery;
    game.battery = Math.max(0, game.battery - dt / game.diff.batteryLife);
    if (before > 0.2 && game.battery <= 0.2) say(game.spares ? 'The light is fading. Press R to change the battery.' : 'The light is fading.');
    // it stutters when the battery is low and when a monster is close
    const risk = Math.max(game.battery < 0.15 ? 0.6 : 0, audio.staticLevel > 0.4 ? audio.staticLevel : 0);
    if (flashDip <= 0 && Math.random() < risk * dt * (settings.calm ? 0.3 : 1.5)) flashDip = 0.06 + Math.random() * 0.12;
  }
  flashDip -= dt;
  let i = !flashOn || director.blackout ? 0 : game.battery <= 0 ? 0.08 : Math.min(1, 0.35 + game.battery * 3.25);
  if (flashDip > 0) i *= settings.calm ? 0.6 : 0.15;
  // like an eye adjusting: pointed at something close, the beam does not burn it white
  const d = camera.getWorldDirection(aim), c = camera.position;
  const near = Math.min(9, physics.raycast(c.x, c.y, c.z, d.x, d.y, d.z, 9));
  beamGain += (THREE.MathUtils.clamp((near / 6.5) ** 1.4, 0.05, 1) - beamGain) * Math.min(1, dt * 7);
  beam = i;
  flashlight.intensity = i * BEAM * beamGain;
}

// ---------- UI ----------
const ui = Object.fromEntries(['prompt', 'msg', 'stamina', 'objective', 'holdWrap', 'hold', 'vignette', 'hud', 'battery', 'breathWrap', 'breath', 'caption', 'radio', 'fade', 'struggle', 'struggleBar'].map((id) => [id, $(id)]));
function updateObjectiveHud() {
  const inv = [`Batteries ${game.spares}`, `Bottles ${game.bottles}`];
  if (objectives.state?.notes.length) inv.push(`Notes ${objectives.state.notes.length} / ${NOTES.length}`);
  ui.objective.textContent = [...(objectives.state ? objectives.list() : []), inv.join('   ')].join('\n');
}
// captions for sounds; the same text does not repeat until its cooldown is over
let captionTimer = 0;
const captionAt = new Map();
audio.onCaption = (text, cooldown) => {
  if (!settings.captions || game.state === 'title' || game.time < (captionAt.get(text) ?? 0)) return;
  captionAt.set(text, game.time + cooldown);
  ui.caption.textContent = text;
  captionTimer = 2.5;
};
let msgTimer = 0, radioTimer = 0;
function say(text, seconds = 2.2) {
  ui.msg.textContent = text;
  ui.msg.style.opacity = 1;
  msgTimer = seconds;
}
function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('show', s.id === id);
}
// film grain: a small noise tile, jittered every frame
{
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), img = g.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  $('grain').style.backgroundImage = `url(${c.toDataURL()})`;
}

// ---------- the lab computer ----------
const terminal = {
  isOpen: false, digits: [], at: 0,
  open(order, submit) {
    Object.assign(this, { isOpen: true, digits: [0, 0, 0, 0], at: 0, submit });
    $('termOrder').replaceChildren(...order.map((name) => { const s = document.createElement('span'); s.textContent = name.toUpperCase(); s.className = `c-${name}`; return s; }));
    $('termNote').textContent = 'Numbers or arrows to set, E to enter, Backspace to leave';
    $('terminal').classList.add('show');
    player.active = false; player.keys.clear();
    this.draw();
  },
  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    $('terminal').classList.remove('show');
    if (game.state === 'playing') player.active = true;
  },
  draw() {
    $('termDigits').replaceChildren(...this.digits.map((d, i) => { const s = document.createElement('span'); s.textContent = d; s.className = i === this.at ? 'on' : ''; return s; }));
  },
  key(code) {
    const n = /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1];
    if (n !== undefined) { this.digits[this.at] = Number(n); this.at = Math.min(3, this.at + 1); }
    else if (code === 'ArrowUp' || code === 'KeyW') this.digits[this.at] = (this.digits[this.at] + 1) % 10;
    else if (code === 'ArrowDown' || code === 'KeyS') this.digits[this.at] = (this.digits[this.at] + 9) % 10;
    else if (code === 'ArrowLeft' || code === 'KeyA') this.at = (this.at + 3) % 4;
    else if (code === 'ArrowRight' || code === 'KeyD') this.at = (this.at + 1) % 4;
    else if (code === 'Backspace' || code === 'KeyC') { this.close(); return; }
    else if (code === 'KeyE' || code === 'Enter' || code === 'NumpadEnter') {
      if (this.submit(this.digits.join(''))) this.close();
      else { $('termNote').textContent = 'WRONG CODE'; noise(player.pos.x, player.feetY, player.pos.z, 9); }
      return;
    } else return;
    audio.key();
    this.draw();
  },
};
for (let i = 0; i < 10; i++) {
  const b = document.createElement('button'); b.textContent = (i + 1) % 10;
  b.addEventListener('click', () => terminal.key(`Digit${(i + 1) % 10}`));
  $('termPad').append(b);
}
$('termEnter').addEventListener('click', () => terminal.key('KeyE'));
$('termLeave').addEventListener('click', () => terminal.close());

// ---------- reading a note: the world waits ----------
function openPaper(title, text) {
  game.state = 'reading';
  player.active = false; player.keys.clear();
  $('paperTitle').textContent = title;
  $('paperText').textContent = text;
  show('paper');
}
function closePaper() {
  if (game.state !== 'reading') return;
  if (readingFrom) { game.state = 'paused'; readingFrom = false; show('paused'); return; }
  game.state = 'playing';
  player.active = true;
  show(null);
}
let readingFrom = false;      // opened from the pause screen
$('paperClose').addEventListener('click', closePaper);

// ---------- objectives ----------
const objectives = new Objectives({
  scene, world, data, game, player, audio, lights, say, noise, terminal, floorHeight: FH,
  openDoor: (...a) => openDoor(...a), read: openPaper, changed: updateObjectiveHud,
});
const radio = new Radio({ audio, show: (text, s) => { ui.radio.textContent = text; radioTimer = s; } });
objectives.onProgress = () => radio.progress();
objectives.onCheckpoint = saveCheckpoint;
objectives.onIris = () => radio.speak('freed');
objectives.onBreaker = (p) => {
  if (objectives.allPowered) radio.speak('release');
  if (!game.monster) return;
  const O = data.settings.objective;
  game.monster.respawnCut = objectives.power * O.respawnCutPerPanel;
  game.monster.respawnMinGap = O.respawnMinGap;
  game.monster.alert(p.x, p.base, p.z, O.alertDelay);
};
objectives.ride = (x, z, y) => {
  game.state = 'riding';
  game.ride = { t: 0, x, z, y };
  player.active = false; player.keys.clear();
  audio.elevator();
};
objectives.onFinale = () => {
  game.monster?.startHunt(objectives.cfg.hunterStart);
  player.adrenaline = 2.2;
  lights.powerFloor(1, FH, true);
  radio.queue.length = 0;
  radio.quiet = 2.5;
  radio.speak('run');
};
objectives.onExit = () => {
  game.state = 'leaving';
  game.leaveTimer = 1.8;
  player.active = false; player.keys.clear();
  objectives.exitDoor.locked = false;
  audio.unlock();
  audio.alarm(false);
  openDoor(objectives.exitDoor, true);
};

// ---------- starting, pausing, ending ----------
function saveCheckpoint() {
  if (game.mode !== 'normal' || objectives.finale) return;
  checkpoint.save({
    seed: game.seed, difficulty: game.difficulty, time: game.time, state: objectives.state,
    battery: game.battery, spares: game.spares, bottles: game.bottles, brokeFree: game.brokeFree,
    at: { x: player.pos.x, z: player.pos.z, y: player.feetY, facingDeg: player.facingDeg },
  });
  audio.caption('[Checkpoint]', 1);
}

// everything that depends on the seed and the difficulty, once, when the night starts
function startRun(mode, saved) {
  if (game.started) return;
  game.started = true;
  game.mode = mode;
  game.difficulty = saved?.difficulty ?? (mode === 'daily' ? 'normal' : settings.difficulty);
  game.diff = DIFFICULTY[game.difficulty] ?? DIFFICULTY.normal;
  game.seed = saved?.seed ?? (mode === 'daily' ? dailySeed() : Number(params.get('seed') ?? Math.floor(Math.random() * 2 ** 31)));
  player.breathSeconds = game.diff.breath;
  if (game.monster) game.monster.goneTimer *= game.diff.gap;
  objectives.start(seededRandom(game.seed), saved?.state);
  if (saved) {
    Object.assign(game, { time: saved.time, battery: saved.battery, spares: saved.spares, bottles: saved.bottles, brokeFree: saved.brokeFree });
    player.teleport(saved.at.x, saved.at.z, saved.at.y, saved.at.facingDeg);
    radio.used.set('hello', 1);
    if (game.monster) game.monster.goneTimer = 25;
  } else say('Iris went missing in here eleven days ago. Her radio is still on.', 5);
  updateObjectiveHud();
  for (const el of document.querySelectorAll('[data-setting=difficulty]')) el.disabled = true;
}

function pause() {
  terminal.close();
  game.state = 'paused';
  player.active = false;
  player.keys.clear();
  game.eHeld = false;
  $('pausedNotes').replaceChildren(...(objectives.state?.notes ?? []).map((id) => {
    const n = NOTES.find((k) => k.id === id), b = document.createElement('button');
    b.textContent = n.title;
    b.addEventListener('click', () => { readingFrom = true; openPaper(n.title, n.text); });
    return b;
  }));
  show('paused');
}
let settingsFrom = 'title';
for (const b of document.querySelectorAll('.openSettings')) b.addEventListener('click', () => { settingsFrom = b.closest('.screen').id; show('settings'); });
$('settingsBack').addEventListener('click', () => show(settingsFrom));

const needsLock = () => !DEBUG && !isTouch && !gamepad.used;
function begin(mode = 'normal', saved = null) {
  document.activeElement?.blur();        // or Space, held for breath, would press the button again
  audio.start();
  startRun(mode, saved);
  game.state = 'playing';
  player.active = true;
  show(null);
  // browsers refuse the lock for a second after Esc: go back to the pause screen, not a game without a mouse
  if (needsLock()) Promise.resolve(canvas.requestPointerLock()).catch(() => { if (game.state === 'playing') pause(); });
}
$('startBtn').addEventListener('click', () => { checkpoint.clear(); begin(); });
$('dailyBtn').addEventListener('click', () => begin('daily'));
$('resumeBtn').addEventListener('click', () => begin());
const saved = checkpoint.load();
if (saved && DIFFICULTY[saved.difficulty]) {
  $('continueBtn').hidden = false;
  $('continueBtn').textContent = `CONTINUE  ${clockText(saved.time)}`;
  $('continueBtn').addEventListener('click', () => begin('normal', saved));
}
{
  const r = records.load(), parts = [];
  for (const d of Object.keys(DIFFICULTY)) if (r.best[d]) parts.push(`${d} ${clockText(r.best[d])}`);
  if (r.best[`daily:${today()}`]) parts.push(`tonight's challenge ${clockText(r.best[`daily:${today()}`])}`);
  if (r.endings.length) $('records').textContent = `Endings found ${r.endings.length} / ${Object.keys(ENDINGS).length}${parts.length ? `     Best: ${parts.join(', ')}` : ''}`;
}
for (const b of document.querySelectorAll('.restart')) b.addEventListener('click', () => location.reload());
document.addEventListener('pointerlockchange', () => {
  if (!needsLock() || document.pointerLockElement === canvas) return;
  if (game.state === 'playing') pause();
  else if (game.state === 'reading' && !readingFrom) { closePaper(); pause(); }
});

function endGame(state) {
  game.state = state;
  player.active = false;
  player.keys.clear();
  audio.alarm(false);
  if (document.pointerLockElement) document.exitPointerLock();
  if (state === 'won') {
    const id = objectives.ending(), e = ENDINGS[id];
    const best = records.win(game.mode === 'daily' ? `daily:${today()}` : game.difficulty, game.time, id);
    checkpoint.clear();
    $('winTitle').textContent = e.title;
    $('winText').textContent = e.text;
    $('winTime').textContent = `${clockText(game.time)}${best ? '   new best' : ''}     Notes ${objectives.state.notes.length} / ${NOTES.length}`;
  } else $('deadHint').textContent = game.mode === 'normal' && checkpoint.load() ? 'You can continue from your last checkpoint.' : '';
  show(state === 'won' ? 'win' : 'dead');
}

// ---------- doors ----------
function openDoor(d, open, opts = {}) {
  if (!d.dynamic || d.target === (open ? 1 : 0)) return;
  d.target = open ? 1 : 0;
  d.speed = opts.slow ? 0.55 : 2.4;
  const dist = Math.hypot(d.x - player.pos.x, d.z - player.pos.z, (d.y - player.feetY) * 2);
  const vol = Math.max(0, 1 - dist / 22) ** 1.5 * (opts.loud ? 1.6 : opts.quiet ? 0.25 : 1);
  if (opts.quiet) d.speed = 0.9;
  if (opts.loud && vol > 0.1) audio.caption('[A door creaks open]', 4);
  if (open) audio.doorOpen(vol, opts.slow); else audio.doorClose(vol);
}
function updateDoors(dt) {
  for (const d of world.doors) {
    if (!d.dynamic || d.t === d.target) continue;
    const dir = Math.sign(d.target - d.t);
    d.t = Math.max(0, Math.min(1, d.t + dir * dt * d.speed));
    d.pose();
  }
}
for (const d of world.doors) if (d.dynamic) d.pose();

// ---------- monsters ----------
// Caught. Once a night (never on Nightmare) the player gets a chance to tear free.
function caught(who, reason = '') {
  if (game.state !== 'playing') return;
  terminal.close();
  player.active = false;
  player.keys.clear();
  game.hold = null;
  game.scarer = who;
  ui.prompt.textContent = '';
  ui.holdWrap.style.display = 'none';
  ui.vignette.style.opacity = 0;
  $('deathReason').textContent = reason;
  flashlight.intensity = 5;
  who.startScare();
  if (!game.brokeFree && game.difficulty !== 'nightmare') {
    game.brokeFree = true;
    game.state = 'struggle';
    game.struggle = { t: 3.2, got: 0 };
    game.eHeld = false;
    audio.stinger();
    ui.struggle.style.display = 'block';
  } else {
    game.state = 'dying';
    game.dieTimer = 1.6;
    audio.scream();
  }
}
function updateStruggle(dt) {
  const s = game.struggle;
  s.t -= dt;
  s.got = Math.max(0, s.got + (game.eHeld ? (settings.calm ? 0.5 : 0.22) : -0.12) * dt);
  ui.struggleBar.style.width = `${Math.min(1, s.got) * 100}%`;
  if (s.got < 1 && s.t > 0) return;
  ui.struggle.style.display = 'none';
  if (s.got < 1) {
    game.state = 'dying';
    game.dieTimer = 1.2;
    audio.scream();
    return;
  }
  game.scarer.endScare();
  game.scarer.daze(6);
  if (player.hidden) player.leaveHide();
  game.hideSeen = false;
  game.battery *= 0.4;
  game.state = 'playing';
  player.active = true;
  player.stamina = 1;
  player.exhausted = false;
  audio.breakFree();
  say('You tore free. It will not let that happen twice. RUN.', 4);
}
if (!params.has('nomonster')) {
  const common = { scene, world, data, physics, player, audio, game, camera, flashlightOn: flashVisible, openDoor };
  game.monster = new Monster({
    ...common, onCatch: (reason) => caught(game.monster, reason),
    sightBonus: () => (game.poweredFloors.has(currentFloor()) ? data.settings.objective.sightBonus : 0),
  });
  game.crawler = new Crawler({ ...common, onCatch: (reason) => caught(game.crawler, reason) });
}

const director = new Director({
  game, player, audio, lights, camera,
  canGlimpse: (n) => flashVisible() && !game.poweredFloors.has(currentFloor()) && !lights.litNear(n.x, n.y, n.z),
});
player.onGasp = () => { audio.gasp(); if (player.hidden) game.monster?.heardGasp(player.hidden.spot); };
bindSettings(() => {
  player.sensitivity = settings.sensitivity;
  audio.setVolume(settings.volume);
  renderer.toneMappingExposure = settings.brightness * 1.1;
  lights.calm = settings.calm;
  fx.setQuality(settings.quality);
  if (!settings.captions) ui.caption.textContent = '';
});

// Once, after the chapel: its name stops it for a while.
function sayName() {
  const m = game.monster, st = objectives.state;
  if (!st?.tape || st.nameUsed || !m || m.phase === 'gone' || m.sameFloorFactor() <= 0 || m.flatDistToPlayer() > 18) return;
  st.nameUsed = true;
  m.daze(10);
  audio.mutter(1.2, 0.3, 190);
  say('"Tobias Crane."  It stops, and listens.', 4);
}

// ---------- throwing bottles ----------
const thrown = [];
function throwBottle() {
  if (!game.bottles) { say('Nothing to throw.'); return; }
  if (player.hidden) return;
  game.bottles--;
  updateObjectiveHud();
  audio.throwIt();
  const dir = camera.getWorldDirection(new THREE.Vector3()), mesh = bottleMesh();
  mesh.position.copy(camera.position).addScaledVector(dir, 0.35);
  scene.add(mesh);
  thrown.push({ mesh, v: dir.multiplyScalar(11).add(new THREE.Vector3(0, 2, 0)), life: 0 });
}
function updateThrown(dt) {
  for (let i = thrown.length - 1; i >= 0; i--) {
    const b = thrown[i], p = b.mesh.position;
    b.v.y -= 9.8 * dt;
    b.life += dt;
    const len = b.v.length() * dt, d = b.v.clone().normalize();
    const hit = physics.raycast(p.x, p.y, p.z, d.x, d.y, d.z, len) <= len;
    if (!hit) p.addScaledVector(b.v, dt);
    b.mesh.rotation.x += dt * 9; b.mesh.rotation.z += dt * 5;
    const ground = physics.groundAt(p.x, p.z, p.y, 0.3);
    if (!hit && p.y > ground + 0.05 && b.life < 4) continue;
    scene.remove(b.mesh);
    thrown.splice(i, 1);
    const dx = p.x - player.pos.x, dz = p.z - player.pos.z, dist = Math.hypot(dx, dz) || 1;
    audio.smash(Math.max(0.15, 1 - dist / 25), (dx * Math.cos(player.yaw) - dz * Math.sin(player.yaw)) / dist);
    noise(p.x, ground > -Infinity ? ground : player.feetY, p.z, 18);
  }
}

// ---------- interaction ----------
const doorTargets = world.doors.filter((d) => d.type !== 'opening' && d.type !== 'glassPanel' && !d.isExit);
const holdTime = (t) => (typeof t.hold === 'function' ? t.hold() : t.hold ?? 0);
function findTarget() {
  if (player.hidden) return { kind: 'leave', label: 'E   Leave hiding spot' };
  const cam = camera.position;
  const fx0 = -Math.sin(player.yaw), fz0 = -Math.cos(player.yaw);
  let best = null, bestScore = -Infinity;
  const consider = (kind, ref, x, y, z, reach, label, bonus = 0) => {
    const dx = x - cam.x, dz = z - cam.z, dist = Math.hypot(dx, dz);
    if (dist > reach || Math.abs(y - cam.y) > 1.7) return;
    const dot = dist < 0.45 ? 1 : (dx * fx0 + dz * fz0) / dist;
    if (dot < 0.55) return;
    const score = dot * 2 - dist + bonus;
    if (score > bestScore) { bestScore = score; best = { kind, ref, label }; }
  };
  // while E is held on something only that counts, so the target cannot jump to a neighbour
  for (const t of game.hold ? [game.hold.thing] : objectives.things) {
    const label = t.label();
    if (label) consider('thing', t, t.x, t.y, t.z, t.reach, label, 0.6);
  }
  if (game.hold) return best;
  for (const d of doorTargets) {
    const label = d.type === 'barrier' ? 'E   Look' : d.locked ? 'E   Try door' : d.target ? 'E   Close door' : 'E   Open door';
    consider('door', d, d.x, d.y + 1.2, d.z, 2.0, label);
  }
  for (const h of data.hidingSpots ?? []) consider('hide', h, h.x, world.levelY(h.floor) + 1.0, h.z, 1.9, `E   Hide ${h.kind}`);
  return best;
}

let target = null;
function interact() {
  if (game.state !== 'playing' || !target) return;
  if (target.kind === 'leave') { player.leaveHide(); game.hideSeen = false; return; }
  if (target.kind === 'thing') {
    const t = target.ref, no = t.blocked?.();
    if (no) { audio.rattle(); say(no, 3); noise(player.pos.x, player.feetY, player.pos.z, 7); return; }
    if (!holdTime(t)) { t.use(); return; }
    if (!game.hold) { game.hold = { thing: t, t: 0, noise: 0 }; t.onHold?.(); }
    return;
  }
  if (target.kind === 'hide') {
    const h = target.ref;
    // the monster only knows about the spot if it was looking when you got in
    game.hideSeen = !!game.monster?.sawHiding();
    player.crouching = false;
    say(flashVisible() ? 'F turns the light off. Hold SPACE to hold your breath.' : 'Hold SPACE to hold your breath.', 3);
    player.enterHide(h, world.levelY(h.floor));
    if (h.door) { const d = world.doors.find((x) => x.id === h.door); if (d) openDoor(d, false); }
    return;
  }
  const d = target.ref;
  if (d.locked || !d.dynamic) {
    if (d.type !== 'barrier') audio.rattle();
    say(d.message || 'Locked.');
    noise(d.x, d.y, d.z, 7);
    return;
  }
  // crouched, doors are eased open: slower and much quieter
  openDoor(d, !d.target, { quiet: player.crouching });
  noise(d.x, d.y, d.z, player.crouching ? 4 : 14);
}
function updateHold(dt) {
  const h = game.hold;
  if (h) {
    const need = holdTime(h.thing);
    if (!game.eHeld || target?.ref !== h.thing || h.thing.blocked?.()) game.hold = null;
    else {
      h.t += dt;
      h.thing.onHolding?.(dt);
      h.noise -= dt;
      if (h.thing.noise && h.noise <= 0) { h.noise = 0.6; noise(player.pos.x, player.feetY, player.pos.z, h.thing.noise); }
      ui.hold.style.width = `${Math.min(1, h.t / need) * 100}%`;
      if (h.t >= need) { game.hold = null; h.thing.use(); target = null; ui.prompt.textContent = ''; }
    }
  }
  ui.holdWrap.style.display = game.hold ? 'block' : 'none';
}

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (terminal.isOpen) {
    if (e.code === 'Escape' && !needsLock()) { terminal.close(); return; }
    e.preventDefault();
    terminal.key(e.code);
    return;
  }
  if (e.code === 'KeyE') {
    game.eHeld = true;
    if (game.state === 'struggle') game.struggle.got += 0.13;
    else if (game.state === 'reading') closePaper();
    else interact();
  }
  if (e.code === 'Escape' && !needsLock()) {
    if (game.state === 'playing') pause();
    else if (game.state === 'paused') begin();
    else if (game.state === 'reading') closePaper();
  }
  if (game.state !== 'playing') return;
  if (e.code === 'KeyF') { setFlash(!flashOn); audio.click(); }
  if (e.code === 'KeyG') throwBottle();
  if (e.code === 'KeyT') sayName();
  if (e.code === 'KeyR') {
    if (!game.spares) say('No spare batteries.');
    else if (game.battery > 0.9) say('This one is still full.');
    else { game.spares--; game.battery = 1; audio.click(); updateObjectiveHud(); }
  }
  if (!DEBUG) return;
  if (e.code === 'KeyM') minimap.toggle();
  if (e.code === 'KeyL') lights.setReview(!lights.review);
  const n = { Digit0: 0, Digit1: 1, Digit2: 2, Digit3: 3 }[e.code];
  if (n !== undefined) player.teleport(data.settings.hallMidX, 0, world.levelY(n));
});
addEventListener('keyup', (e) => { if (e.code === 'KeyE') game.eHeld = false; });
addEventListener('blur', () => { game.eHeld = false; });

player.onStep = (sprint) => {
  audio.footstep(sprint, player.crouching);
  if (!player.crouching) noise(player.pos.x, player.feetY, player.pos.z, sprint ? 16 : 5);
};

// ---------- debug HUD ----------
const minimap = new Minimap($('minimap'), world, data);
minimap.visible = false;
if (DEBUG) minimap.toggle();
function currentFloor() {
  return Math.max(0, Math.round(player.feetY / FH) + 1);
}
function whereAmI() {
  const { x, z } = player.pos, y = player.feetY;
  for (const s of world.stairwells) {
    if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1 && y > -0.51) return { id: s.id, name: `Stairwell ${s.id.slice(-1)}` };
  }
  let best = null;
  for (const r of world.rooms) {
    if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1 || Math.abs(r.y - y) > 1.2) continue;
    if (!best || (r.x1 - r.x0) * (r.z1 - r.z0) < (best.x1 - best.x0) * (best.z1 - best.z0)) best = r;
  }
  return best;
}
function debugMarks() {
  return [
    ...objectives.pickups.filter((p) => !p.taken).map((p) => ({ x: p.spot.x, z: p.spot.z, floor: p.spot.floor, ch: p.key[0].toUpperCase(), color: '#ffb020' })),
    ...(objectives.valves ?? []).map((v) => ({ x: v.x, z: v.z, floor: 0, ch: 'V', color: '#ff7a4a' })),
    ...objectives.panels.map((p) => ({ x: p.x, z: p.z, floor: p.floor, ch: 'P', color: p.powered ? '#30ff60' : '#ff3a2a' })),
  ];
}
let frames = 0, fps = 0, fpsTime = 0;
function updateHud(dt) {
  frames++; fpsTime += dt;
  if (fpsTime < 0.5) return;
  fps = Math.round(frames / fpsTime); frames = 0; fpsTime = 0;
  const r = whereAmI();
  ui.hud.textContent =
    `Floor ${currentFloor()}  ${r ? `${r.name}  [${r.id}]` : '(between rooms)'}\n` +
    `x ${player.pos.x.toFixed(1)}   z ${player.pos.z.toFixed(1)}   facing ${player.facingDeg.toFixed(0)} deg\n` +
    `${fps} fps   code ${objectives.code}   seed ${game.seed}` +
    creatures().map((m) => `\n${m === game.crawler ? 'crawler' : 'monster'}: ${m.debugText()}`).join('');
}

// ---------- update / render ----------
let placeTimer = 0;
function updatePlace(dt) {
  placeTimer -= dt;
  if (placeTimer > 0) return;
  placeTimer = 0.25;
  const floor = currentFloor(), r = whereAmI(), w = storm.nearest(camera.position);
  const near = Math.max(0, ...creatures().map((m) => (m.phase === 'active' ? m.sameFloorFactor() * Math.max(0, 1 - m.flatDistToPlayer() / 22) : 0)));
  const gen = objectives.cfg.generator, gd = Math.hypot(player.pos.x - gen.x, player.pos.z - gen.z, (player.feetY + FH) * 3);
  audio.setPlace({
    echo: floor === 0 ? 'stone' : roomData[r?.id]?.floorMat === 'carpet' ? 'soft' : 'hall',
    rain: floor === 0 ? 0 : 0.35 + (w ? Math.max(0, 1 - w.d / 8) * 0.65 : 0),
    dread: objectives.finale ? 1 : Math.min(1, near * 0.8 + objectives.power * 0.12),
    generator: objectives.state?.generator ? Math.max(0, 1 - gd / 24) ** 2 : 0,
  });
}

function update(dt) {
  if (game.state === 'playing') {
    game.time += dt;
    player.update(dt);
    updateDoors(dt);
    updateThrown(dt);
    for (const m of creatures()) if (game.state === 'playing') m.update(dt);
    if (!objectives.finale) director.update(dt);
    game.noises.length = 0;
    if (game.state !== 'playing') return;
    const m = game.monster, active = m?.phase === 'active' && m.sameFloorFactor() > 0;
    objectives.updateFinale(dt, m);
    if (objectives.finale && m && !m.held) lights.killAround(m.pos.x, m.pos.y, m.pos.z, 9);
    objectives.update(dt, canSeePoint);
    radio.update(dt, {
      hint: objectives.hint(currentFloor()), finale: objectives.finale, irisFree: objectives.irisFree, hunted: active && m.state === 'chase',
      danger: active && !!player.hidden && m.flatDistToPlayer() < 12,
    });
    target = terminal.isOpen ? null : findTarget();
    ui.prompt.textContent = target ? target.label : '';
    updateHold(dt);
    ui.stamina.style.width = `${player.stamina * 100}%`;
    ui.stamina.classList.toggle('low', player.exhausted);
    ui.vignette.style.opacity = player.hidden ? 1 : 0;
    ui.battery.style.width = `${game.battery * 100}%`;
    ui.battery.classList.toggle('low', game.battery < 0.2);
    ui.breathWrap.style.display = player.hidden ? 'block' : 'none';
    ui.breath.style.width = `${player.breath * 100}%`;
    ui.breath.classList.toggle('low', player.gasping);
    updatePlace(dt);
  } else if (game.state === 'dying' || game.state === 'struggle') {
    game.scarer.updateScare(dt);
    updateDoors(dt);
    camera.rotation.z = settings.calm ? 0 : (Math.random() - 0.5) * 0.05;
    if (game.state === 'struggle') updateStruggle(dt);
    else { game.dieTimer -= dt; if (game.dieTimer <= 0) endGame('dead'); }
  } else if (game.state === 'riding') {
    const r = game.ride, before = r.t;
    r.t += dt;
    if (before < 2 && r.t >= 2) player.teleport(r.x, r.z, r.y, 270);
    if (r.t >= 4) { game.state = 'playing'; player.active = true; noise(r.x, r.y, r.z, 16); }
    ui.fade.style.opacity = Math.max(0, Math.min(1, r.t * 1.5, (4 - r.t) * 1.5));
  } else if (game.state === 'leaving') {
    updateDoors(dt);
    game.leaveTimer -= dt;
    ui.fade.style.opacity = Math.max(0, 1 - game.leaveTimer);
    if (game.leaveTimer <= 0) { endGame('won'); ui.fade.style.opacity = 0; }
  }
  if (!['dying', 'struggle'].includes(game.state)) updateFlash(dt);
  if (captionTimer > 0) { captionTimer -= dt; if (captionTimer <= 0) ui.caption.textContent = ''; }
  if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) ui.msg.style.opacity = 0; }
  if (radioTimer > 0 && game.state === 'playing') { radioTimer -= dt; if (radioTimer <= 0) ui.radio.textContent = ''; }
  const on = ['playing', 'dying', 'struggle'].includes(game.state);
  audio.updateStatic(on ? Math.max(0, ...creatures().map((m) => m.staticLevel())) : 0, dt, game.state !== 'title');
  audio.updateTerror(game.state === 'playing' && creatures().some((m) => m.visible), dt);
  lights.update(dt, camera.position);
  if (game.state !== 'paused' && game.state !== 'reading') storm.update(dt, camera.position, settings.calm);
}

const seeV = new THREE.Vector3();
function canSeePoint(p) {
  if (Math.abs(p.y - player.feetY) > 2.2) return false;
  seeV.copy(p); seeV.y += 0.5;
  const c = camera.position, d = seeV.distanceTo(c), n = seeV.clone().project(camera);
  if (n.z > 1 || Math.abs(n.x) > 1.1 || Math.abs(n.y) > 1.1) return false;
  return physics.raycast(c.x, c.y, c.z, (seeV.x - c.x) / d, (seeV.y - c.y) / d, (seeV.z - c.z) / d, d, true) >= d - 0.05;
}

const grain = $('grain');
let lastTime = performance.now(), wallTime = 0, lastYaw = player.yaw, lastPitch = player.pitch;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(Math.max(0, (now - lastTime) / 1000), 0.05);
  lastTime = now;
  wallTime += dt;
  gamepad.update(dt);
  update(dt);
  if (DEBUG) { updateHud(dt); minimap.draw(player, currentFloor(), game.monster, debugMarks()); }
  if (!settings.calm) grain.style.transform = `translate(${(Math.random() * 100) | 0}px, ${(Math.random() * 100) | 0}px)`;
  dust.update(wallTime, camera, settings.quality === 'low' ? 0 : beam, canvas.height);
  held.update(dt, {
    bob: player.bob, speed: player.speed, signal: audio.staticLevel, battery: game.battery, lit: beam > 0.05, time: wallTime, hidden: !!player.hidden,
    light: game.poweredFloors.has(currentFloor()) ? 0.6 : lights.litNear(player.pos.x, player.feetY, player.pos.z, 4) ? 0.4 : 0,
    turn: { x: (player.yaw - lastYaw) * 0.4, y: (lastPitch - player.pitch) * 0.4 },
  });
  lastYaw = player.yaw; lastPitch = player.pitch;
  const fear = game.state === 'struggle' || game.state === 'dying' ? 1 : objectives.finale ? 0.5 : audio.staticLevel * 0.8;
  fx.render(dt, fear, !['title', 'dying', 'struggle', 'won', 'dead'].includes(game.state));
}
if (DEBUG) { startRun('normal', params.has('continue') ? saved : null); game.state = 'playing'; player.active = true; show(null); }
requestAnimationFrame(frame);

if (DEBUG) window.__game = { THREE, scene, camera, renderer, world, physics, player, data, game, lights, audio, update, interact, findTarget, objectives, radio, director, storm, fx, settings, terminal, thrown, monster: game.monster, crawler: game.crawler, openDoor, setFlash, endGame, saveCheckpoint, flashlight, get target() { return target; }, set target(t) { target = t; } };
