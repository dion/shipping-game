import { ORDERS } from '../data/orders.js';

const W = 480;
const H = 854;
const PHASE = { ITEMS: 'items', LABEL: 'label', COMPLETE: 'complete' };
const LABEL_FIELDS = ['city', 'state'];
const INITIAL_LIVES = 3;
const BOX_W = 114;
const BOX_H = 68;
const BOX_DEPTH = 14;

// Isometric box dimensions (screen-space)
const ISO_E = 54;    // half-width of box top diamond
const ISO_H = 27;    // half-height of box top diamond (2:1 ratio)
const ISO_D = 54;    // height of box front faces (perceived depth)

const C = {
  bgTop:        0x0f0f1a,
  bgBot:        0x1c1c30,
  wall:         0x1e1e32,
  shelf:        0x2a2010,
  shelfEdge:    0x4a3820,
  floorDark:    0x111120,
  floorLight:   0x17172a,
  beltBody:     0x3a2e22,
  beltStripe:   0x251e14,
  beltEdge:     0x5a4030,
  roller:       0x555566,
  boxFront:     0xc8943a,
  boxSide:      0x8b6420,
  boxTop:       0xe0aa50,
  boxStroke:    0x5a3c08,
  labelBg:      0xf5f0e0,
  workerSkin:   0xf0c090,
  workerVest:   0xe8a020,
  workerPants:  0x334466,
  workerBoots:  0x222222,
  workerHelmet: 0xff6600,
  panelBg:      0x080814,
  panelBorder:  0x3a3a60,
  accent:       0x6c63ff,
  accentGreen:  0x2e7d32,
  yellow:       0xffdd57,
  lifeActive:   0xff3355,
  lifeLost:     0x2a2a3a,
};

function getTimeLimit(order) {
  // 3 seconds per word (items + label fields) + 4s buffer
  return (order.items.length + LABEL_FIELDS.length) * 3 + 4;
}

export class GameScene extends Phaser.Scene {
  constructor() {
    super({ key: 'GameScene' });
  }

  create() {
    this.orderIndex      = 0;
    this.score           = 0;
    this.lives           = INITIAL_LIVES;
    this.typedText       = '';
    this.phase           = PHASE.ITEMS;
    this.labelFieldIndex = 0;
    this.packedItems     = [];
    this.beltOffset      = 0;
    this._boxSpeed       = 0;
    this._orderActive    = false;
    this._timerExpired   = false;
    this._paused         = false;
    this._beltY          = Math.round(H * 0.56);
    this._beltH          = 70;

    this._buildBackground();
    this._buildShelves();
    this._buildLights();
    this._buildWorker();     // added before belt → belt covers lower body naturally
    this._buildBelt();       // covers worker's lower body
    this._buildBox();        // added after belt → sits on top of belt
    this._buildUI();
    this._loadOrder();
    this._setupInput();
  }

  update(time, delta) {
    if (this._paused) return;

    // ── Animate iso belt stripes on top surface ───────────────────────
    this.beltOffset = (this.beltOffset + delta * 0.09) % 38;
    const topY = this._beltTopY + 5;
    const botY = this._beltFrontTopY;
    const surfH = botY - topY;
    const sk = Math.round(surfH * 0.78);   // stripe lean (rightward = belt direction)

    this._beltSurface.clear();
    this._beltSurface.fillStyle(C.beltBody);
    this._beltSurface.fillRect(0, topY, W, surfH);
    this._beltSurface.fillStyle(C.beltStripe, 0.68);
    for (let x = -sk + this.beltOffset * 1.4; x < W + sk; x += 38) {
      this._beltSurface.fillPoints([
        { x: x,          y: topY },
        { x: x + 16,     y: topY },
        { x: x + 16 + sk, y: botY },
        { x: x + sk,     y: botY },
      ], true);
    }

    // ── Move box ──────────────────────────────────────────────────────
    if (!this._orderActive) return;

    this.boxContainer.x += this._boxSpeed * (delta / 1000);
    this.workerContainer.x = this.boxContainer.x;

    // Update timer bar (color green → yellow → red as box nears end)
    const travelTotal = W + BOX_W - (BOX_W / 2 + 20);
    const traveled    = this.boxContainer.x - (BOX_W / 2 + 20);
    const progress    = Math.min(1, traveled / travelTotal);
    const timeLeft    = 1 - progress;
    const r  = timeLeft > 0.5 ? Math.floor((1 - timeLeft) * 2 * 255) : 255;
    const gv = timeLeft < 0.5 ? Math.floor(timeLeft * 2 * 255) : 255;
    this.timerBar.fillColor = (r << 16) | (gv << 8);
    this.timerBar.width = Math.max(0, W * timeLeft);

    // Box exited right edge → time's up
    if (this.boxContainer.x > W + BOX_W && !this._timerExpired) {
      this._timerExpired = true;
      this._onTimerExpired();
    }
  }

  // ─── Background ──────────────────────────────────────────────────────

