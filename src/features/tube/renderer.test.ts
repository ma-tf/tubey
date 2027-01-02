import type { TubeReply } from "@features/tube/protocol";
import type { RenderInput } from "@features/tube/render";
import type { FrameSettings, RenderMemory, RenderPool } from "@features/tube/render-pool";
import type { RendererDeps } from "@features/tube/renderer";
import type { Surface } from "@features/tube/surface";
import type { OpenedVideo } from "@features/tube/video";
import type {
  ExportFiles,
  ExportSound,
  ExportVideo,
  VideoExportJob,
} from "@features/tube/video-export";

import { flatSize, SizeError } from "@features/tube/render";
import { createRenderer } from "@features/tube/renderer";
import { ALL_STAGES } from "@features/tube/stages";
import { GlLostError } from "@features/tube/triads";
import { VideoError } from "@features/tube/video";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.restoreAllMocks();
});

const size = { width: 30, height: 20, unit: 1 };

function context(data = [255, 255, 255, 255]) {
  return {
    fillStyle: "",
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(data) })),
  };
}

const surface = (width = 0, height = 0, data?: number[]) =>
  ({ width, height, getContext: vi.fn(() => context(data)) }) as unknown as Surface;

function untreatedSurface() {
  const drawn: unknown[][] = [];
  const untreated = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: (...call: unknown[]) => drawn.push([...call, untreated.width, untreated.height]),
    }),
  };
  return { untreated: untreated as unknown as Surface, drawn };
}

function png(width: number, height: number) {
  const bytes = new Uint8Array(24);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x89504e47);
  view.setUint32(4, 0x0d0a1a0a);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([bytes], { type: "image/png" });
}

function bitmap(width: number, height: number) {
  return { width, height, close: vi.fn() } as unknown as ImageBitmap;
}

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(overrides: Partial<RendererDeps> = {}) {
  const replies: TubeReply[] = [];
  const blob = new Blob(["png"]);
  const render = vi.fn(async (_target: Surface, _input: RenderInput) => true);
  const handle = createRenderer({
    post: (reply) => replies.push(reply),
    createSurface: surface,
    decode: async (input) => bitmap(input.size, 2),
    grain: async () => undefined,
    render,
    toBlob: async () => blob,
    ...overrides,
  });
  return { handle, replies, render, blob };
}

const file = (bytes: number) => new Blob(["x".repeat(bytes)]);

const videoFile = new Blob(["video"], { type: "video/mp4" });

function video(overrides: Partial<OpenedVideo> = {}) {
  const frames: ImageBitmap[] = [];
  const closedFrames: ImageBitmap[] = [];
  const opened: OpenedVideo = {
    width: 40,
    height: 30,
    duration: 20,
    frameAt: vi.fn(async (_time: number) => {
      const frame = { width: 40, height: 30, close: () => closedFrames.push(frame) };
      frames.push(frame as unknown as ImageBitmap);
      return frame as unknown as ImageBitmap;
    }),
    close: vi.fn(),
    ...overrides,
  };
  return { opened, frames, closedFrames, openVideo: async () => opened };
}

async function loaded(overrides: Partial<RendererDeps> = {}, source: Blob = file(4)) {
  const made = setup(overrides);
  const canvas = surface();
  await made.handle({ type: "attach", canvas });
  await made.handle({ type: "load", job: 1, file: source });
  return { ...made, canvas };
}

const exportRequest = {
  type: "export",
  job: 2,
  size,
  stages: ALL_STAGES,
  format: "image/png",
} as const;

const failed = { type: "failed", job: 2, kind: "export" } as const;

