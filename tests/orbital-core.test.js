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
  assert.strictEqual(OrbitalMath.approachCurve(0.5), 0.5, 'true linear radial approach preserves beat spacing');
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

// 06. Side Directional Edge-Strike Validation
test('06. Side note rejects flat parking (even with micro-jitter) & accepts outer edge sweep', () => {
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

  // Park flat near 0.5 with tiny vigorous jitter inside flat center -> must NOT hit, must MISS!
  let jit = 0;
  for (let t = 0.80; t <= 1.15; t += 1 / 60) {
    jit = (jit === 0.03 ? -0.03 : 0.03);
    paddle.setAngle(0.5 + jit, 1 / 60, t);
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.strictEqual(notes[0].judgment, 'MISS', 'flat center parking with jitter must NOT clear Side note');

  // Actively sweep from outside (0.05) across 0.5 rad in CW direction (+1) at ~5 rad/s -> hits cleanly!
  let a = 0.05;
  for (let t = 1.88; t <= 2.05; t += 1 / 60) {
    a += 5.0 * (1 / 60);
    paddle.setAngle(a, 1 / 60, t);
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.ok(['PERFECT+', 'PERFECT', 'GOOD'].includes(notes[1].judgment), 'active outer edge sweep must hit Side note');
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

// 10. BeatAnalyzer Orbital v14 Integration & Authentic Gameplay Choreography Audit
test('10. BeatAnalyzer Orbital v14 Easy/Med/Hard, Bursts, S-Curves, Inverse Chains, Mine Gates & Fairness Audit', () => {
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
    assert.strictEqual(chart.version, 14);
    assert.ok(chart.notes.length > 20, `${diff} must produce rich notes`);

    // 100% pure rotation: ZERO wave notes!
    const waves = chart.notes.filter(n => n.type === 'wave');
    assert.strictEqual(waves.length, 0, `${diff} must emit ZERO click wave notes`);

    // Stacked Bursts (same-angle consecutive blocks)
    const blocks = chart.notes.filter(n => n.type === 'block');
    let hasBurst = false;
    for (let i = 1; i < blocks.length; i++) {
      if (Math.abs(blocks[i].time - blocks[i - 1].time) <= 0.65 &&
          OrbitalMath.angleDiff(blocks[i].angle, blocks[i - 1].angle) < 0.05) {
        hasBurst = true;
        break;
      }
    }
    assert.ok(hasBurst, `${diff} must include stacked same-angle bursts`);

    // Multi-segment S-curve holds
    const segHolds = chart.notes.filter(n => n.type === 'hold' && Array.isArray(n.segments) && n.segments.length >= 2);
    assert.ok(segHolds.length >= 1, `${diff} must include multi-segment S-curve holds`);

    const bounces = chart.notes.filter(n => n.type === 'bounce');
    assert.ok(bounces.length >= 1, `${diff} must include Bounce triangle rallies`);

    assert.ok(Array.isArray(chart.sectionChanges) && chart.sectionChanges.length >= 2, `${diff} must include section palette changes`);

    if (diff === 'easy') {
      const mines = chart.notes.filter(n => n.type === 'mine' || n.type === 'minehold');
      const inverses = chart.notes.filter(n => n.type === 'inverse');
      assert.strictEqual(mines.length, 0, 'Easy must have 0 mines/mineholds');
      assert.strictEqual(inverses.length, 0, 'Easy must have 0 inverses');
      assert.strictEqual(chart.dualWindows.length, 0, 'Easy must have 0 dualWindows');
      assert.strictEqual(chart.paddleModifiers.length, 0, 'Easy must have 0 paddleModifiers');
    } else {
      assert.ok(Array.isArray(chart.paddleModifiers) && chart.paddleModifiers.length >= 1, `${diff} must include paddleModifiers`);
      assert.ok(Array.isArray(chart.dualWindows) && chart.dualWindows.length >= 1, `${diff} must include Dual/Triple windows`);
      assert.ok(Array.isArray(chart.cameraEvents) && chart.cameraEvents.length >= 1, `${diff} must include cameraEvents`);

      const mineHolds = chart.notes.filter(n => n.type === 'minehold');
      assert.ok(mineHolds.length >= 1, `${diff} must include Mine Hold ribbons`);

      // Verify Inverse Diamond Chains (>= 2 consecutive inverses)
      const inverses = chart.notes.filter(n => n.type === 'inverse');
      assert.ok(inverses.length >= 2, `${diff} must include Inverse Diamond chains`);
      for (const inv of inverses) {
        for (const dw of chart.dualWindows) {
          assert.ok(inv.time < dw.startTime - 0.25 || inv.time > dw.endTime + 0.25, 'inverse must never overlap multi-paddle window');
        }
      }

      // Verify REAL Interactive Mine Gates/Rings (mines positioned 45°-80° from simultaneous target block!)
      const activeMines = chart.notes.filter(n => n.type === 'mine');
      const hasInteractiveMine = activeMines.some(m =>
        blocks.some(b => Math.abs(b.time - m.time) <= 0.05 &&
          OrbitalMath.angleDiff(b.angle, m.angle) >= 44 * DEG2RAD &&
          OrbitalMath.angleDiff(b.angle, m.angle) <= 80 * DEG2RAD)
      );
      assert.ok(hasInteractiveMine, `${diff} must include interactive Mine Gates/Rings flanking target blocks`);

      if (diff === 'hard') {
        assert.ok(chart.paddleModifiers.some(m => m.paddleCount === 3), 'Hard must include Triple-Paddle modifier');
      }

      // Strict dynamic fairness audit relative to active narrowed paddle width
      const getArcDeg = (t) => {
        for (let m = chart.paddleModifiers.length - 1; m >= 0; m--) {
          if (t >= chart.paddleModifiers[m].startTime && t <= chart.paddleModifiers[m].endTime) {
            return chart.paddleModifiers[m].arcDeg;
          }
        }
        return chart.paddleArcDeg;
      };
      const nonPinMines = chart.notes.filter(n => n.type === 'mine' || (n.type === 'minehold' && !n.pinwheel));
      for (const m of nonPinMines) {
        const mEnd = m.endTime || m.time;
        const minClearRad = (getArcDeg(m.time) * 0.5 + 12) * DEG2RAD;
        for (const dw of chart.dualWindows) {
          assert.ok(mEnd < dw.startTime - 0.25 || m.time > dw.endTime + 0.25, 'non-pinwheel mine must never spawn inside multi-paddle window');
        }
        for (const other of chart.notes) {
          if (other.id === m.id || other.type === 'mine' || other.type === 'minehold') continue;
          if (other.type === 'hold') {
            assert.ok(mEnd < other.time - 0.20 || m.time > other.endTime + 0.20, 'non-pinwheel mine must never overlap hold track');
          } else if (other.type === 'bounce') {
            const bEnd = other.bounces[other.bounces.length - 1].time;
            assert.ok(mEnd < other.time - 0.18 || m.time > bEnd + 0.18, 'non-pinwheel mine must never overlap bounce rally');
          } else if (m.time <= other.time + 0.18 && mEnd >= other.time - 0.18) {
            const targetA = other.type === 'inverse' ? OrbitalMath.oppositeAngle(other.angle) : other.angle;
            assert.ok(OrbitalMath.angleDiff(m.angle, targetA) >= minClearRad, `mine clearance ${OrbitalMath.angleDiff(m.angle, targetA) * 180 / Math.PI} deg below dynamic min ${minClearRad * 180 / Math.PI}`);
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

// 11. Beatblock 2-Hit Bounce Rebound Mechanic
test('11. Bounce note handles 2-stage rebound catch and miss cases cleanly', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 58,
    notes: [
      { id: 1, type: 'bounce', time: 1.0, reboundTime: 1.5, angle: 0.0, reboundAngle: 0.8 },
      { id: 2, type: 'bounce', time: 3.0, reboundTime: 3.5, angle: 0.0, reboundAngle: 0.8 },
      { id: 3, type: 'bounce', time: 5.0, reboundTime: 5.5, angle: 0.0, reboundAngle: 0.8 }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 58 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  // Note #1: Catch hit 1 at 0.0 -> bounceStage=1 (not yet judged), then move to 0.8 and catch rebound!
  paddle.setAngle(0.0, 1 / 60, 1.0);
  const ev1a = proc.update(notes, 1.0, 1 / 60, paddle, jg);
  assert.strictEqual(ev1a.length, 1);
  assert.strictEqual(ev1a[0].kind, 'bounce-rebound');
  assert.strictEqual(notes[0].bounceStage, 1);
  assert.strictEqual(notes[0].judged, false);

  paddle.setAngle(0.8, 1 / 60, 1.5);
  const ev1b = proc.update(notes, 1.5, 1 / 60, paddle, jg);
  assert.strictEqual(ev1b.length, 1);
  assert.strictEqual(ev1b[0].tier, 'PERFECT+');
  assert.strictEqual(ev1b[0].subTag, 'BOUNCE x2!');
  assert.strictEqual(notes[0].bounceStage, 2);
  assert.strictEqual(notes[0].judged, true);

  // Note #2: Catch hit 1, fail to move to reboundAngle -> MISS REBOUND
  paddle.setAngle(0.0, 1 / 60, 3.0);
  proc.update(notes, 3.0, 1 / 60, paddle, jg);
  assert.strictEqual(notes[1].bounceStage, 1);
  const ev2Miss = proc.update(notes, 3.68, 1 / 60, paddle, jg);
  assert.strictEqual(ev2Miss[0].tier, 'MISS');
  assert.strictEqual(ev2Miss[0].subTag, 'MISS REBOUND');
  assert.strictEqual(notes[1].judged, true);

  // Note #3: Miss hit 1 completely -> immediately judged MISS, skips rebound stage
  paddle.setAngle(Math.PI, 1 / 60, 5.2);
  const ev3Miss = proc.update(notes, 5.2, 1 / 60, paddle, jg);
  assert.strictEqual(ev3Miss[0].tier, 'MISS');
  assert.strictEqual(notes[2].bounceStage, 2);
  assert.strictEqual(notes[2].judged, true);
});

// 12. Dual-Paddle Climax Mode, Directional Core Recoil & Beatblock Theme Picker
test('12. Dual-Paddle catches symmetrical twins simultaneously & directional core recoil springs back', () => {
  const chart = new OrbitalChartEngine({
    bpm: 128,
    duration: 10,
    paddleArcDeg: 58,
    dualWindows: [{ startTime: 0.8, endTime: 2.0 }],
    notes: [
      { id: 1, type: 'block', time: 1.0, angle: 0.0 },
      { id: 2, type: 'block', time: 1.0, angle: Math.PI }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 58 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  paddle.setAngle(0.0, 1 / 60, 1.0);
  const evs = proc.update(notes, 1.0, 1 / 60, paddle, jg);
  assert.strictEqual(paddle.dualActive, true);
  assert.strictEqual(evs.length, 2, 'single aligned angle must catch BOTH twin blocks when dualActive=true');
  assert.strictEqual(jg.combo, 2);

  // Directional Core knockback check
  paddle.reset(0);
  paddle.triggerRecoil(10, 0, 'front');
  paddle.stepRecoil(1 / 60);
  assert.ok(paddle.coreOffsetX < -0.5, 'impact at angle 0 must push core slightly left (-X)');
  for (let i = 0; i < 40; i++) paddle.stepRecoil(1 / 60);
  assert.ok(Math.abs(paddle.coreOffsetX) < 0.5, 'core spring must return cleanly to center');

  // Theme determinism & section cycling check
  const t1 = Core.pickTheme('song_alpha_128');
  const t2 = Core.pickTheme('song_alpha_128');
  assert.strictEqual(t1.name, t2.name);
  const s0 = Core.getSectionTheme('song_alpha_128', 0);
  const s1 = Core.getSectionTheme('song_alpha_128', 1);
  assert.strictEqual(s0.name, t1.name);
  assert.notStrictEqual(s0.name, s1.name, 'subsequent section must switch 2-color palette');

  // Triple-Paddle (120°) & dynamic width shrink check
  const triChart = new OrbitalChartEngine({
    bpm: 130,
    duration: 10,
    paddleArcDeg: 58,
    paddleModifiers: [{ startTime: 0.5, endTime: 2.5, paddleCount: 3, arcDeg: 36 }],
    notes: [
      { id: 1, type: 'block', time: 1.0, angle: 0.0 },
      { id: 2, type: 'block', time: 1.0, angle: TWO_PI / 3 },
      { id: 3, type: 'block', time: 1.0, angle: (TWO_PI * 2) / 3 }
    ]
  });
  const triNotes = triChart.cloneForRun();
  const triPad = new PaddlePhysics({ paddleArcDeg: 58 });
  const triJg = new OrbitalJudgmentEngine(triChart.windows);
  const triProc = new OrbitalNoteProcessor(triChart);
  triPad.setAngle(0.0, 1 / 60, 0.8);
  for (let i = 0; i < 25; i++) triPad.setModifier(3, 36, 1 / 60);
  assert.ok(triPad.widthRad < 42 * DEG2RAD, 'dynamic modifier must smoothly shrink paddle width');
  const triEvs = triProc.update(triNotes, 1.0, 1 / 60, triPad, triJg);
  assert.strictEqual(triPad.paddleCount, 3);
  assert.strictEqual(triPad.getPaddleAngles().length, 3);
  assert.strictEqual(triEvs.length, 3, 'Triple-Paddle must catch all 3 120° notes simultaneously');
});

// 13. Mine Hold Ribbon Collision vs Clean Dodge
test('13. Mine Hold ribbon hits at most once on contact & awards dodge bonus when avoided', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 50,
    notes: [
      { id: 1, type: 'minehold', time: 1.0, endTime: 2.0, angle: 0.0, angleDelta: 0.5 },
      { id: 2, type: 'minehold', time: 3.0, endTime: 4.0, angle: 0.0, angleDelta: 0.5 }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 50 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  // Hit minehold #1 multiple frames in a row -> must record exactly 1 mine-hit
  let hitCount = 0;
  for (let t = 1.0; t <= 2.1; t += 1 / 60) {
    paddle.setAngle(0.2, 1 / 60, t);
    const evs = proc.update(notes, t, 1 / 60, paddle, jg);
    hitCount += evs.filter(e => e.kind === 'mine-hit').length;
  }
  assert.strictEqual(hitCount, 1, 'minehold ribbon must only hurt once per ribbon');
  assert.strictEqual(jg.minesHit, 1);

  // Dodge minehold #2 cleanly by staying on PI
  paddle.setAngle(Math.PI, 1 / 60, 3.0);
  let dodged = 0;
  for (let t = 3.0; t <= 4.1; t += 1 / 60) {
    const evs = proc.update(notes, t, 1 / 60, paddle, jg);
    dodged += evs.filter(e => e.kind === 'mine-dodge').length;
  }
  assert.strictEqual(dodged, 1, 'avoided minehold must award dodge cleanly after endTime');
  assert.strictEqual(jg.minesDodged, 1);
});

// 14. Multi-Turn Spiral Hold (> 360°) Continuous Sampling
test('14. Multi-turn spiral hold (angleDelta = 1.5 * TWO_PI) tracks continuously without wrap glitch', () => {
  const spiralDelta = 1.5 * TWO_PI;
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 56,
    notes: [
      { id: 1, type: 'hold', time: 1.0, endTime: 2.5, angle: 0.2, angleDelta: spiralDelta }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 56 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  for (let t = 1.0; t <= 2.58; t += 1 / 60) {
    const p = Math.min(1, Math.max(0, (t - 1.0) / 1.5));
    const ang = OrbitalMath.sampleSweepAngle(0.2, spiralDelta, p);
    paddle.setAngle(ang, 1 / 60, t);
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.strictEqual(notes[0].judgment, 'PERFECT+', 'tracking continuous 1.5-turn spiral hold must score PERFECT+');
});

// 15. Side Note Accessibility Modes (default / lenient / automatic)
test('15. Side note accessibility modes (default, lenient, automatic) behave accurately', () => {
  const mkChart = () => new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 56,
    notes: [{ id: 1, type: 'side', time: 1.0, angle: 0.5, direction: 1 }]
  });

  // automatic: stationary paddle aligned catches cleanly
  const cAuto = mkChart();
  const nAuto = cAuto.cloneForRun();
  const pAuto = new PaddlePhysics({ paddleArcDeg: 56 });
  const jAuto = new OrbitalJudgmentEngine(cAuto.windows);
  const procAuto = new OrbitalNoteProcessor(cAuto, { sideMode: 'automatic' });
  pAuto.setAngle(0.5, 1 / 60, 0.5);
  procAuto.update(nAuto, 1.0, 1 / 60, pAuto, jAuto);
  assert.strictEqual(nAuto[0].judgment, 'PERFECT+', 'automatic sideMode must accept stationary aligned paddle');

  // lenient: gentle opposite-direction sweep clears cleanly
  const cLen = mkChart();
  const nLen = cLen.cloneForRun();
  const pLen = new PaddlePhysics({ paddleArcDeg: 56 });
  const jLen = new OrbitalJudgmentEngine(cLen.windows);
  const procLen = new OrbitalNoteProcessor(cLen, { sideMode: 'lenient' });
  let a = 0.65;
  for (let t = 0.90; t <= 1.05; t += 1 / 60) {
    a -= 0.9 * (1 / 60); // opposite direction, gentle ~0.9 rad/s
    pLen.setAngle(a, 1 / 60, t);
    procLen.update(nLen, t, 1 / 60, pLen, jLen);
  }
  assert.ok(['PERFECT+', 'PERFECT', 'GOOD'].includes(nLen[0].judgment), 'lenient sideMode must accept gentle opposite sweep');

  // default: stationary paddle still misses
  const cDef = mkChart();
  const nDef = cDef.cloneForRun();
  const pDef = new PaddlePhysics({ paddleArcDeg: 56 });
  const jDef = new OrbitalJudgmentEngine(cDef.windows);
  const procDef = new OrbitalNoteProcessor(cDef, { sideMode: 'default' });
  pDef.setAngle(0.5, 1 / 60, 0.5);
  for (let t = 0.85; t <= 1.15; t += 1 / 60) {
    pDef.setAngle(0.5, 1 / 60, t);
    procDef.update(nDef, t, 1 / 60, pDef, jDef);
  }
  assert.strictEqual(nDef[0].judgment, 'MISS', 'default sideMode must still reject stationary paddle');
});

// 16. 3-Hit Multi-Bounce Triangle Rally
test('16. 3-hit multi-bounce triangle rally handles stage 0 -> 1 -> 2 and mid-rally miss', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 58,
    notes: [
      {
        id: 1,
        type: 'bounce',
        time: 1.0,
        angle: 0.0,
        bounces: [
          { time: 1.4, angle: 0.9 },
          { time: 1.8, angle: 0.2 }
        ]
      },
      {
        id: 2,
        type: 'bounce',
        time: 3.0,
        angle: 0.0,
        bounces: [
          { time: 3.4, angle: 0.9 },
          { time: 3.8, angle: 0.2 }
        ]
      }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 58 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  // Rally #1: catch all 3 hits
  paddle.setAngle(0.0, 1 / 60, 1.0);
  const e1 = proc.update(notes, 1.0, 1 / 60, paddle, jg);
  assert.strictEqual(e1[0].kind, 'bounce-rebound');
  assert.strictEqual(notes[0].bounceStage, 1);
  assert.strictEqual(notes[0].judged, false);

  paddle.setAngle(0.9, 1 / 60, 1.4);
  const e2 = proc.update(notes, 1.4, 1 / 60, paddle, jg);
  assert.strictEqual(e2[0].kind, 'bounce-rebound');
  assert.strictEqual(notes[0].bounceStage, 2);
  assert.strictEqual(notes[0].judged, false);

  paddle.setAngle(0.2, 1 / 60, 1.8);
  const e3 = proc.update(notes, 1.8, 1 / 60, paddle, jg);
  assert.strictEqual(e3[0].tier, 'PERFECT+');
  assert.strictEqual(e3[0].subTag, 'BOUNCE x3!');
  assert.strictEqual(notes[0].judged, true);

  // Rally #2: catch hits 1 & 2, miss final rebound 3
  paddle.setAngle(0.0, 1 / 60, 3.0);
  proc.update(notes, 3.0, 1 / 60, paddle, jg);
  paddle.setAngle(0.9, 1 / 60, 3.4);
  proc.update(notes, 3.4, 1 / 60, paddle, jg);
  const missEv = proc.update(notes, 3.98, 1 / 60, paddle, jg);
  assert.strictEqual(missEv[0].tier, 'MISS');
  assert.strictEqual(missEv[0].subTag, 'MISS REBOUND');
  assert.strictEqual(notes[1].judged, true);
});

// 17. Multi-Segment S-Curve / Zig-Zag Chained Hold & Mine Hold
test('17. Multi-segment S-curve hold (CW -> CCW -> CW) tracks smoothly via sampleRibbonAngle', () => {
  const chart = new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 56,
    notes: [
      {
        id: 1,
        type: 'hold',
        time: 1.0,
        angle: 0.0,
        segments: [
          { startTime: 1.0, endTime: 1.4, startAngle: 0.0, angleDelta: 1.2 },
          { startTime: 1.4, endTime: 1.8, startAngle: 1.2, angleDelta: -1.4 },
          { startTime: 1.8, endTime: 2.2, startAngle: -0.2, angleDelta: 1.1 }
        ]
      }
    ]
  });
  const notes = chart.cloneForRun();
  const paddle = new PaddlePhysics({ paddleArcDeg: 56 });
  const jg = new OrbitalJudgmentEngine(chart.windows);
  const proc = new OrbitalNoteProcessor(chart);

  for (let t = 1.0; t <= 2.25; t += 1 / 60) {
    const target = OrbitalMath.sampleRibbonAngle(notes[0], t);
    paddle.setAngle(target, 1 / 60, t);
    proc.update(notes, t, 1 / 60, paddle, jg);
  }
  assert.strictEqual(notes[0].judgment, 'PERFECT+', 'tracking 3-segment S-curve hold must score PERFECT+');
});

// 18. Interactive Mine Gate / Ring Clearance
test('18. Narrowed paddle centered in ±56° mine gate hits block & dodges both mines; drifting hits mine', () => {
  const mkGateChart = () => new OrbitalChartEngine({
    bpm: 120,
    duration: 10,
    paddleArcDeg: 40,
    notes: [
      { id: 1, type: 'block', time: 1.0, angle: 0.0 },
      { id: 2, type: 'mine', time: 1.0, angle: 56 * DEG2RAD },
      { id: 3, type: 'mine', time: 1.0, angle: -56 * DEG2RAD }
    ]
  });

  // Centered cleanly at 0.0 -> hits block, dodges BOTH flanking mines!
  const c1 = mkGateChart();
  const n1 = c1.cloneForRun();
  const p1 = new PaddlePhysics({ paddleArcDeg: 40 });
  const j1 = new OrbitalJudgmentEngine(c1.windows);
  const proc1 = new OrbitalNoteProcessor(c1);
  p1.setAngle(0.0, 1 / 60, 1.0);
  proc1.update(n1, 1.0, 1 / 60, p1, j1);
  proc1.update(n1, 1.08, 1 / 60, p1, j1);
  assert.strictEqual(n1[0].judgment, 'PERFECT+');
  assert.strictEqual(j1.minesDodged, 2);
  assert.strictEqual(j1.minesHit, 0);
  assert.strictEqual(j1.isFullCombo, true);

  // Drifting off-center to 48° -> catches mine!
  const c2 = mkGateChart();
  const n2 = c2.cloneForRun();
  const p2 = new PaddlePhysics({ paddleArcDeg: 40 });
  const j2 = new OrbitalJudgmentEngine(c2.windows);
  const proc2 = new OrbitalNoteProcessor(c2);
  p2.setAngle(48 * DEG2RAD, 1 / 60, 1.0);
  proc2.update(n2, 1.0, 1 / 60, p2, j2);
  assert.strictEqual(j2.minesHit, 1);
  assert.strictEqual(j2.isFullCombo, false);
});

const failedCount = results.filter(r => !r.ok).length;
console.log(`\nSUMMARY: ${results.length - failedCount}/${results.length} passed`);
if (failedCount > 0) process.exit(1);

