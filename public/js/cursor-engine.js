/**
 * AuraBeat Laptop Mouse-Cursor Rhythm Engine
 * Aim with Mouse Cursor + Click (or optional Z / X keys)
 * Features: Approach-Ring Hit Circles, Curved Bezier Sliders, Climax Spinners,
 * Early/Late Timing Bar, Aura Cursor Trail, and Ambient Cover-Art Reactive Backdrop.
 */
(function (global) {
  'use strict';

  const GROUP_COLORS = [
    { main: '#05d594', glow: 'rgba(5, 213, 148, 0.45)' },  // Aurora Emerald
    { main: '#38bdf8', glow: 'rgba(56, 189, 248, 0.45)' }, // Electric Cyan
    { main: '#8b5cf6', glow: 'rgba(139, 92, 246, 0.45)' }, // Indigo Violet
    { main: '#f43f5e', glow: 'rgba(244, 63, 94, 0.45)' }   // Sunset Rose
  ];

  function evalQuadBezier(p0, p1, p2, t) {
    const u = 1 - t;
    return {
      x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
      y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y
    };
  }

  class CursorEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.chart = opts.chart;
      this.noteSpeed = opts.noteSpeed || 1.0;
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});

      this.notes = (this.chart.notes || []).map(n => ({
        ...n,
        hit: false,
        judged: false,
        sliding: false,
        completed: false,
        lastTickPct: 0,
        spinAccum: 0,
        rotations: 0
      }));

      this.bpm = this.chart.bpm || 120;
      this.duration = this.chart.duration || 120;
      this.arSec = (this.chart.arSec || 1.05) / Math.max(0.75, Math.min(1.5, this.noteSpeed));
      this.baseRadius = this.chart.circleRadius || 36;
      this.perfectSec = (this.chart.perfectMs || 55) / 1000;
      this.goodSec = (this.chart.goodMs || 110) / 1000;
      this.missSec = Math.max(0.155, this.goodSec + 0.045);

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.good = 0;
      this.miss = 0;
      this.lastTimingErrorMs = null;
      this.timingErrorAlpha = 0;

      this.cursorX = 640;
      this.cursorY = 360;
      this.isPointerDown = false;
      this.keysDown = new Set();
      this.cursorTrail = [];
      this.lastSpinAngle = null;

      this.particles = [];
      this.ringBursts = [];
      this.popups = [];

      this.coverImg = null;
      if (opts.coverUrl) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => { this.coverImg = img; };
        img.src = opts.coverUrl;
      }

      this.running = false;
      this.paused = false;
      this.finished = false;
      this.rafId = null;
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = 1280;
      this.height = 720;

      this._onResize = this._resize.bind(this);
      this._onMouseMove = this._handleMouseMove.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onMouseUp = this._handleMouseUp.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
      this._onContextMenu = (e) => e.preventDefault();
      this._loop = this._tick.bind(this);
    }

    start() {
      this._resize();
      this.cursorX = this.width * 0.5;
      this.cursorY = this.height * 0.5;
      this.canvas.style.cursor = 'none';

      window.addEventListener('resize', this._onResize);
      window.addEventListener('mousemove', this._onMouseMove);
      this.canvas.addEventListener('mousedown', this._onMouseDown);
      window.addEventListener('mouseup', this._onMouseUp);
      this.canvas.addEventListener('contextmenu', this._onContextMenu);
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);

      this.running = true;
      this.paused = false;
      this.finished = false;
      this.sound.startSong(this.sound.currentBuffer, 2.0);
      this.rafId = requestAnimationFrame(this._loop);
    }

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this.isPointerDown = false;
      this.keysDown.clear();
      this.canvas.style.cursor = 'default';
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this.canvas.style.cursor = 'none';
      this.sound.resumeSong();
      this.rafId = requestAnimationFrame(this._loop);
    }

    destroy() {
      this.running = false;
      this.canvas.style.cursor = 'default';
      if (this.rafId) cancelAnimationFrame(this.rafId);
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('mousemove', this._onMouseMove);
      this.canvas.removeEventListener('mousedown', this._onMouseDown);
      window.removeEventListener('mouseup', this._onMouseUp);
      this.canvas.removeEventListener('contextmenu', this._onContextMenu);
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      this.sound.stopSong();
    }

    _resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);

      // Centered 16:9 playfield bounds with comfortable HUD padding
      const availW = this.width - 80;
      const availH = this.height - 120;
      const pfW = Math.min(availW, availH * (16 / 9));
      const pfH = pfW * (9 / 16);
      this.pfX = (this.width - pfW) * 0.5;
      this.pfY = ((this.height - pfH) * 0.5) + 18;
      this.pfW = pfW;
      this.pfH = pfH;
      this.circleRadius = Math.max(24, this.baseRadius * Math.min(1.2, pfW / 1000));
    }

    _toPx(nx, ny) {
      return {
        x: this.pfX + nx * this.pfW,
        y: this.pfY + ny * this.pfH
      };
    }

    _isHoldingInput() {
      return this.isPointerDown || this.keysDown.size > 0;
    }

    _handleMouseMove(e) {
      const rect = this.canvas.getBoundingClientRect();
      this.cursorX = e.clientX - rect.left;
      this.cursorY = e.clientY - rect.top;
      this.cursorTrail.push({ x: this.cursorX, y: this.cursorY, alpha: 1 });
      if (this.cursorTrail.length > 22) this.cursorTrail.shift();
    }

    _handleMouseDown(e) {
      if (!this.running || this.paused || this.finished) return;
      const rect = this.canvas.getBoundingClientRect();
      this.cursorX = e.clientX - rect.left;
      this.cursorY = e.clientY - rect.top;
      this.isPointerDown = true;
      this._triggerHitAtCursor();
    }

    _handleMouseUp() {
      this.isPointerDown = false;
    }

    _handleKeyDown(e) {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onPause();
        return;
      }
      if (!this.running || this.paused || this.finished) return;
      if (e.code === 'KeyZ' || e.code === 'KeyX') {
        this.keysDown.add(e.code);
        this._triggerHitAtCursor();
      }
    }

    _handleKeyUp(e) {
      this.keysDown.delete(e.code);
    }

    _triggerHitAtCursor() {
      const songTime = this.sound.getSongTime();
      const hitRadius = this.circleRadius * 1.24;

      // Find earliest unjudged circle or slider head within timing window & under cursor
      let candidate = null;
      for (const n of this.notes) {
        if (n.judged || n.sliding || n.type === 'spinner') continue;
        const delta = n.time - songTime;
        if (delta < -this.missSec) continue;
        if (delta > this.missSec) break;
        const pos = this._toPx(n.x, n.y);
        if (Math.hypot(this.cursorX - pos.x, this.cursorY - pos.y) <= hitRadius) {
          candidate = n;
          break;
        }
      }

      if (!candidate) {
        this.sound.playSfx('uiClick', 0.45);
        return;
      }

      const deltaSec = songTime - candidate.time;
      const absDelta = Math.abs(deltaSec);
      const pos = this._toPx(candidate.x, candidate.y);
      const color = GROUP_COLORS[(candidate.comboGroup || 0) % GROUP_COLORS.length].main;

      this.lastTimingErrorMs = Math.round(deltaSec * 1000);
      this.timingErrorAlpha = 1;

      if (candidate.type === 'slider') {
        if (absDelta > this.goodSec) {
          candidate.judged = true;
          this._registerMiss(pos.x, pos.y);
          return;
        }
        candidate.sliding = true;
        candidate.hit = true;
        const isPerfect = absDelta <= this.perfectSec;
        this.sound.playSfx(isPerfect ? 'hitPerfect' : 'hitGood');
        this._registerHit(isPerfect ? 'PERFECT' : 'GOOD', isPerfect ? 300 : 150, pos.x, pos.y, color);
        return;
      }

      candidate.hit = true;
      candidate.judged = true;

      if (absDelta <= this.perfectSec) {
        this.sound.playSfx('hitPerfect');
        this._registerHit('PERFECT', 300, pos.x, pos.y, color);
      } else if (absDelta <= this.goodSec) {
        this.sound.playSfx('hitGood');
        this._registerHit('GOOD', 150, pos.x, pos.y, color);
      } else {
        this._registerMiss(pos.x, pos.y);
      }
    }

    _registerHit(label, basePts, x, y, color) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT') this.perfect++;
      else this.good++;

      const mult = 1 + Math.min(1.0, Math.floor(this.combo / 12) * 0.1);
      this.score += Math.round(basePts * mult);

      const burstColor = label === 'PERFECT' ? '#05d594' : '#38bdf8';
      this.ringBursts.push({ x, y, r: this.circleRadius, maxR: this.circleRadius * 1.9, color: burstColor, alpha: 1 });
      this._spawnParticles(x, y, color || burstColor, label === 'PERFECT' ? 12 : 7);
      this.popups.push({ text: label, color: burstColor, x, y: y - 24, alpha: 1 });
      this._emitHud();
    }

    _registerMiss(x, y) {
      this.combo = 0;
      this.miss++;
      this.popups.push({ text: 'MISS', color: '#f43f5e', x, y: y - 20, alpha: 1 });
      this._emitHud();
    }

    _spawnParticles(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
        const spd = 90 + Math.random() * 210;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 2.5 + Math.random() * 3.5,
          color,
          alpha: 1
        });
      }
    }

    _getAccuracy() {
      const total = this.perfect + this.good + this.miss;
      if (total === 0) return 100;
      return Math.round(((this.perfect + this.good * 0.5) / total) * 1000) / 10;
    }

    _emitHud() {
      this.onHudUpdate({
        score: this.score,
        combo: this.combo,
        maxCombo: this.maxCombo,
        accuracy: this._getAccuracy(),
        perfect: this.perfect,
        good: this.good,
        miss: this.miss
      });
    }

    _tick() {
      if (!this.running || this.paused) return;

      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const songTime = this.sound.getSongTime();
      const dt = 1 / 60;

      // Update active notes (misses, sliders, spinners)
      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'spinner') {
          if (songTime >= n.time && songTime <= n.endTime) {
            const center = this._toPx(0.5, 0.5);
            const curAngle = Math.atan2(this.cursorY - center.y, this.cursorX - center.x);
            if (this._isHoldingInput() && this.lastSpinAngle !== null) {
              let diff = curAngle - this.lastSpinAngle;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              n.spinAccum += Math.abs(diff);
              const newRots = Math.floor(n.spinAccum / (Math.PI * 2));
              if (newRots > n.rotations) {
                n.rotations = newRots;
                this.score += 250;
                this.sound.playSfx('spinTick');
                this._spawnParticles(center.x, center.y, '#ffd166', 10);
                this._emitHud();
              }
            }
            this.lastSpinAngle = curAngle;
          } else if (songTime > n.endTime) {
            this.lastSpinAngle = null;
            n.judged = true;
            const center = this._toPx(0.5, 0.5);
            if (n.rotations >= n.rotationsRequired) {
              this._registerHit('CLEAR!', 600, center.x, center.y, '#ffd166');
            } else if (n.rotations >= 1) {
              this._registerHit('GOOD', 200, center.x, center.y, '#38bdf8');
            } else {
              this._registerMiss(center.x, center.y);
            }
          }
          continue;
        }

        if (n.type === 'slider') {
          if (n.sliding) {
            const pct = Math.max(0, Math.min(1, (songTime - n.time) / Math.max(0.05, n.endTime - n.time)));
            const p0 = this._toPx(n.x, n.y);
            const p1 = this._toPx(n.cx, n.cy);
            const p2 = this._toPx(n.ex, n.ey);
            const ball = evalQuadBezier(p0, p1, p2, pct);
            const tracking = this._isHoldingInput() && Math.hypot(this.cursorX - ball.x, this.cursorY - ball.y) <= this.circleRadius * 1.75;

            if (pct - n.lastTickPct >= 0.25 && pct < 0.96) {
              n.lastTickPct = pct;
              if (tracking) {
                this.score += 60;
                this.combo++;
                if (this.combo > this.maxCombo) this.maxCombo = this.combo;
                this.sound.playSfx('sliderTick');
                this._spawnParticles(ball.x, ball.y, '#38bdf8', 4);
                this._emitHud();
              }
            }

            if (songTime >= n.endTime) {
              n.sliding = false;
              n.completed = true;
              n.judged = true;
              if (tracking) {
                this.sound.playSfx('hitPerfect');
                this._registerHit('PERFECT', 250, p2.x, p2.y, '#05d594');
              } else {
                this._registerHit('GOOD', 100, p2.x, p2.y, '#38bdf8');
              }
            }
          } else if (songTime - n.time > this.goodSec) {
            n.judged = true;
            const p0 = this._toPx(n.x, n.y);
            this._registerMiss(p0.x, p0.y);
          }
          continue;
        }

        // Regular Hit Circle
        if (songTime - n.time > this.missSec) {
          n.judged = true;
          const pos = this._toPx(n.x, n.y);
          this._registerMiss(pos.x, pos.y);
        }
      }

      if (!this.finished && songTime > this.duration + 1.0) {
        this.finished = true;
        this.running = false;
        this.canvas.style.cursor = 'default';
        this.sound.stopSong();
        this.onFinish({
          mode: 'cursor',
          score: this.score,
          maxCombo: this.maxCombo,
          accuracy: this._getAccuracy(),
          perfect: this.perfect,
          good: this.good,
          miss: this.miss,
          cleared: true,
          failed: false
        });
        return;
      }

      this.timingErrorAlpha = Math.max(0, this.timingErrorAlpha - dt * 1.1);

      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      this._renderBackdrop(ctx, w, h, songTime);
      this._renderFollowLines(ctx, songTime);
      this._renderNotes(ctx, w, h, songTime);
      this._renderEffects(ctx, dt);
      this._renderTimingMeter(ctx, w, h);
      this._renderCursor(ctx, dt);
      this._renderLeadIn(ctx, w, h, songTime);
      ctx.restore();

      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime) {
      ctx.fillStyle = '#06090e';
      ctx.fillRect(0, 0, w, h);

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = 0.16;
        const scale = Math.max(w / this.coverImg.width, h / this.coverImg.height);
        const dw = this.coverImg.width * scale;
        const dh = this.coverImg.height * scale;
        ctx.drawImage(this.coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();

        const darkOverlay = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.1, w * 0.5, h * 0.5, w * 0.72);
        darkOverlay.addColorStop(0, 'rgba(6, 9, 14, 0.55)');
        darkOverlay.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
        ctx.fillStyle = darkOverlay;
        ctx.fillRect(0, 0, w, h);
      }

      // Beat-synced subtle ambient Aurora glow & bottom equalizer reflection
      const spec = this.sound.getEnergySpectrum();
      const beatPhase = Math.max(0, ((songTime * this.bpm) / 60) % 1);
      const pulse = Math.pow(1 - beatPhase, 2.4);

      const g = ctx.createRadialGradient(w * 0.5, h * 0.5, 20, w * 0.5, h * 0.5, w * 0.52);
      g.addColorStop(0, `rgba(5, 213, 148, ${0.06 + pulse * 0.08 + spec.bass * 0.08})`);
      g.addColorStop(0.55, `rgba(56, 189, 248, ${0.04 + spec.mid * 0.05})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      if (spec.bins) {
        const count = 48;
        const barW = w / count;
        for (let i = 0; i < count; i++) {
          const v = (spec.bins[i % spec.bins.length] || 0) / 255;
          const bh = v * 52;
          ctx.fillStyle = i % 2 === 0 ? 'rgba(5, 213, 148, 0.14)' : 'rgba(56, 189, 248, 0.14)';
          ctx.fillRect(i * barW + 3, h - bh, barW - 6, bh);
        }
      }

      // Subtle playfield frame
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(this.pfX, this.pfY, this.pfW, this.pfH, 18);
      ctx.stroke();
    }

    _renderFollowLines(ctx, songTime) {
      const visible = [];
      for (const n of this.notes) {
        if (n.judged || n.type === 'spinner') continue;
        const dt = n.time - songTime;
        if (dt > this.arSec) break;
        if (dt >= -0.05) visible.push(n);
      }

      if (visible.length < 2) return;
      ctx.save();
      ctx.setLineDash([5, 7]);
      ctx.lineWidth = 1.5;
      for (let i = 0; i < visible.length - 1; i++) {
        const a = visible[i];
        const b = visible[i + 1];
        if (a.comboGroup !== b.comboGroup) continue;
        const pa = a.type === 'slider' ? this._toPx(a.ex, a.ey) : this._toPx(a.x, a.y);
        const pb = this._toPx(b.x, b.y);
        const alpha = Math.max(0.08, Math.min(0.32, 1 - (b.time - songTime) / this.arSec));
        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    _renderNotes(ctx, w, h, songTime) {
      // Draw earliest upcoming notes last so next-to-hit always stays on top
      const active = [];
      for (const n of this.notes) {
        if (n.judged) continue;
        if (n.time - songTime > this.arSec) break;
        active.push(n);
      }

      for (let i = active.length - 1; i >= 0; i--) {
        const n = active[i];
        if (n.type === 'spinner') {
          this._renderSpinner(ctx, n, songTime);
          continue;
        }
        if (n.type === 'slider') {
          this._renderSlider(ctx, n, songTime);
          continue;
        }
        this._renderCircle(ctx, n, songTime);
      }
    }

    _renderCircle(ctx, n, songTime) {
      const dt = n.time - songTime;
      const progress = Math.max(0, Math.min(1, 1 - dt / this.arSec));
      const fadeIn = Math.min(1, progress * 2.4);
      const pos = this._toPx(n.x, n.y);
      const r = this.circleRadius;
      const pal = GROUP_COLORS[(n.comboGroup || 0) % GROUP_COLORS.length];

      ctx.save();
      ctx.globalAlpha = fadeIn;

      // Approach ring
      if (dt > -0.05) {
        const approachScale = 1 + Math.max(0, dt / this.arSec) * 1.65;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r * approachScale, 0, Math.PI * 2);
        ctx.strokeStyle = pal.main;
        ctx.lineWidth = 2.5;
        ctx.globalAlpha = fadeIn * 0.72;
        ctx.stroke();
      }

      ctx.globalAlpha = fadeIn;
      // Dark translucent core
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(12, 17, 26, 0.88)';
      ctx.fill();

      // Colored border + subtle inner halo
      ctx.lineWidth = 4;
      ctx.strokeStyle = pal.main;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r - 6, 0, Math.PI * 2);
      ctx.fillStyle = pal.glow;
      ctx.fill();

      // Combo number
      ctx.font = `700 ${Math.round(r * 0.56)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(n.comboNum || 1), pos.x, pos.y + 1);
      ctx.restore();
    }

    _renderSlider(ctx, n, songTime) {
      const dt = n.time - songTime;
      const fadeIn = Math.min(1, Math.max(0.15, (1 - dt / this.arSec) * 2.2));
      const p0 = this._toPx(n.x, n.y);
      const p1 = this._toPx(n.cx, n.cy);
      const p2 = this._toPx(n.ex, n.ey);
      const r = this.circleRadius;
      const pal = GROUP_COLORS[(n.comboGroup || 0) % GROUP_COLORS.length];

      ctx.save();
      ctx.globalAlpha = fadeIn;
      ctx.lineCap = 'round';

      // Outer slider track border
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = r * 1.45;
      ctx.stroke();

      // Inner dark slider body
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
      ctx.strokeStyle = 'rgba(12, 17, 26, 0.92)';
      ctx.lineWidth = r * 1.25;
      ctx.stroke();

      // Center guide line
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = 4;
      ctx.stroke();

      if (!n.sliding) {
        this._renderCircle(ctx, n, songTime);
      } else {
        const pct = Math.max(0, Math.min(1, (songTime - n.time) / Math.max(0.05, n.endTime - n.time)));
        const ball = evalQuadBezier(p0, p1, p2, pct);

        ctx.beginPath();
        ctx.arc(ball.x, ball.y, r * 1.35, 0, Math.PI * 2);
        ctx.strokeStyle = pal.main;
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(ball.x, ball.y, r * 0.72, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
      ctx.restore();
    }

    _renderSpinner(ctx, n, songTime) {
      const center = this._toPx(0.5, 0.5);
      const totalDur = Math.max(0.5, n.endTime - n.time);
      const remRatio = Math.max(0, Math.min(1, (n.endTime - songTime) / totalDur));
      const fillRatio = Math.min(1, n.rotations / Math.max(1, n.rotationsRequired));
      const maxR = Math.min(this.pfW, this.pfH) * 0.32;

      ctx.save();
      ctx.translate(center.x, center.y);

      // Shrinking timer ring
      ctx.beginPath();
      ctx.arc(0, 0, maxR * (0.35 + 0.65 * remRatio), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Progress fill ring
      ctx.beginPath();
      ctx.arc(0, 0, 56, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * fillRatio);
      ctx.strokeStyle = '#05d594';
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.stroke();

      // Rotating inner emblem
      ctx.save();
      ctx.rotate(n.spinAccum);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 28, 0, Math.PI * 1.5);
      ctx.stroke();
      ctx.restore();

      ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`PUTAR CURSOR (${n.rotations}/${n.rotationsRequired})`, 0, 82);
      ctx.restore();
    }

    _renderEffects(ctx, dt) {
      for (let i = this.ringBursts.length - 1; i >= 0; i--) {
        const b = this.ringBursts[i];
        b.r += (b.maxR - b.r) * 0.22;
        b.alpha -= dt * 3.2;
        if (b.alpha <= 0) {
          this.ringBursts.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = b.alpha;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.alpha -= dt * 2.6;
        if (p.alpha <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.y -= 26 * dt;
        pop.alpha -= dt * 2.2;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = pop.alpha;
        ctx.font = '700 15px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        ctx.globalAlpha = 1;
      }
    }

    _renderTimingMeter(ctx, w, h) {
      const mw = 150;
      const mx = w * 0.5;
      const my = h - 22;

      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(mx - mw * 0.5, my, mw, 3);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(mx - 1, my - 4, 2, 11);

      if (this.lastTimingErrorMs !== null && this.timingErrorAlpha > 0) {
        const norm = Math.max(-1, Math.min(1, this.lastTimingErrorMs / (this.goodSec * 1000)));
        const px = mx + norm * (mw * 0.48);
        ctx.globalAlpha = this.timingErrorAlpha;
        ctx.fillStyle = Math.abs(this.lastTimingErrorMs) <= this.perfectSec * 1000 ? '#05d594' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(px, my + 1.5, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    _renderCursor(ctx, dt) {
      // Trail
      for (let i = this.cursorTrail.length - 1; i >= 0; i--) {
        const t = this.cursorTrail[i];
        t.alpha -= dt * 4.5;
        if (t.alpha <= 0) {
          this.cursorTrail.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(t.x, t.y, 6 * t.alpha, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(56, 189, 248, ${t.alpha * 0.35})`;
        ctx.fill();
      }

      const holding = this._isHoldingInput();
      const r = holding ? 14 : 11;

      ctx.save();
      ctx.beginPath();
      ctx.arc(this.cursorX, this.cursorY, r + 5, 0, Math.PI * 2);
      ctx.fillStyle = holding ? 'rgba(5, 213, 148, 0.25)' : 'rgba(56, 189, 248, 0.18)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(this.cursorX, this.cursorY, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = holding ? '#05d594' : '#38bdf8';
      ctx.stroke();
      ctx.restore();
    }

    _renderLeadIn(ctx, w, h, songTime) {
      if (songTime >= 0) return;
      const secLeft = Math.ceil(-songTime);
      ctx.save();
      ctx.font = '800 42px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(secLeft > 0 ? String(secLeft) : 'GO!', w * 0.5, h * 0.46);
      ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('Arahkan cursor ke lingkaran & klik tepat pada ketukan', w * 0.5, h * 0.46 + 32);
      ctx.restore();
    }
  }

  global.CursorEngine = CursorEngine;
})(window);

