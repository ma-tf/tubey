// @vitest-environment happy-dom
import type { VideoChoice } from "@features/tube/video-export";
import type { ComponentProps, ReactNode } from "react";

import { EXAMPLE_GROUPS } from "@features/tube/examples";
import { TubeGallery } from "@features/tube/gallery";
import { RESOLUTIONS, type Resolution } from "@features/tube/render";
import { ALL_STAGES } from "@features/tube/stages";
import { TubeScreen, TubeUpload, TubeWorkbench } from "@features/tube/tube";
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const sent = vi.hoisted(() => [] as { type: string; job?: number; time?: number }[]);
const wire = vi.hoisted(() => ({ reply: (_reply: unknown) => {} }));
const attached = vi.hoisted(() => [] as unknown[][]);

vi.mock("@features/tube/transport", () => ({
  createTransport: (onReply: (reply: unknown) => void) => ({
    send: (request: { type: string; job?: number; time?: number }) => {
      wire.reply = onReply;
      sent.push(request);
    },
    attach: (...canvases: unknown[]) => {
      attached.push(canvases);
    },
    dispose: () => {},
  }),
}));

let container: HTMLDivElement;
let root: Root;

function setFiles(target: object, key: "files" | "dataTransfer", files: File[]) {
  Object.defineProperty(target, key, {
    configurable: true,
    value: key === "files" ? files : { files },
  });
}

function render(node: ReactNode) {
  act(() => {
    root.render(node);
  });
}

function mount(onFile: (file: File) => void) {
  render(<TubeUpload onFile={onFile} />);
}

function screen(props: Partial<ComponentProps<typeof TubeScreen>> = {}) {
  render(
    <TubeScreen
      canvasRef={createRef()}
      untreatedRef={createRef()}
      originalUrl="blob:original"
      rendering={false}
      large={false}
      source={null}
      position={null}
      onSeek={() => {}}
      maxExport={null}
      saving={false}
      formats={["image/png", "image/webp"]}
      resolution={RESOLUTIONS[0]}
      onResolutionChange={() => {}}
      onSave={() => {}}
      onClear={() => {}}
      {...props}
    />,
  );
  return Array.from(container.querySelectorAll("button"), (button) => button.textContent);
}

