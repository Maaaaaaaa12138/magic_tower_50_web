export const WIDTH = 11;
export const HEIGHT = 11;
export const CELL_COUNT = WIDTH * HEIGHT;
export const SAVE_VERSION = 1;
export const DIRECTIONS = Object.freeze([
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
]);

const DIRECTION_OFFSETS = [-WIDTH, 1, WIDTH, -1];
const RENDER_LAYERS = ['floor', 'building', 'wall', 'lava', 'door', 'stair', 'prop', 'monster', 'npc'];
const RESERVED_DOOR_PROPERTIES = new Set([
  'passive',
  'appear',
  'hide',
  'appearEvent',
  'disappearEvent',
  'monsterCondition',
  'wallShow',
]);

const clone = (value) => structuredClone(value);
const idKey = (value) => String(Math.trunc(Number(value)));
const optionalInt = (value, fallback = 0) => (value == null ? fallback : Math.trunc(Number(value)));
const int = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback);
const isPlainObject = (value) => value != null && typeof value === 'object' && !Array.isArray(value);

function csvInts(value) {
  const text = String(value ?? '').trim();
  if (!text) return [];
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^[+-]?\d+$/.test(part))
    .map((part) => Number.parseInt(part, 10));
}

function sameIndexList(actual, expected) {
  if (!Array.isArray(expected) || actual.length !== expected.length) return false;
  return actual.every((value, index) => int(value) === int(expected[index]));
}

function normalizeIntegerFloats(value) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const nested = value[i];
      if (typeof nested === 'number' && Number.isFinite(nested) && Number.isInteger(nested)) {
        value[i] = Math.trunc(nested);
      } else {
        normalizeIntegerFloats(nested);
      }
    }
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      const nested = value[key];
      if (typeof nested === 'number' && Number.isFinite(nested) && Number.isInteger(nested)) {
        value[key] = Math.trunc(nested);
      } else {
        normalizeIntegerFloats(nested);
      }
    }
  }
}

export class GameCore {
  constructor(datasets) {
    this.monsters = datasets.monsters;
    this.props = datasets.props;
    this.doors = datasets.doors;
    this.npcs = datasets.npcs;
    this.events = datasets.events;
    this.rules = datasets.rules;
    this.floorTemplates = new Map();
    for (const floor of datasets.floors.floors ?? []) {
      this.floorTemplates.set(int(floor.level), floor);
    }
    this._handlers = new Map();
    this.resetGame();
  }

  on(name, handler) {
    if (!this._handlers.has(name)) this._handlers.set(name, new Set());
    this._handlers.get(name).add(handler);
    return () => this._handlers.get(name)?.delete(handler);
  }

  emit(name, payload) {
    for (const handler of this._handlers.get(name) ?? []) handler(payload);
  }

  _notice(text) {
    this.emit('notice', text);
  }

  _sound(name) {
    this.emit('sound', name);
  }

  resetGame() {
    this.hero = {
      hp: 1000,
      attack: 100,
      defence: 100,
      gold: 0,
      floor: 1,
      index: 115,
      direction: 2,
      sword_id: 0,
      shield_id: 0,
      magic_immune: false,
      items: {},
    };
    this.floorStates = {};
    this.visitedFloors = [1];
    this.levelEventCache = {};
    this.shopPurchases = 0;
    this.defeatedMonsters = 0;
    this.stepsTaken = 0;
    this.startedAtUnix = Math.floor(Date.now() / 1000);
    this.gameWon = false;
    this.activeEvent = null;
    this.eventStack = [];
    this.eventWaitingForMonster = false;
    this.pendingAfterDialog = null;
    this.resumeEventAfterDialog = false;
    this.ensureFloorState(1);
    this.emit('stateChanged');
  }

  ensureFloorState(level) {
    if (this.floorStates[level]) return this.floorStates[level];
    if (!this.floorTemplates.has(level)) throw new Error(`Missing floor ${level}`);
    const state = this._buildFreshFloorState(level);
    this.floorStates[level] = state;
    return state;
  }

  _buildFreshFloorState(level) {
    const template = this.floorTemplates.get(level);
    if (!template) throw new Error(`Missing floor ${level}`);
    const state = {
      level,
      layers: clone(template.layers),
      door_groups: [],
      monster_events: [],
      door_events: {},
      completed_events: {},
    };
    this._prepareFloorState(state);
    return state;
  }

  _prepareFloorState(state) {
    const layers = state.layers;
    for (const layerName of Object.keys(layers)) {
      layers[layerName].properties ??= {};
      for (const cell of layers[layerName].cells) {
        if (cell != null) cell.hidden = false;
      }
    }
    this._preparePropertyEntities(state, 'npc', this.npcs);
    this._preparePropertyEntities(state, 'event', this.events);
    for (const layerName of ['prop', 'stair', 'npc', 'monster']) {
      this._prepareHiddenLayer(state, layerName);
    }
    this._prepareSecretPassages(state);
    this._prepareDoors(state);
    this._prepareMonsters(state);
    this._prepareStairs(state);
  }

  _preparePropertyEntities(state, layerName, database) {
    const layer = state.layers[layerName];
    for (const [key, rawId] of Object.entries(layer.properties ?? {})) {
      if (!/^\d+$/.test(key)) continue;
      const index = Number.parseInt(key, 10);
      const entityId = int(rawId);
      if (!layer.cells[index]) layer.cells[index] = { index, hidden: false };
      layer.cells[index].id = entityId;
      if (layerName === 'npc') {
        const info = database[idKey(entityId)] ?? {};
        const cell = layer.cells[index];
        cell.sprite = `${info.spriteId ?? 'npc1'}_0`;
        cell.talk_step = 0;
        cell.move_step = 0;
        cell.trade_consumed = false;
        cell.event_cleared = false;
      }
    }
  }

  _prepareHiddenLayer(state, layerName) {
    const layer = state.layers[layerName];
    const hiddenValue = layer.properties?.hide;
    if (hiddenValue == null) return;
    for (const index of csvInts(hiddenValue)) {
      const cell = layer.cells[index];
      if (cell != null) cell.hidden = true;
    }
  }

  _prepareSecretPassages(state) {
    const configured = this.rules.passable_secret_walls?.floors ?? {};
    const indexes = configured[String(int(state.level))];
    if (!Array.isArray(indexes)) return;
    const walls = state.layers.wall.cells;
    const doors = state.layers.door.cells;
    for (const rawIndex of indexes) {
      const index = int(rawIndex);
      if (index < 0 || index >= CELL_COUNT) continue;
      if (walls[index]) {
        walls[index].secret_passage = true;
      } else if (doors[index] && int(doors[index].id) === 1006) {
        doors[index].secret_passage = true;
      }
    }
  }

  _prepareDoors(state) {
    const layer = state.layers.door;
    const properties = layer.properties ?? {};
    for (const cell of layer.cells) {
      if (cell != null) cell.door_state = 'normal';
    }

    for (const key of ['passive', 'appear', 'hide']) {
      if (!(key in properties)) continue;
      for (const index of csvInts(properties[key])) {
        let cell = layer.cells[index];
        if (!cell && index >= 0 && index < CELL_COUNT) cell = state.layers.wall.cells[index];
        if (!cell) continue;
        cell.door_state = key;
        if (String(cell.sprite ?? '').startsWith('door1006')) cell.wall_door = true;
        if (key === 'appear' || key === 'hide') cell.hidden = true;
      }
    }

    if (properties.appearEvent != null) {
      const doorIndexes = [];
      for (let index = 0; index < CELL_COUNT; index += 1) {
        const cell = layer.cells[index];
        if (!cell) continue;
        cell.door_state = 'appear';
        cell.hidden = true;
        doorIndexes.push(index);
      }
      if (doorIndexes.length === 0) {
        for (let index = 0; index < CELL_COUNT; index += 1) {
          const wallCell = state.layers.wall.cells[index];
          if (wallCell && String(wallCell.sprite ?? '').startsWith('door1006')) {
            wallCell.appear_puzzle = true;
            doorIndexes.push(index);
          }
        }
      }
      if (doorIndexes.length > 0) {
        state.door_events.appear = {
          remaining: doorIndexes,
          event_id: int(properties.appearEvent),
        };
      }
    }

    if (properties.disappearEvent != null) {
      const parts = String(properties.disappearEvent).split(':');
      if (parts.length >= 3) {
        state.door_events.disappear = {
          cancel: csvInts(parts[0]),
          event_id: int(parts[1]),
          remaining: csvInts(parts[2]),
        };
      }
    }
    if (properties.monsterCondition != null) {
      const parts = String(properties.monsterCondition).split(':');
      if (parts.length >= 2) {
        state.door_events.monster_condition = { door: int(parts[0]), monster: int(parts[1]) };
      }
    }
    if (properties.wallShow != null) state.door_events.wall_show = int(properties.wallShow);

    for (const [key, value] of Object.entries(properties)) {
      if (RESERVED_DOOR_PROPERTIES.has(key)) continue;
      state.door_groups.push(this._makeDoorGroup(state, csvInts(key), csvInts(value)));
    }
  }

