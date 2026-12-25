import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// The gloved hand and the walkie-talkie. They live in their own little scene, drawn over the world,
// so they never poke through walls and the flashlight (which sits in the radio) does not burn them out.
export class Held {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.01, 5);
    this.ambient = new THREE.HemisphereLight(0xc8d4ff, 0x2a2018, 0.15);
    this.bounce = new THREE.DirectionalLight(0xffe2b8, 0.5);
    this.bounce.position.set(-0.4, 0.8, 0.3);
    this.scene.add(this.ambient, this.bounce);
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.sway = { x: 0, y: 0 };

    const std = (color, o) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o });
    const shell = std(0x3a3e42, { roughness: 0.45 }), rubber = std(0x1c1e20, { roughness: 0.8 }), glove = std(0x6a5a48, { roughness: 0.95 }), cuff = std(0x34465c, { roughness: 1 });
    const add = (geo, mat, x, y, z, parent = this.group) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
    const rbox = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 3, r);

    // radio
    add(rbox(0.07, 0.155, 0.036, 0.009), shell, 0, 0, 0);
    add(rbox(0.076, 0.05, 0.04, 0.009), rubber, 0, -0.062, 0);
    add(new THREE.CylinderGeometry(0.0055, 0.0075, 0.13, 12), rubber, 0.022, 0.14, 0);
    add(new THREE.CylinderGeometry(0.0085, 0.0085, 0.018, 14), rubber, -0.004, 0.085, 0);     // volume knob
    add(rbox(0.02, 0.022, 0.03, 0.006), shell, -0.024, 0.084, -0.002);                          // lamp housing
    this.lens = add(new THREE.CylinderGeometry(0.009, 0.009, 0.004, 16), new THREE.MeshBasicMaterial({ color: 0xfff4d0 }), -0.024, 0.084, -0.018);
    this.lens.rotation.x = Math.PI / 2;
    for (let i = 0; i < 6; i++) add(rbox(0.044, 0.0032, 0.003, 0.001), rubber, 0, -0.008 - i * 0.0075, 0.018);   // speaker grille
    for (let i = 0; i < 3; i++) add(rbox(0.011, 0.006, 0.004, 0.002), rubber, -0.018 + i * 0.018, 0.008, 0.018);
    add(rbox(0.054, 0.04, 0.003, 0.002), rubber, 0, 0.042, 0.0175);
    const c = document.createElement('canvas'); c.width = 128; c.height = 88;
    this.screen = c;
    this.tex = new THREE.CanvasTexture(c); this.tex.colorSpace = THREE.SRGBColorSpace;
    add(new THREE.PlaneGeometry(0.047, 0.033), new THREE.MeshBasicMaterial({ map: this.tex }), 0, 0.042, 0.0193);
    this.led = add(new THREE.SphereGeometry(0.0032, 10, 8), new THREE.MeshBasicMaterial({ color: 0x30ff50 }), 0.028, 0.068, 0.018);

    // hand: palm behind, four fingers round the left edge, thumb over the right one
    const seg = (r, len, a, b, mat = glove) => {        // a capsule from a to b
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
      const m = add(new THREE.CapsuleGeometry(r, len ?? d.length(), 6, 12), mat, 0, 0, 0);
      m.position.copy(A).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      return m;
    };
    const palm = add(new THREE.SphereGeometry(0.048, 20, 16), glove, 0.012, -0.035, -0.034); palm.scale.set(0.95, 1.15, 0.55);
    for (let i = 0; i < 4; i++) {
      const y = 0.002 - i * 0.0215, r = 0.0102 - i * 0.0004;
      seg(r, null, [-0.012, y, -0.036], [-0.044, y, -0.014]);
      seg(r, null, [-0.044, y, -0.014], [-0.04, y - 0.002, 0.018]);
      seg(r * 0.95, null, [-0.04, y - 0.002, 0.018], [-0.021, y - 0.003, 0.025]);
    }
    seg(0.0125, null, [0.04, -0.045, -0.02], [0.046, -0.012, 0.006]);
    seg(0.0115, null, [0.046, -0.012, 0.006], [0.031, 0.013, 0.023]);
    seg(0.03, null, [0.02, -0.075, -0.035], [0.05, -0.15, -0.02]);
    seg(0.043, null, [0.055, -0.155, -0.015], [0.13, -0.34, 0.05], cuff);
    this.group.rotation.set(-0.12, -0.32, 0.1);
    this.drawn = '';
  }

  // signal, battery: 0..1. light: how bright the surroundings are, 0..1
  update(dt, { bob, speed, signal, battery, lit, light, time, hidden, turn }) {
    this.sway.x += (Math.max(-0.02, Math.min(0.02, turn.x)) - this.sway.x) * Math.min(1, dt * 8);
    this.sway.y += (Math.max(-0.02, Math.min(0.02, turn.y)) - this.sway.y) * Math.min(1, dt * 8);
    const k = Math.min(1, speed / 3), shake = signal > 0.6 ? (signal - 0.6) * 0.004 : 0;
    this.group.position.set(
      0.155 + Math.cos(bob) * 0.005 * k + this.sway.x + (Math.random() - 0.5) * shake,
      -0.115 + Math.sin(bob * 2) * 0.006 * k + Math.sin(time * 1.4) * 0.0015 - (hidden ? 0.05 : 0) + this.sway.y + (Math.random() - 0.5) * shake, -0.36);
    this.ambient.intensity = (lit ? 0.35 : 0.1) + light * 0.7;
    this.bounce.intensity = (lit ? 1.1 : 0.06) + light * 0.8;
    this.lens.material.color.set(lit ? 0xfff4d0 : 0x222222);
    this.led.material.color.setHex(signal <= 0 || Math.sin(time * (6 + signal * 30)) <= 0 ? 0x30ff50 : signal > 0.5 ? 0xff3020 : 0xffa020);
    const bars = Math.ceil(signal * 7), cells = Math.ceil(battery * 4), key = `${bars}|${cells}`;
    if (key === this.drawn) return;
    this.drawn = key;
    const g = this.screen.getContext('2d');
    g.fillStyle = '#16241a'; g.fillRect(0, 0, 128, 88);
    g.fillStyle = '#8fd8a0'; g.font = 'bold 20px monospace'; g.fillText('CH 6', 8, 24);
    for (let i = 0; i < 4; i++) { g.globalAlpha = i < cells ? 1 : 0.2; g.fillRect(82 + i * 10, 10, 7, 14); }
    for (let i = 0; i < 7; i++) { g.globalAlpha = i < bars ? 1 : 0.15; g.fillRect(8 + i * 16, 76 - i * 5, 11, 6 + i * 5); }
    g.globalAlpha = 1;
    this.tex.needsUpdate = true;
  }
}
