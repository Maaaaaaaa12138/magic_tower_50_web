import { WIDTH, HEIGHT } from './core.js';

const CELL_PIXELS = 64;
const CANVAS_SIZE = CELL_PIXELS * WIDTH;
const ANIMATED_LAYERS = new Set(['building', 'lava', 'monster', 'npc']);
const DIRECTION_NAMES = ['up', 'right', 'down', 'left'];

export class SpriteBank {
  constructor(names) {
    this.known = new Set(names);
    this.images = new Map();
    this.pending = new Map();
  }

  load(name) {
    if (!this.known.has(name)) return null;
    if (this.images.has(name)) return this.images.get(name);
    if (this.pending.has(name)) return this.pending.get(name);
    const image = new Image();
    image.decoding = 'async';
    const promise = new Promise((resolve) => {
      image.addEventListener('load', () => resolve(image), { once: true });
      image.addEventListener('error', () => resolve(null), { once: true });
    });
    this.images.set(name, image);
    this.pending.set(name, promise);
    image.src = `./assets/classic/${name}.png`;
    return image;
  }

  async preload() {
    await Promise.all([...this.known].map((name) => this.pending.get(name) ?? this.load(name)));
  }

  get(name) {
    const image = this.images.get(name) ?? this.load(name);
    if (image && image.complete && image.naturalWidth > 0) return image;
    return null;
  }

  has(name) {
    return this.known.has(name);
  }
}

export class BoardRenderer {
  constructor(canvas, core, sprites, options = {}) {
    this.canvas = canvas;
    this.core = core;
    this.sprites = sprites;
    this.showDamage = options.showDamage !== false;
    this.selectedIndex = -1;
    this.animationFrame = 0;
    this.lastFrameAt = 0;
    this.dirty = true;
    this.running = false;
    this.raf = 0;
    canvas.width = CANVAS_SIZE;
    canvas.height = CANVAS_SIZE;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.ctx.imageSmoothingEnabled = false;
  }

  setShowDamage(showDamage) {
    this.showDamage = Boolean(showDamage);
    this.requestDraw();
  }

  setSelected(index) {
    this.selectedIndex = index;
    this.requestDraw();
  }

  requestDraw() {
    this.dirty = true;
  }

  start() {
    if (this.running) return;
    this.running = true;
    const tick = (timestamp) => {
      if (!this.running) return;
      if (!this.lastFrameAt) this.lastFrameAt = timestamp;
      if (timestamp - this.lastFrameAt >= 320) {
        this.lastFrameAt = timestamp;
        this.animationFrame = 1 - this.animationFrame;
        this.dirty = true;
      }
      if (this.dirty) {
        this.dirty = false;
        this.draw();
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  _animatedSprite(sprite, layerName) {
    if (!sprite.endsWith('_0') || !ANIMATED_LAYERS.has(layerName)) return sprite;
    const candidate = `${sprite.slice(0, -1)}${this.animationFrame}`;
    return this.sprites.has(candidate) ? candidate : sprite;
  }

  _drawSprite(spriteName, x, y, width, height) {
    const image = this.sprites.get(spriteName);
    if (image) {
      this.ctx.drawImage(image, x, y, width, height);
      return;
    }
    this.ctx.fillStyle = '#25313e';
    this.ctx.fillRect(x + 2, y + 2, width - 4, height - 4);
    this.ctx.fillStyle = '#7f91a3';
    this.ctx.font = '600 16px ui-monospace, monospace';
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';
    this.ctx.fillText(spriteName.slice(0, 2), x + width / 2, y + height / 2);
  }

  _drawDamage(index, cell) {
    if (!this.showDamage) return;
    const damage = this.core.predictedDamage(Number(cell.id), cell);
    const label = damage < 0 ? '∞' : String(damage);
    const ctx = this.ctx;
    ctx.font = '700 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    const metrics = ctx.measureText(label);
    const x = (index % WIDTH) * CELL_PIXELS + CELL_PIXELS - 7;
    const y = Math.floor(index / WIDTH) * CELL_PIXELS + CELL_PIXELS - 5;
    const boxWidth = metrics.width + 8;
    ctx.fillStyle = 'rgba(9, 12, 17, 0.86)';
    ctx.fillRect(x - boxWidth + 2, y - 19, boxWidth, 21);
    ctx.fillStyle = damage < 0 ? '#ff8b7b' : '#ffd166';
    ctx.fillText(label, x, y);
  }

  draw() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0f151d';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    const state = this.core.currentState();
    const layers = state.layers;

    for (const layerName of this.core.getRenderLayers()) {
      const cells = layers[layerName].cells;
      for (let index = 0; index < cells.length; index += 1) {
        const cell = cells[index];
        if (!cell || cell.hidden) continue;
        const sprite = this._animatedSprite(String(cell.sprite ?? ''), layerName);
        if (!sprite) continue;
        if (Array.isArray(cell.occupied)) {
          const drawIndex = Number(cell.draw_index ?? index);
          const tileX = drawIndex % WIDTH;
          const tileY = Math.floor(drawIndex / WIDTH);
          this._drawSprite(sprite, tileX * CELL_PIXELS, (tileY - 2) * CELL_PIXELS, CELL_PIXELS * 3, CELL_PIXELS * 3);
        } else {
          const x = (index % WIDTH) * CELL_PIXELS;
          const y = Math.floor(index / WIDTH) * CELL_PIXELS;
          this._drawSprite(sprite, x, y, CELL_PIXELS, CELL_PIXELS);
          if (layerName === 'monster') this._drawDamage(index, cell);
        }
      }
    }

    const heroIndex = this.core.getHeroIndex();
    const direction = DIRECTION_NAMES[Number(this.core.hero.direction) % 4] ?? 'down';
    const heroSprite = `player_${direction}_${1 + this.animationFrame}`;
    const heroX = (heroIndex % WIDTH) * CELL_PIXELS;
    const heroY = Math.floor(heroIndex / WIDTH) * CELL_PIXELS;
    this._drawSprite(heroSprite, heroX, heroY, CELL_PIXELS, CELL_PIXELS);

    if (this.selectedIndex >= 0 && this.selectedIndex < WIDTH * HEIGHT) {
      const sx = (this.selectedIndex % WIDTH) * CELL_PIXELS;
      const sy = Math.floor(this.selectedIndex / WIDTH) * CELL_PIXELS;
      ctx.strokeStyle = '#6ee7d0';
      ctx.lineWidth = 4;
      ctx.strokeRect(sx + 4, sy + 4, CELL_PIXELS - 8, CELL_PIXELS - 8);
    }

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1;
    for (let i = 1; i < WIDTH; i += 1) {
      const p = i * CELL_PIXELS + 0.5;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, CANVAS_SIZE);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(CANVAS_SIZE, p);
      ctx.stroke();
    }
    ctx.strokeStyle = '#a9823e';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, CANVAS_SIZE - 3, CANVAS_SIZE - 3);
  }

  indexFromClientPoint(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return -1;
    const x = Math.floor(((clientX - rect.left) / rect.width) * WIDTH);
    const y = Math.floor(((clientY - rect.top) / rect.height) * HEIGHT);
    if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return -1;
    return y * WIDTH + x;
  }
}