function choose(file: File) {
  const input = container.querySelector("input[type=file]");
  if (!input) throw new Error("expected a file input");
  setFiles(input, "files", [file]);
  act(() => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function drop(file: File) {
  const zone = container.querySelector("[data-slot=empty]");
  if (!zone) throw new Error("expected the drop zone");
  const event = new Event("drop", { bubbles: true, cancelable: true });
  setFiles(event, "dataTransfer", [file]);
  act(() => {
    zone.dispatchEvent(event);
  });
}

function scrubber() {
  return container.querySelector<HTMLInputElement>("input[type=range]");
}

function scrubTo(time: number) {
  const input = scrubber();
  if (!input) throw new Error("expected a scrubber");
  act(() => {
    Reflect.set(HTMLInputElement.prototype, "value", String(time), input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const image = new File(["png"], "photo.png", { type: "image/png" });
const videoFile = new File(["mp4"], "holiday.mp4", { type: "video/mp4" });
const text = new File(["text"], "notes.txt", { type: "text/plain" });

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("TubeUpload", () => {
  it("shows the upload prompt", () => {
    mount(() => {});

    expect(container.textContent).toContain("Upload an image or video");
    expect(container.textContent).toContain("Drop an image or video, or choose one");
    expect(container.querySelector("button")?.textContent).toBe("Choose file");
    expect(container.querySelector("input")?.getAttribute("accept")).toBe("image/*,video/*");
  });

  it("opens the file picker once for a click anywhere in the drop zone", () => {
    mount(() => {});
    const input = container.querySelector("input");
    if (!input) throw new Error("expected a file input");
    const open = vi.spyOn(input, "click");

    for (const selector of ["[data-slot=empty]", "[data-slot=empty-title]", "button"]) {
      open.mockClear();
      act(() => {
        container.querySelector<HTMLElement>(selector)?.click();
      });
      expect(open).toHaveBeenCalledTimes(1);
    }
  });

  it("accepts a chosen image and ignores other files", () => {
    const onFile = vi.fn();
    mount(onFile);

    choose(text);
    choose(image);

    expect(onFile).toHaveBeenCalledTimes(1);
    expect(onFile).toHaveBeenCalledWith(image);
  });

  it("accepts a dropped image and ignores other files", () => {
    const onFile = vi.fn();
    mount(onFile);

    drop(text);
    drop(image);

    expect(onFile).toHaveBeenCalledTimes(1);
    expect(onFile).toHaveBeenCalledWith(image);
  });
});

describe("TubeUpload with a Video", () => {
  it("accepts a chosen Video", () => {
    const onFile = vi.fn();
    mount(onFile);

    choose(videoFile);

    expect(onFile).toHaveBeenCalledWith(videoFile);
  });

  it("accepts a dropped Video", () => {
    const onFile = vi.fn();
    mount(onFile);

    drop(videoFile);

    expect(onFile).toHaveBeenCalledWith(videoFile);
  });
});

describe("TubeWorkbench", () => {
  const fire = (selector: string, event: Event) =>
    act(() => {
      container.querySelector(selector)?.dispatchEvent(event);
    });
  const dragEnter = (types: string[]) => {
    const event = new Event("dragenter");
    Object.defineProperty(event, "dataTransfer", { value: { types } });
    act(() => {
      window.dispatchEvent(event);
    });
  };
  const workbench = () => {
    sent.length = 0;
    attached.length = 0;
    render(<TubeWorkbench />);
  };

  const loadJob = () => sent.find((request) => request.type === "load")?.job;
  const reply = (message: object) => act(() => wire.reply(message));
  const alert = () => container.querySelector("[role=alert]")?.textContent;

  it("loads a chosen Video and hands its Screen and untreated Frame to the renderer", () => {
    workbench();

    choose(videoFile);
    reply({
      type: "loaded",
      job: loadJob(),
      kind: "video",
      width: 40,
      height: 30,
      duration: 20,
      time: 2,
    });

    expect(sent.at(0)).toEqual({ type: "load", job: 1, file: videoFile });
    const [treated, untreated] = container.querySelectorAll("canvas");
    expect(untreated?.getAttribute("aria-label")).toBe("Untreated frame");
    expect(attached).toEqual([[treated, untreated]]);
    expect(container.querySelector("img")).toBeNull();
    expect(alert()).toBeUndefined();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("hands only the Screen of a Still to the renderer and compares it with its file", () => {
    workbench();
    choose(image);
    reply({ type: "loaded", job: loadJob(), kind: "still", width: 40, height: 30 });

    expect(attached).toEqual([[container.querySelector("canvas"), undefined]]);
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    expect(container.querySelector("img")?.getAttribute("alt")).toBe("Original image");
  });

  const probes = () =>
    sent.filter((request) => request.type === "probe-video") as unknown as {
      job: number;
      size: { width: number; height: number };
    }[];
  const answer = (accepts: (size: { width: number; height: number }) => boolean) => {
    for (const { job, size } of probes())
      reply({ type: "probed", job, size, answer: accepts(size) ? "accepted" : "rejected" });
  };
  const loadVideo = (width = 40, height = 30) => {
    workbench();
    choose(videoFile);
    reply({ type: "loaded", job: loadJob(), kind: "video", width, height, duration: 20, time: 2 });
  };
  const loadAcceptedVideo = () => {
    loadVideo();
    answer(() => true);
  };
  const saveVideo = () => {
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]"));
    act(() => items.find((item) => item.textContent === "Save video")?.click());
    return sent.find((request) => request.type === "export-video");
  };
  const buttons = () => Array.from(container.querySelectorAll("button"), (b) => b.textContent);

  it("asks for the whole Video at the size of the Source and shows a saving state", () => {
    loadAcceptedVideo();

    const request = saveVideo();

    expect(request).toMatchObject({ size: { width: 40, height: 30 } });
    expect(buttons()).toContain("Saving…");
  });

  it("saves the exported Video under the name of the Source", () => {
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    loadAcceptedVideo();
    const request = saveVideo();

    reply({
      type: "exported",
      job: request?.job,
      of: "video",
      blob: new Blob(["v"], { type: "video/webm" }),
      file: "export-1",
    });

    expect(downloads).toEqual(["holiday-tube.webm"]);
    expect(buttons()).toContain("Save as");
  });

  const exportedAddress = () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const create = vi.spyOn(URL, "createObjectURL");
    loadAcceptedVideo();
    const request = saveVideo();
    sent.length = 0;
    const blob = new Blob(["v"], { type: "video/mp4" });
    reply({ type: "exported", job: request?.job, of: "video", blob, file: "export-1" });
    vi.advanceTimersByTime(60_000);
    return { revoke, address: create.mock.results.at(-1)?.value };
  };

  it("keeps the exported Video's address alive while nothing else happens", () => {
    const { revoke, address } = exportedAddress();

    expect(revoke).not.toHaveBeenCalledWith(address);
  });

  it("releases the exported Video's address when another Export starts", () => {
    const { revoke, address } = exportedAddress();

    saveVideo();

    expect(revoke).toHaveBeenCalledWith(address);
  });

  it("releases the exported Video's address when the Source is cleared", () => {
    const { revoke, address } = exportedAddress();

    const clear = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Clear",
    );
    act(() => clear?.click());

    expect(revoke).toHaveBeenCalledWith(address);
  });

  it("releases the exported Video's address on leaving the page", () => {
    const { revoke, address } = exportedAddress();

    window.dispatchEvent(new Event("pagehide"));

    expect(revoke).toHaveBeenCalledWith(address);
  });

  const temporaryFiles = () => {
    const removed: string[] = [];
    const folders: string[] = [];
    const folder = { removeEntry: async (name: string) => void removed.push(name) };
    vi.stubGlobal("navigator", {
      storage: {
        getDirectory: async () => ({
          getDirectoryHandle: async (name: string) => {
            folders.push(name);
            return folder;
          },
        }),
      },
    });
    return { removed, folders };
  };

  it("removes the exported Video's temporary file on leaving the page", async () => {
    const { removed, folders } = temporaryFiles();
    exportedAddress();
    await act(async () => {});
    expect(removed).toEqual([]);

    window.dispatchEvent(new Event("pagehide"));

    expect(folders).toEqual(["tubey-exports"]);
    expect(removed).toEqual(["export-1"]);
  });

  it("leaves the temporary file to the renderer once another Export has started", async () => {
    const { removed } = temporaryFiles();
    exportedAddress();
    await act(async () => {});
    saveVideo();

    window.dispatchEvent(new Event("pagehide"));

    expect(removed).toEqual([]);
  });

  const notice = () => container.querySelector("[data-slot=tube-notice]")?.textContent;
  const finishVideo = (extra: object = {}) => {
    const request = saveVideo();
    sent.length = 0;
    reply({
      type: "exported",
      job: request?.job,
      of: "video",
      blob: new Blob(["v"], { type: "video/mp4" }),
      file: "export-1",
      ...extra,
    });
  };

  it("says when a Video was saved without its sound, until the next Export starts", () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadAcceptedVideo();

    finishVideo({ silent: true });

    expect(notice()).toBe(
      "The video was saved without sound. This browser can’t copy or encode its audio.",
    );
    expect(container.querySelector("[data-slot=tube-notice]")?.getAttribute("role")).toBe("status");
    saveVideo();
    expect(notice()).toBeUndefined();
  });

  it("shows no notice when the Video kept its sound", () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadAcceptedVideo();

    finishVideo();

    expect(notice()).toBeUndefined();
  });

  it("drops the notice when the Source is cleared", () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadAcceptedVideo();
    finishVideo({ silent: true });

    act(() => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Clear")
        ?.click();
    });

    expect(notice()).toBeUndefined();
  });

  it("shows an error when the Video Export fails", () => {
    loadAcceptedVideo();
    const request = saveVideo();

    reply({ type: "failed", job: request?.job, kind: "export", message: "no" });

    expect(alert()).toBe("The video couldn’t be exported. Try again.");
    expect(buttons()).toContain("Save as");
  });

  const trigger = () => container.querySelectorAll("button")[1];
  const clear = () => act(() => container.querySelectorAll("button")[3]?.click());
  const pick = (label: string) => {
    act(() => trigger()?.click());
    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitemradio]"));
    act(() => items.find((item) => item.textContent?.startsWith(label))?.click());
  };
  const videoItem = () => {
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]"));
    return items.find((item) => item.textContent?.startsWith("Save video"));
  };

  it("starts a Video at 1× and a Still at 3×", () => {
    loadAcceptedVideo();
    expect(trigger()?.textContent).toBe("Downsampled (1×)");

    clear();
    choose(image);
    reply({ type: "loaded", job: sent.at(-1)?.job, kind: "still", width: 40, height: 30 });
    expect(trigger()?.textContent).toBe("Original (3×)");
  });

  it("starts each Video at 1× whatever was chosen for the last one", () => {
    loadAcceptedVideo();
    pick("Original");
    expect(trigger()?.textContent).toBe("Original (3×)");

    clear();
    sent.length = 0;
    choose(videoFile);
    reply({
      type: "loaded",
      job: loadJob(),
      kind: "video",
      width: 40,
      height: 30,
      duration: 20,
      time: 2,
    });

    expect(trigger()?.textContent).toBe("Downsampled (1×)");
  });

  it("asks the encoder about each size a Video Export could have, smallest first", () => {
    loadVideo(854, 480);

    expect(probes()).toEqual([
      { type: "probe-video", job: loadJob(), size: { width: 428, height: 240 } },
      { type: "probe-video", job: loadJob(), size: { width: 854, height: 480 } },
      { type: "probe-video", job: loadJob(), size: { width: 2562, height: 1440 } },
    ]);
  });

  it("asks about each size once however far the Video is scrubbed", () => {
    loadAcceptedVideo();

    scrubTo(5);

    expect(probes()).toHaveLength(3);
  });

  it("exports a Video at half size with even sides when 0.5× is chosen", () => {
    loadAcceptedVideo();
    pick("Compact");

    expect(saveVideo()).toMatchObject({ size: { width: 20, height: 16 } });
  });

  it("exports a Video at 3× when the encoder accepts that size", () => {
    loadAcceptedVideo();
    pick("Original");

    expect(saveVideo()).toMatchObject({ size: { width: 120, height: 90 } });
  });

  it("withholds Save video at a size the encoder rejects and shows the largest it accepts", () => {
    loadVideo();
    answer((size) => size.width <= 40);
    expect(container.textContent).toContain("Maximum video output: 40 × 30 px");

    pick("Original");

    expect(videoItem()?.textContent).toBe("Save video (too large)");
    expect(saveVideo()).toBeUndefined();
  });

  it("says Video cannot be saved in this browser when nothing here can encode it", () => {
    loadVideo();
    for (const { job, size } of probes())
      reply({ type: "probed", job, size, answer: "no-encoder" });

    expect(container.textContent).toContain("This browser can’t save videos.");
    expect(container.textContent).not.toContain("Maximum");
    expect(videoItem()?.textContent).toBe("Save video (not supported)");
    expect(saveVideo()).toBeUndefined();
  });

  it("forgets that Video could not be saved once another Source is loaded", () => {
    loadVideo();
    for (const { job, size } of probes())
      reply({ type: "probed", job, size, answer: "no-encoder" });
    clear();
    sent.length = 0;
    choose(videoFile);
    reply({
      type: "loaded",
      job: loadJob(),
      kind: "video",
      width: 40,
      height: 30,
      duration: 20,
      time: 2,
    });

    expect(container.textContent).not.toContain("This browser can’t save videos.");
  });

  it("exports a Video at the largest size the encoder accepts when it rejects 1×", () => {
    loadVideo();
    answer((size) => size.width <= 20);

    const item = videoItem();
    act(() => item?.click());

    expect(item?.textContent).toBe("Save video (20 × 16)");
    expect(sent.find((request) => request.type === "export-video")).toMatchObject({
      size: { width: 20, height: 16 },
    });
  });

  it("still saves a Frame at 1× when the encoder rejects that size for a Video", () => {
    loadVideo();
    answer((size) => size.width <= 20);
    settle();
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]"));
    act(() => items.find((item) => item.textContent === "PNG")?.click());

    expect(trigger()?.textContent).toBe("Downsampled (1×)");
    expect(sent.find((request) => request.type === "export")).toMatchObject({
      size: { width: 40, height: 30 },
    });
  });

  it("stays at 1× when the encoder rejects every size", () => {
    loadVideo();

    answer(() => false);

    expect(trigger()?.textContent).toBe("Downsampled (1×)");
    expect(videoItem()?.textContent).toBe("Save video (too large)");
  });

  it("withholds Save video until the encoder has answered", () => {
    loadVideo();

    expect(videoItem()?.hasAttribute("data-disabled")).toBe(true);
    expect(saveVideo()).toBeUndefined();
  });

  it("ignores an answer about an earlier Video", () => {
    loadVideo();
    const earlier = probes();
    clear();
    sent.length = 0;
    choose(videoFile);
    reply({
      type: "loaded",
      job: loadJob(),
      kind: "video",
      width: 40,
      height: 30,
      duration: 20,
      time: 2,
    });

    for (const { job, size } of earlier) reply({ type: "probed", job, size, answer: "accepted" });

    expect(saveVideo()).toBeUndefined();
  });

  it("saves a Frame at 3× even when the encoder rejects that size for a Video", () => {
    loadVideo();
    answer((size) => size.width <= 40);
    pick("Original");
    settle();
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]"));
    act(() => items.find((item) => item.textContent === "PNG")?.click());

    expect(sent.find((request) => request.type === "export")).toMatchObject({
      size: { width: 120, height: 90 },
    });
  });

  const bar = () => container.querySelector("progress");
  const exportRow = () => container.querySelector("[data-slot=tube-export]");
  const progress = (job: number | undefined, value: number, frames: number) =>
    reply({ type: "progress", job, progress: value, frames });
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("shows a bar and a percentage as a Video Export progresses", () => {
    loadAcceptedVideo();
    expect(bar()).toBeNull();

    const request = saveVideo();
    expect(bar()?.value).toBe(0);
    expect(exportRow()?.textContent).toContain("0%");

    progress(request?.job, 0.42, 5);
    expect(bar()?.value).toBe(0.42);
    expect(exportRow()?.textContent).toContain("42%");
    expect(exportRow()?.textContent).not.toContain("left");
  });

  it("estimates the time remaining once enough Frames have been timed", () => {
    vi.useFakeTimers({ now: 0 });
    loadAcceptedVideo();
    const request = saveVideo();

    progress(request?.job, 0, 0);
    vi.setSystemTime(5000);
    progress(request?.job, 0.01, 1);
    vi.setSystemTime(13_000);
    progress(request?.job, 0.1, 21);

    expect(exportRow()?.textContent).toContain("10% · about 1 min left");
  });

  it("removes the bar and unlocks the controls when the Export finishes", () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadAcceptedVideo();
    const request = saveVideo();
    progress(request?.job, 0.5, 5);
    expect(scrubber()?.disabled).toBe(true);

    reply({
      type: "exported",
      job: request?.job,
      of: "video",
      blob: new Blob(["v"], { type: "video/mp4" }),
      file: "export-1",
    });

    expect(bar()).toBeNull();
    expect(scrubber()?.disabled).toBe(false);
  });

  it("cancels the Export, returns the controls and saves nothing", () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadAcceptedVideo();
    const request = saveVideo();

    const cancel = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Cancel",
    );
    act(() => cancel?.click());

    const sentCancel = sent.at(-1);
    expect(sentCancel?.type).toBe("cancel");
    expect(sentCancel?.job).toBeGreaterThan(request?.job ?? 0);
    expect(buttons()).toEqual(["Effect", "Downsampled (1×)", "Save as", "Clear"]);
    expect(bar()).toBeNull();
    expect(scrubber()?.disabled).toBe(false);

    progress(request?.job, 0.9, 9);
    reply({
      type: "exported",
      job: request?.job,
      of: "video",
      blob: new Blob(["v"], { type: "video/mp4" }),
      file: "export-1",
    });
    reply({ type: "failed", job: request?.job, kind: "export", message: "cancelled" });

    expect(bar()).toBeNull();
    expect(click).not.toHaveBeenCalled();
    expect(alert()).toBeUndefined();
  });

  it("asks before the page is left during a Video Export, and not otherwise", () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadAcceptedVideo();
    expect(leave()).toBe(false);

    const request = saveVideo();
    expect(leave()).toBe(true);

    reply({
      type: "exported",
      job: request?.job,
      of: "video",
      blob: new Blob(["v"], { type: "video/mp4" }),
      file: "export-1",
    });
    expect(leave()).toBe(false);
  });

  it("does not ask before the page is left while a Frame is saved", () => {
    loadAcceptedVideo();
    settle();
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());

    expect(sent.at(-1)?.type).toBe("export");
    expect(scrubber()?.disabled).toBe(true);
    expect(bar()).toBeNull();
    expect(leave()).toBe(false);
  });

  it("uses the picture wording when a Frame cannot be saved", () => {
    loadAcceptedVideo();
    settle();
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());

    reply({ type: "failed", job: sent.at(-1)?.job, kind: "export", message: "no" });

    expect(alert()).toBe("The image couldn’t be saved. Try again or choose another format.");
  });

  it("stops asking before the page is left once the Source is cleared mid-Export", () => {
    loadAcceptedVideo();
    saveVideo();

    const clear = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Clear",
    );
    act(() => clear?.click());

    expect(sent.at(-1)?.type).toBe("clear");
    expect(leave()).toBe(false);
  });

  it("does not offer Save video for a Still", () => {
    workbench();
    choose(new File(["p"], "cat.png", { type: "image/png" }));
    reply({ type: "loaded", job: loadJob(), kind: "still", width: 40, height: 30 });

    expect(saveVideo()).toBeUndefined();
  });

  const renders = () => sent.filter((request) => request.type === "render");
  const settle = () => reply({ type: "rendered", job: renders().at(-1)?.job });

  it("starts the scrubber on the Frame already shown", () => {
    loadAcceptedVideo();

    expect(scrubber()?.value).toBe("2");
    expect(scrubber()?.max).toBe("20");
    expect(renders()).toMatchObject([{ time: 2 }]);
  });

  it("shows no scrubber for a Still", () => {
    workbench();
    choose(image);
    reply({ type: "loaded", job: loadJob(), kind: "still", width: 40, height: 30 });

    expect(scrubber()).toBeNull();
    expect(renders()).toHaveLength(1);
    expect(renders()[0]).not.toHaveProperty("time");
  });

  it("asks for the Frame at the time the scrubber moves to", () => {
    loadAcceptedVideo();
    settle();

    scrubTo(12.5);

    expect(scrubber()?.value).toBe("12.5");
    expect(renders()).toMatchObject([{ time: 2 }, { time: 12.5 }]);
    expect(container.querySelector("[data-slot=card]")?.getAttribute("aria-busy")).toBe("true");
    settle();
    expect(container.querySelector("[data-slot=card]")?.getAttribute("aria-busy")).toBe("false");
  });

  it("asks only for the latest position while a scrubbed Frame is on its way", () => {
    loadAcceptedVideo();
    settle();

    scrubTo(5);
    scrubTo(6);
    scrubTo(7);
    expect(renders()).toMatchObject([{ time: 2 }, { time: 5 }]);

    settle();
    expect(renders()).toMatchObject([{ time: 2 }, { time: 5 }, { time: 7 }]);

    settle();
    expect(renders()).toHaveLength(3);
    expect(scrubber()?.value).toBe("7");
  });

  it("saves the Frame the scrubber shows, not the one it has just left", () => {
    loadAcceptedVideo();
    settle();
    const saveFrame = () => {
      act(() => {
        container.querySelectorAll("button")[2]?.click();
      });
      act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      });
      return sent.filter((request) => request.type === "export");
    };

    scrubTo(12.5);
    expect(saveFrame()).toHaveLength(0);

    settle();
    expect(saveFrame()).toHaveLength(1);
  });

  it("puts the scrubber back on the Frame on the Screen when a scrubbed Frame cannot be shown", () => {
    loadAcceptedVideo();
    settle();

    scrubTo(12.5);
    reply({ type: "failed", job: renders().at(-1)?.job, kind: "screen", message: "no" });

    expect(scrubber()?.value).toBe("2");
    expect(alert()).toBe("That file couldn’t be shown. Try another image or video.");
  });

  it("keeps a newer scrubber position when an older scrubbed Frame cannot be shown", () => {
    loadAcceptedVideo();
    settle();

    scrubTo(5);
    scrubTo(7);
    reply({ type: "failed", job: renders().at(-1)?.job, kind: "screen", message: "no" });

    expect(scrubber()?.value).toBe("7");
    expect(renders().at(-1)).toMatchObject({ time: 7 });
  });

  it.each([
    ["unsupported here", "unsupported", "This browser can’t open videos. Images still work."],
    [
      "undecodable",
      "undecodable",
      "This browser can’t decode that video’s codec. Try an MP4 with H.264 video.",
    ],
    ["unreadable", undefined, "That file couldn’t be shown. Try another image or video."],
  ])("explains a Video rejected as %s and keeps the file prompt", (_name, reason, message) => {
    workbench();

    choose(videoFile);
    reply({ type: "failed", job: loadJob(), kind: "screen", message: "no", reason });

    expect(alert()).toBe(message);
    expect(container.querySelector("input[type=file]")).not.toBeNull();
  });

  it("saves the Frame on the Screen as a picture named after the Video", () => {
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    workbench();
    choose(videoFile);
    reply({
      type: "loaded",
      job: loadJob(),
      kind: "video",
      width: 40,
      height: 30,
      duration: 20,
      time: 2,
    });

    settle();
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());
    const request = sent.at(-1);
    reply({
      type: "exported",
      job: request?.job,
      of: "frame",
      blob: new Blob(["png"], { type: "image/png" }),
    });
    click.mockRestore();

    expect(request).toMatchObject({
      type: "export",
      format: "image/png",
      size: { width: 40, height: 30 },
    });
    expect(names).toEqual(["holiday-frame-tube.png"]);
  });

  it("names the Export of a Still after its file alone", () => {
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    workbench();
    choose(image);
    reply({ type: "loaded", job: loadJob(), kind: "still", width: 40, height: 30 });

    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());
    reply({
      type: "exported",
      job: sent.at(-1)?.job,
      of: "still",
      blob: new Blob(["png"], { type: "image/png" }),
    });
    click.mockRestore();

    expect(names).toEqual(["photo-tube.png"]);
  });

  it("tells the user when a Frame is too large to save", () => {
    workbench();
    choose(videoFile);
    reply({
      type: "loaded",
      job: loadJob(),
      kind: "video",
      width: 40,
      height: 30,
      duration: 20,
      time: 2,
    });

    settle();
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());
    reply({ type: "failed", job: sent.at(-1)?.job, kind: "export", message: "no", reason: "size" });

    expect(alert()).toBe(
      "This frame is too large to save at this resolution. Choose a smaller resolution.",
    );
  });

  it("tells the user when a Still is too large to save", () => {
    workbench();
    choose(image);
    reply({ type: "loaded", job: loadJob(), kind: "still", width: 40, height: 30 });

    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());
    reply({ type: "failed", job: sent.at(-1)?.job, kind: "export", message: "no", reason: "size" });

    expect(alert()).toBe(
      "This image is too large to save at this resolution. Choose a smaller resolution.",
    );
  });

  it("tells the user when a Video is too large to save", () => {
    loadAcceptedVideo();
    const request = saveVideo();

    reply({ type: "failed", job: request?.job, kind: "export", message: "no", reason: "size" });

    expect(alert()).toBe(
      "This video is too large to save at this resolution. Choose a smaller resolution.",
    );
  });

  it("sends nothing when it mounts", () => {
    workbench();

    expect(sent).toEqual([]);
  });

  it.each(["pointerover", "focusin"])(
    "does not warm the renderer on %s over an example",
    (type) => {
      workbench();

      fire("[data-slot=dialog-trigger]", new Event(type, { bubbles: true }));

      expect(sent).toEqual([]);
    },
  );

  it.each([
    ["the pointer entering the drop zone", "[data-slot=empty]", "pointerover"],
    ["focus on the upload button", "[data-slot=empty] button", "focusin"],
    ["a click that opens the file picker", "[data-slot=empty]", "click"],
  ])("warms the renderer once on %s", (_name, selector, type) => {
    workbench();

    fire(selector, new Event(type, { bubbles: true }));
    fire(selector, new Event(type, { bubbles: true }));

    expect(sent).toEqual([{ type: "warm" }]);
  });

  it("warms the renderer once when files are dragged into the window", () => {
    workbench();

    dragEnter(["text/plain"]);
    expect(sent).toEqual([]);
    dragEnter(["Files"]);
    dragEnter(["Files"]);
    fire("[data-slot=empty]", new Event("pointerover", { bubbles: true }));

    expect(sent).toEqual([{ type: "warm" }]);
  });

  it("warms the renderer before the file picker opens", () => {
    workbench();
    const input = container.querySelector("input");
    if (!input) throw new Error("expected a file input");
    const seen: number[] = [];
    vi.spyOn(input, "click").mockImplementation(() => void seen.push(sent.length));

    fire("[data-slot=empty]", new Event("click", { bubbles: true }));

    expect(seen).toEqual([1]);
  });
});

