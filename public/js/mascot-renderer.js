/**
 * AuraBeat Mascot Renderer — Aura-Chan (Cyber Neko Idol)
 * Lightweight layered cel-shaded Canvas 2D mascot shared across Mobile modes:
 *   - 'dash'    : Cyber Dash forward ninja-idol lean + Star-Saber slash
 *   - 'rotaeno' : Holographic Hover-Star surfer leaning with gyro/steering tilt
 *   - 'dreams'  : Concert Idol Stage dancer waving twin penlights to BPM
 */
(function (global) {
  'use strict';

  function drawStar(ctx, cx, cy, outerR, innerR, points) {
    ctx.beginPath();
    const step = Math.PI / points;
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = i * step - Math.PI * 0.5;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function drawWing(ctx, dir, spread, accentColor) {
    ctx.save();
    ctx.scale(dir, 1);
    ctx.rotate(-0.15 + spread * 0.14);
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.moveTo(6, -2);
    ctx.quadraticCurveTo(32, -24, 42, -10);
    ctx.quadraticCurveTo(30, 0, 14, 4);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(8, 3);
    ctx.quadraticCurveTo(26, -6, 33, 6);
    ctx.quadraticCurveTo(20, 12, 8, 9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawTwinTails(ctx, t, tilt, primary, tipColor, variant) {
    const swayA = Math.sin(t * 9.5) * 4.5 + tilt * 8;
    const swayB = Math.cos(t * 9.5) * 4.5 + tilt * 8;
    const flowBack = variant === 'dash' ? -14 : 0;

    // Left twin-tail
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.moveTo(-14, -14);
    ctx.bezierCurveTo(-30 + flowBack, -16 + swayA * 0.5, -38 + flowBack, 6 + swayA, -28 + flowBack, 23 + swayA);
    ctx.bezierCurveTo(-20 + flowBack, 18 + swayA * 0.6, -18, 2, -12, -5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = tipColor;
    ctx.beginPath();
    ctx.arc(-28 + flowBack, 21 + swayA, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Right twin-tail
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.moveTo(14, -14);
    ctx.bezierCurveTo(30 + flowBack * 0.35, -16 + swayB * 0.5, 36 + flowBack * 0.35, 6 + swayB, 27 + flowBack * 0.35, 22 + swayB);
    ctx.bezierCurveTo(19 + flowBack * 0.35, 17 + swayB * 0.6, 17, 2, 12, -5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = tipColor;
    ctx.beginPath();
    ctx.arc(27 + flowBack * 0.35, 20 + swayB, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawEyesAndMouth(ctx, mood) {
    if (mood === 'miss') {
      // Dizzy > < eyes
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-9.5, -7);
      ctx.lineTo(-4.5, -4.5);
      ctx.lineTo(-9.5, -2);
      ctx.moveTo(9.5, -7);
      ctx.lineTo(4.5, -4.5);
      ctx.lineTo(9.5, -2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 3.5, 2.5, Math.PI, 0);
      ctx.stroke();
      return;
    }

    if (mood === 'happy') {
      // Joyful ^ ^ anime smile eyes
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(-6.5, -3.5, 3.6, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(6.5, -3.5, 3.6, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();

      ctx.fillStyle = '#fb7185';
      ctx.beginPath();
      ctx.arc(0, 2.2, 2.8, 0, Math.PI);
      ctx.fill();
      return;
    }

    // Idle or Fever sparkling eyes
    const irisColor = mood === 'fever' ? '#f59e0b' : '#2563eb';
    const glowColor = mood === 'fever' ? '#fef08a' : '#38bdf8';

    for (const ex of [-6.5, 6.5]) {
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.ellipse(ex, -4.5, 3.3, 4.4, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = irisColor;
      ctx.beginPath();
      ctx.ellipse(ex, -3.7, 2.5, 2.7, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = glowColor;
      ctx.beginPath();
      ctx.arc(ex, -2.5, 1.5, 0, Math.PI * 2);
      ctx.fill();

      // Catchlight sparkle
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 1.1, -6.1, 1.3, 0, Math.PI * 2);
      ctx.fill();

      if (mood === 'fever') {
        drawStar(ctx, ex + 0.6, -4.2, 2.0, 0.8, 4);
        ctx.fill();
      }
    }

    // Cat-mouth / idol smile
    if (mood === 'fever') {
      ctx.fillStyle = '#fb7185';
      ctx.beginPath();
      ctx.arc(0, 2.0, 3.2, 0, Math.PI);
      ctx.fill();
    } else {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(-1.8, 2.2, 1.8, 0.1, Math.PI - 0.1);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(1.8, 2.2, 1.8, 0.1, Math.PI - 0.1);
      ctx.stroke();
    }
  }

  function drawPenlight(ctx, hx, hy, angle, stickColor) {
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(angle);
    // Glow outer core
    ctx.fillStyle = `${stickColor}44`;
    ctx.beginPath();
    ctx.roundRect(-4.5, -21, 9, 17, 4.5);
    ctx.fill();
    // Bright neon tube
    ctx.fillStyle = stickColor;
    ctx.beginPath();
    ctx.roundRect(-2.4, -19, 4.8, 14, 2.4);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(-1.1, -18, 2.2, 11, 1.1);
    ctx.fill();
    // Handle
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(-2, -5, 4, 7);
    ctx.restore();
  }

  function draw(ctx, opts = {}) {
    const x = opts.x || 0;
    const y = opts.y || 0;
    const scale = opts.scale || 1;
    const t = opts.songTime || 0;
    const variant = opts.variant || 'dash';
    const mood = opts.feverActive ? 'fever' : (opts.mood || 'idle');
    const tilt = opts.tilt || 0;
    const spinAngle = opts.spinAngle || 0;
    const slashAnim = opts.slashAnim || 0;
    const feverActive = Boolean(opts.feverActive);
    const bass = opts.bassEnergy || 0;
    const bpm = opts.bpm || 120;

    const hairMain = feverActive ? '#fcd34d' : '#22d3ee';
    const hairTip = feverActive ? '#05d594' : '#f43f5e';
    const trimColor = feverActive ? '#ffd166' : '#05d594';
    const accentPink = '#ff4d94';

    const beatAngle = (t * bpm * Math.PI) / 60;
    const bobY = variant === 'dreams'
      ? -Math.abs(Math.sin(beatAngle)) * (4 + bass * 4)
      : Math.sin(t * 11) * 2.4;

    ctx.save();
    ctx.translate(x, y + bobY);
    ctx.scale(scale, scale * (opts.squashY || 1));

    // Variant hoverboard / stage pedestal drawn underneath character
    if (variant === 'rotaeno') {
      ctx.save();
      ctx.rotate(tilt * 0.45);
      ctx.fillStyle = feverActive ? 'rgba(255, 209, 102, 0.28)' : 'rgba(56, 189, 248, 0.24)';
      ctx.beginPath();
      ctx.ellipse(0, 26, 26, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = trimColor;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(0, 25, 22, 5.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Apply pose lean / air spin flip
    const baseTilt = variant === 'dash' ? 0.16 + tilt * 0.25 : tilt * 0.42;
    ctx.rotate(baseTilt + spinAngle);

    // Fever aura wings & halo
    if (feverActive || mood === 'fever') {
      const auraR = 34 + Math.sin(t * 14) * 3.5 + bass * 6;
      ctx.fillStyle = 'rgba(5, 213, 148, 0.18)';
      ctx.beginPath();
      ctx.arc(0, 0, auraR, 0, Math.PI * 2);
      ctx.fill();

      drawWing(ctx, -1, Math.sin(t * 10), 'rgba(255, 209, 102, 0.45)');
      drawWing(ctx, 1, Math.sin(t * 10), 'rgba(5, 213, 148, 0.45)');
    }

    // Back twin-tails
    drawTwinTails(ctx, t, tilt, hairMain, hairTip, variant);

    // Fluttering scarf tail (Dash & Rotaeno)
    if (variant !== 'dreams') {
      const wave = Math.sin(t * 18) * 5;
      ctx.strokeStyle = accentPink;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-6, 6);
      ctx.quadraticCurveTo(-22, 3 + wave, -36, 9 + wave * 0.7);
      ctx.stroke();
    }

    // Cute chibi idol jacket + skirt
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = trimColor;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-9, 6);
    ctx.lineTo(9, 6);
    ctx.lineTo(13, 22);
    ctx.lineTo(-13, 22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Pleated trim + bow crystal
    ctx.fillStyle = accentPink;
    ctx.beginPath();
    ctx.moveTo(-12.5, 19);
    ctx.lineTo(12.5, 19);
    ctx.lineTo(14.5, 23.5);
    ctx.lineTo(-14.5, 23.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = feverActive ? '#ffd166' : '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.lineTo(3.5, 12);
    ctx.lineTo(0, 16);
    ctx.lineTo(-3.5, 12);
    ctx.closePath();
    ctx.fill();

    // Little boots
    const legKick = variant === 'dash' ? Math.sin(t * 16) * 3.5 : 0;
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.roundRect(-8, 22 + legKick * 0.4, 5.5, 6, 2.5);
    ctx.roundRect(2.5, 22 - legKick * 0.4, 5.5, 6, 2.5);
    ctx.fill();

    // Arms & mode props
    if (variant === 'dash') {
      // Star-Saber Mic Blade
      ctx.save();
      ctx.translate(10, 11);
      ctx.rotate(-0.45 + slashAnim * 1.45);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-2, -3, 5, 9);
      ctx.fillStyle = feverActive ? '#ffd166' : '#38bdf8';
      ctx.beginPath();
      ctx.roundRect(-2.5, -24, 5, 22, 2.5);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-1, -22, 2, 18);
      ctx.restore();
    } else if (variant === 'dreams') {
      const waveL = -0.45 + Math.sin(beatAngle) * 0.55;
      const waveR = 0.45 + Math.cos(beatAngle) * 0.55;
      drawPenlight(ctx, -13, 12, waveL, '#38bdf8');
      drawPenlight(ctx, 13, 12, waveR, '#ff4d94');
    } else if (variant === 'rotaeno') {
      const stickWobble = Math.sin(t * 10) * 0.25;
      drawPenlight(ctx, -13, 11, -0.55 + stickWobble, '#38bdf8');
      drawPenlight(ctx, 13, 11, 0.55 - stickWobble, '#05d594');
    }

    // Chibi Head base
    ctx.fillStyle = '#ffe6d8';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, -6, 15.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Warm rosy cheeks
    ctx.fillStyle = 'rgba(251, 113, 133, 0.42)';
    ctx.beginPath();
    ctx.ellipse(-9.5, 0.5, 3.2, 1.8, 0, 0, Math.PI * 2);
    ctx.ellipse(9.5, 0.5, 3.2, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eyes & mouth
    drawEyesAndMouth(ctx, mood);

    // Hair top crown + bangs
    ctx.fillStyle = hairMain;
    ctx.beginPath();
    ctx.arc(0, -8.5, 16, Math.PI * 0.96, Math.PI * 2.04);
    ctx.quadraticCurveTo(11, -7.5, 6.5, -10.5);
    ctx.quadraticCurveTo(1.5, -6.5, 0, -10.5);
    ctx.quadraticCurveTo(-2.5, -6.5, -6.5, -10.5);
    ctx.quadraticCurveTo(-11, -7.5, -16, -8.5);
    ctx.closePath();
    ctx.fill();

    // Sleek anime hair highlight arc
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, -9, 11, Math.PI * 1.18, Math.PI * 1.68);
    ctx.stroke();

    // Cyber Cat-Ear Headphones
    const earLed = feverActive ? '#ffd166' : (Math.sin(beatAngle) > 0 ? '#05d594' : accentPink);
    for (const dir of [-1, 1]) {
      ctx.save();
      ctx.translate(dir * 11, -18);
      ctx.rotate(dir * 0.25);
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-5.5, 4);
      ctx.lineTo(0, -9.5);
      ctx.lineTo(5.5, 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = earLed;
      ctx.beginPath();
      ctx.moveTo(-2.8, 2);
      ctx.lineTo(0, -5);
      ctx.lineTo(2.8, 2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Side headphone earcups
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = trimColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-18, -10.5, 4.5, 10, 2);
    ctx.roundRect(13.5, -10.5, 4.5, 10, 2);
    ctx.fill();
    ctx.stroke();

    // Floating halo in Fever
    if (feverActive) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(0, -31, 10, 3.2, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  global.AuraMascot = { draw };
})(window);

