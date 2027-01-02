import type { ImageType } from "@features/tube/formats";
import type { TriadGl } from "@features/tube/gl";
import type { JobKind } from "@features/tube/jobs";
import type { ExportSize } from "@features/tube/limits";
import type { FailureReason, TubeReply, TubeRequest, RenderSize } from "@features/tube/protocol";
import type { RenderInput } from "@features/tube/render";
import type { OpenRenderPool, RenderPool } from "@features/tube/render-pool";
import type { Stages } from "@features/tube/stages";
import type { CreateSurface, Surface } from "@features/tube/surface";
import type { OpenVideo, OpenedVideo } from "@features/tube/video";
import type { ExportFiles, ExportVideo, ProbeVideo } from "@features/tube/video-export";

import { encodedSize } from "@features/tube/encoded-size";
import { encodeImage } from "@features/tube/encoders";
import { createTriadGl } from "@features/tube/gl";
import { createJobTracker } from "@features/tube/jobs";
import { messageOf } from "@features/tube/protocol";
import {
  exportPath,
  flatSize,
  renderExportFrame,
  renderTube,
  SizeError,
} from "@features/tube/render";
import { maxFramesInFlight } from "@features/tube/render-pool";
import { sourceKind } from "@features/tube/source";
import { bitmapOf, canvasBacked, context2d, decodeFile, loadFile } from "@features/tube/surface";
import { GRAIN_SRC } from "@features/tube/triads";
import { openingTime, VideoError } from "@features/tube/video";
import { evenSize } from "@features/tube/video-export";

export type RendererDeps = {
  post: (reply: TubeReply) => void;
  createSurface: CreateSurface;
  decode: (file: Blob) => Promise<ImageBitmap>;
  openVideo?: OpenVideo;
  exportVideo?: ExportVideo;
  probeVideo?: ProbeVideo;
  files?: ExportFiles;
  grain: () => Promise<ImageBitmap | undefined>;
  render?: (target: Surface, input: RenderInput) => Promise<boolean>;
  toBlob?: (surface: Surface, type: ImageType) => Promise<Blob | null>;
  createGl?: () => TriadGl | null;
  renderPool?: OpenRenderPool;
};

type Drawing = {
  job: number;
  size: RenderSize;
  target: Surface;
  stages: Stages;
  picture: ImageBitmap | undefined;
  grainSeed: number | undefined;
};

const timeSeed = (time: number) => Math.round(time * 1000);

function failureReason(error: unknown): FailureReason | undefined {
  if (error instanceof SizeError) return "size";
  return error instanceof VideoError ? error.reason : undefined;
}

