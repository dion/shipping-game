import {
  Scene, Vector3, Color3, Color4,
  ArcRotateCamera,
  HemisphericLight, DirectionalLight, PointLight,
  MeshBuilder, Mesh,
  StandardMaterial, DynamicTexture,
  TransformNode, ShadowGenerator,
} from '@babylonjs/core';
import {
  AdvancedDynamicTexture, Rectangle, TextBlock, Control,
} from '@babylonjs/gui';
import { ORDERS } from '../data/orders.js';

// ─── World constants ─────────────────────────────────────────────────────────
const BELT_LEN    = 26;
const BELT_DEPTH  = 2.4;
const BELT_H      = 0.38;
const BELT_CZ     = BELT_DEPTH / 2;      // belt center Z
const BOX_SIZE    = 1.4;
const BOX_START_X = -5.5;
const BOX_END_X   = 8.0;
const BOX_TRAVEL  = BOX_END_X - BOX_START_X;
const BOX_Y       = BELT_H + BOX_SIZE / 2;  // box rests on belt surface

const INITIAL_LIVES  = 3;
const LABEL_FIELDS   = ['city', 'state'];
const PHASE = { ITEMS: 'items', LABEL: 'label', COMPLETE: 'complete' };

function getTimeLimit(order) {
  return (order.items.length + LABEL_FIELDS.length) * 3 + 4;
}

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

// Create a StandardMaterial quickly
function mkMat(name, color, scene, opts = {}) {
  const m = new StandardMaterial(name, scene);
  if (color) m.diffuseColor = color;
  if (opts.emissive) m.emissiveColor = opts.emissive;
  if (opts.specular === false) m.specularColor = Color3.Black();
  if (opts.alpha != null) m.alpha = opts.alpha;
  if (opts.backFaceCulling != null) m.backFaceCulling = opts.backFaceCulling;
  return m;
}

// ─── Colour palette ───────────────────────────────────────────────────────────
const C = {
  beltBody:    new Color3(0.23, 0.18, 0.13),
  beltEdge:    new Color3(0.35, 0.25, 0.15),
  beltRail:    new Color3(0.48, 0.33, 0.19),
  boxFront:    new Color3(0.78, 0.58, 0.23),
  boxSide:     new Color3(0.54, 0.39, 0.12),
  boxTop:      new Color3(0.88, 0.67, 0.31),
  tape:        new Color3(1.00, 0.88, 0.63),
  roller:      new Color3(0.33, 0.33, 0.40),
  floor:       new Color3(0.07, 0.07, 0.10),
  wall:        new Color3(0.10, 0.10, 0.18),
  shelfWood:   new Color3(0.16, 0.12, 0.06),
  shelfEdge:   new Color3(0.28, 0.21, 0.12),
  legDark:     new Color3(0.10, 0.10, 0.15),
  vest:        new Color3(0.91, 0.63, 0.12),
  pants:       new Color3(0.20, 0.27, 0.40),
  skin:        new Color3(0.94, 0.75, 0.56),
  helmet:      new Color3(1.00, 0.40, 0.00),
  boots:       new Color3(0.13, 0.13, 0.13),
  lightWarm:   new Color3(1.00, 0.96, 0.88),
};

// ─── Box colours for shelf items ──────────────────────────────────────────────
const SHELF_COLS = [
  new Color3(0.78, 0.25, 0.25), new Color3(0.25, 0.25, 0.78),
  new Color3(0.25, 0.67, 0.25), new Color3(0.78, 0.65, 0.25),
  new Color3(0.65, 0.25, 0.78), new Color3(0.25, 0.65, 0.78),
];

// ─────────────────────────────────────────────────────────────────────────────
export class GameScene {
  constructor(engine) {
    this.engine = engine;
    this.scene  = new Scene(engine);
    this.scene.clearColor = new Color4(0.04, 0.04, 0.10, 1);

    this._initState();
    this._buildScene();
    this._buildUI();
    this._setupInput();
    this._loadOrder();

    this.scene.onBeforeRenderObservable.add(() => {
      this._update(engine.getDeltaTime());
    });
  }

  // ─── State ─────────────────────────────────────────────────────────────────

  _initState() {
    this.orderIndex      = 0;
    this.score           = 0;
    this.lives           = INITIAL_LIVES;
    this.typedText       = '';
    this.phase           = PHASE.ITEMS;
    this.labelFieldIndex = 0;
    this.packedItems     = [];
    this._boxSpeed       = 0;
    this._orderActive    = false;
    this._timerExpired   = false;
    this._paused         = false;
    this.currentOrder    = null;
    this.currentTarget   = '';
    this.remainingItems  = [];
    this._beltScroll     = 0;
    this._labelText      = '';
    this._armAnim        = null;   // { phase, t }
    this._thrownItem     = null;   // { mesh, sx,sy,sz, ex,ey,ez, t, dur }
    this._boxExitAnim    = null;   // { speed }
    this._feedbackTimer  = 0;
    this._cursorBlink    = 0;
    this._cursorVisible  = true;
  }

  // ─── Scene building ────────────────────────────────────────────────────────

  _buildScene() {
    this._setupCamera();
    this._setupLights();
    this._buildEnvironment();
    this._buildBelt();
    this._buildBox();
    this._buildWorker();
  }

  _setupCamera() {
    const cam = new ArcRotateCamera('cam',
      -Math.PI / 2,   // alpha: look from front (neg-Z)
       Math.PI / 3.6, // beta:  50° from top
       16,            // radius
      new Vector3(0, 0.6, BELT_CZ), this.scene
    );
    cam.fov = 1.05;
    cam.detachControl();
    this._camera = cam;
  }

