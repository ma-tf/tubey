import type { PoolReply, PoolRequest } from "@features/tube/render-pool";

import { ALL_STAGES } from "@features/tube/stages";

import type { Case, Step } from "#golden/cases.ts";
import type { Client, Pixels } from "#golden/pipeline.ts";
import type { PooledProbeRequest } from "#golden/pooled-probe.ts";
import type { Counters, PathName, ProbeReply } from "#golden/probe.ts";

import { runBench, SCENARIO_NAMES } from "#golden/bench.ts";
import { CASES } from "#golden/cases.ts";
import {
  copyPixels,
  createClient,
  decodeSource,
  encodeSurface,
  loadGrain,
  loadGrainFile,
  pageGl,
  readPixels,
  renderDirect,
  triadsDirect,
  withoutStages,
} from "#golden/pipeline.ts";
import {
  countersSince,
  installProbe,
  observedPath,
  readCounters,
  sampledPixels,
  setFaults,
} from "#golden/probe.ts";
import { sourceBlob } from "#golden/sources.ts";

type Capture = {
  id: string;
  kind: "rgba" | "png" | "bytes";
  width: number;
  height: number;
  path?: string;
};

type Keep = (capture: Capture, body: ArrayBuffer | Blob) => Promise<void>;

type Kind = Case["kind"];

type Runner<Name extends Kind> = (
  entry: Extract<Case, { kind: Name }>,
  keep: Keep,
) => Promise<void>;

const bench = new URLSearchParams(location.search).has("bench");

function environment() {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext("webgl2");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  const details = {
    userAgent: navigator.userAgent,
    webgl2: gl !== null,
    renderer: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "none",
    maxTextureSize: gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) : 0,
    devicePixelRatio,
    canvasFilter: "filter" in OffscreenCanvasRenderingContext2D.prototype,
  };
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return details;
}

async function upload(capture: Capture, body: ArrayBuffer | Blob) {
  const query = new URLSearchParams({
    id: capture.id,
    kind: capture.kind,
    width: String(capture.width),
    height: String(capture.height),
  });
  const response = await fetch(`/__golden/upload?${query.toString()}`, { method: "POST", body });
  if (!response.ok) throw new Error(`Upload of ${capture.id} failed: ${await response.text()}`);
}

function keepPixels(keep: Keep, id: string, pixels: Pixels, path?: string) {
  const { width, height } = pixels;
  const body = pixels.data.buffer as ArrayBuffer;
  return keep({ id, kind: "rgba", width, height, ...(path ? { path } : {}) }, body);
}

function expectPath(id: string, expected: PathName, used: Counters) {
  const observed = observedPath(used);
  if (observed !== expected)
    throw new Error(
      `${id} was meant to take the ${expected} path but took ${observed}: ${JSON.stringify(used)}`,
    );
}

async function expectFailure(id: string, expected: string, work: Promise<unknown>) {
  const outcome = await work.then(
    () => "it rendered",
    (error: unknown) => String(error),
  );
  if (!outcome.includes(expected))
    throw new Error(`${id} was meant to fail with "${expected}" but ${outcome}`);
}

async function decoded(name: Parameters<typeof sourceBlob>[0]): Promise<ImageBitmap> {
  return decodeSource(await sourceBlob(name));
}

const runSource: Runner<"source"> = async (entry, keep) => {
  const bitmap = await decoded(entry.source);
  await keepPixels(keep, entry.id, copyPixels(bitmap));
  bitmap.close();
};

const runDirect: Runner<"direct"> = async (entry, keep) => {
  const source = await decoded(entry.source);
  const grain = entry.grain ? await loadGrain() : undefined;
  const readback = entry.mode === "export";
  const gl = entry.gl ? pageGl() : null;
  setFaults(entry.faults ?? {});
  const before = readCounters();
  const rendering = renderDirect({
    source,
    grain,
    size: entry.size,
    readback,
    gl,
    stages: withoutStages(entry.without ?? []),
    ...(entry.grainSeed !== undefined && { grainSeed: entry.grainSeed }),
  });
  if (entry.fails !== undefined) return expectFailure(entry.id, entry.fails, rendering);
  const target = await rendering;
  expectPath(entry.id, entry.path, countersSince(before, readCounters()));
  await keepPixels(keep, entry.id, readPixels(target, readback), entry.path);
  source.close();
};

const runTriads: Runner<"triads"> = async (entry, keep) => {
  const source = await decoded(entry.source);
  const grain = entry.grain ? await loadGrain() : undefined;
  const before = readCounters();
  const pixels = await triadsDirect({ ...entry, source, grain });
  expectPath(entry.id, entry.path, countersSince(before, readCounters()));
  await keepPixels(keep, entry.id, pixels, entry.path);
  source.close();
};

