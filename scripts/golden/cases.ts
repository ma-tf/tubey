import type { SwitchableStage } from "@features/tube/stages";

import { SWITCHABLE_STAGES } from "@features/tube/stages";

import type { ClientKind, Size } from "#golden/pipeline.ts";
import type { Faults, PathName } from "#golden/probe.ts";
import type { SourceName } from "#golden/sources.ts";

import { SOURCE_NAMES, SOURCES } from "#golden/sources.ts";

type Mode = "screen" | "export";

type Shared = { id: string; slow?: boolean };

type DirectSpec = {
  source: SourceName;
  gl: boolean;
  grain: boolean;
  mode: Mode;
  size: Size;
  faults?: Faults;
  path?: PathName;
  slow?: boolean;
  fails?: string;
  without?: readonly SwitchableStage[];
  grainSeed?: number;
};

type TriadsSpec = { source: SourceName; gl: boolean; grain: boolean; pixelScale: number };

export type Step =
  | { do: "load"; source: SourceName }
  | { do: "warm" }
  | { do: "render" | "export"; name: string; size: Size; path?: PathName; sameAs?: string };

export type Case = Shared &
  (
    | { kind: "source"; source: SourceName }
    | ({ kind: "direct"; path: PathName } & DirectSpec)
    | ({ kind: "triads"; path: PathName; readback: boolean } & TriadsSpec)
    | { kind: "protocol"; client: ClientKind; faults?: Faults; steps: Step[]; captures?: string }
    | { kind: "encode"; source: SourceName; size: Size; format: string }
    | {
        kind: "pooled";
        source: SourceName;
        gl: boolean;
        size: Size;
        grainSeed?: number;
        path: PathName;
        sameAs: string;
      }
    | { kind: "seeds"; source: SourceName; size: Size; seeds: readonly number[] }
  );

const EXPORT_SCALES = [3, 1, 0.5];
const DISPLAY_FRACTION = 5 / 18;
const COMPOSITION = 3;

function at(width: number, height: number, unit: number): Size {
  return { width, height, unit };
}

function sizeLabel(size: Size): string {
  return `${size.width}x${size.height}@${size.unit}`;
}

function exported(source: SourceName, scale: number): Size {
  const { width, height } = SOURCES[source];
  const display = Math.max(1, width * COMPOSITION * DISPLAY_FRACTION);
  const wide = Math.max(1, Math.round(width * scale));
  return at(
    wide,
    Math.max(1, Math.round(height * scale)),
    Math.round((wide / display) * 1000) / 1000,
  );
}

function shown(source: SourceName, fraction: number, unit: number): Size {
  const { width, height } = SOURCES[source];
  const wide = Math.max(1, Math.floor(width * COMPOSITION * fraction));
  const tall = Math.max(1, Math.round((wide * height) / width));
  return at(Math.round(wide * unit), Math.round(tall * unit), unit);
}

function pathOf(spec: DirectSpec): PathName {
  if (spec.path) return spec.path;
  if (spec.without?.includes("glow")) return spec.gl ? "gl-no-glow" : "cpu-no-glow";
  if (spec.gl) return "gl";
  return spec.faults?.filter === true ? "cpu-scaled" : "cpu";
}

function directId(spec: DirectSpec): string {
  const route = spec.gl ? "gl" : spec.faults?.filter === true ? "cpu-scaled" : "cpu";
  const grain = spec.grain ? "grain" : "plain";
  const without = spec.without ? `/without-${spec.without.join("-")}` : "";
  const seed = spec.grainSeed === undefined ? "" : `/grain-seed-${spec.grainSeed}`;
  return `direct/${spec.source}/${route}/${grain}/${spec.mode}-${sizeLabel(spec.size)}${without}${seed}`;
}

function direct(spec: DirectSpec): Case {
  return { ...spec, id: directId(spec), kind: "direct", path: pathOf(spec) };
}

function triads(spec: TriadsSpec): Case {
  const route = spec.gl ? "gl" : "cpu";
  return {
    ...spec,
    id: `triads/${spec.source}/${route}/${spec.grain ? "grain" : "plain"}/scale-${spec.pixelScale}`,
    kind: "triads",
    path: route,
    readback: true,
  };
}