describe("createRenderer", () => {
  it("loads a file as a Still and reports its size", async () => {
    const { replies } = await loaded();

    expect(replies).toEqual([{ type: "loaded", job: 1, kind: "still", width: 4, height: 2 }]);
  });

  it("loads a Video and reports its size, duration and the Frame about 10% in", async () => {
    const { opened, openVideo } = video();
    const { handle, replies } = setup({ openVideo });

    await handle({ type: "load", job: 1, file: videoFile });

    expect(opened.frameAt).toHaveBeenCalledWith(2);
    expect(replies).toEqual([
      { type: "loaded", job: 1, kind: "video", width: 40, height: 30, duration: 20, time: 2 },
    ]);
  });

  it("renders the Frame of a loaded Video", async () => {
    const { frames, openVideo } = video();
    const { handle, replies, render } = setup({ openVideo });
    const canvas = surface();
    await handle({ type: "attach", canvas });
    await handle({ type: "load", job: 1, file: videoFile });

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    expect(render).toHaveBeenCalledWith(canvas, expect.objectContaining({ picture: frames[0] }));
    expect(replies.at(-1)).toEqual({ type: "rendered", job: 2 });
  });

  it("rejects a Video where Video is not supported", async () => {
    const decode = vi.fn(async () => bitmap(1, 1));
    const { handle, replies } = setup({ decode });

    await handle({ type: "load", job: 1, file: videoFile });

    expect(replies).toEqual([
      expect.objectContaining({ type: "failed", job: 1, kind: "screen", reason: "unsupported" }),
    ]);
    expect(decode).not.toHaveBeenCalled();
  });

  it("still loads a Still where Video is not supported", async () => {
    const { handle, replies } = setup();

    await handle({ type: "load", job: 1, file: videoFile });
    await handle({ type: "load", job: 2, file: file(4) });

    expect(replies.at(-1)).toEqual({ type: "loaded", job: 2, kind: "still", width: 4, height: 2 });
  });

  it("rejects a Video whose codec cannot be decoded", async () => {
    const { handle, replies } = setup({
      openVideo: async () => {
        throw new VideoError("undecodable", "This browser cannot decode the video's codec");
      },
    });

    await handle({ type: "load", job: 1, file: videoFile });

    expect(replies).toEqual([
      {
        type: "failed",
        job: 1,
        kind: "screen",
        reason: "undecodable",
        message: "This browser cannot decode the video's codec",
      },
    ]);
  });

  it("reports a Video that cannot be read without a reason", async () => {
    const { handle, replies } = setup({
      openVideo: async () => {
        throw new Error("The file has no video track");
      },
    });

    await handle({ type: "load", job: 1, file: videoFile });

    expect(replies).toEqual([
      { type: "failed", job: 1, kind: "screen", message: "The file has no video track" },
    ]);
  });

  it("releases the Video and its Frame when the Source is cleared", async () => {
    const { opened, frames, closedFrames, openVideo } = video();
    const { handle } = setup({ openVideo });
    await handle({ type: "load", job: 1, file: videoFile });
    expect(opened.close).not.toHaveBeenCalled();

    await handle({ type: "clear", job: 2 });

    expect(opened.close).toHaveBeenCalledTimes(1);
    expect(closedFrames).toEqual(frames);
  });

  it("releases the Video when a Still replaces it", async () => {
    const { opened, frames, closedFrames, openVideo } = video();
    const { handle } = setup({ openVideo });
    await handle({ type: "load", job: 1, file: videoFile });

    await handle({ type: "load", job: 2, file: file(4) });

    expect(opened.close).toHaveBeenCalledTimes(1);
    expect(closedFrames).toEqual(frames);
  });

  it("releases the Video another Video replaces", async () => {
    const first = video();
    const second = video();
    const queue = [first.opened, second.opened];
    const { handle } = setup({ openVideo: async () => queue.shift()! });
    await handle({ type: "load", job: 1, file: videoFile });

    await handle({ type: "load", job: 2, file: videoFile });

    expect(first.opened.close).toHaveBeenCalledTimes(1);
    expect(second.opened.close).not.toHaveBeenCalled();
  });

  it("releases a Video that a newer Source overtakes while it opens", async () => {
    const gate = deferred();
    const { opened, openVideo } = video();
    const { handle, replies } = setup({
      openVideo: async () => {
        await gate.promise;
        return openVideo();
      },
    });

    const slow = handle({ type: "load", job: 1, file: videoFile });
    await handle({ type: "load", job: 2, file: file(4) });
    gate.resolve();
    await slow;

    expect(opened.close).toHaveBeenCalledTimes(1);
    expect(opened.frameAt).not.toHaveBeenCalled();
    expect(replies).toEqual([{ type: "loaded", job: 2, kind: "still", width: 4, height: 2 }]);
  });

  it("releases a Video that is cleared while its Frame decodes", async () => {
    const gate = deferred();
    const decoding = deferred();
    const closed = vi.fn();
    const frame = { width: 40, height: 30, close: closed } as unknown as ImageBitmap;
    const { opened, openVideo } = video({
      frameAt: async () => {
        decoding.resolve();
        await gate.promise;
        return frame;
      },
    });
    const { handle, replies } = setup({ openVideo });

    const slow = handle({ type: "load", job: 1, file: videoFile });
    await decoding.promise;
    await handle({ type: "clear", job: 2 });
    gate.resolve();
    await slow;

    expect(opened.close).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(replies).toEqual([]);
  });

  it("releases a Video whose Frame cannot be decoded and reports it", async () => {
    const { opened, openVideo } = video({
      frameAt: async () => {
        throw new Error("The frame could not be decoded");
      },
    });
    const { handle, replies } = setup({ openVideo });

    await handle({ type: "load", job: 1, file: videoFile });

    expect(opened.close).toHaveBeenCalledTimes(1);
    expect(replies).toEqual([
      { type: "failed", job: 1, kind: "screen", message: "The frame could not be decoded" },
    ]);
  });

  it("shows the Frame at the time a render asks for", async () => {
    const { opened, frames, closedFrames, openVideo } = video();
    const { handle, replies, render, canvas } = await loaded({ openVideo }, videoFile);

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES, time: 12.5 });

    expect(opened.frameAt).toHaveBeenLastCalledWith(12.5);
    expect(render).toHaveBeenLastCalledWith(
      canvas,
      expect.objectContaining({ picture: frames[1] }),
    );
    expect(closedFrames).toEqual([frames[0]]);
    expect(replies.at(-1)).toEqual({ type: "rendered", job: 2 });
  });

  it("keeps the Frame already shown when a render asks for the same time", async () => {
    const { opened, frames, closedFrames, openVideo } = video();
    const { handle, replies, render, canvas } = await loaded({ openVideo }, videoFile);

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES, time: 2 });
    await handle({ type: "render", job: 3, size, stages: ALL_STAGES, time: 12.5 });
    await handle({ type: "render", job: 4, size, stages: ALL_STAGES, time: 12.5 });

    expect(opened.frameAt).toHaveBeenCalledTimes(2);
    expect(render).toHaveBeenLastCalledWith(
      canvas,
      expect.objectContaining({ picture: frames[1] }),
    );
    expect(closedFrames).toEqual([frames[0]]);
    expect(replies.at(-1)).toEqual({ type: "rendered", job: 4 });
  });

  it("ends rapid scrubbing on the final Frame and drops the stale positions", async () => {
    const gate = deferred();
    const times: number[] = [];
    const { opened, frames, closedFrames, openVideo } = video();
    const decode = opened.frameAt;
    opened.frameAt = async (time) => {
      times.push(time);
      if (times.length > 1) await gate.promise;
      return decode(time);
    };
    const { handle, replies, render, canvas } = await loaded({ openVideo }, videoFile);

    const scrubs = [5, 6, 7, 8].map((time, index) =>
      handle({ type: "render", job: index + 2, size, stages: ALL_STAGES, time }),
    );
    gate.resolve();
    await Promise.all(scrubs);

    expect(times).toEqual([2, 5, 8]);
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith(canvas, expect.objectContaining({ picture: frames[2] }));
    expect(closedFrames).toEqual([frames[1], frames[0]]);
    expect(replies.slice(1)).toEqual([{ type: "rendered", job: 5 }]);
  });

  it("shows the untreated Frame at the size of the Screen beside the treated one", async () => {
    const { frames, openVideo } = video();
    const { handle, render } = setup({ openVideo });
    const { untreated, drawn } = untreatedSurface();
    const canvas = surface();
    await handle({ type: "attach", canvas, untreated });
    await handle({ type: "load", job: 1, file: videoFile });

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    expect(render).toHaveBeenLastCalledWith(
      canvas,
      expect.objectContaining({ picture: frames[0] }),
    );
    expect(drawn).toEqual([[frames[0], 0, 0, 30, 20, 30, 20]]);
  });

  it("moves the untreated side to the Frame a scrub shows", async () => {
    const { frames, openVideo } = video();
    const { handle, render } = setup({ openVideo });
    const { untreated, drawn } = untreatedSurface();
    const canvas = surface();
    await handle({ type: "attach", canvas, untreated });
    await handle({ type: "load", job: 1, file: videoFile });
    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    await handle({ type: "render", job: 3, size, stages: ALL_STAGES, time: 12.5 });

    expect(render).toHaveBeenLastCalledWith(
      canvas,
      expect.objectContaining({ picture: frames[1] }),
    );
    expect(drawn.map(([frame]) => frame)).toEqual([frames[0], frames[1]]);
  });

  it("leaves the untreated side alone when the treated Frame does not reach the Screen", async () => {
    const gate = deferred();
    const { openVideo } = video();
    const { handle, render } = setup({ openVideo });
    const { untreated, drawn } = untreatedSurface();
    await handle({ type: "attach", canvas: surface(), untreated });
    await handle({ type: "load", job: 1, file: videoFile });
    render.mockImplementationOnce(async () => {
      await gate.promise;
      return true;
    });

    const overtaken = handle({ type: "render", job: 2, size, stages: ALL_STAGES, time: 9 });
    await Promise.resolve();
    const clearing = handle({ type: "clear", job: 3 });
    gate.resolve();
    await Promise.all([overtaken, clearing]);

    expect(drawn).toEqual([]);
  });

  it("saves the Frame on the Screen while a scrubbed Frame is still on its way", async () => {
    const gates = [deferred(), deferred()];
    const { opened, frames, closedFrames, openVideo } = video();
    const decode = opened.frameAt;
    let scrubbed = 0;
    opened.frameAt = async (time) => {
      if (time !== 2) await gates[scrubbed++]?.promise;
      return decode(time);
    };
    const { handle, replies, render, canvas } = await loaded({ openVideo }, videoFile);
    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    const first = handle({ type: "render", job: 3, size, stages: ALL_STAGES, time: 5 });
    const second = handle({ type: "render", job: 4, size, stages: ALL_STAGES, time: 6 });
    gates[0]?.resolve();
    await first;
    await handle({ ...exportRequest, job: 5 });

    expect(render.mock.lastCall?.[1]).toMatchObject({ readback: true });
    expect(render.mock.lastCall?.[1].picture).toBe(frames[0]);
    expect(closedFrames).toEqual([frames[1]]);

    gates[1]?.resolve();
    await second;

    expect(render).toHaveBeenLastCalledWith(
      canvas,
      expect.objectContaining({ picture: frames[2] }),
    );
    expect(replies.at(-1)).toEqual({ type: "rendered", job: 4 });
  });

  it("releases a Frame whose Video is cleared while it decodes", async () => {
    const gate = deferred();
    const { opened, frames, closedFrames, openVideo } = video();
    const decode = opened.frameAt;
    opened.frameAt = async (time) => {
      if (time !== 2) await gate.promise;
      return decode(time);
    };
    const { handle, replies, render } = await loaded({ openVideo }, videoFile);

    const scrub = handle({ type: "render", job: 2, size, stages: ALL_STAGES, time: 9 });
    const clearing = handle({ type: "clear", job: 3 });
    gate.resolve();
    await Promise.all([scrub, clearing]);

    expect(closedFrames).toEqual(frames);
    expect(render).not.toHaveBeenCalled();
    expect(replies).toHaveLength(1);
  });

  it("reports a Frame that cannot be decoded and keeps scrubbing", async () => {
    const { opened, frames, openVideo } = video();
    const decode = opened.frameAt;
    opened.frameAt = async (time) => {
      if (time === 9) throw new Error("The frame could not be drawn");
      return decode(time);
    };
    const { handle, replies, render, canvas } = await loaded({ openVideo }, videoFile);

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES, time: 9 });
    await handle({ type: "render", job: 3, size, stages: ALL_STAGES, time: 10 });

    expect(replies.slice(1)).toEqual([
      { type: "failed", job: 2, kind: "screen", message: "The frame could not be drawn" },
      { type: "rendered", job: 3 },
    ]);
    expect(render).toHaveBeenLastCalledWith(
      canvas,
      expect.objectContaining({ picture: frames[1] }),
    );
  });

  it("renders the attached canvas and reports the job", async () => {
    const { handle, replies, render, canvas } = await loaded();

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    expect(render).toHaveBeenCalledWith(
      canvas,
      expect.objectContaining({ picture: expect.objectContaining({ width: 4, height: 2 }) }),
    );
    expect(replies.at(-1)).toEqual({ type: "rendered", job: 2 });
  });

  it("drops a render that a newer job overtakes", async () => {
    const gate = deferred();
    const { handle, replies } = await loaded({
      render: async (_target, input) => {
        await gate.promise;
        return !input.isStale();
      },
    });

    const first = handle({ type: "render", job: 2, size, stages: ALL_STAGES });
    const second = handle({ type: "render", job: 3, size, stages: ALL_STAGES });
    gate.resolve();
    await Promise.all([first, second]);

    expect(replies.filter((reply) => reply.type === "rendered")).toEqual([
      { type: "rendered", job: 3 },
    ]);
  });

  it("drops a decode that a newer file overtakes and closes it", async () => {
    const closed: number[] = [];
    const gate = deferred();
    const { handle, replies } = setup({
      decode: async (blob) => {
        if (blob.size === 1) await gate.promise;
        const next = { width: blob.size, height: 1, close: () => closed.push(blob.size) };
        return next as unknown as ImageBitmap;
      },
    });

    const slow = handle({ type: "load", job: 1, file: file(1) });
    await handle({ type: "load", job: 2, file: file(2) });
    gate.resolve();
    await slow;

    expect(replies).toEqual([{ type: "loaded", job: 2, kind: "still", width: 2, height: 1 }]);
    expect(closed).toEqual([1]);
  });

  it("closes the picture a newer one replaces", async () => {
    const closed: number[] = [];
    const { handle } = setup({
      decode: async (blob) =>
        ({ width: blob.size, height: 1, close: () => closed.push(blob.size) }) as never,
    });

    await handle({ type: "load", job: 1, file: file(1) });
    await handle({ type: "load", job: 2, file: file(2) });
    expect(closed).toEqual([1]);
    await handle({ type: "clear", job: 3 });

    expect(closed).toEqual([1, 2]);
  });

  it("drops renders and exports after a clear", async () => {
    const gate = deferred();
    const { handle, replies } = await loaded({
      render: async () => {
        await gate.promise;
        return true;
      },
    });

    const screen = handle({ type: "render", job: 2, size, stages: ALL_STAGES });
    const saved = handle({ ...exportRequest, job: 3 });
    await handle({ type: "clear", job: 4 });
    gate.resolve();
    await Promise.all([screen, saved]);

    expect(replies).toEqual([{ type: "loaded", job: 1, kind: "still", width: 4, height: 2 }]);
  });

  it("exports into its own surface and posts the blob", async () => {
    const { handle, replies, render, blob, canvas } = await loaded();

    await handle({ ...exportRequest, size: { width: 60, height: 40, unit: 2 } });

    expect(render.mock.calls[0]?.[0]).not.toBe(canvas);
    expect(replies.at(-1)).toEqual({ type: "exported", job: 2, of: "still", blob });
  });

  it("exports the Frame on the Screen at the chosen size", async () => {
    const { frames, openVideo } = video();
    const { handle, replies, render, blob } = setup({ openVideo });
    const canvas = surface();
    await handle({ type: "attach", canvas });
    await handle({ type: "load", job: 1, file: videoFile });

    await handle({ ...exportRequest, size: { width: 120, height: 90, unit: 3 } });

    const [target, input] = render.mock.calls[0] ?? [];
    expect(target).not.toBe(canvas);
    expect([target?.width, target?.height]).toEqual([120, 90]);
    expect(input).toMatchObject({ picture: frames[0], width: 120, height: 90, readback: true });
    expect(replies.at(-1)).toEqual({ type: "exported", job: 2, of: "frame", blob });
  });

  it("reports a Frame that is too large to export", async () => {
    const { openVideo } = video();
    const { handle, replies, render } = setup({
      openVideo,
      createSurface: (width, height) => surface(width, height, [0, 0, 0, 0]),
    });
    await handle({ type: "load", job: 1, file: videoFile });

    await handle(exportRequest);

    expect(replies.at(-1)).toMatchObject({ ...failed, reason: "size" });
    expect(render).not.toHaveBeenCalled();
  });

  it("reports a saved Frame whose size was changed", async () => {
    const { openVideo } = video();
    const { handle, replies } = setup({ openVideo, toBlob: async () => png(1, 1) });
    await handle({ type: "load", job: 1, file: videoFile });

    await handle(exportRequest);

    expect(replies.at(-1)).toMatchObject({ ...failed, reason: "size" });
  });

  it("creates the GL renderer once and hands it to every render", async () => {
    const gl = { render: vi.fn(() => null), fits: () => true };
    const createGl = vi.fn(() => gl);
    const { handle, render } = await loaded({ createGl });

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });
    await handle({ ...exportRequest, job: 3 });

    expect(createGl).toHaveBeenCalledTimes(1);
    expect(render.mock.calls.map(([, input]) => input.gl)).toEqual([gl, gl]);
  });

  it("marks exports for readback and screens for display", async () => {
    const { handle, render } = await loaded();

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });
    await handle({ ...exportRequest, job: 3 });

    expect(render.mock.calls.map(([, input]) => input.readback)).toEqual([false, true]);
  });

  it("reports a canvas that cannot be backed at the export size", async () => {
    const { handle, replies, render } = await loaded({
      createSurface: (width, height) => surface(width, height, [0, 0, 0, 0]),
      toBlob: async () => png(30, 20),
    });

    await handle(exportRequest);

    expect(replies.at(-1)).toMatchObject({ ...failed, reason: "size" });
    expect(render).not.toHaveBeenCalled();
  });

  it("reports an encoded image whose size was changed", async () => {
    const { handle, replies } = await loaded({ toBlob: async () => png(1, 1) });

    await handle(exportRequest);

    expect(replies.at(-1)).toMatchObject({ ...failed, reason: "size" });
  });

  it("warms the grain and GL once without replying", async () => {
    const grain = vi.fn(async () => bitmap(8, 8));
    const createGl = vi.fn(() => ({}) as never);
    const { handle, replies } = setup({ grain, createGl });

    await handle({ type: "warm" });
    await handle({ type: "warm" });

    expect(grain).toHaveBeenCalledTimes(1);
    expect(createGl).toHaveBeenCalledTimes(1);
    expect(replies).toEqual([]);
  });

  it("renders with the warmed grain and GL", async () => {
    const texture = bitmap(8, 8);
    const gl = {} as never;
    const grain = vi.fn(async () => texture);
    const createGl = vi.fn(() => gl);
    const { handle, replies, render } = setup({ grain, createGl });

    await handle({ type: "warm" });
    await handle({ type: "attach", canvas: surface() });
    await handle({ type: "load", job: 1, file: file(4) });
    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    expect(grain).toHaveBeenCalledTimes(1);
    expect(createGl).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0]?.[1]).toMatchObject({ grain: texture, gl });
    expect(replies.at(-1)).toEqual({ type: "rendered", job: 2 });
  });

  it("reports nothing when warming the GL renderer throws", async () => {
    const createGl = vi.fn(() => {
      throw new Error("No WebGL2");
    });
    const { handle, replies } = setup({ createGl });

    await handle({ type: "warm" });

    expect(replies).toEqual([]);
  });

  it("renders without GL when WebGL2 is unavailable", async () => {
    const { handle, render } = await loaded({ createGl: () => null });

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    expect(render.mock.calls[0]?.[1].gl).toBeNull();
  });

  it("reports a failure against the job's kind", async () => {
    const { handle, replies } = await loaded({
      render: async () => {
        throw new Error("no canvas");
      },
    });

    await handle(exportRequest);

    expect(replies.at(-1)).toEqual({ ...failed, message: "no canvas" });
  });

  it("reports a screen render that quietly does nothing", async () => {
    const { handle, replies } = await loaded({ render: async () => false });

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    expect(replies.at(-1)).toMatchObject({ type: "failed", job: 2, kind: "screen" });
  });

  it("reports a render before a canvas is attached", async () => {
    const { handle, replies } = setup();
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });

    expect(replies.at(-1)).toMatchObject({ type: "failed", job: 2, kind: "screen" });
  });

  it("reports an export whose image cannot be encoded", async () => {
    const { handle, replies } = await loaded({ toBlob: async () => null });

    await handle(exportRequest);

    expect(replies.at(-1)).toMatchObject(failed);
  });
});

