import type { ImageType } from "@features/tube/formats";
import type { JobKind } from "@features/tube/jobs";
import type { ExportSize } from "@features/tube/limits";
import type { RenderSize, TubeRequest } from "@features/tube/protocol";
import type { SourceInfo, SourceKind } from "@features/tube/source";
import type { SwitchableStage, Stages } from "@features/tube/stages";
import type { Transport } from "@features/tube/transport";
import type { VideoFailure } from "@features/tube/video";
import type { EncoderAnswer, FramesDone } from "@features/tube/video-export";
import type { RefObject } from "react";

import { exportFileRemover } from "@features/tube/export-files";
import { DEFAULT_TYPE, formatFor, supportedTypes } from "@features/tube/formats";
import { createJobTracker } from "@features/tube/jobs";
import {
  DEFAULT_MAX_SIDE,
  detectMaxSide,
  fits,
  fittingResolution,
  maxExportSize,
  maxPixels,
} from "@features/tube/limits";
import { replyKind } from "@features/tube/protocol";
import {
  RESOLUTIONS,
  displaySize,
  exportSize,
  isLargeSource,
  type Resolution,
} from "@features/tube/render";
import { sourceKind } from "@features/tube/source";
import { readStages, stagesKey, writeStages } from "@features/tube/stages";
import { createTransport } from "@features/tube/transport";
import {
  VIDEO_FORMATS,
  acceptedResolution,
  choiceFor,
  timeRemaining,
  videoChoices,
  videoFormatFor,
} from "@features/tube/video-export";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const RESIZE_DELAY = 150;
const MAX_DENSITY = 2;
const MIN_SCREEN_HEIGHT = 240;

type LoadedSource = SourceInfo & { job: number };
type Probed = { job: number; answers: Record<string, EncoderAnswer> };

const VIDEO_RESOLUTION: Resolution = RESOLUTIONS[1];

const sizeKey = ({ width, height }: ExportSize) => `${width}x${height}`;

export type TubeError =
  | "screen"
  | "picture"
  | "video"
  | "still-size"
  | "frame-size"
  | "video-size"
  | VideoFailure
  | "crashed";

export type ExportProgress = { progress: number; remaining: number | null };

export function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, "") || "image";
}

let heldUrl: string | undefined;
let removeHeld: (() => void) | undefined;

function releaseDownload() {
  if (heldUrl) URL.revokeObjectURL(heldUrl);
  heldUrl = undefined;
  removeHeld = undefined;
}

function onPageHide() {
  removeHeld?.();
  releaseDownload();
}

function holdDownload(url: string, file: string) {
  heldUrl = url;
  void exportFileRemover(file).then(
    (remove) => {
      if (heldUrl === url) removeHeld = remove;
    },
    () => undefined,
  );
}

function clickLink(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

function savePicture(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  releaseDownload();
  clickLink(url, name);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function saveVideoFile(blob: Blob, name: string, file: string) {
  const url = URL.createObjectURL(blob);
  releaseDownload();
  holdDownload(url, file);
  clickLink(url, name);
}

function availableSpace(canvas: HTMLCanvasElement) {
  const frame = canvas.closest("[data-slot=tube]");
  const canvasBox = canvas.getBoundingClientRect();
  const below = frame ? frame.getBoundingClientRect().bottom - canvasBox.bottom : 0;
  return {
    width: canvas.closest("[data-slot=tube-stage]")?.clientWidth ?? canvasBox.width,
    height: Math.max(
      MIN_SCREEN_HEIGHT,
      window.innerHeight - (canvasBox.top + window.scrollY) - below,
    ),
  };
}

function preventDrop(event: DragEvent) {
  event.preventDefault();
}

function useResizeTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTick((value) => value + 1), RESIZE_DELAY);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("dragover", preventDrop);
    window.addEventListener("drop", preventDrop);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("dragover", preventDrop);
      window.removeEventListener("drop", preventDrop);
    };
  }, []);
  return tick;
}

function fitCanvas(canvas: HTMLCanvasElement, source: LoadedSource): RenderSize {
  const display = displaySize(source.width, source.height, availableSpace(canvas));
  const unit = Math.min(window.devicePixelRatio || 1, MAX_DENSITY);
  canvas.style.width = `${display.width}px`;
  canvas.style.height = `${display.height}px`;
  return {
    width: Math.round(display.width * unit),
    height: Math.round(display.height * unit),
    unit,
  };
}

function useObjectUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return;
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => {
      URL.revokeObjectURL(created);
      setUrl(null);
    };
  }, [file]);
  return url;
}

function createJobs() {
  const tracker = createJobTracker();
  let count = 0;
  return {
    isCurrent: tracker.isCurrent,
    next: (kind: JobKind | "reset") => {
      count += 1;
      if (kind === "reset") tracker.reset(count);
      else tracker.begin(kind, count);
      return count;
    },
  };
}

type Jobs = ReturnType<typeof createJobs>;

function useRenderer(jobs: Jobs, fileNameRef: RefObject<string>) {
  const transportRef = useRef<Transport | null>(null);
  const warmedRef = useRef<Transport | null>(null);
  const requestedKeyRef = useRef<string | null>(null);
  const requestedTimeRef = useRef<number | undefined>(undefined);
  const shownTimeRef = useRef<number | undefined>(undefined);
  const kindRef = useRef<SourceKind>("still");
  const exportRef = useRef<{ first?: FramesDone } | null>(null);
  const [source, setSource] = useState<LoadedSource | null>(null);
  const [saving, setSaving] = useState(false);
  const [silent, setSilent] = useState(false);
  const [exporting, setExporting] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<TubeError | null>(null);
  const [renderedKey, setRenderedKey] = useState<string | null>(null);
  const [probed, setProbed] = useState<Probed>({ job: 0, answers: {} });

  const endSave = useCallback(() => {
    exportRef.current = null;
    setSaving(false);
    setExporting(null);
  }, []);

  const beginExport = useCallback(() => {
    exportRef.current = {};
    setSaving(true);
    setExporting({ progress: 0, remaining: null });
  }, []);

  const exportRunning = exporting !== null;

  useEffect(() => {
    if (!exportRunning) return;
    const confirmLeaving = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", confirmLeaving);
    return () => window.removeEventListener("beforeunload", confirmLeaving);
  }, [exportRunning]);

  useEffect(() => {
    const settleRender = () => setRenderedKey(requestedKeyRef.current);
    const showShownTime = () => {
      const asked = requestedTimeRef.current;
      const time = shownTimeRef.current;
      if (time === undefined) return;
      setSource((current) =>
        current?.kind === "video" && current.time === asked ? { ...current, time } : current,
      );
    };
    const transport = createTransport(
      (reply) => {
        if (reply.type === "probed") {
          const { job, size, answer } = reply;
          setProbed((known) => {
            if (job < known.job) return known;
            const earlier = job === known.job ? known.answers : {};
            return { job, answers: { ...earlier, [sizeKey(size)]: answer } };
          });
          return;
        }
        if (!jobs.isCurrent(replyKind(reply), reply.job)) return;
        if (reply.type === "loaded") {
          const { type: _type, ...loaded } = reply;
          kindRef.current = loaded.kind;
          shownTimeRef.current = loaded.kind === "video" ? loaded.time : undefined;
          setSource(loaded);
        } else if (reply.type === "rendered") {
          shownTimeRef.current = requestedTimeRef.current;
          settleRender();
        } else if (reply.type === "progress") {
          const timed = exportRef.current;
          if (!timed) return;
          const { progress, frames } = reply;
          const latest = { at: Date.now(), frames, progress };
          if (frames > 0) timed.first ??= latest;
          const remaining = timed.first ? timeRemaining(timed.first, latest) : null;
          setExporting({ progress, remaining });
        } else if (reply.type === "exported") {
          endSave();
          setSilent(reply.of === "video" && reply.silent === true);
          const base = fileNameRef.current;
          if (reply.of === "video") {
            const { extension } = videoFormatFor(reply.blob.type) ?? VIDEO_FORMATS[0];
            saveVideoFile(reply.blob, `${base}-tube.${extension}`, reply.file);
          } else {
            const suffix = reply.of === "frame" ? "-frame-tube" : "-tube";
            const { extension } = formatFor(reply.blob.type);
            savePicture(reply.blob, `${base}${suffix}.${extension}`);
          }
        } else {
          const wasVideoExport = reply.kind === "export" && exportRef.current !== null;
          if (reply.kind === "screen") {
            settleRender();
            showShownTime();
          } else endSave();
          const sourceIsVideo = kindRef.current === "video";
          const picture = reply.kind === "export" ? "picture" : "screen";
          if (reply.reason !== "size")
            setError(reply.reason ?? (wasVideoExport ? "video" : picture));
          else if (reply.kind === "screen" || !sourceIsVideo) setError("still-size");
          else setError(wasVideoExport ? "video-size" : "frame-size");
        }
      },
      () => {
        settleRender();
        endSave();
        setError("crashed");
      },
    );
    transportRef.current = transport;
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      transport.dispose();
      transportRef.current = null;
    };
  }, [jobs, fileNameRef, endSave]);

  const warm = useCallback(() => {
    const transport = transportRef.current;
    if (!transport || warmedRef.current === transport) return;
    warmedRef.current = transport;
    transport.send({ type: "warm" });
  }, []);

  useEffect(() => {
    const onDragEnter = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) warm();
    };
    window.addEventListener("dragenter", onDragEnter);
    return () => window.removeEventListener("dragenter", onDragEnter);
  }, [warm]);

  return {
    warm,
    transportRef,
    requestedKeyRef,
    requestedTimeRef,
    renderedKey,
    probed,
    source,
    setSource,
    saving,
    setSaving,
    silent,
    setSilent,
    exporting,
    beginExport,
    endSave,
    error,
    setError,
  };
}

