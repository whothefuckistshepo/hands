import './styles/main.css';
import { SoundEngine } from './audio/SoundEngine';
import { COLORS, FRAME_DATA } from './engine/constants';
import { CpuBrain } from './engine/CpuBrain';
import { GameSimulation } from './engine/GameSimulation';
import type {
  ActionType,
  GameEvent,
  GameMode,
  RulesetConfig,
  Side,
} from './engine/types';
import { DEFAULT_RULESET } from './engine/types';
import { OnlineMatchCoordinator } from './net/OnlineMatchCoordinator';
import {
  PvpTransport,
  readRoomCodeFromUrl,
  shareOrCopyInvite,
} from './net/PvpTransport';
import { loadGameAssets } from './render/AssetLoader';
import { CanvasRenderer } from './render/CanvasRenderer';
import { VfxSystem } from './render/VfxSystem';
import { HudController } from './ui/HudController';
import { LobbyOverlay } from './ui/LobbyOverlay';
import { TouchInputController } from './ui/TouchInputController';

class HandsApp {
  private sim = new GameSimulation();
  private cpu = new CpuBrain('right', 'brawler');
  private vfx = new VfxSystem();
  private sound = new SoundEngine();
  private transport = new PvpTransport();
  private online: OnlineMatchCoordinator;

  private canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  private renderer: CanvasRenderer;
  private hud = new HudController();
  private lobby: LobbyOverlay;
  private touch: TouchInputController;

  private mode: GameMode = 'solo';
  private ruleset: RulesetConfig = { ...DEFAULT_RULESET };
  private inLobby = true;
  private lastFrameAt = 0;
  private lastTensionTickBucket = -1;

  constructor() {
    this.renderer = new CanvasRenderer(
      this.canvas,
      {
        pixelSky: null,
        leftFront: null,
        leftBack: null,
        rightFront: null,
        rightBack: null,
        turnCircle: null,
      },
      this.vfx,
    );

    this.online = new OnlineMatchCoordinator(this.sim, this.transport, {
      onMatchStarted: (_starter, ruleset) => {
        this.ruleset = { ...ruleset };
        this.enterMatch('online');
      },
      onRematchRequest: () => {
        this.hud.setOpponentWantsRematch();
        this.hud.showToast('Opponent wants a rematch!');
      },
      onRulesetUpdated: (ruleset) => {
        this.ruleset = { ...ruleset };
      },
    });

    this.transport.onStateChange((state, info) => {
      if (this.mode === 'online' || this.lobby.isOnlineViewOpen()) {
        if (state === 'hosting' || state === 'joining') {
          this.lobby.setRoomLiveStatus(
            this.transport.getRoomCode(),
            info ?? 'Waiting for opponent...',
            state === 'hosting',
          );
        } else if (state === 'connected_webrtc' || state === 'connected_local') {
          this.hud.showToast(info ?? 'Opponent connected!');
        } else if (state === 'disconnected') {
          this.hud.showToast(info ?? 'Opponent disconnected', 4000);
        }
      }
    });

    this.transport.onRttChange((rtt) => {
      this.hud.updatePing(rtt);
    });

    this.touch = new TouchInputController(
      this.canvas,
      (side, action) => this.dispatchPlayerAction(side, action),
      () => ({
        mode: this.mode,
        localSide: this.getLocalSide(),
        turn: this.sim.getTurn(),
        active: !this.inLobby && this.sim.isActive() && !this.sim.isGameOver(),
      }),
    );

    this.lobby = new LobbyOverlay({
      onStartSolo: (tier, ruleset) => {
        this.unlockAudio();
        this.cpu.setTier(tier);
        this.cpu.reset();
        this.ruleset = { ...ruleset };
        this.startOfflineMatch('solo');
      },
      onStartLocal: (ruleset) => {
        this.unlockAudio();
        this.ruleset = { ...ruleset };
        this.startOfflineMatch('local');
      },
      onStartTabletop: (ruleset) => {
        this.unlockAudio();
        this.ruleset = { ...ruleset };
        this.startOfflineMatch('tabletop');
      },
      onHostRoom: (ruleset) => {
        this.unlockAudio();
        this.mode = 'online';
        this.ruleset = { ...ruleset };
        this.online.startSession();
        this.sim.setRuleset(ruleset);
        const code = this.transport.hostRoom(undefined, ruleset);
        this.lobby.setRoomLiveStatus(code, 'Share this code with your friend!', true);
      },
      onJoinRoom: (code) => {
        this.unlockAudio();
        this.mode = 'online';
        this.online.startSession();
        const ok = this.transport.joinRoom(code);
        if (ok) {
          this.lobby.setRoomLiveStatus(code, 'Joining room...', false);
        }
      },
      onCopyCode: () => {
        const code = this.transport.getRoomCode();
        if (!code) return;
        navigator.clipboard?.writeText(code).catch(() => {});
        this.hud.showToast(`Copied code: ${code}`);
      },
      onShareLink: () => {
        const code = this.transport.getRoomCode();
        if (!code) return;
        void shareOrCopyInvite(code).then((res) => {
          if (res === 'copied') this.hud.showToast('Invite link copied!');
          else if (res === 'failed') this.hud.showToast(`Room code: ${code}`);
        });
      },
      onToggleSfx: () => {
        const muted = this.sound.toggleSfxMute();
        this.hud.updateAudioButtons(muted, this.sound.bgmMuted);
        return muted;
      },
      onToggleBgm: () => {
        this.unlockAudio();
        const muted = this.sound.toggleBgmMute();
        this.hud.updateAudioButtons(this.sound.sfxMuted, muted);
        return muted;
      },
      onToggleHaptics: () => this.touch.toggleHaptics(),
      onCancelOnline: () => {
        this.online.stopSession();
        this.transport.disconnect();
      },
    });

    this.lobby.setSfxMuted(this.sound.sfxMuted);
    this.lobby.setBgmMuted(this.sound.bgmMuted);
    this.lobby.setHapticsEnabled(this.touch.isHapticsEnabled());
    this.hud.updateAudioButtons(this.sound.sfxMuted, this.sound.bgmMuted);

    this.bindChromeControls();
    this.bindKeyboardControls();
    this.bindResize();

    // Put sim in idle preview state behind title card
    this.sim.resetMatch(DEFAULT_RULESET, 'left', false);

    // Load original extracted sprites
    void loadGameAssets().then((assets) => {
      this.renderer.setAssets(assets);
    });

    // Auto-jump into Room Code Join view when opened from an invite link (?room=XXXX)
    const inviteCode = readRoomCodeFromUrl();
    if (inviteCode) {
      this.lobby.showOnlineView(inviteCode);
      this.mode = 'online';
      this.online.startSession();
      this.transport.joinRoom(inviteCode);
      this.lobby.setRoomLiveStatus(inviteCode, `Joining room ${inviteCode}...`, false);
    }

    // Register offline PWA service worker in production builds
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }

