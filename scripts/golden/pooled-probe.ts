import type { ProbeReply, ProbeRequest } from "#golden/probe.ts";

import { installProbe, readCounters, sampledPixels, setFaults } from "#golden/probe.ts";

export type PooledProbeRequest = ProbeRequest | { probe: "frame" } | { probe: "samples" };

type Scope = {
  VideoFrame: typeof VideoFrame;
  postMessage: (message: ProbeReply, transfer?: Transferable[]) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<unknown>) => void) => void;
};

const scope = globalThis as unknown as Scope;

let handed: OffscreenCanvas | undefined;

scope.VideoFrame = new Proxy(VideoFrame, {
  construct(target, args: unknown[]) {
    if (args[0] instanceof OffscreenCanvas) handed = args[0];
    return Reflect.construct(target, args) as VideoFrame;
  },
});

function handedPixels(): ProbeReply {
  const context = handed?.getContext("2d", { willReadFrequently: true });
  if (!handed || !context) throw new Error("No Frame has been handed back");
  const { width, height } = handed;
  return { probe: "screen", width, height, data: context.getImageData(0, 0, width, height).data };
}

installProbe();

scope.addEventListener("message", (event) => {
  const data = event.data as { probe?: unknown } | null;
  if (typeof data?.probe !== "string") return;
  event.stopImmediatePropagation();
  const request = data as PooledProbeRequest;
  if (request.probe === "counters")
    return scope.postMessage({ probe: "counters", counters: readCounters() });
  if (request.probe === "frame" || request.probe === "samples") {
    const reply =
      request.probe === "frame"
        ? handedPixels()
        : ({ probe: "screen", ...sampledPixels() } satisfies ProbeReply);
    return scope.postMessage(reply, reply.probe === "screen" ? [reply.data.buffer] : []);
  }
  if (request.probe === "faults") setFaults(request.faults);
  return scope.postMessage({ probe: "ack" });
});