  _buildBackground() {
    const g = this.add.graphics();

    // Gradient wall
    const bands = 10;
    for (let i = 0; i < bands; i++) {
      const col = Phaser.Display.Color.Interpolate.ColorWithColor(
        Phaser.Display.Color.ValueToColor(C.bgTop),
        Phaser.Display.Color.ValueToColor(C.bgBot),
        bands, i
      );
      g.fillStyle(Phaser.Display.Color.GetColor(col.r, col.g, col.b));
      g.fillRect(0, (H * 0.58 / bands) * i, W, H * 0.58 / bands + 1);
    }

    // Floor
    g.fillStyle(C.floorDark);
    g.fillRect(0, H * 0.58, W, H * 0.42);

    // Isometric floor grid — parallel diagonal lines (no vanishing point)
    const floorTop = H * 0.58;
    const tileW = 64;
    const tileH = 32;
    g.lineStyle(1, C.floorLight, 0.45);
    // Lines going ↘ (iso X-axis)
    for (let startX = -W; startX < W * 2; startX += tileW) {
      g.lineBetween(startX, floorTop, startX + W, floorTop + W * (tileH / tileW));
    }
    // Lines going ↙ (iso Z-axis)
    for (let startX = -W; startX < W * 2; startX += tileW) {
      g.lineBetween(startX, floorTop, startX - W, floorTop + W * (tileH / tileW));
    }

    // Back wall
    g.fillStyle(C.wall, 0.95);
    g.fillRect(0, 0, W, H * 0.58);

    g.fillStyle(C.shelfEdge);
    g.fillRect(0, H * 0.565, W, 6);

    // Ceiling ambient strips
    g.fillStyle(0xfffbe0, 0.08);
    [[50, 110], [220, 110], [370, 80]].forEach(([x, w]) => g.fillRect(x, 0, w, 3));
  }

  _buildShelves() {
    const g = this.add.graphics();
    this._drawShelf(g, 0, 90, 130, 280);
    this._drawShelf(g, W - 130, 90, 130, 280);

    const cols = [0xc84040, 0x4040c8, 0x40a840, 0xc8a040, 0xa040c8, 0x40a8c8];
    const ys   = [120, 200, 275];

    [0, 1].forEach(side => {
      ys.forEach((sy, yi) => {
        for (let bx = 0; bx < 3; bx++) {
          const col = cols[(bx + yi + side * 3) % cols.length];
          const px  = side === 0 ? 6 + bx * 40 : W - 124 + bx * 40;
          g.fillStyle(col, 0.85);
          g.fillRect(px, sy - 28, 34, 28);
          const r = Math.min(255, ((col >> 16) & 0xff) + 50);
          const gn = Math.min(255, ((col >> 8) & 0xff) + 50);
          const b  = Math.min(255, (col & 0xff) + 50);
          g.fillStyle(Phaser.Display.Color.GetColor(r, gn, b), 0.5);
          g.fillRect(px, sy - 28, 34, 7);
          g.lineStyle(1, 0x000000, 0.25);
          g.strokeRect(px, sy - 28, 34, 28);
        }
      });
    });
  }

  _drawShelf(g, x, y, w, h) {
    const rows = 3;
    const rowH = h / rows;
    g.fillStyle(C.shelf);
    g.fillRect(x, y, w, h);
    g.fillStyle(C.shelfEdge);
    g.fillRect(x, y, 7, h);
    g.fillRect(x + w - 7, y, 7, h);
    for (let i = 0; i <= rows; i++) g.fillRect(x, y + rowH * i - 3, w, 7);
    g.fillStyle(0x000000, 0.2);
    g.fillRect(x + 7, y, 8, h);
  }

  _buildLights() {
    const g = this.add.graphics();
    [W * 0.25, W * 0.5, W * 0.75].forEach(lx => {
      g.fillStyle(0x888899);
      g.fillRect(lx - 28, 0, 56, 12);
      g.fillStyle(0xffffcc);
      g.fillRect(lx - 22, 7, 44, 5);
      g.fillStyle(0xffffaa, 0.035);
      g.fillTriangle(lx - 22, 12, lx + 22, 12, lx + 90, H * 0.56);
      g.fillTriangle(lx - 22, 12, lx - 90, H * 0.56, lx + 22, 12);
    });
  }

