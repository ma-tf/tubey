import type { Surface } from "@features/tube/surface";

import { RESOLUTIONS, exportSize, type Resolution } from "@features/tube/render";

export const VIDEO_FORMATS = [
  { type: "video/mp4", extension: "mp4", codec: "avc" },
  { type: "video/webm", extension: "webm", codec: "vp9" },
] as const;

export type VideoFormat = (typeof VIDEO_FORMATS)[number];

export type VideoCodecName = VideoFormat["codec"];

export type FrameSize = { width: number; height: number };

export type ExportFile = {
  name: string;
  write: (data: Uint8Array<ArrayBuffer>, position: number) => void;
  close: () => void;
};

export type ExportFiles = {
  create: () => Promise<ExportFile>;
  file: (name: string, type: string) => Promise<Blob>;
  remove: (name: string) => Promise<void>;
};

export type VideoExport = {
  source: Blob;
  size: FrameSize;
  treat: (frame: ImageBitmap) => Promise<Surface>;
  file: ExportFile;
  signal: AbortSignal;
  onProgress: (progress: number) => void;
};

export type ExportSound = "copied" | "re-encoded" | "dropped";

export type ExportedVideo = VideoFormat & { sound?: ExportSound };

export type ExportVideo = (job: VideoExport) => Promise<ExportedVideo>;

export type ProbeVideo = (source: Blob, size: FrameSize) => Promise<boolean>;

export type VideoChoice = { id: Resolution["id"]; size: FrameSize; available: boolean | undefined };

export type FramesDone = { at: number; frames: number };

const BITS_PER_PIXEL = 0.2;
const DEFAULT_FRAME_RATE = 30;
const MAX_FRAME_RATE = 60;
const MIN_BITRATE = 1_000_000;
const MAX_BITRATE = 80_000_000;
const MIN_TIMED_FRAMES = 20;

export async function chooseVideoFormat(
  canEncode: (codec: VideoCodecName) => Promise<boolean>,
): Promise<VideoFormat | null> {
  for (const format of VIDEO_FORMATS) {
    if (await canEncode(format.codec)) return format;
  }
  return null;
}

export function videoFormatFor(type: string): VideoFormat | undefined {
  return VIDEO_FORMATS.find((format) => format.type === type);
}

export function videoBitrate(width: number, height: number, frameRate: number): number {
  const known = Number.isFinite(frameRate) && frameRate > 0 ? frameRate : DEFAULT_FRAME_RATE;
  const bits = width * height * Math.min(known, MAX_FRAME_RATE) * BITS_PER_PIXEL;
  return Math.min(MAX_BITRATE, Math.max(MIN_BITRATE, Math.round(bits)));
}

export function evenSize(size: FrameSize): FrameSize {
  const even = (side: number) => Math.max(2, Math.round(side / 2) * 2);
  return { width: even(size.width), height: even(size.height) };
}

export function videoExportSize(width: number, height: number, scale: number): FrameSize {
  return evenSize(exportSize(width, height, scale));
}

export function videoChoices(
  width: number,
  height: number,
  limit: FrameSize,
  accepted: (size: FrameSize) => boolean | undefined,
): VideoChoice[] {
  return RESOLUTIONS.map(({ id, scale }) => {
    const frame = exportSize(width, height, scale);
    const size = evenSize(frame);
    const backed = frame.width <= limit.width && frame.height <= limit.height;
    return { id, size, available: backed ? accepted(size) : false };
  });
}

export function maxVideoExport(choices: readonly VideoChoice[]): FrameSize | null {
  return choices.find((choice) => choice.available)?.size ?? null;
}

export function acceptedResolution(
  choices: readonly VideoChoice[],
  wanted: Resolution,
): Resolution {
  const at = choices.findIndex((choice) => choice.id === wanted.id);
  if (choices[at]?.available !== false) return wanted;
  const smaller = choices.slice(at + 1).find((choice) => choice.available);
  return RESOLUTIONS.find((option) => option.id === smaller?.id) ?? wanted;
}

export function rememberFormats(
  canEncode: (codec: VideoCodecName, size: FrameSize, bitrate: number) => Promise<boolean>,
) {
  const known = new Map<string, Promise<VideoFormat | null>>();
  return (size: FrameSize, bitrate: number): Promise<VideoFormat | null> => {
    const key = `${size.width}x${size.height}@${bitrate}`;
    let format = known.get(key);
    if (!format) {
      format = chooseVideoFormat((codec) => canEncode(codec, size, bitrate));
      known.set(key, format);
      format.catch(() => known.delete(key));
    }
    return format;
  };
}

export function timeRemaining(
  first: FramesDone,
  latest: FramesDone & { progress: number },
): number | null {
  const timed = latest.frames - first.frames;
  if (timed < MIN_TIMED_FRAMES || !(latest.progress > 0)) return null;
  const left = latest.frames / Math.min(1, latest.progress) - latest.frames;
  return (((latest.at - first.at) / timed) * left) / 1000;
}
