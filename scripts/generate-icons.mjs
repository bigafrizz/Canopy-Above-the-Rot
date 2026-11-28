import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../packages/client/public/icons');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Minimal CRC32 table for valid PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRGBA(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width || y >= width) return;
  const idx = (y * width + x) * 4;
  const alpha = a / 255;
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = 255;
}

function fillCircle(buf, w, cx, cy, rad, r, g, b, a = 255) {
  const minX = Math.max(0, Math.floor(cx - rad - 1));
  const maxX = Math.min(w - 1, Math.ceil(cx + rad + 1));
  const minY = Math.max(0, Math.floor(cy - rad - 1));
  const maxY = Math.min(w - 1, Math.ceil(cy + rad + 1));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= rad - 0.5) {
        blendPixel(buf, w, x, y, r, g, b, a);
      } else if (d < rad + 0.5) {
        blendPixel(buf, w, x, y, r, g, b, Math.round(a * (rad + 0.5 - d)));
      }
    }
  }
}

function fillRect(buf, w, x0, y0, rw, rh, r, g, b, a = 255) {
  const minX = Math.max(0, Math.floor(x0));
  const maxX = Math.min(w - 1, Math.ceil(x0 + rw));
  const minY = Math.max(0, Math.floor(y0));
  const maxY = Math.min(w - 1, Math.ceil(y0 + rh));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      blendPixel(buf, w, x, y, r, g, b, a);
    }
  }
}

function renderCanopyIcon(size, maskable = false) {
  const buf = Buffer.alloc(size * size * 4);
  const s = maskable ? size * 0.78 : size;
  const ox = (size - s) * 0.5;
  const oy = (size - s) * 0.5;

  // Deep forest night-to-emerald radial backdrop
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - size * 0.5) / (size * 0.65);
      const dy = (y - size * 0.36) / (size * 0.65);
      const t = Math.min(1, Math.hypot(dx, dy));
      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(22 * (1 - t) + 9 * t);
      buf[idx + 1] = Math.round(64 * (1 - t) + 19 * t);
      buf[idx + 2] = Math.round(52 * (1 - t) + 16 * t);
      buf[idx + 3] = 255;
    }
  }

  // Sunlit golden halo behind Mother Tree crown
  fillCircle(buf, size, ox + s * 0.5, oy + s * 0.38, s * 0.36, 251, 191, 36, 38);

  // Subtle emerald ring frame (non-maskable only)
  if (!maskable) {
    const cx = size * 0.5;
    const cy = size * 0.5;
    const outer = size * 0.47;
    const inner = size * 0.445;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d >= inner && d <= outer) {
          blendPixel(buf, size, x, y, 52, 211, 153, 120);
        }
      }
    }
  }

  // Mist band at forest floor
  fillRect(buf, size, 0, oy + s * 0.78, size, size, 16, 38, 30, 165);

  // Colossal Mother Tree Redwood Trunk
  fillRect(buf, size, ox + s * 0.41, oy + s * 0.48, s * 0.18, s * 0.36, 89, 51, 34, 255);
  fillRect(buf, size, ox + s * 0.44, oy + s * 0.48, s * 0.06, s * 0.36, 120, 72, 46, 255);
  // Flared roots
  fillRect(buf, size, ox + s * 0.34, oy + s * 0.77, s * 0.32, s * 0.07, 74, 42, 27, 255);

  // Wooden Home-Base Main Deck
  fillRect(buf, size, ox + s * 0.25, oy + s * 0.52, s * 0.50, s * 0.065, 166, 108, 62, 255);
  fillRect(buf, size, ox + s * 0.25, oy + s * 0.515, s * 0.50, s * 0.018, 214, 162, 109, 255);

  // Multi-tiered sculpted Emerald Canopy Crown
  fillCircle(buf, size, ox + s * 0.30, oy + s * 0.43, s * 0.16, 22, 101, 68, 255);
  fillCircle(buf, size, ox + s * 0.70, oy + s * 0.43, s * 0.16, 22, 101, 68, 255);
  fillCircle(buf, size, ox + s * 0.50, oy + s * 0.33, s * 0.22, 34, 148, 98, 255);
  fillCircle(buf, size, ox + s * 0.43, oy + s * 0.30, s * 0.14, 52, 211, 153, 220);
  fillCircle(buf, size, ox + s * 0.58, oy + s * 0.36, s * 0.13, 16, 163, 108, 225);

  // Glowing Amber Campfire Beacon on the Mother Tree Deck
  fillCircle(buf, size, ox + s * 0.50, oy + s * 0.50, s * 0.052, 251, 146, 60, 235);
  fillCircle(buf, size, ox + s * 0.50, oy + s * 0.495, s * 0.028, 254, 240, 138, 255);

  // Stylized Hang Glider silhouette soaring top-right
  fillCircle(buf, size, ox + s * 0.74, oy + s * 0.22, s * 0.045, 56, 189, 248, 210);
  fillCircle(buf, size, ox + s * 0.78, oy + s * 0.23, s * 0.032, 224, 242, 254, 230);

  return encodePngRGBA(size, size, buf);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="35%" r="65%">
      <stop offset="0%" stop-color="#174436"/>
      <stop offset="100%" stop-color="#091310"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="96" fill="url(#bg)"/>
  <circle cx="256" cy="195" r="165" fill="#fbbf24" opacity="0.14"/>
  <rect x="210" y="250" width="92" height="190" rx="14" fill="#593322"/>
  <rect x="172" y="395" width="168" height="36" rx="12" fill="#4a2a1b"/>
  <rect x="128" y="264" width="256" height="32" rx="10" fill="#a66c3e"/>
  <rect x="128" y="262" width="256" height="8" rx="4" fill="#d6a26d"/>
  <circle cx="155" cy="222" r="78" fill="#166544"/>
  <circle cx="357" cy="222" r="78" fill="#166544"/>
  <circle cx="256" cy="172" r="110" fill="#229462"/>
  <circle cx="222" cy="154" r="68" fill="#34d399" opacity="0.86"/>
  <circle cx="256" cy="256" r="24" fill="#fb923c"/>
  <circle cx="256" cy="254" r="12" fill="#fef08a"/>
  <polygon points="392,98 446,126 392,118 352,134" fill="#38bdf8" stroke="#fef08a" stroke-width="5"/>
</svg>
`;

fs.writeFileSync(path.join(OUT_DIR, 'icon.svg'), svg, 'utf-8');
fs.writeFileSync(path.join(OUT_DIR, 'icon-192.png'), renderCanopyIcon(192, false));
fs.writeFileSync(path.join(OUT_DIR, 'icon-512.png'), renderCanopyIcon(512, false));
fs.writeFileSync(path.join(OUT_DIR, 'icon-maskable-512.png'), renderCanopyIcon(512, true));

console.log('Generated PWA icons in', OUT_DIR);