describe("TubeGallery", () => {
  it("shows described example images", () => {
    render(<TubeGallery />);

    const images = Array.from(container.querySelectorAll("img"));
    expect(images).toHaveLength(9);
    expect(images.every((img) => img.alt.length > 0)).toBe(true);
    expect(images.map((img) => [img.loading, img.getAttribute("fetchpriority")])).toEqual([
      ["eager", "high"],
      ...Array.from({ length: 8 }, () => ["lazy", "auto"]),
    ]);
  });

  it("loads the full-size pair only once an example is opened", () => {
    render(<TubeGallery />);
    const sources = () =>
      Array.from(document.querySelectorAll("img"), (img) => img.getAttribute("src") ?? "");
    const full = EXAMPLE_GROUPS.flatMap((group) => group.examples).flatMap((example) => [
      example.result,
      example.original,
    ]);

    expect(sources().filter((src) => full.includes(src))).toEqual([]);
    act(() => {
      container.querySelector("button")?.click();
    });
    const first = EXAMPLE_GROUPS[0]?.examples[0];
    expect(sources().filter((src) => full.includes(src))).toEqual([first?.result, first?.original]);
  });

  it("groups three examples of each type", () => {
    render(<TubeGallery />);

    const groups = Array.from(container.querySelectorAll("h3"), (heading) => [
      heading.textContent,
      heading.parentElement?.querySelectorAll("li").length,
    ]);
    expect(groups).toEqual([
      ["Photos", 3],
      ["Drawings", 3],
      ["3D", 3],
    ]);
  });

  it("opens a comparison with the creator credited", () => {
    render(<TubeGallery />);
    act(() => {
      container.querySelector("button")?.click();
    });

    const dialog = document.querySelector("[role=dialog]");
    expect(dialog?.querySelectorAll("img")).toHaveLength(2);
    expect(dialog?.querySelector("[role=slider]")).not.toBeNull();
    expect(dialog?.textContent).toContain("Cat portrait by Anton Petrov, CC0");
  });
});

