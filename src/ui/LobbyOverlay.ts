import type { AiTier, RulesetConfig } from '../engine/types';
import { DEFAULT_RULESET } from '../engine/types';
import { sanitizeRoomCode } from '../net/PvpTransport';

export interface LobbyActions {
  onStartSolo: (tier: AiTier, ruleset: RulesetConfig) => void;
  onStartLocal: (ruleset: RulesetConfig) => void;
  onHostRoom: (ruleset: RulesetConfig) => void;
  onJoinRoom: (code: string) => void;
  onCopyCode: () => void;
  onShareLink: () => void;
  onCancelOnline: () => void;
}

export class LobbyOverlay {
  private layer = document.getElementById('title-layer')!;
  private titleSub = document.getElementById('title-sub')!;
  private mainBar = document.getElementById('title-main-bar')!;
  private onlineBar = document.getElementById('title-online-bar')!;
  private rulesStrip = document.getElementById('rules-strip')!;

  private roomSetupRow = document.getElementById('room-setup-row')!;
  private roomLiveBox = document.getElementById('room-live-box')!;
  private roomCodeDisplay = document.getElementById('room-code-display')!;
  private roomStatusText = document.getElementById('room-status-text')!;
  private roomShareRow = document.getElementById('room-share-row')!;
  private roomInput = document.getElementById('input-room-code') as HTMLInputElement;

  private aiTier: AiTier = 'brawler';
  private ruleset: RulesetConfig = { ...DEFAULT_RULESET };

  constructor(actions: LobbyActions) {
    document.getElementById('btn-mode-solo')!.addEventListener('click', () => {
      actions.onStartSolo(this.aiTier, this.getRuleset());
    });
    document.getElementById('btn-mode-local')!.addEventListener('click', () => {
      actions.onStartLocal(this.getRuleset());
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
      aiGroup.querySelectorAll('.text-opt').forEach((el) => el.classList.remove('is-active'));
      btn.classList.add('is-active');
    });

    // Inline Rules toggle from top-left RULES
    document.getElementById('btn-rules-toggle')!.addEventListener('click', () => {
      this.rulesStrip.classList.toggle('hidden');
    });

    // Target score selector
    const targetGroup = document.getElementById('target-score-group')!;
    targetGroup.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-target]');
      if (!btn) return;
      this.ruleset.targetScore = Number(btn.dataset.target) as 5 | 7 | 1;
      targetGroup.querySelectorAll('.text-opt').forEach((el) => el.classList.remove('is-active'));
      btn.classList.add('is-active');
      this.updateTitleSub();
    });

    // Borderless modifier toggles
    const butterBtn = document.getElementById('opt-butterfingers')!;
    butterBtn.addEventListener('click', () => {
      this.ruleset.butterfingers = !this.ruleset.butterfingers;
      butterBtn.classList.toggle('is-active', this.ruleset.butterfingers);
    });

    const doubleBtn = document.getElementById('opt-counter-double')!;
    doubleBtn.addEventListener('click', () => {
      this.ruleset.counterDoublePoints = !this.ruleset.counterDoublePoints;
      doubleBtn.classList.toggle('is-active', this.ruleset.counterDoublePoints);
    });

    // Online Room Code inline controls
    const cancelOnline = () => {
      actions.onCancelOnline();
      this.showMainView();
    };
    document.getElementById('btn-online-back')!.addEventListener('click', cancelOnline);
    document.getElementById('btn-cancel-room')!.addEventListener('click', cancelOnline);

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

  private updateTitleSub(): void {
    const t = this.ruleset.targetScore;
    this.titleSub.textContent = t === 1 ? '1-HIT SUDDEN DEATH!' : `A BEST OF ${t}!`;
  }

  public getRuleset(): RulesetConfig {
    return { ...this.ruleset };
  }

  public show(): void {
    this.layer.classList.remove('hidden');
  }

  public hide(): void {
    this.layer.classList.add('hidden');
    this.rulesStrip.classList.add('hidden');
  }

  public showMainView(): void {
    this.onlineBar.classList.add('hidden');
    this.mainBar.classList.remove('hidden');
    this.roomSetupRow.classList.remove('hidden');
    this.roomLiveBox.classList.add('hidden');
  }

  public showOnlineView(prefillCode?: string): void {
    this.mainBar.classList.add('hidden');
    this.onlineBar.classList.remove('hidden');
    this.roomSetupRow.classList.remove('hidden');
    this.roomLiveBox.classList.add('hidden');
    if (prefillCode) {
      this.roomInput.value = sanitizeRoomCode(prefillCode);
    }
  }

  public isOnlineViewOpen(): boolean {
    return !this.onlineBar.classList.contains('hidden');
  }

  public setRoomLiveStatus(code: string, status: string, showShare: boolean): void {
    this.roomSetupRow.classList.add('hidden');
    this.roomLiveBox.classList.remove('hidden');
    this.roomCodeDisplay.textContent = code.split('').join(' ');
    this.roomStatusText.textContent = status.toUpperCase();
    this.roomShareRow.classList.toggle('hidden', !showShare);
  }
}
