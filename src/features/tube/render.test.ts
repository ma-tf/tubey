import {
  cpuExport,
  displaySize,
  exportPath,
  exportSize,
  flatSize,
  flatWidth,
  isLargeSource,
  RESOLUTIONS,
} from "@features/tube/render";
import { describe, expect, it } from "vite-plus/test";

describe("exportSize", () => {
  it("offers three times, the same as and half the natural size", () => {
    expect(RESOLUTIONS.map(({ scale }) => exportSize(400, 300, scale))).toEqual([
      { width: 1200, height: 900 },
      { width: 400, height: 300 },
      { width: 200, height: 150 },
    ]);
  });

  it("does not cap large images", () => {
    expect(exportSize(4000, 3000, 3)).toEqual({ width: 12000, height: 9000 });
  });

  it("rounds to whole pixels and never reaches zero", () => {
    expect(exportSize(401, 1, 0.5)).toEqual({ width: 201, height: 1 });
  });
});

describe("cpuExport", () => {
  it("falls back to the CPU path for exports over sixteen megapixels", () => {
    expect(cpuExport(4096, 3026)).toBe(false);
    expect(cpuExport(12288, 9078)).toBe(true);
  });
});

describe("isLargeSource", () => {
  it("flags images over 2000px on either side", () => {
    expect(isLargeSource(2000, 2000)).toBe(false);
    expect(isLargeSource(2001, 100)).toBe(true);
    expect(isLargeSource(100, 2001)).toBe(true);
  });
});

describe("displaySize", () => {
  it("shows the composition at three times the natural size when it fits", () => {
    expect(displaySize(200, 100, { width: 1000, height: 1000 })).toEqual({
      width: 600,
      height: 300,
    });
  });

  it("fits the composition into the available width", () => {
    expect(displaySize(800, 600, { width: 358, height: 1000 })).toEqual({
      width: 358,
      height: 269,
    });
  });

  it("fits the composition into the available height", () => {
    expect(displaySize(480, 320, { width: 1056, height: 500 })).toEqual({
      width: 750,
      height: 500,
    });
  });
});

describe("flatWidth", () => {
  it("never paints an export smaller than three times the original", () => {
    for (const width of [480, 1920, 4000, 8000]) {
      expect(flatWidth(width * 3, width * 3, 6)).toBe(width * 3);
    }
  });

  it("renders at the output size when its triads are already resolved", () => {
    expect(flatWidth(1056, 1200, 6)).toBe(1056);
    expect(flatWidth(700, 15600, 39)).toBe(1600);
  });

  it("supersamples so each source triad spans at least four pixels", () => {
    expect(flatWidth(326, 6750, 6)).toBe(4096);
    expect(flatWidth(326, 3000, 6)).toBe(2000);
  });

  it("caps supersampling at 4096 pixels but never goes below the output", () => {
    expect(flatWidth(700, 15600, 6)).toBe(4096);
    expect(flatWidth(6000, 15600, 6)).toBe(6000);
  });
});

describe("exportPath", () => {
  it("draws an Export with WebGL where there is a context", () => {
    expect(exportPath(true, { width: 1280, height: 720 })).toBe("webgl");
    expect(exportPath(true, { width: 4096, height: 4096 })).toBe("webgl");
  });

  it("draws without WebGL where there is no context", () => {
    expect(exportPath(false, { width: 1280, height: 720 })).toBe("cpu");
  });

  it("draws an Export over sixteen megapixels without WebGL, context or not", () => {
    expect(exportPath(true, { width: 4096, height: 4097 })).toBe("cpu");
    expect(exportPath(false, { width: 5760, height: 3240 })).toBe("cpu");
  });
});

describe("flatSize", () => {
  it("is the supersampled picture an Export Frame is scaled down from", () => {
    expect(flatSize({ width: 1280, height: 720 }, { width: 1280, height: 720 })).toEqual({
      width: flatWidth(1280, 3840, 6),
      height: Math.round((flatWidth(1280, 3840, 6) * 720) / 1280),
    });
  });

  it("is never smaller than the Export Frame", () => {
    expect(flatSize({ width: 5760, height: 3240 }, { width: 1920, height: 1080 })).toEqual({
      width: 5760,
      height: 3240,
    });
  });
});
