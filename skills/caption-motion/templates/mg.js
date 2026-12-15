// mg.js — tiny deterministic animation helpers shared by every template.
// No timers, no requestAnimationFrame: everything is a pure function of time t (seconds),
// so the renderer can seek to any frame and get the same picture every time.
(function () {
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, p) => a + (b - a) * p;
  const ease = {
    linear: p => p,
    inQuad: p => p * p,
    outQuad: p => 1 - (1 - p) * (1 - p),
    inOutQuad: p => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2),
    outCubic: p => 1 - Math.pow(1 - p, 3),
    inCubic: p => p * p * p,
    inOutCubic: p => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    outExpo: p => (p === 1 ? 1 : 1 - Math.pow(2, -10 * p)),
    inOutExpo: p => (p === 0 ? 0 : p === 1 ? 1 : p < 0.5 ? Math.pow(2, 20 * p - 10) / 2 : (2 - Math.pow(2, -20 * p + 10)) / 2),
    outBack: p => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); },
    outElastic: p => (p === 0 ? 0 : p === 1 ? 1 : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * (2 * Math.PI) / 3) + 1),
  };
  // progress of t through [start, start+dur], eased
  const prog = (t, start, dur, e = 'outCubic') => (ease[e] || ease.outCubic)(clamp((t - start) / Math.max(dur, 1e-6)));
  // animate a value from a to b over [start, start+dur]
  const tween = (t, start, dur, a, b, e) => lerp(a, b, prog(t, start, dur, e));
  // spring-ish settle: overshoots then rests at 1
  const spring = (t, start, k = 8, damp = 5) => { const x = Math.max(0, t - start); return 1 - Math.exp(-damp * x) * Math.cos(k * x); };
  // deterministic pseudo-random from an integer seed
  const rand = seed => { let s = (seed * 9301 + 49297) % 233280; return s / 233280; };
  const spec = () => window.__SPEC__ || {};
  // apply theme colours from spec.theme to CSS variables on :root
  const applyTheme = (defaults = {}) => {
    const th = Object.assign({}, defaults, spec().theme || {});
    for (const [k, v] of Object.entries(th)) document.documentElement.style.setProperty(`--${k}`, v);
    if (spec().alpha) document.documentElement.style.setProperty('--bg', 'transparent');
    return th;
  };
  // load a Google font by family name (no-op offline; falls back to system fonts)
  const loadFont = family => new Promise(res => {
    if (!family) return res();
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@400;600;700;800;900&display=block`;
    l.onload = () => document.fonts.ready.then(res);
    l.onerror = () => res();
    document.head.appendChild(l);
    setTimeout(res, 4000);
  });
  window.mg = { clamp, lerp, ease, prog, tween, spring, rand, spec, applyTheme, loadFont };
})();
