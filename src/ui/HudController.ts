import { FRAME_DATA } from '../engine/constants';
import type { GameMode, MatchStats, Side, SimulationSnapshot } from '../engine/types';

export class HudController {
  private hudBar = document.getElementById('hud-bar')!;
  private scoreboard = document.getElementById('scoreboard')!;
  private tabletopTop = document.getElementById('tabletop-hud-top')!;
  private tabletopBottom = document.getElementById('tabletop-hud-bottom')!;
  private calloutText = document.getElementById('callout-text')!;
  private enragePill = document.getElementById('enrage-pill')!;
  private keyHints = document.getElementById('key-hints')!;
  private keyHintsRight = document.getElementById('key-hints-right')!;

  private modeBadge = document.getElementById('hud-mode-badge')!;
  private pingBadge = document.getElementById('hud-ping-badge')!;
  private roomBadge = document.getElementById('hud-room-badge')!;
  private btnSfx = document.getElementById('btn-sfx')!;
  private btnBgm = document.getElementById('btn-bgm')!;

  private scoreLeftWrap = document.getElementById('score-left-wrap')!;
  private scoreRightWrap = document.getElementById('score-right-wrap')!;
  private labelLeft = document.getElementById('label-left')!;
  private labelRight = document.getElementById('label-right')!;
  private scoreLeftEl = document.getElementById('score-left')!;
  private scoreRightEl = document.getElementById('score-right')!;
  private ttScoreLeftEl = document.getElementById('tt-score-left')!;
  private ttScoreRightEl = document.getElementById('tt-score-right')!;
  private bestOfLabel = document.getElementById('best-of-label')!;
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
    targetScore: number,
    roomCode?: string,
  ): void {
    this.hudBar.classList.remove('hidden');
    this.winnerOverlay.classList.add('hidden');
    this.keyHints.classList.remove('is-faded');

    document.body.classList.remove('mode-solo', 'mode-local', 'mode-tabletop', 'mode-online');
    document.body.classList.add(`mode-${mode}`);

    const isTabletop = mode === 'tabletop';
    this.scoreboard.classList.toggle('hidden', isTabletop);
    this.tabletopTop.classList.toggle('hidden', !isTabletop);
    this.tabletopBottom.classList.toggle('hidden', !isTabletop);
    this.keyHints.classList.toggle('hidden', mode !== 'local');
    this.keyHintsRight.classList.toggle('hidden', mode !== 'local');

    if (mode === 'solo') {
      this.modeBadge.textContent = 'VS CPU';
      this.modeBadge.classList.remove('hidden');
      this.labelLeft.textContent = 'YOU';
      this.labelRight.textContent = 'CPU';
    } else if (mode === 'online') {
      this.modeBadge.textContent = 'ONLINE PVP';
      this.modeBadge.classList.remove('hidden');
      this.labelLeft.textContent = localSide === 'left' ? 'YOU (P1)' : 'FOE (P1)';
      this.labelRight.textContent = localSide === 'right' ? 'YOU (P2)' : 'FOE (P2)';
    } else if (mode === 'tabletop') {
      this.modeBadge.textContent = 'TABLETOP';
      this.modeBadge.classList.remove('hidden');
      this.labelLeft.textContent = 'P1';
      this.labelRight.textContent = 'P2';
    } else {
      this.modeBadge.textContent = '2P LOCAL';
      this.modeBadge.classList.remove('hidden');
      this.labelLeft.textContent = 'LEFT';
      this.labelRight.textContent = 'RIGHT';
    }

    this.roomBadge.classList.toggle('hidden', !(mode === 'online' && roomCode));
    if (roomCode) {
      this.roomBadge.textContent = `ROOM: ${roomCode}`;
    }
    this.pingBadge.classList.toggle('hidden', mode !== 'online');

    this.bestOfLabel.textContent = targetScore === 1 ? '1-HIT KO' : `FIRST TO ${targetScore}`;
    this.lastLeftScore = 0;
    this.lastRightScore = 0;
    this.scoreLeftEl.textContent = '0';
    this.scoreRightEl.textContent = '0';
    this.ttScoreLeftEl.textContent = '0';
    this.ttScoreRightEl.textContent = '0';
    this.streakBadge.classList.add('hidden');
    this.enragePill.classList.add('hidden');
  }

  public hideMatchChrome(): void {
    this.hudBar.classList.add('hidden');
    this.scoreboard.classList.add('hidden');
    this.tabletopTop.classList.add('hidden');
    this.tabletopBottom.classList.add('hidden');
    this.keyHints.classList.add('hidden');
    this.calloutText.classList.add('hidden');
    this.enragePill.classList.add('hidden');
    this.winnerOverlay.classList.add('hidden');
    this.pingBadge.classList.add('hidden');
    this.roomBadge.classList.add('hidden');
    document.body.classList.remove('mode-solo', 'mode-local', 'mode-tabletop', 'mode-online');
  }

  public update(snap: SimulationSnapshot): void {
    // Score updates with slam animation
    if (snap.scores.left !== this.lastLeftScore) {
      const gained = snap.scores.left > this.lastLeftScore;
      this.lastLeftScore = snap.scores.left;
      this.scoreLeftEl.textContent = String(snap.scores.left);
      this.ttScoreLeftEl.textContent = String(snap.scores.left);
      if (gained) this.triggerSlam(this.scoreLeftEl);
    }
    if (snap.scores.right !== this.lastRightScore) {
      const gained = snap.scores.right > this.lastRightScore;
      this.lastRightScore = snap.scores.right;
      this.scoreRightEl.textContent = String(snap.scores.right);
      this.ttScoreRightEl.textContent = String(snap.scores.right);
      if (gained) this.triggerSlam(this.scoreRightEl);
    }

    // Active turn glow
    this.scoreLeftWrap.classList.toggle('is-turn', snap.active && !snap.gameOver && snap.turn === 'left');
    this.scoreRightWrap.classList.toggle('is-turn', snap.active && !snap.gameOver && snap.turn === 'right');

    // Streak badge
    if (snap.streak >= 2 && snap.active && !snap.gameOver) {
      this.streakBadge.textContent = `x${snap.streak}`;
      this.streakBadge.classList.remove('hidden');
    } else {
      this.streakBadge.classList.add('hidden');
    }

    // Dedicated Enraged Counter-Smack countdown pill (never overwritten by Miss text!)
    const maxEnrage = Math.max(snap.left.enragedMs, snap.right.enragedMs);
    if (maxEnrage > 0 && !snap.gameOver) {
      const who = snap.left.enragedMs >= snap.right.enragedMs ? 'LEFT' : 'RIGHT';
      this.enragePill.textContent = `${who} COUNTER: ${(maxEnrage / 1000).toFixed(1)}s`;
      this.enragePill.classList.remove('hidden');
    } else {
      this.enragePill.classList.add('hidden');
    }

    // Fade key hints once action starts
    if (snap.scores.left + snap.scores.right >= 1 || snap.turnSeq >= 3) {
      this.keyHints.classList.add('is-faded');
    }

    // Update Tabletop button states (subtle dimming during cooldown/flinch/not-turn)
    if (!this.tabletopBottom.classList.contains('hidden')) {
      this.updateTabletopButtons('left', snap);
      this.updateTabletopButtons('right', snap);
    }
  }

  private updateTabletopButtons(side: Side, snap: SimulationSnapshot): void {
    const h = side === 'left' ? snap.left : snap.right;
    const isAtk = snap.turn === side;
    const buttons = document.querySelectorAll<HTMLButtonElement>(`[data-tt-side="${side}"]`);
    buttons.forEach((btn) => {
      const act = btn.dataset.ttAction;
      let enabled = snap.active && !snap.gameOver && h.phase === 'idle' && h.stunMs <= 0 && h.flinchMs <= 0;
      if (enabled) {
        if (act === 'slap') enabled = isAtk;
        else if (act === 'fake') enabled = isAtk && h.consecutiveFakes < FRAME_DATA.MAX_CONSECUTIVE_FAKES;
        else if (act === 'dodge') enabled = !isAtk && h.cooldownMs <= 0;
      }
      btn.classList.toggle('is-disabled', !enabled);
    });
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
    if (rttMs < 70) this.pingBadge.style.background = '#dcfce7';
    else if (rttMs < 130) this.pingBadge.style.background = '#fef08a';
    else this.pingBadge.style.background = '#fecaca';
  }

  public updateAudioButtons(sfxMuted: boolean, bgmMuted: boolean): void {
    this.btnSfx.classList.toggle('is-muted', sfxMuted);
    this.btnBgm.classList.toggle('is-muted', bgmMuted);
  }

  public showToast(msg: string, durationMs = 2400): void {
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
      this.statLeftName.textContent = localSide === 'left' ? 'YOU (P1)' : 'FOE (P1)';
      this.statRightName.textContent = localSide === 'right' ? 'YOU (P2)' : 'FOE (P2)';
    } else if (mode === 'tabletop') {
      headline = winner === 'left' ? 'P1 WINS!' : 'P2 WINS!';
      this.statLeftName.textContent = 'P1 (BOTTOM)';
      this.statRightName.textContent = 'P2 (TOP)';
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

    this.rematchHint.textContent = mode === 'online' ? 'Wait for both players' : 'Press V or Space';
    this.winnerOverlay.classList.remove('hidden');
  }

  public setRematchWaiting(): void {
    this.rematchHint.textContent = 'Waiting for opponent...';
  }

  public setOpponentWantsRematch(): void {
    this.rematchHint.textContent = 'Opponent ready! Tap Rematch';
  }
}
