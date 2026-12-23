'use strict';
/**
 * Cartão de prévia (Open Graph) 1200x630 gerado no servidor, sem
 * dependência pesada: encoder PNG próprio (zlib do Node), fonte bitmap
 * simples, QR do qrcode-generator (já usado no cartão do painel) e
 * decodificador PNG para compor capa/logo quando estão em PNG.
 * Capa/logo em JPEG/WebP não são decodificadas aqui: o cartão usa as
 * cores do salão (o PNG baixado no painel sempre inclui capa/logo).
 */
const zlib = require('node:zlib');

const WIDTH = 1200;
const HEIGHT = 630;

/* ---------------- PNG encoder ---------------- */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    raw[y * (1 + width * 3)] = 0; // filtro None
    Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3)
      .copy(raw, y * (1 + width * 3) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------- PNG decoder (capa/logo em PNG) ---------------- */
// Suporta PNG não entrelaçado, bit depth 8/16, tipos 0/2/3/4/6.
// Qualquer formato fora disso retorna null (cartão segue sem a foto).
function decodePng(buf) {
  try {
    if (!buf || buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50) return null;
    let off = 8;
    let width = 0; let height = 0; let bitDepth = 8; let colorType = 6; let interlace = 0;
    let palette = null; let trns = null;
    const idat = [];
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString('ascii', off + 4, off + 8);
      const data = buf.subarray(off + 8, off + 8 + len);
      if (type === 'IHDR') {
        width = data.readUInt32BE(0); height = data.readUInt32BE(4);
        bitDepth = data[8]; colorType = data[9]; interlace = data[12];
      } else if (type === 'PLTE') palette = data;
      else if (type === 'tRNS') trns = data;
      else if (type === 'IDAT') idat.push(data);
      else if (type === 'IEND') break;
      off += 12 + len;
    }
    if (!width || !height || width > 4000 || height > 4000 || interlace !== 0) return null;
    if (![8, 16].includes(bitDepth)) return null;
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
    if (!channels) return null;
    const bytesPerSample = bitDepth / 8;
    const bpp = channels * bytesPerSample;
    const stride = width * bpp;
    const raw = zlib.inflateSync(Buffer.concat(idat));
    if (raw.length < height * (stride + 1)) return null;
    const rows = [];
    let prev = Buffer.alloc(stride);
    for (let y = 0; y < height; y += 1) {
      const filter = raw[y * (stride + 1)];
      const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride));
      for (let x = 0; x < stride; x += 1) {
        const a = x >= bpp ? line[x - bpp] : 0;
        const b = prev[x] || 0;
        const c = x >= bpp ? (prev[x - bpp] || 0) : 0;
        let v = line[x];
        if (filter === 1) v = (v + a) & 0xff;
        else if (filter === 2) v = (v + b) & 0xff;
        else if (filter === 3) v = (v + Math.floor((a + b) / 2)) & 0xff;
        else if (filter === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
          v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
        } else if (filter !== 0) return null;
        line[x] = v;
      }
      rows.push(line);
      prev = line;
    }
    const sample = (line, idx) => (bitDepth === 16 ? line[idx * 2] : line[idx]);
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const line = rows[y];
      for (let x = 0; x < width; x += 1) {
        const src = x * channels;
        const dst = (y * width + x) * 4;
        if (colorType === 6) {
          rgba[dst] = sample(line, src); rgba[dst + 1] = sample(line, src + 1);
          rgba[dst + 2] = sample(line, src + 2); rgba[dst + 3] = sample(line, src + 3);
        } else if (colorType === 2) {
          rgba[dst] = sample(line, src); rgba[dst + 1] = sample(line, src + 1);
          rgba[dst + 2] = sample(line, src + 2); rgba[dst + 3] = 255;
        } else if (colorType === 4) {
          const g = sample(line, src);
          rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g;
          rgba[dst + 3] = sample(line, src + 1);
        } else if (colorType === 0) {
          const g = sample(line, src);
          rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g; rgba[dst + 3] = 255;
        } else if (colorType === 3) {
          const idx = sample(line, src);
          if (!palette || idx * 3 + 2 >= palette.length) return null;
          rgba[dst] = palette[idx * 3]; rgba[dst + 1] = palette[idx * 3 + 1];
          rgba[dst + 2] = palette[idx * 3 + 2];
          rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
        }
      }
    }
    return { width, height, rgba };
  } catch { return null; }
}
function dataUrlPng(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  return decodePng(Buffer.from(m[1].replace(/\s/g, ''), 'base64'));
}

