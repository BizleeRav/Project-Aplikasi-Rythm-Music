/**
 * AuraBeat Rotaeno Engine (Authentic Dual-Thumb + Ergonomic Gyro Star-Ring)
 * - Tap & Flick notes spawn on Left/Right lower arcs -> hit comfortably with Left/Right thumbs (no 360 wrist twist needed for taps)
 * - Catch Droplets & Hold Slides glide down ergonomic +/-105 deg white Catch Lanes -> steer wrist/drag cleanly into bottom Catch Arc at 0ms
 * - Rotate Prompts (Red CW / Cyan CCW outer arrows) -> twist phone wrist or swipe in arrow direction
 */
(function (global) {
  'use strict';

  function normalizeAngle(a) {
    let x = a % (Math.PI * 2);
    if (x < 0) x += Math.PI * 2;
    return x;
  }

  function angleDiff(a, b) {
    const d = Math.abs(normalizeAngle(a) - normalizeAngle(b));
    return d > Math.PI ? (Math.PI * 2 - d) : d;
  }

  function lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  class RotaenoEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true }) || this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.chart = opts.chart;
      this.noteSpeed = opts.noteSpeed || 1.0;
      this.gyroSensitivity = Number(opts.gyroSensitivity) || 1.2;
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
        lastTickTime: -1
      }));

      this.bpm = this.chart.bpm || 120;
      this.duration = this.chart.duration || 120;
      this.approachSec = (this.chart.approachSec || 1.05) / Math.max(0.75, Math.min(1.5, this.noteSpeed));
      this.catchHalfArc = (((this.chart.catchArcDeg || 74) * Math.PI) / 180) * 0.5;
      this.perfectPlusSec = (this.chart.perfectPlusMs || 40) / 1000;
      this.perfectSec = (this.chart.perfectMs || 80) / 1000;
      this.goodSec = (this.chart.goodMs || 120) / 1000;
      this.missSec = Math.max(0.155, this.goodSec + 0.035);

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

      // Steering (0 = bottom center PI/2)
      this.stageAngle = Math.PI * 0.5;
      this.targetStageAngle = Math.PI * 0.5;
      this.steerVel = 0;
      this.gyroActive = false;
      this.gyroBaseline = null;
      this.gyroSamples = [];
      this.gyroOffsetAngle = 0;
      this.touchSteerOffset = Math.PI * 0.5;

      this.runnerMood = 'idle';
      this.moodTimer = 0;
      this.catchFlash = 0;
      this.sideFlash = [0, 0];
      this.screenShake = 0;
      this.activeTouches = new Map();
      this.keysDown = new Set();

      this.particles = [];
      this.popups = [];
      this.milestones = [];
      this.stars = this._initStars(56);

      this._bgGrad = null;
      this._bgFeverGrad = null;
      this._lastFrameMs = 0;
      this._lastHudEmitMs = 0;
      this.cx = 480;
      this.cy = 270;
      this.ringR = 200;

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

      this._onResize = this._resize.bind(this);
      this._onDeviceOrientation = this._handleOrientation.bind(this);
      this._onTouchStart = this._handleTouchStart.bind(this);
      this._onTouchMove = this._handleTouchMove.bind(this);
      this._onTouchEnd = this._handleTouchEnd.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
      this._loop = this._tick.bind(this);
    }

    _initStars(count) {
      const arr = [];
      for (let i = 0; i < count; i++) {
        arr.push({
          angle: Math.random() * Math.PI * 2,
          dist: 0.1 + Math.random() * 0.9,
          spd: 0.25 + Math.random() * 0.55,
          size: 1.2 + Math.random() * 2.2
        });
      }
      return arr;
    }

    start() {
      this._resize();
      this._lastFrameMs = 0;

      window.addEventListener('resize', this._onResize);
      window.addEventListener('deviceorientation', this._onDeviceOrientation);
      this.canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
      this.canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
      this.canvas.addEventListener('touchend', this._onTouchEnd, { passive: false });
      this.canvas.addEventListener('touchcancel', this._onTouchEnd, { passive: false });
      this.canvas.addEventListener('mousedown', this._onMouseDown);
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
      this._lastFrameMs = 0;
      this.activeTouches.clear();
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
      window.removeEventListener('deviceorientation', this._onDeviceOrientation);
      this.canvas.removeEventListener('touchstart', this._onTouchStart);
      this.canvas.removeEventListener('touchmove', this._onTouchMove);
      this.canvas.removeEventListener('touchend', this._onTouchEnd);
      this.canvas.removeEventListener('touchcancel', this._onTouchEnd);
      this.canvas.removeEventListener('mousedown', this._onMouseDown);
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      this.sound.stopSong();
    }

    _resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(1.75, window.devicePixelRatio || 1);
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);

      this.cx = this.width * 0.5;
      this.cy = this.height * 0.48;
      this.ringR = Math.min(this.width * 0.40, this.height * 0.40);

      const gNorm = this.ctx.createRadialGradient(this.cx, this.cy, 20, this.cx, this.cy, Math.max(this.width, this.height) * 0.72);
      gNorm.addColorStop(0, 'rgba(20, 32, 54, 0.65)');
      gNorm.addColorStop(1, 'rgba(6, 9, 14, 0.96)');
      this._bgGrad = gNorm;

      const gFev = this.ctx.createRadialGradient(this.cx, this.cy, 20, this.cx, this.cy, Math.max(this.width, this.height) * 0.72);
      gFev.addColorStop(0, 'rgba(5, 213, 148, 0.24)');
      gFev.addColorStop(0.6, 'rgba(56, 189, 248, 0.16)');
      gFev.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
      this._bgFeverGrad = gFev;
    }

    recalibrateGyro() {
      this.gyroBaseline = null;
      this.gyroSamples = [];
      this.gyroOffsetAngle = 0;
      this.touchSteerOffset = Math.PI * 0.5;
      this.targetStageAngle = Math.PI * 0.5;
      this.popups.push({ text: 'GYRO RESET!', sub: '', color: '#38bdf8', x: this.cx, y: this.cy - 40, alpha: 1.1 });
    }

    _handleOrientation(e) {
      if (!this.running || this.paused) return;
      const scrAngle = (global.screen && global.screen.orientation && typeof global.screen.orientation.angle === 'number')
        ? global.screen.orientation.angle
        : (typeof global.orientation === 'number' ? global.orientation : 90);

      let rollDeg = null;
      if (scrAngle === 90 && typeof e.beta === 'number') rollDeg = e.beta;
      else if ((scrAngle === -90 || scrAngle === 270) && typeof e.beta === 'number') rollDeg = -e.beta;
      else if (typeof e.gamma === 'number') rollDeg = e.gamma;
      if (rollDeg === null || !Number.isFinite(rollDeg)) return;

      if (this.gyroBaseline === null) {
        this.gyroSamples.push(rollDeg);
        if (this.gyroSamples.length >= 3) {
          this.gyroBaseline = this.gyroSamples.reduce((a, b) => a + b, 0) / this.gyroSamples.length;
        }
        return;
      }

      this.gyroActive = true;
      // Ergonomic mapping: +/-42 deg comfortable wrist roll covers +/-108 deg Catch Arc
      const clampedDeg = clamp(rollDeg - this.gyroBaseline, -50, 50);
      this.gyroOffsetAngle = ((clampedDeg * 2.4 * this.gyroSensitivity) * Math.PI) / 180;
      this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, Math.PI * 0.5 - 1.95, Math.PI * 0.5 + 1.95);
    }

    _findThumbCandidate(side, includeFlick) {
      const songTime = this.sound.getSongTime();
      let best = null;
      let bestAbs = this.missSec;
      for (const n of this.notes) {
        if (n.judged || n.type === 'catch' || n.type === 'hold' || n.type === 'rotate') continue;
        if (!includeFlick && n.type === 'flick') continue;
        if (n.side !== side) continue;
        const delta = n.time - songTime;
        if (delta < -this.missSec) continue;
        if (delta > this.missSec) break;
        const absD = Math.abs(delta);
        if (absD < bestAbs) {
          bestAbs = absD;
          best = n;
        }
      }
      return best;
    }

    _handleTouchStart(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      const rect = this.canvas.getBoundingClientRect();
      for (const t of e.changedTouches) {
        const lx = t.clientX - rect.left;
        const ly = t.clientY - rect.top;
        if (lx > this.width - 130 && ly > 52 && ly < 92) {
          this.recalibrateGyro();
          continue;
        }
        const side = lx < this.width * 0.5 ? 'left' : 'right';
        this.sideFlash[side === 'left' ? 0 : 1] = 1;

        // Arm Flick note if closest in-window note is flick; otherwise hit Tap immediately!
        const candidate = this._findThumbCandidate(side, true);
        const st = {
          side,
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          lastY: t.clientY,
          movedDist: 0,
          armedFlick: (candidate && candidate.type === 'flick') ? candidate : null
        };
        this.activeTouches.set(t.identifier, st);

        if (candidate && candidate.type === 'tap') {
          this._scoreThumbNote(candidate, false);
        }
      }
    }

    _handleTouchMove(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (!st) continue;
        const dx = t.clientX - st.lastX;
        const dy = t.clientY - st.lastY;
        st.lastX = t.clientX;
        st.lastY = t.clientY;
        st.movedDist += Math.hypot(dx, dy);

        // Steer Catch / Hold cleanly when dragging horizontally > 6px
        if (Math.abs(t.clientX - st.startX) > 6) {
          this.touchSteerOffset = clamp(
            this.touchSteerOffset + (dx / Math.max(180, this.width * 0.36)) * Math.PI * 1.4,
            Math.PI * 0.5 - 1.9,
            Math.PI * 0.5 + 1.9
          );
          this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, Math.PI * 0.5 - 1.95, Math.PI * 0.5 + 1.95);
        }

        // Omnidirectional Flick trigger
        if (st.armedFlick && !st.armedFlick.judged && Math.hypot(t.clientX - st.startX, t.clientY - st.startY) >= 14) {
          this._scoreThumbNote(st.armedFlick, true);
          st.armedFlick = null;
        }

        // Allow horizontal swipe fallback to clear Rotate prompt for no-gyro devices
        if (Math.abs(dx) > 10) {
          this._tryRotateByGesture(dx > 0 ? 1 : -1);
        }
      }
    }

    _handleTouchEnd(e) {
      e.preventDefault();
      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (st) {
          // Forgive incomplete swipe on armed flick -> register GOOD instead of sudden miss
          if (st.armedFlick && !st.armedFlick.judged) {
            this._scoreThumbNote(st.armedFlick, false);
          }
          this.activeTouches.delete(t.identifier);
        }
      }
    }

    _handleMouseDown(e) {
      if (!this.running || this.paused || this.finished) return;
      const rect = this.canvas.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      if (lx > this.width - 130 && ly > 52 && ly < 92) {
        this.recalibrateGyro();
        return;
      }
      const side = lx < this.width * 0.5 ? 'left' : 'right';
      this.sideFlash[side === 'left' ? 0 : 1] = 1;
      const cand = this._findThumbCandidate(side, true);
      if (cand) this._scoreThumbNote(cand, cand.type === 'flick');
    }

    _handleKeyDown(e) {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onPause();
        return;
      }
      if (!this.running || this.paused || this.finished) return;
      this.keysDown.add(e.code);
      if (e.code === 'KeyF' || e.code === 'KeyD') {
        this.sideFlash[0] = 1;
        const cand = this._findThumbCandidate('left', true);
        if (cand) this._scoreThumbNote(cand, cand.type === 'flick');
      } else if (e.code === 'KeyJ' || e.code === 'KeyK') {
        this.sideFlash[1] = 1;
        const cand = this._findThumbCandidate('right', true);
        if (cand) this._scoreThumbNote(cand, cand.type === 'flick');
      }
    }

    _handleKeyUp(e) {
      this.keysDown.delete(e.code);
    }

    _tryRotateByGesture(dir) {
      const songTime = this.sound.getSongTime();
      for (const n of this.notes) {
        if (n.judged || n.type !== 'rotate') continue;
        if (Math.abs(n.time - songTime) <= this.goodSec && n.dir === dir) {
          n.judged = true;
          n.hit = true;
          this.sound.playSfx('spinTick', 0.9);
          this._registerHit('PERFECT+', 360, this.cx, this.cy + this.ringR, '#ffd166', 'ROTATE!');
          return true;
        }
      }
      return false;
    }

    _scoreThumbNote(note, didFlick) {
      const songTime = this.sound.getSongTime();
      const delta = note.time - songTime;
      const absD = Math.abs(delta);
      const timingTag = delta > 0 ? 'EARLY' : 'LATE';

      note.judged = true;
      note.hit = true;
      const pt = this._thumbScreenPos(note.angle, 1);

      if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.vibrate === 'function') {
        global.AuraBeatAndroid.vibrate(11);
      }

      if (note.type === 'flick') {
        this.sound.playSfx('spinTick', 0.88);
        if (didFlick && absD <= this.perfectPlusSec) this._registerHit('PERFECT+', 350, pt.x, pt.y, '#ffd166', '');
        else if (didFlick || absD <= this.perfectSec) this._registerHit('PERFECT', 320, pt.x, pt.y, '#05d594', '');
        else this._registerHit('GOOD', 180, pt.x, pt.y, '#38bdf8', timingTag);
        return;
      }

      this.sound.playSfx(absD <= this.perfectSec ? 'dashAir' : 'hitGood', 0.8);
      if (absD <= this.perfectPlusSec) this._registerHit('PERFECT+', 320, pt.x, pt.y, '#ffd166', '');
      else if (absD <= this.perfectSec) this._registerHit('PERFECT', 300, pt.x, pt.y, '#05d594', '');
      else if (absD <= this.goodSec) this._registerHit('GOOD', 160, pt.x, pt.y, '#38bdf8', timingTag);
      else this._registerMiss(pt.x, pt.y);
    }

    _registerHit(label, basePts, x, y, color, subTag = '') {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT' || label === 'PERFECT+') this.perfect++;
      else this.good++;

      this.runnerMood = 'happy';
      this.moodTimer = 0.28;
      this.catchFlash = 1;

      const feverMult = this.feverActive ? 2 : 1;
      const comboMult = 1 + Math.min(0.8, Math.floor(this.combo / 15) * 0.1);
      this.score += Math.round(basePts * comboMult * feverMult);

      if (!this.feverActive) {
        this.fever = Math.min(100, this.fever + (label.startsWith('PERFECT') ? 4.2 : 2.3));
        if (this.fever >= 100) {
          this.feverActive = true;
          this.feverTimeLeft = 7.5;
          this.hp = Math.min(this.maxHp, this.hp + 15);
          this.sound.playSfx('fever');
          this.popups.push({ text: 'STAR WARP x2!', sub: '', color: '#ffd166', x: this.cx, y: this.cy - 20, alpha: 1.3 });
        }
      }

      this._spawnParticles(x, y, color, label.startsWith('PERFECT') ? 10 : 6);
      this.popups.push({ text: label, sub: subTag, color, x, y: y - 26, alpha: 1 });
      if (this.combo > 0 && this.combo !== this.lastMilestone &&
          (this.combo === 25 || this.combo === 50 || this.combo % 50 === 0)) {
        this.lastMilestone = this.combo;
        this.sound.playSfx('spinTick', 0.85);
        this.milestones.push({
          text: `${this.combo} COMBO!`,
          color: this.combo >= 50 ? '#ffd166' : '#05d594',
          y: this.cy - 48,
          alpha: 1.4
        });
      }
      this._emitHud();
    }

    _registerMiss(x, y) {
      this.combo = 0;
      this.lastMilestone = 0;
      this.miss++;
      this.hp = Math.max(0, this.hp - 18);
      this.runnerMood = 'miss';
      this.moodTimer = 0.36;
      this.screenShake = 5;
      this.popups.push({ text: 'MISS', sub: '', color: '#f43f5e', x, y: y - 24, alpha: 1 });
      this._emitHud();

      if (this.hp <= 0 && !this.noFail && !this.finished) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'rotaeno',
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
        const spd = 120 + Math.random() * 220;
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

    _catchScreenPos(worldAngle, progress) {
      const scrAng = Math.PI * 0.5 + (worldAngle - this.stageAngle);
      const r = this.ringR * Math.pow(Math.max(0, progress), 2.05);
      return {
        x: this.cx + Math.cos(scrAng) * r,
        y: this.cy + Math.sin(scrAng) * r,
        r,
        scrAng
      };
    }

    _thumbScreenPos(fixedAngle, progress) {
      const r = this.ringR * Math.pow(Math.max(0, progress), 2.05);
      return {
        x: this.cx + Math.cos(fixedAngle) * r,
        y: this.cy + Math.sin(fixedAngle) * r,
        r,
        scrAng: fixedAngle
      };
    }

    _tick(nowMs) {
      if (!this.running || this.paused) return;

      const dt = this._lastFrameMs ? Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000)) : (1 / 60);
      this._lastFrameMs = nowMs;

      const songTime = this.sound.getSongTime();

      if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) {
        this.touchSteerOffset = clamp(this.touchSteerOffset - dt * 3.4, Math.PI * 0.5 - 1.9, Math.PI * 0.5 + 1.9);
        this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, Math.PI * 0.5 - 1.95, Math.PI * 0.5 + 1.95);
      }
      if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) {
        this.touchSteerOffset = clamp(this.touchSteerOffset + dt * 3.4, Math.PI * 0.5 - 1.9, Math.PI * 0.5 + 1.9);
        this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, Math.PI * 0.5 - 1.95, Math.PI * 0.5 + 1.95);
      }

      const prevStage = this.stageAngle;
      const damp = 1 - Math.exp(-22 * dt);
      this.stageAngle += (this.targetStageAngle - this.stageAngle) * damp;
      this.steerVel = (this.stageAngle - prevStage) / dt;

      if (this.moodTimer > 0) {
        this.moodTimer -= dt;
        if (this.moodTimer <= 0) this.runnerMood = 'idle';
      }

      if (this.feverActive) {
        this.feverTimeLeft -= dt;
        this.fever = Math.max(0, (this.feverTimeLeft / 7.5) * 100);
        if (this.feverTimeLeft <= 0) {
          this.feverActive = false;
          this.fever = 0;
        }
        if (nowMs - this._lastHudEmitMs > 120) this._emitHud();
      }

      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'catch') {
          // Authentic 0ms catch right at judgment ring when aligned inside Catch Arc
          if (songTime >= n.time - 0.004 && songTime <= n.time + this.goodSec) {
            if (angleDiff(n.angle, this.stageAngle) <= this.catchHalfArc) {
              n.judged = true;
              n.hit = true;
              this.sound.playSfx('sliderTick', 0.8);
              this._registerHit('PERFECT+', 300, this.cx, this.cy + this.ringR, '#ffd166', 'CATCH');
              continue;
            }
          }
          if (songTime > n.time + this.goodSec) {
            n.judged = true;
            this._registerMiss(this.cx, this.cy + this.ringR);
          }
          continue;
        }

        if (n.type === 'rotate') {
          if (songTime >= n.time - 0.05 && songTime <= n.time + this.goodSec) {
            if (this.steerVel * n.dir > 1.35) {
              n.judged = true;
              n.hit = true;
              this.sound.playSfx('spinTick', 0.92);
              this._registerHit('PERFECT+', 360, this.cx, this.cy + this.ringR, '#ffd166', 'ROTATE!');
              continue;
            }
          }
          if (songTime > n.time + this.missSec) {
            n.judged = true;
            this._registerMiss(this.cx, this.cy + this.ringR);
          }
          continue;
        }

        if (n.type === 'hold') {
          if (songTime >= n.time && songTime <= n.endTime) {
            const prog = Math.max(0, Math.min(1, (songTime - n.time) / Math.max(0.05, n.endTime - n.time)));
            const curAng = lerpAngle(n.angle, n.endAngle, prog);
            if (angleDiff(curAng, this.stageAngle) <= this.catchHalfArc * 1.15) {
              n.hit = true;
              n.releaseGrace = 0;
              if (songTime - n.lastTickTime >= 0.12) {
                n.lastTickTime = songTime;
                this.combo++;
                if (this.combo > this.maxCombo) this.maxCombo = this.combo;
                this.score += this.feverActive ? 170 : 85;
                this.sound.playSfx('sliderTick', 0.65);
                this._spawnParticles(this.cx, this.cy + this.ringR, '#38bdf8', 3);
                this._emitHud();
              }
            } else if (n.hit) {
              n.releaseGrace += dt;
            }
          } else if (songTime > n.endTime) {
            n.judged = true;
            if (n.hit) {
              this.sound.playSfx('hitPerfect', 0.75);
              this._registerHit('PERFECT', 240, this.cx, this.cy + this.ringR, '#05d594', '');
            } else {
              this._registerMiss(this.cx, this.cy + this.ringR);
            }
          }
          continue;
        }

        if (songTime > n.time + this.missSec) {
          n.judged = true;
          const pt = this._thumbScreenPos(n.angle, 1);
          this._registerMiss(pt.x, pt.y);
        }
      }

      if (!this.finished && songTime > this.duration + 1.0) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'rotaeno',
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

      this.catchFlash = Math.max(0, this.catchFlash - dt * 5.2);
      this.sideFlash[0] = Math.max(0, this.sideFlash[0] - dt * 5.2);
      this.sideFlash[1] = Math.max(0, this.sideFlash[1] - dt * 5.2);
      this.screenShake = Math.max(0, this.screenShake - dt * 26);

      const ctx = this.ctx;
      const spec = this.sound.getEnergySpectrum();
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      if (this.screenShake > 0.2) {
        ctx.translate((Math.random() - 0.5) * this.screenShake, (Math.random() - 0.5) * this.screenShake);
      }

      this._renderBackdrop(ctx, this.width, this.height, songTime, dt, spec);
      this._renderStarRing(ctx, songTime, spec);
      this._renderNotes(ctx, songTime);
      this._renderMascotCatcher(ctx, songTime, spec);
      this._renderEffects(ctx, dt);
      this._renderHudHints(ctx, this.width, this.height, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime, dt, spec) {
      ctx.fillStyle = '#06090e';
      ctx.fillRect(0, 0, w, h);

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = 0.14;
        const scale = Math.max(w / this.coverImg.width, h / this.coverImg.height);
        const dw = this.coverImg.width * scale;
        const dh = this.coverImg.height * scale;
        ctx.drawImage(this.coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();
      }

      ctx.fillStyle = this.feverActive ? this._bgFeverGrad : this._bgGrad;
      ctx.fillRect(0, 0, w, h);

      const maxDist = Math.max(w, h) * 0.65;
      const warpMult = (this.feverActive ? 2.4 : 1.0) + spec.bass * 0.9;
      for (const s of this.stars) {
        s.dist += s.spd * dt * warpMult;
        if (s.dist > 1) s.dist = 0.06;
        const ang = s.angle - this.stageAngle + Math.PI * 0.5;
        const r = Math.pow(s.dist, 1.7) * maxDist;
        const sx = this.cx + Math.cos(ang) * r;
        const sy = this.cy + Math.sin(ang) * r;
        ctx.fillStyle = `rgba(224, 242, 254, ${Math.min(0.85, s.dist * 0.75)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.size * (0.5 + s.dist), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _renderStarRing(ctx, songTime, spec) {
      const beatPulse = Math.max(0, Math.pow(1 - (((songTime * this.bpm) / 60) % 1), 2.5));
      const outerR = this.ringR + beatPulse * 4;

      // Rotating horizon spokes
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.13)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 - this.stageAngle + Math.PI * 0.5;
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(a) * 18, this.cy + Math.sin(a) * 18);
        ctx.lineTo(this.cx + Math.cos(a) * outerR, this.cy + Math.sin(a) * outerR);
        ctx.stroke();
      }

      // White Catch Lane rails inside bottom ergonomic zone
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 2;
      for (const bound of [-this.catchHalfArc, this.catchHalfArc]) {
        const a = Math.PI * 0.5 + bound;
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(a) * 24, this.cy + Math.sin(a) * 24);
        ctx.lineTo(this.cx + Math.cos(a) * outerR, this.cy + Math.sin(a) * outerR);
        ctx.stroke();
      }

      // Left / Right Thumb tap zones on judgment ring
      const zones = [
        { s: Math.PI * 0.66, e: Math.PI * 0.92, fl: this.sideFlash[0] },
        { s: Math.PI * 0.08, e: Math.PI * 0.34, fl: this.sideFlash[1] }
      ];
      for (const z of zones) {
        ctx.strokeStyle = z.fl > 0 ? '#38bdf8' : 'rgba(56, 189, 248, 0.28)';
        ctx.lineWidth = 8 + z.fl * 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, outerR, z.s, z.e);
        ctx.stroke();
      }

      // Outer Judgment Ring
      ctx.strokeStyle = this.feverActive ? 'rgba(255, 209, 102, 0.55)' : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, 0, Math.PI * 2);
      ctx.stroke();

      // Inner portal core
      ctx.fillStyle = this.feverActive ? 'rgba(255, 209, 102, 0.22)' : 'rgba(56, 189, 248, 0.16)';
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 22 + spec.bass * 12, 0, Math.PI * 2);
      ctx.fill();

      // Bottom glowing Catch Arc centered at PI/2
      const arcStart = Math.PI * 0.5 - this.catchHalfArc;
      const arcEnd = Math.PI * 0.5 + this.catchHalfArc;

      ctx.strokeStyle = this.feverActive ? 'rgba(255, 209, 102, 0.42)' : 'rgba(5, 213, 148, 0.36)';
      ctx.lineWidth = 18 + this.catchFlash * 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, arcStart, arcEnd);
      ctx.stroke();

      ctx.strokeStyle = this.feverActive ? '#ffd166' : '#05d594';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, arcStart, arcEnd);
      ctx.stroke();
    }

    _renderNotes(ctx, songTime) {
      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'hold') {
          const headProg = 1 - (n.time - songTime) / this.approachSec;
          const tailProg = 1 - (n.endTime - songTime) / this.approachSec;
          if (headProg < 0 || tailProg > 1.1) continue;

          const steps = 10;
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 10;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (let s = 0; s <= steps; s++) {
            const f = s / steps;
            const p = Math.max(0.02, Math.min(1.04, headProg + (tailProg - headProg) * f));
            const a = lerpAngle(n.angle, n.endAngle, f);
            const pt = this._catchScreenPos(a, p);
            if (s === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          }
          ctx.stroke();

          if (headProg >= 0 && headProg <= 1.05) {
            const hp = this._catchScreenPos(n.angle, headProg);
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(hp.x, hp.y, 11 * (0.4 + headProg * 0.7), 0, Math.PI * 2);
            ctx.fill();
          }
          continue;
        }

        const prog = 1 - (n.time - songTime) / this.approachSec;
        if (prog < 0 || prog > 1.15) continue;

        if (n.type === 'rotate') {
          const arrowCol = n.dir > 0 ? '#f43f5e' : '#38bdf8';
          const arcR = this.ringR + 26 + (1 - Math.min(1, prog)) * 28;
          const baseAng = n.dir > 0 ? Math.PI * 0.12 : Math.PI * 0.88;
          const sweep = n.dir * 0.65;
          ctx.save();
          ctx.globalAlpha = Math.min(1, prog * 2);
          ctx.strokeStyle = arrowCol;
          ctx.lineWidth = 8;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, arcR, Math.min(baseAng, baseAng + sweep), Math.max(baseAng, baseAng + sweep));
          ctx.stroke();

          ctx.font = '800 12px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = arrowCol;
          ctx.fillText(n.dir > 0 ? 'PUTAR KANAN >>' : '<< PUTAR KIRI', this.cx, this.cy - this.ringR + 30);
          ctx.restore();
          continue;
        }

        const pt = (n.type === 'tap' || n.type === 'flick')
          ? this._thumbScreenPos(n.angle, prog)
          : this._catchScreenPos(n.angle, prog);
        const scale = 0.4 + Math.min(1, prog) * 0.78;
        const size = 18 * scale;

        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.scrAng);

        if (n.type === 'catch') {
          ctx.fillStyle = '#ffd166';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(0, 0, size * 0.68, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (n.type === 'flick') {
          ctx.fillStyle = '#f43f5e';
          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(size * 0.9, 0);
          ctx.lineTo(-size * 0.6, -size * 0.75);
          ctx.lineTo(-size * 0.25, 0);
          ctx.lineTo(-size * 0.6, size * 0.75);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = '#38bdf8';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.roundRect(-size * 0.45, -size * 1.1, size * 0.9, size * 2.2, size * 0.4);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _renderMascotCatcher(ctx, songTime, spec) {
      if (!global.AuraMascot) return;
      const mx = this.cx;
      const my = this.cy + this.ringR - 4;
      const clampedTilt = Math.max(-0.45, Math.min(0.45, this.steerVel * 0.08));
      global.AuraMascot.draw(ctx, {
        x: mx,
        y: my,
        scale: 0.92,
        songTime,
        variant: 'rotaeno',
        mood: this.runnerMood,
        tilt: clampedTilt,
        feverActive: this.feverActive,
        bassEnergy: spec.bass,
        bpm: this.bpm
      });
    }

    _renderEffects(ctx, dt) {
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
        pop.y -= 34 * dt;
        pop.alpha -= dt * 2.2;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, pop.alpha);
        ctx.font = '800 17px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        if (pop.sub) {
          ctx.font = '800 10.5px "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#e2e8f0';
          ctx.fillText(pop.sub, pop.x, pop.y + 13);
        }
        ctx.restore();
      }

      for (let i = this.milestones.length - 1; i >= 0; i--) {
        const m = this.milestones[i];
        m.y -= 18 * dt;
        m.alpha -= dt * 1.1;
        if (m.alpha <= 0) {
          this.milestones.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, m.alpha);
        ctx.font = '800 24px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = m.color;
        ctx.fillText(m.text, this.cx, m.y);
        ctx.restore();
      }
    }

    _renderHudHints(ctx, w, h, songTime) {
      const pct = Math.max(0, Math.min(1, songTime / Math.max(1, this.duration)));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(0, h - 4, w, 4);
      ctx.fillStyle = this.feverActive ? '#ffd166' : '#05d594';
      ctx.fillRect(0, h - 4, w * pct, 4);

      ctx.fillStyle = 'rgba(13, 19, 31, 0.78)';
      ctx.strokeStyle = this.gyroActive ? '#05d594' : 'rgba(255,255,255,0.2)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(w - 128, 56, 112, 28, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.gyroActive ? '#05d594' : '#cbd5e1';
      ctx.fillText(this.gyroActive ? 'GYRO ON • RESET' : 'TOUCH / GYRO', w - 72, 74);

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.textAlign = 'left';
      ctx.fillText('TAP KIRI/KANAN • MIRINGKAN HP UTK CATCH & PANAH PUTAR', 16, h - 16);

      if (songTime < 0) {
        ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#05d594';
        ctx.fillText(`MULAI DALAM ${Math.ceil(-songTime)}...`, this.cx, this.cy - 54);
      }
      ctx.textAlign = 'left';
    }
  }

  global.RotaenoEngine = RotaenoEngine;
})(window);
