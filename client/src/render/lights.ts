/**
 * client/src/render/lights.ts — Scene lighting setup.
 *
 * Purpose:
 *   Add the three lights that define the look: soft blue ambient fill, a
 *   main directional key light from above-right, and a point light hovering
 *   over the arena to pick up the emissive materials from below.
 *
 * Contains:
 *   - `addLights(scene)` — mutates the scene by adding three lights.
 *
 * Notes:
 *   - No shadows configured yet — `castShadow`/`receiveShadow` cost isn't
 *     worth it until we have actual moving characters to shadow.
 *   - The blue-tinted ambient and point light give the arena a cold, neon-arcade
 *     palette even before any material work.
 */
import * as THREE from 'three';

export function addLights(scene: THREE.Scene): void {
  // Soft blue ambient fill so nothing goes completely black.
  const ambient = new THREE.AmbientLight(0x222244, 0.6);
  scene.add(ambient);

  // Key light, positioned above and offset so the disk has a subtle gradient.
  const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
  dirLight.position.set(5, 15, 10);
  scene.add(dirLight);

  // Hovering point light — its blue color amplifies the rim glow on the
  // emissive rings and gives the home zone a little extra pop.
  const pointLight = new THREE.PointLight(0x4466ff, 1.0, 30);
  pointLight.position.set(0, 8, 0);
  scene.add(pointLight);
}