  _setupLights() {
    // Ambient fill
    const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), this.scene);
    hemi.intensity = 0.55;
    hemi.diffuse   = new Color3(0.7, 0.75, 0.9);
    hemi.groundColor = new Color3(0.05, 0.05, 0.08);

    // Key directional (gives shading to boxes/worker)
    const dir = new DirectionalLight('dir', new Vector3(0.6, -1.2, 0.8), this.scene);
    dir.intensity = 1.1;
    dir.diffuse   = C.lightWarm;
    this._dirLight = dir;

    // Ceiling point lights above belt
    [-5, 0, 5].forEach(lx => {
      const pl = new PointLight('pl' + lx, new Vector3(lx, 5.2, BELT_CZ), this.scene);
      pl.intensity = 0.45;
      pl.range     = 10;
      pl.diffuse   = C.lightWarm;
    });
  }

  _buildEnvironment() {
    const scene = this.scene;

    // ── Floor ──────────────────────────────────────────────────────────────
    const floor = MeshBuilder.CreateGround('floor', { width: 40, height: 20 }, scene);
    floor.position.z = 4;
    floor.material = mkMat('floorMat', C.floor, scene, { specular: false });

    // Floor tile lines (DynamicTexture grid)
    const floorTex = new DynamicTexture('floorTex', { width: 512, height: 512 }, scene);
    const fc = floorTex.getContext();
    fc.fillStyle = '#111118';
    fc.fillRect(0, 0, 512, 512);
    fc.strokeStyle = '#181820';
    fc.lineWidth = 2;
    for (let i = 0; i <= 8; i++) {
      fc.beginPath(); fc.moveTo(i * 64, 0); fc.lineTo(i * 64, 512); fc.stroke();
      fc.beginPath(); fc.moveTo(0, i * 64); fc.lineTo(512, i * 64); fc.stroke();
    }
    floorTex.update();
    const floorMat2 = new StandardMaterial('floorMat2', scene);
    floorMat2.diffuseTexture = floorTex;
    floorMat2.diffuseTexture.uScale = 5;
    floorMat2.diffuseTexture.vScale = 2.5;
    floorMat2.specularColor = Color3.Black();
    floor.material = floorMat2;

    // ── Back wall ──────────────────────────────────────────────────────────
    const wallBack = MeshBuilder.CreateBox('wallBack', { width: 40, height: 8, depth: 0.2 }, scene);
    wallBack.position.set(0, 4, 5.5);
    wallBack.material = mkMat('wallMat', C.wall, scene, { specular: false });

    // ── Left & right walls ────────────────────────────────────────────────
    [-14, 14].forEach((wx, i) => {
      const w = MeshBuilder.CreateBox('wall' + i, { width: 0.2, height: 8, depth: 20 }, scene);
      w.position.set(wx, 4, 0);
      w.material = mkMat('sideMat', C.wall, scene, { specular: false });
    });

    // ── Ceiling ────────────────────────────────────────────────────────────
    const ceil = MeshBuilder.CreateBox('ceil', { width: 40, height: 0.2, depth: 20 }, scene);
    ceil.position.set(0, 5.8, 0);
    ceil.material = mkMat('ceilMat', new Color3(0.08, 0.08, 0.12), scene);

    // ── Ceiling light fixtures ─────────────────────────────────────────────
    [-5, 0, 5].forEach(lx => {
      const fix = MeshBuilder.CreateBox('fix' + lx, { width: 1.2, height: 0.1, depth: 0.5 }, scene);
      fix.position.set(lx, 5.75, BELT_CZ);
      fix.material = mkMat('fixMat', C.lightWarm, scene, {
        emissive: new Color3(0.95, 0.9, 0.75),
      });
      const glow = MeshBuilder.CreateBox('glow' + lx, { width: 1.0, height: 0.05, depth: 0.35 }, scene);
      glow.position.set(lx, 5.68, BELT_CZ);
      glow.material = mkMat('glowMat', null, scene, {
        emissive: new Color3(1, 0.98, 0.9),
      });
    });

    // ── Shelves (left & right sides) ──────────────────────────────────────
    this._buildShelf(-9.5, scene);
    this._buildShelf( 9.5, scene);
  }

  _buildShelf(cx, scene) {
    const shelfMat = mkMat('sm' + cx, C.shelfWood, scene, { specular: false });
    const edgeMat  = mkMat('em' + cx, C.shelfEdge, scene, { specular: false });
    const side     = cx < 0 ? 1 : -1;
    const depth    = 2.5;
    const width    = 2.4;
    const shelfZ   = BELT_CZ;

    // Back panel
    const back = MeshBuilder.CreateBox('back' + cx, { width: 0.1, height: 3.8, depth }, scene);
    back.position.set(cx, 1.9, shelfZ);
    back.material = edgeMat;

    // Side uprights
    [cx - side * width / 2, cx + side * width / 2].forEach(ux => {
      const up = MeshBuilder.CreateBox('up' + ux, { width: 0.1, height: 3.8, depth: 0.12 }, scene);
      up.position.set(ux, 1.9, shelfZ);
      up.material = edgeMat;
    });

    // Shelves at 3 heights + product boxes
    [0.8, 1.9, 3.0].forEach((sy, si) => {
      const shelf = MeshBuilder.CreateBox('shelf' + cx + si, { width, height: 0.1, depth }, scene);
      shelf.position.set(cx - side * 0.1, sy, shelfZ);
      shelf.material = shelfMat;

      // Product boxes on shelf
      for (let bi = 0; bi < 3; bi++) {
        const bw = 0.45 + Math.random() * 0.2;
        const bh = 0.4 + Math.random() * 0.3;
        const item = MeshBuilder.CreateBox('prod' + cx + si + bi, { width: bw, height: bh, depth: bw * 0.9 }, scene);
        const bx = cx - side * (width / 2 - 0.3 - bi * 0.7);
        item.position.set(bx, sy + 0.05 + bh / 2, shelfZ);
        const col = SHELF_COLS[(si * 3 + bi) % SHELF_COLS.length];
        item.material = mkMat('prod' + cx + si + bi, col, scene);
      }
    });
  }

  // ─── Belt ──────────────────────────────────────────────────────────────────

  _buildBelt() {
    const scene = this.scene;

    // Main belt body
    const belt = MeshBuilder.CreateBox('belt', {
      width: BELT_LEN, height: BELT_H, depth: BELT_DEPTH,
    }, scene);
    belt.position.set(0, BELT_H / 2, BELT_CZ);

    // Animated striped texture
    const beltTex = new DynamicTexture('beltTex', { width: 256, height: 64 }, scene);
    const bc = beltTex.getContext();
    bc.fillStyle = '#3a2e22';
    bc.fillRect(0, 0, 256, 64);
    bc.fillStyle = '#251e14';
    for (let x = 0; x < 256; x += 40) bc.fillRect(x, 0, 20, 64);
    beltTex.update();
    beltTex.uScale = 8;

    const beltMat = new StandardMaterial('beltMat', scene);
    beltMat.diffuseTexture = beltTex;
    beltMat.specularColor  = Color3.Black();
    belt.material = beltMat;

    this._beltTex = beltTex;

    // Top edge rails
    [-(BELT_DEPTH / 2 + 0.06), BELT_DEPTH / 2 + 0.06].forEach(rz => {
      const rail = MeshBuilder.CreateBox('rail', { width: BELT_LEN, height: 0.09, depth: 0.14 }, scene);
      rail.position.set(0, BELT_H + 0.045, BELT_CZ + rz);
      rail.material = mkMat('railMat', C.beltRail, scene);
    });

    // Front face strip (visible dark front face)
    const front = MeshBuilder.CreateBox('beltFront', { width: BELT_LEN, height: BELT_H, depth: 0.12 }, scene);
    front.position.set(0, BELT_H / 2, -0.06);
    front.material = mkMat('frontMat', C.beltEdge, scene);

    // End rollers
    [-BELT_LEN / 2, BELT_LEN / 2].forEach(rx => {
      const roller = MeshBuilder.CreateCylinder('roller' + rx, {
        diameter: BELT_DEPTH * 0.85, height: BELT_DEPTH + 0.3, tessellation: 14,
      }, scene);
      roller.rotation.z = Math.PI / 2;
      roller.position.set(rx, BELT_H / 2, BELT_CZ);
      roller.material = mkMat('rollerMat', C.roller, scene);

      const hub = MeshBuilder.CreateCylinder('hub' + rx, {
        diameter: BELT_DEPTH * 0.35, height: BELT_DEPTH + 0.35, tessellation: 10,
      }, scene);
      hub.rotation.z = Math.PI / 2;
      hub.position.set(rx, BELT_H / 2, BELT_CZ);
      hub.material = mkMat('hubMat', new Color3(0.55, 0.55, 0.65), scene);
    });

    // Support legs (two pairs)
    [-7, 7].forEach(lx => {
      const leg = MeshBuilder.CreateBox('leg' + lx, { width: 0.22, height: 1.4, depth: 0.22 }, scene);
      leg.position.set(lx, -0.7, BELT_CZ);
      leg.material = mkMat('legMat', C.legDark, scene);

      const foot = MeshBuilder.CreateBox('foot' + lx, { width: 0.6, height: 0.1, depth: 0.55 }, scene);
      foot.position.set(lx, -1.4, BELT_CZ);
      foot.material = mkMat('footMat', C.legDark, scene);
    });
  }

  // ─── Shipping box ──────────────────────────────────────────────────────────

  _buildBox() {
    const scene = this.scene;

    this._boxMesh = MeshBuilder.CreateBox('box', {
      width: BOX_SIZE, height: BOX_SIZE, depth: BOX_SIZE,
    }, scene);
    this._boxMesh.position.set(BOX_START_X, BOX_Y, BELT_CZ);
    this._boxMesh.material = mkMat('boxMat', C.boxFront, scene);

    // Darker sides via child planes (simulate multi-material)
    const sideL = MeshBuilder.CreatePlane('sideL', { width: BOX_SIZE, height: BOX_SIZE }, scene);
    sideL.parent   = this._boxMesh;
    sideL.position = new Vector3(BOX_SIZE / 2 + 0.001, 0, 0);
    sideL.rotation = new Vector3(0, Math.PI / 2, 0);
    sideL.material = mkMat('sideLMat', C.boxSide, scene, { backFaceCulling: false });

    const sideR = sideL.clone('sideR');
    sideR.parent   = this._boxMesh;
    sideR.position = new Vector3(-(BOX_SIZE / 2 + 0.001), 0, 0);
    sideR.rotation = new Vector3(0, -Math.PI / 2, 0);
    sideR.material = mkMat('sideRMat', C.boxSide, scene, { backFaceCulling: false });

    const topFace = MeshBuilder.CreatePlane('topFace', { width: BOX_SIZE, height: BOX_SIZE }, scene);
    topFace.parent   = this._boxMesh;
    topFace.position = new Vector3(0, BOX_SIZE / 2 + 0.001, 0);
    topFace.rotation = new Vector3(-Math.PI / 2, 0, 0);
    topFace.material = mkMat('topMat', C.boxTop, scene, { backFaceCulling: false });

    // Open flaps
    const flapMat = mkMat('flapMat', C.boxTop, scene, { backFaceCulling: false });
    const flapGeo = { width: BOX_SIZE * 0.47, height: 0.05, depth: BOX_SIZE - 0.04 };
    [-1, 1].forEach(side => {
      const flap = MeshBuilder.CreateBox('flap' + side, flapGeo, scene);
      flap.parent   = this._boxMesh;
      flap.position = new Vector3(side * BOX_SIZE * 0.25, BOX_SIZE / 2 + 0.025, 0);
      flap.rotation = new Vector3(0, 0, side * 0.45);
      flap.material = flapMat;
    });

    // Tape strip
    const tapeMesh = MeshBuilder.CreateBox('tape', {
      width: BOX_SIZE + 0.01, height: BOX_SIZE + 0.01, depth: 0.13,
    }, scene);
    tapeMesh.parent   = this._boxMesh;
    tapeMesh.position = new Vector3(0, 0, 0);
    tapeMesh.material = mkMat('tapeMat', C.tape, scene, { alpha: 0.55 });

    // Shipping label — DynamicTexture on a plane stuck to front face
    const labelPlane = MeshBuilder.CreatePlane('label', { width: 0.85, height: 0.58 }, scene);
    labelPlane.parent   = this._boxMesh;
    labelPlane.position = new Vector3(-0.18, -0.08, -(BOX_SIZE / 2 + 0.006));
    // CreatePlane faces +Z by default; box front face is at -Z, so rotate 180° to face camera
    labelPlane.rotation = new Vector3(0, Math.PI, 0);

    this._labelTex = new DynamicTexture('labelTex', { width: 256, height: 175 }, scene);
    const labelMat = new StandardMaterial('labelMat', scene);
    labelMat.diffuseTexture = this._labelTex;
    labelMat.emissiveColor  = new Color3(0.95, 0.9, 0.85);
    labelMat.disableLighting = true;
    labelMat.backFaceCulling = false;
    labelPlane.material = labelMat;

    this._updateLabelTex('');
  }

  _updateLabelTex(text) {
    const ctx = this._labelTex.getContext();
    ctx.clearRect(0, 0, 256, 175);
    ctx.fillStyle = '#f5f0e0';
    ctx.fillRect(0, 0, 256, 175);
    ctx.strokeStyle = '#aaa090';
    ctx.lineWidth = 2;
    ctx.strokeRect(3, 3, 250, 169);
    if (text) {
      ctx.fillStyle = '#222222';
      ctx.font = 'bold 24px monospace';
      text.split('\n').forEach((line, i) => ctx.fillText(line, 14, 44 + i * 32, 228));
    }
    this._labelTex.update();
  }

  // ─── Worker ────────────────────────────────────────────────────────────────

  _buildWorker() {
    const scene = this.scene;

    this._workerRoot = new TransformNode('workerRoot', scene);
    this._workerRoot.position.set(BOX_START_X - 1.2, 0, -0.35);

    const add = (name, dims, pos, col, parent) => {
      const m = MeshBuilder.CreateBox(name, dims, scene);
      m.parent   = parent || this._workerRoot;
      m.position = new Vector3(...pos);
      m.material = mkMat(name + 'M', col, scene);
      return m;
    };

    // Boots / legs / body / head / helmet
    add('bootL', { width: 0.28, height: 0.22, depth: 0.35 }, [-0.18, 0.11, 0], C.boots);
    add('bootR', { width: 0.28, height: 0.22, depth: 0.35 }, [ 0.18, 0.11, 0], C.boots);
    add('legL',  { width: 0.26, height: 0.54, depth: 0.26 }, [-0.17, 0.52, 0], C.pants);
    add('legR',  { width: 0.26, height: 0.54, depth: 0.26 }, [ 0.17, 0.52, 0], C.pants);
    add('body',  { width: 0.64, height: 0.62, depth: 0.34 }, [0, 1.06, 0], C.vest);

    // Safety stripe on vest (emissive yellow-green)
    add('stripe', { width: 0.66, height: 0.08, depth: 0.36 }, [0, 1.00, 0], null)
      .material = mkMat('stripeM', new Color3(0.9, 0.8, 0.1), scene, {
        emissive: new Color3(0.3, 0.25, 0.0),
      });

    add('neck',  { width: 0.20, height: 0.18, depth: 0.20 }, [0, 1.46, 0], C.skin);
    add('head',  { width: 0.42, height: 0.44, depth: 0.38 }, [0, 1.82, 0], C.skin);

    // Helmet
    add('helmBase', { width: 0.50, height: 0.18, depth: 0.46 }, [0, 2.06, 0], C.helmet);
    add('helmBrim', { width: 0.62, height: 0.06, depth: 0.52 }, [0, 1.98, 0], C.helmet);

    // Eyes
    [[-0.11, 1.85, -0.2], [0.11, 1.85, -0.2]].forEach((p, i) => {
      const eye = MeshBuilder.CreateBox('eye' + i, { width: 0.07, height: 0.07, depth: 0.05 }, scene);
      eye.parent   = this._workerRoot;
      eye.position = new Vector3(...p);
      eye.material = mkMat('eyeM', new Color3(0.1, 0.1, 0.1), scene);
    });

    // Left arm (static)
    add('armL', { width: 0.22, height: 0.54, depth: 0.22 }, [-0.46, 1.02, 0], C.vest);

    // Right arm (animated — separate node for pivot)
    this._armPivot = new TransformNode('armPivot', scene);
    this._armPivot.parent   = this._workerRoot;
    this._armPivot.position = new Vector3(0.46, 1.34, 0); // shoulder

    this._workerArm = MeshBuilder.CreateBox('armR', {
      width: 0.22, height: 0.54, depth: 0.22,
    }, scene);
    this._workerArm.parent   = this._armPivot;
    this._workerArm.position = new Vector3(0, -0.27, 0); // hang from pivot
    this._workerArm.material = mkMat('armRM', C.vest, scene);

    // Glove
    const glove = MeshBuilder.CreateBox('glove', { width: 0.18, height: 0.18, depth: 0.18 }, scene);
    glove.parent   = this._workerArm;
    glove.position = new Vector3(0, -0.32, 0);
    glove.material = mkMat('gloveM', new Color3(0.2, 0.27, 0.13), scene);
  }

  // ─── GUI / HUD ─────────────────────────────────────────────────────────────

  _buildUI() {
    this._gui = AdvancedDynamicTexture.CreateFullscreenUI('HUD', true, this.scene);

    this._buildTopPanel();
    this._buildTimerBar();
    this._buildBottomPanel();
    this._buildPauseButton();
  }

  _buildTopPanel() {
    const gui = this._gui;

    // Background panel
    const panel = new Rectangle('topPanel');
    panel.width          = '100%';
    panel.height         = '130px';
    panel.background     = 'rgba(8,8,20,0.93)';
    panel.thickness      = 0;
    panel.cornerRadius   = 0;
    panel.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(panel);

    // Accent bar
    const accent = new Rectangle('accent');
    accent.width  = '100%';
    accent.height = '3px';
    accent.background   = '#6c63ff';
    accent.thickness    = 0;
    accent.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    accent.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(accent);

    // Order text
    this._orderText = this._makeText('orderText', '', '17px', '#e8e8ff', 'bold');
    this._orderText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    this._orderText.left  = '16px';
    this._orderText.top   = '14px';
    this._orderText.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    this._orderText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(this._orderText);

    // Score text
    this._scoreText = this._makeText('scoreText', 'Score: 0', '15px', '#ffdd57', 'bold');
    this._scoreText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    this._scoreText.left  = '-14px';
    this._scoreText.top   = '14px';
    this._scoreText.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    this._scoreText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    gui.addControl(this._scoreText);

    // Item list text
    this._itemListText = this._makeText('itemList', '', '15px', '#aaaacc');
    this._itemListText.top  = '52px';
    this._itemListText.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    this._itemListText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    gui.addControl(this._itemListText);

    // Instructions subtitle
    this._itemsTitle = this._makeText('subtitle', 'TYPE EACH ITEM TO PACK IT', '13px', '#9090b8');
    this._itemsTitle.top  = '88px';
    this._itemsTitle.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    this._itemsTitle.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    gui.addControl(this._itemsTitle);

    // Lives
    this._livesText = this._makeText('lives', '', '22px', '#ff3355');
    this._livesText.top   = '52px';
    this._livesText.left  = '-14px';
    this._livesText.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    this._livesText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    gui.addControl(this._livesText);

    this._updateLives();
  }

  _buildTimerBar() {
    const gui = this._gui;

    const timerBg = new Rectangle('timerBg');
    timerBg.width      = '100%';
    timerBg.height     = '8px';
    timerBg.top        = '130px';
    timerBg.background = '#111122';
    timerBg.thickness  = 0;
    timerBg.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    timerBg.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(timerBg);

    this._timerFill = new Rectangle('timerFill');
    this._timerFill.width      = '100%';
    this._timerFill.height     = '8px';
    this._timerFill.top        = '130px';
    this._timerFill.background = '#00cc44';
    this._timerFill.thickness  = 0;
    this._timerFill.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    this._timerFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(this._timerFill);

    // Progress bar
    const progBg = new Rectangle('progBg');
    progBg.width      = '100%';
    progBg.height     = '5px';
    progBg.top        = '138px';
    progBg.background = '#1a1a28';
    progBg.thickness  = 0;
    progBg.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    progBg.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(progBg);

    this._progressFill = new Rectangle('progFill');
    this._progressFill.width      = '0%';
    this._progressFill.height     = '5px';
    this._progressFill.top        = '138px';
    this._progressFill.background = '#6c63ff';
    this._progressFill.thickness  = 0;
    this._progressFill.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    this._progressFill.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(this._progressFill);
  }

  _buildBottomPanel() {
    const gui = this._gui;

    // Panel background
    const panel = new Rectangle('botPanel');
    panel.width          = '100%';
    panel.height         = '200px';
    panel.background     = 'rgba(8,8,20,0.96)';
    panel.thickness      = 1;
    panel.color          = '#3a3a60';
    panel.cornerRadius   = 22;
    panel.verticalAlignment   = Control.VERTICAL_ALIGNMENT_BOTTOM;
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(panel);

    // Word to type (inside a highlight box)
    this._wordBubble = new Rectangle('bubble');
    this._wordBubble.width          = '296px';
    this._wordBubble.height         = '68px';
    this._wordBubble.top            = '-148px';
    this._wordBubble.background     = 'rgba(108,99,255,0.14)';
    this._wordBubble.thickness      = 2;
    this._wordBubble.color          = '#6c63ff';
    this._wordBubble.cornerRadius   = 14;
    this._wordBubble.verticalAlignment   = Control.VERTICAL_ALIGNMENT_BOTTOM;
    this._wordBubble.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    gui.addControl(this._wordBubble);

    this._wordText = this._makeText('word', '', '34px', '#ffffff', 'bold');
    this._wordText.top  = '-148px';
    this._wordText.verticalAlignment   = Control.VERTICAL_ALIGNMENT_BOTTOM;
    this._wordText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    gui.addControl(this._wordText);

    // Typed display
    this._typedDisplay = this._makeText('typed', '', '26px', '#ffdd57');
    this._typedDisplay.top  = '-94px';
    this._typedDisplay.verticalAlignment   = Control.VERTICAL_ALIGNMENT_BOTTOM;
    this._typedDisplay.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    gui.addControl(this._typedDisplay);

    // Cursor
    this._cursorText = this._makeText('cursor', '|', '26px', '#ffdd57');
    this._cursorText.top   = '-94px';
    this._cursorText.left  = '0px';
    this._cursorText.verticalAlignment   = Control.VERTICAL_ALIGNMENT_BOTTOM;
    this._cursorText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    gui.addControl(this._cursorText);

    // Hint
    const hint = this._makeText('hint', 'type word  ·  press Enter', '13px', '#3a3a52');
    hint.top  = '-58px';
    hint.verticalAlignment   = Control.VERTICAL_ALIGNMENT_BOTTOM;
    hint.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    gui.addControl(hint);

    // Feedback text (above panel)
    this._feedbackText = this._makeText('feedback', '', '20px', '#00ff88', 'bold');
    this._feedbackText.top  = '-210px';
    this._feedbackText.alpha = 0;
    this._feedbackText.verticalAlignment   = Control.VERTICAL_ALIGNMENT_BOTTOM;
    this._feedbackText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    gui.addControl(this._feedbackText);
  }

  _buildPauseButton() {
    const gui = this._gui;

    const btnBg = new Rectangle('pauseBg');
    btnBg.width        = '40px';
    btnBg.height       = '40px';
    btnBg.left         = '10px';
    btnBg.top          = '46px';
    btnBg.background   = 'rgba(8,8,20,0.9)';
    btnBg.thickness    = 1;
    btnBg.color        = '#3a3a60';
    btnBg.cornerRadius = 8;
    btnBg.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    btnBg.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    btnBg.isPointerBlocker = true;
    gui.addControl(btnBg);

    this._pauseIcon = this._makeText('pauseIcon', '⏸', '18px', '#aaaacc');
    this._pauseIcon.left  = '10px';
    this._pauseIcon.top   = '46px';
    this._pauseIcon.verticalAlignment   = Control.VERTICAL_ALIGNMENT_TOP;
    this._pauseIcon.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
    gui.addControl(this._pauseIcon);

    btnBg.onPointerClickObservable.add(() => this._togglePause());

    // Pause overlay
    this._pauseOverlay = new Rectangle('pauseOverlay');
    this._pauseOverlay.width      = '100%';
    this._pauseOverlay.height     = '100%';
    this._pauseOverlay.background = 'rgba(0,0,0,0.72)';
    this._pauseOverlay.thickness  = 0;
    this._pauseOverlay.isVisible  = false;
    this._pauseOverlay.isPointerBlocker = true;
    gui.addControl(this._pauseOverlay);

    const pausedLabel = this._makeText('pausedLabel', 'PAUSED', '36px', '#ffffff', 'bold');
    pausedLabel.top  = '-40px';
    pausedLabel.verticalAlignment   = Control.VERTICAL_ALIGNMENT_CENTER;
    pausedLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this._pauseOverlay.addControl(pausedLabel);

    const resumeBtn = new Rectangle('resumeBtn');
    resumeBtn.width        = '200px';
    resumeBtn.height       = '50px';
    resumeBtn.top          = '40px';
    resumeBtn.background   = 'rgba(108,99,255,0.3)';
    resumeBtn.thickness    = 2;
    resumeBtn.color        = '#6c63ff';
    resumeBtn.cornerRadius = 12;
    resumeBtn.verticalAlignment   = Control.VERTICAL_ALIGNMENT_CENTER;
    resumeBtn.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    resumeBtn.isPointerBlocker = true;
    resumeBtn.onPointerClickObservable.add(() => this._togglePause());
    this._pauseOverlay.addControl(resumeBtn);

    const resumeLabel = this._makeText('resumeLabel', '▶  RESUME', '22px', '#6c63ff', 'bold');
    resumeLabel.top  = '40px';
    resumeLabel.verticalAlignment   = Control.VERTICAL_ALIGNMENT_CENTER;
    resumeLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this._pauseOverlay.addControl(resumeLabel);
  }

  _makeText(name, text, size, color, style = 'normal') {
    const t = new TextBlock(name, text);
    t.fontSize  = size;
    t.color     = color;
    t.fontStyle = style;
    t.fontFamily = 'monospace';
    return t;
  }

  _togglePause() {
    this._paused = !this._paused;
    this._pauseOverlay.isVisible = this._paused;
    this._pauseIcon.text = this._paused ? '▶' : '⏸';
  }

  _updateLives() {
    const full  = '❤ '.repeat(this.lives).trim();
    const empty = ' ♡'.repeat(INITIAL_LIVES - this.lives).trim();
    this._livesText.text = full + (empty ? ' ' + empty : '');
  }

  // ─── Game loop ─────────────────────────────────────────────────────────────

  _update(deltaMs) {
    if (this._paused) return;

    // Belt scroll animation
    this._beltScroll += deltaMs * 0.00025;
    this._beltTex.uOffset = this._beltScroll;

    // Arm animation
    this._updateArmAnim(deltaMs);

    // Thrown item parabola
    this._updateThrownItem(deltaMs);

    // Box exit animation (complete order)
    if (this._boxExitAnim) {
      this._boxMesh.position.x += this._boxExitAnim.speed * (deltaMs / 1000);
      if (this._boxMesh.position.x > BOX_END_X + 3) {
        this._boxExitAnim = null;
        this.time.delayedCall?.(600, () => { this.orderIndex++; this._loadOrder(); });
      }
    }

    // Cursor blink
    this._cursorBlink += deltaMs;
    if (this._cursorBlink > 520) {
      this._cursorBlink = 0;
      this._cursorVisible = !this._cursorVisible;
      this._cursorText.isVisible = this._cursorVisible;
    }

    // Feedback fade
    if (this._feedbackTimer > 0) {
      this._feedbackTimer -= deltaMs;
      this._feedbackText.alpha = Math.max(0, this._feedbackTimer / 1500);
    }

    if (!this._orderActive) return;

    // Move box
    this._boxMesh.position.x += this._boxSpeed * (deltaMs / 1000);
    this._workerRoot.position.x = this._boxMesh.position.x - 1.2;

    // Timer bar: color + width
    const traveled = this._boxMesh.position.x - BOX_START_X;
    const progress = clamp(traveled / BOX_TRAVEL, 0, 1);
    const left = 1 - progress;
    const r  = left > 0.5 ? Math.floor((1 - left) * 2 * 255) : 255;
    const gv = left < 0.5 ? Math.floor(left * 2 * 255) : 255;
    const hex = '#' + r.toString(16).padStart(2,'0') + gv.toString(16).padStart(2,'0') + '00';
    this._timerFill.background = hex;
    this._timerFill.width = (left * 100).toFixed(1) + '%';

    // Check exit
    if (this._boxMesh.position.x > BOX_END_X && !this._timerExpired) {
      this._timerExpired = true;
      this._onTimerExpired();
    }
  }

  _updateArmAnim(deltaMs) {
    if (!this._armAnim) return;
    const a = this._armAnim;
    a.t += deltaMs;

    if (a.phase === 0) {
      // Wind up (100ms): pivot rotates forward (positive X)
      this._armPivot.rotation.x = lerp(0, 0.5, clamp(a.t / 100, 0, 1));
      if (a.t >= 100) { a.phase = 1; a.t = 0; }
    } else if (a.phase === 1) {
      // Throw (120ms): pivot swings back-up (negative X)
      this._armPivot.rotation.x = lerp(0.5, -1.1, clamp(a.t / 120, 0, 1));
      if (a.t >= 120) { a.phase = 2; a.t = 0; }
    } else {
      // Settle (250ms): return to 0
      this._armPivot.rotation.x = lerp(-1.1, 0, clamp(a.t / 250, 0, 1));
      if (a.t >= 250) { this._armAnim = null; this._armPivot.rotation.x = 0; }
    }
  }

  _updateThrownItem(deltaMs) {
    if (!this._thrownItem) return;
    const ti = this._thrownItem;
    ti.t += deltaMs;
    const frac = clamp(ti.t / ti.dur, 0, 1);

    ti.mesh.position.x = lerp(ti.sx, ti.ex, frac);
    ti.mesh.position.z = lerp(ti.sz, ti.ez, frac);
    ti.mesh.position.y = lerp(ti.sy, ti.ey, frac) + 1.8 * 4 * frac * (1 - frac);
    ti.mesh.rotation.y += 0.12;
    ti.mesh.rotation.x += 0.08;

    if (frac >= 1) {
      ti.mesh.dispose();
      this._thrownItem = null;
    }
  }

  // ─── Order logic ───────────────────────────────────────────────────────────

  _loadOrder() {
    if (this.orderIndex >= ORDERS.length) { this._showVictory(); return; }

    this.currentOrder    = ORDERS[this.orderIndex];
    this.remainingItems  = [...this.currentOrder.items];
    this.packedItems     = [];
    this.phase           = PHASE.ITEMS;
    this.labelFieldIndex = 0;
    this.typedText       = '';
    this._timerExpired   = false;
    this._labelText      = '';
    this._updateLabelTex('');
    this._boxMesh.position.x = BOX_START_X;
    this._workerRoot.position.x = BOX_START_X - 1.2;
    this._timerFill.width = '100%';

    const timeLimit    = getTimeLimit(this.currentOrder);
    this._boxSpeed     = BOX_TRAVEL / timeLimit;
    this._orderActive  = true;

    this._orderText.text = `Order #${this.orderIndex + 1}  ·  ${this.currentOrder.customer}`;
    this._itemsTitle.text = 'TYPE EACH ITEM TO PACK IT';
    this._updateItemList();
    this._updateProgress();
    this._nextTarget();
  }

  _nextTarget() {
    this.typedText = '';
    this._typedDisplay.text = '';

    if (this.phase === PHASE.ITEMS) {
      if (this.remainingItems.length === 0) {
        this.phase = PHASE.LABEL;
        this.labelFieldIndex = 0;
        this._itemsTitle.text = 'BOX SEALED — TYPE SHIPPING LABEL';
        this._nextTarget();
        return;
      }
      this.currentTarget = this.remainingItems[0];
      this._wordText.text = this.currentTarget;
      this._wordBubble.color = '#6c63ff';
    } else if (this.phase === PHASE.LABEL) {
      const field = LABEL_FIELDS[this.labelFieldIndex];
      if (!field) { this._completeOrder(); return; }
      this.currentTarget  = this.currentOrder[field];
      this._wordText.text = this.currentTarget;
      this._wordBubble.color = '#2e7d32';
    }
  }

  _updateItemList() {
    this._itemListText.text = this.remainingItems.length > 0
      ? this.remainingItems.join('  ·  ')
      : `All ${this.currentOrder.items.length} items packed!`;
  }

  _updateProgress() {
    if (!this.currentOrder) return;
    const pct = this.packedItems.length / this.currentOrder.items.length;
    this._progressFill.width = (pct * 100).toFixed(1) + '%';
  }

  _onCorrectWord() {
    if (this.phase === PHASE.ITEMS) {
      const item = this.remainingItems.shift();
      this.packedItems.push(item);
      this._animateItemPack();
      this._flash(`+10  "${item}" packed!`, '#00ff88');
      this.score += 10;
      this._updateItemList();
      this._updateProgress();

    } else if (this.phase === PHASE.LABEL) {
      const field = LABEL_FIELDS[this.labelFieldIndex];
      this._flash(`+20  ${field.toUpperCase()} confirmed!`, '#ffdd57');
      this.score += 20;
      this._labelText = this._labelText
        ? this._labelText + '\n' + this.currentOrder[field]
        : this.currentOrder[field];
      this._updateLabelTex(this._labelText);
      this.labelFieldIndex++;
    }

    this._scoreText.text = `Score: ${this.score}`;
    this._nextTarget();
  }

  _completeOrder() {
    this.phase = PHASE.COMPLETE;
    this._orderActive = false;
    this._wordText.text = '';

    // Animate box accelerating off the right
    this._boxExitAnim = { speed: this._boxSpeed * 3.5 };

    // Delay then load next order
    setTimeout(() => {
      if (this._boxMesh.position.x < BOX_END_X + 3) return; // still animating
    }, 100);

    // We'll track it in _update and load next after it exits
    // Use a one-shot observable instead of setTimeout for accuracy:
    const observer = this.scene.onBeforeRenderObservable.add(() => {
      if (this._boxMesh.position.x > BOX_END_X + 3) {
        this.scene.onBeforeRenderObservable.remove(observer);
        this._boxExitAnim = null;
        setTimeout(() => { this.orderIndex++; this._loadOrder(); }, 600);
      }
    });
  }

  _onTimerExpired() {
    if (this.phase === PHASE.COMPLETE) return;
    this._orderActive = false;
    this.phase = PHASE.COMPLETE;
    this.lives--;
    this._updateLives();

    if (this.lives <= 0) {
      setTimeout(() => this._showGameOver(), 500);
      return;
    }

    this._wordText.text = '';
    this._flash(`BOX MISSED!  ${this.lives} ${this.lives === 1 ? 'life' : 'lives'} left`, '#ff4444');
    // Brief camera shake
    const origTarget = this._camera.target.clone();
    let shakeT = 0;
    const shakeObs = this.scene.onBeforeRenderObservable.add(() => {
      shakeT += this.engine.getDeltaTime();
      if (shakeT < 350) {
        this._camera.target.x = origTarget.x + (Math.random() - 0.5) * 0.12;
        this._camera.target.y = origTarget.y + (Math.random() - 0.5) * 0.06;
      } else {
        this._camera.target.copyFrom(origTarget);
        this.scene.onBeforeRenderObservable.remove(shakeObs);
      }
    });

    setTimeout(() => this._loadOrder(), 2000);
  }

  _animateItemPack() {
    // Arm throw
    this._armAnim = { phase: 0, t: 0 };

    // Thrown item (small box)
    const colors = [
      new Color3(1, 0.4, 0.27), new Color3(0.27, 0.67, 1),
      new Color3(0.27, 1, 0.53), new Color3(1, 0.8, 0.27),
      new Color3(0.8, 0.27, 1), new Color3(1, 0.27, 0.67),
    ];
    const col = colors[this.packedItems.length % colors.length];
    const itemMesh = MeshBuilder.CreateBox('thrown', { width: 0.25, height: 0.2, depth: 0.2 }, this.scene);
    itemMesh.material = mkMat('thrownMat', col, this.scene);

    const sx = this._workerRoot.position.x + 0.6;
    const sy = 1.3;
    const sz = this._workerRoot.position.z;
    const ex = this._boxMesh.position.x;
    const ey = BOX_Y + BOX_SIZE * 0.2;
    const ez = BELT_CZ;

    itemMesh.position.set(sx, sy, sz);
    this._thrownItem = { mesh: itemMesh, sx, sy, sz, ex, ey, ez, t: 0, dur: 400 };
  }

  // ─── End screens ───────────────────────────────────────────────────────────

  _showGameOver() {
    this._orderActive = false;
    this._clearPlayUI();
    this._showEndScreen('GAME OVER', '#ff4444');
    this._makeRestartButton('TRY AGAIN');
  }

  _showVictory() {
    this._orderActive = false;
    this._clearPlayUI();
    this._showEndScreen('SHIFT COMPLETE!', '#00ff88');
    this._makeRestartButton('PLAY AGAIN');
  }

  _clearPlayUI() {
    this._wordText.text      = '';
    this._typedDisplay.text  = '';
    this._itemListText.text  = '';
    this._itemsTitle.text    = '';
    this._orderText.text     = '';
    this._cursorText.isVisible = false;
  }

  _showEndScreen(title, color) {
    const overlay = new Rectangle('endOverlay');
    overlay.width      = '100%';
    overlay.height     = '100%';
    overlay.background = 'rgba(0,0,0,0.82)';
    overlay.thickness  = 0;
    this._gui.addControl(overlay);

    const titleText = this._makeText('endTitle', title, '44px', color, 'bold');
    titleText.top  = '-120px';
    titleText.verticalAlignment   = Control.VERTICAL_ALIGNMENT_CENTER;
    titleText.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    overlay.addControl(titleText);

    const scoreNum = this._makeText('endScore', `${this.score}`, '80px', '#ffdd57', 'bold');
    scoreNum.top  = '-20px';
    scoreNum.verticalAlignment   = Control.VERTICAL_ALIGNMENT_CENTER;
    scoreNum.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    overlay.addControl(scoreNum);

    const pts = this._makeText('pts', 'POINTS', '22px', '#888899');
    pts.top  = '60px';
    pts.verticalAlignment   = Control.VERTICAL_ALIGNMENT_CENTER;
    pts.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    overlay.addControl(pts);

    this._endOverlay = overlay;
  }

  _makeRestartButton(label) {
    const btn = new Rectangle('restartBtn');
    btn.width        = '220px';
    btn.height       = '54px';
    btn.top          = '130px';
    btn.background   = '#6c63ff';
    btn.thickness    = 0;
    btn.cornerRadius = 12;
    btn.verticalAlignment   = Control.VERTICAL_ALIGNMENT_CENTER;
    btn.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    btn.isPointerBlocker = true;
    this._endOverlay.addControl(btn);

    const btnLabel = this._makeText('restartLabel', label, '22px', '#ffffff', 'bold');
    btnLabel.verticalAlignment   = Control.VERTICAL_ALIGNMENT_CENTER;
    btnLabel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    btn.addControl(btnLabel);

    btn.onPointerClickObservable.add(() => {
      this._gui.dispose();
      this.scene.dispose();
      new GameScene(this.engine);
    });
  }

  // ─── FX ────────────────────────────────────────────────────────────────────

  _flash(msg, color = '#00ff88') {
    this._feedbackText.text    = msg;
    this._feedbackText.color   = color;
    this._feedbackText.alpha   = 1;
    this._feedbackTimer = 1500;
  }

  // ─── Input ─────────────────────────────────────────────────────────────────

  _setupInput() {
    this._keyHandler = (e) => {
      if (this._paused || this.phase === PHASE.COMPLETE) return;
      if (e.key === 'Backspace') {
        this.typedText = this.typedText.slice(0, -1);
      } else if (e.key === 'Enter') {
        this._checkWord();
      } else if (e.key.length === 1) {
        this.typedText += e.key;
      }
      this._updateTypedDisplay();
    };
    window.addEventListener('keydown', this._keyHandler);

    // Clean up on scene dispose
    this.scene.onDisposeObservable.add(() => {
      window.removeEventListener('keydown', this._keyHandler);
    });
  }

  _checkWord() {
    const typed  = this.typedText.trim().toLowerCase();
    const target = this.currentTarget.toLowerCase();
    if (typed === target) {
      this._onCorrectWord();
    } else {
      this._flash('Try again!', '#ff4444');
      this.typedText = '';
      this._typedDisplay.text = '';
    }
  }

  _updateTypedDisplay() {
    const typed  = this.typedText;
    const target = this.currentTarget;
    let display  = '';
    for (let i = 0; i < typed.length; i++) {
      display += typed[i].toLowerCase() === (target[i] || '').toLowerCase()
        ? typed[i] : `[${typed[i]}]`;
    }
    this._typedDisplay.text = display;
  }
}
