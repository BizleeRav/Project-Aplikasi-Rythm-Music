/**
 * AuraBeat Rotaeno Engine v4 — Full Modular Blueprint Architecture
 * Composes:
 *  - SensorManager: Native Android Hardware IMU (TYPE_GAME_ROTATION_VECTOR + TYPE_GYROSCOPE)
 *    with Web devicemotion / deviceorientation & Touch-Drag / Keyboard fallbacks
 *  - RotaenoCore subsystems: CircularCoordinateSystem, CalibrationManager, MotionProcessor,
 *    RotationController, AudioTimingEngine, ChartEngine, JudgmentEngine, NoteManager,
 *    NoteInteractionHandler, GameplayDiagnostics
 *  - GameplayRenderer: Unified 360 rotating stage synchronized strictly to logical state,
 *    live rotational progress arcs, 4-tier judgment popups & optional Developer Diagnostics HUD
 */
(function (global) {
  'use strict';

  const Core = global.RotaenoCore;
  if (!Core) {
    throw new Error('RotaenoCore must be loaded before rotaeno-engine.js');
  }

  const {
    CircularCoordinateSystem,
    CalibrationManager,
    MotionProcessor,
    RotationController,
    AudioTimingEngine,
    ChartEngine,
    JudgmentEngine,
    NoteManager,
    NoteInteractionHandler,
    GameplayDiagnostics,
    JUDGMENT_TIERS,
    clamp
  } = Core;

  const TIER_COLORS = {
    [JUDGMENT_TIERS.PERFECT]: '#ffd166',
    [JUDGMENT_TIERS.GREAT]: '#38bdf8',
    [JUDGMENT_TIERS.GOOD]: '#05d594',
    [JUDGMENT_TIERS.MISS]: '#f43f5e'
  };

  /**
   * Hardware & Browser Sensor Lifecycle Manager (Phase 3 & 9).
   * Feeds clean IMU samples into MotionProcessor and gracefully degrades if unavailable.
   */
  class SensorManager {
    constructor(motionProcessor) {
      this.processor = motionProcessor;
      this.active = false;
      this.usingNativeImu = false;
      this.hasHardwareSensor = false;
      this._lastNativeTs = 0;
      this._lastWebMotionMs = 0;

      this._onDeviceMotion = this._handleDeviceMotion.bind(this);
      this._onDeviceOrientation = this._handleDeviceOrientation.bind(this);
      this._prevOrientGamma = null;
    }

    start() {
      if (this.active) return;
      this.active = true;
      this._lastNativeTs = 0;
      this._lastWebMotionMs = 0;
      this._prevOrientGamma = null;

      if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.setMotionSensorsActive === 'function') {
        this.usingNativeImu = true;
        global.AuraBeatAndroid.setMotionSensorsActive(true);
      } else {
        this.usingNativeImu = false;
      }

      if (typeof window !== 'undefined') {
        window.addEventListener('devicemotion', this._onDeviceMotion);
        window.addEventListener('deviceorientation', this._onDeviceOrientation);
      }
    }

    pause() {
      this.active = false;
      this._lastNativeTs = 0;
      this._lastWebMotionMs = 0;
      if (this.usingNativeImu && global.AuraBeatAndroid && typeof global.AuraBeatAndroid.setMotionSensorsActive === 'function') {
        global.AuraBeatAndroid.setMotionSensorsActive(false);
      }
    }

    resume() {
      if (this.active) return;
      this.active = true;
      this._lastNativeTs = 0;
      this._lastWebMotionMs = 0;
      if (this.usingNativeImu && global.AuraBeatAndroid && typeof global.AuraBeatAndroid.setMotionSensorsActive === 'function') {
        global.AuraBeatAndroid.setMotionSensorsActive(true);
      }
    }

    stop() {
      this.pause();
      if (typeof window !== 'undefined') {
        window.removeEventListener('devicemotion', this._onDeviceMotion);
        window.removeEventListener('deviceorientation', this._onDeviceOrientation);
      }
    }

    requestPermissionOnGesture() {
      if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        try { DeviceMotionEvent.requestPermission().catch(() => {}); } catch (_) {}
      }
    }

    /** Poll Android hardware IMU bridge cleanly when running inside Android APK. */
    poll(nowMs) {
      if (!this.active) return;

      if (this.usingNativeImu && global.AuraBeatAndroid && typeof global.AuraBeatAndroid.getMotionSnapshot === 'function') {
        try {
          const raw = global.AuraBeatAndroid.getMotionSnapshot();
          if (raw) {
            const snap = JSON.parse(raw);
            if (snap && snap.ts > 0 && snap.ts !== this._lastNativeTs) {
              const dtSec = this._lastNativeTs > 0 ? clamp((snap.ts - this._lastNativeTs) / 1000, 0.002, 0.05) : (1 / 60);
              this._lastNativeTs = snap.ts;
              this.hasHardwareSensor = true;
              this.processor.processSample({
                gx: snap.gx,
                gy: snap.gy,
                gz: snap.gz,
                gyroZ: snap.gyroZ,
                dtSec,
                timestampMs: nowMs,
                source: snap.mode || 'android-imu'
              });
            }
          }
        } catch (_) {}
      }

      if (this.processor.isSensorStale(nowMs)) {
        this.processor.handleDropout();
      }
    }

    _handleDeviceMotion(e) {
      if (!this.active || this.usingNativeImu) return;
      const acc = e.accelerationIncludingGravity;
      const rr = e.rotationRate;
      if (!acc && !rr) return;

      const nowMs = performance.now();
      const dtSec = this._lastWebMotionMs ? clamp((nowMs - this._lastWebMotionMs) / 1000, 0.002, 0.05) : (1 / 60);
      this._lastWebMotionMs = nowMs;

      const ax = acc && Number.isFinite(acc.x) ? acc.x : NaN;
      const ay = acc && Number.isFinite(acc.y) ? acc.y : NaN;
      const az = acc && Number.isFinite(acc.z) ? acc.z : 0;
      const hasRate = rr && Number.isFinite(rr.gamma);
      const gyroZ = hasRate ? (-rr.gamma * CircularCoordinateSystem.DEG2RAD) : NaN;

      if (Number.isFinite(ax) || Number.isFinite(gyroZ)) {
        this.hasHardwareSensor = true;
        this.processor.processSample({
          gx: ax,
          gy: ay,
          gz: az,
          gyroZ,
          dtSec,
          timestampMs: nowMs,
          source: 'devicemotion'
        });
      }
    }

    _handleDeviceOrientation(e) {
      if (!this.active || this.usingNativeImu || this._lastWebMotionMs > 0) return;
      if (!Number.isFinite(e.gamma)) return;
      const nowMs = performance.now();
      const gRad = e.gamma * CircularCoordinateSystem.DEG2RAD;
      const dtSec = this.processor.lastSampleMs > 0 ? clamp((nowMs - this.processor.lastSampleMs) / 1000, 0.004, 0.06) : (1 / 60);
      const gyroEst = this._prevOrientGamma !== null
        ? CircularCoordinateSystem.shortestAngleDiff(this._prevOrientGamma, gRad) / dtSec
        : 0;
      this._prevOrientGamma = gRad;
      this.hasHardwareSensor = true;
      this.processor.processSample({
        gx: Math.sin(gRad) * 9.81,
        gy: Math.cos(gRad) * 9.81,
        gz: 0,
        gyroZ: gyroEst,
        dtSec,
        timestampMs: nowMs,
        source: 'deviceorientation'
      });
    }
  }

  /**
   * Unified 360-degree Circular Highway & Visual Feedback Renderer (Phase 5, 10, 11).
   * Strictly reads cameraAngleRad & note coordinates from RotationController & NoteManager.
   */
  class GameplayRenderer {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true }) || canvas.getContext('2d');
      this.dpr = Math.min(1.75, window.devicePixelRatio || 1);
      this.width = 960;
      this.height = 540;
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

      this._bgGrad = null;
      this._bgFeverGrad = null;
      this.stars = this._initStars(56);
      this.particles = [];
      this.ringFlares = [];
      this.popups = [];
      this.milestones = [];

      this.sideFlash = [0, 0];
      this.ringZoomPulse = 0;
      this.screenShake = 0;
      this.runnerMood = 'idle';
      this.moodTimer = 0;
      this.lastMilestone = 0;
    }

    _initStars(count) {
      const arr = [];
      for (let i = 0; i < count; i++) {
        arr.push({
          angle: Math.random() * Math.PI * 2,
          dist: 0.08 + Math.random() * 0.92,
          spd: 0.25 + Math.random() * 0.55,
          size: 1.2 + Math.random() * 2.2
        });
      }
      return arr;
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(1.75, window.devicePixelRatio || 1);
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);

      this.cx = this.width * 0.5;
      this.cy = this.height * 0.52;
      this.ringR = Math.min(this.width * 0.43, this.height * 0.45);

      const gNorm = this.ctx.createRadialGradient(this.cx, this.cy, 20, this.cx, this.cy, Math.max(this.width, this.height) * 0.72);
      gNorm.addColorStop(0, 'rgba(20, 34, 58, 0.72)');
      gNorm.addColorStop(1, 'rgba(6, 9, 14, 0.96)');
      this._bgGrad = gNorm;

      const gFev = this.ctx.createRadialGradient(this.cx, this.cy, 20, this.cx, this.cy, Math.max(this.width, this.height) * 0.72);
      gFev.addColorStop(0, 'rgba(5, 213, 148, 0.25)');
      gFev.addColorStop(0.55, 'rgba(56, 189, 248, 0.16)');
      gFev.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
      this._bgFeverGrad = gFev;
    }

    resetVisuals() {
      this.particles = [];
      this.ringFlares = [];
      this.popups = [];
      this.milestones = [];
      this.sideFlash = [0, 0];
      this.ringZoomPulse = 0;
      this.screenShake = 0;
      this.runnerMood = 'idle';
      this.moodTimer = 0;
      this.lastMilestone = 0;
    }

    _projectRadius(u) {
      const clampedU = Math.max(-0.22, u);
      const rawZ = 1 / (1 + clampedU * 2.8);
      const minZ = 1 / 3.8;
      const norm = (rawZ - minZ) / (1 - minZ);
      return this.ringR * (0.08 + 0.92 * norm);
    }

    spawnParticles(x, y, color, count) {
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

    emitJudgmentEffect(ev, combo) {
      if (!ev) return;
      const ang = Number.isFinite(ev.screenAngle) ? ev.screenAngle : 0;
      const hx = ev.noteType === 'rotate' || ev.noteType === 'directional'
        ? this.cx
        : this.cx + Math.cos(ang) * this.ringR;
      const hy = ev.noteType === 'rotate' || ev.noteType === 'directional'
        ? this.cy - this.ringR * 0.52
        : this.cy + Math.sin(ang) * this.ringR;

      if (ev.tier === 'TICK') {
        this.spawnParticles(hx, hy, '#38bdf8', 3);
        const sideIdx = Math.cos(ang) <= 0 ? 0 : 1;
        this.sideFlash[sideIdx] = Math.max(this.sideFlash[sideIdx], 0.55);
        return;
      }

      const color = TIER_COLORS[ev.tier] || '#38bdf8';
      if (ev.tier === JUDGMENT_TIERS.MISS) {
        this.runnerMood = 'miss';
        this.moodTimer = 0.36;
        this.screenShake = 5;
        this.lastMilestone = 0;
        this.popups.push({
          text: 'MISS',
          sub: ev.subTag || (ev.wrongDirection ? 'WRONG DIR' : ''),
          color,
          x: hx,
          y: hy - 22,
          alpha: 1
        });
        return;
      }

      this.runnerMood = 'happy';
      this.moodTimer = 0.28;
      if (ev.noteType === 'rotate' || ev.noteType === 'directional') {
        this.ringZoomPulse = 0.036;
      }
      if (ev.noteType === 'catch') {
        const sideIdx = Math.cos(ang) <= 0 ? 0 : 1;
        this.sideFlash[sideIdx] = 1;
      }
      if (this.ringFlares.length < 12) {
        this.ringFlares.push({ angle: ang, color, alpha: 1 });
      }
      this.spawnParticles(hx, hy, color, ev.tier === JUDGMENT_TIERS.PERFECT ? 10 : 6);
      this.popups.push({
        text: ev.tier,
        sub: ev.subTag || '',
        color,
        x: hx,
        y: hy - 24,
        alpha: 1
      });

      if (combo > 0 && combo !== this.lastMilestone && (combo === 25 || combo === 50 || combo % 50 === 0)) {
        this.lastMilestone = combo;
        this.milestones.push({
          text: `${combo} COMBO!`,
          color: combo >= 50 ? '#ffd166' : '#05d594',
          y: this.cy - 54,
          alpha: 1.4
        });
      }
    }

    pushCenterBanner(text, color = '#38bdf8') {
      this.popups.push({ text, sub: '', color, x: this.cx, y: this.cy - 36, alpha: 1.2 });
    }

    render({
      dt,
      songTime,
      chart,
      rotationController,
      noteManager,
      judgmentEngine,
      soundEngine,
      diagnostics,
      showDebug,
      gyroActive
    }) {
      this.sideFlash[0] = Math.max(0, this.sideFlash[0] - dt * 5.2);
      this.sideFlash[1] = Math.max(0, this.sideFlash[1] - dt * 5.2);
      this.ringZoomPulse *= Math.exp(-12 * dt);
      this.screenShake = Math.max(0, this.screenShake - dt * 26);
      if (this.moodTimer > 0) {
        this.moodTimer -= dt;
        if (this.moodTimer <= 0) this.runnerMood = 'idle';
      }

      const ctx = this.ctx;
      const spec = soundEngine && typeof soundEngine.getEnergySpectrum === 'function'
        ? soundEngine.getEnergySpectrum()
        : { bass: 0, mid: 0, high: 0 };
      const cam = rotationController.cameraAngleRad;
      const activeSection = this._getActiveSection(songTime, chart, noteManager);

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

      this._renderBackdrop(ctx, songTime, dt, spec, cam, judgmentEngine.feverActive);
      this._renderStarRing(ctx, songTime, chart, spec, cam, judgmentEngine.feverActive, activeSection);
      this._renderNotes(ctx, songTime, chart, noteManager, cam);
      this._renderCenterMascot(ctx, songTime, chart.bpm, spec, rotationController.angularVelocity, judgmentEngine.feverActive);
      this._renderEffects(ctx, dt);
      this._renderHudHints(ctx, songTime, chart.duration, judgmentEngine.feverActive, gyroActive, showDebug, activeSection);
      if (showDebug && diagnostics) {
        this._renderDiagnostics(ctx, diagnostics);
      }

      ctx.restore();
    }

    _getActiveSection(songTime, chart, noteManager) {
      if (noteManager) {
        const next = noteManager.getNextUpcomingNote(songTime);
        if (next && next.section && (next.time - songTime) <= chart.approachSec * 1.15) {
          return next.section;
        }
      }
      if (chart && Array.isArray(chart.sections)) {
        for (const s of chart.sections) {
          if (songTime >= s.startTime - chart.approachSec * 0.5 && songTime <= s.endTime + 0.35) {
            return s.type;
          }
        }
      }
      return 'tap';
    }

    _renderBackdrop(ctx, songTime, dt, spec, cam, feverActive) {
      const w = this.width;
      const h = this.height;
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

      ctx.fillStyle = feverActive ? this._bgFeverGrad : this._bgGrad;
      ctx.fillRect(0, 0, w, h);

      const maxDist = Math.max(w, h) * 0.65;
      const warpMult = (feverActive ? 2.4 : 1.0) + spec.bass * 0.9;
      for (const s of this.stars) {
        s.dist += s.spd * dt * warpMult;
        if (s.dist > 1) s.dist = 0.06;
        const ang = CircularCoordinateSystem.worldToViewport(s.angle, cam);
        const r = Math.pow(s.dist, 1.7) * maxDist;
        const sx = this.cx + Math.cos(ang) * r;
        const sy = this.cy + Math.sin(ang) * r;
        ctx.fillStyle = `rgba(224, 242, 254, ${Math.min(0.85, s.dist * 0.75)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.size * (0.5 + s.dist), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawCatchArrows(ctx, outerR, centerAng, pointInwardDir, color = '#ffffff') {
      const rTip = outerR + 10;
      const rBase = outerR + 22;
      const perp = centerAng + Math.PI * 0.5;
      for (const sideOff of [-0.09, 0.09]) {
        const a = centerAng + sideOff;
        const tx = this.cx + Math.cos(a) * rTip;
        const ty = this.cy + Math.sin(a) * rTip;
        const bx = this.cx + Math.cos(a) * rBase;
        const by = this.cy + Math.sin(a) * rBase;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(bx + Math.cos(perp) * 6 * pointInwardDir, by + Math.sin(perp) * 6 * pointInwardDir);
        ctx.lineTo(bx - Math.cos(perp) * 6 * pointInwardDir, by - Math.sin(perp) * 6 * pointInwardDir);
        ctx.closePath();
        ctx.fill();
      }
    }

    _renderStarRing(ctx, songTime, chart, spec, cam, feverActive, activeSection = 'tap') {
      const beatFrac = Math.max(0, ((songTime * chart.bpm) / 60) % 1);
      const beatPulse = Math.pow(1 - beatFrac, 2.5);
      const outerR = this.ringR + beatPulse * 3.5;

      const isAimSection = activeSection === 'catch' || activeSection === 'rotate';
      const railThemeColor = activeSection === 'rotate' ? '#a855f7' : (activeSection === 'catch' ? '#ff4757' : null);

      // Concentric beat-synced 3D depth rings
      ctx.strokeStyle = activeSection === 'rotate'
        ? 'rgba(168, 85, 247, 0.12)'
        : (activeSection === 'catch' ? 'rgba(255, 71, 87, 0.12)' : 'rgba(56, 189, 248, 0.08)');
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 4; i++) {
        const uRing = (i * 0.25 + (1 - beatFrac) * 0.25) % 1;
        const rRing = this._projectRadius(uRing);
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, rRing, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Rotating horizon spokes strictly matching cameraAngleRad
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 12; i++) {
        const a = CircularCoordinateSystem.worldToViewport((i * Math.PI) / 6, cam);
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(a) * (outerR * 0.09), this.cy + Math.sin(a) * (outerR * 0.09));
        ctx.lineTo(this.cx + Math.cos(a) * outerR, this.cy + Math.sin(a) * outerR);
        ctx.stroke();
      }

      // Left (PI) & Right (0) Active Fan Zones & Aim Catch Rails
      const activeSectorSpan = 0.72;
      const sectors = [
        { center: Math.PI, flash: this.sideFlash[0] },
        { center: 0, flash: this.sideFlash[1] }
      ];
      for (const sec of sectors) {
        const sA = sec.center - activeSectorSpan;
        const eA = sec.center + activeSectorSpan;

        if (activeSection === 'tap') {
          // Pure TAP section: highlight L/R tap button zones brightly
          ctx.fillStyle = sec.flash > 0 ? 'rgba(56, 189, 248, 0.16)' : 'rgba(56, 189, 248, 0.07)';
          ctx.beginPath();
          ctx.moveTo(this.cx, this.cy);
          ctx.arc(this.cx, this.cy, outerR, sA, eA);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = sec.flash > 0 ? '#38bdf8' : 'rgba(56, 189, 248, 0.65)';
          ctx.lineWidth = 6 + sec.flash * 4;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, outerR, sA, eA);
          ctx.stroke();
        } else if (activeSection === 'catch') {
          // Auto-Rail Garis Merah section: dim tap arcs, highlight Red Catch Target zone cleanly
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, outerR, sA, eA);
          ctx.stroke();

          ctx.fillStyle = 'rgba(255, 71, 87, 0.14)';
          ctx.beginPath();
          ctx.moveTo(this.cx, this.cy);
          ctx.arc(this.cx, this.cy, outerR, sec.center - chart.catchHalfArcRad, sec.center + chart.catchHalfArcRad);
          ctx.closePath();
          ctx.fill();
        } else {
          // Pure Isolated Geser Kanan/Kiri section: keep center fan zones totally clear
          ctx.strokeStyle = 'rgba(168, 85, 247, 0.20)';
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, outerR, sA, eA);
          ctx.stroke();
        }

        // Catch Lane radial target walls (visible primarily during catch / tap reference)
        if (activeSection !== 'rotate') {
          ctx.strokeStyle = railThemeColor || 'rgba(255, 255, 255, 0.32)';
          ctx.lineWidth = isAimSection ? 2.8 : 1.6;
          for (const bound of [-chart.catchHalfArcRad, chart.catchHalfArcRad]) {
            const a = sec.center + bound;
            ctx.beginPath();
            ctx.moveTo(this.cx + Math.cos(a) * (outerR * 0.14), this.cy + Math.sin(a) * (outerR * 0.14));
            ctx.lineTo(this.cx + Math.cos(a) * outerR, this.cy + Math.sin(a) * outerR);
            ctx.stroke();
          }
        }
      }

      // Outer 360 Judgment Ring
      ctx.strokeStyle = railThemeColor || (feverActive ? 'rgba(255, 209, 102, 0.55)' : 'rgba(255, 255, 255, 0.25)');
      ctx.lineWidth = isAimSection ? 3 : 2.5;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, 0, Math.PI * 2);
      ctx.stroke();

      // Orientation horizon tick on outer rim reflecting physical/logical world 0 rad
      const zeroMarker = CircularCoordinateSystem.worldToViewport(0, cam);
      ctx.fillStyle = railThemeColor || '#38bdf8';
      ctx.beginPath();
      ctx.arc(this.cx + Math.cos(zeroMarker) * (outerR + 4), this.cy + Math.sin(zeroMarker) * (outerR + 4), 4, 0, Math.PI * 2);
      ctx.fill();

      this._drawCatchArrows(ctx, outerR, Math.PI, 1, railThemeColor || '#ffffff');
      this._drawCatchArrows(ctx, outerR, 0, 1, railThemeColor || '#ffffff');

      ctx.fillStyle = feverActive ? 'rgba(255, 209, 102, 0.22)' : 'rgba(13, 24, 42, 0.80)';
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 28 + spec.bass * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = railThemeColor || (feverActive ? '#ffd166' : 'rgba(56, 189, 248, 0.55)');
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    _renderNotes(ctx, songTime, chart, noteManager, cam) {
      const notes = noteManager.getActiveNotes(songTime, chart.approachSec);

      // 1. Connected Glowing Red / Purple Steering Rail spline per catchChainId
      let prevCatch = null;
      for (const n of notes) {
        if (n.type !== 'catch') {
          if (n.type !== 'rotate' && n.type !== 'directional') prevCatch = null;
          continue;
        }
        const u = (n.time - songTime) / chart.approachSec;
        if (u <= 1.0 && u >= -0.20) {
          const r = this._projectRadius(u);
          const scrA = CircularCoordinateSystem.worldToViewport(n.angle, cam);
          if (prevCatch && prevCatch.catchChainId && prevCatch.catchChainId === n.catchChainId) {
            const uPrev = (prevCatch.time - songTime) / chart.approachSec;
            if (uPrev <= 1.0 && uPrev >= -0.20) {
              const rPrev = this._projectRadius(uPrev);
              const scrPrev = CircularCoordinateSystem.worldToViewport(prevCatch.angle, cam);
              const isPurple = n.railColor === 'purple';
              const pxPrev = this.cx + Math.cos(scrPrev) * rPrev;
              const pyPrev = this.cy + Math.sin(scrPrev) * rPrev;
              const pxCur = this.cx + Math.cos(scrA) * r;
              const pyCur = this.cy + Math.sin(scrA) * r;

              ctx.lineCap = 'round';
              ctx.strokeStyle = isPurple ? 'rgba(168, 85, 247, 0.65)' : 'rgba(255, 71, 87, 0.65)';
              ctx.lineWidth = 12;
              ctx.beginPath();
              ctx.moveTo(pxPrev, pyPrev);
              ctx.lineTo(pxCur, pyCur);
              ctx.stroke();

              ctx.strokeStyle = isPurple ? '#f3e8ff' : '#ffe4e6';
              ctx.lineWidth = 4;
              ctx.beginPath();
              ctx.moveTo(pxPrev, pyPrev);
              ctx.lineTo(pxCur, pyCur);
              ctx.stroke();
            }
          }
          prevCatch = n;
        }
      }

      // 2. Chord golden connecting line
      for (let i = 0; i < notes.length - 1; i++) {
        const a = notes[i];
        const b = notes[i + 1];
        if (a.chordGroup && b.chordGroup && a.chordGroup === b.chordGroup) {
          const u = (a.time - songTime) / chart.approachSec;
          if (u <= 1.0 && u >= -0.12) {
            const r = this._projectRadius(u);
            const sA = CircularCoordinateSystem.worldToViewport(a.angle, cam);
            const sB = CircularCoordinateSystem.worldToViewport(b.angle, cam);
            ctx.strokeStyle = 'rgba(255, 209, 102, 0.65)';
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(this.cx + Math.cos(sA) * r, this.cy + Math.sin(sA) * r);
            ctx.lineTo(this.cx + Math.cos(sB) * r, this.cy + Math.sin(sB) * r);
            ctx.stroke();
          }
        }
      }

      // 3. Individual Notes
      for (const n of notes) {
        if (n.type === 'hold') {
          const uHead = n.holding ? 0 : (n.time - songTime) / chart.approachSec;
          const uTail = (n.endTime - songTime) / chart.approachSec;
          if (uTail > 1.0 || uHead < -0.20) continue;

          const startT = Math.max(n.holding ? songTime : n.time, songTime - chart.approachSec * 0.15);
          const clampEndT = Math.min(n.endTime, songTime + chart.approachSec);
          if (clampEndT <= startT) continue;

          const steps = 16;
          const dur = Math.max(0.05, n.holdDuration);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
          ctx.lineWidth = 11;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (let s = 0; s <= steps; s++) {
            const tS = startT + ((clampEndT - startT) * s) / steps;
            const uS = (tS - songTime) / chart.approachSec;
            const rS = this._projectRadius(uS);
            const worldA = CircularCoordinateSystem.lerpAngle(n.angle, n.endAngle, clamp((tS - n.time) / dur, 0, 1));
            const aS = CircularCoordinateSystem.worldToViewport(worldA, cam);
            const px = this.cx + Math.cos(aS) * rS;
            const py = this.cy + Math.sin(aS) * rS;
            if (s === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();

          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 3;
          ctx.stroke();

          const hWorld = CircularCoordinateSystem.lerpAngle(
            n.angle,
            n.endAngle,
            n.holding ? clamp((songTime - n.time) / dur, 0, 1) : 0
          );
          const hAng = CircularCoordinateSystem.worldToViewport(hWorld, cam);
          const hR = this._projectRadius(Math.max(0, uHead));
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(this.cx + Math.cos(hAng) * hR, this.cy + Math.sin(hAng) * hR, 10, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }

        const u = (n.time - songTime) / chart.approachSec;
        if (u > 1.0 || u < -0.22) continue;
        const fadeAlpha = u > 0.85 ? Math.max(0, (1.0 - u) / 0.15) : 1;

        if (n.type === 'rotate' || n.type === 'directional') {
          const isDirectional = n.type === 'directional';
          const dir = n.direction || 1;
          const baseCol = n.railColor === 'purple'
            ? '#a855f7'
            : (isDirectional ? (dir > 0 ? '#f59e0b' : '#a855f7') : (dir > 0 ? '#ff4757' : '#38bdf8'));
          const arrowCol = n.wrongDirDetected ? '#f43f5e' : baseCol;
          const arcR = this.ringR + (isDirectional ? 18 : 26) + Math.max(0, u) * 28;
          const baseAng = dir > 0 ? -Math.PI * 0.28 : -Math.PI * 0.72;
          const sweep = dir * (isDirectional ? 0.62 : 0.88);
          const endA = baseAng + sweep;

          ctx.save();
          ctx.globalAlpha = fadeAlpha;

          // Track background + filled rotational progress arc
          ctx.strokeStyle = 'rgba(255,255,255,0.18)';
          ctx.lineWidth = isDirectional ? 7 : 9;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, arcR, Math.min(baseAng, endA), Math.max(baseAng, endA));
          ctx.stroke();

          ctx.strokeStyle = arrowCol;
          ctx.lineWidth = isDirectional ? 7 : 9;
          ctx.beginPath();
          const progEnd = baseAng + sweep * (n.rotationProgress > 0 ? Math.max(0.25, n.rotationProgress) : 1);
          ctx.arc(this.cx, this.cy, arcR, Math.min(baseAng, progEnd), Math.max(baseAng, progEnd));
          ctx.stroke();

          const tipX = this.cx + Math.cos(endA) * arcR;
          const tipY = this.cy + Math.sin(endA) * arcR;
          ctx.translate(tipX, tipY);
          ctx.rotate(endA + (dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5));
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
          const label = dir > 0 ? 'GESER KANAN >>' : '<< GESER KIRI';
          ctx.fillText(label, this.cx, this.cy - this.ringR + 22);
          ctx.restore();
          continue;
        }

        const r = this._projectRadius(u);
        const scrAng = CircularCoordinateSystem.worldToViewport(n.angle, cam);
        const depthScale = Math.max(0.25, r / this.ringR);

        if (n.type === 'catch') {
          const px = this.cx + Math.cos(scrAng) * r;
          const py = this.cy + Math.sin(scrAng) * r;
          const isPurple = n.railColor === 'purple';
          ctx.save();
          ctx.globalAlpha = fadeAlpha;
          ctx.fillStyle = isPurple ? '#a855f7' : '#ff4757';
          ctx.strokeStyle = isPurple ? '#f3e8ff' : '#ffffff';
          ctx.lineWidth = 2.4 * depthScale;
          ctx.beginPath();
          ctx.arc(px, py, 13 * depthScale, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          continue;
        }

        const arcHalfSpan = 0.095;
        const arcThick = Math.max(5, 13 * depthScale);
        ctx.save();
        ctx.globalAlpha = fadeAlpha;

        if (n.type === 'flick') {
          ctx.strokeStyle = '#ff3b7f';
          ctx.lineWidth = arcThick + 3;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, scrAng - arcHalfSpan, scrAng + arcHalfSpan);
          ctx.stroke();

          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, scrAng - arcHalfSpan * 0.72, scrAng + arcHalfSpan * 0.72);
          ctx.stroke();
        } else {
          ctx.strokeStyle = n.chordGroup ? '#ffd166' : '#38bdf8';
          ctx.lineWidth = n.chordGroup ? arcThick + 2.5 : arcThick;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, scrAng - arcHalfSpan, scrAng + arcHalfSpan);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(2, arcThick * 0.36);
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, scrAng - arcHalfSpan * 0.85, scrAng + arcHalfSpan * 0.85);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _renderCenterMascot(ctx, songTime, bpm, spec, angularVel, feverActive) {
      if (!global.AuraMascot) return;
      const clampedTilt = clamp(angularVel * 0.10, -0.45, 0.45);
      global.AuraMascot.draw(ctx, {
        x: this.cx,
        y: this.cy,
        scale: 0.70,
        songTime,
        variant: 'rotaeno',
        mood: this.runnerMood,
        tilt: clampedTilt,
        feverActive,
        bassEnergy: spec.bass,
        bpm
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
        ctx.arc(this.cx, this.cy, this.ringR, fl.angle - 0.16, fl.angle + 0.16);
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

    _renderHudHints(ctx, songTime, duration, feverActive, gyroActive, showDebug, activeSection = 'tap') {
      const w = this.width;
      const h = this.height;
      const pct = clamp(songTime / Math.max(1, duration), 0, 1);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(0, h - 4, w, 4);
      ctx.fillStyle = feverActive ? '#ffd166' : '#05d594';
      ctx.fillRect(0, h - 4, w * pct, 4);

      // Active Section Pill (Garis Otomatis vs Isolated Turn Section vs Light Tap)
      const secMeta = activeSection === 'catch'
        ? { text: 'GARIS OTOMATIS • ARAHIN HP AJA', col: '#ff4757', bg: 'rgba(69, 10, 20, 0.78)' }
        : (activeSection === 'rotate'
          ? { text: 'GESER KANAN / KIRI • PUTAR HP', col: '#c084fc', bg: 'rgba(46, 16, 75, 0.78)' }
          : { text: 'TAP SECTION • TAP KIRI / KANAN', col: '#38bdf8', bg: 'rgba(10, 25, 47, 0.78)' });

      ctx.fillStyle = secMeta.bg;
      ctx.strokeStyle = secMeta.col;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.roundRect(this.cx - 118, 48, 236, 26, 13);
      ctx.fill();
      ctx.stroke();
      ctx.font = '800 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = secMeta.col;
      ctx.fillText(secMeta.text, this.cx, 65);

      // Calibration / Gyro Reset Pill
      ctx.fillStyle = 'rgba(13, 19, 31, 0.82)';
      ctx.strokeStyle = gyroActive ? '#05d594' : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(w - 130, 48, 114, 28, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = gyroActive ? '#05d594' : '#cbd5e1';
      ctx.fillText(gyroActive ? 'GYRO ON • RESET' : 'TOUCH / GYRO', w - 73, 66);

      // Diagnostics Pill
      ctx.fillStyle = showDebug ? 'rgba(56, 189, 248, 0.25)' : 'rgba(13, 19, 31, 0.72)';
      ctx.strokeStyle = showDebug ? '#38bdf8' : 'rgba(255,255,255,0.18)';
      ctx.beginPath();
      ctx.roundRect(w - 184, 48, 46, 28, 14);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = showDebug ? '#e0f2fe' : '#94a3b8';
      ctx.fillText('DBG', w - 161, 66);

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.textAlign = 'center';
      const bottomHint = activeSection === 'tap'
        ? 'SECTION TAP: CUKUP TAP SISI KIRI / KANAN (TANPA MIRINGIN)'
        : (activeSection === 'rotate'
          ? 'SECTION GESER: PUTAR HP KE KANAN / KIRI SESUAI PANAH UNGU'
          : 'GARIS OTOMATIS: CUKUP ARAHIN HP IKUTI GARIS MERAH KE PANAH ◀ ▶');
      ctx.fillText(bottomHint, w * 0.5, h - 14);

      if (songTime < 0) {
        ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#05d594';
        ctx.fillText(`MULAI DALAM ${Math.ceil(-songTime)}...`, this.cx, this.cy - 68);
      }
      ctx.textAlign = 'left';
    }

    _renderDiagnostics(ctx, d) {
      const boxW = 248;
      const boxH = 148;
      const bx = 12;
      const by = Math.max(54, this.height - boxH - 26);

      ctx.save();
      ctx.fillStyle = 'rgba(6, 11, 20, 0.84)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 8);
      ctx.fill();
      ctx.stroke();

      ctx.font = '600 10px monospace';
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'left';

      const lastJ = d.lastJudgment ? `${d.lastJudgment.tier} (${d.lastJudgment.dtMs}ms)` : '-';
      const nextN = d.nextNote
        ? `#${d.nextNote.id} ${d.nextNote.type} in ${d.nextNote.dtMs}ms (${d.nextNote.actualDispDeg}/${d.nextNote.requiredDeg}°)`
        : '-';

      const lines = [
        `SRC: ${d.sensorSource} @ ${d.sensorHz}Hz | ${d.fps} FPS`,
        `GYRO Z raw/proc: ${d.rawGyroZ.toFixed(2)} / ${d.processedGyroZ.toFixed(2)} rad/s`,
        `ANG cont/norm: ${d.continuousAngleDeg.toFixed(1)}° / ${d.normalizedAngleDeg.toFixed(1)}°`,
        `REF/GRAV: ${d.referenceAngleDeg.toFixed(1)}° / ${d.gravityAngleDeg.toFixed(1)}°`,
        `VEL/DIR: ${d.angularVelocityDegSec.toFixed(0)}°/s (${d.rotationDirection})`,
        `CLK raw/eff: ${d.audioTimeSec.toFixed(2)}s / ${d.effectiveTimeSec.toFixed(2)}s`,
        `NEXT: ${nextN}`,
        `LAST: ${lastJ}`
      ];
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], bx + 8, by + 16 + i * 16);
      }
      ctx.restore();
    }
  }

  /**
   * Public RotaenoEngine orchestrator matching AuraBeat's engine lifecycle interface.
   */
  class RotaenoEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.sound = opts.soundEngine;
      this.noFail = Boolean(opts.noFail);
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});
      this.showDebug = Boolean(opts.debugOverlay);

      this.calibration = new CalibrationManager({
        sensitivity: Number(opts.gyroSensitivity) || 1.0,
        audioOffsetMs: 0,
        inputOffsetMs: 0
      });
      this.motionProcessor = new MotionProcessor(this.calibration);
      this.rotation = new RotationController(this.calibration);
      this.timing = new AudioTimingEngine(this.calibration, () => this.sound.getSongTime());
      this.chart = new ChartEngine(opts.chart, opts.noteSpeed || 1.0);
      this.judgment = new JudgmentEngine({
        ...this.chart.timingWindows,
        noFail: this.noFail
      });
      this.noteManager = new NoteManager(this.chart);
      this.interactions = new NoteInteractionHandler(this.chart, this.noteManager, this.judgment);
      this.sensorManager = new SensorManager(this.motionProcessor);
      this.renderer = new GameplayRenderer(this.canvas, { coverUrl: opts.coverUrl });

      this.activeTouches = new Map();
      this.touchState = { activeSideHold: [0, 0] };
      this.keysDown = new Set();
      this._mouseSide = null;
      this._lastHudEmitMs = 0;

      this.running = false;
      this.paused = false;
      this.finished = false;
      this.rafId = null;

      this._onResize = () => this.renderer.resize();
      this._onTouchStart = this._handleTouchStart.bind(this);
      this._onTouchMove = this._handleTouchMove.bind(this);
      this._onTouchEnd = this._handleTouchEnd.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onMouseUp = this._handleMouseUp.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
      this._loop = this._tick.bind(this);
    }

    start() {
      this.renderer.resize();
      this.renderer.resetVisuals();
      this.motionProcessor.reset();
      this.calibration.startCalibration(4);
      this.rotation.reset(0);
      this.timing.reset();
      this.judgment.reset();
      this.noteManager.reset(this.chart);
      this.interactions.reset(this.chart);
      this.activeTouches.clear();
      this.touchState.activeSideHold = [0, 0];

      window.addEventListener('resize', this._onResize);
      this.canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
      this.canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
      this.canvas.addEventListener('touchend', this._onTouchEnd, { passive: false });
      this.canvas.addEventListener('touchcancel', this._onTouchEnd, { passive: false });
      this.canvas.addEventListener('mousedown', this._onMouseDown);
      window.addEventListener('mouseup', this._onMouseUp);
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);

      this.sensorManager.requestPermissionOnGesture();
      this.sensorManager.start();

      this.running = true;
      this.paused = false;
      this.finished = false;
      this.sound.startSong(this.sound.currentBuffer, 2.0);
      this._emitHud();
      this.rafId = requestAnimationFrame(this._loop);
    }

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this.timing.pause();
      this.sensorManager.pause();
      this.activeTouches.clear();
      this.touchState.activeSideHold = [0, 0];
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this.timing.resume();
      this.sensorManager.resume();
      this.sound.resumeSong();
      this.rafId = requestAnimationFrame(this._loop);
    }

    destroy() {
      this.running = false;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.sensorManager.stop();
      window.removeEventListener('resize', this._onResize);
      this.canvas.removeEventListener('touchstart', this._onTouchStart);
      this.canvas.removeEventListener('touchmove', this._onTouchMove);
      this.canvas.removeEventListener('touchend', this._onTouchEnd);
      this.canvas.removeEventListener('touchcancel', this._onTouchEnd);
      this.canvas.removeEventListener('mousedown', this._onMouseDown);
      window.removeEventListener('mouseup', this._onMouseUp);
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      this.sound.stopSong();
    }

    recalibrateGyro() {
      const snap = this.motionProcessor.getSnapshot();
      this.calibration.startCalibration(3);
      this.motionProcessor.reset();
      this.rotation.resetSensorOffset(true);
      this.renderer.pushCenterBanner('GYRO RESET!', '#38bdf8');
      return snap;
    }

    _processJudgmentEvents(events) {
      if (!events || events.length === 0) return;
      let changed = false;
      for (const ev of events) {
        changed = true;
        this.renderer.emitJudgmentEffect(ev, this.judgment.combo);
        if (ev.tier === 'TICK') {
          this.sound.playSfx('sliderTick', 0.65);
        } else if (ev.tier === JUDGMENT_TIERS.MISS) {
          // Mild miss visual feedback handled by renderer
        } else {
          if (ev.noteType === 'catch') this.sound.playSfx('sliderTick', 0.8);
          else if (ev.noteType === 'rotate' || ev.noteType === 'directional' || ev.noteType === 'flick') this.sound.playSfx('spinTick', 0.9);
          else this.sound.playSfx(ev.tier === JUDGMENT_TIERS.PERFECT ? 'dashAir' : 'hitGood', 0.78);
        }
      }
      if (changed) {
        this._emitHud();
        if (this.judgment.failed && !this.finished) {
          this._finishSong();
        }
      }
    }

    _handleControlPillTap(lx, ly) {
      const w = this.renderer.width;
      if (ly >= 44 && ly <= 84) {
        if (lx >= w - 134 && lx <= w - 12) {
          this.recalibrateGyro();
          return true;
        }
        if (lx >= w - 190 && lx <= w - 136) {
          this.showDebug = !this.showDebug;
          return true;
        }
      }
      return false;
    }

    _handleTouchStart(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      this.sensorManager.requestPermissionOnGesture();

      const rect = this.canvas.getBoundingClientRect();
      const songTime = this.timing.effectiveTimeSec;

      for (const t of e.changedTouches) {
        const lx = t.clientX - rect.left;
        const ly = t.clientY - rect.top;
        if (this._handleControlPillTap(lx, ly)) continue;

        const sideIdx = lx < this.renderer.width * 0.5 ? 0 : 1;
        this.renderer.sideFlash[sideIdx] = 1;
        this.touchState.activeSideHold[sideIdx]++;

        const res = this.interactions.handleTap(songTime, sideIdx, this.rotation);
        if (res.event) {
          if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.vibrate === 'function') {
            global.AuraBeatAndroid.vibrate(11);
          }
          this._processJudgmentEvents([res.event]);
        }

        this.activeTouches.set(t.identifier, {
          sideIdx,
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          startMs: performance.now(),
          armedFlick: res.armedFlick
        });
      }
    }

    _handleTouchMove(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      const songTime = this.timing.effectiveTimeSec;
      const nowMs = performance.now();

      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (!st) continue;
        const dx = t.clientX - st.lastX;
        st.lastX = t.clientX;

        const totalDx = t.clientX - st.startX;
        const totalDy = t.clientY - st.startY;
        const dist = Math.hypot(totalDx, totalDy);

        if (!this.sensorManager.hasHardwareSensor && dist > 8) {
          const deltaRad = (dx / Math.max(180, this.renderer.width * 0.42)) * Math.PI * 1.15 * this.calibration.sensitivity;
          this.rotation.applyManualDelta(deltaRad, songTime);
        }

        if (st.armedFlick && !st.armedFlick.judged && dist >= 14) {
          const elapsed = Math.max(0.016, (nowMs - st.startMs) / 1000);
          const ev = this.interactions.handleFlick(
            st.armedFlick,
            songTime,
            { distPx: dist, speedPxSec: dist / elapsed, dx: totalDx },
            this.rotation
          );
          if (ev) {
            st.armedFlick = null;
            this._processJudgmentEvents([ev]);
          }
        }
      }
    }

    _handleTouchEnd(e) {
      e.preventDefault();
      const songTime = this.timing.effectiveTimeSec;
      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (st) {
          if (st.armedFlick && !st.armedFlick.judged) {
            const dist = Math.hypot(t.clientX - st.startX, t.clientY - st.startY);
            const elapsed = Math.max(0.02, (performance.now() - st.startMs) / 1000);
            const ev = this.interactions.handleFlick(
              st.armedFlick,
              songTime,
              { distPx: dist, speedPxSec: dist / elapsed, dx: t.clientX - st.startX },
              this.rotation
            );
            if (ev) this._processJudgmentEvents([ev]);
          }
          this.touchState.activeSideHold[st.sideIdx] = Math.max(0, this.touchState.activeSideHold[st.sideIdx] - 1);
          this.activeTouches.delete(t.identifier);
        }
      }
    }

    _handleMouseDown(e) {
      if (!this.running || this.paused || this.finished) return;
      const rect = this.canvas.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      if (this._handleControlPillTap(lx, ly)) return;

      const sideIdx = lx < this.renderer.width * 0.5 ? 0 : 1;
      this._mouseSide = sideIdx;
      this.renderer.sideFlash[sideIdx] = 1;
      this.touchState.activeSideHold[sideIdx]++;

      const res = this.interactions.handleTap(this.timing.effectiveTimeSec, sideIdx, this.rotation, { immediateFlick: true });
      if (res.event) this._processJudgmentEvents([res.event]);
    }

    _handleMouseUp() {
      if (this._mouseSide !== null && this._mouseSide !== undefined) {
        this.touchState.activeSideHold[this._mouseSide] = Math.max(0, this.touchState.activeSideHold[this._mouseSide] - 1);
        this._mouseSide = null;
      }
    }

    _handleKeyDown(e) {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onPause();
        return;
      }
      if (e.code === 'F3') {
        e.preventDefault();
        this.showDebug = !this.showDebug;
        return;
      }
      if (!this.running || this.paused || this.finished) return;

      this.keysDown.add(e.code);
      if (e.code === 'KeyF' || e.code === 'KeyD') {
        this.renderer.sideFlash[0] = 1;
        this.touchState.activeSideHold[0]++;
        const res = this.interactions.handleTap(this.timing.effectiveTimeSec, 0, this.rotation, { immediateFlick: true });
        if (res.event) this._processJudgmentEvents([res.event]);
      } else if (e.code === 'KeyJ' || e.code === 'KeyK') {
        this.renderer.sideFlash[1] = 1;
        this.touchState.activeSideHold[1]++;
        const res = this.interactions.handleTap(this.timing.effectiveTimeSec, 1, this.rotation, { immediateFlick: true });
        if (res.event) this._processJudgmentEvents([res.event]);
      }
    }

    _handleKeyUp(e) {
      if (!this.keysDown.has(e.code)) return;
      this.keysDown.delete(e.code);
      if (e.code === 'KeyF' || e.code === 'KeyD') {
        this.touchState.activeSideHold[0] = Math.max(0, this.touchState.activeSideHold[0] - 1);
      } else if (e.code === 'KeyJ' || e.code === 'KeyK') {
        this.touchState.activeSideHold[1] = Math.max(0, this.touchState.activeSideHold[1] - 1);
      }
    }

    _emitHud() {
      this._lastHudEmitMs = performance.now();
      const summary = this.judgment.getResultSummary('rotaeno');
      this.onHudUpdate({
        score: summary.score,
        combo: this.judgment.combo,
        maxCombo: summary.maxCombo,
        accuracy: summary.accuracy,
        hp: summary.hp,
        maxHp: summary.maxHp,
        fever: summary.fever,
        feverActive: summary.feverActive,
        perfect: summary.perfect,
        great: summary.great,
        good: summary.good,
        miss: summary.miss
      });
    }

    _finishSong() {
      if (this.finished) return;
      this.finished = true;
      this.running = false;
      this.sensorManager.stop();
      this.sound.stopSong();
      this.onFinish(this.judgment.getResultSummary('rotaeno'));
    }

    _tick(nowMs) {
      if (!this.running || this.paused || this.finished) return;

      const tickInfo = this.timing.tick(nowMs);
      const dt = tickInfo.dt;
      const songTime = tickInfo.effectiveTimeSec;

      this.sensorManager.poll(nowMs);

      if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) {
        this.rotation.applyKeyboardSteer(-1, dt, songTime);
      }
      if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) {
        this.rotation.applyKeyboardSteer(1, dt, songTime);
      }

      const motionSnap = this.motionProcessor.getSnapshot();
      this.rotation.update(dt, songTime, motionSnap);

      if (this.judgment.feverActive) {
        this.judgment.updateFever(dt);
        if (nowMs - this._lastHudEmitMs > 120) this._emitHud();
      }

      const events = this.interactions.update(songTime, dt, this.rotation, this.touchState);
      this._processJudgmentEvents(events);
      if (this.finished) return;

      if (this.noteManager.allCompleted(songTime, this.chart.duration)) {
        this._finishSong();
        return;
      }

      const diag = this.showDebug
        ? GameplayDiagnostics.capture({
          motionProcessor: this.motionProcessor,
          calibration: this.calibration,
          rotationController: this.rotation,
          timingEngine: this.timing,
          noteManager: this.noteManager,
          judgmentEngine: this.judgment
        })
        : null;

      this.renderer.render({
        dt,
        songTime,
        chart: this.chart,
        rotationController: this.rotation,
        noteManager: this.noteManager,
        judgmentEngine: this.judgment,
        soundEngine: this.sound,
        diagnostics: diag,
        showDebug: this.showDebug,
        gyroActive: this.sensorManager.hasHardwareSensor
      });

      this.rafId = requestAnimationFrame(this._loop);
    }
  }

  global.RotaenoEngine = RotaenoEngine;
})(window);
