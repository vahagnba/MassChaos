import * as THREE from 'three';

export function addLights(scene: THREE.Scene): void {
  const ambient = new THREE.AmbientLight(0x222244, 0.6);
  scene.add(ambient);

  const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
  dirLight.position.set(5, 15, 10);
  scene.add(dirLight);

  const pointLight = new THREE.PointLight(0x4466ff, 1.0, 30);
  pointLight.position.set(0, 8, 0);
  scene.add(pointLight);
}
