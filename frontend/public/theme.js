// apply saved theme and "reduce effects" before first paint (no flash)
try {
  var t = localStorage.getItem('ch-theme') || 'system';
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.dataset.effects = localStorage.getItem('ch-effects') === 'off' ? 'off' : 'on';
} catch (e) {}
