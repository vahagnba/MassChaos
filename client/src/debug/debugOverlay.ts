import { debugFlags } from './debugFlags';

const el = document.getElementById('debug-overlay');

let lastTime = performance.now();
let frames = 0;
let fps = 0;

export function updateDebugOverlay(data: Record<string, string | number>): void {
  frames++;
  const now = performance.now();
  if (now - lastTime >= 1000) {
    fps = frames;
    frames = 0;
    lastTime = now;
  }

  if (!debugFlags.enabled || !el) return;

  const lines = [`FPS: ${fps}`];
  for (const [key, value] of Object.entries(data)) {
    lines.push(`${key}: ${typeof value === 'number' ? value.toFixed(3) : value}`);
  }
  el.textContent = lines.join('\n');
}
