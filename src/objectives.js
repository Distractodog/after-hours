import * as THREE from 'three';
import { NOTES, TAPE } from './story.js';
import { shuffled } from './run.js';

// Everything there is to do in the building. Each breaker needs something different:
//   floor 3: a code, spelled out by four coloured books in the library, typed into the lab computer
//   floor 2: two fuses lying about on that floor
//   floor 1: the basement generator, which needs three valves opened first
// With all three live, the door release in the lower school office starts the run for the exit.
//
// `things` are what the player can use: { x, y, z, reach, label(), use(), hold } where label()
// returning null means "nothing to do here now" and hold is seconds E must be held.
const BOOKS = [['red', 0xa02222], ['blue', 0x2350a8], ['green', 0x2a8040], ['yellow', 0xc8a020]];
const RED = 0xff2a1a, GREEN = 0x30ff60;
const HOLD = { breaker: 2.5, valve: 3, generator: 4, release: 2, exit: 5, exitHelped: 1.5 };
const JAM_HEAD_START = 6;       // seconds before it comes through the gallery door in the finale

const std = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, ...extra });
const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };

export class Objectives {
  // api: { scene, world, data, game, player, audio, lights, say, noise, openDoor, read, terminal, changed, floorHeight }
  constructor(api) {
    Object.assign(this, api);
    this.cfg = this.data.objectives;
    this.things = [];
    this.pickups = [];
    this.panels = this.data.panels.map((p) => this.buildPanel(p));
    this.finale = false;
    this.finaleTime = 0;
  }

  door(id) { return this.world.doors.find((d) => d.id === id); }
  get power() { return this.panels.filter((p) => p.powered).length; }
  get allPowered() { return this.power === this.panels.length; }
  get irisFree() { return !!this.state.irisFree; }

  // ---- a new night, or one restored from a checkpoint
  start(rand, saved) {
    const cfg = this.cfg, L = this.world.levelY;
    this.state = {
      taken: [], notes: [], books: [], valves: [], powered: [], fuses: 0,
      code: false, generator: false, irisKey: false, irisFree: false, tape: false, nameUsed: false, ...saved,
    };
    const st = this.state;
    const spots = Object.fromEntries(this.data.keySpawns.map((k) => [k.id, k]));

    // code books: one digit each, read in the order the computer shows
    this.order = shuffled(BOOKS.map(([name]) => name), rand);
    const digits = BOOKS.map(() => Math.floor(rand() * 10));
    this.code = this.order.map((name) => digits[BOOKS.findIndex(([n]) => n === name)]).join('');
    const bookSpots = shuffled(cfg.books, rand);
    BOOKS.forEach(([name, color], i) => {
      const s = bookSpots[i], g = new THREE.Group();
      g.add(mesh(new THREE.BoxGeometry(0.17, 0.035, 0.24), std(color, { emissive: color, emissiveIntensity: 0.12 }), 0, 0.02, 0));
      g.add(mesh(new THREE.BoxGeometry(0.155, 0.026, 0.245), std(0xe8e0cc), 0.01, 0.02, 0));
      g.position.set(s.x, L(3) + s.y, s.z);
      g.rotation.y = rand() * 3;
      this.scene.add(g);
      this.add({
        x: s.x, y: L(3) + s.y + 0.5, z: s.z, label: () => `E   Open the ${name} book`,
        use: () => {
          if (!st.books.includes(name)) { st.books.push(name); this.progress(); }
          this.audio.page();
          this.say(`Written inside the ${name} book: ${digits[i]}`, 4);
        },
      });
    });
    this.bookDigits = Object.fromEntries(BOOKS.map(([n], i) => [n, digits[i]]));
    this.buildTerminal();

    for (const id of shuffled(cfg.fuses, rand).slice(0, 2)) {
      this.pickup(`fuse:${id}`, spots[id], fuseMesh(), 'E   Take the fuse', () => { st.fuses++; this.say('A fuse. Good for the second floor breaker.'); }, 0xffb050);
    }
    const free = shuffled(this.data.keySpawns.filter((k) => !cfg.fuses.includes(k.id)), rand);
    const nBatteries = this.game.diff.batteries;
    free.slice(0, nBatteries).forEach((k) => this.pickup(`battery:${k.id}`, k, batteryMesh(), 'E   Take the batteries', () => { this.game.spares++; this.say('Batteries. Press R when the light fades.'); }));
    free.slice(nBatteries, nBatteries + 6).forEach((k) => this.pickup(`bottle:${k.id}`, k, bottleMesh(), 'E   Take the bottle', () => { this.game.bottles++; this.say('A bottle. Press G to throw it. Anything listening will go to the noise.', 3); }));

    for (const s of shuffled(cfg.valves, rand).slice(0, 3)) this.buildValve(s);
    this.buildGenerator();
    this.buildRelease();
    for (const n of NOTES) this.buildNote(n, cfg.notes[n.id]);
    this.buildTape();
    this.buildIris();
    this.buildElevators();
    this.buildExit();

    // put the restored state on show
    for (const id of st.powered) this.setPowered(this.panels.find((p) => p.id === id), true);
    if (st.notes.length === NOTES.length) this.unlock(cfg.chapelDoor);
    if (st.irisKey) this.unlock(cfg.irisDoor);
    this.changed();
  }

