import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson } from './test-helpers.mjs';

test('pinned classic content counts match the source archive', () => {
  assert.equal(Object.keys(readJson('data/monster.json')).length, 34);
  assert.equal(Object.keys(readJson('data/prop.json')).length, 32);
  assert.equal(Object.keys(readJson('data/npc.json')).length, 39);
  assert.equal(Object.keys(readJson('data/event.json')).length, 27);
  assert.equal(Object.keys(readJson('data/door.json')).length, 6);
  const floors = readJson('data/floors.json').floors;
  assert.equal(floors.length, 51);
  assert.deepEqual(floors.map((floor) => floor.level), Array.from({ length: 51 }, (_, index) => index));
  assert.ok(floors.every((floor) => floor.width === 11 && floor.height === 11));
});

test('source manifest hashes prove assets, data, and licenses are unmodified', () => {
  const manifest = readJson('SOURCE_MANIFEST.json');
  assert.ok(manifest.files.length >= 175);
  for (const entry of manifest.files) {
    const file = path.join(ROOT, entry.path);
    assert.ok(fs.existsSync(file), `missing source-pinned file: ${entry.path}`);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(hash, entry.sha256, `hash mismatch for ${entry.path}`);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'licenses/magic-tower-50-remaster-LICENSE.txt'), 'utf8'), /MIT License/);
  assert.match(fs.readFileSync(path.join(ROOT, 'licenses/mota-js-LICENSE.md'), 'utf8'), /BSD 3-Clause License/);
});

test('all static floor sprites and database sprites exist locally', () => {
  const manifest = new Set(readJson('data/asset-manifest.json').classic);
  const floors = readJson('data/floors.json').floors;
  const referenced = new Set();
  for (const floor of floors) {
    for (const layer of Object.values(floor.layers)) {
      for (const cell of layer.cells) {
        if (cell?.sprite) referenced.add(String(cell.sprite));
      }
    }
  }
  for (const sprite of referenced) {
    assert.ok(manifest.has(sprite), `floor sprite missing from manifest: ${sprite}`);
    assert.ok(fs.existsSync(path.join(ROOT, `assets/classic/${sprite}.png`)), `floor sprite missing: ${sprite}`);
  }
  for (const monster of Object.values(readJson('data/monster.json'))) {
    const sprite = String(monster.spriteId ?? monster.id);
    if (sprite === '133') continue; // Classic renderer intentionally reuses 132 for the transformed boss.
    assert.ok(manifest.has(`${sprite}_0`), `monster sprite missing: ${sprite}_0`);
  }
  for (const prop of Object.values(readJson('data/prop.json'))) {
    assert.ok(manifest.has(prop.spriteId), `prop sprite missing: ${prop.spriteId}`);
  }
  for (const npc of Object.values(readJson('data/npc.json'))) {
    assert.ok(manifest.has(`${npc.spriteId}_0`), `npc sprite missing: ${npc.spriteId}_0`);
  }
});

test('original event text and all seven sound effects are present', () => {
  const events = readJson('data/event.json');
  const npcs = readJson('data/npc.json');
  const flattened = JSON.stringify({ events, npcs });
  assert.match(flattened, /魔王Zero说：欢迎来到魔塔/);
  assert.match(flattened, /不能直接到50层/);
  for (const file of [
    'attack.mp3', 'beAttacked.mp3', 'door.mp3', 'eat.mp3',
    'level3Event.mp3', 'skeleton.mp3', 'vampire.mp3',
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, 'assets/audio', file)), `missing sound: ${file}`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/bgm/classic-bgm.mp3')));
});
