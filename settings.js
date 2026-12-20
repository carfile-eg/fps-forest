// Quality presets + user settings (persisted in localStorage)

export const PRESETS = {
  low:    { label: 'منخفض', pixelRatio: 1.0,  shadows: false, shadowMap: 512,  trees: 0.45, bots: 4,  dust: 0.35, fog: 0.020, aniso: 1 },
  medium: { label: 'متوسط', pixelRatio: 1.25, shadows: true,  shadowMap: 1024, trees: 0.7,  bots: 6,  dust: 0.7,  fog: 0.0165, aniso: 2 },
  high:   { label: 'عالي',  pixelRatio: 1.6,  shadows: true,  shadowMap: 2048, trees: 1.0,  bots: 8,  dust: 1.0,  fog: 0.0138, aniso: 4 },
  ultra:  { label: 'أقصى',  pixelRatio: 2.0,  shadows: true,  shadowMap: 2048, trees: 1.0,  bots: 10, dust: 1.3,  fog: 0.0115, aniso: 8 }
};

const KEY = 'fps_settings_v1';

export const settings = {
  quality: 'medium',
  autoQuality: true,
  sensitivity: 1,
  buttonScale: 1,
  showButtons: true
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) Object.assign(settings, JSON.parse(raw));
  } catch (e) {}
  return settings;
}

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) {}
}

export function detectQuality() {
  let score = 0;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const dpr = window.devicePixelRatio || 1;
  score += cores >= 8 ? 3 : cores >= 6 ? 2 : cores >= 4 ? 1 : 0;
  score += mem >= 8 ? 3 : mem >= 6 ? 2 : mem >= 4 ? 1 : 0;
  score += dpr >= 3 ? 0 : dpr >= 2 ? 1 : 2;
  // GPU string (mobile GPUs that are known weak score lower)
  let gpu = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) gpu = (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
    }
  } catch (e) {}
  const weakGpu = /mali-4|mali-t|adreno \(tm\) [345]|powervr|sgx|intel.*(hd|uhd) graphics (5|6)\d\d/.test(gpu);
  const strongGpu = /adreno \(tm\) [67]|mali-g[5-9]|apple gpu|apple m/.test(gpu);
  if (weakGpu) score -= 3;
  if (strongGpu) score += 2;
  let q = 'medium';
  if (score >= 6) q = 'ultra';
  else if (score >= 4) q = 'high';
  else if (score <= 1) q = 'low';
  return { quality: q, score, gpu, cores, mem, dpr };
}

// ---------------------------------------------------------------- UI wiring
export function initSettingsUI(applyPreset) {
  const panel = document.getElementById('settingsPanel');
  const gear = document.getElementById('settingsBtn');
  const close = document.getElementById('settingsClose');
  if (!panel || !gear) return;
  const qBtns = [...panel.querySelectorAll('[data-q]')];
  const sens = document.getElementById('sensRange');
  const scale = document.getElementById('scaleRange');
  const show = document.getElementById('showButtons');
  const auto = document.getElementById('autoQuality');
  const info = document.getElementById('gpuInfo');

  function paint() {
    qBtns.forEach(b => b.classList.toggle('active', b.dataset.q === settings.quality));
    if (sens) sens.value = settings.sensitivity;
    if (scale) scale.value = settings.buttonScale;
    if (show) show.checked = settings.showButtons;
    if (auto) auto.checked = settings.autoQuality;
  }

  gear.addEventListener('click', () => {
    panel.classList.toggle('hidden');
    paint();
  });
  close && close.addEventListener('click', () => panel.classList.add('hidden'));

  qBtns.forEach(b => b.addEventListener('click', () => {
    settings.quality = b.dataset.q;
    settings.autoQuality = false;
    saveSettings(); paint(); applyPreset(settings.quality);
  }));

  sens && sens.addEventListener('input', () => {
    settings.sensitivity = parseFloat(sens.value);
    window.__sens = settings.sensitivity;
    saveSettings();
  });

  scale && scale.addEventListener('input', () => {
    settings.buttonScale = parseFloat(scale.value);
    applyButtonScale(settings.buttonScale);
    saveSettings();
  });

  show && show.addEventListener('change', () => {
    settings.showButtons = show.checked;
    document.getElementById('controls').style.opacity = show.checked ? '1' : '0.06';
    saveSettings();
  });

  auto && auto.addEventListener('change', () => {
    settings.autoQuality = auto.checked;
    saveSettings();
    if (auto.checked) { const d = detectQuality(); settings.quality = d.quality; saveSettings(); paint(); applyPreset(settings.quality); }
  });

  paint();
  applyButtonScale(settings.buttonScale);
  window.__sens = settings.sensitivity;
  if (info) info.textContent = '';
  return { paint, info };
}

export function applyButtonScale(s) {
  const btns = document.querySelectorAll('#fireBtn, #reloadBtn, #scopeBtn, .slot');
  btns.forEach(b => { b.style.transform = `scale(${s})`; });
}
