import type { ImageType } from "@features/tube/formats";
import type { TriadGl } from "@features/tube/gl";
import type { TubeReply, TubeRequest } from "@features/tube/protocol";
import type { Stages, SwitchableStage } from "@features/tube/stages";
import type { CreateSurface, Surface } from "@features/tube/surface";

import { encodeImage } from "@features/tube/encoders";
import { createTriadGl } from "@features/tube/gl";
import { isTubeReply } from "@features/tube/protocol";
import { renderTube } from "@features/tube/render";
import { createTubeRenderer } from "@features/tube/renderer";
import { ALL_STAGES } from "@features/tube/stages";
import {
  context2d,
  decodeFile,
  documentSurface,
  loadBitmap,
  loadFile,
  offscreenSurface,
} from "@features/tube/surface";
import { GRAIN_SRC, paintTriads } from "@features/tube/triads";

import type { Counters, Faults, ProbeReply, ProbeRequest } from "#golden/probe.ts";

import { readCounters, setFaults } from "#golden/probe.ts";

export type Size = { width: number; height: number; unit: number };

export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

export type ClientKind = "probed" | "worker" | "local" | "bench";

export type Client = {
  send: (request: TubeRequest) => void;
  attach: () => void;
  reply: (job: number) => Promise<TubeReply>;
  counters: () => Promise<Counters | undefined>;
  faults: (faults: Faults) => Promise<void>;
  screen: () => Promise<Pixels>;
  settle: () => Promise<void>;
  dispose: () => void;
};

export type RenderOptions = {
  source: ImageBitmap;
  grain: ImageBitmap | undefined;
  size: Size;
  readback: boolean;
  gl: TriadGl | null;
  stages: Stages;
  grainSeed?: number;
  createSurface?: CreateSurface;
  isStale?: () => boolean;
  target?: Surface;
};

export type TriadsOptions = {
  source: ImageBitmap;
  grain: ImageBitmap | undefined;
  pixelScale: number;
  readback: boolean;
  gl: boolean;
};

const COMPOSITION_SCALE = 3;
const REPLY_TIMEOUT = 120_000;

export const decodeSource = decodeFile;

export const createSurface = offscreenSurface;

export const createGl = createTriadGl;

export function withoutStages(off: readonly SwitchableStage[]): Stages {
  return { ...ALL_STAGES, ...Object.fromEntries(off.map((id) => [id, false])) };
}

export const encodeSurface = (surface: Surface, type: string) =>
  encodeImage(surface, type as ImageType);

let grain: Promise<ImageBitmap> | undefined;
let gl: TriadGl | undefined;

export function loadGrain(): Promise<ImageBitmap> {
  grain ??= loadBitmap(GRAIN_SRC).then((bitmap) => {
    if (!bitmap) throw new Error(`The grain did not load from ${GRAIN_SRC}`);
    return bitmap;
  });
  return grain;
}

export async function loadGrainFile(): Promise<Blob> {
  const file = await loadFile(GRAIN_SRC);
  if (!file) throw new Error(`The grain file did not load from ${GRAIN_SRC}`);
  return file;
}

export function pageGl(): TriadGl {
  gl ??= createTriadGl(offscreenSurface) ?? undefined;
  if (!gl) throw new Error("WebGL2 did not initialise on this page");
  return gl;
}

