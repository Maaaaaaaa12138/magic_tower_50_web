import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameCore, WIDTH } from '../src/core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));

const ITEM_IDS = {
  snow: 23,
  bomb: 24,
  bigKey: 25,
  superPotion: 26,
  pickaxe: 21,
  earthquake: 22,
  upFly: 30,
  downFly: 31,
  centerFly: 32,
};

const PROP_EIDS = {
  1: 'yellowKey', 2: 'blueKey', 3: 'redKey', 4: 'redPotion', 5: 'bluePotion',
  6: 'redGem', 7: 'blueGem', 8: 'sword1', 9: 'sword2', 10: 'sword3', 11: 'sword4',
  12: 'sword5', 13: 'shield1', 14: 'shield2', 15: 'shield3', 16: 'shield4', 17: 'shield5',
  18: 'book', 19: 'notebook', 20: 'fly', 21: 'pickaxe', 22: 'earthquake', 23: 'snow',
  24: 'bomb', 25: 'bigKey', 26: 'superPotion', 27: 'coin', 28: 'cross', 29: 'knife',
  30: 'upFly', 31: 'downFly', 32: 'centerFly',
};

const DIRECTIONS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

function floorNumber(value) {
  return Number(String(value).replace(/^MT/i, ''));
}

function targetIndex(value) {
  if (!Array.isArray(value) || value.length < 2) return -1;
  const x = Math.trunc(Number(value[0])) - 1;
  const y = Math.trunc(Number(value[1])) - 1;
  if (x < 0 || x >= 11 || y < 0 || y >= 11) return -1;
  return y * 11 + x;
}

function snapshot(core) {
  const state = core.currentState();
  const visibleIndexes = (layerName) => {
    const result = [];
    for (let index = 0; index < 121; index += 1) {
      if (core._visibleCell(state.layers[layerName].cells[index])) result.push(index);
    }
    return result;
  };
  const namedItems = {};
  for (const [idText, amount] of Object.entries(core.hero.items)) {
    const key = PROP_EIDS[idText] ?? `item_${idText}`;
    namedItems[key] = Number(amount);
  }
  return {
    floor: core.getFloorLevel(),
    index: core.getHeroIndex(),
    x: core.getHeroIndex() % 11,
    y: Math.floor(core.getHeroIndex() / 11),
    hp: core.hero.hp,
    attack: core.hero.attack,
    defence: core.hero.defence,
    gold: core.hero.gold,
    yellow_keys: core.itemCount(1),
    blue_keys: core.itemCount(2),
    red_keys: core.itemCount(3),
    shop_purchases: core.shopPurchases,
    items: namedItems,
    magic_immune: core.hasMagicImmunity(),
    defeated: core.defeatedMonsters,
    steps: core.stepsTaken,
    won: core.gameWon,
    visited_floors: [...core.visitedFloors],
    door_groups: structuredClone(state.door_groups).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    visible_doors: visibleIndexes('door'),
    visible_walls: visibleIndexes('wall'),
    visible_npcs: visibleIndexes('npc'),
    visible_monsters: visibleIndexes('monster'),
    visible_events: visibleIndexes('event'),
  };
}

