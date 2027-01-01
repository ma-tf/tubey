import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

import type { Browser, GlMode, Page } from "#golden/chromium.ts";
import type { Image } from "#golden/png.ts";
import type { Upload } from "#golden/server.ts";

import { benchmark } from "#golden/bench-cli.ts";
import { chromiumFlags, launchChromium } from "#golden/chromium.ts";
import { compareImages, describeDifference, differenceImage } from "#golden/compare.ts";
import { decodePng, encodePng } from "#golden/png.ts";
import { assetBytes, startServer } from "#golden/server.ts";

type Entry = {
  width: number;
  height: number;
  sha256?: string;
  pngSha256?: string;
  bytesSha256?: string;
  bytes?: number;
  path?: string;
};

type Environment = {
  chromium: string;
  renderer: string;
  maxTextureSize: number;
  webgl2: boolean;
  canvasFilter: boolean;
  userAgent: string;
  devicePixelRatio: number;
  flags: string[];
};

type Manifest = { environment: Environment; captures: Record<string, Entry> };

type Listed = { id: string; kind: string; slow: boolean; twins: [string, string][] };

type Ran = { captures: { id: string; path?: string }[]; ms: number };

type Options = { mode: string; filter: string; slow: boolean; anyEnvironment: boolean; gl: GlMode };

const HERE = import.meta.dirname;
const MANIFEST = join(HERE, "manifest.json");
const REFERENCES = join(HERE, ".references");
const FAILURES = join(HERE, ".failures");
const ASSETS = [
  "src/assets/grain.avif",
  "src/assets/examples/cat-original.avif",
  "src/assets/examples/wikipetan-original.avif",
  "src/assets/examples/newyear-original.avif",
];
const CASE_TIMEOUT = 300_000;
const PINNED: (keyof Environment)[] = ["chromium", "renderer", "maxTextureSize", "canvasFilter"];

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function writeImage(directory: string, id: string, suffix: string, image: Image) {
  const file = join(directory, `${id}${suffix}.png`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, encodePng(image));
  return file;
}

function readManifest(): Manifest | undefined {
  if (!existsSync(MANIFEST)) return undefined;
  return JSON.parse(readFileSync(MANIFEST, "utf8")) as Manifest;
}

function sorted<Value>(record: Record<string, Value>): Record<string, Value> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));
}

function measure(upload: Upload): { entry: Entry; image?: Image } {
  const { width, height, bytes } = upload;
  if (upload.kind === "bytes")
    return { entry: { width, height, bytesSha256: sha256(bytes), bytes: bytes.length } };
  if (upload.kind === "rgba") {
    if (bytes.length !== width * height * 4)
      throw new Error(`${upload.id} sent ${bytes.length} bytes for ${width}x${height}`);
    return {
      entry: { width, height, sha256: sha256(bytes) },
      image: { width, height, data: bytes },
    };
  }
  const image = decodePng(bytes);
  if (image.width !== width || image.height !== height)
    throw new Error(`${upload.id} is ${image.width}x${image.height}, not ${width}x${height}`);
  return {
    entry: {
      width,
      height,
      sha256: sha256(image.data),
      pngSha256: sha256(bytes),
      bytes: bytes.length,
    },
    image,
  };
}

function pixelReport(id: string, image: Image | undefined): string {
  const reference = join(REFERENCES, `${id}.png`);
  if (!image) return "the encoded bytes differ";
  if (!existsSync(reference))
    return "the hash differs and there is no reference PNG (record on a known-good commit to get pixel diffs)";
  const expected = decodePng(readFileSync(reference));
  const difference = compareImages(expected, image);
  if (difference === null)
    return "the hash differs from the manifest but the reference PNG matches";
  const actual = writeImage(FAILURES, id, ".actual", image);
  if (typeof difference !== "string")
    writeImage(FAILURES, id, ".diff", differenceImage(expected, image));
  return `${describeDifference(difference)}; see ${actual}`;
}

function mismatch(id: string, expected: Entry | undefined, actual: Entry, image?: Image) {
  if (!expected) return "not in the manifest";
  if (expected.width !== actual.width || expected.height !== actual.height)
    return `size ${actual.width}x${actual.height}, expected ${expected.width}x${expected.height}`;
  if (expected.sha256 !== actual.sha256) return pixelReport(id, image);
  if (expected.bytesSha256 !== actual.bytesSha256)
    return `the encoded bytes differ (${actual.bytes} bytes, expected ${expected.bytes})`;
  if (expected.pngSha256 !== actual.pngSha256)
    return `the pixels match but the PNG bytes differ (${actual.bytes} bytes, expected ${expected.bytes})`;
  return undefined;
}

async function ready(page: Page) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if ((await page.evaluate<string>("typeof globalThis.golden")) === "object") return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The harness page did not load");
}

function timeout<Value>(work: Promise<Value>, label: string): Promise<Value> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), CASE_TIMEOUT);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function readEnvironment(browser: Browser, page: Page, gl: GlMode): Promise<Environment> {
  const seen = await page.evaluate<Omit<Environment, "chromium" | "flags">>(
    "globalThis.golden.environment()",
  );
  return { chromium: browser.version, ...seen, flags: chromiumFlags(gl) };
}

function environmentDrift(recorded: Environment, current: Environment): string[] {
  return PINNED.filter((key) => recorded[key] !== current[key]).map(
    (key) => `  ${key}: recorded ${String(recorded[key])}, now ${String(current[key])}`,
  );
}