function useScreenSync(jobs: Jobs, renderer: ReturnType<typeof useRenderer>, stages: Stages) {
  const { source, transportRef, requestedKeyRef, requestedTimeRef, renderedKey } = renderer;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const untreatedRef = useRef<HTMLCanvasElement>(null);
  const attachedRef = useRef<HTMLCanvasElement | null>(null);
  const displayWidthRef = useRef(1);
  const tick = useResizeTick();
  const sentLayoutRef = useRef<string | null>(null);
  const time = source?.kind === "video" ? source.time : undefined;
  const layoutKey = source ? `${source.job}:${tick}` : null;
  const renderKey = layoutKey === null ? null : `${layoutKey}:${time ?? ""}:${stagesKey(stages)}`;

  useEffect(() => {
    const canvas = canvasRef.current;
    const transport = transportRef.current;
    if (!source || !canvas || !transport) return;
    const awaited = requestedKeyRef.current;
    if (awaited === renderKey) return;
    if (sentLayoutRef.current === layoutKey && awaited !== renderedKey) return;
    if (attachedRef.current !== canvas) transport.attach(canvas, untreatedRef.current ?? undefined);
    attachedRef.current = canvas;
    const size = fitCanvas(canvas, source);
    displayWidthRef.current = size.width / size.unit;
    sentLayoutRef.current = layoutKey;
    requestedKeyRef.current = renderKey;
    requestedTimeRef.current = time;
    transport.send({
      type: "render",
      job: jobs.next("screen"),
      size,
      stages,
      ...(time !== undefined && { time }),
    });
  }, [
    source,
    time,
    stages,
    layoutKey,
    renderKey,
    renderedKey,
    jobs,
    transportRef,
    requestedKeyRef,
    requestedTimeRef,
  ]);

  return { canvasRef, untreatedRef, displayWidthRef, renderKey };
}

function useExportOptions(source: LoadedSource | null) {
  const [formats, setFormats] = useState<ImageType[]>([DEFAULT_TYPE]);
  const [stillResolution, setStillResolution] = useState<Resolution>(RESOLUTIONS[0]);
  const [pickedForVideo, setPickedForVideo] = useState({ job: 0, resolution: VIDEO_RESOLUTION });
  const videoJob = source?.kind === "video" ? source.job : null;
  const videoResolution =
    pickedForVideo.job === videoJob ? pickedForVideo.resolution : VIDEO_RESOLUTION;
  const resolution = videoJob === null ? stillResolution : videoResolution;
  const setResolution = useCallback(
    (next: Resolution) => {
      if (videoJob === null) setStillResolution(next);
      else setPickedForVideo({ job: videoJob, resolution: next });
    },
    [videoJob],
  );
  const [limits, setLimits] = useState(() => ({
    maxSide: DEFAULT_MAX_SIDE,
    maxPixels: maxPixels(),
  }));
  const maxExport = useMemo(
    () => (source ? maxExportSize(source.width, source.height, limits) : null),
    [source, limits],
  );

  useEffect(() => {
    setLimits({ maxSide: detectMaxSide(), maxPixels: maxPixels() });
    void supportedTypes().then(setFormats);
  }, []);

  useEffect(() => {
    if (!source || !maxExport) return;
    const size = exportSize(source.width, source.height, resolution.scale);
    if (fits(size, maxExport)) return;
    const fitting = fittingResolution(source.width, source.height, maxExport);
    if (fitting) setResolution(fitting);
  }, [source, maxExport, resolution, setResolution]);

  const chosen = videoJob === null || pickedForVideo.job === videoJob;
  return { formats, maxExport, resolution, chosen, setResolution };
}