function createReplayer(core) {
  let previousStep = null;

  const settle = () => {
    for (let guard = 0; guard < 512; guard += 1) {
      if (core.pendingAfterDialog || core.resumeEventAfterDialog) {
        core.acknowledgeDialog();
        continue;
      }
      if (core.activeEvent && !core.eventWaitingForMonster) {
        core.continueEvent();
        continue;
      }
      return;
    }
    throw new Error('runtime settle guard exhausted');
  };

  const isClearForRoute = (index) => {
    if (core._monsterOwnerAt(index) >= 0) return false;
    const layers = core.currentState().layers;
    const wall = core._visibleCell(layers.wall.cells[index]);
    if (wall && !wall.secret_passage) return false;
    const door = core._visibleCell(layers.door.cells[index]);
    if (door && !(Number(door.id) === 1006 && door.secret_passage)) return false;
    for (const layerName of ['building', 'lava', 'stair', 'prop', 'npc', 'event']) {
      if (core._visibleCell(layers[layerName].cells[index])) return false;
    }
    return true;
  };

  const findPath = (start, target) => {
    const queue = [start];
    let head = 0;
    const previous = new Map([[start, -1]]);
    const previousDirection = new Map();
    while (head < queue.length) {
      const index = queue[head];
      head += 1;
      if (index === target) break;
      for (let direction = 0; direction < DIRECTIONS.length; direction += 1) {
        const [dx, dy] = DIRECTIONS[direction];
        const x = (index % WIDTH) + dx;
        const y = Math.floor(index / WIDTH) + dy;
        if (x < 0 || x >= WIDTH || y < 0 || y >= 11) continue;
        const next = y * WIDTH + x;
        if (previous.has(next)) continue;
        if (next !== target && !isClearForRoute(next)) continue;
        previous.set(next, index);
        previousDirection.set(next, direction);
        queue.push(next);
      }
    }
    if (!previous.has(target)) return [];
    const reversed = [];
    let cursor = target;
    while (cursor !== start) {
      reversed.push(previousDirection.get(cursor));
      cursor = previous.get(cursor);
    }
    return reversed.reverse();
  };

  const navigateTo = (target, action) => {
    for (let attempt = 0; attempt < 64; attempt += 1) {
      settle();
      if (core.getHeroIndex() === target) return;
      const current = core.getHeroIndex();
      const route = findPath(current, target);
      if (route.length === 0) throw new Error(`no route from ${current} to ${target} on floor ${core.getFloorLevel()}`);
      let replan = false;
      for (const direction of route) {
        const oldFloor = core.getFloorLevel();
        const oldIndex = core.getHeroIndex();
        const [dx, dy] = DIRECTIONS[direction];
        const attempted = oldIndex + dy * WIDTH + dx;
        const attemptedStair = core._visibleCell(core.currentState().layers.stair.cells[attempted]) != null;
        const moved = core.move(direction);
        settle();
        if (core.getFloorLevel() !== oldFloor) {
          if (['通过', '事件', '事件奖励', '对话', '老人', '商人'].includes(action)) return;
          if (action === '到达' && attempted === target && attemptedStair) return;
          throw new Error(`unexpected floor switch ${oldFloor}->${core.getFloorLevel()} while moving`);
        }
        if (core.getHeroIndex() === target) return;
        if (!moved) {
          if (attempted === target) return;
          replan = true;
          break;
        }
      }
      if (!replan) break;
    }
    throw new Error(`navigation retry limit: ${target} (${action})`);
  };

  const prepareForFlight = () => {
    if (core._heroNextToStair()) return;
    const stairCells = core.currentState().layers.stair.cells;
    let bestTarget = -1;
    let bestLength = 1_000_000;
    for (let stairIndex = 0; stairIndex < 121; stairIndex += 1) {
      if (!core._visibleCell(stairCells[stairIndex])) continue;
      for (const [dx, dy] of DIRECTIONS) {
        const candidate = stairIndex + dy * WIDTH + dx;
        if (candidate < 0 || candidate >= 121) continue;
        if (Math.abs((candidate % WIDTH) - (stairIndex % WIDTH)) + Math.abs(Math.floor(candidate / WIDTH) - Math.floor(stairIndex / WIDTH)) !== 1) continue;
        if (candidate !== core.getHeroIndex() && !isClearForRoute(candidate)) continue;
        const route = candidate === core.getHeroIndex() ? [] : findPath(core.getHeroIndex(), candidate);
        const reachable = candidate === core.getHeroIndex() || route.length > 0;
        if (reachable && route.length < bestLength) {
          bestTarget = candidate;
          bestLength = route.length;
        }
      }
    }
    if (bestTarget < 0) throw new Error('cannot reach tile beside staircase for flight');
    navigateTo(bestTarget, '到达');
  };

  const jumpEventToFloor = (targetFloor) => {
    const cells = core.currentState().layers.event.cells;
    for (let index = 0; index < 121; index += 1) {
      const cell = core._visibleCell(cells[index]);
      if (!cell) continue;
      const info = core.events[String(Number(cell.id))] ?? {};
      if (Array.isArray(info.jump) && info.jump.length > 0 && Number(info.jump[0]) === targetFloor) return index;
    }
    return -1;
  };

  const travelByStairs = (targetFloor) => {
    for (let guard = 0; guard < 64; guard += 1) {
      const current = core.getFloorLevel();
      if (current === targetFloor) return;
      const jumpTarget = jumpEventToFloor(targetFloor);
      if (jumpTarget >= 0) {
        navigateTo(jumpTarget, '通过');
        if (core.getFloorLevel() === current) throw new Error(`jump event at ${jumpTarget} did not move`);
        continue;
      }
      const wantedDiff = targetFloor > current ? 1 : -1;
      let stairTarget = -1;
      const stairs = core.currentState().layers.stair.cells;
      for (let index = 0; index < 121; index += 1) {
        const cell = core._visibleCell(stairs[index]);
        if (cell && Math.sign(Number(cell.level_diff)) === wantedDiff) {
          stairTarget = index;
          break;
        }
      }
      if (stairTarget < 0) throw new Error(`floor ${current} has no stair toward ${targetFloor}`);
      navigateTo(stairTarget, '通过');
    }
    throw new Error('stair fallback guard exhausted');
  };

  const travelToFloor = (targetFloor) => {
    if (core.getFloorLevel() === targetFloor) return;
    if (core.itemCount(20) > 0 && ![44, 50].includes(targetFloor)) {
      prepareForFlight();
      if (!core.flyToFloor(targetFloor)) throw new Error(`flyToFloor(${targetFloor}) failed`);
      settle();
      return;
    }
    travelByStairs(targetFloor);
  };

  const useItemAndVerify = (itemId, targetFloor, target) => {
    if (core.itemCount(itemId) <= 0) throw new Error(`missing item ${itemId}`);
    if (itemId === 21) {
      const hero = core.getHeroIndex();
      const tx = target % WIDTH;
      const ty = Math.floor(target / WIDTH);
      const hx = hero % WIDTH;
      const hy = Math.floor(hero / WIDTH);
      if (Math.abs(tx - hx) + Math.abs(ty - hy) !== 1) {
        let best = -1;
        let bestDistance = 1_000_000;
        for (let direction = 0; direction < 4; direction += 1) {
          const [dx, dy] = DIRECTIONS[direction];
          const candidate = target + dy * WIDTH + dx;
          if (candidate < 0 || candidate >= 121 || !isClearForRoute(candidate)) continue;
          const route = findPath(hero, candidate);
          if (route.length > 0 && route.length < bestDistance) {
            best = candidate;
            bestDistance = route.length;
          }
        }
        if (best < 0) throw new Error(`no tile adjacent to pickaxe target ${target}`);
        navigateTo(best, '到达');
      }
    } else if ([22, 23, 24, 25, 26].includes(itemId) && target >= 0 && core.getHeroIndex() !== target) {
      navigateTo(target, '到达');
    }
    core.useProp(itemId);
    settle();
    if (core.getFloorLevel() !== targetFloor) throw new Error(`item ${itemId} ended on wrong floor`);
    if ([30, 31, 32].includes(itemId) && target >= 0 && core.getHeroIndex() !== target) {
      throw new Error(`item ${itemId} ended at ${core.getHeroIndex()}, expected ${target}`);
    }
  };

  const consumedEventMarker = (action, eid, target) => {
    if (action !== '事件' || !previousStep) return false;
    const layers = core.currentState().layers;
    if (core._visibleCell(layers.event.cells[target]) || core._visibleCell(layers.npc.cells[target]) || core._monsterOwnerAt(target) >= 0) return false;
    if (!['对话', '到达'].includes(String(previousStep.action ?? ''))) return false;
    if (floorNumber(previousStep.floor) !== core.getFloorLevel()) return false;
    if (targetIndex(previousStep.pos) !== target) return false;
    const previousEid = previousStep.eid == null ? '' : String(previousStep.eid);
    if (previousEid && eid && previousEid !== eid) return false;
    return true;
  };

  const passiveMovingMonster = (action, eid, target) => {
    if (action !== '事件' || eid !== 'redWizard') return false;
    const owner = core._monsterOwnerAt(target);
    if (owner < 0) return false;
    const cell = core._visibleCell(core.currentState().layers.monster.cells[owner]);
    return Boolean(cell && Number(cell.id) === 126 && cell.monster_move);
  };

  const execute = (step) => {
    const action = String(step.action ?? '');
    const eid = String(step.eid ?? '');
    const target = targetIndex(step.pos);
    if (!['校验', '换层', '飞行', '传送', '中心飞行', '上楼器', '下楼器'].includes(action) && core.getFloorLevel() !== floorNumber(step.floor)) {
      travelToFloor(floorNumber(step.floor));
    }
    if (action === '校验') return;
    if (action === '换层') {
      travelByStairs(floorNumber(step.floor));
      return;
    }
    if (action === '事件战斗') {
      if (core.eventWaitingForMonster) throw new Error('event still waits for a monster');
      return;
    }
    if (action === '事件开门' || action === '事件奖励') return;
    if (action === '商店') {
      navigateTo(target, action);
      const kind = eid.toLowerCase().includes('attack') || eid.toLowerCase() === 'atk'
        ? 'attack'
        : eid.toLowerCase().includes('def') ? 'defence' : 'hp';
      if (!core.buyShop(kind)) throw new Error(`shop purchase failed: ${kind}`);
      return;
    }
    if (action === '飞行' || action === '传送') {
      travelToFloor(floorNumber(step.floor));
      return;
    }
    if (action === '中心飞行') return useItemAndVerify(32, floorNumber(step.floor), target);
    if (action === '上楼器') return useItemAndVerify(30, floorNumber(step.floor), target);
    if (action === '下楼器') return useItemAndVerify(31, floorNumber(step.floor), target);
    if (action === '地震卷轴') return useItemAndVerify(22, floorNumber(step.floor), target);
    if (action === '魔法钥匙') return useItemAndVerify(25, floorNumber(step.floor), target);
    if (action === '使用镐') return useItemAndVerify(21, floorNumber(step.floor), target);
    if (action === '炸弹') return useItemAndVerify(24, floorNumber(step.floor), target);
    if (action === '使用') {
      const itemId = ITEM_IDS[eid];
      if (!itemId) throw new Error(`unknown use item ${eid}`);
      return useItemAndVerify(itemId, floorNumber(step.floor), target);
    }
    if (action === '触碰机关') {
      navigateTo(target, action);
      return;
    }
    if (consumedEventMarker(action, eid, target) || passiveMovingMonster(action, eid, target)) return;
    navigateTo(target, action);
    if (action === '商人' || action === '老人') {
      const npc = core.currentState().layers.npc.cells[target];
      if (npc) {
        core._resolveNpcTrade(target);
        settle();
      }
    }
  };

  const runStep = (step) => {
    execute(step);
    settle();
    previousStep = step;
  };

  return { runStep, settle, navigateTo, travelToFloor };
}

