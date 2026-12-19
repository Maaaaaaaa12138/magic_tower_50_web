import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameCore } from '../src/core.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));
}

export function loadNodeDatasets() {
  const map = {
    monsters: 'monster.json',
    props: 'prop.json',
    doors: 'door.json',
    npcs: 'npc.json',
    events: 'event.json',
    rules: 'rules.json',
    floors: 'floors.json',
    global: 'global.json',
  };
  return Object.fromEntries(
    Object.entries(map).map(([key, file]) => [key, readJson(`data/${file}`)]),
  );
}

export function createNodeGame() {
  return new GameCore(loadNodeDatasets());
}

export class MemoryStorage {
  constructor() {
    this.map = new Map();
    this.failWrites = null;
  }

  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    if (this.failWrites) {
      const error = new Error('storage write failed');
      error.name = this.failWrites;
      throw error;
    }
    this.map.set(key, String(value));
  }

  removeItem(key) {
    this.map.delete(key);
  }
}
