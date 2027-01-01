import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { GlMode } from "#golden/chromium.ts";

import { chromiumFlags, launchChromium } from "#golden/chromium.ts";
import { startServer } from "#golden/server.ts";

export type BenchOptions = { gl: GlMode[]; filter: string; iterations: number; save: boolean };

type Timings = Record<string, number>;

type Raw = {
  source: string;
  size: { width: number; height: number; unit: number };
  mode: string;
  path: string;
  cold: Timings;
  fresh: Timings[];
  repeat: Timings[];
  passes: Timings[];
  workerCold: Timings;
  workerWarm?: Timings;
  worker: Timings[];
};

type Summary = { median: Timings; min: Timings; runs: number };

type Result = Omit<Raw, "fresh" | "repeat" | "passes" | "worker"> & {
  fresh: Summary;
  repeat: Summary;
  passes: Summary;
  worker: Summary;
};

type Report = {
  commit: string;
  chromium: string;
  renderer: string;
  flags: string[];
  scenarios: Record<string, Result>;
};

type Baseline = Partial<Record<GlMode, Report>>;

const HERE = import.meta.dirname;
const BASELINE = join(HERE, "baseline.json");
const LATEST = join(HERE, ".bench/latest.json");
const SOFTWARE = /swiftshader|llvmpipe|softpipe/i;
const BENCH_TIMEOUT = 900_000;

const round = (value: number) => Math.round(value * 10) / 10;

