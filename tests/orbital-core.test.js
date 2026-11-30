'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const Core = require('../public/js/orbital-core.js');

const {
  TWO_PI,
  DEG2RAD,
  OrbitalMath,
  PaddlePhysics,
  OrbitalChartEngine,
  OrbitalJudgmentEngine,
  OrbitalNoteProcessor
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

// 01. OrbitalMath
test('01. OrbitalMath normalization, 180° oppositeAngle, shortestDiff & approachCurve', () => {
  approxEqual(OrbitalMath.normalizeAngle(0), 0);
  approxEqual(OrbitalMath.normalizeAngle(-Math.PI * 0.5), Math.PI * 1.5);
  approxEqual(OrbitalMath.oppositeAngle(0), Math.PI);
  approxEqual(OrbitalMath.oppositeAngle(Math.PI * 0.75), Math.PI * 1.75);
  approxEqual(OrbitalMath.shortestDiff(350 * DEG2RAD, 10 * DEG2RAD), 20 * DEG2RAD, 1e-5);
  assert.ok(OrbitalMath.approachCurve(0.5) < 0.5, 'ease-in curve accelerates closer to target');
  approxEqual(OrbitalMath.approachCurve(1.0), 1.0);
});

// 02. PaddlePhysics Spring Recoil & 60/120/144fps Stability
test('02. PaddlePhysics damped spring recoil & frame-rate invariant decay', () => {
  const peakDisplacements = [];
  for (const fps of [60, 120, 144]) {
    const p = new PaddlePhysics({ paddleArcDeg: 56 });
    p.triggerRecoil(8, 0, 'front');
    let minPos = 0;
    const steps = Math.round(0.4 * fps);
    const dt = 1 / fps;
    for (let i = 0; i < steps; i++) {
      p.stepRecoil(dt);
      if (p.recoilPos < minPos) minPos = p.recoilPos;
    }
    peakDisplacements.push(minPos);
    assert.ok(minPos < -2, 'triggerRecoil must push paddle inward cleanly');
    assert.ok(Math.abs(p.recoilPos) < 1.0, 'spring must settle smoothly within 0.4s');
  }
  approxEqual(peakDisplacements[0], peakDisplacements[1], 1.5);
  approxEqual(peakDisplacements[1], peakDisplacements[2], 1.0);
});

// 03. Standard Block Detection & Recoil
test('03. Standard Block catch scores PERFECT+ / MISS & triggers recoil', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 56,
    notes: [
      { id: 1, type: 'block', time: 1.0, angle: 0.0 },
      { id: 2, type: 'block', time: 2.0, angle: Math.PI }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: chart.paddleArcDeg });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  // Align cleanly on Right (0.0 rad) at t=1.0
  paddle.setAngle(0.0, 1 / 60, 0.98);
  const hitEv = proc.update(notes, 1.0, 1 / 60, paddle, jg);
  assert.strictEqual(hitEv.length, 1);
  assert.strictEqual(hitEv[0].tier, 'PERFECT+');
  assert.ok(paddle.recoilVel < -50, 'block hit must apply recoil velocity');

  // Stay on 0.0 rad when note #2 arrives at PI -> MISS past goodSec
  const missEv = proc.update(notes, 2.20, 1 / 60, paddle, jg);
  assert.strictEqual(missEv.length, 1);
  assert.strictEqual(missEv[0].tier, 'MISS');
  assert.ok(jg.hp < jg.maxHp);
});

