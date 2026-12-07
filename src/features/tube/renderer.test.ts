import type { TubeReply } from "@features/tube/protocol";
import type { RenderInput } from "@features/tube/render";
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

function setup(render = vi.fn(async (_target: Surface, _input: RenderInput) => true)) {
  const replies: TubeReply[] = [];
  const blob = new Blob(["png"]);
  const handle = createRenderer({
    post: (reply) => replies.push(reply),
    createSurface: surface,
    decode: async (file) => bitmap(file.size, 2),
    grain: async () => undefined,
    render,
    toBlob: async () => blob,
  });
  return { handle, replies, render, blob };
}

const file = (bytes: number) => new Blob(["x".repeat(bytes)]);

describe("createRenderer", () => {
  it("decodes a file and reports its size", async () => {
    const { handle, replies } = setup();

    await handle({ type: "load", job: 1, file: file(4) });

    expect(replies).toEqual([{ type: "loaded", job: 1, width: 4, height: 2 }]);
  });

  it("renders the attached canvas and reports the job", async () => {
    const { handle, replies, render } = setup();
    const canvas = surface();
    await handle({ type: "attach", canvas });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "render", job: 2, size });

    expect(render).toHaveBeenCalledWith(
      canvas,
      expect.objectContaining({ source: expect.anything() }),
    );
    expect(replies.at(-1)).toEqual({ type: "rendered", job: 2 });
  });

  it("drops a render that a newer job overtakes", async () => {
    const gate = deferred();
    const render = vi.fn(async (_target: Surface, input: RenderInput) => {
      await gate.promise;
      return !input.isStale();
    });
    const { handle, replies } = setup(render);
    await handle({ type: "attach", canvas: surface() });
    await handle({ type: "load", job: 1, file: file(4) });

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
    const replies: TubeReply[] = [];
    const handle = createRenderer({
      post: (reply) => replies.push(reply),
      createSurface: surface,
      decode: async (blob) => {
        if (blob.size === 1) await gate.promise;
        const next = { width: blob.size, height: 1, close: () => closed.push(blob.size) };
        return next as unknown as ImageBitmap;
      },
      grain: async () => undefined,
    });

    const slow = handle({ type: "load", job: 1, file: file(1) });
    await handle({ type: "load", job: 2, file: file(2) });
    gate.resolve();
    await slow;

    expect(replies).toEqual([{ type: "loaded", job: 2, width: 2, height: 1 }]);
    expect(closed).toEqual([1]);
  });

  it("drops renders and exports after a clear", async () => {
    const gate = deferred();
    const render = vi.fn(async () => {
      await gate.promise;
      return true;
    });
    const { handle, replies } = setup(render);
    await handle({ type: "attach", canvas: surface() });
    await handle({ type: "load", job: 1, file: file(4) });

    const screen = handle({ type: "render", job: 2, size });
    const saved = handle({ type: "export", job: 3, size, format: "image/png" });
    await handle({ type: "clear", job: 4 });
    gate.resolve();
    await Promise.all([screen, saved]);

    expect(replies).toEqual([{ type: "loaded", job: 1, width: 4, height: 2 }]);
  });

  it("exports into its own surface and posts the blob", async () => {
    const { handle, replies, render, blob } = setup();
    const canvas = surface();
    await handle({ type: "attach", canvas });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({
      type: "export",
      job: 2,
      size: { width: 60, height: 40, unit: 2 },
      format: "image/png",
    });

    expect(render.mock.calls[0]?.[0]).not.toBe(canvas);
    expect(replies.at(-1)).toEqual({ type: "exported", job: 2, blob });
  });

  it("creates the GL renderer once and hands it to every render", async () => {
    const gl = { render: vi.fn(() => null) };
    const createGl = vi.fn(() => gl);
    const render = vi.fn(async (_target: Surface, _input: RenderInput) => true);
    const handle = createRenderer({
      post: () => {},
      createSurface: surface,
      decode: async (blob) => bitmap(blob.size, 2),
      grain: async () => undefined,
      render,
      toBlob: async () => new Blob(["png"]),
      createGl,
    });
    await handle({ type: "attach", canvas: surface() });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "render", job: 2, size });
    await handle({ type: "export", job: 3, size, format: "image/png" });

    expect(createGl).toHaveBeenCalledTimes(1);
    expect(render.mock.calls.map(([, input]) => input.gl)).toEqual([gl, gl]);
  });

  it("marks exports for readback and screens for display", async () => {
    const { handle, render } = setup();
    await handle({ type: "attach", canvas: surface() });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "render", job: 2, size });
    await handle({ type: "export", job: 3, size, format: "image/png" });

    expect(render.mock.calls.map(([, input]) => input.readback)).toEqual([false, true]);
  });

  it("reports a canvas that cannot be backed at the export size", async () => {
    const replies: TubeReply[] = [];
    const render = vi.fn(async () => true);
    const handle = createRenderer({
      post: (reply) => replies.push(reply),
      createSurface: (width, height) => surface(width, height, [0, 0, 0, 0]),
      decode: async (input) => bitmap(input.size, 2),
      grain: async () => undefined,
      render,
      toBlob: async () => png(30, 20),
    });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "export", job: 2, size, format: "image/png" });

    expect(replies.at(-1)).toMatchObject({
      type: "failed",
      job: 2,
      kind: "export",
      reason: "size",
    });
    expect(render).not.toHaveBeenCalled();
  });

  it("reports an encoded image whose size was changed", async () => {
    const replies: TubeReply[] = [];
    const handle = createRenderer({
      post: (reply) => replies.push(reply),
      createSurface: surface,
      decode: async (input) => bitmap(input.size, 2),
      grain: async () => undefined,
      render: async () => true,
      toBlob: async () => png(1, 1),
    });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "export", job: 2, size, format: "image/png" });

    expect(replies.at(-1)).toMatchObject({
      type: "failed",
      job: 2,
      kind: "export",
      reason: "size",
    });
  });

  it("renders without GL when WebGL2 is unavailable", async () => {
    const render = vi.fn(async (_target: Surface, _input: RenderInput) => true);
    const handle = createRenderer({
      post: () => {},
      createSurface: surface,
      decode: async (blob) => bitmap(blob.size, 2),
      grain: async () => undefined,
      render,
      createGl: () => null,
    });
    await handle({ type: "attach", canvas: surface() });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "render", job: 2, size });

    expect(render.mock.calls[0]?.[1].gl).toBeNull();
  });

  it("reports a failure against the job's kind", async () => {
    const { handle, replies } = setup(
      vi.fn(async () => {
        throw new Error("no canvas");
      }),
    );
    await handle({ type: "attach", canvas: surface() });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "export", job: 2, size, format: "image/png" });

    expect(replies.at(-1)).toEqual({
      type: "failed",
      job: 2,
      kind: "export",
      message: "no canvas",
    });
  });

  it("reports a screen render that quietly does nothing", async () => {
    const { handle, replies } = setup(vi.fn(async () => false));
    await handle({ type: "attach", canvas: surface() });
    await handle({ type: "load", job: 1, file: file(4) });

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
    const replies: TubeReply[] = [];
    const handle = createRenderer({
      post: (reply) => replies.push(reply),
      createSurface: surface,
      decode: async (input) => bitmap(input.size, 2),
      grain: async () => undefined,
      render: async () => true,
      toBlob: async () => null,
    });
    await handle({ type: "load", job: 1, file: file(4) });

    await handle({ type: "export", job: 2, size, format: "image/png" });

    expect(replies.at(-1)).toMatchObject({ type: "failed", job: 2, kind: "export" });
  });
});
