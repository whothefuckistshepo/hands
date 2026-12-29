export type SfxName =
  | 'clap'
  | 'hit_bright'
  | 'whip'
  | 'dodge'
  | 'perfect'
  | 'miss'
  | 'wow';

const STORAGE_SFX_KEY = 'hands_sfx_muted';
const STORAGE_BGM_KEY = 'hands_bgm_muted';

/**
 * Web Audio engine loading all 8 original extracted Unity audio clips.
 * Features Unity-style pitch randomization, layered slap impacts, dynamic BGM speed-up,
 * procedural subtle fake twitch & tension ticks, and iOS Safari unlock on first gesture.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loadingPromise: Promise<void> | null = null;
  private bgmSource: AudioBufferSourceNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmRateTarget = 1.0;

  public sfxMuted = false;
  public bgmMuted = false;

  constructor() {
    try {
      this.sfxMuted = localStorage.getItem(STORAGE_SFX_KEY) === '1';
      this.bgmMuted = localStorage.getItem(STORAGE_BGM_KEY) === '1';
    } catch {
      // Ignore storage errors
    }
  }

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this.bgmMuted ? 0 : 0.24;
      this.bgmGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (!this.loadingPromise) {
      this.loadingPromise = this.preloadAll();
    }
  }

  private async preloadAll(): Promise<void> {
    const manifest: Record<string, string> = {
      bgm_boss: './assets/audio/bgm_boss.mp3',
      clap: './assets/audio/sfx_clap.mp3',
      hit_bright: './assets/audio/sfx_hit_bright.mp3',
      whip: './assets/audio/sfx_whip.mp3',
      dodge: './assets/audio/sfx_dodge.mp3',
      perfect: './assets/audio/sfx_perfect.mp3',
      miss: './assets/audio/sfx_miss.mp3',
      wow: './assets/audio/sfx_wow.mp3',
    };

    await Promise.all(
      Object.entries(manifest).map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok || !this.ctx) return;
          const arr = await res.arrayBuffer();
          const buf = await this.ctx.decodeAudioData(arr);
          this.buffers.set(key, buf);
        } catch {
          // Non-fatal: keep gameplay running silently if audio fails
        }
      }),
    );

    if (!this.bgmMuted && !this.bgmSource) {
      this.startBgm();
    }
  }

  public startBgm(): void {
    if (!this.ctx || !this.bgmGain) return;
    const buf = this.buffers.get('bgm_boss');
    if (!buf) return;
    this.stopBgm();

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = this.bgmRateTarget;
    src.connect(this.bgmGain);
    src.start(0);
    this.bgmSource = src;
  }

  public stopBgm(): void {
    if (this.bgmSource) {
      try {
        this.bgmSource.stop();
        this.bgmSource.disconnect();
      } catch {
        // ignore
      }
      this.bgmSource = null;
    }
  }

  public setBgmIntensity(level: 'normal' | 'match_point' | 'sudden_death'): void {
    const rate = level === 'sudden_death' ? 1.13 : level === 'match_point' ? 1.07 : 1.0;
    this.bgmRateTarget = rate;
    if (this.bgmSource && this.ctx) {
      this.bgmSource.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.25);
    }
  }

  public toggleSfxMute(): boolean {
    this.sfxMuted = !this.sfxMuted;
    try {
      localStorage.setItem(STORAGE_SFX_KEY, this.sfxMuted ? '1' : '0');
    } catch {
      // ignore
    }
    return this.sfxMuted;
  }

  public toggleBgmMute(): boolean {
    this.bgmMuted = !this.bgmMuted;
    try {
      localStorage.setItem(STORAGE_BGM_KEY, this.bgmMuted ? '1' : '0');
    } catch {
      // ignore
    }
    if (this.bgmGain && this.ctx) {
      this.bgmGain.gain.setTargetAtTime(this.bgmMuted ? 0 : 0.24, this.ctx.currentTime, 0.08);
    }
    if (!this.bgmMuted && !this.bgmSource) {
      this.startBgm();
    }
    return this.bgmMuted;
  }

  public play(name: SfxName, volume = 0.75, minPitch = 0.95, maxPitch = 1.05): void {
    if (this.sfxMuted || !this.ctx) return;
    const buf = this.buffers.get(name);
    if (!buf) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const pitch = minPitch + Math.random() * (maxPitch - minPitch);
    src.playbackRate.value = pitch;

    const gain = this.ctx.createGain();
    gain.gain.value = volume;

    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(0);
  }

  public playHit(isCounter: boolean, streak: number): void {
    this.play('clap', isCounter ? 0.9 : 0.72, 0.9, 1.1);
    this.play('hit_bright', isCounter ? 0.8 : 0.65, 0.82, 1.02);
    if (isCounter) {
      this.play('whip', 0.92, 0.96, 1.08);
    }
    if (streak === 3) {
      window.setTimeout(() => this.play('wow', 0.95, 1.0, 1.05), 110);
    }
  }

  public playPerfectDodge(): void {
    this.play('dodge', 0.7, 1.05, 1.2);
    this.play('perfect', 0.92, 1.0, 1.08);
  }

  public playMiss(): void {
    this.play('miss', 0.62, 0.85, 1.0);
  }

  public playFakeTwitch(): void {
    if (this.sfxMuted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.065);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playBaited(): void {
    if (this.sfxMuted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(560, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.14);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playTensionTick(urgent: boolean): void {
    if (this.sfxMuted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(urgent ? 880 : 620, now);
    gain.gain.setValueAtTime(urgent ? 0.08 : 0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  public playCoilCue(): void {
    if (this.sfxMuted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(310, now + 0.14);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playCommitSnap(enraged: boolean, coiled: boolean): void {
    this.play(
      'dodge',
      enraged ? 0.72 : coiled ? 0.62 : 0.48,
      enraged ? 1.18 : coiled ? 1.08 : 0.94,
      enraged ? 1.32 : coiled ? 1.2 : 1.06,
    );
  }
}
