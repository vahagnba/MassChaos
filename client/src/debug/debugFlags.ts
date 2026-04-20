const params = new URLSearchParams(window.location.search);

export const debugFlags = {
  enabled: params.get('debug') === '1',
};

export function toggleDebug(): void {
  debugFlags.enabled = !debugFlags.enabled;
  const el = document.getElementById('debug-overlay');
  if (el) {
    el.classList.toggle('hidden', !debugFlags.enabled);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'F1') {
    e.preventDefault();
    toggleDebug();
  }
});

if (debugFlags.enabled) {
  const el = document.getElementById('debug-overlay');
  if (el) el.classList.remove('hidden');
}
