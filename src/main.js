import { loadDatasets } from './data-loader.js';
import { GameCore } from './core.js';
import { SaveStore } from './storage.js';
import { AudioManager } from './audio.js';
import { SpriteBank, BoardRenderer } from './renderer.js';
import { ModalManager } from './modal.js';
import { GameApp } from './app.js';

async function boot() {
  const startScreen = document.getElementById('start-screen');
  try {
    const [datasets, manifestResponse] = await Promise.all([
      loadDatasets('./data'),
      fetch('./data/asset-manifest.json'),
    ]);
    if (!manifestResponse.ok) throw new Error(`无法加载素材索引: ${manifestResponse.status}`);
    const assetManifest = await manifestResponse.json();
    const sprites = new SpriteBank(assetManifest.classic ?? []);
    await sprites.preload();

    const core = new GameCore(datasets);
    const store = new SaveStore();
    const settings = store.loadSettings();
    const audio = new AudioManager(settings);
    const canvas = document.getElementById('board-canvas');
    const renderer = new BoardRenderer(canvas, core, sprites, { showDamage: settings.showDamage });
    const modal = new ModalManager({
      root: document.getElementById('modal-root'),
      card: document.getElementById('modal-card'),
      title: document.getElementById('modal-title'),
      body: document.getElementById('modal-body'),
      actions: document.getElementById('modal-actions'),
      closeButton: document.getElementById('modal-close'),
    });
    const app = new GameApp({ core, store, audio, settings, sprites, renderer, modal });

    document.querySelectorAll('#start-screen button').forEach((button) => {
      button.disabled = false;
    });

    window.__MUOTA__ = {
      app,
      core,
      store,
      audio,
      renderer,
      sprites,
      datasets,
      modal,
    };

    window.addEventListener('pointerdown', () => {
      if (app.started) audio.unlock();
    }, { passive: true });

    window.addEventListener('error', (event) => {
      console.error('魔塔运行时错误', event.error ?? event.message);
    });
    window.addEventListener('unhandledrejection', (event) => {
      console.error('魔塔未处理异步错误', event.reason);
    });
  } catch (error) {
    console.error(error);
    startScreen.replaceChildren();
    const panel = document.createElement('section');
    panel.className = 'start-panel boot-error';
    const title = document.createElement('h1');
    title.textContent = '载入失败';
    const text = document.createElement('p');
    text.textContent = `无法载入游戏数据或原版资源：${error?.message ?? error}`;
    const hint = document.createElement('p');
    hint.textContent = '请确认当前目录通过 HTTP 静态服务器打开，而不是直接双击 index.html。';
    panel.append(title, text, hint);
    startScreen.append(panel);
  }
}

boot();
