/**
 * AuraBeat Taiko Engine (Default for Desktop / Laptop .exe)
 * Controls: F / J = DON (Red center), D / K = KA (Blue rim), Esc = Pause
 */
(function (global) {
  'use strict';

  class TaikoEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.chart = opts.chart;
      this.noteSpeed = opts.noteSpeed || 1.0;
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});

      this.notes = (this.chart.notes || []).map(n => ({ ...n, hit: false, judged: false, rollHits: 0 }));
      this.bpm = this.chart.bpm || 120;
      this.duration = this.chart.duration || 120;

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.good = 0;
      this.miss = 0;
      this.soul = 0; // 0..100

      this.running = false;
      this.paused = false;
      this.finished = false;
      this.rafId = null;
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = 1280;
      this.height = 720;

      // Drum hit animations [donLeft, donRight, kaLeft, kaRight]
      this.drumFlash = { donL: 0, donR: 0, kaL: 0, kaR: 0 };
      this.ringFlash = 0;
      this.ringColor = '#ff3b6b';
      this.lastDonTime = -1;
      this.lastKaTime = -1;
      this.lastHitNote = null;

      this.particles = [];
      this.popups = [];
      this.floatingRolls = [];

      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onPointerDown = this._handlePointerDown.bind(this);
      this._onResize = this._resize.bind(this);
      this._loop = this._tick.bind(this);
    }

    start() {
      this._resize();
      window.addEventListener('resize', this._onResize);
      window.addEventListener('keydown', this._onKeyDown);
      this.canvas.addEventListener('pointerdown', this._onPointerDown);

      this.running = true;
      this.paused = false;
      this.finished = false;
      this.sound.startSong(this.sound.currentBuffer, 2.2);
      this.rafId = requestAnimationFrame(this._loop);
    }

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this.sound.resumeSong();
      this.rafId = requestAnimationFrame(this._loop);
    }

    destroy() {
      this.running = false;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('keydown', this._onKeyDown);
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      this.sound.stopSong();
    }

    _resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
    }

    _handleKeyDown(e) {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onPause();
        return;
      }
      if (!this.running || this.paused || this.finished) return;

      const k = e.code;
      if (k === 'KeyF') {
        this.triggerHit('don', 'L');
      } else if (k === 'KeyJ') {
        this.triggerHit('don', 'R');
      } else if (k === 'KeyD') {
        this.triggerHit('ka', 'L');
      } else if (k === 'KeyK') {
        this.triggerHit('ka', 'R');
      }
    }

    _handlePointerDown(e) {
      if (!this.running || this.paused || this.finished) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const trackY = this.height * 0.52;
      const drumX = Math.max(96, this.width * 0.14);

      // Click on drum or lower half splits left/right or center/rim
      if (Math.hypot(x - drumX, y - trackY) < 92) {
        const dist = Math.hypot(x - drumX, y - trackY);
        const side = x < drumX ? 'L' : 'R';
        this.triggerHit(dist < 54 ? 'don' : 'ka', side);
      } else {
        // Quick tap zones: left half = Ka, right half = Don
        const isLeft = x < this.width * 0.5;
        this.triggerHit(isLeft ? 'ka' : 'don', isLeft ? 'L' : 'R');
      }
    }

    triggerHit(color, side = 'L') {
      const nowPerf = performance.now();
      const songTime = this.sound.getSongTime();

      if (color === 'don') {
        if (side === 'L') this.drumFlash.donL = 1;
        else this.drumFlash.donR = 1;
        this.ringColor = '#ff3b6b';
      } else {
        if (side === 'L') this.drumFlash.kaL = 1;
        else this.drumFlash.kaR = 1;
        this.ringColor = '#00e5ff';
      }
      this.ringFlash = 1;

      // Double-key bonus check for Big notes within 50ms
      const isDoubleDon = color === 'don' && (nowPerf - this.lastDonTime) < 55;
      const isDoubleKa = color === 'ka' && (nowPerf - this.lastKaTime) < 55;
      if (color === 'don') this.lastDonTime = nowPerf;
      else this.lastKaTime = nowPerf;

      // Check active drumroll first
      for (const n of this.notes) {
        if (n.type === 'drumroll' && !n.judged && songTime >= n.time - 0.05 && songTime <= n.endTime + 0.05) {
          this.sound.playSfx(color === 'don' ? 'don' : 'ka');
          n.rollHits++;
          this.score += 120;
          this._spawnParticles(this.hitX, this.trackY, '#ffd166', 6);
          this.floatingRolls.push({
            x: this.hitX + (Math.random() - 0.5) * 20,
            y: this.trackY - 40,
            text: `${n.rollHits}!`,
            alpha: 1,
            vy: -70
          });
          this._emitHud();
          return;
        }
      }

      // Check Big note second-key bonus if just hit
      if (this.lastHitNote && !this.lastHitNote.bigBonusGiven &&
          Math.abs(songTime - this.lastHitNote.time) < 0.08 &&
          ((this.lastHitNote.type === 'big_don' && isDoubleDon) ||
           (this.lastHitNote.type === 'big_ka' && isDoubleKa))) {
        this.lastHitNote.bigBonusGiven = true;
        this.score += 300;
        this.sound.playSfx(color === 'don' ? 'bigDon' : 'bigKa');
        this._spawnParticles(this.hitX, this.trackY, '#ffd166', 14);
        this._emitHud();
        return;
      }

      // Find closest unjudged note within +/-145ms
      let best = null;
      let bestAbs = 0.145;
      for (const n of this.notes) {
        if (n.judged || n.type === 'drumroll') continue;
        const delta = n.time - songTime;
        if (delta < -0.145) continue;
        if (delta > 0.145) break;
        const absD = Math.abs(delta);
        if (absD < bestAbs) {
          bestAbs = absD;
          best = n;
        }
      }

      if (!best) {
        this.sound.playSfx(color === 'don' ? 'don' : 'ka');
        return;
      }

      const expectedColor = (best.type === 'don' || best.type === 'big_don') ? 'don' : 'ka';
      const isBig = best.type === 'big_don' || best.type === 'big_ka';

      if (color !== expectedColor) {
        this.sound.playSfx(color === 'don' ? 'don' : 'ka');
        // Wrong drum color counts as miss
        best.judged = true;
        this._registerMiss(best);
        return;
      }

      this.sound.playSfx(isBig ? (color === 'don' ? 'bigDon' : 'bigKa') : color);
      best.hit = true;
      best.judged = true;
      this.lastHitNote = best;

      if (bestAbs <= 0.048) {
        this._registerHit('PERFECT', isBig ? 450 : 300, best, color);
      } else if (bestAbs <= 0.098) {
        this._registerHit('GOOD', isBig ? 225 : 150, best, color);
      } else {
        this._registerMiss(best);
      }
    }

    _registerHit(label, basePts, note, color) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT') {
        this.perfect++;
        this.soul = Math.min(100, this.soul + 1.8);
      } else {
        this.good++;
        this.soul = Math.min(100, this.soul + 0.9);
      }

      const mult = 1 + Math.min(1.0, Math.floor(this.combo / 10) * 0.1);
      this.score += Math.round(basePts * mult);

      const pColor = label === 'PERFECT' ? '#ffd166' : (color === 'don' ? '#ff5c85' : '#38e8ff');
      this._spawnParticles(this.hitX, this.trackY, pColor, label === 'PERFECT' ? 14 : 8);
      this.popups.push({
        text: label === 'PERFECT' ? '良 PERFECT' : '可 GOOD',
        color: label === 'PERFECT' ? '#ffd166' : '#00e5ff',
        x: this.hitX,
        y: this.trackY - 68,
        alpha: 1,
        scale: 1.25
      });
      this._emitHud();
    }

    _registerMiss(note) {
      this.combo = 0;
      this.miss++;
      this.soul = Math.max(0, this.soul - 2.6);
      this.popups.push({
        text: '不可 MISS',
        color: '#ff4d6d',
        x: this.hitX,
        y: this.trackY - 68,
        alpha: 1,
        scale: 1.0
      });
      this._emitHud();
    }

    _spawnParticles(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const spd = 120 + Math.random() * 240;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 3 + Math.random() * 4.5,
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
        soul: Math.round(this.soul),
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

      this.trackY = h * 0.54;
      this.drumX = Math.max(105, w * 0.13);
      this.hitX = Math.max(230, w * 0.25);

      // Update missed notes
      for (const n of this.notes) {
        if (n.judged) continue;
        if (n.type === 'drumroll') {
          if (songTime > n.endTime + 0.08) n.judged = true;
        } else if (songTime - n.time > 0.145) {
          n.judged = true;
          this._registerMiss(n);
        }
      }

      // Check song completion
      if (!this.finished && songTime > this.duration + 1.1) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'taiko',
          score: this.score,
          maxCombo: this.maxCombo,
          accuracy: this._getAccuracy(),
          perfect: this.perfect,
          good: this.good,
          miss: this.miss,
          soul: Math.round(this.soul),
          cleared: this.soul >= 60,
          failed: false
        });
        return;
      }

      // Decay flashes
      const dt = 1 / 60;
      this.drumFlash.donL = Math.max(0, this.drumFlash.donL - dt * 5.5);
      this.drumFlash.donR = Math.max(0, this.drumFlash.donR - dt * 5.5);
      this.drumFlash.kaL = Math.max(0, this.drumFlash.kaL - dt * 5.5);
      this.drumFlash.kaR = Math.max(0, this.drumFlash.kaR - dt * 5.5);
      this.ringFlash = Math.max(0, this.ringFlash - dt * 6.5);

      // Render
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      this._renderBackground(ctx, w, h, songTime);
      this._renderTrack(ctx, w, h, songTime);
      this._renderNotes(ctx, w, h, songTime);
      this._renderDrum(ctx, w, h);
      this._renderEffects(ctx, dt);
      this._renderSoulGauge(ctx, w, h);
      this._renderLeadIn(ctx, w, h, songTime);
      ctx.restore();

      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackground(ctx, w, h, songTime) {
      const spec = this.sound.getEnergySpectrum();
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#0a081d');
      grad.addColorStop(0.45, '#151034');
      grad.addColorStop(1, '#090814');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Beat-synced radial glow
      const beatPhase = Math.max(0, ((songTime * this.bpm) / 60) % 1);
      const beatPulse = Math.pow(1 - beatPhase, 2.5);
      const glow = ctx.createRadialGradient(w * 0.5, h * 0.25, 20, w * 0.5, h * 0.25, w * 0.6);
      glow.addColorStop(0, `rgba(255, 59, 107, ${0.12 + beatPulse * 0.14 + spec.bass * 0.12})`);
      glow.addColorStop(0.5, `rgba(0, 229, 255, ${0.06 + spec.mid * 0.08})`);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      // Spectrum visualizer bars on top backdrop
      if (spec.bins) {
        const barCount = 48;
        const barW = w / barCount;
        for (let i = 0; i < barCount; i++) {
          const val = (spec.bins[i % spec.bins.length] || 0) / 255;
          const bh = val * (h * 0.22);
          ctx.fillStyle = i % 2 === 0 ? 'rgba(0, 229, 255, 0.16)' : 'rgba(255, 59, 107, 0.16)';
          ctx.fillRect(i * barW + 2, this.trackY - 82 - bh, barW - 4, bh);
        }
      }
    }

    _renderTrack(ctx, w, h, songTime) {
      const y = this.trackY;
      const laneH = 140;

      // Track conveyor frame
      ctx.fillStyle = 'rgba(14, 14, 28, 0.92)';
      ctx.fillRect(0, y - laneH / 2, w, laneH);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, y - laneH / 2);
      ctx.lineTo(w, y - laneH / 2);
      ctx.moveTo(0, y + laneH / 2);
      ctx.lineTo(w, y + laneH / 2);
      ctx.stroke();

      // Beat measure lines scrolling across track
      const pxPerSec = (w - this.hitX) * 0.56 * this.noteSpeed;
      const beatSec = 60 / this.bpm;
      const firstBeat = Math.floor((songTime - 0.5) / beatSec);
      const lastBeat = Math.ceil((songTime + 3.2) / beatSec);

      for (let b = firstBeat; b <= lastBeat; b++) {
        const bt = b * beatSec;
        const bx = this.hitX + (bt - songTime) * pxPerSec;
        if (bx < this.hitX - 60 || bx > w + 20) continue;
        const isMeasure = b % 4 === 0;
        ctx.strokeStyle = isMeasure ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.09)';
        ctx.lineWidth = isMeasure ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(bx, y - laneH / 2 + 4);
        ctx.lineTo(bx, y + laneH / 2 - 4);
        ctx.stroke();
      }

      // Hit Target Circle
      if (this.ringFlash > 0) {
        ctx.beginPath();
        ctx.arc(this.hitX, y, 42 + (1 - this.ringFlash) * 20, 0, Math.PI * 2);
        ctx.strokeStyle = this.ringColor;
        ctx.globalAlpha = this.ringFlash * 0.7;
        ctx.lineWidth = 8;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      ctx.beginPath();
      ctx.arc(this.hitX, y, 36, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(this.hitX, y, 25, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.stroke();

      // Keybind hints below track
      ctx.font = '600 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillText('[D] KA   [F] DON   |   [J] DON   [K] KA', w * 0.5, y + laneH / 2 + 28);
    }

    _renderNotes(ctx, w, h, songTime) {
      const y = this.trackY;
      const pxPerSec = (w - this.hitX) * 0.56 * this.noteSpeed;

      // Render in reverse order so earlier notes sit cleanly on top
      for (let i = this.notes.length - 1; i >= 0; i--) {
        const n = this.notes[i];
        if (n.judged && n.type !== 'drumroll') continue;
        if (n.type === 'drumroll' && songTime > n.endTime + 0.35) continue;

        const x = this.hitX + (n.time - songTime) * pxPerSec;
        if (x > w + 90) continue;

        if (n.type === 'drumroll') {
          const endX = this.hitX + (n.endTime - songTime) * pxPerSec;
          if (endX < this.hitX - 90) continue;
          const bodyW = Math.max(10, endX - x);

          // Golden drumroll ribbon
          ctx.fillStyle = '#ffd166';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(x, y - 26, bodyW, 52, 26);
          ctx.fill();
          ctx.stroke();

          // End cap
          ctx.beginPath();
          ctx.arc(endX, y, 26, 0, Math.PI * 2);
          ctx.fillStyle = '#ff9f1c';
          ctx.fill();
          ctx.stroke();

          // Start face
          this._drawNoteFace(ctx, x, y, 28, '#ffd166', '#ff9f1c', true);
          continue;
        }

        if (x < this.hitX - 90) continue;

        const isDon = n.type === 'don' || n.type === 'big_don';
        const isBig = n.type === 'big_don' || n.type === 'big_ka';
        const radius = isBig ? 36 : 26;
        const fill = isDon ? '#ff3b6b' : '#00c4ff';
        const inner = isDon ? '#ff1f57' : '#0099dd';

        if (isBig) {
          ctx.beginPath();
          ctx.arc(x, y, radius + 7, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 209, 102, 0.55)';
          ctx.lineWidth = 3;
          ctx.stroke();
        }
        this._drawNoteFace(ctx, x, y, radius, fill, inner, isBig);
      }
    }

    _drawNoteFace(ctx, x, y, r, outerColor, innerColor, happy) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x, y, r - 4, 0, Math.PI * 2);
      ctx.fillStyle = outerColor;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x, y, r - 9, 0, Math.PI * 2);
      ctx.fillStyle = innerColor;
      ctx.fill();

      // Cute eyes
      ctx.fillStyle = '#120f24';
      const eyeOff = r * 0.28;
      ctx.beginPath();
      ctx.arc(x - eyeOff, y - 2, r * 0.11, 0, Math.PI * 2);
      ctx.arc(x + eyeOff, y - 2, r * 0.11, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#120f24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y + (happy ? 2 : 3), r * 0.22, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }

    _renderDrum(ctx, w, h) {
      const cx = this.drumX;
      const cy = this.trackY;
      const rOuter = 68;
      const rInner = 46;

      // Drum pedestal
      ctx.fillStyle = '#191830';
      ctx.fillRect(0, cy - 82, this.hitX - 48, 164);

      // Outer base
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
      ctx.fillStyle = '#252445';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#4f5185';
      ctx.stroke();

      // Ka Left/Right rim flashes
      if (this.drumFlash.kaL > 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, rOuter - 2, Math.PI * 0.5, Math.PI * 1.5);
        ctx.fillStyle = `rgba(0, 229, 255, ${this.drumFlash.kaL * 0.85})`;
        ctx.fill();
      }
      if (this.drumFlash.kaR > 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, rOuter - 2, -Math.PI * 0.5, Math.PI * 0.5);
        ctx.fillStyle = `rgba(0, 229, 255, ${this.drumFlash.kaR * 0.85})`;
        ctx.fill();
      }

      // Inner drumhead
      ctx.beginPath();
      ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
      ctx.fillStyle = '#f8f5ec';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#2a2845';
      ctx.stroke();

      // Don Left/Right center flashes
      if (this.drumFlash.donL > 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, rInner - 2, Math.PI * 0.5, Math.PI * 1.5);
        ctx.fillStyle = `rgba(255, 59, 107, ${this.drumFlash.donL * 0.9})`;
        ctx.fill();
      }
      if (this.drumFlash.donR > 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, rInner - 2, -Math.PI * 0.5, Math.PI * 0.5);
        ctx.fillStyle = `rgba(255, 59, 107, ${this.drumFlash.donR * 0.9})`;
        ctx.fill();
      }

      // Center divider line
      ctx.strokeStyle = 'rgba(30, 30, 50, 0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - rOuter + 6);
      ctx.lineTo(cx, cy + rOuter - 6);
      ctx.stroke();

      // Key labels on drum
      ctx.font = '700 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#181828';
      ctx.fillText('F', cx - 18, cy + 4);
      ctx.fillText('J', cx + 18, cy + 4);
      ctx.fillStyle = '#c5eeff';
      ctx.fillText('D', cx - 56, cy + 4);
      ctx.fillText('K', cx + 56, cy + 4);
    }

    _renderSoulGauge(ctx, w, h) {
      const gx = w - 330;
      const gy = this.trackY - 110;
      const gw = 290;
      const gh = 20;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.beginPath();
      ctx.roundRect(gx, gy, gw, gh, 10);
      ctx.fill();

      const fillW = (this.soul / 100) * gw;
      if (fillW > 0) {
        const g = ctx.createLinearGradient(gx, 0, gx + gw, 0);
        if (this.soul >= 80) {
          g.addColorStop(0, '#ff3b6b');
          g.addColorStop(0.5, '#ffd166');
          g.addColorStop(1, '#00e5ff');
        } else {
          g.addColorStop(0, '#ff3b6b');
          g.addColorStop(1, '#ff9f1c');
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(gx, gy, fillW, gh, 10);
        ctx.fill();
      }

      // Clear threshold marker at 60%
      const clearX = gx + gw * 0.6;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(clearX, gy - 4);
      ctx.lineTo(clearX, gy + gh + 4);
      ctx.stroke();

      ctx.font = '700 11px "Outfit", sans-serif';
      ctx.fillStyle = this.soul >= 60 ? '#ffd166' : 'rgba(255,255,255,0.65)';
      ctx.textAlign = 'right';
      ctx.fillText(`SOUL ${Math.round(this.soul)}%`, gx + gw, gy - 8);
    }

    _renderEffects(ctx, dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 280 * dt;
        p.alpha -= dt * 2.2;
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
        pop.y -= 38 * dt;
        pop.alpha -= dt * 2.1;
        pop.scale += (1 - pop.scale) * 0.25;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = pop.alpha;
        ctx.translate(pop.x, pop.y);
        ctx.scale(pop.scale, pop.scale);
        ctx.font = '800 22px "Outfit", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, 0, 0);
        ctx.restore();
      }

      for (let i = this.floatingRolls.length - 1; i >= 0; i--) {
        const fr = this.floatingRolls[i];
        fr.y += fr.vy * dt;
        fr.alpha -= dt * 1.8;
        if (fr.alpha <= 0) {
          this.floatingRolls.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = fr.alpha;
        ctx.font = '800 24px "Outfit", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffd166';
        ctx.fillText(fr.text, fr.x, fr.y);
        ctx.globalAlpha = 1;
      }
    }

    _renderLeadIn(ctx, w, h, songTime) {
      if (songTime >= 0) return;
      const secLeft = Math.ceil(-songTime);
      ctx.save();
      ctx.font = '800 42px "Outfit", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fillText(secLeft > 0 ? String(secLeft) : 'GO!', w * 0.5, this.trackY - 125);
      ctx.restore();
    }
  }

  global.TaikoEngine = TaikoEngine;
})(window);

