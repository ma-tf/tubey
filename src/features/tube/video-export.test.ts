import {
  VIDEO_FORMATS,
  chooseVideoFormat,
  conversionTiming,
  evenSize,
  exportSound,
  maxVideoExport,
  rememberFormats,
  timeRemaining,
  treatedTrackOptions,
  videoBitrate,
  videoChoices,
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

describe("videoChoices", () => {
  const canvas = { width: 5760, height: 3240 };
  const upTo = (side: number) => (size: { width: number }) =>
    size.width <= side ? "accepted" : "rejected";

  it("offers every resolution the encoder accepts", () => {
    expect(videoChoices(1920, 1080, canvas, () => "accepted")).toEqual([
      { id: "original", size: { width: 5760, height: 3240 }, encoder: "accepted" },
      { id: "downsampled", size: { width: 1920, height: 1080 }, encoder: "accepted" },
      { id: "compact", size: { width: 960, height: 540 }, encoder: "accepted" },
    ]);
  });

  it("withholds the sizes the encoder rejects", () => {
    const choices = videoChoices(1920, 1080, canvas, upTo(4096));

    expect(choices.map((choice) => choice.encoder)).toEqual(["rejected", "accepted", "accepted"]);
  });

  it("withholds a size the canvas cannot hold whatever the encoder says", () => {
    const choices = videoChoices(1920, 1080, { width: 1920, height: 1080 }, () => "accepted");

    expect(choices.map((choice) => choice.encoder)).toEqual(["rejected", "accepted", "accepted"]);
  });

  it("does not withhold a size for the pixel that makes an odd side even", () => {
    const choices = videoChoices(427, 240, { width: 1281, height: 720 }, () => "accepted");

    expect(choices[0]).toEqual({
      id: "original",
      size: { width: 1282, height: 720 },
      encoder: "accepted",
    });
  });

  it("leaves a size undecided until the encoder has answered", () => {
    const choices = videoChoices(1920, 1080, canvas, (size) =>
      size.width === 1920 ? "accepted" : undefined,
    );

    expect(choices.map((choice) => choice.encoder)).toEqual(["pending", "accepted", "pending"]);
  });
});

describe("maxVideoExport", () => {
  it("is the largest size a Video Export can be", () => {
    const choices = videoChoices(1920, 1080, { width: 5760, height: 3240 }, (size) =>
      size.width > 4096 ? "rejected" : size.width === 960 ? undefined : "accepted",
    );

    expect(maxVideoExport(choices)).toEqual({ width: 1920, height: 1080 });
  });

  it("is nothing while no size is known to work", () => {
    expect(
      maxVideoExport(videoChoices(1920, 1080, { width: 9999, height: 9999 }, () => undefined)),
    ).toBeNull();
  });
});

describe("rememberFormats", () => {
  it("asks the encoder about a size once", async () => {
    const canEncode = vi.fn(async () => true);
    const formatAt = rememberFormats(canEncode);

    const first = await formatAt({ width: 1920, height: 1080 }, 5_000_000);
    const second = await formatAt({ width: 1920, height: 1080 }, 5_000_000);

    expect(first).toBe(VIDEO_FORMATS[0]);
    expect(second).toBe(first);
    expect(canEncode.mock.calls).toEqual([["avc", { width: 1920, height: 1080 }, 5_000_000]]);
  });

  it("asks again for another size", async () => {
    const canEncode = vi.fn(async (_codec: string, size: { width: number }) => size.width < 4000);
    const formatAt = rememberFormats(canEncode);

    expect(await formatAt({ width: 1920, height: 1080 }, 5_000_000)).toBe(VIDEO_FORMATS[0]);
    expect(await formatAt({ width: 5760, height: 3240 }, 5_000_000)).toBeNull();
  });

  it("falls back to WebM for a size only VP9 accepts", async () => {
    const formatAt = rememberFormats(async (codec, size) => codec === "vp9" || size.width <= 4096);

    expect((await formatAt({ width: 5760, height: 3240 }, 1))?.extension).toBe("webm");
    expect((await formatAt({ width: 1920, height: 1080 }, 1))?.extension).toBe("mp4");
  });

  it("asks again after the encoder fails to answer", async () => {
    const canEncode = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValue(true);
    const formatAt = rememberFormats(canEncode);

    await expect(formatAt({ width: 2, height: 2 }, 1)).rejects.toThrow("busy");
    expect(await formatAt({ width: 2, height: 2 }, 1)).toBe(VIDEO_FORMATS[0]);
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

describe("exportSound", () => {
  it("says nothing of sound for a Video that has none", () => {
    expect(exportSound(null)).toBeUndefined();
  });

  it("is copied when the Export keeps the Video's own audio packets", () => {
    expect(exportSound({ kept: true, copied: true })).toBe("copied");
  });

  it("is re-encoded when the Export keeps the sound but not its packets", () => {
    expect(exportSound({ kept: true, copied: false })).toBe("re-encoded");
  });

  it("is dropped when the Export has no audio track", () => {
    expect(exportSound({ kept: false, copied: false })).toBe("dropped");
    expect(exportSound({ kept: false, copied: true })).toBe("dropped");
  });
});

describe("conversionTiming", () => {
  it("trims from zero, so no Frame's timestamp is shifted", () => {
    expect(conversionTiming()).toEqual({ trim: { start: 0 } });
  });
});

describe("treatedTrackOptions", () => {
  it("re-encodes every Frame at the Export size in the chosen codec", () => {
    expect(treatedTrackOptions("vp9", { width: 428, height: 240 })).toEqual({
      codec: "vp9",
      forceTranscode: true,
      processedWidth: 428,
      processedHeight: 240,
    });
  });

  it("fixes no frame rate, so a variable frame rate keeps its timestamps", () => {
    expect(treatedTrackOptions("avc", { width: 2, height: 2 })).not.toHaveProperty("frameRate");
  });
});
