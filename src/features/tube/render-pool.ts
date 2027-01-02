import type { TriadGl } from "@features/tube/gl";
import type { FailureReason, RenderSize } from "@features/tube/protocol";
import type { RenderInput, TriadsPath } from "@features/tube/render";
import type { Stages } from "@features/tube/stages";
import type { CreateSurface, Size, Surface } from "@features/tube/surface";

import { messageOf } from "@features/tube/protocol";
import { renderExportFrame, renderTube, SizeError } from "@features/tube/render";
import { canvasBacked } from "@features/tube/surface";

const MAX_RENDER_WORKERS = 4;
const FRAMES_WAITING_FOR_A_WORKER = 1;
const RGBA_BYTES = 4;
const FLAT_SURFACES_PER_WORKER = { webgl: 8, cpu: 4 };
const FRAME_SURFACES_PER_WORKER = 2;
export const RENDER_MEMORY_BUDGET = 1_610_612_736;
export const READY_TIME_LIMIT_MS = 30_000;

export function renderWorkerCount(cores: number | undefined): number {
  const spare = typeof cores === "number" && Number.isFinite(cores) ? Math.floor(cores) - 1 : 1;
  return Math.max(1, Math.min(MAX_RENDER_WORKERS, spare));
}

export function maxFramesInFlight(workers: number): number {
  return workers + FRAMES_WAITING_FOR_A_WORKER;
}

export type RenderMemory = { frame: Size; flat: Size; path: TriadsPath };

export function renderMemory(workers: number, { frame, flat, path }: RenderMemory): number {
  const frameBytes = frame.width * frame.height * RGBA_BYTES;
  const flatBytes = flat.width * flat.height * RGBA_BYTES;
  const held = FRAME_SURFACES_PER_WORKER * frameBytes + FLAT_SURFACES_PER_WORKER[path] * flatBytes;
  return maxFramesInFlight(workers) * frameBytes + workers * held;
}

export function workersWithinMemory(
  wanted: number,
  memory: RenderMemory,
  budget = RENDER_MEMORY_BUDGET,
): number {
  let workers = Math.max(1, Math.floor(wanted));
  while (workers > 1 && renderMemory(workers, memory) > budget) workers -= 1;
  return workers;
}

export type FrameSettings = { size: RenderSize; stages: Stages; grainSeed: number | undefined };

export type PoolRequest =
  | { type: "start"; grain: Blob | undefined }
  | ({ type: "frame"; id: number; picture: ImageBitmap } & FrameSettings);

export type PoolReply =
  | { type: "ready"; webgl: boolean }
  | { type: "frame"; id: number; frame: VideoFrame }
  | { type: "failed"; message: string; reason?: FailureReason };

export type RenderWorker = {
  postMessage: (request: PoolRequest, transfer: Transferable[]) => void;
  terminate: () => void;
  addEventListener: (
    type: "message" | "error" | "messageerror",
    listener: (event: { data?: unknown }) => void,
  ) => void;
};

export type RenderPool = {
  size: number;
  ready: Promise<readonly boolean[]>;
  render: (picture: ImageBitmap, settings: FrameSettings) => Promise<VideoFrame>;
  close: () => void;
};

export type OpenRenderPool = (
  grain: ImageBitmap | undefined,
  memory: RenderMemory,
) => Promise<RenderPool | null>;

type FrameRequest = {
  picture: ImageBitmap;
  settings: FrameSettings;
  resolve: (frame: VideoFrame) => void;
  reject: (error: Error) => void;
};

const STOPPED = "The render workers have stopped";
const SLOW_TO_START = "The render workers took too long to start";

