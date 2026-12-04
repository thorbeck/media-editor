import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBuffer, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function createIcon(size, maskable) {
  const pixels = Buffer.alloc(size * (size * 4));
  const background = [23, 21, 29];
  const accent = [216, 189, 255];
  const surface = [247, 244, 250];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      const dx = x - size / 2;
      const dy = y - size / 2;
      const radius = size * (maskable ? 0.5 : 0.36);
      const inside = dx * dx + dy * dy < radius * radius;
      const color = inside ? accent : background;
      pixels[offset] = color[0];
      pixels[offset + 1] = color[1];
      pixels[offset + 2] = color[2];
      pixels[offset + 3] = 255;
    }
  }

  const padding = Math.round(size * (maskable ? 0.27 : 0.22));
  const frameWidth = Math.max(10, Math.round(size * 0.06));
  for (let y = padding; y < size - padding; y += 1) {
    for (let x = padding; x < size - padding; x += 1) {
      const onLeft = x < padding + frameWidth;
      const onRight = x >= size - padding - frameWidth;
      const onTop = y < padding + frameWidth;
      const onBottom = y >= size - padding - frameWidth;
      if (onLeft || onRight || onTop || onBottom) {
        const offset = (y * size + x) * 4;
        pixels[offset] = surface[0];
        pixels[offset + 1] = surface[1];
        pixels[offset + 2] = surface[2];
      }
    }
  }

  const center = size / 2;
  const dotRadius = Math.round(size * 0.09);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - center;
      const dy = y - center;
      if (dx * dx + dy * dy < dotRadius * dotRadius) {
        const offset = (y * size + x) * 4;
        pixels[offset] = background[0];
        pixels[offset + 1] = background[1];
        pixels[offset + 2] = background[2];
      }
    }
  }

  const scanlines = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    scanlines[y * (size * 4 + 1)] = 0;
    pixels.copy(
      scanlines,
      y * (size * 4 + 1) + 1,
      y * size * 4,
      (y + 1) * size * 4,
    );
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("public/icons", { recursive: true });
writeFileSync("public/icons/icon-192.png", createIcon(192, false));
writeFileSync("public/icons/icon-512.png", createIcon(512, false));
writeFileSync("public/icons/icon-maskable-512.png", createIcon(512, true));
