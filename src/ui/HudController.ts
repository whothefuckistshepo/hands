import type { GameMode, MatchStats, Side, SimulationSnapshot } from '../engine/types';

export class HudController {
  private btnMenu = document.getElementById('btn-menu')!;
  private btnRules = document.getElementById('btn-rules-toggle')!;
  private rulesStrip = document.getElementById('rules-strip')!;
  private scoreLayer = document.getElementById('score-layer')!;
  private calloutText = document.getElementById('callout-text')!;
  private enragePill = document.getElementById('enrage-pill')!;
  private keyHints = document.getElementById('key-hints')!;
  private keyHintsLeft = document.getElementById('key-hints-left')!;
  private keyHintsRight = document.getElementById('key-hints-right')!;

  private pingBadge = document.getElementById('hud-ping-badge')!;
  private roomBadge = document.getElementById('hud-room-badge')!;
  private btnSfx = document.getElementById('btn-sfx')!;
  private btnBgm = document.getElementById('btn-bgm')!;
  private btnHaptics = document.getElementById('btn-haptics')!;

  private scoreLeftWrap = document.getElementById('score-left-wrap')!;
  private scoreRightWrap = document.getElementById('score-right-wrap')!;
  private labelLeft = document.getElementById('label-left')!;
  private labelRight = document.getElementById('label-right')!;
  private scoreLeftEl = document.getElementById('score-left')!;
  private scoreRightEl = document.getElementById('score-right')!;
  private streakBadge = document.getElementById('streak-badge')!;

  private winnerOverlay = document.getElementById('winner-overlay')!;
  private winnerTitle = document.getElementById('winner-title')!;
  private winnerScoreLine = document.getElementById('winner-score-line')!;
  private rematchHint = document.getElementById('rematch-hint')!;
  private statLeftName = document.getElementById('stat-left-name')!;
  private statRightName = document.getElementById('stat-right-name')!;

  private netToast = document.getElementById('net-toast')!;

  private calloutTimer: number | null = null;
  private toastTimer: number | null = null;
  private lastLeftScore = 0;
  private lastRightScore = 0;

  public showMatchChrome(
    mode: GameMode,
    localSide: Side | null,
    _targetScore: number,
    roomCode?: string,
  ): void {
    this.btnRules.classList.add('hidden');
    this.rulesStrip.classList.add('hidden');
    this.btnMenu.classList.remove('hidden');
    this.scoreLayer.classList.remove('hidden');
    this.winnerOverlay.classList.add('hidden');
    this.keyHints.classList.remove('hidden', 'is-faded');

    if (mode === 'solo') {
      this.labelLeft.textContent = 'YOU';
      this.labelRight.textContent = 'CPU';
      this.keyHintsLeft.textContent = 'F SLAP (HOLD COIL) / S FAKE / D DODGE';
      this.keyHintsRight.classList.add('hidden');
    } else if (mode === 'online') {
      this.labelLeft.textContent = localSide === 'left' ? 'YOU' : 'FOE';
      this.labelRight.textContent = localSide === 'right' ? 'YOU' : 'FOE';
      this.keyHintsLeft.textContent =
        localSide === 'right'
          ? 'J SLAP (HOLD COIL) / L FAKE / K DODGE'
          : 'F SLAP (HOLD COIL) / S FAKE / D DODGE';
      this.keyHintsRight.classList.add('hidden');
    } else {
      this.labelLeft.textContent = 'LEFT';
      this.labelRight.textContent = 'RIGHT';
      this.keyHintsLeft.textContent = 'F SLAP (HOLD COIL) / S FAKE / D DODGE';
      this.keyHintsRight.classList.remove('hidden');
    }

    this.roomBadge.classList.toggle('hidden', !(mode === 'online' && roomCode));
    if (roomCode) {
      this.roomBadge.textContent = `ROOM ${roomCode}`;
    }
    this.pingBadge.classList.toggle('hidden', mode !== 'online');

    this.lastLeftScore = 0;
    this.lastRightScore = 0;
    this.scoreLeftEl.textContent = '0';
    this.scoreRightEl.textContent = '0';
    this.streakBadge.classList.add('hidden');
    this.enragePill.classList.add('hidden');
  }

  public hideMatchChrome(): void {
    this.btnMenu.classList.add('hidden');
    this.btnRules.classList.remove('hidden');
    this.scoreLayer.classList.add('hidden');
    this.keyHints.classList.add('hidden');
    this.calloutText.classList.add('hidden');
    this.enragePill.classList.add('hidden');
    this.winnerOverlay.classList.add('hidden');
    this.pingBadge.classList.add('hidden');
    this.roomBadge.classList.add('hidden');
  }

