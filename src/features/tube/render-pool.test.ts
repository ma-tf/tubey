import type { RenderInput } from "@features/tube/render";
import type { PoolReply, PoolRequest, RenderWorker } from "@features/tube/render-pool";
import type { Surface } from "@features/tube/surface";

import { SizeError } from "@features/tube/render";
import {
  createFrameServer,
  createRenderPool,
  maxFramesInFlight,
  READY_TIME_LIMIT_MS,
  RENDER_MEMORY_BUDGET,
  renderMemory,
  renderWorkerCount,
  workersWithinMemory,
} from "@features/tube/render-pool";
import { ALL_STAGES } from "@features/tube/stages";
import { GlLostError } from "@features/tube/triads";
import { describe, expect, it, vi } from "vite-plus/test";

const settings = { size: { width: 30, height: 20, unit: 1 }, stages: ALL_STAGES, grainSeed: 40 };

type Listener = (event: { data?: unknown }) => void;

function picture() {
  return { width: 40, height: 30, close: vi.fn<() => void>() };
}

const asBitmap = (made: ReturnType<typeof picture>) => made as unknown as ImageBitmap;

function videoFrame() {
  const close = vi.fn<() => void>();
  return { frame: { close } as unknown as VideoFrame, close };
}

function workers() {
  const spawned: {
    sent: { request: PoolRequest; transfer: Transferable[] }[];
    terminate: ReturnType<typeof vi.fn<() => void>>;
    emit: (type: "message" | "error" | "messageerror", data?: PoolReply) => void;
    frames: () => Extract<PoolRequest, { type: "frame" }>[];
  }[] = [];
  const spawn = (): RenderWorker => {
    const listeners = new Map<string, Listener[]>();
    const sent: { request: PoolRequest; transfer: Transferable[] }[] = [];
    const terminate = vi.fn<() => void>();
    spawned.push({
      sent,
      terminate,
      emit: (type, data) => {
        for (const listener of listeners.get(type) ?? []) listener({ data });
      },
      frames: () => sent.flatMap(({ request }) => (request.type === "frame" ? [request] : [])),
    });
    return {
      postMessage: (request, transfer) => sent.push({ request, transfer }),
      terminate,
      addEventListener: (type, listener) =>
        listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    };
  };
  const ready = () => {
    for (const worker of spawned) worker.emit("message", { type: "ready", webgl: true });
  };
  return { spawn, spawned, ready };
}

function startedPool(size: number) {
  const made = workers();
  const pool = createRenderPool(size, made.spawn, undefined);
  made.ready();
  return { ...made, pool };
}

