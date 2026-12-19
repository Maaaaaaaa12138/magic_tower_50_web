import test from 'node:test';
import assert from 'node:assert/strict';
import { replayClassicRoute } from './replay-classic.mjs';
import { createNodeGame } from './test-helpers.mjs';

test('the 1660-step classic route passes with every audited intermediate state', () => {
  const result = replayClassicRoute({ compareTrace: true });
  assert.deepEqual(result.failures, []);
  const { core } = result;
  assert.equal(core.getFloorLevel(), 50);
  assert.equal(core.gameWon, true);
  assert.equal(core.hero.hp, 21023);
  assert.equal(core.hero.attack, 418);
  assert.equal(core.hero.defence, 517);
  assert.equal(core.hero.gold, 1195);
  assert.equal(core.defeatedMonsters, 467);
  assert.equal(core.stepsTaken, 9297);
  assert.deepEqual(core.itemCount(1), 4);
  assert.equal(core.hasMagicImmunity(), true);
});

test('a completed game produces a compact, valid save and reloads identically', () => {
  const { core } = replayClassicRoute();
  const snapshot = core.serialize();
  const text = JSON.stringify(snapshot);
  assert.ok(text.length < 30_000, `unexpectedly large save: ${text.length}`);
  const restored = createNodeGame();
  assert.equal(restored.validateSnapshot(snapshot), true);
  assert.equal(restored.loadSnapshot(snapshot), true);
  assert.equal(restored.getFloorLevel(), 50);
  assert.equal(restored.gameWon, true);
  assert.equal(restored.hero.hp, 21023);
  assert.equal(restored.hero.attack, 418);
  assert.equal(restored.hero.defence, 517);
  assert.equal(restored.hero.gold, 1195);
  assert.equal(restored.stepsTaken, 9297);
});
