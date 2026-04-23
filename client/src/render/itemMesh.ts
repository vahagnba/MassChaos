/**
 * client/src/render/itemMesh.ts — Item visual factory.
 *
 * Purpose:
 *   Build a single item's scene-graph node: a yellowish-green emissive cube
 *   body with a floating mass-number sprite above it. Size is derived from
 *   mass via config keys (itemVisualBaseSize + mass × itemVisualMassFactor).
 *
 * Exported:
 *   - ItemMeshHandles — { group, body, label }. The caller (itemRenderer)
 *     sets `group.position.x/z` each frame from server state and adds/removes
 *     the group under arenaGroup.
 *   - createItemMesh(mass) — builds and returns the handles.
 *
 * Why a sprite for the label:
 *   Sprites auto-face the camera without per-frame billboarding math. Text
 *   is rasterized once to a canvas and reused as a texture — cheap even
 *   with 30 items on screen.
 *
 * Swappability:
 *   The body is currently a cube for simplicity. Swap the geometry line
 *   (`new THREE.BoxGeometry(...)`) for pyramids, octahedra, or icosahedra
 *   without touching the renderer manager — the handles contract is stable.
 */
import * as THREE from 'three';
import { gameConfig } from '../config/gameConfig';

export interface ItemMeshHandles {
  /** Root group — renderer manager sets position each frame. */
  group: THREE.Group;
  /** Body mesh. Exposed so we could later tint per-mass, pulse, etc. */
  body: THREE.Mesh;
  /** Floating mass-number sprite. */
  label: THREE.Sprite;
}

export function createItemMesh(mass: number): ItemMeshHandles {
  const group = new THREE.Group();

  // ── Body ──
  // Cube of half-extent visualSize. BoxGeometry takes full dimensions, so
  // we pass 2×visualSize. Yellowish-green emissive; glow intensity tunable.
  const visualSize =
    gameConfig.itemVisualBaseSize + mass * gameConfig.itemVisualMassFactor;
  const edge = visualSize * 2;
  const bodyGeo = new THREE.BoxGeometry(edge, edge, edge);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: gameConfig.itemColor,
    emissive: gameConfig.itemColor,
    emissiveIntensity: gameConfig.itemEmissiveIntensity,
    metalness: 0.3,
    roughness: 0.5,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  // Lift so the cube's bottom face sits on the arena floor (group origin
  // is the floor point for this item).
  body.position.y = visualSize;
  group.add(body);

  // ── Mass label (sprite) ──
  // Rasterize the mass number to a 128×128 canvas, wrap as a texture, use
  // as a Sprite material. Sprites auto-billboard to the camera.
  const label = createMassLabel(mass);
  label.position.y = gameConfig.itemLabelHeight;
  group.add(label);

  return { group, body, label };
}

/**
 * Rasterize the mass number onto a small canvas, return as a THREE.Sprite.
 * The sprite scale is set from config so the text reads at roughly the
 * same apparent size regardless of item physical size.
 */
function createMassLabel(mass: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  // White text with a thin dark outline for readability against a bright
  // emissive body. Centered.
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 6;
  ctx.font = 'bold 80px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = String(mass);
  ctx.strokeText(text, 64, 64);
  ctx.fillText(text, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  // Sharper text in the middle distance. Linear + no mips = crisp without
  // the minification blur default filtering adds.
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;

  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false, // label should never occlude items behind it
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.setScalar(gameConfig.itemLabelSize);
  return sprite;
}