  public update(snap: SimulationSnapshot): void {
    if (snap.scores.left !== this.lastLeftScore) {
      const gained = snap.scores.left > this.lastLeftScore;
      this.lastLeftScore = snap.scores.left;
      this.scoreLeftEl.textContent = String(snap.scores.left);
      if (gained) this.triggerSlam(this.scoreLeftEl);
    }
    if (snap.scores.right !== this.lastRightScore) {
      const gained = snap.scores.right > this.lastRightScore;
      this.lastRightScore = snap.scores.right;
      this.scoreRightEl.textContent = String(snap.scores.right);
      if (gained) this.triggerSlam(this.scoreRightEl);
    }

    this.scoreLeftWrap.classList.toggle('is-turn', snap.active && !snap.gameOver && snap.turn === 'left');
    this.scoreRightWrap.classList.toggle('is-turn', snap.active && !snap.gameOver && snap.turn === 'right');

    if (snap.streak >= 2 && snap.active && !snap.gameOver) {
      this.streakBadge.textContent = `x${snap.streak}`;
      this.streakBadge.classList.remove('hidden');
    } else {
      this.streakBadge.classList.add('hidden');
    }

    const maxEnrage = Math.max(snap.left.enragedMs, snap.right.enragedMs);
    if (maxEnrage > 0 && !snap.gameOver) {
      const who = snap.left.enragedMs >= snap.right.enragedMs ? 'LEFT' : 'RIGHT';
      this.enragePill.textContent = `${who} COUNTER ${(maxEnrage / 1000).toFixed(1)}`;
      this.enragePill.classList.remove('hidden');
    } else {
      this.enragePill.classList.add('hidden');
    }

    if (snap.scores.left + snap.scores.right >= 1 || snap.turnSeq >= 3) {
      this.keyHints.classList.add('is-faded');
    }
  }

  private triggerSlam(el: HTMLElement): void {
    el.classList.remove('is-slam');
    void el.offsetWidth;
    el.classList.add('is-slam');
  }

  public showCallout(text: string, color: string, big = false, durationMs = 1150): void {
    if (this.calloutTimer !== null) {
      window.clearTimeout(this.calloutTimer);
      this.calloutTimer = null;
    }
    this.calloutText.textContent = text;
    this.calloutText.style.color = color;
    this.calloutText.classList.remove('hidden', 'is-pop', 'is-big');
    void this.calloutText.offsetWidth;
    this.calloutText.classList.add(big ? 'is-big' : 'is-pop');

    this.calloutTimer = window.setTimeout(() => {
      this.calloutText.classList.add('hidden');
      this.calloutTimer = null;
    }, durationMs);
  }

  public updatePing(rttMs: number): void {
    this.pingBadge.textContent = `${rttMs}ms`;
  }

  public updateAudioButtons(sfxMuted: boolean, bgmMuted: boolean, hapticsOn?: boolean): void {
    this.btnSfx.classList.toggle('is-muted', sfxMuted);
    this.btnBgm.classList.toggle('is-muted', bgmMuted);
    if (hapticsOn !== undefined) {
      this.btnHaptics.classList.toggle('is-muted', !hapticsOn);
    }
  }

  public showToast(msg: string, durationMs = 2200): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.netToast.textContent = msg;
    this.netToast.classList.remove('hidden');
    this.toastTimer = window.setTimeout(() => {
      this.netToast.classList.add('hidden');
      this.toastTimer = null;
    }, durationMs);
  }

  public showWinner(
    winner: Side,
    scores: { left: number; right: number },
    stats: MatchStats,
    mode: GameMode,
    localSide: Side | null,
  ): void {
    let headline = winner === 'left' ? 'LEFT WINS!' : 'RIGHT WINS!';
    if (mode === 'solo') {
      headline = winner === 'left' ? 'YOU WIN!' : 'CPU WINS!';
      this.statLeftName.textContent = 'YOU';
      this.statRightName.textContent = 'CPU';
    } else if (mode === 'online') {
      headline = winner === localSide ? 'YOU WIN!' : 'YOU LOSE!';
      this.statLeftName.textContent = localSide === 'left' ? 'YOU' : 'FOE';
      this.statRightName.textContent = localSide === 'right' ? 'YOU' : 'FOE';
    } else {
      this.statLeftName.textContent = 'LEFT';
      this.statRightName.textContent = 'RIGHT';
    }

    this.winnerTitle.textContent = headline;
    this.winnerScoreLine.textContent = `${scores.left}  —  ${scores.right}`;

    const avg = (arr: number[]) =>
      arr.length ? `${Math.round(arr.reduce((a, b) => a + b, 0) / arr.length)}ms` : '—';

    document.getElementById('stat-l-pd')!.textContent = String(stats.left.perfectDodges);
    document.getElementById('stat-l-cs')!.textContent = String(stats.left.counterSmacks);
    document.getElementById('stat-l-bait')!.textContent = String(stats.left.baits);
    document.getElementById('stat-l-streak')!.textContent = String(stats.left.maxStreak);
    document.getElementById('stat-l-react')!.textContent = avg(stats.left.reactionSamplesMs);

    document.getElementById('stat-r-pd')!.textContent = String(stats.right.perfectDodges);
    document.getElementById('stat-r-cs')!.textContent = String(stats.right.counterSmacks);
    document.getElementById('stat-r-bait')!.textContent = String(stats.right.baits);
    document.getElementById('stat-r-streak')!.textContent = String(stats.right.maxStreak);
    document.getElementById('stat-r-react')!.textContent = avg(stats.right.reactionSamplesMs);

    this.rematchHint.textContent = mode === 'online' ? 'WAIT FOR BOTH PLAYERS' : 'PRESS V OR SPACE';
    this.winnerOverlay.classList.remove('hidden');
  }

  public setRematchWaiting(): void {
    this.rematchHint.textContent = 'WAITING FOR OPPONENT...';
  }

  public setOpponentWantsRematch(): void {
    this.rematchHint.textContent = 'OPPONENT READY — TAP REMATCH';
  }
}
