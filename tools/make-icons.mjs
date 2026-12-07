// Draws the extension icon (graphite tile, threshold rail, vermilion notch) as PNGs. No dependencies.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons');
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size) {
  const S = 4; // supersampling
  const px = Buffer.alloc(size * size * 4);
  const ink = [28, 32, 36], paper = [246, 245, 241], sig = [205, 62, 34];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let acc = [0, 0, 0, 0];
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const u = (x + (sx + 0.5) / S) / size, v = (y + (sy + 0.5) / S) / size;
      const r = 0.2, dx = Math.max(Math.abs(u - 0.5) - (0.5 - r), 0), dy = Math.max(Math.abs(v - 0.5) - (0.5 - r), 0);
      if (dx * dx + dy * dy > r * r) continue;
      let col = ink;
      if (Math.abs(v - 0.5) < 0.055 && u > 0.16 && u < 0.84) col = [120, 126, 132];
      if (Math.hypot(u - 0.36, v - 0.5) < 0.13) col = paper;
      if (Math.abs(u - 0.66) < 0.06 && Math.abs(v - 0.5) < 0.27) col = sig;
      acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2]; acc[3] += 255;
    }
    const n = S * S, i = (y * size + x) * 4, a = acc[3] / n;
    if (a > 0) { px[i] = acc[0] / (acc[3] / 255); px[i + 1] = acc[1] / (acc[3] / 255); px[i + 2] = acc[2] / (acc[3] / 255); }
    px[i + 3] = a;
  }
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const s of [16, 32, 48, 128]) writeFileSync(join(out, `icon${s}.png`), png(s));
console.log('icons written');
