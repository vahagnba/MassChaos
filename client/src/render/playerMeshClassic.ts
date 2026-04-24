/**
 * client/src/render/playerMeshClassic.ts — legacy single-tire pawn.
 *
 * Purpose:
 *   Preserves the Day 2 "Tron-style rolling-tire" pawn as a switchable
 *   baseline. Activated when `gameConfig.pawnStyle === 'classic'`. Left
 *   in place while Day 8.5 optimization work validates the dual-tire
 *   pawn's performance numbers against a known-good reference. When the
 *   dual pawn clearly wins, this file can be deleted.
 *
 * Interface:
 *   Exposes `createPlayerMeshClassic(color)` returning the shared
 *   PlayerMeshHandles contract from playerMesh.ts. The `roll` method
 *   advances `tire.rotation.z` — the rolling axis baked in by the
 *   tireAxle wrapper (rot.y = 90°).
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';
import type { PlayerMeshHandles } from './playerMesh';

export function createPlayerMeshClassic(color: string): PlayerMeshHandles {
  const group = new THREE.Group();
  const col = new THREE.Color(color);

  const r = gameConfig.playerRadius;
  const tireMajorR = r;
  const tireTubeR = r * 0.55;
  const tireOuterR = tireMajorR + tireTubeR;

  const tireAxle = new THREE.Group();
  tireAxle.rotation.y = Math.PI / 2;

  const tireGeo = new THREE.TorusGeometry(tireMajorR, tireTubeR, 16, 40);
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x101016,
    emissive: 0x050508,
    emissiveIntensity: 1.0,
    metalness: 0.55,
    roughness: 0.45,
  });
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tireAxle.add(tire);
  group.add(tireAxle);

  const stripeMat = new THREE.MeshBasicMaterial({
    color: col,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const stripeTube = r * 0.035;
  const outerStripeR = tireMajorR + tireTubeR * 0.35;
  const innerStripeR = tireMajorR * 0.55;
  const sidewallZ = tireTubeR * 1.02;
  const addStripe = (majorR: number, z: number) => {
    const g = new THREE.TorusGeometry(majorR, stripeTube, 6, 48);
    const m = new THREE.Mesh(g, stripeMat);
    m.position.z = z;
    tire.add(m);
  };
  addStripe(outerStripeR, +sidewallZ);
  addStripe(outerStripeR, -sidewallZ);
  addStripe(innerStripeR, +sidewallZ);
  addStripe(innerStripeR, -sidewallZ);

  const hubR = r * 0.4;
  const hubW = r * 0.9;
  const hubGeo = new THREE.CylinderGeometry(hubR, hubR, hubW, 24);
  const hubMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: col,
    emissiveIntensity: 1.6,
    metalness: 0.9,
    roughness: 0.2,
  });
  const hub = new THREE.Mesh(hubGeo, hubMat);
  hub.rotation.z = Math.PI / 2;
  group.add(hub);

  const ringR = r * 1.6;
  const ringThickness = r * 0.06;
  const ringGeo = new THREE.TorusGeometry(ringR, ringThickness, 8, 48);
  const ringMat = new THREE.MeshBasicMaterial({
    color: col,
    transparent: true,
    opacity: 0.9,
  });
  const groundRing = new THREE.Mesh(ringGeo, ringMat);
  groundRing.rotation.x = Math.PI / 2;
  groundRing.position.y = -tireOuterR + 0.02;
  group.add(groundRing);

  group.position.y = tireOuterR;

  return {
    group,
    tireTubeR,
    roll: (dAngle: number) => {
      tire.rotation.z += dAngle;
    },
  };
}
