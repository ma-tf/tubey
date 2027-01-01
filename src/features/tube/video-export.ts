import type { Surface } from "@features/tube/surface";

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

export type FramesDone = { at: number; frames: number };

export type ExportVideo = (job: VideoExport) => Promise<VideoFormat>;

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

export function timeRemaining(
  first: FramesDone,
  latest: FramesDone & { progress: number },
): number | null {
  const timed = latest.frames - first.frames;
  if (timed < MIN_TIMED_FRAMES || !(latest.progress > 0)) return null;
  const left = latest.frames / Math.min(1, latest.progress) - latest.frames;
  return (((latest.at - first.at) / timed) * left) / 1000;
}
