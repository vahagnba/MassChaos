import * as THREE from 'three';
import { createRenderer } from '../render/createRenderer';
import { createScene } from '../render/createScene';
import { createCamera } from '../render/createCamera';
import { addLights } from '../render/lights';
import { updateDebugOverlay } from '../debug/debugOverlay';

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private arenaGroup: THREE.Group;
  private clock = new THREE.Clock();

  constructor() {
    this.renderer = createRenderer();
    const sceneData = createScene();
    this.scene = sceneData.scene;
    this.arenaGroup = sceneData.arenaGroup;
    this.camera = createCamera();
    addLights(this.scene);
  }

  start(): void {
    this.clock.start();
    this.loop();
  }

  private loop = (): void => {
    requestAnimationFrame(this.loop);
    const dt = this.clock.getDelta();
    this.update(dt);
    this.render();
  };

  private update(dt: number): void {
    updateDebugOverlay({
      'arena radius': 12,
      'home radius': 2.5,
      'tilt angle': 0,
      'players': 0,
    });
  }

  private render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
