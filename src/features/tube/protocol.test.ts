import { isTubeReply, replyKind } from "@features/tube/protocol";
import { describe, expect, it } from "vite-plus/test";

const blob = new Blob(["png"], { type: "image/png" });

describe("isTubeReply", () => {
  it("accepts the worker's replies", () => {
    expect(isTubeReply({ type: "loaded", job: 1, kind: "still", width: 2, height: 3 })).toBe(true);
    expect(isTubeReply({ type: "rendered", job: 1 })).toBe(true);
    expect(isTubeReply({ type: "exported", job: 1, of: "still", blob })).toBe(true);
    expect(
      isTubeReply({ type: "probed", job: 1, size: { width: 2, height: 2 }, answer: "accepted" }),
    ).toBe(true);
    expect(isTubeReply({ type: "failed", job: 1, kind: "screen", message: "no" })).toBe(true);
    expect(isTubeReply({ type: "progress", job: 1, progress: 0.5, frames: 12 })).toBe(true);
  });

  it("rejects anything else", () => {
    expect(isTubeReply(null)).toBe(false);
    expect(isTubeReply("rendered")).toBe(false);
    expect(isTubeReply({ type: "render", job: 1 })).toBe(false);
    expect(isTubeReply({ type: "rendered" })).toBe(false);
  });
});

describe("replyKind", () => {
  it("files exports and export failures under export", () => {
    expect(replyKind({ type: "exported", job: 1, of: "still", blob })).toBe("export");
    expect(replyKind({ type: "failed", job: 1, kind: "export", message: "no" })).toBe("export");
    expect(replyKind({ type: "progress", job: 1, progress: 0.5, frames: 12 })).toBe("export");
  });

  it("files everything else under screen", () => {
    expect(replyKind({ type: "loaded", job: 1, kind: "still", width: 1, height: 1 })).toBe(
      "screen",
    );
    expect(replyKind({ type: "rendered", job: 1 })).toBe("screen");
    expect(replyKind({ type: "failed", job: 1, kind: "screen", message: "no" })).toBe("screen");
  });
});
