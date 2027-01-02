import type { PoolRequest } from "@features/tube/render-pool";

import { createTriadGl } from "@features/tube/gl";
import { createFrameServer } from "@features/tube/render-pool";
import { decodeBitmap, offscreenSurface } from "@features/tube/surface";

const handle = createFrameServer({
  post: (reply, transfer) => postMessage(reply, { transfer }),
  createSurface: offscreenSurface,
  createGl: () => createTriadGl(offscreenSurface),
  decodeGrain: decodeBitmap,
  toFrame: (surface) => new VideoFrame(surface as OffscreenCanvas, { timestamp: 0 }),
});

addEventListener("message", (event: MessageEvent<PoolRequest>) => {
  void handle(event.data);
});
