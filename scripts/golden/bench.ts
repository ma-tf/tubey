import { ALL_STAGES } from "@features/tube/stages";

import type { Size } from "#golden/pipeline.ts";
import type { SourceName } from "#golden/sources.ts";

import {
  createClient,
  createGl,
  createSurface,
  decodeSource,
  encodeSurface,
  loadGrain,
  flush,
  renderDirect,
} from "#golden/pipeline.ts";
import { sourceBlob } from "#golden/sources.ts";

type Timings = Record<string, number>;

type Scenario = {
  source: SourceName;
  size: Size;
  mode: "screen" | "export";
  gl: boolean;
  heavy?: boolean;
};

type Gl = NonNullable<ReturnType<typeof createGl>>;

type Rig = { gl: Gl; context: WebGL2RenderingContext };

type Shot = { source: ImageBitmap; grain: ImageBitmap; rig: Rig | null; trace?: boolean };

const SCENARIOS: Record<string, Scenario> = {
  "screen-small": {
    source: "small",
    size: { width: 640, height: 480, unit: 1 },
    mode: "screen",
    gl: true,
  },
  "screen-photo": {
    source: "cat",
    size: { width: 1800, height: 1200, unit: 2 },
    mode: "screen",
    gl: true,
  },
  "export-3x": {
    source: "cat",
    size: { width: 3240, height: 2160, unit: 3.6 },
    mode: "export",
    gl: true,
  },
  "export-17mp": {
    source: "big",
    size: { width: 5700, height: 2970, unit: 3.6 },
    mode: "export",
    gl: true,
    heavy: true,
  },
  "screen-photo-cpu": {
    source: "cat",
    size: { width: 1800, height: 1200, unit: 2 },
    mode: "screen",
    gl: false,
  },
  "export-3x-cpu": {
    source: "cat",
    size: { width: 3240, height: 2160, unit: 3.6 },
    mode: "export",
    gl: false,
    heavy: true,
  },
};

const PASSES = ["glTriads", "glBlurAcross", "glBlurDown", "glComposite"];

const now = () => performance.now();

async function timed<Value>(work: () => Promise<Value> | Value): Promise<[Value, number]> {
  const started = now();
  const value = await work();
  return [value, now() - started];
}

function settle(context: WebGL2RenderingContext) {
  context.finish();
  context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, new Uint8Array(4));
}

function createRig(): Rig | null {
  let first: OffscreenCanvas | undefined;
  const gl = createGl((width, height) => {
    const surface = new OffscreenCanvas(width, height);
    first ??= surface;
    return surface;
  });
  const context = first?.getContext("webgl2");
  return gl && context ? { gl, context } : null;
}

function tracePasses(context: WebGL2RenderingContext, timings: Timings) {
  const draw = context.drawArrays.bind(context);
  const upload = context.texImage2D.bind(context) as (...args: unknown[]) => void;
  let last = now();
  let pass = 0;
  const lap = (name: string) => {
    settle(context);
    timings[name] = now() - last;
    last = now();
  };
  Object.assign(context, {
    drawArrays: (mode: number, start: number, count: number) => {
      draw(mode, start, count);
      lap(PASSES[pass] ?? "glExtra");
      pass += 1;
    },
    texImage2D: (...args: unknown[]) => {
      upload(...args);
      lap("glUpload");
    },
  });
  return () => {
    Reflect.deleteProperty(context, "drawArrays");
    Reflect.deleteProperty(context, "texImage2D");
  };
}

function markedTarget(mark: () => void): OffscreenCanvas {
  const target = new OffscreenCanvas(1, 1);
  const inherited = Object.getOwnPropertyDescriptor(OffscreenCanvas.prototype, "width");
  Object.defineProperty(target, "width", {
    configurable: true,
    get: () => inherited?.get?.call(target) as number,
    set: (value: number) => {
      mark();
      inherited?.set?.call(target, value);
    },
  });
  return target;
}