  _makeDoorGroup(state, doorIndexes, monsterIndexes) {
    const group = { doors: doorIndexes, monsters: monsterIndexes };
    const floorRules = this.rules.door_group_completion_rewards?.[String(int(state.level))] ?? [];
    for (const ruleInfo of floorRules) {
      if (!ruleInfo || typeof ruleInfo !== 'object') continue;
      if (sameIndexList(doorIndexes, ruleInfo.doors) && sameIndexList(monsterIndexes, ruleInfo.monsters)) {
        if (Array.isArray(ruleInfo.rewards) && ruleInfo.rewards.length > 0) {
          group.completion_rewards = clone(ruleInfo.rewards);
        }
        break;
      }
    }
    return group;
  }

  _prepareMonsters(state) {
    const layer = state.layers.monster;
    const properties = layer.properties ?? {};
    for (const cell of layer.cells) {
      if (!cell) continue;
      cell.first_attack = false;
      cell.monster_move = false;
    }
    for (const index of csvInts(properties.firstAttack)) {
      if (layer.cells[index]) layer.cells[index].first_attack = true;
    }
    for (const index of csvInts(properties.monsterMove)) {
      if (layer.cells[index]) layer.cells[index].monster_move = true;
    }

    if (properties.monsterEvent != null) {
      const parts = String(properties.monsterEvent).split(':');
      if (parts.length >= 2) {
        state.monster_events.push({
          type: 'destroy_all',
          event_id: int(parts[0]),
          remaining: csvInts(parts[1]),
        });
      }
    }
    if (properties.disappearMonsterEvent != null) {
      const parts = String(properties.disappearMonsterEvent).split(':');
      if (parts.length >= 3) {
        state.monster_events.push({
          type: 'destroy_if_others_exist',
          event_id: int(parts[0]),
          remaining: csvInts(parts[1]),
          must_exist: csvInts(parts[2]),
          cancelled: false,
        });
      }
    }

    const moves = [];
    for (let index = 0; index < CELL_COUNT; index += 1) {
      const cell = layer.cells[index];
      if (!cell) continue;
      const info = this.monsters[idKey(cell.id)] ?? {};
      if (Array.isArray(info.big)) moves.push([index, index + 1, info.big]);
    }
    for (const [sourceIndex, ownerIndex, offsets] of moves) {
      const cell = layer.cells[sourceIndex];
      layer.cells[sourceIndex] = null;
      cell.index = ownerIndex;
      cell.draw_index = sourceIndex;
      const occupied = [ownerIndex];
      for (const offset of offsets) occupied.push(ownerIndex + int(offset));
      cell.occupied = occupied;
      layer.cells[ownerIndex] = cell;
    }
  }

  _prepareStairs(state) {
    const layer = state.layers.stair;
    const locations = String(layer.properties?.location ?? '').split(',');
    for (const cell of layer.cells) {
      if (!cell) continue;
      const isUp = String(cell.sprite ?? '').includes('_up');
      const stairType = isUp ? 0 : 1;
      cell.level_diff = isUp ? 1 : -1;
      cell.stand_index = 0;
      if (stairType < locations.length && locations[stairType] !== '0') {
        cell.stand_index = int(locations[stairType]);
      }
      if (stairType + 2 < locations.length) cell.level_diff = int(locations[stairType + 2]);
    }
  }

  currentState() {
    return this.ensureFloorState(this.getFloorLevel());
  }

  getFloorLevel() {
    return int(this.hero.floor);
  }

  getHeroIndex() {
    return int(this.hero.index);
  }

  getRenderLayers() {
    return RENDER_LAYERS;
  }

  getCells(layerName) {
    return this.currentState().layers[layerName].cells;
  }

  _visibleCell(cell) {
    return !cell || cell.hidden ? null : cell;
  }

  move(directionIndex) {
    if (this.gameWon || (this.activeEvent && !this.eventWaitingForMonster) || this.pendingAfterDialog) return false;
    if (!Number.isInteger(directionIndex) || directionIndex < 0 || directionIndex >= DIRECTIONS.length) return false;
    this.hero.direction = directionIndex;
    const oldIndex = int(this.hero.index);
    const oldX = oldIndex % WIDTH;
    const oldY = Math.floor(oldIndex / WIDTH);
    const [dx, dy] = DIRECTIONS[directionIndex];
    const targetX = oldX + dx;
    const targetY = oldY + dy;
    if (targetX < 0 || targetX >= WIDTH || targetY < 0 || targetY >= HEIGHT) {
      this.emit('stateChanged');
      return false;
    }
    const target = targetY * WIDTH + targetX;
    if (!this._settleMapMagicBeforeEntry(target)) {
      this.emit('stateChanged');
      return false;
    }
    const outcome = this._collide(target);
    if (outcome.move) {
      this.hero.index = target;
      this.stepsTaken += 1;
    }
    if (outcome.changed || outcome.move) this.emit('stateChanged');
    return Boolean(outcome.move);
  }

  _collide(index, fromEvent = false) {
    const state = this.currentState();
    const layers = state.layers;
    const hiddenDoor = layers.door.cells[index];
    if (hiddenDoor?.hidden && hiddenDoor.door_state === 'appear') {
      hiddenDoor.hidden = false;
      this._triggerAppearDoorEvent(state, index);
      this._notice('暗门出现了');
      return { move: false, changed: true };
    }

    if (this._visibleCell(layers.building.cells[index])) {
      this.requestShop();
      return { move: false };
    }
    const wallCell = this._visibleCell(layers.wall.cells[index]);
    if (wallCell) {
      if (wallCell.appear_puzzle) {
        wallCell.appear_puzzle = false;
        this._triggerAppearDoorEvent(state, index);
        this._notice('白墙机关发生了变化');
        return { move: false, changed: true };
      }
      if (wallCell.secret_passage) {
        layers.wall.cells[index] = null;
        this._revealAfterSecretPassageOpen(index);
        this._notice('发现了暗墙通道');
        return { move: false, changed: true };
      }
      if (wallCell.wall_door && (wallCell.door_state ?? 'normal') === 'normal') {
        if (!this._wallDoorRequirementsMet(index)) {
          this._notice('机关尚未解除');
          return { move: false };
        }
        layers.wall.cells[index] = null;
        const showIndex = state.door_events.wall_show;
        if (showIndex != null && int(showIndex) === index) {
          this._showHiddenIndex(index);
          delete state.door_events.wall_show;
        }
        return { move: false, changed: true };
      }
      return { move: false };
    }
    if (this._visibleCell(layers.lava.cells[index])) {
      this._notice('熔岩挡住了去路');
      return { move: false };
    }

    const propCell = this._visibleCell(layers.prop.cells[index]);
    if (propCell) {
      this._collectProp(index, propCell);
      return { move: true, changed: true };
    }

    const doorCell = this._visibleCell(layers.door.cells[index]);
    if (doorCell) return this._openDoor(index, doorCell);

    const monsterOwner = this._monsterOwnerAt(index);
    if (monsterOwner >= 0) return this._fightMonster(monsterOwner, fromEvent, index);

    const stairCell = this._visibleCell(layers.stair.cells[index]);
    if (stairCell) {
      this._switchFloor(int(stairCell.level_diff), int(stairCell.stand_index));
      return { move: false, changed: true };
    }

    const npcCell = this._visibleCell(layers.npc.cells[index]);
    if (npcCell) {
      this._interactNpc(index, npcCell);
      return { move: false };
    }

    const eventCell = this._visibleCell(layers.event.cells[index]);
    if (eventCell) {
      this.hero.index = index;
      this.startEvent(int(eventCell.id), index);
      return { move: false };
    }
    return { move: true, changed: true };
  }

  _wallDoorRequirementsMet(index) {
    const floorRules = this.rules.conditional_wall_reveals?.[String(this.getFloorLevel())];
    if (!floorRules || typeof floorRules !== 'object') return true;
    const requirement = floorRules[String(index)];
    if (!requirement || typeof requirement !== 'object') return true;
    if (requirement.approach_index != null && int(this.hero.index) !== int(requirement.approach_index)) return false;
    if (requirement.requires_visited_floor != null && !this.visitedFloors.includes(int(requirement.requires_visited_floor))) return false;
    return true;
  }

  _wallCanBreak(cell) {
    if (!cell || cell.hidden) return false;
    if (Object.prototype.hasOwnProperty.call(cell, 'can_break')) return Boolean(cell.can_break);
    const tileId = int(cell.flash_tile_id, -1);
    if (tileId >= 0) return tileId === 1 || tileId === 2;
    return String(cell.sprite ?? '').startsWith('door1006');
  }