function everyRoute(source: SourceName, grain: boolean, mode: Mode, size: Size): Case[] {
  return [true, false].map((gl) => direct({ source, gl, grain, mode, size }));
}

function barsMatrix(): Case[] {
  const screens = [shown("bars", 0.78125, 1), shown("bars", 0.5, 1), shown("bars", 0.75, 2)];
  return [true, false].flatMap((grain) => [
    ...screens.flatMap((size) => everyRoute("bars", grain, "screen", size)),
    ...EXPORT_SCALES.flatMap((scale) =>
      everyRoute("bars", grain, "export", exported("bars", scale)),
    ),
  ]);
}

const SHAPES: SourceName[] = [
  "gradient",
  "noise",
  "white",
  "black",
  "alpha",
  "column",
  "row",
  "dot",
  "tall",
  "wide",
];

function shapesMatrix(): Case[] {
  return [
    ...SHAPES.flatMap((source) => [
      ...everyRoute(source, true, "screen", shown(source, 0.6, 1.5)),
      ...everyRoute(source, true, "export", exported(source, 3)),
    ]),
    direct({
      source: "sliver",
      gl: true,
      grain: true,
      mode: "screen",
      size: shown("sliver", 0.6, 1.5),
    }),
    direct({
      source: "sliver",
      gl: true,
      grain: true,
      mode: "export",
      size: exported("sliver", 3),
    }),
    direct({
      source: "sliver",
      gl: false,
      grain: true,
      mode: "export",
      size: exported("sliver", 3),
      fails: "IndexSizeError",
    }),
  ];
}

function oddMatrix(): Case[] {
  return [1, 0.5].flatMap((scale) => [
    ...everyRoute("gradient", true, "export", exported("gradient", scale)),
    ...everyRoute("alpha", false, "export", exported("alpha", scale)),
  ]);
}

const CAT_SCREEN = at(900, 600, 1);
const CAT_DENSE = at(1350, 900, 1.5);
const CAT_FULL = exported("cat", 3);
const CAT_SINGLE = exported("cat", 1);
const CAT_HALF = exported("cat", 0.5);
const SMALL_SCREEN = shown("small", 0.5, 1);
const SMALL_FULL = exported("small", 3);
const BARS_SCREEN = shown("bars", 0.78125, 1);
const BARS_FULL = exported("bars", 3);
const BARS_HUGE = at(4800, 3600, 3.6);
const BIG_FULL = exported("big", 3);
const NO_FILTER: Faults = { filter: true };

function photoMatrix(): Case[] {
  const cat = (gl: boolean, mode: Mode, size: Size, more: Partial<DirectSpec> = {}) =>
    direct({ source: "cat", gl, grain: true, mode, size, ...more });
  return [
    cat(true, "screen", CAT_SCREEN),
    cat(true, "screen", CAT_DENSE),
    cat(true, "screen", at(2400, 1600, 2)),
    cat(true, "export", CAT_FULL),
    cat(true, "export", CAT_SINGLE),
    cat(true, "export", CAT_HALF),
    cat(true, "export", CAT_SINGLE, { grain: false }),
    cat(false, "export", CAT_FULL),
    cat(false, "export", CAT_SINGLE),
    cat(false, "export", CAT_SINGLE, { grain: false, slow: true }),
    cat(false, "screen", CAT_SCREEN, { slow: true }),
    cat(false, "screen", CAT_SCREEN, { slow: true, faults: NO_FILTER }),
    ...(["wikipetan", "newyear"] as const).flatMap((source) => [
      direct({ source, gl: true, grain: true, mode: "screen", size: CAT_DENSE }),
      direct({ source, gl: true, grain: true, mode: "export", size: CAT_SINGLE }),
      direct({
        source,
        gl: false,
        grain: true,
        mode: "export",
        size: CAT_SINGLE,
        slow: source === "newyear",
      }),
      direct({ source, gl: true, grain: true, mode: "export", size: CAT_FULL, slow: true }),
    ]),
    ...[true, false].flatMap((grain) => [
      ...everyRoute("small", grain, "screen", SMALL_SCREEN),
      ...everyRoute("small", grain, "export", SMALL_FULL),
    ]),
  ];
}