describe("TubeScreen", () => {
  it("draws into a single canvas", () => {
    screen();

    expect(container.querySelectorAll("canvas")).toHaveLength(1);
  });

  it("warns under the preview only for a large image", () => {
    screen();
    expect(container.querySelector("[role=status]")).toBeNull();

    screen({ large: true });
    const warning = container.querySelector("[role=status]");
    expect(warning?.textContent).toContain("large image");
    expect(warning?.previousElementSibling?.querySelector("canvas")).not.toBeNull();
  });

  it("words its warning for a large Video", () => {
    screen({ large: true, source: { kind: "video", width: 4000, height: 3000 } });

    expect(container.querySelector("[role=status]")?.textContent).toBe(
      "This is a large video, so it can take a while to process and save.",
    );
  });

  it("describes the Screen as an image for a Still and as a frame for a Video", () => {
    const label = () => container.querySelector("canvas")?.getAttribute("aria-label");

    screen({ source: { kind: "still", width: 40, height: 30 } });
    expect(label()).toBe("Post-processed version of the uploaded image");

    screen({ source: { kind: "video", width: 40, height: 30 } });
    expect(label()).toBe("Post-processed frame of the uploaded video");
  });

  it("offers three output resolutions and reports the chosen one", () => {
    const onResolutionChange = vi.fn();
    screen({ onResolutionChange });
    act(() => {
      container.querySelectorAll("button")[1]?.click();
    });

    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitemradio]"));
    expect(items.map((item) => [item.textContent, item.getAttribute("aria-checked")])).toEqual([
      ["Original (3×)", "true"],
      ["Downsampled (1×)", "false"],
      ["Compact (0.5×)", "false"],
    ]);

    act(() => items[2]?.click());
    expect(onResolutionChange).toHaveBeenCalledWith(RESOLUTIONS[2]);
  });

  it("lists the maximum output and each resolution size", () => {
    screen({ source: { width: 4096, height: 3026 }, maxExport: { width: 4096, height: 3026 } });

    expect(container.textContent).toContain("Maximum output: 4096 × 3026 px");

    act(() => {
      container.querySelectorAll("button")[1]?.click();
    });
    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitemradio]"));

    expect(items.map((item) => item.textContent)).toEqual([
      "Original (3×)12288 × 9078 · too large",
      "Downsampled (1×)4096 × 3026",
      "Compact (0.5×)2048 × 1513",
    ]);
    expect(items.map((item) => item.hasAttribute("data-disabled"))).toEqual([true, false, false]);
  });

  it("enables every resolution when the device allows them", () => {
    screen({ source: { width: 4096, height: 3026 }, maxExport: { width: 12288, height: 9078 } });

    expect(container.textContent).toContain("Maximum output: 12288 × 9078 px");
    act(() => {
      container.querySelectorAll("button")[1]?.click();
    });
    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitemradio]"));

    expect(items.map((item) => item.hasAttribute("data-disabled"))).toEqual([false, false, false]);
  });

  it("compares the original with the processed canvas", () => {
    screen();

    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:original");
    expect(
      container.querySelector("[role=slider] ~ canvas, canvas ~ [role=slider]"),
    ).not.toBeNull();
  });

  it("compares a Video's treated Frame with the untreated one under one slider", () => {
    screen({ originalUrl: null, source: { kind: "video", width: 40, height: 30 } });

    const [treated, untreated] = container.querySelectorAll("canvas");
    const slider = container.querySelector("[role=slider]");
    expect(container.querySelector("img")).toBeNull();
    expect(untreated?.getAttribute("aria-label")).toBe("Untreated frame");
    expect(untreated?.parentElement).toBe(treated?.parentElement);
    expect(slider?.parentElement).toBe(treated?.parentElement);
    expect(slider?.getAttribute("aria-label")).toBe("Share of the untreated frame shown");
  });

  it("keeps dragging the slider after the pointer leaves the image", () => {
    screen();
    const slider = container.querySelector("[role=slider]");
    const area = slider?.parentElement;
    if (!area) throw new Error("expected the comparison");
    const capture = vi.fn();
    area.setPointerCapture = capture;
    area.getBoundingClientRect = () => ({ left: 100, width: 200 }) as DOMRect;
    const pointer = (type: string, clientX: number) =>
      act(() => {
        area.dispatchEvent(
          new PointerEvent(type, { bubbles: true, button: 0, pointerId: 7, clientX }),
        );
      });
    const value = () => slider?.getAttribute("aria-valuenow");

    pointer("pointerdown", 200);
    expect(capture).toHaveBeenCalledWith(7);
    pointer("pointerout", 900);
    pointer("pointermove", 900);
    expect(value()).toBe("100");
    pointer("pointermove", 150);
    expect(value()).toBe("25");
    pointer("lostpointercapture", 150);
    pointer("pointermove", 250);
    expect(value()).toBe("25");
  });

  it("moves the comparison slider from the keyboard", () => {
    screen();
    const slider = container.querySelector("[role=slider]");
    const press = (key: string) =>
      act(() => {
        slider?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    const value = () => slider?.getAttribute("aria-valuenow");

    expect(value()).toBe("50");
    press("ArrowRight");
    expect(value()).toBe("55");
    press("End");
    expect(value()).toBe("100");
    press("ArrowRight");
    expect(value()).toBe("100");
    press("Home");
    expect(value()).toBe("0");
  });

  it("offers Save as and Clear", () => {
    expect(screen()).toEqual(["Effect", "Original (3×)", "Save as", "Clear"]);
  });

  it("lists every format, disables the unsupported ones and saves the chosen one", () => {
    const onSave = vi.fn();
    screen({ onSave });
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });

    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]"));
    expect(items.map((item) => [item.textContent, item.hasAttribute("data-disabled")])).toEqual([
      ["PNG", false],
      ["JPEG (not supported)", true],
      ["WebP", false],
      ["AVIF (not supported)", true],
      ["JXL (not supported)", true],
    ]);

    act(() => items[1]?.click());
    expect(onSave).not.toHaveBeenCalled();
    act(() => items[2]?.click());
    expect(onSave).toHaveBeenCalledWith("image/webp");
  });

  it("offers Save video after the Save frame formats when the Source is a Video", () => {
    const onSaveVideo = vi.fn();
    screen({ source: { kind: "video", width: 40, height: 30 }, onSaveVideo });
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });

    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]"));
    expect(items.map((item) => item.textContent).indexOf("Save video")).toBe(5);
    act(() => items[5]?.click());
    expect(onSaveVideo).toHaveBeenCalledOnce();
  });

  it("offers Save frame with every picture format for a Video", () => {
    const onSave = vi.fn();
    screen({ source: { kind: "video", width: 40, height: 30 }, onSave });
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });

    const group = document.querySelector("[role=group]");
    const label = document.getElementById(group?.getAttribute("aria-labelledby") ?? "");
    const items = Array.from(group?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
    expect(label?.textContent).toBe("Save frame");
    expect(items.map((item) => [item.textContent, item.hasAttribute("data-disabled")])).toEqual([
      ["PNG", false],
      ["JPEG (not supported)", true],
      ["WebP", false],
      ["AVIF (not supported)", true],
      ["JXL (not supported)", true],
    ]);

    act(() => items[2]?.click());
    expect(onSave).toHaveBeenCalledWith("image/webp");
  });

  it("withholds Save frame while the Frame for a newer position is on its way", () => {
    const onSave = vi.fn();
    screen({ source: { kind: "video", width: 40, height: 30 }, rendering: true, onSave });
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });

    const items = Array.from(
      document.querySelectorAll<HTMLElement>("[role=group] [role=menuitem]"),
    );
    act(() => items[0]?.click());

    expect(items.map((item) => item.hasAttribute("data-disabled"))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("still saves a Still while its Screen renders", () => {
    const onSave = vi.fn();
    screen({ source: { kind: "still", width: 40, height: 30 }, rendering: true, onSave });
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });

    act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());

    expect(onSave).toHaveBeenCalledWith("image/png");
  });

  it("does not offer Save frame for a Still", () => {
    screen({ source: { kind: "still", width: 40, height: 30 } });
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });

    expect(document.querySelectorAll("[role=menuitem]")).toHaveLength(5);
    expect(document.body.textContent).not.toContain("Save frame");
  });

  it("marks a resolution too large for a Video as it does for a Still", () => {
    screen({
      source: { kind: "video", width: 4096, height: 3026 },
      maxExport: { width: 4096, height: 3026 },
    });
    act(() => {
      container.querySelectorAll("button")[1]?.click();
    });
    const items = Array.from(document.querySelectorAll<HTMLElement>("[role=menuitemradio]"));

    expect(items.map((item) => item.textContent)).toEqual([
      "Original (3×)12288 × 9078 · too large",
      "Downsampled (1×)4096 × 3026",
      "Compact (0.5×)2048 × 1513",
    ]);
    expect(items.map((item) => item.hasAttribute("data-disabled"))).toEqual([true, false, false]);
  });

  const videoScreen = (
    answers: VideoChoice["encoder"][],
    resolution: Resolution = RESOLUTIONS[1],
    onSaveVideo = () => {},
  ) => {
    const sizes = [
      { width: 2562, height: 1440 },
      { width: 854, height: 480 },
      { width: 428, height: 240 },
    ];
    return screen({
      source: { kind: "video", width: 854, height: 480 },
      maxExport: { width: 2562, height: 1440 },
      resolution,
      onSaveVideo,
      videoChoices: RESOLUTIONS.map(({ id }, index) => ({
        id,
        size: sizes[index] ?? { width: 2, height: 2 },
        encoder: answers[index] ?? "pending",
      })),
    });
  };
  const radios = () => {
    act(() => {
      container.querySelectorAll("button")[1]?.click();
    });
    return Array.from(document.querySelectorAll<HTMLElement>("[role=menuitemradio]"));
  };
  const saveVideoItem = () => {
    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    return Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]")).at(-1);
  };

  it("notes each size a Video Export cannot have and any that differs from the Frame", () => {
    videoScreen(["rejected", "accepted", "accepted"]);

    const items = radios();

    expect(items.map((item) => item.textContent)).toEqual([
      "Original (3×)2562 × 1440 · too large for video",
      "Downsampled (1×)854 × 480",
      "Compact (0.5×)427 × 240 · video 428 × 240",
    ]);
    expect(items.map((item) => item.hasAttribute("data-disabled"))).toEqual([false, false, false]);
  });

  it("shows the largest size a Video Export can be as its maximum", () => {
    videoScreen(["rejected", "accepted", "accepted"]);
    expect(container.textContent).toContain("Maximum video output: 854 × 480 px");

    videoScreen(["accepted", "accepted", "accepted"]);
    expect(container.textContent).toContain("Maximum video output: 2562 × 1440 px");
  });

  it("shows no maximum Export size for a Video until a size is known to work", () => {
    videoScreen(["pending", "pending", "pending"]);

    expect(container.textContent).not.toContain("Maximum");
  });

  it("offers Save video at a resolution the encoder accepts", () => {
    videoScreen(["accepted", "accepted", "accepted"], RESOLUTIONS[0]);

    const item = saveVideoItem();

    expect(item?.textContent).toBe("Save video");
    expect(item?.hasAttribute("data-disabled")).toBe(false);
  });

  it("disables Save video as too large at a resolution the encoder rejects", () => {
    const onSaveVideo = vi.fn();
    videoScreen(["rejected", "accepted", "accepted"], RESOLUTIONS[0], onSaveVideo);

    const item = saveVideoItem();
    act(() => item?.click());

    expect(item?.textContent).toBe("Save video (too large)");
    expect(item?.hasAttribute("data-disabled")).toBe(true);
    expect(onSaveVideo).not.toHaveBeenCalled();
  });

  it("says Video is not supported, not too large, where no encoder exists", () => {
    const onSaveVideo = vi.fn();
    videoScreen(["no-encoder", "no-encoder", "no-encoder"], RESOLUTIONS[0], onSaveVideo);

    expect(container.textContent).toContain(
      "This browser can’t save videos. Frames can still be saved as images.",
    );
    const item = saveVideoItem();
    act(() => item?.click());
    expect(item?.textContent).toBe("Save video (not supported)");
    expect(item?.hasAttribute("data-disabled")).toBe(true);
    expect(onSaveVideo).not.toHaveBeenCalled();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(radios().map((item) => item.textContent)).toEqual([
      "Original (3×)2562 × 1440",
      "Downsampled (1×)854 × 480",
      "Compact (0.5×)427 × 240",
    ]);
  });

  it("disables Save video without a note while the encoder has not answered", () => {
    videoScreen(["pending", "pending", "pending"]);

    const item = saveVideoItem();

    expect(item?.textContent).toBe("Save video");
    expect(item?.hasAttribute("data-disabled")).toBe(true);
  });

  it("marks the screen busy while it renders", () => {
    screen({ rendering: true });
    expect(container.querySelector("[data-slot=card]")?.getAttribute("aria-busy")).toBe("true");
    screen();
    expect(container.querySelector("[data-slot=card]")?.getAttribute("aria-busy")).toBe("false");
  });

  it("shows no scrubber for a Still", () => {
    screen({ source: { width: 40, height: 30 } });

    expect(scrubber()).toBeNull();
  });

  it("shows a labelled scrubber with the current time and duration of a Video", () => {
    screen({ position: { time: 75, duration: 754.6 } });

    const input = scrubber();
    expect(input?.getAttribute("aria-label")).toBe("Position in the video");
    expect(input?.getAttribute("aria-valuetext")).toBe("1:15 of 12:34");
    expect(input?.value).toBe("75");
    expect(input?.min).toBe("0");
    expect(input?.max).toBe("754.6");
    expect(input?.disabled).toBe(false);
    expect(container.querySelector("[data-slot=tube-scrubber]")?.textContent).toBe("1:15 / 12:34");
  });

  it("reports the time the scrubber is moved to", () => {
    const onSeek = vi.fn();
    screen({ position: { time: 2, duration: 20 }, onSeek });

    scrubTo(12.5);

    expect(onSeek).toHaveBeenCalledWith(12.5);
  });

  it("locks the scrubber, the Effect menu, the resolution menu and the Save menu while saving", () => {
    screen({ saving: true, position: { time: 2, duration: 20 } });

    const [effect, resolution, save, clear] = Array.from(container.querySelectorAll("button"));
    expect(effect?.disabled).toBe(true);
    expect(scrubber()?.disabled).toBe(true);
    expect(resolution?.disabled).toBe(true);
    expect(save?.disabled).toBe(true);
    expect(clear?.disabled).toBe(false);
    expect(container.querySelector("progress")).toBeNull();
  });

  it("shows a labelled bar, the percentage and the time remaining for a Video Export", () => {
    screen({ saving: true, exporting: { progress: 0.427, remaining: 754 } });

    const bar = container.querySelector("progress");
    expect(bar?.getAttribute("aria-label")).toBe("Video export progress");
    expect(bar?.value).toBe(0.427);
    expect(bar?.max).toBe(1);
    expect(bar?.getAttribute("aria-valuetext")).toBe("42%, about 13 min left");
    expect(container.querySelector("[data-slot=tube-export]")?.textContent).toBe(
      "42% · about 13 min leftCancel",
    );
  });

  it.each([
    [20, "less than a minute left"],
    [95, "about 2 min left"],
    [3600, "about 1 h left"],
    [9240, "about 2 h 34 min left"],
  ])("words %d seconds remaining as %s", (remaining, words) => {
    screen({ saving: true, exporting: { progress: 0.5, remaining } });

    expect(container.querySelector("progress")?.getAttribute("aria-valuetext")).toBe(
      `50%, ${words}`,
    );
  });

  it("announces the Export in steps of ten per cent", () => {
    const status = () => container.querySelector("[role=status]")?.textContent;

    screen({ saving: true, exporting: { progress: 0.427, remaining: null } });
    expect(status()).toBe("Exporting video, 40%");
    screen({ saving: true, exporting: { progress: 0.499, remaining: null } });
    expect(status()).toBe("Exporting video, 40%");
    screen({ saving: true, exporting: { progress: 0.5, remaining: null } });
    expect(status()).toBe("Exporting video, 50%");
  });

  it("reports Cancel from the Export bar", () => {
    const onCancel = vi.fn();
    const labels = screen({ saving: true, exporting: { progress: 0, remaining: null }, onCancel });
    expect(labels).toEqual(["Cancel", "Effect", "Original (3×)", "Saving…", "Clear"]);

    act(() => container.querySelector<HTMLElement>("[data-slot=tube-export] button")?.click());

    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("labels the save button while saving", () => {
    expect(screen({ saving: true })).toEqual(["Effect", "Original (3×)", "Saving…", "Clear"]);
  });
});

