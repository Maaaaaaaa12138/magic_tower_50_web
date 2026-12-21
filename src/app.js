import { WIDTH, HEIGHT, DIRECTIONS } from './core.js';

const ACTIVE_ITEM_IDS = new Set([18, 20, 21, 22, 23, 24, 25, 26, 30, 31, 32]);
const PASSIVE_ITEM_IDS = new Set([27, 28, 29]);
const DIRECTION_BY_DELTA = new Map([
  ['0,-1', 0],
  ['1,0', 1],
  ['0,1', 2],
  ['-1,0', 3],
]);

const $ = (id) => document.getElementById(id);

export function makeElement(tag, options = {}) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text != null) node.textContent = String(options.text);
  if (options.title) node.title = String(options.title);
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value === false || value == null) continue;
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  if (options.children) {
    for (const child of options.children) {
      if (child == null) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }
  return node;
}

export function makeSprite(name, className = 'pixel-sprite', alt = '') {
  const image = document.createElement('img');
  image.className = className;
  image.alt = alt;
  image.draggable = false;
  image.src = `./assets/classic/${name}.png`;
  return image;
}

function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) return `${hours}时${String(minutes).padStart(2, '0')}分`;
  if (minutes > 0) return `${minutes}分${String(secs).padStart(2, '0')}秒`;
  return `${secs}秒`;
}