  progress() { this.changed(); this.onProgress?.(); }
  add(t) { this.things.push({ reach: 1.9, ...t }); }
  unlock(id) { const d = this.door(id); if (d) d.locked = false; }

  pickup(key, spot, obj, label, take, glow) {
    if (this.state.taken.includes(key)) return;
    const holder = new THREE.Group();
    holder.add(obj);
    if (glow) holder.add(glowSprite(glow));
    holder.position.set(spot.x, this.world.levelY(spot.floor) + (spot.y ?? 0.05), spot.z);
    this.scene.add(holder);
    const item = { key, spot, taken: false };
    this.pickups.push(item);
    this.add({
      x: spot.x, y: holder.position.y + 0.6, z: spot.z, label: () => (item.taken ? null : label),
      use: () => {
        item.taken = true;
        this.scene.remove(holder);
        this.state.taken.push(key);
        this.audio.pickup();
        take();
        this.progress();
      },
    });
  }

  // ---- breakers
  buildPanel(p) {
    const W = 0.5, H = 0.7, D = 0.12;
    const rot = ((p.rot ?? 0) * Math.PI) / 180, base = this.world.levelY(p.floor);
    const g = new THREE.Group();
    g.position.set(p.x + Math.cos(rot) * D / 2, base + (p.y ?? 1.4), p.z + Math.sin(rot) * D / 2);
    g.rotation.y = Math.PI / 2 - rot;              // local +z = front
    const metal = std(0x6d7174, { metalness: 0.6 }), dark = std(0x0c0c0c, { roughness: 0.9 });
    const hinge = new THREE.Group();
    hinge.position.set(-W / 2, 0, D / 2);
    hinge.add(mesh(new THREE.BoxGeometry(W - 0.02, H - 0.02, 0.012), metal, (W - 0.02) / 2, 0, 0.006));
    hinge.rotation.y = -1.95;
    const lever = new THREE.Group();
    lever.position.set(0.12, -0.02, D / 2 + 0.02);
    lever.add(mesh(new THREE.BoxGeometry(0.025, 0.13, 0.025), dark, 0, 0.06, 0), mesh(new THREE.BoxGeometry(0.04, 0.03, 0.035), std(0xa01818), 0, 0.13, 0));
    lever.rotation.x = 2.4;
    const lamp = mesh(new THREE.SphereGeometry(0.016, 10, 8), new THREE.MeshBasicMaterial({ color: RED, toneMapped: false }), 0.15, 0.27, D / 2 + 0.01);
    const glow = new THREE.PointLight(RED, 0.35, 2.2, 2);
    glow.position.set(0.15, 0.27, D / 2 + 0.12);
    const slotFuses = [-0.05, 0.05].map((y) => { const f = fuseMesh(); f.position.set(-0.09, y, D / 2 + 0.035); f.rotation.z = Math.PI / 2; f.visible = false; return f; });
    g.add(mesh(new THREE.BoxGeometry(W, H, D), metal), mesh(new THREE.PlaneGeometry(W - 0.05, H - 0.05), std(0x24272a, { roughness: 0.8 }), 0, 0, D / 2 + 0.001),
      hinge, mesh(new THREE.BoxGeometry(0.09, 0.18, 0.03), dark, -0.09, 0, D / 2 + 0.015), lever, lamp, glow);
    if (p.floor === 2) g.add(...slotFuses);
    this.scene.add(g);
    const panel = { ...p, group: g, base, powered: false, lever, lamp, glow, slotFuses };
    // what is still missing, or null when the lever can be thrown
    const missing = () => {
      const st = this.state;
      if (p.floor === 3) return st.code ? null : 'The lever is locked. The computer beside it wants a code.';
      if (p.floor === 2) return st.fuses >= 2 ? null : `Two fuses are missing. You have ${st.fuses}.`;
      return st.generator ? null : 'Dead. This one is fed by the generator in the basement.';
    };
    this.add({
      x: g.position.x, y: g.position.y, z: g.position.z, reach: 2, hold: HOLD.breaker, panel,
      label: () => (panel.powered ? null : missing() ? 'E   Breaker panel' : 'Hold E   Reset the breaker'),
      blocked: missing, onHold: () => this.audio.panelStart(),
      use: () => this.resetPanel(panel),
    });
    return panel;
  }

