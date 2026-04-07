export class BootScene extends Phaser.Scene {
  constructor() {
    super({ key: 'BootScene' });
  }

  preload() {
    // Loading bar background
    const barBg = this.add.rectangle(240, 427, 300, 20, 0x333355);
    const bar = this.add.rectangle(90, 427, 0, 20, 0x6c63ff);

    this.load.on('progress', (value) => {
      bar.width = 300 * value;
      bar.x = 90 + (300 * value) / 2;
    });

    this.load.on('complete', () => {
      this.scene.start('GameScene');
    });

    // Placeholder assets (generated via graphics, no files needed)
  }

  create() {
    this.scene.start('GameScene');
  }
}
