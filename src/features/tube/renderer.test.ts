import type { TubeReply } from "@features/tube/protocol";
import type { RenderInput } from "@features/tube/render";
import type { RendererDeps } from "@features/tube/renderer";
import type { Surface } from "@features/tube/surface";

import { createRenderer } from "@features/tube/renderer";
import { describe, expect, it, vi } from "vite-plus/test";

const size = { width: 30, height: 20, unit: 1 };

function context(data = [255, 255, 255, 255]) {
  return {
    fillStyle: "",
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(data) })),
  };
}

const surface = (width = 0, height = 0, data?: number[]) =>
  ({ width, height, getContext: vi.fn(() => context(data)) }) as unknown as Surface;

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

async function loaded(overrides: Partial<RendererDeps> = {}) {
  const made = setup(overrides);
  const canvas = surface();
  await made.handle({ type: "attach", canvas });
  await made.handle({ type: "load", job: 1, file: file(4) });
  return { ...made, canvas };
}

const exported = { type: "export", job: 2, size, format: "image/png" } as const;

const failed = { type: "failed", job: 2, kind: "export" } as const;

describe("createRenderer", () => {
  it("loads a file as a Still and reports its size", async () => {
    const { replies } = await loaded();

    expect(replies).toEqual([{ type: "loaded", job: 1, kind: "still", width: 4, height: 2 }]);
  });

  it("renders the attached canvas and reports the job", async () => {
    const { handle, replies, render, canvas } = await loaded();

    await handle({ type: "render", job: 2, size });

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

    const first = handle({ type: "render", job: 2, size });
    const second = handle({ type: "render", job: 3, size });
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

    const screen = handle({ type: "render", job: 2, size });
    const saved = handle({ ...exported, job: 3 });
    await handle({ type: "clear", job: 4 });
    gate.resolve();
    await Promise.all([screen, saved]);

    expect(replies).toEqual([{ type: "loaded", job: 1, kind: "still", width: 4, height: 2 }]);
  });

  it("exports into its own surface and posts the blob", async () => {
    const { handle, replies, render, blob, canvas } = await loaded();

    await handle({ ...exported, size: { width: 60, height: 40, unit: 2 } });

    expect(render.mock.calls[0]?.[0]).not.toBe(canvas);
    expect(replies.at(-1)).toEqual({ type: "exported", job: 2, blob });
  });

  it("creates the GL renderer once and hands it to every render", async () => {
    const gl = { render: vi.fn(() => null) };
    const createGl = vi.fn(() => gl);
    const { handle, render } = await loaded({ createGl });

    await handle({ type: "render", job: 2, size });
    await handle({ ...exported, job: 3 });

    expect(createGl).toHaveBeenCalledTimes(1);
    expect(render.mock.calls.map(([, input]) => input.gl)).toEqual([gl, gl]);
  });

  it("marks exports for readback and screens for display", async () => {
    const { handle, render } = await loaded();

    await handle({ type: "render", job: 2, size });
    await handle({ ...exported, job: 3 });

    expect(render.mock.calls.map(([, input]) => input.readback)).toEqual([false, true]);
  });

  it("reports a canvas that cannot be backed at the export size", async () => {
    const { handle, replies, render } = await loaded({
      createSurface: (width, height) => surface(width, height, [0, 0, 0, 0]),
      toBlob: async () => png(30, 20),
    });

    await handle(exported);

    expect(replies.at(-1)).toMatchObject({ ...failed, reason: "size" });
    expect(render).not.toHaveBeenCalled();
  });

  it("reports an encoded image whose size was changed", async () => {
    const { handle, replies } = await loaded({ toBlob: async () => png(1, 1) });

    await handle(exported);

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
    await handle({ type: "render", job: 2, size });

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

    await handle({ type: "render", job: 2, size });

    expect(render.mock.calls[0]?.[1].gl).toBeNull();
  });

  it("reports a failure against the job's kind", async () => {
    const { handle, replies } = await loaded({
      render: async () => {
        throw new Error("no canvas");
      },
    });

    await handle(exported);

    expect(replies.at(-1)).toEqual({ ...failed, message: "no canvas" });
  });

  it("reports a screen render that quietly does nothing", async () => {
    const { handle, replies } = await loaded({ render: async () => false });

    await handle({ type: "render", job: 2, size });

    expect(replies.at(-1)).toMatchObject({ type: "failed", job: 2, kind: "screen" });
  });

  it("reports a render before a canvas is attached", async () => {
    const { handle, replies } = setup();
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "render", job: 2, size });

    expect(replies.at(-1)).toMatchObject({ type: "failed", job: 2, kind: "screen" });
  });

  it("reports an export whose image cannot be encoded", async () => {
    const { handle, replies } = await loaded({ toBlob: async () => null });

    await handle(exported);

    expect(replies.at(-1)).toMatchObject(failed);
  });
});
