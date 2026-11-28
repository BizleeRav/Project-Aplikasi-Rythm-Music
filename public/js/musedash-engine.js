/**
 * AuraBeat Muse Dash Engine (Dedicated Mobile Landscape Gameplay)
 * Controls:
 *  - Multi-Touch: Left half = Lane 0 (Air/Top), Right half = Lane 1 (Ground/Bottom) (swappable)
 *  - Keyboard fallback (for mobile emulation testing): D/F/ArrowUp = Air, J/K/ArrowDown = Ground
 */
(function (global) {
  'use strict';

  class MuseDashEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.chart = opts.chart;
      this.noteSpeed = opts.noteSpeed || 1.0;
      this.swapTouch = Boolean(opts.swapTouch);
      this.noFail = Boolean(opts.noFail);
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});

      this.notes = (this.chart.notes || []).map(n => ({
        ...n,
        hit: false,
        judged: false,
        holding: false,
        completed: false,
        hits: 0
      }));

      this.bpm = this.chart.bpm || 120;
      this.duration = this.chart.duration || 120;
      this.perfectSec = (this.chart.perfectMs || 55) / 1000;
      this.goodSec = (this.chart.goodMs || 110) / 1000;
      this.missSec = Math.max(0.15, this.goodSec + 0.04);

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.good = 0;
      this.miss = 0;

      this.maxHp = 250;
      this.hp = 250;
      this.fever = 0;
      this.feverActive = false;
      this.feverTimeLeft = 0;
      this.lastMilestone = 0;

      this.runnerLane = 1;
      this.runnerY = 0;
      this.slashAnim = 0;
      this.slashLane = 1;
      this.laneFlash = [0, 0];
      this.screenShake = 0;
      this.activeTouchMap = new Map();
      this.activeHoldCount = [0, 0];
      this.keysDown = new Set();

      this.particles = [];
      this.popups = [];
      this.milestones = [];
      this.afterimages = [];
      this.stars = this._initStars(42);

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
      this.width = 960;
      this.height = 540;

      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
      this._onTouchStart = this._handleTouchStart.bind(this);
      this._onTouchEnd = this._handleTouchEnd.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onMouseUp = this._handleMouseUp.bind(this);
      this._onResize = this._resize.bind(this);
      this._loop = this._tick.bind(this);
    }

    _initStars(count) {
      const arr = [];
      for (let i = 0; i < count; i++) {
        arr.push({
          x: Math.random(),
          y: Math.random() * 0.72,
          s: 1 + Math.random() * 2,
          spd: 0.04 + Math.random() * 0.12
        });
      }
      return arr;
    }

    start() {
      this._resize();
      this.runnerY = this.height * 0.68;

      window.addEventListener('resize', this._onResize);
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      this.canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
      this.canvas.addEventListener('touchmove', this._preventTouch, { passive: false });
      this.canvas.addEventListener('touchend', this._onTouchEnd, { passive: false });
      this.canvas.addEventListener('touchcancel', this._onTouchEnd, { passive: false });
      this.canvas.addEventListener('mousedown', this._onMouseDown);
      window.addEventListener('mouseup', this._onMouseUp);

      this.running = true;
      this.paused = false;
      this.finished = false;
      this.sound.startSong(this.sound.currentBuffer, 2.0);
      this.rafId = requestAnimationFrame(this._loop);
    }

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this.activeTouchMap.clear();
      this.activeHoldCount = [0, 0];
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
      window.removeEventListener('keyup', this._onKeyUp);
      this.canvas.removeEventListener('touchstart', this._onTouchStart);
      this.canvas.removeEventListener('touchmove', this._preventTouch);
      this.canvas.removeEventListener('touchend', this._onTouchEnd);
      this.canvas.removeEventListener('touchcancel', this._onTouchEnd);
      this.canvas.removeEventListener('mousedown', this._onMouseDown);
      window.removeEventListener('mouseup', this._onMouseUp);
      this.sound.stopSong();
    }

    _preventTouch(e) {
      e.preventDefault();
    }

    _resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
    }

    _laneForX(clientX) {
      const rect = this.canvas.getBoundingClientRect();
      const isLeft = (clientX - rect.left) < (rect.width * 0.5);
      if (this.swapTouch) return isLeft ? 1 : 0;
      return isLeft ? 0 : 1;
    }

    _handleTouchStart(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      for (const t of e.changedTouches) {
        const lane = this._laneForX(t.clientX);
        this.activeTouchMap.set(t.identifier, lane);
        this.activeHoldCount[lane]++;
        this.triggerLane(lane);
      }
    }

    _handleTouchEnd(e) {
      e.preventDefault();
      for (const t of e.changedTouches) {
        const lane = this.activeTouchMap.get(t.identifier);
        if (lane !== undefined) {
          this.activeTouchMap.delete(t.identifier);
          this.activeHoldCount[lane] = Math.max(0, this.activeHoldCount[lane] - 1);
        }
      }
    }

    _handleMouseDown(e) {
      if (!this.running || this.paused || this.finished) return;
      const lane = this._laneForX(e.clientX);
      this._mouseLane = lane;
      this.activeHoldCount[lane]++;
      this.triggerLane(lane);
    }

    _handleMouseUp() {
      if (this._mouseLane !== undefined && this._mouseLane !== null) {
        this.activeHoldCount[this._mouseLane] = Math.max(0, this.activeHoldCount[this._mouseLane] - 1);
        this._mouseLane = null;
      }
    }

    _keyToLane(code) {
      if (code === 'KeyD' || code === 'KeyF' || code === 'ArrowUp') return 0;
      if (code === 'KeyJ' || code === 'KeyK' || code === 'ArrowDown') return 1;
      return -1;
    }

    _handleKeyDown(e) {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onPause();
        return;
      }
      if (!this.running || this.paused || this.finished) return;
      const lane = this._keyToLane(e.code);
      if (lane !== -1) {
        this.keysDown.add(e.code);
        this.activeHoldCount[lane]++;
        this.triggerLane(lane);
      }
    }

    _handleKeyUp(e) {
      const lane = this._keyToLane(e.code);
      if (lane !== -1 && this.keysDown.has(e.code)) {
        this.keysDown.delete(e.code);
        this.activeHoldCount[lane] = Math.max(0, this.activeHoldCount[lane] - 1);
      }
    }

    triggerLane(lane) {
      const songTime = this.sound.getSongTime();
      this.runnerLane = lane;
      this.slashLane = lane;
      this.slashAnim = 1;
      this.laneFlash[lane] = 1;

      const hitY = lane === 0 ? this.airY : this.groundY;

      for (const n of this.notes) {
        if (n.type === 'mash' && !n.judged && songTime >= n.time - 0.12 && songTime <= n.endTime + 0.08) {
          this.sound.playSfx(lane === 0 ? 'dashAir' : 'dashGround');
          n.hits++;
          this.combo++;
          if (this.combo > this.maxCombo) this.maxCombo = this.combo;
          this.score += this.feverActive ? 300 : 150;
          this.screenShake = 5;
          this._spawnParticles(this.hitX + 24, (this.airY + this.groundY) * 0.5, '#ffd166', 6);
          if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.vibrate === 'function') {
            global.AuraBeatAndroid.vibrate(10);
          }
          if (n.hits >= n.hitsRequired) {
            n.judged = true;
            n.hit = true;
            this.perfect++;
            this.score += this.feverActive ? 1200 : 600;
            this._spawnParticles(this.hitX + 24, (this.airY + this.groundY) * 0.5, '#f43f5e', 16);
            this.popups.push({ text: 'BOSS KO!', color: '#ffd166', x: this.hitX + 40, y: this.airY - 26, alpha: 1 });
          }
          this._emitHud();
          return;
        }
      }

      let best = null;
      let bestAbs = this.missSec;
      for (const n of this.notes) {
        if (n.judged || n.type === 'mash' || n.holding) continue;
        if (n.lane !== lane) continue;
        const delta = n.time - songTime;
        if (delta < -this.missSec) continue;
        if (delta > this.missSec) break;
        const absD = Math.abs(delta);
        if (absD < bestAbs) {
          bestAbs = absD;
          best = n;
        }
      }

      this.sound.playSfx(lane === 0 ? 'dashAir' : 'dashGround');
      if (!best) return;

      if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.vibrate === 'function') {
        global.AuraBeatAndroid.vibrate(12);
      }

      if (best.type === 'hold') {
        best.holding = true;
        best.hit = true;
        this._registerHit(bestAbs <= this.perfectSec ? 'PERFECT' : 'GOOD', bestAbs <= this.perfectSec ? 300 : 150, hitY);
        return;
      }

      best.hit = true;
      best.judged = true;
      if (bestAbs <= this.perfectSec) {
        this._registerHit('PERFECT', 300, hitY);
      } else if (bestAbs <= this.goodSec) {
        this._registerHit('GOOD', 160, hitY);
      } else {
        this._registerMiss(hitY);
      }
    }

    _registerHit(label, basePts, y) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT') this.perfect++;
      else this.good++;

      const feverMult = this.feverActive ? 2 : 1;
      const comboMult = 1 + Math.min(0.8, Math.floor(this.combo / 15) * 0.1);
      this.score += Math.round(basePts * comboMult * feverMult);

      if (!this.feverActive) {
        this.fever = Math.min(100, this.fever + (label === 'PERFECT' ? 4.2 : 2.2));
        if (this.fever >= 100) {
          this.feverActive = true;
          this.feverTimeLeft = 7.0;
          this.hp = Math.min(this.maxHp, this.hp + 15);
          this.sound.playSfx('fever');
          this.popups.push({ text: 'FEVER x2!', color: '#05d594', x: this.width * 0.5, y: this.height * 0.25, alpha: 1.3 });
        }
      }

      const color = label === 'PERFECT' ? '#05d594' : '#38bdf8';
      this._spawnParticles(this.hitX, y, color, label === 'PERFECT' ? 12 : 7);
      this.popups.push({ text: label, color, x: this.hitX + 20, y: y - 40, alpha: 1 });
      if (this.combo > 0 && this.combo !== this.lastMilestone &&
          (this.combo === 25 || this.combo === 50 || this.combo % 50 === 0)) {
        this.lastMilestone = this.combo;
        this.sound.playSfx('spinTick', 0.85);
        this.milestones.push({
          text: `${this.combo} COMBO!`,
          color: this.combo >= 50 ? '#ffd166' : '#05d594',
          y: this.height * 0.22,
          alpha: 1.4
        });
      }
      this._emitHud();
    }

    _registerMiss(y) {
      this.combo = 0;
      this.lastMilestone = 0;
      this.miss++;
      this.hp = Math.max(0, this.hp - 18);
      this.screenShake = 6;
      this.popups.push({ text: 'MISS', color: '#f43f5e', x: this.hitX + 20, y: y - 40, alpha: 1 });
      this._emitHud();

      if (this.hp <= 0 && !this.noFail && !this.finished) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'musedash',
          score: this.score,
          maxCombo: this.maxCombo,
          accuracy: this._getAccuracy(),
          perfect: this.perfect,
          good: this.good,
          miss: this.miss,
          hp: 0,
          cleared: false,
          failed: true
        });
      }
    }

    _spawnParticles(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const spd = 140 + Math.random() * 240;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 2.5 + Math.random() * 4,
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
        hp: Math.round(this.hp),
        maxHp: this.maxHp,
        fever: Math.round(this.fever),
        feverActive: this.feverActive,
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

      this.airY = h * 0.36;
      this.groundY = h * 0.69;
      this.hitX = Math.max(115, w * 0.21);

      if (this.feverActive) {
        this.feverTimeLeft -= dt;
        this.fever = Math.max(0, (this.feverTimeLeft / 7.0) * 100);
        if (this.feverTimeLeft <= 0) {
          this.feverActive = false;
          this.fever = 0;
        }
      }

      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'mash') {
          if (songTime > n.endTime + 0.08) {
            n.judged = true;
            if (n.hits < 3) this._registerMiss((this.airY + this.groundY) * 0.5);
          }
          continue;
        }

        if (n.type === 'hold') {
          if (n.holding) {
            if (songTime >= n.endTime) {
              n.holding = false;
              n.completed = true;
              n.judged = true;
              this.score += this.feverActive ? 400 : 200;
              this._spawnParticles(this.hitX, n.lane === 0 ? this.airY : this.groundY, '#05d594', 12);
              this._emitHud();
            } else if (this.activeHoldCount[n.lane] <= 0) {
              n.holding = false;
              n.judged = true;
            } else if (Math.random() < 0.35) {
              this.score += this.feverActive ? 20 : 10;
              this._spawnParticles(this.hitX, n.lane === 0 ? this.airY : this.groundY, '#38bdf8', 2);
            }
          } else if (songTime - n.time > this.missSec) {
            n.judged = true;
            this._registerMiss(n.lane === 0 ? this.airY : this.groundY);
          }
          continue;
        }

        if (songTime - n.time > this.missSec) {
          n.judged = true;
          this._registerMiss(n.lane === 0 ? this.airY : this.groundY);
        }
      }

      if (!this.finished && songTime > this.duration + 1.0) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'musedash',
          score: this.score,
          maxCombo: this.maxCombo,
          accuracy: this._getAccuracy(),
          perfect: this.perfect,
          good: this.good,
          miss: this.miss,
          hp: Math.round(this.hp),
          cleared: true,
          failed: false
        });
        return;
      }

      const targetY = this.runnerLane === 0 ? this.airY : this.groundY;
      this.runnerY += (targetY - this.runnerY) * 0.36;
      this.slashAnim = Math.max(0, this.slashAnim - dt * 6.5);
      this.laneFlash[0] = Math.max(0, this.laneFlash[0] - dt * 5.0);
      this.laneFlash[1] = Math.max(0, this.laneFlash[1] - dt * 5.0);
      this.screenShake = Math.max(0, this.screenShake - dt * 28);

      if (this.feverActive || Math.abs(targetY - this.runnerY) > 6) {
        this.afterimages.push({
          x: this.hitX - 18,
          y: this.runnerY,
          alpha: 0.65,
          color: this.feverActive ? '#05d594' : (this.runnerLane === 0 ? '#38bdf8' : '#f43f5e')
        });
      }

      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      if (this.screenShake > 0.2) {
        ctx.translate((Math.random() - 0.5) * this.screenShake, (Math.random() - 0.5) * this.screenShake);
      }

      this._renderBackdrop(ctx, w, h, songTime, dt);
      this._renderLanes(ctx, w, h);
      this._renderNotes(ctx, w, h, songTime);
      this._renderRunner(ctx, songTime, dt);
      this._renderEffects(ctx, dt);
      this._renderTouchHints(ctx, w, h);
      this._renderProgressBar(ctx, w, h, songTime);
      this._renderLeadIn(ctx, w, h, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime, dt) {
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
      }

      const spec = this.sound.getEnergySpectrum();
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      if (this.feverActive) {
        grad.addColorStop(0, 'rgba(5, 213, 148, 0.14)');
        grad.addColorStop(0.55, 'rgba(56, 189, 248, 0.14)');
        grad.addColorStop(1, 'rgba(6, 9, 14, 0.92)');
      } else {
        grad.addColorStop(0, 'rgba(12, 17, 26, 0.72)');
        grad.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      for (const s of this.stars) {
        s.x -= s.spd * dt * (this.feverActive ? 2.2 : 1.0);
        if (s.x < 0) s.x = 1;
        ctx.fillStyle = `rgba(248, 250, 252, ${0.22 + spec.mid * 0.4})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.s, 0, Math.PI * 2);
        ctx.fill();
      }

      const scroll = (Math.max(0, songTime) * 75 * this.noteSpeed) % 160;
      ctx.fillStyle = this.feverActive ? 'rgba(5, 213, 148, 0.14)' : 'rgba(56, 189, 248, 0.08)';
      for (let x = -scroll; x < w + 160; x += 80) {
        const bh = 48 + ((Math.round((x + scroll) / 80) * 37) % 85) + spec.bass * 32;
        ctx.fillRect(x, this.groundY + 32 - bh, 56, bh);
      }

      // Beat-pulsing vertical grid lines
      const beatPhase = Math.max(0, ((songTime * this.bpm) / 60) % 1);
      const gridAlpha = 0.04 + Math.pow(1 - beatPhase, 2.5) * 0.08;
      ctx.strokeStyle = this.feverActive ? `rgba(255, 209, 102, ${gridAlpha * 1.4})` : `rgba(56, 189, 248, ${gridAlpha})`;
      ctx.lineWidth = 1;
      for (let gx = (w - (Math.max(0, songTime) * 180 * this.noteSpeed) % 120); gx > 0; gx -= 120) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
    }

    _renderLanes(ctx, w, h) {
      const lanes = [
        { y: this.airY, color: '#38bdf8', flash: this.laneFlash[0] },
        { y: this.groundY, color: '#f43f5e', flash: this.laneFlash[1] }
      ];

      for (const ln of lanes) {
        ctx.strokeStyle = ln.flash > 0 ? ln.color : 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = ln.flash > 0 ? 3.5 : 1.5;
        ctx.beginPath();
        ctx.moveTo(0, ln.y);
        ctx.lineTo(w, ln.y);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(this.hitX, ln.y, 24 + ln.flash * 8, 0, Math.PI * 2);
        ctx.fillStyle = ln.flash > 0 ? `${ln.color}38` : 'rgba(255,255,255,0.04)';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = ln.color;
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(244, 63, 94, 0.09)';
      ctx.fillRect(0, this.groundY + 28, w, h - this.groundY);
    }

    _renderNotes(ctx, w, h, songTime) {
      const pxPerSec = (w - this.hitX) * 0.62 * this.noteSpeed;

      for (let i = 0; i < this.notes.length - 1; i++) {
        const a = this.notes[i];
        const b = this.notes[i + 1];
        if (!a.judged && !b.judged && a.type === 'double' && b.type === 'double' && Math.abs(a.time - b.time) < 0.01) {
          const x = this.hitX + (a.time - songTime) * pxPerSec;
          if (x > this.hitX - 60 && x < w + 60) {
            ctx.strokeStyle = 'rgba(5, 213, 148, 0.65)';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(x, this.airY);
            ctx.lineTo(x, this.groundY);
            ctx.stroke();
          }
        }
      }

      for (const n of this.notes) {
        if (n.judged) continue;
        const x = this.hitX + (n.time - songTime) * pxPerSec;
        if (x > w + 90) continue;

        if (n.type === 'mash') {
          const bossX = songTime < n.time
            ? x
            : (songTime <= n.endTime ? this.hitX + 42 : this.hitX + (n.endTime - songTime) * pxPerSec);
          const bossY = (this.airY + this.groundY) * 0.5;
          const pulse = 1 + Math.sin(songTime * 18) * 0.08;
          ctx.save();
          ctx.translate(bossX, bossY);
          ctx.scale(pulse, pulse);
          ctx.beginPath();
          ctx.arc(0, 0, 42, 0, Math.PI * 2);
          ctx.fillStyle = '#f43f5e';
          ctx.fill();
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#05d594';
          ctx.stroke();

          ctx.font = '800 15px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffffff';
          ctx.fillText(`TAP! ${n.hits}/${n.hitsRequired}`, 0, 5);
          ctx.restore();
          continue;
        }

        const y = n.lane === 0 ? this.airY : this.groundY;
        const color = n.lane === 0 ? '#38bdf8' : '#f43f5e';

        if (n.type === 'hold') {
          const startX = n.holding ? this.hitX : x;
          const endX = this.hitX + (n.endTime - songTime) * pxPerSec;
          if (endX < this.hitX - 80) continue;
          const len = Math.max(12, endX - startX);

          ctx.fillStyle = n.lane === 0 ? 'rgba(56, 189, 248, 0.30)' : 'rgba(244, 63, 94, 0.30)';
          ctx.strokeStyle = color;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(startX, y - 15, len, 30, 15);
          ctx.fill();
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(startX, y, 20, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(startX, y, 14, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          continue;
        }

        if (x < this.hitX - 80) continue;

        ctx.save();
        ctx.translate(x, y);
        if (n.lane === 0) {
          ctx.rotate(songTime * 2.6);
          ctx.fillStyle = n.type === 'double' ? '#05d594' : '#38bdf8';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(-18, -18, 36, 36, 10);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = n.type === 'double' ? '#05d594' : '#f43f5e';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(0, 0, 20, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.fillStyle = '#06090e';
        ctx.beginPath();
        ctx.arc(-5, -2, 2.8, 0, Math.PI * 2);
        ctx.arc(5, -2, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    _renderRunner(ctx, songTime, dt) {
      for (let i = this.afterimages.length - 1; i >= 0; i--) {
        const a = this.afterimages[i];
        a.x -= 220 * dt;
        a.alpha -= dt * 3.5;
        if (a.alpha <= 0) {
          this.afterimages.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = a.alpha * 0.45;
        ctx.fillStyle = a.color;
        ctx.beginPath();
        ctx.arc(a.x, a.y, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      const rx = this.hitX - 24;
      const ry = this.runnerY;

      if (this.feverActive) {
        ctx.beginPath();
        ctx.arc(rx, ry, 32 + Math.sin(songTime * 16) * 4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(5, 213, 148, 0.24)';
        ctx.fill();
      }

      ctx.save();
      ctx.translate(rx, ry + Math.sin(songTime * 14) * 2.5);

      ctx.strokeStyle = this.feverActive ? '#05d594' : '#38bdf8';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-6, -4);
      ctx.quadraticCurveTo(-22, -11 + Math.sin(songTime * 20) * 5, -36, -2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, 19, 0, Math.PI * 2);
      ctx.fillStyle = this.feverActive ? '#05d594' : '#f43f5e';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.fillStyle = '#06090e';
      ctx.beginPath();
      ctx.roundRect(2, -6, 13, 8, 4);
      ctx.fill();
      ctx.restore();

      if (this.slashAnim > 0) {
        const sy = this.slashLane === 0 ? this.airY : this.groundY;
        ctx.save();
        ctx.globalAlpha = this.slashAnim;
        ctx.strokeStyle = this.slashLane === 0 ? '#38bdf8' : '#f43f5e';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(this.hitX, sy, 34, -Math.PI * 0.45, Math.PI * 0.45);
        ctx.stroke();
        ctx.restore();
      }
    }

    _renderEffects(ctx, dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.alpha -= dt * 2.5;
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
        pop.y -= 32 * dt;
        pop.alpha -= dt * 2.2;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = Math.min(1, pop.alpha);
        ctx.font = '700 18px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        ctx.globalAlpha = 1;
      }

      for (let i = this.milestones.length - 1; i >= 0; i--) {
        const m = this.milestones[i];
        m.y -= 14 * dt;
        m.alpha -= dt * 0.85;
        if (m.alpha <= 0) {
          this.milestones.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, m.alpha);
        ctx.font = '800 20px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = m.color;
        ctx.fillText(m.text, this.width * 0.5, m.y);
        ctx.restore();
      }
    }

    _renderProgressBar(ctx, w, h, songTime) {
      if (songTime <= 0 || this.duration <= 0) return;
      const pct = Math.max(0, Math.min(1, songTime / this.duration));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(0, h - 3, w, 3);
      ctx.fillStyle = this.feverActive ? '#ffd166' : '#05d594';
      ctx.fillRect(0, h - 3, w * pct, 3);
    }

    _renderTouchHints(ctx, w, h) {
      const leftLabel = this.swapTouch ? 'GROUND (BAWAH)' : 'AIR (ATAS)';
      const rightLabel = this.swapTouch ? 'AIR (ATAS)' : 'GROUND (BAWAH)';
      ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(248, 250, 252, 0.35)';
      ctx.textAlign = 'left';
      ctx.fillText(`◀ TAP: ${leftLabel}`, 18, h - 16);
      ctx.textAlign = 'right';
      ctx.fillText(`TAP: ${rightLabel} ▶`, w - 18, h - 16);
    }

    _renderLeadIn(ctx, w, h, songTime) {
      if (songTime >= 0) return;
      const secLeft = Math.ceil(-songTime);
      ctx.font = '800 42px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(secLeft > 0 ? String(secLeft) : 'GO!', w * 0.5, h * 0.24);
    }
  }

  global.MuseDashEngine = MuseDashEngine;
})(window);