  _revealAfterSecretPassageOpen(index) {
    const reveals = this.rules.passable_secret_walls?.reveal_after_open?.[String(this.getFloorLevel())];
    if (!reveals || typeof reveals !== 'object') return;
    const reveal = reveals[String(index)];
    if (!reveal || typeof reveal !== 'object') return;
    const layerName = String(reveal.layer ?? '');
    if (!layerName || !this.currentState().layers[layerName]) return;
    this._addEntity(layerName, index, int(reveal.id));
  }

  _monsterOwnerAt(index) {
    const cells = this.currentState().layers.monster.cells;
    if (this._visibleCell(cells[index])) return index;
    for (let owner = 0; owner < CELL_COUNT; owner += 1) {
      const cell = this._visibleCell(cells[owner]);
      if (cell?.occupied && cell.occupied.includes(index)) return owner;
    }
    return -1;
  }

  _collectProp(index, cell) {
    const propId = int(cell.id);
    const info = this.props[idKey(propId)] ?? {};
    this.currentState().layers.prop.cells[index] = null;
    switch (int(info.type)) {
      case 1:
        this._addItem(propId, 1);
        break;
      case 2:
        this.hero.hp += int(info.value) * this.pickupRatio(this.getFloorLevel());
        break;
      case 3:
        this.hero.attack += int(info.value) * this.pickupRatio(this.getFloorLevel());
        break;
      case 4:
        this.hero.defence += int(info.value) * this.pickupRatio(this.getFloorLevel());
        break;
      case 5:
        this.hero.sword_id = propId;
        this.hero.attack += int(info.value);
        break;
      case 6:
        this.hero.shield_id = propId;
        this.hero.defence += int(info.value);
        if (propId === 17) this.hero.magic_immune = true;
        break;
      default:
        this._addItem(propId, int(info.initNum, 1));
    }
    this._sound('eat');
    this._notice(`获得 ${String(info.name ?? '道具')}`);
  }

  pickupRatio(level) {
    return Math.min(5, Math.max(1, Math.ceil(level / 10)));
  }

  _addItem(itemId, amount) {
    const key = String(itemId);
    const next = Math.max(0, int(this.hero.items[key], 0) + int(amount));
    if (next === 0) delete this.hero.items[key];
    else this.hero.items[key] = next;
  }

  itemCount(itemId) {
    return int(this.hero.items[String(itemId)], 0);
  }

  _openDoor(index, cell) {
    const doorId = int(cell.id);
    if (doorId >= 1001 && doorId <= 1003) {
      const keyId = doorId - 1000;
      if (this.itemCount(keyId) <= 0) {
        this._notice(`缺少${['黄', '蓝', '红'][keyId - 1]}钥匙`);
        return { move: false };
      }
      if (!this._canSurviveMapMagic(this.currentState(), index, int(this.hero.hp), int(this.hero.shield_id))) {
        return { move: false };
      }
      this._addItem(keyId, -1);
      this.currentState().layers.door.cells[index] = null;
      this._triggerDisappearDoorEvent(this.currentState(), index);
      this._sound('door');
      return { move: false, changed: true };
    }
    if (doorId === 1006 && (cell.door_state ?? 'normal') === 'normal') {
      if (!this._canSurviveMapMagic(this.currentState(), index, int(this.hero.hp), int(this.hero.shield_id))) {
        return { move: false };
      }
      this.currentState().layers.door.cells[index] = null;
      const showIndex = this.currentState().door_events.wall_show;
      if (showIndex != null) this._showHiddenIndex(int(showIndex));
      this._sound('door');
      return { move: false, changed: true };
    }
    this._notice('这扇门由机关控制');
    return { move: false };
  }

  _fightMonster(index, fromEvent = false, entryIndex = -1) {
    const cell = this.currentState().layers.monster.cells[index];
    const info = this.getMonsterStats(cell);
    const heroAttack = this.effectiveHeroAttack(info);
    const perHit = heroAttack - int(info.defence);
    if (perHit <= 0) {
      this._notice('攻击力不足，无法破防');
      return { move: false };
    }
    const heroHits = Math.ceil(int(info.hp) / perHit);
    let monsterHits = heroHits - 1;
    if (cell.first_attack || Boolean(info.firstAttack)) monsterHits += 1;
    const received = monsterHits * Math.max(0, int(info.attack) - int(this.hero.defence));
    let hpAvailable = int(this.hero.hp);
    if (!fromEvent && this.getFloorLevel() >= 40) {
      const targetIndex = entryIndex < 0 ? index : entryIndex;
      if (!this.hasMagicImmunity()) {
        hpAvailable = this._mapMagicResultingHp(this.currentState(), targetIndex, hpAvailable);
      }
    }
    if (hpAvailable <= received) {
      const fieldDamage = int(this.hero.hp) - hpAvailable;
      this._notice(`战斗与目标格场伤共需 ${received + fieldDamage} 生命，当前生命不足`);
      return { move: false };
    }

    this._sound('attack');
    this.hero.hp -= received;
    if (received > 0) this._sound('beAttacked');
    const goldRatio = this.itemCount(27) > 0 ? 2 : 1;
    this.hero.gold += int(info.gold) * goldRatio;
    this.defeatedMonsters += 1;
    this.currentState().layers.monster.cells[index] = null;
    this._triggerMonsterRemoved(index);
    if (info.eventId != null) this.startEvent(int(info.eventId));
    else if (int(cell.id) === 133 && this.getFloorLevel() === 50) this.winGame();
    if (received > 0) this._notice(`击败 ${String(info.name)}，损失 ${received} 生命`);
    return { move: false, changed: true };
  }

  getMonsterStats(cell) {
    const info = clone(this.monsters[idKey(cell.id)] ?? {});
    for (const attr of ['hp', 'attack', 'defence', 'gold', 'eventId']) {
      if (Object.prototype.hasOwnProperty.call(cell, attr)) info[attr] = cell[attr];
    }
    if (cell.first_attack) info.firstAttack = true;
    return info;
  }

  effectiveHeroAttack(monsterInfo) {
    let attack = int(this.hero.attack);
    const requiredItem = optionalInt(monsterInfo.extraDamage);
    if (requiredItem > 0 && this.itemCount(requiredItem) > 0) attack *= 2;
    return attack;
  }

  predictedDamage(monsterId, cell = {}) {
    const source = Object.keys(cell).length > 0 ? cell : { id: monsterId };
    const info = this.getMonsterStats(source);
    const heroAttack = this.effectiveHeroAttack(info);
    const perHit = heroAttack - int(info.defence);
    if (perHit <= 0) return -1;
    const heroHits = Math.ceil(int(info.hp) / perHit);
    let monsterHits = heroHits - 1;
    if (source.first_attack || Boolean(info.firstAttack)) monsterHits += 1;
    return monsterHits * Math.max(0, int(info.attack) - int(this.hero.defence));
  }

  _settleMapMagicBeforeEntry(index) {
    if (!this._collisionWillEnter(index)) return true;
    const state = this.currentState();
    if (!this._canSurviveMapMagic(state, index, int(this.hero.hp), int(this.hero.shield_id))) return false;
    if (this.getFloorLevel() < 40) return true;
    return this._applyMapMagic(index);
  }

  _collisionWillEnter(index) {
    const layers = this.currentState().layers;
    const hiddenDoor = layers.door.cells[index];
    if (hiddenDoor?.hidden && hiddenDoor.door_state === 'appear') return false;
    if (this._visibleCell(layers.building.cells[index])) return false;
    if (this._visibleCell(layers.wall.cells[index])) return false;
    if (this._visibleCell(layers.lava.cells[index])) return false;
    if (this._visibleCell(layers.prop.cells[index])) return true;
    if (this._visibleCell(layers.door.cells[index])) return false;
    if (this._monsterOwnerAt(index) >= 0) return false;
    if (this._visibleCell(layers.npc.cells[index])) return false;
    return true;
  }

  _canSurviveMapMagic(state, index, startingHp, shieldId) {
    if (int(state.level, this.getFloorLevel()) < 40 || this.hasMagicImmunity() || shieldId === 17) return true;
    if (this._mapMagicResultingHp(state, index, startingHp) > 0) return true;
    this._notice('踏入此格会被巫师杀死');
    return false;
  }

