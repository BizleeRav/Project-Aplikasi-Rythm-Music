/**
 * AuraBeat Rotaeno Engine v2 (Sensor Fusion + Unified 3D Rotating Star-Ring)
 * - devicemotion complementary fusion (gravity atan2 screen-plane roll + rotationRate.gamma) -> zero gimbal lock
 * - Seamless horizontal touch-drag fallback for flat/no-sensor play
 * - Curved concentric arc Tap notes + Dual-Thumb Chords + Connected White Catch Rails + 16-seg Hold Ribbons + Outer Rotate Chevrons
 */
(function (global) {
  'use strict';

  function normalizeAngle(a) {
    let x = a % (Math.PI * 2);
    if (x < 0) x += Math.PI * 2;
    return x;
  }

  function wrapPi(a) {
    let x = a;
    while (x > Math.PI) x -= Math.PI * 2;
    while (x < -Math.PI) x += Math.PI * 2;
    return x;
  }

  function angleDiff(a, b) {
    return Math.abs(wrapPi(a - b));
  }

  function lerpAngle(a, b, t) {
    return a + wrapPi(b - a) * t;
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

      // Complementary Gyro + Gravity Sensor Fusion state
      this.stageAngle = Math.PI * 0.5;
      this.targetStageAngle = Math.PI * 0.5;
      this.steerVel = 0;
      this.gyroActive = false;
      this.fusedRoll = null;
      this.baselineRoll = null;
      this.calibSinSum = 0;
      this.calibCosSum = 0;
      this.calibCount = 0;
      this.lastMotionMs = 0;
      this.gyroOffsetAngle = 0;
      this.touchSteerOffset = Math.PI * 0.5;

      this.runnerMood = 'idle';
      this.moodTimer = 0;
      this.catchFlash = 0;
      this.sideFlash = [0, 0];
      this.ringZoomPulse = 0;
      this.screenShake = 0;
      this.activeTouches = new Map();
      this.keysDown = new Set();

      this.particles = [];
      this.ringFlares = [];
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
      this._onDeviceMotion = this._handleMotion.bind(this);
      this._onDeviceOrientation = this._handleOrientationFallback.bind(this);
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
      window.addEventListener('devicemotion', this._onDeviceMotion);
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
      this.lastMotionMs = 0;
      this.activeTouches.clear();
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this._lastFrameMs = 0;
      this.lastMotionMs = 0;
      this.sound.resumeSong();
      this.rafId = requestAnimationFrame(this._loop);
    }

    destroy() {
      this.running = false;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('devicemotion', this._onDeviceMotion);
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
      this.cy = this.height * 0.52;
      this.ringR = Math.min(this.width * 0.42, this.height * 0.43);

      const gNorm = this.ctx.createRadialGradient(this.cx, this.cy, 20, this.cx, this.cy, Math.max(this.width, this.height) * 0.72);
      gNorm.addColorStop(0, 'rgba(20, 34, 58, 0.70)');
      gNorm.addColorStop(1, 'rgba(6, 9, 14, 0.96)');
      this._bgGrad = gNorm;

      const gFev = this.ctx.createRadialGradient(this.cx, this.cy, 20, this.cx, this.cy, Math.max(this.width, this.height) * 0.72);
      gFev.addColorStop(0, 'rgba(5, 213, 148, 0.25)');
      gFev.addColorStop(0.55, 'rgba(56, 189, 248, 0.16)');
      gFev.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
      this._bgFeverGrad = gFev;
    }

    recalibrateGyro() {
      this.fusedRoll = null;
      this.baselineRoll = null;
      this.calibSinSum = 0;
      this.calibCosSum = 0;
      this.calibCount = 0;
      this.gyroOffsetAngle = 0;
      this.touchSteerOffset = Math.PI * 0.5;
      this.targetStageAngle = Math.PI * 0.5;
      this.popups.push({ text: 'GYRO RESET!', sub: '', color: '#38bdf8', x: this.cx, y: this.cy - 48, alpha: 1.1 });
    }

    _getScreenAngle() {
      if (global.screen && global.screen.orientation && typeof global.screen.orientation.angle === 'number') {
        return global.screen.orientation.angle;
      }
      return typeof global.orientation === 'number' ? global.orientation : 90;
    }

    _handleMotion(e) {
      try {
        if (!this.running || this.paused) return;
        const acc = e.accelerationIncludingGravity;
        const rr = e.rotationRate;
        if (!acc && !rr) return;

        const nowMs = performance.now();
        const dtS = this.lastMotionMs ? clamp((nowMs - this.lastMotionMs) / 1000, 0.002, 0.05) : 0.016;
        this.lastMotionMs = nowMs;

        const scrAngle = this._getScreenAngle();
        let hasGrav = false;
        let gravRoll = 0;

        if (acc && Number.isFinite(acc.x) && Number.isFinite(acc.y)) {
          // Project portrait hardware X/Y into screen-right (sx) & screen-down (sy)
          let sx = acc.x;
          let sy = -acc.y;
          if (scrAngle === 90) {
            sx = acc.y;
            sy = acc.x;
          } else if (scrAngle === 270 || scrAngle === -90) {
            sx = -acc.y;
            sy = -acc.x;
          } else if (scrAngle === 180) {
            sx = -acc.x;
            sy = acc.y;
          }
          const magXY = Math.hypot(sx, sy);
          if (magXY > 2.4) {
            hasGrav = true;
            gravRoll = Math.atan2(sx, sy);
          }
        }

        const hasRate = rr && Number.isFinite(rr.gamma);
        if (!hasGrav && !hasRate) return;

        if (this.fusedRoll === null) {
          this.fusedRoll = hasGrav ? gravRoll : 0;
        } else {
          if (hasRate) {
            const gyroRateRad = -rr.gamma * (Math.PI / 180);
            this.fusedRoll = wrapPi(this.fusedRoll + gyroRateRad * dtS);
          }
          if (hasGrav) {
            const gain = hasRate ? 0.12 : 0.25;
            this.fusedRoll = wrapPi(this.fusedRoll + wrapPi(gravRoll - this.fusedRoll) * gain);
          }
        }

        if (this.baselineRoll === null) {
          this.calibSinSum += Math.sin(this.fusedRoll);
          this.calibCosSum += Math.cos(this.fusedRoll);
          this.calibCount++;
          if (this.calibCount >= 4) {
            this.baselineRoll = Math.atan2(this.calibSinSum, this.calibCosSum);
          }
          return;
        }

        this.gyroActive = true;
        const deltaRoll = clamp(wrapPi(this.fusedRoll - this.baselineRoll), -0.92, 0.92);
        this.gyroOffsetAngle = deltaRoll * 2.1 * this.gyroSensitivity;
        this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, Math.PI * 0.5 - 1.95, Math.PI * 0.5 + 1.95);
      } catch (err) {}
    }

    _handleOrientationFallback(e) {
      try {
        if (this.gyroActive || !this.running || this.paused) return;
        const scrAngle = this._getScreenAngle();
        let rollDeg = null;
        if (scrAngle === 90 && typeof e.beta === 'number') rollDeg = e.beta;
        else if ((scrAngle === -90 || scrAngle === 270) && typeof e.beta === 'number') rollDeg = -e.beta;
        else if (typeof e.gamma === 'number') rollDeg = e.gamma;
        if (rollDeg === null || !Number.isFinite(rollDeg)) return;

        const rad = (rollDeg * Math.PI) / 180;
        if (this.baselineRoll === null) {
          this.calibSinSum += Math.sin(rad);
          this.calibCosSum += Math.cos(rad);
          this.calibCount++;
          if (this.calibCount >= 4) {
            this.baselineRoll = Math.atan2(this.calibSinSum, this.calibCosSum);
          }
          return;
        }
        this.gyroActive = true;
        const deltaRoll = clamp(wrapPi(rad - this.baselineRoll), -0.92, 0.92);
        this.gyroOffsetAngle = deltaRoll * 2.1 * this.gyroSensitivity;
        this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, Math.PI * 0.5 - 1.95, Math.PI * 0.5 + 1.95);
      } catch (err) {}
    }

    _findThumbCandidate(side) {
      const songTime = this.sound.getSongTime();
      let best = null;
      let bestAbs = this.missSec;
      for (const n of this.notes) {
        if (n.judged || n.type === 'catch' || n.type === 'hold' || n.type === 'rotate') continue;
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
        if (lx > this.width - 134 && ly > 44 && ly < 84) {
          this.recalibrateGyro();
          continue;
        }
        const side = lx < this.width * 0.5 ? 'left' : 'right';
        this.sideFlash[side === 'left' ? 0 : 1] = 1;

        const candidate = this._findThumbCandidate(side);
        const st = {
          side,
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          lastY: t.clientY,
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

        if (Math.abs(t.clientX - st.startX) > 6) {
          this.touchSteerOffset = clamp(
            this.touchSteerOffset + (dx / Math.max(180, this.width * 0.36)) * Math.PI * 1.4,
            Math.PI * 0.5 - 1.9,
            Math.PI * 0.5 + 1.9
          );
          this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, Math.PI * 0.5 - 1.95, Math.PI * 0.5 + 1.95);
        }

        if (st.armedFlick && !st.armedFlick.judged && Math.hypot(t.clientX - st.startX, t.clientY - st.startY) >= 10) {
          this._scoreThumbNote(st.armedFlick, true);
          st.armedFlick = null;
        }

        if (Math.abs(dx) > 9) {
          this._tryRotateByGesture(dx > 0 ? 1 : -1);
        }
      }
    }

    _handleTouchEnd(e) {
      e.preventDefault();
      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (st) {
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
      if (lx > this.width - 134 && ly > 44 && ly < 84) {
        this.recalibrateGyro();
        return;
      }
      const side = lx < this.width * 0.5 ? 'left' : 'right';
      this.sideFlash[side === 'left' ? 0 : 1] = 1;
      const cand = this._findThumbCandidate(side);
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
        const cand = this._findThumbCandidate('left');
        if (cand) this._scoreThumbNote(cand, cand.type === 'flick');
      } else if (e.code === 'KeyJ' || e.code === 'KeyK') {
        this.sideFlash[1] = 1;
        const cand = this._findThumbCandidate('right');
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
          this.ringZoomPulse = 0.032;
          this.sound.playSfx('spinTick', 0.92);
          this._registerHit('PERFECT+', 360, this.cx, this.cy + this.ringR, '#ffd166', 'ROTATE!', Math.PI * 0.5);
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
        if (didFlick && absD <= this.perfectPlusSec) this._registerHit('PERFECT+', 350, pt.x, pt.y, '#ffd166', '', note.angle);
        else if (didFlick || absD <= this.perfectSec) this._registerHit('PERFECT', 320, pt.x, pt.y, '#05d594', '', note.angle);
        else this._registerHit('GOOD', 180, pt.x, pt.y, '#38bdf8', timingTag, note.angle);
        return;
      }

      this.sound.playSfx(absD <= this.perfectSec ? 'dashAir' : 'hitGood', 0.8);
      if (absD <= this.perfectPlusSec) this._registerHit('PERFECT+', 320, pt.x, pt.y, '#ffd166', '', note.angle);
      else if (absD <= this.perfectSec) this._registerHit('PERFECT', 300, pt.x, pt.y, '#05d594', '', note.angle);
      else if (absD <= this.goodSec) this._registerHit('GOOD', 160, pt.x, pt.y, '#38bdf8', timingTag, note.angle);
      else this._registerMiss(pt.x, pt.y);
    }

    _registerHit(label, basePts, x, y, color, subTag = '', flareAngle = Math.PI * 0.5) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT' || label === 'PERFECT+') this.perfect++;
      else this.good++;

      this.runnerMood = 'happy';
      this.moodTimer = 0.28;
      this.catchFlash = 1;

      if (this.ringFlares.length < 12) {
        this.ringFlares.push({ angle: flareAngle, color, alpha: 1 });
      }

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
          this.popups.push({ text: 'STAR WARP x2!', sub: '', color: '#ffd166', x: this.cx, y: this.cy - 24, alpha: 1.3 });
        }
      }

      this._spawnParticles(x, y, color, label.startsWith('PERFECT') ? 10 : 6);
      this.popups.push({ text: label, sub: subTag, color, x, y: y - 28, alpha: 1 });
      if (this.combo > 0 && this.combo !== this.lastMilestone &&
          (this.combo === 25 || this.combo === 50 || this.combo % 50 === 0)) {
        this.lastMilestone = this.combo;
        this.sound.playSfx('spinTick', 0.85);
        this.milestones.push({
          text: `${this.combo} COMBO!`,
          color: this.combo >= 50 ? '#ffd166' : '#05d594',
          y: this.cy - 54,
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
      const r = this.ringR * Math.pow(Math.max(0, progress), 2.1);
      return {
        x: this.cx + Math.cos(scrAng) * r,
        y: this.cy + Math.sin(scrAng) * r,
        r,
        scrAng
      };
    }

    _thumbScreenPos(fixedAngle, progress) {
      const r = this.ringR * Math.pow(Math.max(0, progress), 2.1);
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
      const damp = 1 - Math.exp(-24 * dt);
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
          if (songTime >= n.time - 0.004 && songTime <= n.time + this.goodSec) {
            if (angleDiff(n.angle, this.stageAngle) <= this.catchHalfArc) {
              n.judged = true;
              n.hit = true;
              this.sound.playSfx('sliderTick', 0.8);
              this._registerHit('PERFECT+', 300, this.cx, this.cy + this.ringR, '#ffd166', 'CATCH', Math.PI * 0.5);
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
            if (this.steerVel * n.dir > 1.25) {
              n.judged = true;
              n.hit = true;
              this.ringZoomPulse = 0.032;
              this.sound.playSfx('spinTick', 0.92);
              this._registerHit('PERFECT+', 360, this.cx, this.cy + this.ringR, '#ffd166', 'ROTATE!', Math.PI * 0.5);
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
              this._registerHit('PERFECT', 240, this.cx, this.cy + this.ringR, '#05d594', '', Math.PI * 0.5);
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
      this.ringZoomPulse *= Math.exp(-12 * dt);
      this.screenShake = Math.max(0, this.screenShake - dt * 26);

      const ctx = this.ctx;
      const spec = this.sound.getEnergySpectrum();
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      if (this.screenShake > 0.2) {
        ctx.translate((Math.random() - 0.5) * this.screenShake, (Math.random() - 0.5) * this.screenShake);
      }
      if (this.ringZoomPulse > 0.001) {
        ctx.translate(this.cx, this.cy);
        ctx.scale(1 + this.ringZoomPulse, 1 + this.ringZoomPulse);
        ctx.translate(-this.cx, -this.cy);
      }

      this._renderBackdrop(ctx, this.width, this.height, songTime, dt, spec);
      this._renderStarRing(ctx, songTime, spec);
      this._renderNotes(ctx, songTime);
      this._renderCenterMascot(ctx, songTime, spec);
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
      const beatFrac = Math.max(0, ((songTime * this.bpm) / 60) % 1);
      const beatPulse = Math.pow(1 - beatFrac, 2.5);
      const outerR = this.ringR + beatPulse * 4;

      // Concentric 3D warp depth circles zooming out cleanly
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 4; i++) {
        const dFrac = (beatFrac * 0.25 + i * 0.25) % 1;
        const rRing = outerR * Math.pow(dFrac, 2.1);
        if (rRing > 24) {
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, rRing, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Rotating horizon spokes
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6 - this.stageAngle + Math.PI * 0.5;
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(a) * 26, this.cy + Math.sin(a) * 26);
        ctx.lineTo(this.cx + Math.cos(a) * outerR, this.cy + Math.sin(a) * outerR);
        ctx.stroke();
      }

      // Catch Gate boundary rails
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = 2;
      for (const bound of [-this.catchHalfArc, this.catchHalfArc]) {
        const a = Math.PI * 0.5 + bound;
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(a) * 26, this.cy + Math.sin(a) * 26);
        ctx.lineTo(this.cx + Math.cos(a) * outerR, this.cy + Math.sin(a) * outerR);
        ctx.stroke();
      }

      // Left / Right Thumb tap zones on judgment ring
      const zones = [
        { s: Math.PI * 0.65, e: Math.PI * 0.93, fl: this.sideFlash[0] },
        { s: Math.PI * 0.07, e: Math.PI * 0.35, fl: this.sideFlash[1] }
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
      ctx.strokeStyle = this.feverActive ? 'rgba(255, 209, 102, 0.55)' : 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, 0, Math.PI * 2);
      ctx.stroke();

      // Inner portal core backdrop
      ctx.fillStyle = this.feverActive ? 'rgba(255, 209, 102, 0.20)' : 'rgba(13, 24, 42, 0.72)';
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 29 + spec.bass * 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = this.feverActive ? '#ffd166' : 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Bottom unobstructed Catch Gate arc centered at PI/2
      const arcStart = Math.PI * 0.5 - this.catchHalfArc;
      const arcEnd = Math.PI * 0.5 + this.catchHalfArc;

      ctx.strokeStyle = this.feverActive ? 'rgba(255, 209, 102, 0.44)' : 'rgba(5, 213, 148, 0.38)';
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
      // 1. Draw connected Catch Rail Spline linking consecutive catch gems in each catchChainId
      let prevChainNote = null;
      for (const n of this.notes) {
        if (n.judged || n.type !== 'catch') {
          if (n.type !== 'catch') prevChainNote = null;
          continue;
        }
        const prog = 1 - (n.time - songTime) / this.approachSec;
        if (prog >= 0 && prog <= 1.12) {
          if (prevChainNote && prevChainNote.catchChainId && prevChainNote.catchChainId === n.catchChainId) {
            const pPrev = 1 - (prevChainNote.time - songTime) / this.approachSec;
            if (pPrev >= 0 && pPrev <= 1.12) {
              const ptA = this._catchScreenPos(prevChainNote.angle, pPrev);
              const ptB = this._catchScreenPos(n.angle, prog);
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.moveTo(ptA.x, ptA.y);
              ctx.lineTo(ptB.x, ptB.y);
              ctx.stroke();
            }
          }
          prevChainNote = n;
        }
      }

      // 2. Dual-Thumb Chord golden connecting arc
      for (let i = 0; i < this.notes.length - 1; i++) {
        const a = this.notes[i];
        const b = this.notes[i + 1];
        if (!a.judged && !b.judged && a.chordGroup && b.chordGroup && a.chordGroup === b.chordGroup) {
          const prog = 1 - (a.time - songTime) / this.approachSec;
          if (prog >= 0 && prog <= 1.1) {
            const pA = this._thumbScreenPos(a.angle, prog);
            const pB = this._thumbScreenPos(b.angle, prog);
            ctx.strokeStyle = 'rgba(255, 209, 102, 0.72)';
            ctx.lineWidth = 2.8;
            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y);
            ctx.lineTo(pB.x, pB.y);
            ctx.stroke();
          }
        }
      }

      // 3. Draw active notes
      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'hold') {
          const headProg = 1 - (n.time - songTime) / this.approachSec;
          const tailProg = 1 - (n.endTime - songTime) / this.approachSec;
          if (headProg < 0 || tailProg > 1.1) continue;

          const steps = 16;
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
          ctx.lineWidth = 11;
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

          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 3;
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

        const fadeAlpha = prog < 0.14 ? (prog / 0.14) : 1;

        if (n.type === 'rotate') {
          const arrowCol = n.dir > 0 ? '#f43f5e' : '#38bdf8';
          const arcR = this.ringR + 24 + (1 - Math.min(1, prog)) * 32;
          const baseAng = n.dir > 0 ? Math.PI * 0.08 : Math.PI * 0.92;
          const sweep = n.dir * 0.72;
          const endA = baseAng + sweep;

          ctx.save();
          ctx.globalAlpha = fadeAlpha;
          ctx.strokeStyle = arrowCol;
          ctx.lineWidth = 9;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, arcR, Math.min(baseAng, endA), Math.max(baseAng, endA));
          ctx.stroke();

          // Arrowhead at leading end
          const tipX = this.cx + Math.cos(endA) * arcR;
          const tipY = this.cy + Math.sin(endA) * arcR;
          ctx.translate(tipX, tipY);
          ctx.rotate(endA + (n.dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5));
          ctx.fillStyle = '#ffd166';
          ctx.beginPath();
          ctx.moveTo(10, 0);
          ctx.lineTo(-8, -9);
          ctx.lineTo(-4, 0);
          ctx.lineTo(-8, 9);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          ctx.save();
          ctx.globalAlpha = fadeAlpha;
          ctx.font = '800 12px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = arrowCol;
          ctx.fillText(n.dir > 0 ? 'PUTAR KANAN >>' : '<< PUTAR KIRI', this.cx, this.cy - this.ringR + 22);
          ctx.restore();
          continue;
        }

        const scale = 0.35 + Math.min(1, prog) * 0.85;

        if (n.type === 'catch') {
          const pt = this._catchScreenPos(n.angle, prog);
          const size = 14 * scale;
          ctx.save();
          ctx.globalAlpha = fadeAlpha;
          ctx.fillStyle = '#ffd166';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, size, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          continue;
        }

        // True Curved Arc Geometry for Thumb Tap & Flick Notes
        const pt = this._thumbScreenPos(n.angle, prog);
        const arcHalfSpan = 0.085;
        const arcThick = Math.max(5, 13 * scale);
        ctx.save();
        ctx.globalAlpha = fadeAlpha;

        if (n.type === 'flick') {
          ctx.strokeStyle = '#f43f5e';
          ctx.lineWidth = arcThick + 3;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, pt.r, n.angle - arcHalfSpan, n.angle + arcHalfSpan);
          ctx.stroke();

          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, pt.r, n.angle - arcHalfSpan * 0.75, n.angle + arcHalfSpan * 0.75);
          ctx.stroke();
        } else {
          const col = n.chordGroup ? '#ffd166' : '#38bdf8';
          ctx.strokeStyle = col;
          ctx.lineWidth = arcThick;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, pt.r, n.angle - arcHalfSpan, n.angle + arcHalfSpan);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(2, arcThick * 0.34);
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, pt.r, n.angle - arcHalfSpan * 0.85, n.angle + arcHalfSpan * 0.85);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _renderCenterMascot(ctx, songTime, spec) {
      if (!global.AuraMascot) return;
      const clampedTilt = Math.max(-0.45, Math.min(0.45, this.steerVel * 0.08));
      global.AuraMascot.draw(ctx, {
        x: this.cx,
        y: this.cy,
        scale: 0.72,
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
      for (let i = this.ringFlares.length - 1; i >= 0; i--) {
        const fl = this.ringFlares[i];
        fl.alpha -= dt * 3.8;
        if (fl.alpha <= 0) {
          this.ringFlares.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = fl.alpha * 0.85;
        ctx.strokeStyle = fl.color;
        ctx.lineWidth = 14 * fl.alpha;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, this.ringR, fl.angle - 0.15, fl.angle + 0.15);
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

      ctx.fillStyle = 'rgba(13, 19, 31, 0.80)';
      ctx.strokeStyle = this.gyroActive ? '#05d594' : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(w - 130, 48, 114, 28, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.gyroActive ? '#05d594' : '#cbd5e1';
      ctx.fillText(this.gyroActive ? 'GYRO ON • RESET' : 'TOUCH / GYRO', w - 73, 66);

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.textAlign = 'left';
      ctx.fillText('TAP KIRI/KANAN • MIRINGKAN HP UTK CATCH & PANAH PUTAR', 16, h - 14);

      if (songTime < 0) {
        ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#05d594';
        ctx.fillText(`MULAI DALAM ${Math.ceil(-songTime)}...`, this.cx, this.cy - 68);
      }
      ctx.textAlign = 'left';
    }
  }

  global.RotaenoEngine = RotaenoEngine;
})(window);