function store() {
  const events: string[] = [];
  const saved = new Blob(["video"], { type: "video/mp4" });
  let count = 0;
  const files: ExportFiles = {
    create: async () => {
      events.push("create");
      count += 1;
      return { name: `export-${count}`, write: vi.fn(), close: () => events.push("close") };
    },
    read: async (name, type) => {
      events.push(`read ${name} ${type}`);
      return saved;
    },
    remove: async (name) => {
      events.push(`remove ${name}`);
    },
  };
  return { files, events, saved };
}

const FRAME_SECONDS = 0.04;

function exporter(count = 3, sound?: ExportSound) {
  const closed: number[] = [];
  const frames = Array.from(
    { length: count },
    (_, index) => ({ width: 40, height: 30, close: () => closed.push(index) }) as ImageBitmap,
  );
  const treated: (Surface | VideoFrame)[] = [];
  const started: VideoExportJob[] = [];
  const exportVideo: ExportVideo = async (job) => {
    started.push(job);
    for (const [index, frame] of frames.entries())
      treated.push(await job.treat(frame, index * FRAME_SECONDS));
    return { type: "video/mp4", extension: "mp4", codec: "avc", ...(sound && { sound }) };
  };
  return { exportVideo, frames, treated, started, closed };
}

async function loadedVideo(overrides: Partial<RendererDeps> = {}) {
  const source = video();
  const saving = store();
  const made = setup({ openVideo: source.openVideo, files: saving.files, ...overrides });
  const canvas = surface();
  await made.handle({ type: "attach", canvas });
  await made.handle({ type: "load", job: 1, file: videoFile });
  return { ...made, ...saving, canvas, screenFrames: source.frames };
}