  _buildBelt() {
    const bY = this._beltY;
    const bH = this._beltH;
    const g  = this.add.graphics();

    // Divide belt height into iso top surface + front face
    const frontH = Math.round(bH * 0.38);
    this._beltTopY      = bY - bH / 2;
    this._beltFrontTopY = bY + bH / 2 - frontH;
    this._beltBottomY   = bY + bH / 2;

    // ── Floor supports ──────────────────────────────────────────────
    [40, W - 40].forEach(sx => {
      g.fillStyle(0x1a1a28);
      g.fillRect(sx - 6, this._beltBottomY, 12, 40);
      g.fillRect(sx - 16, this._beltBottomY + 33, 32, 8);
      // iso side panel on support legs
      g.fillStyle(0x111120, 0.7);
      g.fillRect(sx + 6, this._beltBottomY, 6, 36);
    });

    // Shadow under belt
    g.fillStyle(0x000000, 0.3);
    g.fillRect(0, this._beltBottomY, W, 10);

    // ── Belt front face (viewer-facing, darkest) ─────────────────────
    g.fillStyle(C.beltEdge);
    g.fillRect(0, this._beltFrontTopY, W, frontH);
    // Subtle horizontal plank lines on front face
    g.lineStyle(1, C.beltBody, 0.35);
    for (let y = this._beltFrontTopY + 8; y < this._beltBottomY; y += 9) {
      g.lineBetween(0, y, W, y);
    }

    // ── Belt top surface (iso, viewed from above) ─────────────────────
    g.fillStyle(C.beltBody);
    g.fillRect(0, this._beltTopY, W, this._beltFrontTopY - this._beltTopY);

    // ── Scrolling stripes on top surface (redrawn each frame) ─────────
    this._beltSurface = this.add.graphics();

    // ── Edge rails ────────────────────────────────────────────────────
    // Back top rail (bright highlight — "back" edge in iso)
    g.fillStyle(0x7a6050);
    g.fillRect(0, this._beltTopY, W, 5);
    // Front edge dividing top and front face
    g.fillStyle(0x3a2515);
    g.fillRect(0, this._beltFrontTopY, W, 4);
    // Bottom rail
    g.fillStyle(0x2a1808);
    g.fillRect(0, this._beltBottomY - 5, W, 5);

    // ── End rollers (visible as ellipses at left/right ends) ──────────
    const rollerMidY  = (this._beltTopY + this._beltFrontTopY) / 2;
    const rollerH     = this._beltFrontTopY - this._beltTopY;
    [14, W - 14].forEach(rx => {
      g.fillStyle(C.roller);
      g.fillEllipse(rx, rollerMidY, 30, rollerH + 4);
      g.fillStyle(0x778899);
      g.fillEllipse(rx, rollerMidY, 16, (rollerH + 4) * 0.55);
      g.fillStyle(0xaabbcc);
      g.fillCircle(rx, rollerMidY, 4);
    });
  }

  _buildBox() {
    // Container origin = bottom-center of the iso cube (sits on belt surface)
    const beltSurface = this._beltTopY + 42;   // lowered onto the belt surface
    this._boxCenterY  = beltSurface - Math.round(ISO_D * 0.55 + ISO_H * 0.4);

    this.boxContainer = this.add.container(-BOX_W, beltSurface);

    const g = this.add.graphics();

    // ── Drop shadow ──────────────────────────────────────────────────
    g.fillStyle(0x000000, 0.28);
    g.fillEllipse(0, 5, ISO_E * 2 + 16, 13);

    // ── Right face (darkest — receding from viewer) ──────────────────
    g.fillStyle(C.boxSide);
    g.fillPoints([
      { x: 0,      y: -ISO_D },
      { x:  ISO_E, y: -(ISO_D + ISO_H) },
      { x:  ISO_E, y: -ISO_H },
      { x: 0,      y: 0 },
    ], true);

    // ── Left face (medium — facing viewer) ───────────────────────────
    g.fillStyle(C.boxFront);
    g.fillPoints([
      { x: -ISO_E, y: -(ISO_D + ISO_H) },
      { x: 0,      y: -ISO_D },
      { x: 0,      y: 0 },
      { x: -ISO_E, y: -ISO_H },
    ], true);

    // ── Top face (lightest — viewed from above) ──────────────────────
    g.fillStyle(C.boxTop);
    g.fillPoints([
      { x: 0,      y: -(ISO_D + 2 * ISO_H) },
      { x: -ISO_E, y: -(ISO_D + ISO_H) },
      { x: 0,      y: -ISO_D },
      { x:  ISO_E, y: -(ISO_D + ISO_H) },
    ], true);

    // ── Outlines ─────────────────────────────────────────────────────
    g.lineStyle(2, C.boxStroke, 0.75);
    // Top diamond
    g.beginPath();
    g.moveTo(0,      -(ISO_D + 2 * ISO_H));
    g.lineTo(-ISO_E, -(ISO_D + ISO_H));
    g.lineTo(0,      -ISO_D);
    g.lineTo( ISO_E, -(ISO_D + ISO_H));
    g.closePath();
    g.strokePath();
    // Vertical pillar edges
    g.lineBetween(-ISO_E, -(ISO_D + ISO_H), -ISO_E, -ISO_H);
    g.lineBetween( ISO_E, -(ISO_D + ISO_H),  ISO_E, -ISO_H);
    // Bottom edges
    g.lineBetween(-ISO_E, -ISO_H, 0, 0);
    g.lineBetween( ISO_E, -ISO_H, 0, 0);
    // Center crease (subtle)
    g.lineStyle(1, C.boxStroke, 0.25);
    g.lineBetween(0, -ISO_D, 0, 0);

    // ── Open flaps (folded outward from top) ─────────────────────────
    g.fillStyle(C.boxTop, 0.78);
    // Left flap
    g.fillPoints([
      { x: -ISO_E,     y: -(ISO_D + ISO_H) },
      { x: 0,          y: -(ISO_D + 2 * ISO_H) },
      { x: -4,         y: -(ISO_D + 2 * ISO_H + 26) },
      { x: -ISO_E + 6, y: -(ISO_D + ISO_H + 24) },
    ], true);
    // Right flap
    g.fillPoints([
      { x: 0,          y: -(ISO_D + 2 * ISO_H) },
      { x:  ISO_E,     y: -(ISO_D + ISO_H) },
      { x:  ISO_E - 6, y: -(ISO_D + ISO_H + 24) },
      { x:  4,         y: -(ISO_D + 2 * ISO_H + 26) },
    ], true);
    g.lineStyle(1, C.boxStroke, 0.3);
    g.lineBetween(0, -(ISO_D + 2 * ISO_H), -4, -(ISO_D + 2 * ISO_H + 26));
    g.lineBetween(0, -(ISO_D + 2 * ISO_H),  4, -(ISO_D + 2 * ISO_H + 26));

    // ── Tape strip on left face ──────────────────────────────────────
    const tY = -Math.round(ISO_D / 2);
    g.fillStyle(0xffe0a0, 0.55);
    g.fillPoints([
      { x: -ISO_E, y: tY - 4 - ISO_H * 0.5 },
      { x: 0,      y: tY - 4 },
      { x: 0,      y: tY + 4 },
      { x: -ISO_E, y: tY + 4 - ISO_H * 0.5 },
    ], true);

    this.boxContainer.add(g);

    // ── Shipping label (on left face, slightly skewed) ───────────────
    const lx = -Math.round(ISO_E * 0.48);
    const ly = -Math.round(ISO_D * 0.58 + ISO_H * 0.35);
    const labelBg = this.add.graphics();
    labelBg.fillStyle(C.labelBg);
    // Parallelogram following the left face slant
    const lw = 66, lh = 32, slant = Math.round(lh * 0.25);
    labelBg.fillPoints([
      { x: lx - lw / 2,          y: ly - lh / 2 - slant / 2 },
      { x: lx + lw / 2,          y: ly - lh / 2 + slant / 2 },
      { x: lx + lw / 2,          y: ly + lh / 2 + slant / 2 },
      { x: lx - lw / 2,          y: ly + lh / 2 - slant / 2 },
    ], true);
    labelBg.lineStyle(1, 0xaaa090);
    labelBg.strokePoints([
      { x: lx - lw / 2,          y: ly - lh / 2 - slant / 2 },
      { x: lx + lw / 2,          y: ly - lh / 2 + slant / 2 },
      { x: lx + lw / 2,          y: ly + lh / 2 + slant / 2 },
      { x: lx - lw / 2,          y: ly + lh / 2 - slant / 2 },
    ], true);
    this.boxContainer.add(labelBg);

    this.boxLabel = this.add.text(lx, ly, '', {
      fontSize: '9px', color: '#222222', fontFamily: 'monospace',
      align: 'center', wordWrap: { width: 58 },
    }).setOrigin(0.5);
    this.boxContainer.add(this.boxLabel);

    // ── Packed items text (inside box, shown on top diamond) ─────────
    this.packedText = this.add.text(0, -(ISO_D + ISO_H), '', {
      fontSize: '7px', color: '#ffe0b0', fontFamily: 'monospace',
      align: 'center', wordWrap: { width: ISO_E * 1.5 },
    }).setOrigin(0.5);
    this.boxContainer.add(this.packedText);
  }

