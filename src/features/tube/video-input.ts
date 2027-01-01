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