const runEncode: Runner<"encode"> = async (entry, keep) => {
  const source = await decoded(entry.source);
  const options = { source, grain: await loadGrain(), size: entry.size, readback: true };
  const target = await renderDirect({ ...options, gl: pageGl(), stages: ALL_STAGES });
  const blob = await encodeSurface(target, entry.format);
  if (!blob) throw new Error(`${entry.format} could not be encoded`);
  await keep({ id: entry.id, kind: "bytes", width: target.width, height: target.height }, blob);
  source.close();
};

type PooledReply = PoolReply | ProbeReply;

function pooledWorker() {
  const worker = new Worker(new URL("./pooled.worker.ts", import.meta.url), { type: "module" });
  const ask = (request: PoolRequest | PooledProbeRequest, transfer: Transferable[] = []) =>
    new Promise<PooledReply>((resolve, reject) => {
      worker.addEventListener("message", (event) => resolve(event.data as PooledReply), {
        once: true,
      });
      worker.addEventListener("error", (event) => reject(new Error(`Worker: ${event.message}`)), {
        once: true,
      });
      worker.postMessage(request, transfer);
    });
  const counters = async () => {
    const reply = await ask({ probe: "counters" });
    if (!("probe" in reply) || reply.probe !== "counters")
      throw new Error("The render worker did not return its counters");
    return reply.counters;
  };
  const handed = async () => {
    const reply = await ask({ probe: "frame" });
    if (!("probe" in reply) || reply.probe !== "screen")
      throw new Error("The render worker did not return the Frame it drew");
    return reply;
  };
  const pixels = async (probe: "frame" | "samples") => {
    const reply = await ask({ probe });
    if (!("probe" in reply) || reply.probe !== "screen")
      throw new Error(`The render worker did not return its ${probe}`);
    return reply;
  };
  return { ask, counters, handed, pixels, stop: () => worker.terminate() };
}

async function frameBytes(frame: VideoFrame): Promise<Uint8Array> {
  const bytes = new Uint8Array(frame.displayWidth * frame.displayHeight * 4);
  await frame.copyTo(bytes, { format: "RGBA" });
  frame.close();
  return bytes;
}

function sameBytes(one: Uint8Array | Uint8ClampedArray, other: Uint8Array | Uint8ClampedArray) {
  return one.length === other.length && one.every((byte, index) => byte === other[index]);
}

async function expectSameAsInThread(
  entry: Extract<Case, { kind: "pooled" }>,
  pooled: { frame: VideoFrame; target: Pixels },
) {
  const target = await renderDirect({
    source: await decoded(entry.source),
    grain: await loadGrain(),
    size: entry.size,
    readback: true,
    gl: entry.gl ? pageGl() : null,
    stages: ALL_STAGES,
    ...(entry.grainSeed !== undefined && { grainSeed: entry.grainSeed }),
  });
  const own = await frameBytes(new VideoFrame(target as OffscreenCanvas, { timestamp: 0 }));
  if (!sameBytes(own, await frameBytes(pooled.frame)))
    throw new Error(`${entry.id}: the Frame from the render worker is not the in-thread Frame`);
  if (!sameBytes(readPixels(target, true).data, pooled.target.data))
    throw new Error(`${entry.id}: the render worker's canvas is not the in-thread canvas`);
}

const runPooled: Runner<"pooled"> = async (entry, keep) => {
  const source = await decoded(entry.source);
  const { ask, counters, handed, stop } = pooledWorker();
  try {
    await ask({ probe: "faults", faults: { gl: !entry.gl } });
    const ready = await ask({ type: "start", grain: await loadGrainFile() });
    if (!("type" in ready) || ready.type !== "ready" || ready.webgl !== entry.gl)
      throw new Error(`${entry.id} did not start as expected: ${JSON.stringify(ready)}`);
    const before = await counters();
    const reply = await ask(
      {
        type: "frame",
        id: 1,
        picture: source,
        size: entry.size,
        stages: ALL_STAGES,
        grainSeed: entry.grainSeed,
      },
      [source],
    );
    if (!("type" in reply) || reply.type !== "frame")
      throw new Error(`${entry.id}: ${JSON.stringify(reply)}`);
    expectPath(entry.id, entry.path, countersSince(before, await counters()));
    const target = await handed();
    await expectSameAsInThread(entry, { frame: reply.frame, target });
    await keepPixels(keep, entry.id, target, entry.path);
  } finally {
    stop();
  }
};

