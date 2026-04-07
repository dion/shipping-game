import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { Engine } from '@babylonjs/core';
import { GameScene } from './scenes/GameScene.js';

const canvas = document.createElement('canvas');
Object.assign(canvas.style, {
  position: 'fixed', top: '0', left: '0',
  width: '100%', height: '100%', touchAction: 'none', outline: 'none',
});
document.body.appendChild(canvas);

const engine = new Engine(canvas, true, { adaptToDeviceRatio: true });
const game = new GameScene(engine);

engine.runRenderLoop(() => game.scene.render());
window.addEventListener('resize', () => engine.resize());
