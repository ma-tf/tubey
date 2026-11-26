import type { CrtReply, CrtRequest } from "@features/crt/protocol";

import { isCrtReply } from "@features/crt/protocol";
import { createCrtRenderer } from "@features/crt/renderer";
import { documentSurface } from "@features/crt/surface";

type Listener = (reply: CrtReply) => void;

type CrashListener = () => void;

export type Transport = {
  send: (request: CrtRequest) => void;
  attach: (canvas: HTMLCanvasElement) => void;
  listen: (listener: Listener, onCrash: CrashListener) => void;
  dispose: () => void;
};

function supportsWorkerRendering(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    "transferControlToOffscreen" in HTMLCanvasElement.prototype
  );
}

function workerTransport(): Transport {
  const worker = new Worker(new URL("./crt.worker.ts", import.meta.url), {
    type: "module",
  });
  return {
    send: (request) => worker.postMessage(request),
    attach: (canvas) => {
      const offscreen = canvas.transferControlToOffscreen();
      worker.postMessage({ type: "attach", canvas: offscreen } satisfies CrtRequest, [offscreen]);
    },
    listen: (listener, onCrash) => {
      worker.addEventListener("message", (event: MessageEvent<unknown>) => {
        if (isCrtReply(event.data)) listener(event.data);
      });
      worker.addEventListener("error", onCrash);
      worker.addEventListener("messageerror", onCrash);
    },
    dispose: () => worker.terminate(),
  };
}

function localTransport(): Transport {
  let listener: Listener | undefined;
  const handle = createCrtRenderer((reply) => listener?.(reply), documentSurface);
  return {
    send: (request) => void handle(request),
    attach: (canvas) => void handle({ type: "attach", canvas }),
    listen: (next) => {
      listener = next;
    },
    dispose: () => {
      listener = undefined;
    },
  };
}

export function createTransport(): Transport {
  return supportsWorkerRendering() ? workerTransport() : localTransport();
}