  setPowered(panel, quiet) {
    panel.powered = true;
    panel.lever.rotation.x = 0.7;
    panel.lamp.material.color.setHex(GREEN);
    panel.glow.color.setHex(GREEN);
    for (const f of panel.slotFuses) f.visible = true;
    this.game.poweredFloors.add(panel.floor);
    this.lights.powerFloor(panel.floor, this.floorHeight, quiet);
  }

  resetPanel(panel) {
    this.setPowered(panel);
    this.state.powered.push(panel.id);
    this.audio.breaker();
    this.onBreaker?.(panel);
    if (this.allPowered) this.say('Power restored. The front door still needs its release, in the lower school office.', 5);
    else this.say(`The lights stutter on. Breakers ${this.power} / ${this.panels.length}.`, 3);
    this.progress();
    this.onCheckpoint?.();
  }

  // ---- floor 3: the lab computer
  buildTerminal() {
    const t = this.cfg.terminal, y = this.world.levelY(t.floor) + t.y;
    const c = document.createElement('canvas'); c.width = 256; c.height = 160;
    this.screenCanvas = c;
    this.screenTex = new THREE.CanvasTexture(c);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    const screen = mesh(new THREE.PlaneGeometry(0.46, 0.28), new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false }), t.x, y, t.z);
    screen.rotation.y = -Math.PI / 2;
    const glow = new THREE.PointLight(0x60ff90, 0.6, 2.5, 2);
    glow.position.set(t.x - 0.4, y, t.z);
    this.scene.add(screen, glow);
    this.drawScreen();
    this.add({
      x: t.x - 0.2, y, z: t.z, reach: 1.8,
      label: () => (this.state.code ? null : 'E   Use the computer'),
      use: () => this.terminal.open(this.order, (code) => this.tryCode(code)),
    });
  }

  drawScreen() {
    const g = this.screenCanvas.getContext('2d');
    g.fillStyle = '#031006'; g.fillRect(0, 0, 256, 160);
    g.fillStyle = '#60ff90'; g.font = '18px monospace'; g.textAlign = 'center';
    g.fillText(this.state.code ? 'BREAKER 3' : 'BREAKER 3 LOCKED', 128, 50);
    g.fillText(this.state.code ? 'UNLOCKED' : 'ENTER CODE', 128, 92);
    if (!this.state.code) g.fillText('_ _ _ _', 128, 126);
    this.screenTex.needsUpdate = true;
  }

  tryCode(code) {
    if (code !== this.code) { this.audio.keypad(false); return false; }
    this.state.code = true;
    this.audio.keypad(true);
    this.drawScreen();
    this.say('The breaker at the end of the lab unlocks.', 4);
    this.progress();
    return true;
  }

  // ---- basement: valves and the generator
  buildValve(s) {
    const y = this.world.levelY(0) + 1.15, rot = (s.rot * Math.PI) / 180, g = new THREE.Group();
    g.position.set(s.x + Math.cos(rot) * 0.1, y, s.z + Math.sin(rot) * 0.1);
    g.rotation.y = Math.PI / 2 - rot;
    const iron = std(0x9a2a1c, { metalness: 0.5, roughness: 0.6 }), pipe = std(0x55504a, { metalness: 0.6 });
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.3, 12), pipe, 0, 0, -0.05));
    const wheel = new THREE.Group();
    wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.018, 8, 24), iron));
    for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.022, 0.018), iron); b.rotation.z = (i * Math.PI) / 3; wheel.add(b); }
    wheel.position.z = 0.1;
    const lamp = mesh(new THREE.SphereGeometry(0.02, 8, 8), new THREE.MeshBasicMaterial({ color: RED, toneMapped: false }), 0, 0.3, 0.04);
    const stub = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.12, 10), pipe, 0, 0, 0.04);
    stub.rotation.x = Math.PI / 2;
    g.add(wheel, stub, lamp, glowSprite(0xff5030, 0.3));
    this.scene.add(g);
    const st = this.state, open = () => st.valves.includes(s.id);
    if (open()) lamp.material.color.setHex(GREEN);
    (this.valves ??= []).push({ ...s, floor: 0 });
    this.add({
      x: g.position.x, y, z: g.position.z, hold: HOLD.valve, noise: 7,
      label: () => (open() ? null : 'Hold E   Turn the valve'),
      onHold: () => this.audio.valve(),
      onHolding: (dt) => { wheel.rotation.z -= dt * 2.2; },
      use: () => {
        st.valves.push(s.id);
        lamp.material.color.setHex(GREEN);
        this.say(st.valves.length < 3 ? `Water moves in the pipes. Valves ${st.valves.length} / 3.` : 'Pressure is up. The generator will start now.', 3);
        this.progress();
      },
    });
  }

  buildGenerator() {
    const c = this.cfg.generator, y = this.world.levelY(0) + 1.1, st = this.state;
    const lamp = mesh(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshBasicMaterial({ color: st.generator ? GREEN : RED, toneMapped: false }), c.x, y + 0.35, c.z);
    const plate = mesh(new THREE.BoxGeometry(0.6, 0.5, 0.05), std(0x4a4e50, { metalness: 0.5 }), c.x, y, c.z);
    const handle = mesh(new THREE.BoxGeometry(0.06, 0.28, 0.06), std(0xc8a020), c.x, y, c.z + 0.06);
    const glow = glowSprite(0xff5030, 0.4); glow.position.set(c.x, y + 0.35, c.z + 0.05);
    this.scene.add(lamp, plate, handle, glow);
    this.add({
      x: c.x, y, z: c.z + 0.1, reach: 2, hold: HOLD.generator, noise: 10,
      label: () => (st.generator ? null : st.valves.length < 3 ? 'E   Generator' : 'Hold E   Start the generator'),
      blocked: () => (st.valves.length < 3 ? `No pressure. Open the valves first (${st.valves.length} / 3).` : null),
      onHold: () => this.audio.crank(),
      use: () => {
        st.generator = true;
        lamp.material.color.setHex(GREEN);
        handle.rotation.z = 1.2;
        this.audio.generatorStart();
        this.noise(c.x, this.world.levelY(0), c.z, 30);
        this.say('It catches. The first floor breaker has current now. Get out of here.', 4);
        this.progress();
        this.onCheckpoint?.();
      },
    });
  }

  // ---- story: notes, the chapel tape, Iris
  buildNote(n, at) {
    const y = this.world.levelY(at.floor) + at.y;
    const paper = mesh(new THREE.PlaneGeometry(0.21, 0.28), std(0xe8dfc4, { emissive: 0x3a3424, roughness: 0.9, side: THREE.DoubleSide }), at.x, y + 0.006, at.z);
    paper.rotation.set(-Math.PI / 2, 0, 0.35);
    const st = this.state;
    this.scene.add(paper);
    if (st.notes.includes(n.id)) paper.visible = false;
    this.add({
      x: at.x, y: y + 0.4, z: at.z, label: () => (st.notes.includes(n.id) ? null : 'E   Read'),
      use: () => {
        st.notes.push(n.id);
        paper.visible = false;
        this.audio.page();
        const last = st.notes.length === NOTES.length;
        if (last) this.unlock(this.cfg.chapelDoor);
        this.read(n.title, n.text + (last ? '\n\nA small brass key is taped to the back. The tag says CHAPEL.' : ''));
        this.progress();
      },
    });
  }

  buildTape() {
    const t = this.cfg.tape, y = this.world.levelY(t.floor) + t.y, st = this.state;
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.34, 0.1, 0.26), std(0x3a3a38, { roughness: 0.6 }), 0, 0.05, 0));
    for (const x of [-0.08, 0.08]) g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.015, 20), std(0x7a5a38), x, 0.11, -0.02));
    g.add(mesh(new THREE.SphereGeometry(0.008, 8, 8), new THREE.MeshBasicMaterial({ color: RED, toneMapped: false }), 0.13, 0.105, 0.09));
    g.position.set(t.x, y, t.z);
    this.scene.add(g);
    // two candles, the only warm light in the chapel
    for (const dx of [-0.6, 0.6]) {
      this.scene.add(mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.18, 12), std(0xe8e0cc), t.x + dx, y + 0.09, t.z));
      const s = glowSprite(0xffa040, 0.35); s.position.set(t.x + dx, y + 0.22, t.z);
      this.scene.add(s);
    }
    this.add({
      x: t.x, y: y + 0.3, z: t.z, label: () => (st.tape ? null : 'E   Listen'),
      use: () => { st.tape = true; this.audio.tape(); this.read('The recorder', TAPE); this.progress(); this.onCheckpoint?.(); },
    });
  }

  buildIris() {
    const st = this.state, cfg = this.cfg, L = this.world.levelY(0);
    const k = cfg.irisKey;
    const key = new THREE.Group();
    const brass = std(0xc9a040, { metalness: 0.85, roughness: 0.35, emissive: 0x2a1c00 });
    key.add(mesh(new THREE.TorusGeometry(0.025, 0.006, 8, 16), brass, 0, 0.01, 0), mesh(new THREE.BoxGeometry(0.09, 0.008, 0.01), brass, 0.065, 0.01, 0));
    key.children[0].rotation.x = Math.PI / 2;
    this.pickup('irisKey', { ...k, id: 'irisKey' }, key, 'E   Take the caretaker\'s key', () => {
      st.irisKey = true;
      this.unlock(cfg.irisDoor);
      this.say('The caretaker\'s key. It is painted the same red as a door down here.', 4);
    }, 0xffb050);

    const g = irisFigure();
    g.position.set(cfg.iris.x, L, cfg.iris.z);
    g.rotation.y = Math.atan2(19 - cfg.iris.x, 17.75 - cfg.iris.z);
    g.visible = !st.irisFree;
    this.scene.add(g);
    this.iris = g;
    this.add({
      x: cfg.iris.x, y: L + 0.8, z: cfg.iris.z, reach: 2.2, hold: 1.5,
      label: () => (st.irisFree ? null : 'Hold E   Help Iris up'),
      use: () => {
        st.irisFree = true;
        this.irisLeaving = true;        // gone as soon as nobody is looking
        this.say('"You came. Go on ahead, I know these halls. I\'ll hold the front door. Over."', 5);
        this.onIris?.();
        this.progress();
        this.onCheckpoint?.();
      },
    });
  }

  // ---- once floor 1 has power the elevator is a (loud) shortcut
  buildElevators() {
    for (const d of this.world.doors.filter((k) => k.type === 'elevator')) {
      const floor = d.data.floor, next = floor === 3 ? 1 : floor + 1;
      this.add({
        x: d.x, y: d.y + 1.2, z: d.z - 0.1, reach: 2,
        label: () => (this.game.poweredFloors.has(1) && !this.finale ? `E   Elevator to floor ${next}` : null),
        use: () => this.ride(d.x, d.z - 0.9, this.world.levelY(next)),
      });
    }
  }

  // ---- the finale
  buildRelease() {
    const c = this.cfg.release, y = this.world.levelY(c.floor) + 1.35, rot = (c.rot * Math.PI) / 180, g = new THREE.Group();
    g.position.set(c.x, y, c.z); g.rotation.y = Math.PI / 2 - rot;
    const button = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 20), std(0xb01818, { emissive: 0x300000 }), 0, 0, 0.06);
    button.rotation.x = Math.PI / 2;
    g.add(mesh(new THREE.BoxGeometry(0.26, 0.34, 0.06), std(0xc8a020), 0, 0, 0.01), button);
    this.scene.add(g);
    this.add({
      x: c.x - 0.1, y, z: c.z, hold: HOLD.release,
      label: () => (this.finale ? null : this.allPowered ? 'Hold E   Release the front door' : 'E   Front door release'),
      blocked: () => (this.allPowered ? null : `Not enough power. Breakers ${this.power} / ${this.panels.length}.`),
      onHold: () => this.audio.panelStart(),
      use: () => this.startFinale(),
    });
  }

  startFinale() {
    this.finale = true;
    this.finaleTime = 0;
    this.audio.alarm(true);
    this.audio.breaker();
    const jam = this.door(this.cfg.jamDoor);
    this.openDoor(jam, false);
    jam.locked = true;
    jam.message = 'Shut fast. Something is on the other side of it. Go round, through the lounge.';
    this.say('The front door is releasing. RUN.', 4);
    this.onFinale?.();
    this.progress();
  }

  updateFinale(dt, hunter) {
    if (!this.finale) return;
    const before = this.finaleTime;
    this.finaleTime += dt;
    for (const t of [1.5, 3, 4.3]) if (before < t && this.finaleTime >= t) this.audio.doorSlam();
    if (hunter && before < JAM_HEAD_START && this.finaleTime >= JAM_HEAD_START) hunter.held = false;
  }

  buildExit() {
    const d = this.world.doors.find((k) => k.isExit);
    this.exitDoor = d;
    this.add({
      x: d.x, y: d.y + 1.2, z: d.z, reach: 2,
      hold: () => (this.irisFree ? HOLD.exitHelped : HOLD.exit),
      label: () => (this.finale ? 'Hold E   Force the front door' : 'E   Front door'),
      blocked: () => (this.finale ? null : this.allPowered
        ? 'It has power, but it is still held shut. The release is in the lower school office.'
        : `Held shut by a magnetic lock, and no power. Breakers ${this.power} / ${this.panels.length}.`),
      onHold: () => this.audio.rattle(),
      use: () => this.onExit(),
    });
  }

  ending() {
    const st = this.state;
    return st.tape && st.irisFree ? 'daybreak' : st.tape ? 'truth' : st.irisFree ? 'iris' : 'alone';
  }

  // ---- what the player should be told
  list() {
    const st = this.state;
    if (this.finale) return ['RUN. The front door, in reception.'];
    if (this.allPowered) return ['Release the front door: lower school office, floor 1'];
    const p = (floor) => this.panels.find((k) => k.floor === floor).powered;
    return [
      p(3) ? null : st.code ? 'Floor 3: reset the breaker in the computer lab' : `Floor 3: find the code. Library books ${st.books.length} / 4`,
      p(2) ? null : st.fuses >= 2 ? 'Floor 2: fit the fuses, side passage by stairwell B' : `Floor 2: find fuses ${st.fuses} / 2`,
      p(1) ? null : st.generator ? 'Floor 1: reset the breaker, dark corridor by reception' : st.valves.length < 3 ? `Basement: open valves ${st.valves.length} / 3` : 'Basement: start the generator, boiler room',
      st.irisKey && !st.irisFree ? 'Basement: open the painted door' : null,
    ].filter(Boolean);
  }

  // which radio hint would help now
  hint(floor) {
    const st = this.state, todo = [];
    if (this.allPowered) return 'release';
    if (!st.code) todo.push([3, 'code']);
    if (st.fuses < 2) todo.push([2, 'fuses']);
    if (!st.generator) todo.push([1, 'generator']);
    return (todo.find(([f]) => f === floor) ?? todo[0])?.[1] ?? null;
  }

  update(dt, canSee) {
    for (const s of glows) s.material.opacity = 0.55 + Math.sin(performance.now() * 0.002) * 0.15;
    if (this.irisLeaving && !canSee(this.iris.position)) { this.iris.visible = false; this.irisLeaving = false; }
  }
}