function checkTwins(cases: Listed[], captures: Record<string, Entry>): string[] {
  return cases.flatMap((entry) =>
    entry.twins.flatMap(([id, other]) => {
      const mine = captures[id];
      const theirs = captures[other];
      if (!mine || !theirs || mine.sha256 === theirs.sha256) return [];
      return [`${id} should be pixel-identical to ${other} but is not`];
    }),
  );
}

function missing(
  manifest: Manifest,
  listed: Listed[],
  cases: Listed[],
  seen: Record<string, Entry>,
): string[] {
  const owns = (entry: Listed, id: string) => id === entry.id || id.startsWith(`${entry.id}/`);
  return Object.keys(manifest.captures).flatMap((id) => {
    if (!listed.some((entry) => owns(entry, id)))
      return [`${id}: in the manifest but no case makes it`];
    const ran = cases.some((entry) => owns(entry, id));
    return ran && !seen[id] ? [`${id}: in the manifest but not produced`] : [];
  });
}

function selected(cases: Listed[], options: Options): Listed[] {
  return cases.filter(
    (entry) => entry.id.includes(options.filter) && (options.slow || !entry.slow),
  );
}

async function golden(options: Options): Promise<number> {
  for (const asset of ASSETS) assetBytes(asset);
  const recording = options.mode === "record";
  const manifest = readManifest();
  if (!recording && !manifest)
    throw new Error("There is no manifest yet. Run golden:record first.");
  const seen: Record<string, Entry> = {};
  const problems: string[] = [];
  const server = await startServer((upload) => {
    const { entry, image } = measure(upload);
    seen[upload.id] = entry;
    if (recording && image) writeImage(REFERENCES, upload.id, "", image);
    const wrong = recording
      ? undefined
      : mismatch(upload.id, manifest?.captures[upload.id], entry, image);
    if (wrong) problems.push(`${upload.id}: ${wrong}`);
  });
  const browser = await launchChromium(options.gl);
  try {
    const page = await browser.open(server.url);
    page.onLog((line) => line.startsWith("[vite]") || console.log(`  [page] ${line}`));
    await ready(page);
    const environment = await readEnvironment(browser, page, options.gl);
    console.log(`${environment.chromium}, ${environment.renderer}`);
    if (!environment.webgl2)
      throw new Error("WebGL2 did not initialise, so the GL path cannot run");
    const drift = manifest && !recording ? environmentDrift(manifest.environment, environment) : [];
    if (drift.length > 0) {
      console.error(`The goldens were recorded in a different environment:\n${drift.join("\n")}`);
      if (!options.anyEnvironment) {
        console.error(
          "Pixels are only comparable in the recorded environment. Verification stopped.",
        );
        return 2;
      }
    }
    const listed = await page.evaluate<Listed[]>("globalThis.golden.list()");
    const cases = selected(listed, options);
    if (!recording) rmSync(FAILURES, { recursive: true, force: true });
    const started = Date.now();
    for (const entry of cases) {
      const before = problems.length;
      try {
        const ran = await timeout(
          page.evaluate<Ran>(`globalThis.golden.run(${JSON.stringify(entry.id)})`),
          entry.id,
        );
        for (const capture of ran.captures) {
          const kept = seen[capture.id];
          if (kept && capture.path) kept.path = capture.path;
        }
        const state = problems.length === before ? "ok  " : "FAIL";
        console.log(`${state} ${entry.id} (${Math.round(ran.ms)} ms)`);
      } catch (error) {
        problems.push(`${entry.id}: ${error instanceof Error ? error.message : String(error)}`);
        console.log(`FAIL ${entry.id}`);
      }
    }
    const whole = options.filter === "" && (options.slow || !recording);
    const captures = recording && !whole ? { ...manifest?.captures, ...seen } : seen;
    problems.push(...checkTwins(cases, { ...manifest?.captures, ...seen }));
    if (!recording && manifest) problems.push(...missing(manifest, listed, cases, seen));
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`\n${cases.length} cases, ${Object.keys(seen).length} captures in ${seconds} s`);
    if (problems.length > 0) {
      console.error(
        `\n${problems.length} problems:\n${problems.map((line) => `  ${line}`).join("\n")}`,
      );
      return 1;
    }
    if (recording) {
      writeFileSync(
        MANIFEST,
        `${JSON.stringify({ environment, captures: sorted(captures) }, null, 2)}\n`,
      );
      console.log(`Recorded ${MANIFEST}; reference PNGs are in ${REFERENCES}`);
    } else console.log("Every capture is byte-identical to the manifest.");
    return 0;
  } finally {
    await browser.close();
    await server.close();
  }
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    filter: { type: "string", default: "" },
    slow: { type: "boolean", default: false },
    "any-environment": { type: "boolean", default: false },
    gl: { type: "string", default: "" },
    iterations: { type: "string", default: "5" },
    save: { type: "boolean", default: false },
  },
});

const mode = positionals[0] ?? "";

if (mode === "record" || mode === "verify") {
  process.exitCode = await golden({
    mode,
    filter: values.filter,
    slow: values.slow,
    anyEnvironment: values["any-environment"],
    gl: values.gl === "gpu" ? "gpu" : "swiftshader",
  });
} else if (mode === "bench") {
  process.exitCode = await benchmark({
    gl: values.gl === "gpu" || values.gl === "swiftshader" ? [values.gl] : ["swiftshader", "gpu"],
    filter: values.filter,
    iterations: Number(values.iterations),
    save: values.save,
  });
} else {
  console.error("Usage: node scripts/golden/cli.ts <record|verify|bench> [--filter text] [--slow]");
  process.exitCode = 64;
}
