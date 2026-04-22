/**
 * client/src/render/createRenderer.ts — WebGLRenderer factory.
 *
 * Purpose:
 *   Construct the THREE renderer, size it to the viewport, pick a tone
 *   mapping that suits the emissive-neon look, mount its canvas into the
 *   DOM, and keep it sized on window resize.
 *
 * Contains:
 *   - `createRenderer()` — returns a configured THREE.WebGLRenderer.
 *   - Resize listener that keeps canvas pixel dimensions in sync.
 *
 * Notes:
 *   - Pixel ratio is clamped to 2 to avoid burning GPU on retina/4k.
 *   - ACES filmic tone mapping makes the emissive edge ring and home ring
 *     read as glow rather than blowing out to pure white.
 *   - The canvas is appended to document.body directly — no wrapper div.
 *     index.html's css ensures it fills the viewport.
 */
import * as THREE from 'three';

export function createRenderer(): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  // Clamp devicePixelRatio: on a 3x retina display this halves the fragment
  // shader cost at minimal visible quality loss.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  // ACES filmic: better highlight rolloff for emissive materials.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  document.body.appendChild(renderer.domElement);

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  return renderer;
}
