import type { AiTier, RulesetConfig } from '../engine/types';
import { DEFAULT_RULESET } from '../engine/types';
import { sanitizeRoomCode } from '../net/PvpTransport';

export interface LobbyActions {
  onStartSolo: (tier: AiTier, ruleset: RulesetConfig) => void;
  onStartLocal: (ruleset: RulesetConfig) => void;
  onStartTabletop: (ruleset: RulesetConfig) => void;
  onHostRoom: (ruleset: RulesetConfig) => void;
  onJoinRoom: (code: string) => void;
  onCopyCode: () => void;
  onShareLink: () => void;
  onToggleSfx: () => boolean;
  onToggleBgm: () => boolean;
  onToggleHaptics: () => boolean;
  onCancelOnline: () => void;
}

export class LobbyOverlay {
  private overlay = document.getElementById('lobby-overlay')!;
  private mainView = document.getElementById('lobby-main-view')!;
  private onlineView = document.getElementById('lobby-online-view')!;
  private rulesDrawer = document.getElementById('rules-drawer')!;
  private roomLiveBox = document.getElementById('room-live-box')!;
  private roomCodeDisplay = document.getElementById('room-code-display')!;
  private roomStatusText = document.getElementById('room-status-text')!;
  private roomShareRow = document.getElementById('room-share-row')!;
  private roomInput = document.getElementById('input-room-code') as HTMLInputElement;

  private btnSfx = document.getElementById('btn-lobby-sfx')!;
  private btnBgm = document.getElementById('btn-lobby-bgm')!;
  private btnHaptics = document.getElementById('btn-lobby-haptics')!;

  private aiTier: AiTier = 'brawler';
  private ruleset: RulesetConfig = { ...DEFAULT_RULESET };

  constructor(actions: LobbyActions) {
    // Mode launchers
    document.getElementById('btn-mode-solo')!.addEventListener('click', () => {
      actions.onStartSolo(this.aiTier, this.getRuleset());
    });
    document.getElementById('btn-mode-local')!.addEventListener('click', () => {
      actions.onStartLocal(this.getRuleset());
    });
    document.getElementById('btn-mode-tabletop')!.addEventListener('click', () => {
      actions.onStartTabletop(this.getRuleset());
    });
    document.getElementById('btn-mode-online')!.addEventListener('click', () => {
      this.showOnlineView();
    });

    // AI tier selector
    const aiGroup = document.getElementById('ai-tier-group')!;
    aiGroup.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tier]');
      if (!btn) return;
      this.aiTier = btn.dataset.tier as AiTier;
      aiGroup.querySelectorAll('.seg-btn').forEach((el) => el.classList.remove('is-active'));
      btn.classList.add('is-active');
    });

    // Rules drawer toggle
    const rulesBtn = document.getElementById('btn-toggle-rules')!;
    rulesBtn.addEventListener('click', () => {
      const hidden = this.rulesDrawer.classList.toggle('hidden');
      rulesBtn.textContent = hidden ? 'RULES ▾' : 'RULES ▴';
    });

    // Target score selector
    const targetGroup = document.getElementById('target-score-group')!;
    targetGroup.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-target]');
      if (!btn) return;
      this.ruleset.targetScore = Number(btn.dataset.target) as 5 | 7 | 1;
      targetGroup.querySelectorAll('.seg-btn').forEach((el) => el.classList.remove('is-active'));
      btn.classList.add('is-active');
    });

    // Modifiers
    const butterCheck = document.getElementById('opt-butterfingers') as HTMLInputElement;
    butterCheck.addEventListener('change', () => {
      this.ruleset.butterfingers = butterCheck.checked;
    });
    const doubleCheck = document.getElementById('opt-counter-double') as HTMLInputElement;
    doubleCheck.addEventListener('change', () => {
      this.ruleset.counterDoublePoints = doubleCheck.checked;
    });

    // Footer audio/haptics toggles
    this.btnSfx.addEventListener('click', () => {
      const muted = actions.onToggleSfx();
      this.setSfxMuted(muted);
    });
    this.btnBgm.addEventListener('click', () => {
      const muted = actions.onToggleBgm();
      this.setBgmMuted(muted);
    });
    this.btnHaptics.addEventListener('click', () => {
      const on = actions.onToggleHaptics();
      this.setHapticsEnabled(on);
    });

    // Online Room Code flow
    document.getElementById('btn-online-back')!.addEventListener('click', () => {
      actions.onCancelOnline();
      this.showMainView();
    });

    document.getElementById('btn-host-room')!.addEventListener('click', () => {
      actions.onHostRoom(this.getRuleset());
    });

    const triggerJoin = () => {
      const code = sanitizeRoomCode(this.roomInput.value);
      this.roomInput.value = code;
      if (code.length !== 4) {
        this.roomInput.focus();
        return;
      }
      actions.onJoinRoom(code);
    };

    document.getElementById('btn-join-room')!.addEventListener('click', triggerJoin);
    this.roomInput.addEventListener('input', () => {
      this.roomInput.value = sanitizeRoomCode(this.roomInput.value);
    });
    this.roomInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        triggerJoin();
      }
    });

    document.getElementById('btn-copy-code')!.addEventListener('click', () => {
      actions.onCopyCode();
    });
    document.getElementById('btn-share-link')!.addEventListener('click', () => {
      actions.onShareLink();
    });
  }

  public getRuleset(): RulesetConfig {
    return { ...this.ruleset };
  }

  public show(): void {
    this.overlay.classList.remove('hidden');
  }

  public hide(): void {
    this.overlay.classList.add('hidden');
  }

  public showMainView(): void {
    this.onlineView.classList.add('hidden');
    this.mainView.classList.remove('hidden');
    this.roomLiveBox.classList.add('hidden');
  }

  public showOnlineView(prefillCode?: string): void {
    this.mainView.classList.add('hidden');
    this.onlineView.classList.remove('hidden');
    if (prefillCode) {
      this.roomInput.value = sanitizeRoomCode(prefillCode);
    }
  }

  public isOnlineViewOpen(): boolean {
    return !this.onlineView.classList.contains('hidden');
  }

  public setRoomLiveStatus(code: string, status: string, showShare: boolean): void {
    this.roomLiveBox.classList.remove('hidden');
    this.roomCodeDisplay.textContent = code;
    this.roomStatusText.textContent = status;
    this.roomShareRow.classList.toggle('hidden', !showShare);
  }

  public setSfxMuted(muted: boolean): void {
    this.btnSfx.textContent = muted ? 'SFX: OFF' : 'SFX: ON';
  }

  public setBgmMuted(muted: boolean): void {
    this.btnBgm.textContent = muted ? 'BGM: OFF' : 'BGM: ON';
  }

  public setHapticsEnabled(on: boolean): void {
    this.btnHaptics.textContent = on ? 'VIBE: ON' : 'VIBE: OFF';
  }
}
