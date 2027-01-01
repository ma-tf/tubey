import type { TriadGrid } from "@features/tube/layout";
import type { Surface } from "@features/tube/surface";

import { blurTaps, createTriadGl, fitsLimits } from "@features/tube/gl";
import { triadGrid } from "@features/tube/layout";
import { ALL_STAGES } from "@features/tube/stages";
import { describe, expect, it, vi } from "vite-plus/test";

function fakeGl() {
  const state = { draws: 0, error: 0, lost: false, onLost: () => {} };
  const methods: Record<string, unknown> = {
    NO_ERROR: 0,
    MAX_VIEWPORT_DIMS: 1,
    getParameter: (name?: number) => (name === 1 ? new Int32Array([8192, 8192]) : 8192),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getError: () => state.error,
    isContextLost: () => state.lost,
    drawArrays: () => {
      state.draws += 1;
    },
  };
  const gl = new Proxy(methods, { get: (target, name: string) => target[name] ?? (() => ({})) });
  const surface = {
    width: 1,
    height: 1,
    getContext: () => gl,
    addEventListener: (_type: string, listener: () => void) => {
      state.onLost = listener;
    },
  } as unknown as Surface;
  const renderer = createTriadGl(() => surface);
  const render = (samples: Surface, layout: TriadGrid, sigma = 3, stages = ALL_STAGES) =>
    renderer?.render(samples, layout, sigma, stages) ?? null;
  return { state, surface, render };
}

describe("fitsLimits", () => {
  const limits = { texture: 8192, renderbuffer: 16384, viewport: 8192 };

  it("accepts sizes within the smallest GPU limit", () => {
    expect(fitsLimits(limits, [6000, 5333, 7800, 6933])).toBe(true);
  });

  it("rejects a size beyond any limit, and empty sizes", () => {
    expect(fitsLimits(limits, [8193, 100])).toBe(false);
    expect(fitsLimits({ ...limits, viewport: 4096 }, [6000])).toBe(false);
    expect(fitsLimits(limits, [0])).toBe(false);
  });
});

describe("blurTaps", () => {
  it("reaches three standard deviations", () => {
    expect(blurTaps(1)).toBe(3);
    expect(blurTaps(0.79)).toBe(3);
    expect(blurTaps(3)).toBe(9);
  });
});

describe("createTriadGl", () => {
  it("returns nothing when WebGL2 is unavailable, so rendering falls back to 2D", () => {
    const getContext = vi.fn(() => null);
    const surface = {
      width: 1,
      height: 1,
      getContext,
      addEventListener: vi.fn(),
    } as unknown as Surface;

    expect(createTriadGl(() => surface)).toBeNull();
    expect(getContext).toHaveBeenCalledWith(
      "webgl2",
      expect.objectContaining({ antialias: false }),
    );
  });
});

describe("the GL result cache", () => {
  const first = {} as Surface;
  const second = {} as Surface;
  const layout = triadGrid(300, 200, 1);

  it("draws the four passes once and reuses them for the same samples, grid and blur", () => {
    const { state, surface, render } = fakeGl();

    expect(render(first, layout)).toBe(surface);
    expect(render(first, { ...layout })).toBe(surface);

    expect(state.draws).toBe(4);
    expect([surface.width, surface.height]).toEqual([300, 200]);
  });

  it("draws again for other samples, another grid or another blur", () => {
    const { state, render } = fakeGl();

    render(first, layout);
    render(second, layout);
    render(first, layout);
    render(first, triadGrid(300, 200, 2));
    render(first, layout);
    render(first, layout, 2);

    expect(state.draws).toBe(24);
  });

  it("draws again when Tone, Tilt or Glow is switched, with no blur passes without Glow", () => {
    const { state, render } = fakeGl();

    render(first, layout);
    render(first, layout, 3, { ...ALL_STAGES, tone: false });
    render(first, layout, 3, { ...ALL_STAGES, tilt: false });
    render(first, layout, 3, { ...ALL_STAGES, glow: false });

    expect(state.draws).toBe(14);
  });

  it("reuses the render when only Grain or Glass is switched", () => {
    const { state, surface, render } = fakeGl();

    render(first, layout);

    expect(render(first, layout, 3, { ...ALL_STAGES, glass: false })).toBe(surface);
    expect(render(first, layout, 3, { ...ALL_STAGES, grain: false })).toBe(surface);
    expect(state.draws).toBe(4);
  });

  it("forgets a render that ended in a GL error", () => {
    const { state, render } = fakeGl();
    render(first, layout);
    state.error = 1285;

    expect(render(second, layout)).toBeNull();
    state.error = 0;
    render(second, layout);
    render(first, layout);

    expect(state.draws).toBe(16);
  });

  it("never reuses a render once the context is lost", () => {
    const { state, render } = fakeGl();
    render(first, layout);

    state.lost = true;
    expect(render(first, layout)).toBeNull();
    state.lost = false;
    state.onLost();

    expect(render(first, layout)).toBeNull();
    expect(state.draws).toBe(4);
  });
});