export function replayClassicRoute({ compareTrace = false } = {}) {
  const datasets = {
    monsters: readJson('data/monster.json'),
    props: readJson('data/prop.json'),
    doors: readJson('data/door.json'),
    npcs: readJson('data/npc.json'),
    events: readJson('data/event.json'),
    rules: readJson('data/rules.json'),
    floors: readJson('data/floors.json'),
  };
  const core = new GameCore(datasets);
  const route = readJson('data/classic_clear_route.json');
  const reference = readJson('data/reference_route_audit.json');
  const helper = createReplayer(core);
  const failures = [];
  const trace = [];
  for (let i = 0; i < route.steps.length; i += 1) {
    try {
      helper.runStep(route.steps[i]);
      if (compareTrace) {
        const actual = snapshot(core);
        const expected = reference.trace[i]?.after;
        if (!expected) throw new Error(`missing reference snapshot at step ${i}`);
        assert.deepEqual(actual, expected);
      }
      trace.push(null);
    } catch (error) {
      failures.push({ step: i, action: route.steps[i].action, eid: route.steps[i].eid, message: error.message, stack: error.stack });
      break;
    }
  }
  return { core, route, reference, failures, trace };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const compare = process.argv.includes('--compare');
  const result = replayClassicRoute({ compareTrace: compare });
  if (result.failures.length > 0) {
    console.error(JSON.stringify(result.failures[0], null, 2));
    process.exitCode = 1;
  } else {
    const final = snapshot(result.core);
    const expectedFinal = result.reference.final;
    const ok = final.floor === expectedFinal.floor
      && final.won === expectedFinal.won
      && final.hp === expectedFinal.hp
      && final.attack === expectedFinal.attack
      && final.defence === expectedFinal.defence
      && final.gold === expectedFinal.gold;
    console.log(JSON.stringify({ ok, steps: result.route.steps.length, final }, null, 2));
    if (!ok) process.exitCode = 1;
  }
}
