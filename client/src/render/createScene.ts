import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';

export function createScene(): {
  scene: THREE.Scene;
  arenaMesh: THREE.Mesh;
  homeZoneMesh: THREE.Mesh;
  arenaGroup: THREE.Group;
} {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050510);

  const arenaGroup = new THREE.Group();
  scene.add(arenaGroup);

  // Arena disk
  const arenaGeo = new THREE.CylinderGeometry(
    gameConfig.arenaRadius,
    gameConfig.arenaRadius,
    0.15,
    64
  );
  const arenaMat = new THREE.MeshStandardMaterial({
    color: 0x111122,
    metalness: 0.3,
    roughness: 0.7,
  });
  const arenaMesh = new THREE.Mesh(arenaGeo, arenaMat);
  arenaMesh.position.y = -0.075;
  arenaGroup.add(arenaMesh);

  // Arena edge ring (emissive)
  const edgeRingGeo = new THREE.TorusGeometry(gameConfig.arenaRadius, 0.06, 8, 64);
  const edgeRingMat = new THREE.MeshStandardMaterial({
    color: 0xff2244,
    emissive: 0xff2244,
    emissiveIntensity: 2,
  });
  const edgeRing = new THREE.Mesh(edgeRingGeo, edgeRingMat);
  edgeRing.rotation.x = Math.PI / 2;
  edgeRing.position.y = 0.01;
  arenaGroup.add(edgeRing);

  // Home zone ring
  const homeGeo = new THREE.TorusGeometry(gameConfig.homeRadius, 0.05, 8, 48);
  const homeMat = new THREE.MeshStandardMaterial({
    color: 0x00ffaa,
    emissive: 0x00ffaa,
    emissiveIntensity: 1.5,
  });
  const homeZoneMesh = new THREE.Mesh(homeGeo, homeMat);
  homeZoneMesh.rotation.x = Math.PI / 2;
  homeZoneMesh.position.y = 0.02;
  arenaGroup.add(homeZoneMesh);

  // Home zone filled area (subtle)
  const homeDiscGeo = new THREE.CylinderGeometry(
    gameConfig.homeRadius,
    gameConfig.homeRadius,
    0.16,
    48
  );
  const homeDiscMat = new THREE.MeshStandardMaterial({
    color: 0x003322,
    metalness: 0.2,
    roughness: 0.8,
    transparent: true,
    opacity: 0.4,
  });
  const homeDisc = new THREE.Mesh(homeDiscGeo, homeDiscMat);
  homeDisc.position.y = -0.07;
  arenaGroup.add(homeDisc);

  return { scene, arenaMesh, homeZoneMesh, arenaGroup };
}