  _mapMagicResultingHp(state, index, startingHp) {
    const cells = state.layers.monster.cells;
    let result = startingHp;
    for (const offset of DIRECTION_OFFSETS) {
      const monsterIndex = index + offset;
      if (!this._sameNeighbor(index, monsterIndex)) continue;
      const cell = this._visibleCell(cells[monsterIndex]);
      if (!cell || ![125, 126].includes(int(cell.id))) continue;
      const info = this.monsters[idKey(cell.id)] ?? {};
      result -= int(info.magicAttack);
    }
    if (result <= 0) return result;
    for (const offset of [1, WIDTH]) {
      const left = index - offset;
      const right = index + offset;
      if (!this._sameNeighbor(index, left) || !this._sameNeighbor(index, right)) continue;
      const a = this._visibleCell(cells[left]);
      const b = this._visibleCell(cells[right]);
      if (a && b && int(a.id) === 130 && int(b.id) === 130) {
        result = Math.ceil(result * 0.5);
        break;
      }
    }
    return result;
  }

  _applyMapMagic(index) {
    const cells = this.currentState().layers.monster.cells;
    let wizardDamage = 0;
    const movingWizards = [];
    const magicImmune = this.hasMagicImmunity();
    for (const offset of DIRECTION_OFFSETS) {
      const monsterIndex = index + offset;
      if (!this._sameNeighbor(index, monsterIndex)) continue;
      const cell = this._visibleCell(cells[monsterIndex]);
      if (!cell) continue;
      const info = this.monsters[idKey(cell.id)] ?? {};
      if ([125, 126].includes(int(cell.id))) {
        if (!magicImmune) wizardDamage += int(info.magicAttack);
        if (cell.monster_move) movingWizards.push(monsterIndex);
      }
    }
    if (wizardDamage > 0) {
      if (int(this.hero.hp) <= wizardDamage) {
        this._notice('踏入此格会被巫师杀死');
        return false;
      }
      this.hero.hp -= wizardDamage;
    }
    for (const monsterIndex of movingWizards) {
      const destination = 2 * monsterIndex - index;
      if (destination >= 0 && destination < CELL_COUNT && this._tileIsClear(destination)) {
        cells[destination] = cells[monsterIndex];
        cells[destination].index = destination;
        cells[monsterIndex] = null;
      }
    }
    if (magicImmune) return true;
    for (const offset of [1, WIDTH]) {
      const left = index - offset;
      const right = index + offset;
      if (!this._sameNeighbor(index, left) || !this._sameNeighbor(index, right)) continue;
      const a = this._visibleCell(cells[left]);
      const b = this._visibleCell(cells[right]);
      if (a && b && int(a.id) === 130 && int(b.id) === 130) {
        this.hero.hp = Math.ceil(this.hero.hp * 0.5);
        break;
      }
    }
    return true;
  }

  _sameNeighbor(origin, target) {
    if (target < 0 || target >= CELL_COUNT) return false;
    const dx = Math.abs((origin % WIDTH) - (target % WIDTH));
    const dy = Math.abs(Math.floor(origin / WIDTH) - Math.floor(target / WIDTH));
    return dx + dy === 1;
  }

  hasMagicImmunity() {
    return Boolean(this.hero.magic_immune) || int(this.hero.shield_id) === 17;
  }

  _tileIsClear(index) {
    return this._tileIsClearInState(this.currentState(), index);
  }

  _tileIsClearInState(state, index) {
    for (const layerName of ['building', 'wall', 'lava', 'door', 'stair', 'prop', 'monster', 'npc', 'event']) {
      if (this._visibleCell(state.layers[layerName].cells[index])) return false;
    }
    return true;
  }

  _switchFloor(diff, standIndex) {
    const newLevel = this.getFloorLevel() + diff;
    if (newLevel < 0 || newLevel > 50) return false;
    const destinationState = this.ensureFloorState(newLevel);
    let destination = this._arrivalIndexForStair(destinationState, diff);
    if (destination < 0) destination = standIndex;
    this.hero.floor = newLevel;
    this.hero.index = destination;
    if (!this.visitedFloors.includes(newLevel)) this.visitedFloors.push(newLevel);
    this._sound('door');
    this._consumeArrivalEvent();
    return true;
  }

  jumpToFloor(level, index, consumeArrivalEvent = false) {
    if (level < 0 || level > 50 || index < 0 || index >= CELL_COUNT) return false;
    this.ensureFloorState(level);
    this.hero.floor = level;
    this.hero.index = index;
    if (!this.visitedFloors.includes(level)) this.visitedFloors.push(level);
    if (consumeArrivalEvent) this._consumeArrivalEvent();
    this.emit('stateChanged');
    return true;
  }

  _consumeArrivalEvent() {
    const floorKey = String(this.getFloorLevel());
    if (!Object.prototype.hasOwnProperty.call(this.levelEventCache, floorKey)) return;
    const eventId = int(this.levelEventCache[floorKey]);
    delete this.levelEventCache[floorKey];
    this.startEvent(eventId);
  }

  _triggerAppearDoorEvent(state, index) {
    const info = state.door_events.appear;
    if (!info) return;
    info.remaining = info.remaining.filter((value) => int(value) !== index);
    if (info.remaining.length === 0) {
      delete state.door_events.appear;
      this.startEvent(int(info.event_id));
    }
  }

  _triggerDisappearDoorEvent(state, index) {
    const info = state.door_events.disappear;
    if (!info) return;
    if (info.cancel.map(int).includes(index)) {
      delete state.door_events.disappear;
      return;
    }
    if (!info.remaining.map(int).includes(index)) return;
    info.remaining = info.remaining.filter((value) => int(value) !== index);
    if (info.remaining.length === 0) {
      const eventId = int(info.event_id);
      delete state.door_events.disappear;
      this.startEvent(eventId);
    }
  }

  _triggerMonsterRemoved(index) {
    const state = this.currentState();
    let eventToStart = 0;
    for (let groupIndex = state.door_groups.length - 1; groupIndex >= 0; groupIndex -= 1) {
      const group = state.door_groups[groupIndex];
      group.monsters = group.monsters.filter((value) => int(value) !== index);
      if (group.monsters.length === 0) {
        for (const doorIndex of group.doors) {
          state.layers.door.cells[int(doorIndex)] = null;
          state.layers.wall.cells[int(doorIndex)] = null;
        }
        this._applyDoorGroupCompletionRewards(state, group);
        state.door_groups.splice(groupIndex, 1);
      }
    }

    const condition = state.door_events.monster_condition;
    if (condition && int(condition.monster) === index) {
      const doorIndex = int(condition.door);
      let doorCell = state.layers.door.cells[doorIndex];
      if (!doorCell) doorCell = state.layers.wall.cells[doorIndex];
      if (doorCell) doorCell.door_state = 'normal';
    }

    this._applyScriptedMonsterAftermath(state, index);

    for (const eventInfo of state.monster_events) {
      if (eventInfo.cancelled) continue;
      if (eventInfo.type === 'destroy_if_others_exist' && eventInfo.must_exist.map(int).includes(index)) {
        eventInfo.cancelled = true;
        continue;
      }
      eventInfo.remaining = eventInfo.remaining.filter((value) => int(value) !== index);
      if (eventInfo.remaining.length === 0) {
        eventToStart = int(eventInfo.event_id);
        eventInfo.cancelled = true;
      }
    }
    if (eventToStart > 0) {
      this.startEvent(eventToStart);
    } else if (this.eventWaitingForMonster && this.activeEvent) {
      this.eventWaitingForMonster = false;
      this.continueEvent();
    }
  }

  _applyScriptedMonsterAftermath(state, index) {
    const floorRules = this.rules.scripted_monster_aftermath?.[String(int(state.level))];
    if (!floorRules || typeof floorRules !== 'object') return;
    const effect = floorRules[String(index)];
    if (!effect || typeof effect !== 'object') return;
    const completionKey = `aftermath:${index}`;
    if (Object.prototype.hasOwnProperty.call(state.completed_events, completionKey)) return;
    for (const [layerName, targets] of Object.entries(effect.remove ?? {})) {
      if (!state.layers[layerName]) continue;
      for (const targetValue of targets) {
        const target = int(targetValue);
        if (target >= 0 && target < CELL_COUNT) state.layers[layerName].cells[target] = null;
      }
    }
    for (const [layerName, pairs] of Object.entries(effect.add ?? {})) {
      if (!state.layers[layerName]) continue;
      for (const pair of pairs) {
        if (Array.isArray(pair) && pair.length >= 2) this._addEntity(layerName, int(pair[0]), int(pair[1]));
      }
    }
    state.completed_events[completionKey] = true;
  }

  _applyDoorGroupCompletionRewards(state, group) {
    if (!Array.isArray(group.completion_rewards)) return;
    for (const reward of group.completion_rewards) {
      if (!reward || typeof reward !== 'object') continue;
      const layerName = String(reward.layer ?? '');
      const index = int(reward.index, -1);
      const entityId = int(reward.id);
      if (!state.layers[layerName] || index < 0 || index >= CELL_COUNT || entityId <= 0) continue;
      this._addEntity(layerName, index, entityId);
    }
  }