const videoExportRequest = { type: "export-video", job: 2, size, stages: ALL_STAGES } as const;

describe("createRenderer exporting a Video", () => {
  it("treats every Frame in order and posts the finished file", async () => {
    const { exportVideo, frames, treated, started } = exporter();
    const { handle, replies, render, saved, events } = await loadedVideo({ exportVideo });

    await handle(videoExportRequest);

    expect(started).toEqual([
      expect.objectContaining({ source: videoFile, size: { width: 30, height: 20 } }),
    ]);
    expect(render.mock.calls.map(([, input]) => input.picture)).toEqual(frames);
    expect(render.mock.calls.map(([target]) => target)).toEqual(treated);
    expect(replies.at(-1)).toEqual({
      type: "exported",
      job: 2,
      of: "video",
      blob: saved,
      file: "export-1",
    });
    expect(events).toEqual(["create", "close", "read export-1 video/mp4"]);
  });

  it.each(["copied", "re-encoded"] as const)(
    "posts an Export whose sound was %s without a notice",
    async (sound) => {
      const { exportVideo } = exporter(1, sound);
      const { handle, replies, saved } = await loadedVideo({ exportVideo });

      await handle(videoExportRequest);

      expect(replies.at(-1)).toEqual({
        type: "exported",
        job: 2,
        of: "video",
        blob: saved,
        file: "export-1",
      });
    },
  );

  it("says so when the Export had to be saved without the Video's sound", async () => {
    const { exportVideo } = exporter(1, "dropped");
    const { handle, replies, saved, events } = await loadedVideo({ exportVideo });

    await handle(videoExportRequest);

    expect(replies.at(-1)).toEqual({
      type: "exported",
      job: 2,
      of: "video",
      blob: saved,
      file: "export-1",
      silent: true,
    });
    expect(events).not.toContain("remove export-1");
  });

  it("renders each Frame at the Export size, rounded to even sides", async () => {
    const { exportVideo, started } = exporter(1);
    const { handle, render } = await loadedVideo({ exportVideo });

    await handle({ ...videoExportRequest, size: { width: 41, height: 31, unit: 2 } });

    expect(started[0]?.size).toEqual({ width: 42, height: 32 });
    expect(render.mock.calls[0]?.[1]).toMatchObject({
      width: 42,
      height: 32,
      unit: 2,
      readback: true,
    });
  });

  it("closes each Frame once it is treated", async () => {
    const { exportVideo, closed } = exporter();
    const seen: number[] = [];
    const { handle } = await loadedVideo({
      exportVideo,
      render: async () => {
        seen.push(closed.length);
        return true;
      },
    });

    await handle(videoExportRequest);

    expect(seen).toEqual([0, 1, 2]);
    expect(closed).toEqual([0, 1, 2]);
  });

  it("keeps the Screen on its own Frame while and after exporting", async () => {
    const { exportVideo } = exporter();
    const { handle, render, canvas, screenFrames } = await loadedVideo({ exportVideo });

    await handle(videoExportRequest);
    await handle({ type: "render", job: 3, size, stages: ALL_STAGES });

    expect(render.mock.calls.at(-1)).toEqual([
      canvas,
      expect.objectContaining({ picture: screenFrames[0] }),
    ]);
  });

  it("deletes the temporary file at once when the Export fails", async () => {
    const { handle, replies, events } = await loadedVideo({
      exportVideo: async () => {
        throw new Error("The encoder stopped");
      },
    });

    await handle(videoExportRequest);

    expect(replies.at(-1)).toEqual({ ...failed, message: "The encoder stopped" });
    expect(events).toEqual(["create", "close", "remove export-1"]);
  });

  it("fails and deletes the temporary file when a Frame does not render", async () => {
    const { exportVideo } = exporter();
    const { handle, replies, events } = await loadedVideo({
      exportVideo,
      render: async () => false,
    });

    await handle(videoExportRequest);

    expect(replies.at(-1)).toMatchObject(failed);
    expect(events).toEqual(["create", "close", "remove export-1"]);
  });

  it("reports a size the encoder rejects as a size failure", async () => {
    const { handle, replies, events } = await loadedVideo({
      exportVideo: async () => {
        throw new SizeError("No encoder accepts this size");
      },
    });

    await handle(videoExportRequest);

    expect(replies.at(-1)).toMatchObject({ ...failed, reason: "size" });
    expect(events).toContain("remove export-1");
  });

  it("stops and deletes the temporary file when the Source is cleared mid-Export", async () => {
    const gate = deferred();
    const { exportVideo, treated } = exporter();
    const { handle, replies, events } = await loadedVideo({
      exportVideo,
      render: async () => {
        await gate.promise;
        return true;
      },
    });

    const saving = handle(videoExportRequest);
    await handle({ type: "clear", job: 3 });
    gate.resolve();
    await saving;

    expect(treated).toEqual([]);
    expect(replies).toHaveLength(1);
    expect(events).toEqual(["create", "close", "remove export-1"]);
  });

  it("reports progress with the Frames done as the Export runs", async () => {
    const { frames } = exporter();
    const { handle, replies } = await loadedVideo({
      exportVideo: async (job) => {
        job.onProgress(0);
        for (const [index, frame] of frames.entries()) {
          await job.treat(frame, index * FRAME_SECONDS);
          job.onProgress((index + 1) / 4);
        }
        return { type: "video/mp4", extension: "mp4", codec: "avc" };
      },
    });

    await handle(videoExportRequest);

    expect(replies.slice(1, -1)).toEqual([
      { type: "progress", job: 2, progress: 0, frames: 0 },
      { type: "progress", job: 2, progress: 0.25, frames: 1 },
      { type: "progress", job: 2, progress: 0.5, frames: 2 },
      { type: "progress", job: 2, progress: 0.75, frames: 3 },
    ]);
    expect(replies.at(-1)).toMatchObject({ type: "exported", job: 2 });
  });

  it("stops at once on cancel, deletes the temporary file and posts nothing more", async () => {
    const gate = deferred();
    const { exportVideo, treated, started } = exporter();
    const { handle, replies, events } = await loadedVideo({
      exportVideo,
      render: async () => {
        await gate.promise;
        return true;
      },
    });

    const saving = handle(videoExportRequest);
    await vi.waitFor(() => expect(started).toHaveLength(1));
    expect(started[0]?.signal.aborted).toBe(false);
    await handle({ type: "cancel", job: 3 });
    expect(started[0]?.signal.aborted).toBe(true);
    gate.resolve();
    await saving;

    expect(treated).toEqual([]);
    expect(replies).toHaveLength(1);
    expect(events).toEqual(["create", "close", "remove export-1"]);
  });

  it("drops progress reported after a cancel", async () => {
    const gate = deferred();
    const { handle, replies } = await loadedVideo({
      exportVideo: async (job) => {
        await gate.promise;
        job.onProgress(0.5);
        throw new Error("The conversion was cancelled");
      },
    });

    const saving = handle(videoExportRequest);
    await handle({ type: "cancel", job: 3 });
    gate.resolve();
    await saving;

    expect(replies).toHaveLength(1);
  });

  it("deletes the temporary file when a cancelled Export still finishes", async () => {
    const gate = deferred();
    const { handle, replies, events } = await loadedVideo({
      exportVideo: async () => {
        await gate.promise;
        return { type: "video/mp4", extension: "mp4", codec: "avc" };
      },
    });

    const saving = handle(videoExportRequest);
    await handle({ type: "cancel", job: 3 });
    gate.resolve();
    await saving;

    expect(replies).toHaveLength(1);
    expect(events.at(-1)).toBe("remove export-1");
  });

  it.each([
    ["is cancelled", { type: "cancel", job: 3 }],
    ["has its Source cleared", { type: "clear", job: 3 }],
    ["has its Source replaced", { type: "load", job: 3, file: new Blob(["x"]) }],
  ] as const)(
    "deletes the temporary file when the Export %s while the file is read back",
    async (_label, request) => {
      const gate = deferred();
      const { handle, replies, files, events, saved } = await loadedVideo({
        exportVideo: exporter(1).exportVideo,
      });
      const reading = deferred();
      files.read = async () => {
        reading.resolve();
        await gate.promise;
        return saved;
      };

      const saving = handle(videoExportRequest);
      await reading.promise;
      const interrupting = handle(request);
      gate.resolve();
      await Promise.all([saving, interrupting]);

      expect(replies.some((reply) => reply.type === "exported")).toBe(false);
      expect(events.filter((event) => event === "remove export-1")).toHaveLength(1);
    },
  );

  it("signals a running Export to stop when the Source is cleared or replaced", async () => {
    const gate = deferred();
    const started: VideoExportJob[] = [];
    const { handle } = await loadedVideo({
      exportVideo: async (job) => {
        started.push(job);
        await gate.promise;
        return { type: "video/mp4", extension: "mp4", codec: "avc" };
      },
    });

    const first = handle(videoExportRequest);
    await vi.waitFor(() => expect(started).toHaveLength(1));
    await handle({ type: "clear", job: 3 });
    await handle({ type: "load", job: 4, file: videoFile });
    const second = handle({ ...videoExportRequest, job: 5 });
    await vi.waitFor(() => expect(started).toHaveLength(2));
    await handle({ type: "load", job: 6, file: file(4) });
    gate.resolve();
    await Promise.all([first, second]);

    expect(started.map((job) => job.signal.aborted)).toEqual([true, true]);
  });

  it("leaves a later Export running when an older one is cancelled late", async () => {
    const gate = deferred();
    const { exportVideo, started } = exporter();
    const { handle, replies, events } = await loadedVideo({
      exportVideo,
      render: async () => {
        await gate.promise;
        return true;
      },
    });

    const saving = handle({ ...videoExportRequest, job: 4 });
    await vi.waitFor(() => expect(started).toHaveLength(1));
    await handle({ type: "cancel", job: 3 });
    gate.resolve();
    await saving;

    expect(started[0]?.signal.aborted).toBe(false);
    expect(replies.at(-1)).toMatchObject({ type: "exported", job: 4 });
    expect(events).not.toContain("remove export-1");
  });

  it("fails without creating a file when the Source is a Still", async () => {
    const saving = store();
    const { handle, replies } = await loaded({
      exportVideo: exporter().exportVideo,
      files: saving.files,
    });

    await handle(videoExportRequest);

    expect(replies.at(-1)).toMatchObject(failed);
    expect(saving.events).toEqual([]);
  });

  it("fails where Video Export is not available", async () => {
    const { handle, replies } = await loadedVideo();

    await handle(videoExportRequest);

    expect(replies.at(-1)).toMatchObject(failed);
  });
});

