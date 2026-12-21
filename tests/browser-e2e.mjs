import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { replayClassicRoute } from './replay-classic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:4173/';
const VERIFY_DIR = path.join(ROOT, 'verification');
fs.mkdirSync(VERIFY_DIR, { recursive: true });

async function loadPlaywright() {
  const moduleName = process.env.PLAYWRIGHT_CORE || 'playwright-core';
  try {
    return await import(moduleName);
  } catch (error) {
    throw new Error(
      `无法加载 playwright-core。请先运行 npm install，或通过 PLAYWRIGHT_CORE 指定已安装模块。原始错误：${error.message}`,
    );
  }
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('找不到 Chrome/Chromium，请设置 CHROME_PATH');
  return found;
}

const checks = [];
function record(name, details = '') {
  checks.push({ name, ok: true, details });
  console.log(`✓ ${name}${details ? ` — ${details}` : ''}`);
}

function watchPage(page) {
  const errors = [];
  const badResponses = [];
  const externalRequests = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on('request', (request) => {
    const url = request.url();
    if (/^https?:/i.test(url) && !url.startsWith(new URL(BASE_URL).origin)) externalRequests.push(url);
  });
  return {
    assertClean(label) {
      assert.deepEqual(errors, [], `${label} 出现运行时错误`);
      assert.deepEqual(badResponses, [], `${label} 出现失败资源`);
      assert.deepEqual(externalRequests, [], `${label} 出现运行期外部请求`);
    },
  };
}

async function startFreshGame(page) {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__MUOTA__));
  await page.click('#btn-new-game');
  await page.waitForFunction(() => window.__MUOTA__.app.started === true);
  await page.waitForTimeout(250);
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({
  headless: true,
  executablePath: findChrome(),
  args: ['--no-sandbox'],
});

