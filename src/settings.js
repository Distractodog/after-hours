// Player options, kept in localStorage, and what each difficulty changes.
const KEY = 'delphi-settings';
const DEFAULTS = { difficulty: 'normal', sensitivity: 1, volume: 0.9, brightness: 1, captions: true, calm: matchMedia('(prefers-reduced-motion: reduce)').matches,
  quality: matchMedia('(pointer: coarse)').matches ? 'low' : 'medium' };

export const DIFFICULTY = {
  // batteryLife: seconds of light per battery. breath: seconds it can be held. gap: multiplies the
  // quiet time between visits. feign: chance that it only pretends to leave after a search.
  easy: { batteryLife: 420, batteries: 8, breath: 10, sight: 0.85, chase: 3.8, gap: 1.3, feign: 0.15 },
  normal: { batteryLife: 300, batteries: 6, breath: 8, sight: 1, chase: 4.2, gap: 1, feign: 0.35 },
  nightmare: { batteryLife: 200, batteries: 4, breath: 6, sight: 1.15, chase: 4.6, gap: 0.7, feign: 0.5 },
};

function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* blocked or corrupt: use defaults */ }
  const s = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (typeof saved[k] === typeof DEFAULTS[k]) s[k] = saved[k];
  if (!['low', 'medium', 'high'].includes(s.quality)) s.quality = DEFAULTS.quality;
  if (!Object.hasOwn(DIFFICULTY, s.difficulty)) s.difficulty = DEFAULTS.difficulty;
  return s;
}

export const settings = load();

// Wire every <input|select data-setting="name"> to the settings; onChange runs now and on each change.
export function bindSettings(onChange) {
  for (const el of document.querySelectorAll('[data-setting]')) {
    const k = el.dataset.setting, box = el.type === 'checkbox';
    if (box) el.checked = settings[k]; else el.value = settings[k];
    el.addEventListener('input', () => {
      settings[k] = box ? el.checked : typeof DEFAULTS[k] === 'number' ? Number(el.value) : el.value;
      try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* not saved, still applies */ }
      onChange();
    });
  }
  onChange();
}
