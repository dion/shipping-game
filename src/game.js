import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { Engine } from '@babylonjs/core';
import { GameScene } from './scenes/GameScene.js';

const canvas = document.createElement('canvas');
canvas.width  = window.innerWidth;
canvas.height = window.innerHeight;
Object.assign(canvas.style, {
  position: 'fixed', top: '0', left: '0',
  width: '100%', height: '100%', touchAction: 'none', outline: 'none',
});
document.body.appendChild(canvas);

const engine = new Engine(canvas, true, { adaptToDeviceRatio: true });
engine.resize();

let game;
try {
  game = new GameScene(engine);
} catch (err) {
  console.error('GameScene failed to initialize:', err);
  const msg = document.createElement('pre');
  Object.assign(msg.style, {
    color: '#ff6060', background: '#0a0a14', padding: '24px',
    position: 'fixed', top: '0', left: '0', width: '100%', height: '100%',
    margin: '0', fontSize: '13px', overflow: 'auto', zIndex: '9999',
  });
  msg.textContent = `Error initializing game:\n\n${err.stack || err.message}`;
  document.body.appendChild(msg);
  throw err;
}

engine.runRenderLoop(() => game.scene.render());
window.addEventListener('resize', () => engine.resize());