try {
  // Desktop flows
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
  });
  const desktop = await desktopContext.newPage();
  const desktopWatch = watchPage(desktop);
  await desktop.goto(BASE_URL, { waitUntil: 'networkidle' });
  await desktop.waitForFunction(() => Boolean(window.__MUOTA__));

  const boot = await desktop.evaluate(() => {
    const images = [...window.__MUOTA__.sprites.images.values()];
    return {
      title: document.title,
      newDisabled: document.querySelector('#btn-new-game').disabled,
      spriteCount: images.length,
      brokenSprites: images.filter((image) => !image.complete || image.naturalWidth === 0).length,
      canvasSize: [document.querySelector('#board-canvas').width, document.querySelector('#board-canvas').height],
      repoHref: document.querySelector('a.tool-repo')?.href,
      repoTarget: document.querySelector('a.tool-repo')?.target,
      repoRel: document.querySelector('a.tool-repo')?.rel,
    };
  });
  assert.equal(boot.title, '魔塔 50 层 · 经典原版素材版');
  assert.equal(boot.newDisabled, false);
  assert.equal(boot.spriteCount, 155);
  assert.equal(boot.brokenSprites, 0);
  assert.deepEqual(boot.canvasSize, [704, 704]);
  assert.equal(boot.repoHref, 'https://github.com/Maaaaaaaa12138/magic_tower_50_web');
  assert.equal(boot.repoTarget, '_blank');
  assert.match(boot.repoRel, /noopener/);
  assert.match(boot.repoRel, /noreferrer/);
  record('标题页、代码仓库链接与 155 张原版像素资源载入', `${boot.spriteCount} sprites`);

  await desktop.click('#btn-new-game');
  await desktop.waitForFunction(() => window.__MUOTA__.app.started === true);
  await desktop.waitForTimeout(650);
  const audio = await desktop.evaluate(() => ({
    started: window.__MUOTA__.audio.started,
    paused: window.__MUOTA__.audio.bgm.paused,
    currentTime: window.__MUOTA__.audio.bgm.currentTime,
  }));
  assert.equal(audio.started, true);
  assert.equal(audio.paused, false);
  assert.ok(audio.currentTime > 0.1, 'BGM should advance after entering the game through a click');
  record('点击开始后背景音乐解锁并播放', `currentTime=${audio.currentTime.toFixed(2)}s`);

  await desktop.keyboard.press('ArrowUp');
  await desktop.waitForTimeout(280);
  const moveState = await desktop.evaluate(() => ({
    index: window.__MUOTA__.core.getHeroIndex(),
    steps: window.__MUOTA__.core.stepsTaken,
    hudSteps: document.querySelector('#stat-steps').textContent,
    hasAuto: Boolean(localStorage.getItem('muota50:v1:auto')),
  }));
  assert.equal(moveState.index, 104);
  assert.equal(moveState.steps, 1);
  assert.equal(moveState.hudSteps, '1');
  assert.equal(moveState.hasAuto, true);
  record('键盘移动、HUD 同步与自动存档', 'ArrowUp -> index 104');

  const canvasBox = await desktop.locator('#board-canvas').boundingBox();
  const tilePoint = (index) => ({
    x: canvasBox.x + ((index % 11) + 0.5) * (canvasBox.width / 11),
    y: canvasBox.y + (Math.floor(index / 11) + 0.5) * (canvasBox.height / 11),
  });
  const keyPoint = tilePoint(103);
  await desktop.mouse.click(keyPoint.x, keyPoint.y);
  await desktop.waitForTimeout(180);
  const pickup = await desktop.evaluate(() => ({
    index: window.__MUOTA__.core.getHeroIndex(),
    keys: window.__MUOTA__.core.itemCount(1),
    hudKeys: document.querySelector('#count-yellow-key').textContent,
    toast: document.querySelector('#toast').textContent,
    sfx: [...window.__MUOTA__.audio.sfxPools.keys()],
  }));
  assert.equal(pickup.index, 103);
  assert.equal(pickup.keys, 1);
  assert.equal(pickup.hudKeys, '1');
  assert.equal(pickup.toast, '获得 黄色钥匙');
  assert.ok(pickup.sfx.includes('eat'), 'pickup should initialize and play the eat effect');
  record('相邻目标点击交互、原版音效与拾取提示', 'yellow key +1');

  const routeTarget = await desktop.evaluate(() => {
    const app = window.__MUOTA__.app;
    const hero = window.__MUOTA__.core.getHeroIndex();
    for (let index = 0; index < 121; index += 1) {
      if (!app.isWalkable(index)) continue;
      const route = app.findPath(hero, index);
      if (route && route.length >= 3) return { index, length: route.length };
    }
    return null;
  });
  assert.ok(routeTarget, 'there should be a walkable tile at least three steps away');
  const routePoint = tilePoint(routeTarget.index);
  await desktop.mouse.click(routePoint.x, routePoint.y);
  await desktop.waitForTimeout(routeTarget.length * 60 + 220);
  assert.equal(await desktop.evaluate(() => window.__MUOTA__.core.getHeroIndex()), routeTarget.index);
  await desktop.keyboard.press('Escape');
  record('点击空地按最短路径自动寻路', `${routeTarget.length} steps`);
  await desktop.waitForTimeout(220);
  await desktop.screenshot({ path: path.join(VERIFY_DIR, 'desktop.png'), fullPage: true });

  await desktop.click('[data-toolbar="save"]');
  await desktop.waitForFunction(() => !document.querySelector('#modal-root').hidden);
  assert.equal(await desktop.locator('#modal-title').textContent(), '存档');
  assert.equal(await desktop.locator('.save-row').count(), 4);
  const slotOne = desktop.locator('.save-row').nth(1);
  await slotOne.getByRole('button', { name: '保存' }).click();
  await desktop.waitForFunction(() => document.querySelector('.panel-message')?.textContent.includes('已保存到手动存档 1'));
  const savedState = await desktop.evaluate(() => ({
    index: window.__MUOTA__.core.getHeroIndex(),
    keys: window.__MUOTA__.core.itemCount(1),
    slot: JSON.parse(localStorage.getItem('muota50:v1:slot:1')).meta,
  }));
  assert.equal(savedState.keys, 1);
  await desktop.click('#modal-close');
  await desktop.keyboard.press('ArrowDown');
  await desktop.waitForTimeout(260);
  await desktop.click('[data-toolbar="save"]');
  await desktop.locator('.save-row').nth(1).getByRole('button', { name: '读取' }).click();
  await desktop.waitForFunction(() => document.querySelector('#modal-root').hidden);
  const loaded = await desktop.evaluate(() => ({
    index: window.__MUOTA__.core.getHeroIndex(),
    keys: window.__MUOTA__.core.itemCount(1),
  }));
  assert.equal(loaded.index, savedState.index);
  assert.equal(loaded.keys, 1);
  record('手动存档保存与读取恢复完整状态', `index ${loaded.index}`);

  await desktop.reload({ waitUntil: 'networkidle' });
  await desktop.waitForFunction(() => Boolean(window.__MUOTA__));
  assert.equal(await desktop.locator('#btn-continue').isVisible(), true);
  await desktop.click('#btn-continue');
  await desktop.waitForFunction(() => window.__MUOTA__.app.started === true);
  const continued = await desktop.evaluate(() => ({
    index: window.__MUOTA__.core.getHeroIndex(),
    keys: window.__MUOTA__.core.itemCount(1),
  }));
  assert.equal(continued.index, loaded.index);
  assert.equal(continued.keys, 1);
  record('刷新页面后自动续玩', `index ${continued.index}`);

  await desktop.evaluate(() => {
    window.__MUOTA__.core._addItem(18, 1);
    window.__MUOTA__.core._addItem(20, 1);
    window.__MUOTA__.app.refresh();
  });
  await desktop.click('[data-toolbar="book"]');
  await desktop.waitForFunction(() => !document.querySelector('#modal-root').hidden);
  assert.match(await desktop.locator('#modal-title').textContent(), /怪物手册/);
  assert.ok((await desktop.locator('.book-row').count()) > 0);
  await desktop.click('#modal-close');
  await desktop.click('[data-toolbar="items"]');
  await desktop.waitForFunction(() => document.querySelector('#modal-title').textContent === '道具袋');
  assert.equal(await desktop.locator('.item-card').count(), 1);
  assert.match(await desktop.locator('.item-card').innerText(), /飞行魔杖/);
  await desktop.click('#modal-close');
  record('怪物手册与道具袋显示原版图片、名称和说明');

  await desktop.click('[data-toolbar="settings"]');
  await desktop.waitForFunction(() => document.querySelector('#modal-title').textContent === '设置');
  assert.equal(await desktop.locator('.setting-row').count(), 5);
  await desktop.locator('#setting-showDamage').uncheck();
  await desktop.locator('#setting-musicVolume').fill('25');
  await desktop.locator('#setting-musicVolume').dispatchEvent('input');
  const settingsState = await desktop.evaluate(() => ({
    showDamage: window.__MUOTA__.renderer.showDamage,
    stored: JSON.parse(localStorage.getItem('muota50:v1:settings')),
    bgmVolume: window.__MUOTA__.audio.bgm.volume,
  }));
  assert.equal(settingsState.showDamage, false);
  assert.equal(settingsState.stored.showDamage, false);
  assert.equal(settingsState.stored.musicVolume, 0.25);
  assert.equal(settingsState.bgmVolume, 0.25);
  await desktop.locator('#setting-showDamage').check();
  await desktop.click('#modal-close');
  record('设置修改即时生效并写入本地存储');

  await desktop.evaluate(() => window.__MUOTA__.core.requestShop());
  await desktop.waitForFunction(() => document.querySelector('#modal-title').textContent === '能力祭坛');
  await desktop.locator('#modal-actions button').first().click();
  await desktop.waitForFunction(() => document.querySelector('#modal-actions').textContent.includes('离开'));
  assert.match(await desktop.locator('#toast').textContent(), /金币不足/);
  await desktop.locator('#modal-actions button', { hasText: '离开' }).click();
  await desktop.waitForFunction(() => document.querySelector('#modal-root').hidden);
  record('祭坛选择面板、金币不足反馈与离开流程');

  await desktop.click('[data-toolbar="settings"]');
  await desktop.getByRole('button', { name: '素材来源与许可' }).click();
  await desktop.waitForFunction(() => document.querySelector('#modal-title').textContent === '素材来源与许可');
  assert.match(await desktop.locator('#modal-body').innerText(), /SOURCE_MANIFEST.json/);
  await desktop.click('#modal-close');
  record('素材来源页展示固定提交与许可出处');

  const eventDialogTexts = [];
  await desktop.evaluate(() => window.__MUOTA__.core.startEvent(1));
  await desktop.waitForFunction(() => !document.querySelector('#modal-root').hidden);
  for (let index = 0; index < 12; index += 1) {
    if (await desktop.locator('#modal-root').evaluate((element) => element.hidden)) break;
    if ((await desktop.locator('#modal-title').textContent()) !== '魔塔纪事') break;
    eventDialogTexts.push(await desktop.locator('.dialog-text').textContent());
    await desktop.locator('#modal-actions button').click();
    await desktop.waitForTimeout(50);
  }
  assert.ok(eventDialogTexts.some((text) => text.includes('魔王Zero说：欢迎来到魔塔')));
  assert.ok(eventDialogTexts.includes('------喂！醒醒！'));
  const eventState = await desktop.evaluate(() => ({
    floor: window.__MUOTA__.core.getFloorLevel(),
    hp: window.__MUOTA__.core.hero.hp,
    active: Boolean(window.__MUOTA__.core.activeEvent),
    sfx: [...window.__MUOTA__.audio.sfxPools.keys()],
  }));
  assert.equal(eventState.floor, 2);
  assert.equal(eventState.hp, 400);
  assert.equal(eventState.active, false);
  assert.ok(eventState.sfx.includes('level3Event'));
  record('原版事件文本分页与事件音效', `${eventDialogTexts.length} 页对白`);

  await desktop.evaluate(() => window.__MUOTA__.core.winGame());
  await desktop.waitForFunction(() => document.querySelector('#modal-title').textContent === '通关完成');
  assert.ok((await desktop.locator('.victory-stats span').count()) === 6);
  await desktop.click('#modal-close');
  record('通关结算面板');

  desktopWatch.assertClean('桌面端流程');

  const storageState = await desktopContext.storageState();
  await desktopContext.close();

  // Backup recovery from an actually corrupt main autosave
  const originState = storageState.origins.find((origin) => origin.origin === new URL(BASE_URL).origin);
  const autoItem = originState.localStorage.find((item) => item.name === 'muota50:v1:auto');
  const backupItem = originState.localStorage.find((item) => item.name === 'muota50:v1:auto-backup');
  assert.ok(autoItem && backupItem, 'desktop flow should contain both auto and backup saves');
  autoItem.value = '{corrupt';
  const recoveryContext = await browser.newContext({ storageState, viewport: { width: 1100, height: 850 } });
  const recoveryPage = await recoveryContext.newPage();
  const recoveryWatch = watchPage(recoveryPage);
  await recoveryPage.goto(BASE_URL, { waitUntil: 'networkidle' });
  await recoveryPage.waitForFunction(() => Boolean(window.__MUOTA__));
  assert.equal(await recoveryPage.locator('#btn-continue').isVisible(), true);
  assert.match(await recoveryPage.locator('#title-warning').textContent(), /损坏的自动存档/);
  await recoveryPage.click('#btn-continue');
  await recoveryPage.waitForFunction(() => window.__MUOTA__.app.started === true);
  await recoveryPage.waitForTimeout(250);
  assert.match(await recoveryPage.locator('#toast').textContent(), /备份/);
  assert.equal(await recoveryPage.evaluate(() => JSON.parse(localStorage.getItem('muota50:v1:auto')).format), 'muota50-save');
  recoveryWatch.assertClean('损坏自动档恢复流程');
  await recoveryContext.close();
  record('主自动档损坏时保留提示并从有效备份恢复');

  // Storage unavailable should never prevent playing or pretend to save.
  const blockedContext = await browser.newContext({ viewport: { width: 1100, height: 850 } });
  await blockedContext.addInitScript(() => {
    Storage.prototype.setItem = function setItem() {
      throw new DOMException('blocked', 'QuotaExceededError');
    };
  });
  const blockedPage = await blockedContext.newPage();
  const blockedWatch = watchPage(blockedPage);
  await blockedPage.goto(BASE_URL, { waitUntil: 'networkidle' });
  await blockedPage.waitForFunction(() => Boolean(window.__MUOTA__));
  await blockedPage.click('#btn-new-game');
  await blockedPage.waitForFunction(() => window.__MUOTA__.app.started === true);
  assert.equal(await blockedPage.evaluate(() => window.__MUOTA__.store.persistent), false);
  assert.match(await blockedPage.locator('#toast').textContent(), /本地存储不可用|存储空间不足/);
  await blockedPage.keyboard.press('ArrowUp');
  await blockedPage.waitForTimeout(100);
  assert.equal(await blockedPage.evaluate(() => window.__MUOTA__.core.getHeroIndex()), 104);
  blockedWatch.assertClean('存储不可用流程');
  await blockedContext.close();
  record('localStorage 被禁用时提示清晰且游戏仍可继续');

  // Load the independently verified final classic state into the browser UI.
  const completedReplay = replayClassicRoute();
  assert.deepEqual(completedReplay.failures, []);
  const completedCore = completedReplay.core;
  const completedEnvelope = {
    format: 'muota50-save',
    formatVersion: 1,
    savedAt: Date.now(),
    meta: {
      floor: completedCore.getFloorLevel(),
      hp: completedCore.hero.hp,
      attack: completedCore.hero.attack,
      defence: completedCore.hero.defence,
      gold: completedCore.hero.gold,
      steps: completedCore.stepsTaken,
      defeated: completedCore.defeatedMonsters,
      playedSeconds: 1200,
      won: true,
    },
    state: completedCore.serialize(),
  };
  const lateContext = await browser.newContext({
    viewport: { width: 1280, height: 920 },
    storageState: {
      cookies: [],
      origins: [{
        origin: new URL(BASE_URL).origin,
        localStorage: [{ name: 'muota50:v1:auto', value: JSON.stringify(completedEnvelope) }],
      }],
    },
  });
  const latePage = await lateContext.newPage();
  const lateWatch = watchPage(latePage);
  await latePage.goto(BASE_URL, { waitUntil: 'networkidle' });
  await latePage.waitForFunction(() => Boolean(window.__MUOTA__));
  assert.match(await latePage.locator('#continue-meta').textContent(), /第 50 层/);
  await latePage.click('#btn-continue');
  await latePage.waitForFunction(() => window.__MUOTA__.app.started === true);
  const lateState = await latePage.evaluate(() => ({
    floor: window.__MUOTA__.core.getFloorLevel(),
    won: window.__MUOTA__.core.gameWon,
    hp: window.__MUOTA__.core.hero.hp,
    attack: window.__MUOTA__.core.hero.attack,
    defence: window.__MUOTA__.core.hero.defence,
    floorValue: document.querySelector('#floor-value').textContent,
  }));
  assert.equal(lateState.floor, 50);
  assert.equal(lateState.won, true);
  assert.equal(lateState.hp, 21023);
  assert.equal(lateState.attack, 418);
  assert.equal(lateState.defence, 517);
  assert.equal(lateState.floorValue, '50F');
  await latePage.screenshot({ path: path.join(VERIFY_DIR, 'floor50.png'), fullPage: true });
  lateWatch.assertClean('50F 通关存档载入');
  await lateContext.close();
  record('1660 步通关状态可在浏览器存档并恢复至 50F', 'HP 21023 / ATK 418 / DEF 517');

  // Mobile layout and touch controls
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const mobile = await mobileContext.newPage();
  const mobileWatch = watchPage(mobile);
  await mobile.goto(BASE_URL, { waitUntil: 'networkidle' });
  await mobile.waitForFunction(() => Boolean(window.__MUOTA__));
  await mobile.tap('#btn-new-game');
  await mobile.waitForFunction(() => window.__MUOTA__.app.started === true);
  await mobile.waitForTimeout(220);
  await mobile.tap('[data-move="0"]');
  await mobile.waitForTimeout(150);
  const mobileLayout = await mobile.evaluate(() => {
    const canvas = document.querySelector('#board-canvas').getBoundingClientRect();
    const dpad = [...document.querySelectorAll('.dpad-btn')].map((button) => button.getBoundingClientRect());
    return {
      innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      canvas: { x: canvas.x, right: canvas.right, width: canvas.width, height: canvas.height },
      minButton: Math.min(...dpad.map((rect) => Math.min(rect.width, rect.height))),
      repoVisible: Boolean(document.querySelector('a.tool-repo')?.offsetParent),
      heroIndex: window.__MUOTA__.core.getHeroIndex(),
    };
  });
  assert.equal(mobileLayout.scrollWidth, mobileLayout.innerWidth);
  assert.equal(mobileLayout.bodyWidth, mobileLayout.innerWidth);
  assert.ok(mobileLayout.canvas.width >= 330);
  assert.ok(mobileLayout.canvas.right <= mobileLayout.innerWidth + 0.5);
  assert.ok(mobileLayout.minButton >= 44);
  assert.equal(mobileLayout.repoVisible, true);
  assert.equal(mobileLayout.heroIndex, 104);
  await mobile.screenshot({ path: path.join(VERIFY_DIR, 'mobile.png'), fullPage: true });
  mobileWatch.assertClean('移动端流程');
  await mobileContext.close();
  record('390px 手机视口无横向溢出、触控方向键可操作', `board ${mobileLayout.canvas.width}px`);

  const results = {
    ok: true,
    baseUrl: BASE_URL,
    checkedAt: new Date().toISOString(),
    checks,
  };
  fs.writeFileSync(path.join(VERIFY_DIR, 'e2e-results.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(`\nBrowser E2E passed: ${checks.length} groups`);
} finally {
  await browser.close();
}