function median(values: number[]): number {
  const ordered = values.toSorted((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  const upper = ordered[middle] ?? 0;
  return ordered.length % 2 === 1 ? upper : ((ordered[middle - 1] ?? upper) + upper) / 2;
}

function summarise(runs: Timings[]): Summary {
  const names = Object.keys(runs[0] ?? {});
  const column = (name: string) => runs.map((run) => run[name] ?? 0);
  return {
    median: Object.fromEntries(names.map((name) => [name, round(median(column(name)))])),
    min: Object.fromEntries(names.map((name) => [name, round(Math.min(...column(name)))])),
    runs: runs.length,
  };
}

function rounded(timings: Timings): Timings {
  return Object.fromEntries(Object.entries(timings).map(([name, value]) => [name, round(value)]));
}

function commit(): string {
  const run = (...args: string[]) => execFileSync("git", args, { cwd: HERE }).toString().trim();
  return `${run("rev-parse", "--short", "HEAD")}${run("status", "--porcelain", "src") ? "+dirty" : ""}`;
}

function cell(value: number | undefined): string {
  return (value === undefined ? "-" : value.toFixed(1)).padStart(10);
}

function printResult(name: string, result: Result, before: Result | undefined) {
  const { size, cold, fresh, repeat, passes, worker, workerCold } = result;
  console.log(
    `\n${name}: ${result.source} to ${size.width}x${size.height} (${result.mode}, ${result.path} path), ms`,
  );
  console.log(
    `  ${"phase".padEnd(14)}${["cold", "fresh med", "fresh min", "repeat med", "repeat min"].map((title) => title.padStart(10)).join(" ")}`,
  );
  for (const phase of Object.keys(cold))
    console.log(
      `  ${phase.padEnd(14)}${[cold[phase], fresh.median[phase], fresh.min[phase], repeat.median[phase], repeat.min[phase]].map(cell).join(" ")}`,
    );
  for (const phase of Object.keys(passes.median).filter(
    (key) => key.startsWith("gl") && key !== "gl",
  ))
    console.log(
      `  ${phase.padEnd(14)}${cell(undefined)} ${cell(passes.median[phase])} ${cell(passes.min[phase])}`,
    );
  if (workerCold["draw"] !== undefined)
    console.log(
      `  worker: first load ${cell(workerCold["load"]).trim()} + draw ${cell(workerCold["draw"]).trim()}; then load ${cell(worker.median["load"]).trim()} + draw median ${cell(worker.median["draw"]).trim()}, min ${cell(worker.min["draw"]).trim()}`,
    );
  const warmed = result.workerWarm;
  if (warmed?.["draw"] !== undefined)
    console.log(
      `  worker after warm: first load ${cell(warmed["load"]).trim()} + draw ${cell(warmed["draw"]).trim()}`,
    );
  const was = before?.fresh.median["total"];
  const is = fresh.median["total"];
  if (was && is)
    console.log(`  against the baseline: ${was} ms to ${is} ms, ${(was / is).toFixed(2)}x`);
}

async function scenario(gl: GlMode, url: string, name: string, iterations: number) {
  const browser = await launchChromium(gl);
  try {
    const page = await browser.open(`${url}?bench`);
    page.onLog(
      (line) =>
        /^\[vite\]|GPU stall due to ReadPixels/.test(line) || console.log(`  [page] ${line}`),
    );
    for (
      let attempt = 0;
      (await page.evaluate("typeof globalThis.golden")) !== "object";
      attempt += 1
    ) {
      if (attempt > 300) throw new Error("The harness page did not load");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const seen = await page.evaluate<{ renderer: string }>("globalThis.golden.environment()");
    const names = await page.evaluate<string[]>("globalThis.golden.scenarios");
    if (name === "")
      return { version: browser.version, renderer: seen.renderer, names, raw: undefined };
    const work = page.evaluate<Raw>(
      `globalThis.golden.bench(${JSON.stringify(name)}, ${iterations})`,
    );
    const timer = setTimeout(() => void browser.close(), BENCH_TIMEOUT);
    const raw = await work.finally(() => clearTimeout(timer));
    return { version: browser.version, renderer: seen.renderer, names, raw };
  } finally {
    await browser.close();
  }
}

async function benchOn(gl: GlMode, url: string, options: BenchOptions, baseline: Baseline) {
  const probe = await scenario(gl, url, "", 0);
  console.log(`\n== ${gl}: ${probe.version}, ${probe.renderer}`);
  if (gl === "gpu" && (probe.renderer === "none" || SOFTWARE.test(probe.renderer))) {
    console.log("No hardware WebGL2 in headless Chromium here, so the GPU run is skipped.");
    return undefined;
  }
  const report: Report = {
    commit: commit(),
    chromium: probe.version,
    renderer: probe.renderer,
    flags: chromiumFlags(gl),
    scenarios: {},
  };
  for (const name of probe.names.filter((candidate) => candidate.includes(options.filter))) {
    const { raw } = await scenario(gl, url, name, options.iterations);
    if (!raw) continue;
    const result: Result = {
      ...raw,
      cold: rounded(raw.cold),
      workerCold: rounded(raw.workerCold),
      workerWarm: rounded(raw.workerWarm ?? {}),
      fresh: summarise(raw.fresh),
      repeat: summarise(raw.repeat),
      passes: summarise(raw.passes),
      worker: summarise(raw.worker),
    };
    report.scenarios[name] = result;
    printResult(name, result, baseline[gl]?.scenarios[name]);
  }
  return report;
}

function merged(baseline: Baseline, latest: Baseline): Baseline {
  const entries = Object.entries(latest) as [GlMode, Report][];
  const joined = entries.map(([gl, report]): [GlMode, Report] => [
    gl,
    { ...report, scenarios: { ...baseline[gl]?.scenarios, ...report.scenarios } },
  ]);
  return { ...baseline, ...Object.fromEntries(joined) };
}

export async function benchmark(options: BenchOptions): Promise<number> {
  const baseline = existsSync(BASELINE)
    ? (JSON.parse(readFileSync(BASELINE, "utf8")) as Baseline)
    : {};
  const latest: Baseline = {};
  const server = await startServer(() => undefined);
  try {
    for (const gl of options.gl) {
      const report = await benchOn(gl, server.url, options, baseline);
      if (report) latest[gl] = report;
    }
  } finally {
    await server.close();
  }
  mkdirSync(dirname(LATEST), { recursive: true });
  writeFileSync(LATEST, `${JSON.stringify(latest, null, 2)}\n`);
  if (options.save)
    writeFileSync(BASELINE, `${JSON.stringify(merged(baseline, latest), null, 2)}\n`);
  console.log(`\nWrote ${options.save ? BASELINE : LATEST}`);
  return 0;
}
