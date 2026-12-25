// One run of the game: seeded randomness, the checkpoint, and the records kept between runs.
const CHECKPOINT = 'delphi-checkpoint', RECORDS = 'delphi-records';

export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// everyone gets the same night on the same date
export function dailySeed(day = today()) {
  let h = 2166136261;
  for (const c of day) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked: play on without it */ } };

export const checkpoint = {
  load: () => { const c = read(CHECKPOINT); return c?.version === 1 ? c : null; },
  save: (c) => write(CHECKPOINT, { version: 1, ...c }),
  clear: () => { try { localStorage.removeItem(CHECKPOINT); } catch { /* nothing to clear */ } },
};

export const records = {
  load: () => ({ best: {}, endings: [], ...read(RECORDS) }),
  // slot: a difficulty, or "daily:<date>". Returns true if this is a new best time.
  win(slot, seconds, ending) {
    const r = this.load();
    const best = !(r.best[slot] <= seconds);
    if (best) r.best[slot] = seconds;
    // only today's daily time is worth keeping
    for (const k of Object.keys(r.best)) if (k.startsWith('daily:') && k !== `daily:${today()}`) delete r.best[k];
    if (!r.endings.includes(ending)) r.endings.push(ending);
    write(RECORDS, r);
    return best;
  },
};

export function clockText(s) {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}
