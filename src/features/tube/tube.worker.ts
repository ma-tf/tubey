import type { TubeRequest } from "@features/tube/protocol";

import { createTubeRenderer } from "@features/tube/renderer";
import { offscreenSurface } from "@features/tube/surface";

const handle = createTubeRenderer((reply) => postMessage(reply), offscreenSurface);

addEventListener("message", (event: MessageEvent<TubeRequest>) => {
  void handle(event.data);
});
