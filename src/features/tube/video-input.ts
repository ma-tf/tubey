import type { VideoSample } from "mediabunny";

import { BlobSource, Input, MATROSKA, MP4, QTFF, WEBM } from "mediabunny";

const FORMATS = [MP4, QTFF, WEBM, MATROSKA];

export async function openVideoInput(file: Blob) {
  const input = new Input({ formats: FORMATS, source: new BlobSource(file) });
  try {
    if (!(await input.canRead()))
      throw new Error("The file is not an MP4, MOV, WebM or Matroska video");
    const [track] = await input.getVideoTracks();
    if (!track) throw new Error("The file has no video track");
    return { input, track };
  } catch (error) {
    input.dispose();
    throw error;
  }
}

export function framePainter(): (sample: VideoSample) => ImageBitmap {
  const surface = new OffscreenCanvas(1, 1);
  const context = surface.getContext("2d");
  if (!context) throw new Error("The frame could not be drawn");
  return (sample) => {
    if (surface.width !== sample.displayWidth) surface.width = sample.displayWidth;
    if (surface.height !== sample.displayHeight) surface.height = sample.displayHeight;
    sample.draw(context, 0, 0);
    return surface.transferToImageBitmap();
  };
}