const runSeeds: Runner<"seeds"> = async (entry) => {
  const { ask, pixels, stop } = pooledWorker();
  const differing: string[] = [];
  try {
    const ready = await ask({ type: "start", grain: await loadGrainFile() });
    if (!("type" in ready) || ready.type !== "ready" || !ready.webgl)
      throw new Error(`${entry.id} did not start as expected: ${JSON.stringify(ready)}`);
    const frame = { size: entry.size, stages: ALL_STAGES };
    for (const grainSeed of entry.seeds) {
      const picture = await decoded(entry.source);
      const reply = await ask({ type: "frame", id: grainSeed, picture, ...frame, grainSeed }, [
        picture,
      ]);
      if (!("type" in reply) || reply.type !== "frame")
        throw new Error(`${entry.id} seed ${grainSeed}: ${JSON.stringify(reply)}`);
      const theirs = {
        frame: await frameBytes(reply.frame),
        samples: (await pixels("samples")).data,
        canvas: (await pixels("frame")).data,
      };
      const target = await renderDirect({
        source: await decoded(entry.source),
        grain: await loadGrain(),
        ...frame,
        readback: true,
        gl: pageGl(),
        grainSeed,
      });
      const own = {
        frame: await frameBytes(new VideoFrame(target as OffscreenCanvas, { timestamp: 0 })),
        samples: sampledPixels().data,
        canvas: readPixels(target, true).data,
      };
      const parts = (["samples", "canvas", "frame"] as const).filter(
        (part) => !sameBytes(own[part], theirs[part]),
      );
      if (parts.length > 0) differing.push(`seed ${grainSeed} (${parts.join(", ")})`);
    }
  } finally {
    stop();
  }
  if (differing.length > 0)
    throw new Error(
      `the render worker and the in-thread renderer disagree at ${differing.join("; ")}`,
    );
};

async function load(client: Client, job: number, step: Extract<Step, { do: "load" }>) {
  client.send({ type: "load", job, file: await sourceBlob(step.source) });
  const reply = await client.reply(job);
  if (reply.type !== "loaded") throw new Error(`Loading ${step.source}: ${JSON.stringify(reply)}`);
}

async function draw(
  client: Client,
  job: number,
  id: string,
  step: Exclude<Step, { do: "load" | "warm" }>,
  keep: Keep,
) {
  const before = await client.counters();
  if (step.do === "render")
    client.send({ type: "render", job, size: step.size, stages: ALL_STAGES });
  else
    client.send({ type: "export", job, size: step.size, format: "image/png", stages: ALL_STAGES });
  const reply = await client.reply(job);
  const after = await client.counters();
  if (step.path) {
    if (!before || !after) throw new Error(`${id} expects a path but the client has no probe`);
    expectPath(id, step.path, countersSince(before, after));
  }
  const path = step.path ? { path: step.path } : {};
  if (reply.type === "rendered") return keepPixels(keep, id, await client.screen(), step.path);
  if (reply.type !== "exported") throw new Error(`${id}: ${JSON.stringify(reply)}`);
  return keep({ id, kind: "png", ...step.size, ...path }, reply.blob);
}

const runProtocol: Runner<"protocol"> = async (entry, keep) => {
  const client = createClient(entry.client);
  try {
    if (entry.faults) await client.faults(entry.faults);
    client.attach();
    let job = 0;
    for (const step of entry.steps) {
      job += 1;
      if (step.do === "warm") client.send({ type: "warm" });
      else if (step.do === "load") await load(client, job, step);
      else await draw(client, job, `${entry.captures ?? entry.id}/${step.name}`, step, keep);
    }
  } finally {
    client.dispose();
  }
};

const RUNNERS: { [Name in Kind]: Runner<Name> } = {
  source: runSource,
  direct: runDirect,
  triads: runTriads,
  encode: runEncode,
  pooled: runPooled,
  seeds: runSeeds,
  protocol: runProtocol,
};

async function run(id: string) {
  const entry = CASES.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`Unknown case ${id}`);
  const captures: Capture[] = [];
  const started = performance.now();
  const runner = RUNNERS[entry.kind] as Runner<Kind>;
  try {
    await runner(entry, async (capture, body) => {
      await upload(capture, body);
      captures.push(capture);
    });
  } finally {
    setFaults({});
  }
  return { captures, ms: performance.now() - started };
}

function twins(entry: Case): [string, string][] {
  if (entry.kind === "pooled") return [[entry.id, entry.sameAs]];
  if (entry.kind !== "protocol") return [];
  return entry.steps.flatMap((step): [string, string][] =>
    step.do !== "load" && step.do !== "warm" && step.sameAs
      ? [[`${entry.captures ?? entry.id}/${step.name}`, step.sameAs]]
      : [],
  );
}

function list() {
  return CASES.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    slow: entry.slow === true,
    twins: twins(entry),
  }));
}

if (!bench) installProbe();

Object.assign(globalThis, {
  golden: { environment, list, run, bench: runBench, scenarios: SCENARIO_NAMES },
});
