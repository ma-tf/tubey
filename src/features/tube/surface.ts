export type Surface = HTMLCanvasElement | OffscreenCanvas;

export type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export type CreateSurface = (width: number, height: number) => Surface;

function isOffscreen(surface: Surface): surface is OffscreenCanvas {
  return "convertToBlob" in surface;
}

export function context2d(surface: Surface, readback = false): Canvas2D | null {
  const options: CanvasRenderingContext2DSettings = { willReadFrequently: readback };
  if (isOffscreen(surface)) return surface.getContext("2d", options);
  return surface.getContext("2d", options);
}

const GL_OPTIONS: WebGLContextAttributes = {
  alpha: false,
  antialias: false,
  depth: false,
  stencil: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: true,
};

export function contextGl(surface: Surface): WebGL2RenderingContext | null {
  if (isOffscreen(surface)) return surface.getContext("webgl2", GL_OPTIONS);
  return surface.getContext("webgl2", GL_OPTIONS);
}

export const offscreenSurface: CreateSurface = (width, height) =>
  new OffscreenCanvas(width, height);

export const documentSurface: CreateSurface = (width, height) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

const LOSSY_QUALITY = 0.95;

function encodeSurface(surface: Surface, type: string): Promise<Blob | null> {
  if (isOffscreen(surface)) return surface.convertToBlob({ type, quality: LOSSY_QUALITY });
  return new Promise((resolve) => surface.toBlob(resolve, type, LOSSY_QUALITY));
}

export async function surfaceToBlob(surface: Surface, type: string): Promise<Blob | null> {
  const blob = await encodeSurface(surface, type);
  return blob?.type === type ? blob : null;
}

export function canvasBacked(surface: Surface): boolean {
  const { width, height } = surface;
  if (width < 1 || height < 1) return false;
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ] as const;
  try {
    const context = context2d(surface, true);
    if (!context) return false;
    context.fillStyle = "#fff";
    for (const [x, y] of corners) context.fillRect(x, y, 1, 1);
    const backed = corners.every(([x, y]) => {
      const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(x, y, 1, 1).data;
      return alpha === 255 && red > 240 && green > 240 && blue > 240;
    });
    context.clearRect(0, 0, width, height);
    return backed;
  } catch {
    return false;
  }
}

export async function loadBitmap(url: string): Promise<ImageBitmap | undefined> {
  try {
    const response = await fetch(url, { mode: "cors", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return undefined;
    return await createImageBitmap(await response.blob());
  } catch {
    return undefined;
  }
}

export function decodeFile(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
