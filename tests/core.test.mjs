import test from 'node:test';
import assert from 'node:assert/strict';
import { createNodeGame, loadNodeDatasets } from './test-helpers.mjs';

test('data snapshot covers all 51 floors and all entities', () => {
  const core = createNodeGame();
  assert.equal(core.floorTemplates.size, 51);
  assert.equal(core.getFloorLevel(), 1);
  assert.equal(core.getHeroIndex(), 115);
  assert.equal(core.hero.hp, 1000);
  assert.equal(core.hero.attack, 100);
  assert.equal(core.hero.defence, 100);
  assert.equal(core.itemCount(1), 0);
});

test('combat uses hero-first deterministic damage and rejects lethal fights', () => {
  const core = createNodeGame();
  core.hero.attack = 11;
  core.hero.defence = 10;
  // Green slime: HP 35, ATK 18, DEF 1. Four hero attacks, three counters.
  assert.equal(core.predictedDamage(100), 24);
  core.hero.hp = 24;
  const blocked = core._fightMonster(2);
  assert.equal(blocked.changed, undefined);
  assert.equal(core.hero.hp, 24);
  assert.ok(core._visibleCell(core.getCells('monster')[2]));

  core.hero.hp = 25;
  const won = core._fightMonster(2);
  assert.equal(won.changed, true);
  assert.equal(core.hero.hp, 1);
  assert.equal(core.hero.gold, 1);
  assert.equal(core.defeatedMonsters, 1);
  assert.equal(core._visibleCell(core.getCells('monster')[2]), null);
});

test('first attack adds one counter and cross doubles effective attack', () => {
  const core = createNodeGame();
  core.hero.attack = 11;
  core.hero.defence = 10;
  assert.equal(core.predictedDamage(100, { id: 100, first_attack: true }), 32);

  const crossMonster = Object.values(core.monsters).find((monster) => Number(monster.extraDamage) === 28);
  assert.ok(crossMonster, 'classic data must include a cross-sensitive monster');
  const baseline = core.effectiveHeroAttack(crossMonster);
  const damageBefore = core.predictedDamage(crossMonster.id);
  core._addItem(28, 1);
  assert.equal(core.effectiveHeroAttack(crossMonster), baseline * 2);
  const damageAfter = core.predictedDamage(crossMonster.id);
  assert.ok(damageAfter < damageBefore, 'cross must reduce battle damage for its target family');
});

test('unbreakable monsters return infinity and cannot be fought', () => {
  const core = createNodeGame();
  core.hero.attack = 1;
  core.hero.defence = 1;
  assert.equal(core.predictedDamage(100), -1);
  const result = core._fightMonster(2);
  assert.equal(result.move, false);
  assert.ok(core._visibleCell(core.getCells('monster')[2]));
});

test('shop cost, floor tiers, and purchases match classic rules', () => {
  const core = createNodeGame();
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => core.shopCost(n)), [20, 40, 80, 140, 220]);
  assert.equal(core.shopRatioForFloor(4), 1);
  assert.equal(core.shopRatioForFloor(12), 2);
  assert.equal(core.shopRatioForFloor(32), 4);
  assert.equal(core.shopRatioForFloor(46), 5);

  core.hero.gold = 1000;
  assert.equal(core.buyShop('hp'), true);
  assert.equal(core.hero.hp, 1100);
  assert.equal(core.hero.gold, 980);
  assert.equal(core.buyShop('attack'), true);
  assert.equal(core.hero.attack, 102);
  assert.equal(core.hero.gold, 940);
  assert.equal(core.buyShop('defence'), true);
  assert.equal(core.hero.defence, 104);
  assert.equal(core.hero.gold, 860);
  assert.equal(core.shopPurchases, 3);
});

test('pickup scaling clamps by floor decade', () => {
  const core = createNodeGame();
  assert.deepEqual([0, 1, 10, 11, 20, 31, 50].map((floor) => core.pickupRatio(floor)), [1, 1, 1, 2, 2, 4, 5]);
});

test('lean save snapshot round-trips all dynamic state and rejects corrupt input', () => {
  const core = createNodeGame();
  core.move(0);
  core.hero.gold = 321;
  core._addItem(18, 1);
  core._addItem(21, 2);
  const snapshot = core.serialize();
  const serialized = JSON.stringify(snapshot);
  assert.ok(serialized.length < 20_000);

  const restored = createNodeGame();
  assert.equal(restored.validateSnapshot(snapshot), true);
  assert.equal(restored.loadSnapshot(snapshot), true);
  assert.equal(restored.getHeroIndex(), core.getHeroIndex());
  assert.equal(restored.hero.gold, 321);
  assert.equal(restored.itemCount(18), 1);
  assert.equal(restored.itemCount(21), 2);
  assert.equal(restored.stepsTaken, core.stepsTaken);

  const corrupt = structuredClone(snapshot);
  corrupt.version = 999;
  assert.equal(restored.validateSnapshot(corrupt), false);
  corrupt.version = 1;
  corrupt.hero.floor = 99;
  assert.equal(restored.validateSnapshot(corrupt), false);
});

test('events cannot be saved while dialogue is active', () => {
  const core = createNodeGame();
  assert.equal(core.canSave(), true);
  core.startEvent(1);
  assert.equal(core.canSave(), false);
  while (core.activeEvent || core.pendingAfterDialog || core.resumeEventAfterDialog) {
    if (core.pendingAfterDialog || core.resumeEventAfterDialog) core.acknowledgeDialog();
    else if (core.activeEvent && !core.eventWaitingForMonster) core.continueEvent();
    else break;
  }
  assert.equal(core.canSave(), true);
  assert.equal(core.getFloorLevel(), 2);
});
