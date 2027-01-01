import { deflateSync, inflateSync, crc32 } from "node:zlib";

export type Image = { width: number; height: number; data: Buffer };

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

export function encodePng(image: Image): Buffer {
  const { width, height, data } = image;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1)
    data.copy(raw, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function paeth(left: number, up: number, corner: number): number {
  const guess = left + up - corner;
  const toLeft = Math.abs(guess - left);
  const toUp = Math.abs(guess - up);
  const toCorner = Math.abs(guess - corner);
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

function unfilter(raw: Buffer, height: number, stride: number, step: number): Buffer {
  const out = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)] ?? 0;
    const from = row * (stride + 1) + 1;
    const to = row * stride;
    for (let index = 0; index < stride; index += 1) {
      const left = index >= step ? (out[to + index - step] ?? 0) : 0;
      const up = row > 0 ? (out[to + index - stride] ?? 0) : 0;
      const corner = row > 0 && index >= step ? (out[to + index - stride - step] ?? 0) : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter];
      if (predicted === undefined) throw new Error(`Unknown PNG filter ${filter}`);
      out[to + index] = ((raw[from + index] ?? 0) + predicted) & 255;
    }
  }
  return out;
}

function expand(rgb: Buffer, pixels: number): Buffer {
  const data = Buffer.alloc(pixels * 4, 255);
  for (let pixel = 0; pixel < pixels; pixel += 1)
    rgb.copy(data, pixel * 4, pixel * 3, pixel * 3 + 3);
  return data;
}

export function decodePng(bytes: Buffer): Image {
  if (!bytes.subarray(0, 8).equals(SIGNATURE)) throw new Error("Not a PNG");
  const parts: Buffer[] = [];
  let header: Buffer | undefined;
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") header = data;
    if (type === "IDAT") parts.push(data);
    offset += length + 12;
  }
  if (!header) throw new Error("The PNG has no header");
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const [depth, colour, , , interlace] = header.subarray(8);
  const step = colour === 6 ? 4 : colour === 2 ? 3 : 0;
  if (depth !== 8 || step === 0 || interlace !== 0)
    throw new Error(`Unsupported PNG: depth ${depth}, colour type ${colour}`);
  const pixels = unfilter(inflateSync(Buffer.concat(parts)), height, width * step, step);
  return { width, height, data: step === 4 ? pixels : expand(pixels, width * height) };
}