function pool(overrides: Partial<RenderPool> = {}) {
  const rendered: { picture: ImageBitmap; settings: FrameSettings }[] = [];
  const made: VideoFrame[] = [];
  const close = vi.fn();
  const open: RenderPool = {
    size: 3,
    ready: Promise.resolve([false, false, false]),
    render: async (picture, settings) => {
      rendered.push({ picture, settings });
      const frame = { close: vi.fn() } as unknown as VideoFrame;
      made.push(frame);
      return frame;
    },
    close,
    ...overrides,
  };
  const renderPool = vi.fn(async (_grain?: ImageBitmap, _memory?: RenderMemory) => open);
  return { renderPool, rendered, made, close };
}

const webglContext = () => ({ render: () => null, fits: () => true });

function warnings() {
  return vi.spyOn(console, "warn").mockImplementation(() => undefined);
}

describe("createRenderer exporting a Video on render workers", () => {
  it("treats every Frame on the workers and releases them when the file is posted", async () => {
    const { exportVideo, frames, treated, started } = exporter();
    const { renderPool, rendered, made, close } = pool();
    const { handle, replies, render, saved } = await loadedVideo({ exportVideo, renderPool });
    render.mockClear();

    await handle(videoExportRequest);

    expect(started[0]).toMatchObject({ rendering: "pooled", maxFramesInFlight: 4 });
    expect(rendered).toEqual(
      frames.map((picture, index) => ({
        picture,
        settings: { size, stages: ALL_STAGES, grainSeed: Math.round(index * FRAME_SECONDS * 1000) },
      })),
    );
    expect(treated).toEqual(made);
    expect(render).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(replies.at(-1)).toEqual({
      type: "exported",
      job: 2,
      of: "video",
      blob: saved,
      file: "export-1",
    });
  });

  it("gives the workers the Grain texture", async () => {
    const grain = bitmap(8, 8);
    const { renderPool } = pool();
    const { handle } = await loadedVideo({
      exportVideo: exporter().exportVideo,
      renderPool,
      grain: async () => grain,
    });

    await handle(videoExportRequest);

    expect(renderPool).toHaveBeenCalledWith(grain, expect.anything());
  });

  it("tells the workers how large an Export Frame and its flat picture are", async () => {
    const { renderPool } = pool();
    const { handle } = await loadedVideo({ exportVideo: exporter().exportVideo, renderPool });

    await handle(videoExportRequest);

    const [, memory] = renderPool.mock.calls[0] ?? [];
    expect(memory).toEqual({
      frame: { width: 30, height: 20 },
      flat: flatSize(size, { width: 40, height: 30 }),
      path: "cpu",
    });
  });

  it("counts the Frames the workers have finished in its progress", async () => {
    const { frames } = exporter();
    const { renderPool } = pool();
    const { handle, replies } = await loadedVideo({
      renderPool,
      exportVideo: async (job) => {
        await Promise.all(frames.map((frame, index) => job.treat(frame, index * FRAME_SECONDS)));
        job.onProgress(1);
        return { type: "video/mp4", extension: "mp4", codec: "avc" };
      },
    });

    await handle(videoExportRequest);

    expect(replies.at(-2)).toEqual({ type: "progress", job: 2, progress: 1, frames: 3 });
  });

  it("treats the Frames itself, one at a time, where there is one worker", async () => {
    const warn = warnings();
    const { exportVideo, frames, started } = exporter();
    const { handle, replies, render } = await loadedVideo({
      exportVideo,
      renderPool: async () => null,
    });
    render.mockClear();

    await handle(videoExportRequest);

    expect(started[0]?.rendering).toBe("in-thread");
    expect(render.mock.calls.map(([, input]) => input.picture)).toEqual(frames);
    expect(replies.at(-1)).toMatchObject({ type: "exported", job: 2 });
    expect(warn).not.toHaveBeenCalled();
  });

  it("says nothing when the workers are used", async () => {
    const warn = warnings();
    const { renderPool } = pool();
    const { handle } = await loadedVideo({ exportVideo: exporter().exportVideo, renderPool });

    await handle(videoExportRequest);

    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ["the workers have WebGL and it has none", [true, true, true], undefined, "in-thread"],
    ["it has WebGL and the workers have none", [false, false, false], webglContext, "in-thread"],
    ["one worker has no WebGL", [true, false, true], webglContext, "in-thread"],
    ["they all have WebGL", [true, true, true], webglContext, "pooled"],
    ["none has WebGL", [false, false, false], undefined, "pooled"],
  ] as const)("when %s, renders %s", async (_case, webgl, createGl, rendering) => {
    const warn = warnings();
    const { exportVideo, started } = exporter();
    const { renderPool, close } = pool({ ready: Promise.resolve(webgl) });
    const { handle, replies } = await loadedVideo({
      exportVideo,
      renderPool,
      ...(createGl && { createGl }),
    });

    await handle(videoExportRequest);

    expect(started[0]?.rendering).toBe(rendering);
    expect(close).toHaveBeenCalled();
    expect(replies.at(-1)).toMatchObject({ type: "exported", job: 2 });
    expect(warn.mock.calls.length).toBe(rendering === "pooled" ? 0 : 1);
    if (rendering === "in-thread")
      expect(warn.mock.calls[0]?.[0]).toMatch(/^Exporting without render workers: they would draw/);
  });

  it("uses workers with WebGL for an Export so large that both sides draw without it", async () => {
    const warn = warnings();
    const { exportVideo, started } = exporter();
    const { renderPool } = pool({ ready: Promise.resolve([true, true, true]) });
    const { handle } = await loadedVideo({ exportVideo, renderPool });

    await handle({ ...videoExportRequest, size: { width: 6000, height: 4000, unit: 1 } });

    expect(started[0]?.rendering).toBe("pooled");
    expect(warn).not.toHaveBeenCalled();
  });

  it("reports a Frame too large for a worker's canvas as a size failure", async () => {
    const { renderPool } = pool({
      render: async () => {
        throw new SizeError("The canvas is too large to back");
      },
    });
    const { handle, replies } = await loadedVideo({
      exportVideo: exporter().exportVideo,
      renderPool,
    });

    await handle(videoExportRequest);

    expect(replies.at(-1)).toEqual({
      ...failed,
      message: "The canvas is too large to back",
      reason: "size",
    });
  });

  it("fails the Export when a worker loses WebGL part of the way through", async () => {
    const { exportVideo, started } = exporter();
    const { renderPool, close } = pool({
      render: async () => {
        throw new GlLostError();
      },
    });
    const { handle, replies, render } = await loadedVideo({ exportVideo, renderPool });
    render.mockClear();

    await handle(videoExportRequest);

    expect(replies.at(-1)).toEqual({
      ...failed,
      message: "WebGL stopped working while the video was being exported",
    });
    expect(render).not.toHaveBeenCalled();
    expect(started).toHaveLength(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["cannot be started", () => Promise.reject<RenderPool>(new Error("No workers here"))],
    [
      "never become ready",
      () => pool({ ready: Promise.reject(new Error("A render worker failed")) }).renderPool(),
    ],
    [
      "take too long to start",
      () =>
        pool({
          ready: Promise.reject(new Error("The render workers took too long to start")),
        }).renderPool(),
    ],
  ] as const)("treats the Frames itself when the workers %s", async (_case, renderPool) => {
    const warn = warnings();
    const { exportVideo, frames, started } = exporter();
    const { handle, replies, render } = await loadedVideo({ exportVideo, renderPool });
    render.mockClear();

    await handle(videoExportRequest);

    expect(started[0]?.rendering).toBe("in-thread");
    expect(render.mock.calls.map(([, input]) => input.picture)).toEqual(frames);
    expect(replies.at(-1)).toMatchObject({ type: "exported", job: 2 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/^Exporting without render workers: /);
  });

  it("fails once, deletes the file and releases the workers when a worker dies", async () => {
    const { exportVideo, started } = exporter();
    const { renderPool, close } = pool({
      render: async () => {
        throw new Error("A render worker failed");
      },
    });
    const { handle, replies, events } = await loadedVideo({ exportVideo, renderPool });

    await handle(videoExportRequest);

    expect(replies.at(-1)).toEqual({ ...failed, message: "A render worker failed" });
    expect(events).toEqual(["create", "close", "remove export-1"]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(started).toHaveLength(1);
  });

  it("releases the workers at once on cancel and posts nothing more", async () => {
    const gate = deferred();
    const { exportVideo, started } = exporter();
    const { renderPool, close } = pool({
      render: async () => {
        await gate.promise;
        throw new Error("The render workers have stopped");
      },
    });
    const { handle, replies, events } = await loadedVideo({ exportVideo, renderPool });

    const saving = handle(videoExportRequest);
    await vi.waitFor(() => expect(started).toHaveLength(1));
    expect(close).not.toHaveBeenCalled();
    await handle({ type: "cancel", job: 3 });
    expect(close).toHaveBeenCalled();
    gate.resolve();
    await saving;

    expect(replies).toHaveLength(1);
    expect(events).toEqual(["create", "close", "remove export-1"]);
  });

  it("releases workers that become ready after a cancel", async () => {
    const gate = deferred();
    const { exportVideo } = exporter();
    const warn = warnings();
    const { renderPool, close, rendered } = pool({
      ready: gate.promise.then(() => [false, false, false]),
    });
    const { handle, replies } = await loadedVideo({ exportVideo, renderPool });

    const saving = handle(videoExportRequest);
    await vi.waitFor(() => expect(renderPool).toHaveBeenCalled());
    await handle({ type: "cancel", job: 3 });
    gate.resolve();
    await saving;

    expect(close).toHaveBeenCalled();
    expect(rendered).toEqual([]);
    expect(replies).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("sends no Frame to the workers once a later Export has begun", async () => {
    const gate = deferred();
    const close = vi.fn();
    const frame = { width: 40, height: 30, close } as unknown as ImageBitmap;
    const { renderPool, rendered } = pool();
    const { handle, replies } = await loadedVideo({
      renderPool,
      exportVideo: async (job) => {
        await gate.promise;
        await job.treat(frame, 0);
        return { type: "video/mp4", extension: "mp4", codec: "avc" };
      },
    });

    const saving = handle(videoExportRequest);
    await vi.waitFor(() => expect(renderPool).toHaveBeenCalled());
    await handle({ ...exportRequest, job: 3 });
    gate.resolve();
    await saving;

    expect(rendered).toEqual([]);
    expect(close).toHaveBeenCalled();
    expect(replies.filter((reply) => reply.type === "failed")).toEqual([]);
  });
});

describe("createRenderer cleaning up after a Video Export", () => {
  async function exportedVideo() {
    const made = await loadedVideo({ exportVideo: exporter(1).exportVideo });
    await made.handle(videoExportRequest);
    made.events.length = 0;
    return made;
  }

  it("keeps the temporary file while nothing else happens", async () => {
    const { handle, events } = await exportedVideo();

    await handle({ type: "render", job: 3, size, stages: ALL_STAGES });

    expect(events).toEqual([]);
  });

  it("deletes the temporary file when the Source is cleared", async () => {
    const { handle, events } = await exportedVideo();

    await handle({ type: "clear", job: 3 });

    expect(events).toEqual(["remove export-1"]);
  });

  it("deletes the temporary file when another Source is loaded", async () => {
    const { handle, events } = await exportedVideo();

    await handle({ type: "load", job: 3, file: videoFile });

    expect(events).toEqual(["remove export-1"]);
  });

  it("deletes the temporary file before another Video Export starts", async () => {
    const { handle, events } = await exportedVideo();

    await handle({ ...videoExportRequest, job: 3 });

    expect(events).toEqual(["remove export-1", "create", "close", "read export-2 video/mp4"]);
  });

  it("deletes the temporary file when a Frame is saved as a picture", async () => {
    const { handle, events } = await exportedVideo();

    await handle({ ...exportRequest, job: 3 });

    expect(events).toEqual(["remove export-1"]);
  });

  it("deletes the temporary file when a cancel arrives after the Export is posted", async () => {
    const { handle, events } = await exportedVideo();

    await handle({ type: "cancel", job: 3 });

    expect(events).toEqual(["remove export-1"]);
  });

  it("deletes the temporary file only once", async () => {
    const { handle, events } = await exportedVideo();

    await handle({ type: "clear", job: 3 });
    await handle({ type: "clear", job: 4 });

    expect(events).toEqual(["remove export-1"]);
  });

  it("carries on when the temporary file cannot be deleted", async () => {
    const { handle, replies, files } = await exportedVideo();
    files.remove = async () => {
      throw new Error("The file is gone");
    };

    await handle({ ...videoExportRequest, job: 3 });

    expect(replies.at(-1)).toMatchObject({ type: "exported", job: 3, file: "export-2" });
  });
});

describe("createRenderer probing Video Export sizes", () => {
  const asked = { width: 120, height: 90 };
  const probe = { type: "probe-video", job: 1, size: asked } as const;

  it("reports a size the encoder accepts for the Video", async () => {
    const probeVideo = vi.fn(async () => "accepted" as const);
    const { handle, replies } = await loadedVideo({ probeVideo });

    await handle(probe);

    expect(probeVideo).toHaveBeenCalledWith(videoFile, asked);
    expect(replies.at(-1)).toEqual({ type: "probed", job: 1, size: asked, answer: "accepted" });
  });

  it("reports a size the encoder rejects", async () => {
    const { handle, replies } = await loadedVideo({ probeVideo: async () => "rejected" });

    await handle(probe);

    expect(replies.at(-1)).toEqual({ type: "probed", job: 1, size: asked, answer: "rejected" });
  });

  it("asks about the even size a Video Export would have", async () => {
    const probeVideo = vi.fn(async () => "accepted" as const);
    const { handle, replies } = await loadedVideo({ probeVideo });

    await handle({ ...probe, size: { width: 427, height: 239 } });

    expect(probeVideo).toHaveBeenCalledWith(videoFile, { width: 428, height: 240 });
    expect(replies.at(-1)).toMatchObject({ size: { width: 427, height: 239 }, answer: "accepted" });
  });

  it("says Video cannot be encoded here when there is no encoder to ask", async () => {
    const none = await loadedVideo({ probeVideo: async () => "no-encoder" });
    const without = await loadedVideo();
    const noEncoder = { type: "probed", job: 1, size: asked, answer: "no-encoder" };

    await none.handle(probe);
    await without.handle(probe);

    expect(none.replies.at(-1)).toEqual(noEncoder);
    expect(without.replies.at(-1)).toEqual(noEncoder);
  });

  it("offers a size the encoder could not be asked about, so the Export reports what is wrong", async () => {
    const { handle, replies } = await loadedVideo({
      probeVideo: async () => {
        throw new Error("The encoder could not be loaded");
      },
    });

    await handle(probe);

    expect(replies.at(-1)).toEqual({ type: "probed", job: 1, size: asked, answer: "accepted" });
  });

  it("says nothing about a Video that is no longer the Source", async () => {
    const probeVideo = vi.fn(async () => "accepted" as const);
    const { handle, replies } = await loadedVideo({ probeVideo });
    await handle({ type: "load", job: 2, file: videoFile });
    const before = replies.length;

    await handle(probe);

    expect(probeVideo).not.toHaveBeenCalled();
    expect(replies).toHaveLength(before);
  });

  it("drops an answer that arrives after the Source has changed", async () => {
    const gate = deferred();
    const { handle, replies } = await loadedVideo({
      probeVideo: async () => {
        await gate.promise;
        return "accepted";
      },
    });
    const probing = handle(probe);
    await handle({ type: "clear", job: 2 });
    gate.resolve();
    await probing;

    expect(replies.filter((reply) => reply.type === "probed")).toEqual([]);
  });

  it("does not disturb the Frame on the Screen or an Export in progress", async () => {
    const { exportVideo } = exporter();
    const { handle, replies } = await loadedVideo({
      exportVideo,
      probeVideo: async () => "accepted",
    });

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });
    await handle(probe);
    await handle({ ...videoExportRequest, job: 3 });

    expect(replies.map((reply) => reply.type)).toEqual([
      "loaded",
      "rendered",
      "probed",
      "exported",
    ]);
  });
});

describe("Stages", () => {
  const stages = { ...ALL_STAGES, tilt: false, glass: false };

  it("renders the Screen with the Stages it was asked for", async () => {
    const { handle, render, canvas } = await loaded();

    await handle({ type: "render", job: 2, size, stages });

    expect(render).toHaveBeenCalledWith(canvas, expect.objectContaining({ stages }));
  });

  it("exports a Still with the Stages it was asked for", async () => {
    const { handle, render } = await loaded();

    await handle({ type: "export", job: 2, size, format: "image/png", stages });

    expect(render.mock.calls.at(-1)?.[1]).toMatchObject({ stages, readback: true });
  });

  it("exports every Frame of a Video with the Stages it was asked for", async () => {
    const { exportVideo } = exporter();
    const { handle, render } = await loadedVideo({ exportVideo });

    await handle({ type: "export-video", job: 2, size, stages });

    expect(render.mock.calls.map(([, input]) => input.stages)).toEqual([stages, stages, stages]);
  });
});

describe("Grain across the Frames of a Video", () => {
  const seeds = (render: { mock: { calls: [unknown, RenderInput][] } }) =>
    render.mock.calls.map(([, input]) => input.grainSeed);

  it("leaves the Grain of a Still where it always is", async () => {
    const { handle, render } = await loaded();

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES });
    await handle({ type: "export", job: 3, size, stages: ALL_STAGES, format: "image/png" });

    expect(seeds(render)).toEqual([undefined, undefined]);
  });

  it("places the Grain by the time of the Frame on the Screen", async () => {
    const { handle, render } = await loadedVideo();

    await handle({ type: "render", job: 2, size, stages: ALL_STAGES, time: 2 });
    await handle({ type: "render", job: 3, size, stages: ALL_STAGES, time: 12.5 });
    await handle({ type: "render", job: 4, size, stages: ALL_STAGES, time: 12.5 });

    expect(seeds(render)).toEqual([2000, 12500, 12500]);
  });

  it("saves a Frame with the Grain the Screen shows for it", async () => {
    const { handle, render } = await loadedVideo();
    await handle({ type: "render", job: 2, size, stages: ALL_STAGES, time: 12.5 });

    await handle({ type: "export", job: 3, size, stages: ALL_STAGES, format: "image/png" });

    expect(seeds(render)).toEqual([12500, 12500]);
  });

  it("places the Grain by the time of each Frame of a Video Export, so no two match", async () => {
    const { exportVideo } = exporter();
    const { handle, render } = await loadedVideo({ exportVideo });

    await handle({ type: "export-video", job: 2, size, stages: ALL_STAGES });

    expect(seeds(render)).toEqual([0, 40, 80]);
  });

  it("gives a Frame of a Video Export the Grain the Screen shows at the same time", async () => {
    const exportVideo: ExportVideo = async (job) => {
      await job.treat(bitmap(40, 30), 12.5);
      return { type: "video/mp4", extension: "mp4", codec: "avc" };
    };
    const { handle, render } = await loadedVideo({ exportVideo });

    await handle({ type: "render", job: 2, size, time: 12.5, stages: ALL_STAGES });
    await handle({ type: "export-video", job: 3, size, stages: ALL_STAGES });

    expect(seeds(render)).toEqual([12500, 12500]);
  });
});
