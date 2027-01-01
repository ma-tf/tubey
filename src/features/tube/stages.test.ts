// @vitest-environment happy-dom
import {
  ALL_STAGES,
  parseStages,
  readStages,
  stagesKey,
  triadPaintKey,
  writeStages,
} from "@features/tube/stages";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

describe("parseStages", () => {
  it("switches every Stage on when nothing is stored", () => {
    expect(parseStages(null)).toEqual(ALL_STAGES);
  });

  it("keeps the Stages that were switched off", () => {
    expect(parseStages('{"grain":false,"glass":false}')).toEqual({
      ...ALL_STAGES,
      grain: false,
      glass: false,
    });
  });

  it("switches every Stage on when the stored value is not a set of Stages", () => {
    expect(parseStages("not json")).toEqual(ALL_STAGES);
    expect(parseStages("null")).toEqual(ALL_STAGES);
    expect(parseStages('"off"')).toEqual(ALL_STAGES);
  });

  it("ignores Triads and anything else that is not a switchable Stage", () => {
    expect(parseStages('{"triads":false,"tone":0}')).toEqual(ALL_STAGES);
  });
});

describe("readStages", () => {
  beforeEach(() => localStorage.clear());

  it("returns the Stages last written", () => {
    const stages = { ...ALL_STAGES, tilt: false };

    writeStages(stages);

    expect(readStages()).toEqual(stages);
  });

  it("switches every Stage on where storage cannot be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });

    expect(readStages()).toEqual(ALL_STAGES);

    vi.restoreAllMocks();
  });
});

describe("stagesKey", () => {
  it("differs for every change of one Stage", () => {
    const keys = [
      ALL_STAGES,
      { ...ALL_STAGES, grain: false },
      { ...ALL_STAGES, tone: false },
      { ...ALL_STAGES, tilt: false },
      { ...ALL_STAGES, glow: false },
      { ...ALL_STAGES, glass: false },
    ].map(stagesKey);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("triadPaintKey", () => {
  it("differs for every change of Tone, Tilt or Glow", () => {
    const keys = [
      ALL_STAGES,
      { ...ALL_STAGES, tone: false },
      { ...ALL_STAGES, tilt: false },
      { ...ALL_STAGES, glow: false },
    ].map(triadPaintKey);

    expect(new Set(keys).size).toBe(keys.length);
  });

  it("stays the same when Grain or Glass is switched", () => {
    expect(triadPaintKey({ ...ALL_STAGES, grain: false, glass: false })).toBe(
      triadPaintKey(ALL_STAGES),
    );
  });
});
