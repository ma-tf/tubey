import {
  VIDEO_FORMATS,
  chooseVideoFormat,
  evenSize,
  timeRemaining,
  videoBitrate,
  videoFormatFor,
} from "@features/tube/video-export";
import { describe, expect, it, vi } from "vite-plus/test";

describe("chooseVideoFormat", () => {
  it("chooses MP4 with H.264 where the browser can encode it", async () => {
    const format = await chooseVideoFormat(async () => true);

    expect(format).toEqual({ type: "video/mp4", extension: "mp4", codec: "avc" });
  });

  it("falls back to WebM with VP9 when H.264 cannot be encoded", async () => {
    const format = await chooseVideoFormat(async (codec) => codec === "vp9");

    expect(format).toEqual({ type: "video/webm", extension: "webm", codec: "vp9" });
  });

  it("chooses nothing when neither codec can be encoded", async () => {
    expect(await chooseVideoFormat(async () => false)).toBeNull();
  });

  it("does not probe VP9 once H.264 is accepted", async () => {
    const canEncode = vi.fn(async () => true);

    await chooseVideoFormat(canEncode);

    expect(canEncode.mock.calls).toEqual([["avc"]]);
  });
});

describe("videoFormatFor", () => {
  it("finds the format of an exported Video by its type", () => {
    expect(videoFormatFor("video/webm")?.extension).toBe("webm");
    expect(videoFormatFor("video/mp4")).toBe(VIDEO_FORMATS[0]);
  });

  it("knows no format for a picture", () => {
    expect(videoFormatFor("image/png")).toBeUndefined();
  });
});

describe("videoBitrate", () => {
  it("spends a fifth of a bit on each pixel of each Frame", () => {
    expect(videoBitrate(1920, 1080, 30)).toBe(12_441_600);
    expect(videoBitrate(1280, 720, 60)).toBe(11_059_200);
  });

  it("assumes 30 Frames a second when the frame rate is unknown", () => {
    expect(videoBitrate(1280, 720, Number.NaN)).toBe(5_529_600);
    expect(videoBitrate(1280, 720, 0)).toBe(5_529_600);
  });

  it("stops growing above 60 Frames a second", () => {
    expect(videoBitrate(1280, 720, 240)).toBe(11_059_200);
  });

  it("is a whole number of bits", () => {
    expect(videoBitrate(854, 480, 29.97)).toBe(2_457_060);
  });

  it("never falls below one megabit a second", () => {
    expect(videoBitrate(160, 90, 24)).toBe(1_000_000);
  });

  it("never exceeds 80 megabits a second", () => {
    expect(videoBitrate(7680, 4320, 60)).toBe(80_000_000);
  });
});

describe("evenSize", () => {
  it("rounds each side to the nearest even number", () => {
    expect(evenSize({ width: 1279, height: 719 })).toEqual({ width: 1280, height: 720 });
  });

  it("keeps an even size", () => {
    expect(evenSize({ width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
  });

  it("never goes below two pixels a side", () => {
    expect(evenSize({ width: 1, height: 0.4 })).toEqual({ width: 2, height: 2 });
  });
});

describe("timeRemaining", () => {
  const first = { at: 1000, frames: 1 };

  it("spreads the time each Frame has taken over the Frames still to do", () => {
    expect(timeRemaining(first, { at: 9000, frames: 21, progress: 0.25 })).toBe(25.2);
  });

  it("makes no estimate until twenty Frames have been timed", () => {
    expect(timeRemaining(first, { at: 8600, frames: 20, progress: 0.25 })).toBeNull();
  });

  it("makes no estimate while no progress is known", () => {
    expect(timeRemaining(first, { at: 9000, frames: 21, progress: 0 })).toBeNull();
  });

  it("has nothing left once the Export is complete", () => {
    expect(timeRemaining(first, { at: 9000, frames: 21, progress: 1 })).toBe(0);
  });
});
