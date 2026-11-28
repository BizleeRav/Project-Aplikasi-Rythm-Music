const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 256;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter none
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp(v, min = 0, max = 255) {
  return Math.max(min, Math.min(max, v));
}

function blendPixel(buf, x, y, r, g, b, a) {
  if (x < 0 || x >= SIZE || y < 0 || y >= SIZE || a <= 0) return;
  const idx = (y * SIZE + x) * 4;
  const alpha = a / 255;
  const inv = 1 - alpha;
  buf[idx] = clamp(Math.round(buf[idx] * inv + r * alpha));
  buf[idx + 1] = clamp(Math.round(buf[idx + 1] * inv + g * alpha));
  buf[idx + 2] = clamp(Math.round(buf[idx + 2] * inv + b * alpha));
  buf[idx + 3] = clamp(Math.round(buf[idx + 3] + a * (1 - buf[idx + 3] / 255)));
}

function roundedRectDist(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

function generatePixels() {
  const rgba = Buffer.alloc(SIZE * SIZE * 4, 0);
  const cx = SIZE / 2;
  const cy = SIZE / 2;

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const sd = roundedRectDist(x + 0.5, y + 0.5, cx, cy, 118, 118, 52);
      if (sd > 1.2) continue;

      const bgAlpha = sd <= -0.5 ? 255 : clamp(Math.round((1.2 - sd) / 1.7 * 255));
      const t = (x + y) / (SIZE * 2);
      // Deep cosmic dark gradient
      let r = Math.round(10 + 18 * t);
      let g = Math.round(8 + 10 * t);
      let b = Math.round(28 + 30 * (1 - t));

      // Subtle diagonal neon glow
      const glowTopLeft = Math.max(0, 1 - Math.hypot(x - 68, y - 68) / 145);
      const glowBotRight = Math.max(0, 1 - Math.hypot(x - 190, y - 190) / 145);
      r += Math.round(glowTopLeft * 55 + glowBotRight * 12);
      g += Math.round(glowTopLeft * 12 + glowBotRight * 45);
      b += Math.round(glowTopLeft * 45 + glowBotRight * 75);

      const idx = (y * SIZE + x) * 4;
      rgba[idx] = clamp(r);
      rgba[idx + 1] = clamp(g);
      rgba[idx + 2] = clamp(b);
      rgba[idx + 3] = bgAlpha;

      // Outer neon cyan ring (Ka)
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (Math.abs(dist - 82) <= 9) {
        const ringAlpha = clamp(Math.round((1 - Math.max(0, Math.abs(dist - 82) - 6.5) / 2.5) * 240));
        blendPixel(rgba, x, y, 0, 229, 255, ringAlpha);
      }

      // Inner crimson-rose drum ring (Don)
      if (Math.abs(dist - 56) <= 10) {
        const ringAlpha = clamp(Math.round((1 - Math.max(0, Math.abs(dist - 56) - 7.5) / 2.5) * 245));
        blendPixel(rgba, x, y, 255, 59, 107, ringAlpha);
      }

      // Gold inner beat core halo
      if (dist <= 38) {
        const coreAlpha = dist <= 34 ? 225 : clamp(Math.round((38 - dist) / 4 * 225));
        blendPixel(rgba, x, y, 22, 18, 46, coreAlpha);
      }

      // Outer border shine
      if (sd > -3.5 && sd <= 0.5) {
        blendPixel(rgba, x, y, 255, 255, 255, 45);
      }
    }
  }

  // Draw crisp 5-bar waveform / rhythm emblem inside the core
  const bars = [
    { x: cx - 22, h: 16, col: [0, 229, 255] },
    { x: cx - 11, h: 28, col: [255, 209, 102] },
    { x: cx, h: 38, col: [255, 255, 255] },
    { x: cx + 11, h: 28, col: [255, 209, 102] },
    { x: cx + 22, h: 16, col: [255, 59, 107] }
  ];

  for (const bar of bars) {
    const bw = 3.2;
    const bh = bar.h / 2;
    for (let y = Math.floor(cy - bh - 4); y <= Math.ceil(cy + bh + 4); y++) {
      for (let x = Math.floor(bar.x - bw - 2); x <= Math.ceil(bar.x + bw + 2); x++) {
        const d = roundedRectDist(x + 0.5, y + 0.5, bar.x, cy, bw, bh, 3);
        if (d <= 1.0) {
          const a = d <= -0.3 ? 255 : clamp(Math.round((1.0 - d) / 1.3 * 255));
          blendPixel(rgba, x, y, bar.col[0], bar.col[1], bar.col[2], a);
        }
      }
    }
  }

  return rgba;
}

function createIcoFromPng(pngBuffer) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(1, 4); // 1 image

  const dir = Buffer.alloc(16);
  dir[0] = 0; // 256px width
  dir[1] = 0; // 256px height
  dir[2] = 0; // color palette
  dir[3] = 0; // reserved
  dir.writeUInt16LE(1, 4); // color planes
  dir.writeUInt16LE(32, 6); // bits per pixel
  dir.writeUInt32LE(pngBuffer.length, 8);
  dir.writeUInt32LE(6 + 16, 12);

  return Buffer.concat([header, dir, pngBuffer]);
}

const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#14102b"/>
      <stop offset="100%" stop-color="#080714"/>
    </linearGradient>
    <linearGradient id="ring" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ff3b6b"/>
      <stop offset="100%" stop-color="#00e5ff"/>
    </linearGradient>
  </defs>
  <rect x="10" y="10" width="236" height="236" rx="52" fill="url(#bg)" stroke="rgba(255,255,255,0.16)" stroke-width="4"/>
  <circle cx="128" cy="128" r="82" fill="none" stroke="#00e5ff" stroke-width="14"/>
  <circle cx="128" cy="128" r="56" fill="none" stroke="#ff3b6b" stroke-width="16"/>
  <circle cx="128" cy="128" r="36" fill="#16122e"/>
  <rect x="103" y="112" width="6" height="32" rx="3" fill="#00e5ff"/>
  <rect x="114" y="100" width="6" height="56" rx="3" fill="#ffd166"/>
  <rect x="125" y="90" width="6" height="76" rx="3" fill="#ffffff"/>
  <rect x="136" y="100" width="6" height="56" rx="3" fill="#ffd166"/>
  <rect x="147" y="112" width="6" height="32" rx="3" fill="#ff3b6b"/>
</svg>
`;

const root = path.resolve(__dirname, '..');
const iconsDir = path.join(root, 'public', 'icons');
const buildDir = path.join(root, 'build');
fs.mkdirSync(iconsDir, { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });

const pixels = generatePixels();
const pngBuf = encodePNG(SIZE, SIZE, pixels);
const icoBuf = createIcoFromPng(pngBuf);

fs.writeFileSync(path.join(iconsDir, 'icon.png'), pngBuf);
fs.writeFileSync(path.join(iconsDir, 'icon.svg'), svgContent);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuf);

console.log('Generated icon.png, icon.svg, and build/icon.ico successfully.');

