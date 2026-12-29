import { COLORS } from '../engine/constants';
import type { Side } from '../engine/types';

interface SparkWedge {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  length: number;
  width: number;
  life: number;
  maxLife: number;
  fill: string;
}

interface ImpactRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  outline: string;
  lineWidth: number;
  life: number;
  maxLife: number;
}

interface PuffParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  stroke: boolean;
  life: number;
  maxLife: number;
  gravity: number;
}

interface PopGlyph {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface Afterimage {
  side: Side;
  x: number;
  y: number;
  rotationRad: number;
  scaleX: number;
  scaleY: number;
  tint: string;
  life: number;
  maxLife: number;
}

/**
 * Independent, non-canceling Juice & Comic VFX manager!
 * Fixes the original Unity CameraShake bug where FlashScreen() called StopAllCoroutines().
 */
export class VfxSystem {
  public shakeTimeMs = 0;
  public shakeDurationMs = 1;
  public shakeMagnitude = 0;

  public flashColor = '#ffffff';
  public flashAlpha = 0;
  public flashTimeMs = 0;
  public flashDurationMs = 1;
  public flashPeakAlpha = 0;

  public hitStopMs = 0;
  public zoomBoost = 0;

  public sparks: SparkWedge[] = [];
  public rings: ImpactRing[] = [];
  public puffs: PuffParticle[] = [];
  public glyphs: PopGlyph[] = [];
  public afterimages: Afterimage[] = [];

  public update(dtMs: number): void {
    // Hitstop pauses gameplay simulation, NOT visual flash/shake decay
    if (this.hitStopMs > 0) {
      this.hitStopMs = Math.max(0, this.hitStopMs - dtMs);
    }

    if (this.shakeTimeMs > 0) {
      this.shakeTimeMs = Math.max(0, this.shakeTimeMs - dtMs);
    }

    if (this.flashTimeMs > 0) {
      this.flashTimeMs = Math.max(0, this.flashTimeMs - dtMs);
      const t = 1 - this.flashTimeMs / this.flashDurationMs;
      this.flashAlpha = this.flashPeakAlpha * (1 - t);
    } else {
      this.flashAlpha = 0;
    }

    if (this.zoomBoost > 0) {
      this.zoomBoost = Math.max(0, this.zoomBoost - dtMs * 0.00038);
    }

    const dt = dtMs / 1000;

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dtMs;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.92;
      s.vy *= 0.92;
      if (s.life >= s.maxLife) this.sparks.splice(i, 1);
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life += dtMs;
      const p = Math.min(1, r.life / r.maxLife);
      const eased = 1 - Math.pow(1 - p, 3);
      r.radius = r.maxRadius * eased;
      if (r.life >= r.maxLife) this.rings.splice(i, 1);
    }

    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.life += dtMs;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.vx *= 0.95;
      if (p.life >= p.maxLife) this.puffs.splice(i, 1);
    }