function fallbackMatrix(): Case[] {
  const scaled = (source: SourceName, mode: Mode, size: Size, grain = true) =>
    direct({ source, gl: false, grain, mode, size, faults: NO_FILTER });
  const automatic = (source: SourceName, size: Size, path: PathName, slow = false) =>
    direct({ source, gl: true, grain: true, mode: "export", size, path, slow });
  return [
    scaled("bars", "screen", BARS_SCREEN),
    scaled("bars", "export", BARS_FULL),
    scaled("bars", "export", BARS_FULL, false),
    scaled("gradient", "export", exported("gradient", 1)),
    scaled("column", "export", exported("column", 3)),
    scaled("small", "screen", SMALL_SCREEN),
    scaled("small", "export", SMALL_FULL),
    scaled("cat", "export", CAT_SINGLE),
    automatic("wider", exported("wider", 3), "cpu"),
    automatic("bars", BARS_HUGE, "cpu"),
    automatic("big", BIG_FULL, "cpu", true),
    automatic("edge", at(4096, 4096, 3.6), "gl", true),
    automatic("edge", at(4096, 4097, 3.6), "cpu", true),
  ];
}

const SWITCHABLE = SWITCHABLE_STAGES.map(({ id }) => id);

function stagesMatrix(): Case[] {
  const choices = [...SWITCHABLE.map((id) => [id]), SWITCHABLE];
  return choices.flatMap((without) =>
    [true, false].map((gl) =>
      direct({ source: "small", gl, grain: true, mode: "export", size: SMALL_FULL, without }),
    ),
  );
}

function grainMatrix(): Case[] {
  return [1, 2].flatMap((grainSeed) =>
    [true, false].map((gl) =>
      direct({ source: "small", gl, grain: true, mode: "export", size: SMALL_FULL, grainSeed }),
    ),
  );
}

function pooled(spec: DirectSpec): Case {
  const { source, gl, size, grainSeed } = spec;
  const seed = grainSeed === undefined ? "" : `/grain-seed-${grainSeed}`;
  return {
    id: `pooled/${source}/${gl ? "gl" : "cpu"}/${sizeLabel(size)}${seed}`,
    kind: "pooled",
    source,
    gl,
    size,
    ...(grainSeed !== undefined && { grainSeed }),
    path: pathOf(spec),
    sameAs: directId(spec),
  };
}

const SEEDS_A_COPIED_GRAIN_BREAKS = [133, 267, 400, 1167];

function seedsMatrix(): Case[] {
  return [
    {
      id: `pooled-seeds/cat/gl/${sizeLabel(CAT_SINGLE)}`,
      kind: "seeds",
      source: "cat",
      size: CAT_SINGLE,
      seeds: SEEDS_A_COPIED_GRAIN_BREAKS,
    },
  ];
}

function pooledMatrix(): Case[] {
  const frame = (source: SourceName, size: Size, gl: boolean, grainSeed?: number) =>
    pooled({
      source,
      gl,
      grain: true,
      mode: "export",
      size,
      ...(grainSeed !== undefined && { grainSeed }),
    });
  return [true, false].flatMap((gl) => [
    frame("small", SMALL_FULL, gl, 1),
    frame("small", SMALL_FULL, gl, 2),
    frame("cat", CAT_SINGLE, gl),
  ]);
}

function triadsMatrix(): Case[] {
  const scales = [2 / 3, 1, 1.5];
  return [
    ...(["bars", "gradient", "alpha"] as const).flatMap((source) =>
      scales.flatMap((pixelScale) =>
        [true, false].map((gl) => triads({ source, gl, grain: true, pixelScale })),
      ),
    ),
    triads({ source: "bars", gl: true, grain: false, pixelScale: 1 }),
    triads({ source: "bars", gl: false, grain: false, pixelScale: 1 }),
    triads({ source: "cat", gl: true, grain: true, pixelScale: 2 / 3 }),
    { ...triads({ source: "cat", gl: false, grain: true, pixelScale: 2 / 3 }), slow: true },
  ];
}

