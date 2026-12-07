import type { ImageType } from "@features/tube/formats";
import type { JobKind, JobTracker } from "@features/tube/jobs";
import type { TubeReply, TubeRequest, RenderSize } from "@features/tube/protocol";
import type { Transport } from "@features/tube/transport";
import type { RefObject } from "react";

import { DEFAULT_TYPE, formatFor, supportedTypes } from "@features/tube/formats";
import { createJobTracker } from "@features/tube/jobs";
import {
  DEFAULT_MAX_SIDE,
  detectMaxSide,
  fits,
  fittingResolution,
  maxExportSize,
  maxPixels,
  type ExportLimits,
} from "@features/tube/limits";
import { replyKind } from "@features/tube/protocol";
import {
  RESOLUTIONS,
  displaySize,
  exportSize,
  isLargeImage,
  type Resolution,
} from "@features/tube/render";
import { createTransport } from "@features/tube/transport";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const RESIZE_DELAY = 150;
const MAX_DENSITY = 2;
const MIN_SCREEN_HEIGHT = 240;

type SourceSize = { width: number; height: number };

type LoadedSource = SourceSize & { job: number };

export function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, "") || "image";
}

function density(): number {
  return Math.min(window.devicePixelRatio || 1, MAX_DENSITY);
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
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

function useJobs() {
  const counter = useRef(0);
  const [tracker] = useState(createJobTracker);
  const next = useCallback(
    (kind: JobKind | "reset") => {
      counter.current += 1;
      if (kind === "reset") tracker.reset(counter.current);
      else tracker.begin(kind, counter.current);
      return counter.current;
    },
    [tracker],
  );
  return { next, tracker };
}

type ReplyHandlers = {
  setSource: (source: LoadedSource) => void;
  settleRender: () => void;
  setSaving: (saving: boolean) => void;
  setError: (error: TubeError | null) => void;
  fileName: () => string;
};

export type TubeError = "screen" | "export" | "size" | "crashed";

function applyReply(reply: TubeReply, handlers: ReplyHandlers) {
  switch (reply.type) {
    case "loaded":
      handlers.setSource({ width: reply.width, height: reply.height, job: reply.job });
      return;
    case "rendered":
      handlers.settleRender();
      return;
    case "exported":
      handlers.setSaving(false);
      downloadBlob(
        reply.blob,
        `${handlers.fileName()}-tube.${formatFor(reply.blob.type).extension}`,
      );
      return;
    case "failed":
      if (reply.kind === "screen") handlers.settleRender();
      else handlers.setSaving(false);
      handlers.setError(reply.reason === "size" ? "size" : reply.kind);
  }
}

function useTransport(tracker: JobTracker, handlers: ReplyHandlers) {
  const transportRef = useRef<Transport | null>(null);
  useEffect(() => {
    const transport = createTransport();
    transport.listen(
      (reply) => {
        if (tracker.isCurrent(replyKind(reply), reply.job)) applyReply(reply, handlers);
      },
      () => {
        handlers.settleRender();
        handlers.setSaving(false);
        handlers.setError("crashed");
      },
    );
    transportRef.current = transport;
    return () => {
      transport.dispose();
      transportRef.current = null;
    };
  }, [tracker, handlers]);
  return transportRef;
}

function fitCanvas(canvas: HTMLCanvasElement, source: SourceSize): RenderSize {
  const display = displaySize(source.width, source.height, availableSpace(canvas));
  const unit = density();
  canvas.style.width = `${display.width}px`;
  canvas.style.height = `${display.height}px`;
  return {
    width: Math.round(display.width * unit),
    height: Math.round(display.height * unit),
    unit,
  };
}

function useRenderStatus(source: LoadedSource | null, tick: number) {
  const requestedKeyRef = useRef<string | null>(null);
  const [renderedKey, setRenderedKey] = useState<string | null>(null);
  const renderKey = source ? `${source.job}:${tick}` : null;
  const settle = useCallback(() => setRenderedKey(requestedKeyRef.current), []);
  return {
    renderKey,
    requestedKeyRef,
    settle,
    rendering: renderKey !== null && renderKey !== renderedKey,
  };
}

type ScreenSync = {
  source: LoadedSource | null;
  renderKey: string | null;
  requestedKeyRef: RefObject<string | null>;
  next: (kind: Extract<JobKind, "screen">) => number;
  transportRef: RefObject<Transport | null>;
};

function useScreenSync({ source, renderKey, requestedKeyRef, next, transportRef }: ScreenSync) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const attachedRef = useRef<HTMLCanvasElement | null>(null);
  const displayWidthRef = useRef(1);
  useEffect(() => {
    const canvas = canvasRef.current;
    const transport = transportRef.current;
    if (!source || !canvas || !transport) return;
    if (attachedRef.current !== canvas) transport.attach(canvas);
    attachedRef.current = canvas;
    const size = fitCanvas(canvas, source);
    displayWidthRef.current = size.width / size.unit;
    requestedKeyRef.current = renderKey;
    transport.send({ type: "render", job: next("screen"), size });
  }, [source, renderKey, requestedKeyRef, next, transportRef]);
  return { canvasRef, displayWidthRef };
}

