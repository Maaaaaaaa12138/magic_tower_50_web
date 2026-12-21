const PREFIX = 'muota50:v1:';
const AUTO_KEY = `${PREFIX}auto`;
const BACKUP_KEY = `${PREFIX}auto-backup`;
const SETTINGS_KEY = `${PREFIX}settings`;
const SAVE_FORMAT = 'muota50-save';
const SAVE_FORMAT_VERSION = 1;

export const DEFAULT_SETTINGS = Object.freeze({
  musicEnabled: true,
  sfxEnabled: true,
  musicVolume: 0.55,
  sfxVolume: 0.72,
  showDamage: true,
});

const clone = (value) => structuredClone(value);
const slotKey = (slot) => `${PREFIX}slot:${slot}`;

function safeParse(text) {
  if (typeof text !== 'string' || !text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, Number(value)));
}

export class SaveStore {
  constructor(storage = globalThis.localStorage) {
    this.memory = new Map();
    this.storage = storage;
    this.persistent = this._probeStorage();
  }

  _probeStorage() {
    if (!this.storage) return false;
    const probe = `${PREFIX}probe`;
    try {
      this.storage.setItem(probe, '1');
      this.storage.removeItem(probe);
      return true;
    } catch {
      return false;
    }
  }

  _read(key) {
    try {
      if (this.storage) {
        const value = this.storage.getItem(key);
        if (value != null) return value;
      }
    } catch {
      // Fall through to the in-memory session copy.
    }
    return this.memory.get(key) ?? null;
  }

