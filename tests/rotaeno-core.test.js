'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const Core = require('../public/js/rotaeno-core.js');

const {
  TWO_PI,
  DEG2RAD,
  RAD2DEG,
  JUDGMENT_TIERS,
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
} = Core;

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err });
    console.error(`FAIL: ${name}\n  ${err && err.stack ? err.stack : err}`);
  }
}

function approxEqual(a, b, tol = 1e-4, msg = '') {
  assert.ok(
    Math.abs(a - b) <= tol,
    `${msg ? msg + ': ' : ''}expected ${a} to be within ${tol} of ${b}`
  );
}

// 1. Angle Normalization
test('01. Angle normalization (radians & degrees across negative & multi-turn bounds)', () => {
  approxEqual(CircularCoordinateSystem.normalizeRad(0), 0);
  approxEqual(CircularCoordinateSystem.normalizeRad(TWO_PI), 0);
  approxEqual(CircularCoordinateSystem.normalizeRad(-Math.PI / 2), Math.PI * 1.5);
  approxEqual(CircularCoordinateSystem.normalizeRad(TWO_PI * 5 + 1.25), 1.25);
  approxEqual(CircularCoordinateSystem.normalizeRad(NaN), 0);

  approxEqual(CircularCoordinateSystem.normalizeDeg(360), 0);
  approxEqual(CircularCoordinateSystem.normalizeDeg(-90), 270);
  approxEqual(CircularCoordinateSystem.normalizeDeg(725.5), 5.5);

  approxEqual(CircularCoordinateSystem.wrapPi(Math.PI), Math.PI);
  approxEqual(CircularCoordinateSystem.wrapPi(-Math.PI), Math.PI);
  approxEqual(CircularCoordinateSystem.wrapPi(Math.PI * 1.5), -Math.PI * 0.5);
});

// 2. Shortest Angular Distance
test('02. Shortest angular distance across 0 <-> 2PI seam', () => {
  const diff1 = CircularCoordinateSystem.shortestAngleDiff(350 * DEG2RAD, 10 * DEG2RAD);
  approxEqual(diff1, 20 * DEG2RAD, 1e-5, '350 -> 10 deg shortest delta');

  const diff2 = CircularCoordinateSystem.shortestAngleDiff(10 * DEG2RAD, 350 * DEG2RAD);
  approxEqual(diff2, -20 * DEG2RAD, 1e-5, '10 -> 350 deg shortest delta');

  approxEqual(CircularCoordinateSystem.angularDistance(0.1, TWO_PI - 0.1), 0.2, 1e-5);
  assert.strictEqual(CircularCoordinateSystem.directionOf(diff1), 1);
  assert.strictEqual(CircularCoordinateSystem.directionOf(diff2), -1);
  assert.strictEqual(CircularCoordinateSystem.directionOf(0), 0);
});

// 3. Continuous Angle Wrapping Without Jumps Across Full 360 Rotations
test('03. Continuous angle wrapping without jumps across multi-revolution CW/CCW turns', () => {
  const calib = new CalibrationManager({ samplesRequired: 2 });
  const proc = new MotionProcessor(calib);
  const rot = new RotationController(calib);

  // Calibrate upright (gx=0, gy=9.81)
  proc.processSample({ gx: 0, gy: 9.81, gyroZ: 0, dtSec: 1 / 60, timestampMs: 16 });
  proc.processSample({ gx: 0, gy: 9.81, gyroZ: 0, dtSec: 1 / 60, timestampMs: 32 });
  assert.strictEqual(calib.isCalibrated, true);

  // Rotate continuously 2 full revolutions (4*PI rad) using coherent gravity + gyro
  let theta = 0;
  let t = 0.1;
  const omega = Math.PI * 2; // 1 rev/sec
  const dt = 1 / 60;
  let prevCont = 0;
  let maxJump = 0;

  for (let i = 0; i < 120; i++) {
    theta += omega * dt;
    t += dt;
    // As phone turns CW by +theta from (0, 9.81), gravity vector rotates by -theta in device XY or cross(+theta)
    const gx = -Math.sin(theta) * 9.81;
    const gy = Math.cos(theta) * 9.81;
    const snap = proc.processSample({
      gx,
      gy,
      gyroZ: omega,
      dtSec: dt,
      timestampMs: 50 + i * 16.67,
      source: 'android-imu'
    });
    const state = rot.update(dt, t, snap);
    const step = Math.abs(state.continuousAngleRad - prevCont);
    if (step > maxJump) maxJump = step;
    prevCont = state.continuousAngleRad;
  }

  assert.ok(rot.continuousAngleRad > TWO_PI * 1.5, 'continuousAngleRad must exceed 1.5 turns without clamping');
  assert.ok(maxJump < 0.25, `must unwrap smoothly without seam jump (maxJump=${maxJump})`);
  assert.ok(rot.normalizedAngleRad >= 0 && rot.normalizedAngleRad < TWO_PI);

  // Also check worldToViewport / viewportToWorld round-trip
  const worldPt = 4.2;
  const vp = CircularCoordinateSystem.worldToViewport(worldPt, rot.cameraAngleRad);
  const back = CircularCoordinateSystem.viewportToWorld(vp, rot.cameraAngleRad);
  approxEqual(CircularCoordinateSystem.angularDistance(back, worldPt), 0, 1e-4);
});