describe("Effect menu", () => {
  const items = () => {
    act(() => {
      container.querySelectorAll("button")[0]?.click();
    });
    return Array.from(document.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]"));
  };
  const ticks = () => items().map((item) => [item.textContent, item.getAttribute("aria-checked")]);

  beforeEach(() => localStorage.clear());

  it("lists every Stage that can be switched off, and not Triads", () => {
    screen();

    expect(ticks()).toEqual([
      ["Film grain", "true"],
      ["Punchy contrast", "true"],
      ["Tilt", "true"],
      ["Glow", "true"],
      ["Glass reflections", "true"],
    ]);
  });

  it("shows which Stages are off and reports a change", () => {
    const onStageChange = vi.fn();
    screen({ stages: { ...ALL_STAGES, glow: false }, onStageChange });

    const listed = items();
    expect(listed[3]?.getAttribute("aria-checked")).toBe("false");

    act(() => listed[3]?.click());
    expect(onStageChange).toHaveBeenLastCalledWith("glow", true);
    act(() => listed[0]?.click());
    expect(onStageChange).toHaveBeenLastCalledWith("grain", false);
  });

  it("is locked while saving", () => {
    screen({ saving: true });

    expect(container.querySelectorAll("button")[0]?.disabled).toBe(true);
  });

  const open = () => {
    sent.length = 0;
    render(<TubeWorkbench />);
    choose(image);
    const job = sent.find((request) => request.type === "load")?.job;
    act(() => wire.reply({ type: "loaded", job, kind: "still", width: 40, height: 30 }));
  };
  const renders = () =>
    sent.filter((request) => request.type === "render") as unknown as { stages: object }[];
  const settle = () => act(() => wire.reply({ type: "rendered", job: sent.at(-1)?.job }));
  const toggle = (label: string) => {
    const item = items().find(({ textContent }) => textContent === label);
    act(() => item?.click());
  };

  it("renders the Screen again without a Stage that is switched off", () => {
    open();
    expect(renders().map(({ stages }) => stages)).toEqual([ALL_STAGES]);
    settle();

    toggle("Tilt");

    expect(renders().at(-1)?.stages).toEqual({ ...ALL_STAGES, tilt: false });
    expect(container.querySelector("[aria-busy=true]")).not.toBeNull();
  });

  it("exports with the Stages the Screen shows", () => {
    open();
    settle();
    toggle("Glass reflections");
    settle();

    act(() => {
      container.querySelectorAll("button")[2]?.click();
    });
    act(() => document.querySelector<HTMLElement>("[role=menuitem]")?.click());

    expect(sent.at(-1)).toMatchObject({
      type: "export",
      stages: { ...ALL_STAGES, glass: false },
    });
  });

  it("remembers the Stages for the next Source and the next visit", () => {
    open();
    settle();
    toggle("Film grain");
    act(() => root.unmount());
    root = createRoot(container);

    open();

    expect(renders().at(-1)?.stages).toEqual({ ...ALL_STAGES, grain: false });
  });
});