describe("createRenderPool", () => {
  it("starts each worker with the Grain file, for the worker to decode itself", () => {
    const { spawn, spawned } = workers();
    const grain = new Blob(["grain"]);

    createRenderPool(2, spawn, grain);

    expect(spawned.map((worker) => worker.sent)).toEqual([
      [{ request: { type: "start", grain }, transfer: [] }],
      [{ request: { type: "start", grain }, transfer: [] }],
    ]);
  });

  it("is never ready when a worker cannot decode the Grain file", async () => {
    const { spawn, spawned } = workers();
    const pool = createRenderPool(2, spawn, new Blob(["grain"]));

    spawned[0]?.emit("message", { type: "ready", webgl: true });
    spawned[1]?.emit("message", { type: "failed", message: "The grain is broken" });

    await expect(pool.ready).rejects.toThrow("The grain is broken");
    expect(spawned.map((worker) => worker.terminate.mock.calls.length)).toEqual([1, 1]);
  });

  it("starts its workers without a Grain texture where there is none", () => {
    const { spawn, spawned } = workers();

    createRenderPool(1, spawn, undefined);

    expect(spawned[0]?.sent).toEqual([
      { request: { type: "start", grain: undefined }, transfer: [] },
    ]);
  });

  it("is ready once every worker has answered", async () => {
    const { spawn, spawned } = workers();
    const pool = createRenderPool(2, spawn, undefined);
    let ready = false;
    void pool.ready.then(() => {
      ready = true;
    });

    spawned[0]?.emit("message", { type: "ready", webgl: true });
    await Promise.resolve();
    expect(ready).toBe(false);
    spawned[1]?.emit("message", { type: "ready", webgl: true });
    await pool.ready;

    expect(ready).toBe(true);
  });

  it("sends a Frame to a worker only once that worker is ready", () => {
    const { spawn, spawned } = workers();
    const pool = createRenderPool(2, spawn, undefined);
    const first = asBitmap(picture());

    void pool.render(first, settings);
    expect(spawned.flatMap((worker) => worker.frames())).toEqual([]);
    spawned[1]?.emit("message", { type: "ready", webgl: true });

    expect(spawned[1]?.frames()).toEqual([{ type: "frame", id: 1, picture: first, ...settings }]);
    expect(spawned[1]?.sent.at(-1)?.transfer).toEqual([first]);
  });

  it("renders as many Frames at once as it has workers and queues the rest", () => {
    const { pool, spawned } = startedPool(2);
    const pictures = [picture(), picture(), picture()].map(asBitmap);

    for (const one of pictures) void pool.render(one, settings);

    expect(spawned[0]?.frames().map((sent) => sent.picture)).toEqual([pictures[0]]);
    expect(spawned[1]?.frames().map((sent) => sent.picture)).toEqual([pictures[1]]);
  });

  it("gives each Frame back to its own caller, whatever order the workers finish in", async () => {
    const { pool, spawned } = startedPool(2);
    const first = pool.render(asBitmap(picture()), settings);
    const second = pool.render(asBitmap(picture()), settings);
    const early = videoFrame();
    const late = videoFrame();

    spawned[1]?.emit("message", { type: "frame", id: 2, frame: early.frame });
    spawned[0]?.emit("message", { type: "frame", id: 1, frame: late.frame });

    expect(await second).toBe(early.frame);
    expect(await first).toBe(late.frame);
  });

  it("feeds a queued Frame to the worker that has just finished", () => {
    const { pool, spawned } = startedPool(2);
    const pictures = [picture(), picture(), picture()].map(asBitmap);
    for (const one of pictures) void pool.render(one, settings);

    spawned[1]?.emit("message", { type: "frame", id: 2, frame: videoFrame().frame });

    expect(spawned[1]?.frames().map((sent) => sent.picture)).toEqual([pictures[1], pictures[2]]);
    expect(spawned[0]?.frames()).toHaveLength(1);
  });

  it("stops every worker and fails every Frame when one Frame fails", async () => {
    const { pool, spawned } = startedPool(2);
    const queued = picture();
    const renders = [picture(), picture(), queued].map((one) =>
      pool.render(asBitmap(one), settings),
    );

    spawned[0]?.emit("message", { type: "failed", message: "The export did not render" });

    for (const one of renders) await expect(one).rejects.toThrow("The export did not render");
    expect(spawned.map((worker) => worker.terminate.mock.calls.length)).toEqual([1, 1]);
    expect(queued.close).toHaveBeenCalled();
  });

  it.each([
    ["error", "A render worker failed"],
    ["messageerror", "A render worker sent a broken reply"],
  ] as const)("stops every worker and fails every Frame on a worker %s", async (type, message) => {
    const { pool, spawned } = startedPool(2);
    const renders = [picture(), picture(), picture()].map((one) =>
      pool.render(asBitmap(one), settings),
    );

    spawned[1]?.emit(type);

    for (const one of renders) await expect(one).rejects.toThrow(message);
    expect(spawned.map((worker) => worker.terminate.mock.calls.length)).toEqual([1, 1]);
  });

  it("says which of its workers have WebGL once they are ready", async () => {
    const { spawn, spawned } = workers();
    const pool = createRenderPool(2, spawn, undefined);

    spawned[1]?.emit("message", { type: "ready", webgl: false });
    spawned[0]?.emit("message", { type: "ready", webgl: true });

    await expect(pool.ready).resolves.toEqual([false, true]);
  });

  it("fails every Frame with a size failure when a worker's canvas is too large", async () => {
    const { pool, spawned } = startedPool(2);
    const rendering = pool.render(asBitmap(picture()), settings);

    spawned[0]?.emit("message", {
      type: "failed",
      message: "The canvas is too large to back",
      reason: "size",
    });

    await expect(rendering).rejects.toBeInstanceOf(SizeError);
    await expect(rendering).rejects.toThrow("The canvas is too large to back");
  });

  it("stops its workers when they take too long to become ready", async () => {
    vi.useFakeTimers();
    try {
      const { spawn, spawned } = workers();
      const pool = createRenderPool(2, spawn, undefined);
      spawned[0]?.emit("message", { type: "ready", webgl: true });

      vi.advanceTimersByTime(READY_TIME_LIMIT_MS - 1);
      expect(spawned[0]?.terminate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);

      await expect(pool.ready).rejects.toThrow("The render workers took too long to start");
      expect(spawned.map((worker) => worker.terminate.mock.calls.length)).toEqual([1, 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts no time limit on workers that are ready, however long a Frame takes", async () => {
    vi.useFakeTimers();
    try {
      const { pool, spawned } = startedPool(2);
      const made = videoFrame().frame;
      const rendering = pool.render(asBitmap(picture()), settings);

      vi.advanceTimersByTime(READY_TIME_LIMIT_MS * 100);
      spawned[0]?.emit("message", { type: "frame", id: 1, frame: made });

      await expect(rendering).resolves.toBe(made);
      expect(spawned[0]?.terminate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is never ready when a worker dies while starting", async () => {
    const { spawn, spawned } = workers();
    const pool = createRenderPool(2, spawn, undefined);

    spawned[0]?.emit("message", { type: "ready", webgl: true });
    spawned[1]?.emit("error");

    await expect(pool.ready).rejects.toThrow("A render worker failed");
    expect(spawned.map((worker) => worker.terminate.mock.calls.length)).toEqual([1, 1]);
  });

  it("is never ready, and stops the workers it made, when one cannot be made", async () => {
    const { spawn, spawned } = workers();
    let count = 0;
    const pool = createRenderPool(
      2,
      () => {
        count += 1;
        if (count === 2) throw new Error("No more workers");
        return spawn();
      },
      new Blob(["grain"]),
    );

    await expect(pool.ready).rejects.toThrow("No more workers");
    expect(spawned[0]?.terminate).toHaveBeenCalled();
  });

  it("stops its workers and fails the Frames in flight when closed", async () => {
    const { pool, spawned } = startedPool(2);
    const queued = picture();
    const renders = [picture(), picture(), queued].map((one) =>
      pool.render(asBitmap(one), settings),
    );

    pool.close();
    pool.close();

    for (const one of renders) await expect(one).rejects.toThrow("The render workers have stopped");
    expect(spawned.map((worker) => worker.terminate.mock.calls.length)).toEqual([1, 1]);
    expect(queued.close).toHaveBeenCalled();
  });

  it("refuses a Frame once closed, and closes it", async () => {
    const { pool, spawned } = startedPool(1);
    const late = picture();
    pool.close();

    await expect(pool.render(asBitmap(late), settings)).rejects.toThrow(
      "The render workers have stopped",
    );
    expect(late.close).toHaveBeenCalled();
    expect(spawned[0]?.frames()).toEqual([]);
  });

  it("closes a Frame that arrives after it has closed", () => {
    const { pool, spawned } = startedPool(1);
    const rendering = pool.render(asBitmap(picture()), settings);
    rendering.catch(() => undefined);
    const late = videoFrame();
    pool.close();

    spawned[0]?.emit("message", { type: "frame", id: 1, frame: late.frame });

    expect(late.close).toHaveBeenCalled();
  });

  it("stops when a Frame cannot be sent to a worker", async () => {
    const { spawn, spawned } = workers();
    const pool = createRenderPool(
      1,
      () => {
        const worker = spawn();
        return {
          ...worker,
          postMessage: (request, transfer) => {
            if (request.type === "frame") throw new Error("The Frame could not be sent");
            worker.postMessage(request, transfer);
          },
        };
      },
      undefined,
    );
    spawned[0]?.emit("message", { type: "ready", webgl: true });
    const sent = picture();

    await expect(pool.render(asBitmap(sent), settings)).rejects.toThrow(
      "The Frame could not be sent",
    );
    expect(sent.close).toHaveBeenCalled();
    expect(spawned[0]?.terminate).toHaveBeenCalled();
  });
});

function server(
  render?: (target: Surface, input: RenderInput) => Promise<boolean>,
  backed: (surface: Surface) => boolean = () => true,
) {
  const posted: { reply: PoolReply; transfer: Transferable[] }[] = [];
  const surfaces: Surface[] = [];
  const gl = { name: "gl" };
  const createGl = vi.fn(() => gl as never);
  const drawn = vi.fn(render ?? (async () => true));
  const decoded = asBitmap(picture());
  const decodeGrain = vi.fn(async (_file: Blob) => decoded);
  const made = videoFrame().frame;
  const createSurface = (width: number, height: number) => {
    const surface = { width, height } as unknown as Surface;
    surfaces.push(surface);
    return surface;
  };
  const handle = createFrameServer({
    post: (reply, transfer) => posted.push({ reply, transfer }),
    createSurface,
    createGl,
    decodeGrain,
    toFrame: () => made,
    backed,
    render: drawn,
  });
  return {
    handle,
    posted,
    surfaces,
    createGl,
    drawn,
    made,
    gl,
    createSurface,
    decodeGrain,
    decoded,
  };
}

describe("createFrameServer", () => {
  it("answers that it is ready, with WebGL, once it has its Grain texture", async () => {
    const { handle, posted, createGl } = server();

    await handle({ type: "start", grain: undefined });

    expect(createGl).toHaveBeenCalledTimes(1);
    expect(posted).toEqual([{ reply: { type: "ready", webgl: true }, transfer: [] }]);
  });

  it("answers that it is ready without WebGL where there is no context", async () => {
    const { handle, posted, createGl } = server();
    createGl.mockReturnValue(null as never);

    await handle({ type: "start", grain: undefined });

    expect(posted).toEqual([{ reply: { type: "ready", webgl: false }, transfer: [] }]);
  });

  it("decodes the Grain file it was started with before it answers that it is ready", async () => {
    const { handle, posted, decodeGrain } = server();
    const file = new Blob(["grain"]);

    await handle({ type: "start", grain: file });

    expect(decodeGrain.mock.calls).toEqual([[file]]);
    expect(posted).toEqual([{ reply: { type: "ready", webgl: true }, transfer: [] }]);
  });

  it("decodes nothing, and renders without Grain, where it was started without a Grain file", async () => {
    const { handle, drawn, decodeGrain } = server();
    await handle({ type: "start", grain: undefined });

    await handle({ type: "frame", id: 1, picture: asBitmap(picture()), ...settings });

    expect(decodeGrain).not.toHaveBeenCalled();
    expect(drawn.mock.calls[0]?.[1].grain).toBeUndefined();
  });

  it("fails to start, and is never ready, when its Grain file cannot be decoded", async () => {
    const { handle, posted, createGl, decodeGrain } = server();
    decodeGrain.mockRejectedValue(new Error("The source image could not be decoded"));

    await handle({ type: "start", grain: new Blob(["broken"]) });

    expect(createGl).not.toHaveBeenCalled();
    expect(posted).toEqual([
      {
        reply: {
          type: "failed",
          message:
            "A render worker could not decode the grain: The source image could not be decoded",
        },
        transfer: [],
      },
    ]);
  });

  it("renders a Frame as an Export with the Grain texture it decoded and sends the picture back", async () => {
    const { handle, posted, surfaces, drawn, made, gl, createSurface, decoded: grain } = server();
    const frame = picture();
    await handle({ type: "start", grain: new Blob(["grain"]) });

    await handle({ type: "frame", id: 7, picture: asBitmap(frame), ...settings });

    expect(drawn.mock.calls).toEqual([
      [
        surfaces[0],
        {
          picture: frame,
          grain,
          ...settings.size,
          createSurface,
          readback: true,
          gl,
          glRequired: true,
          stages: ALL_STAGES,
          grainSeed: 40,
          isStale: expect.any(Function),
        },
      ],
    ]);
    expect(drawn.mock.calls[0]?.[1].isStale()).toBe(false);
    expect(posted.at(-1)).toEqual({
      reply: { type: "frame", id: 7, frame: made },
      transfer: [made],
    });
    expect(frame.close).toHaveBeenCalled();
  });

  it("keeps one WebGL context and one target for every Frame", async () => {
    const { handle, surfaces, createGl, drawn, gl } = server();
    await handle({ type: "start", grain: undefined });

    await handle({ type: "frame", id: 1, picture: asBitmap(picture()), ...settings });
    await handle({ type: "frame", id: 2, picture: asBitmap(picture()), ...settings });

    expect(createGl).toHaveBeenCalledTimes(1);
    expect(surfaces).toHaveLength(1);
    expect(drawn.mock.calls.map(([target]) => target)).toEqual([surfaces[0], surfaces[0]]);
    expect(drawn.mock.calls.map(([, input]) => input.gl)).toEqual([gl, gl]);
  });

  it("renders without WebGL where there is no context", async () => {
    const { handle, createGl, drawn } = server();
    createGl.mockReturnValue(null as never);
    await handle({ type: "start", grain: undefined });

    await handle({ type: "frame", id: 1, picture: asBitmap(picture()), ...settings });
    await handle({ type: "frame", id: 2, picture: asBitmap(picture()), ...settings });

    expect(drawn.mock.calls.map(([, input]) => input.gl)).toEqual([null, null]);
    expect(createGl).toHaveBeenCalledTimes(1);
  });

  it("fails a Frame that WebGL can no longer draw, and says why", async () => {
    const { handle, posted } = server(async () => {
      throw new GlLostError();
    });
    await handle({ type: "start", grain: undefined });

    await handle({ type: "frame", id: 1, picture: asBitmap(picture()), ...settings });

    expect(posted.at(-1)?.reply).toEqual({
      type: "failed",
      message: "WebGL stopped working while the video was being exported",
    });
  });

  it("fails a Frame whose canvas cannot be backed as a size failure", async () => {
    const { handle, posted, drawn } = server(undefined, () => false);
    const frame = picture();
    await handle({ type: "start", grain: undefined });

    await handle({ type: "frame", id: 1, picture: asBitmap(frame), ...settings });

    expect(posted.at(-1)?.reply).toEqual({
      type: "failed",
      message: "The canvas is too large to back",
      reason: "size",
    });
    expect(drawn).not.toHaveBeenCalled();
    expect(frame.close).toHaveBeenCalled();
  });

  it("checks its canvas once, not on every Frame", async () => {
    const backed = vi.fn(() => true);
    const { handle } = server(undefined, backed);
    await handle({ type: "start", grain: undefined });

    await handle({ type: "frame", id: 1, picture: asBitmap(picture()), ...settings });
    await handle({ type: "frame", id: 2, picture: asBitmap(picture()), ...settings });

    expect(backed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["does not render", async (): Promise<boolean> => false, "The export did not render"],
    [
      "throws",
      async (): Promise<boolean> => {
        throw new Error("The canvas is too large to back");
      },
      "The canvas is too large to back",
    ],
  ] as const)("reports a Frame that %s and closes it", async (_case, render, message) => {
    const { handle, posted } = server(render);
    const frame = picture();

    await handle({ type: "frame", id: 3, picture: asBitmap(frame), ...settings });

    expect(posted).toEqual([{ reply: { type: "failed", message }, transfer: [] }]);
    expect(frame.close).toHaveBeenCalled();
  });
});

describe("renderWorkerCount", () => {
  it("leaves one core for decoding and encoding", () => {
    expect(renderWorkerCount(4)).toBe(3);
    expect(renderWorkerCount(3)).toBe(2);
  });

  it("uses at most four workers", () => {
    expect(renderWorkerCount(5)).toBe(4);
    expect(renderWorkerCount(32)).toBe(4);
  });

  it("uses one where there are too few cores to share", () => {
    expect(renderWorkerCount(2)).toBe(1);
    expect(renderWorkerCount(1)).toBe(1);
    expect(renderWorkerCount(0)).toBe(1);
  });

  it("uses one where the core count is unknown", () => {
    expect(renderWorkerCount(undefined)).toBe(1);
    expect(renderWorkerCount(Number.NaN)).toBe(1);
  });
});

describe("workersWithinMemory", () => {
  const MIB = 1_048_576;
  const size = (width: number, height: number) => ({ width, height });
  const hd = { frame: size(1280, 720), flat: size(2560, 1440), path: "webgl" } as const;
  const fullHd = { frame: size(1920, 1080), flat: size(3840, 2160), path: "webgl" } as const;
  const tripled = { frame: size(5760, 3240), flat: size(5760, 3240), path: "cpu" } as const;
  const enormous = { frame: size(11_520, 6480), flat: size(11_520, 6480), path: "cpu" } as const;

  it("counts the Frames in flight and each worker's own surfaces", () => {
    const frame = 1280 * 720 * 4;
    const flat = 2560 * 1440 * 4;

    expect(renderMemory(3, hd)).toBe(4 * frame + 3 * (2 * frame + 8 * flat));
    expect(renderMemory(1, hd)).toBe(2 * frame + 2 * frame + 8 * flat);
  });

  it("counts fewer surfaces for a worker that draws without WebGL", () => {
    const frame = 5760 * 3240 * 4;

    expect(renderMemory(2, tripled)).toBe(3 * frame + 2 * (2 * frame + 4 * frame));
  });

  it("has a budget of a gibibyte and a half", () => {
    expect(RENDER_MEMORY_BUDGET).toBe(1536 * MIB);
  });

  it("keeps every worker wanted for an ordinary Export", () => {
    expect(workersWithinMemory(3, hd)).toBe(3);
    expect(workersWithinMemory(4, hd)).toBe(4);
    expect(workersWithinMemory(4, fullHd)).toBe(4);
  });

  it("uses fewer workers for a larger Export", () => {
    expect(workersWithinMemory(4, tripled)).toBe(2);
    expect(renderMemory(2, tripled)).toBeLessThanOrEqual(RENDER_MEMORY_BUDGET);
    expect(renderMemory(3, tripled)).toBeGreaterThan(RENDER_MEMORY_BUDGET);
  });

  it("uses one, so the Export runs in-thread, when even two do not fit", () => {
    expect(workersWithinMemory(4, enormous)).toBe(1);
    expect(workersWithinMemory(4, hd, renderMemory(2, hd) - 1)).toBe(1);
    expect(workersWithinMemory(4, hd, renderMemory(2, hd))).toBe(2);
  });

  it("never uses more workers than were wanted", () => {
    expect(workersWithinMemory(2, hd, Number.MAX_SAFE_INTEGER)).toBe(2);
    expect(workersWithinMemory(1, hd)).toBe(1);
    expect(workersWithinMemory(0, hd)).toBe(1);
  });
});

describe("maxFramesInFlight", () => {
  it("keeps one Frame waiting for the next free worker", () => {
    expect(maxFramesInFlight(3)).toBe(4);
    expect(maxFramesInFlight(1)).toBe(2);
  });
});