// 4. Sensor Noise & Micro-Jitter Rejection
test('04. Sensor noise & micro-jitter rejection without false rotate hits', () => {
  const calib = new CalibrationManager({ samplesRequired: 2 });
  const proc = new MotionProcessor(calib);
  const rot = new RotationController(calib);

  proc.processSample({ gx: 0, gy: 9.81, gyroZ: 0, dtSec: 0.016, timestampMs: 10 });
  proc.processSample({ gx: 0, gy: 9.81, gyroZ: 0, dtSec: 0.016, timestampMs: 26 });

  const chart = new ChartEngine({
    bpm: 120,
    duration: 10,
    notes: [{ id: 1, type: 'rotate', time: 1.0, direction: 1, requiredRotationRad: 0.25, minAngularVel: 0.8 }]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const handler = new NoteInteractionHandler(chart, nm, jg);

  // Feed alternating jitter (+/-0.03 rad/s gyro + tiny gravity tremor) for 1.5s
  for (let i = 0; i < 90; i++) {
    const t = i / 60;
    const sign = i % 2 === 0 ? 1 : -1;
    const snap = proc.processSample({
      gx: sign * 0.05,
      gy: 9.81,
      gyroZ: sign * 0.03,
      dtSec: 1 / 60,
      timestampMs: 40 + i * 16.67
    });
    rot.update(1 / 60, t, snap);
    handler.update(t, 1 / 60, rot);
  }

  assert.ok(Math.abs(rot.cameraAngleRad) < 0.02, 'jitter must not drift stage angle');
  assert.strictEqual(jg.perfect + jg.great + jg.good, 0, 'jitter must never trigger rotate note hit');
  assert.strictEqual(jg.miss, 1, 'rotate note should miss cleanly without deliberate rotation');
});

// 5. Stationary Stability & Gyro Bias / Drift Correction
test('05. Stationary stability & gyro bias drift cancellation', () => {
  const calib = new CalibrationManager({ samplesRequired: 2 });
  const proc = new MotionProcessor(calib);
  const rot = new RotationController(calib);

  proc.processSample({ gx: 0, gy: 9.81, gyroZ: 0.08, dtSec: 0.016, timestampMs: 10 });
  proc.processSample({ gx: 0, gy: 9.81, gyroZ: 0.08, dtSec: 0.016, timestampMs: 26 });

  // Simulate steady +0.08 rad/s hardware gyro drift while phone rests on table
  for (let i = 0; i < 120; i++) {
    const snap = proc.processSample({
      gx: 0,
      gy: 9.81,
      gyroZ: 0.08,
      dtSec: 1 / 60,
      timestampMs: 50 + i * 16.67
    });
    rot.update(1 / 60, i / 60, snap);
  }

  assert.ok(proc.gyroBias > 0.05, `expected learned gyro bias > 0.05, got ${proc.gyroBias}`);
  approxEqual(proc.processedGyroZ, 0, 0.01, 'processed gyro rate must zero out bias when stationary');
  assert.ok(Math.abs(rot.cameraAngleRad) < 0.05, `stationary angle must stay anchored near 0, got ${rot.cameraAngleRad}`);
});

// 6. Slow Controlled Rotation Accuracy
test('06. Slow controlled rotation accuracy meets required angular displacement', () => {
  const calib = new CalibrationManager({ samplesRequired: 1 });
  const proc = new MotionProcessor(calib);
  const rot = new RotationController(calib);
  proc.processSample({ gx: 0, gy: 9.81, gyroZ: 0, dtSec: 0.016, timestampMs: 10 });

  const chart = new ChartEngine({
    bpm: 120,
    duration: 10,
    notes: [{ id: 1, type: 'rotate', time: 1.0, direction: 1, requiredRotationRad: 0.24, minAngularVel: 0.7 }]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const handler = new NoteInteractionHandler(chart, nm, jg);

  let hitEvents = [];
  for (let i = 0; i <= 75; i++) {
    const t = i / 60;
    const dt = 1 / 60;
    if (t >= 0.78 && t <= 1.15) {
      rot.applyManualDelta(1.3 * dt, t); // smooth 1.3 rad/s CW turn (~0.48 rad total)
    }
    rot.update(dt, t, null);
    hitEvents.push(...handler.update(t, dt, rot));
  }

  assert.strictEqual(hitEvents.length, 1);
  assert.notStrictEqual(hitEvents[0].tier, JUDGMENT_TIERS.MISS);
  assert.strictEqual(jg.combo, 1);
});

// 7. Fast Rotation Accuracy
test('07. Fast high-velocity rotation remains bounded, continuous, and accurate', () => {
  const calib = new CalibrationManager({ samplesRequired: 1 });
  const rot = new RotationController(calib);
  const chart = new ChartEngine({
    bpm: 140,
    duration: 10,
    notes: [{ id: 1, type: 'rotate', time: 0.8, direction: -1, requiredRotationRad: 0.30, minAngularVel: 1.1 }]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const handler = new NoteInteractionHandler(chart, nm, jg);

  let evs = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const dt = 1 / 60;
    if (t >= 0.72 && t <= 0.85) {
      rot.applyManualDelta(-6.5 * dt, t); // fast CCW flick (~370 deg/s)
    }
    const st = rot.update(dt, t, null);
    assert.ok(Number.isFinite(st.cameraAngleRad));
    assert.ok(Number.isFinite(st.angularVelocity));
    evs.push(...handler.update(t, dt, rot));
  }

  assert.strictEqual(evs.length, 1);
  assert.strictEqual(evs[0].tier, JUDGMENT_TIERS.PERFECT);
});

// 8. Rapid Direction Reversals (CW -> CCW -> CW)
test('08. Rapid direction reversals accurately clear alternating rotate & directional notes', () => {
  const calib = new CalibrationManager();
  const rot = new RotationController(calib);
  const chart = new ChartEngine({
    bpm: 130,
    duration: 10,
    notes: [
      { id: 1, type: 'rotate', time: 1.0, direction: 1, requiredRotationRad: 0.22, minAngularVel: 0.8 },
      { id: 2, type: 'directional', time: 1.28, direction: -1, requiredRotationRad: 0.16, minAngularVel: 0.9 },
      { id: 3, type: 'rotate', time: 1.56, direction: 1, requiredRotationRad: 0.22, minAngularVel: 0.8 }
    ]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const handler = new NoteInteractionHandler(chart, nm, jg);

  const hits = [];
  for (let i = 0; i <= 120; i++) {
    const t = i / 60;
    const dt = 1 / 60;
    if (t >= 0.88 && t <= 1.04) rot.applyManualDelta(2.4 * dt, t);
    else if (t >= 1.16 && t <= 1.32) rot.applyManualDelta(-2.8 * dt, t);
    else if (t >= 1.44 && t <= 1.60) rot.applyManualDelta(2.4 * dt, t);

    rot.update(dt, t, null);
    hits.push(...handler.update(t, dt, rot));
  }

  assert.strictEqual(hits.length, 3);
  assert.strictEqual(jg.miss, 0, 'all 3 rapid reversal notes must register without miss');
  assert.strictEqual(jg.combo, 3);
});

// 9. Calibration & Mid-Song Recalibration Across Arbitrary Starting Orientations
test('09. Calibration & recalibration consistency across arbitrary initial orientations (0, 45, 135 deg)', () => {
  const orientationsDeg = [0, 45, 135, -90, 180];
  for (const startDeg of orientationsDeg) {
    const calib = new CalibrationManager({ samplesRequired: 3 });
    const startRad = startDeg * DEG2RAD;
    const gx0 = -Math.sin(startRad) * 9.81;
    const gy0 = Math.cos(startRad) * 9.81;

    calib.feedGravitySample(gx0, gy0);
    calib.feedGravitySample(gx0, gy0);
    assert.strictEqual(calib.feedGravitySample(gx0, gy0), true);

    approxEqual(calib.computeRelativeGravityAngle(gx0, gy0), 0, 1e-4, `rest pose ${startDeg} deg must be 0 delta`);

    // Turn +30 deg CW relative to starting orientation
    const turnedRad = startRad + 30 * DEG2RAD;
    const gx1 = -Math.sin(turnedRad) * 9.81;
    const gy1 = Math.cos(turnedRad) * 9.81;
    approxEqual(calib.computeRelativeGravityAngle(gx1, gy1), 30 * DEG2RAD, 1e-4, `30 deg turn from ${startDeg}`);

    // Mid-song recalibration at new pose -> becomes 0 again
    calib.recalibrate(gx1, gy1, 0.5);
    approxEqual(calib.computeRelativeGravityAngle(gx1, gy1), 0, 1e-4);
    approxEqual(calib.referenceContinuousRad, 0.5, 1e-5);
  }
});

// 10. Tap Note Detection & Active Angular Sector Validation
test('10. Tap note detection validates timing AND active left/right sector position', () => {
  const calib = new CalibrationManager();
  const rot = new RotationController(calib);
  const chart = new ChartEngine({
    bpm: 120,
    duration: 10,
    notes: [
      { id: 1, type: 'tap', time: 1.0, side: 'right', angle: 0.1 },
      { id: 2, type: 'tap', time: 2.0, side: 'left', angle: Math.PI - 0.1 }
    ]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const handler = new NoteInteractionHandler(chart, nm, jg);

  // Wrong side tap at t=1.0 (tapping Left when note is strictly at Right 0.1 rad)
  const wrongTap = handler.handleTap(1.0, 0, rot);
  assert.strictEqual(wrongTap.matchedNote, null, 'tapping wrong hemisphere must not match');

  // Correct side tap within PERFECT window
  const goodTap = handler.handleTap(1.01, 1, rot);
  assert.ok(goodTap.event);
  assert.strictEqual(goodTap.event.tier, JUDGMENT_TIERS.PERFECT);

  // Tap Left note in GREAT window
  const leftTap = handler.handleTap(2.065, 0, rot);
  assert.ok(leftTap.event);
  assert.strictEqual(leftTap.event.tier, JUDGMENT_TIERS.GREAT);
});

// 11. Catch Note Detection & Angular Proximity Tiers
test('11. Catch note detection scores PERFECT/GREAT/GOOD based on catch rail proximity', () => {
  const calib = new CalibrationManager();
  const rot = new RotationController(calib);
  const chart = new ChartEngine({
    bpm: 120,
    duration: 10,
    catchZoneDeg: 46,
    notes: [
      { id: 1, type: 'catch', time: 1.0, angle: 0.05 }, // centered on Right rail -> PERFECT
      { id: 2, type: 'catch', time: 2.0, angle: 0.30 }, // near rail edge (~17 deg out of 23 deg half-width) -> GREAT
      { id: 3, type: 'catch', time: 3.0, angle: Math.PI * 0.5 } // way outside rail (90 deg off) -> MISS
    ]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const handler = new NoteInteractionHandler(chart, nm, jg);

  for (let i = 0; i <= 240; i++) {
    const t = i / 60;
    rot.update(1 / 60, t, null);
    handler.update(t, 1 / 60, rot);
  }

  assert.strictEqual(nm.notes[0].judgment, JUDGMENT_TIERS.PERFECT);
  assert.strictEqual(nm.notes[1].judgment, JUDGMENT_TIERS.GREAT);
  assert.strictEqual(nm.notes[2].judgment, JUDGMENT_TIERS.MISS);
});

// 12. Directional Note & Wrong-Direction Detection
test('12. Directional note detects explicit wrong rotation direction and scores MISS', () => {
  const calib = new CalibrationManager();
  const rot = new RotationController(calib);
  const chart = new ChartEngine({
    bpm: 120,
    duration: 10,
    notes: [
      { id: 1, type: 'directional', time: 1.0, direction: 1, requiredRotationRad: 0.18, minAngularVel: 0.9 }
    ]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const handler = new NoteInteractionHandler(chart, nm, jg);

  const evs = [];
  for (let i = 0; i <= 90; i++) {
    const t = i / 60;
    const dt = 1 / 60;
    // Rotate strongly in WRONG direction (-1)
    if (t >= 0.90 && t <= 1.15) rot.applyManualDelta(-2.2 * dt, t);
    rot.update(dt, t, null);
    evs.push(...handler.update(t, dt, rot));
  }

  assert.strictEqual(evs.length, 1);
  assert.strictEqual(evs[0].tier, JUDGMENT_TIERS.MISS);
  assert.strictEqual(evs[0].wrongDirection, true);
});

// 13. Hold Note Continuity & Rotational Alignment
test('13. Hold note tracks continuous input + curved angle and breaks cleanly if released', () => {
  const calib = new CalibrationManager();
  const rot = new RotationController(calib);
  const chart = new ChartEngine({
    bpm: 120,
    duration: 10,
    notes: [
      { id: 1, type: 'hold', time: 1.0, endTime: 1.6, side: 'right', angle: 0.0, endAngle: 0.35 },
      { id: 2, type: 'hold', time: 3.0, endTime: 3.6, side: 'right', angle: 0.0, endAngle: 0.0 }
    ]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const handler = new NoteInteractionHandler(chart, nm, jg);
  const touchState = { activeSideHold: [0, 0] };

  // Hold note #1 continuously while tracking horizon rotation smoothly
  touchState.activeSideHold[1] = 1;
  const head1 = handler.handleTap(1.01, 1, rot);
  assert.ok(head1.event && head1.event.tier === JUDGMENT_TIERS.PERFECT);

  for (let t = 1.02; t <= 1.65; t += 1 / 60) {
    rot.applyManualDelta((0.35 / 0.6) * (1 / 60), t);
    rot.update(1 / 60, t, null);
    handler.update(t, 1 / 60, rot, touchState);
  }
  assert.strictEqual(nm.notes[0].judgment, JUDGMENT_TIERS.PERFECT, 'held note must complete cleanly');

  // Hold note #2: start then drop finger mid-hold beyond grace period -> MISS
  rot.reset(0);
  const head2 = handler.handleTap(3.01, 1, rot);
  assert.ok(head2.event);
  touchState.activeSideHold[1] = 0; // release immediately
  for (let t = 3.02; t <= 3.30; t += 1 / 60) {
    rot.update(1 / 60, t, null);
    handler.update(t, 1 / 60, rot, touchState);
  }
  assert.strictEqual(nm.notes[1].judgment, JUDGMENT_TIERS.MISS);
  assert.strictEqual(nm.notes[1].holdBroken, true);
});

// 14. Flick Validation & Extensible Special Note Registration
test('14. Flick rejects micro-drift and accepts deliberate swipe; Special note registry works', () => {
  const calib = new CalibrationManager();
  const rot = new RotationController(calib);
  const chart = new ChartEngine({
    bpm: 120,
    duration: 10,
    notes: [
      { id: 1, type: 'flick', time: 1.0, side: 'right', angle: 0, flickDir: 1 },
      { id: 2, type: 'special', subType: 'burst', time: 2.0, side: 'left', angle: Math.PI }
    ]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  jg.registerSpecialType('burst', () => ({ tier: JUDGMENT_TIERS.PERFECT, subTag: 'BURST!', basePts: 500 }));
  const handler = new NoteInteractionHandler(chart, nm, jg);

  // Tap arms flick without judging prematurely
  const tapRes = handler.handleTap(1.0, 1, rot);
  assert.ok(tapRes.armedFlick);
  assert.strictEqual(tapRes.event, null);

  // Accidental tiny drift (<14px, low speed) is rejected
  const micro = handler.handleFlick(tapRes.armedFlick, 1.01, { distPx: 6, speedPxSec: 80, dx: 6 }, rot);
  assert.strictEqual(micro, null);
  assert.strictEqual(tapRes.armedFlick.judged, false);

  // Deliberate fast swipe in correct direction succeeds
  const swipe = handler.handleFlick(tapRes.armedFlick, 1.02, { distPx: 32, speedPxSec: 420, dx: 30 }, rot);
  assert.ok(swipe);
  assert.strictEqual(swipe.tier, JUDGMENT_TIERS.PERFECT);

  // Custom Special Note evaluated cleanly
  const sp = handler.handleTap(2.0, 0, rot);
  assert.ok(sp.event);
  assert.strictEqual(sp.event.tier, JUDGMENT_TIERS.PERFECT);
  assert.strictEqual(sp.event.subTag, 'BURST!');
});

// 15. 4-Tier Judgment Windows & Duplicate Scoring Prevention
test('15. 4-tier judgment accuracy (PERFECT/GREAT/GOOD/MISS) & strict duplicate-hit guard', () => {
  const jg = new JudgmentEngine({ perfectMs: 45, greatMs: 85, goodMs: 130, missMs: 170 });
  assert.strictEqual(jg.classifyTiming(30), JUDGMENT_TIERS.PERFECT);
  assert.strictEqual(jg.classifyTiming(70), JUDGMENT_TIERS.GREAT);
  assert.strictEqual(jg.classifyTiming(115), JUDGMENT_TIERS.GOOD);
  assert.strictEqual(jg.classifyTiming(155), JUDGMENT_TIERS.MISS);

  const note = { id: 99, type: 'tap', time: 1.0, judged: false };
  const first = jg.recordJudgment(note, JUDGMENT_TIERS.PERFECT, { songTime: 1.0, basePts: 300 });
  const scoreAfterFirst = jg.score;
  const dup1 = jg.recordJudgment(note, JUDGMENT_TIERS.PERFECT, { songTime: 1.01, basePts: 300 });
  const dup2 = jg.recordJudgment({ id: 99, type: 'tap', time: 1.0, judged: false }, JUDGMENT_TIERS.MISS, { songTime: 1.2 });

  assert.ok(first !== null);
  assert.strictEqual(dup1, null, 'same note object cannot be judged twice');
  assert.strictEqual(dup2, null, 'same note id cannot be scored twice');
  assert.strictEqual(jg.score, scoreAfterFirst);
  assert.strictEqual(jg.combo, 1);
});

// 16. Audio-Clock Sync, Offset Calibration, Pause/Resume & Song Restart
test('16. Audio timing sync, offset calibration, pause/resume continuity, and clean restart', () => {
  let mockAudioSec = 1.0;
  const calib = new CalibrationManager({ audioOffsetMs: 50, inputOffsetMs: 10 });
  const timing = new AudioTimingEngine(calib, () => mockAudioSec);
  const t1 = timing.tick(1000);
  approxEqual(t1.effectiveTimeSec, 0.94, 1e-6);

  timing.pause();
  const tPaused = timing.tick(5000); // long pause elapsed
  assert.ok(tPaused.dt <= 0.05, 'pause jump must never produce giant delta spike');
  timing.resume();
  mockAudioSec = 1.02;
  const t2 = timing.tick(5016);
  approxEqual(t2.dt, 1 / 60, 1e-3);

  // Song restart resets all runtime note flags cleanly
  const chart = new ChartEngine({
    bpm: 120,
    duration: 5,
    notes: [{ id: 1, type: 'tap', time: 1.0, side: 'right', angle: 0 }]
  });
  const nm = new NoteManager(chart);
  const jg = new JudgmentEngine();
  const h = new NoteInteractionHandler(chart, nm, jg);
  h.handleTap(1.0, 1, new RotationController(calib));
  assert.strictEqual(nm.notes[0].judged, true);

  jg.reset();
  nm.reset(chart);
  assert.strictEqual(nm.notes[0].judged, false);
  assert.strictEqual(jg.score, 0);
  assert.strictEqual(jg.hasJudged(1), false);
});

// 17. Sensor Dropout Safety & 30/60/120 FPS Frame-Rate Invariance
test('17. Safe sensor dropout recovery & 30/60/120fps rotational invariance', () => {
  const calib = new CalibrationManager({ samplesRequired: 1 });
  const proc = new MotionProcessor(calib);
  proc.processSample({ gx: 0, gy: 9.81, gyroZ: 0, dtSec: 0.016, timestampMs: 100 });
  assert.strictEqual(proc.isSensorStale(200), false);
  assert.strictEqual(proc.isSensorStale(700), true);
  proc.handleDropout();
  assert.strictEqual(proc.processedGyroZ, 0);

  // Simulate exact same constant rotation speed over 0.5s at 30fps, 60fps, and 120fps
  const finalAngles = [];
  for (const fps of [30, 60, 120]) {
    const c = new CalibrationManager();
    const r = new RotationController(c);
    const steps = Math.round(0.5 * fps);
    const dt = 1 / fps;
    for (let i = 1; i <= steps; i++) {
      r.applyManualDelta(1.6 * dt, i * dt);
      r.update(dt, i * dt, null);
    }
    finalAngles.push(r.cameraAngleRad);
  }
  approxEqual(finalAngles[0], finalAngles[1], 0.035, '30fps vs 60fps convergence');
  approxEqual(finalAngles[1], finalAngles[2], 0.025, '60fps vs 120fps convergence');
});

// 18. BeatAnalyzer End-to-End Chart Generation & Zero Regression Across All 4 Modes + Diagnostics
test('18. BeatAnalyzer integration (Rotaeno v8 + Orbital/MuseDash/Dreams zero-regression) & Diagnostics', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'beat-analyzer.js'), 'utf8');
  const storage = new Map();
  const sandbox = {
    window: {},
    Math,
    Float32Array,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    }
  };
  vm.runInNewContext(code, sandbox);
  const analyzer = sandbox.window.beatAnalyzer;
  assert.ok(analyzer, 'BeatAnalyzer must attach to window.beatAnalyzer');

  // Synthesize a 12-second 120 BPM drum + melody AudioBuffer-like object
  const sampleRate = 44100;
  const duration = 12;
  const length = sampleRate * duration;
  const pcm = new Float32Array(length);
  for (let s = 0; s < length; s++) {
    const t = s / sampleRate;
    const beatFrac = (t * 2) % 1; // 120 BPM = 2 beats/sec
    const kickEnv = beatFrac < 0.08 ? Math.exp(-beatFrac * 45) : 0;
    const snareEnv = Math.abs(beatFrac - 0.5) < 0.05 ? Math.exp(-Math.abs(beatFrac - 0.5) * 55) : 0;
    pcm[s] = kickEnv * Math.sin(TWO_PI * 75 * t) + snareEnv * Math.sin(TWO_PI * 1900 * t) * 0.7;
  }
  const fakeBuffer = {
    sampleRate,
    duration,
    numberOfChannels: 1,
    getChannelData: () => pcm
  };

  const features = analyzer.analyzeAudioBuffer(fakeBuffer);
  assert.ok(features.bpm >= 60 && features.bpm <= 200, `BPM detected cleanly: ${features.bpm}`);

  // Verify Rotaeno v10 structured output on Easy, Medium, Hard
  for (const diff of ['easy', 'medium', 'hard']) {
    const rChart = analyzer.generateRotaenoChart(features, diff);
    assert.strictEqual(rChart.mode, 'rotaeno');
    assert.strictEqual(rChart.version, 10);
    assert.ok(rChart.notes.length > 8, `Rotaeno ${diff} must produce sufficient notes`);
    for (const n of rChart.notes) {
      assert.ok(Number.isFinite(n.beatIndex), 'every note has beatIndex');
      assert.ok(Number.isFinite(n.angle), 'every note has world angle');
    }
    const engineChart = new ChartEngine(rChart);
    const nm = new NoteManager(engineChart);
    assert.strictEqual(nm.notes.length, rChart.notes.length);
  }

  // Zero-regression verification on Orbital, MuseDash, and Dreams
  const orb = analyzer.generateOrbitalChart(features, 'medium');
  assert.strictEqual(orb.mode, 'orbital');
  assert.ok(orb.notes.length > 5);

  const md = analyzer.generateMuseDashChart(features, 'medium');
  assert.strictEqual(md.mode, 'musedash');
  assert.ok(md.notes.length > 5);

  const dr = analyzer.generateDreamsChart(features, 'medium');
  assert.strictEqual(dr.mode, 'dreams');
  assert.strictEqual(dr.laneCount, 6);
  assert.ok(dr.notes.length > 5);

  // Verify GameplayDiagnostics capture structure
  const calib = new CalibrationManager();
  const proc = new MotionProcessor(calib);
  const rot = new RotationController(calib);
  const timing = new AudioTimingEngine(calib, () => 1.5);
  timing.tick(1000);
  const cEng = new ChartEngine(analyzer.generateRotaenoChart(features, 'hard'));
  const nm = new NoteManager(cEng);
  const jg = new JudgmentEngine();
  const diag = GameplayDiagnostics.capture({
    motionProcessor: proc,
    calibration: calib,
    rotationController: rot,
    timingEngine: timing,
    noteManager: nm,
    judgmentEngine: jg
  });
  assert.ok(Number.isFinite(diag.continuousAngleDeg));
  assert.ok(Number.isFinite(diag.normalizedAngleDeg));
  assert.ok(diag.nextNote !== null);
});

// 19. Strict Rotaeno Section Separation (Pure Tap vs Aim-Only Red / Purple Rails)
test('19. Strict Rotaeno section separation (pure Tap locked horizon vs Red/Purple aim-only rails)', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'beat-analyzer.js'), 'utf8');
  const sandbox = {
    window: {},
    Math,
    Float32Array,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  };
  vm.runInNewContext(code, sandbox);
  const analyzer = sandbox.window.beatAnalyzer;

  const sampleRate = 44100;
  const duration = 12;
  const length = sampleRate * duration;
  const pcm = new Float32Array(length);
  for (let s = 0; s < length; s++) {
    const t = s / sampleRate;
    const beatFrac = (t * 2) % 1;
    const kickEnv = beatFrac < 0.08 ? Math.exp(-beatFrac * 45) : 0;
    const snareEnv = Math.abs(beatFrac - 0.5) < 0.05 ? Math.exp(-Math.abs(beatFrac - 0.5) * 55) : 0;
    pcm[s] = kickEnv * Math.sin(TWO_PI * 75 * t) + snareEnv * Math.sin(TWO_PI * 1900 * t) * 0.7;
  }
  const features = analyzer.analyzeAudioBuffer({
    sampleRate,
    duration,
    numberOfChannels: 1,
    getChannelData: () => pcm
  });

  for (const diff of ['easy', 'medium', 'hard']) {
    const chart = analyzer.generateRotaenoChart(features, diff);
    assert.ok(Array.isArray(chart.sections) && chart.sections.length >= 2, `${diff} must produce sections`);

    const secTypes = new Set(chart.notes.map(n => n.section));
    assert.ok(secTypes.has('tap'), `${diff} has tap section`);
    assert.ok(secTypes.has('catch'), `${diff} has red catch section`);
    if (diff !== 'easy') {
      assert.ok(secTypes.has('rotate'), `${diff} has purple rotate section`);
    }

    let tapAnchorHorizon = null;
    let tapCount = 0;
    let catchCount = 0;
    for (let i = 0; i < chart.notes.length; i++) {
      const n = chart.notes[i];
      assert.ok(['tap', 'catch', 'rotate'].includes(n.section));

      if (n.section === 'tap') {
        tapCount++;
        assert.strictEqual(n.type, 'tap', 'tap section must NOT contain catch/rotate/hold/flick');
        assert.strictEqual(n.railColor || null, null);
        const h = n.eventMeta && Number.isFinite(n.eventMeta.horizonRad) ? n.eventMeta.horizonRad : null;
        if (i > 0 && chart.notes[i - 1].section === 'tap' && tapAnchorHorizon !== null && h !== null) {
          approxEqual(h, tapAnchorHorizon, 1e-4, 'horizon must stay locked inside pure tap section');
        }
        tapAnchorHorizon = h;
      } else if (n.section === 'catch') {
        tapAnchorHorizon = null;
        catchCount++;
        assert.strictEqual(n.type, 'catch', 'Garis Otomatis section must contain ONLY catch notes');
        assert.strictEqual(n.railColor, 'red');
      } else if (n.section === 'rotate') {
        tapAnchorHorizon = null;
        assert.ok(['rotate', 'directional'].includes(n.type), 'Isolated Geser section must contain ONLY rotate/directional turn cues');
        assert.strictEqual(n.railColor, 'purple');
      }

      if (i > 0 && chart.notes[i - 1].section !== n.section) {
        const gap = n.time - chart.notes[i - 1].time;
        assert.ok(gap >= 0.35, `section boundary gap must be >= 0.35s, got ${gap}`);
      }
    }
    assert.ok(tapCount < catchCount, `${diff}: auto-rail catch notes (${catchCount}) must strictly outnumber tap notes (${tapCount})`);
  }
});

const failedCount = results.filter(r => !r.ok).length;
console.log(`\nSUMMARY: ${results.length - failedCount}/${results.length} passed`);
if (failedCount > 0) process.exit(1);