function formatSavedAt(timestamp) {
  if (!Number.isFinite(Number(timestamp))) return '';
  return new Date(Number(timestamp)).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function floorLabel(level) {
  return Number(level) === 0 ? '0F' : `${Number(level)}F`;
}

function floorTitle(level) {
  return Number(level) === 0 ? '地下室' : '主塔';
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class GameApp {
  constructor({ core, store, audio, settings, sprites, renderer, modal }) {
    this.core = core;
    this.store = store;
    this.audio = audio;
    this.settings = { ...settings };
    this.sprites = sprites;
    this.renderer = renderer;
    this.modal = modal;
    this.started = false;
    this.currentFloor = core.getFloorLevel();
    this.autoWalkToken = 0;
    this.autoSaveTimer = 0;
    this.toastTimer = 0;
    this.selectedIndex = -1;
    this.pointerStart = null;
    this.logEntries = [];
    this.storageWarned = false;
    this.autosaveState = 'idle';

    this.dom = {
      startScreen: $('start-screen'),
      continueButton: $('btn-continue'),
      newButton: $('btn-new-game'),
      titleSaveButton: $('btn-title-save'),
      continueMeta: $('continue-meta'),
      titleWarning: $('title-warning'),
      floorValue: $('floor-value'),
      floorSub: $('floor-sub'),
      hp: $('stat-hp'),
      attack: $('stat-attack'),
      defence: $('stat-defence'),
      gold: $('stat-gold'),
      yellowKeys: $('count-yellow-key'),
      blueKeys: $('count-blue-key'),
      redKeys: $('count-red-key'),
      swordIcon: $('equipment-sword-icon'),
      swordName: $('equipment-sword-name'),
      shieldIcon: $('equipment-shield-icon'),
      shieldName: $('equipment-shield-name'),
      magicBadge: $('magic-immunity'),
      steps: $('stat-steps'),
      defeated: $('stat-defeated'),
      shops: $('stat-shops'),
      board: $('board-canvas'),
      toast: $('toast'),
      tileInfo: $('tile-info'),
      messageLog: $('message-log'),
      srStatus: $('sr-status'),
      autosaveDot: $('autosave-indicator'),
    };

    this.bindCoreEvents();
    this.bindControls();
    this.renderer.setShowDamage(this.settings.showDamage);
    this.prepareTitleScreen();
  }

  bindCoreEvents() {
    this.core.on('stateChanged', () => this.onStateChanged());
    this.core.on('notice', (text) => this.onNotice(String(text)));
    this.core.on('sound', (name) => this.audio.playSfx(name));
    this.core.on('dialog', (lines) => {
      this.cancelAutoWalk();
      this.modal.showDialog(lines, () => {
        this.core.acknowledgeDialog();
        this.refresh();
      });
    });
    this.core.on('choice', (payload) => {
      this.cancelAutoWalk();
      this.modal.showChoice(payload, (option) => {
        this.core.resolveChoice(payload.context, option);
        this.refresh();
      }, payload.context?.kind === 'shop' ? 'shop-modal' : '');
    });
    this.core.on('monsterBook', (entries) => this.showMonsterBook(entries));
    this.core.on('victory', (summary) => this.showVictory(summary));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.flushAutoSave(true);
    });
    window.addEventListener('pagehide', () => this.flushAutoSave(true));
  }

  bindControls() {
    this.dom.continueButton.addEventListener('click', () => this.continueAutoSave());
    this.dom.newButton.addEventListener('click', () => this.requestNewGame());
    this.dom.titleSaveButton.addEventListener('click', () => this.openSavePanel());
    document.querySelectorAll('[data-toolbar]').forEach((button) => {
      button.addEventListener('click', () => this.handleToolbar(button.dataset.toolbar));
    });
    document.querySelectorAll('[data-move]').forEach((button) => {
      button.addEventListener('click', () => this.manualMove(Number(button.dataset.move)));
    });
    this.dom.board.addEventListener('pointerdown', (event) => {
      if (event.button != null && event.button !== 0) return;
      this.pointerStart = { x: event.clientX, y: event.clientY, time: performance.now() };
    });
    this.dom.board.addEventListener('pointerup', (event) => {
      if (!this.pointerStart) return;
      const start = this.pointerStart;
      this.pointerStart = null;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.hypot(dx, dy) >= 24) {
        if (Math.abs(dx) > Math.abs(dy)) this.manualMove(dx > 0 ? 1 : 3);
        else this.manualMove(dy > 0 ? 2 : 0);
        return;
      }
      const index = this.renderer.indexFromClientPoint(event.clientX, event.clientY);
      if (index >= 0) this.handleBoardClick(index);
    });
    this.dom.board.addEventListener('pointercancel', () => {
      this.pointerStart = null;
    });
    window.addEventListener('keydown', (event) => this.handleKeydown(event));
  }

  prepareTitleScreen() {
    const autoInfo = this.store.getSlotInfo('auto', this.core);
    this.dom.continueButton.hidden = !autoInfo.valid;
    if (autoInfo.valid) {
      const source = autoInfo.backup ? '备份' : '自动档';
      this.dom.continueMeta.textContent = `${source} · 第 ${autoInfo.meta.floor} 层 · ${formatSavedAt(autoInfo.savedAt)}`;
    } else {
      this.dom.continueMeta.textContent = '从第一层开始新的冒险';
    }
    this.dom.titleWarning.hidden = !(autoInfo.corrupt && !autoInfo.valid);
    if (!this.started) this.renderer.draw();
  }

  enterGame() {
    if (this.started) return;
    this.started = true;
    this.dom.startScreen.hidden = true;
    document.body.classList.add('game-started');
    this.renderer.start();
    this.audio.unlock();
    this.refresh();
    this.scheduleAutoSave();
    requestAnimationFrame(() => this.dom.board.focus({ preventScroll: true }));
  }

  continueAutoSave() {
    if (this.started) return;
    const result = this.store.loadAuto(this.core);
    if (!result.ok) {
      this.pushLog(result.error === 'corrupt' ? '自动存档损坏，未读取' : '尚无自动存档', 'warning');
      this.prepareTitleScreen();
      return;
    }
    if (!this.core.loadSnapshot(result.state)) {
      this.pushLog('自动存档校验失败，未读取', 'warning');
      return;
    }
    this.enterGame();
    if (result.recovered) this.showToast('主自动档不可用，已恢复上一次有效备份');
    else this.showToast('已继续上次冒险');
  }

  startFreshGame() {
    this.enterGame();
    this.cancelAutoWalk();
    this.core.resetGame();
    this.selectedIndex = -1;
    this.renderer.setSelected(-1);
    this.pushLog('新的冒险开始了', 'system');
    this.flushAutoSave(false);
    this.refresh();
  }

  requestNewGame() {
    const hasAuto = this.store.getSlotInfo('auto', this.core).valid;
    if (!this.started && !hasAuto) {
      this.startFreshGame();
      return;
    }
    const body = hasAuto
      ? '开始新游戏会从头进入第 1 层。当前自动档会先保留为备份，然后由新进度覆盖。'
      : '从第 1 层开始新的冒险。';
    this.modal.showChoice(
      { title: '开始新游戏', body, options: ['开始新游戏', '取消'] },
      (option) => {
        if (option === 0) this.startFreshGame();
      },
      'confirm-modal',
    );
  }

  handleToolbar(action) {
    if (!this.started) return;
    if (action === 'book') this.openBook();
    else if (action === 'items') this.openItems();
    else if (action === 'save') this.openSavePanel();
    else if (action === 'settings') this.openSettingsPanel();
    else if (action === 'help') this.openHelpPanel();
  }

  handleKeydown(event) {
    if (event.key === 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    if (this.modal.isOpen()) return;
    if (!this.started) {
      if (event.key === 'Enter' && !this.dom.continueButton.hidden) this.continueAutoSave();
      return;
    }
    const key = event.key.toLowerCase();
    const directions = {
      arrowup: 0, w: 0,
      arrowright: 1, d: 1,
      arrowdown: 2, s: 2,
      arrowleft: 3, a: 3,
    };
    if (Object.prototype.hasOwnProperty.call(directions, key)) {
      event.preventDefault();
      this.manualMove(directions[key]);
      return;
    }
    if (key === 'm') {
      event.preventDefault();
      this.openBook();
    } else if (key === 'i') {
      event.preventDefault();
      this.openItems();
    } else if (key === 'escape') {
      this.cancelAutoWalk();
      this.selectedIndex = -1;
      this.renderer.setSelected(-1);
      this.updateTileInfo();
    } else if (key === '?') {
      event.preventDefault();
      this.openHelpPanel();
    }
  }

  manualMove(direction) {
    if (!this.started || this.modal.isOpen() || this.core.gameWon) return;
    if (this.core.activeEvent || this.core.pendingAfterDialog) return;
    this.cancelAutoWalk();
    this.selectedIndex = -1;
    this.renderer.setSelected(-1);
    this.core.move(direction);
  }

  onStateChanged() {
    if (!this.started) {
      this.renderer.requestDraw();
      return;
    }
    this.refresh();
    this.scheduleAutoSave();
  }

  refresh() {
    const hero = this.core.hero;
    const level = this.core.getFloorLevel();
    if (this.currentFloor !== level) {
      this.currentFloor = level;
      this.selectedIndex = -1;
      this.renderer.setSelected(-1);
    }
    this.dom.floorValue.textContent = floorLabel(level);
    this.dom.floorSub.textContent = floorTitle(level);
    this.dom.hp.textContent = String(hero.hp);
    this.dom.attack.textContent = String(hero.attack);
    this.dom.defence.textContent = String(hero.defence);
    this.dom.gold.textContent = String(hero.gold);
    this.dom.yellowKeys.textContent = String(this.core.itemCount(1));
    this.dom.blueKeys.textContent = String(this.core.itemCount(2));
    this.dom.redKeys.textContent = String(this.core.itemCount(3));
    this.dom.steps.textContent = String(this.core.stepsTaken);
    this.dom.defeated.textContent = String(this.core.defeatedMonsters);
    this.dom.shops.textContent = String(this.core.shopPurchases);
    this.updateEquipment(hero);
    this.dom.magicBadge.hidden = !this.core.hasMagicImmunity();
    this.renderer.requestDraw();
    this.updateTileInfo();
    this.prepareTitleScreenMetadata();
  }

  prepareTitleScreenMetadata() {
    if (this.started) return;
    this.prepareTitleScreen();
  }

  updateEquipment(hero) {
    const sword = Number(hero.sword_id) > 0 ? this.core.props[String(hero.sword_id)] : null;
    const shield = Number(hero.shield_id) > 0 ? this.core.props[String(hero.shield_id)] : null;
    if (sword) {
      this.dom.swordIcon.src = `./assets/classic/${sword.spriteId}.png`;
      this.dom.swordIcon.hidden = false;
      this.dom.swordName.textContent = sword.name;
    } else {
      this.dom.swordIcon.hidden = true;
      this.dom.swordName.textContent = '徒手';
    }
    if (shield) {
      this.dom.shieldIcon.src = `./assets/classic/${shield.spriteId}.png`;
      this.dom.shieldIcon.hidden = false;
      this.dom.shieldName.textContent = shield.name;
    } else {
      this.dom.shieldIcon.hidden = true;
      this.dom.shieldName.textContent = '无防具';
    }
  }

  scheduleAutoSave() {
    if (!this.started || !this.core.canSave()) return;
    clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = setTimeout(() => this.flushAutoSave(true), 160);
  }

  flushAutoSave(silent = false) {
    clearTimeout(this.autoSaveTimer);
    if (!this.started || !this.core.canSave()) return false;
    const result = this.store.saveAuto(this.core);
    if (result.ok) {
      this.autosaveState = 'ok';
      this.dom.autosaveDot.dataset.state = 'ok';
      this.dom.autosaveDot.title = '进度已自动保存';
      return true;
    }
    this.autosaveState = 'warning';
    this.dom.autosaveDot.dataset.state = 'warning';
    this.dom.autosaveDot.title = '自动保存不可用';
    if (!silent && !this.storageWarned) {
      this.storageWarned = true;
      const message = result.error === 'quota' ? '浏览器存储空间不足，当前进度尚未写入本地' : '浏览器本地存储不可用，当前仅能继续本局游戏';
      this.showToast(message);
      this.pushLog(message, 'warning');
    }
    return false;
  }

  onNotice(text) {
    this.pushLog(text, text.includes('击败') ? 'battle' : 'notice');
    this.showToast(text);
    this.refresh();
  }

  showToast(text) {
    clearTimeout(this.toastTimer);
    this.dom.toast.textContent = text;
    this.dom.toast.classList.add('visible');
    this.dom.srStatus.textContent = text;
    this.toastTimer = setTimeout(() => this.dom.toast.classList.remove('visible'), 2200);
  }

  pushLog(text, kind = 'notice') {
    const entry = { text: String(text), kind };
    this.logEntries.push(entry);
    if (this.logEntries.length > 8) this.logEntries.shift();
    this.renderLog();
    this.dom.srStatus.textContent = entry.text;
  }

  renderLog() {
    this.dom.messageLog.replaceChildren();
    if (this.logEntries.length === 0) {
      this.dom.messageLog.append(makeElement('li', { className: 'log-empty', text: '进入魔塔后，行动结果会显示在这里。' }));
      return;
    }
    for (const entry of [...this.logEntries].reverse()) {
      this.dom.messageLog.append(makeElement('li', { className: `log-entry log-${entry.kind}`, text: entry.text }));
    }
  }

  isBlockedCell(index) {
    const state = this.core.currentState();
    if (this.core._monsterOwnerAt(index) >= 0) return true;
    for (const layerName of ['building', 'wall', 'lava', 'door', 'stair', 'prop', 'npc', 'event']) {
      if (this.core._visibleCell(state.layers[layerName].cells[index])) return true;
    }
    return false;
  }

  isWalkable(index) {
    return !this.isBlockedCell(index);
  }

  directionToward(from, to) {
    const fx = from % WIDTH;
    const fy = Math.floor(from / WIDTH);
    const tx = to % WIDTH;
    const ty = Math.floor(to / WIDTH);
    return DIRECTION_BY_DELTA.get(`${tx - fx},${ty - fy}`) ?? -1;
  }

  findPath(start, target) {
    const queue = [start];
    let head = 0;
    const previous = new Map([[start, -1]]);
    const previousDirection = new Map();
    while (head < queue.length) {
      const current = queue[head];
      head += 1;
      if (current === target) break;
      for (let direction = 0; direction < DIRECTIONS.length; direction += 1) {
        const [dx, dy] = DIRECTIONS[direction];
        const x = (current % WIDTH) + dx;
        const y = Math.floor(current / WIDTH) + dy;
        if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) continue;
        const next = y * WIDTH + x;
        if (previous.has(next)) continue;
        if (next !== target && !this.isWalkable(next)) continue;
        if (next === target && !this.isWalkable(target)) continue;
        previous.set(next, current);
        previousDirection.set(next, direction);
        queue.push(next);
      }
    }
    if (!previous.has(target)) return null;
    const reversed = [];
    let cursor = target;
    while (cursor !== start) {
      reversed.push(previousDirection.get(cursor));
      cursor = previous.get(cursor);
    }
    return reversed.reverse();
  }

  findPathBeside(target) {
    const hero = this.core.getHeroIndex();
    let best = null;
    const tx = target % WIDTH;
    const ty = Math.floor(target / WIDTH);
    for (const [dx, dy] of DIRECTIONS) {
      const x = tx + dx;
      const y = ty + dy;
      if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) continue;
      const candidate = y * WIDTH + x;
      if (!this.isWalkable(candidate)) continue;
      const route = candidate === hero ? [] : this.findPath(hero, candidate);
      if (route && (best == null || route.length < best.length)) best = route;
    }
    return best;
  }

  handleBoardClick(index) {
    if (!this.started || this.modal.isOpen() || this.core.gameWon) return;
    if (this.core.activeEvent || this.core.pendingAfterDialog || this.core.eventWaitingForMonster) return;
    this.cancelAutoWalk();
    this.selectedIndex = index;
    this.renderer.setSelected(index);
    this.updateTileInfo();
    const hero = this.core.getHeroIndex();
    if (index === hero) return;
    if (this.isBlockedCell(index)) {
      const direction = this.directionToward(hero, index);
      if (direction >= 0) {
        this.core.move(direction);
        return;
      }
      const route = this.findPathBeside(index);
      if (!route || route.length === 0) {
        this.showToast('无法到达这个目标附近');
        return;
      }
      this.walkPath(route, `已靠近目标；再次点击即可交互`);
      return;
    }
    const route = this.findPath(hero, index);
    if (!route) {
      this.showToast('无法到达该位置');
      return;
    }
    if (route.length > 0) this.walkPath(route);
  }

  cancelAutoWalk() {
    this.autoWalkToken += 1;
  }

  async walkPath(route, completionMessage = '') {
    const token = this.autoWalkToken;
    for (const direction of route) {
      if (token !== this.autoWalkToken) return;
      if (!this.started || this.modal.isOpen() || this.core.gameWon) return;
      if (this.core.activeEvent || this.core.pendingAfterDialog || this.core.eventWaitingForMonster) return;
      await delay(52);
      if (token !== this.autoWalkToken) return;
      if (this.modal.isOpen()) return;
      const beforeFloor = this.core.getFloorLevel();
      const moved = this.core.move(direction);
      if (this.core.getFloorLevel() !== beforeFloor || !moved) return;
      if (this.modal.isOpen()) return;
    }
    if (token === this.autoWalkToken && completionMessage) this.showToast(completionMessage);
  }

  updateTileInfo() {
    if (this.selectedIndex < 0) {
      this.dom.tileInfo.textContent = '点击空地自动寻路；点击相邻目标进行交互。怪物伤害始终显示在右下角。';
      return;
    }
    const index = this.selectedIndex;
    const state = this.core.currentState();
    const monsterOwner = this.core._monsterOwnerAt(index);
    if (monsterOwner >= 0) {
      const cell = this.core._visibleCell(state.layers.monster.cells[monsterOwner]);
      if (cell) {
        const info = this.core.getMonsterStats(cell);
        const damage = this.core.predictedDamage(Number(cell.id), cell);
        const damageText = damage < 0 ? '无法破防' : `预计损失 ${damage} 生命`;
        this.dom.tileInfo.textContent = `${info.name} · 生命 ${info.hp} · 攻 ${info.attack} · 防 ${info.defence} · ${damageText}`;
        return;
      }
    }
    const prop = this.core._visibleCell(state.layers.prop.cells[index]);
    if (prop) {
      const info = this.core.props[String(prop.id)] ?? {};
      this.dom.tileInfo.textContent = `${info.name ?? '道具'}：${info.desc ?? ''}`;
      return;
    }
    const npc = this.core._visibleCell(state.layers.npc.cells[index]);
    if (npc) {
      const info = this.core.npcs[String(npc.id)] ?? {};
      this.dom.tileInfo.textContent = `${info.desc ?? '人物'}${info.value ? ' · 可交易' : ''}`;
      return;
    }
    const door = this.core._visibleCell(state.layers.door.cells[index]);
    if (door) {
      const info = this.core.doors[String(door.id)] ?? {};
      this.dom.tileInfo.textContent = `${info.desc ?? '门'} · 触碰时自动开启`;
      return;
    }
    if (this.core._visibleCell(state.layers.building.cells[index])) {
      this.dom.tileInfo.textContent = '能力祭坛 · 用金币提升生命、攻击或防御';
      return;
    }
    if (this.core._visibleCell(state.layers.stair.cells[index])) {
      this.dom.tileInfo.textContent = '楼梯 · 触碰后切换楼层';
      return;
    }
    if (this.core._visibleCell(state.layers.event.cells[index])) {
      this.dom.tileInfo.textContent = '机关或事件 · 触碰后触发';
      return;
    }
    if (this.core._visibleCell(state.layers.lava.cells[index])) {
      this.dom.tileInfo.textContent = '熔岩 · 无法通行';
      return;
    }
    if (this.core._visibleCell(state.layers.wall.cells[index])) {
      this.dom.tileInfo.textContent = '墙壁 · 某些暗墙、机关墙可以被发现或破坏';
      return;
    }
    this.dom.tileInfo.textContent = `第 ${Math.floor(index / WIDTH) + 1} 行，第 ${(index % WIDTH) + 1} 列 · 空地`;
  }

  openBook() {
    if (this.core.itemCount(18) <= 0) {
      this.showToast('尚未获得怪物手册');
      return;
    }
    this.core.requestMonsterBook();
  }

  showMonsterBook(entries) {
    const content = makeElement('div', { className: 'book-list' });
    if (entries.length === 0) {
      content.append(makeElement('p', { className: 'panel-message', text: '本层已无怪物。' }));
    }
    for (const entry of entries) {
      const damageText = entry.damage < 0 ? '无法破防' : `损失 ${entry.damage}`;
      const row = makeElement('div', {
        className: 'book-row',
        children: [
          makeSprite(entry.sprite, 'pixel-sprite book-sprite', entry.name),
          makeElement('div', {
            className: 'book-copy',
            children: [
              makeElement('strong', { text: entry.name }),
              makeElement('span', { text: `HP ${entry.hp} · 攻 ${entry.attack} · 防 ${entry.defence} · 金 ${entry.gold}` }),
            ],
          }),
          makeElement('span', { className: `damage-pill ${entry.damage < 0 ? 'danger' : ''}`, text: damageText }),
        ],
      });
      content.append(row);
    }
    this.modal.showPanel({
      title: `怪物手册 · 第 ${this.core.getFloorLevel()} 层`,
      content,
      dismissible: true,
    });
  }

  openItems() {
    const ids = [];
    for (let id = 20; id <= 32; id += 1) {
      if (this.core.itemCount(id) > 0) ids.push(id);
    }
    if (ids.length === 0) {
      this.showToast('暂无可查看或使用的道具');
      return;
    }
    const grid = makeElement('div', { className: 'item-grid' });
    for (const id of ids) {
      const info = this.core.props[String(id)] ?? {};
      const count = this.core.itemCount(id);
      const active = ACTIVE_ITEM_IDS.has(id);
      const passive = PASSIVE_ITEM_IDS.has(id);
      const button = makeElement('button', {
        className: 'btn btn-small',
        text: active ? '使用' : passive ? '被动生效' : '持有',
        attrs: { type: 'button', disabled: !active },
      });
      if (active) {
        button.addEventListener('click', () => {
          this.modal.dismiss();
          this.core.useProp(id);
          this.refresh();
        });
      }
      const card = makeElement('article', {
        className: `item-card${active ? '' : ' passive'}`,
        children: [
          makeSprite(info.spriteId ?? `prop${id}`, 'pixel-sprite item-sprite', info.name ?? ''),
          makeElement('div', {
            className: 'item-copy',
            children: [
              makeElement('div', {
                className: 'item-heading',
                children: [
                  makeElement('strong', { text: info.name ?? `道具 ${id}` }),
                  makeElement('span', { className: 'item-count', text: `×${count}` }),
                ],
              }),
              makeElement('p', { text: info.desc ?? '' }),
              button,
            ],
          }),
        ],
      });
      grid.append(card);
    }
    this.modal.showPanel({
      title: '道具袋',
      content: grid,
      dismissible: true,
    });
  }

  openSavePanel(message = '', isError = false) {
    const autoInfo = this.store.getSlotInfo('auto', this.core);
    const rows = makeElement('div', { className: 'save-list' });
    if (message) rows.append(makeElement('div', { className: `panel-message ${isError ? 'error' : 'success'}`, text: message }));

    const makeRow = (kind, title, info, canSave) => {
      if (info.valid && info.backup) title += '（备份）';
      const titleWrap = makeElement('div', {
        className: 'save-title',
        children: [
          makeElement('strong', { text: title }),
          makeElement('span', {
            className: 'save-time',
            text: info.valid ? formatSavedAt(info.savedAt) : info.corrupt ? '数据损坏' : '空存档',
          }),
        ],
      });
      const metaText = info.valid
        ? `第 ${info.meta.floor} 层 · HP ${info.meta.hp} · 攻 ${info.meta.attack} · 防 ${info.meta.defence} · 用时 ${formatDuration(info.meta.playedSeconds)}`
        : info.corrupt
          ? '该档位存在但校验失败，读取不会覆盖它'
          : '尚未保存进度';
      const actions = makeElement('div', { className: 'save-actions' });
      if (canSave) {
        const saveButton = makeElement('button', {
          type: 'button',
          className: 'btn btn-small',
          text: info.valid ? '覆盖保存' : '保存',
        });
        saveButton.type = 'button';
        saveButton.addEventListener('click', () => {
          if (info.valid && kind !== 'auto') {
            const ok = window.confirm(`确定覆盖${title}吗？`);
            if (!ok) return;
          }
          const result = this.store.saveSlot(kind, this.core);
          if (result.ok) {
            this.pushLog(`已保存到${title}`, 'system');
            this.openSavePanel(`已保存到${title}`);
          } else {
            const errorText = result.error === 'busy' ? '剧情或对话进行中，暂时不能保存' : result.error === 'quota' ? '浏览器存储空间不足，保存失败' : '本地存储不可用，保存失败';
            this.openSavePanel(errorText, true);
          }
        });
        actions.append(saveButton);
      }
      const loadButton = makeElement('button', {
        type: 'button',
        className: 'btn btn-small btn-primary',
        text: kind === 'auto' && info.backup ? '读取备份' : '读取',
      });
      loadButton.type = 'button';
      loadButton.disabled = !info.valid;
      loadButton.addEventListener('click', () => this.loadIntoGame(kind));
      actions.append(loadButton);
      if (kind !== 'auto' && info.exists) {
        const deleteButton = makeElement('button', {
          type: 'button',
          className: 'btn btn-small btn-danger',
          text: '删除',
        });
        deleteButton.type = 'button';
        deleteButton.addEventListener('click', () => {
          if (!window.confirm(`确定删除${title}吗？`)) return;
          this.store.deleteSlot(kind);
          this.pushLog(`已删除${title}`, 'system');
          this.openSavePanel(`已删除${title}`);
        });
        actions.append(deleteButton);
      }
      return makeElement('article', {
        className: `save-row${info.valid ? '' : ' empty'}`,
        children: [
          titleWrap,
          makeElement('p', { className: 'save-meta', text: metaText }),
          actions,
        ],
      });
    };

    rows.append(makeRow('auto', '自动存档', autoInfo, false));
    for (let slot = 1; slot <= 3; slot += 1) {
      const info = this.store.getSlotInfo(slot, this.core);
      rows.append(makeRow(slot, `手动存档 ${slot}`, info, this.started));
    }
    rows.append(
      makeElement('p', {
        className: 'save-note',
        text: '自动档在每次行动结算后保存；读取手动档前，当前自动档会先记录。清理浏览器数据、切换浏览器或域名都会让本地存档不可见。',
      }),
    );
    this.modal.showPanel({
      title: '存档',
      content: rows,
      dismissible: true,
    });
  }

  loadIntoGame(kind) {
    if (this.started && kind !== 'auto') this.flushAutoSave(true);
    const result = kind === 'auto' ? this.store.loadAuto(this.core) : this.store.loadSlot(kind, this.core);
    if (!result.ok) {
      const text = result.error === 'corrupt' ? '该存档已损坏或版本不兼容' : result.error === 'empty' ? '该档位为空' : '读取失败';
      this.openSavePanel(text, true);
      return;
    }
    if (!this.core.loadSnapshot(result.state)) {
      this.openSavePanel('存档内容未通过校验，未覆盖当前进度', true);
      return;
    }
    this.modal.dismiss();
    this.cancelAutoWalk();
    this.selectedIndex = -1;
    this.renderer.setSelected(-1);
    if (!this.started) this.enterGame();
    this.pushLog(`已读取${kind === 'auto' ? '自动存档' : `手动存档 ${kind}`}`, 'system');
    this.showToast(result.recovered ? '主自动档不可用，已从备份恢复' : '读取完成');
    this.flushAutoSave(true);
    this.refresh();
  }

  openSettingsPanel() {
    const content = makeElement('div', { className: 'settings-grid' });
    const addToggle = (key, label, hint) => {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = Boolean(this.settings[key]);
      input.id = `setting-${key}`;
      input.addEventListener('change', () => {
        this.settings[key] = input.checked;
        this.applySettings();
      });
      const row = makeElement('label', {
        className: 'setting-row',
        attrs: { for: input.id },
        children: [
          makeElement('span', { children: [makeElement('strong', { text: label }), makeElement('small', { text: hint })] }),
          input,
        ],
      });
      content.append(row);
    };
    const addRange = (key, label) => {
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '100';
      input.step = '1';
      input.value = String(Math.round(Number(this.settings[key]) * 100));
      input.id = `setting-${key}`;
      const value = makeElement('output', { text: `${input.value}%` });
      input.addEventListener('input', () => {
        value.textContent = `${input.value}%`;
        this.settings[key] = Number(input.value) / 100;
        this.applySettings();
      });
      const row = makeElement('label', {
        className: 'setting-row range-row',
        attrs: { for: input.id },
        children: [makeElement('strong', { text: label }), input, value],
      });
      content.append(row);
    };
    addToggle('musicEnabled', '背景音乐', '原版音乐循环播放，切换页面时自动暂停');
    addRange('musicVolume', '音乐音量');
    addToggle('sfxEnabled', '战斗与交互音效', '攻击、受击、开门、拾取等原版音效');
    addRange('sfxVolume', '音效音量');
    addToggle('showDamage', '棋盘伤害数字', '在每只怪物右下角显示预计生命损失');
    const utility = makeElement('div', { className: 'settings-utilities' });
    const credits = makeElement('button', { type: 'button', className: 'btn btn-small', text: '素材来源与许可' });
    credits.addEventListener('click', () => this.openCreditsPanel());
    const restart = makeElement('button', { type: 'button', className: 'btn btn-small btn-danger', text: '重新开始' });
    restart.addEventListener('click', () => this.requestNewGame());
    utility.append(credits, restart);
    content.append(utility);
    this.modal.showPanel({
      title: '设置',
      content,
      dismissible: true,
    });
  }

  applySettings() {
    const result = this.store.saveSettings(this.settings);
    this.settings = { ...result.settings };
    this.audio.applySettings(this.settings);
    this.renderer.setShowDamage(this.settings.showDamage);
    if (!result.ok && !this.storageWarned) {
      this.storageWarned = true;
      this.showToast('设置已在本局生效，但浏览器不允许持久保存');
    }
  }

  openHelpPanel() {
    const content = makeElement('div', {
      className: 'help-copy',
      children: [
        makeElement('h3', { text: '移动与交互' }),
        makeElement('p', { text: '方向键或 WASD 单步移动；手机点按棋盘下方方向键。点按空地会按最短路径行走，遇到门、怪物、NPC、楼梯和道具会停下。' }),
        makeElement('p', { text: '相邻目标可再次点按直接交互；方向键撞上目标也会立即触发。怪物右下角数字是预计损失生命，∞ 表示无法破防。' }),
        makeElement('h3', { text: '常用功能' }),
        makeElement('p', { text: 'M 打开怪物手册（需要先获得手册），I 打开道具袋，点击“存档”可管理自动档和 3 个手动档位。' }),
        makeElement('h3', { text: '既定规则' }),
        makeElement('p', { text: '本版完整保留原版 0F–50F 数据与机制：勇者先手、确定性伤害计算、按楼层成长的药水与宝石、共享涨价商店、暗墙与特殊机关。' }),
      ],
    });
    this.modal.showPanel({ title: '操作说明', content, dismissible: true });
  }

  openCreditsPanel() {
    const link = (href, label) => makeElement('a', { text: label, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } });
    const content = makeElement('div', {
      className: 'credits-copy',
      children: [
        makeElement('p', { text: '游戏地图、数值、原始对白、经典像素图片与 7 个原版音效来自以下 MIT 许可归档的固定提交：' }),
        makeElement('p', { children: [link('https://github.com/yunny0/magic-tower-50-remaster', 'yunny0/magic-tower-50-remaster'), ' @ 4a1ccc5'] }),
        makeElement('p', { children: [link('https://github.com/tacthgin/MagicTower', 'tacthgin/MagicTower'), ' @ 651515b'] }),
        makeElement('p', { text: '背景音乐来自 BSD-3-Clause 许可的 HTML5 魔塔样板固定提交：' }),
        makeElement('p', { children: [link('https://github.com/ckcz123/mota-js', 'ckcz123/mota-js'), ' @ 3efb548'] }),
        makeElement('p', { text: '逐文件来源、提交号和 SHA-256 记录在工程根目录 SOURCE_MANIFEST.json；完整许可证位于 licenses/ 目录。页面不把这些外部站点作为运行期依赖。' }),
      ],
    });
    this.modal.showPanel({ title: '素材来源与许可', content, dismissible: true });
  }

  showVictory(summary) {
    this.cancelAutoWalk();
    this.flushAutoSave(true);
    const content = makeElement('div', {
      className: 'victory-copy',
      children: [
        makeElement('div', {
          className: 'victory-stats',
          children: [
            makeElement('span', { text: `通关楼层 ${floorLabel(summary.floor)}` }),
            makeElement('span', { text: `生命 ${summary.hp}` }),
            makeElement('span', { text: `攻击 ${summary.attack}` }),
            makeElement('span', { text: `防御 ${summary.defence}` }),
            makeElement('span', { text: `击败 ${summary.defeated}` }),
            makeElement('span', { text: `步数 ${summary.steps}` }),
          ],
        }),
        makeElement('p', { text: '真魔王倒下了，魔塔的机关停止运转。经典 50 层旅程完成。' }),
      ],
    });
    this.modal.showPanel({
      title: '通关完成',
      content,
      actions: [
        { label: '继续查看', onClick: () => this.modal.dismiss() },
        { label: '重新开始', variant: 'primary', onClick: () => this.requestNewGame() },
      ],
      dismissible: true,
      className: 'victory-modal',
    });
  }
}