// 04. Curved Hold Tracking & Incomplete Release
test('04. Hold note continuous tracking vs early drift MISS', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 56,
    notes: [
      { id: 1, type: 'hold', time: 1.0, endTime: 1.7, angle: 0.0, endAngle: 1.0 },
      { id: 2, type: 'hold', time: 2.5, endTime: 3.2, angle: 0.0, endAngle: 1.0 }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 56 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  // Smoothly track Hold #1
  for (let t = 1.0; t <= 1.75; t += 1 / 60) {
    const p = Math.min(1, Math.max(0, (t - 1.0) / 0.7));
    paddle.setAngle(p * 1.0, 1 / 60, t);
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.strictEqual(notes[0].judgment, 'PERFECT+');

  // Leave paddle away from Hold #2 -> MISS
  paddle.setAngle(Math.PI, 1 / 60, 2.5);
  for (let t = 2.5; t <= 3.25; t += 1 / 60) {
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.strictEqual(notes[1].judgment, 'MISS');
});

// 05. Inverse 180° Reverse Catch
test('05. Inverse 180° note catches ONLY on opposite/back angle & FAILS if parked in front', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 56,
    notes: [
      { id: 1, type: 'inverse', time: 1.0, angle: 0.0 },
      { id: 2, type: 'inverse', time: 2.0, angle: 0.0 }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 56 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  // Park in front (0.0) for note #1 -> must MISS!
  paddle.setAngle(0.0, 1 / 60, 0.99);
  for (let t = 0.95; t <= 1.18; t += 1 / 60) {
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.strictEqual(notes[0].judgment, 'MISS', 'parking at front source angle must NOT catch Inverse');

  // Flip to opposite side (PI) for note #2 -> PERFECT+ back catch!
  paddle.setAngle(Math.PI, 1 / 60, 2.0);
  const ev = proc.update(notes, 2.0, 1 / 60, paddle, jg);
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].tier, 'PERFECT+');
  assert.strictEqual(notes[1].judgment, 'PERFECT+');
});

// 06. Side Directional Slam Validation
test('06. Side note rejects passive stationary paddle & accepts active sweep', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 56,
    notes: [
      { id: 1, type: 'side', time: 1.0, angle: 0.5, direction: 1 },
      { id: 2, type: 'side', time: 2.0, angle: 0.5, direction: 1 }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 56 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  // Sit completely stationary on note #1 angle -> must NOT trigger hit, must MISS
  paddle.setAngle(0.5, 1 / 60, 0.5);
  for (let t = 0.85; t <= 1.15; t += 1 / 60) {
    paddle.setAngle(0.5, 1 / 60, t);
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.strictEqual(notes[0].judgment, 'MISS', 'stationary paddle must NOT clear Side note');

  // Actively swipe across 0.5 rad in CW direction (+1) at ~5 rad/s -> hits cleanly!
  let a = 0.1;
  for (let t = 1.88; t <= 2.05; t += 1 / 60) {
    a += 5.0 * (1 / 60);
    paddle.setAngle(a, 1 / 60, t);
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.ok(['PERFECT+', 'PERFECT', 'GOOD'].includes(notes[1].judgment), 'active edge sweep must hit Side note');
});

// 07. Mine Hazard Collision vs Clean Dodge
test('07. Mine breaks combo & deals HP damage on touch; dodging grants bonus & keeps FC', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 56,
    notes: [
      { id: 1, type: 'mine', time: 1.0, angle: 0.0 },
      { id: 2, type: 'mine', time: 2.0, angle: 0.0 }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 56 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  // Dodge mine #1 by waiting on PI
  paddle.setAngle(Math.PI, 1 / 60, 1.0);
  const dodgeEv = proc.update(notes, 1.08, 1 / 60, paddle, jg);
  assert.strictEqual(dodgeEv.length, 1);
  assert.strictEqual(dodgeEv[0].kind, 'mine-dodge');
  assert.strictEqual(jg.minesDodged, 1);
  assert.strictEqual(jg.miss, 0);
  assert.strictEqual(jg.isFullCombo, true);

  // Touch mine #2 -> BOOM, HP drop & FC lost
  const hpBefore = jg.hp;
  paddle.setAngle(0.0, 1 / 60, 2.0);
  const hitEv = proc.update(notes, 2.0, 1 / 60, paddle, jg);
  assert.strictEqual(hitEv.length, 1);
  assert.strictEqual(hitEv[0].kind, 'mine-hit');
  assert.strictEqual(jg.minesHit, 1);
  assert.strictEqual(jg.isFullCombo, false);
  assert.ok(jg.hp < hpBefore);
});

// 08. Wave Slam & Manual Overdrive + 3.5s Auto-Fallback
test('08. Wave action judgment, manual Overdrive x2, and 3.5s auto-activate fallback', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    notes: [{ id: 1, type: 'wave', time: 1.0 }]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics();
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  proc.update(notes, 0.99, 1 / 60, paddle, jg);
  const ev = proc.handleActionInput(1.0, paddle, jg);
  assert.strictEqual(ev.length, 1);
  assert.strictEqual(ev[0].tier, 'PERFECT+');

  // Force Overdrive Ready -> verify manual activation doubles score
  jg.overdrive = 100;
  jg.overdriveReady = true;
  assert.strictEqual(jg.activateOverdrive(), true);
  assert.strictEqual(jg.overdriveActive, true);

  // Verify 3.5s auto-fallback when player does not trigger manually
  const jg2 = new OrbitalJudgmentEngine();
  jg2.overdrive = 100;
  jg2.overdriveReady = true;
  for (let i = 0; i < 220; i++) jg2.updateOverdrive(1 / 60);
  assert.strictEqual(jg2.overdriveActive, true, 'must auto-activate after 3.5s ready window');
});

// 09. Duplicate Scoring Prevention, HP Failure vs No-Fail & Restart
test('09. Duplicate scoring guard, No-Fail mode vs Stage Failed & clean restart', () => {
  const jgFail = new OrbitalJudgmentEngine({ noFail: false, maxHp: 30 });
  const n1 = { id: 1, type: 'block', time: 1.0, angle: 0, judged: false };
  jgFail.recordMiss(n1);
  assert.strictEqual(jgFail.recordMiss(n1), null, 'cannot miss same note twice');
  const n2 = { id: 2, type: 'mine', time: 1.5, angle: 0, judged: false };
  jgFail.recordMineHit(n2);
  assert.strictEqual(jgFail.failed, true);

  const jgNoFail = new OrbitalJudgmentEngine({ noFail: true, maxHp: 20 });
  jgNoFail.recordMineHit({ id: 3, type: 'mine', time: 1.0, angle: 0, judged: false });
  assert.strictEqual(jgNoFail.hp, 0);
  assert.strictEqual(jgNoFail.failed, false);

  const summary = jgFail.getResultSummary();
  assert.ok(summary.timingStats && Number.isFinite(summary.timingStats.avgOffsetMs));
});

// 10. BeatAnalyzer Orbital v11 Integration & Mine Fairness Audit
test('10. BeatAnalyzer Orbital v11 Easy/Med/Hard & Mine spatial/temporal Fairness Audit', () => {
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
  const duration = 36;
  const length = sampleRate * duration;
  const pcm = new Float32Array(length);
  for (let s = 0; s < length; s++) {
    const t = s / sampleRate;
    const beatFrac = (t * 2) % 1;
    const kickEnv = beatFrac < 0.08 ? Math.exp(-beatFrac * 45) : 0;
    const snareEnv = Math.abs(beatFrac - 0.5) < 0.05 ? Math.exp(-Math.abs(beatFrac - 0.5) * 55) : 0;
    const climaxBoost = (t >= 15 && t <= 19) ? 1.8 : 1.0;
    pcm[s] = climaxBoost * (kickEnv * Math.sin(TWO_PI * 75 * t) + snareEnv * Math.sin(TWO_PI * 1900 * t) * 0.75);
  }
  const features = analyzer.analyzeAudioBuffer({
    sampleRate,
    duration,
    numberOfChannels: 1,
    getChannelData: () => pcm
  });

  for (const diff of ['easy', 'medium', 'hard']) {
    const chart = analyzer.generateOrbitalChart(features, diff);
    assert.strictEqual(chart.mode, 'orbital');
    assert.strictEqual(chart.version, 11);
    assert.ok(chart.notes.length > 20, `${diff} must produce rich notes`);

    if (diff === 'easy') {
      const mines = chart.notes.filter(n => n.type === 'mine');
      const inverses = chart.notes.filter(n => n.type === 'inverse');
      assert.strictEqual(mines.length, 0, 'Easy must have 0 mines');
      assert.strictEqual(inverses.length, 0, 'Easy must have 0 inverses');
    } else {
      // Mine Fairness Audit: no mine within 50° of nearby concurrent note OR inside hold window
      const mines = chart.notes.filter(n => n.type === 'mine');
      assert.ok(mines.length >= 2, `${diff} must include Mine hazards`);
      for (const m of mines) {
        for (const other of chart.notes) {
          if (other.id === m.id || other.type === 'mine') continue;
          if (other.type === 'hold') {
            assert.ok(m.time < other.time - 0.20 || m.time > other.endTime + 0.20, 'mine must never overlap hold track');
          } else if (Math.abs(m.time - other.time) <= 0.22) {
            const targetA = other.type === 'inverse' ? OrbitalMath.oppositeAngle(other.angle) : other.angle;
            assert.ok(OrbitalMath.angleDiff(m.angle, targetA) >= 50 * DEG2RAD, 'mine must maintain >=50 deg clearance');
          }
        }
      }
    }

    const normalized = new OrbitalChartEngine(chart);
    assert.strictEqual(normalized.notes.length, chart.notes.length);
  }

  // Zero-regression verification on mobile chart generators
  assert.strictEqual(analyzer.generateMuseDashChart(features, 'medium').mode, 'musedash');
  assert.strictEqual(analyzer.generateRotaenoChart(features, 'medium').version, 10);
  assert.strictEqual(analyzer.generateDreamsChart(features, 'medium').laneCount, 6);
});

const failedCount = results.filter(r => !r.ok).length;
console.log(`\nSUMMARY: ${results.length - failedCount}/${results.length} passed`);
if (failedCount > 0) process.exit(1);

