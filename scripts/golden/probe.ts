export type Counters = { glDraws: number; arcs: number; imagePuts: number; filterGlows: number };

export type Faults = { gl?: boolean; filter?: boolean; grain?: boolean };

export type PathName = "gl" | "gl-no-glow" | "cached" | "cpu" | "cpu-no-glow" | "cpu-scaled";

export type ProbeRequest =
  | { probe: "faults"; faults: Faults }
  | { probe: "counters" }
  | { probe: "screen" }
  | { probe: "settle" };

export type ProbeReply =
  | { probe: "ack" }
  | { probe: "counters"; counters: Counters }
  | { probe: "screen"; width: number; height: number; data: Uint8ClampedArray };

type Method = (this: unknown, ...args: unknown[]) => unknown;

type Prototype = Record<string, Method | undefined>;

const scope = globalThis as unknown as Record<string, { prototype: Prototype } | undefined>;
const CONTEXTS = ["CanvasRenderingContext2D", "OffscreenCanvasRenderingContext2D"];
const CANVASES = ["HTMLCanvasElement", "OffscreenCanvas"];

const counters: Counters = { glDraws: 0, arcs: 0, imagePuts: 0, filterGlows: 0 };
const faults: Faults = {};
const filters = new Map<Prototype, PropertyDescriptor>();
let sampled: OffscreenCanvas | undefined;

export function sampledPixels() {
  const context = sampled?.getContext("2d", { willReadFrequently: true });
  if (!sampled || !context) throw new Error("No samples have been given to WebGL");
  const { width, height } = sampled;
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

function intercept(
  owner: string,
  name: string,
  around: (call: () => unknown, args: unknown[]) => unknown,
) {
  const prototype = scope[owner]?.prototype;
  const original = prototype?.[name];
  if (!prototype || !original) return;
  prototype[name] = function intercepted(...args) {
    return around(() => original.apply(this, args), args);
  };
}

function countFilter(owner: string) {
  const prototype = scope[owner]?.prototype;
  const original = prototype && Object.getOwnPropertyDescriptor(prototype, "filter");
  if (!prototype || !original?.get || !original.set) return;
  const counted: PropertyDescriptor = {
    configurable: true,
    enumerable: true,
    get() {
      return original.get?.call(this) as unknown;
    },
    set(value: unknown) {
      if (String(value).includes("contrast")) counters.filterGlows += 1;
      original.set?.call(this, value);
    },
  };
  filters.set(prototype, counted);
  Object.defineProperty(prototype, "filter", counted);
}

function applyFilterFault(hidden: boolean) {
  for (const [prototype, descriptor] of filters) {
    if (hidden) delete prototype["filter"];
    else Object.defineProperty(prototype, "filter", descriptor);
  }
}

export function setFaults(next: Faults) {
  faults.gl = next.gl === true;
  faults.grain = next.grain === true;
  faults.filter = next.filter === true;
  applyFilterFault(faults.filter);
}

export function readCounters(): Counters {
  return { ...counters };
}

export function countersSince(before: Counters, after: Counters): Counters {
  return {
    glDraws: after.glDraws - before.glDraws,
    arcs: after.arcs - before.arcs,
    imagePuts: after.imagePuts - before.imagePuts,
    filterGlows: after.filterGlows - before.filterGlows,
  };
}

export function observedPath(used: Counters): PathName | "unknown" {
  const { glDraws, arcs, imagePuts, filterGlows } = used;
  if (glDraws === 4 && arcs === 0 && imagePuts === 0 && filterGlows === 0) return "gl";
  if (glDraws === 2 && arcs === 0 && imagePuts === 0 && filterGlows === 0) return "gl-no-glow";
  if (glDraws === 0 && arcs === 0 && imagePuts === 0 && filterGlows === 0) return "cached";
  if (glDraws === 0 && arcs > 0 && imagePuts === 0 && filterGlows === 0) return "cpu-no-glow";
  if (glDraws === 0 && imagePuts === 0 && filterGlows === 1) return "cpu";
  if (glDraws === 0 && imagePuts === 1 && filterGlows === 0) return "cpu-scaled";
  return "unknown";
}

export function installProbe() {
  intercept("WebGL2RenderingContext", "drawArrays", (call) => {
    counters.glDraws += 1;
    return call();
  });
  intercept("WebGL2RenderingContext", "texImage2D", (call, args) => {
    const from = args.at(-1);
    if (from instanceof OffscreenCanvas) sampled = from;
    return call();
  });
  for (const owner of CONTEXTS) {
    intercept(owner, "arc", (call) => {
      counters.arcs += 1;
      return call();
    });
    intercept(owner, "putImageData", (call) => {
      counters.imagePuts += 1;
      return call();
    });
    countFilter(owner);
  }
  for (const owner of CANVASES)
    intercept(owner, "getContext", (call, args) =>
      faults.gl === true && args[0] === "webgl2" ? null : call(),
    );
  const fetched = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (faults.grain === true && url.includes("grain"))
      return Promise.reject(new TypeError("The grain is unavailable"));
    return fetched(input, init);
  };
}
