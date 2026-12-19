import test from 'node:test';
import assert from 'node:assert/strict';
import { SaveStore, DEFAULT_SETTINGS } from '../src/storage.js';
import { MemoryStorage, createNodeGame } from './test-helpers.mjs';

test('autosave keeps one valid backup and recovers when the main save is corrupt', () => {
  const backing = new MemoryStorage();
  const store = new SaveStore(backing);
  const core = createNodeGame();
  assert.equal(store.saveAuto(core).ok, true);
  const firstIndex = core.getHeroIndex();

  core.move(0);
  assert.equal(store.saveAuto(core).ok, true);
  const secondIndex = core.getHeroIndex();
  assert.notEqual(firstIndex, secondIndex);

  const loaded = store.loadAuto(core);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.recovered, false);
  assert.equal(loaded.state.hero.index, secondIndex);

  store.setRawForTest('auto', '{broken');
  const recovered = store.loadAuto(core);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.state.hero.index, firstIndex);

  store.setRawForTest('backup', 'not-json');
  assert.deepEqual(store.loadAuto(core), { ok: false, error: 'corrupt' });
});

test('manual slots save, load, delete, and reject invalid data without mutating the game', () => {
  const store = new SaveStore(new MemoryStorage());
  const core = createNodeGame();
  core.move(0);
  const savedIndex = core.getHeroIndex();
  assert.equal(store.saveSlot(1, core).ok, true);

  core.move(2);
  assert.notEqual(core.getHeroIndex(), savedIndex);
  const result = store.loadSlot(1, core);
  assert.equal(result.ok, true);
  assert.equal(result.state.hero.index, savedIndex);

  store.setRawForTest(2, '{"format":"muota50-save","formatVersion":1,"savedAt":1,"meta":{},"state":{}}');
  assert.deepEqual(store.loadSlot(2, core), { ok: false, error: 'corrupt' });
  assert.equal(store.deleteSlot(1), true);
  assert.deepEqual(store.loadSlot(1, core), { ok: false, error: 'empty' });
});

test('save writes fail cleanly on quota errors and do not replace a valid autosave', () => {
  const backing = new MemoryStorage();
  const store = new SaveStore(backing);
  const core = createNodeGame();
  assert.equal(store.saveAuto(core).ok, true);
  const original = backing.getItem('muota50:v1:auto');
  core.move(0);
  backing.failWrites = 'QuotaExceededError';
  const failed = store.saveAuto(core);
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'quota');
  assert.equal(backing.getItem('muota50:v1:auto'), original);
});

test('unavailable storage degrades to in-memory game without false save success', () => {
  const store = new SaveStore(null);
  assert.equal(store.persistent, false);
  const core = createNodeGame();
  assert.deepEqual(store.saveAuto(core), { ok: false, error: 'unavailable' });
  assert.deepEqual(store.loadAuto(core), { ok: false, error: 'empty' });
});

test('active story saves report busy instead of serializing transient event state', () => {
  const store = new SaveStore(new MemoryStorage());
  const core = createNodeGame();
  core.startEvent(1);
  assert.deepEqual(store.saveSlot(1, core), { ok: false, error: 'busy' });
});

test('settings round-trip and clamp out-of-range values', () => {
  const store = new SaveStore(new MemoryStorage());
  assert.deepEqual(store.loadSettings(), DEFAULT_SETTINGS);
  const saved = store.saveSettings({
    musicEnabled: false,
    sfxEnabled: true,
    musicVolume: 4,
    sfxVolume: -2,
    showDamage: false,
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.settings.musicVolume, 1);
  assert.equal(saved.settings.sfxVolume, 0);
  assert.deepEqual(store.loadSettings(), saved.settings);
});