  _buildWorker() {
    // Draw worker at (0,0) so the container can be scaled and positioned freely
    const g = this.add.graphics();

    g.fillStyle(0x000000, 0.18);
    g.fillEllipse(0, 56, 46, 10);

    g.fillStyle(C.workerBoots);
    g.fillRoundedRect(-18, 38, 15, 18, 3);
    g.fillRoundedRect(3,   38, 15, 18, 3);
    g.fillRect(-22, 50, 19, 6);
    g.fillRect(3,   50, 19, 6);

    g.fillStyle(C.workerPants);
    g.fillRoundedRect(-16, 14, 13, 26, 3);
    g.fillRoundedRect(3,   14, 13, 26, 3);

    g.fillStyle(C.workerVest);
    g.fillRoundedRect(-18, -18, 36, 34, 5);
    g.fillStyle(0xffcc44, 0.55);
    g.fillRect(-4, -16, 8, 30);
    g.fillRect(-18, -2, 36, 6);

    // Left arm (stays in main graphics)
    g.fillStyle(C.workerVest);
    g.fillRoundedRect(-32, -16, 14, 24, 4);
    g.fillStyle(0x334422);
    g.fillCircle(-25, 10, 7);

    g.fillStyle(C.workerSkin);
    g.fillRect(-6, -22, 12, 7);
    g.fillRoundedRect(-13, -48, 26, 28, 7);

    g.fillStyle(C.workerHelmet);
    g.fillRoundedRect(-15, -52, 30, 18, { tl: 9, tr: 9, bl: 0, br: 0 });
    g.fillStyle(0xff8822);
    g.fillRect(-17, -36, 34, 4);

    g.fillStyle(0x222222);
    g.fillCircle(-4, -33, 2);
    g.fillCircle(4,  -33, 2);
    g.fillStyle(0xcc6655);
    g.fillRect(-4, -26, 8, 3);

    g.fillStyle(0xeeeedd);
    g.fillRoundedRect(-46, -4, 18, 24, 2);
    g.lineStyle(1, 0x999988, 0.8);
    g.strokeRoundedRect(-46, -4, 18, 24, 2);
    g.fillStyle(0x666655);
    [0, 4, 8].forEach(dy => g.fillRect(-43, 1 + dy, 12, 1));
    g.fillStyle(0x888877);
    g.fillRect(-39, -8, 6, 5);

    // Right arm — separate so it can be animated independently
    this.workerArm = this.add.graphics();
    this.workerArm.fillStyle(C.workerVest);
    this.workerArm.fillRoundedRect(18, -16, 14, 24, 4);
    this.workerArm.fillStyle(0x334422);
    this.workerArm.fillCircle(25, 10, 7);

    // Move container above belt top so arms are fully visible; belt hides lower body
    const beltTop = this._beltY - this._beltH / 2;
    this.workerContainer = this.add.container(-BOX_W, beltTop - 30);
    this.workerContainer.add(g);
    this.workerContainer.add(this.workerArm);
    this.workerContainer.setScale(2.5);
  }