    this.lastFrameAt = performance.now();
    requestAnimationFrame((now) => this.loop(now));
  }

  private unlockAudio(): void {
    this.sound.unlock();
  }

  private getLocalSide(): Side {
    if (this.mode === 'online') {
      return this.online.getLocalSide();
    }
    return 'left';
  }

  private startOfflineMatch(mode: GameMode): void {
    this.online.stopSession();
    this.transport.disconnect();
    this.sim.setExternalAuthority(false);
    this.vfx.clear();
    this.cpu.reset();
    this.sim.resetMatch(this.ruleset, undefined, true);
    this.enterMatch(mode);
  }

  private enterMatch(mode: GameMode): void {
    this.mode = mode;
    this.inLobby = false;
    this.lastTensionTickBucket = -1;
    this.vfx.clear();
    this.sound.setBgmIntensity('normal');

    this.renderer.setVerticalMode(mode === 'tabletop');
    this.renderer.resize();
    this.lobby.hide();
    this.hud.showMatchChrome(
      mode,
      mode === 'online' ? this.online.getLocalSide() : mode === 'solo' ? 'left' : null,
      this.sim.getRuleset().targetScore,
      mode === 'online' ? this.transport.getRoomCode() : undefined,
    );

    const starter = this.sim.getTurn();
    const startMsg =
      mode === 'solo'
        ? starter === 'left'
          ? 'YOU START!'
          : 'CPU STARTS!'
        : mode === 'online'
          ? starter === this.online.getLocalSide()
            ? 'YOU START!'
            : 'OPPONENT STARTS!'
          : starter === 'left'
            ? 'LEFT STARTS!'
            : 'RIGHT STARTS!';
    this.hud.showCallout(startMsg, COLORS.defaultStatus, false, 1100);
  }

  private returnToMenu(): void {
    this.inLobby = true;
    this.online.stopSession();
    this.transport.disconnect();
    this.vfx.clear();
    this.sound.setBgmIntensity('normal');
    this.renderer.setVerticalMode(false);
    this.renderer.resize();
    this.hud.hideMatchChrome();
    this.touch.hideDeck();
    this.sim.resetMatch(this.ruleset, 'left', false);
    this.lobby.showMainView();
    this.lobby.show();
  }

  private handleRematch(): void {
    this.unlockAudio();
    if (this.mode === 'online') {
      this.online.requestRematch();
      this.hud.setRematchWaiting();
      return;
    }
    this.startOfflineMatch(this.mode);
  }

  private dispatchPlayerAction(side: Side, action: ActionType): void {
    this.unlockAudio();
    if (this.inLobby || !this.sim.isActive() || this.sim.isGameOver()) return;

    if (this.mode === 'online') {
      if (side !== this.online.getLocalSide()) return;
      this.online.submitLocalAction(action);
      return;
    }

    if (this.mode === 'solo' && side !== 'left') return;
    this.sim.submitAction(side, action);
  }

  private bindChromeControls(): void {
    document.getElementById('btn-menu')!.addEventListener('click', () => this.returnToMenu());
    document.getElementById('btn-winner-menu')!.addEventListener('click', () => this.returnToMenu());
    document.getElementById('btn-rematch')!.addEventListener('click', () => this.handleRematch());

    document.getElementById('btn-sfx')!.addEventListener('click', () => {
      const m = this.sound.toggleSfxMute();
      this.hud.updateAudioButtons(m, this.sound.bgmMuted);
      this.lobby.setSfxMuted(m);
    });
    document.getElementById('btn-bgm')!.addEventListener('click', () => {
      this.unlockAudio();
      const m = this.sound.toggleBgmMute();
      this.hud.updateAudioButtons(this.sound.sfxMuted, m);
      this.lobby.setBgmMuted(m);
    });
    document.getElementById('hud-room-badge')!.addEventListener('click', () => {
      const code = this.transport.getRoomCode();
      if (code) {
        void shareOrCopyInvite(code).then((r) => {
          this.hud.showToast(r === 'copied' ? 'Invite link copied!' : `Code: ${code}`);
        });
      }
    });
  }

  private bindKeyboardControls(): void {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (document.activeElement instanceof HTMLInputElement) return;

      const key = e.key.toLowerCase();
      if (key === 'm') {
        const m = this.sound.toggleSfxMute();
        this.hud.updateAudioButtons(m, this.sound.bgmMuted);
        this.lobby.setSfxMuted(m);
        return;
      }

      if (key === 'escape' && !this.inLobby) {
        this.returnToMenu();
        return;
      }

      if (this.inLobby) return;

      // Instant rematch on match end (original V key + Space!)
      if (this.sim.isGameOver()) {
        if (key === 'v' || key === ' ') {
          e.preventDefault();
          this.handleRematch();
        }
        return;
      }

      // Online PvP allows either F/D/S or J/K/L to control your own hand comfortably!
      if (this.mode === 'online') {
        const local = this.online.getLocalSide();
        if (key === 'f' || key === 'j' || key === ' ') {
          e.preventDefault();
          this.dispatchPlayerAction(local, 'slap');
        } else if (key === 'd' || key === 'k') {
          this.dispatchPlayerAction(local, 'dodge');
        } else if (key === 's' || key === 'l') {
          this.dispatchPlayerAction(local, 'fake');
        }
        return;
      }

      // Left / P1 original Unity bindings: F = Slap, D = Dodge, S = Fake
      if (key === 'f') this.dispatchPlayerAction('left', 'slap');
      else if (key === 'd') this.dispatchPlayerAction('left', 'dodge');
      else if (key === 's') this.dispatchPlayerAction('left', 'fake');
      // Right / P2 original Unity bindings: J = Slap, K = Dodge, L = Fake
      else if (key === 'j') this.dispatchPlayerAction('right', 'slap');
      else if (key === 'k') this.dispatchPlayerAction('right', 'dodge');
      else if (key === 'l') this.dispatchPlayerAction('right', 'fake');
    });
  }

  private bindResize(): void {
    window.addEventListener('resize', () => this.renderer.resize());
    window.addEventListener('orientationchange', () => {
      window.setTimeout(() => this.renderer.resize(), 120);
    });
  }

  private loop(now: number): void {
    const dtMs = Math.min(50, Math.max(0, now - this.lastFrameAt));
    this.lastFrameAt = now;

    this.vfx.update(dtMs);

    // Pause simulation during hitstop freeze frames for crisp fighting-game punch!
    if (this.vfx.hitStopMs <= 0) {
      if (this.mode === 'solo' && !this.inLobby) {
        this.cpu.update(this.sim, dtMs);
      }
      if (this.mode === 'online' && !this.inLobby) {
        this.online.tick();
      }
      this.sim.step(dtMs);
    }

    const events = this.sim.drainEvents();
    this.processEvents(events);

    const snap = this.sim.getSnapshot();
    this.checkTensionTicks(snap.tensionMs, snap.active && !snap.gameOver);
    this.renderer.render(snap, dtMs);

    if (!this.inLobby) {
      this.hud.update(snap);
      this.touch.updateDeck(snap, this.mode, this.getLocalSide());
    }

    requestAnimationFrame((t) => this.loop(t));
  }

  private checkTensionTicks(tensionMs: number, active: boolean): void {
    if (!active || tensionMs < FRAME_DATA.TENSION_GRACE_MS) {
      this.lastTensionTickBucket = -1;
      return;
    }
    const elapsed = tensionMs - FRAME_DATA.TENSION_GRACE_MS;
    const step = elapsed > 2000 ? 350 : 600;
    const bucket = Math.floor(elapsed / step);
    if (bucket !== this.lastTensionTickBucket) {
      this.lastTensionTickBucket = bucket;
      this.sound.playTensionTick(elapsed > 2000);
    }
  }

  private processEvents(events: GameEvent[]): void {
    const layout = this.renderer.getLayout();

    for (const ev of events) {
      switch (ev.type) {
        case 'SLAP_START':
          this.sound.play('dodge', ev.enraged ? 0.65 : 0.42, ev.enraged ? 1.15 : 0.9, ev.enraged ? 1.3 : 1.05);
          if (this.mode === 'solo' && ev.side === 'left') {
            this.cpu.recordOpponentAttack(false);
          }
          break;

        case 'FAKE_START':
          this.sound.playFakeTwitch();
          if (this.mode === 'solo' && ev.side === 'left') {
            this.cpu.recordOpponentAttack(true);
          }
          break;

        case 'FAKE_FATIGUE':
          this.hud.showCallout('SLAP NOW!', COLORS.wasted, false, 650);
          break;

        case 'DODGE_START': {
          this.sound.play('dodge', 0.45, 1.05, 1.25);
          const pos = ev.side === 'left' ? layout.leftRest : layout.rightRest;
          const dirX = layout.vertical ? 0 : ev.side === 'left' ? 1 : -1;
          const dirY = layout.vertical ? (ev.side === 'left' ? -1 : 1) : 0;
          this.vfx.triggerDodgeDust(pos.x, pos.y, dirX, dirY);
          break;
        }

        case 'HIT':
        case 'COUNTER_SMACK': {
          const isCounter = ev.type === 'COUNTER_SMACK';
          const isKO =
            ev.scores.left >= this.sim.getRuleset().targetScore ||
            ev.scores.right >= this.sim.getRuleset().targetScore;
          this.sound.playHit(isCounter, ev.streak);
          this.touch.vibrate(isCounter ? [45, 25, 45] : [26]);
          this.vfx.triggerHitImpact(layout.centerX, layout.centerY, ev.attacker, isCounter, isKO);
          this.hud.showCallout(ev.callout, ev.calloutColor, isCounter || ev.streak >= 3, 1200);
          break;
        }

        case 'MISS':
          this.sound.playMiss();
          this.hud.showCallout(ev.callout, ev.calloutColor, ev.butterfingers, 950);
          break;

        case 'PERFECT_DODGE': {
          this.sound.playPerfectDodge();
          this.touch.vibrate([15, 20, 15]);
          const pos = ev.dodger === 'left' ? layout.leftRest : layout.rightRest;
          this.vfx.triggerPerfectDodge(pos.x, pos.y);
          this.hud.showCallout('PERFECT DODGE!', COLORS.perfectDodge, true, 1050);
          break;
        }

        case 'BAITED': {
          this.sound.playBaited();
          this.touch.vibrate([12, 12, 12]);
          const pos = ev.defender === 'left' ? layout.leftRest : layout.rightRest;
          this.vfx.triggerBait(pos.x, pos.y);
          this.hud.showCallout(ev.callout, ev.calloutColor, true, 900);
          break;
        }

        case 'HESITATED':
          this.sound.playMiss();
          this.hud.showCallout('HESITATED!', COLORS.wasted, false, 950);
          break;

        case 'SHUTDOWN':
          this.hud.showToast(`SHUTDOWN! (${ev.brokenStreak} streak broken)`);
          break;

        case 'MATCH_POINT':
          this.sound.setBgmIntensity('match_point');
          break;

        case 'SUDDEN_DEATH':
          this.sound.setBgmIntensity('sudden_death');
          this.hud.showCallout('SUDDEN DEATH!', COLORS.suddenDeath, true, 1400);
          break;

        case 'MATCH_END':
          this.sound.setBgmIntensity('normal');
          window.setTimeout(() => {
            if (!this.inLobby && this.sim.isGameOver()) {
              this.hud.showWinner(
                ev.winner,
                ev.scores,
                ev.stats,
                this.mode,
                this.mode === 'online' ? this.online.getLocalSide() : this.mode === 'solo' ? 'left' : null,
              );
            }
          }, 520);
          break;
      }
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new HandsApp();
});