  _write(key, value) {
    if (!this.storage) return { ok: false, error: 'unavailable' };
    try {
      this.storage.setItem(key, value);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.name === 'QuotaExceededError' ? 'quota' : 'unavailable' };
    }
  }

  _remove(key) {
    try {
      if (this.storage) this.storage.removeItem(key);
      this.memory.delete(key);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.name ?? 'unknown' };
    }
  }

  makeEnvelope(core) {
    if (!core.canSave()) return null;
    const now = Date.now();
    const elapsed = Math.max(0, Math.floor(now / 1000) - Number(core.startedAtUnix || 0));
    return {
      format: SAVE_FORMAT,
      formatVersion: SAVE_FORMAT_VERSION,
      savedAt: now,
      meta: {
        floor: core.getFloorLevel(),
        hp: Number(core.hero.hp),
        attack: Number(core.hero.attack),
        defence: Number(core.hero.defence),
        gold: Number(core.hero.gold),
        steps: core.stepsTaken,
        defeated: core.defeatedMonsters,
        playedSeconds: elapsed,
        won: Boolean(core.gameWon),
      },
      state: core.serialize(),
    };
  }

  parseEnvelope(raw, core) {
    const value = typeof raw === 'string' ? safeParse(raw) : raw;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (value.format !== SAVE_FORMAT || value.formatVersion !== SAVE_FORMAT_VERSION) return null;
    if (!Number.isFinite(Number(value.savedAt)) || !value.meta || typeof value.meta !== 'object') return null;
    const meta = value.meta;
    if (!Number.isInteger(Number(meta.floor)) || meta.floor < 0 || meta.floor > 50) return null;
    for (const key of ['hp', 'attack', 'defence', 'gold', 'steps', 'defeated', 'playedSeconds']) {
      if (!Number.isFinite(Number(meta[key])) || meta[key] < 0) return null;
    }
    if (!core.validateSnapshot(value.state)) return null;
    return value;
  }

  saveAuto(core) {
    const envelope = this.makeEnvelope(core);
    if (!envelope) return { ok: false, error: 'busy' };
    if (!this.persistent) return { ok: false, error: 'unavailable' };
    const serialized = JSON.stringify(envelope);
    const previousRaw = this._read(AUTO_KEY);
    const previous = this.parseEnvelope(previousRaw, core);
    if (previous) {
      const backupWrite = this._write(BACKUP_KEY, previousRaw);
      if (!backupWrite.ok) return { ok: false, error: backupWrite.error };
    }
    const write = this._write(AUTO_KEY, serialized);
    if (!write.ok) return write;
    return { ok: true, envelope };
  }

  saveSlot(slot, core) {
    if (![1, 2, 3].includes(Number(slot))) return { ok: false, error: 'slot' };
    const envelope = this.makeEnvelope(core);
    if (!envelope) return { ok: false, error: 'busy' };
    if (!this.persistent) return { ok: false, error: 'unavailable' };
    const write = this._write(slotKey(Number(slot)), JSON.stringify(envelope));
    if (!write.ok) return write;
    return { ok: true, envelope };
  }

  loadAuto(core) {
    const candidates = [
      { source: 'auto', key: AUTO_KEY, label: '自动存档' },
      { source: 'backup', key: BACKUP_KEY, label: '自动存档备份' },
    ];
    let sawCandidate = false;
    let sawInvalid = false;
    for (const candidate of candidates) {
      const raw = this._read(candidate.key);
      if (raw == null) continue;
      sawCandidate = true;
      const envelope = this.parseEnvelope(raw, core);
      if (envelope) {
        return {
          ok: true,
          state: envelope.state,
          meta: envelope.meta,
          savedAt: envelope.savedAt,
          source: candidate.source,
          label: candidate.label,
          recovered: candidate.source !== 'auto',
        };
      }
      sawInvalid = true;
    }
    return { ok: false, error: sawCandidate && sawInvalid ? 'corrupt' : 'empty' };
  }

  loadSlot(slot, core) {
    if (![1, 2, 3].includes(Number(slot))) return { ok: false, error: 'slot' };
    const raw = this._read(slotKey(Number(slot)));
    if (raw == null) return { ok: false, error: 'empty' };
    const envelope = this.parseEnvelope(raw, core);
    if (!envelope) return { ok: false, error: 'corrupt' };
    return {
      ok: true,
      state: envelope.state,
      meta: envelope.meta,
      savedAt: envelope.savedAt,
      source: 'slot',
      label: `存档 ${Number(slot)}`,
      recovered: false,
    };
  }

  deleteSlot(slot) {
    if (![1, 2, 3].includes(Number(slot))) return false;
    return this._remove(slotKey(Number(slot))).ok;
  }

  getSlotInfo(kind, core) {
    if (kind === 'auto') {
      const raw = this._read(AUTO_KEY);
      const envelope = raw == null ? null : this.parseEnvelope(raw, core);
      if (envelope) {
        return { exists: true, valid: true, savedAt: envelope.savedAt, meta: envelope.meta, corrupt: false, backup: false };
      }
      const backupRaw = this._read(BACKUP_KEY);
      const backup = backupRaw == null ? null : this.parseEnvelope(backupRaw, core);
      if (backup) {
        return { exists: true, valid: true, savedAt: backup.savedAt, meta: backup.meta, corrupt: Boolean(raw), backup: true };
      }
      return { exists: raw != null || backupRaw != null, valid: false, corrupt: raw != null, backup: false };
    }
    const raw = this._read(slotKey(Number(kind)));
    const envelope = raw == null ? null : this.parseEnvelope(raw, core);
    if (envelope) return { exists: true, valid: true, savedAt: envelope.savedAt, meta: envelope.meta, corrupt: false };
    return { exists: raw != null, valid: false, corrupt: raw != null };
  }

  getRaw(key) {
    if (key === 'auto') return this._read(AUTO_KEY);
    if (key === 'backup') return this._read(BACKUP_KEY);
    return this._read(slotKey(Number(key)));
  }

  setRawForTest(key, value) {
    if (key === 'auto') return this._write(AUTO_KEY, value);
    if (key === 'backup') return this._write(BACKUP_KEY, value);
    return this._write(slotKey(Number(key)), value);
  }

  loadSettings() {
    const raw = this._read(SETTINGS_KEY);
    const parsed = safeParse(raw);
    if (!parsed || typeof parsed !== 'object') return clone(DEFAULT_SETTINGS);
    return {
      musicEnabled: parsed.musicEnabled !== false,
      sfxEnabled: parsed.sfxEnabled !== false,
      musicVolume: clamp(parsed.musicVolume ?? DEFAULT_SETTINGS.musicVolume, 0, 1),
      sfxVolume: clamp(parsed.sfxVolume ?? DEFAULT_SETTINGS.sfxVolume, 0, 1),
      showDamage: parsed.showDamage !== false,
    };
  }

  saveSettings(settings) {
    const normalized = {
      musicEnabled: Boolean(settings.musicEnabled),
      sfxEnabled: Boolean(settings.sfxEnabled),
      musicVolume: clamp(settings.musicVolume, 0, 1),
      sfxVolume: clamp(settings.sfxVolume, 0, 1),
      showDamage: Boolean(settings.showDamage),
    };
    const write = this._write(SETTINGS_KEY, JSON.stringify(normalized));
    return { ok: write.ok, settings: normalized, error: write.error };
  }
}
