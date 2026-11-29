/**
 * AuraBeat Rotaeno Core Engine Architecture (UMD: Browser + Node.js)
 * Modular rotation-driven rhythm gameplay subsystems:
 *  - CircularCoordinateSystem (Phase 2)
 *  - CalibrationManager & MotionProcessor & RotationController (Phase 3)
 *  - AudioTimingEngine (Phase 8)
 *  - ChartEngine (Phase 6)
 *  - JudgmentEngine (Phase 7)
 *  - NoteManager & NoteInteractionHandler (Phase 4)
 *  - GameplayDiagnostics (Phase 11)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RotaenoCore = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TWO_PI = Math.PI * 2;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  const NOTE_TYPES = Object.freeze([
    'tap',
    'catch',
    'rotate',
    'directional',
    'hold',
    'flick',
    'special'
  ]);

  const JUDGMENT_TIERS = Object.freeze({
    PERFECT: 'PERFECT',
    GREAT: 'GREAT',
    GOOD: 'GOOD',
    MISS: 'MISS'
  });

  const DEFAULT_TIMING_WINDOWS = Object.freeze({
    perfectMs: 45,
    greatMs: 85,
    goodMs: 130,
    missMs: 170
  });

  function clamp(v, min, max) {
    if (!Number.isFinite(v)) return min;
    return v < min ? min : (v > max ? max : v);
  }

  /**
   * Circular 360-degree coordinate system independent of screen pixel geometry.
   * Uses unified world-to-viewport transform: viewportAngle = wrapPi(worldAngle - cameraAngle).
   */
  const CircularCoordinateSystem = Object.freeze({
    TWO_PI,
    DEG2RAD,
    RAD2DEG,
    LEFT_ZONE_RAD: Math.PI,
    RIGHT_ZONE_RAD: 0,

    /** Normalize radians into [0, 2*PI). */
    normalizeRad(rad) {
      if (!Number.isFinite(rad)) return 0;
      const m = rad % TWO_PI;
      const r = m < 0 ? m + TWO_PI : m;
      return r >= TWO_PI - 1e-12 ? 0 : r;
    },

    /** Normalize degrees into [0, 360). */
    normalizeDeg(deg) {
      if (!Number.isFinite(deg)) return 0;
      const m = deg % 360;
      const r = m < 0 ? m + 360 : m;
      return r >= 360 - 1e-9 ? 0 : r;
    },

    /** Wrap radians into (-PI, PI]. */
    wrapPi(rad) {
      if (!Number.isFinite(rad)) return 0;
      let x = CircularCoordinateSystem.normalizeRad(rad);
      if (x > Math.PI) x -= TWO_PI;
      return x;
    },

    /** Signed shortest angular difference from `fromRad` to `toRad` in (-PI, PI]. */
    shortestAngleDiff(fromRad, toRad) {
      return CircularCoordinateSystem.wrapPi(toRad - fromRad);
    },

    /** Unsigned shortest angular distance in [0, PI]. */
    angularDistance(aRad, bRad) {
      return Math.abs(CircularCoordinateSystem.wrapPi(bRad - aRad));
    },

    /** Return rotation direction: +1 (CW/+angle), -1 (CCW/-angle), or 0. */
    directionOf(deltaRad, epsilon = 1e-4) {
      if (!Number.isFinite(deltaRad) || Math.abs(deltaRad) <= epsilon) return 0;
      return deltaRad > 0 ? 1 : -1;
    },

    /** Compute continuous unwrapped step between two wrapped/normalized angles. */
    unwrapDelta(prevRad, nextRad) {
      return CircularCoordinateSystem.wrapPi(nextRad - prevRad);
    },

    /** Interpolate along the shortest circular path. */
    lerpAngle(fromRad, toRad, t) {
      return fromRad + CircularCoordinateSystem.shortestAngleDiff(fromRad, toRad) * clamp(t, 0, 1);
    },

    /** Transform world angular coordinate to viewport coordinate relative to camera rotation. */
    worldToViewport(worldAngleRad, cameraContinuousRad) {
      return CircularCoordinateSystem.wrapPi(worldAngleRad - (cameraContinuousRad || 0));
    },

    /** Transform viewport angular coordinate back to normalized world coordinate [0, 2*PI). */
    viewportToWorld(viewportAngleRad, cameraContinuousRad) {
      return CircularCoordinateSystem.normalizeRad(viewportAngleRad + (cameraContinuousRad || 0));
    },

    /** Measure distance of a viewport angle to Left (PI) and Right (0) judgment centers. */
    distanceToActiveZones(viewportAngleRad) {
      const distLeft = CircularCoordinateSystem.angularDistance(viewportAngleRad, Math.PI);
      const distRight = CircularCoordinateSystem.angularDistance(viewportAngleRad, 0);
      if (distLeft <= distRight) {
        return {
          side: 'left',
          centerRad: Math.PI,
          distRad: distLeft,
          offsetRad: CircularCoordinateSystem.shortestAngleDiff(Math.PI, viewportAngleRad)
        };
      }
      return {
        side: 'right',
        centerRad: 0,
        distRad: distRight,
        offsetRad: CircularCoordinateSystem.shortestAngleDiff(0, viewportAngleRad)
      };
    }
  });

  /**
   * Manages gravity vector resting calibration, mid-song recalibration,
   * sensitivity, and audio/input latency offsets.
   */
  class CalibrationManager {
    constructor(opts = {}) {
      this.sensitivity = clamp(Number(opts.sensitivity) || 1.0, 0.4, 3.0);
      this.audioOffsetSec = (Number(opts.audioOffsetMs) || 0) / 1000;
      this.inputOffsetSec = (Number(opts.inputOffsetMs) || 0) / 1000;
      this.samplesRequired = Math.max(1, Number(opts.samplesRequired) || 4);

      this.isCalibrated = false;
      this.refGx = 0;
      this.refGy = 9.81;
      this.referenceContinuousRad = 0;
      this._sumX = 0;
      this._sumY = 0;
      this._sampleCount = 0;
    }

    setSensitivity(val) {
      this.sensitivity = clamp(Number(val) || 1.0, 0.4, 3.0);
    }

    setOffsets(audioOffsetMs, inputOffsetMs) {
      if (Number.isFinite(audioOffsetMs)) this.audioOffsetSec = audioOffsetMs / 1000;
      if (Number.isFinite(inputOffsetMs)) this.inputOffsetSec = inputOffsetMs / 1000;
    }

    getEffectiveSongTime(rawAudioTimeSec) {
      return rawAudioTimeSec - this.audioOffsetSec - this.inputOffsetSec;
    }

    startCalibration(samplesRequired = this.samplesRequired) {
      this.samplesRequired = Math.max(1, samplesRequired);
      this.isCalibrated = false;
      this._sumX = 0;
      this._sumY = 0;
      this._sampleCount = 0;
    }

    /**
     * Feed gravity vector sample during initial resting calibration.
     * Returns true once calibration locks.
     */
    feedGravitySample(gx, gy) {
      if (this.isCalibrated) return true;
      const mag = Math.hypot(gx || 0, gy || 0);
      if (!Number.isFinite(mag) || mag < 1.5) return false;
      this._sumX += gx;
      this._sumY += gy;
      this._sampleCount += 1;
      if (this._sampleCount >= this.samplesRequired) {
        const ax = this._sumX / this._sampleCount;
        const ay = this._sumY / this._sampleCount;
        const norm = Math.hypot(ax, ay) || 1;
        this.refGx = (ax / norm) * 9.81;
        this.refGy = (ay / norm) * 9.81;
        this.isCalibrated = true;
      }
      return this.isCalibrated;
    }

    /** Instantly recalibrate baseline at any physical holding orientation. */
    recalibrate(gx, gy, currentContinuousRad = 0) {
      const mag = Math.hypot(gx || 0, gy || 0);
      if (Number.isFinite(mag) && mag >= 1.5) {
        this.refGx = (gx / mag) * 9.81;
        this.refGy = (gy / mag) * 9.81;
        this.isCalibrated = true;
      } else {
        this.startCalibration(this.samplesRequired);
      }
      this.referenceContinuousRad = Number.isFinite(currentContinuousRad) ? currentContinuousRad : 0;
    }

    /**
     * Orientation-invariant 2D signed angle from resting gravity vector to current vector.
     * Supports arbitrary starting orientations (0, 45, 135, upside-down).
     */
    computeRelativeGravityAngle(gx, gy) {
      if (!this.isCalibrated) return 0;
      const mag = Math.hypot(gx || 0, gy || 0);
      if (!Number.isFinite(mag) || mag < 1.5) return 0;
      const cross = this.refGx * gy - this.refGy * gx;
      const dot = this.refGx * gx + this.refGy * gy;
      return Math.atan2(cross, dot);
    }
  }

  /**
   * Sensor processing pipeline:
   *  - Gyro + gravity complementary fusion with jump clamping
   *  - Adaptive stationary deadzone rejecting micro-tremor
   *  - Stationary gyro bias / drift learning
   *  - Stale/dropout safety handling
   */
  class MotionProcessor {
    constructor(calibrationManager, opts = {}) {
      this.calibration = calibrationManager;
      this.baseDeadzone = Number.isFinite(opts.baseDeadzone) ? opts.baseDeadzone : 0.045;
      this.maxDeadzone = Number.isFinite(opts.maxDeadzone) ? opts.maxDeadzone : 0.11;
      this.biasLearnThresh = Number.isFinite(opts.biasLearnThresh) ? opts.biasLearnThresh : 0.14;
      this.staleTimeoutMs = Number.isFinite(opts.staleTimeoutMs) ? opts.staleTimeoutMs : 450;

      this.reset();
    }

    reset() {
      this.rawGyroZ = 0;
      this.processedGyroZ = 0;
      this.gyroBias = 0;
      this.noiseRms = 0;
      this.adaptiveDeadzone = this.baseDeadzone;
      this.rawGravityAngle = 0;
      this.unwrappedGravityAngle = 0;
      this.hasPrevGravity = false;
      this.prevWrappedGravity = 0;

      this.fusedContinuousAngle = 0;
      this.stationaryTimer = 0;
      this.lastSampleMs = 0;
      this.sampleHz = 0;
      this.sensorSource = 'none';
      this.hasGravity = false;
      this.hasGyro = false;
    }

    /**
     * Process an incoming IMU/motion sample.
     * sample: { gx, gy, gz, gyroZ, dtSec, timestampMs, source }
     */
    processSample(sample = {}) {
      const source = sample.source || 'devicemotion';
      this.sensorSource = source;

      const nowMs = Number.isFinite(sample.timestampMs) ? sample.timestampMs : 0;
      let dt = Number.isFinite(sample.dtSec) ? sample.dtSec : 0;
      if (dt <= 0 && nowMs > 0 && this.lastSampleMs > 0) {
        dt = (nowMs - this.lastSampleMs) / 1000;
      }
      dt = clamp(dt || (1 / 60), 0.001, 0.06);

      if (nowMs > 0 && this.lastSampleMs > 0 && nowMs > this.lastSampleMs) {
        const instHz = clamp(1000 / (nowMs - this.lastSampleMs), 5, 500);
        this.sampleHz = this.sampleHz > 0 ? (this.sampleHz * 0.85 + instHz * 0.15) : instHz;
      }
      if (nowMs > 0) this.lastSampleMs = nowMs;

      const hasGrav = Number.isFinite(sample.gx) && Number.isFinite(sample.gy) &&
        Math.hypot(sample.gx, sample.gy) >= 1.5;
      const hasGyro = Number.isFinite(sample.gyroZ);

      this.hasGravity = hasGrav;
      this.hasGyro = hasGyro;

      if (hasGrav && !this.calibration.isCalibrated) {
        this.calibration.feedGravitySample(sample.gx, sample.gy);
        if (!this.calibration.isCalibrated) {
          return this.getSnapshot();
        }
      }

      // Compute continuous unwrapped gravity angle relative to calibrated rest pose
      let gravStep = 0;
      if (hasGrav && this.calibration.isCalibrated) {
        const wrappedG = this.calibration.computeRelativeGravityAngle(sample.gx, sample.gy);
        this.rawGravityAngle = wrappedG;
        if (!this.hasPrevGravity) {
          this.prevWrappedGravity = wrappedG;
          this.unwrappedGravityAngle = wrappedG;
          this.hasPrevGravity = true;
        } else {
          gravStep = CircularCoordinateSystem.unwrapDelta(this.prevWrappedGravity, wrappedG);
          this.prevWrappedGravity = wrappedG;
          this.unwrappedGravityAngle += gravStep;
        }
      }

      // Gyroscope bias & adaptive deadzone filtering
      const rawGyro = hasGyro ? clamp(sample.gyroZ, -25, 25) : 0;
      this.rawGyroZ = rawGyro;

      const unbiasedGyro = hasGyro ? (rawGyro - this.gyroBias) : 0;
      const gravVel = hasGrav ? (gravStep / dt) : 0;
      const isQuiet = hasGyro
        ? (Math.abs(unbiasedGyro) < this.biasLearnThresh && (!hasGrav || Math.abs(gravVel) < 0.25))
        : (hasGrav && Math.abs(gravVel) < 0.12);

      if (isQuiet) {
        this.stationaryTimer += dt;
        // Estimate short-window noise floor while device rests
        this.noiseRms = this.noiseRms * 0.9 + Math.abs(unbiasedGyro) * 0.1;
        this.adaptiveDeadzone = clamp(this.baseDeadzone + this.noiseRms * 1.4, this.baseDeadzone, this.maxDeadzone);
        if (hasGyro && this.stationaryTimer >= 0.22) {
          this.gyroBias += (rawGyro - this.gyroBias) * 0.04;
        }
      } else {
        this.stationaryTimer = 0;
        // Relax deadzone slightly when moving intentionally so subtle turns stay responsive
        this.adaptiveDeadzone = this.baseDeadzone;
      }

      // Apply smooth soft-knee deadzone above noise floor
      let filteredVel = 0;
      if (hasGyro) {
        const mag = Math.abs(unbiasedGyro);
        if (mag > this.adaptiveDeadzone) {
          const excess = mag - this.adaptiveDeadzone;
          filteredVel = Math.sign(unbiasedGyro) * (excess + this.adaptiveDeadzone * 0.15);
        }
      } else if (hasGrav && Math.abs(gravVel) > this.adaptiveDeadzone) {
        filteredVel = gravVel;
      }

      this.processedGyroZ = filteredVel;

      // Complementary fusion in continuous unwrapped space
      if (hasGyro) {
        this.fusedContinuousAngle += filteredVel * dt;
        if (hasGrav && this.calibration.isCalibrated) {
          const error = this.unwrappedGravityAngle - this.fusedContinuousAngle;
          const alpha = Math.abs(filteredVel) > 0.2 ? 0.04 : 0.12;
          const maxCorrection = 4.5 * dt;
          this.fusedContinuousAngle += clamp(error * alpha, -maxCorrection, maxCorrection);
        }
      } else if (hasGrav && this.calibration.isCalibrated) {
        const error = this.unwrappedGravityAngle - this.fusedContinuousAngle;
        const maxCorrection = 14 * dt;
        this.fusedContinuousAngle += clamp(error * 0.35, -maxCorrection, maxCorrection);
      }

      return this.getSnapshot();
    }

    /** Recalibrate zero orientation without resetting bias learning. */
    recalibrate(gx, gy) {
      this.calibration.recalibrate(gx, gy, this.fusedContinuousAngle);
      this.rawGravityAngle = 0;
      this.unwrappedGravityAngle = 0;
      this.prevWrappedGravity = 0;
      this.hasPrevGravity = false;
      this.fusedContinuousAngle = 0;
      this.processedGyroZ = 0;
    }

    isSensorStale(nowMs) {
      if (this.lastSampleMs <= 0) return true;
      return (nowMs - this.lastSampleMs) > this.staleTimeoutMs;
    }

    handleDropout() {
      this.rawGyroZ = 0;
      this.processedGyroZ = 0;
    }

    getSnapshot() {
      return {
        rawGyroZ: this.rawGyroZ,
        gyroBias: this.gyroBias,
        processedGyroZ: this.processedGyroZ,
        adaptiveDeadzone: this.adaptiveDeadzone,
        rawGravityAngle: this.rawGravityAngle,
        unwrappedGravityAngle: this.unwrappedGravityAngle,
        fusedContinuousAngle: this.fusedContinuousAngle,
        sampleHz: this.sampleHz,
        sensorSource: this.sensorSource,
        isCalibrated: this.calibration.isCalibrated
      };
    }
  }

  /**
   * Maintains continuous unwrapped rotational state, normalized [0, 2*PI) state,
   * smoothed frame-rate invariant camera angle, angular velocity, direction, and a
   * rolling displacement history buffer for sustained rotation & reversal checks.
   */
  class RotationController {
    constructor(calibrationManager, opts = {}) {
      this.calibration = calibrationManager;
      this.cameraStiffness = Number.isFinite(opts.cameraStiffness) ? opts.cameraStiffness : 24;
      this.maxStepRadPerSec = Number.isFinite(opts.maxStepRadPerSec) ? opts.maxStepRadPerSec : 22;
      this.historyRetentionSec = Number.isFinite(opts.historyRetentionSec) ? opts.historyRetentionSec : 1.0;
      this.keySpeedRadSec = Number.isFinite(opts.keySpeedRadSec) ? opts.keySpeedRadSec : 3.4;

      this.reset(0);
    }

    reset(initialRad = 0) {
      this.continuousAngleRad = initialRad;
      this.normalizedAngleRad = CircularCoordinateSystem.normalizeRad(initialRad);
      this.cameraAngleRad = initialRad;
      this.targetAngleRad = initialRad;
      this.sensorAngleOffset = 0;
      this.manualAngleOffset = initialRad;
      this.angularVelocity = 0;
      this.rotationDirection = 0;
      this.lastInputTime = 0;
      this.history = [];
    }

    _recordHistory(timeSec) {
      const t = Number.isFinite(timeSec) ? timeSec : 0;
      this.history.push({
        t,
        angle: this.cameraAngleRad,
        continuousAngle: this.continuousAngleRad,
        velocity: this.angularVelocity
      });
      const cutoff = t - this.historyRetentionSec;
      while (this.history.length > 2 && this.history[0].t < cutoff) {
        this.history.shift();
      }
      // Also guard against unsorted time anomalies (e.g. jump backward on restart)
      if (this.history.length > 2 && this.history[this.history.length - 2].t > t + 0.5) {
        this.history = [this.history[this.history.length - 1]];
      }
    }

    /** Advance rotational state smoothly at any frame rate (30/60/120fps invariant). */
    update(dtSec, songTimeSec, motionSnapshot = null) {
      const dt = clamp(dtSec || (1 / 60), 0.001, 0.05);
      const sens = this.calibration ? this.calibration.sensitivity : 1.0;

      if (motionSnapshot && Number.isFinite(motionSnapshot.fusedContinuousAngle)) {
        const scaled = motionSnapshot.fusedContinuousAngle * sens;
        const delta = clamp(scaled - this.sensorAngleOffset, -this.maxStepRadPerSec * dt, this.maxStepRadPerSec * dt);
        this.sensorAngleOffset += delta;
        if (Math.abs(delta) > 1e-4) this.lastInputTime = songTimeSec;
      }

      this.targetAngleRad = this.manualAngleOffset + this.sensorAngleOffset;
      this.continuousAngleRad = this.targetAngleRad;
      this.normalizedAngleRad = CircularCoordinateSystem.normalizeRad(this.continuousAngleRad);

      const prevCam = this.cameraAngleRad;
      const alpha = 1 - Math.exp(-this.cameraStiffness * dt);
      this.cameraAngleRad += (this.targetAngleRad - this.cameraAngleRad) * alpha;
      this.angularVelocity = (this.cameraAngleRad - prevCam) / dt;
      this.rotationDirection = Math.abs(this.angularVelocity) >= 0.06
        ? (this.angularVelocity > 0 ? 1 : -1)
        : 0;

      this._recordHistory(songTimeSec);
      return {
        continuousAngleRad: this.continuousAngleRad,
        normalizedAngleRad: this.normalizedAngleRad,
        cameraAngleRad: this.cameraAngleRad,
        angularVelocity: this.angularVelocity,
        rotationDirection: this.rotationDirection
      };
    }

    /** Apply manual delta (touch drag or test synthetic turn) continuously without angle clamps. */
    applyManualDelta(deltaRad, songTimeSec) {
      if (!Number.isFinite(deltaRad) || deltaRad === 0) return;
      this.manualAngleOffset += deltaRad;
      this.lastInputTime = songTimeSec || this.lastInputTime;
    }

    /** Drive keyboard steering (-1 CCW, 0 idle, +1 CW). */
    applyKeyboardSteer(dir, dtSec, songTimeSec) {
      if (!dir) return;
      const sens = this.calibration ? this.calibration.sensitivity : 1.0;
      const step = Math.sign(dir) * this.keySpeedRadSec * sens * clamp(dtSec, 0.001, 0.05);
      this.applyManualDelta(step, songTimeSec);
    }

    /** Zero out sensor offset on recalibration cleanly while preserving visual continuity if desired. */
    resetSensorOffset(hardSnapCamera = true) {
      this.sensorAngleOffset = 0;
      this.manualAngleOffset = 0;
      this.targetAngleRad = 0;
      this.continuousAngleRad = 0;
      this.normalizedAngleRad = 0;
      if (hardSnapCamera) {
        this.cameraAngleRad = 0;
        this.angularVelocity = 0;
        this.rotationDirection = 0;
      }
      this.history = [];
    }

    /** Net signed displacement over the trailing `windowSec` window ending at `nowTime`. */
    getDisplacementOver(windowSec, nowTime) {
      if (this.history.length < 2) return 0;
      const tEnd = Number.isFinite(nowTime) ? nowTime : this.history[this.history.length - 1].t;
      const tStart = tEnd - Math.max(0.02, windowSec);
      let startEntry = this.history[0];
      for (let i = this.history.length - 1; i >= 0; i--) {
        if (this.history[i].t <= tStart) {
          startEntry = this.history[i];
          break;
        }
        startEntry = this.history[i];
      }
      const endEntry = this.history[this.history.length - 1];
      return endEntry.angle - startEntry.angle;
    }

    /**
     * Peak contiguous displacement in `dir` (+1 or -1) within the trailing `windowSec`.
     * Useful for catching rapid CW -> CCW reversals cleanly without older motion cancelling out!
     */
    getDirectionalTravelOver(dir, windowSec, nowTime) {
      if (this.history.length < 2 || !dir) return 0;
      const tEnd = Number.isFinite(nowTime) ? nowTime : this.history[this.history.length - 1].t;
      const tStart = tEnd - Math.max(0.02, windowSec);
      let accum = 0;
      let maxRun = 0;
      for (let i = 1; i < this.history.length; i++) {
        if (this.history[i].t < tStart) continue;
        const step = this.history[i].angle - this.history[i - 1].angle;
        if (step * dir > 0) {
          accum += Math.abs(step);
          if (accum > maxRun) maxRun = accum;
        } else if (step * dir < -0.015) {
          accum = 0;
        }
      }
      return maxRun;
    }

    /** Peak angular velocity magnitude in `dir` (+1 or -1) during trailing `windowSec`. */
    getPeakVelocityInDir(dir, windowSec, nowTime) {
      if (this.history.length === 0 || !dir) return 0;
      const tEnd = Number.isFinite(nowTime) ? nowTime : this.history[this.history.length - 1].t;
      const tStart = tEnd - Math.max(0.02, windowSec);
      let peak = 0;
      for (let i = this.history.length - 1; i >= 0; i--) {
        if (this.history[i].t < tStart) break;
        const v = this.history[i].velocity * dir;
        if (v > peak) peak = v;
      }
      return peak;
    }
  }

  /**
   * Authoritative Audio Clock Synchronization (Phase 8).
   * Single timing source driving note movement, spawning, and judgment.
   */
  class AudioTimingEngine {
    constructor(calibrationManager, clockFn = null) {
      this.calibration = calibrationManager;
      this.clockFn = typeof clockFn === 'function' ? clockFn : (() => 0);
      this.reset();
    }

    reset() {
      this.rawAudioTimeSec = 0;
      this.effectiveTimeSec = 0;
      this.paused = false;
      this.lastFrameWallMs = 0;
      this.fps = 60;
    }

    setClockFn(fn) {
      if (typeof fn === 'function') this.clockFn = fn;
    }

    pause() {
      this.paused = true;
      this.lastFrameWallMs = 0;
    }

    resume() {
      this.paused = false;
      this.lastFrameWallMs = 0;
    }

    tick(nowWallMs) {
      let dt = 1 / 60;
      if (this.lastFrameWallMs > 0 && nowWallMs > this.lastFrameWallMs) {
        dt = clamp((nowWallMs - this.lastFrameWallMs) / 1000, 0.001, 0.05);
        const instFps = clamp(1 / dt, 10, 240);
        this.fps = this.fps * 0.9 + instFps * 0.1;
      }
      this.lastFrameWallMs = nowWallMs;

      this.rawAudioTimeSec = Number(this.clockFn()) || 0;
      this.effectiveTimeSec = this.calibration
        ? this.calibration.getEffectiveSongTime(this.rawAudioTimeSec)
        : this.rawAudioTimeSec;

      return {
        dt,
        rawAudioTimeSec: this.rawAudioTimeSec,
        effectiveTimeSec: this.effectiveTimeSec,
        fps: this.fps
      };
    }
  }

  /**
   * Structured deterministic Rotaeno chart normalizer and run state cloner (Phase 6).
   */
  class ChartEngine {
    constructor(rawChart = {}, noteSpeed = 1.0) {
      this.raw = rawChart || {};
      this.noteSpeed = clamp(Number(noteSpeed) || 1.0, 0.5, 2.0);
      this.bpm = Math.max(40, Number(this.raw.bpm) || 120);
      this.beatPeriod = 60 / this.bpm;
      this.beatOffset = Number(this.raw.beatOffset) || 0;
      this.duration = Math.max(5, Number(this.raw.duration) || 120);
      this.approachSec = clamp((Number(this.raw.approachSec) || 1.05) / clamp(this.noteSpeed, 0.75, 1.5), 0.45, 2.2);
      this.catchZoneDeg = Number(this.raw.catchZoneDeg) || 46;
      this.catchHalfArcRad = (this.catchZoneDeg * DEG2RAD) * 0.5;
      this.timingWindows = {
        perfectMs: Number(this.raw.perfectMs) || Number(this.raw.perfectPlusMs) || DEFAULT_TIMING_WINDOWS.perfectMs,
        greatMs: Number(this.raw.greatMs) || 85,
        goodMs: Number(this.raw.goodMs) || DEFAULT_TIMING_WINDOWS.goodMs,
        missMs: Number(this.raw.missMs) || DEFAULT_TIMING_WINDOWS.missMs
      };
      this.sections = Array.isArray(this.raw.sections) ? this.raw.sections : [];
      this.notes = this._normalizeNotes(this.raw.notes || []);
    }

    _normalizeNotes(list) {
      const normalized = [];
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (!n || !Number.isFinite(n.time)) continue;
        const type = NOTE_TYPES.includes(n.type) ? n.type : 'tap';
        const angle = CircularCoordinateSystem.normalizeRad(
          Number.isFinite(n.angle) ? n.angle : (n.side === 'left' ? Math.PI : 0)
        );
        const holdDuration = type === 'hold'
          ? Math.max(0.12, Number.isFinite(n.holdDuration) ? n.holdDuration : ((Number(n.endTime) || n.time + 0.4) - n.time))
          : 0;
        const endTime = type === 'hold' ? (n.time + holdDuration) : n.time;
        const endAngle = type === 'hold'
          ? CircularCoordinateSystem.normalizeRad(Number.isFinite(n.endAngle) ? n.endAngle : angle)
          : angle;
        const dir = Number.isFinite(n.direction)
          ? (n.direction >= 0 ? (n.direction === 0 ? 0 : 1) : -1)
          : (Number.isFinite(n.dir) ? (n.dir >= 0 ? 1 : -1) : (type === 'rotate' || type === 'directional' ? 1 : 0));

        const beatFloat = (n.time - this.beatOffset) / this.beatPeriod;
        normalized.push({
          id: Number.isFinite(n.id) ? n.id : (i + 1),
          type,
          subType: n.subType || null,
          time: n.time,
          endTime,
          holdDuration,
          beatIndex: Number.isFinite(n.beatIndex) ? n.beatIndex : Math.round(beatFloat * 4) / 4,
          subdivision: n.subdivision || 4,
          side: n.side || (Math.cos(CircularCoordinateSystem.wrapPi(angle)) <= 0 ? 'left' : 'right'),
          angle,
          endAngle,
          direction: dir,
          dir, // backward-compat alias
          requiredRotationRad: Number.isFinite(n.requiredRotationRad)
            ? Math.max(0.06, n.requiredRotationRad)
            : (type === 'rotate' ? 0.24 : (type === 'directional' ? 0.16 : 0)),
          minAngularVel: Number.isFinite(n.minAngularVel)
            ? Math.max(0.2, n.minAngularVel)
            : (type === 'rotate' ? 0.78 : (type === 'directional' ? 0.90 : 0)),
          flickDir: Number.isFinite(n.flickDir) ? n.flickDir : null,
          catchChainId: n.catchChainId || null,
          chordGroup: n.chordGroup || null,
          section: n.section || null,
          railColor: n.railColor || null,
          eventMeta: n.eventMeta || null
        });
      }
      normalized.sort((a, b) => (a.time - b.time) || (a.id - b.id));
      return normalized;
    }

    /** Produce clean independent runtime note copies for start/restart. */
    cloneForRun() {
      return this.notes.map(n => ({
        ...n,
        judged: false,
        hit: false,
        holding: false,
        holdBroken: false,
        holdAccuracySum: 0,
        holdSamples: 0,
        releaseGrace: 0,
        lastTickTime: -1,
        rotationProgress: 0,
        wrongDirDetected: false,
        hitTime: null,
        judgment: null
      }));
    }
  }

  /**
   * Configurable 4-tier Judgment Engine (PERFECT / GREAT / GOOD / MISS)
   * with duplicate-hit prevention and extensible special note registry (Phase 4F & 7).
   */
  class JudgmentEngine {
    constructor(opts = {}) {
      this.windows = {
        perfectMs: Number(opts.perfectMs) || DEFAULT_TIMING_WINDOWS.perfectMs,
        greatMs: Number(opts.greatMs) || DEFAULT_TIMING_WINDOWS.greatMs,
        goodMs: Number(opts.goodMs) || DEFAULT_TIMING_WINDOWS.goodMs,
        missMs: Number(opts.missMs) || DEFAULT_TIMING_WINDOWS.missMs
      };
      this.noFail = Boolean(opts.noFail);
      this.maxHp = Number(opts.maxHp) || 250;
      this.specialEvaluators = new Map();
      this.reset();
    }

    reset() {
      this.judgedIds = new Set();
      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.great = 0;
      this.good = 0;
      this.miss = 0;
      this.hp = this.maxHp;
      this.fever = 0;
      this.feverActive = false;
      this.feverTimeLeft = 0;
      this.failed = false;
      this.lastJudgment = null;
    }

    registerSpecialType(subType, evaluatorFn) {
      if (typeof subType === 'string' && typeof evaluatorFn === 'function') {
        this.specialEvaluators.set(subType, evaluatorFn);
      }
    }

    hasJudged(noteId) {
      return this.judgedIds.has(noteId);
    }

    classifyTiming(absDtMs, bonusBiasMs = 0) {
      const eff = Math.max(0, absDtMs - bonusBiasMs);
      if (eff <= this.windows.perfectMs) return JUDGMENT_TIERS.PERFECT;
      if (eff <= this.windows.greatMs) return JUDGMENT_TIERS.GREAT;
      if (eff <= this.windows.goodMs) return JUDGMENT_TIERS.GOOD;
      return JUDGMENT_TIERS.MISS;
    }

    /**
     * Record a final judgment for `note` once and only once.
     * Prevents duplicate scoring unconditionally.
     */
    recordJudgment(note, tier, meta = {}) {
      if (!note || note.judged || this.judgedIds.has(note.id)) {
        return null;
      }

      this.judgedIds.add(note.id);
      note.judged = true;
      note.hit = tier !== JUDGMENT_TIERS.MISS;
      note.judgment = tier;
      note.hitTime = Number.isFinite(meta.songTime) ? meta.songTime : note.time;

      if (tier === JUDGMENT_TIERS.MISS) {
        this.combo = 0;
        this.miss += 1;
        this.hp = Math.max(0, this.hp - 18);
        if (this.hp <= 0 && !this.noFail) {
          this.failed = true;
        }
      } else {
        this.combo += 1;
        if (this.combo > this.maxCombo) this.maxCombo = this.combo;

        let basePts = 150;
        let feverGain = 2.0;
        if (tier === JUDGMENT_TIERS.PERFECT) {
          this.perfect += 1;
          basePts = meta.basePts || 320;
          feverGain = 4.2;
          this.hp = Math.min(this.maxHp, this.hp + 3);
        } else if (tier === JUDGMENT_TIERS.GREAT) {
          this.great += 1;
          basePts = meta.basePts ? Math.round(meta.basePts * 0.78) : 250;
          feverGain = 3.2;
          this.hp = Math.min(this.maxHp, this.hp + 1.5);
        } else {
          this.good += 1;
          basePts = meta.basePts ? Math.round(meta.basePts * 0.5) : 160;
          feverGain = 1.8;
        }

        const feverMult = this.feverActive ? 2 : 1;
        const comboMult = 1 + Math.min(0.8, Math.floor(this.combo / 15) * 0.1);
        this.score += Math.round(basePts * comboMult * feverMult);

        if (!this.feverActive) {
          this.fever = Math.min(100, this.fever + feverGain);
          if (this.fever >= 100) {
            this.feverActive = true;
            this.feverTimeLeft = 7.5;
            this.hp = Math.min(this.maxHp, this.hp + 15);
          }
        }
      }

      const event = {
        tier,
        noteId: note.id,
        noteType: note.type,
        dtMs: Number.isFinite(meta.dtMs) ? Math.round(meta.dtMs) : 0,
        angularErrorDeg: Number.isFinite(meta.angularErrorDeg) ? Math.round(meta.angularErrorDeg * 10) / 10 : 0,
        wrongDirection: Boolean(meta.wrongDirection),
        screenAngle: Number.isFinite(meta.screenAngle) ? meta.screenAngle : 0,
        subTag: meta.subTag || '',
        timestamp: Number.isFinite(meta.songTime) ? meta.songTime : note.time
      };
      this.lastJudgment = event;
      return event;
    }

    /** Award intermediate tick points (e.g., hold sustain ticks) safely. */
    recordSustainTick(points = 85) {
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      const feverMult = this.feverActive ? 2 : 1;
      this.score += Math.round(points * feverMult);
    }

    updateFever(dtSec) {
      if (!this.feverActive) return false;
      this.feverTimeLeft -= dtSec;
      this.fever = Math.max(0, (this.feverTimeLeft / 7.5) * 100);
      if (this.feverTimeLeft <= 0) {
        this.feverActive = false;
        this.feverTimeLeft = 0;
        this.fever = 0;
        return true;
      }
      return false;
    }

    getAccuracy() {
      const total = this.perfect + this.great + this.good + this.miss;
      if (total === 0) return 100;
      const weighted = this.perfect + this.great * 0.75 + this.good * 0.45;
      return Math.round((weighted / total) * 1000) / 10;
    }

    getResultSummary(mode = 'rotaeno') {
      const acc = this.getAccuracy();
      let rank = 'D';
      if (!this.failed) {
        if (acc >= 98) rank = 'S+';
        else if (acc >= 94) rank = 'S';
        else if (acc >= 88) rank = 'A';
        else if (acc >= 78) rank = 'B';
        else if (acc >= 65) rank = 'C';
      }
      return {
        mode,
        score: this.score,
        maxCombo: this.maxCombo,
        accuracy: acc,
        rank,
        perfect: this.perfect,
        great: this.great,
        good: this.great + this.good, // Backward-compatible combined bucket for UI 3-column summary
        goodOnly: this.good,
        miss: this.miss,
        hp: Math.round(this.hp),
        maxHp: this.maxHp,
        fever: Math.round(this.fever),
        feverActive: this.feverActive,
        cleared: !this.failed,
        failed: this.failed
      };
    }
  }

  /**
   * Owns normalized note instances for a single run and accelerates active-window lookups.
   */
  class NoteManager {
    constructor(chartEngine) {
      this.chart = chartEngine;
      this.notes = [];
      this.cursor = 0;
      this.reset(chartEngine);
    }

    reset(chartEngine = this.chart) {
      this.chart = chartEngine;
      this.notes = chartEngine ? chartEngine.cloneForRun() : [];
      this.cursor = 0;
    }

    /** Advance cursor past completely finished old notes for O(1) scanning. */
    advanceCursor(songTime, staleMarginSec = 0.35) {
      while (this.cursor < this.notes.length) {
        const n = this.notes[this.cursor];
        const refEnd = n.type === 'hold' ? n.endTime : n.time;
        if (n.judged && refEnd < songTime - staleMarginSec) {
          this.cursor++;
        } else {
          break;
        }
      }
    }

    getActiveNotes(songTime, approachSec) {
      this.advanceCursor(songTime);
      const out = [];
      for (let i = this.cursor; i < this.notes.length; i++) {
        const n = this.notes[i];
        if (n.judged) continue;
        if (n.time - songTime > approachSec) break;
        out.push(n);
      }
      return out;
    }

    getNextUpcomingNote(songTime) {
      for (let i = this.cursor; i < this.notes.length; i++) {
        const n = this.notes[i];
        if (!n.judged && n.endTime >= songTime - 0.2) return n;
      }
      return null;
    }

    allCompleted(songTime, durationSec) {
      if (songTime > durationSec + 1.0) return true;
      return false;
    }
  }

  /**
   * Handles type-specific note interactions (tap, catch, rotate, directional, hold, flick, special)
   * strictly aligned with CircularCoordinateSystem & RotationController state.
   */
  class NoteInteractionHandler {
    constructor(chartEngine, noteManager, judgmentEngine) {
      this.chart = chartEngine;
      this.noteManager = noteManager;
      this.judgment = judgmentEngine;
      this.minFlickDistPx = 14;
      this.minFlickSpeedPxSec = 140;
      this.holdGraceSec = 0.14;
      this.holdAngleToleranceRad = 0.95; // generous thumb zone margin during curved swipe
    }

    reset(chartEngine = this.chart) {
      this.chart = chartEngine;
    }

    _sideMatchesScreenAngle(sideIdx, scrAng, wideTolerance = false) {
      // sideIdx 0 = Left (PI), 1 = Right (0)
      const tol = wideTolerance ? 0.35 : 0.22;
      if (sideIdx === 0) return Math.cos(scrAng) <= tol;
      return Math.cos(scrAng) >= -tol;
    }

    /**
     * Handle tap / mouse-down / key-hit on Left (0) or Right (1) hemisphere.
     * Returns emitted judgment event or null (and arms flick candidate if applicable).
     */
    handleTap(songTime, sideIdx, rotationController, opts = {}) {
      const windows = this.judgment.windows;
      const maxSearchSec = (windows.goodMs + 25) / 1000;
      const missSec = windows.missMs / 1000;
      const cam = rotationController.cameraAngleRad;

      let best = null;
      let bestAbs = maxSearchSec;

      const notes = this.noteManager.notes;
      for (let i = this.noteManager.cursor; i < notes.length; i++) {
        const n = notes[i];
        if (n.judged || n.holding || n.type === 'catch' || n.type === 'rotate' || n.type === 'directional') continue;

        const scrAng = CircularCoordinateSystem.worldToViewport(n.angle, cam);
        if (!this._sideMatchesScreenAngle(sideIdx, scrAng, n.section === 'tap')) continue;

        const dt = n.time - songTime;
        if (dt < -missSec) continue;
        if (dt > maxSearchSec) break;
        const absDt = Math.abs(dt);
        if (absDt < bestAbs) {
          bestAbs = absDt;
          best = { note: n, scrAng, dt };
        }
      }

      if (!best) return { matchedNote: null, event: null, armedFlick: null };

      const { note, scrAng, dt } = best;
      if (note.type === 'flick' && !opts.immediateFlick) {
        return { matchedNote: note, event: null, armedFlick: note };
      }

      if (note.type === 'special' && note.subType && this.judgment.specialEvaluators.has(note.subType)) {
        const fn = this.judgment.specialEvaluators.get(note.subType);
        const res = fn(note, {
          action: 'tap',
          songTime,
          sideIdx,
          screenAngle: scrAng,
          rotationController
        });
        if (res && res.tier) {
          const ev = this.judgment.recordJudgment(note, res.tier, {
            songTime,
            dtMs: dt * 1000,
            screenAngle: scrAng,
            subTag: res.subTag || note.subType.toUpperCase(),
            basePts: res.basePts || 350
          });
          return { matchedNote: note, event: ev, armedFlick: null };
        }
      }

      if (note.type === 'hold') {
        const absDtMs = Math.abs(dt) * 1000;
        const tier = this.judgment.classifyTiming(absDtMs);
        if (tier === JUDGMENT_TIERS.MISS) {
          const missEv = this.judgment.recordJudgment(note, JUDGMENT_TIERS.MISS, {
            songTime,
            dtMs: dt * 1000,
            screenAngle: scrAng
          });
          return { matchedNote: note, event: missEv, armedFlick: null };
        }
        note.holding = true;
        note.hit = true;
        note.releaseGrace = 0;
        const ev = {
          tier,
          noteId: note.id,
          noteType: 'hold-head',
          dtMs: Math.round(dt * 1000),
          screenAngle: scrAng,
          subTag: absDtMs > this.judgment.windows.greatMs ? (dt > 0 ? 'EARLY' : 'LATE') : '',
          timestamp: songTime
        };
        this.judgment.recordSustainTick(tier === JUDGMENT_TIERS.PERFECT ? 160 : 120);
        return { matchedNote: note, event: ev, armedFlick: null };
      }

      const absDtMs = Math.abs(dt) * 1000;
      const tier = this.judgment.classifyTiming(absDtMs);
      const subTag = tier === JUDGMENT_TIERS.GOOD ? (dt > 0 ? 'EARLY' : 'LATE') : '';
      const zoneInfo = CircularCoordinateSystem.distanceToActiveZones(scrAng);
      const ev = this.judgment.recordJudgment(note, tier, {
        songTime,
        dtMs: dt * 1000,
        angularErrorDeg: zoneInfo.distRad * RAD2DEG,
        screenAngle: scrAng,
        subTag,
        basePts: note.chordGroup ? 350 : 320
      });
      return { matchedNote: note, event: ev, armedFlick: null };
    }

    /**
     * Validate a deliberate swipe gesture for flick notes.
     * Rejects accidental micro-movements below distance & velocity thresholds.
     */
    handleFlick(note, songTime, gesture, rotationController) {
      if (!note || note.judged) return null;
      const dist = Number(gesture.distPx) || 0;
      const speed = Number(gesture.speedPxSec) || 0;
      if (dist < this.minFlickDistPx || speed < this.minFlickSpeedPxSec) {
        return null;
      }
      if (Number.isFinite(note.flickDir) && Number.isFinite(gesture.dx)) {
        // If chart specifies horizontal flick sign (-1 left, +1 right), require matching sign
        if (gesture.dx * note.flickDir < -6) {
          return this.judgment.recordJudgment(note, JUDGMENT_TIERS.MISS, {
            songTime,
            dtMs: (note.time - songTime) * 1000,
            wrongDirection: true,
            subTag: 'WRONG FLICK',
            screenAngle: CircularCoordinateSystem.worldToViewport(note.angle, rotationController.cameraAngleRad)
          });
        }
      }
      const dtMs = (note.time - songTime) * 1000;
      const tier = this.judgment.classifyTiming(Math.abs(dtMs), 10); // slight forgiveness for flick gesture build-up
      const scrAng = CircularCoordinateSystem.worldToViewport(note.angle, rotationController.cameraAngleRad);
      return this.judgment.recordJudgment(note, tier, {
        songTime,
        dtMs,
        screenAngle: scrAng,
        subTag: 'FLICK',
        basePts: 350
      });
    }

    /**
     * Per-tick deterministic evaluation of continuous/rotational notes and misses.
     * touchState: { activeSideHold: [leftCount, rightCount], pointers: Map }
     */
    update(songTime, dtSec, rotationController, touchState = { activeSideHold: [0, 0] }) {
      const events = [];
      const windows = this.judgment.windows;
      const perfectSec = windows.perfectMs / 1000;
      const greatSec = windows.greatMs / 1000;
      const goodSec = windows.goodMs / 1000;
      const missSec = windows.missMs / 1000;
      const cam = rotationController.cameraAngleRad;
      const notes = this.noteManager.notes;

      this.noteManager.advanceCursor(songTime);

      for (let i = this.noteManager.cursor; i < notes.length; i++) {
        const n = notes[i];
        if (n.judged) continue;

        if (n.time - songTime > this.chart.approachSec + 0.25) break;

        if (n.type === 'catch') {
          const scrAng = CircularCoordinateSystem.worldToViewport(n.angle, cam);
          const distLeft = CircularCoordinateSystem.angularDistance(scrAng, Math.PI);
          const distRight = CircularCoordinateSystem.angularDistance(scrAng, 0);
          const minDist = Math.min(distLeft, distRight);
          const zoneAng = distLeft <= distRight ? Math.PI : 0;
          const inZone = minDist <= this.chart.catchHalfArcRad;

          if (songTime >= n.time - 0.012 && songTime <= n.time + goodSec && inZone) {
            const ratio = minDist / Math.max(0.01, this.chart.catchHalfArcRad);
            let tier = JUDGMENT_TIERS.GOOD;
            if (ratio <= 0.55) tier = JUDGMENT_TIERS.PERFECT;
            else if (ratio <= 0.85) tier = JUDGMENT_TIERS.GREAT;

            const ev = this.judgment.recordJudgment(n, tier, {
              songTime,
              dtMs: (n.time - songTime) * 1000,
              angularErrorDeg: minDist * RAD2DEG,
              screenAngle: zoneAng,
              subTag: 'CATCH',
              basePts: 300
            });
            if (ev) events.push(ev);
            continue;
          }

          if (songTime > n.time + goodSec) {
            const ev = this.judgment.recordJudgment(n, JUDGMENT_TIERS.MISS, {
              songTime,
              dtMs: (n.time - songTime) * 1000,
              angularErrorDeg: minDist * RAD2DEG,
              screenAngle: scrAng
            });
            if (ev) events.push(ev);
          }
          continue;
        }

        if (n.type === 'rotate' || n.type === 'directional') {
          const earlyWin = n.type === 'directional' ? greatSec + 0.03 : goodSec + 0.05;
          const lateWin = n.type === 'directional' ? goodSec + 0.03 : missSec;
          if (songTime >= n.time - earlyWin && songTime <= n.time + lateWin) {
            const reqDir = n.direction || 1;
            const winSec = n.type === 'directional' ? 0.16 : 0.22;
            const dirTravel = rotationController.getDirectionalTravelOver(reqDir, winSec, songTime);
            const oppTravel = rotationController.getDirectionalTravelOver(-reqDir, winSec, songTime);
            const peakVel = rotationController.getPeakVelocityInDir(reqDir, winSec, songTime);

            n.rotationProgress = clamp(dirTravel / Math.max(0.05, n.requiredRotationRad), 0, 1);

            if (oppTravel >= n.requiredRotationRad * 1.1 && dirTravel < n.requiredRotationRad * 0.4) {
              n.wrongDirDetected = true;
            }

            // Require BOTH sustained displacement in intended direction AND minimum angular velocity
            if (dirTravel >= n.requiredRotationRad && peakVel >= n.minAngularVel) {
              const dtMs = (n.time - songTime) * 1000;
              const absDt = Math.abs(n.time - songTime);
              let tier = JUDGMENT_TIERS.GOOD;
              if (absDt <= perfectSec || (songTime >= n.time - 0.025 && absDt <= greatSec && peakVel >= n.minAngularVel * 1.25)) {
                tier = JUDGMENT_TIERS.PERFECT;
              } else if (absDt <= greatSec) {
                tier = JUDGMENT_TIERS.GREAT;
              }
              const ev = this.judgment.recordJudgment(n, tier, {
                songTime,
                dtMs,
                screenAngle: reqDir > 0 ? 0 : Math.PI,
                subTag: n.type === 'directional' ? (reqDir > 0 ? 'TWIST CW' : 'TWIST CCW') : 'ROTATE!',
                basePts: n.type === 'directional' ? 370 : 360
              });
              if (ev) events.push(ev);
              continue;
            }
          }

          if (songTime > n.time + lateWin) {
            const ev = this.judgment.recordJudgment(n, JUDGMENT_TIERS.MISS, {
              songTime,
              dtMs: (n.time - songTime) * 1000,
              wrongDirection: n.wrongDirDetected,
              subTag: n.wrongDirDetected ? 'WRONG DIR' : '',
              screenAngle: n.direction > 0 ? 0 : Math.PI
            });
            if (ev) events.push(ev);
          }
          continue;
        }

        if (n.type === 'hold') {
          if (songTime >= n.time && songTime <= n.endTime) {
            if (n.holding) {
              const prog = clamp((songTime - n.time) / Math.max(0.05, n.holdDuration), 0, 1);
              const worldTarget = CircularCoordinateSystem.lerpAngle(n.angle, n.endAngle, prog);
              const scrAng = CircularCoordinateSystem.worldToViewport(worldTarget, cam);
              const zone = CircularCoordinateSystem.distanceToActiveZones(scrAng);
              const holdingAnyTouch = (touchState.activeSideHold[0] > 0 || touchState.activeSideHold[1] > 0);
              const aligned = zone.distRad <= this.holdAngleToleranceRad;

              if (!holdingAnyTouch || !aligned) {
                n.releaseGrace += dtSec;
                if (n.releaseGrace > this.holdGraceSec) {
                  n.holding = false;
                  n.holdBroken = true;
                  const ev = this.judgment.recordJudgment(n, JUDGMENT_TIERS.MISS, {
                    songTime,
                    dtMs: 0,
                    angularErrorDeg: zone.distRad * RAD2DEG,
                    screenAngle: scrAng,
                    subTag: !holdingAnyTouch ? 'RELEASED' : 'DRIFTED'
                  });
                  if (ev) events.push(ev);
                }
              } else {
                n.releaseGrace = 0;
                n.holdAccuracySum += zone.distRad;
                n.holdSamples += 1;
                if (songTime - n.lastTickTime >= 0.12) {
                  n.lastTickTime = songTime;
                  this.judgment.recordSustainTick(85);
                  events.push({
                    tier: 'TICK',
                    noteId: n.id,
                    noteType: 'hold-tick',
                    screenAngle: scrAng,
                    timestamp: songTime
                  });
                }
              }
            } else if (songTime - n.time > missSec) {
              const scrAng = CircularCoordinateSystem.worldToViewport(n.angle, cam);
              const ev = this.judgment.recordJudgment(n, JUDGMENT_TIERS.MISS, {
                songTime,
                dtMs: (n.time - songTime) * 1000,
                screenAngle: scrAng
              });
              if (ev) events.push(ev);
            }
          } else if (songTime > n.endTime) {
            const scrEnd = CircularCoordinateSystem.worldToViewport(n.endAngle, cam);
            if (n.holding || n.hit) {
              n.holding = false;
              const avgErr = n.holdSamples > 0 ? (n.holdAccuracySum / n.holdSamples) : 0;
              const tier = avgErr <= 0.45 ? JUDGMENT_TIERS.PERFECT : JUDGMENT_TIERS.GREAT;
              const ev = this.judgment.recordJudgment(n, tier, {
                songTime,
                dtMs: 0,
                angularErrorDeg: avgErr * RAD2DEG,
                screenAngle: scrEnd,
                basePts: 240
              });
              if (ev) events.push(ev);
            } else {
              const ev = this.judgment.recordJudgment(n, JUDGMENT_TIERS.MISS, {
                songTime,
                dtMs: (n.time - songTime) * 1000,
                screenAngle: scrEnd
              });
              if (ev) events.push(ev);
            }
          }
          continue;
        }

        // Default miss expiration for tap / flick / special
        if (songTime > n.time + missSec) {
          const scrAng = CircularCoordinateSystem.worldToViewport(n.angle, cam);
          const ev = this.judgment.recordJudgment(n, JUDGMENT_TIERS.MISS, {
            songTime,
            dtMs: (n.time - songTime) * 1000,
            screenAngle: scrAng
          });
          if (ev) events.push(ev);
        }
      }

      return events;
    }
  }

  /**
   * Developer telemetry & diagnostic inspector (Phase 11).
   */
  class GameplayDiagnostics {
    static capture({
      motionProcessor,
      calibration,
      rotationController,
      timingEngine,
      noteManager,
      judgmentEngine
    }) {
      const m = motionProcessor ? motionProcessor.getSnapshot() : {};
      const songTime = timingEngine ? timingEngine.effectiveTimeSec : 0;
      const next = noteManager ? noteManager.getNextUpcomingNote(songTime) : null;
      let nextInfo = null;
      if (next) {
        const dir = next.direction || 1;
        const actualDisp = rotationController
          ? rotationController.getDirectionalTravelOver(dir, 0.22, songTime)
          : 0;
        nextInfo = {
          id: next.id,
          type: next.type,
          time: Math.round(next.time * 1000) / 1000,
          dtMs: Math.round((next.time - songTime) * 1000),
          requiredDeg: Math.round((next.requiredRotationRad || 0) * RAD2DEG * 10) / 10,
          actualDispDeg: Math.round(actualDisp * RAD2DEG * 10) / 10,
          direction: next.direction
        };
      }

      const rotDir = rotationController ? rotationController.rotationDirection : 0;
      return {
        rawGyroZ: Number(m.rawGyroZ || 0),
        gyroBias: Number(m.gyroBias || 0),
        processedGyroZ: Number(m.processedGyroZ || 0),
        gravityAngleDeg: Number(m.rawGravityAngle || 0) * RAD2DEG,
        continuousAngleDeg: Number(rotationController ? rotationController.continuousAngleRad : 0) * RAD2DEG,
        normalizedAngleDeg: Number(rotationController ? rotationController.normalizedAngleRad : 0) * RAD2DEG,
        cameraAngleDeg: Number(rotationController ? rotationController.cameraAngleRad : 0) * RAD2DEG,
        referenceAngleDeg: Number(calibration ? calibration.referenceContinuousRad : 0) * RAD2DEG,
        angularVelocityDegSec: Number(rotationController ? rotationController.angularVelocity : 0) * RAD2DEG,
        rotationDirection: rotDir > 0 ? 'CW' : (rotDir < 0 ? 'CCW' : 'IDLE'),
        sensorSource: m.sensorSource || 'none',
        sensorHz: Math.round(m.sampleHz || 0),
        fps: Math.round(timingEngine ? timingEngine.fps : 0),
        audioTimeSec: Number(timingEngine ? timingEngine.rawAudioTimeSec : 0),
        effectiveTimeSec: Number(songTime),
        lastInputTs: Number(rotationController ? rotationController.lastInputTime : 0),
        lastJudgment: judgmentEngine ? judgmentEngine.lastJudgment : null,
        nextNote: nextInfo
      };
    }
  }

  return {
    TWO_PI,
    DEG2RAD,
    RAD2DEG,
    NOTE_TYPES,
    JUDGMENT_TIERS,
    DEFAULT_TIMING_WINDOWS,
    clamp,
    CircularCoordinateSystem,
    CalibrationManager,
    MotionProcessor,
    RotationController,
    AudioTimingEngine,
    ChartEngine,
    JudgmentEngine,
    NoteManager,
    NoteInteractionHandler,
    GameplayDiagnostics
  };
}));
