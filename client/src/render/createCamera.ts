import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';

export function createCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    100
  );

  const angleRad = (gameConfig.cameraAngle * Math.PI) / 180;
  const dist = gameConfig.cameraDistance;
  camera.position.set(0, dist * Math.sin(angleRad), dist * Math.cos(angleRad));
  camera.lookAt(0, 0, 0);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  return camera;
}