function useFormats() {
  const [formats, setFormats] = useState<ImageType[]>([DEFAULT_TYPE]);
  useEffect(() => {
    void supportedTypes().then(setFormats);
  }, []);
  return formats;
}

function useLimits(): ExportLimits {
  const [limits, setLimits] = useState<ExportLimits>(() => ({
    maxSide: DEFAULT_MAX_SIDE,
    maxPixels: maxPixels(),
  }));
  useEffect(() => {
    setLimits({ maxSide: detectMaxSide(), maxPixels: maxPixels() });
  }, []);
  return limits;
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

function useReplyState() {
  const [source, setSource] = useState<LoadedSource | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<TubeError | null>(null);
  return { source, setSource, saving, setSaving, error, setError };
}

type ReplyState = ReturnType<typeof useReplyState>;

function useRenderer(
  { source, setSource, setSaving, setError }: ReplyState,
  fileNameRef: RefObject<string>,
) {
  const tick = useResizeTick();
  const { next, tracker } = useJobs();
  const { renderKey, requestedKeyRef, settle, rendering } = useRenderStatus(source, tick);
  const handlers = useMemo<ReplyHandlers>(
    () => ({
      setSource,
      settleRender: settle,
      setSaving,
      setError,
      fileName: () => fileNameRef.current,
    }),
    [setSource, settle, setSaving, setError, fileNameRef],
  );
  const transportRef = useTransport(tracker, handlers);
  const screen = useScreenSync({ source, renderKey, requestedKeyRef, next, transportRef });
  const send = useCallback(
    (request: TubeRequest) => transportRef.current?.send(request),
    [transportRef],
  );
  return { ...screen, next, send, rendering };
}

type Renderer = ReturnType<typeof useRenderer>;

function useUpload(
  { setSource, setSaving, setError }: ReplyState,
  { next, send }: Renderer,
  fileNameRef: RefObject<string>,
) {
  const [file, setFile] = useState<File | null>(null);
  const originalUrl = useObjectUrl(file);

  const load = useCallback(
    (file: File) => {
      fileNameRef.current = baseName(file.name);
      setFile(file);
      setError(null);
      send({ type: "load", job: next("reset"), file });
    },
    [next, send, setError, fileNameRef],
  );

  const clear = useCallback(() => {
    send({ type: "clear", job: next("reset") });
    setFile(null);
    setSource(null);
    setSaving(false);
    setError(null);
  }, [next, send, setSource, setSaving, setError]);

  return { originalUrl, load, clear };
}

function useExport(
  { source, setSaving, setError }: ReplyState,
  { next, send, displayWidthRef }: Renderer,
  maxExport: SourceSize | null,
) {
  const formats = useFormats();
  const [resolution, setResolution] = useState<Resolution>(RESOLUTIONS[0]);

  useEffect(() => {
    if (!source || !maxExport) return;
    const size = exportSize(source.width, source.height, resolution.scale);
    if (fits(size, maxExport)) return;
    const fitting = fittingResolution(source.width, source.height, maxExport);
    if (fitting) setResolution(fitting);
  }, [source, maxExport, resolution]);

  const save = useCallback(
    (format: ImageType) => {
      if (!source) return;
      const size = exportSize(source.width, source.height, resolution.scale);
      setSaving(true);
      setError(null);
      send({
        type: "export",
        job: next("export"),
        size: { ...size, unit: size.width / displayWidthRef.current },
        format,
      });
    },
    [source, next, send, displayWidthRef, resolution, setSaving, setError],
  );

  return { formats, resolution, setResolution, save };
}

export function useTube() {
  const fileNameRef = useRef("image");
  const state = useReplyState();
  const limits = useLimits();
  const { source, saving, error } = state;
  const maxExport = useMemo(
    () => (source ? maxExportSize(source.width, source.height, limits) : null),
    [source, limits],
  );
  const renderer = useRenderer(state, fileNameRef);
  const upload = useUpload(state, renderer, fileNameRef);
  const output = useExport(state, renderer, maxExport);

  return {
    ...upload,
    ...output,
    source,
    maxExport,
    canvasRef: renderer.canvasRef,
    loaded: source !== null,
    large: source !== null && isLargeImage(source.width, source.height),
    saving,
    rendering: renderer.rendering,
    error,
  };
}
