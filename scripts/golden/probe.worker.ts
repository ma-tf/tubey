import type { ProbeReply, ProbeRequest } from "#golden/probe.ts";

import { installProbe, readCounters, setFaults } from "#golden/probe.ts";
import "@features/tube/tube.worker";

type Scope = {
  name?: string;
  postMessage: (message: ProbeReply, transfer?: Transferable[]) => void;
  addEventListener: (type: "message", listener: (event: MessageEvent<unknown>) => void) => void;
};

const scope = globalThis as unknown as Scope;

let attached: OffscreenCanvas | undefined;

function readScreen(): ProbeReply {
  const context = attached?.getContext("2d");
  if (!attached || !context) throw new Error("No canvas is attached");
  const { width, height } = attached;
  const { data } = context.getImageData(0, 0, width, height);
  return { probe: "screen", width, height, data };
}

function answer(request: ProbeRequest) {
  if (request.probe === "counters")
    return scope.postMessage({ probe: "counters", counters: readCounters() });
  if (request.probe === "screen") {
    const reply = readScreen();
    return scope.postMessage(reply, reply.probe === "screen" ? [reply.data.buffer] : []);
  }
  if (request.probe === "settle") attached?.getContext("2d")?.getImageData(0, 0, 1, 1);
  else setFaults(request.faults);
  return scope.postMessage({ probe: "ack" });
}

if (scope.name !== "bench") installProbe();

scope.addEventListener("message", (event) => {
  const data = event.data as { probe?: unknown; type?: unknown; canvas?: unknown } | null;
  if (data?.type === "attach" && data.canvas instanceof OffscreenCanvas) attached = data.canvas;
  if (typeof data?.probe !== "string") return;
  event.stopImmediatePropagation();
  answer(data as ProbeRequest);
});
