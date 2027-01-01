export type VideoFailure = "unsupported" | "undecodable";

export class VideoError extends Error {
  readonly reason: VideoFailure;

  constructor(reason: VideoFailure, message: string) {
    super(message);
    this.reason = reason;
  }
}

export type OpenedVideo = {
  width: number;
  height: number;
  duration: number;
  frameAt: (time: number) => Promise<ImageBitmap>;
  close: () => void;
};

export type OpenVideo = (file: Blob) => Promise<OpenedVideo>;

const OPENING_POSITION = 0.1;

export const PRESENTATION_START = 0;

export function presentedSpan(first: number, end: number): { start: number; duration: number } {
  const start = Math.max(PRESENTATION_START, first);
  return { start, duration: Math.max(0, end - start) };
}

export function openingTime(duration: number): number {
  return Number.isFinite(duration) && duration > 0 ? duration * OPENING_POSITION : 0;
}