export function createRenderPool(
  size: number,
  spawn: () => RenderWorker,
  grain: Blob | undefined,
): RenderPool {
  const workers: RenderWorker[] = [];
  const idle: RenderWorker[] = [];
  const queued: FrameRequest[] = [];
  const rendering = new Map<number, FrameRequest & { worker: RenderWorker }>();
  let closed = false;
  let lastId = 0;
  const webgl: boolean[] = [];
  let resolveReady = (_webgl: readonly boolean[]) => {};
  let rejectReady = (_error: Error) => {};
  const ready = new Promise<readonly boolean[]>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  ready.catch(() => undefined);

  const stop = (message: string, reason?: FailureReason) => {
    if (closed) return;
    closed = true;
    clearTimeout(slow);
    for (const worker of workers) worker.terminate();
    const error = reason === "size" ? new SizeError(message) : new Error(message);
    rejectReady(error);
    for (const request of queued.splice(0)) {
      request.picture.close();
      request.reject(error);
    }
    for (const request of rendering.values()) request.reject(error);
    rendering.clear();
  };

  const feed = () => {
    while (!closed && queued.length > 0 && idle.length > 0) {
      const worker = idle.shift();
      const request = queued.shift();
      if (!worker || !request) return;
      lastId += 1;
      rendering.set(lastId, { ...request, worker });
      const { picture, settings } = request;
      try {
        worker.postMessage({ type: "frame", id: lastId, picture, ...settings }, [picture]);
      } catch (error) {
        picture.close();
        stop(messageOf(error));
      }
    }
  };

  const begin = (worker: RenderWorker, hasWebgl: boolean) => {
    idle.push(worker);
    webgl.push(hasWebgl);
    if (webgl.length === size) {
      clearTimeout(slow);
      resolveReady(webgl);
    }
    feed();
  };

  const receive = (worker: RenderWorker, reply: PoolReply) => {
    if (reply.type === "ready") return closed ? undefined : begin(worker, reply.webgl);
    if (reply.type === "failed") return stop(reply.message, reply.reason);
    const request = rendering.get(reply.id);
    if (closed || request?.worker !== worker) return reply.frame.close();
    rendering.delete(reply.id);
    idle.push(worker);
    request.resolve(reply.frame);
    return feed();
  };

  const slow = setTimeout(() => stop(SLOW_TO_START), READY_TIME_LIMIT_MS);

  try {
    for (let index = 0; index < size; index += 1) {
      const worker = spawn();
      workers.push(worker);
      worker.addEventListener("message", (event) => receive(worker, event.data as PoolReply));
      worker.addEventListener("error", () => stop("A render worker failed"));
      worker.addEventListener("messageerror", () => stop("A render worker sent a broken reply"));
      worker.postMessage({ type: "start", grain }, []);
    }
  } catch (error) {
    stop(messageOf(error));
  }

  return {
    size,
    ready,
    render: (picture, settings) =>
      new Promise<VideoFrame>((resolve, reject) => {
        if (closed) {
          picture.close();
          return reject(new Error(STOPPED));
        }
        queued.push({ picture, settings, resolve, reject });
        return feed();
      }),
    close: () => stop(STOPPED),
  };
}

export type FrameServerDeps = {
  post: (reply: PoolReply, transfer: Transferable[]) => void;
  createSurface: CreateSurface;
  createGl: () => TriadGl | null;
  decodeGrain: (file: Blob) => Promise<ImageBitmap>;
  toFrame: (surface: Surface) => VideoFrame;
  backed?: (surface: Surface) => boolean;
  render?: (target: Surface, input: RenderInput) => Promise<boolean>;
};

export function createFrameServer(deps: FrameServerDeps) {
  const render = deps.render ?? renderTube;
  const backed = deps.backed ?? canvasBacked;
  let grain: ImageBitmap | undefined;
  let gl: TriadGl | null = null;
  let target: Surface | undefined;

  const targetFor = ({ width, height }: RenderSize) => {
    if (target) return target;
    const surface = deps.createSurface(width, height);
    if (!backed(surface)) throw new SizeError("The canvas is too large to back");
    target = surface;
    return surface;
  };

  const draw = async (picture: ImageBitmap, settings: FrameSettings) => {
    const surface = targetFor(settings.size);
    await renderExportFrame(render, surface, {
      picture,
      grain,
      ...settings,
      createSurface: deps.createSurface,
      gl,
      glRequired: true,
      isStale: () => false,
    });
    return deps.toFrame(surface);
  };

  return async (request: PoolRequest): Promise<void> => {
    if (request.type === "start") {
      try {
        grain = request.grain && (await deps.decodeGrain(request.grain));
      } catch (error) {
        const message = `A render worker could not decode the grain: ${messageOf(error)}`;
        return deps.post({ type: "failed", message }, []);
      }
      gl = deps.createGl();
      return deps.post({ type: "ready", webgl: gl !== null }, []);
    }
    const { id, picture, size, stages, grainSeed } = request;
    try {
      const frame = await draw(picture, { size, stages, grainSeed });
      deps.post({ type: "frame", id, frame }, [frame]);
    } catch (error) {
      const reason = error instanceof SizeError ? { reason: "size" as const } : {};
      deps.post({ type: "failed", message: messageOf(error), ...reason }, []);
    } finally {
      picture.close();
    }
  };
}