  addMonsterDoorGroups(info) {
    const state = this.currentState();
    for (const [monsterText, doorValues] of Object.entries(info)) {
      const doorIndexes = [];
      for (const value of doorValues) {
        doorIndexes.push(int(value));
        if (!state.layers.door.cells[int(value)]) this._addEntity('door', int(value), 1004);
      }
      state.door_groups.push(this._makeDoorGroup(state, doorIndexes, csvInts(monsterText)));
    }
  }

  startEvent(eventId, triggerIndex = -1) {
    const eventJson = clone(this.events[String(eventId)] ?? {});
    if (Object.keys(eventJson).length === 0) return;
    if (eventJson.save != null && int(eventJson.save) !== this.getFloorLevel()) {
      this.levelEventCache[String(int(eventJson.save))] = eventId;
      return;
    }
    if (this.activeEvent) this.eventStack.push(clone(this.activeEvent));
    this._applyEventFirstStrike(eventId);
    this.activeEvent = {
      id: eventId,
      data: eventJson,
      step: 0,
      chat: 0,
      appear: 0,
      disappear: 0,
      move: 0,
      trigger_index: triggerIndex,
      trigger_floor: this.getFloorLevel(),
    };
    if (eventJson.monsterDoor && typeof eventJson.monsterDoor === 'object') {
      this.addMonsterDoorGroups(eventJson.monsterDoor);
    }
    this.continueEvent();
  }

  _applyEventFirstStrike(eventId) {
    const rule = this.rules.event_first_strike?.[String(eventId)];
    if (!rule || int(rule.floor, -1) !== this.getFloorLevel()) return;
    const monsterIds = rule.monster_ids ?? [];
    for (const cell of this.currentState().layers.monster.cells) {
      if (!cell) continue;
      if (monsterIds.map(int).includes(int(cell.id))) cell.first_attack = true;
    }
  }

  continueEvent() {
    while (this.activeEvent) {
      const data = this.activeEvent.data;
      const steps = data.step ?? [];
      if (int(this.activeEvent.step) >= steps.length) {
        this._finishEvent();
        return;
      }
      const stepName = steps[int(this.activeEvent.step)];
      this.activeEvent.step = int(this.activeEvent.step) + 1;
      if (stepName == null) {
        this.eventWaitingForMonster = true;
        return;
      }

      switch (String(stepName)) {
        case 'chat': {
          const chatValues = data.chat ?? [];
          const chatIndex = int(this.activeEvent.chat);
          this.activeEvent.chat = chatIndex + 1;
          if (chatIndex < chatValues.length) {
            this.resumeEventAfterDialog = true;
            this.emit('dialog', this._dialogLines(chatValues[chatIndex]));
            return;
          }
          break;
        }
        case 'appear': {
          const appearValues = data.appear ?? [];
          const appearIndex = int(this.activeEvent.appear);
          this.activeEvent.appear = appearIndex + 1;
          if (appearIndex < appearValues.length) this._applyAppear(appearValues[appearIndex]);
          break;
        }
        case 'disappear': {
          const disappearValues = data.disappear ?? [];
          const disappearIndex = int(this.activeEvent.disappear);
          this.activeEvent.disappear = disappearIndex + 1;
          if (disappearIndex < disappearValues.length) this._applyDisappear(disappearValues[disappearIndex]);
          break;
        }
        case 'move': {
          const moveValues = data.move ?? [];
          const moveIndex = int(this.activeEvent.move);
          this.activeEvent.move = moveIndex + 1;
          if (moveIndex < moveValues.length) this._applyEventMove(moveValues[moveIndex]);
          break;
        }
        case 'specialMove':
          this._applySpecialMove(data.specialMove ?? {});
          break;
        case 'do': {
          if (data.do != null) {
            const battleIndex = int(data.do);
            const hadMonster = this._monsterOwnerAt(battleIndex) >= 0;
            const battleOutcome = this._collide(battleIndex, true);
            if (hadMonster && !battleOutcome.changed) {
              this.activeEvent.step = int(this.activeEvent.step) - 1;
              this.eventWaitingForMonster = true;
              return;
            }
          }
          break;
        }
        case 'show':
          if (data.show != null) this._showHiddenIndex(int(data.show));
          break;
        case 'weak': {
          const weakInfo = data.weak ?? [];
          if (weakInfo.length >= 2) this._weakMonster(int(weakInfo[0]), Number(weakInfo[1]));
          break;
        }
        case 'jump': {
          const jump = data.jump ?? [];
          if (jump.length >= 3) this.jumpToFloor(int(jump[0]), int(jump[2]) * WIDTH + int(jump[1]), true);
          break;
        }
        case 'sceneDisappear':
          break;
        case 'sceneAppear': {
          const scene = data.sceneAppear ?? [];
          if (scene.length >= 2) {
            this.hero.hp = 400;
            this.hero.attack = 10;
            this.hero.defence = 10;
            this.hero.sword_id = 0;
            this.hero.shield_id = 0;
            this.jumpToFloor(int(scene[0]), int(scene[1]), true);
          }
          break;
        }
        case 'clearNpcEvent':
          if (data.clearNpcEvent != null) {
            const cell = this.currentState().layers.npc.cells[int(data.clearNpcEvent)];
            if (cell) cell.event_cleared = true;
          }
          break;
        case 'beAttack':
          this._sound('beAttacked');
          break;
        case 'sound':
          for (const soundName of data.sound ?? []) {
            if (typeof soundName === 'string') this._sound(soundName);
          }
          break;
        case 'stopSound':
          break;
        default:
          break;
      }
      if (this.resumeEventAfterDialog || this.eventWaitingForMonster) return;
    }
    this.emit('stateChanged');
  }

  _finishEvent() {
    const triggerIndex = int(this.activeEvent?.trigger_index, -1);
    const triggerFloor = int(this.activeEvent?.trigger_floor, this.getFloorLevel());
    if (triggerIndex >= 0) this.ensureFloorState(triggerFloor).layers.event.cells[triggerIndex] = null;
    const completedId = int(this.activeEvent?.id);
    this.ensureFloorState(triggerFloor).completed_events[String(completedId)] = true;
    this.activeEvent = null;
    this.eventWaitingForMonster = false;
    this.emit('stateChanged');
    if (this.eventStack.length > 0) {
      this.activeEvent = this.eventStack.pop();
      this.continueEvent();
    }
  }