export function createRenderer(deps: RendererDeps) {
  const jobs = createJobTracker();
  const render = deps.render ?? renderTube;
  const toBlob = deps.toBlob ?? encodeImage;
  let grain: Promise<ImageBitmap | undefined> | undefined;
  const grainFor = () => (grain ??= deps.grain());
  let canvas: Surface | undefined;
  let untreated: Surface | undefined;
  let gl: TriadGl | null | undefined;
  const glFor = () => (gl ??= deps.createGl?.() ?? null);
  let picture: ImageBitmap | undefined;
  let video: OpenedVideo | undefined;
  let videoFile: Blob | undefined;
  let videoJob: number | undefined;
  let shownTime: number | undefined;
  let seeking: Promise<void> | undefined;
  let keptFile: string | undefined;

  const discardKept = async () => {
    const name = keptFile;
    keptFile = undefined;
    if (name) await deps.files?.remove(name).catch(() => undefined);
  };
  let exportAbort: AbortController | undefined;

  const hold = (next?: ImageBitmap) => {
    picture?.close();
    picture = next;
  };

  const replace = (nextPicture?: ImageBitmap, nextVideo?: OpenedVideo, nextFile?: Blob) => {
    hold(nextPicture);
    video?.close();
    video = nextVideo;
    videoFile = nextFile;
  };

  const showUntreated = (current: ImageBitmap, { width, height }: RenderSize) => {
    if (!untreated) return;
    untreated.width = width;
    untreated.height = height;
    const context = context2d(untreated);
    if (!context) return;
    context.imageSmoothingQuality = "high";
    context.drawImage(current, 0, 0, width, height);
  };

  const grainSeedAt = (time: number | undefined) =>
    video && time !== undefined ? timeSeed(time) : undefined;

  const drawScreen = async ({
    job,
    size,
    target,
    stages,
    picture: current,
    grainSeed,
  }: Drawing) => {
    if (!current) return false;
    const input = {
      picture: current,
      grain: await grainFor(),
      ...size,
      createSurface: deps.createSurface,
      readback: false,
      gl: glFor(),
      stages,
      grainSeed,
      isStale: () => !jobs.isCurrent("screen", job),
    };
    const drawn = !input.isStale() && (await render(target, input)) && !input.isStale();
    if (drawn) showUntreated(current, size);
    return drawn;
  };

  const drawExport = async ({
    job,
    size,
    target,
    stages,
    picture: current,
    grainSeed,
  }: Drawing) => {
    if (!current) throw new Error("The export did not render");
    await renderExportFrame(render, target, {
      picture: current,
      grain: await grainFor(),
      size,
      createSurface: deps.createSurface,
      gl: glFor(),
      stages,
      grainSeed,
      isStale: () => !jobs.isCurrent("export", job),
    });
  };

  const loadVideo = async (job: number, file: Blob) => {
    if (!deps.openVideo) throw new VideoError("unsupported", "Video is not supported here");
    const opened = await deps.openVideo(file);
    if (!jobs.isCurrent("screen", job)) return opened.close();
    const time = openingTime(opened.duration);
    const frame = await opened.frameAt(time).catch((error: unknown) => {
      opened.close();
      throw error;
    });
    if (!jobs.isCurrent("screen", job)) {
      frame.close();
      return opened.close();
    }
    replace(frame, opened, file);
    videoJob = job;
    shownTime = time;
    const { width, height, duration } = opened;
    deps.post({ type: "loaded", job, kind: "video", width, height, duration, time });
  };

  const load = async (job: number, file: Blob) => {
    jobs.reset(job);
    exportAbort?.abort();
    void grainFor();
    await discardKept();
    if (sourceKind(file) === "video") return loadVideo(job, file);
    const decoded = await deps.decode(file);
    if (!jobs.isCurrent("screen", job)) return decoded.close();
    replace(decoded);
    deps.post({
      type: "loaded",
      job,
      kind: "still",
      width: decoded.width,
      height: decoded.height,
    });
  };

  const frameFor = async (job: number, time: number) => {
    while (seeking) {
      await seeking;
      if (!jobs.isCurrent("screen", job)) return undefined;
    }
    const current = video;
    if (!current || time === shownTime) return undefined;
    let release = () => {};
    seeking = new Promise((done) => {
      release = done;
    });
    try {
      const frame = await current.frameAt(time);
      if (video === current && jobs.isCurrent("screen", job)) return frame;
      frame.close();
      return undefined;
    } finally {
      seeking = undefined;
      release();
    }
  };

  const renderScreen = async (
    job: number,
    size: RenderSize,
    stages: Stages,
    time: number | undefined,
  ) => {
    jobs.begin("screen", job);
    if (!canvas) throw new Error("No canvas is attached");
    const frame = time === undefined ? undefined : await frameFor(job, time);
    try {
      const drawn = await drawScreen({
        job,
        size,
        target: canvas,
        stages,
        picture: frame ?? picture,
        grainSeed: grainSeedAt(frame ? time : shownTime),
      });
      if (!drawn) throw new Error("The screen did not render");
    } catch (error) {
      frame?.close();
      throw error;
    }
    if (frame) {
      hold(frame);
      shownTime = time;
    }
    deps.post({ type: "rendered", job });
  };

  const renderExport = async (job: number, size: RenderSize, format: ImageType, stages: Stages) => {
    jobs.begin("export", job);
    await discardKept();
    const target = deps.createSurface(size.width, size.height);
    if (!canvasBacked(target)) throw new SizeError("The canvas is too large to back");
    const grainSeed = grainSeedAt(shownTime);
    await drawExport({ job, size, target, stages, picture, grainSeed });
    const blob = await toBlob(target, format);
    if (!blob) throw new Error("The image could not be encoded");
    const saved = await encodedSize(blob);
    if (saved && (saved.width !== size.width || saved.height !== size.height))
      throw new SizeError("The saved image was the wrong size");
    if (jobs.isCurrent("export", job))
      deps.post({ type: "exported", job, of: video ? "frame" : "still", blob });
  };

  const openPool = async (signal: AbortSignal, size: RenderSize) => {
    const current = video;
    if (!deps.renderPool || !current || signal.aborted) return null;
    let pool: RenderPool | null = null;
    try {
      const path = exportPath(glFor() !== null, size);
      pool = await deps.renderPool(await grainFor(), {
        frame: { width: size.width, height: size.height },
        flat: flatSize(size, current),
        path,
      });
      if (!pool) return null;
      signal.addEventListener("abort", pool.close, { once: true });
      if (signal.aborted) pool.close();
      const theirs = (await pool.ready).map((webgl) => exportPath(webgl, size));
      if (theirs.some((other) => other !== path))
        throw new Error(`they would draw with ${theirs.join(", ")} but this worker with ${path}`);
      return pool;
    } catch (error) {
      pool?.close();
      if (!signal.aborted) console.warn(`Exporting without render workers: ${messageOf(error)}`);
      return null;
    }
  };

  const renderVideoExport = async (job: number, size: RenderSize, stages: Stages) => {
    jobs.begin("export", job);
    const discarded = discardKept();
    const source = videoFile;
    if (!source || !deps.exportVideo || !deps.files)
      throw new Error("There is no Video to export here");
    const target = deps.createSurface(size.width, size.height);
    if (!canvasBacked(target)) throw new SizeError("The canvas is too large to back");
    await discarded;
    const file = await deps.files.create();
    const stop = new AbortController();
    if (jobs.isCurrent("export", job)) {
      exportAbort?.abort();
      exportAbort = stop;
    } else stop.abort();
    let frames = 0;
    const treatWith =
      <Treated>(
        treatFrame: (frame: ImageBitmap, grainSeed: number | undefined) => Promise<Treated>,
      ) =>
      async (frame: ImageBitmap, time: number) => {
        if (!jobs.isCurrent("export", job)) {
          frame.close();
          throw new Error("The export did not render");
        }
        const treated = await treatFrame(frame, grainSeedAt(time));
        frames += 1;
        return treated;
      };
    const treat = treatWith(async (frame, grainSeed) => {
      try {
        await drawExport({ job, size, target, stages, picture: frame, grainSeed });
        return target;
      } finally {
        frame.close();
      }
    });
    const treatOn = (pool: RenderPool) =>
      treatWith((frame, grainSeed) => pool.render(frame, { size, stages, grainSeed }));
    const pool = await openPool(stop.signal, size);
    const rendering = pool
      ? {
          rendering: "pooled" as const,
          treat: treatOn(pool),
          maxFramesInFlight: maxFramesInFlight(pool.size),
        }
      : { rendering: "in-thread" as const, treat };
    try {
      const { type, sound } = await deps.exportVideo({
        source,
        size: { width: size.width, height: size.height },
        ...rendering,
        file,
        signal: stop.signal,
        onProgress: (progress) => {
          if (jobs.isCurrent("export", job)) deps.post({ type: "progress", job, progress, frames });
        },
      });
      file.close();
      if (!jobs.isCurrent("export", job)) throw new Error("The export was overtaken");
      const blob = await deps.files.read(file.name, type);
      if (!jobs.isCurrent("export", job)) throw new Error("The export was overtaken");
      keptFile = file.name;
      deps.post({
        type: "exported",
        job,
        of: "video",
        blob,
        file: file.name,
        ...(sound === "dropped" && { silent: true }),
      });
    } catch (error) {
      file.close();
      await deps.files.remove(file.name).catch(() => undefined);
      throw error;
    } finally {
      pool?.close();
    }
  };

  const probe = async (job: number, size: ExportSize) => {
    const source = videoFile;
    if (!source || videoJob !== job) return;
    const asked = deps.probeVideo?.(source, evenSize(size)).catch(() => "accepted" as const);
    const answer = (await asked) ?? "no-encoder";
    if (videoFile !== source || videoJob !== job) return;
    deps.post({ type: "probed", job, size, answer });
  };

  const warm = () => {
    try {
      grainFor().catch(() => undefined);
      glFor();
    } catch {
      return;
    }
  };

  const cancel = (job: number) => {
    jobs.begin("export", job);
    if (!jobs.isCurrent("export", job)) return Promise.resolve();
    exportAbort?.abort();
    return discardKept();
  };

  const clear = (job: number) => {
    jobs.reset(job);
    exportAbort?.abort();
    replace();
    return discardKept();
  };

  const run = async (kind: JobKind, job: number, task: () => Promise<void> | void) => {
    try {
      await task();
    } catch (error) {
      if (!jobs.isCurrent(kind, job)) return;
      const reason = failureReason(error);
      deps.post({
        type: "failed",
        job,
        kind,
        message: messageOf(error),
        ...(reason && { reason }),
      });
    }
  };

  return (request: TubeRequest): Promise<void> => {
    switch (request.type) {
      case "warm":
        warm();
        return Promise.resolve();
      case "attach":
        canvas = request.canvas;
        untreated = request.untreated;
        return Promise.resolve();
      case "load":
        return run("screen", request.job, () => load(request.job, request.file));
      case "render":
        return run("screen", request.job, () =>
          renderScreen(request.job, request.size, request.stages, request.time),
        );
      case "export":
        return run("export", request.job, () =>
          renderExport(request.job, request.size, request.format, request.stages),
        );
      case "export-video":
        return run("export", request.job, () => {
          const size = { ...request.size, ...evenSize(request.size) };
          return renderVideoExport(request.job, size, request.stages);
        });
      case "probe-video":
        return probe(request.job, request.size);
      case "cancel":
        return cancel(request.job);
      case "clear":
        return run("screen", request.job, () => clear(request.job));
    }
  };
}

export function createTubeRenderer(
  post: RendererDeps["post"],
  createSurface: CreateSurface,
  video?: Required<Pick<RendererDeps, "openVideo" | "exportVideo" | "probeVideo" | "files">> &
    Pick<RendererDeps, "renderPool">,
  grainFile: () => Promise<Blob | undefined> = () => loadFile(GRAIN_SRC),
) {
  return createRenderer({
    post,
    createSurface,
    ...video,
    decode: decodeFile,
    grain: async () => bitmapOf(await grainFile()),
    createGl: () => createTriadGl(createSurface),
  });
}
