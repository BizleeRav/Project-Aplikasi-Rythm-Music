/**
 * AuraBeat Cyber Dash Engine (Pro Muse Dash Feel)
 * - 4-Tier Timing (PERFECT+ / PERFECT / GOOD + EARLY-LATE / MISS)
 * - Juicy Knockback Spin-Out Enemies + Cyber Sawblade Dodge Obstacles
 * - Hold 100ms Grace Window + Opposite-Lane Hold-while-Tap + Adaptive Scroll Speed
 */
(function (global) {
  'use strict';

  class MuseDashEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true }) || this.canvas.getContext('2d');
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
        releaseGrace: 0,
        completed: false,
        hits: 0
      }));

      this.difficulty = this.chart.difficulty || 'medium';
      this.scrollMult = this.difficulty === 'hard' ? 0.80 : (this.difficulty === 'medium' ? 0.68 : 0.56);
      this.bpm = this.chart.bpm || 120;
      this.duration = this.chart.duration || 120;
      this.perfectPlusSec = (this.chart.perfectPlusMs || 40) / 1000;
      this.perfectSec = (this.chart.perfectMs || 70) / 1000;
      this.goodSec = (this.chart.goodMs || 115) / 1000;
      this.missSec = Math.max(0.15, this.goodSec + 0.035);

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
      this.runnerMood = 'idle';
      this.moodTimer = 0;
      this.spinAngle = 0;
      this.squashY = 1;
      this.slashAnim = 0;
      this.slashLane = 1;
      this.laneFlash = [0, 0];
      this.screenShake = 0;
      this.activeTouchMap = new Map();
      this.activeHoldCount = [0, 0];
      this.keysDown = new Set();

      this.particles = [];
      this.knockbacks = [];
      this.popups = [];
      this.milestones = [];
      this.afterimages = [];
      this.stars = this._initStars(36);

      this._gradNormal = null;
      this._gradFever = null;
      this._lastFrameMs = 0;
      this._lastHudEmitMs = 0;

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
      this.dpr = Math.min(1.75, window.devicePixelRatio || 1);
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
          spd: 0.04 + Math.random() * 0.14
        });
      }
      return arr;
    }

    start() {
      this._resize();
      this.runnerY = this.height * 0.69;
      this._lastFrameMs = 0;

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
      this._lastFrameMs = 0;
      this.activeTouchMap.clear();
      this.activeHoldCount = [0, 0];
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this._lastFrameMs = 0;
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
      this.dpr = Math.min(1.75, window.devicePixelRatio || 1);
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);

      const gNorm = this.ctx.createLinearGradient(0, 0, 0, this.height);
      gNorm.addColorStop(0, 'rgba(12, 19, 32, 0.72)');
      gNorm.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
      this._gradNormal = gNorm;

      const gFev = this.ctx.createLinearGradient(0, 0, 0, this.height);
      gFev.addColorStop(0, 'rgba(5, 213, 148, 0.16)');
      gFev.addColorStop(0.55, 'rgba(56, 189, 248, 0.14)');
      gFev.addColorStop(1, 'rgba(6, 9, 14, 0.92)');
      this._gradFever = gFev;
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
      const prevLane = this.runnerLane;
      this.runnerLane = lane;
      if (lane === 0 && prevLane === 1) {
        this.spinAngle = Math.PI * 2;
      }
      this.squashY = 0.84;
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
          this.runnerMood = 'happy';
          this.moodTimer = 0.28;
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
            this._spawnParticles(this.hitX + 24, (this.airY + this.groundY) * 0.5, '#f43f5e', 14);
            this.popups.push({ text: 'BOSS KO!', sub: '', color: '#ffd166', x: this.hitX + 40, y: this.airY - 26, alpha: 1.2 });
          }
          this._emitHud();
          return;
        }
      }

      let best = null;
      let bestAbs = this.missSec;
      for (const n of this.notes) {
        if (n.judged || n.type === 'mash' || n.type === 'saw' || n.holding) continue;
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

      const delta = best.time - songTime;
      const timingTag = delta > 0 ? 'EARLY' : 'LATE';

      if (best.type === 'hold') {
        best.holding = true;
        best.hit = true;
        best.releaseGrace = 0;
        if (bestAbs <= this.perfectPlusSec) this._registerHit('PERFECT+', 320, hitY, '');
        else if (bestAbs <= this.perfectSec) this._registerHit('PERFECT', 300, hitY, '');
        else this._registerHit('GOOD', 160, hitY, timingTag);
        return;
      }

      best.hit = true;
      best.judged = true;
      this._spawnKnockback(best.lane, hitY);

      if (bestAbs <= this.perfectPlusSec) {
        this._registerHit('PERFECT+', 320, hitY, '');
      } else if (bestAbs <= this.perfectSec) {
        this._registerHit('PERFECT', 300, hitY, '');
      } else if (bestAbs <= this.goodSec) {
        this._registerHit('GOOD', 160, hitY, timingTag);
      } else {
        this._registerMiss(hitY, 'MISS');
      }
    }

    _spawnKnockback(lane, y) {
      if (this.knockbacks.length >= 16) this.knockbacks.shift();
      this.knockbacks.push({
        x: this.hitX + 12,
        y,
        vx: 440 + Math.random() * 180,
        vy: lane === 0 ? (-320 - Math.random() * 140) : (-220 - Math.random() * 120),
        rot: 0,
        vRot: 12 + Math.random() * 8,
        color: lane === 0 ? '#38bdf8' : '#f43f5e',
        alpha: 1
      });
    }

    _registerHit(label, basePts, y, subTag = '') {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT' || label === 'PERFECT+') this.perfect++;
      else this.good++;

      this.runnerMood = 'happy';
      this.moodTimer = 0.28;
      this.squashY = 0.82;

      const feverMult = this.feverActive ? 2 : 1;
      const comboMult = 1 + Math.min(0.8, Math.floor(this.combo / 15) * 0.1);
      this.score += Math.round(basePts * comboMult * feverMult);

      if (!this.feverActive) {
        this.fever = Math.min(100, this.fever + (label.startsWith('PERFECT') ? 4.4 : 2.3));
        if (this.fever >= 100) {
          this.feverActive = true;
          this.feverTimeLeft = 7.0;
          this.hp = Math.min(this.maxHp, this.hp + 15);
          this.sound.playSfx('fever');
          this.popups.push({ text: 'FEVER x2!', sub: '', color: '#ffd166', x: this.width * 0.5, y: this.height * 0.25, alpha: 1.3 });
        }
      }

      const color = label === 'PERFECT+' ? '#ffd166' : (label === 'PERFECT' ? '#05d594' : '#38bdf8');
      this._spawnParticles(this.hitX, y, color, label.startsWith('PERFECT') ? 11 : 6);
      this.popups.push({ text: label, sub: subTag, color, x: this.hitX + 24, y: y - 40, alpha: 1 });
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

    _registerMiss(y, label = 'MISS', hpLoss = 18) {
      this.combo = 0;
      this.lastMilestone = 0;
      this.miss++;
      this.hp = Math.max(0, this.hp - hpLoss);
      this.runnerMood = 'miss';
      this.moodTimer = 0.38;
      this.screenShake = hpLoss > 18 ? 9 : 6;
      this.popups.push({ text: label, sub: '', color: '#f43f5e', x: this.hitX + 22, y: y - 40, alpha: 1 });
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
      if (this.particles.length >= 80) return;
      const allowance = Math.min(count, 80 - this.particles.length);
      for (let i = 0; i < allowance; i++) {
        const ang = (Math.PI * 2 * i) / allowance + (Math.random() - 0.5) * 0.5;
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
      this._lastHudEmitMs = performance.now();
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

    _tick(nowMs) {
      if (!this.running || this.paused) return;

      const dt = this._lastFrameMs ? Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000)) : (1 / 60);
      this._lastFrameMs = nowMs;

      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const songTime = this.sound.getSongTime();

      this.airY = h * 0.36;
      this.groundY = h * 0.69;
      this.hitX = Math.max(118, w * 0.21);

      if (this.moodTimer > 0) {
        this.moodTimer -= dt;
        if (this.moodTimer <= 0) this.runnerMood = 'idle';
      }

      if (this.feverActive) {
        this.feverTimeLeft -= dt;
        this.fever = Math.max(0, (this.feverTimeLeft / 7.0) * 100);
        if (this.feverTimeLeft <= 0) {
          this.feverActive = false;
          this.fever = 0;
        }
        if (nowMs - this._lastHudEmitMs > 120) this._emitHud();
      }

      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'saw') {
          const sawY = n.lane === 0 ? this.airY : this.groundY;
          if (Math.abs(songTime - n.time) <= 0.052 && this.runnerLane === n.lane) {
            n.judged = true;
            this.sound.playSfx('uiClick', 0.9);
            this._spawnParticles(this.hitX - 10, sawY, '#f97316', 14);
            this._registerMiss(sawY, 'TERKENA GERGAJI!', 22);
          } else if (songTime > n.time + 0.056) {
            n.judged = true;
            n.hit = true;
            this._registerHit('PERFECT', 180, this.runnerLane === 0 ? this.airY : this.groundY, 'DODGE!');
          }
          continue;
        }

        if (n.type === 'mash') {
          if (songTime > n.endTime + 0.08) {
            n.judged = true;
            if (n.hits < 3) this._registerMiss((this.airY + this.groundY) * 0.5, 'MISS');
          }
          continue;
        }

        if (n.type === 'hold') {
          if (n.holding) {
            const hy = n.lane === 0 ? this.airY : this.groundY;
            if (songTime >= n.endTime) {
              n.holding = false;
              n.completed = true;
              n.judged = true;
              this.sound.playSfx('hitPerfect', 0.72);
              this._registerHit('PERFECT', 240, hy, '');
            } else if (this.activeHoldCount[n.lane] <= 0) {
              n.releaseGrace += dt;
              if (n.releaseGrace > 0.10) {
                n.holding = false;
                n.judged = true;
                this._registerMiss(hy, 'LEPAS');
              }
            } else {
              n.releaseGrace = 0;
              if (nowMs - this._lastHudEmitMs > 95) {
                this.score += this.feverActive ? 35 : 18;
                this._spawnParticles(this.hitX, hy, '#38bdf8', 2);
                this._emitHud();
              }
            }
          } else if (songTime - n.time > this.missSec) {
            n.judged = true;
            this._registerMiss(n.lane === 0 ? this.airY : this.groundY, 'MISS');
          }
          continue;
        }

        if (songTime - n.time > this.missSec) {
          n.judged = true;
          this._registerMiss(n.lane === 0 ? this.airY : this.groundY, 'MISS');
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
      const damp = 1 - Math.exp(-22 * dt);
      this.runnerY += (targetY - this.runnerY) * damp;
      this.spinAngle *= Math.exp(-15 * dt);
      this.squashY += (1 - this.squashY) * (1 - Math.exp(-16 * dt));
      this.slashAnim = Math.max(0, this.slashAnim - dt * 6.5);
      this.laneFlash[0] = Math.max(0, this.laneFlash[0] - dt * 5.0);
      this.laneFlash[1] = Math.max(0, this.laneFlash[1] - dt * 5.0);
      this.screenShake = Math.max(0, this.screenShake - dt * 28);

      if ((this.feverActive || Math.abs(targetY - this.runnerY) > 7) && this.afterimages.length < 14) {
        this.afterimages.push({
          x: this.hitX - 18,
          y: this.runnerY,
          alpha: 0.62,
          color: this.feverActive ? '#05d594' : (this.runnerLane === 0 ? '#38bdf8' : '#f43f5e')
        });
      }

      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      if (this.screenShake > 0.2) {
        ctx.translate((Math.random() - 0.5) * this.screenShake, (Math.random() - 0.5) * this.screenShake);
      }

      const spec = this.sound.getEnergySpectrum();
      this._renderBackdrop(ctx, w, h, songTime, dt, spec);
      this._renderLanes(ctx, w, h);
      this._renderNotes(ctx, w, h, songTime);
      this._renderRunner(ctx, songTime, dt, spec);
      this._renderEffects(ctx, dt);
      this._renderTouchHints(ctx, w, h);
      this._renderProgressBar(ctx, w, h, songTime);
      this._renderLeadIn(ctx, w, h, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime, dt, spec) {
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

      ctx.fillStyle = this.feverActive ? this._gradFever : this._gradNormal;
      ctx.fillRect(0, 0, w, h);

      const spotSwing = Math.sin(songTime * (this.bpm / 60) * 1.4) * 0.22;
      for (let i = 0; i < 2; i++) {
        const sx = w * (0.28 + i * 0.44);
        ctx.save();
        ctx.translate(sx, 0);
        ctx.rotate((i === 0 ? 0.25 : -0.25) + spotSwing);
        ctx.fillStyle = i === 0
          ? (this.feverActive ? 'rgba(255, 209, 102, 0.08)' : 'rgba(56, 189, 248, 0.06)')
          : 'rgba(244, 63, 94, 0.05)';
        ctx.beginPath();
        ctx.moveTo(-18, 0);
        ctx.lineTo(18, 0);
        ctx.lineTo(150, h);
        ctx.lineTo(-150, h);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      for (const s of this.stars) {
        s.x -= s.spd * dt * (this.feverActive ? 2.4 : 1.0);
        if (s.x < 0) s.x = 1;
        ctx.fillStyle = `rgba(248, 250, 252, ${0.22 + spec.mid * 0.42})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.s, 0, Math.PI * 2);
        ctx.fill();
      }

      const scroll = (Math.max(0, songTime) * 80 * this.noteSpeed) % 160;
      ctx.fillStyle = this.feverActive ? 'rgba(5, 213, 148, 0.14)' : 'rgba(56, 189, 248, 0.08)';
      for (let x = -scroll; x < w + 160; x += 80) {
        const bh = 46 + ((Math.round((x + scroll) / 80) * 37) % 86) + spec.bass * 34;
        ctx.fillRect(x, this.groundY + 32 - bh, 54, bh);
      }

      if (this.feverActive) {
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.22)';
        ctx.lineWidth = 2;
        const speedOffset = (songTime * 900) % w;
        for (let i = 0; i < 6; i++) {
          const ly = (h * 0.16) + i * (h * 0.13);
          const lx = (w - ((speedOffset + i * 190) % w));
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + 75, ly);
          ctx.stroke();
        }
      }

      const beatPhase = Math.max(0, ((songTime * this.bpm) / 60) % 1);
      const gridAlpha = 0.04 + Math.pow(1 - beatPhase, 2.5) * 0.09;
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
        ctx.arc(this.hitX, ln.y, 25 + ln.flash * 8, 0, Math.PI * 2);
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
      const pxPerSec = (w - this.hitX) * this.scrollMult * this.noteSpeed;

      for (let i = 0; i < this.notes.length - 1; i++) {
        const a = this.notes[i];
        const b = this.notes[i + 1];
        if (!a.judged && !b.judged && a.type === 'double' && b.type === 'double' && Math.abs(a.time - b.time) < 0.01) {
          const x = this.hitX + (a.time - songTime) * pxPerSec;
          if (x > this.hitX - 60 && x < w + 60) {
            ctx.strokeStyle = 'rgba(5, 213, 148, 0.72)';
            ctx.lineWidth = 5;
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

          ctx.fillStyle = 'rgba(244, 63, 94, 0.25)';
          ctx.beginPath();
          ctx.arc(0, 0, 52, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(0, 0, 42, 0, Math.PI * 2);
          ctx.fillStyle = '#0f172a';
          ctx.fill();
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#ffd166';
          ctx.stroke();

          const ratio = Math.max(0, 1 - (n.hits / n.hitsRequired));
          ctx.strokeStyle = '#05d594';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(0, 0, 48, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * ratio);
          ctx.stroke();

          ctx.font = '800 14px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffffff';
          ctx.fillText(`TAP! ${n.hits}/${n.hitsRequired}`, 0, 5);
          ctx.restore();
          continue;
        }

        const y = n.lane === 0 ? this.airY : this.groundY;
        const color = n.lane === 0 ? '#38bdf8' : '#f43f5e';

        if (n.type === 'saw') {
          if (x < this.hitX - 80) continue;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(-songTime * 14);
          // Sawblade teeth
          ctx.fillStyle = '#f97316';
          ctx.strokeStyle = '#fef08a';
          ctx.lineWidth = 2;
          ctx.beginPath();
          const teeth = 10;
          for (let k = 0; k < teeth * 2; k++) {
            const ang = (Math.PI * k) / teeth;
            const r = k % 2 === 0 ? 25 : 17;
            const px = Math.cos(ang) * r;
            const py = Math.sin(ang) * r;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(0, 0, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          ctx.save();
          ctx.font = '800 10px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#fb923c';
          ctx.fillText('HINDARI!', x, y - 30);
          ctx.restore();
          continue;
        }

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
          const wingFlap = Math.sin(songTime * 22 + n.id) * 6;
          ctx.fillStyle = 'rgba(56, 189, 248, 0.38)';
          ctx.beginPath();
          ctx.moveTo(-6, -4);
          ctx.lineTo(-24, -18 + wingFlap);
          ctx.lineTo(-10, 4);
          ctx.closePath();
          ctx.moveTo(6, -4);
          ctx.lineTo(24, -18 + wingFlap);
          ctx.lineTo(10, 4);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = n.type === 'double' ? '#05d594' : '#38bdf8';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(0, -19);
          ctx.lineTo(20, 0);
          ctx.lineTo(0, 19);
          ctx.lineTo(-20, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#06090e';
          ctx.fillRect(-7, -3, 14, 5);
        } else {
          const bounce = 1 + Math.sin(songTime * 15 + n.id) * 0.08;
          ctx.scale(bounce, 2 - bounce);
          ctx.fillStyle = n.type === 'double' ? '#05d594' : '#f43f5e';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(0, 2, 19, Math.PI, 0);
          ctx.lineTo(19, 14);
          ctx.quadraticCurveTo(0, 20, -19, 14);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#06090e';
          ctx.beginPath();
          ctx.arc(-6, 1, 2.6, 0, Math.PI * 2);
          ctx.arc(6, 1, 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    _renderRunner(ctx, songTime, dt, spec) {
      for (let i = this.afterimages.length - 1; i >= 0; i--) {
        const a = this.afterimages[i];
        a.x -= 230 * dt;
        a.alpha -= dt * 3.8;
        if (a.alpha <= 0) {
          this.afterimages.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = a.alpha * 0.4;
        ctx.fillStyle = a.color;
        ctx.beginPath();
        ctx.arc(a.x, a.y, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      const rx = this.hitX - 28;
      const ry = this.runnerY;

      if (global.AuraMascot) {
        global.AuraMascot.draw(ctx, {
          x: rx,
          y: ry,
          scale: 1.08,
          songTime,
          variant: 'dash',
          mood: this.runnerMood,
          spinAngle: this.spinAngle,
          slashAnim: this.slashAnim,
          lane: this.runnerLane,
          feverActive: this.feverActive,
          bassEnergy: spec.bass,
          squashY: this.squashY,
          bpm: this.bpm
        });
      }

      if (this.slashAnim > 0) {
        const sy = this.slashLane === 0 ? this.airY : this.groundY;
        ctx.save();
        ctx.globalAlpha = this.slashAnim;
        ctx.strokeStyle = this.feverActive ? '#ffd166' : (this.slashLane === 0 ? '#38bdf8' : '#f43f5e');
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(this.hitX, sy, 36, -Math.PI * 0.48, Math.PI * 0.48);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(this.hitX + 4, sy, 32, -Math.PI * 0.35, Math.PI * 0.35);
        ctx.stroke();
        ctx.restore();
      }
    }

    _renderEffects(ctx, dt) {
      for (let i = this.knockbacks.length - 1; i >= 0; i--) {
        const k = this.knockbacks[i];
        k.x += k.vx * dt;
        k.y += k.vy * dt;
        k.vy += 880 * dt;
        k.rot += k.vRot * dt;
        k.alpha -= dt * 1.9;
        if (k.alpha <= 0 || k.x > this.width + 60) {
          this.knockbacks.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = k.alpha;
        ctx.translate(k.x, k.y);
        ctx.rotate(k.rot);
        ctx.fillStyle = k.color;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-12, -12, 24, 24, 6);
        ctx.fill();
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
      }
      ctx.globalAlpha = 1;

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.y -= 36 * dt;
        pop.alpha -= dt * 2.2;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, pop.alpha);
        ctx.font = '800 17px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        if (pop.sub) {
          ctx.font = '800 10.5px "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = pop.sub === 'DODGE!' ? '#05d594' : '#e2e8f0';
          ctx.fillText(pop.sub, pop.x, pop.y + 13);
        }
        ctx.restore();
      }

      for (let i = this.milestones.length - 1; i >= 0; i--) {
        const m = this.milestones[i];
        m.y -= 20 * dt;
        m.alpha -= dt * 1.1;
        if (m.alpha <= 0) {
          this.milestones.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, m.alpha);
        ctx.font = '800 26px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = m.color;
        ctx.fillText(m.text, this.width * 0.5, m.y);
        ctx.restore();
      }
    }

    _renderTouchHints(ctx, w, h) {
      ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.textAlign = 'left';
      ctx.fillText(this.swapTouch ? 'TAP KIRI: BAWAH' : 'TAP KIRI: ATAS', 18, h - 18);
      ctx.textAlign = 'right';
      ctx.fillText(this.swapTouch ? 'TAP KANAN: ATAS' : 'TAP KANAN: BAWAH', w - 18, h - 18);
      ctx.textAlign = 'left';
    }

    _renderProgressBar(ctx, w, h, songTime) {
      const pct = Math.max(0, Math.min(1, songTime / Math.max(1, this.duration)));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(0, h - 4, w, 4);
      ctx.fillStyle = this.feverActive ? '#ffd166' : '#05d594';
      ctx.fillRect(0, h - 4, w * pct, 4);
    }

    _renderLeadIn(ctx, w, h, songTime) {
      if (songTime >= 0) return;
      ctx.save();
      ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#05d594';
      const secLeft = Math.ceil(-songTime);
      ctx.fillText(`MULAI DALAM ${secLeft}...`, w * 0.5, h * 0.19);
      ctx.restore();
    }
  }

  global.MuseDashEngine = MuseDashEngine;
})(window);
