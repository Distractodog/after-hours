import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// Lens: dark corners, a little colour split at the edges, and colour draining away with fear.
const LENS = {
  uniforms: { tDiffuse: { value: null }, uFear: { value: 0 }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uFear; uniform float uTime; varying vec2 vUv;
    void main() {
      vec2 d = vUv - 0.5; float r2 = dot(d, d);
      vec2 split = d * r2 * (0.010 + 0.035 * uFear);
      vec3 c = vec3(texture2D(tDiffuse, vUv - split).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv + split).b);
      float l = dot(c, vec3(0.3, 0.59, 0.11));
      c = mix(c, vec3(l) * vec3(0.96, 1.0, 1.04), 0.12 + 0.4 * uFear);
      c *= 1.0 - smoothstep(0.12, 0.62, r2) * (0.75 + 0.25 * uFear);
      gl_FragColor = vec4(c, 1.0);
    }`,
};

// low: no effects at all. medium: glow and lens. high: also soft contact shadows and full resolution.
export class Fx {
  constructor(renderer, scene, camera, held) {
    Object.assign(this, { renderer, scene, camera, held });
    this.quality = null;
    this.fear = 0;
  }

  setQuality(q) {
    if (q === this.quality) return;
    this.quality = q;
    this.composer?.dispose();
    this.composer = null;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, { low: 1, medium: 1.15, high: 1.5 }[q]));
    this.renderer.shadowMap.enabled = true;
    if (q !== 'low') {
      const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
      const c = (this.composer = new EffectComposer(this.renderer, target));
      c.addPass(new RenderPass(this.scene, this.camera));
      if (q === 'high') {
        const ao = new GTAOPass(this.scene, this.camera, 4, 4);
        ao.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.5, thickness: 1, scale: 1.3, samples: 8 });
        // the soft corner shadows do not need full resolution, and at full resolution they cost most of the frame
        const size = ao.setSize.bind(ao);
        ao.setSize = (w, h) => size(Math.ceil(w / 2), Math.ceil(h / 2));
        c.addPass(ao);
      }
      const hand = new RenderPass(this.held.scene, this.held.camera);
      hand.clear = false; hand.clearDepth = true;
      c.addPass(hand);
      c.addPass(new UnrealBloomPass(new THREE.Vector2(4, 4), 0.32, 0.5, 0.82));
      c.addPass(new OutputPass());
      this.lens = new ShaderPass(LENS);
      c.addPass(this.lens);
    }
    this.resize();
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(innerWidth, innerHeight);
    for (const cam of [this.camera, this.held.camera]) { cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); }
  }

  render(dt, fear, showHands) {
    this.fear += (fear - this.fear) * Math.min(1, dt * 2);
    this.held.group.visible = showHands;
    if (this.composer) {
      this.lens.uniforms.uFear.value = this.fear;
      this.composer.render(dt);
      return;
    }
    const r = this.renderer;
    r.autoClear = true;
    r.render(this.scene, this.camera);
    r.autoClear = false;
    r.clearDepth();
    r.render(this.held.scene, this.held.camera);
    r.autoClear = true;
  }
}

// what the flashlight throws: a hot centre, rings and smears from a cheap reflector
export function beamTexture() {
  const s = 512, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, s, s);
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  for (const [at, v] of [[0, 205], [0.16, 200], [0.3, 178], [0.42, 158], [0.5, 162], [0.57, 122], [0.75, 80], [0.92, 40], [1, 0]]) grd.addColorStop(at, `rgb(${v},${v},${v})`);
  g.fillStyle = grd; g.beginPath(); g.arc(s / 2, s / 2, s / 2, 0, 7); g.fill();
  g.filter = 'blur(5px)';
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4, r = 40 + ((i * 53) % 190);
    g.strokeStyle = i % 2 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.07)';
    g.lineWidth = 3 + (i % 5) * 3;
    g.beginPath(); g.arc(s / 2, s / 2, r, a, a + 0.5 + (i % 4) * 0.3); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// dust hanging in the air, seen only inside the beam
export class Dust {
  constructor(scene, count = 700, size = 7) {
    const p = new Float32Array(count * 3);
    for (let i = 0; i < p.length; i++) p[i] = Math.random() * size;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uDir: { value: new THREE.Vector3() }, uPower: { value: 0 }, uSize: { value: size }, uH: { value: 800 } },
      vertexShader: `
        uniform float uTime, uSize, uH; uniform vec3 uCam, uDir; varying float vA;
        void main() {
          vec3 q = position + vec3(sin(uTime * 0.11 + position.y * 3.0) * 0.3, -uTime * 0.018, cos(uTime * 0.09 + position.x * 3.0) * 0.3);
          vec3 w = uCam + mod(q - uCam, uSize) - uSize * 0.5;        // the cloud wraps round the camera
          vec3 d = w - uCam; float l = length(d);
          vA = smoothstep(0.86, 0.97, dot(d / l, uDir)) * smoothstep(0.35, 0.9, l) * (1.0 - smoothstep(2.0, 3.4, l));
          vec4 mv = viewMatrix * vec4(w, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(0.0045 * uH / max(-mv.z, 0.1), 1.0, 5.0);
        }`,
      fragmentShader: `
        uniform float uPower; varying float vA;
        void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float a = (1.0 - r * r) * vA * uPower; if (a < 0.01) discard; gl_FragColor = vec4(vec3(1.0, 0.94, 0.82) * a, a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  update(time, camera, power, height) {
    const u = this.mat.uniforms;
    u.uTime.value = time; u.uPower.value = power * 0.28; u.uH.value = height;
    camera.getWorldPosition(u.uCam.value);
    camera.getWorldDirection(u.uDir.value);
    this.points.visible = power > 0.01;
  }
}

// The storm outside: rain on the glass, and lightning through whichever window is nearest.
export class Storm {
  constructor({ scene, world, data, audio }) {
    this.audio = audio;
    this.glass = world.mats.windowNight;
    this.windows = (data.props ?? []).filter((p) => p.type === 'window').map((p) => {
      const a = ((p.rot ?? 0) * Math.PI) / 180;       // rot 0 faces -z
      return new THREE.Vector3(p.x + Math.sin(a) * 1.3, world.levelY(p.floor) + 1.7, p.z - Math.cos(a) * 1.3);
    });
    for (const s of world.stairwells) for (const f of s.floors) {
      if (f >= 1) this.windows.push(new THREE.Vector3((s.x0 + s.x1) / 2, world.levelY(f) + 1.8 + 1.7, s.z1 - 1));
    }
    this.light = new THREE.PointLight(0xaec4ff, 0, 16, 1.3);
    scene.add(this.light);
    this.timer = 20;
    this.flash = 0;
    this.thunderIn = 0;
  }

  // nearest window on this level, as { at, d }
  nearest(pos) {
    let best = null;
    for (const w of this.windows) {
      if (Math.abs(w.y - pos.y) > 2.2) continue;
      const d = Math.hypot(w.x - pos.x, w.z - pos.z);
      if (!best || d < best.d) best = { at: w, d };
    }
    return best;
  }

  strike(pos) {
    this.flash = 0.55;
    this.near = Math.random();
    this.thunderIn = 0.4 + (1 - this.near) * 2.6;
    const n = this.nearest(pos);
    if (n) this.light.position.copy(n.at);
    this.lit = !!n;
  }

  update(dt, pos, calm) {
    this.timer -= dt;
    if (this.timer <= 0) { this.timer = 22 + Math.random() * 40; this.strike(pos); }
    if (this.thunderIn > 0) { this.thunderIn -= dt; if (this.thunderIn <= 0) this.audio.thunder(this.near); }
    this.flash = Math.max(0, this.flash - dt);
    // two quick pulses, or one soft one with reduced flashing
    const t = 0.55 - this.flash;
    const v = this.flash <= 0 ? 0 : calm ? Math.sin((t / 0.55) * Math.PI) * 0.25 : t < 0.09 ? 1 : t < 0.17 ? 0.15 : Math.max(0, 1 - (t - 0.17) / 0.38);
    this.light.intensity = this.lit ? v * 13 : 0;
    this.glass.emissiveIntensity = 0.12 + v * 1.3;
  }
}