type Drawn = Exclude<Step, { do: "load" | "warm" }>;

function step(action: Drawn["do"], name: string, spec: DirectSpec, checked = true): Drawn {
  const base = { do: action, name, size: spec.size };
  return checked ? { ...base, path: pathOf(spec), sameAs: directId(spec) } : base;
}

function protocol(
  name: string,
  client: ClientKind,
  steps: Step[],
  more: { faults?: Faults; slow?: boolean; captures?: string } = {},
): Case {
  return { id: `protocol/${client}/${name}`, kind: "protocol", client, steps, ...more };
}

function protocolMatrix(): Case[] {
  const cat = (mode: Mode, size: Size, more: Partial<DirectSpec> = {}): DirectSpec => ({
    source: "cat",
    gl: true,
    grain: true,
    mode,
    size,
    ...more,
  });
  const of = (
    source: SourceName,
    mode: Mode,
    size: Size,
    more: Partial<DirectSpec> = {},
  ): DirectSpec => ({
    source,
    gl: true,
    grain: true,
    mode,
    size,
    ...more,
  });
  const cpu = { gl: false };
  const scaled = { gl: false, faults: NO_FILTER };
  const plain = { grain: false };
  const cached: Partial<DirectSpec> = { path: "cached" };
  return [
    protocol("cat", "probed", [
      { do: "load", source: "cat" },
      step("render", "screen", cat("screen", CAT_SCREEN)),
      step("export", "single", cat("export", CAT_SINGLE, cached)),
      step("render", "dense", cat("screen", CAT_DENSE, cached)),
    ]),
    protocol(
      "cat-full",
      "probed",
      [{ do: "load", source: "cat" }, step("export", "full", cat("export", CAT_FULL))],
      { slow: true },
    ),
    protocol(
      "small-cpu",
      "probed",
      [
        { do: "load", source: "small" },
        step("render", "screen", of("small", "screen", SMALL_SCREEN, cpu)),
        step("export", "full", of("small", "export", SMALL_FULL, cpu)),
        step("render", "screen", of("small", "screen", SMALL_SCREEN, { ...cpu, ...cached })),
      ],
      { faults: { gl: true } },
    ),
    protocol(
      "bars-scaled-glow",
      "probed",
      [
        { do: "load", source: "bars" },
        step("render", "screen", of("bars", "screen", BARS_SCREEN, scaled)),
        step("export", "full", of("bars", "export", BARS_FULL, scaled)),
      ],
      { faults: { gl: true, filter: true } },
    ),
    protocol(
      "bars-no-grain",
      "probed",
      [
        { do: "load", source: "bars" },
        step("render", "screen", of("bars", "screen", BARS_SCREEN, plain)),
        step("export", "full", of("bars", "export", BARS_FULL, plain)),
      ],
      { faults: { grain: true } },
    ),
    protocol("reload", "probed", [
      { do: "load", source: "bars" },
      step("export", "bars", of("bars", "export", BARS_FULL)),
      { do: "load", source: "gradient" },
      step("export", "gradient", of("gradient", "export", exported("gradient", 3))),
      { do: "load", source: "bars" },
      step("render", "bars-again", of("bars", "screen", BARS_SCREEN)),
    ]),
    protocol("automatic-cpu", "probed", [
      { do: "load", source: "bars" },
      step("render", "screen", of("bars", "screen", BARS_SCREEN)),
      step("export", "huge", of("bars", "export", BARS_HUGE, { path: "cpu" })),
      step("export", "full", of("bars", "export", BARS_FULL)),
      step("render", "screen", of("bars", "screen", BARS_SCREEN)),
      step("render", "screen", of("bars", "screen", BARS_SCREEN, cached)),
    ]),
    protocol(
      "large-export",
      "probed",
      [
        { do: "load", source: "big" },
        { do: "render", name: "screen", size: shown("big", 0.25, 1), path: "gl" },
        step("export", "full", of("big", "export", BIG_FULL, { path: "cpu" })),
      ],
      { slow: true },
    ),
    protocol("cat", "worker", [
      { do: "load", source: "cat" },
      { do: "render", name: "screen", size: CAT_SCREEN, sameAs: "protocol/probed/cat/screen" },
      { do: "export", name: "single", size: CAT_SINGLE, sameAs: "protocol/probed/cat/single" },
    ]),
    protocol("bars", "worker", [
      { do: "load", source: "bars" },
      { do: "export", name: "full", size: BARS_FULL, sameAs: "protocol/probed/reload/bars" },
      {
        do: "render",
        name: "screen",
        size: BARS_SCREEN,
        sameAs: "protocol/probed/reload/bars-again",
      },
    ]),
    protocol("bars", "local", [
      { do: "load", source: "bars" },
      step("render", "screen", of("bars", "screen", BARS_SCREEN)),
      { do: "export", name: "full", size: BARS_FULL, path: "gl" },
    ]),
    protocol(
      "bars-cpu",
      "local",
      [
        { do: "load", source: "bars" },
        step("render", "screen", of("bars", "screen", BARS_SCREEN, cpu)),
        step("export", "full", of("bars", "export", BARS_FULL, cpu)),
      ],
      { faults: { gl: true } },
    ),
    protocol("small", "local", [
      { do: "load", source: "small" },
      step("render", "screen", of("small", "screen", SMALL_SCREEN)),
      { do: "export", name: "full", size: SMALL_FULL, path: "gl" },
    ]),
    protocol(
      "warm-cat",
      "probed",
      [
        { do: "warm" },
        { do: "warm" },
        { do: "load", source: "cat" },
        step("render", "screen", cat("screen", CAT_SCREEN)),
        step("export", "single", cat("export", CAT_SINGLE, cached)),
      ],
      { captures: "protocol/probed/cat" },
    ),
    protocol(
      "warm-no-grain",
      "probed",
      [
        { do: "warm" },
        { do: "load", source: "bars" },
        step("render", "screen", of("bars", "screen", BARS_SCREEN, plain)),
        step("export", "full", of("bars", "export", BARS_FULL, plain)),
      ],
      { faults: { grain: true }, captures: "protocol/probed/bars-no-grain" },
    ),
    protocol(
      "warm-cpu",
      "probed",
      [
        { do: "warm" },
        { do: "load", source: "small" },
        step("render", "screen", of("small", "screen", SMALL_SCREEN, cpu)),
        step("export", "full", of("small", "export", SMALL_FULL, cpu)),
      ],
      { faults: { gl: true }, captures: "protocol/probed/small-cpu" },
    ),
    protocol(
      "warm-cat",
      "worker",
      [
        { do: "warm" },
        { do: "load", source: "cat" },
        { do: "render", name: "screen", size: CAT_SCREEN, sameAs: "protocol/probed/cat/screen" },
        { do: "export", name: "single", size: CAT_SINGLE, sameAs: "protocol/probed/cat/single" },
      ],
      { captures: "protocol/worker/cat" },
    ),
    protocol(
      "warm-bars",
      "local",
      [
        { do: "warm" },
        { do: "load", source: "bars" },
        step("render", "screen", of("bars", "screen", BARS_SCREEN)),
        { do: "export", name: "full", size: BARS_FULL, path: "gl" },
      ],
      { captures: "protocol/local/bars" },
    ),
  ];
}

function encodeMatrix(): Case[] {
  return ["image/jpeg", "image/webp", "image/avif", "image/jxl"].map((format) => ({
    id: `encode/bars/${format.replace("image/", "")}`,
    kind: "encode",
    source: "bars",
    size: BARS_FULL,
    format,
  }));
}

export const CASES: Case[] = [
  ...SOURCE_NAMES.map((source): Case => ({ id: `source/${source}`, kind: "source", source })),
  ...barsMatrix(),
  ...shapesMatrix(),
  ...oddMatrix(),
  ...photoMatrix(),
  ...fallbackMatrix(),
  ...stagesMatrix(),
  ...grainMatrix(),
  ...pooledMatrix(),
  ...seedsMatrix(),
  ...triadsMatrix(),
  ...protocolMatrix(),
  ...encodeMatrix(),
];
