import type { ImageType } from "@features/tube/formats";
import type { JobKind } from "@features/tube/jobs";
import type { FailureReason, RenderSize, TubeRequest } from "@features/tube/protocol";
import type { SourceInfo, SourceKind } from "@features/tube/source";
import type { Transport } from "@features/tube/transport";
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
  isLargeImage,
  type Resolution,
} from "@features/tube/render";
import { sourceKind } from "@features/tube/source";
import { createTransport } from "@features/tube/transport";
import { videoFormatFor } from "@features/tube/video-export";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const RESIZE_DELAY = 150;
const MAX_DENSITY = 2;
const MIN_SCREEN_HEIGHT = 240;

type LoadedSource = SourceInfo & { job: number };

export type TubeError = JobKind | FailureReason | "crashed";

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

function holdDownload(url: string, file?: string) {
  heldUrl = url;
  if (!file) return;
  void exportFileRemover(file).then(
    (remove) => {
      if (heldUrl === url) removeHeld = remove;
    },
    () => undefined,
  );
}

function downloadBlob(blob: Blob, name: string, held?: { file?: string }) {
  const url = URL.createObjectURL(blob);
  releaseDownload();
  if (held) holdDownload(url, held.file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  if (!held) window.setTimeout(() => URL.revokeObjectURL(url), 2000);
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
  const kindRef = useRef<SourceKind>("still");
  const [source, setSource] = useState<LoadedSource | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<TubeError | null>(null);
  const [renderedKey, setRenderedKey] = useState<string | null>(null);

  useEffect(() => {
    const settleRender = () => setRenderedKey(requestedKeyRef.current);
    const transport = createTransport(
      (reply) => {
        if (!jobs.isCurrent(replyKind(reply), reply.job)) return;
        if (reply.type === "loaded") {
          const { type: _type, ...loaded } = reply;
          kindRef.current = loaded.kind;
          setSource(loaded);
        } else if (reply.type === "rendered") {
          settleRender();
        } else if (reply.type === "exported") {
          setSaving(false);
          const video = videoFormatFor(reply.blob.type);
          const { extension } = video ?? formatFor(reply.blob.type);
          const suffix = kindRef.current === "video" && !video ? "-frame-tube" : "-tube";
          const held = video && { ...(reply.file && { file: reply.file }) };
          downloadBlob(reply.blob, `${fileNameRef.current}${suffix}.${extension}`, held);
        } else {
          if (reply.kind === "screen") settleRender();
          else setSaving(false);
          setError(reply.reason ?? reply.kind);
        }
      },
      () => {
        settleRender();
        setSaving(false);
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
  }, [jobs, fileNameRef]);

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
    renderedKey,
    source,
    setSource,
    saving,
    setSaving,
    error,
    setError,
  };
}

function useScreenSync(
  jobs: Jobs,
  { source, transportRef, requestedKeyRef, renderedKey }: ReturnType<typeof useRenderer>,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const untreatedRef = useRef<HTMLCanvasElement>(null);
  const attachedRef = useRef<HTMLCanvasElement | null>(null);
  const displayWidthRef = useRef(1);
  const tick = useResizeTick();
  const sentLayoutRef = useRef<string | null>(null);
  const time = source?.kind === "video" ? source.time : undefined;
  const layoutKey = source ? `${source.job}:${tick}` : null;
  const renderKey = layoutKey === null ? null : `${layoutKey}:${time ?? ""}`;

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
    transport.send({
      type: "render",
      job: jobs.next("screen"),
      size,
      ...(time !== undefined && { time }),
    });
  }, [source, time, layoutKey, renderKey, renderedKey, jobs, transportRef, requestedKeyRef]);

  return { canvasRef, untreatedRef, displayWidthRef, renderKey };
}

function useExportOptions(source: LoadedSource | null) {
  const [formats, setFormats] = useState<ImageType[]>([DEFAULT_TYPE]);
  const [resolution, setResolution] = useState<Resolution>(RESOLUTIONS[0]);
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
  }, [source, maxExport, resolution]);

  return { formats, maxExport, resolution, setResolution };
}

export function useTube() {
  const fileNameRef = useRef("image");
  const [jobs] = useState(createJobs);
  const [file, setFile] = useState<File | null>(null);
  const renderer = useRenderer(jobs, fileNameRef);
  const { source, saving, error, setSource, setSaving, setError } = renderer;
  const { canvasRef, untreatedRef, displayWidthRef, renderKey } = useScreenSync(jobs, renderer);
  const originalUrl = useObjectUrl(sourceKind(file) === "still" ? file : null);
  const { formats, maxExport, resolution, setResolution } = useExportOptions(source);
  const send = (request: TubeRequest) => renderer.transportRef.current?.send(request);
  const saveVideo = () => {
    if (!source) return;
    const size = exportSize(source.width, source.height, 1);
    releaseDownload();
    setSaving(true);
    setError(null);
    send({
      type: "export-video",
      job: jobs.next("export"),
      size: { ...size, unit: size.width / displayWidthRef.current },
    });
  };

  return {
    canvasRef,
    untreatedRef,
    originalUrl,
    rendering: renderKey !== null && renderKey !== renderer.renderedKey,
    large: source !== null && isLargeImage(source.width, source.height),
    source,
    position: source?.kind === "video" ? { time: source.time, duration: source.duration } : null,
    maxExport,
    saving,
    formats,
    resolution,
    error,
    warm: renderer.warm,
    onResolutionChange: setResolution,
    onFile: (next: File) => {
      fileNameRef.current = baseName(next.name);
      releaseDownload();
      setFile(next);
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
      setSaving(false);
      setError(null);
    },
    onSaveVideo: source?.kind === "video" ? saveVideo : undefined,
    onSave: (format: ImageType) => {
      if (!source) return;
      const size = exportSize(source.width, source.height, resolution.scale);
      releaseDownload();
      setSaving(true);
      setError(null);
      send({
        type: "export",
        job: jobs.next("export"),
        size: { ...size, unit: size.width / displayWidthRef.current },
        format,
      });
    },
  };
}
