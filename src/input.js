// Controllers and touch screens. Both press the same keys a keyboard would, so the rest of the
// game only knows about keys, plus player.axis (analogue movement) and player.look().
const press = (code) => dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
const release = (code) => dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));

// standard mapping: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 9 Start, 12-15 d-pad
const PAD = { 0: 'KeyE', 1: 'KeyC', 2: 'KeyF', 3: 'KeyR', 4: 'Space', 5: 'KeyT', 6: 'ShiftLeft', 7: 'KeyG', 9: 'Escape', 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight' };
const dead = (v) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);

export class Gamepad {
  constructor(player) { this.player = player; this.down = new Set(); this.used = false; }

  update(dt) {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected);
    if (!pad) {
      if (this.used) { this.used = false; this.player.axis = { f: 0, s: 0 }; for (const c of this.down) release(c); this.down.clear(); }
      return;
    }
    for (const [i, code] of Object.entries(PAD)) {
      const on = (pad.buttons[i]?.value ?? 0) > 0.4;
      if (on && !this.down.has(code)) { this.down.add(code); this.used = true; press(code); }
      else if (!on && this.down.has(code)) { this.down.delete(code); release(code); }
    }
    const [lx, ly, rx, ry] = pad.axes.map(dead);
    if (lx || ly || rx || ry) this.used = true;
    if (!this.used) return;
    this.player.axis = { f: -ly, s: lx };
    if (this.player.active) this.player.look(rx * Math.abs(rx) * dt * 3.2, ry * Math.abs(ry) * dt * 2.4);
  }
}

export const isTouch = matchMedia('(pointer: coarse)').matches;

const BUTTONS = [['USE', 'KeyE'], ['RUN', 'ShiftLeft'], ['DUCK', 'KeyC'], ['LIGHT', 'KeyF'], ['BREATH', 'Space'], ['THROW', 'KeyG'], ['BATTERY', 'KeyR'], ['NAME', 'KeyT'], ['PAUSE', 'Escape']];

// left half of the screen: a joystick where the thumb lands. Right half: drag to look.
export function setupTouch(player) {
  if (!isTouch) return;
  const root = document.getElementById('touch');
  root.classList.add('show');
  for (const [name, code] of BUTTONS) {
    const b = document.createElement('button');
    b.textContent = name;
    b.className = `t-${name.toLowerCase()}`;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); b.setPointerCapture(e.pointerId); press(code); });
    for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, () => release(code));
    root.append(b);
  }
  const fingers = new Map();
  root.addEventListener('pointerdown', (e) => {
    if (e.target !== root) return;
    fingers.set(e.pointerId, { move: e.clientX < innerWidth * 0.4, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY });
    root.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    if (f.move) {
      const c = (v) => Math.max(-1, Math.min(1, v / 55));
      player.axis = { f: -c(e.clientY - f.y0), s: c(e.clientX - f.x0) };
    } else if (player.active) player.look((e.clientX - f.x) * 0.005, (e.clientY - f.y) * 0.005);
    f.x = e.clientX; f.y = e.clientY;
  });
  for (const t of ['pointerup', 'pointercancel']) root.addEventListener(t, (e) => {
    if (fingers.get(e.pointerId)?.move) player.axis = { f: 0, s: 0 };
    fingers.delete(e.pointerId);
  });
}
