export type Placement = { x: number; y: number; scale: number };

export type Projector = (x: number, y: number, out: Placement) => void;

export function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

const SCALE = 1.06;
const COS_X = Math.cos(radians(1.5));
const SIN_X = Math.sin(radians(1.5));
const COS_Y = Math.cos(radians(-4));
const SIN_Y = Math.sin(radians(-4));

export type Homography = readonly number[];

const IDENTITY: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function tubeHomography(width: number, tilt = true): Homography {
  if (!tilt) return IDENTITY;
  const depth = -1 / (width * 1.5);
  return [
    COS_Y * SCALE,
    0,
    0,
    SIN_X * SIN_Y * SCALE,
    COS_X * SCALE,
    0,
    depth * COS_X * -SIN_Y * SCALE,
    depth * SIN_X * SCALE,
    1,
  ];
}

function cofactor(h: Homography, row: number, column: number): number {
  const rows = [0, 1, 2].filter((index) => index !== row);
  const columns = [0, 1, 2].filter((index) => index !== column);
  const [r0 = 0, r1 = 0] = rows;
  const [c0 = 0, c1 = 0] = columns;
  const minor =
    (h[r0 * 3 + c0] ?? 0) * (h[r1 * 3 + c1] ?? 0) - (h[r0 * 3 + c1] ?? 0) * (h[r1 * 3 + c0] ?? 0);
  return (row + column) % 2 === 0 ? minor : -minor;
}

export function invertHomography(h: Homography): Homography {
  const determinant = [0, 1, 2].reduce(
    (sum, column) => sum + (h[column] ?? 0) * cofactor(h, 0, column),
    0,
  );
  return [0, 1, 2].flatMap((row) =>
    [0, 1, 2].map((column) => cofactor(h, column, row) / determinant),
  );
}

export function applyHomography(h: Homography, x: number, y: number, out: Placement) {
  const w = (h[6] ?? 0) * x + (h[7] ?? 0) * y + (h[8] ?? 0) || 1;
  out.x = ((h[0] ?? 0) * x + (h[1] ?? 0) * y + (h[2] ?? 0)) / w;
  out.y = ((h[3] ?? 0) * x + (h[4] ?? 0) * y + (h[5] ?? 0)) / w;
  out.scale = 1 / w;
}

export function tubeProjector(width: number, height: number, tilt = true): Projector {
  const homography = tubeHomography(width, tilt);
  const centreX = width / 2;
  const centreY = height / 2;
  return (x, y, out) => {
    applyHomography(homography, x - centreX, y - centreY, out);
    out.x += centreX;
    out.y += centreY;
  };
}