  // ─── UI ──────────────────────────────────────────────────────────────

  _buildUI() {
    const topH = 94;

    // Top panel
    const tg = this.add.graphics();
    tg.fillStyle(C.panelBg, 0.93);
    tg.fillRoundedRect(0, 0, W, topH, { tl: 0, tr: 0, bl: 16, br: 16 });
    tg.lineStyle(1.5, C.panelBorder);
    tg.strokeRoundedRect(0, 0, W, topH, { tl: 0, tr: 0, bl: 16, br: 16 });
    tg.fillStyle(C.accent);
    tg.fillRect(0, 0, W, 3);

    this.orderText = this.add.text(16, 14, '', {
      fontSize: '14px', color: '#e8e8ff', fontFamily: 'monospace', fontStyle: 'bold',
    });

    this.itemListText = this.add.text(W / 2, 46, '', {
      fontSize: '12px', color: '#aaaacc', fontFamily: 'monospace', align: 'center',
    }).setOrigin(0.5);

    this.itemsTitle = this.add.text(W / 2, 72, 'TYPE EACH ITEM TO PACK IT', {
      fontSize: '10px', color: '#555570', fontFamily: 'monospace',
    }).setOrigin(0.5);

    this.scoreText = this.add.text(W - 14, 14, 'Score: 0', {
      fontSize: '12px', color: '#ffdd57', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(1, 0);

    // Lives (hearts, right side of panel)
    this._livesContainer = this.add.container(W - 16, 58);
    this._buildLivesIcons();

    // Timer bar (full width, below top panel)
    this.add.rectangle(0, topH + 4, W, 7, 0x111122).setOrigin(0, 0.5);
    this.timerBar = this.add.rectangle(0, topH + 4, W, 7, 0x00cc44).setOrigin(0, 0.5);

    // Bottom typing panel
    const botY = Math.round(H * 0.78);
    const bg = this.add.graphics();
    bg.fillStyle(C.panelBg, 0.96);
    bg.fillRoundedRect(0, botY, W, H - botY, { tl: 22, tr: 22, bl: 0, br: 0 });
    bg.lineStyle(1.5, C.panelBorder);
    bg.strokeRoundedRect(0, botY, W, H - botY, { tl: 22, tr: 22, bl: 0, br: 0 });

    const bubY = botY + 38;
    this.wordBubble = this.add.graphics();
    this._drawWordBubble(bubY, C.accent);

    this.wordText = this.add.text(W / 2, bubY, '', {
      fontSize: '28px', color: '#ffffff', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5);

    this.typedDisplay = this.add.text(W / 2, botY + 82, '', {
      fontSize: '20px', color: '#ffdd57', fontFamily: 'monospace',
    }).setOrigin(0.5);

    this.cursor = this.add.text(0, botY + 82, '|', {
      fontSize: '20px', color: '#ffdd57', fontFamily: 'monospace',
    }).setOrigin(0, 0.5);
    this.tweens.add({ targets: this.cursor, alpha: 0, duration: 520, yoyo: true, repeat: -1 });

    this.add.text(W / 2, botY + 108, 'type word  ·  press Enter', {
      fontSize: '10px', color: '#3a3a52', fontFamily: 'monospace',
    }).setOrigin(0.5);

    this.feedbackText = this.add.text(W / 2, botY - 22, '', {
      fontSize: '15px', color: '#00ff88', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5).setAlpha(0);

    // Items progress bar (below top panel, above timer bar)
    this.add.rectangle(0, 100, W, 4, 0x1a1a28).setOrigin(0, 0.5);
    this.progressBar = this.add.rectangle(0, 100, 0, 4, C.accent).setOrigin(0, 0.5);

    // Pause button (top-left corner)
    this._buildPauseButton();
  }

  _buildPauseButton() {
    const size = 36;
    const bx = 10;  // x position
    const by = 42;  // y position — below order text

    const btnBg = this.add.graphics();
    btnBg.fillStyle(C.panelBg, 0.9);
    btnBg.fillRoundedRect(bx, by, size, size, 8);
    btnBg.lineStyle(1.5, C.panelBorder);
    btnBg.strokeRoundedRect(bx, by, size, size, 8);

    // Pause icon (two vertical bars)
    const icon = this.add.graphics();
    icon.fillStyle(0xaaaacc);
    icon.fillRect(bx + 10, by + 9, 5, 18);
    icon.fillRect(bx + 21, by + 9, 5, 18);

    // Invisible hit area
    const hitZone = this.add.rectangle(bx + size / 2, by + size / 2, size, size)
      .setInteractive({ useHandCursor: true });

    hitZone.on('pointerdown', () => this._togglePause());
    hitZone.on('pointerover', () => { btnBg.clear(); btnBg.fillStyle(C.accent, 0.7); btnBg.fillRoundedRect(bx, by, size, size, 8); });
    hitZone.on('pointerout',  () => { btnBg.clear(); btnBg.fillStyle(C.panelBg, 0.9); btnBg.fillRoundedRect(bx, by, size, size, 8); btnBg.lineStyle(1.5, C.panelBorder); btnBg.strokeRoundedRect(bx, by, size, size, 8); });

    this._pauseIcon = icon;
    this._pauseBtnBg = btnBg;
    this._pauseBx = bx;
    this._pauseBy = by;
    this._pauseSize = size;

    // Pause overlay (hidden by default)
    this._pauseOverlay = this.add.graphics();
    this._pauseOverlay.fillStyle(0x000000, 0.7);
    this._pauseOverlay.fillRect(0, 0, W, H);
    this._pauseOverlay.setVisible(false);

    this._pauseLabel = this.add.text(W / 2, H / 2 - 40, 'PAUSED', {
      fontSize: '36px', color: '#ffffff', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5).setVisible(false);

    this._resumeBtn = this.add.text(W / 2, H / 2 + 20, '▶  RESUME', {
      fontSize: '20px', color: '#6c63ff', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5).setVisible(false).setInteractive({ useHandCursor: true });

    this._resumeBtn.on('pointerdown', () => this._togglePause());
    this._resumeBtn.on('pointerover', () => this._resumeBtn.setColor('#ffffff'));
    this._resumeBtn.on('pointerout',  () => this._resumeBtn.setColor('#6c63ff'));
  }

  _togglePause() {
    this._paused = !this._paused;
    const bx = this._pauseBx;
    const by = this._pauseBy;

    this._pauseOverlay.setVisible(this._paused);
    this._pauseLabel.setVisible(this._paused);
    this._resumeBtn.setVisible(this._paused);

    // Swap icon: pause bars ↔ play triangle
    this._pauseIcon.clear();
    this._pauseIcon.fillStyle(0xaaaacc);
    if (this._paused) {
      this._pauseIcon.fillTriangle(
        bx + 11, by + 9,
        bx + 11, by + 27,
        bx + 27, by + 18
      );
    } else {
      this._pauseIcon.fillRect(bx + 10, by + 9, 5, 18);
      this._pauseIcon.fillRect(bx + 21, by + 9, 5, 18);
    }
  }

  _buildLivesIcons() {
    this._livesContainer.removeAll(true);
    for (let i = 0; i < INITIAL_LIVES; i++) {
      const g      = this.add.graphics();
      const ix     = -(i * 26);
      const active = i < this.lives;
      g.fillStyle(active ? C.lifeActive : C.lifeLost);
      // Heart: two circles + triangle
      g.fillCircle(ix - 4, -1, 6);
      g.fillCircle(ix + 4, -1, 6);
      g.fillTriangle(ix - 10, 2, ix + 10, 2, ix, 14);
      if (active) {
        // Shine on heart
        g.fillStyle(0xffffff, 0.3);
        g.fillCircle(ix - 2, -4, 3);
      }
      this._livesContainer.add(g);
    }
  }

  _drawWordBubble(y, color) {
    this.wordBubble.clear();
    this.wordBubble.fillStyle(color, 0.14);
    this.wordBubble.fillRoundedRect(W / 2 - 132, y - 28, 264, 56, 12);
    this.wordBubble.lineStyle(2, color, 0.85);
    this.wordBubble.strokeRoundedRect(W / 2 - 132, y - 28, 264, 56, 12);
  }

  // ─── Order logic ─────────────────────────────────────────────────────

  _loadOrder() {
    if (this.orderIndex >= ORDERS.length) {
      this._showVictory();
      return;
    }

    this.currentOrder    = ORDERS[this.orderIndex];
    this.remainingItems  = [...this.currentOrder.items];
    this.packedItems     = [];
    this.phase           = PHASE.ITEMS;
    this.labelFieldIndex = 0;
    this.typedText       = '';
    this._timerExpired   = false;

    this.boxLabel.setText('');
    this.packedText.setText('');

    // Place box partially on screen; calculate speed so it exits at timeLimit
    const startX       = BOX_W / 2 + 20;  // starts with box fully visible at left
    const endX         = W + BOX_W;
    const timeLimit    = getTimeLimit(this.currentOrder);
    const travelDist   = endX - startX;
    this._boxSpeed     = travelDist / timeLimit;
    this.boxContainer.x = startX;
    this.workerContainer.x = startX;
    this.timerBar.width = W;
    this._orderActive  = true;

    this.orderText.setText(`Order #${this.orderIndex + 1}  ·  ${this.currentOrder.customer}`);
    this.itemsTitle.setText('TYPE EACH ITEM TO PACK IT');
    this._updateItemList();
    this._updateProgress();
    this._nextTarget();
  }

  _nextTarget() {
    this.typedText = '';
    this.typedDisplay.setText('');
    this._updateCursor();

    const bubY = Math.round(H * 0.78) + 38;

    if (this.phase === PHASE.ITEMS) {
      if (this.remainingItems.length === 0) {
        this.phase = PHASE.LABEL;
        this.labelFieldIndex = 0;
        this.itemsTitle.setText('BOX SEALED — TYPE SHIPPING LABEL');
        this._nextTarget();
        return;
      }
      this.currentTarget = this.remainingItems[0];
      this.wordText.setText(this.currentTarget);
      this._drawWordBubble(bubY, C.accent);

    } else if (this.phase === PHASE.LABEL) {
      const field = LABEL_FIELDS[this.labelFieldIndex];
      if (!field) {
        this._completeOrder();
        return;
      }
      this.currentTarget = this.currentOrder[field];
      this.wordText.setText(this.currentTarget);
      this._drawWordBubble(bubY, C.accentGreen);
    }
  }

  _updateItemList() {
    this.itemListText.setText(
      this.remainingItems.length > 0
        ? this.remainingItems.join('  ·  ')
        : `All ${this.currentOrder.items.length} items packed!`
    );
  }

  _updateProgress() {
    if (!this.currentOrder) return;
    const pct = this.packedItems.length / this.currentOrder.items.length;
    this.tweens.add({ targets: this.progressBar, width: W * pct, duration: 280, ease: 'Quad.Out' });
  }

  _onCorrectWord() {
    if (this.phase === PHASE.ITEMS) {
      const item = this.remainingItems.shift();
      this.packedItems.push(item);
      this.packedText.setText(this.packedItems.join(' · '));
      this._animateItemPack();
      this._flash(`+10  "${item}" packed!`, '#00ff88');
      this.score += 10;
      this._updateItemList();
      this._updateProgress();

    } else if (this.phase === PHASE.LABEL) {
      const field = LABEL_FIELDS[this.labelFieldIndex];
      this._flash(`+20  ${field.toUpperCase()} confirmed!`, '#ffdd57');
      this.score += 20;
      this._spawnParticles(this.boxContainer.x, this._boxCenterY);
      const cur = this.boxLabel.text;
      this.boxLabel.setText(cur ? `${cur}\n${this.currentOrder[field]}` : this.currentOrder[field]);
      this.labelFieldIndex++;
    }

    this.scoreText.setText(`Score: ${this.score}`);
    this._nextTarget();
  }

  _completeOrder() {
    this.phase = PHASE.COMPLETE;
    this._orderActive = false;
    this.wordText.setText('');
    this._drawWordBubble(Math.round(H * 0.78) + 38, C.panelBg);
    this._flash('ORDER COMPLETE!', '#00aaff');
    this._spawnBurst(this.boxContainer.x, this._boxCenterY);

    // Box accelerates off to the right (shipped!)
    this.tweens.add({
      targets: this.boxContainer,
      x: W + BOX_W + 60,
      duration: 550,
      ease: 'Quad.In',
      onComplete: () => {
        this.time.delayedCall(600, () => {
          this.orderIndex++;
          this._loadOrder();
        });
      },
    });
  }

  _onTimerExpired() {
    if (this.phase === PHASE.COMPLETE) return;
    this._orderActive = false;
    this.phase = PHASE.COMPLETE; // freeze input

    this.lives--;
    this._buildLivesIcons();

    if (this.lives <= 0) {
      this.time.delayedCall(400, () => this._showGameOver());
      return;
    }

    this.wordText.setText('');
    this._drawWordBubble(Math.round(H * 0.78) + 38, C.panelBg);
    this.cameras.main.shake(350, 0.016);
    this._flash(`BOX MISSED!  ${this.lives} ${this.lives === 1 ? 'life' : 'lives'} left`, '#ff4444');

    // Retry same order
    this.time.delayedCall(2000, () => this._loadOrder());
  }

  // ─── End screens ─────────────────────────────────────────────────────

  _showGameOver() {
    this._orderActive = false;
    this.wordText.setText('');
    this.itemsTitle.setText('');
    this.orderText.setText('');
    this.itemListText.setText('');
    this.typedDisplay.setText('');
    this.cursor.setVisible(false);
    this.timerBar.width = 0;
    this.cameras.main.shake(450, 0.02);

    const o = this.add.graphics();
    o.fillStyle(0x000000, 0.82);
    o.fillRect(0, 0, W, H);

    this.add.text(W / 2, H / 2 - 120, 'GAME OVER', {
      fontSize: '38px', color: '#ff4444', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5);

    this.add.text(W / 2, H / 2 - 20, `${this.score}`, {
      fontSize: '80px', color: '#ffdd57', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5);

    this.add.text(W / 2, H / 2 + 56, 'POINTS', {
      fontSize: '18px', color: '#888899', fontFamily: 'monospace',
    }).setOrigin(0.5);

    this._makeRestartButton(H / 2 + 120, 'TRY AGAIN');
  }

  _showVictory() {
    this._orderActive = false;
    this.wordText.setText('');
    this.itemsTitle.setText('');
    this.orderText.setText('');
    this.itemListText.setText('');
    this.typedDisplay.setText('');
    this.cursor.setVisible(false);
    this.timerBar.width = 0;

    const o = this.add.graphics();
    o.fillStyle(0x000000, 0.78);
    o.fillRect(0, 0, W, H);

    this.add.text(W / 2, H / 2 - 120, 'SHIFT COMPLETE!', {
      fontSize: '26px', color: '#00ff88', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5);

    this.add.text(W / 2, H / 2 - 20, `${this.score}`, {
      fontSize: '80px', color: '#ffdd57', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5);

    this.add.text(W / 2, H / 2 + 56, 'POINTS', {
      fontSize: '18px', color: '#888899', fontFamily: 'monospace',
    }).setOrigin(0.5);

    this._makeRestartButton(H / 2 + 120, 'PLAY AGAIN');
    this._spawnBurst(W / 2, H / 2 - 20);
  }

  _makeRestartButton(y, label) {
    const g = this.add.graphics();
    g.fillStyle(C.accent);
    g.fillRoundedRect(W / 2 - 110, y - 22, 220, 50, 12);

    this.add.text(W / 2, y + 3, label, {
      fontSize: '17px', color: '#ffffff', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(0.5).setInteractive().on('pointerdown', () => this.scene.restart());
  }

  // ─── FX ──────────────────────────────────────────────────────────────

  _animateItemPack() {
    const itemColors = [0xff6644, 0x44aaff, 0x44ff88, 0xffcc44, 0xcc44ff, 0xff44aa];
    const color = itemColors[this.packedItems.length % itemColors.length];

    // Throw animation: wind-up (arm drops back) → flick up (toss) → settle
    this.tweens.killTweensOf(this.workerArm);
    this.workerArm.y = 0;
    this.tweens.add({
      targets: this.workerArm,
      y: 12,               // pull back / wind-up
      duration: 100,
      ease: 'Quad.Out',
      onComplete: () => {
        this.tweens.add({
          targets: this.workerArm,
          y: -24,          // flick upward — releases the item
          duration: 120,
          ease: 'Quad.Out',
          onComplete: () => {
            this.tweens.add({
              targets: this.workerArm,
              y: 0,        // settle back to rest
              duration: 200,
              ease: 'Bounce.Out',
            });
          },
        });
      },
    });

    // Small item box arcs from worker's hand over the belt into the shipping box
    const scale = this.workerContainer.scaleX;
    const startX = this.workerContainer.x + 25 * scale;
    const startY = this.workerContainer.y;           // belt top (hand emerges here)
    const endX   = this.boxContainer.x;
    const endY   = this.boxContainer.y - ISO_D - ISO_H; // top face center of iso box
    const peakY  = Math.min(startY, endY) - 44;     // arc apex above both

    const itemBox = this.add.rectangle(startX, startY, 16, 12, color)
      .setStrokeStyle(1, 0x000000, 0.35)
      .setRotation(Phaser.Math.DegToRad(Phaser.Math.Between(-20, 20)));

    // Tween x linearly, y as two-phase arc (up then down)
    this.tweens.add({
      targets: itemBox,
      x: endX,
      duration: 380,
      ease: 'Linear',
    });
    this.tweens.add({
      targets: itemBox,
      y: peakY,
      duration: 190,
      ease: 'Quad.Out',
      onComplete: () => {
        this.tweens.add({
          targets: itemBox,
          y: endY,
          scaleX: 0.4,
          scaleY: 0.4,
          alpha: 0.6,
          duration: 190,
          ease: 'Quad.In',
          onComplete: () => {
            this._spawnParticles(endX, endY);
            itemBox.destroy();
          },
        });
      },
    });
  }

  _spawnParticles(x, y) {
    for (let i = 0; i < 10; i++) {
      const dot = this.add.circle(x, y, Phaser.Math.Between(3, 7),
        Phaser.Display.Color.HSLToColor(Math.random(), 0.8, 0.6).color);
      this.tweens.add({
        targets: dot,
        x: x + Phaser.Math.Between(-90, 90),
        y: y + Phaser.Math.Between(-70, 30),
        alpha: 0, scaleX: 0, scaleY: 0,
        duration: Phaser.Math.Between(400, 700),
        ease: 'Power2',
        onComplete: () => dot.destroy(),
      });
    }
  }

  _spawnBurst(x, y) {
    for (let i = 0; i < 32; i++) {
      const angle = (i / 32) * Math.PI * 2;
      const dist  = Phaser.Math.Between(60, 200);
      const dot   = this.add.circle(x, y, Phaser.Math.Between(4, 11),
        Phaser.Display.Color.HSLToColor(i / 32, 0.9, 0.65).color);
      this.tweens.add({
        targets: dot,
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist,
        alpha: 0, scaleX: 0.2, scaleY: 0.2,
        duration: Phaser.Math.Between(500, 950),
        ease: 'Power3',
        onComplete: () => dot.destroy(),
      });
    }
  }

  _flash(msg, color = '#00ff88') {
    this.feedbackText.setText(msg).setColor(color).setAlpha(1).setScale(1.08);
    this.tweens.add({ targets: this.feedbackText, alpha: 0, scaleX: 1, scaleY: 1, duration: 1500, ease: 'Power2' });
  }

  // ─── Input ───────────────────────────────────────────────────────────

  _setupInput() {
    this.input.keyboard.on('keydown', (event) => {
      if (this._paused || this.phase === PHASE.COMPLETE) return;
      if (event.key === 'Backspace') {
        this.typedText = this.typedText.slice(0, -1);
      } else if (event.key === 'Enter') {
        this._checkWord();
      } else if (event.key.length === 1) {
        this.typedText += event.key;
      }
      this._updateTypedDisplay();
    });
  }

  _checkWord() {
    const typed  = this.typedText.trim().toLowerCase();
    const target = this.currentTarget.toLowerCase();
    if (typed === target) {
      this._onCorrectWord();
    } else {
      this._flash('Try again!', '#ff4444');
      this.cameras.main.shake(110, 0.006);
      this.typedText = '';
      this.typedDisplay.setText('');
      this._updateCursor();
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
    this.typedDisplay.setText(display);
    this._updateCursor();
  }

  _updateCursor() {
    const b = this.typedDisplay.getBounds();
    this.cursor.x = b.right + 2;
    this.cursor.y = b.centerY;
  }
}