export function readPixels(surface: Surface, readback: boolean): Pixels {
  const context = context2d(surface, readback);
  if (!context) throw new Error("The surface has no 2D context");
  const { width, height } = surface;
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

export function flush(surface: Surface, readback: boolean) {
  context2d(surface, readback)?.getImageData(0, 0, 1, 1);
}

export function copyPixels(surface: Surface | ImageBitmap): Pixels {
  const { width, height } = surface;
  const copy = new OffscreenCanvas(width, height);
  const context = copy.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No 2D context to copy into");
  context.globalCompositeOperation = "copy";
  context.drawImage(surface, 0, 0);
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

export async function renderDirect(options: RenderOptions): Promise<Surface> {
  const target = options.target ?? offscreenSurface(1, 1);
  const done = await renderTube(target, {
    picture: options.source,
    grain: options.grain,
    ...options.size,
    createSurface: options.createSurface ?? offscreenSurface,
    isStale: options.isStale ?? (() => false),
    readback: options.readback,
    gl: options.gl,
    stages: options.stages,
    grainSeed: options.grainSeed,
  });
  if (!done) throw new Error("renderTube did not render");
  return target;
}

export async function triadsDirect(options: TriadsOptions): Promise<Pixels> {
  const lit = await paintTriads(offscreenSurface(1, 1), {
    source: options.source,
    grain: options.grain,
    width: options.source.width * COMPOSITION_SCALE,
    height: options.source.height * COMPOSITION_SCALE,
    pixelScale: options.pixelScale,
    createSurface: offscreenSurface,
    isStale: () => false,
    readback: options.readback,
    gl: options.gl ? pageGl() : null,
    stages: ALL_STAGES,
  });
  if (!lit) throw new Error("paintTriads did not paint");
  return copyPixels(lit);
}

function inbox() {
  const ready = new Map<number, TubeReply>();
  const waiting = new Map<
    number,
    { resolve: (reply: TubeReply) => void; reject: (error: Error) => void }
  >();
  let crashed: Error | undefined;
  return {
    push: (reply: TubeReply) => {
      const waiter = waiting.get(reply.job);
      waiting.delete(reply.job);
      if (waiter) waiter.resolve(reply);
      else ready.set(reply.job, reply);
    },
    crash: (error: Error) => {
      crashed = error;
      for (const waiter of waiting.values()) waiter.reject(error);
      waiting.clear();
    },
    take: (job: number) =>
      new Promise<TubeReply>((resolve, reject) => {
        const reply = ready.get(job);
        if (reply) return resolve(reply);
        if (crashed) return reject(crashed);
        const timer = setTimeout(() => reject(new Error(`No reply to job ${job}`)), REPLY_TIMEOUT);
        waiting.set(job, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject,
        });
      }),
  };
}

function frames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) =>
      left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1));
    step(count);
  });
}

function screenCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  return canvas;
}

function workerClient(kind: ClientKind): Client {
  const probe = kind !== "worker";
  const worker = probe
    ? new Worker(new URL("./probe.worker.ts", import.meta.url), { type: "module", name: kind })
    : new Worker(new URL("../../src/features/tube/tube.worker.ts", import.meta.url), {
        type: "module",
      });
  const replies = inbox();
  const canvas = screenCanvas();
  let probed: ((reply: ProbeReply) => void) | undefined;
  worker.addEventListener("message", (event: MessageEvent<unknown>) => {
    const data = event.data as { probe?: unknown } | null;
    if (typeof data?.probe === "string") probed?.(data as ProbeReply);
    else if (isTubeReply(event.data)) replies.push(event.data);
  });
  worker.addEventListener("error", (event) => replies.crash(new Error(`Worker: ${event.message}`)));
  const ask = (request: ProbeRequest) =>
    new Promise<ProbeReply>((resolve, reject) => {
      if (!probe) return reject(new Error("The real worker has no probe"));
      probed = resolve;
      return worker.postMessage(request);
    });
  const shown = async () => {
    await frames(3);
    return copyPixels(canvas);
  };
  const probedScreen = async () => {
    const reply = await ask({ probe: "screen" });
    if (reply.probe !== "screen") throw new Error("The worker did not return the screen");
    return reply;
  };
  return {
    send: (request) => worker.postMessage(request),
    attach: () => {
      const offscreen = canvas.transferControlToOffscreen();
      worker.postMessage({ type: "attach", canvas: offscreen } satisfies TubeRequest, [offscreen]);
    },
    reply: replies.take,
    counters: async () => {
      if (!probe) return undefined;
      const reply = await ask({ probe: "counters" });
      return reply.probe === "counters" ? reply.counters : undefined;
    },
    faults: async (faults) => {
      await ask({ probe: "faults", faults });
    },
    screen: probe ? probedScreen : shown,
    settle: async () => {
      await ask({ probe: "settle" });
    },
    dispose: () => {
      worker.terminate();
      canvas.remove();
    },
  };
}

function localClient(): Client {
  const replies = inbox();
  const canvas = screenCanvas();
  const handle = createTubeRenderer(replies.push, documentSurface);
  return {
    send: (request) => void handle(request),
    attach: () => void handle({ type: "attach", canvas }),
    reply: replies.take,
    counters: () => Promise.resolve(readCounters()),
    faults: (faults) => Promise.resolve(setFaults(faults)),
    screen: () => Promise.resolve(readPixels(canvas, false)),
    settle: () => Promise.resolve(flush(canvas, false)),
    dispose: () => canvas.remove(),
  };
}

export function createClient(kind: ClientKind): Client {
  return kind === "local" ? localClient() : workerClient(kind);
}