// ---- small models
let glowTex = null;
const glows = [];
function glowSprite(color, size = 0.35) {
  if (!glowTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,0.55)'); grd.addColorStop(0.3, 'rgba(255,255,255,0.14)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    glowTex = new THREE.CanvasTexture(c);
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.6 }));
  s.scale.setScalar(size);
  s.position.y = 0.05;
  glows.push(s);
  return s;
}

// Iris: sitting on the floor against the wall, knees up, a blanket over her head and shoulders. Faces +z.
function irisFigure() {
  const g = new THREE.Group(), cloth = std(0x39424c, { roughness: 1, side: THREE.DoubleSide }), skin = std(0xa87860, { roughness: 0.75 }), hair = std(0x1c120c, { roughness: 0.7 }), jeans = std(0x1e2836, { roughness: 1 });
  // outline from the floor to the crown: [height, radius, how far forward]
  const line = [[0, 0.40, 0.06], [0.16, 0.37, 0.05], [0.34, 0.32, 0.03], [0.5, 0.275, 0], [0.62, 0.22, 0], [0.69, 0.135, 0.02], [0.76, 0.125, 0.05], [0.86, 0.135, 0.07], [0.94, 0.1, 0.06], [0.985, 0.012, 0.04]];
  const N = 72, pos = [], idx = [], curve = new THREE.CatmullRomCurve3(line.map((p) => new THREE.Vector3(...p))), rows = 40;
  for (let j = 0; j <= rows; j++) {
    const { x: h, y: r, z: f } = curve.getPoint(j / rows);
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2, front = Math.cos(a), low = Math.max(0, 1 - h / 0.75);
      let R = r * (1 + (0.075 * Math.sin(a * 9 + h * 5) + 0.05 * Math.sin(a * 17 - h * 8)) * low + 0.02 * Math.sin(a * 5 + h * 21));
      if (h > 0.05 && h < 0.92 && front > 0.8) R *= 1 - ((front - 0.8) / 0.2) * (h > 0.66 ? 0.5 : 0.25);      // it hangs open at the front
      pos.push(Math.sin(a) * R, h, front * R + f);
      if (j < rows && i < N) { const k = j * (N + 1) + i; idx.push(k, k + 1, k + N + 1, k + 1, k + N + 2, k + N + 1); }
    }
  }
  const drape = new THREE.BufferGeometry();
  drape.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  drape.setIndex(idx); drape.computeVertexNormals();
  const limb = (r, a, b, mat) => {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), m = new THREE.Mesh(new THREE.CapsuleGeometry(r, d.length(), 6, 14), mat);
    m.position.copy(A).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    g.add(m);
  };
  g.add(new THREE.Mesh(drape, cloth));
  const head = new THREE.Group();
  const face = mesh(new THREE.SphereGeometry(0.088, 24, 18), skin); face.scale.set(0.86, 1.2, 0.95);
  const cap = mesh(new THREE.SphereGeometry(0.1, 24, 18), hair, 0, 0.022, -0.02); cap.scale.set(0.95, 1.1, 0.95);
  const nose = mesh(new THREE.SphereGeometry(0.014, 10, 8), skin, 0, -0.012, 0.084); nose.scale.set(0.8, 1.6, 1);
  head.add(face, cap, nose);
  for (const s of [-1, 1]) {
    const eye = mesh(new THREE.SphereGeometry(0.016, 10, 8), std(0x3a2620), s * 0.032, 0.016, 0.071); eye.scale.set(1.2, 0.5, 0.5);
    const lock = mesh(new THREE.CapsuleGeometry(0.017, 0.15, 4, 8), hair, s * 0.07, -0.05, 0.045); lock.rotation.z = s * 0.12;
    head.add(eye, lock);
    limb(0.065, [s * 0.11, 0.12, 0.05], [s * 0.1, 0.4, 0.33], jeans);
    limb(0.05, [s * 0.1, 0.4, 0.34], [s * 0.1, 0.09, 0.47], jeans);
    const shoe = mesh(new THREE.SphereGeometry(0.06, 14, 10), std(0x101214), s * 0.1, 0.045, 0.55); shoe.scale.set(0.85, 0.75, 1.9);
    g.add(shoe);
    limb(0.03, [s * 0.2, 0.42, 0.22], [s * 0.035, 0.36, 0.45], cloth);
    const hand = mesh(new THREE.SphereGeometry(0.034, 12, 10), skin, s * 0.02, 0.355, 0.46); hand.scale.set(1.4, 0.8, 0.8);
    g.add(hand);
  }
  head.position.set(0, 0.8, 0.105); head.rotation.x = 0.38;
  g.add(head);
  return g;
}