  _dialogLines(value) {
    const lines = [];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (Array.isArray(item)) {
          for (const nested of item) lines.push(String(nested));
        } else {
          lines.push(String(item));
        }
      }
    } else {
      lines.push(String(value));
    }
    return lines;
  }

  acknowledgeDialog() {
    if (this.pendingAfterDialog) {
      const pending = clone(this.pendingAfterDialog);
      this.pendingAfterDialog = null;
      this._completeNpcDialog(pending);
    }
    if (this.resumeEventAfterDialog) {
      this.resumeEventAfterDialog = false;
      this.continueEvent();
    }
    this.emit('stateChanged');
  }

  _applyAppear(info) {
    for (const [layerName, pairs] of Object.entries(info.layer ?? {})) {
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const overrides = {};
        if (layerName === 'monster' && this.activeEvent) {
          const spawnEvents = this.activeEvent.data.compatibility_spawn_event_ids ?? {};
          if (Object.prototype.hasOwnProperty.call(spawnEvents, String(int(pair[0])))) {
            overrides.eventId = int(spawnEvents[String(int(pair[0]))]);
          }
        }
        this._addEntity(layerName, int(pair[0]), int(pair[1]), overrides);
      }
    }
  }

  _addEntity(layerName, index, entityId, overrides = {}) {
    const cells = this.currentState().layers[layerName].cells;
    const cell = { index, id: entityId, hidden: false };
    switch (layerName) {
      case 'monster':
        cell.sprite = this._monsterSprite(entityId);
        cell.first_attack = false;
        cell.monster_move = false;
        break;
      case 'prop':
        cell.sprite = String(this.props[idKey(entityId)]?.spriteId ?? `prop${entityId}`);
        break;
      case 'door':
        cell.sprite = `${String(this.doors[idKey(entityId)]?.spriteId ?? `door${entityId}`)}_0`;
        cell.door_state = 'normal';
        break;
      case 'npc':
        cell.sprite = `${String(this.npcs[idKey(entityId)]?.spriteId ?? 'npc1')}_0`;
        cell.talk_step = 0;
        cell.move_step = 0;
        cell.trade_consumed = false;
        cell.event_cleared = false;
        break;
      case 'wall':
        cell.sprite = 'door1006_0';
        cell.flash_tile_id = 1;
        cell.can_break = true;
        break;
      default:
        break;
    }
    for (const [key, value] of Object.entries(overrides)) {
      if (value != null) cell[key] = value;
    }
    cells[index] = cell;
  }

  _monsterSprite(entityId) {
    let spriteId = String(this.monsters[String(entityId)]?.spriteId ?? entityId);
    if (entityId === 133 && spriteId === '133') spriteId = '132';
    return `${spriteId}_0`;
  }

  _applyDisappear(info) {
    for (const [layerName, indexes] of Object.entries(info)) {
      if (!this.currentState().layers[layerName]) continue;
      for (const index of indexes) this.currentState().layers[layerName].cells[int(index)] = null;
    }
  }

  _applyEventMove(info) {
    for (const [layerName, moves] of Object.entries(info.path ?? {})) {
      const cells = this.currentState().layers[layerName].cells;
      const compatibility = this.activeEvent?.data?.compatibility_move_entity_ids?.[layerName] ?? {};
      for (const moveInfo of moves) {
        if (!Array.isArray(moveInfo) || moveInfo.length < 3) continue;
        const source = int(moveInfo[1]);
        const destination = int(moveInfo[2]);
        if (cells[source]) {
          cells[destination] = cells[source];
          cells[destination].index = destination;
          cells[source] = null;
        } else if (Object.prototype.hasOwnProperty.call(compatibility, String(destination))) {
          this._addEntity(layerName, destination, int(compatibility[String(destination)]));
        }
      }
    }
  }

  _applySpecialMove(info) {
    for (const source of info.move?.from ?? []) {
      for (const layerName of ['monster', 'npc']) {
        this.currentState().layers[layerName].cells[int(source)] = null;
      }
    }
  }

  _showHiddenIndex(index) {
    for (const layerName of ['wall', 'door', 'stair', 'monster', 'npc', 'prop', 'event']) {
      const cell = this.currentState().layers[layerName].cells[index];
      if (cell?.hidden) {
        cell.hidden = false;
        return;
      }
    }
  }

  _weakMonster(index, ratio) {
    const cell = this.currentState().layers.monster.cells[index];
    if (!cell) return;
    const info = this.monsters[idKey(cell.id)] ?? {};
    for (const attr of ['hp', 'attack', 'defence']) cell[attr] = Math.trunc(int(info[attr]) * ratio);
  }

  _interactNpc(index, cell) {
    const info = this.npcs[idKey(cell.id)] ?? {};
    const value = info.value;
    if (value && typeof value === 'object' && !cell.trade_consumed && Object.keys(value).length > 0) {
      const talkLines = this._dialogLines(info.talk ?? ['是否交易？']);
      this.emit('choice', {
        title: String(info.desc ?? '交易'),
        body: talkLines[0] ?? '是否交易？',
        options: ['接受', '拒绝'],
        context: { kind: 'npc_trade', index },
      });
      return;
    }
    this._showNpcTalk(index, cell, info);
  }

  _showNpcTalk(index, cell, info) {
    const eventTalk = info.eventTalk;
    const usesEventTalk = eventTalk != null && !cell.event_cleared;
    let talkValue;
    if (usesEventTalk) {
      talkValue = eventTalk;
    } else {
      const talks = info.talk ?? [];
      const step = Math.min(int(cell.talk_step), Math.max(0, talks.length - 1));
      talkValue = talks.length > 0 ? talks[step] : '……';
    }
    this.pendingAfterDialog = { kind: 'npc', index, event_talk: usesEventTalk };
    this.emit('dialog', this._dialogLines(talkValue));
  }

  resolveChoice(context, option) {
    switch (String(context?.kind ?? '')) {
      case 'npc_trade':
        if (option === 0) this._resolveNpcTrade(int(context.index));
        else this.emit('stateChanged');
        break;
      case 'shop':
        if (option >= 0 && option <= 2) {
          this.buyShop(['hp', 'attack', 'defence'][option]);
          this.requestShop();
        }
        break;
      case 'fly': {
        const targets = context.targets ?? [];
        if (option >= 0 && option < targets.length) {
          const target = int(targets[option]);
          if (target >= 0) this.flyToFloor(target);
        }
        break;
      }
      default:
        break;
    }
  }

  _resolveNpcTrade(index) {
    const cell = this.currentState().layers.npc.cells[index];
    if (!cell) return;
    const info = this.npcs[idKey(cell.id)] ?? {};
    const value = info.value ?? {};
    const goldDelta = int(value.gold);
    const propGold = int(value.propGold);
    if (propGold < 0 && int(this.hero.gold) + propGold < 0) {
      this._notice('金币不足');
      return;
    }
    const propValues = Array.isArray(value.prop) ? value.prop : [];
    for (let offset = 0; offset < propValues.length; offset += 2) {
      if (offset + 1 >= propValues.length) break;
      const itemId = int(propValues[offset]);
      const amount = int(propValues[offset + 1]);
      if (amount < 0 && this.itemCount(itemId) < -amount) {
        this._notice('道具数量不足');
        return;
      }
    }
    this.hero.gold += goldDelta + propGold;
    if (value.attack != null) {
      const amount = Number(value.attack);
      this.hero.attack += amount >= 1 ? Math.trunc(amount) : Math.trunc(this.hero.attack * amount);
    }
    if (value.defence != null) {
      const amount = Number(value.defence);
      this.hero.defence += amount >= 1 ? Math.trunc(amount) : Math.trunc(this.hero.defence * amount);
    }
    if (value.hp != null) this.hero.hp += int(value.hp);
    for (let offset = 0; offset < propValues.length; offset += 2) {
      if (offset + 1 < propValues.length) this._addItem(int(propValues[offset]), int(propValues[offset + 1]));
    }
    if (!info.unlimit) cell.trade_consumed = true;
    this._showNpcTalk(index, cell, info);
    this.emit('stateChanged');
  }

  _completeNpcDialog(pending) {
    const index = int(pending.index);
    const cell = this.currentState().layers.npc.cells[index];
    if (!cell) return;
    const info = this.npcs[idKey(cell.id)] ?? {};
    if (!pending.event_talk && !info.unlimit) cell.talk_step = int(cell.talk_step) + 1;
    const npcType = int(info.type);
    if (npcType === 1 && !pending.event_talk) {
      this._moveThief(index, cell, info);
    } else if (npcType === 5 && info.event != null && !cell.event_cleared) {
      this.startEvent(int(info.event));
      cell.event_cleared = true;
    } else if (!info.unlimit && int(cell.talk_step) >= (info.talk?.length ?? 0)) {
      this.currentState().layers.npc.cells[index] = null;
    }
  }

  _moveThief(index, cell, info) {
    const moves = info.move;
    if (Array.isArray(moves) && moves.length > 0) {
      const moveStep = int(cell.move_step);
      if (moveStep >= moves.length) {
        this.currentState().layers.npc.cells[index] = null;
        if (info.event != null) this.startEvent(int(info.event));
        return;
      }
      const wallValues = info.wall;
      if (Array.isArray(wallValues) && moveStep < wallValues.length) {
        const wallIndex = int(wallValues[moveStep]);
        this.currentState().layers.door.cells[wallIndex] = null;
        this.currentState().layers.wall.cells[wallIndex] = null;
      }
      const destination = int(moves[moveStep]);
      cell.move_step = moveStep + 1;
      this.currentState().layers.npc.cells[index] = null;
      if (int(cell.move_step) < moves.length) {
        cell.index = destination;
        this.currentState().layers.npc.cells[destination] = cell;
      } else if (info.event != null) {
        this.startEvent(int(info.event));
      }
    } else if (info.event != null) {
      this.currentState().layers.npc.cells[index] = null;
      this.startEvent(int(info.event));
    }
  }

  requestShop() {
    const ratio = this.shopRatioForFloor(this.getFloorLevel());
    const cost = this.shopCost(this.shopPurchases);
    const hpGain = 100 * (this.shopPurchases + 1);
    this.emit('choice', {
      title: '能力祭坛',
      body: `需要 ${cost} 金币\n生命 +${hpGain}  /  攻击 +${2 * ratio}  /  防御 +${4 * ratio}`,
      options: ['生命', '攻击', '防御', '离开'],
      context: { kind: 'shop' },
    });
  }

  shopCost(purchases) {
    return 20 + 10 * purchases * (purchases + 1);
  }

  shopRatioForFloor(level) {
    const mapping = { 4: 1, 12: 2, 32: 4, 46: 5 };
    return int(mapping[level], Math.max(1, Math.ceil(level / 10)));
  }

  buyShop(kind) {
    const cost = this.shopCost(this.shopPurchases);
    if (int(this.hero.gold) < cost) {
      this._notice('金币不足');
      return false;
    }
    const ratio = this.shopRatioForFloor(this.getFloorLevel());
    this.hero.gold -= cost;
    if (kind === 'hp') this.hero.hp += 100 * (this.shopPurchases + 1);
    else if (kind === 'attack') this.hero.attack += 2 * ratio;
    else if (kind === 'defence') this.hero.defence += 4 * ratio;
    this.shopPurchases += 1;
    this._sound('eat');
    this.emit('stateChanged');
    return true;
  }

  holyWaterGain() {
    return Math.round(0.74 * (int(this.hero.attack) + int(this.hero.defence))) * 10;
  }

  _useBomb() {
    const cells = this.currentState().layers.monster.cells;
    const owners = [];
    for (const offset of DIRECTION_OFFSETS) {
      const index = int(this.hero.index) + offset;
      if (!this._sameNeighbor(int(this.hero.index), index)) continue;
      const owner = this._monsterOwnerAt(index);
      if (owner < 0 || owners.includes(owner)) continue;
      const cell = cells[owner];
      const info = this.getMonsterStats(cell);
      if (int(info.hp) < 500) owners.push(owner);
    }
    let reward = 0;
    const afterBattleEvents = [];
    for (const owner of owners) {
      const cell = cells[owner];
      const info = this.getMonsterStats(cell);
      reward += int(info.gold);
      if (info.eventId != null) afterBattleEvents.push(int(info.eventId));
      cells[owner] = null;
      this.defeatedMonsters += 1;
      this._triggerMonsterRemoved(owner);
    }
    this.hero.gold += reward;
    for (const eventId of afterBattleEvents) this.startEvent(eventId);
    this._notice(`炸弹消灭 ${owners.length} 个敌人，获得 ${reward} 金币`);
    return { removed: owners.length, gold: reward };
  }

  useProp(itemId) {
    if (this.itemCount(itemId) <= 0) {
      this._notice('尚未获得该道具');
      return;
    }
    const id = int(itemId);
    if (id === 18) {
      this.requestMonsterBook();
    } else if (id === 20) {
      this.requestFly();
    } else if (id === 21) {
      const cells = this.currentState().layers.wall.cells;
      for (const offset of DIRECTION_OFFSETS) {
        const index = int(this.hero.index) + offset;
        if (this._sameNeighbor(int(this.hero.index), index) && this._wallCanBreak(cells[index])) {
          cells[index] = null;
          this._sound('eat');
        }
      }
      this._addItem(21, -1);
    } else if (id === 22) {
      const cells = this.currentState().layers.wall.cells;
      for (let index = 0; index < CELL_COUNT; index += 1) {
        if (this._wallCanBreak(cells[index])) {
          cells[index] = null;
          this._sound('eat');
        }
      }
      this._addItem(22, -1);
    } else if (id === 23) {
      for (const offset of DIRECTION_OFFSETS) {
        const index = int(this.hero.index) + offset;
        if (this._sameNeighbor(int(this.hero.index), index)) {
          this.currentState().layers.lava.cells[index] = null;
        }
      }
      this._sound('eat');
    } else if (id === 24) {
      this._useBomb();
      this._addItem(24, -1);
    } else if (id === 25) {
      const cells = this.currentState().layers.door.cells;
      for (let index = 0; index < CELL_COUNT; index += 1) {
        if (this._visibleCell(cells[index]) && int(cells[index].id) === 1001) cells[index] = null;
      }
      this._addItem(25, -1);
      this._sound('door');
    } else if (id === 26) {
      this.hero.hp += this.holyWaterGain();
      this._addItem(26, -1);
      this._sound('eat');
    } else if (id === 30) {
      if (this._useFeather(1)) this._addItem(30, -1);
    } else if (id === 31) {
      if (this._useFeather(-1)) this._addItem(31, -1);
    } else if (id === 32) {
      const target = CELL_COUNT - 1 - int(this.hero.index);
      if (this._tileIsClear(target)) {
        this.hero.index = target;
        this._addItem(32, -1);
        this._sound('door');
      } else {
        this._notice('中心对称位置有障碍');
      }
    }
    this.emit('stateChanged');
  }

  _useFeather(diff) {
    const currentFloor = this.getFloorLevel();
    if (diff > 0 && currentFloor >= 49) {
      this._notice('已在上楼器可到达的最高层');
      return false;
    }
    const newFloor = currentFloor + diff;
    if (newFloor < 0 || newFloor > 50) {
      this._notice('无法飞出魔塔范围');
      return false;
    }
    const destination = int(this.hero.index);
    const destinationState = this.ensureFloorState(newFloor);
    if (!this._tileIsClearInState(destinationState, destination)) {
      this._notice('目标楼层对应位置有障碍');
      return false;
    }
    return this.jumpToFloor(newFloor, destination, true);
  }

  flyWand(diff) {
    return this.flyToFloor(this.getFloorLevel() + diff);
  }

  requestFly() {
    if (!this._heroNextToStair()) {
      this._notice('请站在楼梯旁使用');
      return;
    }
    const floors = this.availableFlyFloors();
    if (floors.length === 0) {
      this._notice('暂无其他可传送楼层');
      return;
    }
    const options = [];
    const targets = [];
    for (const level of floors) {
      options.push(`第 ${level} 层`);
      targets.push(level);
    }
    options.push('取消');
    targets.push(-1);
    this.emit('choice', {
      title: '楼层传送',
      body: `当前第 ${this.getFloorLevel()} 层；可前往任意已到达且设有楼梯的楼层`,
      options,
      context: { kind: 'fly', targets },
    });
  }

  availableFlyFloors() {
    const result = [];
    const currentLevel = this.getFloorLevel();
    for (const value of this.visitedFloors) {
      const level = int(value);
      if (level === currentLevel || level === 44 || level === 50) continue;
      if (!this.floorTemplates.has(level)) continue;
      if (this.ensureFloorState(level).layers.stair.cells.some((cell) => cell != null)) result.push(level);
    }
    return [...new Set(result)].sort((a, b) => a - b);
  }

  flyToFloor(targetValue) {
    const target = int(targetValue);
    const currentLevel = this.getFloorLevel();
    if (this.itemCount(20) <= 0) {
      this._notice('尚未获得飞行魔杖');
      return false;
    }
    if (target === currentLevel) {
      this._notice(`已经在第 ${target} 层`);
      return false;
    }
    if (target === 44 || target === 50) {
      this._notice(`第 ${target} 层不能作为飞行目标`);
      return false;
    }
    if (!this._heroNextToStair()) {
      this._notice('请站在楼梯旁使用');
      return false;
    }
    if (!this.visitedFloors.includes(target)) {
      this._notice('尚未到达该楼层');
      return false;
    }
    const targetState = this.ensureFloorState(target);
    if (!targetState.layers.stair.cells.some((cell) => cell != null)) {
      this._notice('目标楼层没有可用楼梯');
      return false;
    }
    const destination = this._arrivalIndexForFlight(target, target - currentLevel);
    return this.jumpToFloor(target, destination, true);
  }

  _heroNextToStair() {
    const cells = this.currentState().layers.stair.cells;
    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (this._visibleCell(cells[index]) && this._sameNeighbor(int(this.hero.index), index)) return true;
    }
    return false;
  }

  _arrivalIndexForFlight(targetFloor, diff) {
    const targetState = this.ensureFloorState(targetFloor);
    const wantedUp = diff < 0;
    for (const cell of targetState.layers.stair.cells) {
      if (!cell) continue;
      const isUp = String(cell.sprite ?? '').includes('_up');
      if (isUp === wantedUp) return int(cell.stand_index ?? cell.index);
    }
    return int(this.hero.index);
  }

  _arrivalIndexForStair(targetState, diff) {
    const wantedUp = diff < 0;
    for (const cell of targetState.layers.stair.cells) {
      if (!cell || !this._visibleCell(cell)) continue;
      const isUp = String(cell.sprite ?? '').includes('_up');
      if (isUp === wantedUp) return int(cell.stand_index ?? cell.index ?? -1);
    }
    return -1;
  }

  requestMonsterBook() {
    const unique = new Map();
    for (const cell of this.currentState().layers.monster.cells) {
      if (this._visibleCell(cell)) unique.set(String(cell.id), cell);
    }
    const entries = [];
    for (const [monsterId, cell] of unique) {
      const info = this.getMonsterStats(cell);
      entries.push({
        id: int(monsterId),
        name: String(info.name ?? `怪物 ${monsterId}`),
        hp: int(info.hp),
        attack: int(info.attack),
        defence: int(info.defence),
        gold: int(info.gold),
        damage: this.predictedDamage(int(monsterId), cell),
        sprite: String(cell.sprite ?? `${info.spriteId ?? monsterId}_0`),
      });
    }
    this.emit('monsterBook', entries);
  }

  winGame() {
    this.gameWon = true;
    const elapsed = Math.max(0, Math.floor(Date.now() / 1000) - int(this.startedAtUnix));
    this.emit('victory', {
      floor: this.getFloorLevel(),
      hp: int(this.hero.hp),
      attack: int(this.hero.attack),
      defence: int(this.hero.defence),
      gold: int(this.hero.gold),
      defeated: this.defeatedMonsters,
      steps: this.stepsTaken,
      seconds: elapsed,
    });
    this.emit('stateChanged');
  }

  canSave() {
    return !this.activeEvent && !this.pendingAfterDialog && !this.resumeEventAfterDialog;
  }

  serialize() {
    return {
      version: SAVE_VERSION,
      hero: clone(this.hero),
      visitedFloors: [...this.visitedFloors],
      levelEventCache: clone(this.levelEventCache),
      shopPurchases: this.shopPurchases,
      defeatedMonsters: this.defeatedMonsters,
      stepsTaken: this.stepsTaken,
      startedAtUnix: this.startedAtUnix,
      gameWon: this.gameWon,
      floorDiffs: this._serializeFloorDiffs(),
    };
  }

  _serializeFloorDiffs() {
    const result = {};
    for (const floorValue of this.visitedFloors) {
      const level = int(floorValue);
      const current = this.floorStates[level];
      if (!current) continue;
      const initial = this._buildFreshFloorState(level);
      const diff = { layers: {} };
      for (const layerName of Object.keys(current.layers)) {
        const currentCells = current.layers[layerName].cells;
        const initialCells = initial.layers[layerName].cells;
        const deletes = [];
        const changes = {};
        for (let index = 0; index < CELL_COUNT; index += 1) {
          const before = initialCells[index] ?? null;
          const after = currentCells[index] ?? null;
          if (after == null) {
            if (before != null) deletes.push(index);
          } else if (before == null || JSON.stringify(before) !== JSON.stringify(after)) {
            changes[String(index)] = clone(after);
          }
        }
        if (deletes.length > 0 || Object.keys(changes).length > 0) diff.layers[layerName] = { deletes, changes };
      }
      if (JSON.stringify(current.door_groups) !== JSON.stringify(initial.door_groups)) diff.door_groups = clone(current.door_groups);
      if (JSON.stringify(current.monster_events) !== JSON.stringify(initial.monster_events)) diff.monster_events = clone(current.monster_events);
      if (JSON.stringify(current.door_events) !== JSON.stringify(initial.door_events)) diff.door_events = clone(current.door_events);
      if (Object.keys(current.completed_events).length > 0) diff.completed_events = clone(current.completed_events);
      result[String(level)] = diff;
    }
    return result;
  }

  validateSnapshot(payload) {
    if (!isPlainObject(payload) || int(payload.version) !== SAVE_VERSION) return false;
    const hero = payload.hero;
    if (!isPlainObject(hero)) return false;
    for (const key of ['hp', 'attack', 'defence', 'gold', 'floor', 'index', 'direction', 'sword_id', 'shield_id', 'items']) {
      if (!(key in hero)) return false;
    }
    if (!Number.isFinite(Number(hero.hp)) || hero.hp < 1) return false;
    for (const key of ['attack', 'defence', 'gold']) {
      if (!Number.isFinite(Number(hero[key])) || hero[key] < 0) return false;
    }
    if (!Number.isInteger(Number(hero.floor)) || hero.floor < 0 || hero.floor > 50) return false;
    if (!Number.isInteger(Number(hero.index)) || hero.index < 0 || hero.index >= CELL_COUNT) return false;
    if (!Number.isInteger(Number(hero.direction)) || hero.direction < 0 || hero.direction > 3) return false;
    if ('magic_immune' in hero && typeof hero.magic_immune !== 'boolean') return false;
    for (const key of ['sword_id', 'shield_id']) {
      const equipmentId = Number(hero[key]);
      if (!Number.isInteger(equipmentId) || equipmentId < 0 || equipmentId > 32) return false;
      if (equipmentId !== 0 && !this.props[String(equipmentId)]) return false;
    }
    if (!isPlainObject(hero.items)) return false;
    for (const [key, amount] of Object.entries(hero.items)) {
      if (!/^[1-9]\d*$/.test(key) || !this.props[key]) return false;
      if (!Number.isInteger(Number(amount)) || amount < 1) return false;
    }
    if (!Array.isArray(payload.visitedFloors) || payload.visitedFloors.length === 0) return false;
    if (!payload.visitedFloors.every((level) => Number.isInteger(Number(level)) && level >= 0 && level <= 50)) return false;
    if (!payload.visitedFloors.map(int).includes(int(hero.floor))) return false;
    if (!isPlainObject(payload.floorDiffs)) return false;
    if (!Object.prototype.hasOwnProperty.call(payload.floorDiffs, String(int(hero.floor)))) return false;
    for (const key of ['shopPurchases', 'defeatedMonsters', 'stepsTaken', 'startedAtUnix']) {
      if (!Number.isInteger(Number(payload[key])) || payload[key] < 0) return false;
    }
    if (typeof payload.gameWon !== 'boolean') return false;
    if (payload.levelEventCache != null) {
      if (!isPlainObject(payload.levelEventCache)) return false;
      for (const [floorKey, eventId] of Object.entries(payload.levelEventCache)) {
        if (!/^(?:[0-9]|[1-4][0-9]|50)$/.test(floorKey)) return false;
        if (!Number.isInteger(Number(eventId)) || !this.events[String(Number(eventId))]) return false;
      }
    }
    for (const [floorKey, diff] of Object.entries(payload.floorDiffs)) {
      if (!/^(?:[0-9]|[1-4][0-9]|50)$/.test(floorKey)) return false;
      const level = Number(floorKey);
      if (!isPlainObject(diff)) return false;
      if (diff.layers != null) {
        if (!isPlainObject(diff.layers)) return false;
        for (const [layerName, layerDiff] of Object.entries(diff.layers)) {
          if (!this.floorTemplates.get(level)?.layers?.[layerName] || !isPlainObject(layerDiff)) return false;
          if (layerDiff.deletes != null && !Array.isArray(layerDiff.deletes)) return false;
          for (const index of layerDiff.deletes ?? []) {
            if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return false;
          }
          if (layerDiff.changes != null && !isPlainObject(layerDiff.changes)) return false;
          for (const [index, cell] of Object.entries(layerDiff.changes ?? {})) {
            const numericIndex = Number(index);
            if (!Number.isInteger(numericIndex) || numericIndex < 0 || numericIndex >= CELL_COUNT || !isPlainObject(cell)) return false;
          }
        }
      }
      if (diff.door_groups != null && !Array.isArray(diff.door_groups)) return false;
      if (diff.monster_events != null && !Array.isArray(diff.monster_events)) return false;
      if (diff.door_events != null && !isPlainObject(diff.door_events)) return false;
      if (diff.completed_events != null && !isPlainObject(diff.completed_events)) return false;
    }
    return true;
  }

  loadSnapshot(payload) {
    if (!this.validateSnapshot(payload)) return false;
    const snapshot = clone(payload);
    normalizeIntegerFloats(snapshot);
    this.hero = snapshot.hero;
    if (!('magic_immune' in this.hero)) this.hero.magic_immune = int(this.hero.shield_id) === 17;
    this.visitedFloors = snapshot.visitedFloors.map(int);
    this.levelEventCache = snapshot.levelEventCache ?? {};
    this.shopPurchases = int(snapshot.shopPurchases);
    this.defeatedMonsters = int(snapshot.defeatedMonsters);
    this.stepsTaken = int(snapshot.stepsTaken);
    this.startedAtUnix = int(snapshot.startedAtUnix);
    this.gameWon = Boolean(snapshot.gameWon);
    this.floorStates = {};
    for (const floorValue of this.visitedFloors) {
      const level = int(floorValue);
      const state = this._buildFreshFloorState(level);
      const diff = snapshot.floorDiffs[String(level)] ?? {};
      for (const [layerName, layerDiff] of Object.entries(diff.layers ?? {})) {
        const cells = state.layers[layerName].cells;
        for (const index of layerDiff.deletes ?? []) cells[int(index)] = null;
        for (const [index, cell] of Object.entries(layerDiff.changes ?? {})) cells[int(index)] = clone(cell);
      }
      if (diff.door_groups) state.door_groups = clone(diff.door_groups);
      if (diff.monster_events) state.monster_events = clone(diff.monster_events);
      if (diff.door_events) state.door_events = clone(diff.door_events);
      if (diff.completed_events) state.completed_events = clone(diff.completed_events);
      this.floorStates[level] = state;
    }
    this.activeEvent = null;
    this.eventStack = [];
    this.eventWaitingForMonster = false;
    this.pendingAfterDialog = null;
    this.resumeEventAfterDialog = false;
    this.emit('stateChanged');
    return true;
  }
}