    for (let i = this.glyphs.length - 1; i >= 0; i--) {
      const g = this.glyphs[i];
      g.life += dtMs;
      g.y += g.vy * dt;
      g.vy *= 0.92;
      if (g.life >= g.maxLife) this.glyphs.splice(i, 1);
    }

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const a = this.afterimages[i];
      a.life += dtMs;
      if (a.life >= a.maxLife) this.afterimages.splice(i, 1);
    }
  }

  public getShakeOffset(): { x: number; y: number } {
    if (this.shakeTimeMs <= 0) return { x: 0, y: 0 };
    const decay = this.shakeTimeMs / this.shakeDurationMs;
    const amp = this.shakeMagnitude * decay;
    return {
      x: (Math.random() * 2 - 1) * amp,
      y: (Math.random() * 2 - 1) * amp,
    };
  }

  public clear(): void {
    this.shakeTimeMs = 0;
    this.flashTimeMs = 0;
    this.flashAlpha = 0;
    this.hitStopMs = 0;
    this.zoomBoost = 0;
    this.sparks = [];
    this.rings = [];
    this.puffs = [];
    this.glyphs = [];
    this.afterimages = [];
  }

  public triggerHitImpact(
    x: number,
    y: number,
    attacker: Side,
    isCounter: boolean,
    isKO: boolean,
  ): void {
    const col = attacker === 'left' ? COLORS.leftHitFlash : COLORS.rightHitFlash;
    this.shakeDurationMs = isKO ? 320 : isCounter ? 240 : 165;
    this.shakeTimeMs = this.shakeDurationMs;
    this.shakeMagnitude = isKO ? 22 : isCounter ? 17 : 12;

    this.flashColor = isCounter ? COLORS.counterSmack : col;
    this.flashDurationMs = isKO ? 260 : 175;
    this.flashTimeMs = this.flashDurationMs;
    this.flashPeakAlpha = isKO ? 0.55 : isCounter ? 0.45 : 0.34;

    this.hitStopMs = isKO ? 125 : isCounter ? 110 : 72;
    this.zoomBoost = isKO ? 0.085 : isCounter ? 0.068 : 0.042;

    // Comic starburst ring
    this.rings.push({
      x,
      y,
      radius: 12,
      maxRadius: isCounter ? 195 : 145,
      color: isCounter ? COLORS.posterYellow : '#FFFFFF',
      outline: COLORS.inkBlack,
      lineWidth: isCounter ? 10 : 7,
      life: 0,
      maxLife: isCounter ? 360 : 280,
    });

    if (isCounter) {
      this.rings.push({
        x,
        y,
        radius: 6,
        maxRadius: 245,
        color: COLORS.counterSmack,
        outline: COLORS.inkBlack,
        lineWidth: 6,
        life: 0,
        maxLife: 430,
      });
    }

    // Poster-inspired tapered black-outlined yellow kinetic spark wedges!
    const sparkCount = isCounter ? 16 : 11;
    for (let i = 0; i < sparkCount; i++) {
      const ang = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.32;
      const spd = (isCounter ? 520 : 380) + Math.random() * 340;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        angle: ang,
        length: (isCounter ? 44 : 30) + Math.random() * 28,
        width: (isCounter ? 9 : 6.5) + Math.random() * 4,
        life: 0,
        maxLife: 260 + Math.random() * 190,
        fill: i % 3 === 0 ? '#FFFFFF' : i % 4 === 0 && isCounter ? COLORS.counterSmack : COLORS.posterYellow,
      });
    }

    // Impact crimson/white droplets
    for (let i = 0; i < 12; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 160 + Math.random() * 260;
      this.puffs.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        size: 5 + Math.random() * 8,
        color: i % 2 === 0 ? col : '#FFF5D6',
        stroke: true,
        life: 0,
        maxLife: 340 + Math.random() * 220,
        gravity: 520,
      });
    }

    this.glyphs.push({
      x: x + (Math.random() - 0.5) * 20,
      y: y - 34,
      vy: -95,
      text: isCounter ? 'WHAM!!' : 'SLAP!',
      color: isCounter ? COLORS.posterYellow : '#FFFFFF',
      life: 0,
      maxLife: 480,
      scale: isCounter ? 1.45 : 1.15,
    });
  }

  public triggerPerfectDodge(x: number, y: number): void {
    this.hitStopMs = 90;
    this.zoomBoost = 0.05;
    this.flashColor = COLORS.perfectDodge;
    this.flashDurationMs = 190;
    this.flashTimeMs = 190;
    this.flashPeakAlpha = 0.3;

    this.rings.push({
      x,
      y,
      radius: 10,
      maxRadius: 175,
      color: COLORS.perfectDodge,
      outline: COLORS.perfectDodgeOutline,
      lineWidth: 9,
      life: 0,
      maxLife: 360,
    });

    for (let i = 0; i < 10; i++) {
      const ang = (Math.PI * 2 * i) / 10;
      const spd = 260 + Math.random() * 190;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        angle: ang,
        length: 26 + Math.random() * 18,
        width: 5.5,
        life: 0,
        maxLife: 240 + Math.random() * 120,
        fill: i % 2 === 0 ? COLORS.perfectDodge : '#FFFFFF',
      });
    }
  }

  public triggerDodgeDust(x: number, y: number, dirX: number, dirY: number): void {
    for (let i = 0; i < 6; i++) {
      this.puffs.push({
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 26,
        vx: -dirX * (80 + Math.random() * 110) + (Math.random() - 0.5) * 60,
        vy: -dirY * (60 + Math.random() * 90) - 35 + (Math.random() - 0.5) * 40,
        size: 10 + Math.random() * 10,
        color: 'rgba(255, 255, 255, 0.88)',
        stroke: false,
        life: 0,
        maxLife: 260 + Math.random() * 140,
        gravity: -40,
      });
    }
  }

  public triggerBait(x: number, y: number): void {
    // Purple sweat drops + ?! comic pop
    for (let i = 0; i < 7; i++) {
      const ang = -Math.PI * 0.8 + (i / 6) * Math.PI * 0.6;
      const spd = 150 + Math.random() * 110;
      this.puffs.push({
        x,
        y: y - 24,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 40,
        size: 6 + Math.random() * 5,
        color: COLORS.baited,
        stroke: true,
        life: 0,
        maxLife: 420 + Math.random() * 160,
        gravity: 460,
      });
    }

    this.glyphs.push({
      x,
      y: y - 55,
      vy: -60,
      text: '?!',
      color: COLORS.baited,
      life: 0,
      maxLife: 620,
      scale: 1.5,
    });
  }

  public spawnStingSteam(x: number, y: number, intensity: number): void {
    if (Math.random() > 0.14 * intensity) return;
    this.puffs.push({
      x: x + (Math.random() - 0.5) * 48,
      y: y + (Math.random() - 0.5) * 28,
      vx: (Math.random() - 0.5) * 26,
      vy: -48 - Math.random() * 38,
      size: 6 + Math.random() * 6 + intensity,
      color: `rgba(255, 85, 85, ${Math.min(0.6, 0.2 + intensity * 0.08)})`,
      stroke: false,
      life: 0,
      maxLife: 420 + Math.random() * 220,
      gravity: -28,
    });
  }

  public pushAfterimage(img: Omit<Afterimage, 'life'>): void {
    this.afterimages.push({ ...img, life: 0 });
    if (this.afterimages.length > 16) this.afterimages.shift();
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    // 1. Expanding rings
    for (const r of this.rings) {
      const alpha = 1 - r.life / r.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.lineWidth = r.lineWidth + 5;
      ctx.strokeStyle = r.outline;
      ctx.stroke();
      ctx.lineWidth = r.lineWidth;
      ctx.strokeStyle = r.color;
      ctx.stroke();
      ctx.restore();
    }

    // 2. Dust & sting puffs
    for (const p of this.puffs) {
      const alpha = 1 - p.life / p.maxLife;
      const sz = p.size * (0.45 + 0.55 * alpha);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, sz, 0, Math.PI * 2);
      ctx.fill();
      if (p.stroke) {
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = COLORS.inkBlack;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Comic kinetic spark wedges (HANDS! poster style: sharp yellow w/ thick black ink outline)
    for (const s of this.sparks) {
      const alpha = 1 - s.life / s.maxLife;
      const len = s.length * (0.5 + 0.5 * alpha);
      const wid = s.width * (0.4 + 0.6 * alpha);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.beginPath();
      ctx.moveTo(-len * 0.5, 0);
      ctx.lineTo(0, -wid);
      ctx.lineTo(len * 0.5, 0);
      ctx.lineTo(0, wid);
      ctx.closePath();
      ctx.fillStyle = s.fill;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = COLORS.inkBlack;
      ctx.stroke();
      ctx.restore();
    }

    // 4. Floating comic pop glyphs (SLAP!, WHAM!!, ?!)
    for (const g of this.glyphs) {
      const p = g.life / g.maxLife;
      const alpha = p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3;
      const bounce = p < 0.18 ? 0.6 + (p / 0.18) * 0.75 : 1.35 - (p - 0.18) * 0.35;
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.scale(g.scale * bounce, g.scale * bounce);
      ctx.rotate(-0.1);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = '900 32px "Bangers", "Impact", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 7;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = COLORS.inkBlack;
      ctx.strokeText(g.text, 0, 0);
      ctx.fillStyle = g.color;
      ctx.fillText(g.text, 0, 0);
      ctx.restore();
    }
  }
}
