import type { TubeReply, TubeRequest } from "@features/tube/protocol";

import { createTubeRenderer } from "@features/tube/renderer";
import { offscreenSurface } from "@features/tube/surface";

type WorkerScope = {
  postMessage: (message: TubeReply) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<TubeRequest>) => void) => void;
};

const scope = globalThis as unknown as WorkerScope;

const handle = createTubeRenderer((reply) => scope.postMessage(reply), offscreenSurface);

scope.addEventListener("message", (event) => {
  void handle(event.data);
});