async function shoot(scenario: Scenario, shot: Shot): Promise<Timings> {
  const readback = scenario.mode === "export";
  const timings: Timings = {};
  const marks = { samples: 0, glStart: 0, glEnd: 0, glowStart: 0, painted: 0 };
  const target = markedTarget(() => {
    marks.painted ||= now();
  });
  const { rig } = shot;
  const gl = rig && {
    render: (...args: Parameters<Gl["render"]>) => {
      marks.glStart = now();
      const stop = shot.trace === true ? tracePasses(rig.context, timings) : undefined;
      const lit = rig.gl.render(...args);
      stop?.();
      settle(rig.context);
      marks.glEnd = now();
      return lit;
    },
    fits: rig.gl.fits,
  };
  const started = now();
  await renderDirect({
    source: shot.source,
    grain: shot.grain,
    size: scenario.size,
    readback,
    gl,
    stages: ALL_STAGES,
    target,
    isStale: () => {
      marks.samples ||= now();
      return false;
    },
    createSurface: (width, height) => {
      if (marks.samples !== 0) marks.glowStart ||= now();
      return createSurface(width, height);
    },
  });
  flush(target, readback);
  const finished = now();
  timings["samples"] = marks.samples - started;
  if (marks.glEnd !== 0) {
    timings["gl"] = marks.glEnd - marks.glStart;
    timings["composite"] = finished - marks.glEnd;
  } else {
    timings["cpuTriads"] = marks.glowStart - marks.samples;
    timings["cpuGlow"] = marks.painted - marks.glowStart;
    timings["composite"] = finished - marks.painted;
  }
  timings["render"] = finished - started;
  if (readback) timings["encodePng"] = (await timed(() => encodeSurface(target, "image/png")))[1];
  timings["total"] = timings["render"] + (timings["encodePng"] ?? 0);
  return timings;
}

const WARM_WAIT = 3000;

async function viaWorker(
  scenario: Scenario,
  blob: Blob,
  rounds: number,
  warm = false,
): Promise<Timings[]> {
  const client = createClient("bench");
  const runs: Timings[] = [];
  client.attach();
  try {
    if (warm) {
      client.send({ type: "warm" });
      await new Promise((resolve) => setTimeout(resolve, WARM_WAIT));
    }
    for (let round = 0; round < rounds; round += 1) {
      const job = round * 2 + 1;
      const [, load] = await timed(() => {
        client.send({ type: "load", job, file: blob });
        return client.reply(job);
      });
      const [reply, draw] = await timed(async () => {
        if (scenario.mode === "screen")
          client.send({ type: "render", job: job + 1, size: scenario.size, stages: ALL_STAGES });
        else
          client.send({
            type: "export",
            job: job + 1,
            size: scenario.size,
            format: "image/png",
            stages: ALL_STAGES,
          });
        const answer = await client.reply(job + 1);
        if (scenario.mode === "screen") await client.settle();
        return answer;
      });
      if (reply.type === "failed") throw new Error(reply.message);
      runs.push({ load, draw, total: load + draw });
    }
  } finally {
    client.dispose();
  }
  return runs;
}

async function repeated(count: number, run: () => Promise<Timings>): Promise<Timings[]> {
  const runs: Timings[] = [];
  for (let index = 0; index < count; index += 1) runs.push(await run());
  return runs;
}

export async function runBench(name: string, iterations: number) {
  const scenario = SCENARIOS[name];
  if (!scenario) throw new Error(`No scenario ${name}`);
  const rounds = scenario.heavy === true ? Math.min(3, iterations) : iterations;
  const blob = await sourceBlob(scenario.source);
  const [source, decode] = await timed(() => decodeSource(blob));
  const [grain, grainLoad] = await timed(loadGrain);
  const [rig, glInit] = await timed(() => (scenario.gl ? createRig() : null));
  if (scenario.gl && !rig) throw new Error("WebGL2 did not initialise");
  const first = await shoot(scenario, { source, grain, rig });
  const cold: Timings = { decode, grain: grainLoad, glInit, ...first };
  cold["total"] = (first["total"] ?? 0) + decode + grainLoad + glInit;
  const fresh = await repeated(rounds, async () => {
    const bitmap = await decodeSource(blob);
    const timings = await shoot(scenario, { source: bitmap, grain, rig });
    bitmap.close();
    return timings;
  });
  const repeat = await repeated(scenario.heavy === true ? 1 : rounds, () =>
    shoot(scenario, { source, grain, rig }),
  );
  const used = "gl" in first;
  const passes = used
    ? await repeated(Math.min(3, rounds), async () => {
        const bitmap = await decodeSource(blob);
        const timings = await shoot(scenario, { source: bitmap, grain, rig, trace: true });
        bitmap.close();
        return timings;
      })
    : [];
  const heavy = scenario.heavy === true;
  const worker = scenario.gl
    ? await viaWorker(scenario, blob, heavy ? 2 : Math.min(rounds, 3) + 1)
    : [];
  const warmed = scenario.gl && !heavy ? await viaWorker(scenario, blob, 1, true) : [];
  return {
    source: scenario.source,
    size: scenario.size,
    mode: scenario.mode,
    path: used ? "gl" : "cpu",
    cold,
    fresh,
    repeat,
    passes,
    workerCold: worker[0] ?? {},
    workerWarm: warmed[0] ?? {},
    worker: worker.slice(1),
  };
}

export const SCENARIO_NAMES = Object.keys(SCENARIOS);