function useVideoChoices(
  source: LoadedSource | null,
  limit: ExportSize | null,
  { probed, transportRef }: ReturnType<typeof useRenderer>,
) {
  const askedRef = useRef(new Set<string>());
  const choices = useMemo(() => {
    if (source?.kind !== "video" || !limit) return null;
    const answers = probed.job === source.job ? probed.answers : {};
    return videoChoices(source.width, source.height, limit, (size) => answers[sizeKey(size)]);
  }, [source, limit, probed]);
  const job = source?.job;

  useEffect(() => {
    const transport = transportRef.current;
    if (!choices || job === undefined || !transport) return;
    for (const { size, encoder } of choices.toReversed()) {
      const key = `${job}:${sizeKey(size)}`;
      if (encoder !== "pending" || askedRef.current.has(key)) continue;
      askedRef.current.add(key);
      transport.send({ type: "probe-video", job, size });
    }
  }, [choices, job, transportRef]);

  return choices;
}

export function useTube() {
  const fileNameRef = useRef("image");
  const [jobs] = useState(createJobs);
  const [file, setFile] = useState<File | null>(null);
  const renderer = useRenderer(jobs, fileNameRef);
  const { source, saving, silent, error, setSource, setSaving, setSilent, setError } = renderer;
  const { exporting, beginExport, endSave } = renderer;
  const [stages, setStages] = useState(readStages);
  const { canvasRef, untreatedRef, displayWidthRef, renderKey } = useScreenSync(
    jobs,
    renderer,
    stages,
  );
  const originalUrl = useObjectUrl(sourceKind(file) === "still" ? file : null);
  const options = useExportOptions(source);
  const { formats, maxExport, setResolution } = options;
  const choices = useVideoChoices(source, maxExport, renderer);
  const { resolution } = options;
  const videoResolution =
    choices && !options.chosen ? acceptedResolution(choices, resolution) : resolution;
  const send = (request: TubeRequest) => renderer.transportRef.current?.send(request);
  const saveVideo = () => {
    const choice = choiceFor(choices, videoResolution);
    if (choice?.encoder !== "accepted") return;
    const { size } = choice;
    releaseDownload();
    beginExport();
    setSilent(false);
    setError(null);
    send({
      type: "export-video",
      job: jobs.next("export"),
      size: { ...size, unit: size.width / displayWidthRef.current },
      stages,
    });
  };

  return {
    canvasRef,
    untreatedRef,
    originalUrl,
    rendering: renderKey !== null && renderKey !== renderer.renderedKey,
    large: source !== null && isLargeSource(source.width, source.height),
    source,
    position: source?.kind === "video" ? { time: source.time, duration: source.duration } : null,
    maxExport,
    videoChoices: choices,
    saving,
    silent,
    exporting,
    formats,
    resolution,
    videoResolution,
    error,
    warm: renderer.warm,
    stages,
    onStageChange: (id: SwitchableStage, on: boolean) => {
      const next = { ...stages, [id]: on };
      setError(null);
      setStages(next);
      writeStages(next);
    },
    onResolutionChange: setResolution,
    onFile: (next: File) => {
      fileNameRef.current = baseName(next.name);
      releaseDownload();
      setFile(next);
      setSilent(false);
      setError(null);
      send({ type: "load", job: jobs.next("reset"), file: next });
    },
    onSeek: (time: number) => {
      setError(null);
      setSource((current) => (current?.kind === "video" ? { ...current, time } : current));
    },
    onClear: () => {
      releaseDownload();
      send({ type: "clear", job: jobs.next("reset") });
      setFile(null);
      setSource(null);
      endSave();
      setSilent(false);
      setError(null);
    },
    onCancel: () => {
      send({ type: "cancel", job: jobs.next("export") });
      endSave();
    },
    onSaveVideo: source?.kind === "video" ? saveVideo : undefined,
    onSave: (format: ImageType) => {
      if (!source) return;
      const size = exportSize(source.width, source.height, resolution.scale);
      releaseDownload();
      setSaving(true);
      setSilent(false);
      setError(null);
      send({
        type: "export",
        job: jobs.next("export"),
        size: { ...size, unit: size.width / displayWidthRef.current },
        format,
        stages,
      });
    },
  };
}