/* ---------------- desenho ---------------- */
const hexRgb = (hex, fallback) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  const h = m ? m[1] : fallback;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

// Fonte bitmap 5x7 (maiúsculas, dígitos e pontuação básica).
const GLYPHS = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '01010', '00100', '00100', '00100', '01010', '10001'],
  Y: ['10001', '01010', '00100', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '-': ['00000', '00000', '00000', '01110', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '@': ['01110', '10001', '10111', '10101', '10110', '10000', '01110'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  "'": ['00100', '00100', '01000', '00000', '00000', '00000', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
};
const plainText = (v) => String(v || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9 .\-/:@&'!]/g, ' ').replace(/\s+/g, ' ').trim();

function renderSalonCardPng({ salon = {}, publicUrl = '', theme = {} } = {}) {
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
  const primary = hexRgb(theme.primary, '33182a');
  const accent = hexRgb(theme.accent, 'b0445c');
  const onPrimary = hexRgb(theme.onPrimary, 'ffffff');
  const setPx = (x, y, color, alpha = 1) => {
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
    const i = (y * WIDTH + x) * 3;
    if (alpha >= 1) { rgb[i] = color[0]; rgb[i + 1] = color[1]; rgb[i + 2] = color[2]; } else {
      rgb[i] = Math.round(rgb[i] * (1 - alpha) + color[0] * alpha);
      rgb[i + 1] = Math.round(rgb[i + 1] * (1 - alpha) + color[1] * alpha);
      rgb[i + 2] = Math.round(rgb[i + 2] * (1 - alpha) + color[2] * alpha);
    }
  };
  const fillRect = (x, y, w, h, color, alpha = 1) => {
    const x0 = Math.round(x); const y0 = Math.round(y);
    for (let yy = Math.max(0, y0); yy < Math.min(HEIGHT, y0 + Math.round(h)); yy += 1) {
      for (let xx = Math.max(0, x0); xx < Math.min(WIDTH, x0 + Math.round(w)); xx += 1) setPx(xx, yy, color, alpha);
    }
  };
  // Fundo em degradê nas cores do salão.
  for (let y = 0; y < HEIGHT; y += 4) {
    for (let x = 0; x < WIDTH; x += 8) {
      const t = (x / WIDTH) * 0.65 + (y / HEIGHT) * 0.35;
      fillRect(x, y, 8, 4, mix(primary, accent, Math.min(1, t * 0.85)));
    }
  }
  // Capa em PNG cobre o fundo com véu escuro para o texto continuar legível.
  const cover = dataUrlPng(salon.coverDataUrl);
  if (cover) {
    const scale = Math.max(WIDTH / cover.width, HEIGHT / cover.height);
    const sw = WIDTH / scale; const sh = HEIGHT / scale;
    const sx = (cover.width - sw) / 2; const sy = (cover.height - sh) / 2;
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const px = Math.min(cover.width - 1, Math.floor(sx + x / scale));
        const py = Math.min(cover.height - 1, Math.floor(sy + y / scale));
        const i = (py * cover.width + px) * 4;
        const a = cover.rgba[i + 3] / 255;
        if (a > 0) setPx(x, y, [cover.rgba[i], cover.rgba[i + 1], cover.rgba[i + 2]], a);
      }
    }
    fillRect(0, 0, WIDTH, HEIGHT, mix(primary, [0, 0, 0], 0.35), 0.55);
  }
  // Círculos decorativos e moldura.
  const circle = (cx, cy, r, color, alpha) => {
    for (let y = cy - r; y <= cy + r; y += 1) {
      for (let x = cx - r; x <= cx + r; x += 1) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) setPx(x, y, color, alpha);
      }
    }
  };
  circle(1080, 40, 190, accent, 0.28);
  circle(60, 610, 150, accent, 0.22);
  const frame = mix(accent, [255, 255, 255], 0.45);
  fillRect(28, 28, WIDTH - 56, 5, frame, 0.9);
  fillRect(28, HEIGHT - 33, WIDTH - 56, 5, frame, 0.9);
  fillRect(28, 28, 5, HEIGHT - 56, frame, 0.9);
  fillRect(WIDTH - 33, 28, 5, HEIGHT - 56, frame, 0.9);

  const drawText = (text, x, y, scale, color) => {
    let cx = x;
    for (const ch of plainText(text)) {
      const glyph = GLYPHS[ch] || GLYPHS[' '];
      for (let gy = 0; gy < 7; gy += 1) {
        for (let gx = 0; gx < 5; gx += 1) {
          if (glyph[gy][gx] === '1') fillRect(cx + gx * scale, y + gy * scale, scale, scale, color);
        }
      }
      cx += 6 * scale;
    }
    return cx - x;
  };
  const textWidth = (text, scale) => plainText(text).length * 6 * scale - scale;
  const wrap = (text, scale, maxWidth, maxLines) => {
    const words = plainText(text).split(' ').filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (textWidth(test, scale) > maxWidth && line) { lines.push(line); line = word; } else line = test;
      if (lines.length >= maxLines) break;
    }
    if (line && lines.length < maxLines) lines.push(line);
    return lines.length ? lines : ['SALAO AGENDA'];
  };

  // Logo em PNG (círculo) ou inicial do salão.
  const logoCx = 150; const logoCy = 150; const logoR = 74;
  circle(logoCx, logoCy, logoR + 6, frame, 1);
  circle(logoCx, logoCy, logoR, hexRgb(theme.background, 'faf6f1'), 1);
  const logo = dataUrlPng(salon.logoDataUrl);
  if (logo) {
    const scale = Math.max((logoR * 2) / logo.width, (logoR * 2) / logo.height);
    for (let y = logoCy - logoR; y <= logoCy + logoR; y += 1) {
      for (let x = logoCx - logoR; x <= logoCx + logoR; x += 1) {
        if ((x - logoCx) ** 2 + (y - logoCy) ** 2 > logoR * logoR) continue;
        const px = Math.min(logo.width - 1, Math.max(0, Math.floor(logo.width / 2 + (x - logoCx) / scale)));
        const py = Math.min(logo.height - 1, Math.max(0, Math.floor(logo.height / 2 + (y - logoCy) / scale)));
        const i = (py * logo.width + px) * 4;
        const a = logo.rgba[i + 3] / 255;
        if (a > 0) setPx(x, y, [logo.rgba[i], logo.rgba[i + 1], logo.rgba[i + 2]], a);
      }
    }
  } else {
    const initial = plainText(salon.name || 'S').slice(0, 1) || 'S';
    drawText(initial, logoCx - textWidth(initial, 13) / 2, logoCy - 45, 13, primary);
  }

  const name = salon.name || 'Salão Agenda';
  let nameScale = 10;
  let lines = wrap(name, nameScale, 690, 2);
  while (nameScale > 6 && lines.some((l) => textWidth(l, nameScale) > 690)) {
    nameScale -= 1;
    lines = wrap(name, nameScale, 690, 2);
  }
  let y = 268;
  for (const line of lines) {
    drawText(line, 76, y, nameScale, onPrimary);
    y += 7 * nameScale + 18;
  }
  drawText('AGENDE SEU HORARIO', 78, y + 6, 6, mix(onPrimary, accent, 0.35));
  const urlText = String(publicUrl || '').replace(/^https?:\/\//, '');
  const urlLines = wrap(urlText.replace(/\//g, '/ '), 3, 690, 2)
    .map((l) => l.replace(/\/ /g, '/'));
  urlLines.forEach((line, i) => drawText(line, 78, HEIGHT - 104 + i * 34, 3, onPrimary));

  // QR Code do link público em caixa branca.
  try {
    const qrcode = require('qrcode-generator');
    const qr = qrcode(0, 'M');
    qr.addData(String(publicUrl || 'https://arante-softwere-salao-agenda-2.netlify.app'), 'Byte');
    qr.make();
    const count = qr.getModuleCount();
    const box = 330; const boxX = WIDTH - box - 76; const boxY = 118;
    fillRect(boxX - 22, boxY - 22, box + 44, box + 44, [255, 255, 255], 1);
    const qrBox = box - 44; const qrX = boxX + 22; const qrY = boxY + 22;
    const cell = qrBox / count;
    for (let r = 0; r < count; r += 1) {
      for (let c = 0; c < count; c += 1) {
        if (qr.isDark(r, c)) {
          fillRect(
            Math.floor(qrX + c * cell), Math.floor(qrY + r * cell),
            Math.ceil(cell), Math.ceil(cell), [20, 14, 18], 1,
          );
        }
      }
    }
    drawText('APONTE A CAMERA', boxX + (box - textWidth('APONTE A CAMERA', 4)) / 2, boxY + box + 48, 4, onPrimary);
  } catch { /* sem QR, o cartão continua válido com nome e link */ }

  return encodePng(WIDTH, HEIGHT, rgb);
}

module.exports = { renderSalonCardPng, decodePng, encodePng, WIDTH, HEIGHT };
