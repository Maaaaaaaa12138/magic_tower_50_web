const BGM_SOURCE = './assets/bgm/classic-bgm.mp3';

export const SOUND_FILES = Object.freeze({
  attack: './assets/audio/attack.mp3',
  beAttacked: './assets/audio/beAttacked.mp3',
  door: './assets/audio/door.mp3',
  eat: './assets/audio/eat.mp3',
  level3Event: './assets/audio/level3Event.mp3',
  skeleton: './assets/audio/skeleton.mp3',
  vampire: './assets/audio/vampire.mp3',
});

export class AudioManager {
  constructor(settings) {
    this.settings = { ...settings };
    this.unlocked = false;
    this.started = false;
    this.bgm = new Audio(BGM_SOURCE);
    this.bgm.loop = true;
    this.bgm.preload = 'auto';
    this.bgm.volume = this.settings.musicVolume;
    this.sfxPools = new Map();
    this.sfxCursor = new Map();
    this.pendingBgmPlay = false;
    this.onVisibilityChange = this.onVisibilityChange.bind(this);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  applySettings(settings) {
    this.settings = { ...settings };
    this.bgm.volume = this.settings.musicVolume;
    if (!this.settings.musicEnabled) {
      this.bgm.pause();
    } else if (this.unlocked) {
      this.playBgm();
    }
  }

  async unlock() {
    this.unlocked = true;
    if (this.settings.musicEnabled) await this.playBgm();
  }

  async playBgm() {
    if (!this.unlocked || !this.settings.musicEnabled) return false;
    if (this.started && !this.bgm.paused) return true;
    this.pendingBgmPlay = true;
    try {
      await this.bgm.play();
      this.pendingBgmPlay = false;
      this.started = true;
      return true;
    } catch {
      // The next explicit user gesture will retry playback.
      return false;
    }
  }

  pauseBgm() {
    this.bgm.pause();
  }

  onVisibilityChange() {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.bgm.pause();
    } else if (this.unlocked && this.started && this.settings.musicEnabled) {
      this.playBgm();
    }
  }

  playSfx(name) {
    if (!this.unlocked || !this.settings.sfxEnabled) return;
    const source = SOUND_FILES[name];
    if (!source) return;
    let pool = this.sfxPools.get(name);
    if (!pool) {
      pool = Array.from({ length: 4 }, () => {
        const audio = new Audio(source);
        audio.preload = 'auto';
        return audio;
      });
      this.sfxPools.set(name, pool);
      this.sfxCursor.set(name, 0);
    }
    const cursor = this.sfxCursor.get(name) ?? 0;
    const player = pool[cursor % pool.length];
    this.sfxCursor.set(name, (cursor + 1) % pool.length);
    try {
      player.currentTime = 0;
      player.volume = Math.max(0, Math.min(1, this.settings.sfxVolume));
      const promise = player.play();
      if (promise?.catch) promise.catch(() => {});
    } catch {
      // Ignore individual effects while the page is not allowed to play audio.
    }
  }
}
