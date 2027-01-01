import type { TubeReply, TubeRequest } from "@features/tube/protocol";

import { isTubeReply } from "@features/tube/protocol";
import { createTubeRenderer } from "@features/tube/renderer";
import { documentSurface } from "@features/tube/surface";

type Listener = (reply: TubeReply) => void;

export type Transport = {
  send: (request: TubeRequest) => void;
  attach: (canvas: HTMLCanvasElement, untreated?: HTMLCanvasElement) => void;
  dispose: () => void;
};

function supportsWorkerRendering(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    "transferControlToOffscreen" in HTMLCanvasElement.prototype
  );
}

function workerTransport(onReply: Listener, onCrash: () => void): Transport {
  const worker = new Worker(new URL("./tube.worker.ts", import.meta.url), {
    type: "module",
  });
  worker.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (isTubeReply(event.data)) onReply(event.data);
  });
  worker.addEventListener("error", onCrash);
  worker.addEventListener("messageerror", onCrash);
  return {
    send: (request) => worker.postMessage(request),
    attach: (canvas, untreated) => {
      const offscreen = canvas.transferControlToOffscreen();
      const untreatedOffscreen = untreated?.transferControlToOffscreen();
      worker.postMessage(
        {
          type: "attach",
          canvas: offscreen,
          ...(untreatedOffscreen && { untreated: untreatedOffscreen }),
        } satisfies TubeRequest,
        untreatedOffscreen ? [offscreen, untreatedOffscreen] : [offscreen],
      );
    },
    dispose: () => worker.terminate(),
  };
}

function localTransport(onReply: Listener): Transport {
  let listener: Listener | undefined = onReply;
  const handle = createTubeRenderer((reply) => listener?.(reply), documentSurface);
  return {
    send: (request) => void handle(request),
    attach: (canvas, untreated) =>
      void handle({ type: "attach", canvas, ...(untreated && { untreated }) }),
    dispose: () => {
      listener = undefined;
    },
  };
}

export function createTransport(onReply: Listener, onCrash: () => void): Transport {
  return supportsWorkerRendering() ? workerTransport(onReply, onCrash) : localTransport(onReply);
}