function fuseMesh() {
  const g = new THREE.Group(), brass = std(0xc9a040, { emissive: 0x2a1c00, roughness: 0.35, metalness: 0.85 });
  for (const s of [-1, 1]) g.add(mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.016, 12), brass, 0, s * 0.032, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.05, 12), std(0xfff0d0, { emissive: 0x3a2a10, roughness: 0.1, transparent: true, opacity: 0.55 })),
    mesh(new THREE.CylinderGeometry(0.0015, 0.0015, 0.05, 4), new THREE.MeshBasicMaterial({ color: 0xffd080 })));
  g.rotation.z = Math.PI / 2;
  g.position.y = 0.018;
  return g;
}

function batteryMesh() {
  const g = new THREE.Group(), body = std(0x2f6b3a, { emissive: 0x0c2a12, metalness: 0.4 }), tip = std(0xc9a040, { emissive: 0x2a1c00, metalness: 0.85 });
  for (const x of [-0.02, 0.02]) g.add(mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.07, 12), body, x, 0.035, 0), mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.01, 8), tip, x, 0.075, 0));
  return g;
}

export function bottleMesh() {
  const g = new THREE.Group(), glass = std(0x3a6a4a, { roughness: 0.1, transparent: true, opacity: 0.75, emissive: 0x06180c });
  g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.16, 14), glass, 0, 0.08, 0), mesh(new THREE.CylinderGeometry(0.013, 0.03, 0.05, 14), glass, 0, 0.185, 0), mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.05, 12), glass, 0, 0.23, 0));
  return g;
}
