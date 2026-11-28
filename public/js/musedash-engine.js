/**
 * AuraBeat Muse Dash Engine (Default for Android .apk Landscape)
 * Controls:
 *  - Touch: Left half = Lane 0 (Air/Top), Right half = Lane 1 (Ground/Bottom) (swappable)
 *  - Keyboard: D/F/ArrowUp = Air (Lane 0), J/K/ArrowDown = Ground (Lane 1), Esc = Pause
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

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.good = 0;
      this.miss = 0;

      this.maxHp = 250;
      this.hp = 250;
      this.fever = 0; // 0..100
      this.feverActive = false;
      this.feverTimeLeft = 0;

      this.runnerLane = 1;
      this.runnerY = 0;
      this.slashAnim = 0;
      this.slashLane = 1;
      this.laneFlash = [0, 0];
      this.screenShake = 0;
      this.activeTouchMap = new Map(); // touchId -> lane
      this.activeHoldCount = [0, 0];
      this.keysDown = new Set();

      this.particles = [];
      this.popups = [];
      this.afterimages = [];
      this.stars = this._initStars(46);

      this.running = false;
      this.paused = false;
      this.finished = false;
      this.rafId = null;
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = 1280;
      this.height = 720;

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
          s: 1 + Math.random() * 2.2,
          spd: 0.04 + Math.random() * 0.14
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
      this.sound.startSong(this.sound.currentBuffer, 2.2);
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
      if (this.swapTouch) {
        return isLeft ? 1 : 0;
      }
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

      // Check active Mash Boss first
      for (const n of this.notes) {
        if (n.type === 'mash' && !n.judged && songTime >= n.time - 0.12 && songTime <= n.endTime + 0.08) {
          this.sound.playSfx(lane === 0 ? 'dashAir' : 'dashGround');
          n.hits++;
          this.combo++;
          if (this.combo > this.maxCombo) this.maxCombo = this.combo;
          this.score += this.feverActive ? 300 : 150;
          this.screenShake = 5;
          this._spawnParticles(this.hitX + 24, (this.airY + this.groundY) * 0.5, '#ffd166', 7);
          if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.vibrate === 'function') {
            global.AuraBeatAndroid.vibrate(10);
          }
          if (n.hits >= n.hitsRequired) {
            n.judged = true;
            n.hit = true;
            this.perfect++;
            this.score += this.feverActive ? 1200 : 600;
            this._spawnParticles(this.hitX + 24, (this.airY + this.groundY) * 0.5, '#ff3b6b', 18);
            this.popups.push({
              text: 'BOSS KO!',
              color: '#ffd166',
              x: this.hitX + 40,
              y: this.airY - 30,
              alpha: 1
            });
          }
          this._emitHud();
          return;
        }
      }

      // Find closest unjudged note on this lane within +/-145ms
      let best = null;
      let bestAbs = 0.145;
      for (const n of this.notes) {
        if (n.judged || n.type === 'mash' || n.holding) continue;
        if (n.lane !== lane) continue;
        const delta = n.time - songTime;
        if (delta < -0.145) continue;
        if (delta > 0.145) break;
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
        this._registerHit(bestAbs <= 0.065 ? 'PERFECT' : 'GOOD', bestAbs <= 0.065 ? 300 : 150, hitY);
        return;
      }

      best.hit = true;
      best.judged = true;
      if (bestAbs <= 0.055) {
        this._registerHit('PERFECT', 300, hitY);
      } else if (bestAbs <= 0.105) {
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
          this.popups.push({
            text: 'FEVER x2!',
            color: '#ffd166',
            x: this.width * 0.5,
            y: this.height * 0.25,
            alpha: 1.3
          });
        }
      }

      const color = label === 'PERFECT' ? '#ffd166' : '#00e5ff';
      this._spawnParticles(this.hitX, y, color, label === 'PERFECT' ? 13 : 8);
      this.popups.push({
        text: label,
        color,
        x: this.hitX + 20,
        y: y - 42,
        alpha: 1
      });
      this._emitHud();
    }

    _registerMiss(y) {
      this.combo = 0;
      this.miss++;
      this.hp = Math.max(0, this.hp - 18);
      this.screenShake = 6;

      this.popups.push({
        text: 'MISS',
        color: '#ff4d6d',
        x: this.hitX + 20,
        y: y - 42,
        alpha: 1
      });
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
        const spd = 140 + Math.random() * 260;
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
      this.hitX = Math.max(120, w * 0.21);

      // Fever timer
      if (this.feverActive) {
        this.feverTimeLeft -= dt;
        this.fever = Math.max(0, (this.feverTimeLeft / 7.0) * 100);
        if (this.feverTimeLeft <= 0) {
          this.feverActive = false;
          this.fever = 0;
        }
      }

      // Hold notes & missed notes update
      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'mash') {
          if (songTime > n.endTime + 0.08) {
            n.judged = true;
            if (n.hits < 3) {
              this._registerMiss((this.airY + this.groundY) * 0.5);
            }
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
              this._spawnParticles(this.hitX, n.lane === 0 ? this.airY : this.groundY, '#ffd166', 12);
              this._emitHud();
            } else if (this.activeHoldCount[n.lane] <= 0) {
              n.holding = false;
              n.judged = true;
            } else if (Math.random() < 0.35) {
              this.score += this.feverActive ? 20 : 10;
              this._spawnParticles(this.hitX, n.lane === 0 ? this.airY : this.groundY, '#00e5ff', 2);
            }
          } else if (songTime - n.time > 0.145) {
            n.judged = true;
            this._registerMiss(n.lane === 0 ? this.airY : this.groundY);
          }
          continue;
        }

        if (songTime - n.time > 0.145) {
          n.judged = true;
          this._registerMiss(n.lane === 0 ? this.airY : this.groundY);
        }
      }

      // Check song completion
      if (!this.finished && songTime > this.duration + 1.1) {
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

      // Runner physics & animations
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
          color: this.feverActive ? '#ffd166' : (this.runnerLane === 0 ? '#00e5ff' : '#ff3b6b')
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
      this._renderLeadIn(ctx, w, h, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime, dt) {
      const spec = this.sound.getEnergySpectrum();
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      if (this.feverActive) {
        grad.addColorStop(0, '#1e0b3b');
        grad.addColorStop(0.55, '#3b0e4c');
        grad.addColorStop(1, '#120822');
      } else {
        grad.addColorStop(0, '#09071a');
        grad.addColorStop(0.6, '#141036');
        grad.addColorStop(1, '#080714');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Stars parallax
      for (const s of this.stars) {
        s.x -= s.spd * dt * (this.feverActive ? 2.2 : 1.0);
        if (s.x < 0) s.x = 1;
        ctx.fillStyle = `rgba(255,255,255,${0.25 + spec.mid * 0.45})`;
        ctx.beginPath();
        ctx.arc(s.x * w, s.y * h, s.s, 0, Math.PI * 2);
        ctx.fill();
      }

      // Parallax cyber skyline
      const scroll = (Math.max(0, songTime) * 75 * this.noteSpeed) % 160;
      ctx.fillStyle = this.feverActive ? 'rgba(255, 79, 179, 0.14)' : 'rgba(0, 229, 255, 0.08)';
      for (let x = -scroll; x < w + 160; x += 80) {
        const bh = 55 + ((Math.round((x + scroll) / 80) * 37) % 90) + spec.bass * 35;
        ctx.fillRect(x, this.groundY + 34 - bh, 58, bh);
      }
    }

    _renderLanes(ctx, w, h) {
      const lanes = [
        { y: this.airY, color: '#00e5ff', flash: this.laneFlash[0] },
        { y: this.groundY, color: '#ff3b6b', flash: this.laneFlash[1] }
      ];

      for (const ln of lanes) {
        ctx.strokeStyle = ln.flash > 0 ? ln.color : 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = ln.flash > 0 ? 4 : 2;
        ctx.beginPath();
        ctx.moveTo(0, ln.y);
        ctx.lineTo(w, ln.y);
        ctx.stroke();

        // Hit target ring
        ctx.beginPath();
        ctx.arc(this.hitX, ln.y, 26 + ln.flash * 9, 0, Math.PI * 2);
        ctx.fillStyle = ln.flash > 0 ? `${ln.color}44` : 'rgba(255,255,255,0.05)';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = ln.color;
        ctx.stroke();
      }

      // Ground floor platform
      ctx.fillStyle = 'rgba(255, 59, 107, 0.12)';
      ctx.fillRect(0, this.groundY + 30, w, h - this.groundY);
    }

    _renderNotes(ctx, w, h, songTime) {
      const pxPerSec = (w - this.hitX) * 0.62 * this.noteSpeed;

      // Connect double notes with vertical energy beam
      for (let i = 0; i < this.notes.length - 1; i++) {
        const a = this.notes[i];
        const b = this.notes[i + 1];
        if (!a.judged && !b.judged && a.type === 'double' && b.type === 'double' && Math.abs(a.time - b.time) < 0.01) {
          const x = this.hitX + (a.time - songTime) * pxPerSec;
          if (x > this.hitX - 60 && x < w + 60) {
            ctx.strokeStyle = 'rgba(255, 209, 102, 0.65)';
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
          ctx.beginPath();
          ctx.arc(0, 0, 44, 0, Math.PI * 2);
          ctx.fillStyle = '#ff3b6b';
          ctx.fill();
          ctx.lineWidth = 5;
          ctx.strokeStyle = '#ffd166';
          ctx.stroke();

          ctx.font = '800 16px "Outfit", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffffff';
          ctx.fillText(`TAP! ${n.hits}/${n.hitsRequired}`, 0, 6);
          ctx.restore();
          continue;
        }

        const y = n.lane === 0 ? this.airY : this.groundY;
        const color = n.lane === 0 ? '#00e5ff' : '#ff3b6b';

        if (n.type === 'hold') {
          const startX = n.holding ? this.hitX : x;
          const endX = this.hitX + (n.endTime - songTime) * pxPerSec;
          if (endX < this.hitX - 80) continue;
          const len = Math.max(12, endX - startX);

          ctx.fillStyle = n.lane === 0 ? 'rgba(0, 229, 255, 0.35)' : 'rgba(255, 59, 107, 0.35)';
          ctx.strokeStyle = color;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(startX, y - 16, len, 32, 16);
          ctx.fill();
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(startX, y, 22, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(startX, y, 16, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          continue;
        }

        if (x < this.hitX - 80) continue;

        // Air drone vs Ground mecha-enemy
        ctx.save();
        ctx.translate(x, y);
        if (n.lane === 0) {
          // Diamond / wing drone
          ctx.rotate(songTime * 3);
          ctx.fillStyle = n.type === 'double' ? '#ffd166' : '#00e5ff';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(-19, -19, 38, 38, 10);
          ctx.fill();
          ctx.stroke();
        } else {
          // Ground orb runner
          ctx.fillStyle = n.type === 'double' ? '#ffd166' : '#ff3b6b';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(0, 0, 22, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.fillStyle = '#100c24';
        ctx.beginPath();
        ctx.arc(-5, -2, 3, 0, Math.PI * 2);
        ctx.arc(5, -2, 3, 0, Math.PI * 2);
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
        ctx.globalAlpha = a.alpha * 0.5;
        ctx.fillStyle = a.color;
        ctx.beginPath();
        ctx.arc(a.x, a.y, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      const rx = this.hitX - 24;
      const ry = this.runnerY;

      // Fever aura
      if (this.feverActive) {
        ctx.beginPath();
        ctx.arc(rx, ry, 34 + Math.sin(songTime * 16) * 4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 209, 102, 0.25)';
        ctx.fill();
      }

      // Stylized cyber runner body
      ctx.save();
      ctx.translate(rx, ry);
      const bob = Math.sin(songTime * 14) * 3;
      ctx.translate(0, bob);

      // Scarf / neon trail
      ctx.strokeStyle = this.feverActive ? '#ffd166' : '#00e5ff';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-6, -4);
      ctx.quadraticCurveTo(-24, -12 + Math.sin(songTime * 20) * 6, -38, -2);
      ctx.stroke();

      // Core circle avatar
      ctx.beginPath();
      ctx.arc(0, 0, 21, 0, Math.PI * 2);
      ctx.fillStyle = this.feverActive ? '#ffd166' : '#ff3b6b';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      // Visor
      ctx.fillStyle = '#0e0b22';
      ctx.beginPath();
      ctx.roundRect(2, -7, 14, 9, 4);
      ctx.fill();
      ctx.restore();

      // Slash arc on hit
      if (this.slashAnim > 0) {
        const sy = this.slashLane === 0 ? this.airY : this.groundY;
        ctx.save();
        ctx.globalAlpha = this.slashAnim;
        ctx.strokeStyle = this.slashLane === 0 ? '#00e5ff' : '#ff3b6b';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.arc(this.hitX, sy, 36, -Math.PI * 0.45, Math.PI * 0.45);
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
        pop.y -= 34 * dt;
        pop.alpha -= dt * 2.2;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = Math.min(1, pop.alpha);
        ctx.font = '800 20px "Outfit", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        ctx.globalAlpha = 1;
      }
    }

    _renderTouchHints(ctx, w, h) {
      const leftLabel = this.swapTouch ? 'GROUND (LOWER)' : 'AIR (UPPER)';
      const rightLabel = this.swapTouch ? 'AIR (UPPER)' : 'GROUND (LOWER)';
      ctx.font = '700 12px "Outfit", sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.textAlign = 'left';
      ctx.fillText(`◀ TAP: ${leftLabel}`, 20, h - 18);
      ctx.textAlign = 'right';
      ctx.fillText(`TAP: ${rightLabel} ▶`, w - 20, h - 18);
    }

    _renderLeadIn(ctx, w, h, songTime) {
      if (songTime >= 0) return;
      const secLeft = Math.ceil(-songTime);
      ctx.font = '800 44px "Outfit", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(secLeft > 0 ? String(secLeft) : 'GO!', w * 0.5, h * 0.24);
    }
  }

  global.MuseDashEngine = MuseDashEngine;
})(window);

