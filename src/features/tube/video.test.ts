import { openingTime, presentedSpan } from "@features/tube/video";
import { describe, expect, it } from "vite-plus/test";

describe("presentedSpan", () => {
  it("spans the whole of a Video whose first Frame is at zero", () => {
    expect(presentedSpan(0, 4)).toEqual({ start: 0, duration: 4 });
  });

  it("leaves out the Frames before zero, which a player never presents", () => {
    expect(presentedSpan(-1, 3)).toEqual({ start: 0, duration: 3 });
  });

  it("starts at the first Frame of a Video that begins late", () => {
    expect(presentedSpan(0.5, 4)).toEqual({ start: 0.5, duration: 3.5 });
  });

  it("is empty for a Video that ends before it starts", () => {
    expect(presentedSpan(0, -1)).toEqual({ start: 0, duration: 0 });
  });
});

describe("openingTime", () => {
  it("is about a tenth of the way into the Video", () => {
    expect(openingTime(20)).toBe(2);
  });

  it("is the start of a Video of unknown length", () => {
    expect(openingTime(Number.NaN)).toBe(0);
  });
});
