import type { Canvas2D, Size as Box } from "@features/tube/surface";

import { radians as toRadians } from "@features/tube/project";

type Stop = readonly [offset: number, colour: string];

type Ellipse = { rx: number; ry: number; cx: number; cy: number };

const CLEAR_WHITE = "rgb(255 255 255 / 0)";
const CLEAR_BLACK = "rgb(0 0 0 / 0)";
const CORNER_RADIUS = 4;

export function gradientLine(angle: number, box: Box) {
  const dx = Math.sin(toRadians(angle));
  const dy = -Math.cos(toRadians(angle));
  const half = (Math.abs(box.width * dx) + Math.abs(box.height * dy)) / 2;
  const centreX = box.width / 2;
  const centreY = box.height / 2;
  return {
    x0: centreX - dx * half,
    y0: centreY - dy * half,
    x1: centreX + dx * half,
    y1: centreY + dy * half,
  };
}

function addStops(gradient: CanvasGradient, stops: readonly Stop[]) {
  for (const [offset, colour] of stops) gradient.addColorStop(offset, colour);
}

function fillLinear(context: Canvas2D, box: Box, angle: number, stops: readonly Stop[]) {
  const line = gradientLine(angle, box);
  const gradient = context.createLinearGradient(line.x0, line.y0, line.x1, line.y1);
  addStops(gradient, stops);
  context.fillStyle = gradient;
  context.fillRect(0, 0, box.width, box.height);
}

function fillRadial(context: Canvas2D, box: Box, ellipse: Ellipse, stops: readonly Stop[]) {
  const radiusX = ellipse.rx * box.width;
  const squash = (ellipse.ry * box.height) / radiusX;
  const gradient = context.createRadialGradient(0, 0, 0, 0, 0, radiusX);
  addStops(gradient, stops);
  context.translate(ellipse.cx * box.width, ellipse.cy * box.height);
  context.scale(1, squash);
  context.fillStyle = gradient;
  context.fillRect(
    -ellipse.cx * box.width,
    (-ellipse.cy * box.height) / squash,
    box.width,
    box.height / squash,
  );
}

function clipCorners(context: Canvas2D, box: Box, radius: number) {
  context.globalCompositeOperation = "destination-in";
  context.fillStyle = "#000";
  context.beginPath();
  context.roundRect(0, 0, box.width, box.height, radius);
  context.fill();
}

type Area = readonly [left: number, top: number, right: number, bottom: number];

const MARGIN = 2;

function corners(box: Box, width: number, height: number): Area[] {
  return [
    [0, 0, width, height],
    [box.width - width, 0, box.width, height],
    [0, box.height - height, width, box.height],
    [box.width - width, box.height - height, box.width, box.height],
  ];
}

function within(context: Canvas2D, areas: readonly Area[] | false, paint: () => void) {
  context.save();
  if (areas) {
    context.beginPath();
    for (const [left, top, right, bottom] of areas) {
      const x = Math.floor(left) - MARGIN;
      const y = Math.floor(top) - MARGIN;
      context.rect(x, y, Math.ceil(right) + MARGIN - x, Math.ceil(bottom) + MARGIN - y);
    }
    context.clip();
  }
  paint();
  context.restore();
}

export function applyEffects(context: Canvas2D, box: Box, unit: number, software = false) {
  const { width, height } = box;
  within(context, software && [[0, 0, 0.34 * width + 0.138 * height, height]], () =>
    fillLinear(context, box, 112, [
      [0, "rgb(255 255 255 / 0.09)"],
      [0.34, CLEAR_WHITE],
    ]),
  );
  within(context, software && [[0, 0, 0.64 * width, 0.36 * height]], () =>
    fillRadial(context, box, { rx: 0.6, ry: 0.4, cx: 0.22, cy: 0.08 }, [
      [0, "rgb(255 255 255 / 0.06)"],
      [0.7, CLEAR_WHITE],
    ]),
  );
  within(context, software && corners(box, 0.221 * width, 0.175 * height), () =>
    fillRadial(context, box, { rx: 1.18, ry: 1.08, cx: 0.5, cy: 0.5 }, [
      [0.52, CLEAR_BLACK],
      [1, "rgb(0 0 0 / 0.5)"],
    ]),
  );
  const radius = CORNER_RADIUS * unit;
  within(context, software && corners(box, radius, radius), () =>
    clipCorners(context, box, radius),
  );
}
