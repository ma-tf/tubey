import type { CrtReply, CrtRequest } from "@features/crt/protocol";

import { createCrtRenderer } from "@features/crt/renderer";
import { offscreenSurface } from "@features/crt/surface";

type WorkerScope = {
  postMessage: (message: CrtReply) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<CrtRequest>) => void) => void;
};

const scope = globalThis as unknown as WorkerScope;

const handle = createCrtRenderer((reply) => scope.postMessage(reply), offscreenSurface);

scope.addEventListener("message", (event) => {
  void handle(event.data);
});
